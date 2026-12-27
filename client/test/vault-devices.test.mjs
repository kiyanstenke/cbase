// Another device changed something meanwhile, or an answer never arrived: what the vault of the desktop app makes of it, and that a standing
// permission is only what a person said here. client/vault/vault.js and answers.js against the real gateway (vault-bench.mjs), which is spoiled on purpose.
//
// The promises and what breaks them (each seen red):
//  (6) an answer that never came is looked up, not guessed: a new login is written once, set-up and a new key are recognised. Sabotages: the
//      OFFLINE branch out of write, out of setUp; `lock("trouble")` out of rotate; the exception for OFFLINE out of `send` ⇒ red.
//  (7) changed or deleted elsewhere: the refusal carries the state as it is now. Sabotages: `changing` out of scopes; the second attempt out of
//      rotate ⇒ red.
// (20) a new key from another device shuts this one. Sabotage: the `vaultKeyGen` line out of load ⇒ red.
// (21) a login changed on two devices is put together per field. Sabotages: the line for a field put back; the one for a field only this
//      side changed; `read?.rev === old.rev`; the second attempt after REV; `earlier.set` out of load ⇒ red.
// (22) a 5xx without a code is an unknown result. Sabotages: that condition out of ask; `landed` without its look at the state; the salt out
//      of newPassword; SIGN_IN_NEW ⇒ red.
// (23) a login counts as there only where the request comes from. Sabotage: the places out of `existing` ⇒ red.
// (24) a permission switched on elsewhere does not end unasked. Sabotage: the load after REV out of write ⇒ red.
// (27) nothing that was taken away elsewhere comes back with a write, and a readable password goes out only after a look at the state.
//      Sabotages: the load for `e.standing` out of write; `access !== old.accessRev` out; `accessRev >= 1` out ⇒ red.
// (28) what this Mac remembers of a permission ends with the first answer that shows it off, the code alone too. Sabotages: `ended()` out of
//      took; `withCode &&…standingTotp` as `withCode` ⇒ red.
// (29) an answer counts for the login that was asked for, at the revision it leads to; a login never goes back. Sabotages: `entry.id !== id`,
//      `entry.rev !== rev` out of took; `x.rev < e.rev`, `x.accessRev < e.accessRev` out of `older` ⇒ red.
// (30) a permission the server claims is not changed unasked either, and only for the login on the screen. Sabotages: the STANDING line, the
//      REV line out of standing ⇒ red.
// (33) only a change can be unknown, and a vault that is gone is gone. Sabotages: `nobodyKnows` rethrows only; the NO_VAULT line out of
//      deleteAll ⇒ red.
// (36) a list that goes back for one login is an older state: said, not waved through at the second look, and ended by the person. Sabotages:
//      `view` for `trusted` in `older`; `view.revision <= trusted.revision` as false; `trusted = view` out of accept ⇒ red.
// (39) a permission the form showed and that is off by now is said. Sabotage: `endedElsewhere` stays false ⇒ red.
// (43) an answer to an own change counts before the next list. Sabotage: `took` out of standing ⇒ red.
// (44) orders wait for each other: each looks once, both are carried out. Sabotage: `queue = p` out ⇒ red.
// (53) a website over http gets no standing permission, and one that ends up there loses it: no password goes out in readable form for it.
//      Sabotages: STANDING_HTTP out of standing; the "http" branch out of write; `permit(id, null)` in it ⇒ red.
// (45) the question about two versions says that a permission ended. Sabotage: `permissionEnded` out ⇒ red.
//
// Run:  node --test client/test/vault-devices.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { bench, claims, everywhere, isPut, kept, NEW, OLD, OTHER, readable, ready, REQUEST, second, shop, SHOP, WORDS } from "./vault-bench.mjs";

