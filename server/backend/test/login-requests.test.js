// The requests themselves: from the call to the outcome, with a scripted browser half and a person at the gateway's place
// (login-harness.mjs), over the real routes of a real server. Who waits and how it is woken: login-waiting.test.js. The real gateway:
// login-gateway.test.js.
//   (1) call → card, announcement, opening by the contract, value, outcome; the caller has its answer in the same call
//   (2) one opening = one value, for exactly this grant, website and entry; whatever else arrives changes nothing and the request waits on
//   (3) the code after the password, and a page that asks again elsewhere: a NEW request, announced, the same card
//   (4) not signed in: the request waits on with its status, and can be answered again   (4b) `unknown`: the agent is told to look for itself, and how it ends   (4c) the detail of a status
//  (4d) a browser that is kept locked for the code: no "Done" on the card, which would throw the sign-in away; the way by hand starts it anew
//   (5) declined: the same website in the same tree of chats only after a person has written
//   (6) one open request per agent, one per browser
//   (7) the page is measured anew at every opening; no form ⇒ refused, and the card says so; another website ⇒ over, and the agent is told
//  (7b) what a look said about the page is over with the next good one, and the request is announced again   (7c) another purpose ends what the last value came to
//  (7d) `other_site` only with its form, else `unknown`   (7e) a missing name, a code with spaces   (7f) a use without asking: a notice, not pushed
//   (8) the notice: after the grace, once for every value that did not work and once before, website and chat title only, resolved with the request
//   (9) stopped while the form is being filled in; a fill that throws, or never returns
//  (10) a restart in every state; keys do not survive, the answer that is owed does
//  (11) THE switch: without the browser half, or without a gateway in front, there is no tool and no request
//  (12) the value is nowhere: not in the database, a log line, an event, a card, a notice, an answer
//  (13) clearing, archiving, deleting and copying a chat; the history of an old app
//  (15) a password that had left it open has worked after all, by a code: the gateway hears it of that password, with all the websites; not of one that was refused, nor of another sign-in, nor what a person says ("Done")
//  (14) reason, account and name of an agent: one line, no control or direction characters, by the gateway's rule
//  (5e) an answer, a mention or a task of the person on the board lifts it as well; what another chat does there, or what was before it, does not   (16) the chat moved while its agent waits
//  (5b) the whole website, across graph workflows both ways, also at an opening and behind a filled form   (5c) the others that wait for it; five at most
//  (5d) spellings of this machine, a no said while a form is being filled in, the copy of a chat
//  (6b) another website or purpose ⇒ a new request with its own words   (8b) taken back and asked again ⇒ one call in ten minutes, never none
//
// Sabotages, each seen red: `settled` not called in end(), called behind letGo, or for a success ⇒ (4b); dropOpening dropped in deliver ⇒ (2) "two keys for one value"; the origin not compared ⇒ (2); fits always true ⇒ (2);
// the state not asked in deliver ⇒ (2); follow keeps the id ⇒ (3); announce dropped in follow ⇒ (3); codeNext not passed in open ⇒ (3b); landed ends on every status ⇒ (4); answerFor without TRIED ⇒ (4b); `detail` not kept, not checked, not shown ⇒ (4c); `after_a_step` as `unsupported` ⇒ (6); `kept` not asked, "Done" taken all the same, `giveUp` left out, no look afterwards, `goesOn` always or never ⇒ (4d);
// boardPersonSpoke not asked, or without its actor, reasons or time ⇒ (5e); the projectId of the look, or that of the row, not asked in open, or left out of the filling ⇒ (16); declinedBefore always false, only the own chat, a schedule's line, a start command or a copied history taken for a person ⇒ (5); mine() dropped, the browser not compared ⇒ (6);
// open without change, going on for another website, not telling why ⇒ (7); noticeNow at once, `noticedAt` ignored or kept over a delivery, the reason in the body, noticeOver dropped ⇒ (8); changeLoginRequest changing what has
// ended, the race against fillMs dropped ⇒ (9); resume leaves `filling`, holdOn dropped in open, `era` not compared ⇒ (10); loginOffered without either half, not asked in mcp-config.js ⇒ (11);
// the error of a fill logged with its text ⇒ (12); withdrawLogins dropped in archive.js or post-run.js, deleteLogins, dropOpenLoginCards, rowsFor, the role in store/chats.js ⇒ (13);
// hosts compared instead of websites, chatFamily without the graph starts or in one direction only, the page around the form not asked, no declinedBefore
// at the opening or behind a filled form ⇒ (5b); the others not ended, no OPEN_MAX, or one over all chats ⇒ (5c); the old request kept, the purpose not
// compared, measured while filling ⇒ (6b); no CALL_AGAIN_MS, never instead of later, a code that waits for it ⇒ (8b); settleLogins left out of the
// start, or run by resumeLogins ⇒ (10); the opening of another request taken ⇒ (2); hosts of this machine told apart, `past` always false, or only for PAGE_STATUSES, or for `other_site` too, the request not followed or not announced in askLogin ⇒ (7b), (7c), (7d);
// `succeeded` left out of landed, or called for "Done" too, its event, OUTCOMES_OPEN not asked, `sign_in` not asked ⇒ (15);
// NO_FORM without its status, the detail not compared ⇒ (7); `other_site` kept without a form, or not looked at before the outcome ⇒ (7d); a password that is missing taken, `{}` refused, the spaces left ⇒ (7e); `standing` not compared with true, neverPush dropped ⇒ (7f); declinedBefore dropped in
// landed, a fork without copyRowMarks or without one of its three marks ⇒ (5d); a card closed through another chat ⇒ (13); an error of measure quoted ⇒ (12); reason, account or name without oneLine ⇒ (14).
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { BACKEND_ROUTES, OUTCOME_FIELDS, OUTCOME_MORE, REQUEST_ID_FORM } from "../../gateway/vault-contract.js";
import { openedRequest } from "../../gateway/vault-grants.js";
import * as store from "../electron/server/store.js";
import { T } from "../electron/server/i18n.js";
import { forkChat } from "../electron/server/chats/fork.js";
import { getMonitorEvents } from "../electron/server/services.js";
import { withdrawLogins as withdrawFromRuns } from "../electron/server/runs/logins.js";
import { CALL_AGAIN_MS, askLogin, endLogins, loginDone, noticesNow, openCards, openingCount, resumeLogins, settleLogins, wakeText } from "../electron/server/vault/requests.js";
import { writeMcpConfig } from "../electron/server/toolchain/mcp-config.js";
import { PAGE_STATUSES } from "../electron/server/vault/wire.js";
import { notificationForEvent } from "../../gateway/push.js";
import { loginOffered, setLoginBrowser } from "../electron/server/vault/seam.js";
import { json, withAgentsServer } from "./agent-harness.mjs";
import { SECRET, SHOP, form, gatewayAt, standIn, withLogin } from "./login-harness.mjs";
import { makeProject, openStream } from "./server-harness.mjs";

const NEVER = String(24 * 3_600_000);
/** A server, a stand-in, and the caller of the tool played by the test: `ask()` is what the tool route calls. */
async function bench(fn, { grace = "0", half = standIn() } = {}) {
  process.env.CBASE_LOGIN_GRACE_MS = grace;
  process.env.CBASE_LOGIN_CALL_MS = NEVER;
  const said = [], real = { log: console.log, error: console.error, warn: console.warn };
  for (const k of Object.keys(real)) console[k] = (...a) => { said.push(a.map(String).join(" ")); real[k](...a); };
  try {
    await withLogin(half, () => withAgentsServer(async (ctx) => {
      const global = await openStream(`${ctx.base}/api/events`), stream = await openStream(`${ctx.base}/api/chats/${ctx.chat.id}/stream`);
      const b = {
        ...ctx, half, said, gate: gatewayAt(ctx.base), global: global.events, events: stream.events,
        who: (over = {}) => ({ chatId: ctx.chat.id, agentId: "", agentName: "", dynRun: "", profile: "", instance: "", ...over }),
        ask: (over = {}, args = {}) => askLogin(b.who(over), { reason: "to read the invoice", ...args }),
        open: (agentId = null) => store.openLogins(ctx.chat.id, agentId)[0] || null,
        announced: () => global.events.filter((e) => e.type === "login-request").map((e) => e.id),
        status: (id, status) => ctx.waitForTruthy(() => store.loginRequest(id)?.status === status && store.loginRequest(id).state !== "filling", `${id} ${status}`),
        over: (id) => ctx.waitForTruthy(() => store.loginRequest(id)?.state === "ended", `${id} over`),
        cards: () => store.messagesOf(ctx.chat.id, ["login"]).map((m) => JSON.parse(m.text)),
        notices: () => getMonitorEvents().filter((e) => e.kind === "login" && e.chatId === ctx.chat.id),
        chat2: (over = {}) => json(`${ctx.base}/api/chats`, { method: "POST", body: JSON.stringify({ workspaceId: ctx.ws.id, provider: "claude", model: ctx.chat.model, permissionMode: "bypassPermissions", ...over }) }),
      };
      try { await fn(b); } finally { for (const l of store.openLogins()) withdrawFromRuns(l.chatId); await global.close(); await stream.close(); }
    }));
  } finally {
    Object.assign(console, real);
    delete process.env.CBASE_LOGIN_GRACE_MS;
    delete process.env.CBASE_LOGIN_CALL_MS;
  }
}

