// What a model that fills in every field does to the board: nothing (server/board/routes.js `given`). Such models — the smaller ones at
// OpenRouter most of all — send "" and [] and 0 for whatever they know no value for. Called through the real MCP server.
//
//   (1) every field filled in with nothing: read, take, create, reply, follow do what they would do without them
//   (2) a change with them changes what it says and leaves the rest, and says which fields it left; `pinned: false` among them is one too
//   (3) what is to be empty is named in `clear`; a name that cannot be cleared, or is given a value as well, is refused
//   (4) one that says what it means is taken at its word: `pinned: false` alone, `status` of a wrong name, a field of another action
//   (6) "nobody" is a value: a task is created for nobody, and given back; only an assignee can be nobody
//   (5) the person's route has no placeholders: the clients empty a field by sending it empty
//
// Sabotages, each seen red:
//   routes.js given: only `null` counts as nothing / `false` and 0 of a foreign field refused        => (1), (2)
//   routes.js given: `pinned: false` among placeholders taken at its word                           => (2)
//   routes.js agentWritten: what stayed is not said                                                 => (2)
//   rules.js actorOf: "nobody" not known, or known without `me`                                    => (6)
//   routes.js given: `clear` not checked / `pinned: false` always a placeholder                     => (3), (4)
import assert from "node:assert/strict";
import test from "node:test";

import { setBoardDelivery } from "../electron/server/board/change.js";
import { boardTools } from "../electron/mcp/tools/board.js";
import * as store from "../electron/server/store.js";
import { json, makeChat, makeWorkspace, withMcp, withServer } from "./server-harness.mjs";

const EMPTY = Object.freeze({
  id: "", version: 0, reply: 0, title: "", text: "", status: "", assignee: "", after: [], refs: [], tags: [], tag: "", mention: [], pinned: false, trash: false, offset: 0, clear: [], on: false,
});
const KID = "11111111-0000-4000-8000-00000000000a";

const withTool = (run) => withServer(async (ctx) => {
  setBoardDelivery(null); // whom it wakes: board-wake.test.js
  const ws = await makeWorkspace(ctx.base, "W", ctx.wsPath);
  const root = await makeChat(ctx.base, ws.id);
  store.createChat({ id: KID, workspaceId: ws.id, title: "Orders", parentChatId: root.id, createdAt: 1, updatedAt: 1 });
  await withMcp({ CBASE_BASE_URL: ctx.base, CBASE_CHAT_ID: root.id, CBASE_WORKSPACE_ID: ws.id }, async ({ call }) => run({
    ...ctx, root,
    use: async (args) => { const r = await call("cbase_board", args); return { ...r.data, isError: r.isError }; },
    /** Without the note on what was left: the same call, every other field filled in with nothing. */
    filled: async (args) => { const r = await call("cbase_board", { ...EMPTY, ...args }); return { ...r.data, isError: r.isError }; },
    human: (method, rest, body) => json(`${ctx.base}/api/chats/${root.id}/board${rest}`, { method, body: JSON.stringify(body) }),
  }));
});
const pick = (e) => ({ title: e.title, text: e.text, status: e.status, assignee: e.assignee, after: e.after, refs: e.refs, tags: e.tags, pinned: Boolean(e.pinned) });
const FULL = Object.freeze({ title: "Full", text: "Text", status: "blocked", assignee: KID, after: [1], refs: ["a.md"], tags: ["api"], pinned: true });

test("(0) the list of nothing knows every field of the tool", () => {
  assert.deepEqual(Object.keys(EMPTY).sort(), Object.keys(boardTools[0].inputSchema.properties).filter((k) => k !== "action").sort());
});

test("(1) read, take, create, reply and follow with every field filled in", () => withTool(async ({ filled, root }) => {
  const made = await filled({ action: "create", title: "First" });
  assert.deepEqual([made.isError, made.id, pick(store.boardEntry(1))], [false, "b1", { title: "First", text: "", status: null, assignee: null, after: [], refs: [], tags: [], pinned: false }], JSON.stringify(made));
  await filled({ action: "create", title: "Second", status: "open" });
  const all = await filled({ action: "read" });
  assert.deepEqual([all.isError, all.entries.map((e) => e.id)], [false, ["b2", "b1"]]);
  assert.equal((await filled({ action: "read", id: "b2" })).entry.title, "Second");
  assert.equal((await filled({ action: "take", id: "b2" })).status, "in_progress");
  const said = await filled({ action: "reply", id: "b1", text: "So it is." });
  assert.deepEqual([said.isError, store.boardReplies(1).map((r) => r.text)], [false, ["So it is."]], JSON.stringify(said));
  assert.deepEqual((await filled({ action: "follow", id: "b1", on: true })).follows, [{ id: "b1" }]);
  assert.equal((await filled({ action: "delete", id: "b1", version: store.boardVersion(root.id) })).trash, true);
}));

