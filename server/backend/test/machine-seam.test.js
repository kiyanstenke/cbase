// The seam of a connected machine: a chat's run goes through the one start function (runtime/inProject.js) to the machine, and nothing of this
// server goes along — no path, no secret, no process number.
//
// SABOTAGE (each seen red; the names are those of the tests):
//   runtime/onMachine.js   a name out of KEPT_HERE → "a start there …", "no secret …"; `below` without the separator → "a start there …";
//                          an attaching start that names the program of the turn → "a process found again …"
//                          a long program text left in the arguments, the env of `envEmpty` dropped, `stdio` not heeded → "what a caller asks …"
//                          AGENTS empty → "a start there …"
//   machines/channel.js    `p.away(lost)` out → "what was asked when the connection broke …"
//   machines/process.js    `#goOn` without the size → "a terminal keeps its size …"
//   machines/run.js        the system prompt stays an argument → "no secret …"
//   machines/process.js    `autoDestroy: false` out → "what the machine never got …"; `back` keeps the old position → the same, "every
//                          byte once …"; `#goOn` without the wish → "what the machine never got …"; `sendStart` without `#there` → "stopped
//                          before the machine answered …"; `paused` without `#making` → "a journal that is full …"; `kill` without
//                          `lostThere` → "a process whose end cannot be proved …"
//   machines/process.js    `withdraw` without `#deaf`, or `back` that forgets it → "what its caller gave up …"
//   machines/process.js    `started` makes no difference for a service → "a service found again …"
//   machines/channel.js    the fence not asked, any name taken → "the channel opens only …"
//   connectors/codex.js    every "stream disconnected …" counts as lost → "codex: only what broke on the way …"
//   machines/channel.js    hands the words of the machine on → "a machine with too little free space …"
//   connectors             no look at `run.away`; the order written to a process found again → "a process found again …"
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import { EventEmitter } from "node:events";
import net from "node:net";
import path from "node:path";
import { PassThrough } from "node:stream";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { runChatClaude } from "../electron/server/providers/connectors/claude.js";
import { runChatCodex } from "../electron/server/providers/connectors/codex.js";
import { inProject, inProjectCall } from "../electron/server/runtime/inProject.js";
import { refusedThere, setMachineSeam } from "../electron/server/runtime/onMachine.js";
import { commandRun } from "../electron/server/runtime/git-run.js";
import { terminalThere } from "../electron/server/machines/terminal.js";
import { machineOnline, startOnMachine } from "../electron/server/machines/channel.js";
import { MachineProcess } from "../electron/server/machines/process.js";
import { LIMITS, PROGRAMS, decodeData } from "../electron/server/machines/protocol.js";
import { placeOfTurn } from "../electron/server/machines/adopt.js";
import { instanceFromIdentifier } from "../electron/server/runs/instance.js";
import { setBackendAccess } from "../electron/server/runs/backend-access.js";
import { waitForTruthy } from "./agent-harness.mjs";
import { MACHINE, withChatThere } from "./machine-bench.mjs";
import { watchBackend } from "./machine-harness.mjs";

const THERE = Object.freeze({ kind: "machine", machineId: MACHINE, copyId: "abc", workspaceId: "ws", projectId: "shop", instance: "machine-abc", identifier: "shop/machine-abc", root: "/work", paths: "posix" });

