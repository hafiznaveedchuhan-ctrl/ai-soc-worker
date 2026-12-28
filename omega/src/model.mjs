// The note writer's model.
//   live:    OMEGA_MODEL (default openai:gpt-5.4-mini, the model the Python worker uses) with OPENAI_API_KEY.
//   offline: a scripted writer (no LLM, no key). It only restates what the masked alert and the handbook
//            say and always suggests needs_info, so a judge can run the stop/resume test from a clean clone.
import { createProviderFromModel } from "@future-agi/omega-core";
import { functionModel } from "@future-agi/omega-core/testing";

export const DEFAULT_MODEL = "openai:gpt-5.4-mini";

function section(text, label, nextLabel) {
  const start = text.indexOf(label);
  if (start < 0) return undefined;
  const from = text.indexOf("\n", start) + 1;
  const end = nextLabel ? text.indexOf(nextLabel, from) : text.length;
  const body = text.slice(from, end < 0 ? text.length : end).trim();
  try {
    return JSON.parse(body);
  } catch {
    return undefined;
  }
}

const severityFor = (level) => (level >= 12 ? "High" : level >= 7 ? "Medium" : "Low");

export function offlineNote(userText) {
  const alert = section(userText, "MASKED ALERT", "IP CONTEXT:") ?? {};
  const rep = section(userText, "IP REPUTATION", "HANDBOOK SEARCH") ?? [];
  const handbook = section(userText, "HANDBOOK SEARCH", "Write the triage note") ?? { hits: [] };
  const rule = alert.rule ?? {};
  const hits = handbook.hits ?? [];
  const evidence = [{ fact: `Wazuh rule ${rule.id} (level ${rule.level}): ${rule.description}`, source: "rule.id" }];
  if (alert.full_log) evidence.push({ fact: String(alert.full_log).slice(0, 300), source: "full_log" });
  const eventId = alert.data?.win?.system?.eventID;
  if (eventId) evidence.push({ fact: `Windows event ${eventId}`, source: "data.win.system.eventID" });
  return {
    alert_id: alert.id,
    rule_id: String(rule.id),
    rule_level: rule.level,
    summary: `${rule.description} on ${alert.agent?.name ?? "an agent"} at ${alert.timestamp}. Offline scripted note: an analyst must review.`,
    evidence,
    inference: [],
    mitre_ids: rule.mitre?.id ?? [],
    citations: hits.slice(0, 2).map((h) => h.stable_id),
    ip_reputation: rep.map((r) => ({ token: r.token, is_public: r.is_public, abuse_confidence_score: r.abuse_confidence_score })),
    verdict_suggestion: "needs_info",
    confidence: 0.3,
    severity: severityFor(rule.level ?? 0),
    escalate: false,
    escalate_reason: null,
    missing_info: ["offline mode: no LLM judgement was made", ...(hits.length ? [] : ["no handbook page matched this rule"])],
    final_decision_by: "human"
  };
}

export function createModel({ offline = false, env = process.env } = {}) {
  if (offline) {
    return functionModel({
      id: "offline-scripted-writer",
      respond: (request) => ({ content: JSON.stringify(offlineNote(request.messages.findLast((m) => m.role === "user").content)) })
    });
  }
  const spec = env.OMEGA_MODEL ?? DEFAULT_MODEL;
  if (spec.startsWith("openai:") && !env.OPENAI_API_KEY) {
    throw new Error("OPENAI_API_KEY is not set. Set it, or run with --offline for the keyless demo.");
  }
  return createProviderFromModel(spec);
}
