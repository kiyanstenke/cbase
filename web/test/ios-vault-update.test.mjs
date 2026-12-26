// The day of the update: the app is in use with a session from before 0.16, and the account still signs in with the readable password. Setting the vault up, or changing the
// password, moves it on the way (`SessionStore.keys`); nobody has to sign out and in for that. The account, its session and its phone are what v0.15.1 has written
// (`asReleased` in server/gateway/gateway-harness.mjs); the rest is as in ios-vault-gateway.test.mjs. Sabotages: ios-phone-sabotages-*.test.mjs.
//
// macOS only (xcrun; latch.json `onlyMacOS`). Run:  node --test web/test/ios-vault-update.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { brokenInBetween, heldFor, movedOnTheWay, notMoved, setUpAfterTheUpdate } from "./fixtures/ios-vault-scenarios.mjs";
import { world } from "./lib/ios-phone.mjs";
import { RELEASED } from "../../server/gateway/gateway-harness.mjs";

const updated = (run) => world(run, { released: true });
const MINE = "00000000-0000-4000-8000-0000000000d1";

test("a new password and the vault in one go; the readable password leaves once, for the move", () => updated(async (w) => {
  assert.deepEqual(await setUpAfterTheUpdate(w), [[["deviceId", "password", "upgrade", "username"]], "", true]);
  assert.deepEqual(heldFor(w.gw, w.ada.id), [[MINE], [["cd", true]]]);
  await w.phone("logout");
  assert.equal((await w.phone("login", { a: "ada", b: RELEASED.password })).error, "Login failed", "the former password is over");
}));

test("nothing of the session before stays: not on the server, not in the notifications, and its late refusal signs nobody out", () => updated(async (w) => {
  assert.deepEqual(await movedOnTheWay(w), ["NEW_PASSWORD", "ready", [MINE], [["cd", true]]]);
}));

test("a connection that breaks after the sign-in in between, or with its answer: the app stays signed in, and the same step goes through", async () => {
  await updated(async (w) => assert.deepEqual(await brokenInBetween(w, false), [true, "ready", 1, true]));
  await updated(async (w) => assert.deepEqual(await brokenInBetween(w, true), [true, "ready", 1, true]));
});

test("a server that is known to take proofs gets no readable password, and a wrong one ends no session", async () => {
  await updated(async (w) => assert.deepEqual(await notMoved(w, true), ["SIGN_IN_AGAIN", "ready", 0]));
  await updated(async (w) => assert.deepEqual(await notMoved(w, false), ["PROOF", "ready", 1]));
});
