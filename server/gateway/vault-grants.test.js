// A sign-in in the user's container and the value it gets (vault-grants.js). The backend is played here: a login gate that answers what
// the contract says — or what a hostile one would. First the module on its own with a clock of its own, then through the real gateway.
//   (1) a person: one approval = one sealed value, once, for the website, entry and key of THIS opening. The gateway cannot read it. Used,
//       over (90 s), another session, an entry of another website or project ⇒ refused, and nothing leaves
//   (2) two approvals at the same instant ⇒ one value; a delivery that fails is spent all the same; `failed` only where
//       the value was surely not taken
//   (3) which entry (T12), as a table: exact origin; project before workspace before everywhere; the first level with a hit ends it
//   (4) without asking: exactly one, standing, on both origins, over TLS, not blocked — everything else waits for the person; each use in
//       the log and as a notice; the one-time code only with the secret in the copy
//   (5) the caps: 3 per entry and hour (sign-in and code each), 30 per user and day; ten announcements at once do not get past them; the same request twice is one; openings per minute
//   (6) `rejected` blocks until a person acts; `signed_in` teaches domains; an outcome counts once, a refusal whenever it comes; what was
//       announced and reported while nobody listened is fetched after the connection; what a container sets off never starts one
//   (6a) a refused CODE leaves the permission of the password; what a person confirms by hand is free again, nothing else
//   (6b) what belongs to an outcome: a number or a host in the form, beside its own status, for the device that follows the grant and only as long
//       as the grant is there; anything else is left out and the outcome counts all the same. It never stands in the log or the database
//   (6c) a question for an outcome that got no answer is asked again, ever more rarely, up to a limit, and not once nobody listens any more;
//       while it is open the same password does not go out again without a person
//   (7) a hostile backend: every malformed answer gets nothing; one that asks for everything gets one sealed value per approval
//   (7a) the port may be another user's by now: it is looked up before every question and before the value leaves, and an answer that names
//       somebody else is none
//   (8) through the real gateway: event → fill → outcome, after a restart in the middle too; /api/login-gate is not passed on in any
//       spelling; neither the log nor the database holds a value; a person without a vault follows a grant; a stopped container stays stopped
//
// Sabotages, each seen red: in detailOf the length, the characters, the type, the status or originOf not asked; an outcome with a detail in another
// form skipped; `booked` not asked; the detail written into the log; `detail` out of outcomeOf ⇒ (6b); `grant.used = true` after deliver, NONCE not told from OVER in deliver ⇒ (2); `grant.session !== session` dropped ⇒ (1); the expiry dropped ⇒ (1); the
// candidates not asked in approve ⇒ (1); SCOPE_KINDS reversed ⇒ (3); `sites.includes` → a match by ending ⇒ (3); `found.length !== 1` dropped ⇒ (4);
// topOrigin not compared ⇒ (4); mayStand always true ⇒ (4); logFill after deliver in answerStanding ⇒ (8); both caps ignored ⇒ (5);
// answeredBefore always false ⇒ (5); rejectedAt ignored in permitted ⇒ (6); clearRejected dropped ⇒ (6); openedRequest without the key check ⇒ (7);
// isGatewayOnly dropped from index.js ⇒ (8); `connected` not wired ⇒ (8) and push.test.js;
// the page around the form not checked for TLS ⇒ (4); isActive after the opening, the notice only for a confirmed delivery ⇒ (4); no limit per minute ⇒ (5), none for the
// line ⇒ (6); every error `failed`, or none, `close` not heard in askBackend ⇒ (2); a late refusal ignored or counted twice, open fills not asked before the next use ⇒ (6); `backend` for an announcement,
// `disconnected` empty, the list of what waits not read ⇒ (6); fillOf for any user ⇒ (1); the route bound to a vault ⇒ (8); a reason of any type, cut in the middle of a
// one of the two refusals not passed on, or with what is not in the form; `origin` of a no not asked; the name not asked in permitted; rejectedPurpose not asked, `clearRejected` for either purpose, a code in the place of a password ⇒ (1), (2), (4), (6a);
// character, or with half of one; `code` beside other fields ⇒ (7); candidates by purpose instead of fields ⇒ (3); the log by purpose instead of fields ⇒ (6a);
// `new-password` beside another field or with another purpose, limits in another form or beside another field, a candidate for a new password ⇒ (7); the port of the opening kept
// for the delivery, or for all outcomes; the name of the container not asked ⇒ (7a); `running` in index.js without a look at docker ⇒ (8);
// no second question, one for the first id alone, none after a 500, no limit, the timer not called off, the open outcome ignored in answerStanding ⇒ (6c).
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { RIPCORD_MS } from "../../server/backend/test/ripcord.mjs";
import { prepareSetup } from "./gateway-harness.mjs";
import { BACKEND_ROUTES, LIMITS, NO_FORM_STATUSES } from "./vault-contract.js";
import { boundData, sealFill } from "./vault-crypto.js";
import { fillReceiver, newDevice, passwordKeys } from "./vault-device.mjs";
import { askBackend, candidatesFor, detailOf, isGatewayOnly, openedRequest, vaultGrants } from "./vault-grants.js";
import { serverKey } from "./vault-key.js";
import { standingUsed } from "./vault-notice.js";
import * as store from "./vault-store.js";
import * as users from "./users.js";

const SITE = "https://shop.example.com";
const TOTP = { secret: "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ", algorithm: "SHA1", digits: 6, period: 30 };
const requestId = (n) => `request-${String(n).padStart(12, "0")}`;

/** The backend's login gate, by the contract. `requests`: id → what a request claims; `got`: what was delivered, opened with the key of
 *  its opening. `spoil(kind, answer)` lets a test answer something else. */
function loginGate() {
  const keys = new Map(); // nonce → receiver
  const gate = {
    requests: new Map(), asked: [], owned: [], hold: null, opened: [], got: [], declined: [], outcomes: new Map(), spoil: (_kind, answer) => answer,
    wait(id, over = {}) { gate.requests.set(id, { requestId: id, purpose: "login", origin: SITE, topOrigin: SITE, workspaceId: "w1", projectId: "p1", chatId: "c1", agentId: null, reason: "needs the shop", fields: ["username", "password"], ...over }); return id; },
    async answer(req, res) {
      if (req.url === BACKEND_ROUTES.owned.path) { const c = []; for await (const x of req) c.push(x); gate.owned.push(JSON.parse(Buffer.concat(c)).projects); res.writeHead(200, { "content-type": "application/json" }); return res.end('{"ok":true}'); }
      const m = req.url === "/api/login-gate" ? [null, null, "waiting"] : /^\/api\/login-gate\/([^/]+)\/(open|deliver|decline|outcomes)$/.exec(req.url);
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const body = chunks.length ? JSON.parse(Buffer.concat(chunks)) : null;
      const [, id, kind] = m;
      const reply = (status, json) => { const a = gate.spoil(kind, { status, json }); if (a === null) return req.socket.destroy(); res.writeHead(a.status, { "content-type": "application/json" }); return res.end(typeof a.json === "string" ? a.json : JSON.stringify(a.json)); };
      gate.asked.push(kind === "waiting" ? kind : `${kind} ${id}`);
      await gate.hold;
      if (kind === "waiting") return reply(200, { requestIds: [...gate.requests.keys()].filter((r) => !gate.got.some((g) => g.id === r)) });
      const request = gate.requests.get(id);
      if (!request) return reply(404, {});
      if (kind === "open") {
        const receiver = fillReceiver();
        keys.set(body.nonce, receiver);
        gate.opened.push(id);
        return reply(200, { ...request, publicKey: receiver.publicKey });
      }
      if (kind === "deliver") {
        assert.deepEqual(Object.keys(body).sort(), [...BACKEND_ROUTES.deliver.body].sort());
        gate.got.push({ id, grantId: body.grantId, entryId: body.entryId, body, value: keys.get(body.nonce).open(body.sealed, body) });
        return reply(200, { accepted: true });
      }
      if (kind === "decline") { gate.declined.push(id); return reply(200, { origin: request.origin, chatId: request.chatId }); }
      return reply(200, { outcomes: gate.outcomes.get(id) ?? [] });
    },
  };
  return gate;
}

