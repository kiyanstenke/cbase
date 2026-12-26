// Whose account and whose vault it is, and which password goes where: another account signed in, a server that names another one or another
// vault, an account from before 0.16. client/vault/vault.js and answers.js against the real gateway (vault-bench.mjs), which is spoiled on purpose.
//
// The promises and what breaks them (each seen red):
//  (5) what this Mac remembers holds for the host, whatever its scheme and port. Sabotage: `server.host` in vault.js ⇒ red.
// (10) the other account: no key, no typed value and no request goes on. Sabotage: the `seen` line out of load ⇒ red.
// (11) an old server signs in readable: currentKeys refuses. Sabotage: SIGN_IN_AGAIN out ⇒ red. One entry that cannot be opened does not
//      take the export along. Sabotage: `throw x` for every code ⇒ red. Kept over an existing login, its other websites stay. Sabotage:
//      `sites: [mine.origin]` alone in keepTyped ⇒ red.
// (12) everything a page asks for belongs to the account it was drawn for. Sabotages: `ours()` out of load; the owner check out of run; the
//      `userId` line out of keepTyped; `mineOr` out of openRequest or send; `still(…)` out of place, of log or of load ⇒ red.
// (17) an ended session is told as one. Sabotage: `view ?? refuse("SIGNED_OUT")` out of entryOf together with the load in run ⇒ red.
// (31) an answer belongs to its question: cancelled or locked meanwhile, nothing opens. Sabotages: `cancels` out of stillAsked; the
//      `stillAsked` line out of keep, out of open; `vaultKey === former` out of rotate, twice ⇒ red.
// (32) no easy password for the vault key, whatever the server says. Sabotages: `strong(password)` out of renewPasswordWay, of rotate ⇒ red.
// (35) a user name has the user id it had: another one is another vault, or none any more. Sabotages: `strange` as false; `belongs` out of
//      load, out of accept ⇒ red.
// (37) an order opens nothing a second time: locked meanwhile is told apart from shut before. Sabotages: `meanwhile` always, or never; `key()` before the refusal with `clash` out ⇒ red.
// (38) what goes wrong late for one account takes nothing from the next. Sabotages: `ours()` out of load; `nobodyKnows(e)` for `(x)` in rotate ⇒ red.
// (40) the account's name is the one of the last sign-in, or there is no answer. Sabotages: the comparison out of load, out of signIn; the
//      sign-out after it; the name of the first look not kept ⇒ red.
// (41) no readable password after the sign-in, whatever name and scheme the server names. Sabotage: SIGN_IN_AGAIN out of currentKeys ⇒ red.
// (42) the same epoch and key generation with another key is another vault. Sabotages: `recognised` out of openByPassword, out of openByTouch;
//      `foreign` out of load; `known` out of the notes of setUp or rotate ⇒ red.
// (46) the day of the update, against the database 0.15.1 wrote: a session from before sets up and changes the password in one go, and the main
//      window stays signed in. Sabotages: `enter` out of currentKeys; `upgrade` out of its body; "PROOF" out of the call ⇒ red.
// (47) the line breaks between that sign-in and the rest: the next attempt goes through, the readable password went out once. Sabotage:
//      `memory.learn` out of enter ⇒ red.
// (48) that sign-in is none where proofs are known to be taken, and an answer for another account ends it. Sabotages: each of the three
//      conditions in currentKeys (`view.exists` in (41)), the comparison of the names in enter ⇒ red.
// (54) the account goes with one password: then this Mac forgets its name, its id and its way in, and the main window starts over; nothing of it before
//      the server took it. Without an answer the sign-in says whether it is gone. Sabotages: `drop` out of deleteAccount, `delete s.owners[n]`, `s.proofs`
//      out of it; `accountGone()` before the request; the OFFLINE line; `gone` without `enter` ⇒ red.
// (55) the present password can be changed without opening the vault that opens with a former one, and only when the person says so. Sabotages: `without`
//      out of the condition; `carry` as true ⇒ red.
// (56) a server that no longer serves this app: nothing is asked for and no password is sent. Sabotages: `served` out of load, out of signIn ⇒ red.
//
// Run:  node --test client/test/vault-account.test.mjs
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import test from "node:test";
import { knownKey, newVaultKey, passwordKeys, sealWrap } from "../vault/crypto.js";
import { deviceMemory } from "../vault/memory.js";
import { API_LEVEL, OPEN_MS } from "../vault/vault.js";
import { bench, benchOfTheUpdate, everywhere, kept, NEW, OLD, OTHER, readable, readableSent, ready, REQUEST, second, shop, SHOP, signedInAs, somebodyElse, WORDS } from "./vault-bench.mjs";

