// The bench of the vault tests: the REAL gateway, the backend's login gate by the contract, and one Mac per memory file. The Secure Enclave
// is a software key here (`touch`), the clock and the timers are the test's, the network is fetch.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { asReleased, prepareSetup, RELEASED } from "../../server/gateway/gateway-harness.mjs";
import { fillReceiver, newDevice } from "../../server/gateway/vault-device.mjs";
import { deviceMemory } from "../vault/memory.js";
import { createVault } from "../vault/vault.js";

export const OLD = RELEASED.password, WORDS = "anchor velvet cactus orbit tulip", OTHER = "marble lantern willow copper island";
export const SHOP = "https://shop.example.com";
export const REQUEST = (n) => `request-${String(n).padStart(12, "0")}`;
export const everywhere = [{ kind: "all", id: "" }];
export const shop = (more = {}) => ({ id: crypto.randomUUID(), rev: 0, sites: [SHOP], username: "ada", password: "placeholder-shop", note: "", totp: null, scopes: everywhere, ...more });

/** A software key in place of the Secure Enclave. `touch.answer`: what a finger would do — "ok", an error of the helper, or a promise. */
function softEnclave() {
  const touch = {
    biometry: "ready", answer: "ok", reasons: [], stopped: 0,
    state: async () => touch.biometry,
    async create() { const k = crypto.createECDH("prime256v1"); k.generateKeys(); return { blob: k.getPrivateKey("base64url"), publicKey: k.getPublicKey("base64url") }; },
    async agree({ blob, publicKey, reason }) {
      touch.reasons.push(reason);
      const answer = await touch.answer;
      if (answer !== "ok") return { error: answer };
      const k = crypto.createECDH("prime256v1");
      k.setPrivateKey(Buffer.from(blob, "base64url"));
      return { secret: k.computeSecret(Buffer.from(publicKey, "base64url")).toString("base64url") };
    },
    stop() { touch.stopped++; },
  };
  return touch;
}

/** The backend's login gate by the contract, as far as this app comes to see it. */
function loginGate(gw) {
  const gate = { requests: new Map(), got: [], declined: [], hold: null, refuse: null }; // `hold(what, id)`: true = this answer never comes; `refuse(what)`: the refusal it gives
  gw.echo.answer = (req, res) => {
    if (req.url === "/api/workspaces") { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify([{ id: "w1", name: "Webshop", secret: "x", projects: [{ id: "p1", name: "Storefront" }] }])); return true; }
    const m = /^\/api\/login-gate(?:\/([^/]+)\/(open|deliver|decline|outcomes))?$/.exec(req.url);
    if (!m) return false;
    (async () => {
      const parts = [];
      for await (const p of req) parts.push(p);
      const body = parts.length ? JSON.parse(Buffer.concat(parts)) : {};
      const reply = (status, json) => { if (gate.hold?.(m[2], m[1], status)) return; res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(json)); };
      const r = gate.requests.get(m[1]);
      if (!m[1]) return reply(200, { requestIds: [] });
      if (!r) return reply(404, {});
      const no = gate.refuse?.(m[2]);
      if (no) return reply(409, no);
      if (m[2] === "open") { r.keys.set(body.nonce, fillReceiver()); return reply(200, { requestId: m[1], ...r.asks, publicKey: r.keys.get(body.nonce).publicKey }); }
      if (m[2] === "deliver") {
        gate.got.push({ id: m[1], value: r.keys.get(body.nonce).open(body.sealed, body), origin: body.origin });
        if (r.status) r.outcomes.push({ grantId: body.grantId, status: r.status, domains: [], ...(r.detail === undefined ? {} : { detail: r.detail }) }); // null: not known yet
        reply(200, { accepted: true });
        gw.echo.event({ type: "login-outcome", id: m[1] });
        return undefined;
      }
      if (m[2] === "outcomes") return reply(200, { outcomes: r.outcomes });
      gate.declined.push(m[1]);
      return reply(200, {});
    })();
    return true;
  };
  gate.wait = (n, asks = {}, status = "signed_in", detail = undefined) => {
    gate.requests.set(REQUEST(n), { asks: { purpose: "login", origin: SHOP, topOrigin: SHOP, workspaceId: "w1", projectId: "p1", chatId: "c1", agentId: "main", reason: "needs the shop", fields: ["username", "password"], ...asks }, status, detail, keys: new Map(), outcomes: [] });
    return REQUEST(n);
  };
  return gate;
}