test("a start there names a program of the machine and carries only the caller's values", () => {
  const starts = [];
  setMachineSeam({ start: (inst, frame, o) => { starts.push({ inst, frame, o }); return {}; }, programs: PROGRAMS });
  try {
    const env = { ...process.env, MINE: "1", PATH: "/server/bin", CODEX_HOME: "/server/codex", CBASE_TOKEN: "secret", CBASE_AIRLOCK: "secret", CBASE_LFS_PASS: "secret", CBASE_MCP_HEADER_0_X_AUTHORIZATION: "secret" };
    delete env.HOME;
    inProject(THERE, process.execPath, ["-e", "1"], { cwd: "/work/sub", env });
    inProject(THERE, "nice", ["-n", "10", process.env.CLAUDE_BIN || "claude", "-p"], { env: process.env, purpose: "terminal" });
    inProject(THERE, "/work/node_modules/.bin/prettier", []);
    const [a, b, c] = starts.map((s) => s.frame);
    assert.deepEqual([a.program, a.args, a.cwd, a.low, a.purpose, a.projectId, a.workspaceId], ["node", ["-e", "1"], "/work/sub", false, "tool", "shop", "ws"]);
    assert.equal(a.env.MINE, "1");
    assert.deepEqual(Object.entries(a.env).filter(([k, v]) => v === "secret" || v.startsWith("/server") || k === "HOME"), []);
    assert.deepEqual([b.program, b.args, b.low, b.cwd], ["claude", ["-p"], true, "/work"]);
    assert.equal(c.program, "/work/node_modules/.bin/prettier");
    assert.notEqual(a.key, b.key);
    for (const cli of ["claude", "codex"]) assert.throws(() => inProject(THERE, cli, ["-p"], { env: process.env }), { code: "MACHINE_PLACE", status: 409, machine: true }, "an agent nobody prepared for the machine");
    for (const p of ["/usr/bin/python3", "/workshop/run"]) assert.throws(() => inProject(THERE, p, []), /no program for a connected machine/);
    assert.throws(() => inProject(THERE, "git", [], { service: { log: "x" } }), /no detached service/);
    assert.equal(starts.length, 3, "what is refused is not started");
  } finally { setMachineSeam(null); }
  assert.throws(() => inProject(THERE, "git", []), /without a seam/);
});

test("what a caller asks for goes along: a long program text once, an empty value, its purpose and deadline, no input where none is given", () => withChatThere("claude", async (b) => {
  const inst = instanceFromIdentifier(`~/machine-${b.copy.id}`);
  const long = `process.stdout.write(JSON.stringify([process.argv.slice(1), process.env.EMPTY === "", process.stdin.isTTY || false]));process.stdin.resume();//${"x".repeat(60_000)}`;
  for (const n of ["1", "2"]) {
    const r = await commandRun(inst, "/", process.execPath, ["-e", long, n], { env: { EMPTY: "" }, timeout: 60_000 });
    assert.deepEqual([r.code, r.stdout, r.stderr], [0, JSON.stringify([[n], true, false]), ""]);
  }
  const frames = b.machine.frames();
  const starts = frames.filter((f) => f.t === "start");
  assert.deepEqual(starts.map((f) => [f.purpose, f.deadlineMs, f.cwd, typeof f.args[1]?.text]), [["file", 60_000, b.folder, "string"], ["file", 60_000, b.folder, "string"]]);
  assert.equal(frames.filter((f) => f.t === "op" && f.op === "text").length, 1, "the text goes over the wire once");
  const late = await commandRun(inst, "/", process.execPath, ["-e", "setInterval(() => {}, 1000)"], { timeout: 1 });
  assert.equal(late.cap, "deadline", "the clock of the machine");
  assert.throws(() => inProject(inst, "git", ["status"], { asUser: "root" }), /root/);
}, { inProcess: true }));