test("(1) call, card, announcement, opening, value, outcome — answered in the same call", () => bench(async (b) => {
  const call = b.ask({}, { reason: `  to read\n the invoice ${"x".repeat(600)}`, account: "ada" });
  const row = await b.waitForTruthy(() => b.open(), "request");
  assert.match(row.id, new RegExp(REQUEST_ID_FORM));
  assert.equal([...row.reason].length, 500);
  assert.equal(row.url, `${SHOP}/sign-in`, "what stood in the address stays there");
  await b.waitForTruthy(() => b.announced().includes(row.id), "announced");
  assert.deepEqual(await b.gate.waiting(), [row.id]);
  const o = await b.gate.open(row.id);
  assert.equal(o.status, 200);
  assert.deepEqual(Object.keys(o.json).sort(), [...BACKEND_ROUTES.open.answer].sort());
  assert.ok(openedRequest(row.id, o.json), "the gateway accepts it as it is");
  assert.deepEqual([o.json.purpose, o.json.origin, o.json.topOrigin, o.json.workspaceId, o.json.chatId, o.json.agentId, o.json.fields], ["login", SHOP, SHOP, b.ws.id, b.chat.id, null, ["username", "password"]]);
  const d = await b.gate.deliver(row.id, b.gate.sealed(o));
  assert.deepEqual([d.status, d.json], [200, { accepted: true }]);
  assert.deepEqual(Object.keys(await call).sort(), ["note", "site", "status"]);
  assert.deepEqual([(await call).status, (await call).site], ["signed_in", "shop.example.com"]);
  const [{ request, value }] = b.half.filled;
  assert.deepEqual(value, { username: "ada", password: SECRET });
  assert.deepEqual([request.origin, request.topOrigin, request.purpose, request.fields, request.chatId], [SHOP, SHOP, "login", ["username", "password"], b.chat.id]);
  const outcomes = await b.gate.outcomes(row.id);
  assert.deepEqual(outcomes, [{ grantId: d.grantId, status: "signed_in", domains: ["example.com"] }]);
  assert.deepEqual(Object.keys(outcomes[0]).sort(), [...OUTCOME_FIELDS].sort());
  await b.waitForTruthy(() => b.global.some((e) => e.type === "login-outcome" && e.id === row.id), "outcome announced");
  assert.deepEqual(b.cards().map((c) => c.state), ["waiting", "signing_in", "result"]);
  await b.waitForTruthy(() => b.events.filter((e) => e.subtype === "login").length === 3, "three events");
  assert.deepEqual(b.events.filter((e) => e.subtype === "login").map((e) => e.card), b.cards(), "the stream says what the history says");
  assert.equal(b.half.held.size, 0, "the browser is let go");
  assert.equal(store.loginRequest(row.id).wake, "done", "told by the answer, not woken as well");
  assert.deepEqual([(await b.gate.open(row.id)).status, (await b.gate.open("unknown-request-0001")).status], [410, 404]);
  assert.equal(BACKEND_ROUTES.waiting.path, "/api/login-gate");
}, { grace: NEVER }));

test("(2) one opening is one value; whatever else arrives changes nothing", () => bench(async (b) => {
  assert.equal((await b.ask()).status, "waiting");
  const { id } = b.open();
  const refused = async (what, status, make) => {
    const o = await b.gate.open(id);
    const r = await b.gate.deliver(id, make(o));
    assert.equal(r.status, status, what);
    assert.deepEqual([b.open()?.state, b.half.filled.length], ["waiting", 0], `${what}: something moved`);
    return o;
  };
  const spent = await refused("sealed for another website", 400, (o) => b.gate.sealed(o, undefined, { bound: { origin: "https://example.com" } }));
  assert.equal((await b.gate.deliver(id, b.gate.sealed(spent))).status, 410, "a key that was tried once opens nothing more");
  await refused("another entry than sealed", 400, (o) => b.gate.sealed(o, undefined, { bound: { entryId: crypto.randomUUID() } }));
  await refused("another website said", 409, (o) => b.gate.sealed(o, undefined, { over: { origin: "https://example.com" } }));
  for (const value of [{ code: "123456" }, { username: "ada", password: "a\nb" }, { password: 7 }, { password: "" }, {}, [], "text", { password: "x".repeat(1025) }, { username: "ada", password: "x", extra: "y" }]) {
    await refused(JSON.stringify(value).slice(0, 40), 400, (o) => b.gate.sealed(o, value));
  }
  const o = await b.gate.open(id), other = await b.gate.open(id);
  for (const over of [{ grantId: "x" }, { nonce: "AAAA" }, { entryId: 5 }]) assert.equal((await b.gate.deliver(id, { ...b.gate.sealed(o), ...over })).status, 400, JSON.stringify(over));
  assert.equal((await b.gate.deliver(id, { ...b.gate.sealed(o), nonce: other.nonce })).status, 400, "the nonce of another opening");
  assert.equal((await b.gate.ask("POST", `/${id}/open`, { nonce: o.nonce })).status, 409, "the same nonce twice");
  // A value for the browser of one agent never lands in that of another.
  await b.ask({ agentId: "agent-1" });
  const theirs = b.open("agent-1"), wrong = await b.gate.deliver(theirs.id, b.gate.sealed(await b.gate.open(id)));
  assert.deepEqual([wrong.status, wrong.json.code, b.open("agent-1").state, b.half.filled.length], [410, "NONCE", "waiting", 0], "the opening of another request");
  withdrawFromRuns(b.chat.id, "agent-1");
  // Two approvals at once: one is filled in.
  let go;
  b.half.outcome = () => new Promise((r) => { go = () => r({ status: "signed_in", domains: [] }); });
  const [x, y] = [await b.gate.open(id), await b.gate.open(id)];
  const both = await Promise.all([b.gate.deliver(id, b.gate.sealed(x)), b.gate.deliver(id, b.gate.sealed(y))]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409], "the second comes too late");
  assert.equal((await b.gate.open(id)).status, 409, "no opening while the form is being filled in");
  assert.deepEqual([b.half.filled.length, openingCount(), await b.gate.waiting()], [1, 0, []]);
  go();
  await b.over(id);
}));

test("(3) the code after the password and a page that asks again elsewhere: a new request, the same card", () => bench(async (b) => {
  const page = (over = {}) => form({ browser: `${b.chat.id}|`, ...over });
  const call = b.ask();
  const first = await b.waitForTruthy(() => b.open(), "request");
  b.half.outcome = () => ({ status: "code_needed", domains: ["example.com"] });
  b.half.seen = () => page({ fields: ["code"], url: `${SHOP}/code` });
  await b.gate.ask("POST", `/${first.id}/open`, { nonce: "AAAA" }); // measures nothing: refused
  b.half.seen = () => page();
  const o = await b.gate.open(first.id);
  b.half.seen = () => page({ fields: ["code"], url: `${SHOP}/code` });
  await b.gate.deliver(first.id, b.gate.sealed(o));
  const second = await b.waitForTruthy(() => (b.open()?.id !== first.id ? b.open() : null), "second request");
  assert.deepEqual([second.signIn, second.purpose, second.fields, second.beganAt], [first.signIn, "code", ["code"], first.beganAt]);
  await b.waitForTruthy(() => b.announced().includes(second.id), "announced");
  const order = b.global.filter((e) => /^login-/.test(e.type)).map((e) => `${e.type} ${e.id === first.id ? 1 : 2}`);
  assert.deepEqual(order, ["login-request 1", "login-outcome 1", "login-request 2"], "the gateway books the outcome before it is asked again");
  assert.equal((await b.gate.open(first.id)).status, 410, "a request is answered once");
  assert.deepEqual((await b.gate.outcomes(first.id)).map((x) => x.status), ["code_needed"]);
  const code = await b.gate.open(second.id);
  assert.deepEqual([code.json.purpose, code.json.fields], ["code", ["code"]]);
  assert.ok(openedRequest(second.id, code.json));
  b.half.outcome = () => ({ status: "other_site", domains: [] });
  b.half.seen = () => page({ origin: "https://accounts.example.com", topOrigin: "https://accounts.example.com", url: "https://accounts.example.com/" });
  await b.gate.deliver(second.id, b.gate.sealed(code, { code: "287082" }));
  const third = await b.waitForTruthy(() => (b.open()?.id !== second.id ? b.open() : null), "third request");
  assert.deepEqual([third.signIn, third.origin, third.purpose], [first.signIn, "https://accounts.example.com", "login"]);
  b.half.outcome = () => ({ status: "signed_in", domains: [] });
  await b.gate.approve(third.id);
  assert.equal((await call).status, "signed_in", "one call for all of it");
  assert.deepEqual([...new Set(b.cards().map((c) => c.id))], [first.signIn], "one card");
  assert.deepEqual(b.cards().map((c) => c.state), ["waiting", "signing_in", "needs_code", "signing_in", "waiting", "signing_in", "result"]);
}, { grace: NEVER }));

