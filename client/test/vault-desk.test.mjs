// The vault of the desktop app (client/vault/vault.js) against the REAL gateway: sign-in, set-up, entries, permissions, a new key, and the
// answer to an agent (vault-bench.mjs). What the server's answers may do to it stands in vault-answers.test.mjs, vault-devices.test.mjs and vault-account.test.mjs.
//
// The promises and what breaks them (each seen red):
//  (1) the readable password goes out only after the person said so, and never again to a server that did without. Sabotages: the
//      `memory.knows` line out of signInData; `if (how.readable && !readable)` out of signIn ⇒ red.
//  (2) set-up asks for a new password where the server saw the old one; nothing the app sends holds a password, a key or a value in
//      readable form. Sabotage: `needsNewPassword` out of setUp ⇒ red.
//  (3) an entry changed elsewhere is not overwritten. Sabotage: the REV branch of `write` writes a second time over the new state ⇒ red.
//  (4) the key is gone after two minutes, on a lock of the screen, on close; an answer that comes after the lock opens nothing.
//      Sabotages: `vaultKey.fill(0)` + `= null` out of lock; `begun.locks !== locks` out of keep; the timer out of keep ⇒ red.
//  (5) Touch ID: enrolled, used, over when the fingers change or the way was taken out. Sabotage: `over("FINGERS")` out ⇒ red.
//  (6) a new key: everything readable afterwards, the other ways gone, a device with the old key learns it.
//  (7) an answer to an agent goes to the website the entry was stored for, and asks anew each time. Sabotages: approve opens only a shut vault (`if (!vaultKey) await open(…)`, no lock before);
//      the OTHER_SITE line out; `if (!same)` out of stillTheSame ⇒ red.
//  (8) typed values are kept only after a sign-in and only until TYPED_MS. Sabotage: forgetTyped out of offerAfter ⇒ red.
//  (9) a server that went back is not believed. Sabotage: `lock("trouble")`/`settled` without the trouble line ⇒ red.
// (10) the export is asked for anew and only for this user to read. Sabotage: the same in exportAll ⇒ red.
//
// Run:  node --test client/test/vault-desk.test.mjs
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import test from "node:test";
import { passwordKeys } from "../../server/gateway/vault-device.mjs";
import { OPEN_MS, TYPED_MS } from "../vault/vault.js";
import { bench, everywhere, OLD, OTHER, ready, REQUEST, shop, SHOP, WORDS } from "./vault-bench.mjs";

test("(1)(2) sign-in and set-up: a proof instead of the password, a new password once, nothing readable leaves the app", () => bench(async ({ mac: device }) => {
  const m = device("one");
  await m.no("SIGNED_OUT", "state");
  await m.no("WRONG", "signIn", { username: "ada", password: "placeholder-wrong" });
  assert.equal((await m.do("signIn", { username: " Ada ", password: OLD })).provisional, true);
  const s = await m.do("state");
  assert.deepEqual([s.exists, s.needsNewPassword, s.open, s.touch], [false, true, false, "ready"]);
  await m.no("NEEDS_NEW", "setUp", { current: OLD });
  await m.no("RULE", "setUp", { current: OLD, password: "football dragon" });
  await m.no("PROOF", "setUp", { current: "placeholder-wrong", password: WORDS });
  const made = await m.do("setUp", { current: OLD, password: WORDS });
  assert.deepEqual([made.exists, made.open, made.password, made.entries], [true, true, "current", []]);
  const { id } = await m.do("save", shop({ note: "placeholder-note", totp: "GEZD GNBV GY3T QOJQ" }));
  assert.equal((await m.do("reveal", { id, what: "password" })).password, "placeholder-shop");
  assert.equal((await m.do("reveal", { id, what: "note" })).note, "placeholder-note");
  assert.match((await m.do("code", { id })).code, /^\d{6}$/);
  await m.do("copy", { id, what: "password" });
  assert.equal(m.clip, "placeholder-shop");
  const wire = JSON.stringify(m.sent), memory = fs.readFileSync(m.file, "utf8");
  for (const secret of [OLD, WORDS, "placeholder-wrong", "placeholder-shop", "placeholder-note", "GEZDGNBV"]) for (const [where, text] of [["a request", wire], ["the memory", memory]]) assert.ok(!text.includes(secret), `${secret} stands in ${where}`);
  assert.ok(m.sent.every((r) => !/placeholder|ada/.test(r.target)), "a value stands in an address");
}));