test("(5) the memory holds for the host: another port or https is the same server", () => bench(async ({ gw, mac: device }) => {
  const m = device("one");
  await ready(m);
  await m.do("rotate", { password: WORDS });
  for (const address of [`https://${new URL(gw.base).hostname}`, `http://${new URL(gw.base).hostname}:1`]) {
    const moved = device("one", { server: new URL(address) });
    moved.answer = (_m, t) => (t === "/gw/login/start" ? { status: 200, json: { scheme: 1 } } : null);
    await moved.no("DOWNGRADE", "signIn", { username: "ada", password: WORDS, readable: true });
    moved.answer = null;
    await moved.do("signIn", { username: "ada", password: WORDS });
    moved.change = (method, t, json) => (method === "GET" && t === "/gw/vault" ? { ...json, keyGen: 1 } : json);
    assert.equal((await moved.do("state")).trouble, "key", address);
  }
  const { userId } = Object.fromEntries(Object.entries(Object.values(JSON.parse(fs.readFileSync(m.file, "utf8")).servers)[0].accounts).map(([k]) => ["userId", k]));
  assert.equal(deviceMemory(m.file).account(new URL(gw.base).hostname, userId).keyGen, 2);
}));

test("(10) somebody else signs in: nothing of the former account goes on", () => bench(async ({ gate, mac: device }) => {
  const m = device("one");
  await ready(m);
  await m.do("save", shop());
  await m.ask(gate.wait(1, NEW, "code_needed"));
  await m.do("approveTyped", { ...m.asked, username: "ada", password: "placeholder-typed", keep: true });
  await m.outcome(1);
  await m.ask(gate.wait(2, NEW));
  await m.do("unlock", { password: WORDS });
  await m.do("signIn", { username: "root", password: OLD, readable: true });
  assert.deepEqual([(await m.do("state")).open, m.events.slice(-2)], [false, [["locked", { why: "user" }], ["dropped", { requestId: REQUEST(1) }]]]);
  await m.no("TYPED_GONE", "keepTyped", { requestId: REQUEST(1), scopes: everywhere });
  await m.no("REQUEST_GONE", "approveTyped", { ...m.asked, username: "ada", password: "placeholder-typed" });
}));

test("(11) an account still at the readable password, an entry nobody can open, a login with more websites, a brake without a code", () => bench(async ({ gate, mac: device }) => {
  const m = device("one"), file = `${m.file}.csv`;
  await ready(m);
  const { id } = await m.do("save", shop({ sites: [SHOP, "https://www.example.com"], note: "placeholder-note" }));
  await m.do("save", shop({ username: "eve", password: "placeholder-eve" }));
  // The account is at the readable password again and this Mac does not know better: no proof can be made, and nothing readable goes out.
  const forgetful = device("one", { memory: { ...deviceMemory(m.file), knows: () => false } }), legacy = (_m, t) => (t === "/gw/login/start" ? { status: 200, json: { scheme: 1 } } : null);
  await forgetful.do("signIn", { username: "ada", password: WORDS });
  await forgetful.do("state");
  await forgetful.do("unlock", { password: WORDS });
  forgetful.answer = legacy;
  await forgetful.no("SIGN_IN_AGAIN", "rotate", { password: WORDS });
  m.answer = legacy;
  await m.no("DOWNGRADE", "rotate", { password: WORDS });
  m.answer = null;
  // One entry of the server is not what was stored.
  m.saveTo = file;
  m.change = (method, t, json) => (method === "GET" && t === "/gw/vault" ? { ...json, entries: json.entries.map((e) => (e.id === id ? { ...e, username: "somebody" } : e)) } : json);
  assert.deepEqual((await m.do("exportAll", { password: WORDS })).unreadable, [SHOP]);
  assert.match(fs.readFileSync(file, "utf8"), /placeholder-eve/);
  m.change = null;
  // A new password typed for the login: its other website and its note stay.
  await m.do("state");
  await m.ask(gate.wait(1));
  await m.do("approveTyped", { ...m.asked, username: "ada", password: "placeholder-new", keep: true });
  assert.equal((await m.outcome(1)).offer.replaces, id);
  await m.do("unlock", { password: WORDS });
  await m.do("keepTyped", { requestId: REQUEST(1), scopes: everywhere, replaces: id });
  const e = (await m.do("state")).entries.find((x) => x.id === id);
  assert.deepEqual([e.sites, e.hasNote], [[SHOP, "https://www.example.com"], true]);
  await m.do("unlock", { password: WORDS });
  assert.equal((await m.do("reveal", { id, what: "password" })).password, "placeholder-new");
  m.answer = (_m, t) => (t === "/gw/login" ? { status: 429, json: { error: "slow down" } } : null);
  await m.no("BRAKE", "signIn", { username: "ada", password: WORDS });
}));

