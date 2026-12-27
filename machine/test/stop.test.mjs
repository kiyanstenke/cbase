// The stop (`cbase-machine stop`, or from cbase): it reaches what detached, it holds, and it says what still lives.
//
// SABOTAGE (each seen red; "hangs" waits for a process that is never ended): what a finished run left is not remembered, or not asked for by `halt`
// (hang) → "without its environment"; no mark of the service in `#strayed` (hangs), the stop not written by the command → "without a running
// service"; any Compose project noted, a failure passed over → "only Compose projects"; the server not told, the folder kept → "disconnecting"; the
// look at the end of a turn left out (hangs) → "seen once more"; no end of the rounds in `#insist` and `#over`, or `unknown` not told (hang) → "what
// nobody here may end"; the stop refused while the service starts, or `halted` not asked for then → "a stop while the service is starting"; the folder of
// containers not compared → "what an agent started with Compose"; the names not taken off after a `down`, or `silent` not asked → "without Docker";
// no `down` before hello → "after a crash"; containers not named → "disconnecting with containers"; `sure` always true → "it ends what runs"; the
// commands gone before what is hosted has ended → "while the service ends" (hangs); a list that cannot be read taken for an empty one in `#over` (hangs) →
// "while nobody can see what runs".
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { IN, TO_THE_END, allowed, came, detached, withMachine } from "./bench.mjs";

const BLIND = new URL("blind.mjs", import.meta.url).href;
const UNREACHABLE = new URL("unreachable.mjs", import.meta.url).href;

test("it ends what runs, what a finished run left behind, and what detached twice", () => withMachine(async (m) => {
  const l = await allowed(m);
  l.node(1, `${detached(m.watch.here("left"))} ${TO_THE_END}`, IN);
  await m.watch.came("left");
  l.send({ t: "eof", ch: 1, off: "0" });
  assert.equal((await l.of("exit", 1)).ended, "self");
  l.send({ t: "forget", ch: 1, out: "0", err: "0" });
  l.node(2, `${detached(`${detached(m.watch.here("twice"))} ${m.watch.here("once")}`)} ${m.watch.here("run")}`, IN);
  l.node(3, `process.on("SIGTERM", () => {}); ${m.watch.here("stubborn")}`, { ...IN, purpose: "service" });
  for (const n of ["twice", "once", "run", "stubborn"]) await m.watch.came(n);
  assert.ok(m.watch.alive.has("left"), "a run that ended in order takes nothing with it");
  const { code, out } = await m.command(["stop"]);
  assert.equal(code, 0, out);
  assert.equal(m.watch.alive.size, 0, "when the command says so, nothing lives any more");
  // launchd did not start this service, so no system could prove it: it does not claim more than it knows.
  assert.match(out, /Everything cbase knows of here has ended\. This system cannot show everything/);
  assert.match(out, /Not stopped: .*apps opened by the system/);
  assert.ok((await m.gateway.ask((a) => a.stopId)).stopId);
  const links = m.gateway.links.length;
  await m.end();
  m.run();
  await m.gateway.ask((a) => a.stopId);
  assert.equal(m.gateway.links.length, links, "it holds over a new start of the service");
  assert.equal((await m.command(["start"])).code, process.platform === "linux" ? 1 : 0, "starting again wants a person: there is a dummy for one on macOS only");
}));

test("without its environment and without a parent it is still known: it was seen while the run lived", () => withMachine(async (m) => {
  const l = await allowed(m);
  l.node(1, `${detached(m.watch.here("bare"), "env: {}")} ${TO_THE_END}`, IN);
  await m.watch.came("bare");
  const run = path.join(m.paths.service, "run");
  const noted = () => fs.readdirSync(run).map((n) => { try { return JSON.parse(fs.readFileSync(path.join(run, n, "about.json"), "utf8")).family.length; } catch { return 0; } });
  while (!noted().some((n) => n > 0)) await new Promise((r) => { setImmediate(r); });
  l.send({ t: "eof", ch: 1, off: "0" });
  await l.of("exit", 1);
  assert.equal((await m.command(["stop"])).code, 0);
  assert.ok(!m.watch.alive.has("bare"));
}, { limits: { familyMs: 20 } }));