test("(1) the readable password: only after the person said so, and never to a server that already did without", () => bench(async ({ gw, mac: device }) => {
  const m = device("one"), old = () => { m.answer = (_m, t) => (t === "/gw/login/start" ? { status: 401, json: { gateway: true } } : null); };
  old();
  assert.equal((await m.do("signIn", { username: "ada", password: OLD })).needsReadable, "old");
  assert.ok(!m.sent.some((r) => r.target === "/gw/login"), "it went out before the person agreed");
  m.answer = (_m, t) => (t === "/gw/login/start" ? { status: 200, json: { scheme: 1 } } : null);
  assert.equal((await m.do("signIn", { username: "ada", password: OLD })).needsReadable, "once");
  m.answer = (_m, t) => (t === "/gw/login/start" ? { status: 200, json: { scheme: 2, salt: "EBESExQVFhcYGRobHB0eHw", iterations: 1_000 } } : null);
  await m.no("KDF", "signIn", { username: "ada", password: OLD });
  m.answer = null;
  await m.do("signIn", { username: "ada", password: OLD });
  // From now on this Mac knows better, in every spelling of the name and over a restart.
  const again = device("one"), before = again.sent.length;
  assert.equal(again.file, m.file);
  again.answer = (_m, t) => (t === "/gw/login/start" ? { status: 200, json: { scheme: 1 } } : null);
  await again.no("DOWNGRADE", "signIn", { username: "ADA", password: OLD, readable: true });
  assert.deepEqual(again.sent.slice(before).map((r) => r.target), ["/gw/info", "/gw/login/start"]);
  assert.ok(!JSON.stringify(again.sent).includes(OLD), "the readable password went out");
  await again.do("forgetServer");
  assert.equal((await again.do("signIn", { username: "ada", password: OLD })).needsReadable, "once");
  assert.ok(gw.alive());
}));

test("(3) entries: written, searched, changed elsewhere, permissions, removed — and every write bound to the state it came from", () => bench(async ({ mac: device }) => {
  const a = device("one"), b = device("two");
  await ready(a);
  const { id } = await a.do("save", shop());
  await a.no("SITE", "save", shop({ sites: ["shop"] }));
  await a.no("NO_SECRET", "save", shop({ password: null }));
  await a.no("TOTP", "save", shop({ totp: "0189" }));
  await a.no("NOTE_FORM", "save", shop({ note: "\u0007" }));
  await a.no("BODY", "save", shop({ scopes: [] }));
  await b.do("signIn", { username: "ada", password: WORDS });
  const seen = await b.do("state");
  assert.deepEqual([seen.entries.length, seen.open, Object.keys(seen.entries[0]).some((k) => /cipher/.test(k))], [1, false, false]);
  await b.no("LOCKED", "save", shop({ id, rev: 1, username: "from-b" }));
  await b.no("PROOF", "unlock", { password: "placeholder-wrong" });
  await b.do("unlock", { password: WORDS });
  await b.do("save", shop({ id, rev: 1, username: "from-b", password: null }));
  // The first Mac still has the old state.
  const clash = await a.no("REV", "save", shop({ id, rev: 1, username: "from-a", password: "placeholder-a" }));
  assert.deepEqual(clash.other, { id, rev: 2, accessRev: 1, sites: [SHOP], username: "from-b", note: "" });
  assert.equal((await a.do("reveal", { id, what: "password" })).password, "placeholder-shop", "what was not touched was not kept, or the other change was overwritten");
  await a.do("save", shop({ id, rev: 2, username: "from-a", password: "placeholder-a" }));
  // Permissions.
  const on = await a.do("standing", { id, on: true });
  assert.deepEqual([on.entries[0].standing, on.entries[0].standingTotp], [true, false]);
  assert.equal((await a.do("save", shop({ id, rev: 3, username: "from-a", password: "placeholder-b" }))).state.entries[0].standing, true, "a new password ended the permission");
  assert.equal((await a.do("standing", { id, on: false })).entries[0].standing, false);
  assert.deepEqual((await a.do("scopes", { id, scopes: [{ kind: "project", id: "p1" }] })).entries[0].scopes, [{ kind: "project", id: "p1" }]);
  assert.deepEqual((await a.do("places")).places, [{ id: "w1", name: "Webshop", projects: [{ id: "p1", name: "Storefront" }] }]);
  await a.do("remove", { id, rev: 4 });
  assert.equal((await a.no("REV", "save", shop({ id, rev: 4 }))).other, null);
  const kinds = (await a.do("log")).rows.map((r) => r.kind);
  assert.ok(kinds.length >= 6, kinds.join());
}));

