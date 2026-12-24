// Project files named in an answer: which places of a text mean one, and which file of the chat's target that is. The leaf without
// React and network (web/test/answer-paths.test.mjs); whether a file exists says components/chat/answerPaths.ts.
//
// In text and inline code only `path:line` counts (`src/app.ts:42`, `:42:7`, `:42-58`) — a bare name is too often just a word. A Markdown
// link counts with and without a line, also as `#L42`. A relative path is meant from the target's root or from the runs' working
// directory (the workspace): both are candidates, the root first.
import { relativeToRoot } from "@/lib/chat-tabs";

export type FileMention = { path: string; row: number | null };
/** Where a relative path starts: the target's root on disk and the runs' working directory. */
export type Bases = { root: string; cwd: string };

// A name's characters, plus a whole `[id]` or `(group)` (route folders); a bracket around the mention does not belong to it.
const CHARACTER = "[\\p{L}\\p{N}_@+~$.-]";
const NAME = `(?:${CHARACTER}|\\[${CHARACTER}+\\]|\\(${CHARACTER}+\\))+`;
// Looked for in two steps, a run of names and then the line behind it: as one expression, a long run without a line would be read again from
// every bracket in it.
const PATH = new RegExp(`(?<![\\p{L}\\p{N}_@+~$./:%#?=&-])/?${NAME}(?:/${NAME})*`, "gu");
const LINE = /:(\d{1,7})(?:[:-]\d{1,7})?(?![\p{L}\p{N}_/:-]|\.\d)/uy;
const HAS_LINE = /:\d/;
const LINK = /\]\(([^()\s]+)\)/g;
const FENCED = /^ {0,3}(```|~~~)[\s\S]*?(?:^ {0,3}\1|$(?![\s\S]))/gm;
const SCHEME = /^[a-z][a-z0-9+.-]*:/i;
// The addresses of cbase itself: a link to one of them is one. Every other `/…` in an answer is a path on the machine.
const OWN_ADDRESS = /^\/(?:$|[?#]|(?:api|gw|s|workspaces|apps|browser|skills|todos|__cbase_port)(?:[/?#]|$))/;

const rowOf = (s: string | undefined) => (s ? Math.max(1, Number(s)) : null);

/** The `path:line` places of a text: free text in between, `null` if there is none. */
export function mentionsIn(text: string): { text: string; file?: FileMention }[] | null {
  if (!HAS_LINE.test(text)) return null;
  const parts: { text: string; file?: FileMention }[] = [];
  let until = 0;
  for (const m of text.matchAll(PATH)) {
    LINE.lastIndex = m.index + m[0].length;
    const line = LINE.exec(text);
    if (!line || !/[/.]/.test(m[0]) || !/\p{L}/u.test(m[0])) continue; // `localhost:3000`, `10.0.0.1:80`, `12:30`
    if (m.index > until) parts.push({ text: text.slice(until, m.index) });
    until = m.index + m[0].length + line[0].length;
    parts.push({ text: text.slice(m.index, until), file: { path: m[0], row: rowOf(line[1]) } });
  }
  if (!until) return null;
  if (until < text.length) parts.push({ text: text.slice(until) });
  return parts;
}

/** The file a link's target means; `null` for an address (another scheme, a host, an anchor, a page of cbase). */
export function fileOfLink(href: string): FileMention | null {
  const m = /^([^#]*?)(?::(\d{1,7})(?:[:-]\d{1,7})?)?(?:#(?:L(\d{1,7}))?.*)?$/.exec(href);
  if (!m?.[1] || SCHEME.test(m[1]) || m[1].startsWith("//") || OWN_ADDRESS.test(m[1])) return null;
  let path = m[1];
  try { path = decodeURIComponent(path); } catch { /* a `%` that stands for itself */ }
  return { path, row: rowOf(m[2] ?? m[3]) };
}

/** What the path can be, relative to the target's root; empty if it lies outside. */
export function candidates(path: string, { root, cwd }: Bases): string[] {
  const all = path.startsWith("/") ? [path] : [`${root}/${path}`, path];
  return [...new Set(all.map((p) => relativeToRoot(p, root, cwd)).filter((p): p is string => p !== null))];
}

/** Every file a message can mean, for asking whether they exist. Code blocks do not count: their text is never a link, and a log would
 *  name hundreds. Of a message that names more than `max`, the rest stays text. */
export function filesNamed(message: string, bases: Bases, max = 200): string[] {
  const links = message.includes("](");
  if (!links && !HAS_LINE.test(message)) return [];
  const text = message.replace(FENCED, "\n");
  const out = new Set<string>();
  const add = (f: FileMention | null | undefined) => { if (f && out.size < max) for (const c of candidates(f.path, bases)) out.add(c); };
  if (links) for (const m of text.matchAll(LINK)) add(fileOfLink(m[1]));
  for (const part of mentionsIn(text) ?? []) add(part.file);
  return [...out];
}

export const folderOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));
