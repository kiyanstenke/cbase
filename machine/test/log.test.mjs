// The log of the machine: readable, whole, and a change of it is noticed (machine/log.js, machine/witness.js).
//
// SABOTAGE (each seen red): the note of the last line not taken up, the sum before not compared, the last line not compared → "a line changed"; the
// clearing not noted → "old days"; readable by others → "one line after the other"; `must` like `add`, `add` without waiting → "without room"; escape
// characters let through, the value behind -e kept → "what a person reads"; the same id twice, any message read, a line of any length → "the
// commands of an agent"; the environment in the line, no end, the witness not fed, `node` without its text → "the service writes
// down"; `#beyond` always false, or texts not cut → "a server that may do nothing"; the whole file read for its last line, or a constructor that throws →
// "a file larger"; no second part, or the parts in the order of texts → "a day with much in it"; the file chosen by the clock alone → "a clock that goes
// back"; what was only counted never told → "of one reason"; `has` always true, `broke` not said, not kept in the state, or `verify` without it → "the line the server was told last"; what is not there
// taken for another log, or for none → "a line that was cleared".
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { IN as HERE, allowed, withMachine } from "./bench.mjs";
import { Log, commandOf, dayOf, readable } from "../log.js";
import { Witness, commandsIn } from "../witness.js";

const DAY = 86_400_000;
function place(run) {
  const service = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-machine-"));
  const h = { now: new Date(2026, 0, 5, 12).getTime(), dir: path.join(service, "logs"), service };
  h.open = (more = {}) => new Log({ dir: h.dir, service, now: () => h.now, ...more });
  h.file = (n = 0) => path.join(h.dir, fs.readdirSync(h.dir).sort()[n]);
  h.edit = (n, change) => fs.writeFileSync(h.file(n), change(fs.readFileSync(h.file(n), "utf8").split("\n").filter(Boolean)).map((l) => `${l}\n`).join(""));
  try { return run(h); } finally { fs.rmSync(service, { recursive: true, force: true }); }
}
const filled = (h, days = 1) => { const log = h.open(); for (let d = 0; d < days; d++) { for (let i = 0; i < 4; i++) log.add({ event: "started", purpose: "run", program: "claude", cwd: `/x/${i}` }); if (d < days - 1) h.now += DAY; } return log; };

test("one line after the other, each with the sum of the one before, readable by the user alone", () => place((h) => {
  const log = filled(h, 2);
  assert.deepEqual(log.verify(), { ok: true, from: 1, to: 8, faults: [] });
  assert.deepEqual(fs.readdirSync(h.dir), [`${dayOf(h.now - DAY)}.jsonl`, `${dayOf(h.now)}.jsonl`]);
  assert.equal(fs.statSync(h.file()).mode & 0o077, 0);
  assert.equal(log.head.count, 8);
  const { head } = log;
  assert.deepEqual(h.open().head, head, "it goes on where it stopped");
  h.open().add({ event: "stopped" });
  assert.equal(h.open().verify().ok, true);
}));

test("a line changed, taken out, added or cut off, a file missing: each is noticed", () => {
  const broken = {
    changed: (h) => h.edit(0, (l) => l.map((x, i) => (i === 1 ? x.replace("/x/1", "/x/9") : x))),
    "taken out": (h) => h.edit(0, (l) => l.filter((_, i) => i !== 1)),
    "taken out, numbers mended": (h) => h.edit(0, (l) => l.filter((_, i) => i !== 1).map((x, i) => x.replace(/"n":\d+/, `"n":${i + 1}`))),
    added: (h) => h.edit(1, (l) => [...l, JSON.stringify({ n: 9, t: h.now, event: "started", prev: "" })]),
    "the end cut off": (h) => h.edit(1, (l) => l.slice(0, -1)),
    "the first file gone": (h) => fs.rmSync(h.file(0)),
    "the last file gone": (h) => fs.rmSync(h.file(1)),
    "all gone": (h) => { fs.rmSync(h.file(1)); fs.rmSync(h.file(0)); },
    "half a line": (h) => fs.appendFileSync(h.file(1), "{\"n\":9"),
    "the note gone too": (h) => fs.rmSync(path.join(h.service, "log-head")),
  };
  for (const [name, harm] of Object.entries(broken)) {
    place((h) => {
      filled(h, 2);
      harm(h);
      assert.equal(h.open().verify().ok, false, name);
      h.open().add({ event: "started" }); // and going on does not cover it up
      if (name !== "the note gone too") assert.equal(h.open().verify().ok, false, `${name}, after another line`);
    });
  }
});

