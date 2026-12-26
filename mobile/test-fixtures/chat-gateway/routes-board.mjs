// The board of a tree of chats: the routes `/api/chats/:id/board…` of server/backend/electron/server/board/README.md, kept in memory. The rules,
// the forms and the refusals are the server's own files (board/rules.js, wire.js, wording.js); played here is only the writing.
//
//   POST /fixture/board { seed: true }       a tree of the main chat (the root) and the two extra chats, with a board of nine entries, b1 to b9
//   POST /fixture/board { language: "en" }   the language of the refusals (without it the server's own default)
//   POST /fixture/board { missing: true }    an older server: every route of the board is a 404
//   POST /fixture/board { lose: true }       the next change is made, but its answer is a gateway's error page
//   POST /fixture/board { as: "<chat id>", do: "change" | "reply" | "create" | "delete" | "reword", id?, …fields }   a chat of the tree does it; `reword`: reply `n` to `text`, without one it is deleted
//   POST /fixture/board { as: "<chat id>", do: "follow", id? | tag? }   a chat hears of every change of that entry, or of all with that tag
//   POST /fixture/board { namesakes: true }  the two extra chats are called the same; one has a role
//   POST /fixture/board { root: "<chat id>" }   the tree has another root by now, with a board of its own: one entry, b1
//   GET  /fixture/board                      { version, sent: [{ method, path, body }] }: what the app has written, oldest first
// Without a seed every chat stands alone with an empty board. `reset-run` takes everything back (`resetBoard`).
import { afterProblem, boardTooFull, BOARD_CAP, entryId, HUMAN, isStale, answerTargets, effective, readFields, restored, tagKey, wordsByAfter } from "../../../server/backend/electron/server/board/rules.js";
import { boardEvent, boardOf, entryOf, trashOf, versionsOf, whoOf, writtenOf } from "../../../server/backend/electron/server/board/wire.js";
import { setUiLang } from "../../../server/backend/electron/server/i18n.js";
import { refusal } from "../../../server/backend/electron/server/board/wording.js";
import { S, json, body, chatId, extraChats, globalEvent, NEXT } from "./state.mjs";

const [NOTES, PAYMENT] = extraChats.map((c) => c.id);
const FIELDS = ["title", "text", "status", "assignee", "after", "refs", "tags", "pinned", "mentions"];

let B = empty();
/** Which chats carry `board` (`withArchive` in state.mjs). */
function toldLists() {
  const has = B.entries.some((e) => !e.deletedAt), had = S.boards.size > 0;
  S.boards = new Set(has ? members().keys() : []);
  return has !== had;
}
function empty() {
  return { seeded: false, missing: false, lose: false, root: chatId, version: 0, nextId: 1, entries: [], replies: [], asks: [], follows: [], log: [], sent: [], namesakes: false, at: Date.now() - 3_600_000 };
}
export function resetBoard() {
  B = empty();
  toldLists();
}

class Refused extends Error {
  constructor(...args) { super(args[0]); Object.assign(this, refusal(...args)); }
}