/** One Mac: the window's vault with a memory file, a cookie jar and everything it sent. `answer` stands in for the server, `change` spoils
 *  what it says, `lose(method, target)` lets a request arrive and drops its answer. */
function mac(gw, name, more = {}) {
  let cookie = "", clock = Date.now(), timers = [], again = [];
  const file = path.join(gw.tmp, `${name}.json`), events = [], sent = [], touch = softEnclave();
  const m = {
    /** The session ends, as after a sign-out elsewhere. */
    signOut() { cookie = ""; },
    /** The cookies of the app, which the main window shares: its session, or the one it has from before. */
    get cookie() { return cookie; }, set cookie(v) { cookie = v; },
    file, events, sent, touch, answer: null, change: null, after: null, lose: null, saveTo: null, asked: null,
    pass(ms) { clock += ms; for (const t of timers.filter((x) => x.at <= clock && !x.off)) { t.off = true; t.fn(); } },
    /** The Mac sleeps: the clock goes on, no timer runs. */
    sleep(ms) { clock += ms; },
    get open() { return timers.filter((t) => !t.off).length; },
  };
  const request = async (method, target, body, headers = {}) => {
    sent.push({ method, target, body, headers });
    const spoiled = await m.answer?.(method, target, body);
    if (spoiled) return spoiled;
    // Never rejects, like the real one (window.js gatewayRequest): no answer is status 0.
    const r = await fetch(`${gw.base}${target}`, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { "content-type": "application/json", "x-cbase-client": "mac/0.16.0; api=3", ...(cookie ? { cookie } : {}), ...headers } }).catch(() => null);
    if (!r) return { status: 0, json: null };
    if (r.headers.get("set-cookie")) cookie = r.headers.get("set-cookie").split(";")[0];
    const json = await r.json().catch(() => null);
    if (target === "/gw/vault") m.me ??= json?.userId ?? null; // where a page and not the test asked for the state
    await m.after?.(method, target);
    const lost = m.lose?.(method, target); // a number: the page of something in between that has no answer either
    if (lost) return { status: lost === true ? 0 : lost, json: null };
    return { status: r.status, json: m.change?.(method, target, json) ?? json };
  };
  m.request = request;
  m.vault = createVault({
    server: new URL(gw.base), request, memory: deviceMemory(file), helper: touch, clipboard: { copy: async (text) => { m.clip = text; return true; } },
    emit: (event, data) => { events.push([event, data]); m.onEvent?.(event, data); }, saveFile: async () => m.saveTo, now: () => clock,
    // The question for the outcome repeats in m.outcome instead of after two seconds; every other timer is the test's.
    later: (fn, ms) => { if (ms === 2_000) { again.push(fn); return {}; } const t = { fn, at: clock + ms, off: false }; timers.push(t); return t; },
    stop: (t) => { if (t) t.off = true; }, ...more,
  });
  /** Asks like the page: with the account of the last state it got, unless the test names one. */
  m.me = null;
  // The state a form stands on: which `accessRev` a login had when it was last shown with this revision. A test names another one itself.
  const forms = new Map();
  const formOf = (action, { id, rev }) => {
    if (action === "standing") return forms.get(id) ?? {};
    return action === "save" && rev > 0 ? { accessRev: forms.get(`${id} ${rev}`) ?? 1 } : {};
  };
  m.names = {}; // the name on the row of each login, which goes along with the choice
  m.call = async (action, args = {}) => {
    const named = action === "approve" ? { username: m.names[args.entryId] } : {}, r = await m.vault.call(action, { userId: action === "state" ? null : m.me, ...named, ...formOf(action, args), ...args }), s = r.state ?? r;
    for (const e of s.entries ?? []) { const { rev, accessRev } = e; forms.set(e.id, { rev, accessRev }); forms.set(`${e.id} ${rev}`, accessRev); }
    if (r.ok && s.user) m.me = s.user.id;
    for (const c of r.request?.candidates ?? []) m.names[c.id] = c.username;
    return r;
  };
  /** What stands on the screen after "request": its ids go along with every answer. */
  m.ask = async (id) => { const { request: r } = await m.do("request", { id }); m.asked = { requestId: r.id, grantId: r.grantId }; return r; };
  m.do = async (action, args) => { const r = await m.call(action, args); assert.equal(r.ok, true, `${action}: ${r.code} ${JSON.stringify(r)}`); return r; };
  m.no = async (code, action, args) => { const r = await m.call(action, args); assert.deepEqual([r.ok, r.code], [false, code], `${action}: ${JSON.stringify(r)}`); return r; };
  /** What the window hears of request `n`. Only in here the vault asks again for an outcome it does not know yet, once per turn: the gateway
   *  knows after a few dozen questions, or it never does. */
  m.outcome = async (n) => {
    const known = () => events.find(([e, d]) => e === "outcome" && d.requestId === REQUEST(n));
    // Counted are the questions, not the turns: those pass while the vault still derives a key or the gateway has not answered yet.
    for (let asked = 0; !known();) {
      assert.ok(gw.alive(), gw.log());
      assert.ok(asked < 50_000, `no outcome of request ${n}`);
      for (const ask of again.splice(0)) { asked += 1; ask(); }
      await new Promise((r) => setImmediate(r));
    }
    return known()[1];
  };
  return m;
}

