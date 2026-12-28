// What belongs to a chat beside its folder, on a connected machine: the memory of its agent, the files a person attached, the files it made, the
// instructions in its folder, the guard against detached commands. With both CLIs, over the real way in both directions (machines/belongings.js).
//
// SABOTAGE (each seen red):
//   machines/belongings.js `named` returns the text as it is → "a file the person attached …" (both ways of writing paths)
//   there/belongings.cjs answers every attachment as missing → "a file the person attached …" (it goes twice)
//   machines/run.js `translates` does not ask `has` → "a file for a process that waits …"
//   machines/belongings.js without `ours` → "what the agent made …" (a script of a workflow comes from the machine)
//   runs/outputs-view.js without `outputRootsThere` → "what the agent made …"
//   machines/sessions.js `laySession` only pulls, or run.js without layDown → "the memory goes along …"
//   runs/session-location.js without the mirrors → "the memory goes along …" (the server does not find it)
//   machines/sessions.js takes a short file for a whole one → "a memory that could not be fetched …"
//   machines/program-there.js lets an output it could not take run off with resume() → "a memory that cannot be written here …" (hangs)
//   machines/belongings.js `home` writes its note without asking for the chat → "a chat that is deleted for good while …"
//   server.js without machineBack → "a memory that could not be fetched …"
//   machines/belongings.js `elsewhere` leaves the record as it is → "a memory that comes too late …"
//   runs/system-prompt.js memoryInRounds without `bound` → "the instructions of the folder …"
//   chats/erase.js without `forgetBelongings`, chats/sessions.js without the mirrors → "a chat that is deleted …"
//   machines/run.js without `bashGuardAt` → "the guard against detached commands …"
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { sessionSlug } from "../electron/server/runs/session-transfer.js";
import * as store from "../electron/server/store.js";
import { MACHINE, withChatThere } from "./machine-bench.mjs";

const upload = async (b, name, text) => {
  const r = await fetch(`${b.base}/api/chats/${b.chat.id}/attachments?name=${encodeURIComponent(name)}`, { method: "POST", headers: { "Content-Type": "text/plain", Connection: "close" }, body: text });
  return r.json();
};
const sendWith = (b, text, ...attachments) => b.call("POST", `/api/chats/${b.chat.id}/message`, { text, attachments });
const puts = (b) => b.machine.frames().filter((f) => f.t === "op" && f.op === "put" && f.args.rel.includes("/attachments/")).map((f) => path.posix.basename(f.args.rel));
const chatFolder = (b) => path.join(b.machine.home, "service", "chats", b.chat.id);
const outputs = (b) => b.call("GET", `/api/chats/${b.chat.id}/outputs`);
const content = async (b, rel) => (await fetch(`${b.base}/api/chats/${b.chat.id}/outputs/file?path=${encodeURIComponent(rel)}`, { headers: { Connection: "close" } })).text();
const hints = async (b) => (await b.messages()).filter((m) => m.role === "hint").map((m) => m.text);
const claudeHome = (b) => path.join(b.machine.home, "service", "cli", "claude");
const mirror = (b, provider) => path.join(b.dataRoot, "data", "machines", MACHINE, provider);
const sessionsIn = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }).filter((n) => n.endsWith(".jsonl")).map((n) => path.join(dir, n)) : []);

