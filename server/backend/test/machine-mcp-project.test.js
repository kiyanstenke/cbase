// A run on a connected machine whose project works in a container of its own: its tools stay below the fence of that project, and the MCP servers
// of the person run in the container, as for every other chat of the project — never beside the backend.
//
// SABOTAGE (each seen red):
//   machines/tools.js `accessThere` without the token → "below the fence" (another project answers)
//   projectbox/fence.js `networkOf` without the subnet of the main → "in the container" (401)
//   machines/tools.js `placed` without `container` → "in the container"; `serversThere` hands on every server → "not running"
//   runs/do-run.js without `goesOn` → "a turn that goes on …" (the relay has ended); machines/tools.js without `later` → the same (it runs beside the
//   backend); machines/mcp-host.js forwards without opening the session, or `#meanwhile` answers no call → the same
//   machines/engine-run.js without the filter of `later`, or without `withAccounts` → "a loop that works on this server …"
//   server.js without `containerReady` → "the state of the container …" (hangs)
import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import test from "node:test";
import { setFenceSource } from "../electron/server/projectbox/fence.js";
import { tokenFor } from "../electron/server/projectbox/token.js";
import { instanceOfChat } from "../electron/server/runs/instance.js";
import { McpHost } from "../electron/server/machines/mcp-host.js";
import { placed, toolsOf } from "../electron/server/machines/tools.js";
import { openFolder } from "../electron/server/machines/belongings.js";
import { prepareRun } from "../electron/server/machines/run.js";
import { createAccountFolders, loginFile, loginFolder } from "../electron/server/providers/account-folders.js";
import { newAccountId } from "../electron/server/providers/accounts.js";
import { runsThere } from "../electron/server/runs/machine-run.js";
import { setInstanceState } from "../electron/server/projectbox/instances.js";
import * as store from "../electron/server/store.js";
import { withChatThere } from "./machine-bench.mjs";
import { playContainer } from "./played-container.mjs";

const PROJECT = "5a0b", OTHER = "5a0c", SUBNET = "10.230.7.0/28", INSIDE = "10.230.7.2", BESIDE = "10.230.9.2";
const OPS = { CBASE_CONTAINER: "1", CBASE_DIND: "1" };
const SERVER = `
let opened = false;
process.stdin.setEncoding("utf8").on("data", (d) => d.split("\\n").filter(Boolean).map(JSON.parse).forEach((m) => {
  if (m.id === undefined) return;
  const result = m.method === "initialize" ? opened = { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "fake", version: "1" } }
    : m.method === "tools/list" ? { tools: [{ name: "where", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } }] }
      : { content: [{ type: "text", text: process.cwd() + " " + (opened ? process.env.IN_CONTAINER : "without a session") }] };
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: m.id, result }) + "\\n");
}));`;

/** The chat of the bench in a project with a container: docker is played, a command "in" it runs here and is noted in `inside`. */
const inProject = (run) => withChatThere("claude", async (b) => {
  const folder = path.join(b.root, "workspace", "shop");
  fs.mkdirSync(folder, { recursive: true });
  for (const [id, name] of [[PROJECT, "Shop"], [OTHER, "Other"]]) store.addProject(b.ws.id, { id, name, path: folder, createdAt: 1 });
  store.changeMachineCopy(b.copy.id, { projectId: PROJECT });
  store.updateChat(b.chat.id, { projectId: PROJECT });
  store.updateChat(b.chat.id, { instance: `machine-${b.copy.id}` });
  for (const [id, projectId] of [["0000-here", PROJECT], ["0000-other", OTHER]]) store.createChat({ id, workspaceId: b.ws.id, projectId, createdAt: "2026-01-01", updatedAt: "2026-01-01" });
  const main = { state: "ready" };
  const inside = playContainer({ projectId: PROJECT, subnet: SUBNET, processes: path.join(b.root, "processes"), state: () => main.state });
  Object.assign(process.env, OPS); // from here on the fence judges
  const file = path.join(b.root, "own-server.mjs");
  fs.writeFileSync(file, SERVER);
  const { id } = await b.call("POST", `/api/workspaces/${b.ws.id}/mcp-servers`, { name: "own", transport: "stdio", command: process.execPath, args: [file], env: {} });
  try { await run(b, { main, inside, folder, serverId: id, inst: instanceOfChat(store.getChat(b.chat.id)) }); } finally { setFenceSource(null); for (const k of Object.keys(OPS)) delete process.env[k]; }
}, { inProcess: true });

