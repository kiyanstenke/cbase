// How a set-up ends (machine/programs.js, machine/service.js): with everything it started, whatever that does, and nobody waits for it who wants something
// else. npm is a dummy that starts what the packages of a CLI could start; nothing is loaded.
//
// SABOTAGE (each seen red):
//   machine/programs.js   npm alone ended instead of its family (hangs), npm in the group of the service (hangs) → "cancelled …"; one mark for every
//                         set-up → "two set-ups at once …"; its family not ended when
//                         it went well (hangs) → "a set-up that went well …"; an npm that cannot be ended waited for (hangs) → "what nobody here may end …";
//                         `clearLeftovers` without its loop (hangs) → "a crash …"
//   machine/service.js    `halt` or `close` waiting for the set-up before anything else (hang) → "everything stopped …", "the service ends …"; the set-up not
//                         ended by `halt` (hangs) → "everything stopped …"; `cancels` not compared → "cancelled while …"; `clearLeftovers` not called (hangs) → "a crash …"
// And here, for its bench: what the system would ask with a dialog is asked by nobody but the person in their terminal (machine/service.js, `noDialog`
// not laid into the environment, or into that of the terminal too → "a program that is not installed …").
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import test from "node:test";
import { WebSocketServer } from "ws";
import { Events, Link, watchProcesses } from "../contract-cases.mjs";
import { platformFor } from "../platform/index.js";
import { startService } from "../service.js";
import { detached } from "./bench.mjs";

const HERE = await platformFor();
const promised = () => { const p = {}; p.is = new Promise((r) => { p.now = r; }); return p; };

/** A service with a list for Claude Code and an npm that runs `m.npm`. `m.service(more)`: started once more on the same folder. */
async function withLists(run) {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cbase-machine-")));
  const events = new Events(), watch = await watchProcesses(events), links = [], services = [];
  const sockets = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  sockets.on("connection", (ws) => { links.push(new Link({ events, everyFrame: [], under: (root) => links[0].hello.roots[root] }, ws)); });
  await new Promise((r) => { sockets.once("listening", r); });
  const sealed = path.join(home, "sealed"), npm = path.join(home, "npm-cli.cjs");
  fs.mkdirSync(path.join(sealed, "claude"), { recursive: true });
  for (const n of ["package.json", "package-lock.json"]) fs.writeFileSync(path.join(sealed, "claude", n), "{}");
  const m = {
    home, watch, links, set npm(js) { fs.writeFileSync(npm, js); },
    laid: () => { try { return fs.readdirSync(path.join(home, "service", "programs")); } catch { return []; } },
    async service(more = {}) {
      const s = await startService({
        url: `ws://127.0.0.1:${sockets.address().port}`, platform: HERE, limits: { freeDisk: 0, hardAfterMs: 300, retryFirstMs: 20 }, dress: { hello: {}, brought: { sealed, npm } },
        paths: { service: path.join(home, "service"), copies: path.join(home, "copies"), logs: path.join(home, "logs"), tmp: home }, ...more,
      });
      services.push(s);
      return s;
    },
    async link() { const l = await events.until(() => links.find((x) => x.hello && !x.welcomed)); l.welcomed = true; return l.welcome(); },
  };
  try { await run(m); } finally {
    for (const s of services) await s.close({ end: true });
    for (const s of watch.alive.values()) s.destroy();
    watch.close(); sockets.close();
    for (const c of sockets.clients) c.terminate();
    fs.rmSync(home, { recursive: true, force: true, maxRetries: 5 });
  }
}
/** As a script of a package may be: it does not listen when it is asked to end, and has started one more that detached. */
const deaf = (watch, name) => `process.on("SIGTERM", () => {}); process.on("SIGHUP", () => {}); ${detached(watch.here(`${name}, detached`))} ${watch.here(name)}`;
const script = (watch) => `require("node:child_process").spawn(process.execPath, ["-e", ${JSON.stringify(deaf(watch, "script"))}], { stdio: "inherit" }); ${watch.here("npm")} process.on("SIGTERM", () => {});`;
const ALL = ["npm", "script", "script, detached"];
const begun = (watch) => Promise.all(ALL.map((n) => watch.came(n)));

test("cancelled: npm ends with what it started, whether that listens or has detached, and nothing of it stays", () => withLists(async (m) => {
  m.npm = script(m.watch);
  await m.service();
  const l = await m.link();
  const setup = l.op("a", "setup", { what: "claude" });
  await begun(m.watch);
  assert.equal((await l.op("b", "setup", { what: "claude", cancel: true })).ok, true);
  await Promise.all(ALL.map((n) => m.watch.gone(n)));
  assert.equal((await setup).error.code, "CANCELLED");
  assert.deepEqual(m.laid(), []);
}));

test("two set-ups at once: the end of one leaves the other alone", () => withLists(async (m) => {
  for (const n of ["package.json", "package-lock.json"]) { fs.mkdirSync(path.join(m.home, "sealed", "codex"), { recursive: true }); fs.writeFileSync(path.join(m.home, "sealed", "codex", n), "{ }"); }
  m.npm = `const name = require("node:path").basename(process.cwd()).split("-")[0]; ${m.watch.here("@").replace('"@\\n"', 'name + "\\n"')}
    const wait = setInterval(() => { if (require("node:fs").existsSync(${JSON.stringify(path.join(m.home, "go"))})) process.exit(0); }, 10);`;
  await m.service();
  const l = await m.link();
  const [claude, codex] = ["claude", "codex"].map((what) => l.op(what, "setup", { what }));
  await Promise.all([m.watch.came("claude"), m.watch.came("codex")]);
  await l.op("end", "setup", { what: "claude", cancel: true });
  assert.equal((await claude).error.code, "CANCELLED");
  assert.ok(m.watch.alive.has("codex"));
  fs.writeFileSync(path.join(m.home, "go"), "");
  assert.equal((await codex).ok, true);
  assert.deepEqual(m.laid().map((n) => n.split("-")[0]), ["codex"]);
}));