test("old days go as a whole and say so; the rest is still whole", () => place((h) => {
  const log = h.open({ days: 3 });
  for (let d = 0; d < 7; d++) { log.add({ event: "started", d }); h.now += DAY; }
  log.add({ event: "started", d: 7 });
  const left = fs.readdirSync(h.dir);
  assert.ok(left.length <= 5 && left.length >= 3, left.join());
  const v = log.verify();
  assert.deepEqual([v.ok, v.faults], [true, []]);
  assert.ok(v.from > 1);
  const small = h.open({ bytes: 1 });
  h.now += DAY;
  small.add({ event: "started" });
  assert.equal(fs.readdirSync(h.dir).length, 1, "too large: only the day itself stays");
  assert.equal(small.verify().ok, true);
}));

test("without room nothing starts unseen, and what happened meanwhile is written later, in order", () => place((h) => {
  const log = filled(h);
  const append = fs.appendFileSync;
  fs.appendFileSync = () => { throw Object.assign(new Error("ENOSPC"), { code: "ENOSPC" }); };
  try {
    assert.throws(() => log.must({ event: "started" }), /ENOSPC/);
    log.add({ event: "ended", x: 1 });
    log.add({ event: "ended", x: 2 });
  } finally { fs.appendFileSync = append; }
  log.must({ event: "started", x: 3 });
  assert.deepEqual(log.last(3).map((e) => [e.n, e.x]), [[5, 1], [6, 2], [7, 3]]);
  assert.equal(log.verify().ok, true);
}));

test("a day with much in it goes on in another file, and all of them are one log", () => place((h) => {
  const log = h.open({ part: 300 });
  for (let i = 0; i < 40; i++) log.add({ event: "started", i });
  const names = log.files();
  assert.ok(names.length > 10, "the tenth part comes behind the ninth");
  assert.deepEqual(names.slice(0, 2), [`${dayOf(h.now)}.jsonl`, `${dayOf(h.now)}.2.jsonl`]);
  assert.deepEqual([log.verify().ok, log.verify().to], [true, 40]);
  assert.deepEqual(log.last(40).map((e) => e.i), Array.from({ length: 40 }, (_, i) => i));
  h.now += DAY;
  h.open({ part: 300, bytes: 700 }).add({ event: "started" });
  assert.ok(log.files().length < 4, "the oldest parts go first, also of the same day");
  assert.equal(log.verify().ok, true);
}));

test("a clock that goes back, or a flight to the west: the lines go on behind the last one", () => place((h) => {
  const log = h.open();
  log.add({ event: "started" });
  h.now += DAY;
  log.add({ event: "started" });
  h.now -= DAY;
  log.add({ event: "started" });
  h.open().add({ event: "started" });
  assert.deepEqual([log.files().length, h.open().verify()], [2, { ok: true, from: 1, to: 4, faults: [] }]);
}));

test("of one reason an hour gets so many lines and then one with the number; another reason is told all the same", () => place((h) => {
  const log = h.open();
  for (let i = 0; i < 500; i++) log.add({ event: "refused", reason: "NOT_ALLOWED", project: `project-${i}` });
  const lines = log.head.count;
  assert.ok(lines < 50);
  log.add({ event: "refused", reason: "START_BAD" });
  log.add({ event: "refused", what: "update", reason: "anything the server had a hand in" });
  assert.equal(log.head.count, lines + 2);
  h.now += 3_600_000;
  log.add({ event: "started" });
  assert.deepEqual(log.last(2).map((e) => [e.event, e.reason, e.more]), [["refused", "NOT_ALLOWED", 500 - lines], ["started", undefined, undefined]]);
  for (let i = 0; i < 100; i++) log.add({ event: "refused", reason: "NOT_ALLOWED" });
  log.settle();
  assert.equal(log.last(1)[0].more, 100 - lines, "the end of the service tells it too");
}));