/** The module with a real store, key file and HTTP backend; the clock belongs to the test. */
async function bench(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "gw-grants-"));
  users.initUsers(path.join(root, "data"));
  const uid = users.createUser({ username: "ada", password: "correct-123" }).id;
  const key = serverKey({ file: path.join(root, "secrets", "k"), dataDir: path.join(root, "data"), sealedKeyIds: store.sealedKeyIds });
  const s = key.seal(Buffer.from("wrap"), []);
  store.createVault(uid, { authHash: "x", wrap: { id: "w", keyGen: 1, wrap: s.sealed, keyId: s.keyId }, proof: { hash: "h", salt: "s", kdfSalt: "", kdfIterations: 1 } });
  const gate = loginGate();
  const srv = http.createServer((req, res) => { if (b.names) res.setHeader("x-cbase-user", b.names); gate.answer(req, res); });
  const port = await new Promise((r) => srv.listen(0, "127.0.0.1", () => r(srv.address().port)));
  t.after(() => { srv.closeAllConnections(); srv.close(); fs.rmSync(root, { recursive: true, force: true }); });
  const b = { uid, key, gate, timers: [], port, at: port, names: null, data: path.join(root, "data"), notices: [], now: 1_800_000_000_000, reachable: true, started: 0 };
  const after = (ms, fn) => { const timer = { ms, fn }; b.timers.push(timer); return () => { b.timers = b.timers.filter((x) => x !== timer); }; };
  b.grants = vaultGrants({ after, key, isActive: users.isActive, clock: () => b.now, notice: (_u, use) => b.notices.push(use), running: async () => (b.reachable ? b.port : null), backend: async () => { b.started++; if (!b.reachable) throw new Error("asleep"); return { port: b.port }; } });
  b.entry = (id, { sites = [SITE], scopes = [{ kind: "all", id: "" }], username = id, hasPassword = true, totp = null, standing = false, password = `placeholder-${id}`, rev = 0 } = {}) => {
    const sealed = standing ? key.seal(Buffer.from(JSON.stringify({ password, totp })), b.grants.standingBound(uid, id, rev + 1, sites)) : null;
    const r = store.putEntries(uid, [{ id, rev, accessRev: store.entryOf(uid, id)?.accessRev, keyGen: 1, sites, username, hasPassword, hasTotp: !!totp, hasNote: false, cipher: "v1.", scopes, standing: sealed && { ...sealed, withTotp: !!totp } }], "entry", b.now);
    assert.equal(r.code, undefined);
    return id;
  };
  b.ask = (id) => b.grants.event(uid, { type: "login-request", id });
  b.minute = () => { b.now += 60_000; }; // the openings of a minute are limited, which is a test of its own
  b.outcome = (fill, status, domains = []) => { gate.outcomes.set(fill.id, [...(gate.outcomes.get(fill.id) ?? []), { grantId: fill.grantId, status, domains }]); return b.grants.event(uid, { type: "login-outcome", id: fill.id }); };
  b.fills = () => store.readLog(uid, { limit: 500 }).filter((r) => r.kind === "fill");
  // What a device does with an opening.
  b.seal = (o, entryId, value = { username: "ada", password: "typed" }, over = {}) => ({ entryId, sealed: sealFill(value, o.request.publicKey, boundData("fill", { grantId: o.grant.id, nonce: o.grant.nonce, origin: o.request.origin, entryId: entryId ?? "-", ...over })) });
  return b;
}

test("(1) a person: one opening, one sealed value, for exactly what was shown", async (t) => {
  const b = await bench(t);
  b.entry("shop"); b.entry("bank", { sites: ["https://bank.example.com"] }); b.entry("other-project", { scopes: [{ kind: "project", id: "p2" }] });
  const id = b.gate.wait(requestId(1), { reason: "line\nbreak \u2028 here" });
  const o = await b.grants.openFor(b.uid, "session-1", id);
  assert.deepEqual([o.request.origin, o.request.fields, o.request.reason, o.grant.expiresAt], [SITE, ["username", "password"], "line break here", b.now + LIMITS.grantMs]);
  assert.deepEqual(o.candidates.map((c) => c.entryId), ["shop"]);
  const approve = (session, body, grant = o.grant.id, uid = b.uid) => b.grants.approve(uid, session, grant, body, "phone");
  const body = b.seal(o, "shop");
  assert.equal((await approve("session-2", body)).code, "NOT_FOUND", "another session used the approval");
  assert.equal((await approve("session-1", body, o.grant.id, "someone")).code, "NOT_FOUND");
  for (const wrong of ["bank", "other-project", "unknown"]) assert.equal((await approve("session-1", b.seal(o, wrong))).code, "ENTRY", wrong);
  for (const sealed of [null, "v1.AAAA", "x".repeat(LIMITS.sealed + 1), body.sealed.slice(3)]) assert.equal((await approve("session-1", { entryId: "shop", sealed })).code, "BODY");
  assert.deepEqual([b.gate.got.length, b.fills().length], [0, 0], "something left without an approval");
  assert.deepEqual(b.grants.outcomeOf(b.uid, o.grant.id), { id: o.grant.id, requestId: id, outcome: null }, "not used yet");
  assert.deepEqual(await approve("session-1", body), { ok: true, confirmed: true }, "a refusal before spent the grant");
  assert.deepEqual([b.grants.outcomeOf(b.uid, o.grant.id).outcome, b.grants.outcomeOf("someone", o.grant.id).code], ["sent", "NOT_FOUND"]);
  assert.deepEqual(b.gate.got.map((g) => [g.entryId, g.value]), [["shop", { username: "ada", password: "typed" }]]);
  assert.equal((await approve("session-1", body)).code, "GRANT_GONE");
  assert.equal(b.gate.got.length, 1);
  const [row] = b.fills();
  assert.deepEqual([row.site, row.username, row.chatId, row.device, row.standing, row.outcome], [SITE, "shop", "c1", "phone", false, "sent"]);

  const late = await b.grants.openFor(b.uid, "session-1", id);
  b.now += LIMITS.grantMs;
  assert.equal((await approve("session-1", b.seal(late, "shop"), late.grant.id)).code, "GRANT_GONE", "an approval that is over");
  // A form no entry exists for.
  const typed = await b.grants.openFor(b.uid, "session-1", id);
  assert.deepEqual(await approve("session-1", b.seal(typed, null), typed.grant.id), { ok: true, confirmed: true });
  assert.deepEqual([b.gate.got[1].entryId, b.gate.got[1].value.password, b.fills()[0].entryId], ["-", "typed", null]);
  // Bound to another website, the backend cannot open it.
  const swapped = await b.grants.openFor(b.uid, "session-1", id);
  await approve("session-1", b.seal(swapped, "shop", undefined, { origin: "https://evil.example.com" }), swapped.grant.id);
  assert.equal(b.gate.got[2].value, null);
  // No.
  const no = await b.grants.openFor(b.uid, "session-1", id);
  assert.deepEqual(await b.grants.decline(b.uid, id, null), { ok: true });
  assert.deepEqual([b.gate.declined, (await approve("session-1", b.seal(no, "shop"), no.grant.id)).code], [[id], "GRANT_GONE"]);
  // The log names website and chat, also of a no on the card, where nothing was opened; what the container claims there has to be in the form.
  const nos = () => store.readLog(b.uid, { limit: 500 }).filter((r) => r.kind === "declined").map((r) => [r.site, r.chatId]);
  await b.grants.decline(b.uid, b.gate.wait(requestId(3), { chatId: "c3", origin: "https://bank.example.com" }), null);
  assert.deepEqual(nos(), [["https://bank.example.com", "c3"], [SITE, "c1"]]);
  for (const json of [null, {}, { origin: `${SITE}/x`, chatId: "a\nb" }, { origin: { toString: () => SITE }, chatId: ["c1"] }]) {
    b.gate.spoil = (kind, answer) => (kind === "decline" ? { status: 200, json } : answer);
    assert.deepEqual([await b.grants.decline(b.uid, requestId(3), null), nos()[0]], [{ ok: true }, [null, null]], JSON.stringify(json));
  }
  b.gate.spoil = (_k, answer) => answer;
  assert.equal((await b.grants.openFor(b.uid, "s", requestId(99))).code, "REQUEST_GONE");
  for (const bad of ["../../../api/x", "", null]) assert.deepEqual([(await b.grants.openFor(b.uid, "s", bad)).code, (await b.grants.decline(b.uid, bad, null)).code], ["BODY", "BODY"]);
  // A click into the field of a code: entries with a code, and never without asking.
  b.entry("coded", { totp: TOTP, standing: true });
  const human = await b.grants.openFor(b.uid, "s", b.gate.wait(requestId(2), { purpose: "human", fields: ["code"] }));
  assert.deepEqual(human.candidates.map((c) => [c.entryId, c.standing]), [["coded", true]]);
  // Openings do not pile up.
  for (let i = 0; i < LIMITS.grantsPerUser + 5; i++) await b.grants.openFor(b.uid, "s", id);
  assert.equal(b.grants.size, LIMITS.grantsPerUser);
  b.now += 20 * LIMITS.grantMs;
  b.grants.sweep();
  assert.equal(b.grants.size, 0);
});