test("the tools of cbase stay below the fence of the project, those of the person run in the container", () => inProject(async (b, { inside, folder, serverId, inst }) => {
  setFenceSource((req) => (/mcp-airlock/.test(req.url) ? INSIDE : "127.0.0.1"));
  const calls = [{ server: "own", tool: "where" }, { server: "cbase", tool: "cbase_artifacts_read", args: { chatId: "0000-other", path: "a.txt" } }, { server: "cbase", tool: "cbase_agenda" }];
  await b.send(`Work\nUSE-TOOLS ${JSON.stringify(calls)}`);
  await b.answered("cbase_agenda");
  const said = (tool) => b.mcp().find((x) => x.tool === tool && "text" in x);
  assert.equal(said("where").text, `${fs.realpathSync(folder)} yes`, "in the container, in the folder of the project");
  assert.ok(inside[0].includes(`cbase-p-${PROJECT}`) && inside[0].some((a) => a.endsWith("airlock.js")), inside[0].join(" "));
  assert.ok(!inside[0].some((a) => a.includes(tokenFor(inst))), "the token is no argument");
  assert.equal(said("cbase_artifacts_read").isError, true, said("cbase_artifacts_read").text);
  assert.equal(said("cbase_agenda").isError, false, said("cbase_agenda").text);

  // The same token by hand: its own chat, one of the project that works elsewhere, one of another project; and from the network of another container.
  const ask = async (chat, source) => {
    setFenceSource(() => source);
    return (await fetch(`${b.base}/api/chats/${chat}/agenda`, { headers: { "x-cbase-token": tokenFor(inst), Connection: "close" } })).status;
  };
  assert.deepEqual([await ask(b.chat.id, "127.0.0.1"), await ask(b.chat.id, INSIDE), await ask("0000-here", "127.0.0.1"), await ask("0000-other", "127.0.0.1"), await ask(b.chat.id, BESIDE)], [200, 200, 403, 403, 401]);
  setFenceSource(null);
  assert.equal(store.getMcpServerInternal(serverId).tools.length, 1);
  b.open(1);
  await b.over();
}));

test("a server that needs the container while it is not running is missing, and the prompt says so", () => inProject(async (b, { main, inst }) => {
  const servers = [{ name: "own", transport: "stdio" }, { name: "far", transport: "http" }];
  assert.deepEqual(toolsOf(inst, servers).servers.map((s) => s.name), ["own", "far"]);
  main.state = "stopped";
  const { servers: left, missing, access } = toolsOf(inst, servers);
  assert.deepEqual(left.map((s) => s.name), ["far"]);
  assert.match(missing, /not there in this turn: "own"\./);
  assert.ok(access.token, "the fence holds although the container is not running");
}));

for (const provider of ["claude", "codex"]) test(`${provider}: a turn that goes on while the container is not ready keeps its servers, and has them as soon as it is`, () => withChatThere(provider, async (b) => {
  const folder = path.join(b.root, "workspace", "shop"), stateFile = path.join(b.root, "container-state"), file = path.join(b.root, "own-server.mjs");
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(file, SERVER);
  const { id } = await b.projectWithoutInstance({ name: "Shop", path: folder });
  b.change("UPDATE machine_copies SET project_id = ? WHERE id = ?", id, b.copy.id);
  b.change("UPDATE chats SET project_id = ? WHERE id = ?", id, b.chat.id);
  await b.call("POST", `/api/workspaces/${b.ws.id}/mcp-servers`, { name: "own", transport: "stdio", command: process.execPath, args: [file], env: {} });
  const where = (at) => ({ server: "own", tool: "where", ...(at ? { at } : {}) });
  const said = () => b.mcp().filter((x) => x.tool === "where").map((x) => [x.text.split(" ").at(-1), x.isError]);
  await b.send(`Work\nUSE-TOOLS ${JSON.stringify([where(), where("crashed"), where("second"), where("third")])}`);
  await b.waitForTruthy(() => said().length === 1, "the first answer");
  assert.deepEqual(said(), [["undefined", false]], "no container yet: beside the backend");
  fs.writeFileSync(stateFile, "start");
  await b.crash({ env: { CBASE_TEST_PLAYED_CONTAINER: JSON.stringify({ projectId: id, subnet: SUBNET, processes: path.join(b.root, "processes"), stateFile }) } });
  b.open("1.crashed"); // whatever it is told (the old host may have taken it still): then its relay is at the new server
  await b.waitForTruthy(() => said().length === 2, "the relay is there again");
  b.open("1.second");
  const second = await b.waitForTruthy(() => b.mcp().filter((x) => x.tool === "where")[2], "the second answer");
  assert.deepEqual([second.isError, /Nothing was done.*"own".*not ready yet/.test(second.text)], [true, true], second.text);
  fs.writeFileSync(stateFile, "ready");
  b.open("1.third");
  await b.waitForTruthy(() => said().length === 4, "the third answer");
  assert.deepEqual(said()[3], ["yes", false], "in the container, and nowhere else");
  b.open(1);
  await b.over();
  assert.equal(b.orders().length, 1);
}));

