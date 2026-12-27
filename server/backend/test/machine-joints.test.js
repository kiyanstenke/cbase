// Where the ways of a chat on a machine meet: its turns and agents with the code of its copy, its report with what was fetched, its place with the
// instance a person chose, its stream with whoever opens it late.
//
// SABOTAGE (each seen red):
//   machines/agent.js without `agentWorks` → "an agent that outlives its turn …"
//   machines/copies.js `worksNow` with the turns alone → the same (the fetch behind the turn calls the copy clean while the agent writes)
//   chats/child-reports.js without `coming` → "what a child chat reports …" (the report names nothing)
//   machines/place.js `backTo` without `to` → "back to the instance …"; the instance not asked first → the same (the turn is told to end for nothing)
//   chats/routes.js without `machineRunNow` → "whoever opens the chat …" (hangs)
//   machines/belongings.js nothing brought home behind a turn → "the memory of a turn …" (hangs)
//   machines/routes.js without the way by the copy → "a copy whose chat works elsewhere …"
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { reportFromChild } from "../electron/server/chats/child-reports.js";
import { machineOnline } from "../electron/server/machines/channel.js";
import { agentsOf, stopBackgroundAgents } from "../electron/server/runs/agents.js";
import { sessionForStart } from "../electron/server/runs/session-location.js";
import * as store from "../electron/server/store.js";
import { waitForTruthy } from "./agent-harness.mjs";
import { MACHINE } from "./machine-bench.mjs";
import { PROJECT, commit, git, withProject } from "./machine-code-bench.mjs";

const branchOf = (b) => `machine/macbook/${b.here.id.slice(0, 8)}/main`;
const say = (b, text) => b.call("POST", `/api/chats/${b.here.id}/message`, { text });
const dirty = (copy) => store.getMachineCopy(copy.id).dirty;

test("an agent that outlives its turn: the copy holds work until it is over, then that is fetched, though no turn follows", () => withProject(async (b) => {
  const { dir, copy } = await b.copied();
  await say(b, "Delegate");
  await b.reached(1);
  await agentsOf(b.here.id).start({ prompt: "Look", description: "Look" }, { parentToolUseId: "call-1" });
  await b.reached(2);
  const early = commit(dir, "a.txt", "by the turn\n");
  b.open(1);
  await waitForTruthy(() => store.getMachineCopy(copy.id).fetchedAt, "fetched behind the turn");
  assert.equal(git(b.project, "rev-parse", branchOf(b)), early);
  assert.equal(dirty(copy), true, "the agent still writes");
  const late = commit(dir, "a.txt", "by the agent\n");
  stopBackgroundAgents(b.here.id, { ofHuman: true });
  await waitForTruthy(() => !dirty(copy), "nothing is left there");
  assert.equal(git(b.project, "rev-parse", branchOf(b)), late);
}));

test("what a child chat reports from a machine goes to its parent when its work is here, and names it", () => withProject(async (b) => {
  const parent = await b.call("POST", "/api/chats", { workspaceId: b.ws.id, provider: "claude", model: "claude-haiku-4-5-20251001", permissionMode: "bypassPermissions" });
  store.updateChat(b.here.id, { parentChatId: parent.id });
  const { dir } = await b.copied();
  await say(b, "Build it");
  await b.reached(1);
  assert.equal(reportFromChild(store.getChat(b.here.id), { state: "done", text: "Built." }).status, 200);
  commit(dir, "a.txt", "built\n");
  b.open(1);
  const told = await waitForTruthy(() => store.listMessages(parent.id).find((m) => m.role === "user"), "the parent hears of it");
  assert.ok(told.text.includes("Built.") && told.text.includes(`MacBook`) && told.text.includes(branchOf(b)), told.text);
}));

