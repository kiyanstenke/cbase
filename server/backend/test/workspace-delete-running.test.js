// Deleting a workspace with its files (workspaces/erase.js) while something of it still runs or changes, on the real server with real processes.
//   (1) what the deletion ends by itself — a subagent, a dynamic workflow, a monitor, a terminal of a chat — is said before; it is ended AND has
//       gone before the first file goes: every process here takes its time to end and notes it if the folder went away under it
//   (2) a refusal afterwards leaves a chat that knows about it: its verdict is still to come, a stopped agent leaves its hint
//   (3) what goes is what was shown: without the mark of the reading nothing goes (400), with another one neither (409 with the new reading);
//       null says that nobody could read it
//   (4) also a commit that comes while its author is being ended; and whoever keeps writing is ended before it is compared, so the next attempt gets
//       through. The refusal says that it was ended (with project containers: workspace-delete-containers.test.js)
// Counter-tests, each seen red: each of the four stops in endWhatRuns taken out, `workGone(work)` taken out, followWork taken out of agents.js,
// monitors.js, terminal.js or debug.js, the workspace's tag of the debugger (code-route.js) left out, `stops` or `terminals` left empty ⇒ (1); the look at the workspace's lock taken out of catchUpVerdict ⇒ (2);
// SEEN_REQUIRED or the comparison taken out, `tips` left out of the reading ⇒ (3); the comparison before endWhatRuns, somethingRuns always false or true ⇒ (4).
//
// No test waits for a duration: a process that is not waited for sees the folder go, whatever the machine is doing.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fakeClaude, withAgentsServer } from "./agent-harness.mjs";
import * as store from "../electron/server/store.js";
import { backgroundWork } from "../electron/server/runs/background.js";
import { startMonitor } from "../electron/server/runs/monitors.js";

const ask = async (url, init) => {
  const r = await fetch(url, { headers: { "Content-Type": "application/json", Connection: "close" }, ...init });
  return { status: r.status, body: await r.json().catch(() => null) };
};
/** The main agent starts what its message says; everything else ends at once. A subagent and an agent of the workflow stand at a gate, and told to
 *  end they stay a while and look whether the workspace's folder is still theirs. */
const START = "START:";
const claude = fakeClaude({
  main: `
    const at = text.indexOf(${JSON.stringify(START)});
    if (at >= 0) for (const [tool, args] of JSON.parse(text.slice(at + ${START.length}).split("\\n")[0])) {
      const id = "toolu_" + tool + turn;
      say({ type: "assistant", message: { id: "main-" + tool, content: [{ type: "tool_use", id, name: "mcp__cbase__" + tool, input: args }] } });
      say({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, content: textOf(await mcpCall(tool, args)) }] } });
    }
    finished();
    say({ type: "result", result: "started", session_id: "main-session" });`,
  sub: `
    const who = isWorkflowAgent ? "workflow" : "agent", code = path.join(LOCATION, "workspace", "a.txt");
    process.on("SIGTERM", () => {
      fs.writeFileSync(path.join(LOCATION, "told-" + who), "x");
      let looks = 0;
      const over = () => { fs.writeFileSync(path.join(LOCATION, "over-" + who), "x"); process.exit(0); };
      const look = () => { if (!fs.existsSync(code)) { fs.writeFileSync(path.join(LOCATION, "alone-" + who), "x"); over(); } else if (++looks === 40) over(); };
      setInterval(look, 10);
    });
    await gate(who);
    finished();
    say({ type: "result", result: "sub", session_id: "sub-" + who });`,
});
/** The same for a shell; it lies in a file of its own, so that nothing of it is filled in before it runs. */
const lingers = (code, at) => `: > '${at("told")}'; i=0; while [ $i -lt 40 ]; do [ -e '${code}' ] || { echo x > '${at("alone")}'; break; }; i=$((i+1)); sleep 0.01; done; : > '${at("over")}'; exit 0`;

