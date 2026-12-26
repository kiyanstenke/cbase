// The board of a tree of chats: tasks, rules, decisions and questions all its chats and the person share. `/api/chats/:id/board…`, `:id`
// any chat of the tree; the forms are those of server/backend/electron/server/board/README.md, one example of each lies in
// server/backend/test/fixtures/board-wire/ (guards: web/test/board.test.mjs, web/test/board-binding.test.mjs).
//
// These routes stand for the PERSON. A change carries the `version` it was made on; if the entry was changed since, it comes back as
// `{ ok: false, conflict }` with the entry as it stands now, everything else throws with the server's sentence. A list the answer does not
// have throws, one broken row does not take the others along.
import { api } from "./core.js";

export const BOARD_STATUSES = ["open", "in_progress", "blocked", "done"] as const;
export type BoardStatus = (typeof BOARD_STATUSES)[number];

/** Who did something: the person, a chat, or the server. `gone`: no longer in the tree, `title` is then its last one or empty. */
export const BOARD_WHO_KINDS = ["human", "chat", "system"] as const;
export interface BoardWho { kind: (typeof BOARD_WHO_KINDS)[number]; chatId: string | null; title: string; archived: boolean; gone: boolean }

/** Whose words a wording is. Only what the person said themself is "human"; anything else, also a word this client does not know, is not. */
export type BoardWords = "human" | "agent";

export interface BoardHead {
  id: string;
  title: string;
  excerpt: string;
  words: BoardWords;
  restoredBy: BoardWho | null;
  author: BoardWho;
  /** `null` = no task. */
  status: BoardStatus | null;
  assignee: BoardWho | null;
  after: string[];
  /** Those of `after` that are not done yet. */
  waitsFor: string[];
  refs: string[];
  refsBy: BoardWho | null;
  tags: string[];
  pinned: boolean;
  pinnedBy: BoardWho | null;
  replies: number;
  /** It waits for the person: a question, or a task of theirs. */
  forYou: boolean;
  version: number;
  createdAt: number;
  changedAt: number;
  changedBy: BoardWho;
}
/** What a child reported at the entry; the word goes through lib/chat-report.ts `reportWord`. */
export interface BoardReply {
  n: number;
  author: BoardWho;
  words: BoardWords;
  text: string;
  state: string | null;
  refs: string[];
  mentions: BoardWho[];
  /** The wording the reply answers, if the entry reads differently today. */
  earlier: { title: string; text: string } | null;
  /** What the replies before it said when the person gave this answer, those a chat has reworded or deleted since. */
  earlierReplies: { n: number; text: string }[];
  version: number;
  at: number;
  changedAt: number | null;
  /** It keeps its place, without a text. */
  deleted: boolean;
}
export interface BoardEntry extends Omit<BoardHead, "replies"> {
  text: string;
  assignedBy: BoardWho | null;
  /** Who waits for an answer of the person, and who of them is in the archive. */
  answerGoesTo: BoardWho[];
  unreachable: BoardWho[];
  /** Who hears of every change, because they follow the entry or one of its tags. */
  followers: BoardWho[];
  /** The open questions to the person. `version`: when it was asked; an answer written before that leaves it open. */
  asks: { who: BoardWho; version: number }[];
  replies: BoardReply[];
}
export interface BoardMember { id: string; title: string; role: string; state: string; archived: boolean }

/** The limits the form checks before it sends; the server names all of its own. The same numbers as its `BOARD_CAP`. */
export const BOARD_LIMITS = { title: 200, text: 8000, reply: 4000, pinned: 10, pinnedText: 8000, after: 20, refs: 10, ref: 500, mentions: 10, tags: 10, tag: 40 };
export type BoardLimits = typeof BOARD_LIMITS;

export interface Board {
  rootId: string;
  rootTitle: string;
  /** 0 = nothing was ever written on it. */
  version: number;
  /** Neither the open chat nor the root is in the archive. */
  writable: boolean;
  /** In the order to show: pinned ones as they were written, then what something happened to last. */
  entries: BoardHead[];
  members: BoardMember[];
  tags: string[];
  trash: number;
  limits: BoardLimits;
}
export interface TrashedHead extends BoardHead { deletedAt: number; deletedBy: BoardWho | null }

