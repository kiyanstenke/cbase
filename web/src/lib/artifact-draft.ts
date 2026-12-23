// The unsaved text of an artifact, remembered in localStorage under the FILE's name (owner chat or folder, and path) so that a reload of
// the page or a view mounted anew brings it back: `base`/`sha` = the state it was made on, `content` = the text. Whoever reads it compares
// it with the disk (lib/file-status.ts `withDraft`). Saved or discarded it is removed. A full or blocked store remembers nothing — the
// text then lives as long as its editor, as before.
export type ArtifactDraft = { base: string; sha: string; content: string };
export const ARTIFACT_DRAFT_PREFIX = "cbase-artifact-draft:";

export function readArtifactDraft(id: string): ArtifactDraft | null {
  try {
    const d = JSON.parse(localStorage.getItem(ARTIFACT_DRAFT_PREFIX + id) ?? "null");
    return d && typeof d.base === "string" && typeof d.sha === "string" && typeof d.content === "string" ? d : null;
  } catch { return null; }
}
export function writeArtifactDraft(id: string, draft: ArtifactDraft | null): void {
  try {
    if (draft) localStorage.setItem(ARTIFACT_DRAFT_PREFIX + id, JSON.stringify(draft));
    else localStorage.removeItem(ARTIFACT_DRAFT_PREFIX + id);
  } catch {
    // Not an older text under the same name: it would come back as if it were the last one.
    if (draft) writeArtifactDraft(id, null);
  }
}
