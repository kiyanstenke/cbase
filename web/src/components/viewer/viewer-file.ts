// Loading a file the viewer shows by its `ViewSource` (lib/viewer/source.ts): the addresses of the three roots and reading the text
// with the preview's limit (1 MiB; "Load anyway" up to 20 MiB, spec E11). The same routes the file window's callers use (ChatPane,
// ChatFolderView, chat/OutputsFolder.tsx); an output is read raw and cut off at the limit while streaming, so a large log is not
// downloaded whole for a preview.
import { API_BASE, api } from "@/lib/api";
import { outputUrl } from "@/lib/api/outputs";
import type { ViewSource } from "@/lib/viewer/source";

export const PREVIEW_LIMIT = 1024 * 1024;
export const FULL_LIMIT = 20 * 1024 * 1024;

/** The address of a file of the same root (download, or `inline` for display). */
export function fileUrl(s: ViewSource, path: string, inline: boolean): string {
  const q = `path=${encodeURIComponent(path)}${inline ? "&inline=1" : ""}`;
  if (s.type === "output") return outputUrl(s.chatId, path, inline);
  if (s.type === "context") return `${API_BASE}/api/chat-folders/${s.folderId}/context/download?${q}`;
  return `${API_BASE}/api/chats/${s.chatId}/artifacts/download?${q}${s.from && s.from !== s.chatId ? `&chatId=${encodeURIComponent(s.from)}` : ""}`;
}

export type LoadedFile = { text: string; truncated: boolean };

// What a name does not say is decided by the content: a file with a NUL byte is no text (the server's rule,
// runtime/file-kinds.js `readsAsText`) — the view then says "no preview" instead of drawing its bytes.
const BINARY = "binary";
export const isBinary = (e: unknown): boolean => (e as Error | null)?.message === BINARY;

/** Reads the text, at most `limit` bytes (cut at a character border); throws `isBinary` when the file is none. */
export async function loadText(s: ViewSource, limit: number, signal?: AbortSignal): Promise<LoadedFile> {
  if (s.type === "output") {
    const r = await fetch(fileUrl(s, s.path, true), { signal });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const reader = r.body?.getReader();
    if (!reader) { const t = await r.text(); if (t.includes("\0")) throw new Error(BINARY); return { text: t, truncated: false }; }
    const chunks: Uint8Array[] = [];
    let size = 0, truncated = false;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      size += value.length;
      if (size > limit) { truncated = true; void reader.cancel(); break; }
    }
    const all = new Uint8Array(Math.min(size, limit));
    let at = 0;
    for (const c of chunks) { const n = Math.min(c.length, all.length - at); all.set(c.subarray(0, n), at); at += n; if (at >= all.length) break; }
    if (all.includes(0)) throw new Error(BINARY);
    return { text: new TextDecoder("utf-8").decode(all).replace(/�$/, ""), truncated };
  }
  const route = s.type === "context" ? `/api/chat-folders/${s.folderId}/context/file` : `/api/chats/${s.chatId}/artifacts/file`;
  const from = s.type === "artifact" && s.from && s.from !== s.chatId ? `&chatId=${encodeURIComponent(s.from)}` : "";
  const c = await api<{ content: string; encoding: string; truncated: boolean }>(`${route}?path=${encodeURIComponent(s.path)}${from}&maxBytes=${limit}`, { signal });
  if (c.encoding !== "utf8") throw new Error(BINARY);
  return { text: c.content, truncated: c.truncated };
}
