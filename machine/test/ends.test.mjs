// The two ends of a connection where something comes between: the service hangs, the answer of the server is lost, somebody connects meanwhile or has the folder. And
// whose the sign-ins are that stay here.
//
// SABOTAGE (each seen red): `hung` left out of `status` → "where it stands"; the pairing asked once only → "the yes of the server was lost"; "UNTOLD" left out → "the server
// never answers"; `end.asked` not looked at → "broken off after the yes"; `state.id` not looked at under the lock → "connected meanwhile"; the folder not waited for, `force` not
// asked, the own process not left out (ends the test) → "while somebody else has the folder"; `ofOthers` left out, or `signedFor` lost with the connection → "somebody else connects"; a failed sign-out passed over → "cannot be removed".
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import test from "node:test";
import { lockFolder } from "../lock.js";
import { platformFor } from "../platform/index.js";
import { takeFolder } from "../stop.js";
import { withMachine } from "./bench.mjs";

const json = (r) => JSON.parse(r.out.trim().split("\n").at(-1));
const cli = (m, name = "claude") => path.join(m.paths.service, "cli", name, "sign-in-placeholder");
const signIn = (m, name) => { fs.mkdirSync(path.dirname(cli(m, name)), { recursive: true }); fs.writeFileSync(cli(m, name), "x"); };

test("where it stands: a service that hangs is no missing connection, and no other command waits for it for ever", () => withMachine(async (m) => {
  await m.gateway.link();
  process.kill(m.pid(), "SIGSTOP");
  const [at, allow] = await Promise.all([m.command(["status", "--json"]), m.command(["allow", "--grant=x", "--json"])]);
  assert.deepEqual([json(at).id, json(at).service, json(at).hung], ["machine1", false, true]);
  assert.equal(json(allow).code, "SILENT");
  const r = await m.command(["disconnect", "--json"]);
  assert.equal(r.code, 0, r.err);
  assert.deepEqual([m.state().id, m.gateway.left], [null, true]);
}));

test("the yes of the server was lost on its way: it is asked once more, and the same machine is connected", () => withMachine(async (m) => {
  m.gateway.yesLost = 1;
  const r = await m.connect();
  assert.equal(r.code, 0, r.err);
  assert.deepEqual([m.state().id, m.gateway.yesLost], ["machine1", 0]);
}, { paired: false }));

test("the server never answers after what may have been a yes: nothing is connected here, and that is said", () => withMachine(async (m) => {
  m.gateway.yesLost = Infinity;
  const r = await m.connect();
  assert.deepEqual([r.code, json(r).code, m.state().id], [1, "UNTOLD", null]);
  assert.deepEqual(fs.readdirSync(m.paths.service).filter((n) => n.startsWith("key")), []);
}, { paired: false }));

test("broken off after the yes of the server: the server hears that nothing came of it, and nothing stays here", () => withMachine(async (m) => {
  let child, go;
  const asked = new Promise((r) => { m.gateway.beforeYes = () => { r(); return new Promise((f) => { go = f; }); }; });
  const over = m.connect(undefined, { begun: (c) => { child = c; } });
  // The first yes is lost, so that the end was heard before the second: which of a signal and an answer sent together comes first nobody can say.
  m.gateway.yesLost = 1;
  await asked;
  child.kill("SIGTERM");
  m.gateway.beforeYes = null;
  go();
  const r = await over;
  assert.deepEqual([json(r).code, m.gateway.left, m.state().id], ["CANCELLED", true, null]);
  assert.deepEqual(fs.readdirSync(m.paths.service).filter((n) => n.startsWith("key")), []);
}, { paired: false }));

test("whoever has connected meanwhile is not removed with what was there before", () => withMachine(async (m) => {
  await m.gateway.link();
  const one = await m.command(["uninstall", "--unconnected", "--json"]);
  assert.deepEqual([one.code, json(one).code, m.state().id], [1, "CONNECTED_ALREADY", "machine1"]);
  await m.end();
  // An uninstall that found nobody connected waits for the folder; in it somebody connects.
  const state = m.state(), file = path.join(m.paths.service, "state.json");
  fs.writeFileSync(file, JSON.stringify({ ...state, id: null }));
  const unlock = lockFolder(m.paths.service);
  let began;
  const waiting = new Promise((r) => { began = r; });
  const over = m.command(["uninstall", "--json"], null, { begun: (c) => { c.stdout.once("close", began); setTimeout(began, 1_500); } });
  await waiting;
  fs.writeFileSync(file, JSON.stringify(state));
  unlock();
  assert.deepEqual([json(await over).code, m.state().id], ["CONNECTED_ALREADY", "machine1"]);
}));

