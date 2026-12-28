// Track 1's test: stop the shift halfway (SIGKILL), give it a new task, resume. Everything finishes once.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

test("killed halfway, handed a new alert, resumed: the whole shift finishes with nothing run twice", () => {
  const demo = fileURLToPath(new URL("../src/demo-stop-resume.mjs", import.meta.url));
  const r = spawnSync(process.execPath, [demo], { encoding: "utf8", timeout: 120_000, env: { ...process.env, NODE_NO_WARNINGS: "1" } });
  assert.equal(r.status, 0, r.stdout.slice(-2000) + r.stderr);
  assert.equal((r.stdout.match(/^PASS /gm) ?? []).length, 5);
});
