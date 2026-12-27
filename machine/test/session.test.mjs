// The paired service against a gateway: which answer means what, permissions, the stop, removal. The service is the real program with the
// platform of this computer (bench.mjs).
//
// SABOTAGE (each seen red; "hangs" waits for what never comes): the id of an answer not compared, or an answer with an HTTP error read → "only
// `stopped` and `removed`" (hangs); `refuses` or `files` of the gate always null, any permission covers everything → "nothing starts"; any terminal
// counts as signing in, or signing in as any purpose, or `claude` taken from the PATH → "signing in works"; services not ended with their permission
// (hangs), a used id open again → "a permission that goes"; nothing ended (hangs), `takenBack` empty → "taken back"; the id of the stop not
// written (hangs), `start` not sent (hangs) → "stopped from cbase"; the key kept → "removed"; the folder deleted → "a copy that is removed"; no `--rmi` → "with a copy go";
// `report` never called (hangs) → "while the channel stands"; http:// taken, a second connection allowed, a pairing that begins with a dash read as an option → "connecting"; the id of the
// lifted stop not sent, or STOP_OTHER read as "ask again" (hangs) → "a stop pressed in cbase"; strays left out of `haltSome`, or without their project,
// or the containers of a copy left out → "taken back"; the family only of what was stopped → "a language server that ends" (hangs); and "a permission that goes" (hangs); the login shell not read again, or what came for the start
// meanwhile not made up for (hangs) → "a program installed since"; `unbacked` only of the service's folder → "what goes back to the server".
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { platformFor } from "../platform/index.js";
import { runMachine } from "../runner.js";
import { State } from "../state.js";
import { IN, TO_THE_END, allowed as withPermission, came, detached, withMachine } from "./bench.mjs";

/** A machine with one permission noted, connected. → its link */
async function allowed(m, grant = m.grant()) {
  const next = await withPermission(m, grant);
  assert.deepEqual([next.hello.confirmed, next.hello.machine.grants[0].confirmed], [[grant.grant], true]);
  return next;
}

test("only `stopped` and `removed` end anything: no HTTP status, no garbage, no other machine's answer does", () => withMachine(async (m) => {
  const l = await allowed(m);
  l.node(1, m.watch.here("one"), IN);
  await m.watch.came("one");
  const { gateway } = m;
  const answers = [
    ...[400, 401, 403, 404, 410, 429, 500, 502, 503].map((s) => [s, { id: gateway.id, state: "removed" }]), [200, "no JSON"], [200, "null"], [200, []], [200, {}], [200, { state: "removed" }],
    [200, { id: "machine2", state: "removed" }], [200, { id: gateway.id, state: "unknown" }], [200, { id: gateway.id, state: "gone" }], [200, { id: gateway.id, state: "ok", ready: false }],
  ];
  for (const a of answers) {
    gateway.answer = () => a;
    gateway.links.at(-1).ws.close();
    const from = gateway.asked.length;
    await gateway.until(() => gateway.asked.length >= from + 2); // it took the answer and came back
    gateway.answer = null;
    const next = await gateway.link();
    assert.equal(next.hello.procs[0].state, "running", JSON.stringify(a));
  }
  assert.ok(m.watch.alive.has("one"));
  assert.equal(gateway.asked.at(-1).live, 1, "the gateway hears that something runs");
}));

test("nothing starts and no file moves before somebody allowed it here; then exactly what was allowed", () => withMachine(async (m) => {
  const first = await m.gateway.link();
  const refused = async (l, ch, more) => assert.equal((await l.node(ch, "", { ...IN, ...more }).of("refused", ch)).error.code, "NOT_ALLOWED");
  await refused(first, 1, {});
  assert.equal((await first.op("a", "get", { path: m.home, transfer: 9, from: "0" })).error.code, "NOT_ALLOWED");
  assert.equal((await first.op("b", "place", { folder: m.home })).error.code, "NOT_ALLOWED");
  const [shop, all] = [m.grant(), m.grant({ kind: "workspace", ref: "ws-2", name: "Team" })];
  m.gateway.change({ grants: [shop, all] });
  await refused(await m.gateway.link(), 1, {}); // a wish of the server is none of this machine
  await m.ask({ do: "allow", grants: [shop.grant, "grant-nobody-asked-for"] });
  const l = await m.gateway.link();
  await l.node(1, "", IN).of("exit", 1);
  await refused(l, 2, { projectId: "project-2" });
  await refused(l, 3, { projectId: null });
  await refused(l, 4, { workspaceId: "ws-2" , projectId: "project-3" });
  await m.ask({ do: "allow", grants: [all.grant] });
  await (await m.gateway.link()).node(4, "", { workspaceId: "ws-2", projectId: "project-3" }).of("exit", 4);
}));

