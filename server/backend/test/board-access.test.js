// Who has the board of a tree of chats: the main agents of its coding chats and the person, nobody else — neither in the offer of the MCP
// server nor at the routes (mcp/visibility.js, mcp/offering.js, toolchain/mcp-config.js, board/routes.js, projectbox/fence-table.js).
//
// Sabotages, each seen red:
//   visibility.js: cbase_board out of alwaysLocked / WORKFLOW_AGENT_INDIVIDUAL / OUTER_LOOP_LOCKED / ONLY_CODING_MAIN_RUN   => (1)
//   routes.js agentBoard: the role not asked                                                          => (2)
//   offering.js: CBASE_NO_BOARD not read / mcp-config.js: not written, or written everywhere          => (3)
//   genus.js canHaveBoard: the chat asked instead of the root                                         => (3)
//   change.js constructor and routes.js: canHaveBoard not asked                                       => (3)
//   routes.js boardChatRoutes: marks pass / fence-table.js: chat-board "allowed"                          => (4)
//   board.js (tool): a limit other than the server's                                                  => (5)
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import { offeringNames } from "../electron/mcp/offering.js";
import { BOARD_TOOL_ACTIONS, BOARD_TOOL_CLEARABLE, boardTools } from "../electron/mcp/tools/board.js";
import { BOARD_CAP, STATUSES } from "../electron/server/board/rules.js";
import { BOARD_ACTIONS, CLEARABLE } from "../electron/server/board/routes.js";
import { FENCE_TABLE, rowFor } from "../electron/server/projectbox/fence-table.js";
import { agentToolset, workflowAgentSet } from "../electron/server/runs/agent-set.js";
import * as store from "../electron/server/store.js";
import { isInternalTool } from "../electron/server/timeline/read-tools.js";
import { writeMcpConfig } from "../electron/server/toolchain/mcp-config.js";
import { json, makeChat, makeWorkspace, withServer } from "./server-harness.mjs";

const TOOL = "cbase_board";
const LIST = JSON.stringify([TOOL]);

test("(1) the offer: only the main run of a coding chat", () => {
  assert.ok(offeringNames({}).includes(TOOL), "main run");
  assert.equal(offeringNames({}).at(-1), TOOL, "last, so the prefix before it stays");
  for (const env of [
    { CBASE_AGENT_DEPTH: "1" }, { CBASE_AGENT_DEPTH: "3", CBASE_TOOLS: LIST }, { CBASE_WORKFLOW_AGENT: "wf-1" }, { CBASE_WORKFLOW_AGENT: "wf-1", CBASE_TOOLS: LIST },
    { CBASE_OUTER_LOOP: "a:b", CBASE_TOOLS: LIST }, { CBASE_ONLY_SUBAGENTS: "1" }, { CBASE_TOOLSET: "question" },
  ]) assert.ok(!offeringNames(env).includes(TOOL), JSON.stringify(env));
  // The lists the server writes for others do not carry it either.
  for (const depth of [1, 2, 3]) assert.ok(!(agentToolset({ parent: { cbase: ["cbase_agenda", TOOL], builtin: null }, depth }).cbase || []).includes(TOOL), `subagent at depth ${depth}`);
  assert.ok(!workflowAgentSet({ parent: { cbase: ["cbase_agenda", TOOL], builtin: null } }).cbase.includes(TOOL));
  assert.ok(isInternalTool(TOOL), "a word on the board is no evidence for the timeline");
});

/** A coding chat, the chat of a workflow in the background with a child of its own, and a special chat. */
const withChats = (run) => withServer(async ({ base, root, wsPath }) => {
  const ws = await makeWorkspace(base, "W", wsPath);
  const coding = await makeChat(base, ws.id);
  const kid = (n, more) => store.createChat({ id: `33333333-0000-4000-8000-00000000000${n}`, workspaceId: ws.id, title: `K${n}`, createdAt: 1, updatedAt: 1, ...more });
  const child = kid(1, { parentChatId: coding.id });
  const graph = kid(2, { parentChatId: coding.id });
  store.createGraphStart({ id: "gs", chatId: coding.id, childChatId: graph.id, background: true, workflowId: "w", workflowName: "W", shortName: "w", status: "running" });
  const below = kid(3, { parentChatId: graph.id });
  const special = kid(4);
  store.updateChat(special.id, { specialRole: "administrator" });
  const call = (chat, method, rest, body) => json(`${base}/api/chats/${chat.id}${rest}`, { method, ...(body ? { body: JSON.stringify(body) } : {}) });
  await run({ ws, root, coding, child, graph, below, special, call });
});

test("(2) the route: only the main agent of a coding chat, whatever else it is told", () => withChats(async ({ coding, special, call }) => {
  for (const marks of [{ ofProfile: "p" }, { ofProfile: true }, { workflowAgent: "wf-1" }, { outerLoop: "a:b" }]) {
    for (const body of [{ action: "read" }, { action: "create", title: "x" }]) {
      const r = await call(coding, "POST", "/agent-board", { ...body, ...marks });
      assert.equal(r.status, 403, JSON.stringify({ ...body, ...marks }));
      assert.match(r.body.error, /Only the main agent/);
    }
  }
  assert.equal((await call(special, "POST", "/agent-board", { action: "create", title: "x" })).status, 403, "no coding chat");
  assert.equal(store.boardVersion(coding.id), 0);
}));