for (const provider of ["claude", "codex"]) {
  for (const paths of ["posix", "win32"]) {
    test(`${provider}, ${paths}: a file the person attached lies there under the name the agent reads, and goes only once`, () => withChatThere(provider, async (b) => {
      const plan = await upload(b, "the plan.txt", "Step 1");
      b.open(1); b.open(2);
      await sendWith(b, "Read it", plan);
      await b.over();
      const [order] = b.orders();
      const file = path.join(chatFolder(b), "attachments", plan.file);
      assert.ok(order.text.includes(`- ${b.machine.remoteOf(file)}`), order.text);
      assert.ok(!order.text.includes(b.dataRoot), "no path of this server");
      assert.equal(fs.readFileSync(file, "utf8"), "Step 1");
      if (paths === "posix") assert.deepEqual(order.files, { [file]: "Step 1" });
      const next = await upload(b, "more.txt", "Step 2");
      await sendWith(b, "And this", next);
      await b.over();
      assert.deepEqual(puts(b), [plan.file, next.file]);
    }, { paths }));
  }

  test(`${provider}: what the agent made for the person is here behind its turn, under the path it names`, () => withChatThere(provider, async (b) => {
    b.open(1); b.open(2);
    await b.send('Report\nWRITES {"report.md":"One","screens/a.txt":"A","workflows/run.js":"of the server","graph-1.json":"{}"}');
    await b.over();
    // They come one after the other.
    const list = () => b.waitForTruthy(async () => { const o = await outputs(b); return o.entries.length >= 2 ? o : null; }, "both outputs are here");
    const { roots, entries } = await list();
    assert.deepEqual(entries.map((e) => e.path).sort(), ["report.md", "screens/a.txt"], "what the server keeps there comes from nobody else");
    assert.ok(roots.includes(path.join(chatFolder(b), "outputs")), "a path in an answer finds the file here");
    assert.equal(await content(b, "report.md"), "One");
    await b.send('Again\nWRITES {"report.md":"Two, longer"}');
    await b.waitForTruthy(async () => (await content(b, "report.md")) === "Two, longer", "the changed file is here");
    assert.equal(await content(b, "screens/a.txt"), "A");
    assert.deepEqual(await hints(b), []);
  }));

  test(`${provider}: the memory goes along from the server to the machine and back`, () => withChatThere(provider, async (b) => {
    // What the server knows of the session after the first turn there is what the CLI wrote there.
    b.open(1); b.open(2);
    await b.send("First");
    await b.over();
    const there = () => sessionsIn(path.join(b.machine.home, "service", "cli", provider));
    const here = () => sessionsIn(mirror(b, provider));
    await b.waitForTruthy(() => here().length === 1 && fs.readFileSync(here()[0], "utf8") === fs.readFileSync(there()[0], "utf8"), "the memory is here");
    // As if the chat had gone on on the server: a newer copy in the home of the server.
    const home = provider === "claude" ? process.env.CLAUDE_CONFIG_DIR : process.env.CODEX_HOME;
    const rel = path.relative(mirror(b, provider), here()[0]);
    const own = path.join(home, rel);
    fs.mkdirSync(path.dirname(own), { recursive: true });
    fs.writeFileSync(own, `${fs.readFileSync(here()[0], "utf8")}{"type":"said on the server"}\n`);
    fs.utimesSync(own, Date.now() / 1000 + 60, Date.now() / 1000 + 60);
    if (provider === "claude") {
      fs.mkdirSync(path.join(own.slice(0, -".jsonl".length), "tool-results"), { recursive: true });
      fs.writeFileSync(path.join(own.slice(0, -".jsonl".length), "tool-results", "long.txt"), "a long result");
    }
    await b.send("Second");
    await b.over();
    assert.equal(there().length, 1, "one copy: with two the CLI finds neither");
    assert.match(b.orders()[1].session, /said on the server/, "the agent goes on with what was said on the server");
    if (provider === "claude") assert.equal(fs.readFileSync(path.join(there()[0].slice(0, -".jsonl".length), "tool-results", "long.txt"), "utf8"), "a long result");
    await b.waitForTruthy(() => fs.readFileSync(here()[0], "utf8") === fs.readFileSync(there()[0], "utf8"), "the memory of the second turn is here");
    // And back: the server looks where it always looks.
    const { sessionForStart } = await import("../electron/server/runs/session-location.js");
    const sid = store.getChat(b.chat.id).claudeSessionId;
    fs.rmSync(own);
    const moved = sessionForStart({ sid, provider, cwd: b.root });
    assert.equal(moved.status, "copied");
    assert.equal(fs.readFileSync(moved.target, "utf8"), fs.readFileSync(there()[0], "utf8"));
  }, { inProcess: true }));
}

const sidOf = (b) => store.getChat(b.chat.id).claudeSessionId;
/** The first turn there ended, but the file of its session cannot be read. */
async function unread(b) {
  b.open(1);
  await b.send("First\nLOCKS");
  await b.over();
  await b.waitForTruthy(async () => (await hints(b)).find((t) => t.includes("Fake machine")), "the chat says that something is still out there");
  assert.equal(sessionsIn(mirror(b, "claude")).length, 0);
  return () => { for (const f of sessionsIn(claudeHome(b))) fs.chmodSync(f, 0o600); };
}

test("a memory that could not be fetched never fails the turn and comes with the next contact", () => withChatThere("claude", async (b) => {
  const unlock = await unread(b);
  assert.ok(await b.said("part 1.2"));
  unlock();
  b.wire.cut();
  b.wire.mend();
  await b.waitForTruthy(() => sessionsIn(mirror(b, "claude")).length === 1, "the memory is here");
  assert.equal((await hints(b)).length, 1);
}, { inProcess: true }));

test("a memory that cannot be written here holds up neither the turn nor the next one", () => withChatThere("claude", async (b) => {
  await b.send("Go");
  await b.reached(1);
  const inTheWay = path.join(mirror(b, "claude"), "projects", sessionSlug(b.folder), "session-one.jsonl.part");
  fs.mkdirSync(inTheWay, { recursive: true });
  b.open(1); b.open(2);
  await b.over();
  await b.waitForTruthy(async () => (await hints(b)).length === 1, "it is said");
  await b.send("And that");
  await b.waitForTruthy(() => b.orders().length === 2, "the next turn begins");
  await b.over();
  fs.rmdirSync(inTheWay);
  b.wire.cut();
  b.wire.mend();
  await b.waitForTruthy(() => sessionsIn(mirror(b, "claude")).length === 1, "the memory is here");
}, { inProcess: true }));

