// The commands on this machine (`cbase-machine stop`) and the running service: one line of JSON there, one or more back, the last with
// `end: true`. Where they meet is the platform's `endpoint`; only the user can open it. That is no protection against programs of the same
// user, and none is claimed: what extends a permission asks the person (runner.js).
//
// A SERVICE THAT WORKS SAYS SO. From the first moment on and every second it sends a sign of life until the answer is there, however long that takes: a person who
// reads a question, Docker that ends its containers. So whoever asks can tell long work from a service that hangs (`Silent`), and does not wait for ever.
import fs from "node:fs";
import net from "node:net";

const LONGEST = 64 * 1024;
const ALIVE_MS = 1_000;
/** So long a service may say nothing; the stop has less patience (stop.js). */
const SILENT_MS = 12_000;

/** Somebody listens, and has said nothing for longer than a working service ever would. */
export class Silent extends Error { constructor() { super("the service does not answer"); this.name = "Silent"; this.code = "SILENT"; } }
/** It ended while it was being asked. */
export class Broke extends Error { constructor() { super("the service ended before it answered"); this.name = "Broke"; this.code = "BROKE"; } }

/** `answer(request, more, gone)` → the last answer; `more(x)` sends one before it; `gone(then?)`: whoever asked does not wait for it any more; `then` runs
 *  the moment they leave. → close() */
export async function listen(address, answer) {
  fs.rmSync(address, { force: true }); // left by a crash; the folder is locked, nobody listens there
  const server = net.createServer({ allowHalfOpen: true }, (socket) => {
    let text = "";
    socket.setEncoding("utf8");
    // `request` below never ends its half by itself: an end means that the program that asked is no more.
    let left = false, then = () => {};
    for (const ev of ["end", "close"]) socket.on(ev, () => { if (!left) { left = true; then(); } });
    const gone = (run) => { if (run) then = run; return left; };
    socket.on("error", () => socket.destroy());
    const send = (x) => { if (socket.writable) socket.write(`${JSON.stringify(x)}\n`); };
    socket.on("data", async function heard(part) {
      text += part;
      if (text.length > LONGEST) { socket.destroy(); return; }
      if (!text.includes("\n")) return;
      socket.off("data", heard);
      send({ alive: true });
      const sign = setInterval(send, ALIVE_MS, { alive: true });
      try { send({ ...(await answer(JSON.parse(text), send, gone)), end: true }); } catch (e) { send({ error: String(e.message), end: true }); } finally { clearInterval(sign); }
      socket.end();
    });
  });
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(address, resolve); });
  try { fs.chmodSync(address, 0o600); } catch { /* no file on this system */ }
  return () => { server.close(); fs.rmSync(address, { force: true }); };
}

/** Asks the service. → its last answer, or null: nobody is listening. `more` gets the ones before it. Throws what the service refuses, `Silent` after `silentMs`
 *  without a sign of life, and `Broke`. */
export function request(address, ask, more = () => {}, { silentMs = SILENT_MS } = {}) {
  return new Promise((resolve, reject) => {
    const socket = net.connect(address);
    let text = "";
    let last = null;
    let clock = null;
    const heard = () => { clearTimeout(clock); clock = setTimeout(() => { reject(new Silent()); socket.destroy(); }, silentMs); };
    heard();
    socket.setEncoding("utf8");
    socket.on("connect", () => socket.write(`${JSON.stringify(ask)}\n`));
    socket.on("data", (part) => {
      heard();
      text += part;
      const lines = text.split("\n");
      text = lines.pop();
      for (const l of lines) { const x = JSON.parse(l); if (x.end) last = x; else if (!x.alive) more(x); }
    });
    socket.on("error", (e) => (clearTimeout(clock), ["ENOENT", "ECONNREFUSED"].includes(e.code) ? resolve(null) : reject(e)));
    socket.on("close", () => { clearTimeout(clock); if (last?.error) reject(new Error(last.error)); else if (last) resolve(last); else reject(new Broke()); });
  });
}
