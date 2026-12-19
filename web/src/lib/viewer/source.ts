// The address of a file the viewer shows (`ViewSource`), how a tab "View" stores it and how a link to a heading carries it.
// Pure; checked on every read — a stored tab or a pasted link is foreign text.
//
//   output   a file of a chat's outputs (read only; server chats/outputs-routes.js)
//   artifact a file of a chat's artifacts; `from` = the neighbour chat in the same folder whose artifact it is (read only then)
//   context  a context file of a chat folder
//
// The deep link (spec "Datei-Viewer" E13/E14): `/workspaces/?ws=<workspace>&chat=<chat>&view=<source>&at=<heading id>`. The page opens
// the workspace and the chat (the existing `?ws=`/`?chat=`), the chat opens the source as a tab "View" and scrolls to the heading.
// The iOS app's universal links (step 3) take the same form.

export type ViewSource =
  | { type: "output"; chatId: string; path: string }
  | { type: "artifact"; chatId: string; path: string; from?: string }
  | { type: "context"; folderId: string; path: string };

/** The query parameters of the deep link. */
export const VIEW_PARAMETER = "view";
export const AT_PARAMETER = "at";

const id = (v: unknown): v is string => typeof v === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(v);
// A path relative to its root: no absolute path, no `..` segment, no control characters, not empty.
const relPath = (v: unknown): v is string =>
  typeof v === "string" && v.length > 0 && v.length <= 4096 && !v.startsWith("/") && !/[\u0000-\u001f]/.test(v) && !v.split("/").includes("..");

/** A checked source, or null. */
export function checkSource(v: unknown): ViewSource | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  if (!relPath(o.path)) return null;
  if (o.type === "output" && id(o.chatId)) return { type: "output", chatId: o.chatId, path: o.path };
  if (o.type === "artifact" && id(o.chatId)) {
    if (o.from !== undefined && !id(o.from)) return null;
    return o.from ? { type: "artifact", chatId: o.chatId, path: o.path, from: o.from as string } : { type: "artifact", chatId: o.chatId, path: o.path };
  }
  if (o.type === "context" && id(o.folderId)) return { type: "context", folderId: o.folderId, path: o.path };
  return null;
}

/** One key per file: equal sources open the same tab. */
export function sourceKey(s: ViewSource): string {
  if (s.type === "context") return JSON.stringify(["context", s.folderId, s.path]);
  if (s.type === "artifact") return JSON.stringify(["artifact", s.chatId, s.from ?? "", s.path]);
  return JSON.stringify(["output", s.chatId, s.path]);
}

/** The file name (last segment). */
export const sourceName = (s: ViewSource) => s.path.split("/").filter(Boolean).pop() ?? s.path;

/** Whether the file can be written from here (outputs never; a neighbour chat's artifact neither). */
export const sourceWritable = (s: ViewSource) => s.type === "context" || (s.type === "artifact" && !s.from);

/** A sibling file of the same root (a relative link or image of a Markdown file): same type, same chat/folder, new path. */
export function siblingSource(s: ViewSource, path: string): ViewSource | null {
  return checkSource({ ...s, path });
}

// ── Deep link ────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const toBase64Url = (s: string) => {
  const bytes = new TextEncoder().encode(s);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
const fromBase64Url = (s: string): string | null => {
  if (!/^[A-Za-z0-9_-]*$/.test(s)) return null;
  try {
    const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
    return new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
  } catch { return null; }
};

export type ViewLink = { workspaceId: string; chatId: string; source: ViewSource; anchor: string | null };

/** The link to a file (and a heading in it) as an absolute address on `origin`. */
export function viewLink(origin: string, link: ViewLink): string {
  const u = new URL("/workspaces/", origin);
  u.searchParams.set("ws", link.workspaceId);
  u.searchParams.set("chat", link.chatId);
  u.searchParams.set(VIEW_PARAMETER, toBase64Url(JSON.stringify(link.source)));
  if (link.anchor) u.searchParams.set(AT_PARAMETER, link.anchor);
  return u.toString();
}

/** What a link's query asks for: the source and the heading, or null (no `view`, or a value that does not check). */
export function viewFromAddress(params: URLSearchParams): { source: ViewSource; anchor: string | null } | null {
  const raw = params.get(VIEW_PARAMETER);
  if (!raw) return null;
  const text = fromBase64Url(raw);
  if (text === null) return null;
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { return null; }
  const source = checkSource(parsed);
  if (!source) return null;
  const at = params.get(AT_PARAMETER);
  return { source, anchor: at && at.length <= 512 ? at : null };
}
