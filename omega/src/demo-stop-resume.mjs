// The Track 1 test, end to end and keyless: start a shift, stop it halfway with SIGKILL, hand it a NEW
// alert while it is down, resume, and check that the whole job is finished with nothing done twice.
//
//   npm run demo                       offline (no LLM, no keys)
//   npm run demo -- --live             the real note writer (needs OPENAI_API_KEY)
//
// HANDBOOK_DIR=../../ai-soc-handbook (a local clone) gives real KSOR citations offline.
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const CLI = fileURLToPath(new URL("./cli.mjs", import.meta.url));
const NEW_ALERT = fileURLToPath(new URL("../examples/new-alert-LIVE-0001.json", import.meta.url));
const live = process.argv.includes("--live");
const mode = live ? [] : ["--offline"];
const state = process.env.SHIFT_STATE ?? mkdtempSync(join(tmpdir(), "soc-shift-"));
const SHIFT = ["EV-A001", "EV-A002", "EV-A007", "EV-A013", "EV-A033"];
const STOP_AT = "EV-A007:handbook_search"; // the 3rd alert, in the middle of its 3rd step

function run(args, env = {}, { killWhen } = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [CLI, ...args, "--state", state, ...mode], {
      env: { ...process.env, NODE_NO_WARNINGS: "1", ...env },
      stdio: ["ignore", "pipe", "pipe"]
    });
    let out = "";
    const onData = (chunk) => {
      out += chunk;
      process.stdout.write(chunk);
      if (killWhen && out.includes(killWhen) && child.exitCode === null) child.kill("SIGKILL");
    };
    child.stdout.on("data", onData);
    child.stderr.on("data", onData);
    child.on("exit", (code, signal) => resolve({ code, signal, out }));
  });
}

const count = (text, re) => (text.match(re) ?? []).length;

console.log(`State folder: ${state}\n\n=== 1. Start the shift (${SHIFT.length} alerts) ===`);
const first = await run(["start", ...SHIFT], { SOC_SHIFT_HANG_AT: STOP_AT }, { killWhen: "hangs now" });
console.log(`\n>>> Shift killed with ${first.signal} in the middle of ${STOP_AT.replace(":", " / ")}.`);

console.log("\n=== 2. A new task arrives while the worker is down ===");
await run(["add", "--file", NEW_ALERT]);

console.log("\n=== 3. Resume ===");
const second = await run(["resume"]);

const queue = JSON.parse(readFileSync(join(state, "shift.json"), "utf8"));
const done = queue.alerts.filter((a) => a.status === "done").map((a) => a.id);
const all = first.out + second.out;
const checks = [
  ["every alert finished, the new one included", done.length === SHIFT.length + 1 && done.includes("LIVE-0001")],
  ["alerts finished before the stop were not run again", ["EV-A001", "EV-A002"].every((id) => count(all, new RegExp(`fetch_and_mask\\s+${id}:`, "g")) === 1)],
  ["the stopped alert resumed at its next step (no second fetch)", count(all, /fetch_and_mask\s+EV-A007:/g) === 1 && second.out.includes("resuming EV-A007 from checkpoint: next [handbook_search]")],
  ["each alert has a reviewed note on disk", [...SHIFT, "LIVE-0001"].every((id) => existsSync(join(state, "alerts", id, "note.masked.json")))],
  ["no note was blocked by the reviewer", queue.alerts.every((a) => a.review === "accepted")]
];
console.log("\n=== Result ===");
for (const [name, ok] of checks) console.log(`${ok ? "PASS" : "FAIL"}  ${name}`);
console.log(`\nReport: ${join(state, "SHIFT_REPORT.md")}`);
process.exitCode = checks.every(([, ok]) => ok) ? 0 : 1;
