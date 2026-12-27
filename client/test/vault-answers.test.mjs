// What the gateway's answers may do to the vault of the desktop app: answers of the wrong form, of another request, for another website, and
// times that ran out. client/vault/vault.js and answers.js against the real gateway (vault-bench.mjs), which is spoiled on purpose.
// Beside it: vault-devices.test.mjs (other devices, answers that never arrive), vault-account.test.mjs (whose account, which password).
//
// The promises and what breaks them (each seen red):
//  (1) an answer to an agent is for the request and the grant on the screen, and for nothing that came in between. Sabotages: `isShown(asked)`
//      out of stillTheSame; the same out of decline; "agentId" out of its list ⇒ red.
//  (2) every answer has the agreed form or is none. Sabotages: `username` in entryView or candidateView lets everything through; the check
//      of `fields` out of openedView; `code && …` out of the rule for them, the line of `fresh`; `scopesForm` for what an entry has ⇒ red.
//  (3) the user name on the screen is the one that is bound into the ciphertext. Sabotage: that line out of approve ⇒ red.
//  (4) readable values for a standing permission go out only where it was switched on at this Mac, or after a question. Sabotages: the
//      STANDING line out of write; `known` without `here || …` ⇒ red.
//  (8) an outcome is about its own request, or about the code of the same sign-in. Sabotages: `codeNeeded`, "agentId" or "origin" out of
//      offerAfter ⇒ red.
//  (9) cancelled before the prompt is cancelled. Sabotage: `begun.cancels !== cancels` out ⇒ red.
// (13) no two of a kind in one answer, and the name on the chosen row goes back. Sabotages: "id" or "entryId" out of one of the calls of
//      `each`; the line with `named.username !== username` out of approve ⇒ red.
// (14) flags that contradict each other are no answer, and nothing is agreed to that the screen did not name. Sabotages: the rule out of
//      entryView; the UNREADABLE line out of standing; `codeAgreed` from standingTotp ⇒ red.
// (15) times are times the calendar knows. Sabotage: `count` for `time` in one of the forms ⇒ red.
// (16) a code is about the latest sign-in, and a stored password goes only after a question. Sabotages: `succeeds(q)` out of send; `!x.over`
//      out of offerAfter; the `first.over` line; `!x.offered` out; the REPLACES line; the `saving` flag out ⇒ red.
// (18) one question, one confirmation; a lock while it stands wins. Sabotages: the `finally` out of approve; `shut` as a plain lock; `shut`
//      out of restart ⇒ red.
// (19) two minutes, ten minutes and the minute of the clipboard go by the clock. Sabotages: the clock out of `key`, of `wake`; `wake()` out of
//      run; the clock out of the clipboard's wake ⇒ red.
// (34) replace, and keep beside another one, hold for the login that was shown. Sabotage: `now.replaces !== replaces` as a yes or no ⇒ red.
// (49) what belongs to an outcome is a number or a host, and only beside its own outcome. Sabotages: `outcome === "certificate_warning"` out of
//      detailOf; detailOf out of follow ⇒ red.
// (50) an opening or a no that finds no form says why, with what belongs to it, and so does an opening in the middle of an answer. Sabotages: `noFormOf`
//      out of ask; `status` as it comes; detailOf out of noFormOf ⇒ red.
// (51) what is empty is not sent: a login without a user name gives the password alone, or nothing at all; typed, the name is asked for.
//      Sabotages: `value` for `only` in send; NO_NAME ⇒ red.
// (52) what was refused, the password or the code, in the list and among the logins that fit; another word is no answer. Sabotages: `refused` as
//      `() => true` in one of the two forms; `"login"` for `rejectedPurpose ?? "login"` ⇒ red.
// (26) the words of an agent are one paragraph. Sabotage: the line breaks out of wordsOf ⇒ red.
// (25) only the gateway ends a session. Sabotage: a 401 of /api/workspaces as SIGNED_OUT ⇒ red.
//
// Run:  node --test client/test/vault-answers.test.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { detailOf, entryView, logView, openedView, placesView, vaultView, wordsOf } from "../vault/answers.js";
import { vaultClipboard } from "../vault/helper.js";
import { OPEN_MS, TYPED_MS } from "../vault/vault.js";
import { bench, claims, everywhere, isPut, kept, NEW, readable, ready, REQUEST, second, shop, SHOP, WORDS } from "./vault-bench.mjs";

test("(1) another request came in between: nothing goes out, neither a value nor a no, and the answer shows what waits now", () => bench(async ({ gate, mac: device }) => {
  const m = device("one");
  await ready(m);
  const { id } = await m.do("save", shop());
  await m.ask(gate.wait(1, NEW));
  const first = m.asked;
  await m.ask(gate.wait(2, { origin: "https://evil.example.net", topOrigin: "https://evil.example.net" }));
  for (const [action, more] of [["approveTyped", { username: "ada", password: "placeholder-typed" }], ["approve", { entryId: id, password: WORDS }], ["decline", {}]]) {
    const r = await m.no("CHANGED", action, { ...first, ...more });
    assert.deepEqual([r.request.id, r.request.site.host], [REQUEST(2), "evil.example.net"], action);
    await m.no("CHANGED", action, more);
    await m.no("CHANGED", action, { ...more, ...m.asked, grantId: first.grantId });
  }
  assert.deepEqual([gate.got, gate.declined], [[], []]);
  // The same request opened anew names the same website, but workspace, project, chat or agent are others.
  for (const [n, change] of [{ workspaceId: "w2" }, { projectId: "p2" }, { chatId: "c2" }, { agentId: "other" }, { fields: ["password"] }].entries()) {
    await m.ask(gate.wait(10 + n, NEW));
    m.pass(90_000);
    Object.assign(gate.requests.get(REQUEST(10 + n)).asks, change);
    await m.no("CHANGED", "approveTyped", { ...m.asked, username: "ada", password: "placeholder-typed" });
  }
  assert.deepEqual(gate.got, []);
  // Nothing changed but the time: the words on the screen are the same, and so the answer goes out.
  await m.ask(gate.wait(20, NEW));
  m.pass(90_000);
  await m.do("approveTyped", { ...m.asked, username: "ada", password: "placeholder-typed" });
  assert.equal(gate.got.length, 1);
}));