/** The harness's workspace as one cbase created itself, with a project in it. */
const inWorkspace = (run) => withAgentsServer(async (ctx) => {
  const prev = { CBASE_MANAGED_PATHS: process.env.CBASE_MANAGED_PATHS, CBASE_WORKSPACES_DIR: process.env.CBASE_WORKSPACES_DIR, SHELL: process.env.SHELL };
  Object.assign(process.env, { CBASE_MANAGED_PATHS: "1", CBASE_WORKSPACES_DIR: ctx.root, SHELL: "/bin/bash" });
  const at = `${ctx.base}/api/workspaces/${ctx.ws.id}`, code = path.join(ctx.ws.path, "a.txt");
  fs.writeFileSync(code, "x");
  try {
    await run({
      ...ctx, code,
      overview: async () => (await ask(`${at}/deletion`)).body,
      files: async () => (await ask(`${at}/deletion/files`)).body,
      erase: (body) => ask(at, { method: "DELETE", body: JSON.stringify({ name: ctx.ws.name, ...body }) }),
    });
  } finally { for (const [k, v] of Object.entries(prev)) if (v === undefined) delete process.env[k]; else process.env[k] = v; }
}, { claude });
const git = (cwd, ...args) => execFileSync("git", ["-c", "user.name=Ada", "-c", "user.email=ada@example.org", "-c", "init.defaultBranch=main", ...args], { cwd, encoding: "utf8" });
const monitor = (chat, root, command, description) => startMonitor(chat.id, { command, description, report: "end" }, { cwd: root, outputLocation: path.join(root, "outputs"), deliver: () => {} });

const SCRIPT = "export const meta = { name: 'read', description: 'Reads', phases: [{ title: 'Read' }] }\nphase('Read')\nreturn await agent('Read')";
const TOOLS = { agent: ["cbase_agent", { description: "Look", prompt: "Look.", run_in_background: true }], workflow: ["cbase_dynamic_workflow", { script: SCRIPT }] };
/** Starts these kinds of work for the chat and waits until each of them stands there and the turn is over. */
async function running({ base, chat, ws, root, code, gate, waitForTruthy, overview }, kinds) {
  const at = (n) => path.join(root, n), has = (k) => kinds.includes(k), tools = kinds.filter((k) => TOOLS[k]);
  if (has("workflow")) await ask(`${base}/api/chats/${chat.id}`, { method: "PATCH", body: JSON.stringify({ model: "claude-opus-5-5", ultracode: true }) });
  if (tools.length) await ask(`${base}/api/chats/${chat.id}/message`, { method: "POST", body: JSON.stringify({ text: START + JSON.stringify(tools.map((k) => TOOLS[k])) }) });
  for (const k of tools) await gate.reached(k);
  const trap = (k, signal) => {
    fs.writeFileSync(at(`linger-${k}.sh`), lingers(code, (word) => at(`${word}-${k}`)));
    return `trap ". '${at(`linger-${k}.sh`)}'" ${signal}; : > '${at(`stands-${k}`)}'`;
  };
  if (has("monitor")) monitor(chat, root, `${trap("monitor", "TERM")}; while :; do sleep 0.05; done`, "Watch");
  if (has("terminal")) {
    const term = (await ask(`${base}/api/workspaces/${ws.id}/terminal`, { method: "POST", body: JSON.stringify({ tag: `chat:${chat.id}`, cols: 80, rows: 24 }) })).body;
    await ask(`${base}/api/terminal/${term.id}/input`, { method: "POST", body: JSON.stringify({ data: `${trap("terminal", "HUP")}\n` }) });
  }
  if (has("debugger")) {
    // A program of its own beside the workspace: with the debugger attached it hears the signal as any other.
    fs.writeFileSync(at("program.cjs"), `const fs = require("node:fs"), at = (w) => ${JSON.stringify(root)} + "/" + w + "-debugger", note = (w) => fs.writeFileSync(at(w), "x");
process.on("SIGTERM", () => { note("told"); let i = 0; setInterval(() => { const alone = !fs.existsSync(${JSON.stringify(code)}); if (alone) note("alone"); if (alone || ++i === 40) { note("over"); process.exit(0); } }, 10); });
setInterval(() => {}, 1000); note("stands");`);
    const r = await ask(`${base}/api/workspaces/${ws.id}/debug/launch`, { method: "POST", body: JSON.stringify({ file: at("program.cjs") }) });
    assert.equal(r.body.available, true, JSON.stringify(r.body));
  }
  await waitForTruthy(() => ["monitor", "terminal", "debugger"].filter(has).every((k) => fs.existsSync(at(`stands-${k}`))), "the shells");
  await waitForTruthy(async () => !(await overview()).running.length, "the turn that started it is over");
}
const left = (root, word) => fs.readdirSync(root).filter((n) => n.startsWith(word)).sort();

