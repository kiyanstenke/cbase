// What a chat of OpenRouter on a connected machine may do, and what a chat takes along when it changes its place: the standing permissions of the person,
// the hooks of the project, and the files that were read.
//
// SABOTAGE (each seen red):
//   · permissions.js without the filter by place · do-run.js or routes.js that remember a rule without its place
//   · routes.js that answers a CLI there by the rules of the server
//   · engine.js where a hook that did not come to its end allows · hook-run.js with the shell of the server
//   · after-compaction.js that counts the files of every place as read
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { afterCompactionAttachment } from "../electron/server/runs/after-compaction.js";
import { instanceOfChat } from "../electron/server/runs/instance.js";
import { loadPermissionRules, openRequests, savePermissionRules } from "../electron/server/runs/permissions.js";
import * as store from "../electron/server/store.js";
import { MACHINE, withChatThere } from "./machine-bench.mjs";
import { bash, withEngineThere } from "./machine-openrouter-bench.mjs";

const mode = (b, permissionMode) => b.call("PATCH", `/api/chats/${b.chat.id}`, { permissionMode });
const card = (b) => b.waitForTruthy(() => openRequests(b.chat.id)[0], "the card");
const decide = (b, requestId, more) => b.call("POST", `/api/chats/${b.chat.id}/permission-decision`, { requestId, behavior: "allow", ...more });
const hooks = (b, list) => b.call("PUT", "/api/agent-hooks", { hooks: list });

test("a standing permission holds where it was given: not from the server to the machine, not back", () => {
  const rounds = [{ tools: [bash("touch one.txt")] }, { tools: [bash("touch two.txt")] }, { tools: [["mcp__cbase__cbase_agenda", {}], ["Read", { file_path: "one.txt" }]] }];
  return withEngineThere(rounds, async (b) => {
    savePermissionRules(["Bash(touch:*)"]);
    await mode(b, "default");
    await b.send("Work");
    const { requestId, machine } = await card(b);
    assert.equal(machine, "Fake machine", "the card says where");
    assert.equal(fs.existsSync(path.join(b.folder, "one.txt")), false);
    await decide(b, requestId, { remember: "Bash(touch two.txt)" });
    await b.ended();
    assert.ok(fs.existsSync(path.join(b.folder, "two.txt")), "the second needs no word");
    assert.deepEqual((await b.calls()).map((c) => c.isError), [false, false, false, false], "a tool of cbase and reading ask nobody");
    assert.deepEqual(loadPermissionRules(), ["Bash(touch:*)", `Bash(touch two.txt) @machine:${MACHINE}`]);
    assert.deepEqual([loadPermissionRules(null), loadPermissionRules(instanceOfChat(b.chat.id)), loadPermissionRules({ kind: "machine", machineId: "other" })], [["Bash(touch:*)"], ["Bash(touch two.txt)"], []]);
    savePermissionRules([`Bash(touch:*) @machine:${MACHINE}`]);
    assert.deepEqual(loadPermissionRules(null), [], "and not back");
  }, { inProcess: true });
});

test("plan mode changes nothing there, and a declined command does not run", () => {
  const rounds = [{ tools: [["Write", { file_path: "w.txt", content: "x" }], bash("touch w2.txt")] }, null, { tools: [bash("touch w3.txt")] }];
  return withEngineThere(rounds, async (b) => {
    await mode(b, "plan");
    await b.send("Work");
    await b.ended();
    assert.deepEqual((await b.calls()).map((c) => c.isError), [true, true]);
    await mode(b, "default");
    await b.send("Again");
    const { requestId } = await card(b);
    await decide(b, requestId, { behavior: "deny" });
    await b.over();
    assert.deepEqual(fs.readdirSync(b.folder), []);
  }, { inProcess: true });
});

