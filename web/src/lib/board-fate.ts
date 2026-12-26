// What happens to the board of a tree when one of its chats is deleted, put into the archive or moved out: the sentences the questions
// before it say. Pure; who reads the board and the tree is chat/BoardFate.tsx. Rules of the server (server/backend/electron/server/board/):
//   - the board belongs to the TOPMOST chat. With it it is deleted, also when the child chats are kept, and with it it is archived: then it
//     can only be read;
//   - an unfinished task of a chat that leaves the tree (deleted, moved to another folder or project) becomes free; what it wrote stays;
//   - an unfinished task of a chat in the archive stays its own, and any other chat may take it over.
// What was not read is said without a number, never as "none".
import { addressOf } from "@/lib/board";
import { chatDescendants } from "@/lib/chat-tree";
import type { Board, ChatTreeMember } from "@/lib/api";

export interface BoardFate {
  /** The board belongs to this chat. */
  root: boolean;
  entries: number | null;
  /** Unfinished tasks of this chat, and those of the chats below it. */
  own: number | null;
  below: number | null;
  /** There are chats below it. */
  children: boolean | null;
}
type Read<V> = V | undefined;
type T = (key: string, params?: Record<string, string | number>) => string;

/** `board`, `tree`: `undefined` = could not be read. `null` as the answer: nothing of a board is touched. */
export function boardFate(chat: { id: string; parentChatId?: string | null }, board: Read<Board | null>, tree: Read<readonly ChatTreeMember[]>): BoardFate | null {
  if (board === null || board?.entries.length === 0) return null;
  const below = tree?.some((m) => m.id === chat.id) ? new Set(chatDescendants(tree, chat.id)) : null;
  const tasks = (mine: (id: string) => boolean): number | null =>
    (board ? board.entries.filter((e) => e.status !== null && e.status !== "done" && e.assignee?.kind === "chat" && mine(addressOf(e.assignee).slice("chat:".length))).length : null);
  return {
    root: board ? board.rootId === chat.id : !chat.parentChatId, entries: board ? board.entries.length : null,
    own: tasks((id) => id === chat.id), below: below && tasks((id) => below.has(id)), children: below && below.size > 0,
  };
}

const join = (...parts: string[]) => parts.filter(Boolean).join(" ");
const sum = (a: number | null, b: number | null) => (a === null || b === null ? null : a + b);
const freed = (n: number | null, t: T) =>
  (n === null ? t("Its unfinished tasks on the board become free.") : n === 0 ? "" : n === 1 ? t("1 unfinished task on the board becomes free.") : t("{n} unfinished tasks on the board become free.", { n }));

export function deleteSentence(f: BoardFate, t: T): string {
  if (f.root) return join(
    f.entries === null ? t("Its board is deleted with it.") : f.entries === 1 ? t("Its board with 1 entry is deleted with it.") : t("Its board with {n} entries is deleted with it.", { n: f.entries }),
    f.children === false ? "" : t("That also happens if you keep the child chats."),
  );
  return join(
    t("The board stays, with what this chat wrote on it."), freed(f.own, t),
    f.children === false || f.below === 0 ? "" : f.below === null ? t("If its child chats are deleted too, so do theirs.")
      : f.below === 1 ? t("If its child chats are deleted too, 1 task of theirs becomes free as well.") : t("If its child chats are deleted too, {n} tasks of theirs become free as well.", { n: f.below }),
  );
}
/** "" = nothing to say. */
export function archiveSentence(f: BoardFate, t: T): string {
  if (f.root) return t("Its board can then only be read.");
  const n = sum(f.own, f.below);
  return n === null ? t("Its unfinished tasks on the board stay with it; other chats can take them over.")
    : n === 0 ? "" : n === 1 ? t("1 unfinished task on the board stays with it; another chat can take it over.") : t("{n} unfinished tasks on the board stay with it; other chats can take them over.", { n });
}
/** `boards`: what the server counts on the folder (`GET /api/chat-folders/:id/archive`), the topmost chats in it with a board. */
export const folderDeleteSentence = (boards: readonly unknown[], t: T): string =>
  (boards.length === 0 ? "" : boards.length === 1 ? t("1 board is deleted with the folder.") : t("{n} boards are deleted with the folder.", { n: boards.length }));
/** `null` = the server's count failed. */
export const folderArchiveSentence = (boards: readonly unknown[] | null, t: T): string =>
  (boards === null ? t("Boards in it, if any, can then only be read.")
    : boards.length === 0 ? "" : boards.length === 1 ? t("1 board in it can then only be read.") : t("{n} boards in it can then only be read.", { n: boards.length }));
/** Only for a chat below another one: the topmost takes its board along. */
export const moveSentence = (f: BoardFate, t: T): string =>
  join(t("It then leaves the tree it was started in, and with it the board."), f.children ? t("Its child chats go with it.") : "", freed(sum(f.own, f.below), t));
