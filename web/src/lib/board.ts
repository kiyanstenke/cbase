// The board as the web client shows it, PURE: which entries stand where, the words and tones, who an answer goes to, what the form sends.
// No React and no network; the forms are lib/api/board.ts, the state is components/chat/chatBoard.ts. Guard: web/test/board.test.mjs.
import type { Board, BoardChange, BoardEntry, BoardHead, BoardHistory, BoardLimits, BoardLogEvent, BoardMember, BoardStatus, BoardVersion, BoardWho, BoardWritten, ChatTreeMember } from "@/lib/api";
import { memberWord } from "@/lib/chat-report";

type T = (key: string, params?: Record<string, string | number>) => string;

// ── Words ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
/** A status as a word and the colour of its dot. The accent means "something runs here", so only `in_progress` has it. */
export const BOARD_STATUS_WORD: Record<BoardStatus, { word: string; point: string }> = {
  open: { word: "Open##state", point: "bg-dim" },
  in_progress: { word: "In progress", point: "bg-accent" },
  blocked: { word: "Blocked", point: "bg-warn" },
  done: { word: "Done", point: "bg-ok" },
};
export const addressOf = (who: BoardWho): string => (who.kind === "chat" ? `chat:${who.chatId}` : who.kind === "human" ? "human" : "");
/** Someone's name. `as`: inside a sentence, "by you" or "to you"; other languages bend it there. */
export const whoName = (who: BoardWho, t: T, as?: "by" | "to"): string =>
  who.kind === "human" ? (as === "by" ? t("you##by") : as === "to" ? t("you##to") : t("You"))
    : who.kind === "system" ? "cbase"
    : who.title || (!who.gone ? t("Untitled") : as === "by" ? t("a chat that left the tree##by") : as === "to" ? t("a chat that left the tree##to") : t("A chat that left the tree"));
/** Several, as those something goes to. */
export const whoNames = (list: readonly BoardWho[], t: T): string => list.map((w) => whoName(w, t, "to")).join(", ");
export const memberName = (m: Pick<BoardMember, "title">, t: T): string => m.title || t("Untitled");
const whoOf = (m: BoardMember): BoardWho => ({ kind: "chat", chatId: m.id, title: m.title, archived: m.archived, gone: false });

/** Two spellings of one tag are one, as on the server (board/rules.js `tagKey`). */
export const tagKey = (tag: string): string => tag.normalize("NFC").trim().toLowerCase();
const length = (s: string): number => [...s].length;

