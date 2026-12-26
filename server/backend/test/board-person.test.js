// What the person hears of a board (server/board/person.js): notices of kinds that exist, tied to the entry.
//
//   (1) a chat asks: one notice for the entry, with who asks and what; a second question while one is open is silent, one of another chat
//       is not; the chat waits for a human as long as it asks; the answer settles it
//   (2) every other way out settles it too: the question closed or taken back, the entry deleted, the tree deleted, the asking chat gone
//   (3) a task given to the person: when nothing stands before it, and not a second time for a new reason; done, given on and in the
//       archive it is settled or never made
//   (7) who asks and gives the person the entry in ONE step has asked: the notice says what; one that only mentions the person shows the
//       entry, not what somebody else replied there, and is no word that falls with that reply
//   (4) a task of the person's that a chat gives back is no question: `info`, and nothing to settle
//   (8) a notice leads to the board of the topmost chat: moved, deleted or archived, the chat it came from takes no way along; once nobody can
//       write there any more, the topmost chat being in the archive, it is settled
//   (5) a notice of the board and the cards of its chat have nothing to do with each other
//   (6) the person's own doing makes no notice; the notice speaks the person's language, whoever caused it
//
// Sabotages, each seen red:
//   person.js tellPerson: nothing settled                                                           => (1), (2), (3), (4)
//   tree.js memberState: the questions of the board not asked                                       => (1)
//   child-reports.js settleSoon: not in the language of the interface                               => (1), (3), (4)
//   person.js tell: an open notice not looked at / what the task waits for not looked at / a question taken back still told => (3)
//   person.js tell: a task given back told to nobody                                                => (4)
//   person.js tell: the reason alone says whether it asks                                           => (7)
//   person.js tell: the acting chat as the address / tellPerson: the archive not looked at           => (8)
//   change.js newestLog: the newest row, a reply of somebody else too                               => (7)
//   services.js resolveNotices: a closed card of the chat closes the board's too                    => (5)
import assert from "node:assert/strict";
import test from "node:test";

import { boardChange, changeEntry, createEntry } from "../electron/server/board/change.js";
import { settleSoon } from "../electron/server/chats/child-reports.js";
import { memberState } from "../electron/server/chats/tree.js";
import { T } from "../electron/server/i18n.js";
import { KINDS } from "../electron/server/notify.js";
import { recordNotice, resolveNotices } from "../electron/server/services.js";
import * as store from "../electron/server/store.js";
import { json, makeChat, makeWorkspace, withServer } from "./server-harness.mjs";

const KID = "11111111-0000-4000-8000-00000000000a", OTHER = "11111111-0000-4000-8000-00000000000b";
// Whom an answer wakes: board-wake.test.js. A run of one of these chats would end here without a provider and change nothing.
const settled = () => new Promise((resolve) => { settleSoon(); setImmediate(resolve); });

/** A root "Shop" with the children "Orders" and "Mail". Only what goes to the person or asks it is changed here, so no chat runs. */
const withBoard = (run) => withServer(async (ctx) => {
  const ws = await makeWorkspace(ctx.base, "W", ctx.wsPath);
  const root = await makeChat(ctx.base, ws.id);
  store.updateChat(root.id, { title: "Shop" });
  for (const [id, title] of [[KID, "Orders"], [OTHER, "Mail"]]) store.createChat({ id, workspaceId: ws.id, title, parentChatId: root.id, createdAt: 1, updatedAt: 1 });
  const call = async (method, rest, body) => { const r = await json(`${ctx.base}/api/chats/${rest}`, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }); await settled(); assert.ok(r.status < 300, JSON.stringify(r)); return r.body; };
  const events = async (all = false) => (await json(`${ctx.base}/api/services/events?since=0`)).body.events.filter((e) => all || e.boardEntry);
  assert.equal((await json(`${ctx.base}/api/services/events`, { method: "DELETE" })).status, 200); // they outlive the server of a test
  await run({
    ...ctx, ws, root, events, call,
    tool: (args, from = KID) => call("POST", `${from}/agent-board`, args),
    human: (method, rest, body) => call(method, `${root.id}/board${rest}`, body),
    open: async () => (await events()).filter((e) => e.requestId && !e.resolved).map((e) => e.boardEntry),
  });
});

