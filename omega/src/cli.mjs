#!/usr/bin/env node
// soc-shift: the AI SOC Worker's shift on Omega.
//
//   node src/cli.mjs start  EV-A001 EV-A003 ...   queue alerts and work the shift
//   node src/cli.mjs start  --since 2026-11-11T00:00:00Z [--min-level 7] [--limit 20]
//   node src/cli.mjs add    EV-A010 | --file new-alert.json   hand the shift a new task (works while stopped)
//   node src/cli.mjs resume                       carry on after a stop (Ctrl+C, kill -9, crash)
//   node src/cli.mjs status                       what is done, what is left
//
// Options: --state <dir> (default .shift-state)  --offline (no LLM, no keys)
import { resolve } from "node:path";
import { createModel } from "./model.mjs";
import { addAlertFile, buildSources, enqueue, readQueue, runShift, writeReport } from "./shift.mjs";

const argv = process.argv.slice(2);
const command = argv[0];
const flag = (name) => argv.includes(name);
const option = (name, fallback) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : fallback;
};
const VALUE_OPTIONS = new Set(["--state", "--since", "--min-level", "--limit", "--file"]);
const positional = argv.slice(1).filter((a, i, all) => !a.startsWith("--") && !VALUE_OPTIONS.has(all[i - 1]));
const stateDir = resolve(option("--state", process.env.SHIFT_STATE ?? ".shift-state"));

// Ctrl+C stops the shift at once, like a crash would. Every finished step is already on disk.
process.on("SIGINT", () => {
  console.log(`\nStopped. Run "node src/cli.mjs resume${flag("--offline") ? " --offline" : ""} --state ${stateDir}" to finish the shift.`);
  process.exit(130);
});

// Test hook for the stop/resume demo: SOC_SHIFT_HANG_AT=<alertId>:<step> makes that step never return,
// so the demo can kill the process in the middle of a step.
const hangAt = process.env.SOC_SHIFT_HANG_AT;
const hooks = hangAt
  ? {
      beforeStep: async (step, alertId) => {
        if (`${alertId}:${step}` === hangAt) {
          console.log(`  (test hook) ${step} for ${alertId} hangs now`);
          await new Promise(() => setInterval(() => {}, 1000));
        }
      }
    }
  : undefined;

async function main() {
  switch (command) {
    case "start": {
      let ids = positional;
      const since = option("--since");
      if (since) ids = await buildSources(stateDir).alerts.since(since, Number(option("--min-level", 3)), Number(option("--limit", 20)));
      if (!ids.length) throw new Error("give alert ids, or --since <ISO time>");
      const added = enqueue(stateDir, ids);
      console.log(`Queued ${added.length} alert(s) in ${stateDir}`);
      await runShift({ stateDir, model: createModel({ offline: flag("--offline") }), hooks });
      break;
    }
    case "add": {
      const file = option("--file");
      const added = file ? addAlertFile(stateDir, resolve(file)) : enqueue(stateDir, positional);
      console.log(added.length ? `Added to the shift: ${added.join(", ")}` : "Nothing new to add.");
      console.log(`Run "node src/cli.mjs resume${flag("--offline") ? " --offline" : ""} --state ${stateDir}" to work it.`);
      break;
    }
    case "resume":
      await runShift({ stateDir, model: createModel({ offline: flag("--offline") }), hooks });
      break;
    case "status": {
      const queue = readQueue(stateDir);
      if (!queue) return console.log(`No shift in ${stateDir}.`);
      for (const a of queue.alerts) console.log(`${a.id.padEnd(10)} ${a.status.padEnd(8)} ${a.review ?? ""} ${a.verdict ?? ""} ${a.error ?? ""}`);
      writeReport(stateDir, queue);
      break;
    }
    default:
      console.log("usage: node src/cli.mjs start|add|resume|status [alert ids] [--since ISO] [--file alert.json] [--state dir] [--offline]");
      process.exitCode = command ? 2 : 0;
  }
}

main().catch((error) => {
  console.error(`error: ${error.message}`);
  process.exit(1);
});