test("(12) another account signed in meanwhile: nothing a former screen asks for reaches it, and back again everything goes on", () => bench(async ({ root, gate, mac: device }) => {
  const bob = (await somebodyElse(root, device("theirs"))).me, m = device("one");
  await ready(m);
  const { id } = await m.do("save", shop()), ada = m.me;
  await m.ask(gate.wait(1, NEW));
  await m.do("approveTyped", { ...m.asked, username: "ada", password: "placeholder-typed", keep: true });
  await m.outcome(1);
  await m.ask(gate.wait(2, NEW));
  await m.do("signIn", { username: "bob", password: OTHER });
  const before = m.sent.length, all = {
    save: shop(), scopes: { id, scopes: everywhere }, standing: { id, on: true }, remove: { id, rev: 1 }, reveal: { id, what: "password" }, copy: { id, what: "username" }, code: { id }, setUp: { current: OTHER },
    changePassword: { current: OTHER, password: WORDS }, rotate: { password: OTHER }, renewPasswordWay: { password: OTHER }, unlock: { password: OTHER }, enrol: {}, removeWay: { id }, exportAll: { password: OTHER }, deleteAll: { username: "bob", password: OTHER },
    keepTyped: { requestId: REQUEST(1), scopes: everywhere }, approve: { ...m.asked, entryId: id, username: "ada", password: OTHER }, approveTyped: { ...m.asked, username: "ada", password: "placeholder-typed" }, decline: m.asked, request: { id: REQUEST(2) }, log: {}, state: {},
  };
  // First as the main process learns it: by a session of the main window, about which nobody told it. Then with the state of the other one.
  await m.no("OTHER_USER", "unlock", { userId: ada, password: OTHER });
  for (const [action, args] of Object.entries(all)) await m.no("OTHER_USER", action, { userId: ada, ...args });
  for (const action of Object.keys(all).filter((x) => x !== "state")) await m.no("OTHER_USER", action, { ...all[action], userId: undefined });
  assert.deepEqual(m.sent.slice(before).filter((r) => r.method !== "GET" && r.target !== "/gw/login/start"), [], "something went out for the other account");
  assert.deepEqual([gate.got.length, gate.declined], [1, []]);
  await m.no("OTHER_USER", "keepTyped", { userId: bob, ...all.keepTyped }); // nor for whoever is signed in now
  // Signed in again as before: the form, the request and the typed login go on.
  await m.do("signIn", { username: "ada", password: WORDS });
  await m.do("state", { userId: ada });
  await m.do("unlock", { userId: ada, password: WORDS });
  await m.do("keepTyped", { userId: ada, ...all.keepTyped });
  await m.no("GRANT_GONE", "approveTyped", { userId: ada, ...all.approveTyped }); // the grant ended with the session; the next click opens the request anew
  await m.do("approveTyped", { userId: ada, ...all.approveTyped });
  // The window turns to the other one: now what the former typed is gone.
  await m.ask(gate.wait(3, { origin: "https://two.example.com", topOrigin: "https://two.example.com" }));
  await m.do("approveTyped", { ...m.asked, username: "ada", password: "placeholder-typed", keep: true });
  await m.do("signIn", { username: "bob", password: OTHER });
  assert.deepEqual((await m.do("state")).entries, []);
  assert.deepEqual(m.events.at(-1), ["dropped", { requestId: REQUEST(3) }]);
  await m.no("TYPED_GONE", "keepTyped", { requestId: REQUEST(3), scopes: everywhere });
}));

test("(12) the session changes in the middle: an answer to an agent, a log, the names of the workspaces and the name of the account", () => bench(async ({ root, gate, mac: device }) => {
  await somebodyElse(root, device("theirs"));
  const m = device("one");
  await ready(m);
  await m.do("save", shop());
  const ada = m.me, turnTo = async (username, password) => { const s = device(`s-${username}`); await s.do("signIn", { username, password }); return s; };
  const bob = await turnTo("bob", OTHER);
  // From the named request on, the server answers as it answers the other session.
  const from = (at) => { let on = false; m.answer = async (method, t, body) => { on ||= at.test(t); return on ? bob.request(method, t, body) : null; }; };
  for (const [n, action, at] of [[1, "approveTyped", /\/approve$/], [2, "decline", /\/decline$/], [3, "request", /\/open$/]]) {
    await m.do("state");
    await m.ask(gate.wait(n, NEW));
    gate.requests.delete(REQUEST(n)); // the environment of the other one knows no such request
    from(at);
    await m.no("OTHER_USER", action, { userId: ada, ...(action === "request" ? { id: REQUEST(n) } : m.asked), username: "ada", password: "placeholder-typed" });
    m.answer = null;
  }
  assert.deepEqual([gate.got, gate.declined], [[], []]);
  for (const [action, at] of [["log", /\/log\?/], ["places", /\/api\/workspaces$/]]) {
    await m.do("state");
    from(at);
    await m.no("OTHER_USER", action, { userId: ada });
    m.answer = null;
  }
  assert.deepEqual((await m.do("places", { userId: ada })).places.map((w) => w.name), ["Webshop"]);
  await m.no("OTHER_USER", "places", { userId: bob.me ?? "somebody" });
  // The name comes with one answer, the vault with the next: a name of one and a vault of the other is no state.
  from(/\/gw\/vault$/);
  await m.no("OTHER_USER", "state", { userId: null });
}));

test("(17) the session is over and the vault shut: every button of a login says so, and none that the login is gone", () => bench(async ({ mac: device }) => {
  const m = device("one");
  await ready(m);
  const { id } = await m.do("save", shop({ totp: "GEZDGNBVGY3TQOJQ" }));
  await m.do("lock");
  m.signOut();
  await m.no("SIGNED_OUT", "unlock", { password: WORDS });
  for (const [action, args] of [["reveal", { what: "password" }], ["reveal", { what: "note" }], ["code", {}], ["copy", { what: "username" }], ["copy", { what: "password" }], ["scopes", { scopes: everywhere }], ["standing", { on: true }], ["remove", { rev: 1 }], ["save", shop({ id, rev: 1 })]]) {
    await m.no("SIGNED_OUT", action, { id, ...args });
  }
}));