test("(4) the key: two minutes, the screen, a slow answer, the end of the window", () => bench(async ({ mac: device }) => {
  const m = device("one");
  await ready(m);
  const { id } = await m.do("save", shop());
  m.pass(OPEN_MS - 1);
  await m.do("reveal", { id, what: "password" });
  m.pass(1);
  assert.deepEqual(m.events.at(-1), ["locked", { why: "time" }]);
  await m.no("LOCKED", "reveal", { id, what: "password" });
  await m.do("unlock", { password: WORDS });
  m.vault.lock("screen");
  assert.equal(m.touch.stopped, 1, "a prompt stays on the locked screen");
  await m.no("LOCKED", "reveal", { id, what: "password" });
  assert.equal((await m.do("state")).entries.length, 1, "the list needs no key");
  // The screen locks while the server still answers.
  m.after = async (_m, t) => { if (t === "/gw/vault/password-wrap") m.vault.lock("screen"); };
  await m.no("LOCKED", "unlock", { password: WORDS });
  assert.equal((await m.do("state")).open, false, "opened behind a locked screen");
  m.after = null;
  await m.no("LOCKED", "reveal", { id, what: "password" });
  // The window closes while a key is on its way.
  m.after = async (_m, t) => { if (t === "/gw/vault/password-wrap") m.vault.close(); };
  await m.no("CANCELLED", "unlock", { password: WORDS });
  await m.no("CANCELLED", "state");
  assert.equal(m.open, 0, "a timer outlives the window");
}));

test("(5) the list of devices shows this Mac by the name its person gave it, and by that of its network only where it has none", () => bench(async ({ mac: device }) => {
  const long = "Ada’s Mac in the studio on the second floor, left";
  for (const [name, computerName, shown] of [["one", async () => " Ada’s\u0007 Mac\n", "Ada’s Mac"], ["two", async () => long, long.slice(0, 40)],
    ["three", async () => null, null], ["four", async () => { throw new Error("no such program"); }, null]]) {
    const m = device(name, { computerName });
    if (name === "one") await ready(m); else { await m.do("signIn", { username: "ada", password: WORDS }); await m.do("state"); await m.do("unlock", { password: WORDS }); }
    const { ways } = await m.do("enrol"), { label } = ways.find((w) => w.here);
    if (shown) assert.equal(label, shown); else assert.ok(label && !label.endsWith(".local") && label !== "null", label);
  }
}));

test("(5) Touch ID: switched on, opens, and is over when the fingers change or the way is taken out", () => bench(async ({ mac: device }) => {
  const m = device("one");
  await ready(m);
  const { id } = await m.do("save", shop());
  m.touch.answer = "cancelled";
  await m.no("CANCELLED", "enrol");
  assert.equal((await m.do("state")).ways.length, 0);
  m.touch.answer = "ok";
  const on = await m.do("enrol");
  assert.deepEqual([on.touch, on.ways.length, on.ways[0].here, on.ways[0].kind], ["on", 1, true, "device"]);
  await m.do("lock");
  for (const [error, code] of [["cancelled", "CANCELLED"], ["failed", "CANCELLED"], ["locked", "TOUCH_LOCKED"], ["unavailable", "TOUCH_OFF"]]) { m.touch.answer = error; await m.no(code, "unlock"); }
  m.touch.answer = "ok";
  assert.equal((await m.do("unlock")).open, true, "a cancelled prompt ended the way in");
  assert.match(m.touch.reasons.at(-1), /^open your vault$/);
  assert.equal((await m.do("reveal", { id, what: "password" })).password, "placeholder-shop");
  await m.do("lock");
  m.touch.answer = "gone";
  await m.no("FINGERS", "unlock");
  assert.equal((await m.do("state")).touch, "ready");
  m.touch.answer = "ok";
  await m.no("TOUCH_OFF", "unlock");
  await m.do("unlock", { password: WORDS });
  const anew = await m.do("enrol");
  assert.equal(anew.ways.length, 1, "the old way of this Mac stayed");
  // Another Mac takes it out.
  const b = device("two");
  await b.do("signIn", { username: "ada", password: WORDS });
  await b.do("state");
  await b.do("unlock", { password: WORDS });
  await b.do("removeWay", { id: anew.ways[0].id });
  await m.do("signIn", { username: "ada", password: WORDS });
  await m.do("lock");
  await m.no("REMOVED", "unlock");
}));