test("(3b) all three fields on one page: name and password first, then the code alone, at every opening", () => bench(async (b) => {
  b.half.seen = () => form({ browser: `${b.chat.id}|`, fields: ["username", "password", "code"] });
  b.half.outcome = (r) => ({ status: r.purpose === "code" ? "signed_in" : "code_needed", domains: [] });
  const call = b.ask();
  const first = await b.waitForTruthy(() => b.open(), "request");
  const o = await b.gate.open(first.id);
  assert.deepEqual([o.json.purpose, o.json.fields], ["login", ["username", "password"]]);
  await b.gate.deliver(first.id, b.gate.sealed(o));
  const second = await b.waitForTruthy(() => (b.open()?.id !== first.id ? b.open() : null), "second request");
  const code = await b.gate.open(second.id);
  assert.deepEqual([second.purpose, code.json.purpose, code.json.fields], ["code", "code", ["code"]], "the password would be asked for again and again");
  await b.gate.deliver(second.id, b.gate.sealed(code, { code: "287082" }));
  assert.equal((await call).status, "signed_in");
}, { grace: NEVER }));

test("(4) a wrong password: the caller hears that a person has to answer, the request waits on and takes another value", () => bench(async (b) => {
  const call = b.ask();
  const { id } = await b.waitForTruthy(() => b.open(), "request");
  b.half.outcome = () => ({ status: "rejected", domains: [] });
  await b.gate.approve(id);
  assert.equal((await call).status, "waiting");
  assert.deepEqual([store.loginRequest(id).state, store.loginRequest(id).status, b.cards().at(-1).open, b.cards().at(-1).actions.length], ["waiting", "rejected", true, 3]);
  assert.equal(b.notices().length, 1, "now a person is needed, at once");
  b.half.outcome = () => ({ status: "signed_in", domains: ["Example", "no spaces here", "example.com", "example.com", 5] });
  await b.gate.approve(id);
  await b.over(id);
  assert.deepEqual((await b.gate.outcomes(id)).map((x) => [x.status, x.domains]), [["rejected", []], ["signed_in", ["example.com"]]]);
}, { grace: NEVER }));

test("(4b) sent, and nobody can tell what came of it: the agent looks for itself, and is not sent round in a circle", () => bench(async (b) => {
  const call = b.ask();
  const { id } = await b.waitForTruthy(() => b.open(), "request");
  b.half.outcome = () => ({ status: "unknown", domains: [] });
  await b.gate.approve(id);
  const heard = await call;
  assert.equal(heard.status, "waiting", "a person is asked as well");
  assert.match(heard.note, /Look at the page once: if you are signed in, go on/);
  assert.match(heard.note, /Do not ask for this website again by yourself/);
  // If it does so all the same: the request that is there, the same words, and nobody is called again.
  const calls = b.notices().length;
  assert.deepEqual(await b.ask(), heard);
  assert.deepEqual([b.open().id, b.notices().length, (await b.gate.outcomes(id)).length], [id, calls, 1]);
  // The form is gone, because it did work: the person says so, and that ends it.
  b.half.seen = () => ({ code: "no_form" });
  assert.equal((await b.gate.open(id)).status, 409);
  assert.ok(b.cards().at(-1).actions.includes("done"));
  assert.equal(loginDone(b.chat.id, b.cards().at(-1).id).status, 200);
  assert.equal(b.open(), null);
  assert.equal(JSON.parse(wakeText(store.loginRequest(id)).split("\n")[1]).status, "taken_over");
  assert.deepEqual(b.half.ended, [[`${b.chat.id}|`, SHOP, true, true]], "the browser hears that somebody is signed in, before it is let go");
  // Refused: nobody is. And of a sign-in that succeeded it knows by itself.
  b.half.seen = () => form({ browser: "b2", origin: "https://accounts.example.net", topOrigin: "https://accounts.example.net" });
  void b.ask();
  await b.gate.decline((await b.waitForTruthy(() => b.open(), "the next one")).id);
  b.half.seen = () => form({ browser: "b3" });
  b.half.outcome = () => ({ status: "signed_in", domains: [] });
  void b.ask();
  const last = (await b.waitForTruthy(() => b.open(), "the last one")).id;
  await b.gate.approve(last);
  await b.over(last);
  assert.deepEqual(b.half.ended.slice(1), [[`${b.chat.id}|`, "https://accounts.example.net", false, true]]);
}, { grace: NEVER }));

test("(4d) a browser that waits for the code, locked: the way by hand starts anew, and Done throws nothing away", () => bench(async (b) => {
  const page = (over = {}) => form({ browser: `${b.chat.id}|`, ...over });
  const kept = new Set(), given = [], at = () => b.cards().at(-1);
  b.half.kept = (browser) => kept.has(browser);
  b.half.giveUp = async (browser) => { given.push(browser); kept.delete(browser); };
  b.half.seen = (t) => page(kept.has(`${t.chatId}|`) ? { fields: ["code"] } : {});
  b.half.outcome = (r) => { kept.add(`${b.chat.id}|`); return { status: r.purpose === "code" ? "signed_in" : "code_needed", domains: [] }; };
  const post = async (what, id = at().id) => { const r = await fetch(`${b.base}/api/chats/${b.chat.id}/logins/${id}/${what}`, { method: "POST", headers: { connection: "close" } }); return { status: r.status, body: await r.json() }; };
  const call = b.ask();
  const first = await b.waitForTruthy(() => b.open(), "request");
  assert.deepEqual(at().actions, ["confirm", "decline", "done"]);
  await b.gate.approve(first.id);
  await b.waitForTruthy(() => at().state === "needs_code", "asked for the code");
  assert.deepEqual(at().actions, ["confirm", "decline", "anew"], "nobody can sign in by hand in a locked browser");
  // An app that still shows "Done": the sign-in goes on, and it gets the card as it is.
  const done = await post("done");
  assert.deepEqual([done.status, done.body.card.actions, b.open()?.state, given], [409, ["confirm", "decline", "anew"], "waiting", []]);
  // By hand all the same: what waits there is given up, and the card asks for what the page asks for now.
  const anew = await post("anew");
  assert.deepEqual([anew.status, given], [200, [`${b.chat.id}|`]]);
  assert.deepEqual([anew.body.card, anew.body.card.state, anew.body.card.fields, anew.body.card.actions], [at(), "waiting", ["username", "password"], ["confirm", "decline", "done"]]);
  assert.equal((await post("done")).status, 200);
  assert.equal((await call).status, "taken_over");
  await b.waitForTruthy(() => b.half.ended.length === 1, "the browser has heard of the end");
  assert.deepEqual((await b.gate.outcomes(first.id)).map((o) => o.status), ["code_needed"], "the password has signed nobody in: what the person did was a sign-in of their own");
  assert.deepEqual([(await post("anew")).status, (await post("anew", "0".repeat(32))).status], [409, 404], "over, and never there");
  // Not locked, the person goes on where the password has led. The browser hears that it has succeeded; where that was nobody saw, so the login learns nothing by it.
  b.half.seen = (t) => page({ browser: "b2", ...(t.reopen === false && b.half.filled.length > 1 ? { fields: ["code"] } : {}) });
  b.half.outcome = () => ({ status: "code_needed", domains: [] });
  const again = b.ask(), second = await b.waitForTruthy(() => b.open(), "the next request");
  await b.gate.approve(second.id);
  await b.waitForTruthy(() => at().state === "needs_code", "asked for the code again");
  assert.equal((await post("done")).status, 200);
  assert.equal((await again).status, "taken_over");
  await b.waitForTruthy(() => b.half.ended.length === 2, "the browser has heard of the end");
  assert.deepEqual((await b.gate.outcomes(second.id)).map((o) => [o.status, o.domains]), [["code_needed", []]]);
}, { grace: NEVER }));

