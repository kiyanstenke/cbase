// What a person has typed for a board and not sent, in localStorage: a new entry, the change of one, a reply, the change of a reply. The key
// names the ROOT and the place, so the same text stands in every chat of the tree, after a switch of the chat and after a reload.
// Sent or discarded it is removed. It goes with its chat: at once when that is deleted here (components/chat/chatTabs.ts `chatDeleted`),
// otherwise by the cleanup once per session (lib/chat-tabs.ts `cleanupCandidates`). A full or blocked store remembers nothing.
import { BOARD_DRAFT_PREFIX } from "@/lib/chat-tabs";
import type { BoardStatus } from "@/lib/api";
import { EMPTY_FORM, type EntryForm, type Mention } from "@/lib/board";

/** `new`, `b3` (its change), `b3/reply` (a new reply), `b3/2` (the change of reply 2). */
export type DraftPlace = string;
/** `base`: what the entry said when the change was begun, `version` the state it was made on; 0 for a new one. */
export type EntryDraft = { form: EntryForm; base: EntryForm; version: number };
/** `version`: the state of the reply its change was begun on; 0 for a new reply. */
export type ReplyDraft = { text: string; mentions: Mention[]; version: number };

const keyOf = (rootId: string, place: DraftPlace) => `${BOARD_DRAFT_PREFIX}${rootId}|${place}`;
const read = (rootId: string, place: DraftPlace): Record<string, unknown> | null => {
  try { const d: unknown = JSON.parse(localStorage.getItem(keyOf(rootId, place)) ?? "null"); return d && typeof d === "object" ? (d as Record<string, unknown>) : null; } catch { return null; }
};
/** `null` removes it. */
export function writeBoardDraft(rootId: string, place: DraftPlace, draft: EntryDraft | ReplyDraft | null): void {
  try { if (draft) localStorage.setItem(keyOf(rootId, place), JSON.stringify(draft)); else localStorage.removeItem(keyOf(rootId, place)); } catch { /* it then lives as long as its field */ }
}

const texts = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
const mentions = (v: unknown): Mention[] => (Array.isArray(v) ? v.filter((m) => typeof m?.address === "string" && typeof m?.label === "string").map((m) => ({ address: m.address, label: m.label })) : []);
const STATUSES: Record<BoardStatus, true> = { open: true, in_progress: true, blocked: true, done: true };
function formFrom(v: unknown): EntryForm | null {
  if (!v || typeof v !== "object") return null;
  const f = v as Record<string, unknown>;
  if (typeof f.title !== "string" || typeof f.text !== "string") return null;
  return {
    ...EMPTY_FORM, title: f.title, text: f.text, status: typeof f.status === "string" && Object.hasOwn(STATUSES, f.status) ? (f.status as BoardStatus) : null,
    assignee: typeof f.assignee === "string" ? f.assignee : "", after: texts(f.after), refs: texts(f.refs), tags: texts(f.tags), pinned: f.pinned === true,
    ownWords: f.ownWords === true, mentions: mentions(f.mentions),
  };
}
export function readEntryDraft(rootId: string, place: DraftPlace): EntryDraft | null {
  const d = read(rootId, place), form = formFrom(d?.form), base = formFrom(d?.base);
  return form && base && typeof d?.version === "number" ? { form, base, version: d.version } : null;
}
export function readReplyDraft(rootId: string, place: DraftPlace): ReplyDraft | null {
  const d = read(rootId, place);
  return typeof d?.text === "string" ? { text: d.text, mentions: mentions(d.mentions), version: typeof d.version === "number" ? d.version : 0 } : null;
}
/** The root was deleted: its board is gone, and so is what was typed for it. */
export function forgetBoardDrafts(rootId: string): void {
  try {
    const own = `${BOARD_DRAFT_PREFIX}${rootId}|`;
    for (const k of Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i))) if (k?.startsWith(own)) localStorage.removeItem(k);
  } catch { /* a blocked store holds none */ }
}
