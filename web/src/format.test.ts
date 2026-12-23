import assert from "node:assert/strict";
import { test } from "node:test";
import { health, isProblem } from "./format.ts";

test("health follows the error rate, and is unknown without one", () => {
  assert.deepEqual([null, 0, 0.049, 0.05, 0.099, 0.1, 1].map(health), ["unknown", "ok", "ok", "warning", "warning", "critical", "critical"]);
  assert.deepEqual([null, 0.049, 0.05].map(isProblem), [false, false, true]);
});
