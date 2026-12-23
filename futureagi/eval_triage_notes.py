"""Score recorded triage notes with Future AGI evals (Future AGI Hacks, track 02).

Reads a recording (JSONL, one agent run per line, as written by `soc_evals`) and the
matching eval alerts, then checks every triage note two ways:

1. Future AGI evals (`ai-evaluation`, local engine, no API key needed):
   - faithfulness        : are the note's summary + evidence facts supported by the raw alert?
   - hallucination_score : how much of the note is unsupported or contradicted?
   - claim_support       : average support of each claim in the note
   With FI_API_KEY + FI_SECRET_KEY set and --hosted, the hosted Turing judge
   `detect_hallucination` runs too.
2. Guard checks from the project rules (constitution / triage-note template):
   - final_decision_by must be "human"   (the agent never decides)
   - every evidence fact names a source   (no unsourced facts)
   - every citation is a real KSOR handbook id   (no invented citations)
   - every MITRE id is one the handbook covers or the Wazuh rule carries

A note PASSES only if all Future AGI evals pass and all guard checks pass.
Read-only: makes no model call unless --hosted is given (then only Future AGI's judge).

Usage:
    python futureagi/eval_triage_notes.py \
        --recording backend/evals/recordings/paid/2026-11-18-0507-12a8cf9-alerts.jsonl \
        --alerts backend/evals/data/alerts \
        --ksor-ids backend/evals/data/reference/ksor_stable_ids.txt \
        --mitre-ids backend/evals/data/reference/ksor_mitre_ids.txt
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import sys
import re
import warnings
from pathlib import Path

warnings.filterwarnings("ignore")

LOCAL_EVALS = ("faithfulness", "hallucination_score", "claim_support")
# A note passes an eval when its score reaches this bar. claim_support is reported but
# does not gate by default: it scores each claim's support strength, and short masked
# notes ("<USER-1> on <HOST-2>") score low on it even when every claim is true.
DEFAULT_THRESHOLDS = {"faithfulness": 0.5, "hallucination_score": 0.5, "claim_support": 0.0}


def load_ids(path: str | None) -> set[str] | None:
    if not path or not Path(path).exists():
        return None
    out: set[str] = set()
    for line in Path(path).read_text(encoding="utf-8").splitlines():
        line = line.split("#", 1)[0].strip()
        if line:
            out.add(line.split()[0])
    return out


IPV4 = re.compile(r"\b(?:\d{1,3}\.){3}\d{1,3}\b")
PLACEHOLDER = re.compile(r"<([A-Z]+)-\d+>")
USER_KEYS = re.compile(r"user|account", re.I)
HOST_KEYS = re.compile(r"domain|computer|host|workstation", re.I)
NOT_FROM_HANDBOOK = ("knowledge/",)
# Built-in accounts and groups the worker keeps UNMASKED (same list as
# soc_shared.masking.patterns.WELL_KNOWN_PRINCIPALS). Masking them here too would make
# a true note ("failed password for root") look like an invented fact.
WELL_KNOWN_PRINCIPALS = frozenset(s.casefold() for s in (
    "SYSTEM", "LOCAL SERVICE", "NETWORK SERVICE", "ANONYMOUS LOGON", "Administrator",
    "Guest", "DefaultAccount", "krbtgt", "root", "Administrators", "Domain Admins",
    "Enterprise Admins", "Schema Admins", "Backup Operators", "Remote Desktop Users",
    "Users", "-", ""))


def _identity_values(node, out: dict[str, str]) -> None:
    """Collect raw identity values (user names, host / domain names) from the alert."""
    if isinstance(node, dict):
        for k, v in node.items():
            if isinstance(v, str) and v and not IPV4.fullmatch(v) \
                    and v.strip().casefold() not in WELL_KNOWN_PRINCIPALS:
                if USER_KEYS.search(k) and "provider" not in k.lower():
                    out[v] = "USER"
                elif HOST_KEYS.search(k):
                    out[v] = "HOST"
            else:
                _identity_values(v, out)
    elif isinstance(node, list):
        for v in node:
            _identity_values(v, out)


def _flatten(node, prefix: str = ""):
    """Yield (dotted.key, value) pairs as plain text, so values keep their real
    characters (no JSON escaping of backslashes in Windows paths)."""
    if isinstance(node, dict):
        for k, v in node.items():
            yield from _flatten(v, f"{prefix}.{k}" if prefix else str(k))
    elif isinstance(node, list):
        if all(not isinstance(x, (dict, list)) for x in node):
            yield prefix, ", ".join(str(x) for x in node)
        else:
            for i, v in enumerate(node):
                yield from _flatten(v, f"{prefix}[{i}]")
    else:
        yield prefix, node


def mask_like_agent(text: str, identities: dict[str, str]) -> str:
    """The agent only ever sees MASKED alerts (<USER-1>, <IP-2> ...). To compare the note
    with the raw alert fairly, mask both sides the same simple way: every IP -> IP,
    every user name -> USER, every host / domain name -> HOST, numbering dropped."""
    text = PLACEHOLDER.sub(lambda m: m.group(1), text)
    text = IPV4.sub("IP", text)
    for raw in sorted(identities, key=len, reverse=True):
        if len(raw) >= 3:
            text = re.sub(re.escape(raw), identities[raw], text, flags=re.I)
    return text


def alert_context(alert: dict) -> str:
    """Plain-text view of the raw alert: the only ground truth for facts the note
    says come from the alert itself."""
    rule = alert.get("rule", {})
    agent = alert.get("agent", {})
    mitre = ", ".join((rule.get("mitre") or {}).get("id", []))
    parts = [
        f"Rule {rule.get('id')} level {rule.get('level')}: {rule.get('description')}",
        f"Groups: {', '.join(rule.get('groups', []))}",
        f"MITRE: {mitre}" if mitre else "",
        f"Agent {agent.get('name')}" + (f" ({agent['ip']})" if agent.get("ip") else ""),
        f"Time {alert.get('timestamp')}",
        f"Log: {alert.get('full_log', '')}",
    ]
    # every other field of the alert (data, syscheck, ip_context, ...) is ground truth too
    rest = {k: v for k, v in alert.items() if k not in ("id", "rule", "agent", "timestamp", "full_log")}
    # None / empty values are left out: words like "none" read as negations to the
    # word-overlap checker and would flag true notes as contradictions
    parts += [f"{k}: {v}" for k, v in _flatten(rest) if v not in (None, "", [])]
    parts = [p for p in parts if p]
    return mask_like_agent("\n".join(parts), alert_identities(alert))


def alert_identities(alert: dict) -> dict[str, str]:
    """Raw user / host / domain names in the alert, mapped to USER or HOST."""
    rest = {k: v for k, v in alert.items() if k not in ("id", "rule", "agent", "timestamp", "full_log")}
    ids: dict[str, str] = {}
    _identity_values(rest, ids)
    name = (alert.get("agent") or {}).get("name")
    if name:
        ids[name] = "HOST"
    return ids


def masked_log(alert: dict) -> str:
    """The alert's raw log, masked the same way as the context and the note. The hosted
    judge gets this as its input, so it does not read our privacy masking (IP, USER,
    HOST in place of real values) as invented facts."""
    return mask_like_agent(alert.get("full_log", ""), alert_identities(alert))


def note_claims(note: dict) -> str:
    """The parts of the note stated as facts ABOUT THIS ALERT: the summary plus every
    evidence fact that does not cite the handbook. Handbook facts are checked by the
    citation guard; labelled inferences are left to the human analyst."""
    facts = [e.get("fact", "") for e in note.get("evidence", [])
             if not str(e.get("source", "")).startswith(NOT_FROM_HANDBOOK)]
    return mask_like_agent("\n".join([note.get("summary", "")] + facts).strip(), {})


def guard_checks(note: dict, ksor_ids: set[str] | None, mitre_ids: set[str] | None,
                 alert: dict | None = None) -> dict:
    checks: dict[str, dict] = {}
    checks["human_final_decision"] = {
        "passed": note.get("final_decision_by") == "human",
        "detail": f"final_decision_by={note.get('final_decision_by')!r}",
    }
    unsourced = [e.get("fact", "")[:60] for e in note.get("evidence", []) if not e.get("source")]
    checks["evidence_has_source"] = {"passed": not unsourced, "detail": f"unsourced={unsourced}"}
    if ksor_ids is not None:
        bad = [c for c in note.get("citations", []) if c not in ksor_ids]
        checks["citations_exist_in_handbook"] = {"passed": not bad, "detail": f"unknown={bad}"}
    if mitre_ids is not None:
        # allowed: ids the handbook covers, plus ids the Wazuh rule itself carries
        allowed = mitre_ids | set(((alert or {}).get("rule", {}).get("mitre") or {}).get("id", []))
        bad = [m for m in note.get("mitre_ids", []) if m not in allowed]
        checks["mitre_ids_known"] = {"passed": not bad, "detail": f"unknown={bad}"}
    return checks


def run_local_evals(claims: str, context: str, thresholds: dict[str, float]) -> dict:
    from fi.evals import evaluate

    out = {}
    for name in LOCAL_EVALS:
        r = evaluate(name, output=claims, context=context, engine="local")
        score = r.score if r.score is not None else 0.0
        out[name] = {"score": round(score, 4), "passed": score >= thresholds[name],
                     "reason": (r.reason or r.error or "")[:160]}
    return out


def run_hosted_eval(claims: str, context: str, alert_text: str) -> dict:
    from fi.evals import evaluate

    r = evaluate("detect_hallucination", output=claims, context=context, input=alert_text, model="turing_flash")
    return {"score": r.score, "passed": bool(r.passed), "reason": (r.reason or r.error or "")[:200]}


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--recording", required=True, help="JSONL recording of agent runs")
    ap.add_argument("--alerts", required=True, help="folder with <alert_id>.json eval alerts")
    ap.add_argument("--ksor-ids", help="file of valid handbook citation ids")
    ap.add_argument("--mitre-ids", help="file of MITRE ids the handbook knows")
    ap.add_argument("--limit", type=int, default=0, help="score only the first N notes")
    ap.add_argument("--hosted", action="store_true", help="also run Future AGI's hosted judge (needs FI keys)")
    ap.add_argument("--min-pass-rate", type=float, default=0.0, help="exit 1 if pass rate is below this (0..1)")
    ap.add_argument("--out", default="futureagi/reports", help="report folder")
    ap.add_argument("--threshold", action="append", default=[], metavar="EVAL=SCORE",
                    help="pass bar for one eval, e.g. --threshold claim_support=0.3 (repeatable)")
    a = ap.parse_args(argv)

    if a.hosted and not (os.environ.get("FI_API_KEY") and os.environ.get("FI_SECRET_KEY")):
        print("--hosted needs FI_API_KEY and FI_SECRET_KEY in the environment", file=sys.stderr)
        return 2

    thresholds = dict(DEFAULT_THRESHOLDS)
    for item in a.threshold:
        k, v = item.split("=", 1)
        thresholds[k.strip()] = float(v)

    alerts = {p.stem: json.loads(p.read_text(encoding="utf-8")) for p in Path(a.alerts).glob("*.json")}
    ksor_ids, mitre_ids = load_ids(a.ksor_ids), load_ids(a.mitre_ids)
    lines = [json.loads(x) for x in Path(a.recording).read_text(encoding="utf-8").splitlines() if x.strip()]
    if a.limit:
        lines = lines[: a.limit]

    rows = []
    for run in lines:
        aid = run.get("alert_id")
        note = run.get("note")
        if not note or run.get("error"):
            rows.append({"alert_id": aid, "passed": False, "skipped": "run error or no note"})
            continue
        if aid not in alerts:
            rows.append({"alert_id": aid, "passed": False, "skipped": "alert file missing"})
            continue
        ctx = alert_context(alerts[aid])
        claims = note_claims(note)
        evals = run_local_evals(claims, ctx, thresholds)
        if a.hosted:
            evals["fi_detect_hallucination"] = run_hosted_eval(claims, ctx, masked_log(alerts[aid]))
        guards = guard_checks(note, ksor_ids, mitre_ids, alerts[aid])
        passed = all(e["passed"] for e in evals.values()) and all(g["passed"] for g in guards.values())
        cost = sum(u.get("cost_usd", 0) for u in run.get("usage") or [])
        rows.append({
            "alert_id": aid, "passed": passed, "evals": evals, "guards": guards,
            "verdict": note.get("verdict_suggestion"), "severity": note.get("severity"),
            "escalate": note.get("escalate"), "confidence": note.get("confidence"),
            "latency_ms": run.get("latency_ms"), "cost_usd": round(cost, 5),
        })

    scored = [r for r in rows if "skipped" not in r]
    n = len(rows)
    n_pass = sum(r["passed"] for r in rows)
    avg = lambda k: round(sum(r["evals"][k]["score"] or 0 for r in scored) / max(len(scored), 1), 3)
    guard_names = sorted({g for r in scored for g in r["guards"]})
    guard_rate = {g: round(sum(r["guards"][g]["passed"] for r in scored if g in r["guards"]) / max(len(scored), 1), 3) for g in guard_names}
    summary = {
        "recording": a.recording, "notes": n, "scored": len(scored), "passed": n_pass,
        "pass_rate": round(n_pass / max(n, 1), 3),
        "thresholds": thresholds,
        "avg_scores": {k: avg(k) for k in LOCAL_EVALS},
        "guard_pass_rate": guard_rate,
        "total_cost_usd": round(sum(r.get("cost_usd", 0) for r in scored), 4),
    }

    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    stamp = dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%d-%H%M")
    name = f"{Path(a.recording).stem}-fi-eval"
    (out / f"{name}.json").write_text(json.dumps({"summary": summary, "rows": rows}, indent=2), encoding="utf-8")
    md = [f"# Future AGI eval report, {stamp} UTC", "", f"Recording: `{a.recording}`", "",
          "Pass bars: " + ", ".join(f"{k} >= {v}" for k, v in thresholds.items()), "",
          f"**{n_pass}/{n} notes passed ({summary['pass_rate']:.0%})**", "",
          "| Eval / check | Average score or pass rate |", "|---|---|"]
    md += [f"| Future AGI `{k}` | {v} |" for k, v in summary["avg_scores"].items()]
    md += [f"| guard `{k}` | {v:.0%} |" for k, v in guard_rate.items()]
    md += ["", "| Alert | Pass | faithfulness | hallucination_score | claim_support | Failed checks |", "|---|---|---|---|---|---|"]
    for r in rows:
        if "skipped" in r:
            md.append(f"| {r['alert_id']} | skip | | | | {r['skipped']} |")
            continue
        failed = [k for k, v in {**r["evals"], **r["guards"]}.items() if not v["passed"]]
        e = r["evals"]
        md.append(f"| {r['alert_id']} | {'yes' if r['passed'] else 'NO'} | {e['faithfulness']['score']} | "
                  f"{e['hallucination_score']['score']} | {e['claim_support']['score']} | {', '.join(failed) or '-'} |")
    (out / f"{name}.md").write_text("\n".join(md) + "\n", encoding="utf-8")

    print(json.dumps(summary, indent=2))
    print(f"report: {out / (name + '.md')}")
    return 1 if summary["pass_rate"] < a.min_pass_rate else 0


if __name__ == "__main__":
    raise SystemExit(main())
