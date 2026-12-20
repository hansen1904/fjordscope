import assert from "node:assert/strict";
import { test } from "node:test";
import { fieldLabel, formatFilter, parseFilter } from "./fields.ts";

test("field names lose the part that says where they are stored", () => {
  assert.equal(fieldLabel("span_attr:http.route"), "http.route");
  assert.equal(fieldLabel("resource_attr:k8s.pod.name"), "k8s.pod.name");
  assert.equal(fieldLabel("event:event_attr:exception.type:0"), "exception.type");
  assert.equal(fieldLabel("order.id"), "order.id");
});

test("filters survive a round trip, also with odd values", () => {
  for (const [field, value, exclude] of [["a", "b=c", false], ["span_attr:x", "", true], ["a", "-b", false]] as const) {
    const f = parseFilter(formatFilter(field, value, exclude));
    assert.deepEqual([f.field, f.value, f.exclude], [field, value, exclude]);
  }
});
