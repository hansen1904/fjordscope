import assert from "node:assert/strict";
import { test } from "node:test";
import type { KubeResource } from "./api";
import { compareKube, cores, kubeCounts, matchesKube, podsOf, share, telemetryFilters } from "./kubeResources.ts";

const make = (more: Partial<KubeResource>): KubeResource => ({
  kind: "pod", cluster: "", namespace: "shop", name: "web-1", status: "Running", health: "ok", node: "n1", workloadKind: "Deployment", workload: "web",
  ready: 1, desired: 1, pods: 0, restarts: 0, recentRestarts: 0, cpu: 0.1, cpuLimit: null, memory: 100, memoryLimit: 200, services: [], ...more,
});
const web = make({});
const broken = make({ name: "pay-1", workload: "pay", health: "critical", node: "n2", services: [{ name: "payment", environment: "prod" }] });
const restarted = make({ name: "zoo-1", workload: "zoo", recentRestarts: 2, restarts: 9, namespace: "other" });
const deployment = make({ kind: "deployment", name: "web", node: "", workload: "" });
const all = [web, broken, restarted, deployment];

test("filters combine, and only those the kind has are used", () => {
  const names = (kind: "pod" | "deployment", filters: { field: string; value: string }[], text = "") => all.filter((r) => matchesKube(r, kind, filters, text)).map((r) => r.name);
  assert.deepEqual(names("pod", []), ["web-1", "pay-1", "zoo-1"]);
  assert.deepEqual(names("pod", [{ field: "node", value: "n1" }, { field: "namespace", value: "shop" }]), ["web-1"]);
  assert.deepEqual(names("deployment", [{ field: "node", value: "n2" }]), ["web"]);
  assert.deepEqual(names("pod", [], "PAYMENT shop"), ["pay-1"]);
});

test("a facet counts what picking another value would show, and keeps a chosen value", () => {
  assert.deepEqual(kubeCounts(all, "pod", [{ field: "node", value: "gone" }], "", "node"), [{ value: "n1", count: 2 }, { value: "n2", count: 1 }, { value: "gone", count: 0 }]);
  assert.deepEqual(kubeCounts(all, "pod", [], "", "health").map((v) => v.value), ["critical", "ok"]);
});

test("problems come first, then recent restarts", () => {
  assert.deepEqual([web, restarted, broken].sort(compareKube("problems")).map((r) => r.name), ["pay-1", "zoo-1", "web-1"]);
});

test("a deployment leads to its pods and their telemetry", () => {
  assert.deepEqual(podsOf(deployment, all), [web]);
  assert.deepEqual(telemetryFilters(deployment, [web]), ["namespace=shop", "pod=web-1"]);
  assert.equal(telemetryFilters(deployment, []), null);
  assert.equal(telemetryFilters(make({ kind: "node" }), [web]), null);
});

test("usage without a limit has no share", () => {
  assert.equal(share(1, null), null);
  assert.equal(share(0, 2), 0);
  assert.equal(cores(0.0702062), "0.07");
  assert.equal(cores(0.0001), "<0.001");
});
