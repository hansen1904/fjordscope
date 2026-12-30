import assert from "node:assert/strict";
import { test } from "node:test";
import type { Span } from "./api.ts";
import { ancestors, buildTree, compareToUsual, flameRows, serviceTimes, startCollapsed, timeTicks, treeRows, usualDurations } from "./trace.ts";

const span = (id: string, parentId: string, offsetUs: number, durationUs: number, more: Partial<Span> = {}): Span => ({
  id, parentId, offsetUs, durationUs, service: "web", name: id, start: "", error: false, errorStart: false, kind: "server", status: "Unset",
  statusMessage: "", missingParent: false, attributes: {}, resource: {}, events: [], links: [], ...more,
});
const query = (id: string, at: number, more: Partial<Span> = {}) => span(id, "root", at, 5, { name: "SELECT", kind: "client", ...more });
const ids = (rows: { entry: { id: string } }[]) => rows.map((r) => r.entry.id).join(" ");

test("repeated calls are grouped, but not when one failed", () => {
  const root = span("root", "", 0, 100);
  const ok = buildTree([root, query("a", 1), query("b", 10), query("c", 20), span("z", "root", 30, 5)]);
  assert.equal(ids(treeRows(ok.roots, startCollapsed(ok.roots, 5))), "root group-a z");
  assert.equal(ids(treeRows(ok.roots, new Set())), "root group-a a b c z");
  assert.deepEqual(ancestors(ok.roots, "b"), ["root", "group-a"]);
  const failed = buildTree([root, query("a", 1), query("b", 10, { error: true }), query("c", 20)]);
  assert.equal(ids(treeRows(failed.roots, new Set())), "root a b c");
});

test("spans without a stored parent, or with a circular one, are still shown", () => {
  const tree = buildTree([span("root", "", 0, 9), span("lost", "gone", 1, 2, { missingParent: true }), span("x", "y", 2, 1), span("y", "x", 3, 1)]);
  assert.equal(ids(treeRows(tree.roots, new Set())), "root");
  assert.equal(ids(treeRows(tree.missing, new Set())), "lost x y");
  assert.equal(tree.order.length, 4);
});

test("parallel spans get their own flame graph rows", () => {
  const tree = buildTree([span("root", "", 0, 100), span("a", "root", 0, 50), span("b", "root", 20, 50), span("c", "root", 60, 10)]);
  const rows = Object.fromEntries(flameRows(tree.roots, () => false).map((p) => [p.entry.id, p.row]));
  assert.deepEqual(rows, { root: 0, a: 1, b: 2, c: 1 });
});

test("time is counted where it was spent, and calls outside the trace are listed", () => {
  const times = serviceTimes([
    span("root", "", 0, 100, { error: true }),
    span("pay", "root", 10, 80, { service: "pay", error: true }),
    span("call", "pay", 20, 60, { service: "pay", kind: "client", error: true, errorStart: true, attributes: { "server.address": "card.example" } }),
    span("db", "pay", 80, 5, { service: "pay", kind: "client", attributes: { "db.system.name": "postgresql", "server.address": "db" } }),
  ]);
  assert.deepEqual(times.map((t) => [t.service, t.external, t.spans, t.started, t.passed, t.selfUs]), [
    ["pay", undefined, 3, 1, 1, 80],
    ["pay", "card.example", 1, 1, 0, 60],
    ["web", undefined, 1, 0, 1, 20],
  ]);
});

test("axis marks are round and stay inside the range", () => {
  assert.deepEqual(timeTicks(0, 2_150_000, 5), [0, 500_000, 1_000_000, 1_500_000, 2_000_000]);
  assert.deepEqual(timeTicks(130, 150, 2), [130, 140, 150]);
});

test("a span is compared with the usual time of the same operation", () => {
  const text = (us: number, usual: number) => compareToUsual(us, usual).text;
  assert.equal(text(1_170_000, 84_000), "14× slower");
  assert.equal(text(3_000, 2_000), "1.5× slower");
  assert.equal(text(2_000, 10_000), "5× faster");
  assert.equal(text(110_000, 100_000), "as usual");
  assert.equal(text(900, 100), "as usual");
  assert.equal(text(5_000, 0), "5000× slower");
  const usual = usualDurations([{ service: "web", name: "GET /", kind: "server", p50Us: 5 }]);
  assert.equal(usual(span("a", "", 0, 9, { name: "GET /" })), 5);
  assert.equal(usual(span("a", "", 0, 9, { name: "GET /", kind: "client" })), undefined);
});
