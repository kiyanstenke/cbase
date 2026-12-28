// Whoever asks where a chat works has an answer for a connected machine: every file of the server that asks stands in a table, with "there"
// (it goes through the one seam) or "refuses" (it says no, with a code). None may go on in the project's folder on this server instead.
//
// SABOTAGE (each seen red; the names are those of the tests):
//   a new `instanceOfChat(` in a file without a row, a row whose file no longer asks → "every file that asks …"
//   workspaces/routes.js     `instanceForChat` not given to codeRoute → "every code view …"
//   projectbox/idle.js       `chatsHere` counts all → "a lock, a stop or a stopped container …"; the exception for "erase" out → the same
//   providers/index.js       `notPrepared` not asked → "an agent nobody prepared …"; the same in workflows/worktree.js
//   runs/runtime-limit.js    `keptHere` always yes → "a file somebody names …"
//   preview/links.js, projects/routes.js, projectbox/{instance-actions,run-instance}.js   the no taken out → "what only a container has …"
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { setInstanceForChat, lockTerminalTags, projectIdle, projectLock, projectLocks } from "../electron/server/projectbox/idle.js";
import { instanceOf } from "../electron/server/projectbox/instance-actions.js";
import { containerOf } from "../electron/server/projectbox/run-instance.js";
import { targetFor } from "../electron/server/preview/links.js";
import { runChat } from "../electron/server/providers/index.js";
import { instanceNameForChat, instanceOfChat, pinTurn, releaseTurn } from "../electron/server/runs/instance.js";
import { readInRuntimeFolder, readInTheInstance, openInRuntimeFolder } from "../electron/server/runs/runtime-limit.js";
import { running } from "../electron/server/runs/state.js";
import * as store from "../electron/server/store.js";
import { questionTarget } from "../electron/server/questions/references.js";
import { graphWorktreeRepos } from "../electron/server/workflows/worktree.js";
import { withChatThere } from "./machine-bench.mjs";
import { watchBackend } from "./machine-harness.mjs";

const SERVER = fileURLToPath(new URL("../electron/server/", import.meta.url));
const QUESTIONS = ["machineOfChat", "instanceForChat", "instanceOfChat", "instanceNameForChat", "machineNameOfChat", "instanceOfTheChat", "instanceFromIdentifier", "chatInstance", "copyOfTheChat", "targetInstance", "withSelectedInstance"];
const ASKS = new RegExp(`(?<!function |function\\* |\\.)\\b(?:${QUESTIONS.join("|")})\\(|\\bstore\\.chatInstance\\(`);

// there: what it does goes through runtime/onMachine.js. refuses: it answers with a code or a reason. rows: it only reads or compares names.
const TABLE = {
  "chats/child-chats.js": "refuses: a worktree of its own (workflows/worktree.js graphWorktreeRepos)",
  "chats/child-reports.js": "rows: does the chat above work in the same folder?",
  "chats/fork.js": "rows: the hint for the fork, which works on the server",
  "chats/routes.js": "there: an image the agent names by its path",
  "communication/read.js": "there: the models an agent can choose from are those of the place (hostsAt)",
  "devtools/agent-browser.js": "refuses: a browser is no program of a machine (programThere)",
  "devtools/routes.js": "there: files, git, terminal, language service of a project chat, and the tools of an agent there; debugger and browser refuse",
  "devtools/user-browser.js": "refuses: notOnMachine",
  "dynworkflows/run.js": "there: its agents (runs/agents.js); the run keeps the identifier of its place",
  "machines/adopt.js": "there",
  "machines/away.js": "rows: in which of the two places of its copy is the chat now, and may its next turn begin there?",
  "machines/belongings.js": "rows: does the chat still work in this folder?",
  "machines/child-place.js": "refuses: out of a folder of the person nothing is carried (MACHINE_PLACE); out of a copy its work is fetched first",
  "machines/copies.js": "refuses: a chat on a machine is brought back before it goes elsewhere (place.js), so its code is never asked for there",
  "machines/data.js": "there: the question about the data of the folder a chat works in",
  "machines/engine-run.js": "rows: is the chat still in this folder?",
  "machines/files.js": "there: the same for a chat without a project",
  "machines/gate.js": "there: may a turn begin on its machine now",
  "machines/instance.js": "rows: the source of the answer",
  "machines/of-workspace.js": "there: it names the machine a chat works on",
  "machines/place.js": "rows: the name of the place, and who may write there",
  "machines/routes.js": "rows: does the chat work on a machine at all?",
  "machines/run.js": "rows: is the chat still in this folder?",
  "machines/services.js": "there: the services of the folder a chat works in",
  "outerloop/run.js": "there: a run that needs the project, like every agent (runs/agents.js)",
  "projectbox/fence.js": "rows: the token of a machine is judged like that of a container",
  "projectbox/idle.js": "rows: nothing of a machine is counted, locked or ended here, except that a deletion waits for its turns",
  "projects/context.js": "there: an entry names files of the folder there, so it is written without an anchor of this server",
  "questions/references.js": "refuses: the code map knows no machine; the thread shows no index",
  "questions/threads.js": "rows: the name of the place",
  "runs/agent-restart.js": "rows: a chat there is told by a notice, one here by a hint",
  "runs/agents.js": "there: an agent beside the turn (prepareAgentOnMachine); refuses a worktree of its own",
  "runs/do-run.js": "there: the turn (prepareOnMachine)",
  "runs/instance-switch.js": "rows: the name and the folder of the place, in words",
  "runs/instance.js": "rows: the questions themselves",
  "runs/monitors.js": "there: a monitor goes on where it was started",
  "runs/own-worktree.js": "rows: such a folder lies on this server, and the branch of it is read here",
  "runs/permissions.js": "rows: at which place does a rule of the person hold?",
  "runs/place-account.js": "there: the account of a CLI there is the one of its machine",
  "runs/routes.js": "rows: does an attachment have to be copied to the place of the chat? It lies here either way",
  "runs/runtime-limit.js": "there: readInTheInstance; the readers of this server only read what it keeps for the chat",
  "stacks/remove.js": "rows: the chats of a copy that goes",
  "timeline/check.js": "there: is this commit in the folder?",
  "toolchain/airlock-routes.js": "rows: an MCP server of the person runs with the project, never on the machine",
  "vault/login-browser.js": "refuses: notOnMachine",
  "vault/routes.js": "refuses: the browser of this server is out of reach there",
  "workflows/graph-start.js": "refuses: a worktree of its own; a step is a turn of its chat",
  "workflows/worktree.js": "refuses: graphWorktreeRepos",
  "workspaces/routes.js": "there: the search for a file to mention, and the terminal of a chat without a project",
};