// ── What is read ──
const titleOf = (id) => (B.namesakes && id !== chatId ? "Shop" : [S.chat, ...extraChats].find((c) => c.id === id)?.title || "");
const memberOf = (id) => ({ id, title: titleOf(id), role: B.namesakes && id === NOTES ? "Checks the design" : "", state: id === chatId && S.running ? "running" : "idle", archived: S.archive.chats.has(id) });
const members = () => new Map([B.root, ...(B.seeded ? [chatId, NOTES, PAYMENT] : [])].map((id) => [id, memberOf(id)]));
const live = (r) => ({ ...r, get humanWords() { return r.wordsBy === HUMAN; } });
const repliesOf = (id) => B.replies.filter((r) => r.entryId === id);
function read() {
  const counts = new Map();
  for (const r of B.replies) if (!r.deletedAt) counts.set(r.entryId, { count: (counts.get(r.entryId)?.count || 0) + 1, lastAt: r.at });
  return { rootId: B.root, version: B.version, entries: B.entries.map(live), members: members(), asks: B.asks, replyCounts: counts };
}
const askersOf = (e, upTo = Infinity) => B.asks.filter((a) => a.entryId === e.id && a.version <= upTo).map((a) => a.chatId);
const followersOf = (e) => [...members().values()].filter((m) => !m.archived && B.follows.some((f) => f.chatId === m.id && (f.entryId === e.id || e.tags.some((t) => tagKey(t) === f.tag)))).map((m) => m.id);
/** The replies above one of the person's that a chat has reworded or deleted since, as they read then (board/view.js `repliesThen`). */
function repliesThen(e) {
  const all = repliesOf(e.id), log = B.log.filter((l) => l.entryId === e.id && l.replyN !== null && l.text !== null);
  return new Map(all.filter((r) => r.author === HUMAN).map((a) => {
    const said = log.findIndex((l) => l.replyN === a.n);
    return [a.n, all.filter((r) => r.n < a.n && r.deletedBy !== HUMAN).map((r) => ({ n: r.n, now: r.deletedAt ? null : r.text, text: log.slice(0, said).findLast((l) => l.replyN === r.n)?.text }))
      .filter((r) => r.text !== undefined && r.text !== r.now).reverse().map(({ n, text }) => ({ n, text }))];
  }));
}
const full = (e, ctx = read()) => entryOf(live(e), repliesOf(e.id).map(live), (v) => B.log.find((l) => l.entryId === e.id && l.replyN === null && l.text !== null && l.version === v) || null, ctx,
  { then: repliesThen(e), followers: followersOf(e) });

function find(key, inTrash = false) {
  const id = entryId(key), e = B.entries.find((x) => x.id === id);
  if (!e || (e.deletedAt && !inTrash)) throw new Refused("UNKNOWN_ENTRY", { id: id ?? key });
  return e;
}
const findReply = (e, n) => { const r = B.replies.find((x) => x.entryId === e.id && x.n === Number(n)); if (!r) throw new Refused("UNKNOWN_ENTRY", { id: e.id }); return r; };

// ── What is written ──
const stamp = (by) => { B.version += 1; B.at += 60_000; return { version: B.version, by, name: by === HUMAN ? "" : titleOf(by), at: B.at }; };
const log = (e, s, kind, more = {}) => B.log.push({ entryId: e.id, version: s.version, kind, actor: s.by, actorName: s.name, at: s.at, title: null, text: null, replyN: null, wordsBy: null, humanWords: more.wordsBy === HUMAN, detail: {}, ...more });