test("signing in works before anything is allowed, and nothing else in its guise", () => withMachine(async (m) => {
  const l = await m.gateway.link();
  const terminal = { purpose: "terminal", program: "claude", pty: { cols: 80, rows: 24 }, workspaceId: "-", projectId: null };
  assert.equal((await l.start({ ch: 1, ...terminal, args: ["auth", "login"] }).of("refused", 1)).error.code, "PROGRAM_MISSING", "allowed, only not set up here");
  assert.equal((await l.start({ ch: 2, ...terminal, args: ["auth", "login", "--x"] }).of("refused", 2)).error.code, "NOT_ALLOWED");
  assert.equal((await l.start({ ch: 3, ...terminal, args: ["auth", "login"], env: { A: "b" } }).of("refused", 3)).error.code, "NOT_ALLOWED");
  assert.equal((await l.start({ ch: 4, ...terminal, purpose: "run", args: ["auth", "login"] }).of("refused", 4)).error.code, "NOT_ALLOWED");
  assert.ok(!fs.existsSync(path.join(m.home, "asked.txt")), "the person's own claude is never the one, whatever its version");
}, { bin: { claude: "echo called >> \"$HOME/asked.txt\"" } }));

test("a permission that goes ends the services and terminals below it, not a run; its id never counts again", () => withMachine(async (m) => {
  const shop = m.grant();
  const l = await allowed(m, shop);
  l.node(1, m.watch.here("run"), IN);
  l.node(2, m.watch.here("service"), { ...IN, purpose: "service" });
  l.node(3, `${detached(m.watch.here("left"))} ${TO_THE_END}`, IN);
  for (const n of ["run", "service", "left"]) await m.watch.came(n);
  l.send({ t: "eof", ch: 3, off: "0" });
  await l.of("exit", 3);
  m.gateway.change({ grants: [] });
  await m.watch.gone("service");
  await m.watch.gone("left");
  assert.ok(m.watch.alive.has("run"));
  const without = await m.gateway.link();
  assert.deepEqual(without.hello.confirmed, []);
  m.gateway.change({ grants: [shop] });
  await m.gateway.link();
  assert.equal((await m.ask({ do: "allow", grants: [shop.grant] })).noted, 0, "dead, also for the person here");
  assert.deepEqual(m.state().grants, []);
}));

test("a language server that ends by itself takes along what it had started, before its end is told", () => withMachine(async (m) => {
  const l = await allowed(m, m.grant());
  l.node(1, `${detached(m.watch.here("behind"))} ${TO_THE_END}`, { ...IN, purpose: "lsp" });
  await m.watch.came("behind");
  l.send({ t: "eof", ch: 1, off: "0" });
  assert.equal((await l.of("exit", 1)).ended, "self");
  await m.watch.gone("behind");
}));

