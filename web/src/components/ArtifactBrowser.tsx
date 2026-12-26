"use client";

// Artifacts as a FILE SYSTEM instead of a flat list: the sidebar is ONLY the tree — folders to expand and collapse, files to
// open — and the file itself appears large in a modal in the middle of the screen.
//
// Artifacts of shared chats (same chat folder, `own === false`) sit under a folder of their own per origin chat. Otherwise
// two "plan.md" would lie side by side indistinguishably.
import { SharePanel } from "@/components/viewer/SharePanel";
import type { ViewSource } from "@/lib/viewer/source";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { Markdown } from "@/components/Markdown";
import { MarkdownEditor } from "@/components/MarkdownEditor";
import { useT } from "@/lib/i18n";
import { ghost, primary, quietDanger, useFlat } from "@/components/CbKit";
import { RoomContext, isTopRoom, useModalRoom } from "@/lib/modal-room";
import { fmtSize } from "@/lib/chat-format";
import { Format, Live } from "@/components/viewer/lazy";
import { extensionOf, hasPreview, textKind, viewKind } from "@/lib/viewer/kind";
import { useViewerWindow } from "@/components/viewer/ViewerWindow";
import { isMarkdown } from "@/lib/md-preview";
import { lineEndingOf, norm, withDraft, withLineEnding, type LineEnding } from "@/lib/file-status";
import { readArtifactDraft, writeArtifactDraft, type ArtifactDraft } from "@/lib/artifact-draft";

export interface ChatArtifact {
  path: string;
  name: string;
  mime: string;
  size: number;
  createdAt: number;
  modifiedAt: number;
  sha256: string;
  // If the chat lives in a folder, the artifacts of the sibling chats are in the list too: own=false plus origin
  // (chatId/chatTitle). Foreign artifacts are read-only.
  chatId?: string;
  chatTitle?: string;
  own?: boolean;
  /** Deleted elsewhere while unsaved text stood in its window: the text stays, saving creates the file again. Set only by the client. */
  gone?: boolean;
}

export interface ChatArtifactContent extends ChatArtifact {
  offset: number;
  nextOffset: number | null;
  truncated: boolean;
  encoding: "utf8" | "base64";
  content: string;
  /** A text in another encoding than UTF-8: shown, not edited (the server would refuse to write over it). */
  readOnly?: boolean;
}

/** Reading the open file, beside its content: a failed reading is a state of its own and NEVER the content — the error's text would be
 *  editable, and a save would write it over the file. `missing`: there is no such file. "binary": it was read and is no text. */
export type ArtifactReading = "idle" | "loading" | "binary" | { error: string; missing: boolean };
export const failedReading = (e: unknown): ArtifactReading => ({ error: String((e as Error)?.message || e), missing: (e as { httpStatus?: number })?.httpStatus === 404 });

// An artifact is unique by chat origin + path — in a folder two chats can carry the same path (both "plan.md"), and the
// selection must not jump to the wrong file.
export const artifactKey = (a: { path: string; chatId?: string }) => `${a.chatId ?? ""}:${a.path}`;
/** Whether the file's text is read: every kind the viewer draws from text (lib/viewer/kind.ts), and an SVG, whose source can be edited. */
export const artifactIsText = (mime: string, path: string) => textKind(viewKind(path, mime)) || extensionOf(path) === "svg";