test("(4c) what belongs to a status reaches the card and the agent, and nothing else does", () => bench(async (b) => {
  const call = b.ask();
  const { id } = await b.waitForTruthy(() => b.open(), "request");
  b.half.outcome = () => ({ status: "too_long", domains: [], detail: "20" });
  await b.gate.approve(id);
  assert.match((await call).note, /takes \(20 characters\)/);
  assert.deepEqual([b.cards().at(-1).status, b.cards().at(-1).detail], ["too_long", "20"]);
  // The gateway hears it with the outcome, under the contract's name; where there is nothing to say the field is not there.
  const heard = async () => { const o = (await b.gate.outcomes(id)).at(-1); assert.deepEqual(Object.keys(o).filter((k) => !OUTCOME_FIELDS.includes(k) && !OUTCOME_MORE.includes(k)), []); return [o.status, "detail" in o ? o.detail : null]; };
  assert.deepEqual(await heard(), ["too_long", "20"]);
  for (const [out, status, detail, note] of [
    [{ status: "second_step", detail: undefined }, "second_step", null, /second step/], [{ status: "certificate_warning", detail: "bad.example.org:8443" }, "certificate_warning", "bad.example.org:8443", /bad\.example\.org:8443/],
    [{ status: "certificate_warning", detail: `x ${SECRET} <b>` }, "certificate_warning", null, /for a host\./], [{ status: "rejected" }, "rejected", null, /End your turn now/],
  ]) {
    b.half.outcome = () => ({ domains: [], ...out });
    await b.gate.approve(id);
    await b.status(id, status);
    const card = await b.waitForTruthy(() => { const c = b.cards().at(-1); return c.state === "result" && c.status === status ? c : null; }, status);
    assert.equal(card.detail, detail, status);
    assert.deepEqual(await heard(), [status, detail]);
    assert.match(JSON.parse(wakeText(store.loginRequest(id)).split("\n")[1]).note, note, status);
  }
  // Known at the look already: the agent hears it, and nobody is asked.
  b.half.seen = () => ({ code: "certificate_warning", detail: "cdn.example.org" });
  const other = await b.ask({ agentId: "a9" });
  assert.deepEqual([other.status, b.open("a9")], ["certificate_warning", null]);
  assert.match(other.note, /cdn\.example\.org.*closed and opened again/);
  b.half.seen = () => ({ code: "timeout" });
  assert.match((await b.ask({ agentId: "a9" })).note, /a dialog may stand open/);
}, { grace: NEVER }));

test("(5) declined: not again for this website until a person has written, in the whole tree of the chat", () => bench(async (b) => {
  await b.ask();
  const { id } = b.open();
  assert.deepEqual([(await b.gate.decline(id)).status, (await b.gate.decline(id)).status], [200, 410]);
  assert.equal((await b.ask()).status, "declined");
  assert.equal((await b.ask({ agentId: "agent-1" })).status, "declined", "its subagent");
  b.half.seen = () => form({ origin: "https://login.shop.example.com", topOrigin: SHOP });
  assert.equal((await b.ask()).status, "declined", "a part of the same website");
  b.half.seen = () => form();
  const child = await b.chat2();
  store.updateChat(child.id, { parentChatId: b.chat.id });
  assert.equal((await b.ask({ chatId: child.id })).status, "declined", "its child chat");
  const stranger = await b.chat2();
  assert.equal((await b.ask({ chatId: stranger.id })).status, "waiting", "a chat that has nothing to do with it");
  await b.gate.decline(store.openLogins(stranger.id)[0].id);
  b.half.seen = () => form({ origin: "https://example.org", topOrigin: "https://example.org" });
  assert.equal((await b.ask({ agentId: "agent-2" })).status, "waiting", "another website");
  withdrawFromRuns(b.chat.id);
  b.half.seen = () => form();
  store.addMessage(b.chat.id, "user", "<task-notification>\n<task-id>x</task-id>\n</task-notification>", Date.now());
  assert.equal((await b.ask()).status, "declined", "a notice of the server is no person");
  store.addMessage(b.chat.id, "user", "the nightly run", Date.now(), null, "schedule");
  store.rowUnattended(store.addMessage(b.chat.id, "user", "/start of a workflow"));
  assert.equal((await b.ask()).status, "declined", "nor is a scheduled run or the start command of a workflow");
  const copy = await b.chat2();
  store.addMessage(copy.id, "user", "written before the decline", Date.now() - 60_000); // what a fork copies: new row, old time
  store.updateChat(copy.id, { parentChatId: b.chat.id });
  assert.equal((await b.ask()).status, "declined", "the copy of a history says nothing new");
  store.addMessage(b.chat.id, "user", "try the shop once more", Date.now());
  assert.equal((await b.ask()).status, "waiting");
}));

const at = (origin, topOrigin = origin) => form({ origin, topOrigin, url: `${origin}/` });
/** The same, in a browser of each agent's own. */
const page = (...origins) => (t) => ({ ...at(...origins), browser: `${t.chatId}|${t.agentId}` });
test("(5e) what the person says on the board counts like a message: an answer, a mention, a task", () => bench(async (b) => {
  const child = await b.chat2(), kid = String(child.id), at = Date.now();
  store.updateChat(child.id, { parentChatId: b.chat.id });
  const wake = (target, reason, actor = "human", when = Date.now()) => store.addBoardWake({ rootId: b.chat.id, target, actor, logId: 1, entryId: 1, reason, at: when, held: 0 });
  for (const [reason, target] of [["answer", b.chat.id], ["mentioned", kid], ["assigned", b.chat.id]]) {
    assert.equal((await b.ask()).status, "waiting", `before: ${reason}`);
    assert.equal((await b.gate.decline(b.open().id)).status, 200);
    wake(b.chat.id, reason, kid); // another chat is no person
    wake(b.chat.id, "watched"); // nobody said anything
    wake(b.chat.id, reason, "human", at - 60_000); // before the decline
    wake((await b.chat2()).id, reason); // somebody else's work
    assert.equal((await b.ask()).status, "declined", reason);
    wake(target, reason);
  }
  assert.equal((await b.ask()).status, "waiting");
}));

test("(16) a chat is moved while its agent waits: the login is chosen for whose sign-ins its browser has", () => bench(async (b) => {
  const project = async (name) => (await makeProject(b.base, b.ws.id, path.join(fs.mkdtempSync(path.join(os.tmpdir(), "cbase-moved-")), name), name)).id, [p, q] = [await project("one"), await project("two")];
  const opened = async (id) => (await b.gate.open(id)).json.projectId, move = (projectId) => store.updateChat(b.chat.id, { projectId });
  // The browser half says it (vault-login-browser.test.js (1), (9)).
  for (const [has, moved] of [[p, q], ["", p], [p, null]]) {
    move(has || null);
    b.half.seen = () => form({ projectId: has || null });
    await b.ask();
    const { id } = b.open();
    move(moved);
    assert.equal(await opened(id), has || null);
    await b.gate.approve(id);
    await b.over(id);
    assert.equal(b.half.filled.at(-1).request.projectId, has, "and nothing else gets it");
  }
  // Its browser was closed meanwhile, and the one that came back is that of the other project.
  move(p);
  b.half.seen = () => form({ projectId: p });
  await b.ask();
  const back = b.open().id;
  move(q);
  b.half.seen = () => form({ projectId: q });
  assert.equal(await opened(back), q);
  withdrawFromRuns(b.chat.id);
  // An older half does not: then it is where the chat was when it asked.
  move(p);
  b.half.seen = () => form();
  await b.ask();
  const { id } = b.open();
  move(q);
  assert.equal(await opened(id), p);
}));

test("(5b) a decline holds for the whole website, across graph workflows, and wherever the page is measured", () => bench(async (b) => {
  const { chat } = b, child = await b.chat2(), below = await b.chat2(), other = await b.chat2();
  store.updateChat(below.id, { parentChatId: child.id });
  const start = store.createGraphStart({ id: crypto.randomUUID(), chatId: chat.id, workspaceId: b.ws.id, background: true, status: "running", workflowId: "w", workflowName: "W" });
  store.changeGraphStart(start.id, { childChatId: child.id });
  b.half.seen = page("https://login.example.net");
  await b.ask({ chatId: below.id });
  await b.gate.decline(store.openLogins(below.id)[0].id);
  b.half.seen = page("https://accounts.example.net");
  assert.deepEqual([(await b.ask()).status, (await b.ask({ chatId: child.id })).status], ["declined", "declined"], "said in the workflow it holds for the chat that started it");
  b.half.seen = page("https://shop.example.org", "https://www.example.net");
  assert.equal((await b.ask()).status, "declined", "the page around the form counts too");
  b.half.seen = page("https://example.com");
  assert.equal((await b.ask({ agentId: "agent-1" })).status, "waiting", "a stranger under the same ending");
  await b.gate.decline(b.open("agent-1").id);
  assert.equal((await b.ask({ chatId: below.id })).status, "declined", "and the other way round");
  assert.equal((await b.ask({ chatId: other.id })).status, "waiting", "a chat that has nothing to do with it");

  // Asked for on a harmless page, then back to the refused one: no key, nothing to approve, and the agent hears the no.
  b.half.seen = page("https://harmless.example.org");
  assert.equal((await b.ask()).status, "waiting");
  const moved = b.open("");
  b.half.seen = page("https://login.example.net");
  assert.deepEqual([(await b.gate.open(moved.id)).status, openingCount()], [410, 0]);
  assert.deepEqual([store.loginRequest(moved.id).ended, b.cards().at(-1).site, b.cards().at(-1).state], ["declined", "login.example.net", "declined"]);
  // A form that leads on to it.
  b.half.seen = page("https://harmless.example.org");
  await b.ask();
  const leads = b.open("");
  b.half.outcome = () => { b.half.seen = page("https://login.example.net"); return { status: "other_site", domains: [] }; };
  await b.gate.approve(leads.id);
  await b.over(leads.id);
  assert.deepEqual([store.loginRequest(leads.id).ended, b.open("")], ["declined", null], "no new request for it");
}));

