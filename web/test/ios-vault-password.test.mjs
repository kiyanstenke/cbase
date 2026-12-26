// The password of the phone and what it remembers of a vault (3)(4): the iOS app's code COMPILED for this Mac against the REAL gateway, as in ios-vault-gateway.test.mjs, whose list the numbers follow.
// Sabotages: ios-phone-sabotages-*.test.mjs.
//
// macOS only (xcrun; latch.json `onlyMacOS`). Run:  node --test web/test/ios-vault-password.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { lateRefusal, underAnotherId, olderInTheList, whichIsWrong, changedUnheard, hidden, goneUnheard, goneWithoutAsking, unreadable, signedIn, underAnotherName, ofItsOwnMaking, backRightAfter } from "./fixtures/ios-vault-scenarios.mjs";
import { NEW, OTHER, THIRD, until, withVault, world } from "./lib/ios-phone.mjs";

test("(3) the password: own change, an administrator's reset", async () => {
  await world(async ({ phone, admin, ada, proxy }) => {
    await withVault(phone);
    await phone.ok("write", { a: "ada", b: "placeholder" });
    await phone("background");
    await phone("types", {});
    const changed = await phone.ok("password", { a: OTHER, b: THIRD });
    assert.deepEqual([changed.is, changed.state.phase, changed.state.asked], [true, "ready", []], "the session goes on, and the old password carried the vault along");
    assert.equal((await phone("password", { a: OTHER, b: NEW })).error, "PROOF");
    assert.equal((await phone.ok("reveal", { a: "ada" })).is.includes("placeholder"), true);

    await admin.signIn("root", "root-placeholder-pw");
    const reset = async (password) => {
      const { passwordKeys } = await import("../../server/gateway/vault-device.mjs");
      const { proof, salt, iterations } = await passwordKeys(password);
      assert.equal((await admin.ask("POST", `/gw/admin/users/${ada.id}/password`, { proof, salt, iterations })).status, 200);
    };
    // With the device.
    await reset("first-reset-placeholder");
    await phone("logout");
    const back = await phone.ok("login", { a: "ada", b: "first-reset-placeholder" });
    assert.deepEqual([back.state.provisional, back.state.password, back.state.exists], [true, "former", true]);
    const own = await phone.ok("password", { a: "first-reset-placeholder", b: OTHER });
    assert.deepEqual([own.is, own.state.provisional, own.state.password], [true, false, "current"]);
    // With the password from before.
    await reset("second-reset-placeholder");
    await phone("logout");
    await phone.ok("login", { a: "ada", b: "second-reset-placeholder" });
    await phone("newFace");
    assert.deepEqual((await phone.ok("password", { a: "second-reset-placeholder", b: THIRD, c: OTHER })).state.password, "current");
    // With neither: the new password signs in, the vault waits for the one from before, then the current one opens it.
    await reset("third-reset-placeholder");
    await phone("logout");
    await phone.ok("login", { a: "ada", b: "third-reset-placeholder" });
    const without = await phone.ok("password", { a: "third-reset-placeholder", b: NEW });
    assert.deepEqual([without.is, without.state.password], [false, "former"]);
    await phone("types", { a: THIRD });
    const later = await phone.ok("rewrap", { a: NEW });
    assert.deepEqual([later.state.asked, later.state.password], [["changed former"], "current"]);
    for (const p of [OTHER, THIRD, NEW]) assert.ok(!proxy.text().includes(p));

    assert.equal((await phone("deleteAccount", { a: OTHER })).error, "PASSWORD");
    assert.equal((await phone.ok("deleteAccount", { a: NEW })).state.phase, "login");
    assert.deepEqual(Object.keys(JSON.parse(proxy.sent("POST /gw/account/delete").at(-1).body)), ["proof"]);
  });
});

test("(3) the session of a phone lies in no store that another one shares", () => world(async ({ phone }) => {
  await phone.ok("login", { a: "ada", b: NEW });
  assert.deepEqual((await phone("load")).state.cookies, [1, 0]);
}));

test("(3) the refusal of a request from before the password change signs nobody out", async () => {
  for (const when of ["after", "during"]) await world(async (w) => assert.equal(await lateRefusal(w, when), "ready", when));
});