test("(31) the answer to a password belongs to its question: cancelled or locked meanwhile, nothing opens, neither do a new key and a set-up", () => bench(async ({ gate, mac: device }) => {
  const m = device("one"), at = (target, then) => { m.after = async (_m, t) => { if (t === target) { m.after = null; await then(); } }; }, open = async () => (await m.do("state")).open;
  const cancel = () => m.call("cancelTouch"), screen = () => m.vault.lock("screen"), WRAP = "/gw/vault/password-wrap";
  await m.do("signIn", { username: "ada", password: OLD });
  await m.do("state");
  m.after = async (method, t) => { if (method === "POST" && t === "/gw/vault") { m.after = null; screen(); } };
  assert.deepEqual((await m.do("setUp", { current: OLD, password: WORDS })).open, false);
  await m.do("unlock", { password: WORDS });
  const { id } = await m.do("save", shop());
  await m.do("lock");
  at(WRAP, cancel);
  await m.no("CANCELLED", "unlock", { password: WORDS });
  assert.equal(await open(), false);
  await m.ask(gate.wait(1));
  for (const [then, code] of [[cancel, "CANCELLED"], [screen, "LOCKED"]]) {
    at(WRAP, then);
    await m.no(code, "approve", { ...m.asked, entryId: id, password: WORDS });
  }
  assert.deepEqual(gate.got, []);
  for (const lost of [false, true]) for (const shut of [screen, () => m.pass(OPEN_MS)]) {
    await m.do("unlock", { password: WORDS });
    at("/gw/vault/rotate", shut);
    m.lose = (_m, t) => lost && t === "/gw/vault/rotate";
    assert.equal((await m.do("rotate", { password: WORDS })).open, false, `open again after a lock, ${lost ? "without" : "with"} an answer`);
    m.lose = null;
  }
  await m.do("unlock", { password: WORDS });
  at("/gw/vault/wraps", screen);
  assert.equal((await m.do("enrol")).open, false);
}));

test("(32) a password that is easy to guess gets no vault key, and a vault that is hidden is none to choose one for", () => bench(async ({ mac: device }) => {
  const m = device("one"), weak = "sommer24";
  await ready(m);
  m.sent.length = 0;
  for (const action of ["renewPasswordWay", "rotate"]) await m.no("TOO_WEAK", action, { password: weak });
  assert.deepEqual(m.sent, []);
  m.change = (method, t, json) => (method === "GET" && t === "/gw/vault" ? { ...json, exists: false } : json);
  assert.equal((await m.no("TROUBLE", "changePassword", { current: WORDS, password: weak })).trouble, "gone");
}));

test("(35) the server names another user id for a known name: another vault, or none any more, and neither is taken for new", () => bench(async ({ root, mac: device }) => {
  const m = device("one"), as = (more) => { const userId = crypto.randomUUID(); m.change = (method, t, json) => (method === "GET" && t === "/gw/vault" ? { ...json, userId, ...more } : json); };
  await somebodyElse(root, m); // two people at one Mac: no reason to warn
  await ready(m);
  await m.do("save", shop());
  assert.equal((await m.do("state")).trouble, null);
  as({ exists: false });
  assert.equal((await m.do("state")).trouble, "gone");
  await m.no("TROUBLE", "changePassword", { current: WORDS, password: "sommer24" });
  as({ epoch: crypto.randomUUID(), keyGen: 1, revision: 1, entries: [], wraps: [] });
  for (let i = 0; i < 2; i++) assert.equal((await m.do("state")).trouble, "epoch");
  m.sent.length = 0;
  await m.no("TROUBLE", "unlock", { password: WORDS });
  await m.no("TROUBLE", "save", shop());
  assert.ok(!m.sent.some((r) => r.method !== "GET"));
  // The person knows why: from then on that one belongs to the name, and the former one is the stranger.
  assert.equal((await m.do("accept", { trouble: "epoch" })).trouble, null);
  assert.equal((await m.do("state")).trouble, null);
  m.change = null;
  assert.equal((await m.do("state")).trouble, "epoch");
}));

test("(37) the vault is locked while an order looks at the state: the order is over, and says that it was open", () => bench(async ({ mac: device }) => {
  const m = device("one"), e = shop(), look = () => { m.after = async (method, t) => { if (method === "GET" && t === "/gw/vault") { m.after = null; m.vault.lock("screen"); } }; };
  await ready(m);
  await m.do("save", e);
  await m.do("standing", { id: e.id, on: true });
  m.sent.length = 0;
  for (const [action, args] of [["save", { id: e.id, rev: 1, note: "n" }], ["standing", { id: e.id, on: true }]]) {
    look();
    assert.equal((await m.no("LOCKED", action, args)).meanwhile, true);
    assert.equal((await m.no("LOCKED", action, args)).meanwhile, undefined);
    await m.do("unlock", { password: WORDS });
  }
  assert.deepEqual(readable(m), []);
  // The question about two versions is on its way to the page: the note of the other one does not come along any more.
  const b = await second(device), { state } = m.touch;
  await b.do("save", { id: e.id, rev: 1, note: "placeholder-theirs", standing: "drop" });
  m.touch.state = async () => { m.vault.lock("screen"); return "ready"; };
  assert.ok(!JSON.stringify(await m.no("LOCKED", "save", { id: e.id, rev: 1, note: "mine" })).includes("placeholder"));
  m.touch.state = state;
}));