test("the state of the container opens what waited for it: a session of the CLI that is only beginning, too", () => inProject(async (b, { main, inst, serverId }) => {
  setFenceSource((req) => (/mcp-airlock/.test(req.url) ? INSIDE : "127.0.0.1"));
  main.state = "start";
  const [entry] = Object.values(placed(inst, { own: { command: process.execPath, args: ["airlock.js", "--server", String(serverId)], env: { CBASE_AIRLOCK: "k" } } }));
  assert.equal(entry.later(), null);
  const file = path.join(b.root, "own-server.mjs");
  const later = () => { const now = entry.later(); return now && { ...now, args: [file] }; }; // the server itself, without its wrapper
  const host = new McpHost(inst, { base: `${b.chat.id}:1`, chatId: b.chat.id, key: "key", files: null }, { own: { later } });
  try {
    const { address } = await host.ready;
    const relay = net.connect(address);
    const heard = [];
    relay.setEncoding("utf8").on("data", (d) => heard.push(...d.split("\n").filter(Boolean).map((l) => JSON.parse(l))));
    relay.write(`${JSON.stringify({ key: "key", server: "own" })}\n${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} })}\n`);
    // Something the host has answered behind it: what the first one said has been taken.
    const other = net.connect(address);
    const over = new Promise((r) => other.setEncoding("utf8").on("data", r));
    other.write(`${JSON.stringify({ key: "key", server: "nobody" })}\n`);
    assert.match(await over, /"over":true/);
    assert.deepEqual(heard, [], "its session waits for the server");
    main.state = "ready";
    setInstanceState(PROJECT, "main", "start");
    setInstanceState(PROJECT, "main", "ready");
    await b.waitForTruthy(() => heard.length === 1, "the answer of the real one");
    assert.deepEqual([heard[0].id, heard[0].result.serverInfo.name], [1, "fake"]);
    relay.destroy(); other.destroy();
  } finally { host.close(); }
}));

test("a loop that works on this server begins them where every other chat does, with the accounts of the workspace, and leaves out the one whose container is not ready", () => inProject(async (b, { main, inst, serverId, folder }) => {
  const id = newAccountId("claude");
  createAccountFolders(id);
  fs.writeFileSync(loginFile(id), JSON.stringify({ claudeAiOauth: { accessToken: "placeholder", expiresAt: Date.now() + 3_600_000_000 } }));
  store.addProviderAccount({ id, name: "Work" });
  await b.call("PUT", `/api/workspaces/${b.ws.id}/accounts`, { provider: "claude", account: id });
  const chat = store.getChat(b.chat.id);
  const prepared = async (env) => {
    const spec = { instance: inst, workspaceId: b.ws.id, input: "Work", mcpServers: { own: { command: process.execPath, args: ["airlock.js", "--server", String(serverId)], env } } };
    (await prepareRun(spec, { chat, providerId: "openrouter", startedAt: 1, given: {}, folder: await openFolder(chat, inst) })).close();
    runsThere.delete(chat.id);
    return spec.mcpServers;
  };
  const { own } = await prepared({ CBASE_AIRLOCK: "k" });
  assert.deepEqual([own.place.instance.projectId, own.place.cwd], [PROJECT, folder]);
  assert.equal((await prepared({})).own.place.env.CLAUDE_SECURESTORAGE_CONFIG_DIR, loginFolder(id), "one beside the backend: the account the workspace has chosen");
  main.state = "stopped";
  assert.deepEqual(Object.keys(await prepared({ CBASE_AIRLOCK: "k" })), [], "never beside the backend instead");
}));