test("(4) a server that went back, a vault set up anew", async () => {
  await world(async ({ phone, proxy, device }) => {
    await withVault(phone);
    await phone.ok("write", { a: "ada", b: "placeholder" });
    const read = (edit) => { proxy.lies = (s) => (s.route === "GET /gw/vault" ? { edit } : null); };
    read((v) => ({ ...v, revision: 1, full: true, entries: [] }));
    const older = await phone("load");
    assert.deepEqual([older.state.verdict, older.state.names], ["olderRevision", []]);
    assert.equal((await phone("load")).state.verdict, "olderRevision", "told until the person has read it");
    assert.equal((await phone("accept")).state.verdict, "fine");
    assert.equal((await phone("load")).state.verdict, "fine");
    proxy.lies = null;
    assert.deepEqual((await phone("load")).state.names, ["ada"]);

    await phone.ok("rotate", { a: OTHER });
    read((v) => ({ ...v, keyGen: 1 }));
    const oldKey = await phone("load");
    assert.deepEqual([oldKey.state.verdict, oldKey.state.open], ["olderKey", false]);
    const n = proxy.seen.length;
    for (const [what, more] of [["write", { a: "x", b: "placeholder" }], ["reveal", { a: "ada" }], ["delete", { a: "ada" }], ["export"], ["password", { a: OTHER, b: THIRD }]]) assert.equal((await phone(what, more)).error, "verdict", what);
    assert.deepEqual(proxy.seen.slice(n).filter((s) => !/^GET|login\/start$/.test(s.route)), [], "nothing was written");
    proxy.lies = null;
    assert.equal((await phone("load")).state.verdict, "fine");

    // Deleted and set up anew by another device.
    const other = device();
    const { keys } = await other.signIn("ada", OTHER);
    await other.ask("DELETE", "/gw/vault", { proof: keys.proof });
    assert.equal((await phone("load")).state.verdict, "gone");
    await other.createVault(keys);
    const anew = await phone("load");
    assert.deepEqual([anew.state.verdict, anew.state.open, anew.state.enrolled], ["otherEpoch", false, false]);
    assert.equal((await phone("write", { a: "x", b: "placeholder" })).error, "verdict");
    await phone("types", { a: OTHER });
    await phone("accept");
    assert.equal((await phone.ok("write", { a: "x", b: "placeholder" })).state.verdict, "fine");

    read((v) => ({ ...v, keyGen: 0 }));
    assert.equal((await phone("load")).state.verdict, "olderKey");
    assert.equal((await phone("forget")).state.verdict, "fine");
  });
});

test("(4) another user id for a known name hides no vault this device knows", async () => {
  await world(async (w) => assert.deepEqual(await underAnotherId(w, false), ["gone", "verdict", "verdict"]));
  await world(async (w) => {
    assert.deepEqual(await underAnotherId(w, true), ["otherEpoch", "verdict", "verdict"]);
    w.proxy.lies = null;
    assert.equal((await w.phone("load")).state.verdict, "fine", "the true one again: nothing was forgotten");
    // An account that was made anew under this name, once the person has said so.
    await underAnotherId(w, true, true);
    const { state } = await w.phone("accept");
    assert.deepEqual([state.verdict, state.keys, (await w.phone("load")).state.verdict], ["fine", 0, "fine"]);
  });
});

test("(4) another name than the one signed in with is no answer, at the sign-in and at the start", async () => {
  await world(async (w) => {
    assert.deepEqual(await underAnotherName(w, "login"), ["otherAccount", "login", "-", 0, 0]);
    w.proxy.lies = null;
    const { state } = await w.phone("login", { a: "ADA", b: OTHER });
    assert.deepEqual([state.user, state.verdict, state.names, state.signedInAs], ["ada", "fine", ["ada"], "ada"]);
  });
  await world(async (w) => {
    assert.deepEqual(await underAnotherName(w, "info"), ["otherAccount", "login", "-", 0, 0]);
    w.proxy.lies = null;
    await w.phone.ok("login", { a: "ada", b: OTHER });
    // An app from before does not know the name yet: it takes the one it hears, once.
    await w.phone.ok("fromBefore");
    assert.deepEqual([(await w.phone("server", { a: w.proxy.base })).state].map((s) => [s.phase, s.user, s.signedInAs]), [["ready", "ada", "ada"]]);
  });
});

test("(4) a vault with the epoch and the key generation of the known one, and another key, is another vault", async () => {
  for (const [made, goesOn] of [["create"], ["rotate", "accept"], ["opened", "forget"]]) await world(async (w) => {
    assert.deepEqual(await ofItsOwnMaking(w, made), ["refused", "otherEpoch", "otherEpoch", []], made);
    if (!goesOn) return;
    // Only the person's word makes it the vault of this device.
    assert.equal((await w.phone(goesOn)).state.verdict, "fine", goesOn);
    assert.deepEqual([(await w.phone.ok("open")).state.open, (await w.phone("load")).state.verdict], [true, "fine"], goesOn);
  });
  await world(async (w) => {
    assert.deepEqual(await ofItsOwnMaking(w, "create", ["password", { a: OTHER, b: THIRD }]), ["refused", "otherEpoch", "otherEpoch", []]);
    w.proxy.lies = null;
    assert.equal((await w.phone("load")).state.verdict, "olderRevision", "the true one again, behind the revision the other one has named");
    await w.phone.ok("write", { a: "ada", b: "placeholder" });
  });
});