test("(38) an order of one account fails when the next one is signed in: their way into the vault and their permissions stay", () => bench(async ({ root, gw, mac: device }) => {
  const m = await somebodyElse(root, device("one")), host = new URL(gw.base).hostname, theirs = shop(), bob = m.me, s = device("s-bob");
  await m.do("save", theirs);
  await m.do("standing", { id: theirs.id, on: true });
  await m.do("enrol");
  const kept = () => deviceMemory(m.file).account(host, bob), before = kept();
  assert.ok(before.way && before.standing[theirs.id] === false);
  await ready(m);
  const e = shop();
  await m.do("save", e);
  await m.do("enrol");
  await s.do("signIn", { username: "bob", password: OTHER });
  const way = (await m.do("state")).ways[0].id, ada = m.me;
  for (const [action, args] of [["enrol", {}], ["rotate", { password: WORDS }], ["removeWay", { id: way }], ["standing", { id: e.id, on: false }], ["remove", { id: e.id, rev: 1 }], ["deleteAll", { username: "ada" }]]) {
    m.answer = null;
    await m.do("signIn", { username: "ada", password: WORDS });
    await m.do("state");
    await m.do("unlock", { password: WORDS });
    let on = false; // its change gets no answer, and from then on the session is the other one
    m.answer = async (method, t, body) => { if (on) return s.request(method, t, body); if (method !== "GET" && t.startsWith("/gw/vault")) { on = true; return { status: 0, json: null }; } return null; };
    await m.no("OTHER_USER", action, { userId: ada, ...args });
    assert.ok(on, action);
    assert.deepEqual(kept(), before, action);
  }
}));

test("(40) the server names another account: nothing is looked up under a name nobody signed in with here", () => bench(async ({ root, mac: device }) => {
  const m = device("one"), named = (username, more = {}) => { m.change = (method, t, json) => (t === "/gw/info" ? { ...json, user: { ...json.user, username } } : method === "GET" && t === "/gw/vault" ? { ...json, userId: crypto.randomUUID(), ...more } : json); };
  await somebodyElse(root, device("theirs"));
  await ready(m);
  await m.do("save", shop());
  const before = kept(m);
  for (const [name, more] of [["ada\u2060.", { exists: false }], ["\u0430da", { epoch: crypto.randomUUID(), entries: [], wraps: [] }], ["ada2", {}]]) {
    named(name, more);
    assert.equal((await m.no("OTHER_NAME", "state")).name, "ada");
    m.sent.length = 0;
    for (const [action, args] of [["changePassword", { current: WORDS, password: "sommer24" }], ["setUp", { current: WORDS }], ["save", shop()], ["unlock", { password: WORDS }]]) await m.no("OTHER_USER", action, args);
    assert.ok(!m.sent.some((r) => r.method !== "GET"));
  }
  assert.deepEqual(kept(m), before);
  // Signed in as ada, and the answer is about somebody else.
  m.change = (_m, t, json) => (t === "/gw/login" ? { ...json, user: { ...json.user, username: "eve" } } : json);
  assert.equal((await m.no("OTHER_NAME", "signIn", { username: "bob", password: OTHER })).name, "bob");
  assert.deepEqual([kept(m).last, kept(m).names], ["ada", ["ada"]]);
  m.change = null;
  await m.no("SIGNED_OUT", "state"); // that session is over: nobody else takes it over either
  // Another spelling is the same account, and somebody else who signs in is no lie.
  await m.do("signIn", { username: " ADA ", password: WORDS });
  assert.equal((await m.do("state")).trouble, null);
  await m.do("signIn", { username: "bob", password: OTHER });
  assert.equal((await m.do("state")).user.username, "bob");
  // A session from before this Mac kept the name: the first look sets it.
  const data = JSON.parse(fs.readFileSync(m.file, "utf8"));
  for (const s of Object.values(data.servers)) delete s.last;
  fs.writeFileSync(m.file, JSON.stringify(data));
  const again = device("one", { request: m.request });
  await again.do("state");
  assert.equal(kept(again).last, "bob");
  named("bob.");
  await again.no("OTHER_NAME", "state");
}));