test("(6) a new password and a new key; after an administrator's reset the former password still opens", () => bench(async ({ gw, root, mac: device }) => {
  const m = device("one");
  await ready(m);
  const { id } = await m.do("save", shop());
  await m.do("enrol");
  await m.no("SAME", "changePassword", { current: WORDS, password: WORDS });
  await m.do("changePassword", { current: WORDS, password: OTHER });
  await m.do("lock");
  await m.no("PROOF", "unlock", { password: WORDS });
  await m.do("unlock", { password: OTHER });
  const b = device("two");
  await b.do("signIn", { username: "ada", password: OTHER });
  await b.do("state");
  await b.do("unlock", { password: OTHER });
  const turned = await m.do("rotate", { password: OTHER });
  assert.deepEqual([turned.ways, turned.touch, turned.open], [[], "ready", true]);
  assert.equal((await m.do("reveal", { id, what: "password" })).password, "placeholder-shop");
  await b.no("KEY_GEN", "remove", { id, rev: 1 });
  await b.do("unlock", { password: OTHER });
  assert.equal((await b.do("reveal", { id, what: "password" })).password, "placeholder-shop");
  // The administrator does not get in, and the vault does not go with the old password.
  const { user } = (await root.ask("GET", "/gw/admin/administration")).json, given = await passwordKeys("placeholder-reset");
  const { kek: _kek, ...credential } = given;
  assert.equal((await root.ask("POST", `/gw/admin/users/${user.find((u) => u.username === "ada").id}/password`, credential)).status, 200);
  await m.no("SIGNED_OUT", "state");
  await m.do("signIn", { username: "ada", password: "placeholder-reset" });
  assert.equal((await m.do("state")).password, "former");
  await m.do("lock");
  await m.no("LOCKED", "changePassword", { current: "placeholder-reset", password: WORDS });
  await m.do("unlock", { password: OTHER });
  assert.equal((await m.do("changePassword", { current: "placeholder-reset", password: WORDS })).password, "current");
  await m.do("lock");
  await m.do("unlock", { password: WORDS });
  // A change whose answer never came may have arrived.
  m.after = null;
  const pass = m.answer;
  m.answer = (_m, t) => (t === "/gw/account/password" ? { status: 0, json: null } : null);
  await m.no("OFFLINE", "changePassword", { current: WORDS, password: OTHER }); // the sign-in still has the old one: known, not guessed
  let away = false;
  m.answer = (_m, t) => { away ||= t === "/gw/account/password"; return away ? { status: 0, json: null } : null; };
  await m.no("UNSURE", "changePassword", { current: WORDS, password: OTHER });
  m.answer = pass;
  assert.ok(gw.alive());
}));