test("(1) a question: one notice with who and what, the chat waits, the answer settles it", () => withBoard(async ({ tool, human, events, open, root }) => {
  await tool({ action: "create", title: "Keep the old data?", text: "All of it,\nor the last year?", mention: ["human"] });
  const [e, ...more] = await events();
  assert.notEqual(T("Nobody works on it."), "Nobody works on it.", "the interface of this test speaks German, the tool English");
  assert.deepEqual([more, e.kind, e.title, e.body, e.chatId, e.requestId, e.collapseId, e.boardEntry, e.chatTitle], [[], "question", T`For you: ${"Keep the old data?"}`, "Orders: All of it, or the last year?", root.id, "board:1", "board-1", "b1", "Shop"]);
  assert.ok(KINDS.some((k) => k.key === "question" && k.preset), "a kind the clients know, and it is on");
  assert.equal(memberState(store.getChat(KID)), "waiting_for_human");
  await tool({ action: "reply", id: "b1", text: "Still open.", mention: ["human"] });
  assert.equal((await events()).length, 1, "it asks already");
  await tool({ action: "reply", id: "b1", text: "And the logs?", mention: ["human"] }, OTHER);
  assert.deepEqual((await events()).map((x) => x.body), ["Orders: All of it, or the last year?", "Mail: And the logs?"]);
  assert.deepEqual(await open(), ["b1", "b1"]);
  await human("POST", "/b1/replies", { text: "Keep all." });
  assert.deepEqual([await open(), store.boardAsks(store.boardEntry(1).rootId)], [[], []]);
  assert.notEqual(memberState(store.getChat(KID)), "waiting_for_human");
}));

test("(2) every way out settles it", () => withBoard(async ({ tool, human, open, call, root }) => {
  const ask = async (title) => { const r = await tool({ action: "create", title, mention: ["human"] }); assert.deepEqual(await open(), [r.id], title); return r; };
  const over = async (title) => assert.deepEqual(await open(), [], title);
  let e = await ask("Closed");
  await human("PATCH", `/${e.id}`, { version: e.version, answered: true });
  await over("closed without a reply");
  e = await ask("Taken back");
  await tool({ action: "change", id: e.id, version: e.version, clear: ["mention"] });
  await over("taken back by the chat");
  e = await ask("Deleted");
  await human("DELETE", `/${e.id}?version=${e.version}`);
  await over("the entry deleted");
  await human("POST", `/${e.id}/restore`, {});
  await over("back from the trash, its question is not asked again");
  e = await ask("The chat leaves");
  await call("DELETE", KID);
  await over("the asking chat deleted");
  const own = await tool({ action: "create", title: "The tree goes", mention: ["human"] }, OTHER);
  assert.deepEqual(await open(), [own.id]);
  await call("DELETE", `${root.id}?children=delete`);
  await over("the tree deleted");
}));

test("(3) a task of the person's: once it can begin, once", () => withBoard(async ({ tool, open, events, root }) => {
  await tool({ action: "create", title: "First", assignee: `chat:${KID}`, status: "in_progress" }, KID);
  await tool({ action: "create", title: "Order the key", text: "At the shop.", assignee: "human", after: ["b1"] });
  assert.deepEqual(await events(), [], "it waits for b1");
  await tool({ action: "change", id: "b1", version: 1, status: "done" });
  assert.deepEqual((await events()).map((e) => [e.kind, e.title, e.body]), [["question", T`For you: ${"Order the key"}`, "Orders: At the shop."]]);
  await tool({ action: "reply", id: "b2", text: "Any news?", mention: ["human"] });
  assert.deepEqual((await events()).length, 2, "a question is a new reason to look");
  await tool({ action: "change", id: "b1", version: 3, status: "open" });
  await tool({ action: "change", id: "b1", version: store.boardVersion(root.id), status: "done" });
  assert.equal((await events()).length, 2, "free again, and it is open in the bell already");
  await tool({ action: "change", id: "b2", version: 2, status: "done" });
  assert.deepEqual(await open(), [], "who asked says it is done");
  // Given, and before anybody looked it waits after all.
  const before = (await events()).length;
  boardChange(KID, KID, (b) => createEntry(b, { title: "Later", assignee: "human", assignedBy: KID, status: "open" }));
  const later = store.boardEntries(root.id).at(-1);
  boardChange(KID, KID, (b) => { const first = createEntry(b, { title: "Before it", status: "open" }); changeEntry(b, later.id, { after: [first.id] }, later.metaVersion); });
  // Asked and taken back before anybody looked.
  boardChange(KID, KID, (b) => createEntry(b, { title: "Never mind", mentions: ["human"] }));
  const asked = store.boardEntries(root.id).at(-1);
  boardChange(KID, KID, (b) => changeEntry(b, asked.id, { mentions: [] }, asked.metaVersion));
  await settled();
  assert.equal((await events()).length, before);
  const given = await tool({ action: "create", title: "Given on", assignee: "human" });
  assert.deepEqual(await open(), [given.id]);
  await tool({ action: "change", id: given.id, version: given.version, assignee: "me" });
  assert.deepEqual(await open(), []);
}));