test("what was asked when the connection broke is answered at once, with the reason, and goes on there", () => withChatThere("claude", async (b) => {
  const inst = instanceFromIdentifier(`~/machine-${b.copy.id}`);
  const mark = path.join(b.folder, "written");
  const go = path.join(b.folder, "go");
  const asked = commandRun(inst, "/", process.execPath, ["-e", `const fs = require("node:fs"); fs.writeFileSync(${JSON.stringify(`${mark}.begun`)}, ""); const t = setInterval(() => { if (fs.existsSync(${JSON.stringify(go)})) { clearInterval(t); fs.writeFileSync(${JSON.stringify(mark)}, ""); } }, 20)`]);
  await waitForTruthy(() => fs.existsSync(`${mark}.begun`), "it runs there");
  b.wire.cut();
  await assert.rejects(asked, (e) => e.code === "MACHINE_OFFLINE" && e.status === 409 && refusedThere(e));
  await assert.rejects(commandRun(inst, "/", process.execPath, ["-e", "0"]), { code: "MACHINE_OFFLINE" }, "nothing waits for a machine");
  fs.writeFileSync(go, "");
  await waitForTruthy(() => fs.existsSync(mark), "it went on there");
}, { inProcess: true }));

test("a terminal keeps its size over a break, and types into the shell of the machine", () => withChatThere("claude", async (b) => {
  const inst = instanceFromIdentifier(`~/machine-${b.copy.id}`);
  const t = terminalThere(inst, { command: "sh", args: [], cwd: b.folder, cols: 90, rows: 30, env: process.env });
  let text = "";
  t.onData((d) => { text += d; });
  let ended = false;
  const over = new Promise((r) => t.onExit((e) => { ended = true; r(e); }));
  const says = (check, what) => waitForTruthy(() => { assert.equal(ended, false, `it ended before ${what}: ${text}`); return check(); }, what);
  t.write("stty size; echo 'caf\u00e9'e | tr a-z A-Z\n");
  await says(() => /30 90\r/.test(text) && /CAF.+E\r/.test(text), "its first answer");
  b.wire.cut();
  t.resize(101, 41);
  t.write("stty size\n");
  b.wire.mend();
  await says(() => /41 101\r/.test(text), "the new size");
  t.write("exit 3\n");
  assert.equal((await over).exitCode, 3);
}, { inProcess: true }));

test("what the machine never got is sent again: the end of the input, and the wish to end", async () => {
  const sent = [];
  const machine = { id: MACHINE, link: {}, procs: new Map(), send: (f) => sent.push([f.t, f.off ?? f.how]), sendData: (b) => { const d = decodeData(b); sent.push([d.kind, d.off, Buffer.from(d.bytes).toString()]); } };
  const p = new MachineProcess(machine, { t: "start", ch: 1, key: "k" });
  p.started({ again: false, in: "0", out: "0", err: "0" });
  p.stdin.end("the order");
  await new Promise((r) => setImmediate(r)); // the stream is through with it, the machine is not
  machine.link = null;
  p.kill();
  assert.deepEqual(sent.splice(0), [["in", 0, "the order"], ["eof", "9"]]);
  machine.link = {};
  p.back({ in: "4" });
  p.contact();
  assert.deepEqual(sent.splice(0), [["stop", "soft"], ["in", 4, "order"], ["eof", "9"]]);
});

const quietMachine = () => {
  const sent = [];
  return { sent, machine: { id: MACHINE, link: {}, procs: new Map(), known: new Map(), send: (f) => sent.push(f), sendData() {} } };
};

test("what its caller gave up is not made up for: no input, no start that did not arrive; what had begun without one goes on", async () => {
  const sent = [];
  const process = () => {
    const machine = { id: MACHINE, link: {}, procs: new Map(), send: (f) => sent.push([f.t, f.off ?? f.how]), sendData: (d) => sent.push([decodeData(d).kind]) };
    const p = new MachineProcess(machine, { t: "start", ch: 1, key: "k" });
    return { p, back(input) { machine.link = {}; p.back({ in: input }); p.contact(); return sent.splice(0); }, lost(input) { machine.link = null; sent.splice(0); return p.withdraw({ input }); } };
  };
  const begun = { again: false, in: "0", out: "0", err: "0" };
  const reads = process();
  reads.p.started(begun);
  reads.p.stdin.end("the content");
  await new Promise((r) => setImmediate(r));
  assert.equal(reads.lost(true), false);
  assert.deepEqual(reads.back("4"), [["stop", "soft"]]);
  const works = process();
  works.p.started(begun);
  works.p.stdin.end();
  await new Promise((r) => setImmediate(r));
  assert.equal(works.lost(false), true);
  assert.deepEqual(works.back("0"), [["eof", "0"]]);
  const never = process();
  never.p.sendStart();
  assert.equal(never.lost(false), false);
  never.p.contact();
  assert.deepEqual([sent, never.p.end], [[], { code: null, ended: "stopped" }]);
});

