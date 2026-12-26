// The iOS app's sign-in and password vault (mobile/CbaseMobile/Models: SessionStore, SignIn, VaultStore and what they stand on), COMPILED for this
// Mac and driven against the REAL gateway (server/gateway/gateway-harness.mjs): what the phone writes, the reference device
// (server/gateway/vault-device.mjs) reads, and the other way round. Only the lock (Face ID), the app's folder and its preferences are stand-ins.
// Between the two stands a proxy that writes every request down and can play another server.
//   (1) sign-in: first account, scheme 2, scheme 1 with the move, a server from before 0.16; no readable password ever leaves for an account that has
//       moved, whatever the server says; salt and rounds outside the limits send nothing
//   (2) the vault: set-up, logins, conflict, standing permission, device way, "changed" and "cancelled", export, devices, rotation, delete; what is
//       readable goes only by the person's word on this device, for the login and the state it was meant for, and never for websites without https alone;
//       no answer counts for another login
//   (3) password: own change with the vault, an administrator's reset with the device, with the former password and with neither
//   (4) what the phone remembers: a vault set up anew, a revision and a key generation that went back, "forget this server"
//   (5) the key goes: in the background, with the last page, with the session; a late answer, enrolment, rotation or set-up does not bring it back
// (3) and (4) stand in ios-vault-password.test.mjs, (5) in ios-vault-closing.test.mjs.
// Sabotages: ios-phone-sabotages-*.test.mjs, each compiled in and driven through the scenario (fixtures/ios-vault-scenarios.mjs) that has to turn out differently.
//
// macOS only (xcrun; latch.json `onlyMacOS`). Run:  node --test web/test/ios-vault-gateway.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { prepareSetup } from "../../server/gateway/gateway-harness.mjs";
import { openEntry } from "../../server/gateway/vault-device.mjs";
import {
  changedBoth, takenAwayMeanwhile, placesOnly, answeredAsStanding, shownAs, puts, lessOfAnInvented, bookedForAnother, refusedWith, widerMeanwhile,
  deletedUnheard, unreadable, signedIn, readableForAnOldState, deletedUnderAnotherName, twoThatLook, keptMine, OVER_HTTP, overHttp,
} from "./fixtures/ios-vault-scenarios.mjs";
import { NEW, OTHER, recorder, secondDevice, startPhone, withVault, world } from "./lib/ios-phone.mjs";

test("(1) the first account and the sign-in after it send no password", async () => {
  const gw = await prepareSetup();
  let proxy, phone;
  try {
    await gw.start();
    proxy = await recorder(gw);
    phone = startPhone();
    assert.equal((await phone("server", { a: proxy.base })).state.phase, "setup");
    const token = fs.readFileSync(path.join(gw.data, "setup-token"), "utf8").trim();
    assert.match((await phone("setup", { a: "Ada", b: "short", c: token })).error, /At least 8/);
    assert.equal((await phone.ok("setup", { a: "Ada", b: OTHER, c: token })).state.phase, "ready");
    await phone("logout");
    assert.equal((await phone.ok("login", { a: " ada ", b: OTHER })).state.phase, "ready");
    assert.equal((await phone("login", { a: "ada", b: "wrong-placeholder" })).error, "Login failed");
    assert.ok(!proxy.text().includes(OTHER));
    assert.deepEqual(Object.keys(JSON.parse(proxy.sent("POST /gw/setup")[0].body)).sort(), ["iterations", "proof", "salt", "setupToken", "username"]);
    assert.deepEqual(Object.keys(JSON.parse(proxy.sent("POST /gw/login")[0].body)).sort(), ["deviceId", "proof", "username"]);
    assert.match(proxy.sent("POST /gw/login")[0].headers["x-cbase-client"], /api=3$/);
  } finally { await phone?.end(); proxy?.close(); await gw.end(); }
});

