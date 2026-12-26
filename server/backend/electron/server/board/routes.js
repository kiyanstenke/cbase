// Routes of the board: `boardChatRoutes`, a sub-slice of ../chats/routes.js (the archive lock stands before it). The forms are in ./README.md.
//
//   POST /api/chats/:id/agent-board   the tool cbase_board: the main agent of the chat `:id` acts
//   /api/chats/:id/board/**           web and iOS: the PERSON acts
// Two ways in, and which one it is says who acts; a body never does. So the second one is closed to everything that says it is an agent: the
// fence of a project container and the marks of a run. An agent with a shell outside of a project container still gets there (README.md).
//
// Everything after the body runs in one step: ./change.js reads chat, root and archive anew inside its transaction.

import { NEXT, readBody, send } from "../runtime/http.js";
import * as store from "../store.js";
import { T, inEnglish } from "../i18n.js";
import { canHaveBoard, isAgentChild } from "../chats/genus.js";
import { senderOf } from "../communication/sender.js";
import { HUMAN, STATUSES, actorOf, effective, entryId, entryKey, readFields, tagKey, versionOf } from "./rules.js";
import { boardOf, cut, trashOf, versionsOf, whoOf, writtenOf } from "./wire.js";
import { HINTS, refusal } from "./wording.js";
import { entryView, nameOf, readBoard } from "./view.js";
import { addressOf, agentEntry, agentList } from "./agent-view.js";
import { boardUsed } from "./digest.js";
import { exportBoard } from "./export.js";
import {
  Refused, addReply, boardChange, changeEntry, changeReply, closeQuestions, createEntry, deleteEntry, deleteReply, dropForGood, follow, restoreEntry, restoreReply, restoreWording, takeEntry,
} from "./change.js";

const MARKS = ["ofProfile", "workflowAgent", "outerLoop"];
const isObject = (b) => Boolean(b) && typeof b === "object" && !Array.isArray(b);
const isCount = (n, from = 0) => Number.isInteger(n) && n >= from;
const wrong = (field) => { throw new Refused("FIELD", { field }); };
const known = (body, fields) => { for (const k of Object.keys(body)) if (!fields.includes(k)) wrong(k); };
/** The checked fields of a body (./rules.js readFields) without the ones the caller reads itself. */
function fieldsOf(body, own, options) {
  const { fields, problem } = readFields(Object.fromEntries(Object.entries(body).filter(([k]) => !own.includes(k))), options);
  if (problem) throw new Refused(problem.code, problem);
  return fields;
}
const versionIn = (n) => (isCount(n, 1) ? n : wrong("version"));

const NAME_MAX = 100; // of a name in a sentence
const REFUSAL_MAX = 600; // room for the sentence and the code of a refusal beside the entry
/** A Refused as `{ status, body }`, said to `reader` (HUMAN or a chat id); `more(ctx)` = what goes into the body beside the sentence. */
function refusalFor(reader, chatId, r, more) {
  if (r.code === "NO_CHAT") return { status: 404, body: { error: "chat not found" } };
  if (r.code === "ARCHIVED") return { status: 409, body: { error: T("The chat is archived — read only. Restore it first."), archived: true } };
  const { who, name, ...d } = r.d;
  if (who === undefined && !["STALE", "TAKEN"].includes(r.code)) return refusal(r.code, d);
  const ctx = readBoard(chatId);
  return refusal(r.code, { ...d, by: cut(nameOf(who, ctx, { reader, name }), NAME_MAX) }, more[r.code]?.(ctx, r.d) || {});
}
/** Runs `fn`; a Refused thrown by it becomes the refusal. */
function answering(reader, chatId, more, fn) {
  try { return fn(); } catch (e) {
    if (!(e instanceof Refused)) throw e;
    return refusalFor(reader, chatId, e, more);
  }
}
/** boardChange for the routes: a refusal is thrown on, to be said by `answering`. */
function changed(chatId, actor, compute) {
  const r = boardChange(chatId, actor, compute);
  if (r.refused) throw r.refused;
  return r;
}

