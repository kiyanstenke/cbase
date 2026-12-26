// Writes the JSON files beside it (README.md): boards made up in a real store, in the forms of electron/server/board/wire.js.
// `content()` is what the guard compares the files with. It opens a store of its own in a throwaway folder.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { boardMessage } from "../../../electron/server/board/board-message.js";
import { HUMAN, SYSTEM, boardTooFull, restored } from "../../../electron/server/board/rules.js";
import { entryView } from "../../../electron/server/board/view.js";
import { boardEvent, boardOf, trashOf, versionsOf, whoOf, writtenOf } from "../../../electron/server/board/wire.js";
import { CODES, refusal } from "../../../electron/server/board/wording.js";
import { SILENT, messageOf } from "../../../electron/server/chats/report-message.js";
import { T, getUiLang, setUiLang } from "../../../electron/server/i18n.js";
import * as store from "../../../electron/server/store.js";

const ROOT = "chat-root", API = "chat-api", WEB = "chat-web", OLD = "chat-old", GONE = "chat-gone";
const TITLES = { [ROOT]: "Shop relaunch", [API]: "Orders API", [WEB]: "Web pages", [OLD]: "First draft", [GONE]: "Old checkout" };
const members = new Map([
  [ROOT, "", "running", false], [API, "Owns the backend", "running", false], [WEB, "", "idle", false], [OLD, "", "idle", true],
].map(([id, role, state, archived]) => [id, { id, title: TITLES[id], role, state, archived }]));