test("(5d) a decline: every spelling of this machine, said while a form is being filled in, and in the copy of a chat", () => bench(async (b) => {
  b.half.seen = page("http://localhost:3000");
  await b.ask();
  await b.gate.decline(b.open().id);
  for (const origin of ["http://127.0.0.1:3000", "http://[::1]:3000", "http://a1.localhost:3000"]) {
    b.half.seen = page(origin);
    assert.equal((await b.ask()).status, "declined", origin);
  }
  b.half.seen = page("http://localhost:4000");
  assert.equal((await b.ask()).status, "waiting", "another port is another program");
  withdrawFromRuns(b.chat.id);

  // The no comes at the card of another agent, while the first value is on its way; that value does not work.
  let go;
  b.half.seen = page("https://git.example.org");
  b.half.outcome = () => new Promise((resolve) => { go = () => resolve({ status: "rejected", domains: [] }); });
  await b.ask({ agentId: "a1" });
  await b.ask({ agentId: "a2" });
  const [one, two] = [b.open("a1"), b.open("a2")];
  await b.gate.approve(one.id);
  await b.waitForTruthy(() => go, "filling");
  await b.gate.decline(two.id);
  assert.equal(store.loginRequest(one.id).state, "filling", "approved on its own");
  const called = b.notices().length;
  go();
  await b.over(one.id);
  assert.deepEqual([store.loginRequest(one.id).ended, b.notices().length], ["declined", called], "nobody is asked for it again");

  // A copy of the chat has new rows; what they are goes along.
  store.addMessage(b.chat.id, "user", "the nightly run", Date.now(), null, "schedule");
  store.rowUnattended(store.addMessage(b.chat.id, "user", "/start of a workflow"));
  store.addMessage(b.chat.id, "user", "a wakeup of the server", Date.now(), null, "wakeup");
  store.rowTyped(store.addMessage(b.chat.id, "user", "typed before the no"), two.createdAt - 1);
  assert.equal((await b.ask({ agentId: "a3" })).status, "declined");
  const copy = forkChat(store.getChat(b.chat.id), { child: { title: "Copy", parentChatId: b.chat.id } });
  assert.equal(store.messagesOf(copy.id, ["user"]).length, 4);
  for (const chatId of [b.chat.id, copy.id]) assert.equal((await b.ask({ chatId, agentId: "a3" })).status, "declined");
  store.addMessage(copy.id, "user", "try it again", Date.now());
  assert.equal((await b.ask({ agentId: "a3" })).status, "waiting");
}));

test("(5c) one no is enough: it ends what else waits for the website in the circle, and more than five do not wait", () => bench(async (b) => {
  const other = await b.chat2();
  for (const agentId of ["a1", "a2", "a3"]) assert.equal((await b.ask({ agentId })).status, "waiting");
  b.half.seen = (t) => ({ ...at("https://git.example.org"), browser: t.agentId });
  for (const agentId of ["a4", "a5"]) assert.equal((await b.ask({ agentId })).status, "waiting");
  assert.equal((await b.ask({ agentId: "a6" })).status, "too_many");
  assert.equal((await b.ask({ agentId: "a5" })).status, "waiting", "who waits already is no sixth");
  assert.equal((await b.ask({ chatId: other.id })).status, "waiting", "another chat has its own");
  await b.gate.decline(b.open("a2").id);
  assert.deepEqual(store.openLogins(b.chat.id).map((l) => l.agentId), ["a4", "a5"]);
  assert.equal((await b.ask({ agentId: "a6" })).status, "waiting", "there is room again");
}));

test("(6) one open request per agent and one per browser", () => bench(async (b) => {
  const [x, y] = await Promise.all([b.ask(), b.ask()]);
  assert.deepEqual([x.status, y.status, store.openLogins(b.chat.id).length], ["waiting", "waiting", 1], "asked twice at once");
  const { id } = b.open();
  await b.ask({}, { reason: "something else" });
  assert.deepEqual([b.open().id, b.open().reason], [id, "to read the invoice"], "a second call returns the open one");
  assert.equal((await b.ask({ agentId: "agent-1" })).status, "waiting", "another agent with a browser of its own");
  b.half.seen = () => form({ browser: `${b.chat.id}|` });
  assert.equal((await b.ask({ agentId: "agent-2" })).status, "browser_busy");
  for (const code of ["browser_missing", "after_a_step", "no_form", "ambiguous", "foreign_frame", "unsupported", "something"]) {
    b.half.seen = () => ({ code });
    assert.equal((await b.ask({ agentId: "agent-3" })).status, code === "something" ? "unsupported" : code);
  }
  for (const [seen, told] of [[{ code: "no_form" }, false], [{ code: "no_form", covered: true }, true], [{ code: "unsupported", covered: true }, false]]) {
    b.half.seen = () => seen;
    const { status, note } = await b.ask({ agentId: "agent-3" });
    assert.deepEqual([status, /lies over it.*Close that first/.test(note)], [seen.code, told], "a banner over the form is named, the status stays");
  }
  b.half.seen = () => { throw new Error("gone"); };
  assert.equal((await b.ask({ agentId: "agent-3" })).status, "unsupported");
  assert.equal(b.open("agent-3"), null);
  assert.equal(b.said.some((l) => /gone/.test(l)), false, "an error of the browser half is not quoted");
  await assert.rejects(b.ask({ agentId: "agent-3" }, { reason: "  \n" }), /reason/);
}));

test("(6b) asked for another website or purpose: the old request is taken back, the new one has its own words and is announced", () => bench(async (b) => {
  await b.ask({}, { reason: "to read the invoice in the shop" });
  const shop = b.open();
  b.half.seen = () => at("https://git.example.org");
  assert.deepEqual([(await b.ask({}, { reason: "to push the branch", account: "ada" })).site, store.loginRequest(shop.id).ended], ["git.example.org", "withdrawn"]);
  const git = b.open();
  await b.waitForTruthy(() => b.announced().includes(git.id), "announced");
  const o = await b.gate.open(git.id);
  assert.deepEqual([o.json.origin, o.json.reason, git.account, store.openLogins(b.chat.id).length], ["https://git.example.org", "to push the branch", "ada", 1]);
  b.half.seen = () => ({ ...at("https://git.example.org"), fields: ["code"] });
  await b.ask({}, { reason: "the code for the branch" });
  assert.deepEqual([b.open().purpose, b.open().reason, store.loginRequest(git.id).ended], ["code", "the code for the branch", "withdrawn"], "another purpose");
  b.half.seen = () => ({ code: "no_form" });
  assert.equal((await b.ask()).status, "no_form", "what is wrong with the page is said, not hidden behind the old request");

  // While a form is being filled in the call waits for that one, whatever the page looks like.
  let go;
  b.half.seen = () => ({ ...at("https://git.example.org"), fields: ["code"] });
  b.half.outcome = () => new Promise((r) => { go = () => r({ status: "signed_in", domains: [] }); });
  const last = b.open();
  await b.gate.approve(last.id, { code: "123456" });
  await b.waitForTruthy(() => go, "filling");
  const measured = b.half.measured.length;
  const call = b.ask({}, { reason: "something else" });
  await new Promise((r) => setImmediate(r));
  go();
  assert.deepEqual([(await call).status, b.half.measured.length], ["signed_in", measured]);
}));

test("(7) every opening measures the page anew", () => bench(async (b) => {
  await b.ask();
  const { id } = b.open();
  b.half.seen = () => form({ origin: "https://login.example.com", topOrigin: SHOP, fields: ["password", "code"] });
  const o = await b.gate.open(id);
  assert.deepEqual([o.json.origin, o.json.topOrigin, o.json.fields, b.cards().at(-1).origin], ["https://login.example.com", SHOP, ["password"], "https://login.example.com"], "a code beside a password comes later");
  assert.equal(b.half.measured.at(-1).reopen, true, "a person is there: a closed browser may be opened again");
  assert.equal(b.half.measured[0].reopen, false);
  // A field for a password the website does not know yet is nothing an agent's sign-in is about: never asked for beside the others, and no form by itself.
  b.half.seen = () => form({ fields: ["username", "password", "new-password"] });
  assert.deepEqual((await b.gate.open(id)).json.fields, ["username", "password"]);
  b.half.seen = () => form({ fields: ["new-password"] });
  assert.deepEqual((await b.gate.open(id)).json, { error: "NO_FORM", code: "NO_FORM", status: "no_form" });
  b.half.seen = () => ({ code: "browser_missing" });
  // The refusal says what the card says, and only that; as soon as there is a form again, neither says it any more.
  for (const [seen, more] of [[{ code: "browser_missing" }, { status: "no_form" }], [{ code: "after_a_step" }, { status: "no_form" }], ...PAGE_STATUSES.map((code) => [{ code }, { status: code }]), [{ code: "captcha" }, { status: "no_form" }],
    [{ code: "certificate_warning", detail: "a.example.org" }, { status: "certificate_warning", detail: "a.example.org" }], [{ code: "certificate_warning", detail: "b.example.org" }, { status: "certificate_warning", detail: "b.example.org" }],
    [{ code: "certificate_warning", detail: `<b>${SECRET}` }, { status: "certificate_warning" }]]) {
    b.half.seen = () => seen;
    const r = await b.gate.open(id);
    assert.deepEqual([r.status, r.json], [409, { error: "NO_FORM", code: "NO_FORM", ...more }]);
    assert.deepEqual([b.open().state, b.cards().at(-1).open, b.cards().at(-1).status, b.cards().at(-1).detail], ["waiting", true, more.status, more.detail ?? null]);
  }
  b.half.seen = () => form();
  assert.equal((await b.gate.open(id)).status, 200);
  assert.deepEqual([b.cards().at(-1).state, b.cards().at(-1).status, b.cards().at(-1).detail], ["waiting", null, null], "the card goes on about a page that is no longer there");
  for (let i = 0; i < 20; i++) await b.gate.open(id);
  assert.equal(openingCount(), 10, "keys do not pile up");
  // The agent went on to another website: what it wrote for the person was not about that one. It is told, and asks anew if it has to.
  b.half.seen = () => at("https://git.example.org");
  assert.equal((await b.gate.open(id)).status, 410);
  const over = store.loginRequest(id);
  assert.deepEqual([over.ended, over.origin, JSON.parse(wakeText({ ...over, wake: "due" }).split("\n")[1]).status, over.wake === ""], ["withdrawn", SHOP, "page_changed", false]);
}));