export interface BoardVersion { version: number; at: number; by: BoardWho; words: BoardWords; title: string | null; text: string; replyN: number | null }
/** The rows of the history that are no wording. `other`: a kind this client does not know. */
export const BOARD_EVENT_KINDS = ["status", "assign", "freed", "links", "delete", "restore", "pin", "unpin"] as const;
export interface BoardLogEvent { at: number; by: BoardWho; kind: (typeof BOARD_EVENT_KINDS)[number] | "other"; detail: Record<string, unknown> }
export interface BoardHistory { versions: BoardVersion[]; events: BoardLogEvent[] }

/** What a person writes: a field that is missing stays as it is, on a new entry empty. `assignee` and `mentions` are addresses: "human",
 *  "chat:<id>"; "" = nobody. `ownWords`: this wording counts as the person's own. `answered`: an open question is settled without an answer. */
export interface BoardChange {
  title?: string;
  text?: string;
  status?: BoardStatus;
  assignee?: string;
  after?: string[];
  refs?: string[];
  tags?: string[];
  pinned?: boolean;
  mentions?: string[];
  ownWords?: true;
  answered?: true;
}

export interface BoardWritten { entry: BoardEntry; version: number; woken: BoardWho[] }
/** `said`: the server's sentence. It names who changed it; `changedBy` of the entry may be somebody else (a reply does not move it). */
export type BoardResult<T> = { ok: true; value: T } | { ok: false; conflict: BoardEntry | null; said: string };

// ── Reading ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
type Raw = Record<string, unknown>;
const obj = (v: unknown): Raw => (v && typeof v === "object" ? (v as Raw) : {});
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x !== "") : []);
const oneOf = <T extends string>(list: readonly T[], v: unknown): T | null => list.find((x) => x === v) ?? null;
const words = (v: unknown): BoardWords => (v === "human" ? "human" : "agent");
const rows = <T>(v: unknown, one: (raw: unknown) => T | null): T[] => (Array.isArray(v) ? v.map(one).filter((x): x is T => x !== null) : []);

export function normBoardWho(raw: unknown): BoardWho | null {
  const r = obj(raw), kind = oneOf(BOARD_WHO_KINDS, r.kind), chatId = str(r.chatId) || null;
  if (!kind || (kind === "chat" && !chatId)) return null;
  return { kind, chatId, title: str(r.title), archived: r.archived === true, gone: r.gone === true };
}
const NOBODY_KNOWN: BoardWho = { kind: "system", chatId: null, title: "", archived: false, gone: false };
const who = (raw: unknown): BoardWho => normBoardWho(raw) ?? NOBODY_KNOWN;

