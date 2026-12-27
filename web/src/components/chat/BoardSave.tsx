"use client";

// The board as a Markdown file: written by the server (`GET …/board/export`), put into the project and the instance the chat works in, or
// into the workspace of a chat without a project, by the routes the explorer uses. Never over a file that is there without a question, and
// never over one that changed or appeared since (`base`). ONE request writes it: a save that fails leaves nothing behind that looks like one.
// Where it cannot be written (too large for the route, a copy that stands still) the way out is the computer of the person.
import { useRef, useState } from "react";
import { ghostSm } from "@/components/CbKit";
import { useConfirm } from "@/components/Prompts";
import { api, loadBoardExport, type FolderBoard } from "@/lib/api";
import { rootName } from "@/lib/buffer-coordinates";
import { chatTarget, copyOf, type TabTarget } from "@/lib/chat-tabs";
import { instancePath } from "@/lib/code-instance";
import { isMissingReading } from "@/lib/file-status";
import { useT } from "@/lib/i18n";
import { told } from "@/lib/told";

type Naming = (name: string) => string;
const asIs: Naming = (name) => name;

/** → the path in the target; `null`: the person did not want to replace what is there. `as`: the name instead of the server's. */
export async function saveBoardFile(chatId: string, target: TabTarget, replace: (path: string) => Promise<boolean>, as = asIs): Promise<string | null> {
  const { name, markdown: content } = await loadBoardExport(chatId), path = as(name);
  const url = (route: string) => instancePath(`${target.apiBase}/files/${route}`, target.instance);
  const there = await api<{ content?: string; sha?: string }>(url(`read?path=${encodeURIComponent(path)}`)).catch((e: unknown) => { if (isMissingReading(e)) return null; throw e; });
  if (there?.content === content) return path;
  if (there && !(await replace(path))) return null;
  const base = there ? there.sha : "none"; // no file: it arises with this write or not at all (server files.js NO_FILE)
  await api(url("write"), { method: "PUT", body: JSON.stringify({ path, content, ...(base ? { base } : {}) }) });
  return path;
}
/** To the computer of the person, through the browser. → its name. */
export async function downloadBoard(chatId: string, as = asIs): Promise<string> {
  const { name, markdown } = await loadBoardExport(chatId);
  const url = URL.createObjectURL(new Blob([markdown], { type: "text/markdown" })), a = document.createElement("a");
  a.href = url;
  a.download = as(name);
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000); // the download has begun by then
  return a.download;
}

export function useSaveBoard(): (chatId: string, target: TabTarget, as?: Naming) => Promise<string | null> {
  const t = useT();
  const question = useConfirm();
  return (chatId, target, as) => saveBoardFile(chatId, target, (path) => question(t("“{name}” is already there. Replace it with the board as it is now?", { name: path }), { ok: t("Replace") }), as);
}
/** Where the file lies now: the project or the workspace by its name, and the copy, whose files the project itself does not show. */
export function savedAs(name: string, target: TabTarget, t: ReturnType<typeof useT>): string {
  const place = rootName({ ...target, instance: null }), copy = copyOf(target);
  return copy ? t("Saved as {name} in {place}, copy {copy}", { name, place, copy }) : t("Saved as {name} in {place}", { name, place });
}

type SavedChat = { id: string; workspaceId: string; projectId?: string | null; instance?: string | null };
/** In the question before a board is deleted. `hold`: while the file is written, nothing else is to be pressed. */
export function SaveBoardFirst({ chat, hold, title, as }: { chat: SavedChat; hold: (busy: boolean) => void; /** One of several: whose board. */ title?: string; as?: Naming }) {
  const t = useT();
  const save = useSaveBoard();
  const [state, setState] = useState<{ busy: boolean; saved: string; error: string }>({ busy: false, saved: "", error: "" });
  /** `work` → what to say of the file; "" = none came of it. */
  const run = async (work: () => Promise<string>) => {
    hold(true);
    setState({ busy: true, saved: "", error: "" });
    let saved = "", error = "";
    await told(async () => { saved = await work(); }, (text) => { error = text; })();
    setState({ busy: false, saved, error });
    hold(false);
  };
  const toProject = async () => {
    const target = chatTarget({ workspaceId: chat.workspaceId, projectId: chat.projectId, instance: chat.instance, chatId: chat.id }), path = await save(chat.id, target, as);
    return path ? savedAs(path, target, t) : "";
  };
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[12.5px]" data-board-save-first={chat.id}>
      {title !== undefined && <span className="min-w-0 flex-1 truncate text-fg" title={title}>{title}</span>}
      {state.saved ? <span role="status" className="min-w-0 text-dim [overflow-wrap:anywhere]">{state.saved}</span>
        : <button type="button" disabled={state.busy} onClick={() => { void run(toProject); }} className={ghostSm}>{title === undefined ? t("Save the board as a file first") : t("Save the board")}</button>}
      {state.error && <span role="alert" className="min-w-0 basis-full text-danger [overflow-wrap:anywhere]">{state.error}</span>}
      {state.error && <button type="button" onClick={() => { void run(async () => t("Downloaded as {name}", { name: await downloadBoard(chat.id, as) })); }} className={ghostSm} data-board-download>{t("Download instead")}</button>}
    </div>
  );
}
/** The same for a folder, one row per board. Two of one name do not write over each other: the later one gets a number. */
export function SaveBoardsFirst({ boards, workspaceId, hold }: { boards: readonly FolderBoard[]; workspaceId: string; hold: (busy: boolean) => void }) {
  const t = useT();
  const busy = useRef(0), names = useRef(new Map<string, string>());
  const holds = (on: boolean) => { busy.current += on ? 1 : -1; hold(busy.current > 0); };
  const own = (chatId: string): Naming => (name) => {
    const taken = new Set([...names.current].flatMap(([id, n]) => (id === chatId ? [] : [n])));
    let free = name;
    for (let n = 2; taken.has(free); n++) free = name.replace(/(\.md)?$/, `-${n}$1`);
    names.current.set(chatId, free);
    return free;
  };
  return (
    <div className="cb-scroll mt-3 flex max-h-[30vh] flex-col gap-2 overflow-y-auto">
      {boards.map((b) => <SaveBoardFirst key={b.chatId} chat={{ ...b, id: b.chatId, workspaceId }} hold={holds} as={own(b.chatId)} title={boards.length > 1 ? b.title || t("Untitled") : undefined} />)}
    </div>
  );
}
