// The backend's half of a sign-in an agent waits for, behind the REAL gateway (server/gateway/gateway-harness.mjs): it says what the browser
// shows, holds the key of every opening, opens what is delivered with it, and reports what the website said.
//   const gate = loginGate(gw);
//   gate.wait("a1", { fields: ["code"], purpose: "code" });     // a request that can be opened
//   gate.got[0].value                                           // the value the container could read
//   gate.said("a1", "signed_in")                                // the outcome of the last delivery, announced to the gateway
import { fillReceiver } from "../../../server/gateway/vault-device.mjs";

const SITE = "https://shop.example.com";
export const REQUEST = (n) => `${n}`.padStart(32, "0");
export function loginGate(gw) {
  const keys = new Map(), outcomes = new Map();
  const gate = {
    requests: new Map(), got: [], declined: [], done: [], opened: 0,
    /** Set by a test: `(kind, answer) => answer`, null = the line breaks. */
    spoil: (_kind, answer) => answer,
    wait(id, over = {}) {
      gate.requests.set(id, { requestId: id, purpose: "login", origin: SITE, topOrigin: SITE, workspaceId: "w1", projectId: "p1", chatId: "chat-1", agentId: null, reason: "", fields: ["username", "password"], ...over });
      return id;
    },
    said(id, status) {
      const { grantId } = gate.got.findLast((g) => g.id === id);
      outcomes.set(id, [...(outcomes.get(id) ?? []), { grantId, status, domains: [] }]);
      gw.echo.event({ type: "login-outcome", id });
    },
  };
  const answer = async (req, res) => {
    const reply = (kind, status, json) => {
      const a = gate.spoil(kind, { status, json });
      if (a === null) return req.socket.destroy();
      res.writeHead(a.status, { "content-type": "application/json" });
      return res.end(JSON.stringify(a.json));
    };
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks)) : null;
    const [, , , id, kind = "waiting"] = req.url.split("/"), request = gate.requests.get(id);
    if (kind === "waiting") return reply(kind, 200, { requestIds: [] });
    if (!request) return reply(kind, 404, {});
    if (kind === "open") { const receiver = fillReceiver(); keys.set(body.nonce, receiver); gate.opened++; return reply(kind, 200, { ...request, publicKey: receiver.publicKey }); }
    if (kind === "deliver") { gate.got.push({ id, grantId: body.grantId, entryId: body.entryId, value: keys.get(body.nonce).open(body.sealed, body) }); return reply(kind, 200, { accepted: true }); }
    if (kind === "decline") { gate.declined.push(id); return reply(kind, 200, {}); }
    return reply(kind, 200, { outcomes: outcomes.get(id) ?? [] });
  };
  gw.echo.answer = (req, res) => { if (!req.url.startsWith("/api/login-gate")) return false; void answer(req, res); return true; };
  return gate;
}