test("(7b) what a look at the page said is over with the next good one: the agent that did what it was told hears that a person is asked", () => bench(async (b) => {
  for (const [i, status] of PAGE_STATUSES.entries()) {
    const agent = { agentId: `agent-${i}` }, call = b.ask(agent);
    const first = await b.waitForTruthy(() => b.open(agent.agentId), "request");
    // Given once, and the browser was not fit for it.
    b.half.outcome = () => ({ status, domains: [], ...(status === "certificate_warning" ? { detail: "bad.example.org" } : {}) });
    await b.gate.approve(first.id);
    assert.equal((await call).status, "waiting", status);
    // Asked again: the same sign-in, a request of its own, because the gateway answers none twice without asking.
    const again = b.ask(agent), next = await b.waitForTruthy(() => (b.open(agent.agentId).id !== first.id ? b.open(agent.agentId) : null), `${status}: a new request`);
    await b.waitForTruthy(() => b.announced().includes(next.id), "announced");
    assert.deepEqual([next.signIn, next.status, next.detail], [first.signIn, null, ""], status);
    b.half.outcome = () => ({ status: "signed_in", domains: [] });
    await b.gate.approve(next.id);
    assert.equal((await again).status, "signed_in", status);
    // Found by an opening, before anything was given: the same request is announced once more.
    // Another agent: a sign-in that ended in this very millisecond would be the answer to the next question.
    const second = { agentId: `other-${i}` }, open = b.ask(second), waits = await b.waitForTruthy(() => b.open(second.agentId), "request"), seen = b.half.seen;
    b.half.seen = () => ({ code: status });
    await b.gate.open(waits.id);
    assert.equal(b.open(second.agentId).status, status);
    b.half.seen = seen;
    const later = b.ask(second);
    await b.waitForTruthy(() => b.announced().filter((x) => x === waits.id).length === 2, "announced again");
    assert.deepEqual([b.open(second.agentId).id, b.open(second.agentId).status], [waits.id, null]);
    await b.gate.approve(waits.id);
    assert.deepEqual([(await open).status, (await later).status], ["waiting", "signed_in"], "the first call heard that a person has to look");
  }
  // Without anybody who answers: the ordinary words, not those about the warning.
  process.env.CBASE_LOGIN_GRACE_MS = "0";
  b.half.outcome = () => ({ status: "certificate_warning", domains: [], detail: "bad.example.org" });
  await b.ask();
  await b.gate.approve(b.open("").id);
  await b.status(b.open("").id, "certificate_warning");
  const heard = await b.ask();
  assert.match(heard.note, /End your turn now/);
  assert.doesNotMatch(heard.note, /bad\.example\.org/);
}, { grace: NEVER }));

test("(7c) a refused code says nothing about the password that is asked for now, and the other way round", () => bench(async (b) => {
  await b.ask();
  const { id } = b.open(), page = (...fields) => () => form({ browser: `${b.chat.id}|`, fields });
  for (const [refused, fields, then] of [["login", ["username", "password"], ["code"]], ["code", ["code"], ["username", "password"]]]) {
    b.half.seen = page(...fields);
    b.half.outcome = () => ({ status: "rejected", domains: [] });
    await b.gate.approve(id, refused === "code" ? { code: "123456" } : undefined);
    await b.status(id, "rejected");
    await b.gate.open(id);
    assert.deepEqual([b.open().purpose, b.open().status], [refused, "rejected"], "the same is asked for: it was refused");
    b.half.seen = page(...then);
    await b.gate.open(id);
    assert.deepEqual([b.cards().at(-1).state, b.cards().at(-1).status, b.cards().at(-1).fields], ["waiting", null, then]);
  }
}));

test("(7d) another website is only named where its form was found", () => bench(async (b) => {
  await b.ask();
  const first = b.open();
  b.half.outcome = () => { b.half.seen = () => ({ code: "after_a_step" }); return { status: "other_site", domains: [] }; };
  await b.gate.approve(first.id);
  await b.status(first.id, "unknown");
  assert.deepEqual([b.open().id, b.cards().at(-1).origin, b.cards().at(-1).status, (await b.gate.outcomes(first.id)).map((x) => x.status)], [first.id, SHOP, "unknown", ["unknown"]]);
  const there = "https://sso.example.org";
  b.half.seen = () => form();
  b.half.outcome = () => { b.half.seen = () => form({ origin: there, topOrigin: there }); return { status: "other_site", domains: [] }; };
  await b.gate.approve(first.id);
  const next = await b.waitForTruthy(() => (b.open().id !== first.id ? b.open() : null), "asked anew");
  assert.deepEqual([next.origin, next.status, b.cards().at(-1).state, (await b.gate.outcomes(first.id)).at(-1).status], [there, "other_site", "waiting", "other_site"]);
  // Another field there: it is still the website the person did not choose.
  b.half.seen = () => form({ origin: there, topOrigin: there, fields: ["code"] });
  await b.gate.open(next.id);
  assert.equal(b.cards().at(-1).status, "other_site");
}));

test("(7e) what is filled in: a name may be missing, nothing else; a code has no white space", () => bench(async (b) => {
  await b.ask();
  const { id } = b.open();
  b.half.outcome = () => ({ status: "name_missing", domains: [] });
  const given = async (fields, value) => { b.half.seen = () => form({ fields }); const r = await b.gate.approve(id, value); if (r.status !== 200) return r.json.code; await b.status(id, "name_missing"); return b.half.filled.at(-1).value; };
  assert.deepEqual(await given(["username", "password"], { password: SECRET }), { password: SECRET });
  assert.match((await b.ask()).note, /asks for a user name, and the login .* has none/);
  assert.deepEqual(await given(["username"], {}), {});
  for (const [fields, value] of [[["username", "password"], { username: "ada" }], [["username", "password"], {}], [["password"], {}], [["code"], {}], [["username"], { username: "" }], [["code"], { code: " \u00a0" }]]) assert.equal(await given(fields, value), "SEALED", JSON.stringify([fields, value]));
  for (const code of ["287082", "287 082", " 28\u00a070\t82\n"]) assert.deepEqual(await given(["code"], { code }), { code: "287082" });
}));

test("(7f) used without asking: a notice in cbase's own list, with website and chat, and not pushed", () => bench(async (b) => {
  await b.ask();
  const used = () => getMonitorEvents().filter((e) => /without asking|ohne R\u00fcckfrage/.test(e.title));
  const give = async (standing, value) => { const o = await b.gate.open(b.open().id); await b.gate.deliver(b.open().id, { ...b.gate.sealed(o, value), ...(standing === undefined ? {} : { standing }) }); await b.status(b.open().id, "unknown"); };
  b.half.outcome = () => ({ status: "unknown", domains: [] });
  store.setSetting("push.info", "1"); // whoever wants notices on the phone has heard of this one from the gateway
  for (const standing of [undefined, false, "true", 1]) await give(standing);
  assert.deepEqual(used(), [], "a person gave it");
  await give(true);
  b.half.seen = () => form({ fields: ["code"] });
  await give(true, { code: "287082" });
  assert.deepEqual(used().map((e) => [e.title, e.body, e.chatId, e.push, e.kind]), [[T`Login used without asking: ${"Agent-E2E"}`, "shop.example.com", b.chat.id, false, "info"], [T`One-time code used without asking: ${"Agent-E2E"}`, "shop.example.com", b.chat.id, false, "info"]]);
  assert.ok(used().every((e) => notificationForEvent({ type: "notice", notice: e }) === null && !/\bada\b/.test(JSON.stringify(e)))); // the word: an id of hex digits may have the three letters in it
}));