test("(41) signed in once by proof: no order sends the password in readable form, whatever the server says it wants", () => bench(async ({ gate, mac: device }) => {
  const m = device("one");
  await ready(m);
  const { id } = await m.do("save", shop());
  await m.ask(gate.wait(1));
  const orders = [["changePassword", { current: WORDS, password: OTHER }], ["renewPasswordWay", { password: WORDS }], ["rotate", { password: WORDS }], ["approve", { ...m.asked, entryId: id, password: WORDS }], ["exportAll", { password: WORDS }], ["deleteAll", { username: "ada", password: WORDS }], ["setUp", { current: WORDS }], ["unlock", { password: WORDS }]];
  for (const username of ["ada", "ada."]) for (const start of [{ status: 200, json: { scheme: 1 } }, { status: 404, json: null }]) {
    m.answer = (_m, t) => (t === "/gw/login/start" ? start : null);
    m.change = (_m, t, json) => (t === "/gw/info" ? { ...json, user: { ...json.user, username } } : json);
    m.sent.length = 0;
    for (const [action, args] of orders) await m.call(action, args);
    const said = JSON.stringify(m.sent.map((r) => r.body ?? null));
    assert.ok(m.sent.length > 0 && ![WORDS, OTHER].some((w) => said.includes(w)), username);
  }
  // Nor from a Mac that has the session and knows nothing of proofs.
  const signedIn = device("two", { request: (method, t, body, headers) => (t === "/gw/login/start" ? { status: 200, json: { scheme: 1 } } : m.request(method, t, body, headers)) });
  m.answer = m.change = null;
  await m.do("signIn", { username: "ada", password: WORDS });
  await signedIn.do("state");
  m.sent.length = 0;
  await signedIn.no("SIGN_IN_AGAIN", "deleteAll", { username: "ada", password: WORDS });
  assert.ok(!JSON.stringify(m.sent).includes(WORDS));
}));

test("(42) a vault of the server's making around the known epoch and key generation is another vault: said, nothing opened, nothing written", () => bench(async ({ mac: device }) => {
  const m = device("one");
  await ready(m);
  await m.do("save", shop());
  const known = () => Object.values(kept(m).accounts)[0].known, mine = known();
  assert.equal(mine.keyGen, 1);
  // The server has learned the password: it wraps a key of its own for it and keeps every number.
  const keys = await passwordKeys(WORDS), theirs = newVaultKey(), id = crypto.randomUUID(), wrap = { id, keyGen: 1, cipher: sealWrap(keys.kek, theirs, { kind: "password", userId: m.me, wrapId: id, keyGen: 1 }) };
  const lie = () => {
    m.change = (method, t, json) => (method === "GET" && t === "/gw/vault" ? { ...json, revision: json.revision + 1, entries: [], wraps: [], password: { ...json.password, id, salt: keys.salt, iterations: keys.iterations } } : json);
    m.answer = (_m, t) => (t === "/gw/vault/password-wrap" ? { status: 200, json: wrap } : null);
  };
  lie();
  await m.do("lock");
  assert.equal((await m.do("state")).trouble, null, "by its numbers nothing is odd about it");
  m.sent.length = 0;
  assert.equal((await m.no("TROUBLE", "unlock", { password: WORDS })).trouble, "epoch");
  for (let i = 0; i < 2; i++) { const s = await m.do("state"); assert.deepEqual([s.trouble, s.open], ["epoch", false]); }
  await m.no("TROUBLE", "save", shop());
  assert.deepEqual([m.sent.filter((r) => r.method !== "GET").map((r) => r.target), known()], [["/gw/vault/password-wrap"], mine]);
  // The person set it up again: from then on this is the vault that is known.
  await m.do("accept", { trouble: "epoch" });
  assert.equal((await m.do("unlock", { password: WORDS })).open, true);
  assert.equal(known().print, knownKey(theirs));
  // An own new key is known at once, one from another device at its first opening, with the password as with the finger.
  const n = device("two"), print = () => Object.values(kept(n).accounts)[0].known, forget = () => { const data = JSON.parse(fs.readFileSync(n.file, "utf8")); for (const x of Object.values(Object.values(data.servers)[0].accounts)) delete x.known; fs.writeFileSync(n.file, JSON.stringify(data)); return device("two", { request: n.request, helper: n.touch }); };
  await n.do("signIn", { username: "ada", password: WORDS });
  await n.do("state");
  await n.do("unlock", { password: WORDS });
  assert.deepEqual(print(), mine, "every device comes to the same one");
  await n.do("rotate", { password: WORDS });
  const second = print();
  assert.deepEqual([second.keyGen, second.print === mine.print], [2, false]);
  await n.do("enrol");
  for (const args of [{ password: WORDS }, {}]) {
    const older = forget();
    await older.do("state");
    await older.do("unlock", args);
    assert.deepEqual(print(), second);
  }
  // Rotated without an answer: known all the same.
  n.lose = (_m, t) => t === "/gw/vault/rotate";
  await n.do("state");
  await n.do("unlock", { password: WORDS });
  await n.do("rotate", { password: WORDS });
  n.lose = null;
  assert.equal(print().keyGen, 3);
  await n.do("lock");
  assert.equal((await n.do("unlock", { password: WORDS })).open, true);
  // Set up without an answer: the same.
  await n.do("deleteAll", { username: "ada" });
  n.lose = (method, t) => method === "POST" && t === "/gw/vault";
  await n.do("setUp", { current: WORDS });
  n.lose = null;
  const third = print();
  assert.deepEqual([third?.keyGen, typeof third?.print], [1, "string"]);
}));