test("(6) an answer that never came: a new login is there once, whatever is typed in the second attempt", () => bench(async ({ gate, mac: device }) => {
  const m = device("one");
  await ready(m);
  // It arrived, and the state says so: that is a success.
  const one = shop();
  m.lose = isPut;
  assert.equal((await m.do("save", one)).id, one.id);
  // It arrived, and the server stays away: the second attempt goes over the first.
  const two = shop({ username: "eve" });
  let away = false;
  m.answer = () => (away ? { status: 0, json: null } : null);
  m.lose = (method, t) => { const lost = isPut(method, t); if (lost) away = true; return lost; };
  await m.no("UNKNOWN", "save", two);
  m.lose = null;
  away = false;
  await m.do("save", { ...two, username: "eve-2", password: "placeholder-second" });
  // It never arrived.
  const three = shop({ username: "bob" });
  m.answer = (method, t) => (isPut(method, t) ? { status: 0, json: null } : null);
  await m.no("OFFLINE", "save", three);
  m.answer = null;
  await m.do("save", three);
  assert.deepEqual((await m.do("state")).entries.map((e) => e.username).sort(), ["ada", "bob", "eve-2"]);
  assert.equal((await m.do("reveal", { id: two.id, what: "password" })).password, "placeholder-second");
  // A login typed for an agent.
  await m.ask(gate.wait(1, NEW));
  await m.do("approveTyped", { ...m.asked, username: "ada", password: "placeholder-typed", keep: true });
  await m.outcome(1);
  await m.do("unlock", { password: WORDS });
  m.lose = (method, t) => { const lost = isPut(method, t); if (lost) away = true; return lost; };
  m.answer = () => (away ? { status: 0, json: null } : null);
  await m.no("UNKNOWN", "keepTyped", { requestId: REQUEST(1), scopes: everywhere });
  m.lose = null;
  away = false;
  await m.do("keepTyped", { requestId: REQUEST(1), scopes: everywhere });
  assert.equal((await m.do("state")).entries.filter((e) => e.sites[0] === NEW.origin).length, 1);
  // Removed, and the answer is lost.
  m.lose = (method) => method === "DELETE";
  assert.ok(!(await m.do("remove", { id: one.id, rev: 1 })).entries.some((e) => e.id === one.id));
}));

test("(6) set-up and a new key whose answer never came: recognised by what was sent, or shut", () => bench(async ({ mac: device }) => {
  const m = device("one");
  await m.do("signIn", { username: "ada", password: OLD });
  await m.do("state");
  m.lose = (method, t) => method === "POST" && t === "/gw/vault";
  const made = await m.do("setUp", { current: OLD, password: WORDS });
  assert.deepEqual([made.exists, made.open], [true, true]);
  m.lose = null;
  const { id } = await m.do("save", shop());
  m.lose = (_m, t) => t === "/gw/vault/rotate";
  assert.equal((await m.do("rotate", { password: WORDS })).open, true);
  m.lose = null;
  assert.equal((await m.do("reveal", { id, what: "password" })).password, "placeholder-shop");
  // It never arrived: the old key still holds.
  m.answer = (_m, t) => (t === "/gw/vault/rotate" ? { status: 0, json: null } : null);
  await m.no("OFFLINE", "rotate", { password: WORDS });
  await m.do("reveal", { id, what: "password" });
  // Nobody can say which key holds.
  let away = false;
  m.answer = () => (away ? { status: 0, json: null } : null);
  m.lose = (_m, t) => { if (t === "/gw/vault/rotate") away = true; return away; };
  await m.no("UNKNOWN", "rotate", { password: WORDS });
  m.lose = null;
  away = false;
  await m.no("LOCKED", "reveal", { id, what: "password" });
  await m.do("unlock", { password: WORDS });
  assert.equal((await m.do("reveal", { id, what: "password" })).password, "placeholder-shop");
  // The whole vault, deleted without an answer.
  m.lose = (method) => method === "DELETE";
  assert.deepEqual([(await m.do("deleteAll", { username: "ada" })).exists, (await m.do("state")).trouble], [false, null]);
}));

test("(6) a value whose answer never came is not offered again; one that surely did not arrive is", () => bench(async ({ gate, mac: device }) => {
  const m = device("one"), approve = (_m, t) => /\/approve$/.test(t);
  await ready(m);
  await m.ask(gate.wait(1, NEW));
  m.lose = approve;
  assert.deepEqual(await m.do("approveTyped", { ...m.asked, username: "ada", password: "placeholder-typed" }), { ok: true, sent: true, confirmed: false });
  assert.equal(gate.got.length, 1);
  await m.no("REQUEST_GONE", "approveTyped", { ...m.asked, username: "ada", password: "placeholder-typed" });
  m.lose = null;
  await m.ask(gate.wait(2, NEW));
  m.answer = (method, t) => (approve(method, t) ? { status: 502, json: { code: "BACKEND" } } : null);
  await m.no("BACKEND", "approveTyped", { ...m.asked, username: "ada", password: "placeholder-typed", keep: true });
  m.answer = null;
  await m.do("approveTyped", { ...m.asked, username: "ada", password: "placeholder-typed", keep: true });
  assert.deepEqual([gate.got.length, (await m.outcome(2)).offer.sure], [2, true]);
}));