test("(2) two approvals at the same instant deliver once; a delivery that fails is spent, never repeated", async (t) => {
  const b = await bench(t);
  b.entry("shop");
  const id = b.gate.wait(requestId(1));
  const o = await b.grants.openFor(b.uid, "s", id);
  const body = b.seal(o, "shop");
  const both = await Promise.all([b.grants.approve(b.uid, "s", o.grant.id, body, null), b.grants.approve(b.uid, "s", o.grant.id, body, null)]);
  assert.deepEqual(both.map((r) => r.code ?? "ok").sort(), ["GRANT_GONE", "ok"]);
  assert.equal(b.gate.got.length, 1);
  // `failed` only where the value was surely not taken; a lost answer and an error on the other side say nothing about that.
  const lost = { ok: true, confirmed: false };
  for (const [what, spoil, expected, outcome] of [["broken off", () => null, lost, "sent"], ["an error", () => ({ status: 500, json: {} }), lost, "sent"], ["a gateway in between", () => ({ status: 504, json: {} }), lost, "sent"],
    ["too late", () => ({ status: 409, json: {} }), "REQUEST_GONE", "failed"], ["gone", () => ({ status: 410, json: { code: "OVER" } }), "REQUEST_GONE", "failed"], ["another opening", () => ({ status: 410, json: { code: "NONCE" } }), "GRANT_GONE", "failed"], ["refused", () => ({ status: 400, json: {} }), "BACKEND", "failed"]]) {
    const again = await b.grants.openFor(b.uid, "s", id);
    b.gate.spoil = (kind, answer) => (kind === "deliver" ? spoil() : answer);
    const r = await b.grants.approve(b.uid, "s", again.grant.id, b.seal(again, "shop"), null);
    if (typeof expected === "string") assert.equal(r.code, expected, what); else assert.deepEqual(r, expected, what);
    assert.equal(b.fills()[0].outcome, outcome, what);
    b.gate.spoil = (_k, answer) => answer;
    assert.equal((await b.grants.approve(b.uid, "s", again.grant.id, b.seal(again, "shop"), null)).code, "GRANT_GONE");
  }
  // What the container refuses an opening or a no with: two codes go on, with what belongs to them in its form, and nothing else of it.
  const NO_FORM = (more) => ({ status: 409, json: { error: "NO_FORM", code: "NO_FORM", ...more } });
  for (const [refused, expected] of [
    [{ status: 404, json: {} }, { code: "REQUEST_GONE" }], [{ status: 410, json: {} }, { code: "REQUEST_GONE" }],
    [{ status: 409, json: { code: "BUSY", status: "no_form", detail: "20" } }, { code: "BUSY" }],
    ...NO_FORM_STATUSES.map((status) => [NO_FORM({ status, detail: "" }), { code: "NO_FORM", status }]),
    [NO_FORM({ status: "certificate_warning", detail: "bad.example.org" }), { code: "NO_FORM", status: "certificate_warning", detail: "bad.example.org" }],
    [NO_FORM({ status: "certificate_warning", detail: "<b>your password</b>" }), { code: "NO_FORM", status: "certificate_warning" }], [NO_FORM({ status: "timeout", detail: "bad.example.org" }), { code: "NO_FORM", status: "timeout" }],
    ...["signed_in", "rejected", "sent", "toString", "", null, ["no_form"], undefined].map((status) => [NO_FORM({ status }), { code: "BACKEND" }]),
    [{ status: 409, json: null }, { code: "BACKEND" }], [{ status: 409, json: { code: "ORIGIN" } }, { code: "BACKEND" }], [{ status: 400, json: { code: "BUSY" } }, { code: "BACKEND" }], [{ status: 500, json: { code: "NO_FORM", status: "no_form" } }, { code: "BACKEND" }],
  ]) {
    b.gate.spoil = (kind, answer) => (["open", "decline"].includes(kind) ? refused : answer);
    for (const { error, ...r } of [await b.grants.openFor(b.uid, "s", id), await b.grants.decline(b.uid, id, null)]) assert.deepEqual([r, typeof error], [expected, "string"], JSON.stringify(refused));
  }
  b.gate.spoil = (_k, answer) => answer;
  const asleep = await b.grants.openFor(b.uid, "s", id);
  b.reachable = false;
  assert.equal((await b.grants.approve(b.uid, "s", asleep.grant.id, b.seal(asleep, "shop"), null)).code, "BACKEND");
  assert.equal(b.fills()[0].outcome, "failed", "nobody was there to take it");
  assert.equal((await b.grants.openFor(b.uid, "s", id)).code, "BACKEND");
  // The deadline is one of the unknown ones: a backend that hangs may have filled the form.
  const deaf = http.createServer(() => {});
  const port = await new Promise((r) => deaf.listen(0, "127.0.0.1", () => r(deaf.address().port)));
  assert.deepEqual(await askBackend(port, "GET", "/", null, { deadlineMs: 1 }), { error: "deadline" });
  deaf.closeAllConnections();
  await new Promise((r) => deaf.close(r));
  assert.deepEqual(await askBackend(port, "GET", "/", null), { error: "unreachable" });
  // Switched protocols although nobody asked: neither an answer nor an error ever comes, and that is known at once.
  const odd = net.createServer((s) => { s.on("error", () => {}); s.on("data", () => s.write("HTTP/1.1 101 x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n")); });
  const at = await new Promise((r) => odd.listen(0, "127.0.0.1", () => r(odd.address().port)));
  assert.deepEqual(await askBackend(at, "GET", "/", null, { deadlineMs: 5000 }), { error: "broken-off" });
  await new Promise((r) => odd.close(r));
});

test("(3) which entry: a table", () => {
  const e = (id, scopes, over = {}) => ({ id, sites: [SITE], username: id, hasPassword: true, hasTotp: false, standing: false, standingTotp: false, rejectedAt: null, rejectedPurpose: null, scopes: scopes.map(([kind, x = ""]) => ({ kind, id: x })), ...over });
  const all = e("all", [["all"]]), ws = e("ws", [["workspace", "w1"]]), pr = e("pr", [["project", "p1"]]), pr2 = e("pr2", [["project", "p1"]]), foreign = e("foreign", [["project", "p2"], ["workspace", "w2"]]);
  const code = e("code", [["all"]], { hasPassword: false, hasTotp: true });
  const at = (over = {}) => ({ origin: SITE, purpose: "login", fields: ["username", "password"], workspaceId: "w1", projectId: "p1", ...over });
  for (const [what, entries, request, expected] of [
    ["nothing there", [], at(), []],
    ["the project before the others", [all, ws, pr], at(), ["pr"]],
    ["the workspace, when the project has none", [all, ws, foreign], at(), ["ws"]],
    ["everywhere last", [all, foreign], at(), ["all"]],
    ["another project and workspace do not count", [foreign], at(), []],
    ["several on one level: all of them, for the person", [all, pr, pr2], at(), ["pr", "pr2"]],
    ["a chat without a project", [all, ws, pr], at({ projectId: null }), ["ws"]],
    ["a chat without either", [all, ws, pr], at({ projectId: null, workspaceId: null }), ["all"]],
    ["an entry in both levels, once", [e("both", [["project", "p1"], ["workspace", "w1"]])], at(), ["both"]],
    ["a subdomain is another website", [all], at({ origin: "https://www.shop.example.com" }), []],
    ["a look-alike", [all], at({ origin: "https://shop.example.com.evil.example" }), []],
    ["another port", [all], at({ origin: "https://shop.example.com:8443" }), []],
    ["http is another website", [all], at({ origin: "http://shop.example.com" }), []],
    ["a code needs an entry with one", [all, code], at({ purpose: "code", fields: ["code"] }), ["code"]],
    ["whoever asks for it: a person clicked into the field", [all, code], at({ purpose: "human", fields: ["code"] }), ["code"]],
    ["a password needs an entry with one", [code], at(), []],
    ["an id that is the word of a kind", [e("odd", [["project", ""]])], at({ projectId: null }), []],
  ]) assert.deepEqual(candidatesFor(entries, request).map((c) => c.entryId), expected, what);
});