test("(7) an agent asks: the website from the gateway, asked anew each time, sealed for this one form", () => bench(async ({ gate, mac: device }) => {
  const m = device("one");
  await ready(m);
  const { id } = await m.do("save", shop({ totp: "GEZDGNBVGY3TQOJQ" }));
  await m.do("enrol");
  const asked = await m.ask(gate.wait(1));
  assert.deepEqual([asked.site.host, asked.top, asked.candidates.map((c) => c.username)], ["shop.example.com", null, ["ada"]]);
  // The vault is open from just now; the approval asks all the same.
  const before = m.touch.reasons.length;
  m.touch.answer = "cancelled";
  await m.no("CANCELLED", "approve", { ...m.asked, entryId: id });
  assert.deepEqual(m.touch.reasons.slice(before), ["sign in to shop.example.com as ada"]);
  assert.equal(gate.got.length, 0);
  m.touch.answer = "ok";
  await m.do("approve", { ...m.asked, entryId: id });
  await m.no("LOCKED", "reveal", { id, what: "password" });
  assert.deepEqual(await m.outcome(1), { requestId: REQUEST(1), outcome: "signed_in", detail: null, purpose: "login", offer: null });
  assert.deepEqual(gate.got, [{ id: REQUEST(1), value: { username: "ada", password: "placeholder-shop" }, origin: SHOP }]);
  // A code alone.
  await m.ask(gate.wait(2, { purpose: "code", fields: ["code"] }));
  await m.do("approve", { ...m.asked, entryId: id, password: WORDS });
  assert.match(gate.got[1].value.code, /^\d{6}$/);
  assert.deepEqual(Object.keys(gate.got[1].value), ["code"]);
  // The server offers an entry that was stored for another website.
  await m.do("unlock", { password: WORDS });
  const bank = (await m.do("save", shop({ sites: ["https://bank.example.net"], username: "bank" }))).id;
  m.change = (_m, t, json) => (/\/open$/.test(t) ? { ...json, candidates: [{ ...json.candidates[0], entryId: bank }] } : json);
  await m.ask(gate.wait(3));
  await m.no("OTHER_SITE", "approve", { ...m.asked, entryId: bank, password: WORDS });
  m.change = null;
  assert.equal(gate.got.length, 2);
  // The time ran out, and the page now shows a form of somebody else.
  await m.ask(gate.wait(4));
  m.pass(90_000);
  gate.requests.get(REQUEST(4)).asks.topOrigin = "https://evil.example.net";
  const changed = await m.no("CHANGED", "approve", { ...m.asked, entryId: id, password: WORDS });
  m.asked = { requestId: changed.request.id, grantId: changed.request.grantId };
  assert.equal(changed.request.top.host, "evil.example.net");
  assert.equal(gate.got.length, 2);
  await m.do("decline", m.asked);
  assert.deepEqual(gate.declined, [REQUEST(4)]);
  await m.no("REQUEST_GONE", "approve", { ...m.asked, entryId: id, password: WORDS });
  await m.no("REQUEST_GONE", "request", { id: REQUEST(99) });
  await m.no("BODY", "request", { id: "../x" });
}));

test("(8) typed for a new website: sent without the vault, kept after the sign-in and only then", () => bench(async ({ gate, mac: device }) => {
  const m = device("one"), site = { origin: "https://new.example.com", topOrigin: "https://new.example.com" };
  await ready(m);
  await m.do("lock");
  const type = async (n, more, status, keep = true) => {
    const request = await m.ask(gate.wait(n, { ...site, ...more }, status));
    assert.deepEqual(request.candidates, []);
    await m.do("approveTyped", more?.fields ? { ...m.asked, code: "123 456" } : { ...m.asked, username: "ada", password: `placeholder-${n}`, keep });
    return m.outcome(n);
  };
  await m.ask(gate.wait(10, site));
  await m.no("EMPTY", "approveTyped", { ...m.asked, username: "ada", password: "" });
  assert.equal((await type(11, {}, "rejected")).offer, null);
  await m.no("TYPED_GONE", "keepTyped", { ...m.asked, scopes: everywhere });
  assert.equal((await type(12, {}, "signed_in", false)).offer, null);
  await m.no("TYPED_GONE", "keepTyped", { ...m.asked, scopes: everywhere });
  // The website asks for a code first: the offer comes with the second answer of the same agent.
  assert.deepEqual([(await type(13, {}, "code_needed")).outcome, (await type(14, { purpose: "code", fields: ["code"] }, "signed_in")).offer?.sure], ["code_needed", true]);
  assert.deepEqual(gate.got.at(-1).value, { code: "123456" });
  await m.no("LOCKED", "keepTyped", { requestId: REQUEST(13), scopes: everywhere });
  await m.do("unlock", { password: WORDS });
  await m.do("keepTyped", { requestId: REQUEST(13), scopes: [{ kind: "project", id: "p1" }] });
  const [e] = (await m.do("state")).entries;
  assert.deepEqual([e.sites, e.username, e.scopes], [["https://new.example.com"], "ada", [{ kind: "project", id: "p1" }]]);
  await m.do("unlock", { password: WORDS });
  assert.equal((await m.do("reveal", { id: e.id, what: "password" })).password, "placeholder-13");
  // After a second step nobody knows either: asked, like after "unknown". It is the last word on nothing else.
  const second = { origin: "https://second.example.com", topOrigin: "https://second.example.com" };
  assert.equal((await type(16, second, "second_step")).offer.sure, false);
  assert.equal((await type(17, { ...second, origin: "https://short.example.com" }, "too_long")).offer, null);
  // Nobody answered the question whether to keep it.
  const other = { origin: "https://unsure.example.com", topOrigin: "https://unsure.example.com" };
  assert.deepEqual((await type(15, other, "unknown")).offer.sure, false);
  m.pass(TYPED_MS);
  await m.no("TYPED_GONE", "keepTyped", { ...m.asked, scopes: everywhere });
}));

