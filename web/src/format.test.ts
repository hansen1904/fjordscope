import assert from "node:assert/strict";
import { test } from "node:test";
import { aboveSince, health, isProblem } from "./format.ts";

test("health follows the error rate, and is unknown without one", () => {
  assert.deepEqual([null, 0, 0.049, 0.05, 0.099, 0.1, 1].map(health), ["unknown", "ok", "ok", "warning", "warning", "critical", "critical"]);
  assert.deepEqual([null, 0.049, 0.05].map(isProblem), [false, false, true]);
});

test("the start of a problem is the last time the error rate went above the limit", () => {
  const since = (...v: number[]) => aboveSince(v.map((x, t) => ({ t, v: x })), 0.05);
  assert.deepEqual(since(0, 0.2, 0, 0.1, 0.2), { since: 3, now: true });
  assert.deepEqual(since(0, 0.2, 0.1, 0), { since: 1, now: false });
  assert.deepEqual(since(0.2, 0.2), { since: null, now: true });
  assert.equal(since(0, 0.01), null);
});