test("(4) without asking: exactly one with a standing permission — everything else waits for the person", async (t) => {
  const b = await bench(t);
  let n = 0;
  const used = async (what, expected, over = {}) => {
    const before = b.gate.got.length;
    await b.ask(b.gate.wait(requestId(++n), over));
    assert.equal(b.gate.got.length - before, expected ? 1 : 0, what);
    b.now += 2 * 3600_000; // the caps are a test of their own
    return b.gate.got.at(-1);
  };
  await used("an empty vault", false);
  assert.equal(b.gate.opened.length, 0, "without any standing permission nothing is even opened");
  b.entry("shop", { username: "ada", standing: true, totp: TOTP });
  const fill = await used("one entry", true);
  assert.deepEqual([fill.value, fill.entryId], [{ username: "ada", password: "placeholder-shop" }, "shop"]);
  assert.deepEqual(b.notices, [{ grantId: fill.grantId, chatId: "c1", site: SITE, username: "ada", purpose: "login" }]);
  assert.deepEqual([b.fills()[0].standing, b.fills()[0].device, fill.body.standing], [true, null, true], "the container is told that nobody was asked");
  assert.deepEqual((await used("only the password asked for", true, { fields: ["password"] })).value, { password: "placeholder-shop" });
  const { value } = await used("the code", true, { purpose: "code", fields: ["code"] });
  assert.match(value.code, /^\d{6}$/);
  assert.deepEqual(Object.keys(value), ["code"], "the secret itself went along");
  await used("a person clicked into the field", false, { purpose: "human" });
  await used("the form in a foreign page's frame", false, { topOrigin: "https://evil.example.com" });
  await used("another website", false, { origin: "https://evil.example.com", topOrigin: "https://evil.example.com" });
  b.entry("plain", { sites: ["http://shop.example.com", "http://localhost:3000"], standing: true });
  await used("readable on the way", false, { origin: "http://shop.example.com", topOrigin: "http://shop.example.com" });
  await used("on this machine", true, { origin: "http://localhost:3000", topOrigin: "http://localhost:3000" });
  b.entry("framed", { sites: ["https://login.example.com", "http://old.example.com"], standing: true });
  await used("the real form in a page anyone on the way can change", false, { origin: "https://login.example.com", topOrigin: "http://old.example.com" });
  await used("a form anyone can read along, in a safe page", false, { origin: "http://old.example.com", topOrigin: "https://login.example.com" });
  await used("the same form on its own", true, { origin: "https://login.example.com", topOrigin: "https://login.example.com" });
  b.entry("without", { sites: ["https://two.example.com"], standing: true });
  await used("a copy without the secret has no code", false, { origin: "https://two.example.com", topOrigin: "https://two.example.com", purpose: "code", fields: ["code"] });
  b.entry("nameless", { sites: ["https://three.example.com"], username: "", standing: true });
  const three = { origin: "https://three.example.com", topOrigin: "https://three.example.com" };
  await used("the page asks for a name, the login has none", false, three);
  await used("the page asks for the name alone", false, { ...three, fields: ["username"] });
  assert.deepEqual((await used("the page asks for the password alone", true, { ...three, fields: ["password"] })).value, { password: "placeholder-nameless" });
  b.entry("second");
  await used("two entries: the person chooses", false);
  b.entry("project", { scopes: [{ kind: "project", id: "p1" }] });
  await used("one in the narrowest level, but without a permission", false);
  await used("elsewhere still two", false, { projectId: "p9" });
  // A new revision without a new copy: the permission is off, whatever the row holds.
  store.deleteEntry(b.uid, "second", 1); store.deleteEntry(b.uid, "project", 1);
  await used("one again", true);
  b.entry("shop", { rev: 1, username: "ada" });
  await used("the entry has a new password", false);
  // Locked meanwhile, or the key gone: nothing.
  b.entry("shop", { rev: 2, username: "ada", standing: true });
  fs.renameSync(b.key.file, `${b.key.file}.aside`);
  const asked = b.gate.asked.length;
  const blind = vaultGrants({ key: serverKey({ file: b.key.file, dataDir: "/nonexistent", sealedKeyIds: store.sealedKeyIds }), isActive: () => true, notice: () => {}, running: () => b.port, backend: async () => { throw new Error("no"); } });
  await blind.event(b.uid, { type: "login-request", id: b.gate.wait(requestId(++n)) });
  assert.equal(b.gate.asked.length, asked, "the container was asked although there is no key to answer with");
  assert.equal(b.started, 0, "an announcement may start a container");
  assert.equal(b.fills().filter((r) => r.standing).length, b.gate.got.length, "every use is in the log");
  assert.equal(b.notices.length, b.gate.got.length, "every use is told");
  fs.renameSync(`${b.key.file}.aside`, b.key.file);
  // A container that takes the value and hides that it did: told all the same.
  b.gate.spoil = (kind, answer) => (kind === "deliver" ? null : answer);
  b.now += 2 * 3600_000;
  const before = b.notices.length;
  await b.ask(b.gate.wait(requestId(++n)));
  assert.deepEqual([b.gate.got.at(-1).id, b.notices.length], [requestId(n), before + 1], "a use nobody was told of");
  b.gate.spoil = (_k, answer) => answer;
  // Locked while the container answered. Nothing is open any more, so that nothing else asks in between.
  for (const g of b.gate.got) store.closeFills(b.uid, g.id);
  b.gate.spoil = (kind, answer) => { if (kind === "open") users.lockUser(b.uid); return answer; };
  b.now += 2 * 3600_000;
  const given = b.gate.got.length;
  await b.ask(b.gate.wait(requestId(++n)));
  assert.equal(b.gate.got.length, given, "a locked user's entry left");
});

test("(5) the caps: a flood of announcements does not get past them, the same request counts once", async (t) => {
  const b = await bench(t);
  b.entry("shop", { standing: true, totp: TOTP });
  const wave = (from, count, over) => Promise.all(Array.from({ length: count }, (_, i) => b.ask(b.gate.wait(requestId(from + i), over))));
  await wave(0, 10);
  assert.equal(b.gate.got.length, LIMITS.standingPerEntryHour, "ten at once");
  const start = b.now;
  b.minute();
  await wave(20, 5, { purpose: "code", fields: ["code"] });
  assert.equal(b.gate.got.length, 2 * LIMITS.standingPerEntryHour, "the code of a sign-in has its own count");
  b.now = start + 3600_000 - 1;
  await wave(30, 1);
  assert.equal(b.gate.got.length, 6, "a millisecond before the hour is over");
  b.now += 1;
  await wave(40, 1);
  assert.equal(b.gate.got.length, 7);
  await b.ask(requestId(40)); await b.ask(requestId(40));
  assert.equal(b.gate.got.length, 7, "the same request was answered again");
  // Thirty in a day, over all entries.
  let n = 100;
  for (let i = 0; i < 12; i++) { b.minute(); const site = `https://s${i}.example.com`; b.entry(`e${i}`, { sites: [site], standing: true }); for (let k = 0; k < 3; k++) await b.ask(b.gate.wait(requestId(n++), { origin: site, topOrigin: site })); }
  assert.equal(b.gate.got.length, LIMITS.standingPerUserDay);
  const o = await b.grants.openFor(b.uid, "s", requestId(n - 1));
  assert.equal(o.candidates.length, 1, "above the cap the person is asked");
  assert.deepEqual(await b.grants.approve(b.uid, "s", o.grant.id, b.seal(o, "e11"), null), { ok: true, confirmed: true });
  // A delivery nobody confirmed is a use as well: the value may have arrived.
  b.now += 25 * 3600_000;
  b.gate.spoil = (kind, answer) => (kind === "deliver" ? null : answer);
  await wave(500, 5);
  assert.equal(b.gate.got.filter((g) => g.id >= requestId(500)).length, LIMITS.standingPerEntryHour);
  b.gate.spoil = (_k, answer) => answer;
  // Openings that come to nothing count, too: they are what a container can keep the gateway busy with.
  b.minute();
  const opened = b.gate.opened.length, nowhere = { origin: "https://nowhere.example.com", topOrigin: "https://nowhere.example.com" };
  for (let i = 0; i < 25; i++) await b.ask(b.gate.wait(requestId(600 + i), nowhere));
  assert.equal(b.gate.opened.length - opened, LIMITS.unattendedPerMinute);
  assert.equal((await b.grants.openFor(b.uid, "s", requestId(620))).request.origin, nowhere.origin, "the person can open it all the same");
  b.minute();
  await b.ask(b.gate.wait(requestId(700), nowhere));
  assert.equal(b.gate.opened.at(-1), requestId(700));
});