test("(1) scheme 1 moves once with the readable password; from then on no answer gets it again", async () => {
  await world(async ({ phone, proxy }) => {
    await phone.ok("login", { a: "ada", b: NEW });
    assert.deepEqual(Object.keys(JSON.parse(proxy.sent("POST /gw/login")[0].body)).sort(), ["deviceId", "password", "upgrade", "username"]);
    await phone("logout");
    await phone.ok("login", { a: "ADA", b: NEW });
    assert.deepEqual(Object.keys(JSON.parse(proxy.sent("POST /gw/login")[1].body)).sort(), ["deviceId", "proof", "username"]);
    await phone("logout");
    const before = proxy.seen.length;
    for (const start of [{ status: 200, json: { scheme: 1, salt: null, iterations: null } }, { status: 404, json: { error: "not found" } }, { status: 401, json: { error: "not signed in", gateway: true } }]) {
      proxy.lies = (s) => (s.route === "POST /gw/login/start" ? start : null);
      assert.equal((await phone("login", { a: "Ada", b: NEW })).error, "readableAsked");
    }
    const salt = Buffer.alloc(16, 7).toString("base64url");
    for (const wrong of [{ scheme: 2, salt, iterations: 1000 }, { scheme: 2, salt: "AAAA", iterations: 600000 }, { scheme: 3, salt, iterations: 600000 }]) {
      proxy.lies = (s) => (s.route === "POST /gw/login/start" ? { status: 200, json: wrong } : null);
      assert.equal((await phone("login", { a: "ada", b: NEW })).error, "parameters");
    }
    assert.deepEqual([...new Set(proxy.seen.slice(before).map((s) => s.route))].filter((r) => !["DELETE /gw/push/devices/current", "POST /gw/logout"].includes(r)), ["POST /gw/login/start"], "nothing but the question went out");
  }, { legacy: true });
});

test("(1) a server from before 0.16 gets what it knows, a new device without a memory included", async () => {
  await world(async ({ phone, proxy }) => {
    for (const start of [{ status: 404, json: { error: "not found" } }, { status: 401, json: { error: "not signed in", gateway: true } }]) {
      proxy.lies = (s) => (s.route === "POST /gw/login/start" ? start : s.route === "POST /gw/login" ? { status: 200, json: { user: { username: "ada", role: "user" } } } : null);
      await phone.ok("login", { a: "ada", b: NEW });
      assert.deepEqual(JSON.parse(proxy.sent("POST /gw/login").at(-1).body), { username: "ada", password: NEW });
      await phone("logout");
    }
    // Any other trouble is no old server.
    proxy.lies = (s) => (s.route === "POST /gw/login/start" ? { status: 503, json: { error: "away" } } : null);
    const n = proxy.sent("POST /gw/login").length;
    assert.equal((await phone("login", { a: "ada", b: NEW })).error, "away");
    assert.equal(proxy.sent("POST /gw/login").length, n);
  });
});

test("(1) deleting the account sends no readable password either, whatever name the server gives", () => world(async (w) => {
  assert.deepEqual(await deletedUnderAnotherName(w), ["readableAsked", []]);
}));

