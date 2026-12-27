// Deleting a workspace: the question before it and the request (server workspaces/erase.js, unsaved.js).
import { api } from "./core.js";

export interface WorkspaceDeletion {
  id: string;
  name: string;
  /** `chats` counts the archived ones in; null: the server did not say. */
  counts: Record<"projects" | "chats" | "archivedChats" | "scheduledJobs" | "workflows" | "credentials" | "importedWebsites", number | null>;
  /** What holds the deletion up right now; `chatId` null: work of a project, outside a chat. */
  running: { chatId: string | null; chatTitle: string | null; projectId: string | null; projectName: string | null; reason: string; text: string }[];
  /** Background work of the chats that the deletion ends itself, and how many terminals. */
  stops: { chatId: string; chatTitle: string | null; projectName: string | null; reason: string; text: string }[];
  terminals: number;
  /** Copies of a stack: the deletion clears them away first and then asks for a second attempt. */
  copies: { projectId: string; projectName: string; name: string }[];
  /** The connected machines that have something of it. The deletion deletes nothing there; the copies go to the trash if that is wanted. */
  machines: WorkspaceMachine[];
  files: {
    path: string; exists: boolean;
    /** Whether the folder may go; otherwise `reason` says why not. */
    deletable: boolean; code: string | null; reason: string | null;
    /** Project containers with volumes of their own. */
    containers: boolean;
    /** Projects whose folder lies elsewhere: their files stay in any case. */
    outside: { id: string; name: string; path: string }[];
  };
}
export interface WorkspaceMachine {
  id: string;
  name: string;
  connected: boolean;
  /** Something is wished for or allowed there: that ends with the workspace. */
  allowed: boolean;
  /** `root` null: a copy that is still being made, and nobody can say where. `kind` "folder": a folder of the person's own.
   *  `unfetched`: work in it that is not on the server; null: nobody knows. `data`: its databases in the Docker there, by name. */
  folders: { root: string | null; kind: "copy" | "folder"; projectName: string | null; state: string; unfetched: boolean | null; data: string[] }[];
}
/** A folder on a machine that stayed after the deletion. `trash`, of a copy that was to go to the trash there: "later" at its next contact, "left" it could not
 *  get there, "data" it is there and its databases stay in Docker. */
export type LeftOnMachine = { machine: string; root: string | null; unfetched: boolean | null; data: string[]; trash: "later" | "left" | "data" | null };
/** A number or list that could not be read is null, never 0 or empty. `ignored`: what git was told to ignore, the topmost names. */
export interface UnsavedRepo { path: string; branch: string | null; remote: boolean | null; commits: number | null; changes: number | null; stashes: number | null; ignored: string[] | null }
/** One place that was looked at: its repos, the topmost names no repo knows, and the folders in its repos that cannot be opened (null: could not
 *  be read). */
export interface UnsavedPlace { unreadable: boolean; repos: UnsavedRepo[]; loose: string[] | null; closed: string[] | null }
/** What would be lost with the files: per project, and beside them in the workspace's folder. `seen` stands for exactly this reading and is
 *  sent back with the deletion. */
export interface UnsavedWork {
  seen: string | null;
  projects: (UnsavedPlace & { projectId: string; projectName: string; missing: boolean })[];
  beside: UnsavedPlace;
}

