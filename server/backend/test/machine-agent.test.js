// What an agent may do with the connected machines (cbase_machine, machines/move.js): it hears only of those the person has allowed for its project, asks
// when there are several, and works in a folder of the person only after their word.
//
// SABOTAGE (each seen red):
//   machines/move.js        `list` with every machine → "it hears only …"; the role not asked → "nobody but …"; the job not asked → the same;
//                           `askForFolder` left out → "a folder of the person …"
//   machines/place.js       machineForAgent takes the first of several → "it hears only …"
//   mcp/offering.js         the marker not asked, mcp-config.js: not written, or written everywhere → "offered once …"
//   mcp/visibility.js       the name out of one of the four lists → "offered once …"
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { CATALOG_NAMES } from "../electron/mcp/catalog.js";
import { offeringNames } from "../electron/mcp/offering.js";
import { openRequests } from "../electron/server/runs/permissions.js";
import * as store from "../electron/server/store.js";
import { writeMcpConfig } from "../electron/server/toolchain/mcp-config.js";
import { waitForTruthy } from "./agent-harness.mjs";
import { MACHINE } from "./machine-bench.mjs";
import { PROJECT, withProject } from "./machine-code-bench.mjs";

const TOOL = "cbase_machine";
const tool = (b, body, id = b.here.id) => b.ask("POST", `/api/chats/${id}/agent-machine`, body);
const known = (b, machines) => b.ask("PUT", "/api/machines/known", { machines: machines.map(([id, name, ref, more = {}]) => ({ id, name, platform: { os: "x", name: "System", arch: "a" }, state: "ok", maxChats: 3, grants: ref ? [{ grant: `g-${id}`, kind: "project", ref, name: "p", confirmed: true }] : [], ...more })) });

test("it hears only of machines that are allowed for its project, and asks when there are several and none is the default", () => withProject(async (b) => {
  await known(b, [[MACHINE, "MacBook", PROJECT], ["win00001", "Laptop", PROJECT], ["mac00002", "Secret Studio", "another"]]);
  const { body: list } = await tool(b, { action: "list" });
  assert.deepEqual(list.here, { machine: "server", instance: "main" });
  assert.deepEqual(list.machines.map((m) => [m.name, m.connected, m.default ?? false]).sort(), [["Laptop", false, false], ["MacBook", true, false]]);
  assert.equal(JSON.stringify(list).includes("Secret"), false);

  const several = await tool(b, { action: "move" });
  assert.deepEqual([several.status, several.body.code, several.body.machines.length], [409, "MACHINE_CHOOSE", 2], JSON.stringify(several.body));
  assert.match(several.body.error, /cbase_ask/);
  assert.equal((await tool(b, { action: "move", machine: "Secret Studio" })).body.error.includes("Studio"), false, "a name it says is not confirmed");
  store.saveMachineProject(PROJECT, { defaultMachine: "win00001" });
  const away = await tool(b, { action: "move" });
  assert.deepEqual([away.status, away.body.code], [409, "MACHINE_OFFLINE"], "the default, and it is not connected: an error, not a wait");

  await known(b, [[MACHINE, "MacBook", "another"], ["win00001", "Laptop", "another"]]);
  const none = await tool(b, { action: "move" });
  assert.deepEqual([none.body.code, none.body.error.includes("place menu"), none.body.error.includes("MacBook")], ["MACHINE_NOT_ALLOWED", true, false]);
  assert.match((await tool(b, { action: "list" })).body.note, /not allowed for this project/);
  assert.deepEqual([b.now().instance ?? null, store.listMachineCopies({ chatId: b.here.id })], [null, []]);
}));

test("nobody but the main agent of a coding chat, no chat with a job, no other word", () => withProject(async (b) => {
  for (const marker of [{ ofProfile: "p" }, { workflowAgent: "wf" }, { outerLoop: "a:b" }]) assert.equal((await tool(b, { action: "move", ...marker })).status, 403, JSON.stringify(marker));
  assert.equal((await tool(b, { action: "go" })).status, 400);
  assert.equal((await tool(b, { action: "move", place: MACHINE })).status, 400);
  assert.equal((await tool(b, { action: "move", machine: "server", folder: "/tmp" })).status === 200 ? "ok" : "no", "ok"); // its answer is a stream: the no stands in it
  store.updateChat(b.here.id, { jobId: "job-1" });
  assert.equal((await tool(b, { action: "move" })).body.code, "JOB_ONLY_HUMAN");
  assert.equal((await tool(b, { action: "list" })).status, 200);
  store.updateChat(b.here.id, { jobId: null });
  const open = await b.call("POST", "/api/chats", { workspaceId: b.ws.id, provider: "openrouter", model: "vendor/model", permissionMode: "bypassPermissions" });
  store.updateChat(open.id, { projectId: PROJECT });
  const { machines, note } = (await tool(b, { action: "list" }, open.id)).body;
  assert.deepEqual([machines.map((m) => [m.name, m.missing]), note], [[["MacBook", []]], undefined], "a model that works on the server may go there as well");
  assert.deepEqual(store.listMachineCopies({ chatId: b.here.id }), []);
}));