// ── The tool ────────────────────────────────────────────────────────────────────────────────────────────────────────────
const ACTIONS = {
  read: ["id", "status", "assignee", "tag", "trash", "offset"],
  create: ["title", "text", "status", "assignee", "after", "refs", "tags", "pinned", "mention"],
  change: ["id", "version", "reply", "title", "text", "status", "assignee", "after", "refs", "tags", "pinned", "mention", "clear"],
  take: ["id"],
  reply: ["id", "text", "refs", "mention"],
  delete: ["id", "version", "reply"],
  restore: ["id", "reply"],
  follow: ["id", "tag", "on"],
};
export const BOARD_ACTIONS = Object.freeze(Object.keys(ACTIONS));
/** What `clear` of a change can name, and the value that empties it. */
const EMPTIED = Object.freeze({ text: "", assignee: "", after: [], refs: [], tags: [], mention: [], pinned: false });
export const CLEARABLE = Object.freeze(Object.keys(EMPTIED));

const isEmpty = (v) => v === null || v === undefined || (typeof v === "string" ? !v.trim() : Array.isArray(v) && !v.length);
/**
 * The fields of a call without its placeholders: weaker models fill in every field they can think of. An empty text or list, and `null`, was
 * not given; under a name that is none of this action, neither was `false` or 0. So nothing is emptied by accident: a change empties what
 * `clear` names. `pinned: false` in a change that has placeholders AND says something else is taken for one of them.
 * → `{ fields, ignored }`: `ignored` = fields of a change that were empty.
 */
function given(action, body) {
  const own = ACTIONS[action];
  const said = Object.entries(body).filter(([k, v]) => !isEmpty(v) && !(k === "reply" && v === 0) && (own.includes(k) || (v !== false && v !== 0)));
  const fields = Object.fromEntries(said);
  if (action !== "change") return { fields, ignored: [] };
  const ignored = Object.keys(body).filter((k) => own.includes(k) && !(k in fields) && k in EMPTIED);
  if (fields.pinned === false && said.length < Object.keys(body).length && said.some(([k]) => !["id", "version", "reply", "pinned"].includes(k))) { delete fields.pinned; ignored.push("pinned"); }
  if ("clear" in fields) {
    if (!Array.isArray(fields.clear)) wrong("clear");
    for (const k of fields.clear) { if (!CLEARABLE.includes(k) || k in fields) wrong("clear"); }
    for (const k of fields.clear) fields[k] = EMPTIED[k];
    delete fields.clear;
  }
  return { fields, ignored: ignored.filter((k) => !(k in fields)) };
}
const NOT_YOURS = "Only the main agent of a coding chat works on its board. Put what belongs there into your report.";

function agentBoard(chat, body) {
  if (!isObject(body)) return { status: 400, body: { error: "The body is not a JSON object" } };
  const marks = Object.fromEntries(MARKS.map((k) => [k, typeof body[k] === "string" ? body[k] : body[k] ? "yes" : ""]));
  const role = senderOf(chat, marks);
  if (role !== "coding") return { status: 403, body: { error: NOT_YOURS, role } };
  const me = chat.id;
  return answering(me, me, {
    STALE: (ctx, d) => agentEntry(store.boardEntry(d.id), ctx, me, 0, REFUSAL_MAX), // with its `more`: what does not fit is said here too
    TAKEN: (ctx, d) => ({ assignee: addressOf(d.who, ctx, me, d.name) }),
  }, () => {
    const { action } = body;
    if (!Object.hasOwn(ACTIONS, action)) wrong("action");
    const { fields: b, ignored } = given(action, Object.fromEntries(Object.entries(body).filter(([k]) => !MARKS.includes(k) && k !== "action")));
    known(b, ACTIONS[action]);
    const id = b.id === undefined ? null : entryId(b.id) ?? wrong("id");
    if (id === null && !["read", "create", "follow"].includes(action)) wrong("id");
    const n = b.reply === undefined ? null : isCount(b.reply, 1) ? b.reply : wrong("reply");
    if (action === "read") return agentRead(chat, id, b);
    if (action === "follow") return agentFollow(chat, id, b);
    if (action === "delete") {
      const version = versionIn(b.version);
      changed(me, me, (board) => (n === null ? deleteEntry(board, id, version) : deleteReply(board, id, n, version)));
      return { status: 200, body: { ok: true, id: entryKey(id), trash: true } };
    }
    const fields = fieldsOf(b, ["id", "version", "reply"], { me, reply: action === "reply" || n !== null });
    if (action === "create" && fields.title === undefined) wrong("title");
    if (action === "reply" && fields.text === undefined) wrong("text");
    if (action === "change" && n !== null) for (const k of Object.keys(b)) if (!["id", "version", "reply", "text", "refs"].includes(k)) wrong(k); // a reply has no more
    const version = action === "change" ? versionIn(b.version) : null;
    const before = ignored.length && n === null ? store.boardEntry(id) : null;
    const r = changed(me, me, {
      create: (board) => createEntry(board, fields),
      change: (board) => (n === null ? changeEntry(board, id, fields, version) : changeReply(board, id, n, fields, version)),
      take: (board) => takeEntry(board, id),
      reply: (board) => addReply(board, id, fields),
      restore: (board) => (n === null ? restoreEntry(board, id) : restoreReply(board, id, n)),
    }[action]);
    return { status: 200, body: agentWritten(chat, id ?? r.result.id, r, { given: fields.assignee, took: action === "take", kept: before ? ignored.filter((k) => (k === "mention" ? store.boardAsksOf(me).some((a) => a.entryId === id) : k === "pinned" ? before.pinned : !isEmpty(before[k]))) : [], reply: action === "reply" || n !== null ? r.result : null }) };
  });
}

