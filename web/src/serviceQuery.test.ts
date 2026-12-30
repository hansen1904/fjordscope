import assert from "node:assert/strict";
import { test } from "node:test";
import { KEYS, type Listed, facetCounts, matches, parseQuery, splitEnvironment, splitTyping, suggest, toggleTerm } from "./serviceQuery.ts";

const row = (name: string, environment: string, namespace: string, signals: string[], errorRatio: number | null, attributes: Record<string, string[]> = {}, type = "service"): Listed => ({ name, environment, namespace, signals, errorRatio, attributes, type });
const ROWS = [
  row("checkout", "prod", "shop", ["metrics", "traces"], 0.1),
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
  assert.deepEqual(names("health:critical"), ["checkout/prod"]);
  assert.deepEqual(names("health:ok"), ["checkout/staging"]);
  assert.deepEqual(names("health:unknown signal:logs kube"), ["coredns/prod"]);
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
  assert.equal(toggleTerm("", "health", "critical"), "health:critical");
});

test("the environment is kept apart, as the page's environment", () => {
  assert.deepEqual(splitEnvironment("env:prod kube"), { env: "prod", rest: "kube" });
  assert.deepEqual(splitEnvironment("env:prod env:staging"), { env: "staging", rest: "" });
  assert.deepEqual(splitEnvironment("-env:prod kube"), { env: null, rest: "-env:prod kube" });
  assert.deepEqual(splitEnvironment("env:not-set"), { env: "__not_set__", rest: "" });
});

test("a term becomes a box once it is finished, words and unknown keys stay text", () => {
  assert.deepEqual(splitTyping("namespace:shop kube oops:x health:crit"), { terms: ["namespace:shop"], text: "kube oops:x health:crit" });
  assert.deepEqual(splitTyping("health:critical "), { terms: ["health:critical"], text: "" });
  assert.deepEqual(splitTyping("kube -env:prod "), { terms: ["-env:prod"], text: "kube " });
  assert.deepEqual(splitTyping("namespace: "), { terms: [], text: "namespace: " });
});

test("suggestions complete keys, then values with their counts", () => {
  const show = (typing: string) => suggest(typing, ROWS, parseQuery("")).map((s) => `${s.text}${s.count === undefined ? "" : ` ${s.count}`}`);
  assert.deepEqual(show("na"), ["namespace:"]);
  assert.deepEqual(show("namespace:"), ["namespace:shop 2", "namespace:kube-system 1", "namespace:none 1"]);
  assert.deepEqual(show("-namespace:ku"), ["-namespace:kube-system 1"]);
  assert.deepEqual(show("hea"), ["health:"]);
  assert.deepEqual(show("st"), ["env:staging 1", "namespace:kube-system 1"]);
  assert.deepEqual(show("kube"), ["namespace:kube-system 1"]);
  assert.deepEqual(show("oops:"), []);
  assert.equal(show("").length, 6);
});

test("attributes from the server are keys too, and values with spaces are quoted", () => {
  const keys = [...KEYS, "language", "team"];
  const rows = [
    row("pay", "prod", "", ["traces"], 0, { language: ["go", "java"], team: ["Web shop"] }),
    row("mail", "prod", "", ["traces"], 0, { language: ["go"], team: ['the "A" team'] }),
    row("old", "prod", "", ["logs"], null),
  ];
  const found = (q: string) => rows.filter((r) => matches(r, parseQuery(q, keys))).map((r) => r.name);
  assert.deepEqual(found("language:go"), ["pay", "mail"]);
  assert.deepEqual(found("language:java"), ["pay"]);
  assert.deepEqual(found("-language:java"), ["mail", "old"]);
  assert.deepEqual(found("language:none"), ["old"]);
  assert.deepEqual(parseQuery("language:go").unknown, ["language"]);

  assert.equal(toggleTerm("kube", "team", "Web shop"), 'kube team:"Web shop"');
  assert.equal(toggleTerm('kube team:"Web shop"', "team", "Web shop"), "kube");
  assert.deepEqual(found('team:"Web shop"'), ["pay"]);
  assert.deepEqual(splitTyping('team:"Web ', keys), { terms: [], text: 'team:"Web ' });
  assert.deepEqual(splitTyping('team:"Web shop" ', keys), { terms: ['team:"Web shop"'], text: "" });
  assert.deepEqual(suggest('team:"web', rows, parseQuery(""), keys).map((s) => s.text), ['team:"Web shop"']);
  // Every value that is offered can also be found.
  for (const { value } of facetCounts(rows, parseQuery(""), "team")) assert.equal(found(toggleTerm("", "team", value)).length, 1, value);
});

test("rows can be found by type, and every key is suggested before typing", () => {
  const rows = [...ROWS, row("postgresql-main", "prod", "", [], 0, {}, "database"), row("payment.failed", "prod", "", [], 0, {}, "queue")];
  const found = (q: string) => rows.filter((r) => matches(r, parseQuery(q))).map((r) => r.name);
  assert.deepEqual(found("type:database"), ["postgresql-main"]);
  assert.deepEqual(found("type:database type:queue"), ["postgresql-main", "payment.failed"]);
  assert.deepEqual(found("-type:service"), ["postgresql-main", "payment.failed"]);
  assert.deepEqual(facetCounts(rows, parseQuery("type:queue"), "type").map((v) => v.value), ["service", "database", "queue"]);
  const keys = [...KEYS, "language", "team", "region", "cluster"];
  assert.equal(suggest("", rows, parseQuery(""), keys).length, keys.length);
});

test("sources with only logs are left out until picked, but always counted by type", () => {
  const rows = [...ROWS, row("etcd", "prod", "etcd-system", ["logs"], null, {}, "logs")];
  const found = (q: string) => rows.filter((r) => matches(r, parseQuery(q))).map((r) => r.name);
  assert.deepEqual(found("etcd"), []);
  assert.deepEqual(found("-type:logs etcd"), []);
  assert.deepEqual(found("type:logs"), ["etcd"]);
  assert.equal(found("type:logs type:service").length, 5);
  assert.equal(facetCounts(rows, parseQuery("etcd"), "type").find((v) => v.value === "logs")?.count, 1);
  assert.deepEqual(facetCounts(rows, parseQuery("etcd"), "namespace"), []);
});