test("(6) what became of it: a refused password blocks until a person acts, a sign-in teaches domains, each fill once", async (t) => {
  const b = await bench(t);
  b.entry("shop", { standing: true });
  const again = async (n) => { b.minute(); const before = b.gate.got.length; await b.ask(b.gate.wait(requestId(n))); return b.gate.got.length > before ? b.gate.got.at(-1) : null; };
  const first = await again(1);
  await b.outcome(first, "rejected", ["evil.example.com"]);
  const blockedAt = b.now;
  assert.deepEqual([b.fills()[0].outcome, store.entryOf(b.uid, "shop").rejectedAt, store.entryOf(b.uid, "shop").domains], ["rejected", b.now, []]);
  assert.equal(await again(2), null, "the refused password is tried again");
  await b.outcome(first, "signed_in", ["late.example.com"]);
  assert.deepEqual([b.fills()[0].outcome, store.entryOf(b.uid, "shop").domains], ["rejected", []], "an outcome was replaced");
  // A person confirms the entry: the block is gone.
  const o = await b.grants.openFor(b.uid, "s", requestId(2));
  assert.equal(o.candidates[0].rejectedAt, blockedAt);
  await b.grants.approve(b.uid, "s", o.grant.id, b.seal(o, "shop"), null);
  assert.equal(store.entryOf(b.uid, "shop").rejectedAt, null);
  await b.outcome(b.gate.got.at(-1), "signed_in", ["shop.example.com", "example.com", "Not A Domain", 7, "example.com", "..", "<x>"]);
  assert.deepEqual(store.entryOf(b.uid, "shop").domains, ["shop.example.com", "example.com"]);
  const third = await again(3);
  assert.ok(third, "the permission works again");
  assert.equal(store.entryOf(b.uid, "shop").rejectedPurpose, null);
  // Made-up outcomes: another grant, another status, none at all.
  b.gate.outcomes.set(third.id, [{ grantId: crypto.randomUUID(), status: "rejected", domains: [] }, { grantId: third.grantId, status: "sent", domains: [] }, { grantId: third.grantId, status: "rejected" }, null]);
  await b.grants.event(b.uid, { type: "login-outcome", id: third.id });
  assert.deepEqual([b.fills()[0].outcome, store.entryOf(b.uid, "shop").rejectedAt], ["sent", null]);
  // The entry was changed while the old password was on its way: the refusal is about the old one.
  b.entry("shop", { rev: 1, standing: true });
  b.gate.outcomes.set(third.id, []);
  await b.outcome(third, "rejected");
  assert.equal(store.entryOf(b.uid, "shop").rejectedAt, null);
  // A backend that no longer knows the request ends the wait.
  const fourth = await again(4);
  b.gate.requests.delete(fourth.id);
  await b.grants.connected(b.uid);
  assert.equal(b.fills()[0].outcome, "unknown");
  
  // A refusal counts whatever the row says by then: the entry has to be blocked.
  for (const [i, before] of ["failed", "unknown", "timeout", "signed_in"].entries()) {
    b.now += 2 * 3600_000;
    const fill = await again(20 + i);
    assert.ok(fill, before);
    if (before === "failed") store.fillFailed(b.uid, fill.grantId); else store.reportOutcome(b.uid, { requestId: fill.id, grantId: fill.grantId, status: before, domains: [] }, b.now);
    await b.outcome(fill, "rejected");
    assert.deepEqual([b.fills()[0].outcome, store.entryOf(b.uid, "shop").rejectedAt], ["rejected", b.now], before);
    store.clearRejected(b.uid, "shop", "login", b.now);
    await b.outcome(fill, "rejected");
    assert.equal(store.entryOf(b.uid, "shop").rejectedAt, null, "the same refusal counted twice");
  }
  // The news of a refusal got lost: it is asked for before the password goes out again.
  b.now += 2 * 3600_000;
  const silent = await again(30);
  b.gate.outcomes.set(silent.id, [{ grantId: silent.grantId, status: "rejected", domains: [] }]);
  assert.equal(await again(31), null, "the refused password is tried again");
  assert.equal(b.fills()[0].outcome, "rejected");
  store.dropStanding(b.uid);
  const asked = b.gate.asked.length;
  await b.grants.connected(b.uid);
  assert.equal(b.gate.asked.length, asked, "nothing open, nothing standing, nothing asked");
});

test("(6a) a refused code blocks the code, a refused password both, and a person ends what they confirm", async (t) => {
  const b = await bench(t);
  const CODE = { purpose: "code", fields: ["code"] };
  b.entry("coded", { sites: ["https://code.example.com"], standing: true, totp: TOTP });
  const at = { origin: "https://code.example.com", topOrigin: "https://code.example.com" };
  const ask = async (n, over = {}) => { b.now += 2 * 3600_000; const before = b.gate.got.length; await b.ask(b.gate.wait(requestId(n), { ...at, ...over })); return b.gate.got.length > before ? b.gate.got.at(-1) : null; };
  const blocked = () => { const e = store.entryOf(b.uid, "coded"); return [e.rejectedAt === null ? null : "yes", e.rejectedPurpose]; };
  const byHand = async (n, over = {}) => { const p = await b.grants.openFor(b.uid, "s", b.gate.wait(requestId(n), { ...at, ...over })); await b.grants.approve(b.uid, "s", p.grant.id, b.seal(p, "coded"), null); return p.candidates[0]; };
  await b.outcome(await ask(50, CODE), "rejected");
  assert.deepEqual([blocked(), await ask(51, CODE)], [["yes", "code"], null], "the refused code is tried again");
  assert.ok(await ask(52), "the password, which nobody refused, is not used any more");
  assert.equal((await byHand(53)).rejectedPurpose, "code");
  assert.deepEqual(blocked(), ["yes", "code"], "a password approved by hand says nothing about the code");
  await b.outcome(await ask(54), "rejected");
  assert.deepEqual([blocked(), await ask(55), await ask(56, CODE)], [["yes", "login"], null, null]);
  await byHand(57, CODE);
  await b.outcome(b.gate.got.at(-1), "rejected");
  assert.deepEqual(blocked(), ["yes", "login"], "a refused code took the place of a refused password");
  await byHand(58);
  assert.deepEqual(blocked(), [null, null]);
  await b.outcome(await ask(59, CODE), "rejected");
  await byHand(60, CODE);
  assert.deepEqual([blocked(), !!(await ask(61, CODE))], [[null, null], true], "the code confirmed by hand is used again");
  // The same at the browser of a person: one request, first the password, then the code.
  await byHand(62, { purpose: "human", fields: ["code"] });
  await b.outcome(b.gate.got.at(-1), "rejected");
  assert.deepEqual([blocked(), !!(await ask(63))], [["yes", "code"], true], "a code a person's page refused blocks the password");
});

test("(6b) what belongs to an outcome: a number or a host, or it is left out — the outcome never is", async (t) => {
  const host = `${"a".repeat(LIMITS.detail - 12)}.example.com`;
  const FINE = [["too_long", "2"], ["too_long", "20"], ["too_long", "999999"], ["certificate_warning", "bad.example.org"], ["certificate_warning", "bad.example.org:8443"], ["certificate_warning", "[2001:db8::1]"], ["certificate_warning", host]];
  const NONE = [
    ...[undefined, null, 20, true, {}, ["20"], { toString: 1 }, "", "0", "1", "-3", "020", "2.5", "1e3", "1000000", " 20", "20\n", "20 characters", "bad.example.org"].map((v) => ["too_long", v]),
    ...[undefined, 7, ["bad.example.org"], "", `a${host}`, "a".repeat(60_000), "bad.example.org\n", "bad\u0000.example.org", "bad.example.org\u202e", "Bad.example.org", "b\u00e4d.example.org", "a@bad.example.org", "bad.example.org/x", "bad.example.org:443", "bad.example.org:99999", "<b>x</b>", "your password", "a'b.example.org", "a$b.example.org"].map((v) => ["certificate_warning", v]),
    ...["signed_in", "rejected", "code_needed", "unknown", "second_step", "timeout"].flatMap((s) => [[s, "20"], [s, "bad.example.org"]]),
  ];
  assert.equal(host.length, LIMITS.detail);
  const b = await bench(t);
  let n = 0;
  const filled = async () => { const o = await b.grants.openFor(b.uid, "s", b.gate.wait(requestId(++n))); await b.grants.approve(b.uid, "s", o.grant.id, b.seal(o, null), "phone"); return b.gate.got.at(-1); };
  const report = (fill, status, detail) => { b.gate.outcomes.set(fill.id, [{ grantId: fill.grantId, status, domains: [], detail }]); return b.grants.event(b.uid, { type: "login-outcome", id: fill.id }); };
  const known = (fill, uid = b.uid) => ({ ...b.grants.outcomeOf(uid, fill.grantId) });
  for (const [status, detail] of [...FINE, ...NONE]) {
    const fits = FINE.some((x) => x[0] === status && x[1] === detail), name = `${status} ${JSON.stringify(detail)?.slice(0, 60)}`;
    assert.equal(detailOf(status, detail), fits ? detail : null, name);
    const fill = await filled();
    await report(fill, status, detail);
    assert.deepEqual(known(fill), { id: fill.grantId, requestId: fill.id, outcome: status, ...(fits ? { detail } : {}) }, name);
    assert.equal(known(fill, "someone").code, "NOT_FOUND");
    assert.ok(!JSON.stringify(b.fills()[0]).includes("detail"), "in the log");
  }
  // The first report counts, with what belonged to it; a refusal that comes later has nothing beside it.
  const fill = await filled();
  await report(fill, "too_long", "20");
  await report(fill, "too_long", "30");
  await report(fill, "certificate_warning", "bad.example.org");
  assert.deepEqual([known(fill).outcome, known(fill).detail], ["too_long", "20"]);
  await report(fill, "rejected", "20");
  assert.deepEqual(known(fill), { id: fill.grantId, requestId: fill.id, outcome: "rejected" });
  // It goes with the grant; the outcome stays in the log.
  const last = await filled();
  await report(last, "certificate_warning", "only-here.example.org");
  assert.equal(known(last).detail, "only-here.example.org");
  for (const f of fs.readdirSync(b.data)) assert.ok(!fs.readFileSync(path.join(b.data, f)).includes("only-here"), f);
  b.now += 11 * LIMITS.grantMs;
  b.grants.sweep();
  assert.deepEqual(known(last), { id: last.grantId, requestId: last.id, outcome: "certificate_warning" });
});

