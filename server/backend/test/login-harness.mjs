// For the tests of the sign-ins agents wait for (login-*.test.js): the browser half, scripted, and a person at the gateway's place.
// The real browser half docks on at electron/server/vault/seam.js; these tests put their own in its place.
import crypto from "node:crypto";
import { boundData, sealFill } from "../../gateway/vault-crypto.js";
import { loginBrowser, setLoginBrowser } from "../electron/server/vault/seam.js";

export const SHOP = "https://shop.example.com";
export const SECRET = "placeholder-secret-7Q";
/** What `measure` sees: a form with user name and password. */
export const form = (over = {}) => ({ browser: "b1", url: `${SHOP}/sign-in?token=placeholder-in-url`, origin: SHOP, topOrigin: SHOP, fields: ["username", "password"], ...over });

/**
 * The stand-in. `seen(target)` → what `measure` answers (default: one form per agent); `outcome(request, value)` → what `fill` answers.
 * `measured`, `filled`: the calls so far; `ended`: what `settled` was told, as `[chat|agent, origin, done, was the browser still held]`; `held`: sign-ins whose browser is kept, as `chat|agent`.
 */
export function standIn({ seen = (t) => form({ browser: `${t.chatId}|${t.agentId}` }), outcome = () => ({ status: "signed_in", domains: ["example.com"] }) } = {}) {
  const half = {
    seen, outcome, measured: [], filled: [], ended: [], held: new Set(),
    async measure(target) { half.measured.push(target); return half.seen(target); },
    async fill(request, value) { half.filled.push({ request, value: { ...value } }); return half.outcome(request, value); },
    async settled(target, origin, done) { const key = `${target.chatId}|${target.agentId}`; half.ended.push([key, origin, done, half.held.has(key)]); },
    hold(target) { const key = `${target.chatId}|${target.agentId}`; half.held.add(key); return () => half.held.delete(key); },
  };
  return half;
}

/** The switch on, with this browser half, for the time of `fn`; without one a server that starts meanwhile registers its own. */
export async function withLogin(half, fn) {
  const before = process.env.CBASE_CONTAINER, other = loginBrowser();
  process.env.CBASE_CONTAINER = "1";
  setLoginBrowser(half);
  try { return await fn(half); } finally {
    setLoginBrowser(other);
    if (before === undefined) delete process.env.CBASE_CONTAINER; else process.env.CBASE_CONTAINER = before;
  }
}

/** The gateway's place against a backend at `base`: opens a request, seals a value to it, delivers it. */
export function gatewayAt(base) {
  const ask = async (method, path, body) => {
    const r = await fetch(`${base}/api/login-gate${path}`, { method, headers: { "content-type": "application/json", connection: "close" }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, json: await r.json() };
  };
  const g = {
    ask,
    waiting: async () => (await ask("GET", "")).json.requestIds,
    async open(id) { const nonce = crypto.randomBytes(32).toString("base64url"); return { nonce, ...(await ask("POST", `/${id}/open`, { nonce })) }; },
    /** The body of a delivery to an opening; `over` changes what is said, `bound` what the value is sealed for. */
    sealed(o, value = { username: "ada", password: SECRET }, { over = {}, bound = {} } = {}) {
      const said = { grantId: crypto.randomUUID(), nonce: o.nonce, origin: o.json.origin, entryId: "-", ...over };
      return { ...said, sealed: sealFill(value, o.json.publicKey, boundData("fill", { ...said, ...bound })) };
    },
    async deliver(id, body) { return { grantId: body.grantId, ...(await ask("POST", `/${id}/deliver`, body)) }; },
    /** A person approves: open and deliver. */
    async approve(id, value) { return g.deliver(id, g.sealed(await g.open(id), value)); },
    decline: (id) => ask("POST", `/${id}/decline`, {}),
    outcomes: async (id) => (await ask("GET", `/${id}/outcomes`)).json.outcomes,
  };
  return g;
}