const svg = (children: React.ReactNode, size = 15) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    {children}
  </svg>
);
const ChevronIcon = ({ open }: { open: boolean }) => (
  <span className={`inline-flex transition-transform duration-150 ${open ? "rotate-90" : ""}`}>{svg(<path d="M9 18l6-6-6-6" />, 12)}</span>
);
const DirIcon = ({ open }: { open: boolean }) => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z" fill="currentColor" fillOpacity={open ? 0.28 : 0.14} />
  </svg>
);
// Shared artifacts sit under one node per NEIGHBOUR chat. It must differ from a real folder — else "Testplan" reads as a
// subdirectory instead of a chat.
const SharedChatIcon = () => svg(<><path d="M21 11.5a8.38 8.38 0 0 1-8.5 8.5 8.5 8.5 0 0 1-3.9-.9L3 21l1.9-5.6A8.5 8.5 0 1 1 21 11.5z" /></>, 14);
const FileIcon = ({ mime }: { mime: string }) => {
  if (mime.startsWith("image/")) return svg(<><rect x="3" y="4" width="18" height="16" rx="2" /><circle cx="9" cy="10" r="1.6" /><path d="m5 18 5-5 4 4 2-2 3 3" /></>, 14);
  if (mime === "application/pdf") return svg(<><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5z" /><path d="M14 3v5h5" /><path d="M9 15h6" /></>, 14);
  return svg(<><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5z" /><path d="M14 3v5h5" /><path d="M9 13h6" /><path d="M9 17h4" /></>, 14);
};

// ── Tree ──────────────────────────────────────────────────────────────────────
type TreeNode =
  | { kind: "dir"; key: string; name: string; children: TreeNode[]; files: number; shared?: string }
  | { kind: "file"; key: string; name: string; artifact: ChatArtifact };

// Fold paths ("a/b/c.md") into nested nodes. `prefix` keeps the keys of the shared trees apart — else "uploads" of two chats
// would collide.
//
// IMPORTANT: only `rest` (the path not yet consumed) travels through the recursion; the artifact itself stays UNCHANGED. A copy
// with a shortened path would be fatal: the node would carry "01-login.md" instead of "issues/01-login.md" — the server would
// not find the file, and the selection could never be matched against the list.
interface Pending { artifact: ChatArtifact; rest: string }

function buildTree(items: Pending[], prefix: string): TreeNode[] {
  const dirs = new Map<string, { node: Extract<TreeNode, { kind: "dir" }>; items: Pending[] }>();
  const files: TreeNode[] = [];
  for (const item of items) {
    const parts = item.rest.split("/");
    if (parts.length === 1) {
      files.push({ kind: "file", key: artifactKey(item.artifact), name: parts[0], artifact: item.artifact });
      continue;
    }
    const head = parts[0];
    const key = `${prefix}${head}/`;
    let bucket = dirs.get(head);
    if (!bucket) {
      bucket = { node: { kind: "dir", key, name: head, children: [], files: 0 }, items: [] };
      dirs.set(head, bucket);
    }
    bucket.items.push({ artifact: item.artifact, rest: parts.slice(1).join("/") });
    bucket.node.files += 1;
  }
  const dirNodes = [...dirs.values()].map(({ node, items: inner }) => ({
    ...node,
    children: buildTree(inner, node.key),
  }));
  const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);
  return [...dirNodes.sort(byName), ...files.sort(byName)];
}

const pending = (items: ChatArtifact[]): Pending[] => items.map((artifact) => ({ artifact, rest: artifact.path }));

// Own artifacts at the root, foreign ones per origin chat in a folder of their own.
export function artifactTree(artifacts: ChatArtifact[], t: (s: string) => string): TreeNode[] {
  const own = artifacts.filter((a) => a.own !== false);
  const shared = new Map<string, ChatArtifact[]>();
  for (const a of artifacts) {
    if (a.own !== false) continue;
    const id = a.chatId ?? "";
    const bucket = shared.get(id);
    if (bucket) bucket.push(a); else shared.set(id, [a]);
  }
  const sharedNodes: TreeNode[] = [...shared.entries()].map(([id, items]) => ({
    kind: "dir" as const,
    key: `chat:${id}/`,
    name: items[0]?.chatTitle || t("Another chat"),
    children: buildTree(pending(items), `chat:${id}/`),
    files: items.length,
    shared: id,
  }));
  return [...buildTree(pending(own), ""), ...sharedNodes.sort((a, b) => a.name.localeCompare(b.name))];
}

/** All folder keys on the way to a file — so "show me this file" expands them. */
export function artifactDirPath(artifact: ChatArtifact): string[] {
  const prefix = artifact.own === false ? `chat:${artifact.chatId ?? ""}/` : "";
  const parts = artifact.path.split("/");
  const out: string[] = [];
  if (prefix) out.push(prefix);
  let current = prefix;
  for (const part of parts.slice(0, -1)) {
    current = `${current}${part}/`;
    out.push(current);
  }
  return out;
}

interface TreeProps {
  artifacts: ChatArtifact[];
  openDirs: Set<string>;
  onToggleDir: (key: string) => void;
  onOpenFile: (artifact: ChatArtifact) => void;
  selectedKey?: string | null;
  locale?: string;
  /** Jump to the origin chat, offered on the nodes of foreign chats. Without it such a node only expands and collapses (so the
   *  sidebar stays in the chat as it was). */
  onOpenChat?: (chatId: string) => void;
  /** Extra control at the end of a file row — e.g. delete in a folder context. It sits NEXT TO the open button, not inside it:
   *  a button in a button is invalid HTML and receives no touch on some platforms. */
  fileAction?: (artifact: ChatArtifact) => React.ReactNode;
}

export function ArtifactTree({ artifacts, openDirs, onToggleDir, onOpenFile, selectedKey, locale, onOpenChat, fileAction }: TreeProps) {
  const t = useT();
  const tree = useMemo(() => artifactTree(artifacts, t), [artifacts, t]);

  const rows = (nodes: TreeNode[], depth: number): React.ReactNode =>
    nodes.map((node) => {
      const pad = { paddingLeft: `${8 + depth * 13}px` };
      if (node.kind === "dir") {
        const open = openDirs.has(node.key);
        return (
          <div key={node.key}>
            {/* Row = container, buttons inside: the chat jump needs a surface of its own. */}
            <div style={pad} className="group flex items-center rounded-lg transition-colors hover:bg-hover">
              <button
                type="button"
                onClick={() => onToggleDir(node.key)}
                aria-expanded={open}
                className="flex min-w-0 flex-1 items-center gap-1.5 py-1.5 pr-1 text-left text-[12.5px] text-fg"
              >
                <span className="shrink-0 text-dim"><ChevronIcon open={open} /></span>
                <span className={`shrink-0 ${node.shared ? "text-accent" : "text-accent/80"}`}>
                  {node.shared ? <SharedChatIcon /> : <DirIcon open={open} />}
                </span>
                <span className="min-w-0 flex-1 truncate font-medium">{node.name}</span>
                <span className="shrink-0 tabular-nums text-[10px] text-dim">{node.files}</span>
              </button>
              {node.shared && onOpenChat ? (
                <button
                  type="button"
                  onClick={() => onOpenChat(node.shared as string)}
                  title={t("Open chat")}
                  aria-label={t("Open chat")}
                  className="mr-1 ml-1 grid h-6 w-6 shrink-0 place-items-center rounded-full text-dim opacity-0 transition-opacity hover:text-accent focus-visible:opacity-100 group-hover:opacity-100"
                >
                  {svg(<><path d="M5 12h13" /><path d="m12 5 7 7-7 7" /></>, 13)}
                </button>
              ) : (
                <span className="w-2 shrink-0" aria-hidden />
              )}
            </div>
            {open && rows(node.children, depth + 1)}
          </div>
        );
      }
      const selected = selectedKey === node.key;
      const extra = fileAction?.(node.artifact);
      return (
        <div
          key={node.key}
          style={pad}
          className={`group flex items-center rounded-lg transition-colors hover:bg-hover ${selected ? "bg-hover" : ""}`}
        >
          <button
            type="button"
            onClick={() => onOpenFile(node.artifact)}
            title={`${node.artifact.path} · ${fmtSize(node.artifact.size)}`}
            className={`flex min-w-0 flex-1 items-center gap-1.5 py-1.5 pr-1 text-left text-[12.5px] ${selected ? "text-fg" : "text-dim"}`}
          >
            <span className="w-3 shrink-0" aria-hidden />
            <span className="shrink-0 text-dim"><FileIcon mime={node.artifact.mime} /></span>
            <span className="min-w-0 flex-1 truncate font-mono text-[11.5px]">{node.name}</span>
            <span className="shrink-0 text-[10px] tabular-nums text-dim">{fmtSize(node.artifact.size)}</span>
          </button>
          {extra ? <span className="mr-1 ml-1 shrink-0">{extra}</span> : <span className="w-2 shrink-0" aria-hidden />}
        </div>
      );
    });

  if (!artifacts.length) return null;
  return (
    <div className="flex flex-col" role="tree" aria-label={t("Artifacts")} data-locale={locale}>
      {rows(tree, 0)}
    </div>
  );
}


/** The file of the chat's tab "Artifacts" with unsaved text, or null. Without the window's veil the tree and the chat list stay
 *  clickable while a draft is open — choosing another file or chat would drop it silently (review 2026-12-20). */
export const unsavedArtifact: { current: { key: string; path: string; forget: () => void } | null } = { current: null };
/** Whether the tab's unsaved text may go: yes without one or when the same file is chosen again, else the user decides. The same file is
 *  the same `artifactKey` — two chats of a folder can both hold a "plan.md". */
export async function leaveArtifact(question: (text: string) => Promise<boolean>, t: ReturnType<typeof useT>, next?: ChatArtifact): Promise<boolean> {
  const open = unsavedArtifact.current;
  if (!open || (next && artifactKey(next) === open.key)) return true;
  const ok = await question(t("Discard the unsaved changes to {name}?", { name: open.path }));
  if (ok) { open.forget(); unsavedArtifact.current = null; }
  return ok;
}

/** How the tree in the middle (components/viewer/FilesBeside.tsx) opens an artifact: the same way as the right bar's tree (ChatPane
 *  `selectArtifact`, which ChatPane puts here), in the tab "Artifacts" and editable there; null while no chat is mounted. */
export const artifactOpener: { current: ((artifact: ChatArtifact) => unknown) | null } = { current: null };
/** The artifact the tab "Artifacts" shows (`artifactKey`), for the tree in the middle to mark; null while none is in its place. */
let inFront: string | null = null;
const frontListeners = new Set<() => void>();
const putInFront = (k: string | null) => { if (inFront === k) return; inFront = k; for (const h of frontListeners) h(); };
export const useArtifactInFront = () => useSyncExternalStore((h) => { frontListeners.add(h); return () => { frontListeners.delete(h); }; }, () => inFront, () => null);

/** The chat's tab "Artifacts" without a file chosen (ops spec 2026-12-20 A1): where to choose one. */
export function ArtifactsEmpty({ slot }: { slot: HTMLElement | null }) {
  const t = useT();
  if (!slot) return null;
  return createPortal(
    <div className="grid min-h-0 flex-1 place-items-center p-6 text-center text-[12.5px] text-dim" data-artifacts-empty>
      {t("Choose a file in the tree on the left or in the Artifacts section of the right bar.")}
    </div>,
    slot,
  );
}

// ── Modal ─────────────────────────────────────────────────────────────────────
interface ModalProps {
  artifact: ChatArtifact;
  content: ChatArtifactContent | null;
  reading: ArtifactReading;
  /** "Try again" after a failed reading. */
  onReread: () => void;
  /** Download (Content-Disposition: attachment). */
  downloadUrl: string;
  /** Show in the window (image/PDF) — the same route with `inline=1`. */
  inlineUrl: string;
  /** An office document (slides, text, spreadsheet) as PDF, converted by the server: shown in the PDF viewer. */
  previewUrl?: string;
  onClose: () => void;
  /** Drawn IN this element instead of as a window over the page (ops spec 2026-12-20 A1: the chat's tab "Artifacts" in the middle):
   *  no veil, no window frame, no full screen; Escape does not close it. Saving, the modes and the close question stay the same. */
  slot?: HTMLElement | null;
  /** Save the file. If the function is MISSING the text is read-only — so foreign artifacts (neighbour chat in the same folder)
   *  stay what they are. `expectedSha256` is the state the work was based on; the server rejects with 409 if someone else wrote
   *  in the meantime, instead of overwriting silently. The NEW sha256 comes back — by it the window recognises which reloaded
   *  content is the one just saved and which is still the old one. The caller then passes file and content from
   *  `afterTheSave` in — NOT via a reload with `content = null`/`loading`: that made the editor give way to "Loading…" and be
   *  recreated (cursor, scroll position and undo were gone after every save). */
  onSave?: (text: string, expectedSha256: string) => Promise<string>;
  /** Under which name the unsaved text of this file is remembered over a reload of the page (lib/artifact-draft.ts); without one the
   *  file's address in the viewer (`viewer.source`) names it. */
  draftId?: string;
  /** The file viewer's hooks (spec "Datei-Viewer"); without them a Markdown file reads without images, links and the extras below. */
  viewer?: ArtifactViewer;
}

/** What the file window needs from its caller to be a viewer: the address of a file next to the open one (images), opening one in
 *  the window (links; false: not found), the file as a tab of the chat, the link to it, and loading beyond the 1 MiB preview. */
export type ArtifactViewer = {
  imageUrl: (path: string) => string;
  open: (path: string) => boolean;
  openAsTab?: () => void;
  linkFor?: (anchor: string | null) => string | null;
  /** The file's address for sharing it (components/viewer/SharePanel.tsx: signed-in or public link). */
  source?: ViewSource;
  /** Load the whole file (up to `FULL_MAX`); only offered while the content is truncated. */
  loadFull?: () => void;
};

/** The most a file is loaded for the preview on request ("Load anyway", E11). */
export const FULL_MAX = 20 * 1024 * 1024;

/** How a Markdown file is shown: rendered, as source (the editor of an own file), or both side by side. */
type Mode = "preview" | "source";

/** File and content AFTER a manual save — from the server's response and the text that was saved, without re-reading and
 *  without an intermediate step through `null`. The window recognises by it (same sha256 as the save response) that it gets its
 *  own state back, and leaves the editor alone. The origin (`chatId`, `chatTitle`, `own`) stays that of the open file — the
 *  server's response does not know it. Used by ChatPane and the folder view so both paths pass in the same state. */
export function afterTheSave(file: ChatArtifact, saved: ChatArtifact, text: string): { file: ChatArtifact; content: ChatArtifactContent } {
  const fresh: ChatArtifact = { ...file, ...saved, gone: undefined, chatId: file.chatId, chatTitle: file.chatTitle, own: file.own };
  return { file: fresh, content: { ...fresh, offset: 0, nextOffset: null, truncated: false, encoding: "utf8", content: text } };
}

const noImage = () => "";

// Is the text read as Markdown (large headings, markers hidden) or as bare source? Markdown and plain text yes, JSON/YAML/code
// no — there `**` and `#` mean nothing, and a rendering that swallows them would simply be wrong. Code without a type of its own is
// served as text/plain too, so plain text is what carries its name — or none (README).
const editsAsMarkdown = (mime: string, path: string) => mime.startsWith("text/markdown")
  || (mime.startsWith("text/plain") && ["", "txt", "text"].includes(extensionOf(path)));

export function ArtifactModal({ artifact, content, reading, onReread, downloadUrl, inlineUrl, previewUrl, onClose, slot, onSave, draftId: namedDraft, viewer }: ModalProps) {
  const inline = slot !== undefined;
  const loading = reading === "loading";
  const failed = typeof reading === "object" ? reading : null;
  const t = useT();
  const flat = useFlat();
  const win = useViewerWindow();
  const veil = useRef<HTMLDivElement>(null), windowSheet = useRef<HTMLDivElement>(null);
  const { shown, room, onKeyDown } = useModalRoom(veil, windowSheet, { active: !inline });
  // In the chat's Artifacts tab the file lives in a box of its own that only moves in and out of the tab's place: the place exists
  // only while the tab is in front, and drawing straight into it threw editor, diagrams and draft away on every switch to another tab
  // — coming back looked like a reload. The box stays (React keeps its tree while it is out of the page); LivePane takes up the
  // reading place again when it is back.
  const [host] = useState(() => (inline && typeof document !== "undefined" ? document.createElement("div") : null));
  useLayoutEffect(() => {
    if (!host) return;
    host.className = `cb-kit flex min-h-0 flex-1 flex-col text-fg${flat}`;
    host.setAttribute("data-artifact-inline", "");
    if (slot && host.parentNode !== slot) slot.appendChild(host);
    else if (!slot) host.remove();
  }, [host, slot, flat]);
  useEffect(() => () => host?.remove(), [host]);
  const shownKey = artifactKey(artifact);
  useEffect(() => { if (!inline || !slot) return; putInFront(shownKey); return () => putInFront(null); }, [inline, slot, shownKey]);
  const fullRef = useRef(false);
  fullRef.current = win.full;
  const markdownFile = editsAsMarkdown(artifact.mime, artifact.path) && (isMarkdown(artifact.path) || artifact.mime.startsWith("text/markdown"));
  // Every other format the viewer draws (spec "Datei-Viewer" E3): code, tables, trees, HTML, images, audio, video. PDF and office
  // documents keep their own views below; a kind without a view shows the read text or the download notice.
  const kind = viewKind(artifact.path, artifact.mime);
  const formatFile = !markdownFile && kind !== "markdown" && kind !== "none" && kind !== "pdf" && kind !== "office";
  const mediaFile = formatFile && !textKind(kind);
  // E16: an own, editable file opens in the editor as before; everything else rendered.
  const [mode, setMode] = useState<Mode>(() => (onSave ? "source" : "preview"));
  // The files this window came from by a link (Back).
  const trail = useRef<string[]>([]);
  const [missing, setMissing] = useState("");
  // There is NO switch between reading and editing: the text stands as it reads and can be touched. It is editable only when
  // the FULL content is present — a truncated copy (>1 MiB) would shrink the file to the preview on save.
  const editable = content?.encoding === "utf8" && !content.truncated && !content.readOnly ? content : null;
  const canEdit = !!onSave && !!editable && !loading;
  const [draft, setDraft] = useState("");
  const fileKey = artifactKey(artifact);
  // State the draft is based on. It decides "changed?" AND goes to the server as expectedSha256 — not the file's current state,
  // else a save would overwrite exactly the foreign change the check is meant to protect against. It names its file: in the one render
  // after a switch the state is still the previous file's, and that one must neither show, save nor be remembered as this one's.
  // Text as CodeMirror holds it (only "\n"); the file's line ending is kept beside it and restored on save (lib/file-status.ts).
  const [heldBase, setBase] = useState<{ key: string; sha: string; text: string; ending: LineEnding } | null>(null);
  const base = heldBase?.key === fileKey ? heldBase : null;
  // sha256 we expect from the server after a save. Until the expected state arrives, every incoming content is still the OLD
  // one and must not replace the text just saved.
  const [awaiting, setAwaiting] = useState("");
  // The file changed elsewhere WHILE unsaved text stood here. Set during reconciliation, not guessed from checksums — only
  // there is it known that an adoption was skipped because of open work.
  const [stale, setStale] = useState(false);
  // Beside the choice "Reload | Keep mine": the other version, to read.
  const [showTheirs, setShowTheirs] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedOnce, setSavedOnce] = useState(false);
  const [error, setError] = useState("");
  // Closing with unsaved text: instead of silently discarding (or silently saving) a line with the choice appears below the
  // header.
  const [askToClose, setCloseQuestions] = useState(false);
  const dirty = base !== null && draft !== base.text;
  // Deleted while its text stands here: the list says so, or the reading found no such file.
  const gone = artifact.gone === true || (failed?.missing === true && base !== null);
  // The unsaved text survives a reload of the page and a mount elsewhere (lib/artifact-draft.ts), under the file's name; saved or
  // discarded it is forgotten.
  const source = viewer?.source;
  const draftId = namedDraft ?? (source?.type === "artifact" ? `${source.from ?? source.chatId}:${source.path}` : null);
  const pending = useRef<{ id: string; draft: ArtifactDraft } | null>(null);
  const flushDraft = useCallback(() => {
    const p = pending.current;
    pending.current = null;
    if (p) writeArtifactDraft(p.id, p.draft);
  }, []);
  const forgetDraft = useCallback(() => { pending.current = null; if (draftId) writeArtifactDraft(draftId, null); }, [draftId]);
  const writable = !!onSave;
  useEffect(() => {
    if (!draftId || !base || !writable) return;
    if (!dirty) { forgetDraft(); return; }
    pending.current = { id: draftId, draft: { base: base.text, sha: base.sha, content: draft, crlf: base.ending !== "\n", mime: artifact.mime } };
    const h = setTimeout(flushDraft, 300);
    return () => clearTimeout(h);
  }, [draftId, base, draft, dirty, writable, artifact.mime, flushDraft, forgetDraft]);
  useEffect(() => {
    window.addEventListener("pagehide", flushDraft);
    return () => { window.removeEventListener("pagehide", flushDraft); flushDraft(); };
  }, [flushDraft]);
  // The tab's draft is known outside (`leaveArtifact`) — only in the tab; the window keeps its veil and its own close question.
  // In the layout phase: whoever asks right after the text was saved must not still find it unsaved.
  useLayoutEffect(() => {
    if (!inline || !dirty) return;
    const mine = { key: fileKey, path: artifact.path, forget: forgetDraft };
    unsavedArtifact.current = mine;
    return () => { if (unsavedArtifact.current === mine) unsavedArtifact.current = null; };
  }, [inline, dirty, fileKey, artifact.path, forgetDraft]);
  // Is there an editor? As soon as a draft of this file exists (`base`), and then until the file changes — explicitly NOT tied
  // to `loading` or the content just loaded. If the caller reloads the file (the agent wrote, rejoin after a stream gap), the
  // editor stays with cursor, scroll position and undo; the new text arrives through the reconciliation below. Only WITH `base`
  // (not already with `canEdit`): an editor that is created empty and gets its text afterwards carries the insertion in its undo
  // list — ⌘Z would then empty the whole file.
  const edited = !!onSave && base !== null;
  // The one tick between the content arriving and the reconciliation: the editor follows right away — until then "Loading…"
  // stays instead of the read text for one tick.
  const editorComes = canEdit && base === null;
  const canSave = edited && (dirty || gone) && !saving && !stale;

  // File switch: the draft is dropped. Without it the next file would carry the previous one's text. Stands FIRST so the
  // reconciliation below is not reset immediately on the first render.
  useEffect(() => {
    setBase(null);
    setDraft("");
    setAwaiting("");
    setStale(false);
    setSavedOnce(false);
    setError("");
    setCloseQuestions(false);
    setShowTheirs(false);
    setMode(onSave ? "source" : "preview");
    setMissing("");
  }, [fileKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const dirtyRef = useRef(false);
  dirtyRef.current = dirty;
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const baseRef = useRef(base);
  baseRef.current = base;
  // The text currently on its way to the server. The server reports the change in the event stream BEFORE its response; if the
  // caller then reloads, exactly this text arrives here before the save knows its sha — that is not a conflict but our own save.
  const inFlightRef = useRef<string | null>(null);

  // New content from the server (another file opened, or the agent overwrote it): adopt it into the draft — but NEVER over
  // unsaved work.
  useEffect(() => {
    // No content: it is being (re)loaded. Draft AND base text stay — the editor stays (`edited`), and unsaved work keeps
    // counting as unsaved instead of being written away by the reloaded text. Only of a file that is gone the remembered text is all
    // there is: it comes back by itself.
    if (!content) {
      const kept = failed?.missing && !base && draftId && onSave ? readArtifactDraft(draftId) : null;
      const m = withDraft(null, kept);
      if (m && kept) { setBase({ key: fileKey, sha: kept.sha, text: m.saved, ending: kept.crlf ? "\r\n" : "\n" }); setDraft(m.editor); }
      return;
    }
    if (!editable) { if (!dirtyRef.current) setBase(null); return; }
    if (awaiting) {
      if (content.sha256 !== awaiting) return;
      setAwaiting("");
    }
    if (base?.sha === content.sha256) { setStale(false); return; }
    const text = norm(content.content);
    // Our own text on its way to the server: the save response sets the base text.
    if (text === inFlightRef.current) return;
    const fresh = { key: fileKey, sha: content.sha256, text, ending: lineEndingOf(content.content) };
    // First content of this file: a remembered draft comes back with the state it was made on — if the file has changed since, the
    // choice stands, as with a change while the window was open.
    if (!base) {
      const kept = draftId && onSave ? readArtifactDraft(draftId) : null;
      const m = withDraft({ text, sha: content.sha256 }, kept);
      if (m && kept) {
        setBase({ ...fresh, sha: m.inquiry ? kept.sha : content.sha256, text: m.saved });
        setDraft(m.editor);
        setStale(m.inquiry !== null);
        return;
      }
    }
    // The same text that already stands here is no conflict — only the new base state.
    if (base && text === draftRef.current) { setBase(fresh); setStale(false); return; }
    if (dirtyRef.current) { setStale(true); return; }
    setBase(fresh);
    setDraft(text);
    setStale(false);
    setError("");
  }, [content, base?.sha, awaiting, fileKey, failed?.missing]); // eslint-disable-line react-hooks/exhaustive-deps

  // The choice after a change elsewhere: take the other version, or keep this text ON it — the next save then names the version just
  // seen, so a still newer one is asked about again.
  // While its newest version could not be read there is nothing to take: the own text only goes for one that is there.
  const theirs = !failed ? editable : null;
  const takeTheirs = (take: boolean) => {
    if (!theirs) return;
    const text = norm(theirs.content);
    setBase({ key: fileKey, sha: theirs.sha256, text, ending: lineEndingOf(theirs.content) });
    if (take) setDraft(text);
    setStale(false);
    setShowTheirs(false);
    setError("");
  };

  // ── Manual save ─────────────────────────────────────────────────────────────
  // Writing happens only via the button, ⌘S/Ctrl+S or the question on closing — for EVERY file kind of this window (Markdown,
  // text, JSON, code), not by autosave.
  //
  // Saves still hang on ONE chain: each write carries the sha of the previous one, two simultaneous ones (double click, ⌘S
  // twice) would shoot each other down with 409. The next starts only when the previous is done, and then takes the then-current
  // text along.
  const chainRef = useRef<Promise<unknown>>(Promise.resolve());
  // `onSave` arrives as a freshly bound function on EVERY render of the calling view — via a ref, so `save` keeps a stable
  // identity (shortcut below).
  const saveRef = useRef(onSave);
  saveRef.current = onSave;
  const goneRef = useRef(false);
  goneRef.current = gone;
  const staleRef = useRef(false);
  staleRef.current = stale;
  const fileKeyRef = useRef(fileKey);
  fileKeyRef.current = fileKey;

  /** Writes the draft; `true` if nothing unsaved from this run remains afterwards. */
  const save = useCallback((): Promise<boolean> => {
    const run = chainRef.current.then(async () => {
      const current = baseRef.current;
      const text = draftRef.current;
      const write = saveRef.current;
      if (!write || !current) return false;
      if (text === current.text && !goneRef.current) return true;
      if (staleRef.current) return false; // the choice stands: nothing goes over the other version by itself
      inFlightRef.current = text;
      setSaving(true);
      try {
        // A file deleted elsewhere is created again (without a checksum: if it is back by now, the server refuses).
        const sha = await write(withLineEnding(text, current.ending), goneRef.current ? "" : current.sha);
        if (fileKeyRef.current !== current.key) return true; // another file by now: its state is not ours to set
        setBase({ ...current, sha, text });
        setAwaiting(sha);
        setStale(false);
        setSavedOnce(true);
        setError("");
        return true;
      } catch (e) {
        // Do not retry: on 409 ("changed elsewhere") every attempt failed. The text stays.
        setError(String((e as Error).message || e));
        return false;
      } finally {
        inFlightRef.current = null;
        setSaving(false);
      }
    });
    chainRef.current = run.catch(() => undefined);
    return run;
  }, []);

  const closeRef = useRef<() => void>(() => {});
  closeRef.current = () => {
    leaveRef.current = null;
    if (dirtyRef.current) setCloseQuestions(true);
    else onClose();
  };
  const requestClose = () => closeRef.current();
  // A link or Back with unsaved text asks the same question; its answer then FOLLOWS (instead of closing). Discard needs no reset: the
  // file changes, and with it the draft (effect on `fileKey`).
  const leaveRef = useRef<(() => void) | null>(null);
  const discardAndLeave = () => { forgetDraft(); leaveOrClose(); };
  const leaveOrClose = () => { const go = leaveRef.current; leaveRef.current = null; setCloseQuestions(false); if (go) go(); else onClose(); };
  const saveAndClose = async () => {
    if (await save()) leaveOrClose();
  };
  const asksRef = useRef(false);
  asksRef.current = askToClose && dirty;

  const inlineRef = useRef(inline);
  inlineRef.current = inline;
  // In the tab, but another tab in front (no place): its keys are not ours — ⌘S would save a draft nobody sees.
  const slotRef = useRef(slot);
  slotRef.current = slot;
  // Escape closes (if the question is showing, Escape first takes it back — the text stays). ⌘S/Ctrl+S saves; the combination
  // is always intercepted, else the browser would open "Save page".
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // A key a part inside already took (the viewer's find field, its image zoom) is theirs.
      if (e.defaultPrevented) return;
      if (inlineRef.current ? !slotRef.current : !isTopRoom(room)) return;
      if (e.key === "Escape") {
        if (inlineRef.current) { if (asksRef.current) { leaveRef.current = null; setCloseQuestions(false); } return; }
        if (asksRef.current) { leaveRef.current = null; setCloseQuestions(false); }
        else if (fullRef.current) win.setFull(false);
        else closeRef.current();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void save();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [save]); // eslint-disable-line react-hooks/exhaustive-deps

  // A link to another file of the same root: opened in this window, the way back remembered.
  const openLinked = useCallback((path: string) => {
    if (!viewer) return;
    const from = artifact.path;
    const go = () => { if (viewer.open(path)) { trail.current.push(from); setMissing(""); } else setMissing(path); };
    if (dirtyRef.current) { leaveRef.current = go; setCloseQuestions(true); return; }
    go();
  }, [viewer, artifact.path]);
  const back = () => {
    const prev = trail.current[trail.current.length - 1];
    if (!prev || !viewer) return;
    const go = () => { trail.current.pop(); viewer.open(prev); };
    if (dirtyRef.current) { leaveRef.current = go; setCloseQuestions(true); return; }
    go();
  };

  // Short state next to path and size.
  const note = error
    ? { text: error, tone: "text-danger" }
    : saving
    ? { text: t("saving…"), tone: "text-dim" }
    : dirty
    ? { text: t("unsaved"), tone: "text-dim" }
    : savedOnce
    ? { text: t("saved"), tone: "text-ok" }
    : null;

  // The file changed or went elsewhere while unsaved text stands here. A line above the text, no box — the content lies flat in the
  // sheet. Changed: the same choice as in the code tab (reload, keep mine), and the other version to read.
  const choice = "shrink-0 rounded-md px-1.5 py-0.5 text-[11.5px] text-fg hover:bg-hover";
  const staleRow = gone ? (
    <div role="status" data-artifact-gone className="flex shrink-0 flex-wrap items-center gap-2 px-4 pt-3 text-[11.5px] text-warn">
      <span className="min-w-0 flex-1">{t("The file was deleted elsewhere. Your text is still here — saving creates the file again.")}</span>
      <button type="button" className={choice} onClick={() => { forgetDraft(); onClose(); }}>{t("Discard changes")}</button>
    </div>
  ) : stale && (
    <div role="status" data-artifact-stale className="flex shrink-0 flex-col px-4 pt-3 text-[11.5px] text-warn">
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 flex-1">{t("The file has changed elsewhere in the meantime.")}</span>
        {theirs && <>
          <button type="button" className={choice} aria-expanded={showTheirs} onClick={() => setShowTheirs((v) => !v)}>{showTheirs ? t("Hide their version") : t("Show their version")}</button>
          <button type="button" className={choice} onClick={() => takeTheirs(true)}>{t("Reload")}</button>
          <button type="button" className={choice} onClick={() => takeTheirs(false)}>{t("Keep mine")}</button>
        </>}
      </div>
      {showTheirs && theirs && <pre data-artifact-theirs className="cb-scroll mt-2 max-h-[40vh] overflow-auto whitespace-pre-wrap break-words border-y border-edge py-2 font-mono text-[12px] leading-relaxed text-fg">{theirs.content}</pre>}
    </div>
  );

  const failedRow = failed && !gone && (
    <div role="alert" data-artifact-unread className="flex shrink-0 flex-wrap items-center gap-2 px-4 pt-3 text-[11.5px] text-danger">
      <span className="min-w-0 flex-1">{t("The file could not be read: {error}", { error: failed.error })}</span>
      <button type="button" className={choice} onClick={onReread}>{t("Try again")}</button>
    </div>
  );

  // EXACTLY ONE scroll area per view. The surface under the header used to scroll (`overflow-auto`) AND inside it the text field
  // of an editable non-Markdown file (JSON, YAML, code, …): its height came from `rows` = line count, wrapped long lines did not
  // fit, and it scrolled on its own as well. The same with the PDF once the window was lower than `min-h-[420px]`. Now: if the
  // content scrolls itself (Markdown editor, text field, PDF viewer) the surface is fixed; otherwise (read text, image, notices)
  // only it scrolls.
  //
  // The Markdown editor is itself the scroll area (height="100%"), not a child of the scrolling surface. CodeMirror renders only
  // the visible part and ESTIMATES the height of the remaining lines; if an outer surface scrolls, it cannot follow the scroll
  // position when re-measuring — the document "breathes" under the scrollbar, and a jump to the end lands short of it. As its
  // own scroll area CodeMirror holds the anchor itself.
  // A Markdown file: ONE surface, drawn and edited in place (ops spec 2026-12-21 "Live-Editor") — an own file editable, a foreign one
  // read-only. No "Preview | Source" for it any more.
  const readyText = content?.encoding === "utf8" && !loading ? content : null;
  const liveDoc = markdownFile && (edited || (!!readyText && !editorComes));
  // A format with a rendered view (table, tree, HTML; for an own file also code): "Preview" draws it, "Source" is the editor or the text.
  const formatPreview = formatFile && !mediaFile && mode === "preview";
  const markdownEditor = edited && editsAsMarkdown(artifact.mime, artifact.path) && !markdownFile && !formatPreview;
  const textEditor = edited && !editsAsMarkdown(artifact.mime, artifact.path) && !formatPreview;
  const showsFormat = formatFile && !markdownEditor && !textEditor && (mediaFile || edited || (!!readyText && !editorComes));
  const switchable = formatFile && !mediaFile && (hasPreview(kind) || edited);
  const pdf = artifact.mime === "application/pdf";
  const selfScrolling = edited || pdf || !!previewUrl || liveDoc || showsFormat;

  const truncatedRow = (body: ChatArtifactContent) => body.truncated && (
    <p className="shrink-0 px-4 py-2 text-[11.5px] text-warn">
      {t("Preview truncated after 1 MiB. Download the file for the full content.")}
      {viewer?.loadFull && artifact.size <= FULL_MAX && (
        <button type="button" data-artifact-load-full onClick={viewer.loadFull} className="ml-2 font-medium text-accent hover:underline">{t("Load anyway")}</button>
      )}
    </p>
  );
  const read = (body: ChatArtifactContent) => (
    <div className="min-w-0 text-[13px]">
      {editsAsMarkdown(artifact.mime, artifact.path) && !markdownFile ? (
        <Markdown src={body.content} />
      ) : (
        <pre className="whitespace-pre-wrap break-words font-mono text-[12px] leading-relaxed text-fg">{body.content}</pre>
      )}
      {truncatedRow(body)}
    </div>
  );
  const live = (text: string, onChange?: (v: string) => void) => (
    <Live
      // The reading place per file: another tab in front, another file and back, the window closed and opened again.
      scrollKey={`artifact:${viewer?.source ? JSON.stringify(viewer.source) : artifact.path}`}
      text={text}
      onChange={onChange}
      path={artifact.path}
      imageUrl={viewer?.imageUrl ?? noImage}
      onFile={(p) => openLinked(p)}
      linkFor={viewer?.linkFor}
      share={viewer?.source && viewer.linkFor ? (b) => <SharePanel source={viewer.source ?? null} signedInLink={() => viewer.linkFor?.(null) ?? null} {...b} /> : undefined}
    />
  );

  const sheetContent = (
      <>
        <header className="flex shrink-0 items-center gap-3 border-b border-edge px-4 py-3">
          {trail.current.length > 0 ? (
            <button type="button" onClick={back} aria-label={t("Back")} title={t("Back")} data-artifact-back
              className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-dim transition-colors hover:bg-hover hover:text-fg">
              {svg(<path d="M15 18l-6-6 6-6" />, 15)}
            </button>
          ) : <span className="shrink-0 text-accent"><FileIcon mime={artifact.mime} /></span>}
          <div className="min-w-0 flex-1">
            <div className="truncate font-mono text-[13px] font-medium text-fg">{artifact.path}</div>
            <div className="truncate text-[11px] text-dim">
              {artifact.mime} · {fmtSize(artifact.size)}
              {artifact.own === false && <> · {t("shared from \"{chat}\"", { chat: artifact.chatTitle || "" })}</>}
              {note && <> · <span className={note.tone} title={note.text}>{note.text}</span></>}
              {missing && <> · <span className="text-danger">{t("Not found: {path}", { path: missing })}</span></>}
            </div>
          </div>
          {switchable && (
            <div role="radiogroup" aria-label={t("View")} className="flex shrink-0 items-center rounded-full border border-edge p-0.5" data-artifact-mode>
              {([["preview", t("Preview")], ["source", t("Source##mode")]] as [Mode, string][]).map(([m, label]) => (
                <button key={m} type="button" role="radio" aria-checked={mode === m} onClick={() => setMode(m)}
                  className={`rounded-full px-2.5 py-1 text-[11.5px] font-medium transition-colors ${mode === m ? "bg-hover text-fg" : "text-dim hover:text-fg"}`}>
                  {label}
                </button>
              ))}
            </div>
          )}
          {edited && (
            <button
              type="button"
              data-artifact-save
              onClick={() => { void save(); }}
              disabled={!canSave}
              className={`${primary} shrink-0 disabled:opacity-35`}
            >
              {t("Save")}
            </button>
          )}
          <a
            href={downloadUrl}
            download={artifact.name}
            className="shrink-0 rounded-full border border-edge px-3 py-1.5 text-[11.5px] font-medium text-dim transition-colors hover:bg-hover hover:text-fg"
          >
            {t("Download")}
          </a>
          {viewer?.openAsTab && !inline && (
            <button type="button" onClick={viewer.openAsTab} aria-label={t("Open as tab")} title={t("Open as tab")} data-artifact-as-tab
              className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-dim transition-colors hover:bg-hover hover:text-fg">
              {svg(<><rect x="3" y="5" width="18" height="15" rx="2" /><path d="M3 9h18M9 5v4" /></>, 15)}
            </button>
          )}
          {!inline && (
          <button type="button" onClick={() => win.setFull(!win.full)} aria-pressed={win.full}
            aria-label={win.full ? t("Exit full screen") : t("Full screen")} title={win.full ? t("Exit full screen") : t("Full screen")} data-artifact-full
            className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-dim transition-colors hover:bg-hover hover:text-fg">
            {win.full
              ? svg(<><path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" /></>, 15)
              : svg(<><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /></>, 15)}
          </button>
          )}
          <button
            type="button"
            onClick={requestClose}
            aria-label={t("Close")}
            className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-dim transition-colors hover:bg-hover hover:text-fg"
          >
            {svg(<><path d="M18 6 6 18" /><path d="m6 6 12 12" /></>, 15)}
          </button>
        </header>
        {/* Closing with unsaved text: a line below the header, on a hairline — no second sheet (the app's confirmation sheets sit
            at z-60, BELOW this window). */}
        {askToClose && dirty && (
          <div role="alert" data-artifact-close className="flex shrink-0 flex-wrap items-center gap-2 border-b border-edge px-4 py-2.5">
            <span className="min-w-0 flex-1 text-[12.5px] text-fg">{t("Unsaved changes")}</span>
            <button type="button" onClick={() => { leaveRef.current = null; setCloseQuestions(false); }} className={ghost}>{t("Cancel")}</button>
            <button type="button" onClick={discardAndLeave} className={quietDanger}>{t("Discard changes")}</button>
            <button
              type="button"
              autoFocus
              onClick={() => { void saveAndClose(); }}
              disabled={saving}
              className={`${primary} disabled:opacity-35`}
            >
              {t("Save")}
            </button>
          </div>
        )}
        {failedRow}
        <div className={selfScrolling ? "flex min-h-0 flex-1 flex-col overflow-hidden" : "cb-scroll min-h-0 flex-1 overflow-auto p-4"}>
          {liveDoc ? (
            <div className="flex min-h-0 min-w-0 flex-1 flex-col">
              {staleRow}
              {!edited && readyText && truncatedRow(readyText)}
              <div className="min-h-0 min-w-0 flex-1">{edited ? live(draft, setDraft) : live(readyText?.content ?? "")}</div>
            </div>
          ) : markdownEditor ? (
            <div className="flex min-h-0 min-w-0 flex-1 flex-col text-[13px]">
              {staleRow}
              <div className="min-h-0 min-w-0 flex-1 px-4">
                <MarkdownEditor value={draft} onChange={setDraft} variant="reading" height="100%" padding="16px 0" className="h-full" />
              </div>
            </div>
          ) : textEditor ? (
            <div className="flex min-h-0 min-w-0 flex-1 flex-col">
              {staleRow}
              {/* Not Markdown: bare source in the font of the read view's <pre>. The field is itself the scroll area (fills the
                  surface); long lines wrap as before. */}
              <textarea
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                spellCheck={false}
                aria-label={artifact.path}
                className="cb-scroll min-h-0 w-full flex-1 resize-none overflow-y-auto whitespace-pre-wrap break-words bg-transparent p-4 font-mono text-[12px] leading-relaxed text-fg outline-none"
              />
            </div>
          ) : showsFormat ? (
            <div className="flex min-h-0 min-w-0 flex-1 flex-col">
              {staleRow}
              {!edited && readyText && truncatedRow(readyText)}
              <div className="min-h-0 min-w-0 flex-1">
                <Format kind={kind} path={artifact.path} name={artifact.name} url={inlineUrl}
                  text={mediaFile ? null : edited ? draft : readyText?.content ?? null} rendered={mode !== "source"} />
              </div>
            </div>
          ) : loading || editorComes ? (
            <div className="grid h-full place-items-center text-[12px] text-dim">{t("Loading…")}</div>
          ) : pdf ? (
            // The PDF viewer scrolls itself; it fills the surface instead of forcing a scroll through a minimum height.
            <div className="flex min-h-0 flex-1 flex-col p-4">
              <iframe src={inlineUrl} title={artifact.name} className="min-h-0 w-full flex-1 rounded-lg border border-edge" />
            </div>
          ) : previewUrl ? (
            <OfficePreview url={previewUrl} name={artifact.name} />
          ) : content?.encoding === "utf8" ? (
            read(content)
          ) : failed ? null : (
            <div className="grid h-full place-items-center px-5 text-center text-[12.5px] text-dim">
              <div>
                <p>{t(reading === "binary" || content ? "This file holds binary data and cannot be shown as text." : "No preview is available for this file type.")}</p>
                <p className="mt-1">{t("You can download the file.")}</p>
              </div>
            </div>
          )}
        </div>
      </>
  );

  // A click beside it closes — but only if the POINTER PRESS was beside it too. Whoever starts a text selection in the editor and
  // releases it over the veil has, for the browser, clicked the veil; without this check the sheet would close mid-edit.
  const pressOnVeil = useRef(false);
  if (typeof document === "undefined") return null;
  if (inline) return host ? createPortal(sheetContent, host) : null;
  if (!shown) return null;

  return createPortal(
    // Veil and sheet from the Kit vocabulary (`cb-overlay` + `cb-sheet`): the same shape as every other modal of the house.
    // `cb-kit` tints the roles inside coolly.
    //
    // Via PORTAL to the body, not in place: the Coding stage is `@container/kit`, and layout containment makes it the reference
    // frame for `position: fixed`. Rendered in the tree, `inset-0` would only fill the stage — the 88vh sheet would stick out at
    // the bottom and be clipped by it (the scroll area ended before the last line), and in the folder view the conversation's
    // header (z-20, later in the DOM) lay over the modal.
    <div
      ref={veil}
      onKeyDown={onKeyDown}
      className={`cb-kit cb-overlay cb-overlay-in fixed inset-0 z-[70] flex items-center justify-center ${win.full ? "p-0" : "p-3 sm:p-6"}${flat}`}
      onMouseDown={(e) => { pressOnVeil.current = e.target === e.currentTarget && !win.dragging(); }}
      onClick={(e) => { if (e.target === e.currentTarget && pressOnVeil.current) requestClose(); }}
    >
      {/* The frame carries the size and the drag handles; the sheet inside it clips its content to the rounded corners — a handle
         inside the sheet would be clipped there too, and a press on the corner would land on the veil (and close the window). */}
      <div
        data-viewer-window={win.full ? "full" : "window"}
        style={win.style}
        className={`relative max-h-full max-w-full ${win.full ? "h-full w-full" : ""}`}
        onClick={(e) => e.stopPropagation()}
      >
      {win.handles}
      <div
        role="dialog"
        aria-modal="true"
        aria-label={artifact.path}
        ref={windowSheet}
        tabIndex={-1}
        className={`cb-sheet cb-pop-in flex h-full w-full flex-col overflow-hidden text-fg outline-none ${win.full ? "rounded-none" : "rounded-3xl"}`}
      >
        <RoomContext.Provider value={room}>{sheetContent}</RoomContext.Provider>
      </div>
      </div>
    </div>,
    document.body,
  );
}

// An office document as PDF: the server converts it on first open (a few seconds), so it is fetched first and shown while
// "Converting…" stands; a refusal names the reason instead of a JSON error in the viewer. The object URL is released on change.
function OfficePreview({ url, name }: { url: string; name: string }) {
  const t = useT();
  const [state, setState] = useState<{ src: string } | { error: string } | null>(null);
  useEffect(() => {
    let cancelled = false;
    let src = "";
    setState(null);
    fetch(url, { credentials: "include" })
      .then(async (r) => {
        if (!r.ok) {
          const reason = r.status === 501 ? t("The server has no document converter installed.")
            : r.status === 413 ? t("The document is too large for a preview.")
            : t("The document could not be converted.");
          throw new Error(reason);
        }
        src = URL.createObjectURL(new Blob([await r.arrayBuffer()], { type: "application/pdf" }));
        if (cancelled) URL.revokeObjectURL(src); else setState({ src });
      })
      .catch((e: Error) => { if (!cancelled) setState({ error: e.message }); });
    return () => { cancelled = true; if (src) URL.revokeObjectURL(src); };
  }, [url, t]);
  if (!state) return <div className="grid h-full place-items-center text-[12px] text-dim" data-office-preview="converting">{t("Converting for the preview…")}</div>;
  if ("error" in state) {
    return (
      <div className="grid h-full place-items-center px-5 text-center text-[12.5px] text-dim" data-office-preview="error">
        <div>
          <p>{state.error}</p>
          <p className="mt-1">{t("You can download the file.")}</p>
        </div>
      </div>
    );
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col p-4" data-office-preview="ready">
      <iframe src={state.src} title={name} className="min-h-0 w-full flex-1 rounded-lg border border-edge" />
    </div>
  );
}
