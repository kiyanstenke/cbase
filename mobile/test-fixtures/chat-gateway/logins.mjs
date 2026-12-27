// The container's half of a sign-in an agent waits for, played: the login gate the REAL gateway asks (server/gateway/README.md, "A sign-in in the container") and
// the cards of the chat, made by the backend's own sheet (server/backend/electron/server/vault/wire.js). Used by the UI fixture (vault-gateway.mjs) and by
// web/test/ios-login-gateway.test.mjs. No browser: what the form came to says the test (`outcome`).
import crypto from "node:crypto";
import { cardOf } from "../../../server/backend/electron/server/vault/wire.js";
import { sealTo } from "../../../server/backend/electron/server/vault/sealed.js";
import { fillReceiver } from "../../../server/gateway/vault-device.mjs";

const SITE = "https://shop.example.com";
const id = () => crypto.randomBytes(16).toString("hex");
const send = (res, status, value) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(value)); return true; };
const read = async (req) => { let raw = ""; for await (const part of req) raw += part; return raw ? JSON.parse(raw) : {}; };

/** What a person at the streamed browser is offered, played beside a `gate` from above: `say(event, data)` puts it on the stream (browser-stream.mjs, or the test itself). The request a person begins is one
 *  of the gate like any other, but in no chat: its card goes to nobody. */
export function browserContainer({ gate, browserId, say }) {
  const at = `/api/browsers/${browserId}`;
  let field = null, offer = null, mine = null;
  const own = {
    /** The person stepped into a field. `more`: what differs from a sign-in form of the shop. → its event */
    field(more = {}) {
      field = { id: id(), kind: "login", origin: SITE, topOrigin: SITE, workspaceId: null, projectId: null, rect: { x: 20, y: 80, w: 200, h: 30 }, requestId: null, ...more };
      say("field", field);
      return field;
    },
    noField() { field = null; say("field", { id: null }); },
    /** The website took `password`. */
    offer(password, more = {}) {
      offer = { password, id: id(), kind: "login", origin: SITE, username: "", workspaceId: null, projectId: null, until: Date.now() + 120_000, ...more };
      const { password: _, ...heard } = offer;
      say("offer", heard);
      return heard;
    },
    get stands() { return offer; },
    get request() { return mine; },
    /** What the form came to; `code`: the same request goes on with the one-time code. */
    outcome(status) {
      const c = gate.own(mine);
      if (status === "code_needed") { gate.next(mine, { purpose: "human", fields: ["code"], state: "waiting" }); say("login", { requestId: mine, state: "code", status: null }); return; }
      Object.assign(c, { state: "withdrawn" });
      say("login", { requestId: mine, state: "over", status });
      say("locked", { locked: false });
    },
    async answer(req, res) {
      const path = req.url.split("?")[0], one = /\/offers\/([^/]+)(\/take)?$/.exec(path);
      if (!path.startsWith(`${at}/`)) return false;
      if (path === `${at}/login` && req.method === "POST") {
        const b = await read(req);
        if (!field || b.field !== field.id) return send(res, 409, { error: "GONE", code: "GONE" });
        if (field.requestId) return send(res, 200, { requestId: field.requestId });
        mine = gate.wait({ purpose: "human", fields: field.kind === "new" ? ["new-password"] : field.kind === "code" ? ["code"] : ["username", "password"], origin: field.origin, topOrigin: field.topOrigin, reason: "", limits: field.limits, quiet: true }).requestId;
        return send(res, 200, { requestId: mine });
      }
      if (path === `${at}/login` && req.method === "DELETE") {
        own.gaveUp += 1;
        if (mine) own.outcome(null);
        return send(res, 200, { ok: true });
      }
      if (!one) return false;
      if (!offer || offer.id !== one[1]) return send(res, 410, { error: "OVER", code: "OVER" });
      if (req.method === "DELETE") { offer = null; say("offer", { id: null }); return send(res, 200, { ok: true }); }
      const { password, ...rest } = offer, sealed = sealTo((await read(req)).publicKey, { password }, { offerId: rest.id, origin: rest.origin, username: rest.username });
      if (!sealed) return send(res, 400, { error: "BODY", code: "BODY" });
      offer = null;
      say("offer", { id: null });
      const { origin, username, kind, workspaceId, projectId } = rest;
      return send(res, 200, { sealed, origin, username, kind, workspaceId, projectId });
    },
    gaveUp: 0,
  };
  gate.taken = (request) => { if (request === mine) { say("locked", { locked: true }); say("login", { requestId: mine, state: "filling", status: null }); } };
  return own;
}

