// The unsaved text of an artifact, remembered in localStorage under the FILE's name (owner and path; the owner is a chat's id or
// `folder/<id>` for a chat folder's context) so that a reload of the page or a view mounted anew brings it back: `base`/`sha` = the state
// it was made on, `content` = the text. Whoever reads it compares it with the disk (lib/file-status.ts `withDraft`). Saved or discarded it
// is removed. A full or blocked store remembers nothing — the text then lives as long as its editor, as before.
//
// Kept like the drafts of the code tabs (lib/chat-tabs.ts): they outlive signing out, and go with their chat — at once when it is deleted
// here (`forgetArtifactDrafts`), otherwise by the cleanup once per session (`cleanupCandidates`).
import { ARTIFACT_DRAFT_PREFIX } from "@/lib/chat-tabs";

/** `crlf`, `mime`: how the file is written and shown when it is gone and only the draft is left. */
export type ArtifactDraft = { base: string; sha: string; content: string; crlf?: boolean; mime?: string };

let version = 0;
const listeners = new Set<() => void>();
const changed = () => { version++; for (const h of listeners) h(); };
/** For `useSyncExternalStore`: moves on with every change of the remembered drafts in this window. */
export const artifactDraftsVersion = () => version;
export const onArtifactDrafts = (h: () => void) => { listeners.add(h); return () => { listeners.delete(h); }; };

export function readArtifactDraft(id: string): ArtifactDraft | null {
  try {
    const d = JSON.parse(localStorage.getItem(ARTIFACT_DRAFT_PREFIX + id) ?? "null");
    return d && typeof d.base === "string" && typeof d.sha === "string" && typeof d.content === "string" ? d : null;
  } catch { return null; }
}

// Deleted owners of this session: an editor that is still closing must not bring its text back.
const gone = new Set<string>();
const ownerOf = (id: string) => id.slice(0, id.indexOf(":"));

export function writeArtifactDraft(id: string, draft: ArtifactDraft | null): void {
  const key = ARTIFACT_DRAFT_PREFIX + id;
  try {
    if (draft && !gone.has(ownerOf(id))) localStorage.setItem(key, JSON.stringify(draft));
    else if (localStorage.getItem(key) === null) return;
    else localStorage.removeItem(key);
  } catch {
    // Not an older text under the same name: it would come back as if it were the last one.
    if (draft) writeArtifactDraft(id, null);
    return;
  }
  changed();
}

/** The paths of an owner's files with unsaved text. */
export function artifactDraftPaths(owner: string): string[] {
  const prefix = `${ARTIFACT_DRAFT_PREFIX}${owner}:`, out: string[] = [];
  try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k?.startsWith(prefix)) out.push(k.slice(prefix.length)); } } catch { /* a blocked store holds none */ }
  return out.sort();
}

/** The chat or folder was deleted: its unsaved texts go with it. */
export function forgetArtifactDrafts(owner: string): void {
  gone.add(owner);
  for (const path of artifactDraftPaths(owner)) writeArtifactDraft(`${owner}:${path}`, null);
}