test("(7) changed or deleted elsewhere: the refusal says it and brings the state", () => bench(async ({ mac: device }) => {
  const a = device("one");
  await ready(a);
  const x = shop(), y = shop({ username: "eve" });
  await a.do("save", x);
  await a.do("save", y);
  const b = await second(device);
  await a.do("save", { ...x, rev: 1, username: "ada-2" });
  // A new key takes the other change along.
  assert.equal((await b.do("rotate", { password: WORDS })).entries.find((e) => e.id === x.id).username, "ada-2");
  await a.do("unlock", { password: WORDS });
  // Even one that comes in the middle of it.
  await b.do("unlock", { password: WORDS });
  let once = true;
  b.answer = async (_m, t) => { if (t === "/gw/vault/rotate" && once) { once = false; await a.do("save", { ...x, rev: 2, username: "ada-3" }); } return null; };
  assert.equal((await b.do("rotate", { password: WORDS })).entries.find((e) => e.id === x.id).username, "ada-3");
  b.answer = null;
  await a.do("unlock", { password: WORDS });
  // Deleting, permission, places.
  await a.do("save", { ...x, rev: 3, username: "ada-4" });
  for (const [action, args] of [["remove", { rev: 3 }], ["standing", { on: true }]]) {
    if (action === "standing") await a.do("save", { ...x, rev: 4, username: "ada-5" });
    const r = await b.no("REV", action, { id: x.id, ...args });
    assert.match(r.state.entries.find((e) => e.id === x.id).username, /ada-[45]/, action);
  }
  await b.do("remove", { id: y.id, rev: 1 });
  for (const [action, args] of [["scopes", { scopes: everywhere }], ["standing", { on: true }]]) {
    const r = await a.call(action, { id: y.id, ...args });
    assert.ok(!r.ok && ["NOT_FOUND", "REV"].includes(r.code), r.code);
    if (action === "scopes") assert.ok(!r.state.entries.some((e) => e.id === y.id), "the state still shows it");
  }
  assert.ok((await a.do("remove", { id: x.id, rev: 5 })).entries.length === 0);
  // The whole vault.
  await b.do("deleteAll", { username: "ada", password: WORDS });
  const gone = await a.no("NO_VAULT", "save", shop());
  assert.equal(gone.state.trouble, "gone");
}));

test("(7) set up on another device in the same moment: said, with the vault that is there", () => bench(async ({ mac: device }) => {
  const a = device("one"), b = device("two");
  await ready(a);
  await a.do("deleteAll", { username: "ada", password: WORDS });
  await b.do("signIn", { username: "ada", password: WORDS });
  await b.do("state");
  b.answer = async (method, t) => { if (method === "POST" && t === "/gw/vault") { b.answer = null; await a.do("setUp", { current: WORDS }); } return null; };
  const r = await b.call("setUp", { current: WORDS });
  assert.equal(r.code, "VAULT_EXISTS");
  assert.equal((await b.no("VAULT_EXISTS", "setUp", { current: WORDS })).state.exists, true);
}));

test("(20) a new key made on another device: this one shuts, says so, and goes on after opening", () => bench(async ({ mac: device }) => {
  const m = device("one"), e = shop({ note: "placeholder-note" });
  await ready(m);
  await m.do("save", e);
  const b = await second(device);
  await b.do("rotate", { password: WORDS });
  // A state on the way tells of the new key: with the old one nothing here can be read, and that is no fault of the login.
  await m.do("state");
  await m.no("LOCKED", "reveal", { id: e.id, what: "password" });
  await m.do("unlock", { password: WORDS });
  await b.do("rotate", { password: WORDS });
  // The form is open all the while and still stands on the first state.
  const r = await m.call("save", { id: e.id, rev: 1, note: "placeholder-typed" });
  assert.ok(["LOCKED", "KEY_GEN"].includes(r.code), r.code);
  await m.do("unlock", { password: WORDS });
  await m.do("save", { id: e.id, rev: 1, note: "placeholder-typed" });
  assert.equal((await m.do("reveal", { id: e.id, what: "password" })).password, "placeholder-shop");
}));