function common(raw: unknown): Omit<BoardHead, "replies"> | null {
  const r = obj(raw), id = str(r.id);
  if (!/^b[1-9]\d*$/.test(id)) return null;
  return {
    id, title: str(r.title), excerpt: str(r.excerpt), words: words(r.words), restoredBy: normBoardWho(r.restoredBy), author: who(r.author),
    status: oneOf(BOARD_STATUSES, r.status), assignee: normBoardWho(r.assignee), after: strings(r.after), waitsFor: strings(r.waitsFor),
    refs: strings(r.refs), refsBy: normBoardWho(r.refsBy), tags: strings(r.tags), pinned: r.pinned === true, pinnedBy: normBoardWho(r.pinnedBy),
    forYou: r.forYou === true, version: num(r.version), createdAt: num(r.createdAt), changedAt: num(r.changedAt), changedBy: who(r.changedBy),
  };
}
export function normBoardHead(raw: unknown): BoardHead | null {
  const c = common(raw);
  return c && { ...c, replies: num(obj(raw).replies) };
}
function normReply(raw: unknown): BoardReply | null {
  const r = obj(raw), n = num(r.n);
  if (!n) return null;
  const e = r.earlier ? obj(r.earlier) : null;
  return {
    n, author: who(r.author), words: words(r.words), text: str(r.text), state: str(r.state) || null, refs: strings(r.refs), mentions: rows(r.mentions, normBoardWho),
    earlier: e && { title: str(e.title), text: str(e.text) },
    earlierReplies: rows(r.earlierReplies, (x) => { const then = obj(x); return num(then.n) ? { n: num(then.n), text: str(then.text) } : null; }), version: num(r.version), at: num(r.at), changedAt: num(r.changedAt) || null, deleted: r.deleted === true,
  };
}
export function normBoardEntry(raw: unknown): BoardEntry | null {
  const r = obj(raw), c = common(raw);
  return c && {
    ...c, text: str(r.text), assignedBy: normBoardWho(r.assignedBy), answerGoesTo: rows(r.answerGoesTo, normBoardWho), unreachable: rows(r.unreachable, normBoardWho), followers: rows(r.followers, normBoardWho),
    asks: rows(r.asks, (x) => { const a = obj(x), asker = normBoardWho(a.who); return asker && { who: asker, version: num(a.version) }; }),
    replies: rows(r.replies, normReply),
  };
}
const listOf = (raw: unknown, field: string): unknown[] => {
  const v = obj(raw)[field];
  if (!Array.isArray(v)) throw new Error("/board: unexpected response");
  return v;
};
export function normBoard(raw: unknown): Board {
  const r = obj(raw), limits = obj(r.limits);
  return {
    rootId: str(r.rootId), rootTitle: str(r.rootTitle), version: num(r.version), writable: r.writable === true, entries: rows(listOf(raw, "entries"), normBoardHead),
    members: rows(listOf(raw, "members"), (m) => { const x = obj(m), id = str(x.id); return id ? { id, title: str(x.title), role: str(x.role), state: str(x.state), archived: x.archived === true } : null; }),
    tags: strings(r.tags), trash: num(r.trash),
    limits: Object.fromEntries(Object.entries(BOARD_LIMITS).map(([k, own]) => [k, num(limits[k]) || own])) as BoardLimits,
  };
}
export const normTrash = (raw: unknown): TrashedHead[] => rows(listOf(raw, "entries"), (e) => {
  const h = normBoardHead(e);
  return h && { ...h, deletedAt: num(obj(e).deletedAt), deletedBy: normBoardWho(obj(e).deletedBy) };
});
export const normBoardHistory = (raw: unknown): BoardHistory => ({
  versions: rows(listOf(raw, "versions"), (v) => {
    const r = obj(v);
    return num(r.version) ? { version: num(r.version), at: num(r.at), by: who(r.by), words: words(r.words), title: typeof r.title === "string" ? r.title : null, text: str(r.text), replyN: num(r.replyN) || null } : null;
  }),
  events: rows(listOf(raw, "events"), (v) => { const r = obj(v); return { at: num(r.at), by: who(r.by), kind: oneOf(BOARD_EVENT_KINDS, r.kind) ?? "other", detail: obj(r.detail) }; }),
});
const needed = (raw: unknown): BoardEntry => {
  const e = normBoardEntry(raw);
  if (!e) throw new Error("/board: unexpected response");
  return e;
};
const written = (raw: unknown): BoardWritten => ({ entry: needed(obj(raw).entry), version: num(obj(raw).version), woken: rows(obj(raw).woken, normBoardWho) });

// ── The routes ──────────────────────────────────────────────────────────────────────────────────────────────────────────
const base = (chatId: string) => `/api/chats/${encodeURIComponent(chatId)}/board`;
const at = (chatId: string, entry: string) => `${base(chatId)}/${encodeURIComponent(entry)}`;
const status = (e: unknown): unknown => obj(e).httpStatus;
export const boardCode = (e: unknown): string => str(obj(e).code);
/** An entry that is on no board of this chat any more, also not in its trash. */
export const isNoEntry = (e: unknown): boolean => status(e) === 404;

/** `null`: this chat has none – the server is older (404), or the chat belongs to a workflow in the background. */
export const loadBoard = (chatId: string): Promise<Board | null> =>
  api<unknown>(base(chatId)).then(normBoard, (e) => { if (status(e) === 404 || boardCode(e) === "NO_BOARD") return null; throw e; });