/** The board, written step by step: one minute lies between two changes. */
function play() {
  let at = 1_800_000_000_000;
  const stamp = (by) => ({ version: store.nextBoardVersion(ROOT), by, name: TITLES[by] || "", at: (at += 60_000) });
  const log = (entry, s, kind, more = {}) => store.addBoardLog({ rootId: ROOT, entryId: entry.id, version: s.version, kind, actor: s.by, actorName: s.name, at: s.at, ...more });
  const create = (by, values) => {
    const s = stamp(by);
    const e = store.addBoardEntry({ rootId: ROOT, ...(values.refs ? { refsBy: by } : {}), ...(values.assignee ? { assignedBy: by } : {}), ...(values.pinned ? { pinnedBy: by } : {}), ...values }, s);
    log(e, s, "create", { title: e.title, text: e.text, wordsBy: e.wordsBy });
    return e;
  };
  const change = (by, e, patch, kind, more = {}) => { const s = stamp(by); const now = store.changeBoardEntry(e.id, patch, s); log(e, s, kind, more); return now; };
  const reply = (by, e, values, kind = "reply") => {
    const s = stamp(by);
    const r = store.addBoardReply(store.boardEntry(e.id), values, s);
    log(e, s, kind, { replyN: r.n, text: r.text, wordsBy: r.wordsBy });
    for (const m of values.mentions || []) if (m === HUMAN) store.addBoardAsk(e, by, s);
    if (by === HUMAN) store.dropBoardAsks(e.id);
    return r;
  };

  create(HUMAN, { title: "How we work here", text: "Every change comes with a test.\n\n- Write decisions down **here**, not in a chat.\n- Ask me before anything is deleted.", tags: ["rules"], pinned: true });
  const decision = create(ROOT, { title: "Orders are paged by date", text: "50 per page, the newest first.", tags: ["API"] });
  change(HUMAN, decision, { pinned: true, pinnedBy: HUMAN }, "pin");
  const endpoint = create(ROOT, { title: "Build the endpoint for orders", text: "`GET /orders`, paged as in b2.", status: "open", assignee: API, refs: ["docs/orders.md", "https://example.com/spec", "b2"], tags: ["api", "backend"] });
  change(API, endpoint, { status: "in_progress" }, "status", { detail: { from: "open", to: "in_progress" } });
  reply(API, endpoint, { text: "The table has no index on the date.", state: "blocked", refs: ["db/orders.sql"] }, "report");
  reply(ROOT, endpoint, { text: "Add one, the migration is yours too.", mentions: [API] });
  create(ROOT, { title: "Show the orders", text: "", status: "open", assignee: WEB, after: [endpoint.id], tags: ["web"] });
  const question = create(API, { title: "Keep orders of deleted customers?", text: "Should they stay in the list?" });
  reply(API, question, { text: "I would keep them without a name.", mentions: [HUMAN] });
  reply(HUMAN, question, { text: "Yes, keep them.\nBut show no address." });
  change(API, question, { text: "Should they stay in the list, and in the export?" }, "text", { title: question.title, text: "Should they stay in the list, and in the export?", wordsBy: API });
  { // The chat rewords what the person has answered.
    const s = stamp(API);
    const r = store.changeBoardReply(question.id, 1, { text: "I would keep them with name and address.", wordsBy: API }, s);
    log(question, s, "reply_text", { replyN: r.n, text: r.text, wordsBy: r.wordsBy });
  }
  const slip = reply(WEB, question, { text: "Wrong entry." });
  { const s = stamp(WEB); store.changeBoardReply(question.id, slip.n, { deletedAt: s.at, deletedBy: WEB }, s); log(question, s, "delete", { detail: { reply: slip.n } }); }
  const forPerson = create(WEB, { title: "Send the logo as a vector file", text: "The one we have is too small.", status: "open", assignee: HUMAN });
  reply(OLD, forPerson, { text: "Is there a dark version too?", mentions: [HUMAN] });
  create(GONE, { title: "Remove the old checkout", text: "Nobody links to it any more.", status: "done" });
  create(ROOT, { title: "Write the guide", text: "", status: "open", assignee: OLD });
  const left = create(ROOT, { title: "Measure the start page", text: "", status: "in_progress", assignee: GONE });
  change(SYSTEM, left, { assignee: null, status: "open" }, "freed", { detail: { from: GONE, to: null } });
  const thrown = create(API, { title: "Try another database", text: "Only an idea.", tags: ["idea"] });
  { const s = stamp(HUMAN); store.changeBoardEntry(thrown.id, { deletedAt: s.at, deletedBy: HUMAN }, s); log(thrown, s, "delete"); }
  const back = create(HUMAN, { title: "Colours", text: "The blue of the logo." });
  { const s = stamp(HUMAN); store.changeBoardEntry(back.id, { deletedAt: s.at, deletedBy: HUMAN }, s); log(back, s, "delete"); }
  change(ROOT, back, restored(store.boardEntry(back.id), ROOT), "restore");
  for (const [who, what] of [[WEB, { entryId: question.id }], [OLD, { entryId: question.id }], [API, { tag: "rules" }]]) store.setBoardFollow(ROOT, who, what);
}
const read = () => ({ rootId: ROOT, version: store.boardVersion(ROOT), entries: store.boardEntries(ROOT), members, asks: store.boardAsks(ROOT), replyCounts: store.boardReplyCounts(ROOT) });