test("(21) changed on two devices: put together field by field, and asked only about what both changed", () => bench(async ({ mac: device }) => {
  const m = device("one"), totp = "GEZDGNBVGY3TQOJQ", e = shop({ note: "old", totp });
  await ready(m);
  await m.do("save", e);
  const b = await second(device), secret = async (what) => (await m.do("reveal", { id: e.id, what }))[what];
  // There a new password, website and place; here only the note.
  await b.do("save", { id: e.id, rev: 1, password: "placeholder-theirs", sites: [SHOP, "https://two.example.com"], scopes: [{ kind: "workspace", id: "w1" }] });
  const { state } = await m.do("save", { id: e.id, rev: 1, note: "mine" });
  assert.deepEqual([await secret("password"), await secret("note"), state.entries[0].sites.length, state.entries[0].scopes[0].kind], ["placeholder-theirs", "mine", 2, "workspace"]);
  // Typed and put back to what it was is no change.
  await b.do("state");
  await b.do("save", { id: e.id, rev: 3, username: "theirs", password: "placeholder-new" });
  await m.do("save", { id: e.id, rev: 3, username: "ada", password: "placeholder-theirs", note: "again" });
  assert.deepEqual([(await m.do("state")).entries[0].username, await secret("password"), await secret("note")], ["theirs", "placeholder-new", "again"]);
  // Both changed the same: asked about exactly that. The answer holds for what was shown, not for a later version.
  await b.do("state");
  await b.do("save", { id: e.id, rev: 5, password: "placeholder-b", note: "from b" });
  const mine = { id: e.id, rev: 5, username: "from-a", password: "placeholder-a" }, r = await m.no("REV", "save", mine);
  assert.deepEqual([r.clash, r.other.rev], [["password"], 6]);
  assert.ok(!JSON.stringify(r).includes("placeholder"), "the refusal hands out a password");
  await b.do("save", { id: e.id, rev: 6, password: "placeholder-c" });
  assert.deepEqual((await m.no("REV", "save", { ...mine, over: ["password"], seen: r.other })).other.rev, 7);
  await m.do("save", { ...mine, over: ["password"], seen: { rev: 7, accessRev: r.other.accessRev } });
  assert.deepEqual([(await m.do("state")).entries[0].username, await secret("password"), await secret("note")], ["from-a", "placeholder-a", "from b"]);
  // The same change on both sides is none to ask about; one that comes between the look and the write is found as well.
  await b.do("state");
  await b.do("save", { id: e.id, rev: 8, username: "same" });
  await m.do("save", { id: e.id, rev: 8, username: "same", note: "n" });
  await b.do("state");
  m.answer = async (method) => { if (method === "PUT") { m.answer = null; await b.do("save", { id: e.id, rev: 10, password: "placeholder-between" }); } return null; };
  await m.do("save", { id: e.id, rev: 10, note: "last" });
  assert.deepEqual([await secret("password"), await secret("note")], ["placeholder-between", "last"]);
}));

