// The live path, without a real key: Omega's OpenAI provider talks to a local fake Responses API, so this
// checks that the masked facts reach the model and that the model's JSON note goes through the reviewer.
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { startFakeResponsesServer } from "./fake-responses-server.mjs";
import { createModel } from "../src/model.mjs";
import { buildSources } from "../src/shift.mjs";
import { triageAlert } from "../src/triage.mjs";

test("live model path: only masked data is sent, and the note is reviewed", async () => {
  const note = {
    alert_id: "EV-A001", rule_id: "60204", rule_level: 10, summary: "Failed network logons against <USER-1>.",
    evidence: [{ fact: "8 failed logons from <IP-2>", source: "full_log" }], inference: [], mitre_ids: ["T1110"],
    citations: [], ip_reputation: [], verdict_suggestion: "needs_info", confidence: 0.4, severity: "Medium",
    escalate: false, escalate_reason: null, missing_info: ["handbook not reachable"], final_decision_by: "human"
  };
  const server = await startFakeResponsesServer(() => JSON.stringify(note));
  try {
    const env = { OPENAI_API_KEY: "sk-test", OPENAI_BASE_URL: server.baseUrl, OMEGA_MODEL: "openai:gpt-5.4-mini" };
    Object.assign(process.env, env);
    const stateDir = mkdtempSync(join(tmpdir(), "soc-live-"));
    const run = await triageAlert({ stateDir, alertId: "EV-A001", sources: buildSources(stateDir, {}), model: createModel({ env }) });
    assert.equal(run.status, "succeeded");
    const review = run.steps.find((s) => s.nodeId === "review_note").output.content;
    assert.equal(review.status, "accepted", review.problems.join("; "));
    const sent = JSON.stringify(server.requests.map((r) => r.body));
    assert.ok(sent.includes("<USER-1>"));
    for (const raw of ["alice", "203.0.113.45", "lab-ws01"]) assert.ok(!sent.includes(raw), `raw value reached the model: ${raw}`);
  } finally {
    await server.close();
  }
});