test("(1) what runs for the workspace is named, and asked to end before its files go", () => inWorkspace(async (w) => {
  const { chat, ws, root, overview, files, erase } = w;
  await running(w, ["agent", "workflow", "monitor", "terminal"]);
  const before = await overview();
  assert.deepEqual([before.stops.map((s) => [s.chatId, s.reason]), before.terminals], [[[chat.id, "agent"], [chat.id, "dynworkflow"], [chat.id, "monitor"]], 1]);
  assert.ok(before.stops.every((s) => s.chatTitle === "Agent-E2E" && s.text));
  const r = await erase({ files: true, seen: (await files()).seen });
  assert.deepEqual([r.status, r.body.filesDeleted, r.body.leftBehind], [200, true, undefined], JSON.stringify(r.body));
  assert.deepEqual(left(root, "told-"), ["told-agent", "told-monitor", "told-terminal", "told-workflow"], "each was asked, not only killed");
  assert.deepEqual([fs.existsSync(ws.path), backgroundWork(chat.id)], [false, []]);
}));
// One at a time: the slowest of several would hide that nobody waits for the others.
for (const kind of ["agent", "workflow", "monitor", "terminal", "debugger"]) {
  test(`(1) the files wait until it has gone: ${kind}`, () => inWorkspace(async (w) => {
    await running(w, [kind]);
    const r = await w.erase({ files: true, seen: (await w.files()).seen });
    assert.deepEqual([r.status, r.body.filesDeleted], [200, true], JSON.stringify(r.body));
    assert.deepEqual(left(w.root, "told-"), [`told-${kind}`]);
    await w.waitForTruthy(() => left(w.root, "over-").length, "its own end, whenever that is");
    assert.deepEqual(left(w.root, "alone-"), [], "the folder went away under something that still ran");
  }));
}

test("(2) after a refusal the chat knows what was ended", { skip: process.getuid?.() === 0 && "root removes everything" }, () => inWorkspace(async ({ base, chat, ws, root, gate, waitForTruthy, overview, files, erase }) => {
  await ask(`${base}/api/chats/${chat.id}/message`, { method: "POST", body: JSON.stringify({ text: START + JSON.stringify([["cbase_agent", { description: "Look", prompt: "Look.", run_in_background: true }]]) }) });
  await gate.reached("agent");
  await waitForTruthy(async () => !(await overview()).running.length, "the turn is over");
  store.deferVerdict(chat.id, { runCleanEnded: true, lastResponse: "", target: null });
  const held = path.join(ws.path, "held");
  fs.mkdirSync(held);
  fs.writeFileSync(path.join(held, "x"), "x");
  fs.chmodSync(held, 0o500);
  try {
    const r = await erase({ files: true, seen: (await files()).seen });
    assert.deepEqual([r.status, r.body.code], [500, "FILES_LEFT"]);
  } finally { fs.chmodSync(held, 0o700); }
  assert.deepEqual([backgroundWork(chat.id), store.openHints(chat.id).map((h) => h.source)], [[], ["agent-stop"]]);
  assert.ok(store.takeVerdict(chat.id), "judged while its workspace was being deleted");
  assert.equal(fs.existsSync(path.join(root, "workspace")), true);
}));

