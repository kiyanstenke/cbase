// The web client's board functions (lib/api/board.ts), bundled as the page has them, against the REAL routes of the backend: every one of them
// is called here and has to do on the server what its name says, and what comes back has to arrive whole. The chats of the tree write through the
// route of their tool. That both sides know the same words: board-binding.test.mjs; what the page makes of it: board-entry, board-answer.test.mjs.
//
// Sabotages, each run here in memory and seen red: SABOTAGES below. In the server, by hand, each seen red: routes.js: `version` of a reply not
// taken ⇒ (3); a DELETE that takes its version from the body ⇒ (2).
//
// Run:  node --test web/test/board-backend.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { bundle } from "./fixtures/component-bench.mjs";
import { setBoardDelivery } from "../../server/backend/electron/server/board/change.js";
import * as store from "../../server/backend/electron/server/store.js";
import { json, makeChat, makeWorkspace, openStream, withServer } from "../../server/backend/test/server-harness.mjs";

const API = "lib/api/board.ts", SAVE = "components/chat/BoardSave.tsx", KID = "11111111-0000-4000-8000-00000000000a";
const load = async (replace) => {
  const { outfile, dir } = await bundle(`export * from "@/lib/api/board"; export { saveBoardFile } from "@/components/chat/BoardSave";`, { replace });
  globalThis.window ??= globalThis;
  const M = createRequire(import.meta.url)(outfile);
  fs.rmSync(dir, { recursive: true, force: true });
  return M;
};
/** Runs `run` with a root chat and a child of it; what the client asks goes to that server. `tool`: what a chat does, by default the child. */
const withBoard = (run) => withServer(async ({ base, wsPath }) => {
  setBoardDelivery(null); // whom a change wakes: server/backend/test/board-wake.test.js — here the chats stay at rest
  const real = globalThis.fetch;
  globalThis.fetch = (url, o) => real(String(url).startsWith("/") ? `${base}${url}` : url, o);
  try {
    const ws = await makeWorkspace(base, "W", wsPath);
    const { id: root } = await makeChat(base, ws.id);
    store.updateChat(root, { title: "Shop" });
    store.createChat({ id: KID, workspaceId: ws.id, title: "Orders API", parentChatId: root, createdAt: 1, updatedAt: 1 });
    const tool = async (action, args = {}, from = KID) => {
      const r = await json(`${base}/api/chats/${from}/agent-board`, { method: "POST", body: JSON.stringify({ action, ...args }) });
      assert.equal(r.status, 200, JSON.stringify(r.body));
      return r.body;
    };
    await run({ base, ws, wsPath, root, tool });
  } finally { globalThis.fetch = real; }
});
const value = (r) => { assert.equal(r.ok, true, r.said); return r.value; };
const ids = (list) => list.map((w) => w.chatId);