/** What an agent is told after it wrote: how the entry stands now, who hears of it and when, and what it might not expect. */
function agentWritten(chat, id, r, { given, took, kept, reply }) {
  const me = chat.id;
  const ctx = readBoard(me);
  const all = new Map(ctx.entries.map((x) => [x.id, x]));
  const e = all.get(id);
  const stands = (x) => effective(x, ctx.members, all);
  const { assignee, waitsFor } = stands(e);
  const to = (target) => addressOf(target, ctx, me);
  const idle = waitsFor.filter((w) => { const s = stands(all.get(w)); return !s.assignee || s.takeable; });
  const other = given && given !== me && given !== HUMAN; // what the person does with a task of theirs comes back by itself
  const target = other ? store.getChat(given) : null;
  const reports = target && isAgentChild(target) && target.parentChatId === me && store.familyOf(given).wakeMode !== "never"; // such a child reports to this chat
  const mine = r.freed.filter((f) => all.get(f).assignee === me);
  const hint = [
    mine.length ? HINTS.freed(mine) : "",
    waitsFor.length && (given || took) ? HINTS.waits(waitsFor, idle) : "",
    other && !store.boardFollowers(ctx.rootId, id, e.tags.map(tagKey)).includes(me) ? (reports ? HINTS.toChild(id) : HINTS.assigned(id)) : "",
    r.reported ? HINTS.ownStatus() : "",
    kept.length ? HINTS.kept(kept) : "",
  ].filter(Boolean).join(" ");
  return {
    ok: true, id: entryKey(id), version: versionOf(e), ...(reply ? { reply: { n: reply.n, version: reply.version } } : {}), status: e.status, assignee: to(assignee), ...(waitsFor.length ? { waitsFor: waitsFor.map(entryKey) } : {}),
    ...(r.freed.length ? { freed: r.freed.map(entryKey) } : {}),
    wakes: [
      ...r.wakes.map((w) => ({ to: to(w.target), reason: w.reason, when: w.held ? "turn_end" : "now" })),
      ...r.later.map((w) => ({ to: to(w.target), reason: "assigned", when: "when_free" })),
    ],
    ...(r.unchanged ? { unchanged: true } : {}), ...(hint ? { hint } : {}),
  };
}

function agentRead(chat, id, b) {
  if (!canHaveBoard(chat.id)) throw new Refused("NO_BOARD");
  const offset = b.offset === undefined ? 0 : isCount(b.offset) ? b.offset : wrong("offset");
  const trash = b.trash === undefined ? false : typeof b.trash === "boolean" ? b.trash : wrong("trash");
  if (id !== null) {
    for (const k of ["status", "assignee", "tag"]) if (b[k] !== undefined) wrong(k);
    const ctx = readBoard(chat.id);
    const e = ctx.entries.find((x) => x.id === id);
    if (!e || (e.deletedAt && !trash)) throw new Refused("UNKNOWN_ENTRY", { id });
    return { status: 200, body: agentEntry(e, ctx, chat.id, offset) };
  }
  const status = b.status === undefined || STATUSES.includes(b.status) ? b.status : wrong("status");
  const assignee = b.assignee === undefined ? undefined : actorOf(b.assignee, chat.id);
  if (b.assignee !== undefined && assignee === undefined) wrong("assignee");
  const tag = b.tag === undefined ? undefined : tagIn(b.tag);
  return { status: 200, body: agentList(readBoard(chat.id, { states: true }), chat.id, { status, assignee, tag, trash, offset }) };
}
const tagIn = (tag) => fieldsOf({ tags: [tag] }, []).tags[0];

