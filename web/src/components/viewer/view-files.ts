// The files of a view tab's root as one flat list of paths, for the path bar's sheets (components/viewer/ViewCrumbs.tsx) and the tree in the
// middle (components/viewer/FilesBeside.tsx):
//   output    the chat's output location, from the outputs store (components/chat/outputsStore.ts; the right bar reads the same list)
//   artifact  the chat's artifacts (`GET /api/chats/:id/artifacts`, the neighbour chats' ones included), read again on every nudge of the
//             chat (turn end, a save); a neighbour chat's artifact (`from`) lists only that chat's files
//   context   no list (null): its segments stay plain text
import { useEffect, useSyncExternalStore } from "react";
import { api } from "@/lib/api";
import type { ChatArtifact } from "@/components/ArtifactBrowser";
import { useOutputs } from "@/components/chat/outputsStore";
import type { ViewSource } from "@/lib/viewer/source";

type Artifacts = { list: ChatArtifact[] | null; nudge: number };
const NONE: Artifacts = Object.freeze({ list: null, nudge: -1 }) as Artifacts;
const lists = new Map<string, Artifacts>();
const pending = new Map<string, number>();
const listeners = new Set<() => void>();
const subscription = (h: () => void) => { listeners.add(h); return () => { listeners.delete(h); }; };

async function loadArtifacts(chatId: string, nudge: number, force = false) {
  if ((!force && (lists.get(chatId)?.nudge ?? -1) >= nudge) || pending.get(chatId) === nudge) return;
  pending.set(chatId, nudge);
  try {
    const list = await api<ChatArtifact[]>(`/api/chats/${chatId}/artifacts`);
    lists.set(chatId, { list: Array.isArray(list) ? list : [], nudge });
  } catch {
    lists.set(chatId, { list: lists.get(chatId)?.list ?? [], nudge });
  } finally {
    pending.delete(chatId);
    for (const h of listeners) h();
  }
}

/** The chat's artifacts (null while loading); read again when `nudge` moves on, and with `fresh` once when the reader mounts (the tree in
 *  the middle: an upload or a save in the right bar moves no nudge). */
export function useChatArtifacts(chatId: string | null, nudge: number, fresh = false): ChatArtifact[] | null {
  const s = useSyncExternalStore(subscription, () => (chatId ? lists.get(chatId) ?? NONE : NONE), () => NONE);
  useEffect(() => { if (chatId && fresh) void loadArtifacts(chatId, nudge, true); }, [chatId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (chatId) void loadArtifacts(chatId, nudge); }, [chatId, nudge]);
  return s.list;
}

/** The chat a listed artifact belongs to when it is a neighbour chat's (its `from` in a view source), else undefined. */
export const artifactOwner = (a: ChatArtifact, chatId: string) => (a.chatId && a.chatId !== chatId ? a.chatId : undefined);

/** The view source of a listed artifact of chat `chatId`. */
export function artifactSource(chatId: string, a: ChatArtifact): ViewSource {
  const from = artifactOwner(a, chatId);
  return from ? { type: "artifact", chatId, path: a.path, from } : { type: "artifact", chatId, path: a.path };
}

/** Every path of the source's root, or null (still loading; a context folder has no list). */
export function useRootPaths(source: ViewSource, nudge: number): string[] | null {
  const outputs = useOutputs(source.type === "output" ? source.chatId : null);
  const artifacts = useChatArtifacts(source.type === "artifact" ? source.chatId : null, nudge);
  if (source.type === "output") return outputs.list ? outputs.list.entries.map((e) => e.path) : null;
  if (source.type === "artifact") return artifacts ? artifacts.filter((a) => artifactOwner(a, source.chatId) === source.from).map((a) => a.path) : null;
  return null;
}