/** The fields of a body, as the server reads them. */
function fieldsOf(input, own = [], reply = false) {
  for (const key of Object.keys(input)) if (![...FIELDS, "version", ...own].includes(key)) throw new Refused("FIELD", { field: key });
  const { fields, problem } = readFields(input, { reply });
  if (problem) throw new Refused(problem.code, problem);
  const all = members();
  for (const who of [fields.assignee, ...(fields.mentions || [])]) {
    if (!who || who === HUMAN) continue;
    if (!all.has(who)) throw new Refused("UNKNOWN_CHAT", { id: who });
    if (all.get(who).archived) throw new Refused("ARCHIVED_TARGET", { by: all.get(who).title });
  }
  return fields;
}
/** A chat asks the person: again counts from now. */
function ask(e, s) {
  e.askVersion = s.version;
  B.asks = [...B.asks.filter((a) => a.entryId !== e.id || a.chatId !== s.by), { entryId: e.id, chatId: s.by, version: s.version }];
}
/** The person ends the questions at `e`: only those they have seen. */
function sawAsks(by, e, version) {
  const unseen = by === HUMAN ? B.asks.findLast((a) => a.entryId === e.id && a.version > version) : null;
  if (unseen) throw stale(e, titleOf(unseen.chatId));
}
/** Everything of an entry that is no wording, with what follows from it. → who is woken by it */
function put(e, fields, s) {
  const before = { status: e.status, assignee: e.assignee }, woken = new Set();
  if (fields.after) { const no = afterProblem(e.id, fields.after, B.entries); if (no) throw new Refused(no.code, no); e.after = fields.after; }
  for (const key of ["refs", "tags", "pinned", "status"]) if (key in fields) e[key] = fields[key];
  if (fields.refs) e.refsBy = s.by;
  if ("pinned" in fields) e.pinnedBy = fields.pinned ? s.by : null;
  if ("assignee" in fields) {
    Object.assign(e, { assignee: fields.assignee, assignedBy: fields.assignee ? s.by : null });
    if (!("status" in fields)) { if (fields.assignee) e.status ??= "open"; else if (e.status === "in_progress") e.status = "open"; }
  }
  const byId = new Map(B.entries.map((x) => [x.id, x])), waits = (x) => effective(x, members(), byId).waitsFor.length > 0;
  if (e.assignee !== before.assignee && e.assignee && !waits(e)) woken.add(e.assignee);
  if (e.status === "done" && before.status !== "done") for (const x of B.entries) if (x.after.includes(e.id) && x.assignee && x.status !== "done" && !x.deletedAt && !waits(x)) woken.add(x.assignee);
  for (const m of fields.mentions || []) { woken.add(m); if (m === HUMAN && s.by !== HUMAN) ask(e, s); }
  return heard(e, woken, s.by);
}
/** Who hears of a change: whom it wakes, and who follows the entry; not who made it. */
function heard(e, woken, by) {
  for (const f of followersOf(e)) woken.add(f);
  woken.delete(by);
  woken.delete(HUMAN);
  return woken;
}
/** All or nothing: a refusal in the middle leaves no half of a change behind. */
function change(work) {
  const before = structuredClone(B);
  try { return work(); } catch (e) { B = before; throw e; }
}
// Like the server (board/change.js): the lists hear of it only when the first entry comes or the last one goes.
const tell = () => {
  globalEvent(boardEvent(read()));
  if (toldLists()) globalEvent({ type: "chat_meta", chatId: B.root });
};
const written = (e, woken = []) => { const ctx = read(); tell(); return writtenOf(full(e, ctx), ctx.version, [...woken], ctx); };

function create(by, input) {
  const fields = fieldsOf(input);
  if (!fields.title) throw new Refused("FIELD", { field: "title" });
  const s = stamp(by);
  const e = { id: B.nextId++, rootId: B.root, title: fields.title, text: fields.text || "", wordsBy: by, status: null, after: [], refs: [], refsBy: null, tags: [], pinned: false, pinnedBy: null, assignee: null, assignedBy: null,
    author: by, authorName: s.name, changedBy: by, changedName: s.name, restoredBy: null, textVersion: s.version, metaVersion: s.version, createdAt: s.at, changedAt: s.at, deletedAt: null, deletedBy: null };
  B.entries.push(e);
  const woken = put(e, fields, s);
  const no = boardTooFull(B.entries);
  if (no) throw new Refused(no.code, no);
  log(e, s, "create", { title: e.title, text: e.text, wordsBy: by });
  return written(e, woken);
}
const needsVersion = (input) => { const v = Number(input.version); if (!Number.isInteger(v)) throw new Refused("FIELD", { field: "version" }); return v; };
const stale = (e, by = e.changedBy === HUMAN ? "you" : e.changedName) => new Refused("STALE", { by }, { entry: full(e) });

