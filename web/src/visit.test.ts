import assert from "node:assert/strict";
import { test } from "node:test";
import type { Trace, VisitRequest } from "./api.ts";
import { buildTree } from "./trace.ts";
import { countOthers, groupByPage, joinVisit, micros, pageFacts, spread, visitLength } from "./visit.ts";

const at = (ms: number) => new Date(Date.parse("2026-03-10T12:00:00Z") + ms).toISOString();
const request = (n: number, ms: number, path: string, more: Partial<VisitRequest> = {}): VisitRequest => ({
  time: at(ms), traceId: `t${n}`, spanId: "b", name: `GET ${path}`, service: "web", host: "example.com", method: "GET", path, status: 200, durationUs: 40_000, error: false, page: !path.includes("."), ...more,
});
const trace = (r: VisitRequest, early = 1): Trace => {
  const span = { service: "proxy", name: "GET", kind: "server", start: "", offsetUs: 0, durationUs: 42_000, error: false, errorStart: false, status: "Unset", statusMessage: "", missingParent: false, attributes: {}, resource: {}, events: [], links: [] };
  const spans = [{ ...span, id: "a", parentId: "" }, { ...span, id: "b", parentId: "a", service: r.service, name: r.name, offsetUs: early * 1000, durationUs: r.durationUs }];
  return { id: r.traceId, service: "proxy", name: "GET", start: at(Date.parse(r.time) - Date.parse(at(0)) - early), durationUs: 42_000, spanCount: 2, errorCount: 0, environment: "", spans };
};

test("files go with the latest page on the same host", () => {
  const bread = { host: "bread.example.com", service: "bread" };
  const groups = groupByPage([request(1, 0, "/early.css"), request(2, 10, "/"), request(3, 20, "/", bread), request(4, 30, "/late.png"), request(5, 40, "/rye.png", bread), request(6, 50, "/x.js", { host: "cdn.example.com" })]);
  assert.deepEqual(groups.map((g) => [g.page?.traceId, g.files.map((f) => f.traceId).join(" ")]), [[undefined, "t1"], ["t2", "t4"], ["t3", "t5 t6"]]);
  assert.deepEqual(groupByPage([]), []);
});

test("a visit is drawn on one axis with long waits cut short", () => {
  const requests = [request(1, 0, "/"), request(2, 60, "/a.css"), request(3, 90_000, "/about"), request(4, 100_000, "/late.png")];
  const joined = joinVisit(groupByPage(requests), requests.slice(0, 3).map((r) => trace(r)));
  const { roots, missing } = buildTree(joined.spans);
  assert.deepEqual(roots.map((r) => [r.spans[0]!.name, r.children.map((c) => c.spans[0]!.name).join(", ")]), [["1. /", "GET /, GET /a.css"], ["2. /about", "GET /about, GET /late.png"]]);
  assert.equal(missing.length, 0);
  assert.deepEqual(joined.folded, ["page-0", "t2/a", "page-1"]);
  assert.deepEqual([...joined.waits].map(([id, w]) => [id, w.text]), [["page-1", "1 min 30 s"], ["request-t4", "10 s"]]);
  const offset = (id: string) => joined.spans.find((s) => s.id === id)!.offsetUs;
  assert.equal(offset("t1/a"), 0);
  assert.equal(offset("page-0"), 1000);
  assert.equal(offset("t2/a"), 60_000);
  assert.ok(offset("page-1") > 101_000 && offset("page-1") < 130_000);
  assert.ok(joined.total < 250_000);
  assert.ok(joined.spans.every((s) => s.offsetUs >= 0 && s.offsetUs + s.durationUs <= joined.total));
  assert.equal(joined.origins.get("t2/b")!.span!.name, "GET /a.css");
  assert.equal(joined.origins.get("page-1")!.request.traceId, "t3");
});

test("short waits are drawn as long as they were, and an empty visit is fine", () => {
  assert.equal(joinVisit(groupByPage([request(1, 0, "/"), request(2, 300, "/a.css")]), []).waits.size, 0);
  assert.equal(joinVisit([], []).total, 1);
});

test("lengths, times and counts read well", () => {
  assert.deepEqual([200, 8_000, 60_000, 95_000, 3_600_000, 7_500_000].map(visitLength), ["<1 s", "8 s", "1 min", "1 min 35 s", "1 h", "2 h 5 min"]);
  assert.equal(micros("2026-03-10T12:00:00.123456789Z") - micros("2026-03-10T12:00:00Z"), 123_456);
  assert.equal(countOthers([request(1, 0, "/a.css")]), "1 file");
  assert.equal(countOthers([request(1, 0, "/a.css"), request(2, 0, "/old", { page: false })]), "2 other requests");
});

test("circles on the timeline keep apart and stay inside it", () => {
  assert.deepEqual(spread([0, 2, 200, 300], 300, 28), [0, 28, 200, 300]);
  assert.deepEqual(spread([0, 290, 295, 300], 300, 28), [0, 244, 272, 300]);
  assert.deepEqual(spread([0, 0, 0, 40], 60, 28), [0, 20, 40, 60]);
  assert.deepEqual(spread([0], 300, 28), [0]);
  assert.deepEqual(spread([], 300, 28), []);
});

test("what a page reported is told in one line, without the parts that are missing", () => {
  assert.deepEqual(pageFacts({ visibleMs: 65_000, load: { firstByteMs: 20, largestPaintMs: 310, finishedMs: 1240 }, clicks: [] }), ["On screen for 1 min 5 s", "main content after 310 ms", "fully loaded after 1.2 s"]);
  assert.deepEqual(pageFacts({ visibleMs: 0, load: { firstByteMs: 20, largestPaintMs: 0, finishedMs: 0 }, clicks: [] }), []);
});