/** The first words of a text as one line: the server's excerpt still carries the marks of its Markdown. */
export const plainWords = (excerpt: string): string =>
  excerpt.replace(/!?\[([^\]]*)\]\([^)\s]*\)?/g, "$1").replace(/\*\*|__|`+|~~/g, "").replace(/(^|\s)(?:#{1,6}|>)(?=\s)/g, "$1").replace(/^\s*[-*+]\s+/, "").replace(/\s+/g, " ").trim();

// ── The list ────────────────────────────────────────────────────────────────────────────────────────────────────────────
/** `assignee`: "" = all, NOBODY = tasks without one, else an address. `tag`: "" = all. */
export type BoardFilter = { status: BoardStatus | "all"; assignee: string; tag: string };
export const NOBODY = "-";
export const NO_FILTER: BoardFilter = { status: "all", assignee: "", tag: "" };
export const isFiltered = (f: BoardFilter): boolean => f.status !== "all" || f.assignee !== "" || f.tag !== "";

export const fits = (e: Pick<BoardHead, "status" | "assignee" | "tags">, f: BoardFilter): boolean =>
  (f.status === "all" || e.status === f.status)
  && (f.assignee === "" || (f.assignee === NOBODY ? e.status !== null && !e.assignee : e.assignee !== null && addressOf(e.assignee) === f.assignee))
  && (f.tag === "" || e.tags.some((t) => tagKey(t) === tagKey(f.tag)));

/** The list in its groups, each in the order of the server: what is pinned (as it was written), what waits for the person, the rest (what
 *  something happened to last first), and what is done. Who asks for the done ones finds them in `rest`: then nothing is folded away. */
export type BoardGroups = { pinned: BoardHead[]; forYou: BoardHead[]; rest: BoardHead[]; done: BoardHead[] };
export function boardGroups(entries: readonly BoardHead[], filter: BoardFilter): BoardGroups {
  const out: BoardGroups = { pinned: [], forYou: [], rest: [], done: [] };
  for (const e of entries) if (fits(e, filter)) out[e.pinned ? "pinned" : e.forYou ? "forYou" : e.status === "done" && filter.status !== "done" ? "done" : "rest"].push(e);
  return out;
}
/** How many entries each status would show, the other two filters as they are. */
export function statusCounts(entries: readonly BoardHead[], filter: BoardFilter): Record<BoardStatus | "all", number> {
  const count = (status: BoardFilter["status"]) => entries.filter((e) => fits(e, { ...filter, status })).length;
  return { all: count("all"), open: count("open"), in_progress: count("in_progress"), blocked: count("blocked"), done: count("done") };
}
/** What the right bar says of it: unfinished tasks (not "open", that is one status of them in the filter next door), and what waits for the person. On a board that can only be read nothing waits. */
export const boardSummary = ({ entries, writable }: Pick<Board, "entries" | "writable">): { entries: number; unfinished: number; forYou: number } => ({
  entries: entries.length, unfinished: entries.filter((e) => e.status !== null && e.status !== "done").length, forYou: writable ? entries.filter((e) => e.forYou).length : 0,
});

/** Who has a task here, each once, the person first; also who is in the archive or gone, for their tasks stand here under their name. */
export function assigneesOf(entries: readonly BoardHead[]): BoardWho[] {
  const all = new Map(entries.flatMap((e) => (e.assignee ? [[addressOf(e.assignee), e.assignee] as const] : [])));
  return [...all.values()].sort((a, b) => Number(b.kind === "human") - Number(a.kind === "human") || a.title.localeCompare(b.title));
}

/** The board after a change of one's own, before it is read again: the entry in its place, a new one first behind the pinned ones. */
export function withWritten(board: Board, { entry, version }: Pick<BoardWritten, "entry" | "version">): Board {
  if (board.version >= version) return board; // it was read after the change
  const head: BoardHead = { ...entry, replies: entry.replies.filter((r) => !r.deleted).length };
  const known = board.entries.some((e) => e.id === head.id), first = board.entries.findIndex((e) => !e.pinned), at = first < 0 ? board.entries.length : first;
  return { ...board, version, entries: known ? board.entries.map((e) => (e.id === head.id ? head : e)) : [...board.entries.slice(0, at), head, ...board.entries.slice(at)] };
}

/** The board after an entry was put into the trash, before it is read again. */
export const withoutEntry = (board: Board, id: string): Board =>
  (board.entries.some((e) => e.id === id) ? { ...board, trash: board.trash + 1, entries: board.entries.filter((e) => e.id !== id) } : board);

// ── What a text names ───────────────────────────────────────────────────────────────────────────────────────────────────
export type BoardTarget = { kind: "entry"; id: string } | { kind: "chat"; id: string } | { kind: "url"; href: string } | { kind: "file"; path: string };
const ENTRY = /^b[1-9]\d{0,14}$/, CHAT = /^chat:([A-Za-z0-9_-]+)$/;
/** What a reference leads to: a path, an address, `chat:<id>` or `b<n>`. */
export function targetOf(ref: string): BoardTarget {
  const chat = CHAT.exec(ref);
  return ENTRY.test(ref) ? { kind: "entry", id: ref } : chat ? { kind: "chat", id: chat[1] } : /^https?:\/\//i.test(ref) ? { kind: "url", href: ref } : { kind: "file", path: ref };
}
const NAMED = /(?<![\p{L}\p{N}_:/.#@-])(?:b[1-9]\d{0,14}|chat:[A-Za-z0-9_-]+)(?![\p{L}\p{N}_-]|\.[\p{L}\p{N}])/gu;
/** A text taken apart at the entries and chats it names: only an entry that stands on this board is one. `null` if it names none. */
export function namedIn(text: string, onBoard: (id: string) => boolean): { text: string; target?: BoardTarget }[] | null {
  const parts: { text: string; target?: BoardTarget }[] = [];
  let until = 0;
  for (const m of text.matchAll(NAMED)) {
    const target = targetOf(m[0]);
    if (target.kind === "entry" && !onBoard(target.id)) continue;
    if (m.index > until) parts.push({ text: text.slice(until, m.index) });
    parts.push({ text: m[0], target });
    until = m.index + m[0].length;
  }
  if (!parts.length) return null;
  if (until < text.length) parts.push({ text: text.slice(until) });
  return parts;
}

// ── @ ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────
/** Somebody chosen from the list behind an @. What is sent is the address, never what the text says. */
export type Mention = { address: string; label: string };
/** `which`: tells chats of the same name apart, by what they are for or what they are doing; "" where the name is enough. */
export type ChatChoice = Mention & { which: string; archived: boolean };
/** Every chat of the tree to choose from, under a label no other has: of several called the same the second is "Name (2)". So a text says
 *  whom its @ means, and a menu has no two rows alike. */
export function chatChoices(members: readonly BoardMember[], t: T): ChatChoice[] {
  const names = members.map((m) => memberName(m, t)), taken = new Set(names), seen = new Set<string>();
  return members.map((m, i) => {
    const name = names[i];
    let label = name;
    for (let n = 2; seen.has(name) && taken.has(label); n++) label = `${name} (${n})`;
    seen.add(name);
    taken.add(label);
    const alone = names.indexOf(name) === names.lastIndexOf(name);
    return { address: `chat:${m.id}`, label, archived: m.archived, which: alone ? "" : m.role || t(memberWord({ state: m.state as ChatTreeMember["state"], report: null, archived: m.archived }).word) };
  });
}
/** The @ word directly before the cursor. */
export function mentionAt(text: string, cursor: number): { query: string; start: number } | null {
  const m = /(?:^|\s)@([^\s@]*)$/.exec(text.slice(0, cursor));
  return m && { query: m[1], start: cursor - m[1].length - 1 };
}
/** Who can be reached with an @: every chat of the tree that is not in the archive, first those with a word that begins like that. Not the person: nothing one does wakes oneself. */
export const mentionable = (members: readonly BoardMember[], query: string, t: T): ChatChoice[] => {
  const q = query.toLowerCase(), begins = (label: string) => ` ${label.toLowerCase()}`.includes(` ${q}`);
  return chatChoices(members, t).filter((m) => !m.archived)
    .filter((m) => m.label.toLowerCase().includes(q)).sort((a, b) => Number(begins(b.label)) - Number(begins(a.label)));
};
/** Those of the chosen whose @name still stands in the text: who deletes the name takes the mention back. Longer names first, so that
 *  "@Shop relaunch" is not one of "Shop"; of two with one label (a chat was renamed meanwhile) the one chosen last is meant. */
export function mentionsLeft(text: string, chosen: readonly Mention[]): Mention[] {
  let rest = text;
  const there = new Set([...chosen].reverse().sort((a, b) => b.label.length - a.label.length).filter((m) => {
    for (let i = rest.indexOf(`@${m.label}`); i >= 0; i = rest.indexOf(`@${m.label}`, i + 1)) {
      const end = i + m.label.length + 1;
      if (/^[\p{L}\p{N}_]/u.test(rest.slice(end))) continue;
      rest = `${rest.slice(0, i)}\n${rest.slice(end)}`;
      return true;
    }
    return false;
  }));
  const seen = new Set<string>();
  return chosen.filter((m) => there.has(m) && !seen.has(m.address) && seen.add(m.address));
}
/** Everybody an answer of the person at this entry wakes, said BEFORE it is sent. `readAt`: the version of the entry when it was begun; who
 *  asked after it (`later`) is not answered by it. `blocked`: named with an @, but in the archive or out of the tree: with them the server
 *  refuses all of it. `assignee`: who has the task and would not hear it. */
export function answerWay(entry: Pick<BoardEntry, "answerGoesTo" | "unreachable" | "followers" | "asks" | "assignee" | "assignedBy">, mentions: readonly Mention[], members: readonly BoardMember[], readAt: number):
{ to: BoardWho[]; unreachable: BoardWho[]; blocked: BoardWho[]; later: BoardWho[]; assignee: BoardWho | null } {
  const later = entry.asks.filter((a) => a.version > readAt).map((a) => a.who);
  // Who gave the person the task hears of it in any case.
  const gave = entry.assignee?.kind === "human" && entry.assignedBy ? addressOf(entry.assignedBy) : "", unasked = new Set(later.map(addressOf).filter((a) => a !== gave));
  const to = new Map([...entry.answerGoesTo.filter((w) => !unasked.has(addressOf(w))), ...entry.followers].map((w) => [addressOf(w), w]));
  const blocked: BoardWho[] = [];
  for (const m of mentions.filter((x) => x.address.startsWith("chat:"))) {
    const member = members.find((x) => `chat:${x.id}` === m.address);
    if (member && !member.archived) to.set(m.address, { ...whoOf(member), title: m.label });
    else blocked.push({ kind: "chat", chatId: m.address.slice("chat:".length), title: m.label, archived: Boolean(member), gone: !member });
  }
  const a = entry.assignee;
  return { to: [...to.values()], unreachable: entry.unreachable, blocked, later, assignee: a && a.kind === "chat" && !a.archived && !a.gone && !to.has(addressOf(a)) ? a : null };
}

// ── The form ────────────────────────────────────────────────────────────────────────────────────────────────────────────
export type EntryForm = { title: string; text: string; status: BoardStatus | null; assignee: string; after: string[]; refs: string[]; tags: string[]; pinned: boolean; ownWords: boolean; mentions: Mention[] };
export const EMPTY_FORM: EntryForm = { title: "", text: "", status: null, assignee: "", after: [], refs: [], tags: [], pinned: false, ownWords: false, mentions: [] };
export const formOf = (e: BoardEntry): EntryForm => ({
  title: e.title, text: e.text, status: e.status, assignee: e.assignee ? addressOf(e.assignee) : "", after: e.after, refs: e.refs, tags: e.tags, pinned: e.pinned, ownWords: false, mentions: [],
});
/** Whoever is given something has a task: without a status it becomes an open one, as on the server, and the form shows it at once. */
export const assigned = (form: EntryForm, assignee: string): EntryForm => ({ ...form, assignee, status: assignee && !form.status ? "open" : form.status });

const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);
/** What is sent: only what differs from `base`. So a change of the status by a chat meanwhile and a new text do not take each other back.
 *  With `ownWords` title and text go along as the form shows them: what counts as the person's word is what they had before them, never
 *  what a chat has written there since. */
export function changeOf(base: EntryForm, form: EntryForm): BoardChange {
  const out: BoardChange = {}, title = form.title.trim(), text = form.text.trim();
  if (form.ownWords || title !== base.title) out.title = title;
  if (form.ownWords || text !== base.text.trim()) out.text = text;
  if (form.status && form.status !== base.status) out.status = form.status;
  if (form.assignee !== base.assignee) out.assignee = form.assignee;
  for (const list of ["after", "refs", "tags"] as const) if (!same(form[list], base[list])) out[list] = form[list];
  if (form.pinned !== base.pinned) out.pinned = form.pinned;
  if (form.ownWords) out.ownWords = true;
  const mentions = mentionsLeft(form.text, form.mentions);
  if (mentions.length) out.mentions = mentions.map((m) => m.address);
  return out;
}
export const isUnchanged = (base: EntryForm, form: EntryForm): boolean => Object.keys(changeOf(base, form)).length === 0;
/** What the server would refuse, by field: too long or too many. An empty title is no mistake yet, it only keeps the button off. */
export function tooMuch(form: Pick<EntryForm, "title" | "text" | "after" | "refs" | "tags">, limits: BoardLimits): ("title" | "text" | "after" | "refs" | "tags")[] {
  return [
    ...(length(form.title.trim()) > limits.title ? ["title" as const] : []), ...(length(form.text.trim()) > limits.text ? ["text" as const] : []),
    ...(form.after.length > limits.after ? ["after" as const] : []),
    ...(form.refs.length > limits.refs || form.refs.some((r) => length(r) > limits.ref) ? ["refs" as const] : []),
    ...(form.tags.length > limits.tags || form.tags.some((t) => length(t) > limits.tag) ? ["tags" as const] : []),
  ];
}
export const characters = (s: string): number => length(s.trim());
/** `more` added to a list, each once; for tags two spellings are one, the first stays. */
export function added(list: readonly string[], more: string, key: (s: string) => string = (s) => s): string[] {
  const out = [...list];
  for (const x of more.split("\n").map((s) => s.trim()).filter(Boolean)) if (!out.some((o) => key(o) === key(x))) out.push(x);
  return out;
}
/** The tasks an entry can wait for: every other one, not those that already wait for it, on whatever way – the server refuses a circle. */
export function possiblePrerequisites(id: string | null, entries: readonly BoardHead[]): BoardHead[] {
  const waits = new Set(id ? [id] : []);
  for (let size = -1; size !== waits.size;) { size = waits.size; for (const e of entries) if (e.after.some((a) => waits.has(a))) waits.add(e.id); }
  return entries.filter((e) => e.status !== null && !waits.has(e.id));
}

// ── The history ─────────────────────────────────────────────────────────────────────────────────────────────────────────
/** One list out of wordings and events, the newest first. `now`: the wording that applies today, there is nothing to bring back. */
export type HistoryRow = { kind: "wording"; at: number; version: BoardVersion; now: boolean } | { kind: "event"; at: number; event: BoardLogEvent };
export function historyRows({ versions, events }: BoardHistory): HistoryRow[] {
  const newest = new Set<number | null>();
  const rows: HistoryRow[] = [...versions].sort((a, b) => b.version - a.version).map((version) => {
    const now = !newest.has(version.replyN);
    newest.add(version.replyN);
    return { kind: "wording", at: version.at, version, now };
  });
  return [...rows, ...events.map((event): HistoryRow => ({ kind: "event", at: event.at, event }))].sort((a, b) => b.at - a.at);
}
/** The names the form has for them. */
const FIELD_WORD: Record<string, string> = { after: "Waits for", refs: "References", tags: "Tags" };
/** What happened, in words; `name` turns a Who of the row (raw, as it came) into one, "" for nobody. */
export function eventText({ kind, detail }: BoardLogEvent, name: (raw: unknown, as: "by" | "to") => string, t: T): string {
  const status = (s: unknown) => (typeof s === "string" && Object.hasOwn(BOARD_STATUS_WORD, s) ? t(BOARD_STATUS_WORD[s as BoardStatus].word) : t("no task"));
  switch (kind) {
    case "status": return `${status(detail.from)} → ${status(detail.to)}`;
    case "assign": return name(detail.to, "to") ? t("assigned to {name}", { name: name(detail.to, "to") }) : t("nobody has the task any more");
    case "freed": return name(detail.from, "by") ? t("free again, it had been with {name}", { name: name(detail.from, "by") }) : t("free again, its chat left the tree");
    case "links": return t("changed: {what}", { what: (Array.isArray(detail.fields) ? detail.fields : []).map((f) => t(FIELD_WORD[String(f)] ?? String(f))).join(", ") });
    case "delete": return detail.reply ? t("reply deleted") : t("moved to the trash");
    case "restore": return detail.reply ? t("reply brought back") : t("brought back from the trash");
    case "pin": return t("pinned##board");
    case "unpin": return t("no longer pinned");
    default: return t("changed");
  }
}
