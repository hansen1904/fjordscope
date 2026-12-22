import assert from "node:assert/strict";
import { test } from "node:test";
import { type Listed, facetCounts, matches, parseQuery, splitEnvironment, toggleTerm } from "./serviceQuery.ts";

const row = (name: string, environment: string, namespace: string, signals: string[], errorRatio: number | null): Listed => ({ name, environment, namespace, signals, errorRatio });
const ROWS = [
  row("checkout", "prod", "shop", ["metrics", "traces"], 0.09),
  row("checkout", "staging", "shop", ["metrics", "traces"], 0),
  row("mailer", "prod", "", ["logs"], null),
  row("coredns", "prod", "kube-system", ["logs"], null),
];
const names = (q: string) => ROWS.filter((r) => matches(r, parseQuery(q))).map((r) => `${r.name}/${r.environment}`);

test("key:value terms, exclusions and words", () => {
  const q = parseQuery("env:prod -namespace:shop Mail  oops:x");
  assert.deepEqual(q.terms, [
    { key: "env", value: "prod", exclude: false },
    { key: "namespace", value: "shop", exclude: true },
  ]);
  assert.deepEqual(q.words, ["mail"]);
  assert.deepEqual(q.unknown, ["oops"]);
});

test("the same key is either value, different keys must all match", () => {
  assert.deepEqual(names("env:prod"), ["checkout/prod", "mailer/prod", "coredns/prod"]);
  assert.deepEqual(names("env:prod env:staging namespace:shop"), ["checkout/prod", "checkout/staging"]);
  assert.deepEqual(names("-namespace:shop"), ["mailer/prod", "coredns/prod"]);
  assert.deepEqual(names("namespace:none"), ["mailer/prod"]);
  assert.deepEqual(names("status:errors"), ["checkout/prod"]);
  assert.deepEqual(names("status:no-metrics signal:logs kube"), ["coredns/prod"]);
  assert.deepEqual(names("service:checkout env:staging"), ["checkout/staging"]);
  assert.deepEqual(names("oops:x"), names(""));
});

test("a facet counts as if its own values were not chosen", () => {
  const counts = (q: string, key: "env" | "namespace") => Object.fromEntries(facetCounts(ROWS, parseQuery(q), key).map((v) => [v.value, v.count]));
  assert.deepEqual(counts("env:staging", "env"), { prod: 3, staging: 1 });
  assert.deepEqual(counts("env:staging", "namespace"), { shop: 1 });
  assert.deepEqual(counts("", "namespace"), { shop: 2, "kube-system": 1, none: 1 });
});

test("clicking a value adds or removes its term, and leaves the rest alone", () => {
  assert.equal(toggleTerm("kube", "namespace", "shop"), "kube namespace:shop");
  assert.equal(toggleTerm("kube namespace:shop env:prod", "namespace", "shop"), "kube env:prod");
  assert.equal(toggleTerm("", "status", "errors"), "status:errors");
});

test("the environment is kept apart, as the page's environment", () => {
  assert.deepEqual(splitEnvironment("env:prod kube"), { env: "prod", rest: "kube" });
  assert.deepEqual(splitEnvironment("env:prod env:staging"), { env: "staging", rest: "" });
  assert.deepEqual(splitEnvironment("-env:prod kube"), { env: null, rest: "-env:prod kube" });
  assert.deepEqual(splitEnvironment("env:not-set"), { env: "__not_set__", rest: "" });
});