const PARTS = {
  "(1) write, change, and what a chat changed meanwhile": async (M, { base, root, tool }) => {
    assert.deepEqual([(await M.loadBoard(root)).version, (await M.loadBoard(root)).entries], [0, []]);
    const s = await openStream(`${base}/api/events`);
    try {
      const made = await M.createBoardEntry(root, { title: "Build it", text: "With a test.", assignee: `chat:${KID}`, tags: ["Api"], refs: ["docs/a.md"], pinned: true, mentions: [`chat:${KID}`] });
      assert.deepEqual([made.entry.id, made.entry.words, made.entry.status, made.entry.assignee.chatId, made.entry.tags, made.entry.refs, made.entry.pinned, ids(made.woken)], ["b1", "human", "open", KID, ["Api"], ["docs/a.md"], true, [KID]]);
      const event = await s.waitFor((e) => M.boardEventOf(e), "the event of the board");
      assert.deepEqual(M.boardEventOf(event), { rootId: root, version: made.version, chatIds: [root, KID] });
    } finally { await s.close(); }
    const before = await M.loadBoardEntry(KID, "b1");
    const changed = value(await M.changeBoardEntry(root, "b1", { title: "Build it all", status: "blocked" }, before.version));
    assert.deepEqual([changed.entry.title, changed.entry.status, changed.entry.text], ["Build it all", "blocked", "With a test."]);
    await tool("change", { id: "b1", version: changed.entry.version, text: "With two tests." });
    const late = await M.changeBoardEntry(root, "b1", { text: "Without." }, changed.entry.version);
    assert.deepEqual([late.ok, late.conflict?.text, late.conflict?.words], [false, "With two tests.", "agent"]);
    assert.match(late.said, /Orders API/);
    assert.equal((await M.loadBoardEntry(root, "b1")).text, "With two tests.", "nothing was written over");
    const mine = value(await M.changeBoardEntry(root, "b1", { title: late.conflict.title, text: late.conflict.text, ownWords: true }, late.conflict.version));
    assert.equal(mine.entry.words, "human");
    const back = value(await M.restoreBoardWording(root, "b1", before.version, mine.entry.version));
    assert.deepEqual([back.entry.title, back.entry.text], ["Build it", "With a test."]);
    const history = await M.loadBoardHistory(root, "b1");
    assert.deepEqual([history.versions.map((v) => v.text), history.events.map((e) => e.kind)], [["With a test.", "With two tests.", "With two tests.", "With a test.", "With a test."], ["status"]]);
    const board = await M.loadBoard(KID);
    assert.deepEqual([board.rootTitle, board.writable, board.entries.map((e) => e.id), board.members.map((m) => m.id), board.tags], ["Shop", true, ["b1"], [root, KID], ["Api"]]);
    await assert.rejects(M.createBoardEntry(root, { title: "x", after: ["b9"] }), (e) => M.boardCode(e) === "UNKNOWN_ENTRY" && /b9/.test(e.message));
  },
  "(2) a reply: said, changed, deleted, brought back": async (M, { root, tool }) => {
    const { entry } = await M.createBoardEntry(root, { title: "Keep them?" });
    const [said] = (await M.addBoardReply(root, "b1", "Yes", [], entry.version)).entry.replies;
    assert.deepEqual([said.text, said.words, said.author.kind], ["Yes", "human", "human"]);
    const now = value(await M.changeBoardReply(root, "b1", 1, "No", said.version)).entry.replies[0];
    assert.equal(now.text, "No");
    const late = await M.changeBoardReply(root, "b1", 1, "Perhaps", said.version);
    assert.deepEqual([late.ok, late.conflict?.replies[0].text], [false, "No"]);
    assert.equal((await M.deleteBoardReply(root, "b1", 1, said.version)).ok, false);
    assert.equal(value(await M.deleteBoardReply(root, "b1", 1, now.version)).entry.replies[0].deleted, true);
    assert.equal((await M.restoreBoardReply(root, "b1", 1, null)).entry.replies[0].text, "No");
    assert.equal((await M.restoreBoardReply(root, "b1", 1, said.version)).entry.replies[0].text, "Yes");

    const asked = await tool("reply", { id: "b1", text: "And without a name?", mention: ["human"] });
    await M.addBoardReply(root, "b1", "Yes", [], asked.version);
    const read = await tool("read", { id: "b1" });
    await tool("change", { id: "b1", reply: 2, version: read.entry.replies.find((r) => r.n === 2).version, text: "And with the address?" });
    assert.deepEqual((await M.loadBoardEntry(root, "b1")).replies[2].earlierReplies, [{ n: 2, text: "And without a name?" }]);
  },
  "(3) an answer: who hears it stands there before, and a question not seen stays open": async (M, { root, tool }) => {
    const { entry: first } = await M.createBoardEntry(root, { title: "Keep them?", tags: ["api"] });
    await tool("follow", { tag: "Api" });
    assert.deepEqual([ids((await M.loadBoardEntry(root, "b1")).followers), first.asks], [[KID], []]);
    await tool("reply", { id: "b1", text: "May I drop the table?", mention: ["human"] }, root);
    const late = await M.addBoardReply(root, "b1", "Yes", [], first.version);
    assert.deepEqual([ids(late.woken), ids(late.entry.asks.map((a) => a.who)), late.entry.forYou], [[KID], [root], true]);
    const e = late.entry;
    const answer = await M.addBoardReply(root, "b1", "No", [], e.version);
    assert.deepEqual([ids(answer.woken).sort(), answer.entry.asks, answer.entry.forYou], [ids([...e.answerGoesTo, ...e.followers]).sort(), [], false]);
    await tool("reply", { id: "b1", text: "And now?", mention: ["human"] });
    assert.equal((await M.changeBoardEntry(root, "b1", { answered: true }, answer.entry.version)).ok, false, "not seen");
    assert.deepEqual(value(await M.changeBoardEntry(root, "b1", { answered: true }, (await M.loadBoardEntry(root, "b1")).version)).entry.asks, []);
  },
  "(4) into the trash, back, and gone for good": async (M, { root, tool }) => {
    const { entry } = await M.createBoardEntry(root, { title: "One" });
    for (const title of ["Two", "Three"]) await M.createBoardEntry(root, { title });
    await tool("change", { id: "b1", version: entry.version, title: "One more" });
    const late = await M.deleteBoardEntry(root, "b1", entry.version);
    assert.deepEqual([late.ok, late.conflict?.title], [false, "One more"]);
    const gone = async (id) => value(await M.deleteBoardEntry(root, id, (await M.loadBoardEntry(root, id)).version));
    await assert.rejects(M.eraseBoardEntry(root, "b1"), (e) => M.boardCode(e) === "NOT_IN_TRASH");
    await gone("b1");
    const [thrown] = await M.loadBoardTrash(root);
    assert.deepEqual([thrown.id, thrown.deletedBy.kind, thrown.deletedAt > 0, (await M.loadBoard(root)).trash], ["b1", "human", true, 1]);
    assert.equal((await M.restoreBoardEntry(root, "b1")).entry.title, "One more");
    assert.deepEqual(await M.loadBoardTrash(root), []);
    await gone("b1");
    await M.eraseBoardEntry(root, "b1");
    await assert.rejects(M.loadBoardEntry(root, "b1"), (e) => M.isNoEntry(e));
    for (const id of ["b2", "b3"]) await gone(id);
    await M.emptyBoardTrash(root);
    assert.deepEqual([await M.loadBoardTrash(root), (await M.loadBoard(root)).entries], [[], []]);
    await assert.rejects(M.loadBoardEntry(root, "b3"), (e) => M.isNoEntry(e));
  },
  "(5) a chat that can have none, and one that is not there": async (M, { ws }) => {
    const id = "22222222-0000-4000-8000-00000000000b";
    store.createChat({ id, workspaceId: ws.id, title: "Agent of the app", kind: "design", createdAt: 1, updatedAt: 1 });
    assert.equal(await M.loadBoard(id), null);
    assert.equal(await M.loadBoard("nobody"), null);
  },
  "(6) the board as a file in the workspace of the chat, never over one unasked or changed since": async (M, { ws, wsPath, root }) => {
    await M.createBoardEntry(root, { title: "Build it", text: "With a test." });
    const target = { apiBase: `/api/workspaces/${ws.id}`, instance: null }, asked = [];
    const save = (answer) => M.saveBoardFile(root, target, async (name) => { asked.push(name); return answer(); });
    const file = path.join(wsPath, "board-shop.md"), read = () => fs.readFileSync(file, "utf8");
    assert.equal(await save(() => false), "board-shop.md");
    assert.equal(read(), (await M.loadBoardExport(root)).markdown);
    assert.match(read(), /### b1 · Build it\n[^]*With a test\./);
    assert.equal(await save(() => false), "board-shop.md", "the same once more");
    assert.deepEqual(asked, []);
    fs.writeFileSync(file, "Mine.\n");
    assert.equal(await save(() => false), null);
    assert.equal(read(), "Mine.\n");
    await assert.rejects(save(() => { fs.writeFileSync(file, "Newer.\n"); return true; }), (e) => e.code === "CHANGED");
    assert.equal(read(), "Newer.\n");
    assert.equal(await save(() => true), "board-shop.md");
    assert.match(read(), /Build it/);
    assert.equal(asked.length, 3);
  },
  "(7) a file that could not be written is not there, and one that appeared meanwhile stays": async (M, { ws, wsPath, root }) => {
    await M.createBoardEntry(root, { title: "Build it" });
    const target = { apiBase: `/api/workspaces/${ws.id}`, instance: null }, file = path.join(wsPath, "board-shop.md"), asked = [];
    const save = (as) => M.saveBoardFile(root, target, async (name) => { asked.push(name); return true; }, as);
    const reach = globalThis.fetch;
    const before = async (write) => { globalThis.fetch = (url, o) => (o?.method === "PUT" ? write(url, o) : reach(url, o)); try { await save(); } finally { globalThis.fetch = reach; } };
    await assert.rejects(before(async () => { throw new TypeError("connection lost"); }), /connection lost/);
    assert.equal(fs.existsSync(file), false, "an empty file under the name of the board");
    await assert.rejects(before((url, o) => { fs.writeFileSync(file, "Mine.\n"); return reach(url, o); }), (e) => e.code === "CHANGED");
    assert.equal(fs.readFileSync(file, "utf8"), "Mine.\n");
    fs.rmSync(file);
    // Larger than the route takes: 340 texts of 8,000 characters with two bytes each.
    for (let i = 0; i < 340; i++) store.addBoardEntry({ rootId: root, title: `E${i}`, text: "\u00e9".repeat(8000) }, { version: store.nextBoardVersion(root), by: root, name: "Shop", at: 1 });
    await assert.rejects(save(), /5 MB/);
    assert.equal(fs.existsSync(file), false);
    assert.deepEqual(asked, [], "nothing was there to replace");
  },
};
for (const [name, part] of Object.entries(PARTS)) test(name, async () => { const M = await load(); await withBoard((x) => part(M, x)); });

const SABOTAGES = [
  ["(1)", "{ ...change, version }", "{ version, ...change, status: undefined }"],
  ["(1)", `if (boardCode(e) !== "STALE") throw e;`, `if (boardCode(e) !== "stale") throw e;`],
  ["(2)", "`${at(chatId, entry)}/replies/${n}?version=${version}`", "`${at(chatId, entry)}/replies/${n}`"],
  ["(2)", "toVersion === null ? {} : { toVersion }", "{ toVersion }"],
  ["(3)", "{ text, mentions, version }", "{ text, mentions }"],
  ["(4)", "?final=1", ""],
  ["(5)", ` || boardCode(e) === "NO_BOARD"`, ""],
  ["(6)", "...(base ? { base } : {})", "", SAVE],
  ["(7)", `await api(url("write")`, `if (!there) await api(url("create"), { method: "POST", body: JSON.stringify({ path, type: "file" }) });\n  await api(url("write")`, SAVE],
  ["(7)", `there ? there.sha : "none"`, `there ? there.sha : ""`, SAVE],
];
for (const [name, old, fresh, file = API] of SABOTAGES) test(`counter-test ${name} ${fresh || `without ${old}`}`, async () => {
  const M = await load({ [file]: [[old, fresh]] });
  const part = Object.entries(PARTS).find(([k]) => k.startsWith(name))[1];
  await withBoard((x) => assert.rejects(part(M, x), (e) => e.code === "ERR_ASSERTION" || "httpStatus" in e || assert.fail(e)));
});
