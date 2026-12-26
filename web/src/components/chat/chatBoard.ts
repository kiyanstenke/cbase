// The board of the open chat's tree (`GET /api/chats/:id/board`, lib/api/board.ts): read in ONE place for the tab (chat/BoardView.tsx)
// and for whoever else shows something of it; called once in ChatPane.
//
// Asked for only where there may be something to show: the chat's row says its tree has a board, an event of one was heard, or the tab is
// open. Every other chat costs no request. Read again, bundled: after an event about a state newer than the one that stands here, after a
// gap of the stream, while the tab is in front with the chat list (a chat was added, renamed, archived: it can be chosen here), and when the
// chat has another place in the trees than before: moved out, what stands here is the board of others, and none of its events says so.
import { useCallback, useEffect, useRef, useState } from "react";
import { boardEventOf, loadBoard, subscribeGlobalEvents, type Board, type BoardWritten, type Chat } from "@/lib/api";
import { bundler } from "@/lib/archive";
import { withWritten, withoutEntry } from "@/lib/board";
import { useRead } from "@/lib/useRead";
import { BOARD } from "@/lib/chat-tabs";
import { chatTop } from "@/lib/chat-tree";
import type { ChatTabsState } from "@/components/chat/chatTabs";

export type ChatBoard = {
  /** `null` = not read (`reason` says why, "" while it is on its way), never "nothing there". */
  value: Board | null;
  reason: string;
  byHand: boolean;
  /** This chat cannot have one: an older server, or a chat of a workflow in the background. */
  none: boolean;
  again: () => void;
  /** After a change of one's own on the board of `rootId`: it stands at once, and what else it moved is read, a failure is told. Nothing if
   *  another tree is open by now. */
  wrote: (rootId: string, change: BoardOwnChange) => void;
};
/** The entry as it was written, one put into the trash, or `null`: something else (the trash). */
export type BoardOwnChange = Pick<BoardWritten, "entry" | "version"> | { deleted: string } | null;
type Answer = { board: Board | null };

export function useChatBoard(chatId: string | null, chat: Chat | undefined, chats: readonly Chat[], tabs: Pick<ChatTabsState, "status" | "boardVisible">): ChatBoard {
  const [heard, setHeard] = useState<string | null>(null);
  const place = chatId && ((chat?.id === chatId && chat.board) || heard === chatId || tabs.status.views.includes(BOARD)) ? chatId : null;
  // In a box: `null` as an answer ("there is none") is not "not read".
  const read = useRead<Answer>(place, async () => ({ board: await loadBoard(place as string) }), "board");
  // Another chat of the same tree has the same board: it stands until the answer is there.
  const board = place === null ? null : read.value ? read.value.board : read.old?.board?.members.some((m) => m.id === chatId) ? read.old.board : null;
  const now = useRef({ chatId, place, board, load: read.load });
  now.current = { chatId, place, board, load: read.load };
  const [reload] = useState(() => bundler(() => { void now.current.load(); }));
  useEffect(() => {
    let replayed = true; // a late subscriber gets the current "init" at once: nothing was missed
    const off = subscribeGlobalEvents((evt) => {
      const n = now.current, told = boardEventOf(evt);
      if (evt.type === "init") { if (!replayed && n.place) reload.nudge(); return; }
      if (!told || !n.chatId || !told.chatIds.includes(n.chatId)) return;
      if (!n.place) setHeard(n.chatId); // read by `useRead`, it is another place now
      else if (n.board?.rootId !== told.rootId || n.board.version < told.version) reload.nudge();
    });
    replayed = false;
    return () => { off(); reload.abort(); };
  }, [reload]);
  useEffect(() => { if (tabs.boardVisible && now.current.board) reload.nudge(); }, [chats, tabs.boardVisible, reload]);
  // An own move shows in the chat's row, one with a chat above it only at the top.
  const listed = chatId !== null && chat?.id === chatId, top = listed ? chatTop(chats, chatId) : "", marked = listed && Boolean(chat.board);
  const tree = useRef({ chatId, top, marked });
  useEffect(() => {
    const before = tree.current;
    if (!listed) return;
    tree.current = { chatId, top, marked };
    if (before.chatId !== chatId || !before.top || (before.top === top && !(before.marked && !marked))) return;
    setHeard(null);
    if (now.current.place) reload.nudge();
  }, [chatId, listed, top, marked, reload]);
  const { change, again } = read;
  const wrote = useCallback((rootId: string, made: BoardOwnChange) => {
    const shown = now.current.board;
    if (shown && shown.rootId !== rootId) return;
    if (made) change((old) => (old.board?.rootId === rootId ? { board: "deleted" in made ? withoutEntry(old.board, made.deleted) : withWritten(old.board, made) } : old));
    void again();
  }, [change, again]);
  return {
    value: board, reason: read.reason, byHand: read.byHand, none: Boolean(read.value && !read.value.board),
    again: useCallback(() => { void again(); }, [again]), wrote,
  };
}
