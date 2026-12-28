// The stop where the service cannot bring it about: it hangs, it cannot even be ended, its state is damaged, or what it started forks faster than anybody looks.
//
// SABOTAGE (each seen red; "hangs" waits for a process that is never ended): no `clock` in `request` (hangs), the holder not ended (hangs), the stop not noted by `stopHere`
// → "a service that hangs is ended"; the family of the holder not looked at → "only starting"; no sign of life → "long work"; the groups left out of `familyIn`, or one led by
// somebody else followed → "a child forked"; the group not ended as a whole → "reaches the whole group"; not noted by the looks → "faster than anybody reads"; `around`
// answering with nothing → "cannot even be ended"; /proc read in one round alone (linux.js) → "no list misses", on Linux; a damaged state thrown by `without` → "a damaged state".
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import test from "node:test";
import { request } from "../local.js";
import { holderOf, lockFolder } from "../lock.js";
import { platformFor } from "../platform/index.js";
import { familyIn, makeStop } from "../platform/posix-common.js";
import { stopHere } from "../stop.js";
import { IN, allowed, came, detached, withMachine } from "./bench.mjs";

const json = (r) => JSON.parse(r.out.trim().split("\n").at(-1));

test("a service that hangs is ended itself, with all it started, also what stands in groups of its own, and the stop holds", () => withMachine(async (m) => {
  const l = await allowed(m);
  // The second look at the family is a minute away: what detaches now, with an empty environment, stands in no note of the service.
  l.node(1, `${m.watch.here("run")} ${detached(m.watch.here("bare"), "env: {}")}`, IN);
  l.node(2, `process.on("SIGTERM", () => {}); ${m.watch.here("stubborn")}`, { ...IN, purpose: "service" });
  for (const n of ["run", "bare", "stubborn"]) await m.watch.came(n);
  const pid = m.pid();
  assert.deepEqual(holderOf(m.paths.service), { pid, what: "service" });
  process.kill(pid, "SIGSTOP");
  const r = await m.command(["stop", "--json"]);
  assert.equal(r.code, 0, r.err);
  assert.deepEqual([json(r).ended, json(r).noted, json(r).processes], [true, true, []]);
  assert.equal(m.watch.alive.size, 0);
  await m.over;
  assert.ok(m.state().stopId);
  const links = m.gateway.links.length;
  m.run(); // the system brings it back
  await m.gateway.ask((a) => a.stopId === m.state().stopId);
  assert.equal(m.gateway.links.length, links, "and it starts nothing");
}, { limits: { familyMs: 60_000 } }));

test("a service that hangs while it is only starting: what it waits for ends with it", () => withMachine(async (m) => {
  await m.gateway.link();
  await m.end();
  const shells = path.join(m.home, "shells");
  for (const f of [".zshenv", ".zprofile", ".profile", ".bash_profile", ".bashrc"]) fs.appendFileSync(path.join(m.home, f), `echo $$ >> "${shells}"\n`);
  m.slowShell();
  m.run();
  const noted = () => { try { return fs.readFileSync(shells, "utf8").trim().split("\n").map(Number); } catch { return []; } };
  await came(() => noted().length && fs.existsSync(m.endpoint));
  process.kill(m.pid(), "SIGSTOP");
  const { length } = noted();
  const r = await m.command(["stop", "--json"], null, { apart: true });
  assert.equal(r.code, 0, r.err);
  await m.over;
  // The stop itself asks a login shell where Docker is, and gives it ten seconds; that is over too.
  for (const pid of noted().slice(0, length)) assert.throws(() => process.kill(pid, 0), { code: "ESRCH" }, "the login shell of the service");
}));

test("long work is no hanging: as long as the service gives signs of life, it is waited for", () => withMachine(async (m) => {
  await m.gateway.link();
  m.slowShell();
  await m.end();
  m.run(); // its login shell does not come to an end before `go`
  await came(() => holderOf(m.paths.service)?.what === "service" && fs.existsSync(m.endpoint));
  let over = false;
  const said = request(m.endpoint, { do: "status" }, () => {}, { silentMs: 1_500 }).finally(() => { over = true; });
  const signs = await new Promise((resolve, reject) => { said.catch(reject); setTimeout(resolve, 3_000, "signs"); });
  assert.deepEqual([signs, over], ["signs", false]);
  fs.writeFileSync(path.join(m.home, "go"), "");
  assert.equal((await said).id, "machine1");
}));

test("a child forked in the moment its parent is ended is found by the group, and a number that belongs to somebody else by now is not", () => {
  const pids = (rows, proc) => familyIn(rows, proc).map((x) => x.pid);
  const child = { pid: 11, ppid: 1, pgid: 10, startedAt: "b" };
  const known = [{ pid: 10, startedAt: "a", group: 10 }];
  assert.deepEqual(pids([child], { known }), [11]);
  assert.deepEqual(pids([child], { known: [{ pid: 10, startedAt: "a" }] }), [], "without having seen the group nothing proves it");
  assert.deepEqual(pids([{ pid: 10, ppid: 1, pgid: 10, startedAt: "z" }, child], { known }), [], "a new program leads a group of that number");
  assert.deepEqual(familyIn([child], { known, grouped: true }), [{ pid: 11, startedAt: "b", group: 10 }]);
  // A service (30) in the group of the terminal (20) that started it, beside somebody else (21): what it runs for itself (31) brings in neither of them.
  const terminal = [[20, 1, 20], [21, 20, 20], [30, 20, 20], [31, 30, 20], [32, 30, 32]].map(([pid, ppid, pgid]) => ({ pid, ppid, pgid, startedAt: `t${pid}` }));
  const own = familyIn(terminal, { pid: 30, own: true, grouped: true });
  assert.deepEqual(own.map((x) => [x.pid, x.group]), [[30, undefined], [31, undefined], [32, 32]]);
  assert.deepEqual(pids(terminal, { known: own, grouped: true }), [30, 31, 32]);
  assert.deepEqual(pids(terminal.slice(0, 2).concat(terminal.slice(3)), { known: own, grouped: true }), [31, 32], "nor when the service has ended");
});