test("stopped before the machine answered: hello decides whether there is something to stop", () => {
  for (const arrived of [true, false]) {
    const { sent, machine } = quietMachine();
    const p = new MachineProcess(machine, { t: "start", ch: 1, key: "k" });
    machine.procs.set(1, p);
    p.sendStart();
    machine.link = null; // the answer is lost
    p.kill();
    machine.link = {};
    sent.length = 0;
    if (arrived) p.back({ in: "0", out: "0", err: "0", state: "running" });
    p.contact();
    if (!arrived) { assert.deepEqual([sent, p.end], [[], { code: null, ended: "stopped" }], "it never began"); continue; }
    assert.equal(p.end, null, "it runs there: not over before the machine says so");
    p.started({ again: true, in: "0", out: "0", err: "0" });
    assert.deepEqual(sent.map((f) => [f.t, f.how]), [["start", undefined], ["stop", "soft"]]);
    p.over({ code: null, ended: "stopped" });
  }
});

test("a journal that is full there: what was taken goes, at once and from then on, and whoever reads it once more learns it first", async () => {
  const { sent, machine } = quietMachine();
  const p = new MachineProcess(machine, { t: "start", ch: 1, key: "k" });
  p.started({ again: false, in: "0", out: "0", err: "0" });
  p.stdout.resume();
  const take = async (off, text) => { p.output("out", off, Buffer.from(text)); await new Promise((r) => setImmediate(r)); };
  await take(0, "abc");
  assert.deepEqual(sent, [], "a small piece is not worth a frame");
  p.on("paused", (reason) => sent.push({ t: reason }));
  p.paused("journal");
  await take(3, "de");
  assert.deepEqual(sent.map((f) => [f.t, f.off ?? f.out]), [["journal", undefined], ["forget", "3"], ["ack", "5"], ["forget", "5"]]);
  sent.length = 0;
  p.forgetBefore(); // the next turn: read again from its beginning
  await take(5, "f");
  assert.deepEqual(sent.map((f) => f.t), ["forget"]);
});

test("a process whose end cannot be proved there is waited for until somebody stops it", () => {
  const { sent, machine } = quietMachine();
  const p = new MachineProcess(machine, { t: "start", ch: 1, key: "k", out: "0" }, { attach: true });
  p.leftOver(); p.leftOver();
  p.started({ again: true, in: "0", out: "0", err: "0" });
  assert.equal(p.end, null);
  p.kill();
  assert.deepEqual([p.end.code, sent.at(-1)], [null, { t: "stop", ch: 1, how: "hard" }]);
});

test("a turn found again whose output no longer begins where it began counts as lost", () => {
  const { sent, machine } = quietMachine();
  const p = new MachineProcess(machine, { t: "start", ch: 1, key: "k", out: "70" }, { attach: true });
  p.started({ again: true, in: "0", out: "10", err: "0" });
  assert.equal(p.lostThere, true);
  assert.deepEqual(sent[0], { t: "stop", ch: 1, how: "hard" });
});

test("a service found again goes on although the machine no longer has the beginning of its output", async () => {
  const { sent, machine } = quietMachine();
  const p = new MachineProcess(machine, { t: "start", ch: 1, key: "k", purpose: "service", out: "70" }, { attach: true });
  p.started({ again: true, in: "0", out: "90", err: "0" });
  p.output("out", 90, Buffer.from("later"));
  assert.deepEqual([Boolean(p.lostThere), p.end, sent, String(p.stdout.read())], [false, null, [], "later"]);
});