function messages() {
  const who = (actor) => whoOf(actor, members);
  const part = (reason, id, title, by, text, more = {}) => ({ kind: "board", reason, entryId: id, title, titleBy: who(ROOT), actor: who(by), text, textBy: who(by), ...more });
  const report = { chatId: API, title: TITLES[API], state: "done", text: "The endpoint is there.", refs: ["board:b3", "src/orders.js"] };
  return [
    ["assigned by a chat", [part("assigned", 3, "Build the endpoint for orders", ROOT, "GET /orders, paged as in b2.")]],
    ["mentioned by a chat", [part("mentioned", 3, "Build the endpoint for orders", WEB, "Which name has the field?\nI need it today.")]],
    ["a task became free", [part("free", 4, "Show the orders", API, "", { textBy: who(ROOT) })]],
    ["followed, three changes", [part("followed", 2, "Orders are paged by date", WEB, "100 per page.", { changes: 3 })]],
    ["followed, changes of several", [part("followed", 2, "Orders are paged by date", WEB, "100 per page.", { changes: 4, others: true })]],
    ["set free by the server", [part("free", 9, "Measure the start page", SYSTEM, "", { textBy: who(ROOT) })]],
    ["an answer of the person", [part("answer", 5, "Keep orders of deleted customers?", HUMAN, "Yes, keep them.\nBut show no address.", { titleBy: who(API) })]],
    ["an answer to one of two who asked, and to one in the archive", [part("answer", 6, "Send the logo as a vector file", HUMAN, "Yes.", { titleBy: who(WEB), asked: { own: ["Is there a dark version, too?"], instead: [{ name: TITLES[OLD], texts: ["May I use the old one?", "And the font?"] }], others: [TITLES[API]] } })]],
    ["assigned by the person, the text is a chat's", [part("assigned", 8, "Write the guide", HUMAN, "Two pages are enough.", { textBy: who(ROOT) })]],
    ["mentioned by the person", [part("mentioned", 1, "How we work here", HUMAN, "Please read this again.", { titleBy: who(HUMAN) })]],
    ["a report and the board together", [report, part("free", 4, "Show the orders", API, "", { textBy: who(ROOT) }), part("assigned", 9, "Measure the start page", WEB, "The load time.")]],
  ].map(([name, parts]) => ({ name, parts, text: boardMessage(parts).display }));
}

/** Reports of one child that speak of the board: on two entries in one turn, and one that stopped with a task unfinished. */
function reports() {
  const report = (state, text, refs) => ({ chatId: API, title: TITLES[API], state, text, refs });
  return [
    ["blocked on one entry, done with another", [report("done", "The endpoint is there.", ["board:b3", "src/orders.js"]), report("blocked", "The key is missing.", ["board:b4"])]],
    ["stopped with tasks unfinished", [report(SILENT, [T("It has stopped working."), T`Unfinished on the board: ${"b3, b4"}.`, T("It gave no final answer.")].join("\n"), [])]],
  ].map(([name, parts]) => ({ name, parts, text: messageOf(parts) }));
}

/** File name → content. */
export function content() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-board-wire-"));
  const lang = getUiLang();
  setUiLang("en");
  try {
    store.initStore(dir);
    play();
    const ctx = read();
    if (boardTooFull(ctx.entries)) throw new Error("this board could not exist");
    const entry = (id) => entryView(store.boardEntry(id), ctx);
    const refuse = (code) => refusal(code, { ...{ FIELD: { field: "status" }, LIMIT: { field: "title" }, UNKNOWN_CHAT: { id: GONE }, ARCHIVED_TARGET: { by: TITLES[OLD] } }[code] || { id: 3, by: TITLES[API] } },
      { ...(code === "STALE" ? { entry: entry(3) } : code === "TAKEN" ? { assignee: whoOf(API, members) } : {}) });
    const none = { rootId: "chat-alone", version: 0, entries: [], asks: [], replyCounts: new Map(), members: new Map([["chat-alone", { id: "chat-alone", title: "New chat", role: "", state: "idle", archived: false }]]) };
    return JSON.parse(JSON.stringify({
      "board.json": { board: boardOf(ctx, true), archived: boardOf(ctx, false), none: boardOf(none, true), event: boardEvent(ctx) },
      "entries.json": Object.fromEntries(ctx.entries.map((e) => [`b${e.id}`, { entry: entry(e.id) }])),
      "versions.json": Object.fromEntries([3, 5, 9].map((id) => [`b${id}`, versionsOf(store.boardLog(id), ctx)])),
      "trash.json": trashOf(ctx),
      "answers.json": { written: writtenOf(entry(3), ctx.version, [API], ctx), refusals: CODES.map((code) => refuse(code)) },
      "messages.json": messages(),
      "reports.json": reports(),
    }));
  } finally {
    setUiLang(lang);
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const [name, data] of Object.entries(content())) fs.writeFileSync(new URL(name, import.meta.url), `${JSON.stringify(data, null, 1)}\n`);
}