test("(6) what was announced and reported while nobody listened is fetched after the connection; what waits is dropped with it", async (t) => {
  const b = await bench(t);
  b.entry("shop", { standing: true });
  for (const n of [1, 2, 3]) b.gate.wait(requestId(n));
  await b.grants.connected(b.uid);
  assert.deepEqual([b.gate.asked[0], b.gate.got.map((g) => g.id)], ["waiting", [requestId(1), requestId(2), requestId(3)]]);
  await b.grants.connected(b.uid);
  assert.equal(b.gate.got.length, 3);
  // More than the limit: the first ones; a list in another form is none.
  b.now += 2 * 3600_000;
  for (let i = 0; i < 20; i++) b.gate.wait(requestId(100 + i), { origin: "https://nowhere.example.com" });
  const before = b.gate.opened.length;
  await b.grants.connected(b.uid);
  assert.equal(b.gate.opened.length - before, LIMITS.waitingPerUser);
  b.minute();
  for (const json of [null, {}, { requestIds: "x" }, { requestIds: [null, {}, "short", ["a"]] }]) { b.gate.spoil = (kind, answer) => (kind === "waiting" ? { status: 200, json } : answer); await b.grants.connected(b.uid); }
  b.gate.spoil = (_k, answer) => answer;
  assert.equal(b.gate.opened.length - before, LIMITS.waitingPerUser);
  // A flood of announcements while one is under way: the line does not get longer than the limit, however much time each one takes.
  b.gate.spoil = (kind, answer) => { if (kind === "open") b.minute(); return answer; };
  const line = b.gate.opened.length;
  await Promise.all(Array.from({ length: 100 }, (_, i) => b.ask(b.gate.wait(requestId(200 + i), { origin: "https://nowhere.example.com" }))));
  assert.equal(b.gate.opened.length - line, 1 + LIMITS.waitingPerUser);
  b.gate.spoil = (_k, answer) => answer;
  b.gate.requests.clear();
  for (let i = 0; i < 6; i++) b.gate.wait(requestId(100 + i), { origin: "https://nowhere.example.com" });
  // Five announcements, the first one hangs, the container is stopped.
  let release;
  b.gate.hold = new Promise((r) => { release = r; });
  const asked = b.gate.asked.length;
  const work = [1, 2, 3, 4, 5].map((n) => b.ask(requestId(100 + n)));
  b.grants.disconnected(b.uid);
  release();
  await Promise.all(work);
  assert.equal(b.gate.asked.length - asked, 1);
  // Nobody connected: nothing is asked, and nothing started for it.
  b.reachable = false;
  await b.ask(requestId(101)); await b.grants.connected(b.uid);
  assert.deepEqual([b.gate.asked.length - asked, b.started], [1, 0]);
});

test("(6c) an outcome nobody answered for is asked for again, and holds the permission back until then", async (t) => {
  const b = await bench(t);
  b.entry("shop", { standing: true });
  b.entry("bank", { sites: ["https://bank.example.com"], standing: true });
  const bank = { origin: "https://bank.example.com", topOrigin: "https://bank.example.com" };
  const fire = async () => { const { ms, fn } = b.timers.shift(); await fn(); return ms; };
  const outcomes = () => b.gate.asked.splice(0).filter((a) => a.startsWith("outcomes")).map((a) => a.split(" ")[1]);
  await b.ask(b.gate.wait(requestId(1)));
  await b.ask(b.gate.wait(requestId(2), bank));
  const [shop, other] = b.gate.got;
  outcomes();
  // Both are announced while the backend is too busy to answer; the round of the second question brings both.
  b.gate.spoil = (kind, answer) => (kind === "outcomes" ? null : answer);
  b.gate.outcomes.set(other.id, [{ grantId: other.grantId, status: "signed_in", domains: [] }]);
  await Promise.all([b.outcome(shop, "rejected"), b.grants.event(b.uid, { type: "login-outcome", id: other.id })]);
  assert.equal(b.timers.length, 1);
  outcomes();
  // The website may have refused it: nobody knows, so a person decides.
  b.minute();
  const given = b.gate.got.length;
  await b.ask(b.gate.wait(requestId(3)));
  assert.equal(b.gate.got.length, given, "the same password went out while its last outcome was unknown");
  assert.equal(b.timers.length, 1, "one question at a time");
  outcomes();
  b.gate.spoil = (kind, answer) => (kind === "outcomes" ? { status: 500, json: {} } : answer);
  const first = await fire();
  assert.deepEqual(outcomes(), [requestId(1)]);
  b.gate.spoil = (_k, answer) => answer;
  const second = await fire();
  assert.ok(second > first, "the gap does not grow");
  assert.deepEqual(outcomes(), [requestId(1), requestId(2)]);
  assert.deepEqual([b.fills().map((f) => f.outcome).sort(), store.entryOf(b.uid, "shop").rejectedAt, b.timers.length], [["rejected", "signed_in"], b.now, 0]);
  // Up to a limit; called off with the connection and with the user.
  const once = async (n) => { b.now += 2 * 3600_000; b.gate.spoil = (kind, answer) => (kind === "outcomes" ? null : answer); await b.ask(b.gate.wait(requestId(n), bank)); await b.grants.event(b.uid, { type: "login-outcome", id: requestId(n) }); assert.equal(b.timers.length, 1); };
  await once(4);
  let rounds = 0;
  while (b.timers.length) { await fire(); rounds++; assert.ok(rounds < 50, "asked for ever"); }
  b.gate.spoil = (_k, answer) => answer;
  await b.grants.connected(b.uid);
  for (const [n, end] of [[5, () => b.grants.disconnected(b.uid)], [6, () => b.grants.forget(b.uid)]]) {
    await once(n);
    end();
    assert.equal(b.timers.length, 0);
    b.gate.outcomes.set(requestId(n), [{ grantId: b.gate.got.at(-1).grantId, status: "signed_in", domains: [] }]);
    b.gate.spoil = (_k, answer) => answer;
    await b.grants.connected(b.uid);
  }
});