test("(2) set-up with a new password, logins both ways, conflict, permission, export", async () => {
  await world(async ({ gw, phone, proxy, device }) => {
    const made = await withVault(phone);
    assert.deepEqual([made.state.exists, made.state.enrolled, made.state.open, made.state.password, made.state.wraps], [true, true, true, "current", 1]);
    const user = "josé 🔑";
    await phone.ok("write", { a: user, b: "plâce\"holder", c: "two\nlines", d: "gezd gnbv gy3t qojq", sites: ["https://shop.example.com", "https://a.example.com"] });
    // The reference device reads what the phone wrote, and writes back.
    const other = device();
    const { keys } = await other.signIn("ada", OTHER);
    const { json: state } = await other.ask("GET", "/gw/vault");
    const { json: wrap } = await other.ask("POST", "/gw/vault/password-wrap", { proof: keys.proof });
    const { openWrap } = await import("../../server/gateway/vault-device.mjs");
    other.userId = state.userId;
    other.keyGen = 1;
    other.vaultKey = openWrap(keys.kek, wrap.cipher, { kind: "password", userId: state.userId, wrapId: wrap.id, keyGen: 1 });
    const [e] = state.entries;
    assert.equal(e.username, user);
    assert.deepEqual(openEntry(other.vaultKey, e.cipher, { userId: state.userId, entryId: e.id, keyGen: 1, rev: 1, sites: e.sites, username: e.username }),
      { password: "plâce\"holder", note: "two\nlines", totp: { secret: "GEZDGNBVGY3TQOJQ", algorithm: "SHA1", digits: 6, period: 30 } });
    const added = await other.add({ username: "bob", password: "bobs/placeholder" });
    assert.equal(added.status, 200);
    assert.equal(JSON.parse((await phone("load")) && (await phone.ok("reveal", { a: "bob" })).is).password, "bobs/placeholder");
    assert.match(proxy.sent("GET /gw/vault").at(-1).url, /since=\d+&epoch=/);

    // An answer that got lost, and the same login sent again: one login.
    proxy.lies = (s) => (s.route.startsWith("PUT /gw/vault/entries/") ? { lost: true } : null);
    assert.ok((await phone("write", { a: "carol", b: "placeholder" })).error);
    proxy.lies = null;
    assert.equal((await phone.ok("writeAgain")).is, "fine");
    assert.deepEqual((await phone("load")).state.names.sort(), ["bob", "carol", user].sort());

    // Changed on both devices: the phone shows the other state, and nothing is overwritten.
    await phone.ok("edit", { a: "bob", b: "mine-placeholder", d: "stale" });
    assert.equal((await other.vault("PUT", `/gw/vault/entries/${added.id}`, other.entryBody(added.id, { rev: 1, username: "bob", password: "theirs-placeholder" }))).status, 200);
    assert.deepEqual((await phone.ok("saveStale")).is, { theirs: "theirs-placeholder", both: ["Password"], password: "mine-placeholder", note: "", asks: false });
    assert.equal((await other.vault("DELETE", `/gw/vault/entries/${added.id}`, { rev: 2 })).status, 200);
    assert.deepEqual((await phone.ok("saveStale")).is, { theirs: "deleted", both: [], password: "mine-placeholder", note: "", asks: false });

    // The standing permission: the readable copy goes out only here, and goes on with a change.
    await phone.ok("allow", { a: user });
    const readable = () => proxy.seen.filter((s) => s.body.includes("plâce\\\"holder")).map((s) => s.route.replace(/[0-9a-f-]{36}/, ":id"));
    assert.deepEqual(readable(), []);
    await phone.ok("standing", { a: user, on: true, code: true });
    assert.deepEqual(readable(), ["PUT /gw/vault/entries/:id/standing"]);
    assert.equal((await phone.ok("edit", { a: user, b: "next-placeholder" })).is, "fine");
    const row = (await other.ask("GET", "/gw/vault")).json.entries.find((x) => x.username === user);
    assert.deepEqual([row.standing, row.standingTotp, row.scopes.length], [true, true, 2]);
    await phone.ok("standing", { a: user, on: false });
    assert.equal((await other.ask("GET", "/gw/vault")).json.entries.find((x) => x.username === user).standing, false);

    // The export asks once more although the vault is open.
    const { reads } = (await phone("load")).state;
    const csv = await phone.ok("export");
    assert.equal(csv.state.reads, reads + 1);
    assert.equal(csv.is.split("\r\n")[0], "url,username,password,note,otpauth");
    assert.match(csv.is, /https:\/\/a\.example\.com,josé 🔑,next-placeholder,"two\nlines",otpauth:\/\/totp\//);
    assert.ok((await phone.ok("log")).is.includes("exported"));
    await phone.ok("delete", { a: user });
    assert.deepEqual((await phone("load")).state.names, ["carol"]);
    assert.ok(!proxy.text().includes(OTHER), "the password that opens the vault never left");
    assert.ok(!gw.log().includes("placeholder"));
  });
});

test("(2) the ways in: Face ID, declined, password chosen, a new face, a reinstalled app, no biometry, taken off, rotation", async () => {
  await world(async ({ phone, device, proxy }) => {
    await withVault(phone);
    await phone.ok("write", { a: "ada", b: "placeholder" });
    const opens = async (what, typed) => {
      await phone("background");
      await phone("types", typed);
      const r = await phone("reveal", { a: "ada" });
      return [what, r.error ?? "open", ...r.state.asked, r.state.said].filter(Boolean);
    };
    assert.deepEqual(await opens("face", {}), ["face", "open"]);
    await phone("faceID", { a: "cancelled" });
    assert.deepEqual(await opens("declined", { a: OTHER }), ["declined", "cancelled"], "whoever declines is not asked for the password");
    await phone("faceID", { a: "password" });
    assert.deepEqual(await opens("typed", { a: OTHER }), ["typed", "open", "chosen"]);
    assert.deepEqual(await opens("wrong", { a: NEW }), ["wrong", "cancelled", "chosen", "PROOF"]);
    await phone("faceID", { a: "success" });
    await phone("newFace");
    assert.deepEqual(await opens("a new face", { a: OTHER, on: true }), ["a new face", "open", "changed"]);
    assert.deepEqual(await opens("enrolled anew", {}), ["enrolled anew", "open"]);
    await phone("reinstalled");
    assert.deepEqual(await opens("the app's half is gone", { a: OTHER, on: true }), ["the app's half is gone", "open", "changed"]);
    assert.equal((await phone("load")).state.wraps, 1, "it replaced its own wrap");
    await phone("faceID", { a: "none" });
    assert.deepEqual(await opens("no biometry", { a: OTHER }), ["no biometry", "open", "noBiometry"]);
    await phone("faceID", { a: "success" });

    // Taken off by another device.
    const other = device();
    const { keys } = await other.signIn("ada", OTHER);
    const { openWrap } = await import("../../server/gateway/vault-device.mjs");
    const enter = async () => {
      const { json } = await other.ask("GET", "/gw/vault"), { json: w } = await other.ask("POST", "/gw/vault/password-wrap", { proof: keys.proof });
      other.vaultKey = openWrap(keys.kek, w.cipher, { kind: "password", userId: json.userId, wrapId: w.id, keyGen: w.keyGen });
      return json;
    };
    const { wraps } = await enter();
    assert.deepEqual([wraps[0].label, wraps[0].platform, wraps[0].deviceId], ["iPhone", "ios", "00000000-0000-4000-8000-0000000000d1"]);
    assert.equal((await other.vault("DELETE", `/gw/vault/wraps/${wraps[0].id}`, {})).status, 200);
    await phone("login", { a: "ada", b: OTHER });
    assert.deepEqual(await opens("taken off", { a: OTHER, on: true }), ["taken off", "open", "removed"]);

    // A new key: everything is still there, this device goes on, a key from before is refused.
    const rotated = await phone.ok("rotate", { a: OTHER });
    assert.deepEqual([rotated.state.keyGen, rotated.state.enrolled, rotated.state.wraps], [2, true, 1]);
    assert.deepEqual(await opens("after the rotation", {}), ["after the rotation", "open"]);
    assert.equal((await other.add({ username: "late" })).code, "VAULT_LOCKED");
    await enter();
    assert.equal((await other.ask("GET", "/gw/vault")).json.keyGen, 2);

    // This device takes itself off, comes back through the question for the password (one new way, not two), and goes again.
    await phone.ok("removeWrap", { a: "iPhone" });
    await phone("background");
    await phone("types", { a: OTHER, on: true });
    const before = proxy.sent("POST /gw/vault/wraps").length;
    assert.equal((await phone.ok("enrol")).state.enrolled, true);
    assert.equal(proxy.sent("POST /gw/vault/wraps").length, before + 1);
    // Then the vault goes, with the password alone.
    await phone.ok("removeWrap", { a: "iPhone" });
    assert.equal((await phone("load")).state.enrolled, false);
    assert.equal((await phone("deleteAll", { a: NEW })).error, "PROOF");
    assert.equal((await phone.ok("deleteAll", { a: OTHER })).state.exists, false);
    assert.equal((await phone("load")).state.verdict, "fine", "deleted here, so nobody needs to be told");
  });
});

test("(2) a conflict: what only one side changed is kept from there, so no old password comes back", async () => {
  await world(async (w) => {
    await withVault(w.phone);
    assert.deepEqual(await changedBoth(w), ["bothKept", "new-placeholder", "mine"]);
  });
});

test("(2) places and permission taken away on another device stay taken away when the note is saved here", async () => {
  for (const heard of [true, false]) await world(async (w) => assert.deepEqual(await takenAwayMeanwhile(w, heard), ["permissionEnded", false, ["p9"], true], String(heard)));
});

test("(2) a change of the places alone is no lost answer of one's own", () => world(async (w) => assert.deepEqual(await placesOnly(w), ["p1"])));

test("(2) a permission the server claims, or another device gave, sends nothing readable without the person's word", async () => {
  await world(async ({ phone, proxy, device }) => {
    await withVault(phone);
    await phone.ok("write", { a: "ada", b: "placeholder" });
    const last = () => puts(proxy).at(-1);
    proxy.lies = shownAs({ standing: true, hasTotp: true, standingTotp: true });
    await phone("load");
    assert.equal((await phone.ok("edit", { a: "ada", b: "one-placeholder" })).is, "permissionEnded");
    assert.equal(last().standing, undefined);
    // Nor does its answer to a save count as one: the next one would send the password.
    await answeredAsStanding({ phone, proxy });
    assert.equal(last().standing, undefined);
    proxy.lies = null;

    // Really given, on another device.
    const other = await secondDevice(device);
    const allow = async () => { const e = await other.entry("ada"); assert.equal((await other.vault("PUT", `/gw/vault/entries/${e.id}/standing`, { rev: e.rev, password: "x-placeholder", totp: null })).status, 200); await phone("load"); };
    await allow();
    assert.equal((await phone.ok("edit", { a: "ada", b: "two-placeholder" })).is, "permissionEnded");
    await allow();
    assert.equal((await phone.ok("edit", { a: "ada", b: "three-placeholder", on: true })).is, "fine");
    assert.equal(last().standing.password, "three-placeholder");
    assert.equal((await phone.ok("edit", { a: "ada", b: "four-placeholder" })).is, "fine", "from the person's word on this device knows it");
    // Switched off there, and on again there: what was said here is over.
    const { id } = await other.entry("ada");
    await other.vault("DELETE", `/gw/vault/entries/${id}/standing`, {});
    await phone("load");
    await allow();
    assert.equal((await phone.ok("edit", { a: "ada", b: "five-placeholder" })).is, "permissionEnded");
    assert.ok(!proxy.text().includes("five-placeholder"));
  });
});

test("(2) less of a permission that was not given here is asked for as well, and sends what was named", async () => {
  await world(async (w) => {
    const { phone, proxy } = w;
    assert.deepEqual(await lessOfAnInvented(w), ["notAgreed", false]);
    assert.equal((await phone("standing", { a: "ada", on: true, code: true, b: "unasked" })).error, "notAgreed");
    await phone.ok("standing", { a: "ada", on: false });
    assert.ok(!proxy.text().includes("placeholder"), "switching it all off sends nothing readable");
    proxy.lies = null;
    await phone("load");
    await phone.ok("standing", { a: "ada", on: true });
    assert.deepEqual([puts(proxy).at(-1).password, puts(proxy).at(-1).totp], ["placeholder", null]);
    assert.equal((await phone("standing", { a: "ada", on: true, code: true, b: "unasked" })).error, "notAgreed", "the code was not part of it");
    await phone.ok("standing", { a: "ada", on: true, code: true });
    assert.equal(puts(proxy).at(-1).totp.secret, "GEZDGNBVGY3TQOJQ");
    await phone.ok("standing", { a: "ada", on: true, b: "unasked" });
    assert.equal(puts(proxy).at(-1).totp, null, "given here for both: less of it needs no question");
  });
});

test("(2) an answer counts only for the login that was asked for", async () => {
  await world(async (w) => assert.deepEqual(await bookedForAnother(w), ["notAsAsked", false]));
  await world(async ({ phone, proxy }) => {
    await signedIn({ phone });
    for (const wrong of [{ rev: 7 }, { rev: 1 }, { id: "00000000-0000-4000-8000-000000000000" }, { sites: ["shop"] }, { accessRev: 0 }, { username: 7 }]) {
      proxy.lies = (s) => (s.route.startsWith("PUT /gw/vault/entries/") ? { edit: (r) => ({ ...r, entry: { ...r.entry, ...wrong } }) } : null);
      assert.equal((await phone("edit", { a: "ada", b: `next-${Object.keys(wrong)[0]}` })).error, "notAsAsked", JSON.stringify(wrong));
    }
  });
});

test("(2) a refusal that names another login, or an older state, is merged into nothing", async () => {
  for (const which of [(at) => at.evil2, (at) => at.boss1, (at) => at.boss2, (at) => ({ ...at.boss1, rev: 9 }), (at) => ({ id: at.evil2.id, rev: 9, deleted: true })]) {
    await world(async (w) => {
      const [said, password, n] = await refusedWith(w, which);
      assert.ok(said === "notAsAsked" || /^unreadable/.test(said), said);
      assert.deepEqual([password, n], ["now-placeholder", 2], String(which));
    });
  }
});
test("(2) a server that refuses without an end is not written to without an end", () => world(async ({ phone, proxy }) => {
  await signedIn({ phone });
  await phone.ok("edit", { a: "ada", b: "placeholder", d: "stale" });
  await phone("note", { a: "mine" });
  let now, n = 0;
  proxy.lies = (s) => (s.route === "GET /gw/vault" ? { whole: true, edit: (v) => { [now] = v.entries; return v; } } : s.route.startsWith("PUT /gw/vault/entries/") ? { status: 409, json: { error: "x", code: "REV", current: { ...now, accessRev: now.accessRev + ++n } } } : null);
  await phone("load");
  assert.equal((await phone("saveStale")).error, "REV");
  assert.equal(n, 3);
}));

test("(2) a yes to the password is none to the code: a permission that got wider is asked for again, before anything leaves", () =>
  world(async (w) => assert.deepEqual(await widerMeanwhile(w), [true, [], "phone-placeholder", "theirs", false, false])));

test("(2) before a readable password leaves, the state it is for is looked at", () => world(async (w) => assert.deepEqual(await readableForAnOldState(w), ["permissionEnded", false, 2])));

test("(2) two orders that look at the state do not make each other void, and closed they end without asking again", async () => {
  await world(async (w) => {
    const [first, second, looks] = await twoThatLook(w);
    assert.deepEqual([first, second], ["done", "fine"]);
    assert.ok(looks <= 4, `one question each before and after its write: ${looks}`);
  });
  await world(async (w) => assert.deepEqual(await twoThatLook(w, "background"), ["cancelled", "cancelled", 2]));
});

test("(2) whoever keeps their version hears that the permission is off", () => world(async (w) => assert.deepEqual(await keptMine(w), [["Password"], "permissionEnded"])));

test("(2) an answer that got lost: set-up and rotation are recognised, and what is no login is not taken", async () => {
  await world(async ({ phone, proxy }) => {
    await phone.ok("login", { a: "ada", b: NEW });
    await phone.ok("password", { a: NEW, b: OTHER });
    const lose = (route) => { proxy.lies = (s) => (s.route === route ? { lost: true } : null); };
    lose("POST /gw/vault");
    const made = await phone.ok("create", { a: OTHER, on: true });
    assert.deepEqual([made.state.exists, made.state.open, made.state.enrolled], [true, true, true]);
    proxy.lies = null;
    assert.equal((await phone("create", { a: OTHER, on: true })).error, "VAULT_EXISTS", "a vault of somebody else is none of ours");
    await phone.ok("write", { a: "ada", b: "placeholder" });
    lose("POST /gw/vault/rotate");
    const turned = await phone.ok("rotate", { a: OTHER });
    assert.deepEqual([turned.state.keyGen, turned.state.verdict, turned.state.enrolled], [2, "fine", true]);
    proxy.lies = null;
    assert.ok((await phone.ok("reveal", { a: "ada" })).is.includes("placeholder"));
    for (const bad of [{ sites: ["shop.example.com"] }, { sites: [] }, { sites: ["https://shop.example.com/x"] }, { sites: "https://shop.example.com" }, { username: 7 }, { username: "x".repeat(321) }, { standingTotp: true }, { standing: true, standingTotp: true }, { updatedAt: 1e300 }, { rejectedAt: -1 }]) {
      proxy.lies = (s) => (s.route === "GET /gw/vault" ? { whole: true, edit: (v) => ({ ...v, entries: v.entries.map((e) => ({ ...e, ...bad })) }) } : null);
      const { state } = await phone("load");
      assert.match(state.vault, /^failed/, JSON.stringify(bad));
      assert.deepEqual(state.names, ["ada"], "what was known stays");
    }
    for (const [name, edit] of [["two logins of one id", (v) => ({ ...v, entries: [...v.entries, ...v.entries] })], ["two devices of one id", (v) => ({ ...v, wraps: [...v.wraps, ...v.wraps] })], ["a time no calendar knows", (v) => ({ ...v, wraps: v.wraps.map((w) => ({ ...w, lastUsedAt: 1e300 })) })]]) {
      proxy.lies = (s) => (s.route === "GET /gw/vault" ? { whole: true, edit } : null);
      assert.match((await phone("load")).state.vault, /^failed/, name);
    }
    proxy.lies = (s) => (s.route === "GET /gw/vault/log" ? { edit: (l) => ({ rows: l.rows.map((r) => ({ ...r, at: 1e300 })) }) } : null);
    assert.match((await phone("log")).error, /not an answer of the vault/);
  });
});

test("(2) a deletion without an answer is looked up", () => world(async (w) => assert.equal(await deletedUnheard(w), "")));

test("(2) a password that no standing permission would ever use does not go to the server", () => world(async (w) => assert.deepEqual(await overHttp(w), OVER_HTTP)));