test("(8) the notice: only when a person is needed, once, with the website and the title, gone with the request", () => bench(async (b) => {
  const call = b.ask({}, { reason: "secret plans", account: "ada" });
  const { id } = await b.waitForTruthy(() => b.open(), "request");
  assert.equal(b.notices().length, 0, "a standing permission may still answer");
  noticesNow(); noticesNow();
  const [n, ...more] = b.notices();
  assert.deepEqual([more.length, n.body, n.chatTitle, n.requestId, n.chatId], [0, "shop.example.com", "Agent-E2E", id, b.chat.id]);
  assert.doesNotMatch(JSON.stringify(n), /secret plans|"ada"/);
  b.half.outcome = () => ({ status: "rejected", domains: [] });
  await b.gate.approve(id);
  await call;
  assert.deepEqual(b.notices().map((x) => Boolean(x.resolved)), [true, false], "what was approved did not work: the person thinks it is done, so they are called again");
  noticesNow();
  assert.equal(b.notices().length, 2, "once for each value");
  resumeLogins(() => true);
  noticesNow();
  assert.equal(b.notices().length, 2, "a restart calls nobody again");
  await b.gate.decline(id);
  assert.ok(b.notices().every((x) => x.resolved));
}, { grace: NEVER }));

test("(8b) taken back and asked again: the phone does not ring each time, but it does ring in the end", () => bench(async (b) => {
  for (let i = 0; i < 6; i++) {
    void b.ask({ agentId: `a${i}` });
    await b.waitForTruthy(() => b.open(`a${i}`), "request");
    noticesNow();
    if (i < 5) withdrawFromRuns(b.chat.id, `a${i}`);
  }
  assert.equal(b.notices().length, 1);
  noticesNow();
  assert.equal(b.notices().length, 1, "its call still waits for its time");
  const last = b.open("a5");
  b.half.outcome = () => ({ status: "code_needed", domains: [] });
  await b.gate.approve(last.id);
  await b.waitForTruthy(() => b.open("a5")?.purpose === "code", "the code is asked for");
  noticesNow();
  assert.equal(b.notices().length, 2, "a code does not wait ten minutes: whoever gave the password is at it");
  withdrawFromRuns(b.chat.id, "a5");
  void b.ask({ agentId: "a6" });
  await b.waitForTruthy(() => b.open("a6"), "request");
  noticesNow();
  const late = b.open("a6");
  b.half.seen = () => at("https://git.example.org");
  void b.ask({ agentId: "g" });
  await b.waitForTruthy(() => b.open("g"), "request");
  noticesNow();
  assert.equal(b.notices().length, 3, "another website is another matter");
  const { db } = await import("../electron/server/store/db.js");
  db.prepare("UPDATE login_requests SET noticed_at = noticed_at - ? WHERE ended = 'withdrawn' AND noticed_at > 0").run(CALL_AGAIN_MS);
  noticesNow();
  assert.deepEqual([b.notices().length, store.loginRequest(late.id).noticedAt > 0], [4, true], "ten minutes later the person is called for the one that waits");
}, { grace: NEVER }));

test("(9) stopped while filling, a fill that throws or never returns", () => bench(async (b) => {
  await b.ask();
  const one = b.open();
  let signal, go;
  b.half.outcome = (r) => new Promise((res) => { signal = r.signal; go = () => res({ status: "signed_in", domains: [] }); });
  await b.gate.approve(one.id);
  await b.waitForTruthy(() => signal, "filling");
  assert.equal(withdrawFromRuns(b.chat.id, ""), 1);
  assert.equal(signal.aborted, true, "the browser half is told");
  go();
  await b.waitForTruthy(async () => (await b.gate.outcomes(one.id)).length, "outcome");
  assert.deepEqual([store.loginRequest(one.id).ended, store.loginRequest(one.id).wake, b.cards().at(-1).state], ["withdrawn", "", "withdrawn"], "nobody is woken");
  assert.equal(store.changeLoginRequest(one.id, { state: "waiting", ended: null }), null, "what is over stays over, whoever comes second");
  assert.deepEqual((await b.gate.outcomes(one.id)).map((x) => x.status), ["signed_in"], "the outcome counts all the same");

  await b.ask();
  const two = b.open();
  b.half.outcome = (_r, v) => { throw new Error(`could not type ${v.password}`); };
  await b.gate.approve(two.id);
  await b.status(two.id, "unknown");
  process.env.CBASE_LOGIN_FILL_MS = "0";
  try {
    b.half.outcome = () => new Promise(() => {});
    await b.gate.approve(two.id);
    await b.waitForTruthy(async () => (await b.gate.outcomes(two.id)).length === 2, "given up");
  } finally { delete process.env.CBASE_LOGIN_FILL_MS; }
  assert.deepEqual((await b.gate.outcomes(two.id)).map((x) => x.status), ["unknown", "unknown"]);
  assert.equal(store.loginRequest(two.id).state, "waiting", "never repeated by itself, a person may");
}));

test("(10) a restart in every state", () => bench(async (b) => {
  await b.ask();
  const waits = b.open();
  await b.ask({ agentId: "agent-1" });
  const fills = b.open("agent-1");
  await b.ask({ agentId: "agent-gone" });
  const orphan = b.open("agent-gone");
  let go;
  b.half.outcome = () => new Promise((r) => { go = () => r({ status: "signed_in", domains: [] }); });
  const key = await b.gate.open(waits.id);
  await b.gate.approve(fills.id);
  endLogins();
  go();
  await new Promise((r) => setImmediate(r));
  assert.equal(store.loginRequest(fills.id).state, "filling", "what returns after the end writes nothing");
  b.half.held.clear(); // the browsers went with the process
  await b.restart({ withBackground: true, stopNothing: true });
  resumeLogins((row) => row.agentId !== "agent-gone");
  assert.deepEqual([store.loginRequest(waits.id).state, store.loginRequest(fills.id).state, store.loginRequest(fills.id).status, store.loginRequest(orphan.id).ended], ["waiting", "waiting", "unknown", "withdrawn"]);
  assert.deepEqual((await b.gate.outcomes(fills.id)).map((x) => x.status), ["unknown"]);
  assert.deepEqual(await b.gate.waiting(), [fills.id, waits.id], "the gateway asks for the list, the newest first");
  assert.equal((await b.gate.deliver(waits.id, b.gate.sealed(key))).status, 410, "the key went with the process");
  assert.equal((await b.gate.approve(waits.id)).status, 200);
  assert.equal(b.half.held.has(`${b.chat.id}|`), true, "a browser that was opened again is held again");
  // The gateway is quicker than the hook that brings agents back: this fill is one of the new server, not left over from the last one.
  assert.equal(store.loginRequest(waits.id).state, "filling");
  resumeLogins((row) => row.agentId !== "agent-gone");
  assert.deepEqual([store.loginRequest(waits.id).state, (await b.gate.outcomes(waits.id)).length], ["filling", 0]);
  go();
  await b.over(waits.id);
  assert.deepEqual((await b.gate.outcomes(waits.id)).map((x) => x.status), ["signed_in"]);
}));

test("(11) the switch: no browser half or no gateway in front, no tool and no request", () => bench(async (b) => {
  const route = async () => (await fetch(`${b.base}/api/chats/${b.chat.id}/login`, { method: "POST", headers: { "content-type": "application/json", connection: "close" }, body: JSON.stringify({ reason: "x" }) })).status;
  const marker = (options = {}) => {
    const file = path.join(b.root, "marker.json");
    writeMcpConfig(file, { workspaceId: b.ws.id, chatId: b.chat.id, ...options });
    return JSON.parse(fs.readFileSync(file, "utf8")).mcpServers.cbase.env.CBASE_LOGIN;
  };
  assert.deepEqual([marker(), marker({ agentDepth: 1, profileKey: "p" }), marker({ outerLoop: "a:b" }), marker({ toolset: "question" })], ["1", "1", undefined, undefined], "whose tool list has it");
  assert.deepEqual([loginOffered(), await route()], [true, 409], "offered, but nobody is working");
  setLoginBrowser(null);
  assert.equal(marker(), undefined, "no agent is offered the tool");
  assert.deepEqual([loginOffered(), await route(), (await b.ask()).status], [false, 404, "unsupported"]);
  setLoginBrowser(b.half);
  delete process.env.CBASE_CONTAINER;
  assert.deepEqual([loginOffered(), await route(), marker()], [false, 404, undefined]);
  process.env.CBASE_CONTAINER = "1";
  assert.throws(() => setLoginBrowser({ measure() {} }), /fill/);
  assert.equal(loginOffered(), true);
}));

