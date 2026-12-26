// A bare client of the browser gate for tests: what an agent's Playwright MCP is to cbase, without Playwright.
import { EventEmitter } from "node:events";
import WebSocket from "ws";

/** A client on a gate in this process, without a server: the same as below. */
export async function gateClient(gate, options = {}) {
  const inside = new EventEmitter(), outside = new EventEmitter();
  let closed = false;
  Object.assign(inside, {
    bufferedAmount: 0,
    send: (t) => outside.emit("message", t),
    ping: () => setImmediate(() => inside.emit("pong")),
    close: (code, reason) => { if (closed) return; closed = true; setImmediate(() => { outside.emit("close", code, reason); inside.emit("close"); }); },
  });
  Object.assign(outside, { send: (t) => inside.emit("message", t), close: () => inside.close(1000, "") });
  gate.accept(inside, options);
  return client(outside);
}
/** Connect to `ws://…/api/browsers/cdp/<ticket>`. A refusal throws with `status` and the reason the server gave. */
export async function cdpClient(url, { headers = {} } = {}) {
  const ws = new WebSocket(url, { headers, perMessageDeflate: false });
  const line = client(ws);
  await new Promise((resolve, reject) => {
    ws.on("open", resolve);
    ws.on("error", reject);
    ws.on("unexpected-response", (_req, res) => {
      let text = "";
      res.on("data", (d) => { text += d; }).on("end", () => reject(Object.assign(new Error(text || `HTTP ${res.statusCode}`), { status: res.statusCode })));
    });
  });
  return line;
}
function client(ws) {
  const open = new Map(), events = [], waiting = new Set();
  let seq = 0;
  const closed = new Promise((r) => ws.on("close", (code, reason) => { for (const p of open.values()) p.reject(new Error("closed")); r({ code, reason: String(reason) }); }));
  ws.on("message", (raw) => {
    const m = JSON.parse(raw);
    if (m.id === undefined) { events.push(m); for (const see of [...waiting]) see(); return; }
    const p = open.get(m.id);
    open.delete(m.id);
    if (m.error) p?.reject(Object.assign(new Error(m.error.message), { code: m.error.code })); else p?.resolve(m.result);
  });
  const send = (method, params = {}, sessionId = undefined) => new Promise((resolve, reject) => {
    const id = ++seq;
    open.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params, sessionId }));
  });
  const event = (match) => new Promise((resolve) => {
    const see = () => { const e = events.find(match); if (e) { waiting.delete(see); resolve(e); } };
    waiting.add(see);
    see();
  });
  const attach = async (targetId) => (await send("Target.attachToTarget", { targetId, flatten: true })).sessionId;
  const pages = async () => (await send("Target.getTargets")).targetInfos.filter((t) => t.type === "page");
  const evaluate = async (sessionId, expression) => {
    const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }, sessionId);
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  return { ws, send, event, events, attach, pages, evaluate, closed, close: () => ws.close() };
}