test("a memory that comes too late does not replace the one the chat went on with", () => withChatThere("claude", async (b) => {
  const unlock = await unread(b);
  const { elsewhere, machineBack } = await import("../electron/server/machines/belongings.js");
  const sid = sidOf(b);
  assert.deepEqual(await elsewhere(b.chat.id), ["Fake machine"]);
  assert.equal(elsewhere(b.chat.id), null, "it is said once");
  unlock();
  await machineBack(MACHINE);
  assert.equal(sidOf(b), sid);
  assert.equal(sessionsIn(mirror(b, "claude")).length, 0, "it stays there");
}, { inProcess: true }));

test("a chat that is deleted for good leaves nothing of its machine here", () => withChatThere("claude", async (b) => {
  b.open(1);
  await b.send("First");
  await b.over();
  const kept = path.join(b.dataRoot, "data", "machines", MACHINE);
  const here = () => fs.readdirSync(kept, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => e.name.replace(b.chat.id, "chat"));
  await b.waitForTruthy(() => here().length === 2 && here().includes("chat.json") && !here().includes("chat.json.new"), "the memory and the note where it came from");
  await b.call("DELETE", `/api/chats/${b.chat.id}`);
  assert.deepEqual(here(), []);
}));

test("a chat that is deleted for good while its things are on their way home leaves nothing either", () => withChatThere("claude", async (b) => {
  await b.send("First");
  await b.reached(1);
  const stands = b.machine.standsAt(1);
  b.open(1);
  await b.waitForTruthy(() => stands.reached(), "they are on their way");
  await b.call("DELETE", `/api/chats/${b.chat.id}`);
  stands.on();
  await b.machine.forgotten();
  await b.call("GET", "/api/machines/copies");
  assert.deepEqual(fs.readdirSync(path.join(b.dataRoot, "data", "machines", MACHINE), { recursive: true }).filter((n) => n.includes(b.chat.id)), []);
}));

test("a file for a process that waits for its background work goes there first", () => withChatThere("claude", async (b) => {
  b.open(1); b.open(2);
  await b.send("SERVES");
  await b.said("part 1.2");
  const late = await upload(b, "late.txt", "News");
  await sendWith(b, "Look", late);
  await b.said("part 2.2");
  const [first, second] = b.orders();
  assert.equal(second.pid, first.pid, "the same process");
  assert.deepEqual(Object.values(second.files), ["News"]);
}));

test("the instructions of the folder and of its repository are read there, a link out of it is not", () => withChatThere("claude", async (b) => {
  const write = (rel, text) => { const f = path.join(b.folder, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
  fs.mkdirSync(path.join(b.folder, ".git"));
  const imports = (...names) => names.map((n) => `\n@${n}.md`).join("");
  write("CLAUDE.md", `Rule of the repository.${imports("more", "leak")}`);
  write("more.md", "An imported rule.");
  write("api/AGENTS.md", "Rule of the part.");
  write(".claude/rules/style.md", "A rule of style.");
  const outside = path.join(b.machine.home, "secret.md");
  fs.writeFileSync(outside, "Not for this chat.");
  fs.symlinkSync(outside, path.join(b.folder, "leak.md"));
  b.open(1);
  await b.send("Build it");
  await b.over();
  const [order] = b.orders();
  const prompt = fs.readFileSync(order.argv[order.argv.indexOf("--append-system-prompt-file") + 1], "utf8");
  for (const has of ["Rule of the repository.", "An imported rule.", "A rule of style.", path.join(b.folder, "api", "AGENTS.md"), `in \`${b.folder}\``, '"Fake machine"', "the human's own", path.join(chatFolder(b), "outputs")]) assert.ok(prompt.includes(has), has);
  for (const not of ["Not for this chat.", "browser_take_screenshot", b.dataRoot]) assert.ok(!prompt.includes(not), not);
}));

test("the guard against detached commands runs in the CLI there", () => withChatThere("claude", async (b) => {
  b.open(1);
  await b.send("Build it");
  await b.over();
  const { argv } = b.orders()[0];
  const { hooks } = JSON.parse(argv[argv.indexOf("--settings") + 1]);
  const { command } = hooks.PreToolUse[0].hooks[0];
  assert.ok(!command.includes(b.dataRoot) && command.includes(chatFolder(b)), command);
  const ask = (line) => spawnSync("/bin/sh", ["-c", command], { input: JSON.stringify({ tool_name: "Bash", tool_input: { command: line } }), encoding: "utf8" });
  assert.equal(JSON.parse(ask("nohup npm run dev &").stdout).hookSpecificOutput.permissionDecision, "deny");
  assert.equal(ask("npm test").stdout, "");
}));
