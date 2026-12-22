import assert from "node:assert/strict";
import { test } from "node:test";
import { dayMonth, hhmm, hhmmss, sameDay, setDisplayZone, zoneLabel } from "./ds/zone.ts";
import { clock, dateTime } from "./format.ts";

// 22 Dec 2026, 23:30:05 UTC, which is already 23 Dec in Copenhagen.
const LATE = Date.UTC(2026, 11, 22, 23, 30, 5);

test("times follow the chosen zone", () => {
  setDisplayZone("UTC");
  assert.equal(hhmm(LATE), "23:30");
  assert.equal(hhmmss(LATE), "23:30:05");
  assert.equal(dayMonth(LATE), "22 Dec");
  assert.equal(clock(new Date(LATE)), "23:30:05");
  assert.match(dateTime(new Date(LATE)), /22.* 23:30:05$/);
  assert.equal(zoneLabel(LATE), "UTC");

  setDisplayZone("Europe/Copenhagen");
  assert.equal(hhmm(LATE), "00:30");
  assert.equal(dayMonth(LATE), "23 Dec");
  assert.equal(clock(new Date(LATE)), "00:30:05");
  assert.equal(zoneLabel(LATE), "CET");
  setDisplayZone(undefined);
});

test("whether two times fall on the same day depends on the zone", () => {
  const before = Date.UTC(2026, 11, 22, 22, 50);
  setDisplayZone("UTC");
  assert.equal(sameDay(before, LATE), true);
  setDisplayZone("Europe/Copenhagen");
  assert.equal(sameDay(before, LATE), false);
  setDisplayZone(undefined);
});
