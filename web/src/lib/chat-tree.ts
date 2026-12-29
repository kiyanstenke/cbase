// Child chats in the chat list: the pure rules. A leaf with NO import: `web/test/chat-tree.test.mjs` compiles the file with tsc and
// runs it, and `mobile/CbaseMobile/Chat/ChatTree.swift` is bound to it (`web/test/chat-tree-ios-binding.test.mjs`).
//
// A chat whose `parentChatId` names another chat is that chat's CHILD (a chat a coding agent started, or the child chat of a graph
// workflow's background run). In the list it stands slightly indented DIRECTLY below its parent, whatever its age or the sort order
// (spec KC5); a chevron on the parent collapses its children (remembered per chat on this device, default expanded). Two levels of
// indentation are visible; deeper descendants stay on the second. A child in another folder or project than its parent keeps that
// place and still stands below its parent, there and only there (`chatPlaces`). One whose parent is not in the SAME list (filtered by
// the search, another section, archived) stands as a normal top-level row: a child never vanishes because its parent is not shown.
//
// Deleting a parent asks: delete the child chats too, or keep them (they move up one level). The server is the truth about the
// children: `DELETE /api/chats/:id` without `children` answers 409 `{ code: "HAS_CHILDREN", children: n }` for a chat with descendants,
// `?children=delete` deletes them too, `?children=detach` moves them up.

/** What the tree reads on a chat. */
export interface ChatTreeNode {
  id: string;
  parentChatId?: string | null;
}

/** One visible row of the list. */
export interface ChatTreeRow<C extends ChatTreeNode> {
  chat: C;
  /** 0 = top level, 1 = child, 2 = grandchild AND every deeper descendant (two visible levels). */
  depth: number;
  /** Direct children in the same list (0 = no chevron). */
  children: number;
  /** Its children are shown (meaningful only with `children > 0`). */
  expanded: boolean;
}

/** Indentation per level in px (web) and pt (iOS). */
export const CHAT_TREE_INDENT = 14;
/** The deepest visible level; deeper descendants stand on it. */
export const CHAT_TREE_MAX_DEPTH = 2;
/** Where the web keeps the collapsed parents (a JSON array of chat ids). */
export const CHAT_TREE_COLLAPSED_KEY = "cbase-chat-tree-collapsed";

/**
 * The list as rows: every chat once, children directly below their parent in the order of `chats` (the caller sorts; the tree keeps
 * that order among siblings and among the top-level rows). The children of a collapsed parent are left out. A parent outside `chats`
 * (or a chat naming itself, or a cycle) makes the chat a top-level row.
 */
export function chatTree<C extends ChatTreeNode>(chats: readonly C[], collapsed: ReadonlySet<string> = new Set()): ChatTreeRow<C>[] {
  const present = new Set(chats.map((c) => c.id));
  const kids = new Map<string, C[]>();
  const roots: C[] = [];
  for (const c of chats) {
    const p = c.parentChatId;
    if (p && p !== c.id && present.has(p)) {
      const list = kids.get(p);
      if (list) list.push(c); else kids.set(p, [c]);
    } else roots.push(c);
  }
  const rows: ChatTreeRow<C>[] = [];
  const placed = new Set<string>();
  const walk = (c: C, level: number) => {
    if (placed.has(c.id)) return;
    placed.add(c.id);
    // Only what is not placed yet: in a broken cycle the chat that stands above would otherwise count as a child below.
    const below = (kids.get(c.id) ?? []).filter((k) => !placed.has(k.id));
    const expanded = !collapsed.has(c.id);
    rows.push({ chat: c, depth: Math.min(level, CHAT_TREE_MAX_DEPTH), children: below.length, expanded });
    if (expanded) for (const k of below) walk(k, level + 1);
    // Collapsed: the descendants count as placed, otherwise the cycle rule below would lift them to the top level.
    else for (const k of below) hide(k);
  };
  const hide = (c: C) => {
    if (placed.has(c.id)) return;
    placed.add(c.id);
    for (const k of kids.get(c.id) ?? []) hide(k);
  };
  for (const r of roots) walk(r, 0);
  // A cycle (a → b → a) has no root inside `chats`: its chats would vanish. They stand as top-level rows instead.
  for (const c of chats) if (!placed.has(c.id)) walk(c, 0);
  return rows;
}

/**
 * Chat id → the chat whose folder and project say where in the list it stands: the topmost one above it that is in `chats`, or itself.
 * In a cycle every chat stands where it is.
 */
export function chatPlaces<C extends ChatTreeNode>(chats: readonly C[]): Map<string, C> {
  const byId = new Map(chats.map((c) => [c.id, c]));
  return new Map(chats.map((c) => {
    const seen = new Set<string>();
    let at = c;
    for (let up: C | undefined = c; up; up = byId.get(up.parentChatId ?? "")) {
      if (seen.has(up.id)) return [c.id, c];
      seen.add(up.id);
      at = up;
    }
    return [c.id, at];
  }));
}

/** The descendants of `id` the list knows (children, grandchildren, …). Archived descendants are not in it: the server counts. */
/** The topmost chat above `id` as far as the list knows them: another one means that the chat is in another tree now. */
export function chatTop(chats: readonly ChatTreeNode[], id: string): string {
  const parents = new Map(chats.map((c) => [c.id, c.parentChatId ?? ""])), seen = new Set<string>();
  let at = id;
  for (let up = parents.get(at); up && !seen.has(at); up = parents.get(at)) { seen.add(at); at = up; }
  return at;
}
export function chatDescendants(chats: readonly ChatTreeNode[], id: string): string[] {
  const kids = new Map<string, string[]>();
  for (const c of chats) {
    if (!c.parentChatId || c.parentChatId === c.id) continue;
    const list = kids.get(c.parentChatId);
    if (list) list.push(c.id); else kids.set(c.parentChatId, [c.id]);
  }
  const seen = new Set<string>([id]);
  const stack = [...(kids.get(id) ?? [])];
  while (stack.length) {
    const k = stack.pop() as string;
    if (seen.has(k)) continue;
    seen.add(k);
    stack.push(...(kids.get(k) ?? []));
  }
  seen.delete(id);
  return [...seen];
}