test("(3) what goes is what was shown", () => inWorkspace(async ({ ws, code, files, erase }) => {
  git(ws.path, "init", "-q");
  git(ws.path, "add", "a.txt");
  git(ws.path, "commit", "-qm", "one");
  for (const seen of [undefined, true, 7]) assert.deepEqual([await erase({ files: true, seen })].map((r) => [r.status, r.body.code]), [[400, "SEEN_REQUIRED"]], String(seen));
  const first = await files();
  assert.equal((await files()).seen, first.seen, "the same folder, the same mark");
  // Another commit under the same numbers: whoever read "1 commit" read about another one.
  git(ws.path, "commit", "-q", "--amend", "-m", "another");
  const amended = await erase({ files: true, seen: first.seen });
  assert.deepEqual([amended.status, amended.body.code, amended.body.unsaved.beside.repos[0].commits], [409, "FILES_CHANGED", 1]);
  assert.match(amended.body.error, /Es wurde nichts gelöscht\. /, "nothing ran, nothing was ended");
  git(ws.path, "commit", "-q", "--allow-empty", "-m", "two");
  const r = await erase({ files: true, seen: amended.body.unsaved.seen });
  assert.deepEqual([r.status, r.body.code, r.body.unsaved.beside.repos[0].commits], [409, "FILES_CHANGED", 2]);
  assert.ok(fs.existsSync(code) && store.getWorkspace(ws.id));
  assert.deepEqual(r.body.unsaved, await files(), "the refusal brings what to show now");
  assert.equal((await erase({ files: true, seen: r.body.unsaved.seen })).status, 200);
  assert.equal(fs.existsSync(ws.path), false);
}));
test("(3) without the files nobody has to have looked, and null says that nobody could", () => inWorkspace(async ({ base, ws, erase }) => {
  assert.equal((await erase({ files: true, seen: null })).status, 200);
  assert.equal(fs.existsSync(ws.path), false);
  const other = (await ask(`${base}/api/workspaces`, { method: "POST", body: JSON.stringify({ name: "Other" }) })).body;
  assert.equal((await ask(`${base}/api/workspaces/${other.id}`, { method: "DELETE", body: JSON.stringify({ name: "Other" }) })).status, 200);
  assert.ok(fs.existsSync(other.path));
}));

test("(4) a commit made on being ended is no silent loss either", () => inWorkspace(async ({ chat, ws, root, code, waitForTruthy, files, erase }) => {
  git(ws.path, "init", "-q");
  git(ws.path, "add", "a.txt");
  git(ws.path, "commit", "-qm", "one");
  const last = `git -C '${ws.path}' -c user.name=Ada -c user.email=ada@example.org commit -q --allow-empty -m last; exit 0`;
  monitor(chat, root, `trap ${JSON.stringify(last)} TERM; : > '${path.join(root, "watches")}'; while :; do sleep 0.05; done`, "Commits");
  await waitForTruthy(() => fs.existsSync(path.join(root, "watches")), "the shell");
  const r = await erase({ files: true, seen: (await files()).seen });
  assert.deepEqual([r.status, r.body.code, r.body.unsaved?.beside.repos[0].commits, r.body.gone], [409, "FILES_CHANGED", 2, { containers: [], files: false }]);
  assert.match(r.body.error, /was für den Workspace noch lief, ist beendet/);
  assert.ok(fs.existsSync(code) && store.getWorkspace(ws.id));
  assert.equal((await erase({ files: true, seen: r.body.unsaved.seen })).status, 200);
  assert.equal(fs.existsSync(ws.path), false);
}));
test("(4) a terminal that keeps making files does not hold the deletion up for ever", () => inWorkspace(async ({ base, chat, ws, overview, files, erase, waitForTruthy }) => {
  git(ws.path, "init", "-q");
  const term = (await ask(`${base}/api/workspaces/${ws.id}/terminal`, { method: "POST", body: JSON.stringify({ tag: `chat:${chat.id}`, cols: 80, rows: 24 }) })).body;
  await ask(`${base}/api/terminal/${term.id}/input`, { method: "POST", body: JSON.stringify({ data: `i=0; while :; do i=$((i+1)); : > '${ws.path}/shot-'$i; sleep 0.02; done\n` }) });
  const shot = (n) => fs.existsSync(path.join(ws.path, `shot-${n}`));
  await waitForTruthy(() => shot(1), "the first file");
  const { seen, beside } = await files();
  await waitForTruthy(() => shot(beside.repos[0].changes + 1), "one more than was shown");
  assert.equal((await overview()).terminals, 1);
  const r = await erase({ files: true, seen });
  assert.deepEqual([r.status, r.body.code, (await overview()).terminals], [409, "FILES_CHANGED", 0]);
  assert.match(r.body.error, /was für den Workspace noch lief, ist beendet/);
  assert.deepEqual(r.body.unsaved, await files(), "nobody writes any more");
  assert.equal((await erase({ files: true, seen: r.body.unsaved.seen })).status, 200);
}));
