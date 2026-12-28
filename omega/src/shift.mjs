// The job: work one SOC shift's alert queue to the end. The queue and every alert's checkpoint live in a
// state folder, so a shift that is stopped at any moment (Ctrl+C, kill -9, a crash, a closed laptop)
// picks up where it stopped: finished alerts are skipped, and a half-done alert resumes at its next step.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { alertSource, handbookSource, reputationSource } from "./sources.mjs";
import { triageAlert } from "./triage.mjs";

const queueFile = (stateDir) => join(stateDir, "shift.json");

export function readQueue(stateDir) {
  return existsSync(queueFile(stateDir)) ? JSON.parse(readFileSync(queueFile(stateDir), "utf8")) : undefined;
}

function saveQueue(stateDir, queue) {
  mkdirSync(stateDir, { recursive: true });
  queue.updatedAt = new Date().toISOString();
  writeFileSync(`${queueFile(stateDir)}.tmp`, JSON.stringify(queue, null, 2));
  renameSync(`${queueFile(stateDir)}.tmp`, queueFile(stateDir));
}

/** Add alert ids to the shift (new ones go to the end; ids already queued are left as they are). */
export function enqueue(stateDir, alertIds) {
  const queue = readQueue(stateDir) ?? { createdAt: new Date().toISOString(), alerts: [] };
  const known = new Set(queue.alerts.map((a) => a.id));
  const added = [];
  for (const id of alertIds) {
    if (known.has(id)) continue;
    queue.alerts.push({ id, status: "queued" });
    known.add(id);
    added.push(id);
  }
  saveQueue(stateDir, queue);
  return added;
}

/** A new alert handed over as a JSON file (the "new task" a judge gives live). */
export function addAlertFile(stateDir, file) {
  const alert = JSON.parse(readFileSync(file, "utf8"));
  if (!alert?.id || !alert?.rule) throw new Error(`${file} is not a Wazuh alert (needs id and rule)`);
  mkdirSync(join(stateDir, "incoming"), { recursive: true });
  writeFileSync(join(stateDir, "incoming", `${alert.id}.json`), JSON.stringify(alert, null, 2));
  return enqueue(stateDir, [alert.id]);
}

export function buildSources(stateDir, env = process.env) {
  const alerts = alertSource(env);
  return {
    alerts: {
      kind: alerts.kind,
      since: alerts.since,
      async get(id) {
        const incoming = join(stateDir, "incoming", `${id}.json`);
        return existsSync(incoming) ? JSON.parse(readFileSync(incoming, "utf8")) : alerts.get(id);
      }
    },
    reputation: reputationSource(env),
    handbook: handbookSource(env)
  };
}

/** Work the queue until every alert is done. Safe to call again after any stop: it resumes. */
export async function runShift({ stateDir, model, sources = buildSources(stateDir), log = console.log, hooks }) {
  const queue = readQueue(stateDir);
  if (!queue?.alerts?.length) throw new Error(`no alerts queued in ${stateDir}`);
  const left = queue.alerts.filter((a) => a.status !== "done");
  log(`Shift: ${queue.alerts.length} alerts, ${queue.alerts.length - left.length} done, ${left.length} to go. Model ${model.id}.`);
  log(`Sources: alerts=${sources.alerts.kind}; ip=${sources.reputation.kind}; handbook=${sources.handbook.kind}`);
  for (const entry of left) {
    log(`\n[${queue.alerts.indexOf(entry) + 1}/${queue.alerts.length}] ${entry.id}${entry.status === "running" ? " (was stopped here, resuming)" : ""}`);
    entry.status = "running";
    entry.startedAt ??= new Date().toISOString();
    saveQueue(stateDir, queue);
    try {
      const run = await triageAlert({ stateDir, alertId: entry.id, sources, model, log, hooks });
      if (run.status !== "succeeded") throw new Error(`workflow ${run.status}: ${run.error ?? ""}`);
      const review = run.steps.find((s) => s.nodeId === "review_note")?.output?.content ?? {};
      Object.assign(entry, {
        status: "done",
        finishedAt: new Date().toISOString(),
        review: review.status,
        verdict: review.note?.verdict_suggestion ?? null,
        severity: review.note?.severity ?? null,
        escalate: review.note?.escalate ?? null,
        problems: review.problems ?? []
      });
    } catch (error) {
      // A failed alert does not stop the shift. It stays in the queue for the next run and the report.
      Object.assign(entry, { status: "failed", error: String(error?.message ?? error).slice(0, 300) });
      log(`  FAILED ${entry.id}: ${entry.error}`);
    }
    saveQueue(stateDir, queue);
  }
  writeReport(stateDir, queue);
  const done = queue.alerts.filter((a) => a.status === "done").length;
  log(`\nShift finished: ${done}/${queue.alerts.length} alerts triaged. Report: ${join(stateDir, "SHIFT_REPORT.md")}`);
  return queue;
}

export function writeReport(stateDir, queue = readQueue(stateDir)) {
  const rows = queue.alerts.map(
    (a) =>
      `| ${a.id} | ${a.status} | ${a.review ?? "-"} | ${a.verdict ?? "-"} | ${a.severity ?? "-"} | ${a.escalate == null ? "-" : a.escalate ? "yes" : "no"} | ${(a.problems ?? []).join("; ") || a.error || ""} |`
  );
  const text = [
    "# SOC shift report",
    "",
    `Updated ${new Date().toISOString()}. Every note is a suggestion: a human analyst makes the final decision.`,
    "",
    "| Alert | Job | Review | Verdict | Severity | Escalate | Notes |",
    "|---|---|---|---|---|---|---|",
    ...rows,
    "",
    "Masked notes: `alerts/<id>/note.masked.json`. The analyst's unmasked copy: `alerts/<id>/note.for-analyst.json` (local only).",
    ""
  ].join("\n");
  writeFileSync(join(stateDir, "SHIFT_REPORT.md"), text);
}