test("what detaches without a trace is seen once more when the turn is over, before its parent is gone", () => withMachine(async (m) => {
  const l = await allowed(m);
  l.node(1, `process.stdin.once("data", () => { ${detached(m.watch.here("bare"), "env: {}")} process.stdin.once("data", () => console.log(JSON.stringify({ type: "result" }))); }); ${TO_THE_END}`, IN);
  await l.of("started", 1);
  const run = path.join(m.paths.service, "run");
  const about = () => { try { return JSON.parse(fs.readFileSync(path.join(run, "1", "about.json"), "utf8")); } catch { return {}; } };
  await came(() => about().startedAt); // the look at its start is over
  l.data("in", 1, 0, "a");
  await m.watch.came("bare");
  assert.equal(about().family.length, 0);
  l.data("in", 1, 1, "b");
  await came(() => about().family.length > 0);
  l.send({ t: "eof", ch: 1, off: "2" });
  await l.of("exit", 1);
  assert.equal((await m.command(["stop"])).code, 0);
  await m.watch.gone("bare");
}, { limits: { familyMs: 100_000_000 } }));

test("while nobody can see what runs, a stopped turn is not over: what it left behind is looked for again, and ends", () => withMachine(async (m) => {
  const l = await allowed(m);
  l.node(1, `${detached(m.watch.here("left"))} ${m.watch.here("run")}`, IN);
  await m.watch.came("left"); await m.watch.came("run");
  const blind = path.join(m.home, "blind");
  fs.writeFileSync(blind, "");
  l.send({ t: "stop", ch: 1, how: "hard" });
  await m.watch.gone("run");
  const looks = fs.statSync(blind).size;
  await came(() => fs.statSync(blind).size > looks + 1);
  assert.ok(m.watch.alive.has("left"));
  fs.rmSync(blind);
  assert.equal((await l.of("exit", 1)).ended, "stopped");
  await m.watch.gone("left");
}, { imports: [BLIND], limits: { familyMs: 100_000_000 } }));

test("what nobody here may end holds nothing up: it is told as unknown and named, and the service ends", () => withMachine(async (m) => {
  const l = await allowed(m);
  const copy = path.join(m.paths.copies, "shop", "chat");
  fs.mkdirSync(copy, { recursive: true });
  fs.writeFileSync(path.join(copy, ".cbase-copy"), "{\"copyId\":\"copy1\"}");
  // As `sudo` in a shell: it holds the output of the run open, and no signal of the person reaches it.
  const file = path.join(m.home, "unreachable");
  const child = `require("node:fs").writeFileSync(${JSON.stringify(file)}, String(process.pid)); ${m.watch.here("foreign")}`;
  const run = `require("node:child_process").spawn(process.execPath, ["-e", ${JSON.stringify(child)}], { stdio: "inherit" }); setInterval(() => {}, 1e6);`;
  l.node(1, run, { ...IN, cwd: copy });
  await m.watch.came("foreign");
  l.send({ t: "stop", ch: 1, how: "hard" });
  const l2 = await m.gateway.link();
  assert.deepEqual([l2.hello.procs[0].state, l2.hello.procs[0].exit], ["unknown", null], "nothing may be started beside it");
  const { left } = await came(() => m.log().find((e) => e.event === "unknown"));
  assert.deepEqual(left, ["node"]);
  assert.deepEqual((await l2.op("a", "remove", { copyId: "copy1" })).body.left.map((x) => x.kind), ["process", "folder"]);
  assert.ok(fs.existsSync(copy));
  const { code, out, err } = await m.command(["stop"]);
  assert.equal(code, 1, err);
  assert.match(out, /except for:\n {2}node \(\d+\)/);
  assert.equal(await m.end(), 0, "an update or a signal does not wait for it");
  assert.ok(m.watch.alive.has("foreign"));
  m.watch.release("foreign");
}, { imports: [UNREACHABLE] }));

test("while the service ends what it hosts, a person can still ask it", () => withMachine(async (m) => {
  const l = await allowed(m);
  const marker = path.join(m.home, "asked-to-end");
  l.node(1, `process.on("SIGTERM", () => require("node:fs").writeFileSync(${JSON.stringify(marker)}, "")); ${m.watch.here("stubborn")}`, { ...IN, purpose: "service" });
  await m.watch.came("stubborn");
  const over = m.end();
  await came(() => fs.existsSync(marker));
  assert.equal((await came(() => m.ask({ do: "status" }))).running.length, 1);
  assert.equal(JSON.parse((await m.command(["status", "--json"])).out).connected, false);
  m.watch.release("stubborn");
  assert.equal(await over, 0);
}, { limits: { hardAfterMs: 100_000_000 } }));