test("a folder of the person only with their word, on a card, also in a chat that runs without asking", () => withProject(async (b) => {
  const dir = path.join(b.machine.home, "notes");
  fs.mkdirSync(path.join(dir, "below"), { recursive: true });
  const folder = b.machine.remoteOf(fs.realpathSync(dir));
  const wish = { server: "cbase", tool: TOOL, args: { action: "move", folder } };
  await b.call("POST", `/api/chats/${b.here.id}/message`, { text: `Sort my notes\nUSE-TOOLS ${JSON.stringify([wish, wish])}` });
  const word = async (behavior, n) => {
    const card = await waitForTruthy(() => openRequests(b.here.id)[0], "the card");
    assert.equal(b.now().instance ?? null, null, "nothing before the word");
    const row = JSON.parse(store.listMessages(b.here.id).filter((m) => m.role === "approval").at(-1).text);
    assert.ok(row.description.includes(folder) && row.description.includes("MacBook") && row.airlock, `it says where, and offers no rule: ${row.description}`);
    await b.call("POST", `/api/chats/${b.here.id}/permission-decision`, { requestId: card.requestId, behavior });
    return waitForTruthy(() => b.server.mcp().filter((x) => x.tool === TOOL && "text" in x)[n], "its answer");
  };
  const refused = await word("deny", 0);
  assert.ok(refused.isError && /did not allow this folder/.test(refused.text), refused.text);
  assert.equal(b.now().instance ?? null, null);
  const yes = await word("allow", 1);
  assert.equal(yes.isError, false, yes.text);
  const copy = store.getMachineCopy(b.now().instance.slice("machine-".length));
  assert.deepEqual([copy.kind, copy.root], ["folder", folder]);

  assert.equal((await tool(b, { action: "move", folder: `${folder}/none` })).body.code, "FOLDER_INVALID", "without a card");
  process.env.CBASE_AIRLOCK_DEADLINE_MS = "1";
  try { assert.match((await tool(b, { action: "move", folder: `${folder}/below` })).body.error, /has not answered/); } finally { delete process.env.CBASE_AIRLOCK_DEADLINE_MS; }
  b.server.open(1);
  await b.reached(1); // the turn that was open goes on there
  assert.ok(b.orders()[0].text.includes("as you asked") && b.orders()[0].cwd === fs.realpathSync(dir), JSON.stringify([b.orders()[0].text, b.orders()[0].cwd]));
  b.open(1);
  await b.over();
}, { both: true }));

test("offered once a machine is connected, to the main run of a coding chat alone", () => withProject(async (b) => {
  const file = path.join(b.root, "probe.mcp.json");
  const env = (o = {}) => writeMcpConfig(file, { chatId: b.here.id, workspaceId: b.ws.id, agentDepth: 0, ...o }).servers.cbase.env;
  assert.equal(env().CBASE_MACHINES, "1");
  for (const more of [{ agentDepth: 1, profileKey: "p" }, { workflowAgent: "wf" }, { outerLoop: "a:b", tools: [] }, { toolset: "question" }]) assert.equal(env(more).CBASE_MACHINES, undefined, JSON.stringify(more));
  store.forgetMachine(MACHINE);
  assert.equal(env().CBASE_MACHINES, undefined, "nothing changes for whoever has none");
  const all = JSON.stringify(CATALOG_NAMES);
  assert.equal(offeringNames({}).includes(TOOL), false);
  assert.equal(offeringNames({ CBASE_MACHINES: "1" }).at(-1), TOOL, "behind everything else");
  assert.ok(offeringNames({ CBASE_MACHINES: "1", CBASE_MACHINE: "1" }).includes(TOOL), "there too: that is the way back");
  for (const more of [{ CBASE_AGENT_DEPTH: "1" }, { CBASE_WORKFLOW_AGENT: "wf" }, { CBASE_OUTER_LOOP: "a:b" }, { CBASE_ONLY_SUBAGENTS: "1" }]) assert.equal(offeringNames({ CBASE_MACHINES: "1", CBASE_TOOLS: all, ...more }).includes(TOOL), false, JSON.stringify(more));
}));
