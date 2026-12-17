#!/usr/bin/env node
// Tests for the host's seat decision and the guest's rejoin schedule:
//
//   node scripts/test-net.mjs

import assert from "node:assert/strict";
import { HOST_SILENT_MS, REJOIN_FOR_MS, mayTakeSeat, rejoinDelay, sameGuest } from "../main-site/js/net.js";

let passed = 0;
const test = (name, fn) => {
  try {
    fn();
    passed++;
  } catch (err) {
    console.error(`FAIL ${name}\n  ${err.message}`);
    process.exitCode = 1;
  }
};

test("a free seat is taken by anyone", () => assert.equal(mayTakeSeat(2, 3, false), true));
test("a full house refuses a stranger", () => assert.equal(mayTakeSeat(3, 3, false), false));
test("a full house lets a returning guest back", () => assert.equal(mayTakeSeat(3, 3, true), true));
test("the same stable id is the same guest", () => assert.equal(sameGuest("a", "a", "p1", "p1"), true));
test("the same stable id with another hidden id is a stranger", () => assert.equal(sameGuest("a", "a", "p1", "p2"), false));
test("a missing hidden id on one side does not block a reconnect", () => assert.equal(sameGuest("a", "a", "", "p2"), true));
test("another stable id is a stranger", () => assert.equal(sameGuest("b", "a", "p1", "p1"), false));
test("no stable id is a stranger", () => assert.equal(sameGuest("", "", "p1", "p1"), false));
test("rejoin backs off 1.5s, 3s, then every 5s", () => {
  assert.deepEqual([0, 1, 2, 3, 9].map(rejoinDelay), [1500, 3000, 5000, 5000, 5000]);
});
test("the rejoin window is about two minutes", () => assert.equal(REJOIN_FOR_MS, 120000));
test("a silent host is declared gone after a few seconds", () => assert.ok(HOST_SILENT_MS >= 3000 && HOST_SILENT_MS <= 10000));

if (!process.exitCode) console.log(`ok: ${passed} net checks passed`);