test("a file larger than any string, garbage, a folder that is none: the log opens, says what is wrong, and goes on", () => {
  const harms = {
    "600 MB in one line": (h) => fs.truncateSync(h.file(), 600 * 1024 * 1024),
    "garbage": (h) => fs.writeFileSync(h.file(), Buffer.alloc(3_000_000, "x\n")),
    "a folder": (h) => { fs.rmSync(h.file()); fs.mkdirSync(path.join(h.dir, `${dayOf(h.now)}.jsonl`)); },
    "no folder for it": (h) => { fs.rmSync(h.dir, { recursive: true }); fs.writeFileSync(h.dir, ""); },
  };
  for (const [name, harm] of Object.entries(harms)) {
    place((h) => {
      filled(h);
      harm(h);
      const log = h.open();
      assert.equal(log.head.count, 4, `${name}: no number twice`);
      log.add({ event: "stopped" }); // does not throw, whatever became of it
      const v = log.verify();
      assert.equal(v.ok, false, name);
      assert.ok(v.faults.length > 0 && v.faults.length <= 100);
      log.last(10);
    });
  }
});

test("the line the server was told last is looked for again: a log written anew and made longer is no continuation", () => withMachine(async (m) => {
  const l = await allowed(m);
  const { gateway } = m;
  // As the gateway does: what stood there before this request, and then what this one brings.
  let known = null;
  gateway.answer = (r) => { const before = known; known = { count: r.log.count, head: r.log.head }; return [200, { id: gateway.id, token: "token-placeholder", ...gateway.state, log: before }]; };
  const asks = async () => { const next = gateway.ask(); gateway.links.at(-1).ws.close(); return (await next).log.broke; };
  const lines = async (n, ch) => { for (let i = 0; i < n; i++) { link.node(ch + i, "", HERE); await link.of("exit", ch + i); } };
  let link = l;
  for (let i = 0; i < 3; i++) { assert.equal(await asks(), undefined, "it goes on"); link = await gateway.link(); await lines(1, 10 * (i + 1)); }
  await m.end();
  const old = known;
  for (const f of fs.readdirSync(m.paths.logs)) fs.rmSync(path.join(m.paths.logs, f));
  fs.rmSync(path.join(m.paths.service, "log-head"));
  const forged = new Log({ dir: m.paths.logs, service: m.paths.service });
  for (let i = 0; i < old.count + 5; i++) forged.must({ event: "ended" });
  assert.equal(forged.verify().ok, true, "by itself it looks whole");
  m.run();
  await gateway.link();
  await m.crash(); // before it could be told
  const next = gateway.ask();
  m.run();
  assert.equal((await next).log.broke, true);
  link = await gateway.link();
  assert.equal(await asks(), undefined, "told once");
  await gateway.link();
  const checked = await m.command(["verify"]);
  assert.equal(checked.code, 1, "the person here learns it too");
  assert.ok(checked.out.includes(`the server knew another line as number ${old.count}`), checked.out);
}));

test("a line that was cleared, or cannot be read, is not taken for another log; one that is missing is", () => place((h) => {
  const log = h.open({ days: 2 });
  const heads = [];
  for (let day = 0; day < 5; day++) { for (let i = 0; i < 3; i++) { log.must({ event: "ended" }); heads.push(log.head); } h.now += DAY; }
  assert.deepEqual(heads.map((x) => log.has(x)), heads.map(() => true));
  assert.equal(log.has({ ...heads.at(-3), head: "0".repeat(64) }), false);
  assert.equal(log.has({ count: 99, head: heads[0].head }), false, "a line this log never came to");
  const newest = path.join(h.dir, log.files().at(-1));
  fs.writeFileSync(newest, fs.readFileSync(newest, "utf8").split("\n").filter((x) => !x.startsWith(`{"n":${heads.at(-2).count},`)).join("\n"));
  assert.equal(log.has(heads.at(-2)), false);
  fs.rmSync(newest); fs.mkdirSync(newest);
  assert.equal(log.has(heads.at(-2)), true);
}));

test("a server that may do nothing cannot fill the log, and the stop works with whatever lies there", () => withMachine(async (m) => {
  const l = await m.gateway.link();
  const long = "p".repeat(20_000);
  for (let ch = 1; ch <= 300; ch++) l.node(ch, "", { projectId: `${ch}${long}`, chatId: `${ch}${long}`, cwd: `/${ch}${long}` });
  await l.of("refused", 300);
  const file = path.join(m.paths.logs, fs.readdirSync(m.paths.logs)[0]);
  assert.ok(fs.statSync(file).size < 100_000, `${fs.statSync(file).size} bytes`);
  assert.equal((await m.command(["verify"])).code, 0);
  fs.truncateSync(file, 600 * 1024 * 1024);
  assert.equal((await m.command(["stop"])).code, 0);
  await m.crash();
  assert.equal((await m.command(["stop"])).code, 0, "without the service too");
  assert.equal((await m.command(["verify"])).code, 1);
  m.run();
  await m.gateway.ask();
}));