test("codex: only what broke on the way counts as a lost connection, not what the provider says", async () => {
  const words = "stream disconnected before completion: ";
  const cases = [
    [`${words}error sending request for url (https://provider.example.com/responses)`, true], [`${words}stream closed before response.completed`, true],
    [`${words}Transport error: network error: error decoding response body`, true], [`${words}idle timeout waiting for SSE`, true],
    [`${words}The model produced invalid content.`, false], [`${words}Incomplete response returned, reason: content_filter`, false], ["unexpected status 401", false],
  ];
  const run = { away: false, codexHome: "/nowhere", next: () => ({ key: "chat:1:1", purpose: "run" }), began() {}, turnBegan() {}, bringBack: async () => {} };
  try {
    for (const [message, lost] of cases) {
      let child;
      setMachineSeam({ programs: PROGRAMS, start: () => { child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough() }); return child; } });
      const over = runChatCodex({ spec: { input: "x", systemPrompt: "x", cwd: "/work", instance: { ...THERE, run } }, onSpawn() {}, onEvent() {} });
      child.stdout.write(`${JSON.stringify({ type: "turn.failed", error: { message } })}\n`);
      await new Promise((r) => setImmediate(r));
      child.emit("close", 1);
      const res = await over;
      assert.deepEqual([Boolean(res.connectionLost), res.stderr.includes(message)], [lost, true], message);
    }
  } finally { setMachineSeam(null); }
});

test("after a restart: go on in the process, give the order anew, or go on with the session", () => {
  const row = { machineIn: 100, machineAt: 0 };
  assert.equal(placeOfTurn(row, null), "go-on", "the machine knows nothing of it");
  assert.equal(placeOfTurn(row, { state: "running", in: "100" }), "adopt");
  assert.equal(placeOfTurn(row, { state: "running", in: "99" }), "repeat", "an order that never arrived whole was never carried out");
  assert.equal(placeOfTurn(row, { state: "ended", in: "99" }), "adopt", "it ended without reading all of it: its end counts");
  const later = { ...row, turnAfter: 7 };
  assert.equal(placeOfTurn(later, { state: "ended", in: "99" }), "repeat", "a further message that never reached it has no end there");
  assert.equal(placeOfTurn(later, { state: "ended", in: "100" }), "adopt");
  assert.equal(placeOfTurn({ ...later, machineBegan: true }, { state: "ended", in: "99" }), "adopt", "it was taken up, whatever the machine still knows of its input");
  assert.equal(placeOfTurn({ machineIn: 100, machineAt: -1 }, { state: "running", in: "100" }), "go-on", "its output from the beginning is no longer kept");
});