test("a hard end reaches the whole group, whoever stands in the list by now", async () => {
  const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1e6)"], { detached: true, stdio: "ignore" });
  const over = new Promise((r) => { child.once("exit", (_code, signal) => r(signal)); });
  const stop = makeStop(async () => [{ pid: 2 ** 22 + 1, startedAt: "a", group: child.pid }]);
  await stop({ grouped: true }, "soft");
  await stop({ grouped: true }, "hard");
  assert.equal(await over, "SIGKILL");
});

test("no list misses what hands itself on while it is read", async () => {
  const { family } = await platformFor();
  // Each one starts the next and ends at once: at every moment there is one, and never the same for long. A program anew each time, not a shell within a
  // shell: that one grows and breaks off. The last one ends by itself, should nobody be left to end the group.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-relay-")), relay = path.join(dir, "relay");
  fs.writeFileSync(relay, '#!/bin/sh\n[ "$1" -gt 0 ] || exec sleep 20\n"$0" $(($1 - 1)) &\n', { mode: 0o755 });
  const first = spawn("/bin/sh", ["-c", 'echo; read _; "$0" 100000 &', relay], { detached: true, stdio: ["pipe", "pipe", "ignore"] });
  try {
    await once(first.stdout, "data");
    const known = await family({ pid: first.pid, own: true, grouped: true });
    assert.equal(known[0].group, first.pid);
    first.stdin.end("\n");
    const seen = [];
    for (let i = 0; i < 60; i++) seen.push((await family({ known, grouped: true })).length);
    assert.ok(seen.every((n) => n > 0), `somebody is always there: ${seen}`);
  } finally { process.kill(-first.pid, "SIGKILL"); fs.rmSync(dir, { recursive: true }); }
});

test("what forks and ends faster than anybody reads a list is ended all the same", () => withMachine(async (m) => {
  const l = await allowed(m);
  const relay = path.join(m.home, "relay"), gone = path.join(m.home, "relayed"), go = path.join(m.home, "go");
  // The first is seen once. Then each one starts the next and ends; none lives longer than a moment, all stand in one group, and none carries the mark.
  fs.writeFileSync(relay, `#!/bin/sh\nwhile [ ! -f "${go}" ]; do /bin/sleep 0.02; done\necho x >> "${gone}"\n/bin/sleep 0.01\n"${relay}" &\n`, { mode: 0o755 });
  l.node(1, `require("node:child_process").spawn("/bin/sh", [${JSON.stringify(relay)}], { detached: true, stdio: "ignore", env: {} }).unref(); ${m.watch.here("run")}`, IN);
  await m.watch.came("run");
  const passed = () => { try { return fs.statSync(gone).size; } catch { return 0; } };
  const about = () => { try { return JSON.parse(fs.readFileSync(path.join(m.paths.service, "run", "1", "about.json"), "utf8")).family.length; } catch { return 0; } };
  await came(() => about() > 0);
  fs.writeFileSync(go, "");
  await came(() => passed() > 20);
  const r = await m.command(["stop", "--json"]);
  assert.deepEqual([r.code, json(r).processes], [0, []]);
  const then = passed();
  await new Promise((f) => { setTimeout(f, 300); });
  assert.equal(passed(), then, "nobody hands it on any more");
}, { limits: { familyMs: 20 } }));

test("where the service cannot even be ended, what it started is, and nobody hears an all-clear", () => withMachine(async (m) => {
  const l = await allowed(m);
  l.node(1, `process.on("SIGTERM", () => {}); ${m.watch.here("run")}`, IN);
  await m.watch.came("run");
  await m.crash();
  const unlock = lockFolder(m.paths.service, "service");
  fs.rmSync(path.join(m.paths.service, "holder")); // nobody knows who has the folder
  try {
    const left = await stopHere({ platform: await platformFor(), paths: m.paths, betweenMs: 0 });
    assert.deepEqual(left.processes.map((p) => p.name), ["cbase-machine"]);
    assert.deepEqual([left.noted, left.sure], [false, false]);
    assert.equal(m.watch.alive.size, 0);
  } finally { unlock(); }
}));

test("a damaged state keeps nothing alive: what is written down about the processes is enough to end them", () => withMachine(async (m) => {
  const l = await allowed(m);
  l.node(1, m.watch.here("run"), IN);
  await m.watch.came("run");
  await m.crash();
  fs.writeFileSync(path.join(m.paths.service, "state.json"), "{ half");
  const r = await m.command(["stop", "--json"]);
  assert.equal(r.code, 0, r.err);
  assert.deepEqual([json(r).noted, json(r).sure, m.watch.alive.size], [false, false, 0]);
  const gone = await m.command(["uninstall", "--json"]);
  assert.deepEqual([gone.code, json(gone).told, fs.existsSync(m.paths.service)], [0, false, false], "and it can be removed");
}));
