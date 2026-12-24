// The tree of the open chat (`GET /api/chats/:id/tree`, lib/api/chat-tree.ts) for the section "Child chats" of the right bar. Read ONCE
// in ChatRightSidebar, because the rail asks it too: without a second member there is no button.
//
// Read again with the chat list: whatever reloads the list (a chat created, reported, archived, deleted, the window back in front)
// hands in a new `chats`, so the section never needs a list of events of its own. Only what the list does not reload for is
// listened to here: a member starts or ends a run, and the stream comes back after a gap. Bundled, as the lists are.
import { useEffect, useRef, useState } from "react";
import { loadChatTree, subscribeGlobalEvents, type Chat, type ChatTreeMember } from "@/lib/api";
import { bundler } from "@/lib/archive";
import { useRead, type Read } from "@/lib/useRead";

export type ChatFamily = Read<ChatTreeMember[]>;

export function useChatFamily(chatId: string | null, chats: readonly Chat[]): ChatFamily {
  const read = useRead(chatId, () => loadChatTree(chatId as string), "tree");
  // Another chat of the same tree has the same answer: it stands until the new one is there, and neither button nor rows blink.
  const tree: ChatFamily = { ...read, value: read.value ?? (read.old?.some((m) => m.id === chatId) ? read.old : null) };
  const now = useRef(tree);
  now.current = tree;
  const [reload] = useState(() => bundler(() => { void now.current.load(); }));
  const listed = useRef(chats);
  useEffect(() => {
    if (listed.current === chats) return;
    listed.current = chats;
    reload.nudge();
  }, [chats, reload]);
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