for (const [provider, runChat] of [["claude", runChatClaude], ["codex", runChatCodex]]) {
  test(`${provider}: a process found again gets no order, and none is taken for a machine that is away`, async () => {
    const orders = [];
    const children = [];
    setMachineSeam({
      programs: PROGRAMS,
      start: (_inst, frame, { attach }) => {
        const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), attached: attach });
        child.stdin.on("data", (d) => orders.push(String(d)));
        children.push({ child, frame });
        return child;
      },
    });
    const starts = [{ key: "chat:1:3", purpose: "run", attach: true, out: "70" }, { key: "chat:1:4", purpose: "run" }];
    const run = { away: true, codexHome: "/nowhere", next: () => starts.shift(), began() {}, turnBegan() {}, bringBack: async () => {} };
    let handle;
    const results = [];
    try {
      const over = runChat({ spec: { input: "The order", systemPrompt: "x".repeat(50_000), cwd: "/work", instance: { ...THERE, run } }, onSpawn: (c) => { handle = c; }, onEvent: (e) => { if (e.type === "result") results.push(e); } });
      const [{ child, frame }] = children;
      assert.deepEqual([frame.key, frame.out, frame.args], ["chat:1:3", "70", ["-e", "0"]], "an attaching start says nothing it could do");
      if (provider === "codex") {
        child.stdout.write(`${JSON.stringify({ type: "thread.started", thread_id: "t" })}\n${JSON.stringify({ type: "turn.completed", usage: {} })}\n`);
        await new Promise((r) => setImmediate(r));
        child.emit("close", 0);
        while (!results.length) await new Promise((r) => setImmediate(r));
      }
      assert.equal(handle.cbaseInject("Another"), false, "away: the queue keeps it, it survives this server");
      run.away = false;
      assert.equal(handle.cbaseInject("Another"), true);
      await new Promise((r) => setImmediate(r));
      assert.equal(orders.length, 1);
      assert.ok(orders[0].includes("Another") && !orders[0].includes("The order"));
      if (provider === "codex") assert.ok(children[1].frame.args.includes("-") && JSON.stringify(children[1].frame.args).length < LIMITS.start, "the input goes over stdin");
      handle.cbaseEndInput();
      children.at(-1).child.emit("close", 0);
      await over;
    } finally { setMachineSeam(null); }
  });
}

const upgrade = (port, target, headers = {}) => new Promise((resolve, reject) => {
  const socket = net.connect(port, "127.0.0.1", () => socket.write(`GET ${target} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n${Object.entries(headers).map(([k, v]) => `${k}: ${v}\r\n`).join("")}\r\n`));
  let text = "";
  socket.on("data", (d) => { text += d; if (/^HTTP\/1.1 101/.test(text)) socket.destroy(); });
  socket.on("close", () => resolve(text.split("\r\n")[0]));
  socket.on("error", reject);
});