test("a set-up that went well leaves nothing running either", () => withLists(async (m) => {
  m.npm = `const c = require("node:child_process").spawn(process.execPath, ["-e", ${JSON.stringify(m.watch.here("left over"))}], { stdio: "ignore", detached: true });
    const w = require("node:net").createServer(); ${m.watch.here("npm")} process.stdin.resume(); c.unref();
    const wait = setInterval(() => { if (require("node:fs").existsSync(${JSON.stringify(path.join(m.home, "go"))})) process.exit(0); }, 10);`;
  await m.service();
  const l = await m.link();
  const setup = l.op("a", "setup", { what: "claude" });
  await m.watch.came("left over");
  fs.writeFileSync(path.join(m.home, "go"), "");
  assert.equal((await setup).ok, true);
  await m.watch.gone("left over");
}));

test("everything stopped while a set-up runs: the agents are told at once, and the set-up is over with them", () => withLists(async (m) => {
  m.npm = script(m.watch);
  // The end of npm takes until the test lets it: whoever waits for it first tells the agents nothing.
  const held = promised();
  const platform = { ...HERE, stop: async (proc, how) => { if (proc.mark?.endsWith(".00")) await held.is; return HERE.stop(proc, how); } };
  const service = await m.service({ platform });
  const setup = service.setUp("claude").then(() => null, (e) => e.code);
  await begun(m.watch);
  const told = promised(), halt = service.processes.halt.bind(service.processes);
  service.processes.halt = () => { told.now(); return halt(); };
  const over = service.halt();
  await told.is;
  held.now();
  const { processes } = await over;
  assert.deepEqual([processes, await setup, m.laid()], [[], "CANCELLED", []]);
  assert.equal(m.watch.alive.size, 0);
}));

test("the service ends while a set-up runs: what it hosts is told at once", () => withLists(async (m) => {
  m.npm = script(m.watch);
  const held = promised(), told = promised();
  const service = await m.service({ platform: { ...HERE, stop: async (proc, how) => { if (proc.mark?.endsWith(".00")) await held.is; return HERE.stop(proc, how); } } });
  const setup = service.setUp("claude").then(() => null, (e) => e.code);
  await begun(m.watch);
  const all = service.processes.stopAll.bind(service.processes);
  service.processes.stopAll = () => { told.now(); return all(); };
  const over = service.close({ end: true });
  await told.is;
  held.now();
  await over;
  assert.equal(await setup, "CANCELLED");
  await Promise.all(ALL.map((n) => m.watch.gone(n)));
}));

test("what nobody here may end holds nothing up: the set-up counts as cancelled", () => withLists(async (m) => {
  m.npm = m.watch.here("npm");
  const refused = { ...HERE, stop: async (proc, how) => (proc.mark?.endsWith(".00") ? (await HERE.family(proc)).map((x) => ({ ...x, denied: true })) : HERE.stop(proc, how)) };
  const service = await m.service({ platform: refused });
  await m.link().then((l) => l.op("0", "checks", {}));
  const setup = service.setUp("claude").then(() => null, (e) => e.code);
  await m.watch.came("npm");
  const l = m.links.at(-1);
  assert.equal((await l.op("b", "setup", { what: "claude", cancel: true })).ok, true);
  assert.equal(await setup, "CANCELLED");
  assert.ok(m.watch.alive.has("npm"), "it lives on, and that is what this test is about");
  m.watch.release("npm");
}));

test("cancelled while somebody is still asked on the machine: a yes that comes later begins nothing", () => withLists(async (m) => {
  m.npm = m.watch.here("npm");
  const asked = promised(), answer = promised();
  const gate = { refuses: () => null, files: () => null, setUp: () => { asked.now(); return answer.is; }, must() {}, note() {}, bytes() {}, changed() {}, greeted() {}, about: () => ({ confirmed: [], machine: undefined }) };
  await m.service({ gate });
  const l = await m.link();
  const setup = l.op("a", "setup", { what: "claude" });
  await asked.is;
  await l.op("b", "setup", { what: "claude", cancel: true });
  answer.now(null);
  assert.equal((await setup).error?.code, "CANCELLED");
}));

test("a crash of the service leaves an npm: the next one ends it, with what it started, before it says hello", () => withLists(async (m) => {
  m.npm = script(m.watch);
  // It dies without a word: its own npm is left to itself.
  const dies = await m.service({ platform: { ...HERE, stop: async () => [] } });
  dies.setUp("claude").catch(() => {});
  await begun(m.watch);
  await dies.close(); // lets the folder go; what `stop` cannot reach lives on, as after a crash
  assert.equal(m.watch.alive.size, 3);
  await m.service();
  await Promise.all(ALL.map((n) => m.watch.gone(n)));
}));

test("a program that is not installed is named to an agent by an error, not to the person by a dialog; in their own terminal the system may ask", () => withLists(async (m) => {
  await m.service({ platform: { ...HERE, noDialog: (env) => (env.PATH ? { CBASE_TEST_NO_DIALOG: "named" } : {}) } });
  const l = await m.link();
  const js = "process.stdout.write(`[${process.env.CBASE_TEST_NO_DIALOG}]`)";
  for (const [i, purpose] of ["run", "tool", "mcp", "agent", "service"].entries()) {
    await l.node(i + 1, js, { purpose }).of("exit", i + 1);
    assert.equal(l.text(i + 1), "[named]", purpose);
  }
  await l.node(9, js, { purpose: "terminal" }).of("exit", 9);
  assert.equal(l.text(9), "[undefined]");
}));
