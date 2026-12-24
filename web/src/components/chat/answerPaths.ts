// Project files named in an answer open in the chat's code area at their line (what counts as one: lib/answer-paths.ts). Only a file
// that is there becomes a link: the folders the messages ON SCREEN name are listed (`files/tree`, as in the explorer), each once for all
// messages, three at a time, the latest first; the listing is kept. A file that is not in it is asked for again while the answer that
// names it is running (and once at its end: it may just have been written), and on a click into the message. Nothing is asked for a
// message that names no file, and a message is drawn again only when one of ITS files turns out to be there — a long history costs the
// scan of its texts, once each.
import { type RefObject, useCallback, useContext, useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { FileTabContext } from "@/components/AssistantBlocks";
import type { MarkdownPathPart, MarkdownReferences } from "@/components/Markdown";
import { api, type DirListing } from "@/lib/api";
import { candidates, fileOfLink, filesNamed, folderOf, mentionsIn, type FileMention } from "@/lib/answer-paths";
import { openFileTab, targetKey, type TabTarget } from "@/lib/chat-tabs";
import { instancePath } from "@/lib/code-instance";
import { useT } from "@/lib/i18n";

/** `files`: null = not known (on the way, or it could not be asked: a stopped copy, no network). `looked`: the paths looked up in it. */
type Folder = { files: ReadonlySet<string> | null; at: number; loading: boolean; looked: Set<string> };
const folders = new Map<string, Folder>();
const waiting: (() => Promise<void>)[] = [];
let running = 0;
const listeners = new Set<() => void>();
const subscribe = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };

const AT_ONCE = 3;
// While an answer runs a missing file is asked for at most this often; and so is a folder that could not be read.
const AGAIN_MS = 2_000;
// The page may be open for days: a file nobody has looked up yet is not missing because of a listing older than this.
const OLD_MS = 30_000;

const keyOf = (target: TabTarget, folder: string) => `${targetKey(target)}\n${folder}`;
const isThere = (target: TabTarget, path: string) => Boolean(folders.get(keyOf(target, folderOf(path)))?.files?.has(path));

async function list(target: TabTarget, folder: string, key: string) {
  const before = folders.get(key)?.files ?? null;
  let files: ReadonlySet<string> | null;
  try {
    const r = await api<DirListing>(instancePath(`${target.apiBase}/files/tree?path=${encodeURIComponent(folder)}`, target.instance));
    files = new Set(r.entries.filter((e) => e.type === "file").map((e) => e.path));
  } catch (e) {
    const status = (e as { httpStatus?: number }).httpStatus;
    files = status === 400 || status === 404 ? new Set() : before; // no such folder; anything else says nothing about it
  }
  folders.set(key, { files, at: Date.now(), loading: false, looked: folders.get(key)?.looked ?? new Set() });
  for (const f of listeners) f();
}

function next() {
  while (running < AT_ONCE && waiting.length) {
    running++;
    void waiting.pop()!().finally(() => { running--; next(); });
  }
}

/** `why`: "shown" = the message came on screen; "running" = its answer grows; "now" = its answer ended, or a click. */
function ask(target: TabTarget, paths: string[], why: "shown" | "running" | "now") {
  for (const p of paths) {
    if (isThere(target, p)) continue;
    const folder = folderOf(p), key = keyOf(target, folder), f = folders.get(key);
    const age = Date.now() - (f?.at ?? 0), first = !f?.looked.has(p);
    f?.looked.add(p);
    if (f?.loading) continue;
    if (f && why !== "now" && age < (why === "running" || !f.files ? AGAIN_MS : first ? OLD_MS : Infinity)) continue;
    folders.set(key, { files: f?.files ?? null, at: f?.at ?? 0, loading: true, looked: f?.looked ?? new Set([p]) });
    waiting.push(() => list(target, folder, key));
  }
  next();
}

/** The references of ONE message: the output location's (`outputs`) and the files of the chat's target. Without a target `outputs`.
 *  `row`: its element (only on screen it asks), `running`: it is the answer being written, `again`: for a click into it. */
export function useAnswerReferences(outputs: MarkdownReferences | null, message: string, row: RefObject<HTMLElement | null>, running: boolean): { references: MarkdownReferences | null; again: () => void } {
  const t = useT();
  const seen = useRef(false);
  const tab = useContext(FileTabContext);
  const root = tab?.root ?? null, cwd = tab?.cwd ?? "", chatKey = tab?.chatKey ?? "", target = tab?.target ?? null;
  // Both as ONE string: while an answer streams in, the same files stay the same value, and nothing below runs again.
  const named = useMemo(() => (root ? filesNamed(message, { root, cwd }).join("\n") : ""), [message, root, cwd]);
  const there = useSyncExternalStore(subscribe, () => (named && target ? named.split("\n").filter((p) => isThere(target, p)).join("\n") : ""), () => "");
  const look = useCallback((now = false) => { if (named && target) ask(target, named.split("\n"), now ? "now" : running ? "running" : "shown"); }, [named, target, running]);
  const lookRef = useRef(look);
  lookRef.current = look;
  const any = Boolean(named && target);
  useEffect(() => {
    if (!any || !row.current) return;
    const io = new IntersectionObserver((xs) => { seen.current = xs[xs.length - 1].isIntersecting; if (seen.current) lookRef.current(); });
    io.observe(row.current);
    return () => { io.disconnect(); seen.current = false; };
  }, [any, row]);
  useEffect(() => { if (seen.current) look(); }, [message, look]);
  useEffect(() => { if (running) return () => { if (seen.current) lookRef.current(true); }; }, [running]);
  const again = useCallback(() => look(true), [look]);

  const references = useMemo(() => {
    if (!root) return outputs;
    const known = new Set(there ? there.split("\n") : []);
    const button = (text: string, f: FileMention): MarkdownPathPart => {
      const path = candidates(f.path, { root, cwd }).find((p) => known.has(p));
      if (!path) return { text };
      return { text, title: t("Open in the code area: {path}", { path: f.row ? `${path}:${f.row}` : path }), open: () => openFileTab(chatKey, path, { row: f.row }) };
    };
    const files = (text: string) => mentionsIn(text)?.map((p) => (p.file ? button(p.text, p.file) : p)) ?? null;
    return {
      image: outputs?.image ?? (() => null),
      link: (href) => {
        const output = outputs?.path?.(href);
        if (output?.length === 1 && output[0].open) return output[0];
        const f = fileOfLink(href);
        const part = f && button(href, f);
        // A path on the machine that is no file here: its label stays, with the path to read — as a link it would lead to a page of cbase.
        return part?.open ? part : f && href.startsWith("/") ? { text: href, title: href } : null;
      },
      path: (text) => {
        const parts = outputs?.path?.(text);
        return parts ? parts.flatMap((p) => (p.open ? [p] : files(p.text) ?? [p])) : files(text);
      },
    };
  }, [outputs, root, cwd, chatKey, there, t]);
  return { references, again };
}