test("what a person reads is one line, and cannot move the cursor", () => {
  const text = readable({ n: 1, t: 0, event: "started", purpose: "tool", program: "shell", cwd: "/x", command: "echo \u001b[2J\nrm", prev: "abc" });
  assert.match(text, /started {4}tool shell {2}\$ echo ·\[2J·rm {2}in \/x$/);
  assert.equal(commandOf(["clone", "https://me:secret@example.com/x.git", "-e", "A=secret", "--env=B=secret", { text: "0" }], "docker"), "clone https://…@example.com/x.git -e A=… --env=B=… <stored text 0>");
});

test("the commands of an agent are read from what its CLI prints, once each, in whatever pieces it comes", () => {
  const claude = (id, command, name = "Bash") => JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: "x" }, { type: "tool_use", id, name, input: { command } }] } });
  const codex = (type, id, command) => JSON.stringify({ type, item: { id, type: "command_execution", command } });
  const lines = [
    claude("a", "ls é"), claude("a", "ls é"), claude("b", "no", "Other"), "no JSON \"tool_use\"", JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", content: claude("z", "not run") }] } }),
    codex("item.started", "0", "/bin/zsh -lc 'make'"), codex("item.completed", "0", "/bin/zsh -lc 'make'"), codex("item.completed", "1", ["git", "status"]), claude("big", "x".repeat(5_000_000)), JSON.stringify({ type: "user", message: { content: [{ type: "tool_use", id: "y", name: "Bash", input: { command: "nobody ran this" } }] } }), claude("c", "last"),
  ];
  const all = Buffer.from(`${lines.join("\n")}\n`);
  for (const size of [all.length, 7_919, 65_536]) {
    const said = [];
    const w = new Witness((c) => said.push(c));
    for (let at = 0; at < all.length; at += size) w.bytes(all.subarray(at, at + size));
    assert.deepEqual(said, ["ls é", "/bin/zsh -lc 'make'", "git status", "last"]);
  }
  assert.deepEqual(commandsIn("{}"), []);
});

test("the service writes down every start with its end, no value of the environment, and the commands of its agents", () => withMachine(async (m) => {
  const grant = m.grant();
  await m.gateway.link();
  m.gateway.change({ grants: [grant] });
  await m.gateway.link();
  await m.ask({ do: "allow", grants: [grant.grant] });
  const l = await m.gateway.link();
  const IN = { workspaceId: "ws", projectId: "project-1", env: { CBASE_X: "placeholder-secret" } };
  const says = JSON.stringify({ type: "item.started", item: { id: "1", type: "command_execution", command: "make all" } });
  l.node(1, `console.log(${JSON.stringify(says)}); process.exitCode = 3`, IN);
  await l.of("exit", 1);
  l.start({ ch: 2, program: "shell", args: ["true"], purpose: "tool", ...IN });
  await l.of("exit", 2);
  l.node(3, "", { projectId: "project-2" });
  await l.of("refused", 3);
  const log = m.log();
  const seen = log.map(({ event, program, command, exit, chat, reason, name }) => JSON.stringify([event, program ?? name ?? null, command ?? null, exit ?? null, chat ?? null, reason ?? null]));
  for (const row of [
    ["allowed", "Shop", null, null, null, null], ["started", "node", `-e console.log(${JSON.stringify(says)}); process.exitCode = 3`, null, "chat", null], ["command", null, "make all", null, "chat", null], ["ended", null, null, { code: 3, ended: "self" }, "chat", null],
    ["started", "shell", "true", null, "chat", null], ["refused", "node", null, null, "chat", "NOT_ALLOWED"],
  ]) assert.ok(seen.includes(JSON.stringify(row)), JSON.stringify(row));
  assert.ok(!JSON.stringify(log).includes("placeholder-secret"));
  assert.equal((await m.command(["verify"])).code, 0);
  assert.match((await m.command(["log"])).out, /command +chat chat|command +\$ make all/);
  fs.writeFileSync(path.join(m.paths.logs, fs.readdirSync(m.paths.logs).find((n) => n.endsWith(".jsonl"))), "");
  const v = await m.command(["verify"]);
  assert.deepEqual([v.code, /CHANGED OR DAMAGED/.test(v.out)], [1, true]);
}));
