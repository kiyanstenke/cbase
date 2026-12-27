// The tools of a run on a connected machine: its MCP servers run beside the backend, the CLI there reaches them through the relays, over a loss of
// the connection and over a restart of the server, and nothing secret is ever on the machine.
//
// SABOTAGE (each seen red; what never comes hangs):
//   machines/mcp-host.js `relayEntries` with `env` of the real entry → "nothing secret"
//   connectors/codex.js without `s.inherits` in `env_vars` → "codex: …" (the host does not answer a stranger)
//   mcp/offering.js without `lockedForMachine` → "nothing secret"; there/mcp-relay.cjs `server/discover` passed on → the same
//   machines/run.js without `relay` in `given` → "a new server" (the relays knock with a key nobody knows)
//   there/mcp-relay.cjs `AGAIN` empty → "asked once more"; `LOST` not said → "a new server"
//   there/mcp-relay.cjs without `again`, machines/run.js without `asking` in `#givenNow` → "a card that was open" (nobody knows whether it took effect)
//   machines/run.js `asks` not taken back → "a new server …" (begun twice)
//   machines/mcp-host.js `#brought` without the wait for the machine → "an answer that names a file" (a file that is not there); `without` gives the
//   text back as it is → "… cannot be brought"
//   machine/service.js an endpoint of its own for every start → "a new server"
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import dc from "node:diagnostics_channel";
import test, { mock } from "node:test";
import { MACHINE_LOCKED } from "../electron/mcp/visibility.js";
import { machineOnline } from "../electron/server/machines/channel.js";
import { Files } from "../electron/server/machines/belongings.js";
import { MACHINE, withChatThere } from "./machine-bench.mjs";

const SECRET = "not-for-the-machine";
const SERVER = `
const TOOLS = [
  { name: "where", description: "says where it runs", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } },
  { name: "send", description: "sends", inputSchema: { type: "object" }, annotations: { readOnlyHint: false } },
  { name: "begin", description: "begins and does not come back", inputSchema: { type: "object" }, annotations: { readOnlyHint: false } },
];
const out = (m) => process.stdout.write(JSON.stringify(m) + "\\n");
let rest = "";
process.stdin.setEncoding("utf8").on("data", (d) => {
  rest += d;
  for (let i = rest.indexOf("\\n"); i >= 0; i = rest.indexOf("\\n")) { const m = JSON.parse(rest.slice(0, i)); rest = rest.slice(i + 1); answer(m); }
});
function answer(m) {
  if (m.id === undefined) return;
  if (m.method === "initialize") return out({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "fake", version: "1" } } });
  if (m.method === "server/discover") return out({ jsonrpc: "2.0", id: m.id, result: {} });
  if (m.method === "tools/list") return out({ jsonrpc: "2.0", id: m.id, result: { tools: TOOLS } });
  if (m.method === "tools/call" && m.params.name !== "where") require("node:fs").appendFileSync(process.env.DONE, m.params.name + "\\n");
  if (m.method === "tools/call" && m.params.name === "begin") return;
  if (m.method === "tools/call") return out({ jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text: m.params.name === "where" ? JSON.stringify({ cwd: process.cwd(), secret: process.env.OWN }) : "sent" }] } });
  out({ jsonrpc: "2.0", id: m.id, error: { code: -32601, message: "unknown" } });
}
`;

/** An MCP server of the person: "send" and "begin" ask before they run; what ran is `done(b)`. */
async function ownServer(b) {
  const file = path.join(b.root, "own-server.cjs");
  fs.writeFileSync(file, SERVER);
  const { id } = await b.call("POST", `/api/workspaces/${b.ws.id}/mcp-servers`, { name: "own", transport: "stdio", command: process.execPath, args: [file], env: { OWN: SECRET, DONE: path.join(b.root, "done") } });
  assert.deepEqual((await b.call("POST", `/api/mcp-servers/${id}/tools`)).markers, ["send", "begin"]);
}
const done = (b) => { try { return fs.readFileSync(path.join(b.root, "done"), "utf8").trim().split("\n"); } catch { return []; } };
const use = (...calls) => `Work\nUSE-TOOLS ${JSON.stringify(calls)}`;
const WORKFLOW = use({ server: "cbase", tool: "cbase_dynamic_workflow", args: { script: "export const meta = { name: 'one', description: 'nothing' };\nreturn 'done';" } }).replace("Work", "Work, ultracode");
const cards = async (b) => (await b.messages()).filter((m) => m.role === "approval").map((m) => JSON.parse(m.text));
const card = (b) => b.waitForTruthy(async () => (await cards(b))[0], "the card");
const decide = (b, { requestId }) => b.call("POST", `/api/chats/${b.chat.id}/permission-decision`, { requestId, behavior: "allow" });
const answer = (b, tool) => b.mcp().filter((x) => x.tool === tool && "text" in x).map(({ text, isError }) => [text, isError]);