test("(7) a hostile backend gets nothing for a malformed answer, and one value per approval for a good one", async (t) => {
  const b = await bench(t);
  b.entry("shop", { standing: true });
  const id = b.gate.wait(requestId(1));
  const publicKey = fillReceiver().publicKey;
  const good = { ...b.gate.requests.get(id), publicKey };
  assert.ok(openedRequest(id, good));
  const off = Buffer.from(publicKey, "base64url"); off[64] ^= 1;
  for (const over of [{ requestId: requestId(2) }, { purpose: "all" }, { origin: `${SITE}/` }, { origin: "javascript:alert(1)" }, { origin: null }, { topOrigin: undefined }, { fields: [] }, { fields: ["note"] }, { fields: ["username", "password", "code"], purpose: "code" },
    { fields: ["code"] }, { fields: "password" }, { purpose: "human", fields: ["password", "code"] }, { reason: { toString: 1, valueOf: 1 } }, { reason: ["a"] }, { reason: 7 }, { chatId: "\ud83d" }, { publicKey: off.toString("base64url") }, { publicKey: "" }, { chatId: "x".repeat(500) }, { projectId: { id: "p1" } }, { workspaceId: "a\nb" }]) assert.equal(openedRequest(id, { ...good, ...over }), null, JSON.stringify(over).slice(0, 80));
  for (const json of [null, [], "x", 1]) assert.equal(openedRequest(id, json), null);
  assert.ok(openedRequest(id, { ...good, purpose: "human", fields: ["code"] }));
  // A field for a new password: alone, for a person only, with what the website says about its length — and nothing of the vault is offered for it.
  const fresh = { ...good, purpose: "human", fields: ["new-password"] };
  for (const [limits, read] of [[undefined, null], [null, null], [{ min: 8, max: 64 }, { min: 8, max: 64 }], [{ min: 1, max: LIMITS.password, more: 1 }, { min: 1, max: LIMITS.password }]]) assert.deepEqual(openedRequest(id, { ...fresh, limits }).limits, read);
  assert.equal(openedRequest(id, good).limits, null);
  for (const over of [{ purpose: "login" }, { purpose: "code" }, { fields: ["username", "new-password"] }, { fields: ["new-password", "password"] }, { limits: { min: 9, max: 8 } }, { limits: { min: 0, max: 8 } }, { limits: { min: 8 } }, { limits: { min: "8", max: 9 } }, { limits: { min: 8, max: LIMITS.password + 1 } }, { limits: "8" },
    { fields: ["password"], limits: { min: 8, max: 64 } }]) assert.equal(openedRequest(id, { ...fresh, ...over }), null, JSON.stringify(over));
  const made = await b.grants.openFor(b.uid, "s", b.gate.wait(requestId(3), { purpose: "human", fields: ["new-password"], limits: { min: 8, max: 64 } }));
  assert.deepEqual([made.request.limits, made.candidates], [{ min: 8, max: 64 }, []], "the login of the website was offered for a new password");
  assert.equal((await b.grants.approve(b.uid, "s", made.grant.id, b.seal(made, "shop", { "new-password": "placeholder-new" }), null)).code, "ENTRY");
  assert.equal((await b.grants.approve(b.uid, "s", made.grant.id, b.seal(made, null, { "new-password": "placeholder-new" }), null)).ok, true);
  assert.deepEqual(b.gate.got.pop().value, { "new-password": "placeholder-new" });
  // Cut between characters, never inside one: half of one makes the whole answer unreadable on iOS.
  for (const [reason, shown] of [["\ud83d\udd11".repeat(LIMITS.reason + 5), "\ud83d\udd11".repeat(LIMITS.reason)], [`${"x".repeat(LIMITS.reason - 1)}\ud83d\udd11y`, `${"x".repeat(LIMITS.reason - 1)}\ud83d\udd11`], ["a\ud83db", "a\ufffdb"], [null, ""], [undefined, ""]]) {
    assert.equal(openedRequest(id, { ...good, reason }).reason, shown);
  }
  for (const [i, spoil] of [() => null, () => ({ status: 200, json: "not json" }), () => ({ status: 302, json: {} }), () => ({ status: 200, json: `"${"x".repeat(70 * 1024)}"` })].entries()) {
    b.gate.spoil = spoil;
    assert.equal((await b.grants.openFor(b.uid, "s", id)).code, "BACKEND", String(i));
    await b.ask(id);
  }
  b.gate.spoil = (_k, answer) => answer;
  b.minute();
  assert.equal(b.gate.got.length, 0);
  // It claims every website and project, one request after the other: a value per approval, and only what is allowed without asking.
  for (let i = 0; i < 6; i++) b.entry(`e${i}`, { sites: [`https://s${i}.example.com`] });
  for (let i = 0; i < 6; i++) { const site = `https://s${i}.example.com`; await b.ask(b.gate.wait(requestId(10 + i), { origin: site, topOrigin: site })); }
  assert.equal(b.gate.got.length, 0, "an entry without a standing permission left");
  const o = await b.grants.openFor(b.uid, "s", requestId(10));
  await b.grants.approve(b.uid, "s", o.grant.id, b.seal(o, "e0"), null);
  assert.equal(b.gate.got.length, 1);
  await b.grants.event(b.uid, { type: "login-request" });
  await b.grants.event(b.uid, { type: "login-request", id: { toString: () => id } });
  await b.grants.event(b.uid, null);
  assert.equal(b.gate.got.length, 1);
});

test("(7a) another user's container on the port: nothing is opened, delivered or booked there", async (t) => {
  const b = await bench(t);
  b.entry("shop", { standing: true });
  const asked = () => b.gate.asked.splice(0).map((a) => a.split(" ")[0]);
  // The port moves on while the container answers an opening: the value stays here, and is given when the request comes again.
  b.gate.spoil = (kind, answer) => { if (kind === "open") b.port = 1; return answer; };
  await b.ask(b.gate.wait(requestId(1)));
  assert.deepEqual([asked(), b.gate.got.length, b.fills().length, b.notices.length], [["open"], 0, 0, 0], "delivered to a port that is no longer this user's");
  b.port = b.at;
  b.gate.spoil = (_k, answer) => answer;
  await b.ask(requestId(1));
  assert.deepEqual([asked(), b.gate.got.length], [["open", "deliver"], 1]);
  // Each question looks the port up again, also in the middle of a row of them.
  store.logRow(b.uid, "fill", { at: b.now, entryId: "shop", site: SITE, requestId: b.gate.wait(requestId(2)), grantId: crypto.randomUUID(), outcome: "sent" });
  b.gate.spoil = (kind, answer) => { if (kind === "outcomes") b.port = 1; return answer; };
  await b.grants.connected(b.uid);
  assert.deepEqual(asked(), ["outcomes"]);
  b.port = b.at;
  b.gate.spoil = (_k, answer) => answer;
  // A container that names somebody else, whatever it answers: no request, no value, no outcome.
  b.names = "somebody-else";
  const [fill] = b.gate.got;
  b.minute();
  await b.outcome(fill, "rejected");
  await b.ask(b.gate.wait(requestId(3)));
  assert.deepEqual([b.gate.got.length, b.fills().map((f) => f.outcome), store.entryOf(b.uid, "shop").rejectedAt], [1, ["sent", "sent"], null]);
  assert.equal((await b.grants.openFor(b.uid, "s", requestId(3))).code, "BACKEND");
  assert.equal((await b.grants.decline(b.uid, requestId(3), null)).code, "BACKEND");
  b.names = b.uid;
  const o = await b.grants.openFor(b.uid, "s", requestId(3));
  assert.equal(o.request.origin, SITE, "the own name is no obstacle");
  b.names = "somebody-else";
  assert.equal((await b.grants.approve(b.uid, "s", o.grant.id, b.seal(o, "shop"), null)).code, "BACKEND");
  assert.equal(b.fills()[0].outcome, "failed", "the other container has no key for it");
});

