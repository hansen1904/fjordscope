import assert from "node:assert/strict";
import { test } from "node:test";
import { buildQuery, type Filter, selector } from "./metricsql.ts";

const f = (label: string, value: string, exclude = false): Filter => ({ label, value, exclude });

test("histogram quantile keeps le and the group labels", () => {
  assert.equal(
    buildQuery({ name: "d", type: "histogram" }, "p95", ["svc"], [f("a", "x")], 900),
    'histogram_quantile(0.95, sum by (le, svc) (rate(d_bucket{a="x"}[60s])))',
  );
});

test("histogram average divides sum by count", () => {
  assert.equal(buildQuery({ name: "d", type: "histogram" }, "mean", [], [], 900), "sum (rate(d_sum[60s])) / sum (rate(d_count[60s]))");
});

test("counter uses a rate window that follows the range", () => {
  assert.equal(buildQuery({ name: "o_total", type: "counter" }, "sum", [], [], 86400), "sum (rate(o_total[720s]))");
});

test("unusual names are quoted and several values become an escaped regex", () => {
  assert.equal(
    buildQuery({ name: "a.b", type: "gauge" }, "avg", ["s.n"], [f("s.n", 'q"'), f("k", "1.5"), f("k", "2"), f("z", "n", true)], 900),
    String.raw`avg by ("s.n") ({__name__="a.b", "s.n"="q\"", k=~"1\\.5|2", z!="n"})`,
  );
});

test("the environment is matched under any of its labels", () => {
  const filters = [{ label: "a", value: "1", exclude: false }];
  assert.equal(selector("up", filters, { labels: ["env", "stage"], value: "prod" }), 'up{a="1", env="prod" or a="1", stage="prod"}');
  assert.equal(selector("up", [], { labels: ["env", "stage"], value: "" }), 'up{env="", stage=""}');
  assert.equal(selector("up", [], undefined), "up");
});
