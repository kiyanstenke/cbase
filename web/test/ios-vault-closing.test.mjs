// The key of the vault goes, and no late answer brings it back (5): the iOS app's code COMPILED for this Mac against the REAL gateway, as in ios-vault-gateway.test.mjs, whose list the numbers follow.
// Sabotages: ios-phone-sabotages-*.test.mjs.
//
// macOS only (xcrun; latch.json `onlyMacOS`). Run:  node --test web/test/ios-vault-closing.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { leftEarly, toTheSwitcher, newKeyMeanwhile, lateAnswer, lockedMeanwhile, goneMidway, ORDERS, deletedAndLocked, lateForAnother } from "./fixtures/ios-vault-scenarios.mjs";
import { OTHER, withVault, world } from "./lib/ios-phone.mjs";

test("(5) the key and the login on screen go: background, last page, session", async () => {
  await world(async ({ phone }) => {
    await withVault(phone);
    await phone.ok("write", { a: "ada", b: "placeholder" });
    const shown = async () => { const { state } = await phone.ok("reveal", { a: "ada" }); return [state.open, state.shown]; };
    for (const end of ["background", "leave", "logout"]) {
      await phone("page");
      assert.deepEqual(await shown(), [true, "placeholder"]);
      const { state } = await phone(end);
      assert.deepEqual([state.open, state.shown], [false, "-"], end);
    }
  });
});

test("(5) a page that is left before the question comes up asks for no face", () => world(async (w) => assert.equal(await leftEarly(w), 0)));

test("(5) nothing is shown before the app is in front again", () => world(async (w) => assert.equal(await toTheSwitcher(w), "-")));

test("(5) an open form can be saved after a new key", () => world(async (w) => {
  assert.equal(await newKeyMeanwhile(w), "placeholder");
  assert.equal((await w.phone.ok("saveStale")).is, "fine");
}));

test("(5) the answer to a question that was closed opens nothing, also not for the next one", async () => {
  for (const how of ["refuse", "background"]) await world(async (w) => {
    assert.deepEqual(await lateAnswer(w, how), ["cancelled", "cancelled", true, false, "-"], how);
    await w.phone.ok("answer", { a: OTHER });
    assert.match(await w.phone.done("reveal"), /boss-placeholder/, "its own answer opens it");
  });
});

test("(5) whoever leaves, locks or signs out in the middle of an order ends it: nothing is sent, asked or opened any more, and the app goes on", async () => {
  for (const [what, more] of ORDERS) for (const how of ["leave", "logout"]) await world(async (w) => assert.deepEqual(await goneMidway(w, what, more, how), ["cancelled", 0, [], false, false], `${what} ${how}`));
  for (const lock of ["success", "none"]) await world(async (w) => assert.deepEqual(await goneMidway(w, ...ORDERS[0], "background", lock), ["cancelled", 0, [], false, false], lock));
});

test("(5) stored values come into no form after the vault has closed", () => world(async (w) => assert.deepEqual(await deletedAndLocked(w), ["cancelled", "deleted"], "saving again finds the same")));

test("(5) a late refusal of one account takes nothing from the next", () => world(async (w) => assert.deepEqual(await lateForAnother(w), ["bob", true, 1, ""])));

test("(5) what was closed meanwhile is not opened by a late enrolment, a new key or the set-up, and no face is asked for", async () => {
  for (const what of ["answer", "rotate", "create"]) await world(async (w) => assert.deepEqual(await lockedMeanwhile(w, what), [true, false, 0], what));
});