function filesThatAsk(read = (f) => fs.readFileSync(path.join(SERVER, f), "utf8")) {
  return fs.readdirSync(SERVER, { recursive: true }).filter((f) => f.endsWith(".js")).filter((f) => {
    const code = read(f).replace(/\/\*[\s\S]*?\*\//g, "").split("\n").filter((l) => !/^\s*(\/\/|import )/.test(l)).map((l) => l.replace(/\s\/\/ .*$/, ""));
    return code.some((l) => ASKS.test(l));
  }).map((f) => f.split(path.sep).join("/")).filter((f) => !f.startsWith("store/")).sort();
}

test("every file that asks where a chat works has its answer for a machine", () => {
  assert.deepEqual(filesThatAsk(), Object.keys(TABLE).sort());
  const sabotaged = filesThatAsk((f) => (f === "app-state.js" ? "const i = instanceOfChat(chat);" : fs.readFileSync(path.join(SERVER, f), "utf8")));
  assert.ok(sabotaged.includes("app-state.js"), "a new file is seen");
  for (const [f, answer] of Object.entries(TABLE)) assert.match(answer, /^(there|refuses|rows)/, f);
});

test("every code view knows the place of a chat whose terminal it is asked for", () => {
  const calls = fs.readdirSync(SERVER, { recursive: true }).filter((f) => f.endsWith(".js")).flatMap((f) => {
    const code = fs.readFileSync(path.join(SERVER, f), "utf8");
    return [...code.matchAll(/await codeRoute\([\s\S]*?\n?\}\)/g)].map(([call]) => [f.split(path.sep).join("/"), /instanceForChat:/.test(call)]);
  });
  assert.deepEqual(calls.sort(), [["devtools/routes.js", true], ["machines/files.js", true], ["workspaces/routes.js", true]]);
});

const PROJECT = "5a0b";
/** The chat of the bench in a project whose container is stopped, its folder on the machine, and an ordinary chat of the project beside it. */
const inProject = (run) => withChatThere("claude", async (b) => {
  const folder = path.join(b.root, "workspace", "shop");
  fs.mkdirSync(folder, { recursive: true });
  store.addProject(b.ws.id, { id: PROJECT, name: "Shop", path: folder, createdAt: 1 });
  store.changeMachineCopy(b.copy.id, { projectId: PROJECT });
  store.updateChat(b.chat.id, { projectId: PROJECT });
  store.updateChat(b.chat.id, { instance: `machine-${b.copy.id}` });
  store.createChat({ id: "0000-here", workspaceId: b.ws.id, projectId: PROJECT, createdAt: "2026-01-01", updatedAt: "2026-01-01" });
  setInstanceForChat(instanceNameForChat);
  await run(b, store.getChat(b.chat.id), folder);
}, { inProcess: true });