function patch(by, e, input) {
  const version = needsVersion(input), fields = fieldsOf(input, ["ownWords", "answered"]);
  const keys = Object.keys(input).filter((k) => !["version", "mentions", "answered"].includes(k));
  if (version > B.version || (keys.length && isStale(live(e), version, keys))) throw stale(e);
  if (input.answered === true || fields.status === "done") sawAsks(by, e, version);
  if (input.answered === true) { B.asks = B.asks.filter((a) => a.entryId !== e.id); return written(e); }
  const wording = ["title", "text"].some((k) => k in fields && fields[k] !== e[k]) || (input.ownWords === true && e.wordsBy !== HUMAN);
  const before = { status: e.status, assignee: e.assignee, pinned: e.pinned }, s = stamp(by);
  const woken = put(e, fields, s);
  if (wording) Object.assign(e, { title: fields.title ?? e.title, text: fields.text ?? e.text, wordsBy: wordsByAfter(e, by, input.ownWords), textVersion: s.version });
  if (keys.some((k) => !["title", "text", "ownWords"].includes(k))) e.metaVersion = s.version;
  Object.assign(e, { changedBy: by, changedName: s.name, changedAt: s.at });
  const no = boardTooFull(B.entries);
  if (no) throw new Refused(no.code, no);
  if (e.status === "done" && by === HUMAN) B.asks = B.asks.filter((a) => a.entryId !== e.id);
  if (wording) log(e, s, "text", { title: e.title, text: e.text, wordsBy: e.wordsBy });
  if (e.status !== before.status) log(e, s, "status", { detail: { from: before.status, to: e.status } });
  if (e.assignee !== before.assignee) log(e, s, "assign", { detail: { from: before.assignee, to: e.assignee } });
  if (e.pinned !== before.pinned) log(e, s, e.pinned ? "pin" : "unpin");
  const links = ["after", "refs", "tags"].filter((k) => k in fields);
  if (links.length) log(e, s, "links", { detail: { fields: links } });
  return written(e, woken);
}
function reply(by, e, input) {
  const { state = null, version = B.version, ...given } = input, fields = fieldsOf(given, [], true);
  if (version > B.version) throw stale(e);
  if (!fields.text) throw new Refused("FIELD", { field: "text" });
  if (repliesOf(e.id).length >= BOARD_CAP.replies) throw new Refused("LIMIT", { field: "replies" });
  const s = stamp(by), n = repliesOf(e.id).length + 1;
  const woken = new Set(fields.mentions || []);
  if (by === HUMAN) { for (const to of answerTargets(live(e), askersOf(e, version), read()).to) woken.add(to); B.asks = B.asks.filter((a) => a.entryId !== e.id || a.version > version); }
  else if (woken.has(HUMAN)) ask(e, s);
  B.replies.push({ entryId: e.id, n, toVersion: e.textVersion, author: by, authorName: s.name, wordsBy: by, text: fields.text, refs: fields.refs || [], mentions: fields.mentions || [], state, version: s.version, at: s.at, changedAt: null, deletedAt: null, deletedBy: null });
  log(e, s, state ? "report" : "reply", { replyN: n, text: fields.text, wordsBy: by });
  return written(e, heard(e, woken, by));
}
/** `text` null: deleted. */
function rework(by, e, r, version, text) {
  if (r.version > version || version > B.version) { const last = B.log.findLast((l) => l.entryId === e.id && (l.replyN === r.n || l.detail.reply === r.n)); throw stale(e, last.actor === HUMAN ? "you" : last.actorName); }
  const s = stamp(by);
  if (text === null) { Object.assign(r, { deletedAt: s.at, deletedBy: by, version: s.version }); log(e, s, "delete", { detail: { reply: r.n } }); }
  else { Object.assign(r, { text, wordsBy: wordsByAfter(r, by), version: s.version, changedAt: s.at }); log(e, s, "reply_text", { replyN: r.n, text, wordsBy: r.wordsBy }); }
  return written(e);
}
function toTrash(by, e, version) {
  if (version > B.version || isStale(live(e), version)) throw stale(e);
  sawAsks(by, e, version);
  B.asks = B.asks.filter((a) => a.entryId !== e.id);
  const s = stamp(by);
  Object.assign(e, { deletedAt: s.at, deletedBy: by, metaVersion: s.version, changedBy: by, changedName: s.name, changedAt: s.at });
  log(e, s, "delete");
  tell();
  return { ok: true, version: s.version };
}
function drop(ids) {
  B.entries = B.entries.filter((e) => !ids.has(e.id));
  B.replies = B.replies.filter((r) => !ids.has(r.entryId));
  B.log = B.log.filter((l) => !ids.has(l.entryId));
  B.version += 1;
  tell();
  return { ok: true, version: B.version };
}