test("(12) the value is nowhere, whatever fails with it in its error", () => bench(async (b) => {
  const call = b.ask({}, { account: "ada" });
  const { id } = await b.waitForTruthy(() => b.open(), "request");
  b.half.outcome = (_r, v) => { throw new Error(`refused: ${JSON.stringify(v)}`); };
  await b.gate.approve(id);
  const answers = [await call];
  // Measured again behind the filled form, which still shows what was typed.
  const seen = b.half.seen;
  b.half.outcome = (_r, v) => { b.half.seen = () => { throw new Error(`input value=${v.password}`); }; return { status: "unknown", domains: [] }; };
  await b.gate.approve(id);
  await b.waitForTruthy(async () => (await b.gate.outcomes(id)).length === 2, "outcome");
  answers.push((await b.gate.open(id)).json);
  b.half.seen = seen;
  b.half.outcome = () => ({ status: "signed_in", domains: [SECRET], value: SECRET, note: SECRET });
  const o = await b.gate.open(id), body = b.gate.sealed(o);
  await b.gate.deliver(id, body);
  await b.over(id);
  answers.push(await b.gate.outcomes(id), openCards(b.chat.id), b.notices(), b.cards(), b.events, b.global);
  assert.equal(b.half.filled.length, 3, "it did go through");
  assert.ok(b.said.some((l) => /measuring the page failed/.test(l)));
  const files = [];
  const walk = (dir) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) walk(p); else if (e.isFile()) files.push([p, fs.readFileSync(p, "latin1")]); } };
  walk(b.dataRoot);
  assert.ok(files.some(([p]) => /automater\.db/.test(p)));
  for (const [where, text] of [["answers", JSON.stringify(answers)], ["log", b.said.join("\n")], ...files]) {
    for (const [what, s] of [["value", SECRET], ["value", encodeURIComponent(SECRET)], ["address", "placeholder-in-url"], ["ciphertext", body.sealed.slice(3, 80)]]) assert.equal(text.includes(s), false, `${what} in ${where}`);
  }
}, { grace: NEVER }));

test("(13) clearing, archiving, copying and deleting a chat; the history of an old app", () => bench(async (b) => {
  const log = async (client, tail = "") => (await fetch(`${b.base}/api/chats/${b.chat.id}/log${tail}`, { headers: { connection: "close", ...(client ? { "x-cbase-client": client } : {}) } })).json();
  await b.ask();
  await b.ask({ agentId: "agent-1" });
  const [main, sub] = [b.open(""), b.open("agent-1")];
  assert.deepEqual((await json(`${b.base}/api/chats/${b.chat.id}/logins`)).cards.map((c) => c.id), [main.signIn, sub.signIn]);
  const fork = await json(`${b.base}/api/chats/${b.chat.id}/fork`, { method: "POST", body: "{}" });
  assert.equal(store.messagesOf(fork.id ?? fork.chat.id, ["login"]).length, 0, "nobody waits in the copy");

  for (const tail of ["", "/delta?since=0", "?window=1"]) {
    const rows = (r) => (Array.isArray(r) ? r : r.rows).filter((x) => /shop\.example\.com/.test(x.text));
    assert.deepEqual([...new Set(rows(await log("ios/0.15.0 (711); api=2", tail)).map((r) => r.role))], ["hint"], tail);
    assert.doesNotMatch(rows(await log("ios/0.15.0 (711); api=2", tail))[0].text, /^\{/);
    for (const client of ["ios/0.16.0 (800); api=3", null]) assert.deepEqual([...new Set(rows(await log(client, tail)).map((r) => r.role))], ["login"], `${client} ${tail}`);
  }
  store.addMessage(b.chat.id, "user", "never mind", Date.now());
  store.deleteMessagesFrom(b.chat.id, 0);
  store.deleteMessagesAfter(b.chat.id, 0);
  assert.equal(new Set(b.cards().map((c) => c.id)).size, 2, "what an interrupted turn wrote is cleared away, not the cards");
  assert.equal(b.open("").id, main.id, "a typed message does not close the card");
  store.updateChat(b.chat.id, { claudeSessionId: "s" });
  await json(`${b.base}/api/chats/${b.chat.id}/clear`, { method: "POST", body: "{}" });
  assert.deepEqual([store.loginRequest(main.id).ended, store.loginRequest(sub.id).state], ["withdrawn", "waiting"], "the agent that forgot what for");
  const foreign = await fetch(`${b.base}/api/chats/${fork.id ?? fork.chat.id}/logins/${sub.signIn}/done`, { method: "POST", headers: { connection: "close" } });
  assert.deepEqual([foreign.status, store.loginRequest(sub.id).state], [404, "waiting"], "a card is closed in its own chat");
  const done = await json(`${b.base}/api/chats/${b.chat.id}/logins/${sub.signIn}/done`, { method: "POST", body: "{}" });
  assert.deepEqual([done.card.state, store.loginRequest(sub.id).ended], ["taken_over", "taken_over"]);
  assert.equal((await fetch(`${b.base}/api/chats/${b.chat.id}/logins/${sub.signIn}/done`, { method: "POST", headers: { connection: "close" } })).status, 409);

  store.addMessage(b.chat.id, "user", "again", Date.now());
  await b.ask();
  const archived = b.open("");
  const archive = (body) => fetch(`${b.base}/api/chats/${b.chat.id}/archive`, { method: "PUT", headers: { "content-type": "application/json", connection: "close" }, body: JSON.stringify({ archived: true, ...body }) });
  assert.equal((await archive({})).status, 409, "open work, like a question");
  assert.equal((await archive({ dismissQuestion: true })).status, 200);
  assert.equal(store.loginRequest(archived.id).ended, "withdrawn");
  const other = await b.chat2();
  await b.ask({ chatId: other.id });
  const [gone] = store.openLogins(other.id);
  await json(`${b.base}/api/chats/${other.id}`, { method: "DELETE" });
  assert.deepEqual([store.loginRequest(gone.id), b.half.held.has(`${other.id}|`)], [null, false]);
}));

test("(14) an agent's words stand on the card as the gateway shows them", () => bench(async (b) => {
  const tricky = "  pay\u0007 the\n\u202e gnp.exe \u2066bill\ud800 ";
  await b.ask({ agentId: "agent-1", agentName: `${tricky}${"n".repeat(300)}` }, { reason: tricky + "x".repeat(600), account: tricky });
  const row = b.open("agent-1"), o = await b.gate.open(row.id);
  const shown = openedRequest(row.id, { ...o.json, reason: tricky + "x".repeat(600) });
  assert.equal(b.cards()[0].reason, shown.reason);
  assert.equal(b.cards()[0].account, "pay the gnp.exe bill\ufffd");
  assert.deepEqual([b.cards()[0].agentName.startsWith("pay the gnp.exe bill"), [...b.cards()[0].agentName].length], [true, 160]);
}));

test("(15) the end of a sign-in, for the login it began with", () => bench(async (b) => {
  const LED = ["example.com", "app.example.net"], page = (over = {}) => form({ browser: "b1", ...over });
  const code = () => page({ fields: ["code"], url: `${SHOP}/code` });
  const told = async (id) => (await b.gate.outcomes(id)).map((x) => [x.status, x.domains]);
  const news = (id) => b.global.filter((e) => e.type === "login-outcome" && e.id === id).length;
  // The code is typed by hand: a request of its own, without an entry.
  await b.ask({ agentId: "a0" });
  const other = b.open("a0");
  b.half.outcome = () => ({ status: "code_needed", domains: [] });
  await b.ask();
  const first = b.open(""), o = await b.gate.open(first.id);
  b.half.seen = code;
  await b.gate.deliver(first.id, b.gate.sealed(o));
  const second = await b.waitForTruthy(() => (b.open("")?.id !== first.id ? b.open("") : null), "the code is asked for");
  await b.waitForTruthy(() => news(first.id) === 1, "the first outcome");
  assert.deepEqual(await told(first.id), [["code_needed", []]]);
  // Meanwhile another sign-in has got no further either.
  b.half.seen = () => page({ browser: "b0" });
  b.half.outcome = () => ({ status: "unknown", domains: [] });
  await b.gate.approve(other.id);
  await b.waitForTruthy(() => news(other.id) === 1, "the other one");
  b.half.seen = code;
  b.half.outcome = () => ({ status: "signed_in", domains: LED });
  await b.gate.approve(second.id, { code: "287082" });
  await b.waitForTruthy(() => news(first.id) === 2, "the gateway is told of the password once more");
  assert.deepEqual([await told(first.id), await told(second.id), await told(other.id)], [[["signed_in", LED]], [["signed_in", LED]], [["unknown", []]]]);

  // A person does the second step in the browser and says "Done". Where that has led nobody saw: what was said of the password stays.
  b.half.seen = () => page();
  for (const status of ["second_step", "unknown", "rejected"]) {
    b.half.outcome = () => ({ status, domains: [] });
    await b.ask();
    const row = b.open("");
    await b.gate.approve(row.id);
    await b.waitForTruthy(async () => (await told(row.id)).length === 1 && b.open("")?.state === "waiting", status);
    const n = news(row.id), ended = b.half.ended.length;
    assert.equal(loginDone(b.chat.id, row.signIn).status, 200);
    await b.waitForTruthy(() => b.half.ended.length === ended + 1, "the browser has heard of the end");
    assert.deepEqual([await told(row.id), news(row.id)], [[[status, []]], n], status);
  }
}));