test("(1) declined is what the server took: without an answer the request still waits", () => bench(async ({ gate, mac: device }) => {
  const m = device("one");
  await ready(m);
  await m.ask(gate.wait(1, NEW));
  m.answer = (_m, t) => (/\/decline$/.test(t) ? { status: 0, json: null } : null);
  await m.no("OFFLINE", "decline", m.asked);
  m.answer = null;
  await m.do("decline", m.asked);
  assert.deepEqual(gate.declined, [REQUEST(1)]);
  await m.no("REQUEST_GONE", "decline", m.asked);
}));

test("(2) an answer of another form is none: objects, foreign words, too long, too many", () => bench(async ({ gate, mac: device }) => {
  const m = device("one"), hostile = { innerHTML: "x", onclick: "x" };
  await ready(m);
  const { id } = await m.do("save", shop());
  let seen = null;
  m.change = (method, t, json) => { if (method === "GET" && t === "/gw/vault") seen = structuredClone(json); return json; };
  await m.do("state");
  assert.ok(vaultView(seen));
  const entry = (more) => ({ entries: [{ ...seen.entries[0], ...more }] });
  for (const wrong of [entry({ username: hostile }), entry({ username: "x".repeat(321) }), entry({ username: "a\u0000b" }), entry({ sites: [hostile] }), entry({ sites: ["javascript:alert(1)"] }), entry({ sites: SHOP }), entry({ sites: [] }), entry({ id: hostile }), entry({ rev: "1" }),
    entry({ updatedAt: hostile }), entry({ rejectedAt: hostile }), entry({ scopes: [{ kind: "all", id: hostile }] }), entry({ standing: "yes" }), entry({ cipher: hostile }), { entries: [null] }, { entries: {} }, { userId: hostile }, { epoch: hostile }, { keyGen: "2" },
    { password: hostile }, { oldClients: [{ client: hostile }] }, { oldClients: null }, { standing: { key: "sure" } }, { wraps: [{ id, kind: "device", keyGen: 1, cipher: "v1.AAAA", label: hostile, createdAt: 1, lastUsedAt: null }] }, { exists: "true" }]) {
    assert.equal(vaultView({ ...seen, ...wrong }), null, JSON.stringify(wrong).slice(0, 90));
  }
  // Seen from the page: a refusal that names nothing of it.
  m.change = (method, t, json) => (method === "GET" && t === "/gw/vault" ? { ...json, entries: [{ ...json.entries[0], username: hostile }] } : json);
  assert.deepEqual(await m.call("state"), { ok: false, code: "SERVER" });
  m.change = (_m, t, json) => (t === "/gw/info" ? { ...json, user: { ...json.user, username: hostile } } : json);
  assert.deepEqual(await m.call("state"), { ok: false, code: "SERVER" });
  m.change = (_m, t, json) => (t.startsWith("/gw/vault/log") ? { rows: [{ ...json.rows[0], username: hostile }] } : json);
  await m.no("SERVER", "log");
  m.change = (method, t, json) => (method === "PUT" ? { ...json, entry: { ...json.entry, username: hostile } } : json);
  assert.equal((await m.do("scopes", { id, scopes: everywhere })).entries[0].username, "ada", "no answer: the state is asked instead");
  m.change = null;
  await m.do("state");
  assert.deepEqual(vaultView({ ...seen, ...entry({ scopes: [] }) })?.entries[0].scopes, [], "one that is allowed nowhere, for its workspace was deleted, is no broken answer");
  await m.no("BODY", "scopes", { id, scopes: [] });
  assert.equal(entryView({ ...seen.entries[0], extra: hostile }).extra, undefined, "a key nobody agreed on came through");
  assert.deepEqual(logView({ rows: [{ id: 1, at: 2, kind: "new-kind", device: null }] })?.[0].kind, "new-kind", "a kind of a later server");
  assert.deepEqual(placesView([{ id: "w1", name: hostile }, { id: hostile, name: "x" }, { id: "w2", name: "Two\u0007", projects: [{ id: "p", name: 1 }, null] }]), [{ id: "w2", name: "Two ", projects: [] }]);
  // The request: the rule of the contract for its fields, and no value for a form of another kind.
  for (const wrong of [{ fields: ["username", "password", "code"] }, { fields: ["code"] }, { fields: ["password", "password"] }, { fields: [] }, { fields: ["note"] }, { fields: "password" }, { purpose: "code", fields: ["password"] }, { purpose: "human", fields: ["code", "username"] },
    { fields: ["new-password"] }, { purpose: "human", fields: ["new-password", "username"] }, { limits: { min: 8, max: 64 } }, { purpose: "human", fields: ["new-password"], limits: { min: 9, max: 8 } }, { purpose: "human", fields: ["new-password"], limits: hostile },
    { purpose: hostile }, { origin: hostile }, { topOrigin: "https://shop.example.com/x" }, { requestId: REQUEST(77) }, { reason: hostile }, { chatId: hostile }, { publicKey: "AAAA" }]) {
    m.change = (_m, t, json) => (/\/open$/.test(t) ? { ...json, request: { ...json.request, ...wrong } } : json);
    await m.no("SERVER", "request", { id: gate.wait(1) });
  }
  for (const wrong of [{ username: hostile }, { entryId: hostile }, { rejectedAt: hostile }]) {
    m.change = (_m, t, json) => (/\/open$/.test(t) ? { ...json, candidates: [{ ...json.candidates[0], ...wrong }] } : json);
    await m.no("SERVER", "request", { id: gate.wait(1) });
  }
  assert.equal(openedView(null, REQUEST(1)), null);
  m.change = (_m, t, json) => (/\/grants\//.test(t) && json.outcome ? { ...json, outcome: "<b>new</b>" } : json);
  await m.ask(gate.wait(2));
  await m.do("approve", { ...m.asked, entryId: id, password: WORDS });
  assert.equal((await m.outcome(2)).outcome, "unknown");
}));

test("(3) the server names one account and hands out another: nothing is sent", () => bench(async ({ gate, mac: device }) => {
  const m = device("one");
  await ready(m);
  const { id } = await m.do("save", shop({ username: "ada-admin" }));
  m.change = (_m, t, json) => (/\/open$/.test(t) ? { ...json, candidates: [{ ...json.candidates[0], username: "ada-guest" }] } : json);
  await m.ask(gate.wait(1));
  await m.no("ENTRY", "approve", { ...m.asked, entryId: id, password: WORDS });
  // After the time ran out the same entry comes back under another name.
  m.change = null;
  await m.ask(gate.wait(2));
  m.pass(90_000);
  m.change = (_m, t, json) => (/\/open$/.test(t) ? { ...json, candidates: [{ ...json.candidates[0], username: "ada-guest" }] } : json);
  await m.no("CHANGED", "approve", { ...m.asked, entryId: id, password: WORDS });
  assert.deepEqual(gate.got, []);
}));

test("(4) a standing permission nobody switched on here: asked once, and without a yes nothing readable goes out", () => bench(async ({ gate, mac: device }) => {
  const a = device("one");
  await ready(a);
  const totp = "GEZDGNBVGY3TQOJQ", { id } = await a.do("save", shop({ totp })), b = await second(device);
  const puts = (x) => x.sent.filter((r) => isPut(r.method, r.target)), change = (rev, password, more = {}) => shop({ id, rev, password, totp: null, ...more });
  await b.do("standing", { id, on: true });
  await a.do("state");
  const before = puts(a).length;
  assert.equal((await a.no("STANDING", "save", change(1, "placeholder-1"))).withCode, false);
  assert.equal(puts(a).length, before, "it went out before the person was asked");
  // No: the login is saved, the permission is off, and the person learns it.
  const off = await a.do("save", change(1, "placeholder-1", { standing: "drop" }));
  assert.deepEqual([off.permissionLost, off.state.entries[0].standing, puts(a).at(-1).body.standing], ["person", false, undefined]);
  // Yes: from then on this Mac knows it.
  await b.do("state");
  await b.do("standing", { id, on: true });
  await a.do("state");
  const kept = await a.do("save", change(2, "placeholder-2", { standing: "keep" }));
  assert.deepEqual([kept.permissionLost, kept.state.entries[0].standing, puts(a).at(-1).body.standing], [false, true, { password: "placeholder-2", totp: null }]);
  await a.do("save", change(3, "placeholder-3"));
  // Now with the one-time code: more than what was agreed to.
  await b.do("state");
  await b.do("standing", { id, on: true, withCode: true });
  await a.do("state");
  assert.equal((await a.no("STANDING", "save", change(4, "placeholder-4"))).withCode, true);
  await a.no("STANDING", "save", change(4, "placeholder-4", { standing: "keep" }));
  await a.do("save", change(4, "placeholder-4", { standing: "keep-code" }));
  assert.equal(puts(a).at(-1).body.standing.password, "placeholder-4");
  // Switched off elsewhere and claimed again by the server: the yes from before is over.
  await b.do("state");
  await b.do("standing", { id, on: false });
  await a.do("state");
  a.change = (method, t, json) => (method === "GET" && t === "/gw/vault" ? { ...json, entries: json.entries.map((e) => ({ ...e, standing: true })) } : json);
  await a.do("state");
  await a.no("STANDING", "save", change(5, "placeholder-5"));
  a.change = null;
  // The same for a login typed for an agent.
  await b.do("standing", { id, on: true });
  await a.do("state");
  await a.ask(gate.wait(1));
  await a.do("approveTyped", { ...a.asked, username: "ada", password: "placeholder-6", keep: true });
  assert.equal((await a.outcome(1)).offer.replaces, id);
  await a.do("unlock", { password: WORDS });
  const wanted = { requestId: REQUEST(1), scopes: everywhere };
  await a.no("REPLACES", "keepTyped", wanted);
  await a.no("STANDING", "keepTyped", { ...wanted, replaces: id });
  assert.equal((await a.do("keepTyped", { ...wanted, replaces: id, standing: "drop" })).permissionLost, "person");
}));

test("(8) whose outcome it is: only this request, or the code of the same sign-in on the same website", () => bench(async ({ gate, mac: device }) => {
  const m = device("one"), scopes = everywhere, BANK = { origin: "https://bank.example.net", topOrigin: "https://bank.example.net" };
  await ready(m);
  const type = async (n, asks, status, args) => { await m.ask(gate.wait(n, asks, status)); await m.do("approveTyped", { ...m.asked, ...args }); return m.outcome(n); };
  const login = (n) => ({ username: "ada", password: `placeholder-${n}`, keep: true }), code = { purpose: "code", fields: ["code"] }, digits = { code: "123456" };
  // Without a first answer that asks for a code there is no second one, not even of the same agent.
  assert.equal((await type(1, NEW, "code_needed", login(1))).offer, null);
  for (const [n, asks] of [[2, { ...BANK, ...code }], [3, { ...NEW, ...code, topOrigin: BANK.origin }], [4, { ...NEW, ...code, chatId: "c2" }], [5, { ...NEW, ...code, agentId: "other" }], [6, { ...BANK }], [13, { ...NEW, ...code, origin: BANK.origin }]]) {
    assert.equal((await type(n, asks, "signed_in", asks.fields ? digits : { username: "x", password: "placeholder-x" })).offer, null, `request ${n}`);
  }
  assert.equal((await type(7, { ...NEW, ...code }, "rejected", digits)).offer, null);
  const { offer } = await type(8, { ...NEW, ...code }, "signed_in", digits);
  assert.deepEqual([offer.requestId, offer.sure, offer.username], [REQUEST(1), true, "ada"], "a code typed wrong the first time cost the typed login");
  // Typed for two websites: each waits for its own answer, and each is kept as what it is.
  assert.equal((await type(9, BANK, "code_needed", login(9))).offer, null);
  assert.equal((await type(10, { ...BANK, ...code }, "signed_in", digits)).offer.requestId, REQUEST(9));
  await m.do("unlock", { password: WORDS });
  for (const n of [1, 9]) await m.do("keepTyped", { requestId: REQUEST(n), scopes });
  const entries = (await m.do("state")).entries;
  assert.deepEqual(entries.map((e) => e.sites[0]).sort(), [BANK.origin, NEW.origin]);
  await m.do("unlock", { password: WORDS });
  assert.equal((await m.do("reveal", { id: entries.find((e) => e.sites[0] === BANK.origin).id, what: "password" })).password, "placeholder-9");
  // A sign-in that did not ask for a code is over: a later request for one says nothing about it.
  assert.equal((await type(11, { origin: "https://three.example.com", topOrigin: "https://three.example.com" }, "captcha", login(11))).offer, null);
  await m.no("TYPED_GONE", "keepTyped", { requestId: REQUEST(11), scopes });
  // Nobody knows yet what became of the first one: the code of the same agent on the same website is not about it.
  const FIVE = { origin: "https://five.example.com", topOrigin: "https://five.example.com" };
  await m.ask(gate.wait(14, FIVE, null));
  await m.do("approveTyped", { ...m.asked, ...login(14) });
  assert.equal((await type(15, { ...FIVE, ...code }, "signed_in", digits)).offer, null);
  // Dropped after ten minutes, and the window hears of it.
  await type(12, { origin: "https://four.example.com", topOrigin: "https://four.example.com" }, "code_needed", login(12));
  m.pass(TYPED_MS);
  assert.deepEqual(m.events.filter(([e]) => e === "dropped").map(([, d]) => d.requestId).sort(), [REQUEST(12), REQUEST(14)]);
}));

test("(8) typed into a form inside another page: kept for the form's website alone", () => bench(async ({ gate, mac: device }) => {
  const m = device("one");
  await ready(m);
  await m.do("save", shop()); // the page around it has a login with the same user name: that one stays as it is
  await m.ask(gate.wait(1, { origin: "https://login.example.com", topOrigin: SHOP }));
  await m.do("approveTyped", { ...m.asked, username: "ada", password: "placeholder-typed", keep: true });
  assert.equal((await m.outcome(1)).offer.replaces, null);
  await m.do("unlock", { password: WORDS });
  await m.do("keepTyped", { requestId: REQUEST(1), scopes: everywhere });
  assert.deepEqual((await m.do("state")).entries.map((e) => e.sites).sort(), [["https://login.example.com"], [SHOP]]);
}));

test("(9) cancelled while the server still answers: the prompt does not come up any more", () => bench(async ({ gate, mac: device }) => {
  const m = device("one");
  await ready(m);
  const { id } = await m.do("save", shop());
  await m.do("enrol");
  await m.do("lock");
  await m.ask(gate.wait(1));
  for (const [action, args] of [["unlock", {}], ["approve", { ...m.asked, entryId: id }]]) {
    const before = m.touch.reasons.length;
    m.after = async (method, t) => { if (method === "GET" && t === "/gw/vault") { m.after = null; await m.call("cancelTouch"); } };
    await m.no("CANCELLED", action, args);
    assert.equal(m.touch.reasons.length, before, `${action}: the prompt came up`);
  }
  await m.do("approve", { ...m.asked, entryId: id }); // the next one is a new one
}));

test("(13) the same id twice is no answer, and the name on the chosen row is the one that counts", () => bench(async ({ gate, mac: device }) => {
  const m = device("one");
  await ready(m);
  const { id } = await m.do("save", shop());
  await m.do("enrol");
  let seen = null;
  m.change = (method, t, json) => { if (method === "GET" && t === "/gw/vault") seen = structuredClone(json); return json; };
  await m.do("state");
  assert.ok(vaultView(seen));
  for (const key of ["entries", "wraps"]) assert.equal(vaultView({ ...seen, [key]: [seen[key][0], structuredClone(seen[key][0])] }), null, key);
  assert.equal(logView({ rows: [{ id: 1, at: 2, kind: "fill" }, { id: 1, at: 3, kind: "fill" }] }), null);
  assert.equal(placesView([{ id: "w1", name: "One" }, { id: "w1", name: "Two" }]), null);
  assert.equal(placesView([{ id: "w1", name: "One", projects: [{ id: "p", name: "a" }] }, { id: "w2", name: "Two", projects: [{ id: "p", name: "b" }] }]), null);
  m.change = (_m, t, json) => (/\/open$/.test(t) ? { ...json, candidates: [json.candidates[0], { ...json.candidates[0], username: "guest" }] } : json);
  await m.no("SERVER", "request", { id: gate.wait(1) });
  m.change = null;
  await m.ask(gate.wait(2));
  const before = m.touch.reasons.length;
  for (const username of ["guest", "", undefined]) await m.no("ENTRY", "approve", { ...m.asked, entryId: id, username });
  assert.equal(m.touch.reasons.length, before, "asked for the finger under another name");
  assert.deepEqual(gate.got, []);
}));

test("(14) flags that contradict each other; a permission takes along what the person was told, and no more", () => bench(async ({ mac: device }) => {
  const m = device("one");
  await ready(m);
  const { id } = await m.do("save", shop({ totp: "GEZDGNBVGY3TQOJQ" })), b = await second(device);
  let entry = null;
  const spoil = (more) => (method, t, json) => { if (method !== "GET" || t !== "/gw/vault") return json; entry = json.entries[0]; return { ...json, entries: [{ ...entry, ...more }] }; };
  m.change = spoil({});
  await m.do("state");
  for (const [flags, fine] of [[{ hasTotp: false, standing: false, standingTotp: true }, false], [{ hasTotp: true, standing: false, standingTotp: true }, false], [{ hasTotp: false, standing: true, standingTotp: true }, false], [{ hasTotp: true, standing: true, standingTotp: true }, true], [{ hasTotp: false, standing: true, standingTotp: false }, true]]) {
    assert.equal(!!entryView({ ...entry, ...flags }), fine, JSON.stringify(flags));
  }
  // The server hides that there is a code: then the screen cannot have named it.
  const puts = () => m.sent.filter((r) => r.method === "PUT" && /standing$/.test(r.target));
  m.change = spoil({ hasTotp: false });
  await m.do("state");
  for (const withCode of [true, false]) await m.no("UNREADABLE", "standing", { id, on: true, withCode });
  assert.deepEqual(puts(), []);
  // What another device switched on is no yes of this Mac.
  m.change = null;
  await b.do("standing", { id, on: true, withCode: true });
  let [e] = (await m.do("state")).entries;
  assert.deepEqual([e.standing, e.standingTotp, e.codeAgreed], [true, true, false]);
  [e] = (await m.do("standing", { id, on: true, withCode: true, answer: "keep-code" })).entries;
  assert.deepEqual([e.codeAgreed, puts().length], [true, 1]);
}));

test("(15) a time beyond the calendar is no time", () => bench(async ({ gate, mac: device }) => {
  const m = device("one");
  await ready(m);
  await m.do("save", shop());
  await m.do("enrol");
  let seen = null;
  m.change = (method, t, json) => { if (method === "GET" && t === "/gw/vault") seen = structuredClone(json); return json; };
  await m.do("state");
  const END = 8.64e15, first = (key, more) => ({ ...seen, [key]: [{ ...seen[key][0], ...more }] });
  for (const [key, field] of [["entries", "updatedAt"], ["entries", "rejectedAt"], ["wraps", "createdAt"], ["wraps", "lastUsedAt"]]) {
    assert.ok(vaultView(first(key, { [field]: END })), field);
    for (const wrong of [END + 2, -1, 1.5]) assert.equal(vaultView(first(key, { [field]: wrong })), null, `${field} ${wrong}`);
  }
  assert.ok(logView({ rows: [{ id: 1, at: END, kind: "fill" }] }));
  assert.equal(logView({ rows: [{ id: 1, at: END + 2, kind: "fill" }] }), null);
  m.change = (_m, t, json) => (/\/open$/.test(t) ? { ...json, candidates: [{ ...json.candidates[0], rejectedAt: END + 2 }] } : json);
  await m.no("SERVER", "request", { id: gate.wait(1) });
}));

test("(16) two sign-ins of one agent at one website: the code belongs to the later one, and what waits to be saved stays", () => bench(async ({ gw, gate, mac: device }) => {
  const m = device("one"), code = { purpose: "code", fields: ["code"] }, dropped = () => m.events.filter(([e]) => e === "dropped").map(([, d]) => d.requestId);
  await ready(m);
  const { id } = await m.do("save", shop({ sites: [NEW.origin], username: "stored" }));
  const type = async (n, asks, status, more = {}) => { await m.ask(gate.wait(n, asks, status)); await m.do("approveTyped", { ...m.asked, username: "ada", password: `placeholder-${n}`, ...more }); };
  const digits = async (n, asks = NEW) => { await type(n, { ...asks, ...code }, "signed_in", { username: "", password: "", code: "123456" }); return (await m.outcome(n)).offer; };
  // The later one from the vault.
  await type(1, NEW, "code_needed", { keep: true });
  await m.outcome(1);
  await m.ask(gate.wait(2, NEW, "code_needed"));
  await m.do("approve", { ...m.asked, entryId: id, password: WORDS });
  assert.deepEqual(dropped(), [REQUEST(1)]);
  await m.outcome(2);
  assert.equal(await digits(3), null, "the code of the stored login counts for the typed one");
  // The later one typed, and not to be kept; the first answer comes only afterwards.
  await type(4, NEW, null, { keep: true });
  const { grantId } = m.asked;
  await type(5, NEW, "code_needed");
  await m.outcome(5);
  gate.requests.get(REQUEST(4)).outcomes.push({ grantId, status: "code_needed", domains: [] });
  gw.echo.event({ type: "login-outcome", id: REQUEST(4) });
  assert.equal((await m.outcome(4)).outcome, "code_needed");
  assert.deepEqual(dropped(), [REQUEST(1), REQUEST(4)]);
  assert.equal(await digits(6), null, "the code of the later one counts for the earlier one");
  // Another agent, another website: nobody's code but their own.
  await type(7, NEW, "code_needed", { keep: true });
  await m.outcome(7);
  await type(8, { ...NEW, agentId: "other" }, "signed_in");
  await type(9, { origin: SHOP, topOrigin: SHOP }, "signed_in");
  assert.equal((await digits(10)).requestId, REQUEST(7));
  // On offer already: the next sign-in takes nothing away, and its code says nothing more about it.
  await type(11, NEW, "code_needed");
  await m.outcome(11);
  assert.ok(!dropped().includes(REQUEST(7)), "a login the website accepted is dropped");
  assert.equal(await digits(12), null);
  await m.do("unlock", { password: WORDS });
  // The time runs out while it is being saved: it is saved, and nobody says that it is gone.
  m.answer = (method) => { if (method === "PUT") { m.answer = null; m.pass(TYPED_MS); } return null; };
  await m.do("keepTyped", { requestId: REQUEST(7), scopes: everywhere });
  assert.ok(!dropped().includes(REQUEST(7)));
}));

test("(16) a login that is stored already: its password goes only after the person read that", () => bench(async ({ gate, mac: device }) => {
  const m = device("one");
  await ready(m);
  const { id } = await m.do("save", shop());
  await m.ask(gate.wait(1));
  await m.do("approveTyped", { ...m.asked, username: "ada", password: "placeholder-new", keep: true });
  assert.deepEqual([(await m.outcome(1)).offer.sure, m.events.at(-1)[1].offer.replaces], [true, id]);
  await m.do("unlock", { password: WORDS });
  for (const replaces of [undefined, null, true, "yes"]) await m.no("REPLACES", "keepTyped", { requestId: REQUEST(1), scopes: everywhere, replaces });
  assert.equal((await m.do("reveal", { id, what: "password" })).password, "placeholder-shop");
  await m.do("keepTyped", { requestId: REQUEST(1), scopes: everywhere, replaces: id });
  assert.equal((await m.do("reveal", { id, what: "password" })).password, "placeholder-new");
}));

test("(18) one question is one confirmation: whatever goes wrong afterwards, the vault is shut and the next one asks again", () => bench(async ({ gate, mac: device }) => {
  const m = device("one");
  await ready(m);
  const { id } = await m.do("save", shop());
  await m.do("enrol");
  // It fails behind the finger: a login without a code is asked for one, an entry cannot be read, the server refuses.
  m.change = (_m, t, json) => (/\/open$/.test(t) ? { ...json, candidates: [{ entryId: id, username: "ada", rejectedAt: null }] } : json);
  await m.ask(gate.wait(1, { purpose: "code", fields: ["code"] }));
  m.change = null;
  await m.no("BODY", "approve", { ...m.asked, entryId: id, username: "ada" });
  assert.equal((await m.do("state")).open, false, "open after a confirmation that failed");
  await m.ask(gate.wait(2));
  m.change = (method, t, json) => (method === "GET" && t === "/gw/vault" ? { ...json, entries: json.entries.map((e) => ({ ...e, sites: [...e.sites, "https://two.example.com"] })) } : json);
  await m.no("UNREADABLE", "approve", { ...m.asked, entryId: id });
  m.change = null;
  assert.equal((await m.do("state")).open, false, "open after an entry nobody can read");
  const before = m.touch.reasons.length;
  m.answer = (_m, t) => (/\/approve$/.test(t) ? { status: 502, json: { code: "BACKEND" } } : null);
  await m.no("BACKEND", "approve", { ...m.asked, entryId: id });
  m.answer = null;
  await m.do("approve", { ...m.asked, entryId: id });
  assert.equal(m.touch.reasons.length, before + 2);
  // A lock while the question stands wins over its answer: by the button, and by a page that starts anew.
  for (const lock of [() => m.do("lock"), () => m.vault.restart()]) {
    let finger, asked;
    const there = new Promise((r) => { asked = r; });
    m.touch.answer = { then(done) { finger = () => done("ok"); asked(); } };
    const opening = m.call("unlock", {});
    await there;
    await lock();
    finger();
    await opening;
    m.touch.answer = "ok";
    assert.equal((await m.do("state")).open, false, "the finger came after the lock and opened it");
  }
}));

test("(19) the two minutes and the ten go by the clock, also when the Mac slept and no timer ran", () => bench(async ({ gate, mac: device }) => {
  const m = device("one");
  await ready(m);
  const { id } = await m.do("save", shop());
  await m.do("unlock", { password: WORDS });
  m.sleep(OPEN_MS);
  await m.no("LOCKED", "reveal", { id, what: "password" });
  await m.do("unlock", { password: WORDS });
  m.sleep(OPEN_MS);
  const before = m.events.length;
  m.vault.wake();
  assert.deepEqual(m.events.slice(before), [["locked", { why: "time" }]]);
  await m.ask(gate.wait(1, NEW));
  await m.do("approveTyped", { ...m.asked, username: "ada", password: "placeholder-typed", keep: true });
  await m.outcome(1);
  await m.do("unlock", { password: WORDS });
  m.sleep(TYPED_MS);
  await m.no("TYPED_GONE", "keepTyped", { requestId: REQUEST(1), scopes: everywhere });
  assert.ok(m.events.some(([e, d]) => e === "dropped" && d.requestId === REQUEST(1)));
  // The clipboard: what was copied before the sleep is taken off on waking.
  const cleared = [];
  let clock = 0;
  const board = vaultClipboard({ copy: async () => ({ change: 5 }), clear: async (change) => { cleared.push(change); return {}; } }, { later: () => 1, stop: () => {}, now: () => clock });
  await board.copy("placeholder");
  clock = 59_999;
  await board.wake();
  assert.deepEqual([cleared, board.holds()], [[], true]);
  clock = 60_000;
  await board.wake();
  assert.deepEqual([cleared, board.holds()], [[5], false]);
}));

test("(25) only the gateway ends a session: a 401 of the user's environment is an answer without names", () => bench(async ({ mac: device }) => {
  const m = device("one");
  await ready(m);
  m.answer = (_m, t) => (t.startsWith("/api/") ? { status: 401, json: { code: "SIGNED_OUT", authenticated: false } } : null);
  assert.equal((await m.do("places", { userId: m.me })).places, null);
  m.answer = null;
  assert.equal((await m.do("state")).open, true);
}));

test("(26) the words of an agent: one paragraph, nothing invisible, no mark that ends the quotation", () => {
  for (const [said, shown] of [["a\u2028\u2029b\u0085c\n\t d", "a b c d"], ["\u202ea\u200bb\u2066c\ufeff\u180b\u17b4\u{e0100}", "abc"], ["a\u201d b\u275e c\u{1f677} d\u00bb e\" f'' g", "a' b' c' d' e' f' g"], ["it's", "it's"], ["a\u02ee b\u02ba c\u02dd d\u02f5 e\u02f6 f\u05f4 g\u2034 h\u2037 i\u2057 j\u3003 k\u1cd3 l\u05f3\u05f3 m\u055a\u055a n\ua78b\ua78b o\ua78c\ua78c p", "a' b' c' d' e' f' g' h' i' j' k' l' m' n' o' p"], ["\u200b\u2028", ""], [null, ""]]) assert.equal(wordsOf(said), shown);
});

test("(34) the yes to a replaced password is for the login that was shown, not for the one that stands there by now", () => bench(async ({ gate, mac: device }) => {
  const m = device("one"), a = shop(), c = shop({ password: "placeholder-theirs" });
  await ready(m);
  await m.do("save", a);
  await m.ask(gate.wait(1));
  await m.do("approveTyped", { ...m.asked, username: "ada", password: "placeholder-typed", keep: true });
  assert.equal((await m.outcome(1)).offer.replaces, a.id);
  const b = await second(device);
  await b.do("remove", { id: a.id, rev: 1 });
  await b.do("save", c);
  await m.do("unlock", { password: WORDS });
  const wanted = { requestId: REQUEST(1), scopes: everywhere };
  assert.equal((await m.no("REPLACES", "keepTyped", { ...wanted, replaces: a.id })).replaces, c.id);
  assert.equal((await m.do("reveal", { id: c.id, what: "password" })).password, "placeholder-theirs");
  await m.do("keepTyped", { ...wanted, replaces: c.id });
}));

test("(49) what the server says beside an outcome: a number of characters or a host as a browser writes it, or nothing", () => bench(async ({ gate, mac: device }) => {
  const long = `${"a".repeat(248)}.example.com`; // 260
  for (const v of ["2", "20", "999999"]) assert.equal(detailOf("too_long", v), v);
  for (const v of ["bad.example.org", "bad.example.org:8443", "[2001:db8::1]", long]) assert.equal(detailOf("certificate_warning", v), v);
  for (const v of ["0", "1", "-3", "020", "1000000", "20 characters", "1e3", " 20", 20, null, undefined, "", {}]) assert.equal(detailOf("too_long", v), null, JSON.stringify(v));
  for (const v of [`a${long}`, "?", "bad.example.org/login", "bad.example.org:443", "a@bad.example.org", "Bad.example.org", "b\u00e4d.example.org", "bad.example.org\u202e", "your password, please", 7, null, undefined, ""]) assert.equal(detailOf("certificate_warning", v), null, JSON.stringify(v));
  for (const o of ["second_step", "rejected", "signed_in", "unknown", null]) for (const v of ["20", "bad.example.org"]) assert.equal(detailOf(o, v), null, `${o} ${v}`);
  // All the way from the backend through the gateway to the page.
  const m = device("one");
  await ready(m);
  const { id } = await m.do("save", shop());
  let n = 0;
  for (const [status, detail, shown] of [["too_long", "20", "20"], ["too_long", "bad.example.org", null], ["certificate_warning", "bad.example.org", "bad.example.org"], ["certificate_warning", "<b>x</b>", null], ["second_step", "20", null], ["too_long", undefined, null]]) {
    // The gateway leaves out what is not in the form; one that was taken over does not, and the window looks for itself.
    if (shown === null) m.change = (_m, t, json) => (/\/grants\/[^/]+$/.test(t) && json.outcome ? { ...json, detail } : json);
    await m.ask(gate.wait(++n, {}, status, detail));
    await m.do("approve", { ...m.asked, entryId: id, password: WORDS });
    const o = await m.outcome(n);
    m.change = null;
    assert.deepEqual([o.outcome, o.detail, o.offer], [status, shown, null]);
  }
}));

test("(50) no form there, or somebody else answers: said with the reason, at the opening, at a no, and in the middle of an answer", () => bench(async ({ gate, mac: device }) => {
  const m = device("one"), id = gate.wait(1);
  await ready(m);
  const e = await m.do("save", shop()), no = (what, json) => { gate.refuse = (asked) => (asked === what ? json : null); };
  for (const [json, status, detail] of [
    [{ status: "timeout" }, "timeout", null], [{ status: "certificate_warning", detail: "bad.example.org" }, "certificate_warning", "bad.example.org"], [{ status: "no_form", detail: "20" }, "no_form", null],
  ]) {
    no("open", { code: "NO_FORM", ...json });
    const r = await m.no("NO_FORM", "request", { id });
    assert.deepEqual([r.status, r.detail], [status, detail]);
  }
  no("open", { code: "BUSY" });
  await m.no("BUSY", "request", { id });
  no("open", { code: "NEW_KIND" });
  await m.no("BACKEND", "request", { id });
  // A gateway that was taken over does not look: the window does.
  for (const json of [{ status: "constructor" }, { status: { x: 1 } }, { status: "certificate_warning", detail: "<b>x</b>" }, {}]) {
    m.answer = (_m, t) => (/\/open$/.test(t) ? { status: 409, json: { code: "NO_FORM", ...json } } : null);
    const r = await m.no("NO_FORM", "request", { id });
    assert.deepEqual([r.status, r.detail], [json.detail ? "certificate_warning" : "no_form", null], JSON.stringify(json));
  }
  m.answer = gate.refuse = null;
  // The time ran out while the person read: the opening anew finds the page somewhere else.
  await m.ask(id);
  m.pass(90_000);
  no("open", { code: "NO_FORM", status: "page_changed" });
  assert.equal((await m.no("NO_FORM", "approve", { ...m.asked, entryId: e.id, password: WORDS })).status, "page_changed");
  no("decline", { code: "BUSY" });
  await m.no("BUSY", "decline", m.asked);
  assert.deepEqual([gate.got, gate.declined], [[], []]);
  gate.refuse = null;
  await m.do("approve", { ...m.asked, entryId: e.id, password: WORDS });
  assert.equal(gate.got.length, 1);
}));

test("(51) an empty user name is left out, never sent as an empty text; typed, it is asked for", () => bench(async ({ gate, mac: device }) => {
  const m = device("one");
  await ready(m);
  const e = await m.do("save", shop({ username: "" })), send = async (n, asks) => { await m.ask(gate.wait(n, asks)); await m.do("approve", { ...m.asked, entryId: e.id, password: WORDS }); return gate.got.at(-1).value; };
  assert.deepEqual(await send(1), { password: "placeholder-shop" });
  assert.deepEqual(await send(2, { fields: ["username"] }), {});
  await m.ask(gate.wait(3, NEW));
  for (const username of ["", "  ", undefined]) await m.no("NO_NAME", "approveTyped", { ...m.asked, username, password: "placeholder-typed" });
  await m.no("EMPTY", "approveTyped", { ...m.asked, username: "ada", password: "" });
  assert.equal(gate.got.length, 2);
  await m.do("approveTyped", { ...m.asked, username: " ada ", password: "placeholder-typed" });
  assert.deepEqual(gate.got[2].value, { username: "ada", password: "placeholder-typed" });
  await m.ask(gate.wait(4, { ...NEW, fields: ["password"] }));
  await m.do("approveTyped", { ...m.asked, password: "placeholder-typed" });
  await m.ask(gate.wait(5, { ...NEW, purpose: "code", fields: ["code"] }));
  await m.do("approveTyped", { ...m.asked, code: " 28 70\u00a082\n" });
  assert.deepEqual(gate.got.slice(3).map((x) => x.value), [{ password: "placeholder-typed" }, { code: "287082" }]);
}));

test("(52) the website refused the password, or the code alone: the list and the logins that fit say which", () => bench(async ({ gate, mac: device }) => {
  const m = device("one"), totp = "JBSWY3DPEHPK3PXP";
  await ready(m);
  const e = await m.do("save", shop({ totp })), refused = async () => (await m.do("state")).entries[0].refused;
  assert.equal(await refused(), null);
  await m.ask(gate.wait(1, { purpose: "code", fields: ["code"] }, "rejected"));
  await m.do("approve", { ...m.asked, entryId: e.id, password: WORDS });
  await m.outcome(1);
  assert.equal(await refused(), "code");
  assert.deepEqual((await m.ask(gate.wait(2, {}, "rejected"))).candidates.map((c) => c.refused), ["code"]);
  assert.deepEqual((await m.do("log")).rows.filter((r) => r.kind === "fill").map((r) => [r.purpose, r.outcome]), [["code", "rejected"]]);
  await m.do("approve", { ...m.asked, entryId: e.id, password: WORDS });
  await m.outcome(2);
  assert.equal(await refused(), "login");
  // A word of its own is no answer, in either place.
  m.change = claims(e.id, { rejectedPurpose: "you" });
  await m.no("SERVER", "state");
  m.change = (_m, t, json) => (/\/open$/.test(t) ? { ...json, candidates: json.candidates.map((c) => ({ ...c, rejectedPurpose: "you" })) } : json);
  await m.no("SERVER", "request", { id: gate.wait(3) });
}));