test("taken back on this machine: everything below it ends, also what finished runs and containers left, and nothing else", () => withMachine(async (m) => {
  const [shop, other] = [m.grant(), m.grant({ ref: "project-2", name: "Other" })];
  const l = await withPermission(m, shop, other);
  const copy = (name) => { const dir = path.join(m.paths.copies, name); fs.mkdirSync(dir); fs.writeFileSync(path.join(dir, ".cbase-copy"), JSON.stringify({ copyId: name })); return dir; };
  const [mine, theirs] = [copy("mine"), copy("theirs")];
  l.node(1, m.watch.here("run"), IN);
  l.node(2, `${detached(m.watch.here("left"))} ${TO_THE_END}`, { ...IN, cwd: mine });
  l.node(3, `${detached(m.watch.here("other"))} ${TO_THE_END}`, { ...IN, projectId: "project-2", cwd: theirs });
  l.node(4, m.watch.here("other run"), { ...IN, projectId: "project-2" });
  for (const n of ["run", "left", "other", "other run"]) await m.watch.came(n);
  for (const ch of [2, 3]) { l.send({ t: "eof", ch, off: "0" }); await l.of("exit", ch); }
  l.start({ ch: 5, program: "docker", args: ["compose", "-p", "cbase-mine", "up"], purpose: "service", ...IN, cwd: mine });
  await l.of("exit", 5);
  fs.writeFileSync(path.join(m.home, "containers"), `aa1\tmine-db-1\t${path.join(mine, "infra")}\nbb2\ttheirs-db-1\t${theirs}\n`);
  const { code, out } = await m.command(["allow", "--take-back", shop.grant]);
  assert.equal(code, 0, out);
  assert.match(out, /^Taken back\. What worked there has ended\.\n/);
  await m.watch.gone("run"); await m.watch.gone("left");
  assert.deepEqual([...m.watch.alive.keys()].sort(), ["other", "other run"]);
  const docker = fs.readFileSync(path.join(m.home, "docker.txt"), "utf8");
  assert.match(docker, /^compose -p cbase-mine down --remove-orphans$/m);
  assert.match(docker, /^stop aa1$/m);
  assert.deepEqual((await m.gateway.link()).hello.confirmed, [other.grant]);
  assert.deepEqual([m.gateway.asked.at(-1).confirmed, m.gateway.asked.at(-1).takenBack], [[other.grant], [shop.grant]]);
  fs.writeFileSync(path.join(m.home, "stuck"), "");
  const second = await m.command(["allow", "--take-back", other.grant]);
  assert.deepEqual([second.code, /Still running there:\n {2}Container theirs-db-1/.test(second.out)], [1, true], second.out);
}, { bin: { docker: "echo \"$*\" >> \"$HOME/docker.txt\"; case \"$1\" in ps) cat \"$HOME/containers\";; stop) [ -f \"$HOME/stuck\" ] || grep -v \"^$2\" \"$HOME/containers\" > \"$HOME/c\"; mv \"$HOME/c\" \"$HOME/containers\" 2>/dev/null;; esac; exit 0" } }));

test("a stop pressed in cbase after a start whose answer was lost: it stays stopped", () => withMachine(async (m) => {
  const l = await allowed(m);
  const { gateway } = m;
  gateway.stop();
  const { stopId } = await gateway.ask((a) => a.stopId);
  assert.ok(l && m.state().stopId === stopId);
  gateway.startsLost = Infinity;
  await m.ask({ do: "start" });
  await gateway.until(() => gateway.started >= 1);
  assert.equal(m.state().starting, stopId);
  gateway.stop(); // the person has changed their mind; the start the machine repeats lifted the stop before this one
  gateway.startsLost = 0;
  const again = (await gateway.ask((a) => a.stopId)).stopId;
  assert.notEqual(again, stopId);
  await gateway.ask();
  assert.deepEqual([gateway.state.state, m.state().stopId, m.state().starting, m.state().stoppedBy], ["stopped", again, false, "cbase"]);
  await m.ask({ do: "start" });
  await gateway.link();
  assert.equal(gateway.state.state, "ok", "and this one can be lifted like any other");
}));

test("a program installed since the service started is found, and nothing that came for it meanwhile is lost", () => withMachine(async (m) => {
  const PROFILES = [".zshenv", ".zprofile", ".profile", ".bash_profile", ".bashrc"];
  const add = (line) => { for (const f of PROFILES) fs.appendFileSync(path.join(m.home, f), `${line}\n`); };
  add(`export PATH="${m.home}/bin"`); // whatever this computer has
  assert.equal((await m.connect()).code, 0);
  m.run();
  const l = await allowed(m);
  l.start({ ch: 1, program: "docker", args: ["x"], purpose: "tool", ...IN });
  assert.equal((await l.of("refused", 1)).error.code, "PROGRAM_MISSING");
  // It comes to the PATH with a line in the profile, as an installer writes it.
  fs.mkdirSync(path.join(m.home, "more"));
  fs.writeFileSync(path.join(m.home, "more", "docker"), "#!/bin/sh\nread x; echo \"got $x\"\n", { mode: 0o755 });
  add(`export PATH="${m.home}/more:$PATH"`);
  l.start({ ch: 2, program: "docker", args: ["x"], purpose: "tool", ...IN });
  l.data("in", 2, 0, "input\n"); // before the answer: nobody has read it yet
  const l2 = await m.gateway.link({ resume: [{ ch: 2, out: "0", err: "0" }] });
  assert.equal(l2.hello.procs.find((p) => p.ch === 2).in, "0", "so the server sends it again");
  l2.data("in", 2, 0, "input\n");
  await l2.of("exit", 2);
  assert.equal(l2.text(2), "got input\n");
}, { paired: false }));