export const loadBoardEntry = (chatId: string, entry: string): Promise<BoardEntry> => api<unknown>(at(chatId, entry)).then((r) => needed(obj(r).entry));
export const loadBoardHistory = (chatId: string, entry: string): Promise<BoardHistory> => api<unknown>(`${at(chatId, entry)}/versions`).then(normBoardHistory);
export const loadBoardTrash = (chatId: string): Promise<TrashedHead[]> => api<unknown>(`${base(chatId)}/trash`).then(normTrash);
/** The board as one Markdown file, with the name to give it. */
export const loadBoardExport = (chatId: string): Promise<{ name: string; markdown: string }> => api<unknown>(`${base(chatId)}/export`).then((raw) => {
  const r = obj(raw), name = str(r.name);
  if (!name || typeof r.markdown !== "string") throw new Error("/board/export: unexpected response");
  return { name, markdown: r.markdown };
});

/** A change on a stale state is no failure: the entry as it stands now, for the person to decide. */
async function orStale<T>(work: Promise<T>): Promise<BoardResult<T>> {
  try { return { ok: true, value: await work }; } catch (e) {
    if (boardCode(e) !== "STALE") throw e;
    return { ok: false, conflict: normBoardEntry(obj(e).entry), said: str(obj(e).message) };
  }
}
const send = (path: string, method: string, body: unknown) => api<unknown>(path, { method, body: JSON.stringify(body) });

export const createBoardEntry = (chatId: string, fields: BoardChange & { title: string }): Promise<BoardWritten> => send(base(chatId), "POST", fields).then(written);
export const changeBoardEntry = (chatId: string, entry: string, change: BoardChange, version: number): Promise<BoardResult<BoardWritten>> =>
  orStale(send(at(chatId, entry), "PATCH", { ...change, version }).then(written));
/** Into the trash. */
export const deleteBoardEntry = (chatId: string, entry: string, version: number): Promise<BoardResult<unknown>> => orStale(api(`${at(chatId, entry)}?version=${version}`, { method: "DELETE" }));
export const restoreBoardEntry = (chatId: string, entry: string): Promise<BoardWritten> => send(`${at(chatId, entry)}/restore`, "POST", {}).then(written);
/** Title and text of then as a new version. */
export const restoreBoardWording = (chatId: string, entry: string, wording: number, version: number): Promise<BoardResult<BoardWritten>> =>
  orStale(send(`${at(chatId, entry)}/versions/${wording}/restore`, "POST", { version }).then(written));

/** `version`: that of the entry when the reply was begun. A question asked since stays open and stands in `asks` of the answer. */
export const addBoardReply = (chatId: string, entry: string, text: string, mentions: string[], version: number): Promise<BoardWritten> =>
  send(`${at(chatId, entry)}/replies`, "POST", { text, mentions, version }).then(written);
export const changeBoardReply = (chatId: string, entry: string, n: number, text: string, version: number): Promise<BoardResult<BoardWritten>> =>
  orStale(send(`${at(chatId, entry)}/replies/${n}`, "PATCH", { text, version }).then(written));
export const deleteBoardReply = (chatId: string, entry: string, n: number, version: number): Promise<BoardResult<BoardWritten>> =>
  orStale(api<unknown>(`${at(chatId, entry)}/replies/${n}?version=${version}`, { method: "DELETE" }).then(written));
/** A deleted reply comes back; with `toVersion` an earlier wording of it. */
export const restoreBoardReply = (chatId: string, entry: string, n: number, toVersion: number | null): Promise<BoardWritten> =>
  send(`${at(chatId, entry)}/replies/${n}/restore`, "POST", toVersion === null ? {} : { toVersion }).then(written);

/** For good: only out of the trash, and only the person can. */
export const eraseBoardEntry = (chatId: string, entry: string): Promise<unknown> => api(`${at(chatId, entry)}?final=1`, { method: "DELETE" });
export const emptyBoardTrash = (chatId: string): Promise<unknown> => api(`${base(chatId)}/trash`, { method: "DELETE" });

/** The event of the global stream; `null` = another one, or one without its fields. */
export function boardEventOf(evt: Record<string, unknown>): { rootId: string; version: number; chatIds: string[] } | null {
  return evt.type === "board" ? { rootId: str(evt.rootId), version: num(evt.version), chatIds: strings(evt.chatIds) } : null;
}