test("back to the instance a person chose, behind the turn too; one that is none is said first, one that is gone is no way back", () => withProject(async (b) => {
  const { copy } = await b.copied();
  const none = await b.back({ instance: "copy-k1" });
  assert.deepEqual([none.status, none.body.code, b.now().instance], [409, "NOT_CONVERTED", `machine-${copy.id}`]);
  assert.deepEqual([(await b.back({ instance: null })).body.code, (await b.go({ instance: "main" })).body.code], ["PLACE_INVALID", "PLACE_INVALID"]);

  store.createProjectInstance({ projectId: PROJECT, state: "ready", convertedAt: Date.now() });
  store.createProjectInstance({ projectId: PROJECT, instance: "copy-k1", state: "ready" });
  store.createStackCopy({ projectId: PROJECT, name: "k1", state: "ready" });
  const gone = () => { for (const i of ["copy-k1", "main"]) store.deleteProjectInstance(PROJECT, i); };
  try {
    b.wire.cut();
    await waitForTruthy(() => !machineOnline(MACHINE), "the machine is away");
    assert.equal((await b.back({ lastState: true, instance: "copy-k1" })).body.state, "now");
    assert.equal(b.now().instance, "copy-k1");
    assert.match(store.openHints(b.here.id).at(-1).text, /in copy-k1/);
  } finally { gone(); }
  store.updateChat(b.here.id, { instance: `machine-${copy.id}` });
  b.wire.mend();
  await waitForTruthy(() => machineOnline(MACHINE), "it is there again");
  await say(b, "Build it");
  await b.reached(1);
  assert.equal((await b.back({ instance: "main" })).body.state, "afterTurn");
  assert.equal(store.getMachineCopy(copy.id).about.leaving[b.here.id].to, "main");
  store.changeMachineCopy(copy.id, { about: { ...store.getMachineCopy(copy.id).about, leaving: { [b.here.id]: { by: "human", to: "copy-k1" } } } });
  b.open(1);
  await waitForTruthy(() => !b.now().instance?.startsWith("machine-"), "the chat is back");
  assert.equal(b.now().instance ?? null, null, "where it came from");
}));

test("a copy whose chat works elsewhere is fetched by itself", () => withProject(async (b) => {
  const { dir, copy } = await b.copied();
  await b.back();
  const oid = commit(dir, "a.txt", "by a person\n");
  const r = await b.ask("POST", `/api/machines/copies/${copy.id}/fetch`, {});
  assert.deepEqual([r.status, r.body.branches.map((x) => x.branch)], [200, [branchOf(b)]], JSON.stringify(r.body));
  assert.equal(git(b.project, "rev-parse", branchOf(b)), oid);
  assert.equal((await b.ask("POST", "/api/machines/copies/none/fetch", {})).status, 404);
}));

for (const provider of ["claude", "codex"]) test(`${provider}: the memory of a turn in a copy comes home with the chat`, () => withProject(async (b) => {
  await b.copied();
  b.open(1);
  await say(b, "Build it");
  await b.over();
  const made = () => fs.readdirSync(path.join(b.machine.home, "service", "cli", provider), { recursive: true }).filter((n) => n.endsWith(".jsonl")).map((n) => path.join(b.machine.home, "service", "cli", provider, n));
  assert.equal((await b.back()).body.state, "now");
  // The server looks where it always looks, from the folder the chat works in now.
  const found = await waitForTruthy(() => { const x = sessionForStart({ sid: b.now().claudeSessionId, provider, cwd: b.project }); return x.target && x; }, "it is found here");
  assert.equal(fs.readFileSync(found.target, "utf8"), fs.readFileSync(made()[0], "utf8"));
}, { provider }));

/** The first word about the machine that a new listener gets. */
async function firstWord(b, chatId) {
  const stream = await fetch(`${b.base}/api/chats/${chatId}/stream`, { headers: { Accept: "text/event-stream" } });
  const reader = stream.body.getReader();
  try {
    for (let text = ""; ;) {
      const { value, done } = await reader.read();
      if (done) return null;
      text += Buffer.from(value).toString("utf8");
      const line = text.split("\n").slice(0, -1).find((l) => l.includes(`"machine_run"`));
      if (line) return JSON.parse(line.slice("data: ".length));
    }
  } finally { await reader.cancel(); }
}
test("whoever opens the chat hears whether its machine can be reached, also when it was told before", () => withProject(async (b) => {
  await b.copied();
  await say(b, "Build it");
  await b.reached(1);
  assert.equal((await firstWord(b, b.here.id)).reachable, true);
  b.wire.cut();
  await waitForTruthy(() => !machineOnline(MACHINE), "the machine is away");
  const word = await firstWord(b, b.here.id);
  assert.deepEqual([word.chatId, word.reachable, word.waits, word.since > 0], [b.here.id, false, false, true]);
  b.wire.mend();
  b.open(1);
  await b.over();
}));