test("(46) signed in since before the update: the vault is set up, or the password changed, without signing out first", async () => {
  await benchOfTheUpdate(async ({ gw, cookie, mac: device }) => {
    const m = device("one"), s = await m.do("state");
    assert.deepEqual([s.exists, s.needsNewPassword, s.user.username], [false, true, "ada"]);
    // A wrong one is told as the wrong password, and neither the session nor the account has moved.
    await m.no("PROOF", "setUp", { current: OTHER, password: WORDS });
    assert.deepEqual([m.cookie, await signedInAs(m)], [cookie, "ada"]);
    m.sent.length = 0;
    assert.equal((await m.do("setUp", { current: OLD, password: WORDS })).open, true);
    assert.deepEqual(readableSent(m, OLD, WORDS), ["/gw/login"]);
    const login = m.sent.find((r) => r.target === "/gw/login").body;
    assert.deepEqual([Object.keys(login).sort(), Object.keys(login.upgrade).sort()], [["deviceId", "password", "upgrade", "username"], ["iterations", "proof", "salt"]]);
    assert.ok(m.cookie !== cookie && await signedInAs(m) === "ada", "the main window is signed out");
    const other = device("two"); // the session from before went with the new password
    assert.equal(await signedInAs(other), null);
    await other.do("signIn", { username: "ada", password: WORDS });
    await other.do("state");
    assert.equal((await other.do("unlock", { password: WORDS })).open, true);
    assert.ok(gw.alive());
  });
  await benchOfTheUpdate(async ({ cookie, mac: device }) => {
    const m = device("one");
    await m.do("state");
    await m.no("PROOF", "changePassword", { current: OTHER, password: WORDS });
    m.sent.length = 0;
    await m.do("changePassword", { current: OLD, password: WORDS });
    assert.deepEqual(readableSent(m, OLD, WORDS), ["/gw/login"]);
    assert.ok(m.cookie !== cookie && await signedInAs(m) === "ada");
    m.sent.length = 0;
    await m.do("setUp", { current: WORDS });
    assert.deepEqual(readableSent(m, OLD, WORDS), [], "from now on it is the proof");
  });
});