function agentFollow(chat, id, b) {
  if ((id === null) === (b.tag === undefined)) wrong(id === null ? "id" : "tag"); // exactly one of the two
  if (b.on !== undefined && typeof b.on !== "boolean") wrong("on");
  const tag = id === null ? tagIn(b.tag) : null;
  const { result } = changed(chat.id, chat.id, (board) => follow(board, { id, tag, on: b.on !== false }));
  return { status: 200, body: { ok: true, follows: result.map((f) => (f.entryId ? { id: entryKey(f.entryId) } : { tag: f.tag })), ...(b.on === false ? {} : { hint: HINTS.follow() }) } };
}

// ── The person ──────────────────────────────────────────────────────────────────────────────────────────────────────────
const FIELDS = ["title", "text", "status", "assignee", "after", "refs", "tags", "pinned", "mentions"];

function personReads(chat, what) {
  if (!canHaveBoard(chat.id)) throw new Refused("NO_BOARD");
  if (what.path === "") {
    const ctx = readBoard(chat.id, { states: true });
    return { status: 200, body: boardOf(ctx, !chat.archivedAt && !ctx.members.get(ctx.rootId).archived) };
  }
  const ctx = readBoard(chat.id);
  if (what.path === "/trash") return { status: 200, body: trashOf(ctx) };
  if (what.path === "/export") return { status: 200, body: exportBoard(ctx) };
  const e = ctx.entries.find((x) => x.id === what.entry);
  if (!e) throw new Refused("UNKNOWN_ENTRY", { id: what.entry });
  return { status: 200, body: what.path === "/:e" ? { entry: entryView(e, ctx) } : versionsOf(store.boardLog(e.id), ctx) };
}

/** The writing routes: `<method> <path>` → `(input, what)` → `{ compute, status?, answer? }`. `input`: the checked body. */
const WRITES = {
  "POST ": (b) => {
    known(b, FIELDS);
    const fields = fieldsOf(b, []);
    if (fields.title === undefined) wrong("title");
    return { status: 201, compute: (board) => createEntry(board, fields), woken: true };
  },
  "PATCH /:e": (b, { entry }) => {
    const version = versionIn(b.version);
    if (b.answered !== undefined) {
      known(b, ["version", "answered"]);
      if (b.answered !== true) wrong("answered");
      return { compute: (board) => closeQuestions(board, entry, version), woken: true };
    }
    known(b, [...FIELDS, "version", "ownWords"]);
    if (b.ownWords !== undefined && typeof b.ownWords !== "boolean") wrong("ownWords");
    const fields = fieldsOf(b, ["version", "ownWords"]);
    return { compute: (board) => changeEntry(board, entry, { ...fields, ownWords: b.ownWords === true }, version), woken: true };
  },
  "DELETE /:e": (b, { entry, query }) => {
    if (query.has("final")) {
      if (query.get("final") !== "1") wrong("final");
      return { compute: (board) => dropForGood(board, entry), gone: true };
    }
    const version = versionIn(Number(query.get("version") || undefined));
    return { compute: (board) => deleteEntry(board, entry, version), gone: true };
  },
  "DELETE /trash": () => ({ compute: (board) => dropForGood(board), gone: true }),
  "POST /:e/restore": (b, { entry }) => { known(b, []); return { compute: (board) => restoreEntry(board, entry) }; },
  "POST /:e/versions/:n/restore": (b, { entry, n }) => {
    known(b, ["version"]);
    const version = versionIn(b.version);
    return { compute: (board) => restoreWording(board, entry, n, version) };
  },
  "POST /:e/replies": (b, { entry }) => {
    known(b, ["version", "text", "refs", "mentions"]);
    const version = b.version === undefined ? null : versionIn(b.version);
    const fields = fieldsOf(b, ["version"], { reply: true });
    if (fields.text === undefined) wrong("text");
    return { status: 201, compute: (board) => addReply(board, entry, fields, { version }), woken: true };
  },
  "PATCH /:e/replies/:n": (b, { entry, n }) => {
    known(b, ["version", "text", "refs"]);
    const version = versionIn(b.version);
    const fields = fieldsOf(b, ["version"], { reply: true });
    return { compute: (board) => changeReply(board, entry, n, fields, version) };
  },
  "DELETE /:e/replies/:n": (b, { entry, n, query }) => {
    const version = versionIn(Number(query.get("version") || undefined));
    return { compute: (board) => deleteReply(board, entry, n, version) };
  },
  "POST /:e/replies/:n/restore": (b, { entry, n }) => {
    known(b, ["toVersion"]);
    const to = b.toVersion === undefined ? null : isCount(b.toVersion, 1) ? b.toVersion : wrong("toVersion");
    return { compute: (board) => restoreReply(board, entry, n, to) };
  },
};
const READS = ["", "/trash", "/export", "/:e", "/:e/versions"];

