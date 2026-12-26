// The board over HTTP, on the real server: the routes of the person for web and iOS (/api/chats/:id/board…), the tool cbase_board through the
// real MCP server, the events, the field `board` of a chat (board/routes.js, view.js, agent-view.js, export.js). The forms are those of
// fixtures/board-wire/, against which web and iOS are built.
//
// Sabotages, each seen red:
//   routes.js personWrites: an answer without `woken`                                                  => (1)
//   routes.js known: nothing refused / versionIn: a missing version passes                             => (2)
//   routes.js refusalFor: STALE without the entry                                                      => (2), (5)
//   change.js constructor: the archive not looked at (the second look, after the body)                 => (3)
//   change.js announce: no event; chat_meta with every change                                          => (4)
//   tree.js familyFields: `board` always false                                                         => (4)
//   routes.js boardChatRoutes: agentBoard not inEnglish                                                => (5)
//   agent-view.js: BOARD_CAP.read not held (fits always true)                                          => (6), (7)
//   agent-view.js agentEntry: `more` without what is left                                              => (6)
//   agent-view.js agentEntry: a reply without its `version`; routes.js agentWritten: without `reply`  => (9)
//   routes.js agentBoard: STALE without `more`; without room for the refusal                          => (10)
//   export.js: whose words left out; the wordings answered left out                                   => (11)
//   view.js entryView: `followers` without those of a tag; change.js addReply: a reply leaves no question open => (12)
//   chats/routes.js folderBoards: child chats named too; chats without a board; `boards` missing       => (13)
//   export.js: the trash in it                                                                         => (8)
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import test from "node:test";

import { setBoardDelivery } from "../electron/server/board/change.js";
import { BOARD_CAP, HUMAN } from "../electron/server/board/rules.js";
import { getUiLang, setUiLang } from "../electron/server/i18n.js";
import * as store from "../electron/server/store.js";
import { json, makeChat, makeWorkspace, ok, openStream, withMcp, withServer } from "./server-harness.mjs";

const wire = (name) => JSON.parse(fs.readFileSync(new URL(`./fixtures/board-wire/${name}`, import.meta.url), "utf8"));
/** Object → its keys, sorted; the same for everything in it that is an object. */
const keysOf = (x) => Object.keys(x).sort();
const KID = "11111111-0000-4000-8000-00000000000a";