test("(4) (5) (6) given back, the cards of the chat, the person's own doing", () => withBoard(async ({ tool, human, events, open, root }) => {
  await human("POST", "", { title: "Mine", assignee: "human", status: "in_progress" });
  await human("POST", "", { title: "And that", text: "x", assignee: "human", mentions: ["human"] }).catch(() => {});
  assert.deepEqual(await events(), [], "nobody is told what they did themselves");
  await tool({ action: "change", id: "b1", version: 1, clear: ["assignee"] });
  assert.deepEqual((await events()).map((e) => [e.kind, e.title, e.body, e.requestId]), [["info", T`Free on the board: ${"Mine"}`, T("Nobody works on it."), undefined]]);

  await tool({ action: "create", title: "Red?", mention: ["human"] });
  recordNotice({ kind: "question", title: "a card", chatId: KID, requestId: "ask-1" });
  resolveNotices({ id: KID });
  assert.equal((await open()).length, 1, "the chat's card is closed, the board's question is not");
  recordNotice({ kind: "question", title: "a card", chatId: KID, requestId: "ask-2" });
  await human("POST", `/b${store.boardEntries(root.id).at(-1).id}/replies`, { text: "Red." });
  assert.deepEqual([await open(), (await events(true)).filter((e) => e.requestId === "ask-2" && !e.resolved).length], [[], 1], "and the other way round");
}));

test("(7) a question that comes with an assignment, and one without a word of its own", () => withBoard(async ({ tool, events, root }) => {
  await tool({ action: "create", title: "Server", text: "T", mention: ["human"] });
  await tool({ action: "change", id: "b1", version: 1, text: "I need the key", assignee: "human", mention: ["human"] }, OTHER);
  assert.deepEqual((await events()).map((e) => e.body), ["Orders: T", "Mail: I need the key"]);
  const again = await tool({ action: "change", id: "b1", version: store.boardVersion(root.id), text: "I still need it", tags: ["key"], mention: ["human"] }, OTHER);
  assert.deepEqual([(await events()).length, again.wakes], [2, []], "it asks already");

  await tool({ action: "create", title: "Release?", text: "May I release version 2?" });
  await tool({ action: "reply", id: "b2", text: "THE TESTS ARE GREEN" }, OTHER);
  await tool({ action: "change", id: "b2", version: store.boardEntry(2).textVersion, mention: ["human"] });
  assert.equal((await events()).at(-1).body, "Orders: May I release version 2?");
  // The same word to a chat: it stands although the reply that was the newest thing there is deleted.
  boardChange(KID, KID, (b) => changeEntry(b, 2, { mentions: [OTHER] }, null));
  const [w] = store.openBoardWakes({ target: OTHER });
  assert.deepEqual([w.reason, store.boardLogRow(w.logId).replyN], ["mentioned", null]);
}));

test("(8) whatever becomes of the chat it came from, a notice leads to where the entry can be answered", () => withBoard(async ({ base, ws, tool, human, events, open, call, root }) => {
  const reachable = async () => { for (const e of await events()) { const { entries } = await call("GET", `${e.chatId}/board`); assert.ok(e.resolved || entries.some((x) => x.id === e.boardEntry && x.forYou), `${e.boardEntry}: ${e.body}`); } };
  await tool({ action: "create", title: "Order the key", assignee: "human" });
  await tool({ action: "create", title: "Buy the paper", assignee: "human" }, OTHER);
  await reachable();
  const folder = (await json(`${base}/api/chat-folders`, { method: "POST", body: JSON.stringify({ workspaceId: ws.id, name: "Elsewhere" }) })).body;
  await call("PATCH", KID, { folderId: folder.id });
  assert.equal(store.getChat(KID).parentChatId, null, "moved out");
  await call("DELETE", OTHER);
  assert.deepEqual(await open(), ["b1", "b2"], "both still wait for the person");
  await reachable();
  await call("PUT", `${root.id}/archive`, { archived: true });
  assert.ok(store.getChat(root.id).archivedAt);
  assert.deepEqual(await open(), [], "nobody can answer there");
}));