function seed() {
  B = { ...empty(), seeded: true };
  const human = HUMAN, root = chatId;
  create(human, { title: "How we work here", text: "Every change comes with a test.\n\n- Write decisions down **here**, not in a chat.\n- Ask me before anything is deleted.", tags: ["rules"], pinned: true }); // b1
  create(root, { title: "Build the endpoint for orders", text: "`GET /orders`, paged by date.", assignee: `chat:${NOTES}`, status: "in_progress", refs: ["src/till.ts", "https://example.com/spec", "b1"], tags: ["api"] }); // b2
  create(root, { title: "Show the orders", assignee: `chat:${PAYMENT}`, after: ["b2"], tags: ["web"] }); // b3
  create(NOTES, { title: "Keep orders of deleted customers?", text: "Should they stay in the list?" }); // b4
  reply(NOTES, find("b4"), { text: "I would keep them without a name.", mentions: [human] });
  create(PAYMENT, { title: "Send the logo as a vector file", text: "The one we have is too small.", assignee: human }); // b5
  create(root, { title: "Remove the old checkout", status: "done" }); // b6
  create(root, { title: "Orders are paged by date", text: "50 per page, the newest first." }); // b7
  reply(human, find("b7"), { text: "Fine with me." });
  patch(root, find("b7"), { version: B.version, text: "100 per page, the newest first." });
  reply(NOTES, find("b2"), { text: "The table has no index on the date.", state: "blocked", refs: ["src/till.ts"] });
  create(NOTES, { title: "Try another database", text: "Only an idea." }); // b8
  toTrash(human, find("b8"), B.version);
  create(human, { title: "Colours", text: "The blue of the logo." }); // b9
  B.sent = [];
}
/** The file of `GET …/board/export`: name and form as the server's (board/export.js reads its database), the texts without their facts. */
function exported() {
  const title = titleOf(B.root) || "Untitled", slug = title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "");
  const entries = B.entries.filter((e) => !e.deletedAt).map((e) => [`### b${e.id} · ${e.title}`, e.text, ...repliesOf(e.id).filter((r) => !r.deletedAt).map((r) => r.text)].filter(Boolean).join("\n\n"));
  return { name: `board-${slug}.md`, markdown: `${[`# Board: ${title}`, ...entries].join("\n\n")}\n` };
}

