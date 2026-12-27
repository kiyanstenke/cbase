// The search both leak tests go by (vault-leak.test.js, human-leak.test.js): does a secret stand anywhere in what others than the website can read? The counter-test that it finds one is (3) in
// vault-leak.test.js.
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { attachDisplay } from "../electron/server/browsers.js";

// Every way the marker can stand in a file: as it is, in UTF-16, as base64 (at each of the three offsets), as hex.
export function shapes(secret) {
  const b = Buffer.from(secret);
  const base64 = [0, 1, 2].map((n) => Buffer.concat([Buffer.alloc(n), b]).toString("base64").slice(n ? 4 : 0, -4)).map((x) => Buffer.from(x));
  return [b, Buffer.from(secret, "utf16le"), Buffer.from(b.toString("hex")), ...base64];
}
export const holds = (data, secret) => { const b = Buffer.isBuffer(data) ? data : Buffer.from(String(data)); return shapes(secret).some((x) => b.includes(x)); };
/** `more`: further folders to look into. */
export function filesWith(folder, secret, more = []) {
  const found = [];
  let read = 0;
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const at = path.join(dir, e.name);
      if (e.isDirectory()) walk(at);
      else if (e.isFile()) { try { const data = fs.readFileSync(at); read += 1; if (holds(data, secret) || holds(e.name, secret)) found.push(path.relative(folder, at)); } catch { /* gone meanwhile */ } }
    }
  };
  for (const f of [folder, ...more]) if (fs.existsSync(f)) walk(f);
  return { found, read };
}

/** Watches the arguments of every process, the output of the server and what a viewer of `s` hears until `stop` → where the secret turned up. */
export function watch(secret, s) {
  const found = new Set();
  const see = (where, data) => { if (holds(data, secret)) found.add(where); };
  let over = false, samples = 0;
  const processes = (async () => {
    while (!over) {
      await new Promise((r) => { execFile("ps", ["-axww", "-o", "command"], { maxBuffer: 64e6 }, (_e, out) => { see("process arguments", out); samples += 1; setTimeout(r, 20); }); });
    }
  })();
  const real = [process.stdout, process.stderr].map((stream) => [stream, stream.write]);
  for (const [stream, write] of real) stream.write = function (data, ...rest) { see("output of the server", data); return write.call(this, data, ...rest); };
  const conn = { send: (t) => see("event of a viewer", t), sendBinary: (b) => see("event of a viewer", b), buffered: () => 0, close: () => {} };
  const viewer = s && attachDisplay(s.id, conn, { w: 900, h: 700 });
  return {
    see, samples: () => samples,
    stop: async () => { over = true; await processes; for (const [stream, write] of real) stream.write = write; (await viewer)?.close(); return [...found]; },
  };
}