test("stopped from cbase: everything ends, a new id goes back, and a restart of the service changes nothing", () => withMachine(async (m) => {
  const l = await allowed(m);
  l.node(1, m.watch.here("one"), IN);
  await m.watch.came("one");
  assert.equal(m.gateway.asked.at(-1).stopId, null);
  m.gateway.change({ state: "stopped" });
  await m.watch.gone("one");
  const { stopId } = await m.gateway.ask((a) => a.stopId);
  assert.match(stopId, /^[0-9a-f-]{36}$/);
  await m.crash();
  const links = m.gateway.links.length;
  m.run();
  assert.equal((await m.gateway.ask()).stopId, stopId);
  await m.gateway.ask();
  assert.equal(m.gateway.links.length, links, "no channel while it is stopped");
  assert.equal((await m.ask({ do: "start" })).started, true);
  await m.gateway.link();
  assert.equal(m.gateway.started, 1, "the server was told");
  assert.equal(m.gateway.asked.at(-1).stopId, null);
  assert.equal((await m.ask({ do: "stop" })).processes.length, 0);
  assert.notEqual((await m.gateway.ask((a) => a.stopId)).stopId, stopId, "every stop has an id of its own");
}));

test("removed: everything ends, the key is gone, the service ends for good", () => withMachine(async (m) => {
  const l = await allowed(m);
  l.node(1, m.watch.here("one"), IN);
  await m.watch.came("one");
  m.gateway.change({ state: "removed" });
  await m.watch.gone("one");
  assert.equal(await m.over, 4);
  assert.equal(m.state().id, null);
  assert.deepEqual(m.state().grants, []);
  assert.deepEqual(fs.readdirSync(m.paths.service).filter((n) => n.startsWith("key")), []);
  assert.equal(await m.run(), 4, "and does not begin again");
}));

test("a copy that is removed can be fetched back: its folder is moved, never deleted", () => withMachine(async (m) => {
  const l = await allowed(m);
  const copy = path.join(m.paths.copies, "shop", "chat");
  fs.mkdirSync(copy, { recursive: true });
  fs.writeFileSync(path.join(copy, ".cbase-copy"), "{\"copyId\":\"copy1\"}");
  fs.writeFileSync(path.join(copy, "work.txt"), "not pushed yet");
  assert.deepEqual((await l.op("a", "remove", { copyId: "copy1" })).body.left, []);
  assert.ok(!fs.existsSync(copy));
  const kept = fs.readdirSync(m.home, { recursive: true }).filter((n) => path.basename(n) === "work.txt");
  assert.deepEqual(kept.map((n) => fs.readFileSync(path.join(m.home, n), "utf8")), ["not pushed yet"]);
}));

test("with a copy go the containers of cbase in it, their data and the images built for them", () => withMachine(async (m) => {
  const l = await allowed(m);
  const copy = path.join(m.paths.copies, "shop");
  fs.mkdirSync(copy, { recursive: true });
  fs.writeFileSync(path.join(copy, ".cbase-copy"), "{\"copyId\":\"mine\"}");
  l.start({ ch: 1, program: "docker", args: ["compose", "-p", "cbase-mine", "up"], purpose: "service", ...IN, cwd: copy });
  await l.of("exit", 1);
  assert.deepEqual((await l.op("a", "remove", { copyId: "mine" })).body.left, []);
  assert.match(fs.readFileSync(path.join(m.home, "docker.txt"), "utf8"), /^compose -p cbase-mine down --remove-orphans --volumes --rmi local$/m);
}, { bin: { docker: "echo \"$*\" >> \"$HOME/docker.txt\"" } }));

