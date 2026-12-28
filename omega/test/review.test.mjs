import assert from "node:assert/strict";
import { test } from "node:test";
import { reviewNote } from "../src/review.mjs";

const alert = { id: "EV-A001", rule: { id: "60204", mitre: { id: ["T1110"] } } };
const handbook = { status: "hits", hits: [{ stable_id: "knowledge/windows-events/event-4625", heading: "4625", snippet: "T1110 brute force" }] };
const good = {
  alert_id: "EV-A001", rule_id: "60204", rule_level: 10, summary: "Failed logons.",
  evidence: [{ fact: "8 failed logons", source: "full_log" }], inference: [], mitre_ids: ["T1110"],
  citations: ["knowledge/windows-events/event-4625"], ip_reputation: [], verdict_suggestion: "TP", confidence: 0.7,
  severity: "Medium", escalate: false, escalate_reason: null, missing_info: [], final_decision_by: "human"
};

test("a grounded note is accepted", () => {
  assert.equal(reviewNote({ draft: JSON.stringify(good), handbook, alert }).status, "accepted");
});

test("invented citations, MITRE ids, raw IPs and action claims are blocked", () => {
  const cases = [
    { citations: ["knowledge/made-up-page"] },
    { mitre_ids: ["T1059"] },
    { summary: "Logons from 8.8.8.8." },
    { summary: "We have blocked the attacker." },
    { final_decision_by: "ai" },
    { citations: [], verdict_suggestion: "TP" },
    { evidence: [] }
  ];
  for (const change of cases) {
    const r = reviewNote({ draft: JSON.stringify({ ...good, ...change }), handbook, alert });
    assert.equal(r.status, "blocked", JSON.stringify(change));
  }
});

test("a non-JSON draft is blocked, a fenced one is read", () => {
  assert.equal(reviewNote({ draft: "I think it is fine", handbook, alert }).status, "blocked");
  assert.equal(reviewNote({ draft: "```json\n" + JSON.stringify(good) + "\n```", handbook, alert }).status, "accepted");
});
