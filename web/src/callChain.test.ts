import assert from "node:assert/strict";
import { test } from "node:test";
import type { Edge, Service } from "./api";
import { affectedBy, whereToLook } from "./callChain.ts";

const service = (name: string, errorRatio: number, environment = "prod") => ({ name, errorRatio, environment }) as Service;
const edge = (parent: string, child: string): Edge => ({ parent, child, callCount: 1 });
const CHAIN = [edge("storefront", "checkout"), edge("checkout", "payment"), edge("checkout", "inventory")];

test("services failing at about the same rate lead to the last one in the call chain", () => {
  const rows = [service("checkout", 0.084), service("payment", 0.083), service("storefront", 0.085), service("inventory", 0)];
  const found = whereToLook(rows, CHAIN)!;
  assert.equal(found.name, "payment");
  assert.deepEqual(affectedBy(found, rows, CHAIN).map((s) => s.name), ["checkout", "storefront"]);
});

test("a clearly higher error rate wins over the call chain", () => {
  assert.equal(whereToLook([service("checkout", 0.3), service("payment", 0.06)], CHAIN)?.name, "checkout");
  assert.equal(whereToLook([service("checkout", 0.084), service("payment", 0.084, "staging")], CHAIN)?.name, "checkout");
});

test("services that call each other, unknown calls and healthy services are handled", () => {
  const loop = [edge("a", "b"), edge("b", "a")];
  assert.equal(whereToLook([service("a", 0.1), service("b", 0.1)], loop)?.name, "b");
  assert.equal(whereToLook([service("a", 0.1), service("b", 0.09)], [])?.name, "a");
  assert.equal(whereToLook([service("a", 0.01)], loop), undefined);
});