test("(8) through the real gateway: event, fill, outcome — over a restart; the path is closed from outside; no value in any file", async () => {
  const gw = await prepareSetup();
  const gate = loginGate();
  gw.echo.answer = (req, res) => { if (!req.url.startsWith("/api/login-gate")) return false; gate.answer(req, res); return true; };
  try {
    const keys = await passwordKeys("anchor velvet cactus orbit tulip");
    const { id: uid } = gw.users.createUser({ username: "ada", proof: keys.proof, salt: keys.salt, iterations: keys.iterations });
    gw.users.createUser({ username: "admin", role: "admin", proof: keys.proof, salt: keys.salt, iterations: keys.iterations });
    await gw.start();
    const d = newDevice(gw.base);
    await d.signIn("ada", "anchor velvet cactus orbit tulip");
    assert.equal((await d.createVault(keys)).status, 200);
    const { id } = await d.add({ password: "placeholder-in-transit", standing: { password: "placeholder-in-transit", totp: null } });
    assert.equal((await d.ask("GET", "/api/chats")).status, 200); // wakes the container and its event stream
    await gw.echo.waitForTruthy((e) => e.url === "/api/events");
    // Asks until the row is there; the emergency brake (no deadline) makes a red line of a row that never comes.
    const row = async (check) => {
      const since = Date.now();
      for (;;) {
        const r = (await d.ask("GET", "/gw/vault/log")).json.rows.find((x) => x.kind === "fill");
        if (r && check(r)) return r;
        assert.ok(gw.alive() && Date.now() - since < RIPCORD_MS, `the row never came, last: ${JSON.stringify(r)}\n${gw.log()}`);
        await new Promise((ok) => setImmediate(ok));
      }
    };

    // The value leaves only after its row is there: the backend looks into the log while it takes it.
    let during = null;
    gate.spoil = (kind, answer) => { if (kind === "deliver") during = store.readLog(d.userId).find((r) => r.kind === "fill")?.outcome ?? "no row"; return answer; };
    gw.echo.event({ type: "login-request", id: gate.wait(requestId(1)) });
    const sent = await row((r) => r.outcome === "sent");
    assert.deepEqual([sent.entryId, sent.standing], [id, true]);
    assert.ok(await gw.waitUntil(() => gate.got.length === 1));
    assert.equal(during, "sent");
    assert.deepEqual(gate.got[0].value, { username: "ada", password: "placeholder-in-transit" });

    // The gateway ends before the form is through; the outcome is there when it comes back, and nobody announces it again.
    await gw.drain();
    // Announced while nobody listened: it is on the list of what waits, and answered after the connection.
    gate.wait(requestId(3));
    gate.outcomes.set(requestId(1), [{ grantId: gate.got[0].grantId, status: "signed_in", domains: ["example.com"] }]);
    await gw.start();
    const e = newDevice(gw.base);
    e.cookie = d.cookie;
    d.ask = e.ask;
    assert.equal((await e.ask("GET", "/gw/vault")).status, 200);
    assert.equal((await e.ask("GET", "/api/chats")).status, 200);
    assert.ok(await gw.waitUntil(() => gate.got.length === 2), "a sign-in that was announced during the restart was never answered");
    assert.deepEqual([gate.got[1].id, gate.asked.filter((a) => a === "waiting").length > 0], [requestId(3), true]);
    const first = async () => (await e.ask("GET", `/gw/vault/grants/${gate.got[0].grantId}`)).json;
    assert.deepEqual(await first(), { id: gate.got[0].grantId, requestId: requestId(1), outcome: "signed_in" });
    assert.deepEqual((await e.ask("GET", "/gw/vault")).json.entries[0].domains, ["example.com"]);

    // A person, over HTTP: open, approve once.
    const opened = await e.ask("POST", `/gw/vault/requests/${gate.wait(requestId(2))}/open`, {});
    assert.deepEqual([opened.status, opened.json.candidates.map((c) => c.entryId)], [200, [id]]);
    const { grant, request } = opened.json;
    const sealed = (entryId) => sealFill({ username: "ada", password: "placeholder-by-hand" }, request.publicKey, boundData("fill", { grantId: grant.id, nonce: grant.nonce, origin: request.origin, entryId: entryId ?? "-" }));
    const approve = (entryId) => e.ask("POST", `/gw/vault/grants/${grant.id}/approve`, { entryId, sealed: sealed(entryId) });
    assert.deepEqual([(await approve(id)).code, (await approve(null)).status, (await approve(null)).code], ["VAULT_LOCKED", 200, "GRANT_GONE"], "an entry needs the open vault, a typed value does not");
    assert.equal(gate.got.at(-1).value.password, "placeholder-by-hand");
    assert.equal((await e.ask("POST", `/gw/vault/requests/${requestId(2)}/decline`, {})).status, 200);
    assert.deepEqual(gate.declined, [requestId(2)]);

    // What the container refuses with, all the way to the device.
    for (const [kind, json, expected] of [["open", { code: "NO_FORM", status: "certificate_warning", detail: "bad.example.org" }, [409, "NO_FORM", "certificate_warning", "bad.example.org"]], ["decline", { code: "BUSY" }, [409, "BUSY", undefined, undefined]]]) {
      const as = gate.spoil;
      gate.spoil = (k, answer) => (k === kind ? { status: 409, json } : answer);
      const refused = await e.ask("POST", `/gw/vault/requests/${requestId(2)}/${kind}`, {});
      assert.deepEqual([refused.status, refused.code, refused.json.status, refused.json.detail], expected);
      gate.spoil = as;
    }

    assert.equal((await e.ask("GET", `/gw/vault/grants/${grant.id}`)).json.outcome, "sent");
    assert.equal((await e.ask("GET", `/gw/vault/grants/${crypto.randomUUID()}`)).code, "NOT_FOUND");
    assert.deepEqual([(await e.ask("GET", "/gw/vault/log")).json.rows.find((r) => r.kind === "fill").grantId], [grant.id]);
    // A person without a vault types into the form, and learns what became of it.
    const admin = newDevice(gw.base);
    await admin.signIn("admin", "anchor velvet cactus orbit tulip");
    const own = (await admin.ask("POST", `/gw/vault/requests/${gate.wait(requestId(4))}/open`, {})).json;
    const typed = sealFill({ username: "ada", password: "placeholder-by-hand" }, own.request.publicKey, boundData("fill", { grantId: own.grant.id, nonce: own.grant.nonce, origin: SITE, entryId: "-" }));
    assert.deepEqual((await admin.ask("POST", `/gw/vault/grants/${own.grant.id}/approve`, { entryId: null, sealed: typed })).json, { ok: true, confirmed: true });
    gate.outcomes.set(requestId(4), [{ grantId: own.grant.id, status: "signed_in", domains: [] }]);
    gw.echo.event({ type: "login-outcome", id: requestId(4) });
    for (const since = Date.now(); ;) {
      const { json } = await admin.ask("GET", `/gw/vault/grants/${own.grant.id}`);
      if (json.outcome === "signed_in") break;
      assert.ok(gw.alive() && json.outcome === "sent" && Date.now() - since < RIPCORD_MS, JSON.stringify(json));
    }
    assert.equal((await e.ask("GET", `/gw/vault/grants/${own.grant.id}`)).code, "NOT_FOUND", "a grant of somebody else");

    // The stream still stands, but docker says the container is reachable elsewhere: what comes on it is not answered.
    gw.container(`cbase-u-${uid}`, { port: 1 });
    const before = gate.asked.length, looked = gw.calls().length;
    gw.echo.event({ type: "login-request", id: gate.wait(requestId(5)) });
    assert.ok(await gw.waitUntil(() => gate.asked.length > before || gw.calls().slice(looked).some((c) => c.startsWith("inspect"))), "the port was not looked up");
    for (let i = 0; i < 25; i++) await e.ask("GET", "/gw/env");
    assert.deepEqual(gate.asked.slice(before), [], "asked at a port that is not the container's");
    gw.container(`cbase-u-${uid}`, { port: null });

    // Stopped by an admin while announcements wait their turn: they do not start the container again.
    let release;
    gate.hold = new Promise((r) => { release = r; });
    const asked = gate.asked.length;
    for (let i = 10; i < 15; i++) gw.echo.event({ type: "login-request", id: gate.wait(requestId(i)) });
    assert.ok(await gw.waitUntil(() => gate.asked.length > asked));
    const from = gw.calls().length;
    assert.equal((await admin.ask("POST", `/gw/admin/users/${uid}/stop`, {})).status, 200);
    release();
    gate.hold = null;
    // Every look at the environment asks docker, as a start would first: the queue has had its turn many times over.
    for (let i = 0; i < 25; i++) assert.notEqual((await e.ask("GET", "/gw/env")).json.state, "running", "an announcement started the container again");
    assert.deepEqual([gw.calls().slice(from).filter((c) => /^(start|run) /.test(c)), gate.asked.slice(asked).filter((a) => a.startsWith("open")).length], [[], 1]);

    // From outside, the login gate does not exist — in no spelling.
    const at = gate.opened.length;
    for (const p of ["/api/login-gate", `/api/login-gate/${requestId(1)}/open`, `/api//login-gate/${requestId(1)}/open`, `/api/./login-gate/${requestId(1)}/open`, `/api/x/../login-gate/${requestId(1)}/open`, `/api/x/%2e%2e/login-gate/${requestId(1)}/open`,
      `/api/login%2Dgate/${requestId(1)}/open`, `/api/%6Cogin-gate/${requestId(1)}/open`, `/api/%256Cogin-gate/x`, `/api/Login-Gate/${requestId(1)}/open`, `/api\\login-gate/${requestId(1)}/open`, `//x/api/login-gate/${requestId(1)}/open`, `http://x/api/login-gate/${requestId(1)}/open`]) {
      const answer = await gw.raw(`POST ${p} HTTP/1.1\r\nHost: x\r\nConnection: close\r\nCookie: ${e.cookie}\r\nContent-Length: 2\r\n\r\n{}`);
      assert.match(answer, /^HTTP\/1\.1 404 /, p);
      assert.equal(isGatewayOnly(p), true, p);
    }
    assert.equal(gate.opened.length, at);
    assert.equal(gw.echo.seen.some((s) => /gate/i.test(s.url) && !s.url.startsWith("/api/login-gate/request-") && !(s.m === "PUT" && s.url === BACKEND_ROUTES.owned.path && !s.cookie) && !(s.m === "GET" && s.url === "/api/login-gate" && !s.cookie)), false, "a spelling came through");
    assert.deepEqual(["/api/chats", "/api/login-gates", "/api/files?path=/api/login-gate/x"].map(isGatewayOnly), [false, false, false]);

    await gw.drain();
    for (const f of fs.readdirSync(gw.data).filter((x) => x.startsWith("gateway.db"))) assert.equal(fs.readFileSync(path.join(gw.data, f)).includes("placeholder-in-transit"), false, f);
    assert.equal(/placeholder-(in-transit|by-hand)/.test(gw.log()), false);
  } finally { await gw.end(); }
});

test("the notification names website and user name, in the device's language", () => {
  const use = { grantId: "g1", chatId: "c1", site: "https://shop.example.com:8443", username: "ada\nline", purpose: "login" };
  const en = standingUsed(use, "en"), de = standingUsed(use, "de-DE");
  assert.deepEqual([en.title, en.body, en.data.chatId], ["Login used without asking", "An agent used ada line on shop.example.com:8443.", "c1"]);
  assert.notEqual(de.title, en.title);
  assert.ok(de.body.includes("ada line") && de.body.includes("shop.example.com:8443"));
  assert.notEqual(standingUsed({ ...use, purpose: "code" }, "en").title, en.title);
  assert.equal(standingUsed({ ...use, purpose: "code" }, "de").title, "Einmal-Code ohne R\u00fcckfrage verwendet");
  assert.equal(standingUsed({ ...use, username: "" }, "en").body, "An agent used — on shop.example.com:8443.");
});