test("a copy goes to the trash although nothing is allowed any more, but its data stays in Docker and is named; the last copy takes the mirrors along", () => withMachine(async (m) => {
  const l = await allowed(m);
  const lay = (name) => { const dir = path.join(m.paths.copies, name); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, ".cbase-copy"), JSON.stringify({ copyId: name })); return dir; };
  const mine = lay("mine"), other = lay("other"), mirror = (key) => path.join(m.paths.copies, ".mirror", key);
  for (const key of ["a".repeat(20), "b".repeat(20)]) fs.mkdirSync(mirror(key), { recursive: true });
  l.start({ ch: 1, program: "docker", args: ["compose", "-p", "cbase-mine", "up"], purpose: "service", ...IN, cwd: mine });
  await l.of("exit", 1);
  m.gateway.change({ grants: [] });
  l.ws.close();
  const next = await m.gateway.link();
  assert.equal((await next.op("a", "place", { copyId: "mine" })).error.code, "NOT_ALLOWED");
  assert.deepEqual((await next.op("b", "remove", { copyId: "mine" })).body.left, [{ kind: "volumes", name: "cbase-mine" }]);
  assert.deepEqual([fs.existsSync(mine), fs.existsSync(mirror("a".repeat(20)))], [false, true]);
  assert.match(fs.readFileSync(path.join(m.home, "docker.txt"), "utf8"), /^compose -p cbase-mine down --remove-orphans$/m);
  assert.doesNotMatch(fs.readFileSync(path.join(m.home, "docker.txt"), "utf8"), /--volumes/);
  assert.deepEqual((await next.op("c", "remove", { copyId: "other", mirrors: ["a".repeat(20)] })).body.left, []);
  assert.deepEqual([fs.existsSync(other), fs.existsSync(mirror("a".repeat(20))), fs.existsSync(mirror("b".repeat(20)))], [false, false, true]);
  assert.equal((await next.op("d", "remove", { copyId: "other", mirrors: ["../../x"] })).error.code, "OP_BAD");
}, { bin: { docker: "echo \"$*\" >> \"$HOME/docker.txt\"" } }));

test("while the channel stands the server still hears how the log goes on, and a stop whose message was lost arrives", () => withMachine(async (m) => {
  const l = await allowed(m);
  const { log } = await m.gateway.ask();
  l.node(1, m.watch.here("one"), IN);
  await m.watch.came("one");
  const later = await m.gateway.ask((a) => a.log.count > log.count);
  assert.match(later.log.head, /^[0-9a-f]{64}$/);
  assert.equal(m.gateway.links.length, 3, "for this no connection was dropped");
  m.gateway.state.state = "stopped"; // nobody cut the channel
  await m.watch.gone("one");
  await m.gateway.ask((a) => a.stopId);
}, { limits: { reportMs: 30 } }));

test("connecting: only encrypted, once, and nothing is connected with the wrong secret", () => withMachine(async (m) => {
  const refused = async (args, input, why) => { const r = await m.command(args, input); assert.equal(r.code, 1); assert.match(r.err, why); };
  await refused(["connect", "http://example.com"], "", /not encrypted/);
  for (const id of ["p", "-p", "--json"]) await refused(["connect", m.gateway.url, "--pairing", id, "--json"], "wrong", /refused/);
  await refused(["status"], "", /not connected to any/);
  assert.equal(await m.run(), 4);
  assert.equal((await m.connect()).code, 0);
  await refused(["connect", m.gateway.url, "--pairing", "p", "--json"], m.gateway.secret, /connected to .* already/);
  assert.equal(m.state().user, "Person");
  m.run();
  await m.gateway.link();
  const status = JSON.parse((await m.command(["status", "--json"])).out);
  assert.deepEqual([status.name, status.user, status.connected, status.running.length], ["Laptop", "Person", true, 0]);
  assert.match((await m.command(["status"])).out, /Laptop · .*\nconnected\n/);
}, { paired: false }));

test("what goes back to the server or lies there anyway is left out of the backups of this machine", async () => {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cbase-machine-")));
  const before = Object.fromEntries(["HOME", "ZDOTDIR"].map((n) => [n, process.env[n]]));
  Object.assign(process.env, { HOME: home, ZDOTDIR: home }); // its login shell is not that of whoever runs the test
  const paths = Object.fromEntries(["service", "copies", "logs", "tmp"].map((n) => [n, path.join(home, n)]));
  const left = [];
  const platform = { ...(await platformFor()), unbacked: async (folder) => { left.push([folder, fs.existsSync(folder)]); return true; }, key: { sign: async () => { throw new Error("no key"); }, remove: async () => {} }, notify: async () => false };
  try {
    new State(paths.service).set({ id: "machine1", server: "http://127.0.0.1:1" });
    const machine = await runMachine({ platform, paths, limits: { freeDisk: 0 } });
    await machine.close();
    assert.deepEqual(left, [[paths.service, true], [paths.copies, true]]);
  } finally {
    for (const [n, v] of Object.entries(before)) if (v === undefined) delete process.env[n]; else process.env[n] = v;
    fs.rmSync(home, { recursive: true, force: true });
  }
});