/** A gateway with the account "ada", whose password an administrator set in readable form. */
export async function bench(fn) {
  const gw = await prepareSetup(), macs = [];
  try {
    const gate = loginGate(gw);
    gw.users.createUser({ username: "root", role: "admin", password: OLD });
    await gw.start();
    const root = newDevice(gw.base);
    await root.signIn("root", OLD);
    assert.equal((await root.ask("POST", "/gw/admin/users", { username: "ada", role: "user", password: OLD })).status, 201);
    await fn({ gw, gate, root, mac: (name, more) => { const m = mac(gw, name, more); macs.push(m); return m; } });
  } finally {
    for (const m of macs) m.vault.close(); // a test that fails leaves one asking for an outcome for ever
    await gw.end();
  }
}
/** The same gateway on the day of the update: its database is the one 0.15.1 wrote, with "ada" signed in. `cookie`: that session. */
export async function benchOfTheUpdate(fn) {
  const gw = await prepareSetup({ before: asReleased }), macs = [];
  try {
    const gate = loginGate(gw);
    await gw.start();
    const cookie = `cbase_gw=${RELEASED.token}`;
    await fn({ gw, gate, cookie, mac: (name, more) => { const m = mac(gw, name, more); m.cookie = cookie; macs.push(m); return m; } });
  } finally {
    for (const m of macs) m.vault.close();
    await gw.end();
  }
}
/** Another person on the same server, with a vault of their own. `mac`: a Mac of theirs, open. */
export async function somebodyElse(root, mac) {
  assert.equal((await root.ask("POST", "/gw/admin/users", { username: "bob", role: "user", password: OLD })).status, 201);
  await mac.do("signIn", { username: "bob", password: OLD });
  await mac.do("state");
  await mac.do("setUp", { current: OLD, password: OTHER });
  return mac;
}
/** Signed in, vault set up, open. */
export async function ready(m) {
  await m.do("signIn", { username: "ada", password: OLD });
  await m.do("state");
  return m.do("setUp", { current: OLD, password: WORDS });
}

// ── What several of the test files look at ──
export const NEW = { origin: "https://new.example.com", topOrigin: "https://new.example.com" };
export const isPut = (method, target) => method === "PUT" && /\/entries\/[^/]+$/.test(target);
/** A second device of the same account, open. */
export async function second(device, password = WORDS) {
  const b = device("two");
  await b.do("signIn", { username: "ada", password });
  await b.do("state");
  await b.do("unlock", { password });
  return b;
}
export const claims = (id, flags) => (method, t, json) => (method === "GET" && t === "/gw/vault" ? { ...json, entries: json.entries.map((e) => (e.id === id ? { ...e, ...flags } : e)) } : json);
export const readable = (m) => m.sent.filter((r) => r.method === "PUT" && (r.body?.standing || /standing$/.test(r.target)));
export const kept = (m) => Object.values(JSON.parse(fs.readFileSync(m.file, "utf8")).servers)[0];
export const readableSent = (m, ...words) => m.sent.filter((r) => words.some((w) => JSON.stringify(r.body ?? null).includes(JSON.stringify(w)))).map((r) => r.target);
export const signedInAs = async (m) => (await m.request("GET", "/gw/info")).json?.user?.username ?? null; // the main window, by the cookies they share