test("a stop while the service is starting holds at once, and is done before anything goes on", () => withMachine(async (m) => {
  const l = await allowed(m);
  l.node(1, m.watch.here("one"), IN);
  await m.watch.came("one");
  await m.crash();
  m.slowShell();
  const links = m.gateway.links.length;
  fs.rmSync(m.endpoint, { force: true }); // the one of the service that crashed: nobody answers there, and the command would do the work itself
  m.run();
  await came(() => fs.existsSync(m.endpoint));
  let answer = null;
  const stopped = (async () => { answer = await m.command(["stop"]); })();
  await came(() => m.state().stopId);
  assert.equal(answer, null, "noted, though the service cannot do anything yet");
  fs.writeFileSync(path.join(m.home, "go"), "");
  await stopped;
  assert.equal(answer.code, 0, answer.err);
  await m.watch.gone("one");
  assert.equal((await m.gateway.ask()).stopId, m.state().stopId);
  assert.equal(m.gateway.links.length, links, "it opened no channel");
}));

test("without a running service the command ends what a crash left, and the stop is there when the service comes back", () => withMachine(async (m) => {
  const l = await allowed(m);
  l.node(1, m.watch.here("one"), IN);
  l.node(2, `${detached(m.watch.here("left"))} ${TO_THE_END}`, IN);
  await m.watch.came("one"); await m.watch.came("left");
  l.send({ t: "eof", ch: 2, off: "0" });
  await l.of("exit", 2);
  l.send({ t: "forget", ch: 2, out: "0", err: "0" });
  await m.crash();
  fs.rmSync(path.join(m.paths.service, "run", "strays.json"), { force: true }); // a crash before it was written: only the mark is left
  assert.ok(m.watch.alive.has("one") && m.watch.alive.has("left"), "a crash of the service ends nothing");
  assert.equal((await m.command(["stop"])).code, 0);
  assert.equal(m.watch.alive.size, 0);
  const { stopId } = m.state();
  assert.match(stopId ?? "", /^[0-9a-f-]{36}$/);
  m.run();
  assert.equal((await m.gateway.ask()).stopId, stopId);
}));

// The docker here only writes down what it was asked, and fails for one project.
test("only Compose projects that were started here are taken down, and one that stays is named", () => withMachine(async (m) => {
  const l = await allowed(m);
  const up = (ch, name) => l.start({ ch, program: "docker", args: ["compose", "-p", name, "up"], purpose: "service", ...IN }).of("exit", ch);
  await up(1, "cbase-good"); await up(2, "cbase-bad"); await up(3, "mine");
  const { code, out } = await m.command(["stop", "--json"]);
  assert.equal(code, 1);
  assert.deepEqual(JSON.parse(out).projects, ["cbase-bad"]);
  const asked = fs.readFileSync(path.join(m.home, "docker.txt"), "utf8").split("\n").filter((x) => x.includes(" down"));
  assert.deepEqual(asked.sort(), ["compose -p cbase-bad down --remove-orphans", "compose -p cbase-good down --remove-orphans"], "the data stays, and nobody else's project is touched");
}, { bin: { docker: "echo \"$*\" >> \"$HOME/docker.txt\"\ncase \"$*\" in *cbase-bad*down*) exit 1;; esac" } }));

// Docker as a table: `<id> <name> <folder>` per container that runs. "stuck" stays.
const DOCKER = [
  'T="$HOME/containers"; echo "$*" >> "$HOME/docker.txt"; [ -f "$HOME/docker-off" ] && exit 1',
  'case "$1" in',
  '  ps) cat "$T" 2>/dev/null;;',
  '  stop) shift; for id; do grep -v "^$id.*[a-z]" "$T" > "$T.new"; grep "^$id.*stuck" "$T" >> "$T.new"; mv "$T.new" "$T"; done;;',
  '  version) echo 1;;',
  'esac; exit 0',
].join("\n");
const contains = (m, ...rows) => fs.writeFileSync(path.join(m.home, "containers"), rows.map((r) => `${r.join("\t")}\n`).join(""));
const asked = (m) => { try { return fs.readFileSync(path.join(m.home, "docker.txt"), "utf8").trim().split("\n"); } catch { return []; } };