const rows = <X>(v: unknown): X[] => (Array.isArray(v) ? v : []);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const truth = (v: unknown): boolean | null => (typeof v === "boolean" ? v : null);
/** What the server did not say was not read. */
const names = (v: unknown): string[] | null => (Array.isArray(v) ? v.map(String) : null);
/** What stayed on the machines, as the answer to the deletion and its event name it. */
export const leftOnMachines = (v: unknown): LeftOnMachine[] => rows<LeftOnMachine>(v).map((x) => ({ machine: String(x?.machine ?? ""), root: typeof x?.root === "string" ? x.root : null, unfetched: truth(x?.unfetched), data: names(x?.data) ?? [], trash: x?.trash === "later" || x?.trash === "left" || x?.trash === "data" ? x.trash : null }));
export function normWorkspaceDeletion(raw: unknown): WorkspaceDeletion {
  const d = (raw ?? {}) as Partial<WorkspaceDeletion>, c = (d.counts ?? {}) as Partial<WorkspaceDeletion["counts"]>, f = (d.files ?? {}) as Partial<WorkspaceDeletion["files"]>;
  return {
    id: String(d.id ?? ""), name: String(d.name ?? ""),
    counts: { projects: num(c.projects), chats: num(c.chats), archivedChats: num(c.archivedChats), scheduledJobs: num(c.scheduledJobs), workflows: num(c.workflows), credentials: num(c.credentials), importedWebsites: num(c.importedWebsites) },
    running: rows(d.running), stops: rows(d.stops), terminals: num(d.terminals) ?? 0, copies: rows(d.copies),
    machines: rows<WorkspaceMachine>(d.machines).map((m) => ({
      id: String(m.id ?? ""), name: String(m.name ?? ""), connected: m.connected === true, allowed: m.allowed === true,
      folders: rows<WorkspaceMachine["folders"][number]>(m.folders).map((x) => ({ root: x.root ?? null, kind: x.kind === "folder" ? "folder" : "copy", projectName: x.projectName ?? null, state: String(x.state ?? ""), unfetched: truth(x.unfetched), data: names(x.data) ?? [] })),
    })),
    // What the server does not call deletable is not offered.
    files: { path: String(f.path ?? ""), exists: f.exists !== false, deletable: f.deletable === true, code: f.code ?? null, reason: f.reason ?? null, containers: f.containers === true, outside: rows(f.outside) },
  };
}

const place = (raw: unknown): UnsavedPlace => {
  const p = (raw ?? {}) as Partial<UnsavedPlace>;
  const repos = rows<UnsavedRepo>(p.repos).map((r) => ({ ...r, ignored: names(r.ignored) }));
  return { unreadable: p.unreadable === true || !Array.isArray(p.repos), repos, loose: names(p.loose), closed: names(p.closed) };
};
export function normUnsavedWork(raw: unknown): UnsavedWork {
  const w = (raw ?? {}) as Partial<UnsavedWork>;
  return {
    seen: typeof w.seen === "string" ? w.seen : null,
    projects: rows<UnsavedWork["projects"][number]>(w.projects).map((p) => ({ ...place(p), projectId: String(p.projectId ?? ""), projectName: String(p.projectName ?? ""), missing: p.missing === true })),
    beside: place(w.beside),
  };
}

const at = (id: string) => `/api/workspaces/${encodeURIComponent(id)}`;
export const loadWorkspaceDeletion = (id: string): Promise<WorkspaceDeletion> => api(`${at(id)}/deletion`).then(normWorkspaceDeletion);
export const loadUnsavedWork = (id: string): Promise<UnsavedWork> => api(`${at(id)}/deletion/files`).then(normUnsavedWork);
export const renameWorkspace = (id: string, name: string): Promise<unknown> => api(at(id), { method: "PATCH", body: JSON.stringify({ name }) });
/** `seen`: what was shown before the files go (null: it could not be read); left out, the files stay. `machineCopies`: the copies on the machines go to the trash
 *  there. Answers with what could not be deleted, and with what stays on
 *  the machines. */
export const deleteWorkspace = (id: string, name: string, seen: string | null | undefined, machineCopies: boolean): Promise<{ leftBehind: string[]; onMachines: LeftOnMachine[] }> =>
  api(at(id), { method: "DELETE", body: JSON.stringify({ name, machineCopies, ...(seen === undefined ? { files: false } : { files: true, seen }) }) }).then((r) => {
    const a = r as { leftBehind?: unknown; onMachines?: unknown } | null;
    return { leftBehind: rows(a?.leftBehind), onMachines: leftOnMachines(a?.onMachines) };
  });
