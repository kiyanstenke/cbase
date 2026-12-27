// A connected machine and an iPhone in Node, for the tests of the gateway: keys, signatures and requests as the service (machine/) and the app
// make them. What they compute comes from machine/approval.js itself, so a gateway that reads another form turns red here. Not a .test.js.
import crypto from "node:crypto";
import http from "node:http";
import { approvalBody, approverMac, judge, requestText } from "../../machine/approval.js";

export const PLATFORM = Object.freeze({ os: "testos", arch: "arm64", name: "Test 1" });

/** A P-256 key: `publicKey` as the contract writes it, `sign(text)` → DER, base64. */
export function newKey() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
  const { x, y } = publicKey.export({ format: "jwk" });
  return {
    publicKey: Buffer.concat([Buffer.from([4]), Buffer.from(x, "base64url"), Buffer.from(y, "base64url")]).toString("base64"),
    sign: (text) => crypto.sign("sha256", Buffer.from(text, "utf8"), privateKey).toString("base64"),
  };
}
/** A signed request: `signed("session", { id, key })`; `at` and `nonce` may be given. */
export function signed(purpose, { id, key }, { at = Date.now(), nonce = crypto.randomBytes(16).toString("base64url") } = {}) {
  return { id, at, nonce, signature: key.sign(requestText(purpose, { id, at, nonce })) };
}

/** `ask(method, path, body, headers)` → `{ status, json, text }` against `gw` (gateway-harness.mjs). */
export const asker = (gw, cookie = null) => async (method, path, body, headers = {}) => {
  const r = await fetch(`${gw.base}${path}`, {
    method, headers: { ...(cookie ? { cookie } : {}), ...(body === undefined ? {} : { "content-type": "application/json" }), connection: "close", ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await r.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: r.status, json, text };
};

/** A machine paired by click for the user of `as` (an asker with a cookie). `session(more)`: what it asks for, answered; it reports what it knows. */
export async function pairedMachine(gw, as, { name = "Desk", platform = PLATFORM } = {}) {
  const opened = (await as("POST", "/gw/machines/pairings", {})).json;
  const key = newKey();
  const ask = asker(gw);
  const { json } = await ask("POST", "/gw/machine/pair", { pairing: opened.pairing, secret: opened.secret, name, platform, version: "1.0.0", publicKey: key.publicKey });
  const m = {
    id: json.id, key, ask, name: json.name,
    // What the machine has noted itself: permissions, iPhones it knows, its stop.
    confirmed: [], phones: [], used: [], stopId: null,
    session: async (more = {}) => (await ask("POST", "/gw/machine/session", { ...signed("session", m), live: 0, log: null, confirmed: m.confirmed, approvers: m.phones.map((p) => p.id), stopId: m.stopId, ...more })).json,
    wish: (purpose, more = {}) => ask("POST", `/gw/machine/${purpose}`, { ...signed(purpose, m), ...more }),
    /** Started again at the machine, as the service does it: a stop from here gets its name first. */
    async startAgain() {
      if ((await m.session()).state === "stopped" && m.stopId === null) { m.stopId = `stop-${crypto.randomUUID()}`; await m.session(); }
      const stopId = m.stopId ?? "none";
      m.stopId = null;
      return m.wish("start", { stopId });
    },
    /** The verdict of the machine over what a session brought: exactly the one of the service. */
    judge: (answer) => answer.approvals.map((a) => judge(a, { machine: m.id, now: Date.now(), approvers: m.phones.map((p) => ({ id: p.id, publicKey: p.publicKey })), wishes: answer.grants ?? [], used: m.used, stopId: m.stopId })),
  };
  return m;
}
/** An iPhone that scanned the machine's code with `secret`. */
export function newPhone(machine, { name = "Test iPhone", secret = crypto.randomBytes(32) } = {}) {
  const key = newKey();
  return {
    name, secret, publicKey: key.publicKey, enrol: { name, publicKey: key.publicKey, mac: approverMac(secret, { machine: machine.id, publicKey: key.publicKey, name }) },
    approve(approver, what) { const body = approvalBody({ machine: machine.id, at: Date.now(), ...what }); return { approver, body, signature: key.sign(body) }; },
  };
}

/** The channel as the machine opens it: → { status, socket|null }; the socket is open after a 101. */
export function openChannel(gw, token, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: "127.0.0.1", port: gw.port, path: "/gw/machine/channel", agent: false,
      headers: { connection: "Upgrade", upgrade: "websocket", "sec-websocket-version": "13", "sec-websocket-key": Buffer.alloc(16, 1).toString("base64"), ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
    });
    req.on("upgrade", (res, socket) => { socket.on("error", () => {}); const closed = new Promise((r) => socket.once("close", r)); resolve({ status: res.statusCode, socket, closed }); });
    req.on("response", (res) => { res.resume(); resolve({ status: res.statusCode, socket: null }); });
    req.on("error", reject);
    req.end();
  });
}
