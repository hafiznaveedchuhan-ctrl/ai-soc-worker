// The JavaScript masking must give exactly what the Python worker's soc_shared masking gives.
// Expected output (and the raw input) were produced by backend/packages/soc-shared (mask_alert) on all 40 eval alerts.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { DEFAULT_ALERTS_DIR } from "../src/sources.mjs";
import { MaskMap, classifyIp, findUnmaskedPii, maskAlert, unmask } from "../src/masking.mjs";

const expected = JSON.parse(readFileSync(new URL("./fixtures/python-masking-expected.json", import.meta.url), "utf8"));
const sortKeys = (o) => (Array.isArray(o) ? o.map(sortKeys) : o && typeof o === "object" ? Object.fromEntries(Object.keys(o).sort().map((k) => [k, sortKeys(o[k])])) : o);

test("same masking as the Python worker on all 40 eval alerts", () => {
  assert.equal(Object.keys(expected).length, 40);
  for (const [id, want] of Object.entries(expected)) {
    const raw = want.raw; // the alert exactly as wazuh-mcp returns it (pydantic model_dump)
    const map = new MaskMap();
    const got = maskAlert(raw, map);
    assert.deepEqual(sortKeys(got.payload), sortKeys(want.payload), id);
    assert.deepEqual(sortKeys(got.ipContext), sortKeys(want.ip), id);
    assert.deepEqual(got.droppedFields, want.dropped, id);
    assert.deepEqual(findUnmaskedPii(JSON.stringify(got.payload)), [], id);
  }
});

test("the mask map round-trips and unmasks for the analyst", () => {
  const map = new MaskMap();
  const masked = maskAlert(JSON.parse(readFileSync(`${DEFAULT_ALERTS_DIR}/EV-A001.json`, "utf8")), map);
  const again = new MaskMap(map.toJSON());
  assert.match(unmask(masked.payload.full_log, again), /LAB\\alice from 203\.0\.113\.45/);
  assert.equal(again.tokenFor("USER", "alice"), "<USER-1>");
});

test("only global addresses are public", () => {
  assert.equal(classifyIp("8.8.8.8"), "public");
  assert.equal(classifyIp("10.1.2.3"), "private 10.0.0.0/8");
  assert.equal(classifyIp("203.0.113.9"), "special documentation");
  assert.equal(classifyIp("127.0.0.1"), "special loopback");
  assert.equal(classifyIp("not-an-ip"), "invalid");
});