test("(47) the line breaks around the sign-in in between: nobody is signed out, and the next attempt sets the vault up", async () => {
  const breaks = {
    // It arrived, its answer did not, and so no new session either: the account has moved, the former session is still good.
    "the answer of the sign-in": (m, gw) => { m.answer = async (_m, t, body) => { if (t !== "/gw/login") return null; m.answer = null; const r = await fetch(`${gw.base}${t}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }); assert.equal(r.status, 200); return { status: 0, json: null }; }; },
    "all after the sign-in": (m) => { let over = false; m.after = (_m, t) => { over ||= t === "/gw/login"; }; m.answer = () => (over ? { status: 0, json: null } : null); },
    "the new password, never sent": (m) => { m.answer = (_m, t) => (t === "/gw/account/password" ? { status: 0, json: null } : null); },
    "the vault, never sent": (m) => { m.answer = (method, t) => (method === "POST" && t === "/gw/vault" ? { status: 0, json: null } : null); },
  };
  for (const [what, cut] of Object.entries(breaks)) await benchOfTheUpdate(async ({ gw, mac: device }) => {
    const m = device("one");
    await m.do("state");
    m.sent.length = 0;
    cut(m, gw);
    const r = await m.no("OFFLINE", "setUp", { current: OLD, password: WORDS });
    m.answer = m.after = null;
    assert.equal(await signedInAs(m), "ada", what);
    // Where the new password holds already, the answer says so, and it is the present one now.
    assert.equal(!!r.changed, what === "the vault, never sent", what);
    assert.equal((await m.do("state")).exists, false, what);
    await m.do("setUp", r.changed ? { current: WORDS } : { current: OLD, password: WORDS });
    assert.deepEqual(readableSent(m, OLD, WORDS), ["/gw/login"], what);
    assert.equal(await signedInAs(m), "ada", what);
  });
});

test("(48) no sign-in in between where proofs are known to be taken, nor at a server from before, nor for another account", () => benchOfTheUpdate(async ({ mac: device }) => {
  const orders = [["setUp", { current: OLD, password: WORDS }], ["changePassword", { current: OLD, password: WORDS }]];
  const refused = async (m, code) => { m.sent.length = 0; for (const o of orders) await m.no(code, ...o); assert.deepEqual([readableSent(m, OLD, WORDS), await signedInAs(m)], [[], "ada"]); };
  const known = (name) => { const memory = deviceMemory(`${device(name).file}`); memory.learn("127.0.0.1", name); return memory; };
  // The account itself, and somebody else's on the same server.
  for (const [name, code] of [["ada", "DOWNGRADE"], ["bob", "SIGN_IN_AGAIN"]]) { const m = device(`knows-${name}`, { memory: known(name) }); await m.do("state"); await refused(m, code); }
  const m = device("one");
  await m.do("state");
  m.answer = (_m, t) => (t === "/gw/login/start" ? { status: 404, json: null } : null);
  await refused(m, "SIGN_IN_AGAIN");
  m.answer = null;
  m.change = (_m, t, json) => (t === "/gw/login" ? { ...json, user: { ...json.user, username: "eve" } } : json);
  assert.equal((await m.no("OTHER_NAME", ...orders[0])).name, "ada");
  assert.ok(!m.sent.some((r) => r.target === "/gw/account/password"));
  m.change = null;
  assert.equal(await signedInAs(m), null, "that session is over");
}));

test("(54) the account is deleted: one password, the proof alone, and this Mac forgets it; refused, nothing is forgotten", () => bench(async ({ root, mac: device }) => {
  let over = 0;
  const m = device("one", { accountGone: () => { over++; } }), notes = () => fs.readFileSync(m.file, "utf8");
  await somebodyElse(root, m);
  await m.do("enrol");
  const { me } = m, bob = notes();
  assert.ok(["bob", me, "blob"].every((x) => bob.includes(x)));
  await m.no("PROOF", "deleteAccount", { password: WORDS });
  await m.no("WRONG", "deleteAccount", { password: "" });
  assert.deepEqual([over, notes()], [0, bob]);
  await m.do("deleteAccount", { password: OTHER });
  assert.equal(over, 1);
  assert.deepEqual(readableSent(m, OTHER), []);
  assert.deepEqual(["bob", me, "blob"].filter((x) => notes().includes(x)), [], "still in the notes");
  assert.equal(await signedInAs(m), null);
  // What the server can do is no secret of the account: nobody sends it a readable password because the last name is gone.
  assert.equal(kept(m).proofs, true);
  await m.no("SIGNED_OUT", "state");
  const a = device("two");
  await a.no("WRONG", "signIn", { username: "bob", password: OTHER });
  // The only administrator, with somebody else there.
  await a.do("signIn", { username: "root", password: OLD, readable: true });
  await a.do("state");
  await a.no("LAST_ADMIN", "deleteAccount", { password: OLD });
  assert.equal(await signedInAs(a), "root");
}));

test("(54) the answer to a deletion is lost: gone when nobody can sign in with it any more, else said, signed in as before", () => bench(async ({ root, mac: device }) => {
  let over = 0;
  const m = device("one", { accountGone: () => { over++; } }), deletion = (_m, t) => t === "/gw/account/delete";
  await somebodyElse(root, m);
  // It never arrived, and the session ended by itself: the account is there.
  m.answer = (method, t) => { if (!deletion(method, t)) return null; m.signOut(); return { status: 0, json: null }; };
  await m.no("OFFLINE", "deleteAccount", { password: OTHER });
  assert.deepEqual([over, await signedInAs(m)], [0, "bob"]);
  m.answer = (method, t) => (deletion(method, t) ? { status: 0, json: null } : null);
  await m.no("OFFLINE", "deleteAccount", { password: OTHER });
  // Nobody knows: the line stays broken.
  m.answer = null;
  m.after = (method, t) => { if (deletion(method, t)) m.answer = () => ({ status: 0, json: null }); };
  m.lose = deletion;
  await m.no("UNKNOWN", "deleteAccount", { password: OTHER });
  assert.equal(over, 0);
}));

test("(54) the answer is lost, and the account is gone: that is what the person hears", () => bench(async ({ root, mac: device }) => {
  let over = 0;
  const m = device("one", { accountGone: () => { over++; } });
  await somebodyElse(root, m);
  m.lose = (_m, t) => t === "/gw/account/delete";
  await m.do("deleteAccount", { password: OTHER });
  assert.deepEqual([over, kept(m).accounts, kept(m).names], [1, {}, []]);
}));

test("(55) after an administrator's reset the present password is changed without the vault, when the person cannot open it", () => bench(async ({ root, mac: device }) => {
  const m = device("one"), NEXT = "copper meadow lantern orbit velvet";
  await somebodyElse(root, m);
  const { id } = await m.do("save", shop());
  assert.equal((await root.ask("POST", `/gw/admin/users/${m.me}/password`, { password: OLD })).status, 200);
  const b = device("two");
  await b.do("signIn", { username: "bob", password: OLD, readable: true });
  assert.equal((await b.do("state")).password, "former");
  await b.no("LOCKED", "changePassword", { current: OLD, password: NEXT });
  const s = await b.do("changePassword", { current: OLD, password: NEXT, without: true });
  assert.deepEqual([s.password, s.user.provisional], ["former", false]);
  await b.do("unlock", { password: OTHER });
  assert.equal((await b.do("reveal", { id, what: "password" })).password, "placeholder-shop");
  // With the vault open the two come together again.
  assert.equal((await b.do("changePassword", { current: NEXT, password: WORDS, without: true })).password, "current");
}));

test("(56) a server that no longer serves this app: told before anything is typed or sent", () => bench(async ({ mac: device }) => {
  const m = device("one"), a = device("two");
  await ready(m);
  const says = (oldest) => (_m, t, json) => (t === "/gw/info" ? { ...json, api: { level: 9, oldest } } : json);
  m.change = says(API_LEVEL);
  await m.do("state");
  m.change = says("9");
  await m.do("state");
  m.sent.length = 0;
  m.change = says(API_LEVEL + 1);
  await m.no("OLD_APP", "state");
  assert.deepEqual(m.sent.map((r) => r.target), ["/gw/info"]);
  a.change = says(API_LEVEL + 1);
  await a.no("OLD_APP", "signIn", { username: "ada", password: WORDS });
  assert.deepEqual(a.sent.map((r) => r.target), ["/gw/info"]);
}));
