"use client";

// The chat list and its folders, for one workspace. Another workspace starts anew in the same frame: neither the rows of the one before
// nor its "was read" stand under it, and an answer for a workspace that was left changes nothing.
import { useCallback, useMemo, useRef, useState } from "react";
import { api, type Chat, type ChatFolder } from "@/lib/api";
import { changesSince, newest } from "@/lib/newest";

/** Whether a list was ever read and why not: an unread list never says "No chats yet." */
export type ListsRead = Record<"chats" | "folders", { value: true | null; reason: string }>;
type Lists = { wsId: string; chats: Chat[]; folders: ChatFolder[]; read: ListsRead };
const unread = (wsId: string): Lists => ({ wsId, chats: [], folders: [], read: { chats: { value: null, reason: "" }, folders: { value: null, reason: "" } } });

export function useChatLists(wsId: string) {
  const [held, setHeld] = useState(() => unread(wsId));
  const nothing = useMemo(() => unread(wsId), [wsId]);
  const lists = held.wsId === wsId ? held : nothing;
  const here = useRef(wsId);
  here.current = wsId;
  const put = useCallback((ws: string, change: (l: Lists) => Lists) => {
    if (here.current === ws) setHeld((l) => change(l.wsId === ws ? l : unread(ws)));
  }, []);
  const failed = useCallback((ws: string, list: "chats" | "folders", e: unknown) => put(ws, (l) => (
    { ...l, read: { ...l.read, [list]: { ...l.read[list], reason: String((e as Error)?.message || e) } } })), [put]);
  // A change to a row on the spot (title, goal, instance …) is also made to the list that is just on its way (`loadList`).
  const [rowChanges] = useState(changesSince<Chat[]>);
  const setChats = useCallback<React.Dispatch<React.SetStateAction<Chat[]>>>((a) => {
    const change = typeof a === "function" ? a : () => a;
    rowChanges.made(change);
    put(here.current, (l) => ({ ...l, chats: change(l.chats) }));
  }, [rowChanges, put]);
  // Focus, event stream and every change ask anew; an older answer that arrives last would bring back the old names (lib/newest.ts).
  const [newestFolders] = useState(newest), [newestChats] = useState(newest);
  const loadFolders = useCallback(async () => {
    const applies = newestFolders();
    const list = await api<ChatFolder[]>(`/api/chat-folders?workspaceId=${encodeURIComponent(wsId)}`).catch((e) => { failed(wsId, "folders", e); throw e; });
    if (applies()) put(wsId, (l) => ({ ...l, folders: list, read: { ...l.read, folders: { value: true, reason: "" } } }));
    return list;
  }, [wsId, newestFolders, put, failed]);
  // Chats and folders belong together: a half-updated list would briefly show chats outside their folder. An error loading the
  // folders must not drag the chat list down with it.
  const loadList = useCallback(async () => {
    const applies = newestChats(), changed = rowChanges.asked();
    let list: Chat[] = [];
    try {
      [list] = await Promise.all([
        api<Chat[]>(`/api/chats?workspaceId=${encodeURIComponent(wsId)}`),
        loadFolders().catch(console.error),
      ]);
    } catch (e) { failed(wsId, "chats", e); throw e; } finally { list = changed(list); }
    if (applies()) put(wsId, (l) => ({ ...l, chats: list, read: { ...l.read, chats: { value: true, reason: "" } } }));
    return list;
  }, [wsId, loadFolders, newestChats, rowChanges, put, failed]);
  return { chats: lists.chats, setChats, folders: lists.folders, listsRead: lists.read, loadFolders, loadList };
}