/** The stored collapsed parents; anything unreadable is "nothing collapsed". */
export function parseCollapsed(raw: string | null | undefined): Set<string> {
  try {
    const v: unknown = JSON.parse(raw ?? "[]");
    return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  } catch {
    return new Set();
  }
}

/** Collapse or expand one parent; a new set (React state). */
export function toggleCollapsed(collapsed: ReadonlySet<string>, id: string): Set<string> {
  const next = new Set(collapsed);
  if (next.has(id)) next.delete(id); else next.add(id);
  return next;
}

// ── Deleting a parent ───────────────────────────────────────────────────────────────────────────────────────────────────────────

type Translator = (s: string, p?: Record<string, string | number>) => string;
const fill: Translator = (s, p) => (p ? s.replace(/\{(\w+)\}/g, (m, k) => (k in p ? String(p[k]) : m)) : s);

/** What the server does with the descendants: `null` = the plain DELETE (no `children` parameter). */
export type ChildrenChoice = "delete" | "detach" | null;

/** The path of the DELETE for a choice. */
export function chatDeletePath(id: string, children: ChildrenChoice): string {
  const base = `/api/chats/${encodeURIComponent(id)}`;
  return children ? `${base}?children=${children}` : base;
}

/** The plain question before deleting a chat without known children. */
export function chatDeleteQuestion(t: Translator = fill): string {
  return t("Delete chat? History, attachments, and artifacts will be permanently removed.");
}

/**
 * The question before deleting a chat WITH children: the box decides (ticked = delete them too, not ticked = keep them; they move up
 * one level). `n` from the server (409 HAS_CHILDREN) or from the list; `null` = unknown, then without a number, never a guessed 0.
 */
export function childDeleteQuestion(n: number | null, t: Translator = fill): { text: string; box: string } {
  const text = n === null
    ? t("Delete chat? History, attachments, and artifacts will be permanently removed. It has child chats: keep them (they move up one level) or delete them too.")
    : n === 1
      ? t("Delete chat? History, attachments, and artifacts will be permanently removed. It has 1 child chat: keep it (it moves up one level) or delete it too.")
      : t("Delete chat? History, attachments, and artifacts will be permanently removed. It has {n} child chats: keep them (they move up one level) or delete them too.", { n });
  const box = n === 1 ? t("Also delete the child chat") : t("Also delete the child chats");
  return { text, box };
}

/** The number in a 409 HAS_CHILDREN, or `undefined` if the error is something else. `null` = HAS_CHILDREN without a readable number. */
export function hasChildrenError(e: unknown): number | null | undefined {
  const f = e as { code?: unknown; children?: unknown } | null;
  if (!f || f.code !== "HAS_CHILDREN") return undefined;
  const n = f.children;
  return typeof n === "number" && Number.isInteger(n) && n >= 0 ? n : null;
}

/** `deleted`: the ids the server reports as deleted (`{deleted: [...]}`, archived descendants included); empty if it named none. */
export type ChatDeleteResult = { status: "deleted"; children: ChildrenChoice; deleted: string[] } | { status: "aborted" };
const deletedIds = (body: unknown): string[] => {
  const d = (body as { deleted?: unknown } | null)?.deleted;
  return Array.isArray(d) ? d.filter((x): x is string => typeof x === "string") : [];
};

/**
 * The "Delete" flow of a chat. `known` = how many descendants the LIST knows (`chatDescendants`): with any, ONE question with the box
 * (without a number: the list does not see archived descendants), and the DELETE carries the choice. Without, the plain question and the plain DELETE; if the server answers 409 HAS_CHILDREN (children the
 * list does not show: archived, another project), the question with the box follows, with the SERVER's number, and the DELETE is sent
 * again with the choice. The plain DELETE never deletes children (the server refuses), so nothing goes without having been asked.
 * Any other error throws (the caller shows it).
 *
 * `ask(text, box)`: `box === null` ⇒ a plain yes/no, the answer's `box` is ignored; otherwise `{ box: true }` = ticked. `null` = cancelled.
 */
export async function chatDeleteProcedure(
  id: string,
  { known, ask, erase, t = fill }: {
    known: number;
    ask: (text: string, box: string | null) => Promise<{ box: boolean } | null>;
    erase: (path: string) => Promise<unknown>;
    t?: Translator;
  },
): Promise<ChatDeleteResult> {
  const withChildren = async (n: number | null): Promise<ChatDeleteResult> => {
    const q = childDeleteQuestion(n, t);
    const a = await ask(q.text, q.box);
    if (!a) return { status: "aborted" };
    const children: ChildrenChoice = a.box ? "delete" : "detach";
    const body = await erase(chatDeletePath(id, children));
    return { status: "deleted", children, deleted: deletedIds(body) };
  };
  // The list's number is not the server's (archived descendants are not in it, and `?children=delete` takes them too): the
  // question then names no number.
  if (known > 0) return withChildren(null);
  if (!(await ask(chatDeleteQuestion(t), null))) return { status: "aborted" };
  let body: unknown;
  try {
    body = await erase(chatDeletePath(id, null));
  } catch (e) {
    const n = hasChildrenError(e);
    if (n === undefined) throw e;
    return withChildren(n);
  }
  return { status: "deleted", children: null, deleted: deletedIds(body) };
}