/** A root chat with one child; `board(method, path, body)` acts as the person, `tool(action, args)` as the chat `from`. */
const withBoard = (run) => withServer(async (ctx) => {
  setBoardDelivery(null); // whom it wakes: board-wake.test.js — here the chats stay at rest
  const ws = await makeWorkspace(ctx.base, "W", ctx.wsPath);
  const root = await makeChat(ctx.base, ws.id);
  store.updateChat(root.id, { title: "Shop" });
  store.createChat({ id: KID, workspaceId: ws.id, title: "Orders", parentChatId: root.id, createdAt: 1, updatedAt: 1 });
  const at = (id) => (method, rest = "", body) => json(`${ctx.base}/api/chats/${id}${rest}`, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const chat = at(root.id);
  await run({
    ...ctx, ws, root, chat, kid: at(KID), board: (method, rest = "", body) => chat(method, `/board${rest}`, body),
    tool: (action, args = {}, from = root.id) => at(from)("POST", "/agent-board", { action, ...args }),
  });
});
/** A request whose body only comes when the route already waits for it (`Expect: 100-continue`), so behind its first look at the archive. */
function heldRequest(url, method, body) {
  const u = new URL(url);
  const data = Buffer.from(JSON.stringify(body));
  let req;
  const response = new Promise((resolve, reject) => {
    req = http.request({ host: u.hostname, port: u.port, path: u.pathname, method, agent: false, headers: { "Content-Type": "application/json", "Content-Length": data.length, Expect: "100-continue" } }, (res) => {
      let text = "";
      res.setEncoding("utf8").on("data", (c) => { text += c; }).on("end", () => resolve({ status: res.statusCode, body: JSON.parse(text) }));
    });
    req.on("error", reject);
  });
  const ready = new Promise((resolve) => { req.on("continue", resolve); });
  req.flushHeaders();
  return { ready: Promise.race([ready, response.then((r) => { throw new Error(`answered before the body: ${r.status}`); })]), response, send: () => req.end(data) };
}

test("(1) the person's routes: every answer has the form of the fixture", () => withBoard(async ({ board, kid, tool, root }) => {
  const { board: BOARD } = wire("board.json");
  const ENTRY = wire("entries.json").b5.entry;
  const none = (await board("GET")).body;
  assert.deepEqual([none.version, none.entries, none.writable, none.members.map((m) => m.id)], [0, [], true, [root.id, KID]]);

  const made = await board("POST", "", { title: "Keep them?", text: "All of them?", status: "open", assignee: `chat:${KID}`, refs: ["docs/a.md"], tags: ["Api"], pinned: true });
  assert.equal(made.status, 201);
  assert.deepEqual(keysOf(made.body), ["entry", "version", "woken"]);
  assert.deepEqual(keysOf(made.body.entry), keysOf(ENTRY));
  assert.deepEqual([made.body.entry.author.kind, made.body.entry.words, made.body.entry.assignedBy.kind, made.body.woken.map((w) => w.chatId)], ["human", "human", "human", [KID]]);
  const changed = await board("PATCH", "/b1", { version: 1, status: "blocked", title: "Keep all?" });
  assert.deepEqual([changed.status, changed.body.version, changed.body.entry.title, changed.body.woken], [200, 2, "Keep all?", []]);
  await tool("reply", { id: "b1", text: "I think so.", mention: ["human"] }, KID);
  const answered = await board("POST", "/b1/replies", { text: "Yes\nall", refs: ["b1"], mentions: [`chat:${root.id}`] });
  assert.deepEqual([answered.status, answered.body.woken.map((w) => w.chatId)], [201, [KID, root.id]]);
  assert.deepEqual(keysOf(answered.body.entry.replies[1]), keysOf(ENTRY.replies[1]));
  assert.deepEqual([answered.body.entry.replies[1].text, answered.body.entry.replies[1].mentions[0].chatId, answered.body.entry.answerGoesTo], ["Yes\nall", root.id, []]);

  const two = answered.body.entry.replies[1].version;
  const other = await board("PATCH", "/b1/replies/2", { version: two, text: "No" });
  assert.deepEqual([other.status, keysOf(other.body), other.body.entry.replies[1].text], [200, ["entry", "version"], "No"]);
  const gone = await board("DELETE", `/b1/replies/2?version=${other.body.entry.replies[1].version}`);
  assert.deepEqual([gone.body.entry.replies[1].deleted, gone.body.entry.replies[1].text], [true, ""]);
  assert.equal((await board("POST", "/b1/replies/2/restore", {})).body.entry.replies[1].text, "No");
  assert.equal((await board("POST", "/b1/replies/2/restore", { toVersion: two })).body.entry.replies[1].text, "Yes\nall");

  const all = (await kid("GET", "/board")).body;
  assert.deepEqual(keysOf(all), keysOf(BOARD));
  assert.deepEqual(keysOf(all.entries[0]), keysOf(BOARD.entries[0]));
  assert.deepEqual(keysOf(all.members[0]), keysOf(BOARD.members[0]));
  assert.deepEqual([all.rootId, all.rootTitle, all.entries[0].replies, all.tags], [root.id, "Shop", 2, ["Api"]], "from any chat of the tree the same");
  assert.deepEqual((await board("GET", "/b1")).body, { entry: (await kid("GET", "/board/b1")).body.entry });

  const then = await board("POST", "/b1/versions/1/restore", { version: (await board("GET", "/b1")).body.entry.version });
  assert.deepEqual([then.status, then.body.entry.title], [200, "Keep them?"]);
  const history = (await board("GET", "/b1/versions")).body;
  assert.deepEqual([keysOf(history), keysOf(history.events[0]), history.versions.at(-1).title], [["events", "versions"], ["at", "by", "detail", "kind"], "Keep them?"]);

  const out = await board("DELETE", `/b1?version=${then.body.entry.version}`);
  assert.deepEqual([out.status, keysOf(out.body), out.body.ok], [200, ["ok", "version"], true]);
  const trash = (await board("GET", "/trash")).body;
  assert.deepEqual([trash.entries.map((e) => e.id), keysOf(trash.entries[0])], [["b1"], keysOf(wire("trash.json").entries[0])]);
  assert.equal((await board("POST", "/b1/restore", {})).body.entry.id, "b1");
  await board("DELETE", `/b1?version=${(await board("GET", "/b1")).body.entry.version}`);
  assert.equal((await board("DELETE", "/b1?final=1")).status, 200);
  await board("POST", "", { title: "x" });
  assert.equal((await board("DELETE", "/b2?version=99")).body.code, "STALE", "a number nobody has read");
  const { version } = (await board("GET", "/b2")).body.entry;
  assert.equal((await board("DELETE", `/b2?version=${version}`)).status, 200);
  assert.equal((await board("DELETE", "/trash")).status, 200);
  assert.deepEqual([(await board("GET", "/trash")).body.entries, (await board("GET", "/b1")).status], [[], 404]);
}));

test("(2) what does not go is refused by its code, and says what it was", () => withBoard(async ({ board, tool, chat }) => {
  await tool("create", { title: "T", text: "one" }, KID);
  await tool("change", { id: "b1", version: 1, text: "two" }, KID);
  const said = async (r) => { const { status, body } = await r; return [status, body.code]; };
  for (const [method, rest, body] of [
    ["POST", "", {}], ["POST", "", { title: "x", author: "human" }], ["POST", "", { title: "x", from: KID }], ["POST", "", { title: "x", mention: [] }], ["PATCH", "/b1", { title: "x" }],
    ["PATCH", "/b1", { version: "2", title: "x" }], ["PATCH", "/b1", { version: 2, answered: true, title: "x" }], ["PATCH", "/b1", { version: 2, ownWords: "yes" }], ["POST", "/b1/replies", {}],
    ["POST", "/b1/replies", { text: "x", status: "done" }], ["DELETE", "/b1"], ["DELETE", "/b1?final=yes"], ["POST", "/b1/versions/9/restore", { version: 2 }], ["PATCH", "/b1", { version: 2, assignee: "Orders" }],
  ]) assert.deepEqual(await said(board(method, rest, body)), [400, "FIELD"], `${method} ${rest} ${JSON.stringify(body)}`);
  const stale = await board("PATCH", "/b1", { version: 1, text: "three" });
  assert.deepEqual([stale.status, stale.body.code, stale.body.entry.text, stale.body.entry.version], [409, "STALE", "two", 2]);
  assert.match(stale.body.error, /Orders/);
  assert.deepEqual(await said(board("DELETE", "/b1?version=1")), [409, "STALE"]);
  assert.deepEqual(await said(board("DELETE", "/b1?final=1")), [409, "NOT_IN_TRASH"]);
  assert.deepEqual(await said(board("PATCH", "/b7", { version: 1, title: "x" })), [404, "UNKNOWN_ENTRY"]);
  assert.deepEqual(await said(board("POST", "", { title: "x", mentions: ["chat:nobody"] })), [404, "UNKNOWN_CHAT"]);
  assert.deepEqual(await said(board("POST", "", { title: "x".repeat(201) })), [400, "LIMIT"]);
  assert.equal((await board("POST", "", [])).status, 400);
  assert.equal((await board("PUT", "/b1", {})).status, 404);
  assert.equal((await board("GET", "/b1/replies")).status, 404);
  assert.equal((await chat("GET", "/boards")).status, 404);

  const of = (action, args) => said(tool(action, args));
  for (const [action, args] of [
    ["", {}], ["erase", {}], ["toString", {}], ["create", {}], ["create", { title: "x", ownWords: true }], ["create", { title: "x", id: "b1" }], ["change", { id: "b1", title: "x" }], ["change", { id: "1", version: 1 }],
    ["change", { id: "b1", version: 2, reply: 1, status: "done" }], ["take", { id: "b1", status: "done" }], ["take", {}], ["reply", { id: "b1" }], ["follow", {}], ["follow", { id: "b1", tag: "x" }], ["follow", { tag: "" }],
    ["read", { offset: -1 }], ["read", { id: "b1", tag: "x" }], ["read", { assignee: "Orders" }], ["read", { status: "ready" }], ["delete", { id: "b1" }],
  ]) assert.deepEqual(await of(action, args), [400, "FIELD"], `${action} ${JSON.stringify(args)}`);
  assert.deepEqual(await of("read", { id: "b9" }), [404, "UNKNOWN_ENTRY"]);
}));

test("(3) in the archive nothing is written, not even if it was put there while the body was on its way", () => withBoard(async ({ base, board, chat, tool, root }) => {
  await tool("create", { title: "T" });
  const archive = (archived) => chat("PUT", "/archive", { archived });
  const count = () => store.boardVersion(root.id);
  for (const [rest, body] of [["/board", { title: "late" }], ["/agent-board", { action: "create", title: "late" }]]) {
    const late = heldRequest(`${base}/api/chats/${root.id}${rest}`, "POST", body);
    await late.ready;
    assert.equal((await archive(true)).status, 200);
    late.send();
    const r = await late.response;
    assert.deepEqual([r.status, r.body.archived, count()], [409, true, 1], rest);
    assert.equal((await chat("POST", rest, body)).status, 409);
    assert.deepEqual([(await board("GET")).body.writable, (await board("GET", "/b1")).status], [false, 200], "reading goes on");
    await archive(false);
  }
  assert.equal((await board("POST", "", { title: "back again" })).status, 201);
}));

test("(4) everybody who shows the board hears of a change; the chat lists only when there is one, or none any more, or a question", () => withBoard(async ({ base, ws, chat, kid, board, tool, root }) => {
  store.addMessage(root.id, "user", "hello"); // only then it is in the list
  const has = async () => [(await chat("GET")).body.board, (await kid("GET")).body.board, (await ok(`${base}/api/chats?workspaceId=${ws.id}`)).find((c) => c.id === root.id).board, (await chat("PATCH", "", { pinned: false })).body.board];
  assert.deepEqual(await has(), [false, false, false, false]);
  const s = await openStream(`${base}/api/events`);
  try {
    await board("POST", "", { title: "One" });
    assert.deepEqual(await has(), [true, true, true, true]);
    await tool("reply", { id: "b1", text: "r" });
    await tool("change", { id: "b1", version: 1, title: "One" }); // changes nothing
    await tool("follow", { id: "b1" });
    await tool("reply", { id: "b1", text: "Which one?", mention: ["human"] }, KID);
    assert.equal((await board("PATCH", "/b1", { version: 1, answered: true })).body.code, "STALE", "not seen yet");
    await board("PATCH", "/b1", { version: 3, answered: true });
    await board("DELETE", "/b1?version=3");
    // A watchdog on the same connection: what has not come before it does not come any more.
    const w = await makeChat(base, ws.id);
    await ok(`${base}/api/chats/${w.id}/archive`, { method: "PUT", body: JSON.stringify({ archived: true }) });
    await s.waitFor((e) => e.type === "chat_archive", "the watchdog");
    assert.deepEqual(s.events.filter((e) => e.type === "board").at(-1), { type: "board", rootId: root.id, version: 5, chatIds: [root.id, KID] });
    assert.deepEqual(s.events.filter((e) => e.type === "board" || (e.type === "chat_meta" && e.chatId === root.id)).map((e) => (e.type === "board" ? e.version : "list")), [1, "list", 2, 3, "list", 4, "list", 5, "list"]);
    assert.deepEqual(await has(), [false, false, false, false]);
  } finally { await s.close(); }
}));

test("(5) the tool, through its MCP server: what it reads and what it is told", () => withBoard(async ({ base, ws, board, root }) => {
  const lang = getUiLang();
  setUiLang("de"); // the person reads German; the agent does not
  try {
    await board("POST", "", { title: "How we work", text: "Every change has a test.", pinned: true, tags: ["Rules"] });
    await withMcp({ CBASE_BASE_URL: base, CBASE_CHAT_ID: root.id, CBASE_WORKSPACE_ID: ws.id }, async ({ call }) => {
      const use = async (args) => { const r = await call("cbase_board", args); return { ...r.data, isError: r.isError }; };
      const made = await use({ action: "create", title: "Build it", assignee: `chat:${KID}`, tags: ["api"] });
      assert.deepEqual(made, { ok: true, id: "b2", version: 2, status: "open", assignee: `chat:${KID}`, wakes: [{ to: `chat:${KID}`, reason: "assigned", when: "now" }], hint: made.hint, isError: false });
      assert.match(made.hint, /^The report of your child on b2 comes to you by itself/);
      const waits = await use({ action: "create", title: "Show it", assignee: `chat:${KID}`, after: ["b2"], mention: ["human"] });
      assert.deepEqual([waits.waitsFor, waits.wakes], [["b2"], [{ to: "human", reason: "mentioned", when: "now" }, { to: `chat:${KID}`, reason: "assigned", when: "when_free" }]]);
      const alone = await use({ action: "create", title: "Nobody's", status: "open" });
      const mine = await use({ action: "create", title: "Mine", assignee: "me", after: ["b2", alone.id] });
      assert.match(mine.hint, /woken when b2, b4 are done\. Nobody works on b4\.$/);

      const list = await use({ action: "read" });
      assert.deepEqual(list.entries.map((e) => e.id), ["b1", "b5", "b4", "b3", "b2"]);
      assert.deepEqual(list.entries[0], { id: "b1", title: "How we work", pinned: true, tags: ["Rules"], replies: 0, by: "human", version: 1 });
      assert.deepEqual(list.entries[1], { id: "b5", title: "Mine", status: "open", assignee: "me", waitsFor: ["b2", "b4"], replies: 0, by: "me", version: 5 });
      assert.deepEqual(list.chats, [{ address: `chat:${root.id}`, title: "Shop", you: true, state: "waiting_for_human" }, { address: `chat:${KID}`, title: "Orders", state: "idle" }]);
      const ids = async (filter) => (await use({ action: "read", ...filter })).entries.map((e) => e.id);
      assert.deepEqual([await ids({ assignee: "me" }), await ids({ assignee: "nobody" }), await ids({ tag: "API" }), await ids({ status: "open", assignee: `chat:${KID}` }), await ids({ trash: true })], [["b5"], ["b4"], ["b2"], ["b3", "b2"], []]);

      const one = (await use({ action: "read", id: "b1" })).entry;
      assert.deepEqual([one.text, one.words, one.by, one.pinnedBy, one.status, one.replies], ["Every change has a test.", "human", "human", "human", null, []]);

      const stale = await use({ action: "change", id: "b2", version: 1, status: "done" });
      assert.deepEqual([stale.isError, stale.status, stale.code, stale.entry.id, stale.entry.status, Object.keys(stale).indexOf("note") < Object.keys(stale).indexOf("entry")], [true, 409, "STALE", "b2", "open", true]);
      assert.equal(stale.error, "Changed in the meantime by Shop. Read it again before you change it.");
      const taken = await use({ action: "take", id: "b2" });
      assert.deepEqual([taken.isError, taken.code, taken.assignee], [true, "TAKEN", `chat:${KID}`]);
      const done = await use({ action: "change", id: "b2", version: 2, status: "done" });
      assert.deepEqual([done.freed, done.wakes], [["b3"], [{ to: `chat:${KID}`, reason: "free", when: "now" }]]);
      assert.equal((await use({ action: "take", id: "b4" })).status, "in_progress");
      assert.equal((await use({ action: "change", id: "b4", version: 7, clear: ["assignee"] })).status, "open");
      const follows = await use({ action: "follow", id: "b3" });
      assert.deepEqual([follows.follows, follows.hint], [[{ id: "b3" }], "Every change of it wakes you."]);
      assert.deepEqual((await use({ action: "follow", tag: "Api" })).follows, [{ id: "b3" }, { tag: "api" }]);
      assert.equal((await use({ action: "change", id: "b3", version: 3, assignee: `chat:${KID}`, status: "blocked" })).hint, undefined, "nothing new to say");
      assert.deepEqual(await use({ action: "delete", id: "b3", version: 9 }), { ok: true, id: "b3", trash: true, isError: false });
      assert.equal((await use({ action: "read", id: "b3" })).code, "UNKNOWN_ENTRY");
      assert.equal((await use({ action: "read", id: "b3", trash: true })).entry.id, "b3");
      assert.equal((await use({ action: "restore", id: "b3" })).ok, true);
    });
    assert.equal((await board("PATCH", "/b1", { version: 0, title: "x" })).body.error, "„version“ fehlt oder hat nicht die richtige Form.");
  } finally { setUiLang(lang); }
}));

test("(6) the largest entry: every answer is whole JSON within the limit, and reading on gives all of it", () => withBoard(async ({ base, ws, root, tool }) => {
  const hard = (n) => '"\\\n'.repeat(n).slice(0, n); // each of them two characters in JSON
  const refs = Array.from({ length: 10 }, (_, i) => `${i}${'"'.repeat(499)}`);
  const text = `a${hard(BOARD_CAP.text - 2)}z`;
  await tool("create", { title: '"'.repeat(200), text, refs, status: "open" });
  const said = Array.from({ length: 5 }, (_, i) => `${i}${hard(BOARD_CAP.reply - 2)}z`);
  for (const t of said) await tool("reply", { id: "b1", text: t });
  await tool("reply", { id: "b1", text: `x${hard(BOARD_CAP.reply - 2)}z`, refs }); // does not fit into one answer
  await tool("change", { id: "b1", version: 1, title: "new", text }); // so every reply carries the wording it answers
  await withMcp({ CBASE_BASE_URL: base, CBASE_CHAT_ID: root.id, CBASE_WORKSPACE_ID: ws.id }, async ({ call }) => {
    const got = { text: "", replies: [], sizes: [] };
    for (let offset = 0, more = "x"; more;) {
      const r = await call("cbase_board", { action: "read", id: "b1", offset });
      got.sizes.push(r.text.length);
      assert.ok(r.text.length <= BOARD_CAP.read, `${r.text.length} characters`);
      const answer = JSON.parse(r.text); // not torn
      got.text += answer.entry.text || "";
      got.replies.push(...answer.entry.replies);
      more = answer.more;
      const next = Number(/offset (\d+)/.exec(more)?.[1] ?? NaN);
      if (Number.isNaN(next)) break;
      assert.ok(next > offset, "it goes on");
      offset = next;
    }
    assert.equal(got.text, text);
    assert.deepEqual(got.replies.map((r) => r.n), [6, 5, 4, 3, 2, 1], "the newest first, each once");
    assert.deepEqual(got.replies.slice(1).map((r) => r.text), [...said].reverse());
    assert.ok(got.replies[0].text.startsWith("x") && got.replies[0].text.endsWith("…"));
    assert.ok(got.sizes.length > 3);
  });
}));

test("(7) a long board is read in parts, too", () => withBoard(async ({ root, ws, tool }) => {
  for (let i = 0; i < BOARD_CAP.entries; i++) store.addBoardEntry({ rootId: root.id, title: `Entry number ${i} ${"x".repeat(150)}` }, { version: store.nextBoardVersion(root.id), by: HUMAN, at: i + 1 });
  for (let i = 0; i < 60; i++) store.createChat({ id: `22222222-0000-4000-8000-0000000000${String(i).padStart(2, "0")}`, workspaceId: ws.id, title: "x".repeat(300), parentChatId: root.id, createdAt: 1, updatedAt: 1 });
  const ids = [];
  for (let offset = 0; ;) {
    const { body } = await tool("read", { offset });
    assert.ok(JSON.stringify(body, null, 2).length <= BOARD_CAP.read);
    assert.match(body.more, /\d+ more chats are not listed/);
    ids.push(...body.entries.map((e) => e.id));
    if (!/offset/.test(body.more)) break;
    offset = Number(/offset (\d+)/.exec(body.more)[1]);
  }
  assert.deepEqual(ids, Array.from({ length: BOARD_CAP.entries }, (_, i) => `b${BOARD_CAP.entries - i}`));
  assert.equal((await tool("create", { title: "one more" })).body.code, "LIMIT");
}));

test("(8) the board as a file: pinned, tasks by status, the rest, with the replies and without the trash", () => withBoard(async ({ board, tool, root }) => {
  const lang = getUiLang();
  setUiLang("en");
  try {
    store.updateChat(root.id, { title: "Shop / relaunch: phase 2" });
    await board("POST", "", { title: "Rule", text: "Never delete.\n\n- not even once", pinned: true });
    await tool("create", { title: "Build it", assignee: `chat:${KID}`, tags: ["api"], refs: ["docs/a.md"] });
    await tool("create", { title: "Show it", status: "done", after: ["b2"] });
    await tool("reply", { id: "b2", text: "Half of it." }, KID);
    await tool("create", { title: "Gone" });
    await tool("delete", { id: "b4", version: 5 });
    await tool("create", { title: "Only a thought" });
    await tool("change", { id: "b5", version: 7, after: ["b2"] });
    const { name, markdown } = (await board("GET", "/export")).body;
    assert.equal(name, "board-shop-relaunch-phase-2.md");
    assert.deepEqual(markdown.split("\n").filter((l) => l.startsWith("#")), ["# Board: Shop / relaunch: phase 2", "## Pinned", "### b1 · Rule", "## Open", "### b2 · Build it", "## Done", "### b3 · Show it", "## Other entries", "### b5 · Only a thought"]);
    assert.ok(markdown.includes("Never delete.\n\n- not even once\n"), "the text as it was written");
    assert.match(markdown, /\*Open · Assigned to: Orders · Tags: api · Shop \/ relaunch: phase 2, \d\d\/\d\d\/\d{4}, \d\d:\d\d( UTC)?\*\n\n- docs\/a\.md\n\n\*\*Orders, [^*]+\*\*\n\nHalf of it\.\n/);
    assert.match(markdown, /\*Waits for: b2 · Shop /);
    assert.match(markdown, /\*Done · Shop /, "what is done waits for nothing");
  } finally { setUiLang(lang); }
}));

test("(9) a chat corrects its reply and deletes it, with the versions it was told", () => withBoard(async ({ base, ws, root }) => {
  await withMcp({ CBASE_BASE_URL: base, CBASE_CHAT_ID: root.id, CBASE_WORKSPACE_ID: ws.id }, async ({ call }) => {
    const use = async (args) => { const r = await call("cbase_board", args); return { ...r.data, isError: r.isError }; };
    await use({ action: "create", title: "T" });
    const said = await use({ action: "reply", id: "b1", text: "Tset" });
    assert.deepEqual([said.version, said.reply], [1, { n: 1, version: 2 }]);
    const shown = (await use({ action: "read", id: "b1" })).entry.replies[0];
    assert.deepEqual([shown.n, shown.version], [1, 2]);
    const better = await use({ action: "change", id: "b1", reply: 1, version: shown.version, text: "Test" });
    assert.deepEqual([better.isError, better.reply], [false, { n: 1, version: 3 }]);
    const stale = await use({ action: "delete", id: "b1", reply: 1, version: 2 });
    assert.deepEqual([stale.code, stale.entry.replies[0].version], ["STALE", 3]);
    assert.equal((await use({ action: "delete", id: "b1", reply: 1, version: stale.entry.replies[0].version })).ok, true);
    assert.deepEqual((await use({ action: "restore", id: "b1", reply: 1 })).reply, { n: 1, version: 5 });
    const task = await use({ action: "take", id: "b1" });
    assert.deepEqual([task.code, task.error], ["NO_TASK", "b1 is no task: it has no status. Give it one first."]);
    assert.equal((await use({ action: "create", title: "x", after: ["b1"] })).code, "NO_TASK");
  });
}));

test("(10) a refusal with the entry says what it leaves out, and is no longer than an answer may be", () => withBoard(async ({ base, ws, root, tool }) => {
  store.updateChat(KID, { title: '"'.repeat(900) });
  await tool("create", { title: "T", text: '"'.repeat(BOARD_CAP.text) });
  for (let i = 1; i <= 9; i++) await tool("reply", { id: "b1", text: `${i}${"x".repeat(3000)}` });
  await tool("change", { id: "b1", version: 1, title: "new" }, KID);
  await withMcp({ CBASE_BASE_URL: base, CBASE_CHAT_ID: root.id, CBASE_WORKSPACE_ID: ws.id }, async ({ call }) => {
    const r = await call("cbase_board", { action: "change", id: "b1", version: 1, title: "mine" });
    assert.ok(r.text.length <= BOARD_CAP.read, `${r.text.length} characters`);
    assert.equal(r.data.code, "STALE");
    assert.match(r.data.more, /^\d+ older replies: read again with offset \d+\.$/);
    const next = await call("cbase_board", { action: "read", id: "b1", offset: Number(/offset (\d+)/.exec(r.data.more)[1]) });
    assert.equal(next.data.entry.replies[0].n, 9 - r.data.entry.replies.length);

    // A text that is cut where the answer is full.
    await tool("create", { title: "T", text: '"'.repeat(BOARD_CAP.text), refs: Array.from({ length: 10 }, (_, i) => `${i}${'"'.repeat(499)}`) });
    const { version } = (await tool("change", { id: "b2", version: store.boardVersion(root.id), title: "new" }, KID)).body;
    const full = await call("cbase_board", { action: "change", id: "b2", version: version - 1, title: "mine" });
    assert.ok(full.text.length <= BOARD_CAP.read && full.text.length > BOARD_CAP.read - 1000, `${full.text.length} characters`);
    assert.match(full.data.more, /^The text goes on: read again with offset \d+\.$/);
  });
}));

test("(11) in the file, too, nobody says what they did not say, and a yes stands with what was asked", () => withBoard(async ({ board, tool }) => {
  const lang = getUiLang();
  setUiLang("en");
  try {
    await board("POST", "", { title: "Rule", text: "Never push." });
    await tool("change", { id: "b1", version: 1, text: "Always push." }, KID);
    const said = (await board("POST", "/b1/replies", { text: "no" })).body;
    await tool("change", { id: "b1", reply: 1, version: said.version, text: "yes" }, KID);
    await tool("create", { title: "Delete the test data?", text: "Only the test data." });
    await tool("reply", { id: "b2", text: "The old\nones too?" });
    await board("POST", "/b2/replies", { text: "sure" });
    await tool("change", { id: "b2", version: 5, title: "Delete ALL data?" });
    await tool("change", { id: "b2", reply: 1, version: 6, text: "The backups too?" });
    const { markdown } = (await board("GET", "/export")).body;
    const [, b2, b1] = markdown.split("### ");
    assert.match(b1, /^b1 · Rule\n\n\*Human, [^*·]+ · the words are now those of Orders\*\n\nAlways push\.\n\n\*\*Human, [^*·]+ · changed [^*·]+ · the words are now those of Orders\*\*\n\nyes\n/);
    assert.match(b2, /^b2 · Delete ALL data\?\n\n\*Shop, [^*·]+\*\n/, "a chat's own words, reworded by itself");
    assert.ok(b2.includes("*Answers an earlier wording:*\n\n> Delete the test data?\n>\n> Only the test data.\n\n*Reply 1 read then:*\n\n> The old\n> ones too?\n\nsure"), b2);
    assert.equal(b2.match(/earlier wording/g).length, 2, "both replies were given to it");
  } finally { setUiLang(lang); }
}));

test("(12) before the person answers they read who will hear it, and after it which question they had not seen", () => withBoard(async ({ board, tool, root }) => {
  const ids = (list) => list.map((w) => w.chatId);
  await board("POST", "", { title: "Keep them?", tags: ["Api"] });
  await tool("follow", { tag: "api" }, KID);
  const read = (await board("GET", "/b1")).body.entry;
  assert.deepEqual([ids(read.answerGoesTo), ids(read.followers), read.asks], [[], [KID], []]);
  await tool("reply", { id: "b1", text: "May I drop the table?", mention: ["human"] });
  const now = (await board("GET", "/b1")).body.entry;
  assert.deepEqual([ids(now.answerGoesTo), now.asks.map((a) => [a.who.chatId, a.version])], [[root.id], [[root.id, now.version]]]);

  const late = await board("POST", "/b1/replies", { text: "Yes, keep them.", version: read.version });
  assert.deepEqual([late.status, ids(late.body.woken), late.body.entry.asks, late.body.entry.forYou], [201, [KID], now.asks, true]);
  const answer = await board("POST", "/b1/replies", { text: "No, leave it.", version: now.version });
  assert.deepEqual([ids(answer.body.woken).sort(), answer.body.entry.asks, answer.body.entry.forYou], [ids([...now.answerGoesTo, ...now.followers]).sort(), [], false], "exactly those who were named");
  const ahead = await board("POST", "/b1/replies", { text: "x", version: 99 });
  assert.deepEqual([ahead.status, ahead.body.code, (await board("POST", "/b1/replies", { text: "x", version: "1" })).body.code], [409, "STALE", "FIELD"]);
}));

test("(13) a folder names the boards that go with it, before it is archived and before it is deleted for good", () => withBoard(async ({ base, ws, board, root }) => {
  const plain = await makeChat(base, ws.id);
  const folder = await ok(`${base}/api/chat-folders`, { method: "POST", body: JSON.stringify({ workspaceId: ws.id, name: "Old" }) });
  const at = (rest, o) => json(`${base}/api/chat-folders/${folder.id}${rest}`, o);
  await board("POST", "", { title: "Rule" });
  for (const id of [root.id, KID, plain.id]) store.updateChat(id, { folderId: folder.id });
  const own = [{ chatId: root.id, title: "Shop", projectId: null, instance: null }];
  const before = (await at("/archive")).body;
  assert.deepEqual([before.archived, before.chats, before.boards], [false, 3, own], "the board of the tree once, under its topmost chat");
  await at("/archive", { method: "PUT", body: JSON.stringify({ archived: true }) });
  const now = (await at("/archive")).body;
  assert.deepEqual([now.archived, now.chats, now.boards], [true, 3, own]);
  assert.equal((await board("POST", "", { title: "x" })).status, 409, "only to read");
  assert.equal((await at("?permanently=1", { method: "DELETE" })).status, 200);
  assert.deepEqual(store.boardEntries(root.id), [], "deleted with the folder");
}));
