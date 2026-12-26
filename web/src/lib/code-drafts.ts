// The unsaved text of the Files page (Coding → Files), remembered per target and path, so that it survives a page load: a reload, the closed
// window, and the jumps that load the page themselves (lib/chat-jump.ts). The form and its cap are those of the code tabs in the chat
// (lib/chat-tabs.ts), whose drafts belong to the chat (chat/chatTabs.ts). Written and forgotten by components/CodePane.tsx.
import { readDraft, writeDraft, type FileDraft } from "@/lib/chat-tabs";

/** `<prefix><apiBase>|<instance>|<path>`; the drafts of a deleted copy go with its groups (lib/view-status.ts `orphanedKey`). */
export const CODE_DRAFT_PREFIX = "cbase-code-draft:";
export interface DraftStore {
  read: (path: string) => FileDraft | null;
  /** null forgets it. false = not remembered (too large, storage full): then an older one is gone too, it would be stale. */
  write: (path: string, d: FileDraft | null) => boolean;
}
export function codeDrafts(apiBase: string, instance: string | null): DraftStore {
  const key = (path: string) => `${CODE_DRAFT_PREFIX}${apiBase}|${instance ?? ""}|${path}`;
  return {
    read: (path) => { try { return readDraft(localStorage.getItem(key(path))); } catch { return null; } },
    write: (path, d) => {
      const text = d && writeDraft(d);
      try { if (text) { localStorage.setItem(key(path), text); return true; } } catch { /* full */ }
      try { localStorage.removeItem(key(path)); } catch { /* without storage nothing is remembered */ }
      return !d;
    },
  };
}