test("disconnecting while somebody else has the folder for a moment waits for it", () => withMachine(async (m) => {
  await m.gateway.link();
  await m.end();
  const unlock = lockFolder(m.paths.service);
  let done = false;
  const over = m.command(["disconnect", "--json"]).then((r) => { done = true; return r; });
  await new Promise((r) => { setTimeout(r, 1_500); });
  assert.equal(done, false);
  unlock();
  assert.deepEqual([(await over).code, m.state().id], [0, null]);
  const take = async () => takeFolder({ platform: await platformFor(), paths: m.paths, betweenMs: 0 });
  // Another command has it: only a service may be ended for it.
  const other = spawn(process.execPath, ["--input-type=module", "-e", `import { lockFolder } from ${JSON.stringify(new URL("../lock.js", import.meta.url).href)}; lockFolder(${JSON.stringify(m.paths.service)}); console.log("taken"); setInterval(() => {}, 1e6);`], { stdio: ["ignore", "pipe", "ignore"] });
  const ended = new Promise((r) => { other.once("exit", (_code, signal) => r(signal)); });
  await new Promise((r) => { other.stdout.once("data", r); });
  await assert.rejects(take(), { name: "Taken" });
  other.kill("SIGTERM");
  assert.equal(await ended, "SIGTERM", "nobody else has ended it before");
  // Nor does anybody end itself, whatever stands in `holder`.
  const own = lockFolder(m.paths.service, "service");
  try { await assert.rejects(take(), { name: "Taken" }); } finally { own(); }
}));

test("the sign-ins stay for whoever connects again, and are gone before somebody else connects", () => withMachine(async (m) => {
  assert.equal((await m.connect()).code, 0);
  for (const n of ["claude", "codex"]) signIn(m, n);
  const r = await m.command(["disconnect", "--json"]);
  assert.equal(json(r).signIns, "stay");
  assert.deepEqual(json(await m.command(["status", "--json"])).signedFor, { server: m.gateway.url, user: "Person" });
  assert.equal((await m.connect()).code, 0);
  assert.ok(fs.existsSync(cli(m)) && fs.existsSync(cli(m, "codex")), "the same account need not sign in again");
  await m.command(["disconnect", "--json"]);
  m.gateway.user = "Somebody";
  assert.equal((await m.connect()).code, 0);
  assert.ok(!fs.existsSync(cli(m)) && !fs.existsSync(cli(m, "codex")));
  assert.equal(m.state().signedFor.user, "Somebody");
}, { paired: false }));

test("sign-ins of somebody else that cannot be removed: nobody is connected; and with the wish to remove them they go at once", () => withMachine(async (m) => {
  assert.equal((await m.connect()).code, 0);
  signIn(m, "claude");
  const program = path.join(m.paths.service, "programs", "claude-1", "node_modules", "@anthropic-ai", "claude-code");
  fs.mkdirSync(program, { recursive: true });
  fs.writeFileSync(path.join(program, "package.json"), JSON.stringify({ version: "1.0.0", bin: { claude: "cli.js" } }));
  // It keeps its sign-in elsewhere, as in the system's own store, until `out` lies there.
  fs.writeFileSync(path.join(program, "cli.js"), `const out = require("node:fs").existsSync(${JSON.stringify(path.join(m.home, "out"))}); if (process.argv[3] === "status") console.log(JSON.stringify({ loggedIn: !out }));`);
  await m.command(["disconnect", "--json"]);
  signIn(m, "claude");
  m.gateway.user = "Somebody";
  const r = await m.connect();
  assert.deepEqual([json(r).code, m.state().id, m.gateway.left], ["SIGN_INS", null, true]);
  signIn(m, "claude");
  const failed = await m.command(["disconnect", "--sign-out", "--json"]);
  assert.deepEqual([failed.code, json(failed).signIns], [1, "failed"]);
  fs.writeFileSync(path.join(m.home, "out"), "");
  signIn(m, "claude");
  assert.equal(json(await m.command(["disconnect", "--sign-out", "--json"])).signIns, "gone");
  assert.ok(!fs.existsSync(cli(m)));
}, { paired: false }));