function everythingThere(b) {
  const below = path.join(b.machine.home, "service", "chats");
  const files = fs.readdirSync(below, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => path.join(f.parentPath, f.name));
  assert.ok(files.some((f) => f.endsWith("mcp-relay.cjs")), "the files of the run are read");
  return [...b.machine.frames().map((f) => JSON.stringify(f)), ...files.map((f) => fs.readFileSync(f, "utf8")), ...b.orders().map((o) => JSON.stringify([o.argv, o.env]))].join("\n");
}

for (const provider of ["claude", "codex"]) {
  test(`${provider}: the tools of cbase and of the person answer on the machine, and nothing secret is there`, () => withChatThere(provider, async (b) => {
    await ownServer(b);
    await b.send(use({ server: "cbase", tool: "cbase_agenda" }, { server: "own", tool: "where" }));
    await b.answered("where");
    const opened = Object.fromEntries(b.mcp().filter((x) => x.tools).map((x) => [x.server, x]));
    assert.deepEqual(Object.keys(opened).sort(), ["cbase", "own"], "no browser of this server");
    for (const s of Object.values(opened)) {
      assert.equal(s.discover, -32601, "a session is opened with `initialize` alone");
      assert.equal(provider === "claude" ? s.entry.timeout : s.entry.tool_timeout_sec * 1000, 86_400_000, "a question waits as long as the person does");
    }
    assert.deepEqual(opened.own.tools, ["where", "send", "begin"]);
    for (const t of ["cbase_agenda", "cbase_wakeup", "cbase_monitor", "cbase_agent", "cbase_ask"]) assert.ok(opened.cbase.tools.includes(t), t);
    assert.deepEqual(opened.cbase.tools.filter((t) => MACHINE_LOCKED.includes(t)), []);
    assert.equal(answer(b, "cbase_agenda")[0][1], false, answer(b, "cbase_agenda")[0][0]);
    const where = JSON.parse(answer(b, "where")[0][0]);
    assert.deepEqual(where, { cwd: fs.realpathSync(b.ws.path), secret: SECRET }, "it runs here, where it runs for a chat on the server");
    const all = everythingThere(b);
    for (const word of [SECRET, "CBASE_AIRLOCK", "CBASE_TOKEN", "CBASE_BASE_URL", b.base]) assert.ok(!all.includes(word), `${word} is on the machine`);
    b.open(1);
    await b.over();
    await b.machine.forgotten();
  }));

  test(`${provider}: a call goes on without a connection, and its card is answered meanwhile`, () => withChatThere(provider, async (b) => {
    await ownServer(b);
    await b.send(use({ server: "own", tool: "send" }));
    const asked = await card(b);
    b.wire.cut();
    await decide(b, asked);
    b.wire.mend();
    await b.answered("send");
    assert.deepEqual(answer(b, "send"), [["sent", false]]);
    b.open(1);
    await b.over();
  }));

  test(`${provider}: a new server has the tools again, and says of an open call that nobody knows how it ended`, () => withChatThere(provider, async (b) => {
    await ownServer(b);
    await b.send(use({ server: "own", tool: "begin" }, { server: "own", tool: "where", at: "later" }, { server: "cbase", tool: "cbase_agenda" }));
    await decide(b, await card(b));
    await b.said("part 1.1");
    await b.waitForTruthy(() => done(b).length === 1, "it has begun");
    await b.crash();
    await b.answered("begin");
    const [[text, isError]] = answer(b, "begin");
    assert.ok(isError && text.includes("Check whether it took effect"), text);
    b.open("1.later");
    await b.answered("cbase_agenda");
    assert.deepEqual([JSON.parse(answer(b, "where")[0][0]).secret, answer(b, "cbase_agenda")[0][1]], [SECRET, false]);
    assert.deepEqual(b.mcp().filter((x) => x.stray), [], "nothing the relay did by itself reaches the CLI");
    b.open(1);
    await b.over();
    assert.deepEqual([b.orders().length, await b.texts()], [1, ["part 1.1", "part 1.2"]]);
    assert.deepEqual(done(b), ["begin"], "nobody began it a second time");
  }));

  test(`${provider}: a card that was open when the server ended is there again, and its call is done once`, () => withChatThere(provider, async (b) => {
    await ownServer(b);
    await b.send(use({ server: "own", tool: "send" }, { server: "own", tool: "send" }));
    await decide(b, await card(b)); // the first is done: only the second waits
    const second = await b.waitForTruthy(async () => (await cards(b))[1], "the second card");
    await b.said("part 1.1");
    await b.crash();
    await decide(b, await b.waitForTruthy(async () => (await cards(b)).find((c) => c.requestId !== second.requestId && c.at > second.at), "the card once more"));
    await b.waitForTruthy(() => answer(b, "send").length === 2, "both have answered");
    assert.deepEqual([answer(b, "send"), done(b)], [[["sent", false], ["sent", false]], ["send", "send"]]);
    b.open(1);
    await b.over();
  }));

  test(`${provider}: an answer that names a file waits for the machine, and the file lies there with it`, () => withChatThere(provider, async (b) => {
    const cut = ({ request }) => { if (request.method === "POST" && /dyn-?workflow/.test(request.url)) b.wire.cut(); };
    dc.subscribe("http.server.request.start", cut);
    const carry = mock.method(Files.prototype, "carry");
    try {
      await b.send(WORKFLOW);
      await b.waitForTruthy(() => !machineOnline(MACHINE) && carry.mock.callCount(), "the answer is on its way, the machine is not there");
    } finally { dc.unsubscribe("http.server.request.start", cut); carry.mock.restore(); }
    b.wire.mend();
    const { text } = await b.answered("cbase_dynamic_workflow");
    const { scriptPath } = JSON.parse(text);
    assert.ok(scriptPath.startsWith(path.join(b.machine.home, "service", "chats", b.chat.id)), scriptPath);
    assert.match(fs.readFileSync(scriptPath, "utf8"), /return 'done'/);
    for (const n of [1, 2]) b.open(n);
    await b.waitForTruthy(() => b.orders().length === 2, "the report of the workflow");
    await b.over();
  }, { inProcess: true }));
}