test("what an agent started with Compose in a copy is stopped too, under whatever name, and nothing of the person's own", () => withMachine(async (m) => {
  await allowed(m);
  const copy = path.join(m.paths.copies, "shop", "chat");
  fs.mkdirSync(copy, { recursive: true });
  contains(m, ["aa1", "chat-db-1", copy], ["bb2", "shop-db-1", path.join(m.home, "shop")], ["cc3", "beside", `${m.paths.copies}-old`], ["dd4", "chat-stuck-1", path.join(copy, "infra")]);
  const { code, out } = await m.command(["stop"]);
  assert.equal(code, 1);
  assert.match(out, /except for:\n {2}Container chat-stuck-1\n/);
  assert.deepEqual(asked(m).filter((x) => /^(update|stop)/.test(x)), ["update --restart=no aa1 dd4", "stop aa1 dd4"], "nor does it come back when Docker starts again");
  assert.match(fs.readFileSync(path.join(m.home, "containers"), "utf8"), /shop-db-1[^]*beside/);
}, { bin: { docker: DOCKER } }));

test("without Docker nothing counts as left, but it is said; and what was taken down once is not asked for again", () => withMachine(async (m) => {
  const l = await allowed(m);
  l.start({ ch: 1, program: "docker", args: ["compose", "-p", "cbase-abc", "up"], purpose: "service", ...IN });
  await l.of("exit", 1);
  assert.deepEqual(m.state().compose, [{ name: "cbase-abc", projectId: "project-1", workspaceId: "ws" }]);
  fs.writeFileSync(path.join(m.home, "docker-off"), "");
  const off = await m.command(["stop"]);
  assert.equal(off.code, 0, off.out);
  assert.match(off.out, /Docker does not answer, so its containers could not be asked/);
  fs.rmSync(path.join(m.home, "docker-off"));
  const on = await m.command(["stop"]);
  assert.deepEqual([on.code, /Docker/.test(on.out)], [0, false]);
  assert.deepEqual(m.state().compose, []);
  const before = asked(m).filter((x) => x.includes("down")).length;
  await m.command(["stop"]);
  assert.equal(asked(m).filter((x) => x.includes("down")).length, before);
}, { bin: { docker: DOCKER } }));

test("after a crash the containers of cbase are taken down before the service says hello, as its processes are ended", () => withMachine(async (m) => {
  const l = await allowed(m);
  l.start({ ch: 1, program: "docker", args: ["compose", "-p", "cbase-abc", "up"], purpose: "service", ...IN });
  await l.of("exit", 1);
  await m.crash();
  assert.ok(!asked(m).some((x) => x.includes("down")));
  m.run();
  await m.gateway.link();
  assert.ok(asked(m).includes("compose -p cbase-abc down --remove-orphans"));
}, { bin: { docker: DOCKER } }));

test("disconnecting with containers that stay names them, and nothing is removed as long as something runs", () => withMachine(async (m) => {
  const l = await allowed(m);
  const copy = path.join(m.paths.copies, "chat");
  fs.mkdirSync(copy);
  l.start({ ch: 1, program: "docker", args: ["compose", "-p", "cbase-bad", "up"], purpose: "service", ...IN });
  await l.of("exit", 1);
  contains(m, ["dd4", "chat-stuck-1", copy]);
  const { code, err } = await m.command(["uninstall", "--json"]);
  assert.equal(code, 1);
  assert.match(err, /disconnected, but nothing was removed yet\. Still running: Compose project cbase-bad, Container chat-stuck-1/);
  assert.ok(fs.existsSync(path.join(m.paths.service, "state.json")));
}, { bin: { docker: DOCKER.replace("case \"$1\" in", "case \"$*\" in *cbase-bad*down*) exit 1;; esac\ncase \"$1\" in") } }));

test("disconnecting without a service, and uninstalling: the key and the sign-ins go, the copies and the log stay", () => withMachine(async (m) => {
  await m.gateway.link();
  await m.crash();
  const copy = path.join(m.paths.copies, "shop", "chat");
  fs.mkdirSync(copy, { recursive: true });
  fs.writeFileSync(path.join(copy, ".cbase-copy"), "{\"copyId\":\"copy1\"}");
  const { code, out, err } = await m.command(["uninstall", "--json"]);
  assert.equal(code, 0, err);
  assert.deepEqual(JSON.parse(out), { copies: [copy], logs: m.paths.logs, told: true, trash: null, docker: false, signedOut: true });
  assert.ok(!fs.existsSync(m.paths.service));
  assert.equal(m.gateway.left, true, "the server was told, signed");
  assert.ok(fs.existsSync(copy) && m.log().some((e) => e.event === "removed"));
}));
