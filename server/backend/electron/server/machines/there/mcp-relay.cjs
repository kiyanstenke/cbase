// Runs ON the machine: what a CLI there starts as an MCP server (stdio, JSON-RPC, one message per line). The real server runs beside cbase; this
// carries the lines to the host of its run (mcp-host.cjs) and back.
//
//   node mcp-relay.cjs --at <address> --server <name>       CBASE_RUN_KEY in the environment: whose run it is, and nothing more
//
// It outlives the server. When the host goes without a word — cbase started anew while the CLI worked on — it waits for the next one, opens the
// session there with the CLI's own `initialize`, and settles what was open: a question for permission is asked once more (AGAIN: nothing was
// done yet), and so is a call the new host names first of all ({ again: [id] }: it still waited for the yes of a person). A call of any other tool
// is answered with LOST, because nobody knows whether it took effect; everything else only reads and is asked again. Without a connection to cbase
// a call simply waits: the host is there and keeps it.
//
// Both CLIs ask `server/discover` before `initialize` (measured at Claude Code 2.1.354, Codex 0.179.0). It is answered here with "unknown":
// a session opened that way has no `initialize` to open the next one with.
const net = require("node:net");

const arg = (name) => process.argv[process.argv.indexOf(name) + 1];
const hello = JSON.stringify({ key: process.env.CBASE_RUN_KEY || "", server: arg("--server") });
const AGAIN = new Set(["cbase_permission_prompt"]);
const LOST = "The server restarted during this call. Check whether it took effect before you repeat it.";
const MINE = "cbase-relay";

let socket = null;    // the host, once it takes lines
let initialize = null;
let opened = false;   // the CLI has its answer to `initialize`
let initialized = null;
let left = false;
let waitMs = 50;
let again = new Set(); // of the calls that were open: those that had not begun
const open = new Map(); // id of a request of the CLI → { line, n, sent }
const waiting = [];     // notifications nobody has taken yet

const toCli = (o) => process.stdout.write(typeof o === "string" ? `${o}\n` : `${JSON.stringify(o)}\n`);
const idOf = (id) => JSON.stringify(id);
const isRequest = (n) => typeof n?.method === "string" && n.id !== undefined && n.id !== null;

function lines(stream, each) {
  let parts = [];
  stream.setEncoding("utf8");
  stream.on("data", (text) => {
    const pieces = text.split("\n");
    for (let i = 0; i < pieces.length; i++) {
      parts.push(pieces[i]);
      if (i === pieces.length - 1) break;
      const line = parts.join("");
      parts = [];
      if (line.trim()) each(line);
    }
  });
}

function ask(o) { o.sent = true; socket.write(`${o.line}\n`); }
function ready(s) {
  socket = s;
  waitMs = 50;
  for (const [id, o] of [...open]) {
    if (o.sent && o.n.method === "tools/call" && !AGAIN.has(o.n.params?.name) && !again.has(id)) {
      open.delete(id);
      toCli({ jsonrpc: "2.0", id: o.n.id, result: { content: [{ type: "text", text: LOST }], isError: true } });
    } else ask(o);
  }
  for (const line of waiting.splice(0)) s.write(`${line}\n`);
}

function connect() {
  const s = net.connect(arg("--at"));
  s.on("error", () => s.destroy());
  s.on("connect", () => {
    again = new Set();
    s.write(`${hello}\n`);
    if (!opened) { ready(s); return; }
    s.write(`${JSON.stringify({ ...initialize, id: MINE })}\n`);
  });
  lines(s, (line) => {
    let n;
    try { n = JSON.parse(line); } catch { return; }
    if (Array.isArray(n.again)) { again = new Set(n.again.map(idOf)); return; }
    if (n.over === true) { // it ended by itself, as if the CLI had started it
      for (const o of open.values()) toCli({ jsonrpc: "2.0", id: o.n.id, error: { code: -32603, message: "The MCP server has ended." } });
      leave(1);
      return;
    }
    if (n.id === MINE && !n.method) { if (initialized) s.write(`${initialized}\n`); ready(s); return; }
    if (n.id !== undefined && !n.method) {
      const o = open.get(idOf(n.id));
      if (!o) return; // answered already, or taken back
      open.delete(idOf(n.id));
      if (o.n.method === "initialize") opened = true;
    }
    toCli(line);
  });
  s.on("close", () => {
    if (left) return;
    if (socket === s) socket = null;
    setTimeout(connect, waitMs);
    waitMs = Math.min(1_000, waitMs * 2);
  });
}

function leave(code) {
  left = true;
  if (socket) socket.end();
  process.stdout.write("", () => process.exit(code));
}

lines(process.stdin, (line) => {
  let n;
  try { n = JSON.parse(line); } catch { toCli({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }); return; }
  if (n?.method === "server/discover") { if (isRequest(n)) toCli({ jsonrpc: "2.0", id: n.id, error: { code: -32601, message: "Method not found" } }); return; }
  if (n?.method === "initialize") initialize = n;
  if (n?.method === "notifications/initialized") initialized = line;
  if (isRequest(n)) {
    const o = { line, n, sent: false };
    open.set(idOf(n.id), o);
    if (socket) ask(o);
    return;
  }
  // What it takes back is not asked again. The one who has it is told, if it is there.
  if (n?.method === "notifications/cancelled") { const id = idOf(n.params?.requestId); const o = open.get(id); open.delete(id); if (!o?.sent || !socket) return; }
  if (socket) socket.write(`${line}\n`); else if (n?.method !== "notifications/initialized") waiting.push(line);
});
process.stdin.on("end", () => leave(0));
process.stdout.on("error", () => process.exit(0));
for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(signal, () => leave(0));
connect();