test("(3) no board below a workflow in the background: neither offered nor answered, and no other run hears of it", () => withChats(async ({ ws, root, coding, child, graph, below, special, call }) => {
  const env = (chatId, more = {}) => {
    const file = path.join(root, `${Object.keys(more).join("-")}${chatId}.mcp.json`);
    writeMcpConfig(file, { workspaceId: ws.id, chatId, ...more });
    return JSON.parse(fs.readFileSync(file, "utf8")).mcpServers.cbase.env;
  };
  for (const c of [coding, child]) {
    assert.equal(env(c.id).CBASE_NO_BOARD, undefined);
    assert.ok(offeringNames(env(c.id)).includes(TOOL));
  }
  for (const c of [graph, below]) {
    assert.equal(env(c.id).CBASE_NO_BOARD, "1", c.title);
    assert.ok(!offeringNames(env(c.id)).includes(TOOL), c.title);
    for (const more of [{ agentDepth: 1, profileKey: "p" }, { workflowAgent: "wf" }, { outerLoop: "a:b", tools: [] }, { toolset: "question" }]) assert.equal(env(c.id, more).CBASE_NO_BOARD, undefined, "it has none anyway");
    for (const [method, rest, body] of [["POST", "/agent-board", { action: "read" }], ["POST", "/agent-board", { action: "create", title: "x" }], ["POST", "/agent-board", { action: "follow", tag: "x" }], ["GET", "/board"], ["GET", "/board/export"], ["POST", "/board", { title: "x" }]]) {
      const r = await call(c, method, rest, body);
      assert.deepEqual([r.status, r.body.code], [400, "NO_BOARD"], `${c.title}: ${method} ${rest}`);
    }
  }
  assert.equal((await call(special, "GET", "/board")).body.code, "NO_BOARD");
  assert.equal((await call(child, "POST", "/agent-board", { action: "create", title: "x" })).status, 200);
  assert.deepEqual([coding, child, graph, below].map((c) => store.chatsWithBoard().has(c.id)), [true, true, false, false]);
}));

test("(4) the person's routes are closed to whoever says it is an agent, and to a project container", () => withChats(async ({ coding, call }) => {
  await call(coding, "POST", "/board", { title: "Rule" });
  for (const mark of [{ ofProfile: "p" }, { workflowAgent: "wf" }, { outerLoop: "a:b" }, { ofProfile: "" }]) {
    const query = `?${new URLSearchParams(mark)}`;
    assert.equal((await call(coding, "POST", "/board", { title: "x", ...mark })).status, 403, JSON.stringify(mark));
    assert.equal((await call(coding, "PATCH", "/board/b1", { version: 1, title: "x", ...mark })).status, 403);
    assert.equal((await call(coding, "GET", `/board${query}`)).status, 403);
    assert.equal((await call(coding, "DELETE", `/board/b1${query}&version=1`)).status, 403);
  }
  assert.equal(store.boardVersion(coding.id), 1);
  const rule = (method, rest) => { const r = rowFor(method, `/api/chats/c1${rest}`, FENCE_TABLE)?.row; return r && `${r.family} ${r.rule}`; };
  for (const [method, rest] of [["GET", "/board"], ["POST", "/board"], ["PATCH", "/board/b1"], ["DELETE", "/board/trash"], ["POST", "/board/b1/replies"], ["GET", "/board/export"]]) assert.equal(rule(method, rest), "chat-board rejected", `${method} ${rest}`);
  assert.equal(rule("POST", "/agent-board"), "chat-agent-board allowed");
}));

test("(5) the tool names the actions, words and limits of the server", () => {
  assert.deepEqual([...BOARD_TOOL_ACTIONS], [...BOARD_ACTIONS]);
  assert.deepEqual([...BOARD_TOOL_CLEARABLE], [...CLEARABLE]);
  const { properties: p, required } = boardTools[0].inputSchema;
  assert.deepEqual([p.action.enum, p.status.enum, required], [[...BOARD_ACTIONS], [...STATUSES], ["action"]]);
  assert.deepEqual([p.title.maxLength, p.text.maxLength, p.after.maxItems, p.refs.maxItems, p.tags.maxItems, p.mention.maxItems], [BOARD_CAP.title, BOARD_CAP.text, BOARD_CAP.after, BOARD_CAP.refs, BOARD_CAP.tags, BOARD_CAP.mentions]);
  const says = (field, n) => assert.ok(p[field].description.includes(n.toLocaleString("en-US")), `${field}: ${n}`);
  for (const [field, n] of [["title", BOARD_CAP.title], ["text", BOARD_CAP.text], ["text", BOARD_CAP.reply], ["refs", BOARD_CAP.ref], ["tags", BOARD_CAP.tag]]) says(field, n);
});
