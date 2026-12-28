// Note Reviewer: deterministic guard checks, the same rules as backend TriageNote + guard checks.
// A blocked note is still saved, marked "blocked" with its problems, so the human sees why.
import { findUnmaskedPii } from "./masking.mjs";

const MITRE_ID_RE = /^T\d{4}(\.\d{3})?$/;
const STABLE_ID_RE = /^knowledge\/[a-z0-9][a-z0-9/_-]*$/;
const VERDICTS = new Set(["TP", "benign_TP", "FP", "needs_info"]);
const SEVERITIES = new Set(["Low", "Medium", "High", "Critical"]);
const ACTION_CLAIM_RE = /\b(?:I|we|the (?:AI|agent|worker))\s+(?:have\s+|has\s+)?(?:blocked|disabled|deleted|isolated|quarantined|reset|removed|killed|banned)\b/i;
const ABSENCE = "not in this record";

export function parseDraft(draft) {
  if (draft && typeof draft === "object") return draft;
  const text = String(draft ?? "").trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "");
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return undefined;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return undefined;
  }
}

export function reviewNote({ draft, handbook, alert }) {
  const note = parseDraft(draft);
  if (!note) return { status: "blocked", problems: ["the draft is not a JSON triage note"], note: null };
  const problems = [];
  const hits = handbook?.hits ?? [];
  const hitIds = new Set(hits.map((h) => h.stable_id));
  const alertMitre = new Set(alert?.rule?.mitre?.id ?? []);
  const hitText = hits.map((h) => `${h.heading} ${h.snippet}`).join(" ");

  note.citations = (note.citations ?? []).filter((c) => !(typeof c === "string" && c.trim().toLowerCase().replace(/[."']/g, "") === ABSENCE));
  if (note.alert_id !== alert?.id) problems.push(`alert_id ${note.alert_id} is not ${alert?.id}`);
  if (String(note.rule_id) !== String(alert?.rule?.id)) problems.push("rule_id does not match the alert");
  if (!note.summary || typeof note.summary !== "string") problems.push("summary is missing");
  if (!Array.isArray(note.evidence) || note.evidence.length === 0) problems.push("evidence is empty");
  for (const [i, e] of (note.evidence ?? []).entries()) {
    if (!e?.fact || !e?.source) problems.push(`evidence ${i + 1} has no fact or no source`);
  }
  for (const id of note.mitre_ids ?? []) {
    if (!MITRE_ID_RE.test(id)) problems.push(`invalid MITRE id ${id}`);
    else if (!alertMitre.has(id) && !hitText.includes(id)) problems.push(`MITRE id ${id} is not in the alert or the handbook hits`);
  }
  for (const c of note.citations) {
    if (!STABLE_ID_RE.test(c)) problems.push(`citation ${c} is not a KSOR stable_id`);
    else if (!hitIds.has(c)) problems.push(`citation ${c} was not returned by the handbook search`);
  }
  if (!VERDICTS.has(note.verdict_suggestion)) problems.push(`verdict ${note.verdict_suggestion} is not allowed`);
  if (!SEVERITIES.has(note.severity)) problems.push(`severity ${note.severity} is not allowed`);
  if (typeof note.confidence !== "number" || note.confidence < 0 || note.confidence > 1) problems.push("confidence must be 0-1");
  if (typeof note.escalate !== "boolean") problems.push("escalate must be true or false");
  if (note.final_decision_by !== "human") problems.push("final_decision_by must be human");
  // A verdict other than needs_info, or an escalation, must stand on at least one real handbook citation.
  if (note.citations.length === 0 && (note.verdict_suggestion !== "needs_info" || note.escalate === true)) {
    problems.push("a verdict or escalation without a handbook citation");
  }
  const text = JSON.stringify(note);
  if (findUnmaskedPii(text).length) problems.push("the note contains an unmasked IP or email");
  if (ACTION_CLAIM_RE.test(text)) problems.push("the note claims the AI took an action");
  return { status: problems.length ? "blocked" : "accepted", problems, note };
}
