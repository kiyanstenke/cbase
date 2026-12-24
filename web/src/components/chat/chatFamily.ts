// The tree of the open chat (`GET /api/chats/:id/tree`, lib/api/chat-tree.ts) for the section "Child chats" of the right bar. Read ONCE
// in ChatRightSidebar, because the rail asks it too: without a second member there is no button.
//
// Only a chat with a family is asked for: its own row names a parent, or a chat of the list names it as one. For every other chat there is
// no request and no button. The answer still decides: the child chat of a graph workflow names a parent and stands in no tree.
//
// Read again with the chat list: whatever reloads the list (a chat created, reported, archived, deleted, the window back in front)
// hands in a new `chats`, so the section never needs a list of events of its own. Only what the list does not reload for is
// listened to here: a member starts or ends a run, and the stream comes back after a gap. Bundled, as the lists are.
import { useEffect, useRef, useState } from "react";
import { loadChatTree, subscribeGlobalEvents, type Chat, type ChatTreeMember } from "@/lib/api";
import { bundler } from "@/lib/archive";
import { useRead, type Read } from "@/lib/useRead";

export type ChatFamily = Read<ChatTreeMember[]>;
const NONE: ChatTreeMember[] = [];

/** `own`: the row of the open chat, also one the list does not carry (archived); absent = not known yet. */
export function useChatFamily(chatId: string | null, chats: readonly Chat[], own: Chat | null | undefined): ChatFamily {
  const row = own?.id === chatId ? own : null;
  const place = row?.parentChatId || chats.some((c) => c.parentChatId === chatId) ? chatId : null;
  const read = useRead(place, () => loadChatTree(place as string), "tree");
  // Another chat of the same tree has the same answer: it stands until the new one is there, and neither button nor rows blink.
  // A chat known to have no family is a tree of none; an unknown one claims nothing.
  const value = place === null ? (row ? NONE : null) : read.value ?? (read.old?.some((m) => m.id === chatId) ? read.old : null);
  const tree: ChatFamily = { ...read, value };
  const now = useRef(tree);
  now.current = tree;
  const [reload] = useState(() => bundler(() => { void now.current.load(); }));
  const listed = useRef({ chats, place });
  useEffect(() => {
    const before = listed.current;
    listed.current = { chats, place };
    if (before.chats !== chats && before.place === place) reload.nudge(); // another place is read anyway (useRead)
  }, [chats, place, reload]);
  useEffect(() => {
    let replayed = true; // a late subscriber gets the current "init" at once: nothing was missed
    const off = subscribeGlobalEvents((evt) => {
      const members = now.current.value ?? [];
      if (evt.type === "init" ? !replayed : evt.type === "run" && members.length > 1 && members.some((m) => m.id === evt.chatId)) reload.nudge();
    });
    replayed = false;
    return () => { off(); reload.abort(); };
  }, [reload]);
  return tree;
}

/** Whether the bar offers the section: a tree with more than one member, or one that could not be read: that is not "none". */
export const showsFamily = (tree: Pick<ChatFamily, "value" | "reason">): boolean =>
  tree.value === null ? tree.reason !== "" : tree.value.length > 1;