test("(2) a change leaves what it does not name", () => withTool(async ({ use, filled }) => {
  await use({ action: "create", title: "Before", status: "open" });
  await use({ action: "create", ...FULL, assignee: `chat:${KID}`, after: ["b1"], mention: ["human"] });
  const r = await filled({ action: "change", id: "b2", version: 2, status: "in_progress" });
  assert.equal(r.isError, false, JSON.stringify(r));
  assert.deepEqual([pick(store.boardEntry(2)), store.boardAsks(store.boardEntry(2).rootId).length], [{ ...FULL, status: "in_progress" }, 1]);
  assert.match(r.hint, /Left as before: text, assignee, after, refs, tags, mention, pinned\. An empty value changes nothing; to empty a field, name it in `clear`\./);
  const plain = await use({ action: "change", id: "b2", version: 3, status: "open" });
  assert.equal(plain.hint, undefined, "nothing was empty, nothing is said");
  const reply = await use({ action: "reply", id: "b2", text: "R", refs: ["x.md"] });
  await filled({ action: "change", id: "b2", reply: reply.reply?.n ?? 1, version: store.boardReply(2, 1).version ?? 5, text: "R2" });
  assert.deepEqual([store.boardReply(2, 1).text, store.boardReply(2, 1).refs], ["R2", ["x.md"]]);
  const emptied = await use({ action: "change", id: "b2", reply: 1, version: store.boardReply(2, 1).version, clear: ["refs"] });
  assert.deepEqual([emptied.isError, store.boardReply(2, 1).text, store.boardReply(2, 1).refs], [false, "R2", []], JSON.stringify(emptied));
  assert.equal((await use({ action: "change", id: "b2", reply: 1, version: store.boardReply(2, 1).version, clear: ["tags"] })).code, "FIELD", "a reply has none");
}));

test("(3) (4) what is meant is done", () => withTool(async ({ base, use, root }) => {
  await use({ action: "create", title: "Before", status: "open" });
  await use({ action: "create", ...FULL, assignee: `chat:${KID}`, after: ["b1"], mention: ["human"] });
  const v = () => store.boardVersion(root.id);
  for (const clear of [["title"], ["x"], "text"]) {
    const r = await json(`${base}/api/chats/${root.id}/agent-board`, { method: "POST", body: JSON.stringify({ action: "change", id: "b2", version: v(), clear }) });
    assert.deepEqual([r.status, r.body.code], [400, "FIELD"], JSON.stringify(clear)); // the tool's own schema refuses them before
  }
  assert.equal((await use({ action: "change", id: "b2", version: v(), tags: ["new"], clear: ["tags"] })).code, "FIELD", "both a value and nothing");
  assert.deepEqual(pick(store.boardEntry(2)), FULL);
  assert.equal((await use({ action: "change", id: "b2", version: v(), pinned: false })).isError, false);
  assert.equal(Boolean(store.boardEntry(2).pinned), false);
  const r = await use({ action: "change", id: "b2", version: v(), clear: ["text", "assignee", "after", "refs", "tags", "mention"] });
  assert.equal(r.isError, false, JSON.stringify(r));
  assert.deepEqual([pick(store.boardEntry(2)), store.boardAsks(root.id)], [{ title: "Full", text: "", status: "blocked", assignee: null, after: [], refs: [], tags: [], pinned: false }, []]);
  assert.equal((await use({ action: "take", id: "b1", title: "x" })).isError, true, "a value for a field `take` does not know");
}));

test("(5) the person empties a field by sending it empty", () => withTool(async ({ use, human }) => {
  await use({ action: "create", ...FULL, after: [], assignee: `chat:${KID}` });
  const r = await human("PATCH", "/b1", { version: 1, text: "", assignee: "", refs: [], tags: [], pinned: false });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(pick(store.boardEntry(1)), { title: "Full", text: "", status: "blocked", assignee: null, after: [], refs: [], tags: [], pinned: false });
}));

test("(6) nobody has it", () => withTool(async ({ use, human }) => {
  const made = await use({ action: "create", title: "A", status: "open", assignee: "nobody" });
  assert.deepEqual([made.isError, made.assignee], [false, null], JSON.stringify(made));
  await use({ action: "take", id: "b1" });
  const back = await use({ action: "change", id: "b1", version: 2, assignee: "nobody" });
  assert.deepEqual([back.isError, back.assignee, back.status], [false, null, "open"], JSON.stringify(back));
  assert.deepEqual((await use({ action: "read", assignee: "nobody" })).entries.map((e) => e.id), ["b1"]);
  assert.equal((await use({ action: "reply", id: "b1", text: "R", mention: ["nobody"] })).code, "FIELD");
  assert.equal((await human("PATCH", "/b1", { version: 3, assignee: "nobody" })).status, 400, "the person's route empties with an empty value");
}));