test("(22) an answer with a 5xx and no word of the gateway is an unknown result: looked up before anything is said", () => bench(async ({ mac: device }) => {
  const m = device("one"), lost = (method, at) => { m.lose = (x, t) => { if (x !== method || !at.test(t)) return false; m.lose = null; return 502; }; };
  await m.do("signIn", { username: "ada", password: OLD });
  await m.do("state");
  lost("POST", /^\/gw\/vault$/);
  assert.equal((await m.do("setUp", { current: OLD, password: WORDS })).exists, true);
  const e = shop({ totp: "GEZDGNBVGY3TQOJQ" }), entry = async () => (await m.do("state")).entries[0];
  lost("PUT", /entries/);
  await m.do("save", e);
  lost("PUT", /scopes$/);
  await m.do("scopes", { id: e.id, scopes: [{ kind: "workspace", id: "w1" }] });
  lost("PUT", /standing$/);
  assert.equal((await m.do("standing", { id: e.id, on: true, withCode: true })).entries[0].codeAgreed, true);
  lost("DELETE", /standing$/);
  assert.equal((await m.do("standing", { id: e.id, on: false })).entries[0].standing, false);
  lost("POST", /wraps$/);
  assert.equal((await m.do("enrol")).touch, "on");
  lost("DELETE", /wraps\//);
  assert.equal((await m.do("removeWay", { id: (await m.do("state")).ways[0].id })).ways.length, 0);
  lost("PUT", /password-wrap$/);
  await m.do("renewPasswordWay", { password: WORDS });
  lost("POST", /rotate$/);
  await m.do("rotate", { password: WORDS });
  assert.equal((await m.do("reveal", { id: e.id, what: "password" })).password, "placeholder-shop");
  // The password: whether the new one holds is asked for, not guessed. The session may have ended with the answer.
  lost("POST", /account\/password$/);
  const changed = await m.call("changePassword", { current: WORDS, password: OTHER });
  assert.ok(changed.ok || changed.code === "SIGN_IN_NEW", JSON.stringify(changed));
  await m.do("signIn", { username: "ada", password: OTHER });
  await m.do("unlock", { password: OTHER });
  m.answer = (_m, t) => (t === "/gw/account/password" ? { status: 503, json: null } : null);
  await m.no("OFFLINE", "changePassword", { current: OTHER, password: WORDS }); // it did not get there, and that is known
  let away = false;
  m.answer = (_m, t) => { away ||= t === "/gw/account/password"; return away ? { status: 503, json: null } : null; };
  await m.no("UNSURE", "changePassword", { current: OTHER, password: WORDS });
  m.answer = null;
  await m.do("unlock", { password: OTHER });
  lost("DELETE", /entries/);
  assert.equal((await m.do("remove", { id: e.id, rev: (await entry()).rev })).entries.length, 0);
  lost("DELETE", /^\/gw\/vault$/);
  assert.equal((await m.do("deleteAll", { username: "ada", password: OTHER })).exists, false);
}));

test("(23) a login is there already only where the request comes from: one of another project stays as it is", () => bench(async ({ gate, mac: device }) => {
  const m = device("one"), local = "http://localhost:3000", at = { origin: local, topOrigin: local };
  await ready(m);
  const theirs = shop({ sites: [local], username: "admin", scopes: [{ kind: "project", id: "p1" }] });
  await m.do("save", theirs);
  const type = async (n, projectId, workspaceId) => {
    await m.ask(gate.wait(n, { ...at, projectId, workspaceId }));
    await m.do("approveTyped", { ...m.asked, username: "admin", password: `placeholder-${n}`, keep: true });
    const { offer } = await m.outcome(n);
    await m.do("unlock", { password: WORDS });
    return offer;
  };
  const { replaces, elsewhere } = await type(1, "p2", "w1"), wanted = { requestId: REQUEST(1), scopes: [{ kind: "project", id: "p2" }] };
  assert.deepEqual([replaces, elsewhere], [null, theirs.id], "nobody hears that there is another one");
  await m.no("REPLACES", "keepTyped", wanted);
  await m.do("keepTyped", { ...wanted, elsewhere });
  assert.equal((await m.do("reveal", { id: theirs.id, what: "password" })).password, "placeholder-shop");
  const { entries } = await m.do("state");
  assert.deepEqual(entries.map((e) => e.scopes[0].id).sort(), ["p1", "p2"]);
  const old = async (...at) => (await type(...at)).replaces;
  assert.deepEqual([await old(2, "p1", "w1"), await old(3, "p3", "w1"), await old(4, null, "w1")], [theirs.id, null, null]);
  await m.do("scopes", { id: theirs.id, scopes: [{ kind: "workspace", id: "w1" }] });
  assert.deepEqual([await old(5, "p3", "w1"), await old(6, "p3", "w2")], [theirs.id, null]);
}));

test("(24) a standing permission switched on elsewhere while the form is open: it does not end without a word", () => bench(async ({ mac: device }) => {
  const m = device("one"), e = shop();
  await ready(m);
  await m.do("save", e);
  const b = await second(device);
  await b.do("standing", { id: e.id, on: true });
  await m.no("STANDING", "save", { id: e.id, rev: 1, note: "n" });
  assert.equal((await m.do("save", { id: e.id, rev: 1, note: "n", standing: "drop" })).permissionLost, "person");
}));

test("(27) a permission or a place taken away elsewhere: saving a note does not bring it back, and no readable password goes out for it", () => bench(async ({ mac: device }) => {
  const m = device("one"), e = shop(), one = [{ kind: "project", id: "p1" }];
  await ready(m);
  await m.do("save", e);
  const b = await second(device);
  // Without a permission the write itself finds out: no look at the state before it.
  m.sent.length = 0;
  await m.do("save", { id: e.id, rev: 1, note: "a" });
  assert.deepEqual(m.sent.map((r) => r.method), ["PUT"]);
  await m.do("standing", { id: e.id, on: true });
  const form = { id: e.id, rev: 2, accessRev: (await m.do("state")).entries[0].accessRev };
  await b.do("state");
  await b.do("standing", { id: e.id, on: false });
  await b.do("scopes", { id: e.id, scopes: one });
  m.sent.length = 0;
  let [now] = (await m.do("save", { ...form, note: "b" })).state.entries;
  assert.deepEqual([now.standing, now.scopes, readable(m)], [false, one, []]);
  // The list is new, the form is not: its places were changed on both sides.
  await b.do("state");
  await b.do("scopes", { id: e.id, scopes: [{ kind: "workspace", id: "w1" }] });
  await m.do("state");
  const mine = { id: e.id, rev: 3, accessRev: now.accessRev, note: "c", scopes: everywhere }, r = await m.no("REV", "save", mine);
  assert.deepEqual([r.clash, r.state.entries[0].scopes[0].kind], [["scopes"], "workspace"]);
  [now] = (await m.do("save", { ...mine, over: r.clash, seen: r.other })).state.entries;
  assert.equal(now.scopes[0].kind, "all");
  // Between the look and the write.
  await b.do("state");
  m.answer = async (method) => { if (method === "PUT") { m.answer = null; await b.do("scopes", { id: e.id, scopes: one }); } return null; };
  [now] = (await m.do("save", { id: e.id, rev: 4, note: "d" })).state.entries;
  assert.deepEqual([now.rev, now.scopes], [5, one]);
  for (const accessRev of [null, undefined, 0]) await m.no("BODY", "save", { id: e.id, rev: 5, accessRev, note: "x" });
}));

test("(28) what this Mac remembers of a permission ends with the first answer that shows it off, and the part for the code too", () => bench(async ({ mac: device }) => {
  const m = device("one"), e = shop({ totp: "GEZDGNBVGY3TQOJQ" });
  await ready(m);
  await m.do("save", e);
  const b = await second(device), there = async (more) => { await b.do("state"); await b.do("standing", { id: e.id, ...more }); };
  // Only an older server takes the change of the places on an older state: without `aside` in its answer the state is not sent along.
  m.change = (_method, target, json) => { if (target !== "/gw/vault" || !json) return json; const { aside: _, ...rest } = json; return rest; };
  await m.do("standing", { id: e.id, on: true });
  await m.do("state");
  await there({ on: false });
  await m.do("scopes", { id: e.id, scopes: [{ kind: "workspace", id: "w1" }] }); // its answer shows it, no list does
  m.change = claims(e.id, { standing: true });
  await m.do("state");
  m.sent.length = 0;
  await m.no("STANDING", "save", { id: e.id, rev: 1, note: "n" });
  m.change = null;
  await m.do("standing", { id: e.id, on: true, withCode: true });
  await there({ on: true, withCode: false, answer: "keep" });
  assert.equal((await m.do("state")).entries[0].codeAgreed, false);
  m.change = claims(e.id, { standingTotp: true });
  await m.do("state");
  m.sent.length = 0;
  assert.equal((await m.no("STANDING", "save", { id: e.id, rev: 1, note: "n" })).withCode, true);
  assert.deepEqual(readable(m), []);
}));

test("(29) an answer names another login, or an older state of this one: it is none, and nothing of it is taken over", () => bench(async ({ mac: device }) => {
  const m = device("one"), a = shop(), b = shop({ username: "boss", password: "placeholder-boss" }), of = (s, id) => s.entries.find((e) => e.id === id);
  await ready(m);
  await m.do("save", a);
  await m.do("save", b);
  let whole = null;
  m.change = (method, t, json) => { if (method === "GET" && t === "/gw/vault") whole = json; return json; };
  await m.do("state");
  const other = of(whole, b.id), former = of(whole, a.id);
  m.change = (method, _t, json) => (method === "PUT" ? { ...json, entry: { ...other, standing: true } } : json);
  const s = await m.do("standing", { id: a.id, on: true });
  assert.deepEqual([of(s, a.id).standing, of(s, b.id).standing], [true, false]);
  m.change = claims(b.id, { standing: true });
  await m.do("state");
  await m.no("STANDING", "save", { id: b.id, rev: 1, password: "placeholder-boss-2" });
  m.change = null;
  await m.do("standing", { id: a.id, on: false });
  await m.do("save", { id: a.id, rev: 1, password: "placeholder-second" });
  // The former ciphertext in the answer to something else.
  const w1 = [{ kind: "workspace", id: "w1" }];
  m.change = (method, _t, json) => (method === "PUT" ? { ...json, entry: { ...former, accessRev: 9, scopes: w1 } } : json);
  assert.equal(of(await m.do("scopes", { id: a.id, scopes: w1 }), a.id).rev, 2);
  assert.equal((await m.do("reveal", { id: a.id, what: "password" })).password, "placeholder-second");
  // The list goes back for one login alone.
  for (const older of [{ ...former, accessRev: 99 }, { accessRev: 1 }]) {
    m.change = claims(a.id, older);
    assert.equal((await m.do("state")).trouble, "older");
    m.change = null;
    assert.equal((await m.do("state")).trouble, null);
    await m.do("unlock", { password: WORDS });
  }
  // A refusal that names another login: it says "look", and what stands there comes from the state.
  m.change = null;
  await m.do("state");
  m.answer = (method) => (method === "PUT" ? { status: 409, json: { code: "REV", current: other } } : null);
  await m.no("SERVER", "save", { id: a.id, rev: 2, note: "n" });
  m.answer = null;
  await m.do("save", { id: a.id, rev: 2, note: "n" });
  const { entries } = await m.do("state");
  assert.deepEqual([of({ entries }, a.id).username, of({ entries }, b.id).rev], ["ada", 1]);
}));

test("(30) a permission the server claims: taking the code out of it sends nothing unasked, nor for a login that has changed", () => bench(async ({ mac: device }) => {
  const m = device("one"), e = shop({ totp: "GEZDGNBVGY3TQOJQ" }), off = { id: e.id, on: true, withCode: false };
  await ready(m);
  await m.do("save", e);
  m.change = claims(e.id, { standing: true, standingTotp: true });
  await m.do("state");
  m.sent.length = 0;
  assert.equal((await m.no("STANDING", "standing", off)).withCode, false);
  await m.no("STANDING", "standing", { ...off, withCode: true, answer: "keep" });
  assert.deepEqual(readable(m), []);
  m.change = null;
  await m.do("state");
  const b = await second(device);
  await b.do("standing", { id: e.id, on: true, withCode: true });
  await m.do("state");
  await m.do("standing", { ...off, answer: "keep" });
  assert.deepEqual(readable(m).map((r) => r.body.totp), [null]);
  await m.do("standing", off); // given here by now
  // The login on the screen is not the one that is there.
  await b.do("state");
  await b.do("save", { id: e.id, rev: 1, sites: ["https://two.example.com"], standing: "drop" });
  m.sent.length = 0;
  const r = await m.no("REV", "standing", off);
  assert.deepEqual([r.state.entries[0].sites, readable(m)], [["https://two.example.com"], []]);
}));

test("(33) unknown is a word for changes: reading and signing in just did not get there, and a vault that is gone is gone", () => bench(async ({ mac: device }) => {
  const m = device("one");
  await ready(m);
  let away = false;
  m.answer = () => (away ? { status: 502, json: null } : null);
  away = true;
  await m.no("OFFLINE", "state");
  await m.no("OFFLINE", "signIn", { username: "ada", password: WORDS });
  away = false;
  // The answer to the change is lost, and then the server is away.
  m.lose = (method) => { if (method === "DELETE") away = true; return away; };
  await m.no("UNKNOWN", "deleteAll", { username: "ada" });
  m.lose = null;
  away = false;
  const s = await m.do("deleteAll", { username: "ada" });
  assert.deepEqual([s.exists, s.trouble, (await m.do("state")).trouble], [false, null, null]);
}));

test("(36) one login goes back while the state says it is new: said until the person goes on, also when the lie was the newer one", () => bench(async ({ mac: device }) => {
  const m = device("one"), a = shop(), b = shop({ username: "eve" }), list = (change) => { m.change = (method, t, json) => (method === "GET" && t === "/gw/vault" ? { ...json, entries: change(json.entries) } : json); };
  await ready(m);
  await m.do("save", a);
  await m.do("save", b);
  let whole = null;
  list((e) => (whole = e));
  await m.do("state");
  const former = whole.find((e) => e.id === a.id);
  m.change = null;
  await m.do("save", { id: a.id, rev: 1, password: "placeholder-second" });
  for (const change of [(l) => l.map((e) => (e.id === a.id ? former : e)), (l) => l.filter((e) => e.id !== b.id)]) {
    list(change);
    for (let i = 0; i < 2; i++) { const s = await m.do("state"); assert.deepEqual([s.trouble, s.open], ["older", false]); }
    await m.no("TROUBLE", "unlock", { password: WORDS });
    m.change = null;
    assert.equal((await m.do("state")).trouble, null);
  }
  // Too high once: the right list looks older now, and the person ends that without opening the window anew.
  list((l) => l.map((e) => ({ ...e, accessRev: 99 })));
  assert.equal((await m.do("state")).trouble, null);
  m.change = null;
  assert.equal((await m.do("state")).trouble, "older");
  assert.equal((await m.do("accept", { trouble: "older" })).trouble, null);
  await m.do("unlock", { password: WORDS });
  await m.do("save", { id: a.id, rev: 2, note: "n" });
  assert.equal((await m.do("state")).trouble, null);
}));

test("(39) the form showed a permission that another device ended: saved, and said", () => bench(async ({ mac: device }) => {
  const m = device("one"), e = shop(), lost = (r) => r.permissionLost;
  await ready(m);
  await m.do("save", e);
  await m.do("standing", { id: e.id, on: true });
  const b = await second(device);
  await b.do("standing", { id: e.id, on: false });
  assert.equal(lost(await m.do("save", { id: e.id, rev: 1, password: "placeholder-new" })), "elsewhere");
  assert.equal(lost(await m.do("save", { id: e.id, rev: 2, note: "n" })), false);
}));

test("(43) the list read right after an own change goes behind its answer: an older state, for a login as for its permission", () => bench(async ({ mac: device }) => {
  const m = device("one"), e = shop();
  await ready(m);
  await m.do("save", e);
  let list = null;
  const read = async () => { m.change = (method, t, json) => { if (method === "GET" && t === "/gw/vault") list = json.entries; return json; }; await m.do("state"); m.change = null; return list; };
  for (const [action, args] of [["save", { id: e.id, rev: 1, password: "placeholder-second" }], ["standing", { id: e.id, on: true }], ["standing", { id: e.id, on: false }]]) {
    const former = await read();
    await m.do(action, args);
    m.change = (method, t, json) => (method === "GET" && t === "/gw/vault" ? { ...json, entries: former } : json);
    assert.equal((await m.do("state")).trouble, "older", action);
    m.change = null;
    assert.equal((await m.do("state")).trouble, null);
    await m.do("unlock", { password: WORDS });
  }
}));

test("(44) two orders that look at the state first, on a slow line: one after the other, each looks once, both arrive", () => bench(async ({ mac: device }) => {
  const m = device("one"), a = shop(), b = shop({ username: "eve" });
  await ready(m);
  await m.do("save", a);
  await m.do("save", b);
  m.sent.length = 0;
  let now = 0, most = 0;
  m.answer = async (method, t) => { if (method === "GET" && t === "/gw/vault") { most = Math.max(most, ++now); for (let i = 0; i < 50; i++) await new Promise((r) => setImmediate(r)); now--; } return null; };
  const done = await Promise.all([a, b].map((e) => m.call("standing", { id: e.id, on: true })));
  assert.deepEqual(done.map((r) => r.ok), [true, true]);
  assert.deepEqual([m.sent.filter((r) => r.method === "GET" && r.target === "/gw/vault").length, most, readable(m).length], [2, 1, 2]);
}));

test("(45) both changed the password, which ended the permission: the question says so, and so does saving", () => bench(async ({ mac: device }) => {
  const m = device("one"), e = shop();
  await ready(m);
  await m.do("save", e);
  await m.do("standing", { id: e.id, on: true });
  const b = await second(device), { accessRev } = (await m.do("state")).entries[0], mine = { id: e.id, rev: 1, accessRev, password: "placeholder-mine" };
  await b.do("save", { id: e.id, rev: 1, password: "placeholder-theirs", standing: "drop" });
  const r = await m.no("REV", "save", mine);
  assert.deepEqual([r.clash, r.permissionEnded], [["password"], true]);
  assert.equal((await m.do("save", { ...mine, over: r.clash, seen: r.other })).permissionLost, "elsewhere");
  await b.do("state");
  await b.do("save", { id: e.id, rev: 3, password: "placeholder-b" });
  assert.equal((await m.no("REV", "save", { id: e.id, rev: 3, password: "placeholder-a" })).permissionEnded, false);
}));

test("(53) no standing permission over http: refused before anything readable goes out, and ended by an edit that leaves no other website", () => bench(async ({ mac: device }) => {
  const m = device("one"), wiki = "http://wiki.example.com";
  await ready(m);
  const only = await m.do("save", shop({ sites: [wiki] })), entry = (s, id) => s.entries.find((e) => e.id === id);
  assert.deepEqual(entry(only.state, only.id).asking, [wiki]);
  await m.no("STANDING_HTTP", "standing", { id: only.id, on: true });
  assert.deepEqual(readable(m), []);
  // One website of two is enough; the other one goes on asking.
  const both = await m.do("save", shop({ sites: [SHOP, wiki], username: "both" }));
  const on = entry(await m.do("standing", { id: both.id, on: true }), both.id);
  assert.deepEqual([on.standing, on.asking], [true, [wiki]]);
  assert.equal(readable(m).length, 1);
  m.change = (method, _t, json) => (method === "PUT" ? { ...json, entry: { ...json.entry, standing: true } } : json); // it stays on, the server says
  const r = await m.do("save", { id: both.id, rev: 1, sites: [wiki], password: "placeholder-new" });
  assert.deepEqual([r.permissionLost, readable(m).length, kept(m).accounts[m.me].standing], ["http", 1, {}]);
  m.change = null;
  assert.equal(entry(await m.do("state"), both.id).standing, false);
}));