for (const paths of ["posix", "win32"]) {
  for (const provider of ["claude", "codex"]) {
    test(`${provider}, ${paths}: no secret and no path of this server goes along, and nothing here touches the machine`, () => withChatThere(provider, async (b) => {
      const secret = ["0123456789abcdef", "of", "the", "instance"].join("-");
      setBackendAccess(() => ({ backendUrl: "http://backend.example.com", token: secret }));
      const store = await import("../electron/server/store.js");
      store.addProject(b.ws.id, { id: "shop", name: "Shop", path: path.join(b.root, "workspace", "shop"), createdAt: 1 });
      store.changeMachineCopy(b.copy.id, { projectId: "shop" });
      const watch = watchBackend({ machine: b.machine });
      try {
        // Through the wire of the test and past its own reading of the fakes' files: only the server is watched.
        b.open(1);
        await b.send("Build it");
        await b.said("part 1.2");
        await b.over();
      } finally { watch.restore(); }
      const own = (v) => !v.includes(`${b.machine.home}/gates`);
      assert.deepEqual(watch.violations.filter(own), []);
      const starts = b.machine.frames().filter((f) => f.t === "start");
      assert.ok(starts.some((f) => f.program === provider));
      const files = fs.readdirSync(path.join(b.machine.home, "service", "chats"), { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => fs.readFileSync(path.join(e.parentPath, e.name), "utf8"));
      assert.equal(files.length, provider === "claude" ? 8 : 1, "the relay; for Claude also its prompt, its configuration and the guard");
      const all = [...starts.map((f) => JSON.stringify([f.args, f.env])), ...files, ...b.orders().map((o) => o.text)];
      for (const word of [secret, b.root, "CBASE_TOKEN", "CBASE_AIRLOCK", "CBASE_LFS", fileURLToPath(new URL("../electron", import.meta.url))]) assert.deepEqual(all.filter((t) => t.includes(word)), [], word);
      if (provider === "claude") {
        const [order] = b.orders();
        assert.match(fs.readFileSync(b.machine.local(order.argv[order.argv.indexOf("--append-system-prompt-file") + 1]), "utf8"), /cbase/);
        assert.equal(order.env.CLAUDE_CODE_MAX_RETRIES, "15");
      }
    }, { inProcess: true, paths }));
  }
}

test("every byte once, both ways, more than a window, over a wire that breaks three times", () => withChatThere("claude", async (b) => {
  const inst = instanceFromIdentifier(`~/machine-${b.copy.id}`);
  const bytes = crypto.randomBytes(3 * LIMITS.window + 12_345);
  const child = inProject(inst, process.execPath, ["-e", "process.stdin.pipe(process.stdout); process.stdin.on('end', () => console.error('end'))"], { cwd: b.folder, env: process.env });
  assert.equal(child.pid, undefined);
  assert.equal(child.inProject.machine, MACHINE);
  const parts = [];
  let there = 0;
  let cuts = 0;
  child.stdout.on("data", (d) => {
    parts.push(d);
    there += d.length;
    if (there > (cuts + 1) * LIMITS.window * 0.7 && cuts < 3) { cuts += 1; b.wire.cut(); b.wire.mend(); }
  });
  let err = "";
  child.stderr.on("data", (d) => { err += d; });
  const closed = new Promise((r) => child.once("close", (...a) => r(a)));
  child.stdin.end(bytes);
  assert.deepEqual(await closed, [0, null]);
  assert.equal(cuts, 3);
  assert.ok(Buffer.concat(parts).equals(bytes));
  assert.equal(err, "end\n");
  await b.machine.forgotten();

  const endless = inProject(inst, process.execPath, ["-e", "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000); console.log('up')"], { cwd: b.folder, env: process.env });
  await new Promise((r) => endless.stdout.once("data", r));
  const over = new Promise((r) => endless.once("close", (...a) => r(a)));
  assert.equal(endless.kill("SIGKILL"), true);
  assert.deepEqual(await over, [null, "SIGKILL"], "the signal its caller sent");
  assert.equal(endless.kill(), false);

  const refused = inProject(inst, "lsp", [], { cwd: b.folder, env: process.env });
  await assert.rejects(new Promise((_r, reject) => refused.once("error", reject)), { code: "PROGRAM_MISSING" });
}, { inProcess: true }));

test("a machine with too little free space begins no agent and says so in the words of the user", () => withChatThere("claude", async (b) => {
  const child = startOnMachine(MACHINE, {
    key: "agent:1", purpose: "agent", chatId: null, runId: null, projectId: null, workspaceId: "ws", program: "node", args: [], cwd: b.folder, env: {}, pty: null,
    deadlineMs: null, low: false, out: "0", err: "0",
  }, {});
  await assert.rejects(new Promise((_r, reject) => child.once("error", reject)), { code: "DISK_FULL", message: /Festplatte/ });
}, { inProcess: true, limits: { freeDisk: Number.MAX_SAFE_INTEGER } }));

test("the channel opens only on its own path, for a named machine", () => withChatThere("claude", async (b) => {
  const named = { "x-cbase-machine": "other" };
  assert.match(await upgrade(b.port, "/api/machines/channel", named), / 101 /);
  assert.match(await upgrade(b.port, "/api/machines/channel"), / 400 /);
  assert.match(await upgrade(b.port, "/api/machines/channel", { "x-cbase-machine": "../x" }), / 400 /);
  assert.equal(await upgrade(b.port, "/api/machines/channel?x=1", named), "", "any other path is no way of the server");
  assert.match(await upgrade(b.port, "/api/machines/channel", { ...named, Origin: "https://evil.example.com" }), / 403 /);
  assert.equal(machineOnline("away"), false);
  assert.throws(() => startOnMachine("away", {}, {}), { code: "MACHINE_OFFLINE", status: 409 }, "without a channel a start throws at once");
  assert.throws(() => inProjectCall({ ...THERE }, "sh", []), "no terminal through the way of the containers");
}, { inProcess: true }));