test("(4) a list that goes back behind a write the server has just confirmed is an older state", async () => {
  for (const [what, more] of [["edit", { a: "ada", b: "next-placeholder" }], ["standing", { a: "ada", on: true }], ["standing", { a: "ada", on: false }]]) {
    await world(async (w) => assert.equal(await backRightAfter(w, what, more), "olderRevision", `${what} ${more.on ?? ""}`));
  }
});

test("(4) a list with a login from before, or without one of an unchanged vault, is an older state", async () => {
  for (const missing of [false, true]) await world(async (w) => assert.deepEqual(await olderInTheList(w, missing), ["olderRevision", "olderRevision", "fine", "next-placeholder"], String(missing)));
});

test("(3) of two old passwords the wrong one is named", () => world(async (w) => assert.deepEqual(await whichIsWrong(w), ["wrongFormer", 0, "PROOF"])));

test("(3) a password change without a clear answer: the server is asked, and nobody guesses", async () => {
  await world(async (w) => {
    assert.match(await changedUnheard(w), /was changed. Sign in with the new one/);
    await w.phone.ok("login", { a: "ada", b: THIRD });
    w.proxy.lies = (s) => (s.route === "POST /gw/account/password" ? { status: 502, json: {} } : null);
    const { error, state } = await w.phone("password", { a: THIRD, b: NEW });
    assert.match(error, /not known whether/);
    assert.equal(state.phase, "ready");
    w.proxy.lies = null;
    await w.phone.ok("password", { a: THIRD, b: NEW });
  });
});

test("(4) a hidden vault is not left behind, and none gets a password that can be guessed", async () => {
  await world(async (w) => {
    assert.deepEqual(await hidden(w), ["gone", "verdict", 1], "the one change is that of the set-up");
    const { phone, proxy, admin, ada } = w;
    await phone("load");
    assert.equal((await phone("password", { a: OTHER, b: "sommer24" })).error, "weakPassword");
    // One that signs in, set by somebody else: it opens no vault either.
    const { passwordKeys } = await import("../../server/gateway/vault-device.mjs"), { proof, salt, iterations } = await passwordKeys("sommer24");
    await admin.signIn("root", "root-placeholder-pw");
    assert.equal((await admin.ask("POST", `/gw/admin/users/${ada.id}/password`, { proof, salt, iterations })).status, 200);
    await phone("logout");
    await phone.ok("login", { a: "ada", b: "sommer24" });
    const n = proxy.seen.length;
    for (const what of ["rewrap", "rotate"]) assert.equal((await phone(what, { a: "sommer24" })).error, "weakPassword");
    assert.equal(proxy.seen.length, n, "nothing was sent");
  });
});

test("(2)(3) vault or account deleted without an answer: the state says so, and this device forgets", async () => {
  await world(async (w) => {
    assert.deepEqual(await goneUnheard(w, "deleteAll", "DELETE /gw/vault"), ["", "ready", false, "fine", 0, [0, 0, 0, 1, 1]]);
    w.proxy.lies = null;
    assert.equal((await w.phone.ok("deleteAll", { a: OTHER })).state.verdict, "fine", "gone already is gone");
  });
  await world(async (w) => {
    assert.deepEqual(await goneUnheard(w, "deleteAccount", "POST /gw/account/delete"), ["", "login", false, "fine", 0, [0, 0, 0, 0, 0]]);
    assert.equal((await w.phone("load")).state.signedInAs, "-");
  });
  await world(async (w) => assert.deepEqual(await goneWithoutAsking(w), [undefined, "login", 0, [0, 0, 0, 0, 0]]));
  await world(async ({ phone, proxy }) => {
    await signedIn({ phone });
    proxy.lies = (s) => (["DELETE /gw/vault", "POST /gw/account/delete"].includes(s.route) ? { status: 502, json: {} } : null);
    for (const what of ["deleteAll", "deleteAccount"]) {
      const { error, state } = await phone(what, { a: OTHER });
      assert.ok(error, what);
      assert.deepEqual([state.phase, state.keys, state.remembered.slice(0, 2)], ["ready", 1, [1, 1]], "nothing was deleted");
    }
  });
});

test("(4) after a mere reading there is nothing to look for", () => world(async (w) => assert.match(await unreadable(w), /be reached right now/)));