test("the same for a CLI there: its question is answered by a permission of that machine only", () => withChatThere("claude", async (b) => {
  await mode(b, "default");
  await b.send("Work");
  await b.reached(1);
  const ask = () => b.call("POST", `/api/chats/${b.chat.id}/permission-request`, { toolName: "Bash", input: { command: "npm test" }, toolUseId: "t1" });
  savePermissionRules(["Bash(npm test:*)"]);
  const asked = ask();
  await decide(b, (await card(b)).requestId, { remember: "Bash(npm test:*)" });
  assert.equal((await asked).behavior, "allow");
  assert.deepEqual(loadPermissionRules(), ["Bash(npm test:*)", `Bash(npm test:*) @machine:${MACHINE}`]);
  assert.equal((await ask()).behavior, "allow", "now it is not asked");
  b.open(1);
  await b.over();
}, { inProcess: true }));

test("the hooks of the project run there; one that did not come to its end allows nothing", () => {
  const rounds = [];
  return withEngineThere(rounds, async (b) => {
    await hooks(b, [{ event: "PreToolUse", matcher: "Write", command: "cat > hook.json; pwd > hook.txt; echo not here >&2; exit 2" }, { event: "PostToolUse", matcher: "Bash", command: "echo behind >> after.txt" }, { event: "PreToolUse", matcher: "Read", command: b.gate("hook") }]);
    rounds.push({ tools: [["Write", { file_path: "w.txt", content: "x" }]] }, { tools: [bash("echo ran")] }, { tools: [["Read", { file_path: "hook.txt" }]] });
    await b.send("Work");
    await b.reached("hook");
    await b.machine.crashNoted();
    await b.ended();
    const [write, shell, read] = await b.calls();
    assert.equal(write.isError, true);
    assert.match(write.result, /not here/);
    assert.equal(fs.existsSync(path.join(b.folder, "w.txt")), false);
    assert.equal(fs.readFileSync(path.join(b.folder, "hook.txt"), "utf8").trim(), fs.realpathSync(b.folder));
    assert.equal(JSON.parse(fs.readFileSync(path.join(b.folder, "hook.json"), "utf8")).tool_input.file_path, "w.txt");
    assert.equal(shell.isError, false);
    assert.equal(fs.readFileSync(path.join(b.folder, "after.txt"), "utf8"), "behind\n");
    assert.equal(read.isError, true);
    assert.match(read.result, /did not run to its end on the connected machine/);
  });
});

test("the end of an agent of Claude there runs the hook of the project there", () => withChatThere("claude", async (b) => {
  const { coreWithoutTurn } = await import("../electron/server/runs/do-run.js");
  await hooks(b, [{ event: "SubagentStop", command: "cat > stopped.json" }]);
  await coreWithoutTurn(b.chat.id).start({ prompt: "Look", description: "Look" }, { parentToolUseId: "beside" });
  await b.reached(1);
  for (const n of [1, 2, 3]) b.open(n);
  const file = path.join(b.folder, "stopped.json");
  await b.waitForTruthy(() => fs.existsSync(file) && fs.readFileSync(file, "utf8").endsWith("}"), "the hook ran there");
  assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).hook_event_name, "SubagentStop");
  await b.over();
}, { inProcess: true }));

test("after a compaction only files of the place it works at now count as read", () => withEngineThere([], async (b) => {
  const chat = store.getChat(b.chat.id);
  const there = instanceOfChat(chat.id);
  const files = [path.join(there.root, "away.txt"), path.join(b.root, "workspace", "here.txt")].map((p) => ({ path: p }));
  store.addMessage(chat.id, "meta", JSON.stringify({ compacted: true, at: 1, chars: 1, attachments: { files, skills: [] } }));
  const at = (instance) => { const text = afterCompactionAttachment(chat, { instance }); return ["away.txt", "here.txt"].filter((n) => text.includes(n)); };
  assert.deepEqual([at(there), at(null)], [["away.txt"], ["here.txt"]]);
}, { inProcess: true }));