function personWrites(chatId, write, body, what) {
  if (!isObject(body)) return { status: 400, body: { error: T("The body is not a JSON object") } };
  const { compute, status = 200, woken = false, gone = false } = write(body, what);
  const r = changed(chatId, HUMAN, compute);
  const ctx = readBoard(chatId);
  if (gone) return { status, body: { ok: true, version: ctx.version } };
  const e = ctx.entries.find((x) => x.id === (what.entry ?? r.result.id));
  const entry = entryView(e, ctx);
  return { status, body: woken ? writtenOf(entry, ctx.version, [...new Set(r.wakes.map((w) => w.target))], ctx) : { entry, version: ctx.version } };
}

/** "/b3/replies/2" → `{ path: "/:e/replies/:n", entry: 3, n: 2 }`. */
function placeIn(rest) {
  const m = /^\/(b[1-9]\d{0,14})(?:(\/replies|\/versions)(?:\/([1-9]\d{0,14}))?)?(\/restore)?$/.exec(rest);
  if (!m) return { path: rest };
  return { path: `/:e${m[2] || ""}${m[3] ? "/:n" : ""}${m[4] || ""}`, entry: entryId(m[1]), n: m[3] ? Number(m[3]) : null };
}

export async function boardChatRoutes(ctx) {
  const { req, res, url, m, id, sub } = ctx;
  if (sub === "/agent-board" && m === "POST") {
    const b = await readBody(req);
    const now = store.getChat(id);
    if (!now) return send(res, 404, { error: "chat not found" });
    const r = inEnglish(() => agentBoard(now, b));
    if (r.status === 200) boardUsed(id);
    return send(res, r.status, r.body);
  }
  if (sub === "/board" || sub.startsWith("/board/")) {
    const what = { ...placeIn(sub.slice("/board".length)), query: url.searchParams };
    const write = WRITES[`${m} ${what.path}`];
    if (write || (m === "GET" && READS.includes(what.path))) return forThePerson(ctx, what, write);
  }
  return NEXT;
}

async function forThePerson({ req, res, url, m, id, chat, fence }, what, write) {
  const isAgent = (from) => MARKS.some((k) => (from instanceof URLSearchParams ? from.has(k) : isObject(from) && Object.hasOwn(from, k)));
  const b = write && m !== "DELETE" ? await readBody(req) : {};
  if (fence || isAgent(url.searchParams) || isAgent(b)) return send(res, 403, { error: "Here the person writes. An agent uses the tool cbase_board." });
  const now = write ? store.getChat(id) : chat;
  if (!now) return send(res, 404, { error: "chat not found" });
  const r = answering(HUMAN, id, {
    STALE: (board, d) => ({ entry: entryView(store.boardEntry(d.id), board) }),
    TAKEN: (board, d) => ({ assignee: whoOf(d.who, board.members, d.name) }),
  }, () => (write ? personWrites(id, write, b, what) : personReads(now, what)));
  return send(res, r.status, r.body);
}