/** `publish(card)`: a row and an event of the chat. `announce(event)`: on the container's event stream, which the gateway hears. */
export function loginContainer({ chatId, workspaceId, projectId = null, publish = () => {}, announce = () => {} }) {
  const cards = new Map(); // id → what the backend knows
  const openings = new Map(); // nonce → { requestId, receiver }
  const outcomes = new Map(); // requestId → [{ grantId, status, domains }]
  let clock = Date.now();
  const tick = () => { clock = Math.max(clock + 1, Date.now()); return clock; };
  const card = (c) => cardOf(c);
  const show = (c) => { c.updatedAt = tick(); if (!c.quiet) publish(card(c)); };
  const byRequest = (r) => [...cards.values()].find((c) => c.requestId === r);
  const over = (c) => !card(c).open;
  const gate = {
    /** What arrived, opened with the key of its opening. */
    got: [], declined: [],
    /** `(kind, answer) => answer` lets a test answer something else; `null` breaks the connection. */
    spoil: (_kind, answer) => answer,
    /** `{ code: "NO_FORM", status, detail }` or `{ code: "BUSY" }`: what an opening and a decline are refused with, as long as it stands. The card gets the status, as from the backend. */
    notNow: null,
    cards: () => [...cards.values()].filter((c) => !c.quiet).map(card),
    /** For `browserContainer`. */
    own: (request) => byRequest(request), next: (request, more) => { Object.assign(byRequest(request), more); }, taken: null,
    latest: () => card([...cards.values()].at(-1)),
    /** An agent asks. → the card */
    wait(more = {}) {
      const at = tick(), { quiet = false } = more;
      const c = { id: id(), requestId: id(), state: "waiting", status: null, purpose: "login", fields: ["username", "password"], origin: SITE, topOrigin: SITE, reason: "I need last month's invoices.", account: null,
        chatId, agentId: null, agentName: null, createdAt: at, updatedAt: at, ...more };
      cards.set(c.id, c);
      if (!quiet) publish(card(c));
      announce({ type: "login-request", id: c.requestId });
      return card(c);
    },
    /** What the form came to. `code_needed` after user name and password goes on with a request for the code. */
    outcome(status, { cardId = [...cards.keys()].at(-1), origin = null } = {}) {
      const c = cards.get(cardId), former = c.requestId;
      outcomes.set(former, [...(outcomes.get(former) ?? []), { grantId: gate.got.at(-1)?.grantId, status, domains: [] }]);
      announce({ type: "login-outcome", id: former });
      Object.assign(c, { status, state: "result" });
      if (status === "code_needed" && c.purpose === "login") Object.assign(c, { requestId: id(), purpose: "code", fields: ["code"], state: "needs_code" });
      if (origin) Object.assign(c, { requestId: id(), origin, topOrigin: origin, state: "waiting" });
      show(c);
      return card(c);
    },
    /** Anything else the backend may write: `{ state: "withdrawn" }`. */
    change(more, cardId = [...cards.keys()].at(-1)) { const c = cards.get(cardId); Object.assign(c, more); show(c); return card(c); },
    /** → whether the request was one of these routes. */
    async answer(req, res) {
      const path = req.url.split("?")[0];
      const m = path === "/api/login-gate" ? [path, null, "waiting"] : /^\/api\/login-gate\/([^/]+)\/(open|deliver|decline|outcomes)$/.exec(path);
      const list = /^\/api\/chats\/[^/]+\/logins(?:\/([0-9a-f]{32})\/done)?$/.exec(path);
      if (list?.[1]) {
        const c = cards.get(list[1]);
        if (!c) return send(res, 404, { error: "This sign-in no longer exists" });
        if (over(c) || c.state === "signing_in") return send(res, 409, { error: "This sign-in is already over", card: card(c) });
        c.state = "taken_over";
        show(c);
        return send(res, 200, { card: card(c) });
      }
      if (list) return path.includes(chatId) ? send(res, 200, { cards: gate.cards().filter((c) => c.open) }) : send(res, 200, { cards: [] });
      if (!m) return false;
      const [, request, kind] = m, b = req.method === "POST" ? await read(req) : null;
      const reply = (status, value) => { const a = gate.spoil(kind, { status, value }); if (a) return send(res, a.status, a.value); req.socket.destroy(); return true; };
      if (kind === "waiting") return reply(200, { requestIds: [...cards.values()].filter((c) => !over(c) && c.state !== "signing_in").map((c) => c.requestId) });
      if (kind === "outcomes") return reply(outcomes.has(request) || byRequest(request) ? 200 : 404, { outcomes: outcomes.get(request) ?? [] });
      const c = byRequest(request);
      if (!c) return reply(404, { error: "UNKNOWN" });
      if (over(c)) return reply(410, { error: "OVER" });
      if (c.state === "signing_in") return reply(409, { error: "BUSY" });
      if (gate.notNow && (kind === "open" || kind === "decline")) {
        if (gate.notNow.status) { Object.assign(c, { state: "result", status: gate.notNow.status, detail: gate.notNow.detail ?? null }); show(c); }
        return reply(409, { error: gate.notNow.code, ...gate.notNow });
      }
      if (kind === "open") {
        const receiver = fillReceiver();
        openings.set(b.nonce, { request, receiver });
        return reply(200, { requestId: request, purpose: c.purpose, origin: c.origin, topOrigin: c.topOrigin, workspaceId, projectId, chatId, agentId: c.agentId, reason: c.reason, fields: c.fields, ...(c.fields[0] === "new-password" ? { limits: c.limits ?? null } : {}), publicKey: receiver.publicKey });
      }
      if (kind === "decline") {
        gate.declined.push(request);
        c.state = "declined";
        show(c);
        return reply(200, {});
      }
      const opening = openings.get(b.nonce);
      if (!opening) return reply(410, { error: "NONCE" });
      openings.delete(b.nonce);
      const value = opening.receiver.open(b.sealed, b);
      if (!value) return reply(400, { error: "SEALED" });
      gate.got.push({ requestId: request, grantId: b.grantId, entryId: b.entryId, origin: b.origin, value });
      c.state = "signing_in";
      show(c);
      gate.taken?.(request);
      return reply(200, { accepted: true });
    },
  };
  return gate;
}