// ── The routes ──
export async function routesBoard(ctx) {
  const { req, res, url, path, method } = ctx;
    if (path === "/fixture/board" && method === "GET") return json(res, 200, { version: B.version, sent: B.sent });
    if (path === "/fixture/board" && method === "POST") {
      const { as, do: what, id, seed: seeded, language, missing, lose, namesakes, root, ...input } = (await body(req)) || {};
      if (seeded === true) seed();
      if (language) setUiLang(language);
      if (typeof namesakes === "boolean") B.namesakes = namesakes;
      if (root) { B = { ...empty(), root, seeded: true, sent: B.sent }; create(root, { title: "On the other board" }); }
      if (typeof missing === "boolean") B.missing = missing;
      if (typeof lose === "boolean") B.lose = lose;
      try {
        if (what === "create") change(() => create(as, input));
        if (what === "change") change(() => patch(as, find(id), { version: B.version, ...input }));
        if (what === "reply") change(() => reply(as, find(id), input));
        if (what === "reword") change(() => { const e = find(id); return rework(as, e, findReply(e, input.n), B.version, input.text ?? null); });
        if (what === "follow") B.follows.push({ chatId: as, entryId: id ? entryId(id) : null, tag: input.tag ? tagKey(input.tag) : null });
        if (what === "delete") change(() => toTrash(as, find(id), B.version));
      } catch (e) { if (e.body) return json(res, e.status, e.body); throw e; }
      if (toldLists()) globalEvent({ type: "chat_meta", chatId: B.root }); // a seed goes through no change
      return json(res, 200, { version: B.version, last: B.entries.length ? `b${B.entries.at(-1).id}` : null });
    }

    const m = path.match(/^\/api\/chats\/([^/]+)\/board(?:\/(.+))?$/);
    if (!m) return NEXT;
    if (B.missing) return json(res, 404, { error: "not found" });
    if (!B.seeded && !B.version) B.root = m[1];
    if (![S.chat, ...extraChats].some((c) => c.id === m[1])) return json(res, 404, { error: "chat not found" });
    const input = method === "GET" ? {} : (await body(req)) || {};
    if (method !== "GET") B.sent.push({ method, path: `${m[2] || ""}${url.search}`, body: input });
    const locked = S.archive.chats.has(m[1]) || S.archive.chats.has(B.root);
    if (locked && method !== "GET") return json(res, 409, { error: "This chat is in the archive.", archived: true });
    const [key, part, n, last] = (m[2] || "").split("/");
    try {
      const [status, answer] = change(() => {
        const mine = (e) => ({ entry: e.entry, version: e.version });
        if (!key) return method === "GET" ? [200, boardOf(read(), !locked)] : [201, create(HUMAN, input)];
        if (key === "export" && method === "GET") return [200, exported()];
        if (key === "trash") return [200, method === "GET" ? trashOf(read()) : drop(new Set(B.entries.filter((e) => e.deletedAt).map((e) => e.id)))];
        const e = find(key, true), live = () => { if (e.deletedAt) throw new Refused("UNKNOWN_ENTRY", { id: e.id }); return e; };
        if (!part && method === "GET") return [200, { entry: full(e) }];
        if (!part && method === "PATCH") return [200, patch(HUMAN, live(), input)];
        if (!part && method === "DELETE" && url.searchParams.get("final") === "1") {
          if (!e.deletedAt) throw new Refused("NOT_IN_TRASH", { id: e.id });
          return [200, drop(new Set([e.id]))];
        }
        if (!part && method === "DELETE") return [200, toTrash(HUMAN, live(), needsVersion({ version: url.searchParams.get("version") ?? "none" }))];
        if (part === "restore" && method === "POST") {
          if (!e.deletedAt) throw new Refused("NOT_IN_TRASH", { id: e.id });
          const s = stamp(HUMAN);
          Object.assign(e, restored(e, HUMAN), { metaVersion: s.version, changedBy: HUMAN, changedName: "", changedAt: s.at });
          log(e, s, "restore");
          return [200, mine(written(e))];
        }
        if (part === "versions" && !n && method === "GET") return [200, versionsOf(B.log.filter((l) => l.entryId === e.id), read())];
        if (part === "versions" && last === "restore" && method === "POST") {
          if (isStale(live(), needsVersion(input), ["title", "text"])) throw stale(e);
          const then = B.log.find((l) => l.entryId === e.id && l.replyN === null && l.text !== null && l.version === Number(n));
          if (!then) throw new Refused("UNKNOWN_ENTRY", { id: e.id });
          const s = stamp(HUMAN);
          Object.assign(e, { title: then.title, text: then.text, wordsBy: then.wordsBy, textVersion: s.version, changedBy: HUMAN, changedName: "", changedAt: s.at });
          log(e, s, "text", { title: e.title, text: e.text, wordsBy: e.wordsBy });
          return [200, mine(written(e))];
        }
        if (part === "replies" && !n && method === "POST") return [201, reply(HUMAN, live(), input)];
        const r = part === "replies" ? findReply(live(), n) : null;
        if (r && last === "restore" && method === "POST") {
          const then = input.toVersion === undefined ? null : B.log.find((l) => l.entryId === e.id && l.replyN === r.n && l.version === input.toVersion);
          const s = stamp(HUMAN);
          Object.assign(r, restored(r, HUMAN), { version: s.version, ...(then ? { text: then.text, wordsBy: then.wordsBy, changedAt: s.at } : {}) });
          log(e, s, "restore", { detail: { reply: r.n } });
          return [200, mine(written(e))];
        }
        if (r && !last && (method === "PATCH" || method === "DELETE")) {
          const version = needsVersion(method === "PATCH" ? input : { version: url.searchParams.get("version") ?? "none" });
          return [200, mine(rework(HUMAN, e, r, version, method === "PATCH" ? fieldsOf(input, [], true).text : null))];
        }
        return [404, { error: "not found" }];
      });
      if (method !== "GET" && B.lose) { B.lose = false; return json(res, 502, { error: "Bad gateway" }); }
      return json(res, status, answer);
    } catch (e) {
      if (e.body) return json(res, e.status, e.body);
      throw e;
    }
}