test("an agent nobody prepared for the machine does not start, neither there nor here", () => inProject(async (b, chat, folder) => {
  const instance = instanceOfChat(chat);
  const watch = watchBackend({ machine: b.machine });
  const no = { code: "MACHINE_PLACE", status: 409 };
  try {
    for (const providerId of ["claude", "codex", "openrouter"]) assert.throws(() => runChat({ providerId, spec: { input: "x", cwd: instance.root, instance }, onEvent() {}, onSpawn() {} }), no, providerId);
    await assert.rejects(graphWorktreeRepos({ id: PROJECT, name: "Shop", path: folder }, instance), no);
    assert.equal(questionTarget(chat), null);
  } finally { watch.restore(); }
  assert.deepEqual(watch.violations, []);
  assert.deepEqual(b.machine.frames().filter((f) => f.t === "start"), []);
}));

test("what only a container has answers for a machine with its code, not with the project's main", () => inProject(async (b) => {
  const name = `machine-${b.copy.id}`;
  const no = { code: "MACHINE_PLACE", status: 409 };
  assert.throws(() => instanceOf(PROJECT, name), no);
  assert.throws(() => targetFor({ projectId: PROJECT, instance: name, port: 3000 }), no);
  assert.throws(() => containerOf(instanceOfChat(store.getChat(b.chat.id))), no);
}));

test("a file somebody names is read there; of this server only what it keeps for the chat", () => inProject(async (b, chat, folder) => {
  const instance = instanceOfChat(chat);
  fs.writeFileSync(path.join(b.folder, "a.txt"), "there");
  fs.writeFileSync(path.join(folder, "a.txt"), "here");
  assert.equal(await readInTheInstance(path.join(b.folder, "a.txt"), { instance, encoding: "utf8" }), "there");
  await assert.rejects(readInTheInstance(path.join(b.folder, "none.txt"), { instance }), { code: "ENOENT" });
  for (const file of [path.join(folder, "a.txt"), "/etc/hosts"]) {
    assert.throws(() => readInRuntimeFolder(file, { instance }), { code: "EOUTSIDE" }, file);
    assert.throws(() => openInRuntimeFolder(file, { instance }), { code: "EOUTSIDE" }, file);
  }
  const { locationForChat } = await import("../electron/server/runs/runtime-location.js");
  const kept = path.join(locationForChat(chat).attachments, chat.id, "b.txt");
  fs.mkdirSync(path.dirname(kept), { recursive: true });
  fs.writeFileSync(kept, "kept");
  assert.equal(await readInTheInstance(kept, { instance, encoding: "utf8" }), "kept");
}));

test("a lock, a stop or a stopped container of the project does not concern a chat on a machine", (t) => inProject(async (b, chat) => {
  const operated = ["CBASE_CONTAINER", "CBASE_DIND"].map((k) => [k, process.env[k]]);
  t.after(() => { for (const [k, v] of operated) if (v === undefined) delete process.env[k]; else process.env[k] = v; });
  for (const [k] of operated) process.env[k] = "1";
  store.createProjectInstance({ projectId: PROJECT, instance: "main", state: "start" });
  try {
    assert.equal(projectLock(chat.id, "turn"), null, "its project's container is starting");
    assert.equal(projectLock("0000-here", "turn").kind, "wait", "the chat beside it waits");
    const identifier = `${PROJECT}/machine-${b.copy.id}`;
    assert.equal(projectLock(chat.id, "agent", { projectId: PROJECT, identifier }), null);
    assert.equal(projectLock(chat.id, "agent", { projectId: PROJECT, identifier: `${PROJECT}/main` }).kind, "wait", "what began in the container is judged there");
    assert.deepEqual(lockTerminalTags(PROJECT).filter((t) => t.startsWith("chat:")), ["chat:0000-here"]);
    running.add(chat.id);
    pinTurn(chat.id, { projectId: PROJECT, instance: instanceOfChat(chat) });
    try {
      assert.deepEqual(projectIdle(PROJECT).open, []);
      const erase = projectLocks(PROJECT, { reason: "erase" });
      assert.deepEqual([erase.ok, erase.open.some((o) => o.chatId === chat.id)], [false, true], "deleting the project takes the chat along");
    } finally { running.delete(chat.id); releaseTurn(chat.id); }
    const erase = projectLocks(PROJECT, { reason: "erase" });
    assert.equal(erase.ok, true);
    assert.equal(projectLock(chat.id, "turn").kind, "wait");
    erase.resolve();
    assert.equal(projectLock(chat.id, "turn"), null);
  } finally { store.deleteProjectInstance(PROJECT, "main"); } // a container that starts is work the server waits for
}));