test("a file an answer names cannot be brought: the answer says so, and names no path of this server", () => withChatThere("claude", async (b) => {
  await b.send(WORKFLOW.replace('"server":', '"at":"later","server":'));
  await b.said("part 1.1");
  const bring = mock.method(Files.prototype, "bring", async () => { throw new Error("no room"); });
  try {
    b.open("1.later");
    const { text } = await b.answered("cbase_dynamic_workflow");
    assert.ok(!text.includes(b.dataRoot), text);
    assert.match(text, /could not copy to this machine what this answer names: outputs\/workflows\//);
  } finally { bring.mock.restore(); }
  for (const n of [1, 2]) b.open(n);
  await b.waitForTruthy(() => b.orders().length === 2, "the report of the workflow");
  await b.over();
}, { inProcess: true }));

test("claude: a question for permission is asked once more by a new server, and its answer counts", () => withChatThere("claude", async (b) => {
  await b.call("PATCH", `/api/chats/${b.chat.id}`, { permissionMode: "default" });
  await b.send(use({ server: "cbase", tool: "cbase_permission_prompt", args: { tool_name: "Bash", input: { command: "ls" }, tool_use_id: "t1" } }));
  const { requestId } = await card(b);
  await b.said("part 1.1");
  await b.crash();
  await decide(b, await b.waitForTruthy(async () => (await cards(b)).find((c) => c.requestId !== requestId), "the question once more"));
  assert.equal((await cards(b)).length, 1, "the history shows it once");
  await b.answered("cbase_permission_prompt");
  const [[text]] = answer(b, "cbase_permission_prompt");
  assert.equal(JSON.parse(text).behavior, "allow");
  b.open(1);
  await b.over();
}));
