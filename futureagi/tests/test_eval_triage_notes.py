"""The eval must pass grounded notes and catch hallucinated or rule-breaking ones."""

import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))

import eval_triage_notes as ev  # noqa: E402

SAMPLE = HERE.parent / "sample"


def _run(tmp_path):
    rc = ev.main([
        "--recording", str(SAMPLE / "recording.jsonl"),
        "--alerts", str(SAMPLE / "alerts"),
        "--ksor-ids", str(SAMPLE / "ksor_stable_ids.txt"),
        "--mitre-ids", str(SAMPLE / "ksor_mitre_ids.txt"),
        "--out", str(tmp_path),
    ])
    report = json.loads(next(tmp_path.glob("*-fi-eval.json")).read_text())
    labels = [json.loads(x)["_label"] for x in (SAMPLE / "recording.jsonl").read_text().splitlines()]
    return rc, report, labels


def test_good_notes_pass_bad_notes_fail(tmp_path):
    rc, report, labels = _run(tmp_path)
    assert rc == 0
    for row, label in zip(report["rows"], labels):
        assert row["passed"] == (label == "good"), (label, row)


def test_hallucination_is_caught_by_future_agi_evals(tmp_path):
    _, report, labels = _run(tmp_path)
    row = report["rows"][labels.index("hallucinated")]
    assert not row["evals"]["faithfulness"]["passed"]
    assert all(g["passed"] for g in row["guards"].values())


def test_rule_breaks_are_caught_by_guards(tmp_path):
    _, report, labels = _run(tmp_path)
    g = report["rows"][labels.index("broken-rules")]["guards"]
    for name in ("human_final_decision", "evidence_has_source", "citations_exist_in_handbook", "mitre_ids_known"):
        assert not g[name]["passed"], name


def test_masking_alignment():
    alert = json.loads((SAMPLE / "alerts" / "EV-A001.json").read_text())
    ctx = ev.alert_context(alert)
    assert "alice" not in ctx and "203.0.113.45" not in ctx
    assert "USER" in ctx and "IP" in ctx