test("(9) a server that went back: nothing opens until the person read it, an older key never", () => bench(async ({ mac: device }) => {
  const m = device("one");
  await ready(m);
  const { id } = await m.do("save", shop());
  await m.do("rotate", { password: WORDS });
  const spoil = (over) => { m.change = (method, t, json) => (method === "GET" && t === "/gw/vault" ? { ...json, ...over } : json); };
  for (const [trouble, over] of [["older", { revision: 0 }], ["epoch", { epoch: crypto.randomUUID() }], ["key", { keyGen: 1 }], ["gone", { exists: false }]]) {
    spoil(over);
    const s = await m.do("state");
    assert.deepEqual([s.trouble, s.open], [trouble, false]);
    assert.equal((await m.no("TROUBLE", "unlock", { password: WORDS })).trouble, trouble);
    await m.no("TROUBLE", "scopes", { id, scopes: everywhere });
    await m.no("TROUBLE", "setUp", { current: WORDS, password: OTHER });
    await m.no("TROUBLE", "changePassword", { current: WORDS, password: OTHER });
  }
  spoil({ keyGen: 1 });
  await m.do("state");
  await m.no("TROUBLE", "accept", { trouble: "key" });
  spoil({ revision: 0 });
  await m.do("state");
  await m.no("TROUBLE", "accept", { trouble: "epoch" });
  assert.equal((await m.do("accept", { trouble: "older" })).trouble, null);
  m.change = null;
  assert.equal((await m.do("state")).trouble, null);
}));

test("(10) the export asks anew, is for this user alone and says what it could not read; the vault deleted with everything", () => bench(async ({ mac: device }) => {
  const m = device("one"), file = `${m.file}.csv`;
  await ready(m);
  await m.do("save", shop());
  assert.equal((await m.do("exportAll", { password: WORDS })).cancelled, true);
  m.saveTo = file;
  await m.no("TOUCH_OFF", "exportAll");
  assert.equal(fs.existsSync(file), false, "an open vault was enough");
  await m.do("unlock", { password: WORDS });
  assert.deepEqual((await m.do("exportAll", { password: WORDS })).unreadable, []);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.match(fs.readFileSync(file, "utf8"), /https:\/\/shop\.example\.com,ada,placeholder-shop/);
  assert.ok((await m.do("log")).rows.some((r) => /export/.test(r.kind)));
  await m.no("NAME", "deleteAll", { username: "somebody" });
  await m.no("LOCKED", "deleteAll", { username: "ada" });
  assert.equal((await m.do("deleteAll", { username: "Ada", password: WORDS })).exists, false);
  assert.ok(!fs.readFileSync(m.file, "utf8").includes("epoch"));
  assert.equal((await m.do("state")).trouble, null, "a vault the person deleted counts as lost");
}));

test("what is no action is refused, and a failure inside names no value", () => bench(async ({ mac: device }) => {
  const m = device("one"), lines = [], error = console.error;
  for (const [a, args] of [["toString"], ["__proto__"], ["state", []], ["state", "x"], [undefined]]) assert.deepEqual(await m.vault.call(a, args), { ok: false, code: "BODY" });
  await ready(m);
  console.error = (...x) => lines.push(x.join(" "));
  try { assert.deepEqual(await m.call("save", { ...shop(), sites: [{ toString() { throw new Error("placeholder-in-an-error"); } }] }), { ok: false, code: "FAILED" }); } finally { console.error = error; }
  assert.equal(lines.length, 1);
  assert.ok(!lines[0].includes("placeholder"), lines[0]);
}));
