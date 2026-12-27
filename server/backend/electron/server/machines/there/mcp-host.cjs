// Runs ON the machine (started by ../mcp-host.js with `node -e`, purpose "mcp"): the place where the relays of one run meet the server. It
// listens where the service says (CBASE_ENDPOINT, the same for every host of a run, so the relays find the one of the next server run) and
// carries lines both ways. It understands none of them. One JSON object per line:
//
//   out   { ready, node }            it listens at `ready`; `node`: the program that runs it, which runs the relays too
//         { c, open: "<server>" }    a relay is there for this MCP server; `c` counts them
//         { c, m: "<line>" }         a line of its CLI        { c, end: true }   it is gone
//   in    { c, m: "<line>" }         a line for its CLI       { c, over: true }  the MCP server has ended: the relay ends too
//
// A relay says first { key, server }; the key is CBASE_RUN_KEY of the run. Whoever does not know it is not answered.
const fs = require("node:fs");
const net = require("node:net");

const { CBASE_ENDPOINT: address, CBASE_RUN_KEY: key } = process.env;
const LONGEST = 256 * 1024 * 1024;
const open = new Map();
let count = 0;

const lines = (stream, each, tooLong) => {
  let parts = [];
  let size = 0;
  stream.setEncoding("utf8");
  stream.on("data", (text) => {
    const pieces = text.split("\n");
    for (let i = 0; i < pieces.length; i++) {
      parts.push(pieces[i]);
      size += pieces[i].length;
      if (i === pieces.length - 1) break;
      const line = parts.join("");
      parts = []; size = 0;
      if (line.trim()) each(line);
    }
    if (size > LONGEST) tooLong();
  });
};
// What the service cannot take now waits in the programs that write it.
const say = (o) => {
  if (process.stdout.write(`${JSON.stringify(o)}\n`)) return;
  for (const s of open.values()) s.pause();
  process.stdout.once("drain", () => { for (const s of open.values()) s.resume(); });
};

const server = net.createServer((socket) => {
  let c = 0;
  socket.on("error", () => socket.destroy());
  lines(socket, (line) => {
    if (c) { say({ c, m: line }); return; }
    let hello = null;
    try { hello = JSON.parse(line); } catch { /* a stranger */ }
    if (!key || hello?.key !== key || typeof hello.server !== "string") { socket.destroy(); return; }
    c = ++count;
    open.set(c, socket);
    say({ c, open: hello.server });
  }, () => socket.destroy());
  socket.on("close", () => { if (open.delete(c)) say({ c, end: true }); });
});
// The host of the server run before may still hold the address for a moment.
server.on("error", (e) => {
  if (e.code !== "EADDRINUSE") { process.stderr.write(`${e.message}\n`); process.exit(1); }
  setTimeout(listen, 50);
});
function listen() {
  try { fs.rmSync(address, { force: true }); } catch { /* no file on this system */ }
  server.listen(address, () => {
    try { fs.chmodSync(address, 0o600); } catch { /* no file on this system */ }
    say({ ready: address, node: process.execPath });
  });
}

lines(process.stdin, (line) => {
  const { c, m, over } = JSON.parse(line);
  const socket = open.get(c);
  if (!socket) return;
  if (m !== undefined) socket.write(`${m}\n`);
  if (over) socket.end(`${JSON.stringify({ over: true })}\n`);
}, () => process.exit(1));
process.stdin.on("end", () => process.exit(0));
if (address) listen(); else { process.stderr.write("no CBASE_ENDPOINT: the service on this machine is too old\n"); process.exit(1); }
