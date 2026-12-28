// The machines a person has connected: the routes, nothing else. What the interface makes of the answers is lib/machines.ts.
//
// TWO SOURCES. The gateway (`/gw/machines`, contract server/gateway/machine-contract.js) knows who is connected, what is wished for, the stop,
// the phones and the log. The person's own server (`/api/machines`, server/backend/electron/server/machines/routes.js) knows what a chat may
// choose, what was measured there and the folders. Without a gateway there are no machines: the first list is then never asked for.
//
// Every refusal carries `code` and `error`. The sentence of the person's own server is in their language, that of the gateway in English:
// lib/machines.ts `refusalText` says it by its code. Leaf module: only from lib/api/.
import { api } from "./core.js";
import type { Chat } from "./events.js";

const enc = encodeURIComponent;
const send = <T>(method: string, path: string, body: object = {}) => api<T>(path, { method, body: JSON.stringify(body) });

// ── At the gateway ──────────────────────────────────────────────────────────────────────────────────────────────────────────

export type MachinePlatform = { os?: string; arch?: string; name?: string };
export type GrantKind = "workspace" | "project";
/** A wish. It holds only with `confirmed`: noted by the machine. `approved`: signed by a phone, on its way there. */
export type MachineGrant = { grant: string; kind: GrantKind; ref: string; name: string; confirmed: boolean; approved: boolean };
export type MachineApprover = { id: string; name: string; known: boolean; createdAt: number };
export type OwnMachine = {
  id: string; name: string; platform: MachinePlatform; version: string; maxChats: number;
  state: "ok" | "stopped"; stopId: string | null; connected: boolean; lastSeenAt: number; createdAt: number; rev: number;
  grants: MachineGrant[]; approvers: MachineApprover[]; startApproved: boolean;
  log: { count: number; at: number; brokenAt: number | null } | null;
};
/** The greatest number of chats at once (LIMITS of the contract), and of machines. */
export const MAX_CHATS = 8;

export const ownMachines = () => api<{ machines: OwnMachine[]; packages: string[] }>("/gw/machines", { cache: "no-store" });
const own = (id: string) => `/gw/machines/${enc(id)}`;
type Changed = { machine: OwnMachine };
export type MachineChange = { rev: number; name?: string; maxChats?: number };
export const changeMachine = (id: string, change: MachineChange) => send<Changed>("PATCH", own(id), change).then((r) => r.machine);
export type GrantWish = { kind: GrantKind; ref: string; name: string };
export type GrantsBody = { rev: number; grants: GrantWish[] };
/** Always the whole list; what is not in it is taken away. */
export const setGrants = (id: string, body: GrantsBody) => send<Changed>("PUT", `${own(id)}/grants`, body).then((r) => r.machine);
export const stopMachine = (id: string) => send<Changed>("POST", `${own(id)}/stop`).then((r) => r.machine);
export const removeMachine = (id: string) => send<{ ok: boolean }>("DELETE", own(id));
export const removeApprover = (id: string, approver: string) => send<{ ok: boolean }>("DELETE", `${own(id)}/approvers/${enc(approver)}`);
export type OpenPairing = { name: string; platform: MachinePlatform; createdAt: number };
export const readPairing = (code: string) => api<OpenPairing>(`/gw/machines/pairings/${enc(code)}`, { cache: "no-store" });
export const approvePairing = (code: string) => send<{ ok: boolean }>("POST", `/gw/machines/pairings/${enc(code)}/approve`);

// ── At the person's server ──────────────────────────────────────────────────────────────────────────────────────────────────

export type SignIn = { version?: string | null; offered?: string | null; bytes?: number | null; signedIn: boolean | null; account: string | null; endsAt: number | string | null };
export type MachineChecks = {
  disk?: { freeBytes: number };
  tools?: { name: string; found: boolean; version: string | null }[];
  docker?: { running: boolean; platform: string | null } | null;
  cli?: { claude?: SignIn; codex?: SignIn; lsp?: { installed: boolean; offered?: string | null; bytes?: number | null; download?: number | null } };
  permissions?: { id: string; state: "ok" | "denied" | "unasked" }[];
};
export type PlaceMachine = {
  id: string; name: string; platform: MachinePlatform; can: string[]; connected: boolean; lastSeenAt: number; stopped: boolean;
  /** What is being set up there, or how the last one ended. */
  setup?: { what: SetupBody["what"]; state: "running" | "done" | "failed"; error: string } | null;
  /** For the project or chat that was asked for; null: for nobody in particular. */
  allowed: "yes" | "no" | "unconfirmed" | null;
  slots: { used: number; max: number }; checks: MachineChecks | null; isDefault: boolean;
};
export type MachineCopy = {
  id: string; machineId: string; kind: "copy" | "folder"; projectId: string | null; workspaceId: string; root: string;
  /** "building": it is being made, its chat moves when it stands; "ready"; "error": it could not be made, `error` says why. */
  state: string; error?: string | null;
  /** The chat it was made for, also after that went back. `chats`: who works in it now. */
  chatId?: string | null; chats: { id: string; title: string }[];
  /** `dirty`: it holds work that has not been fetched. `size` null: not measured. */
  fetchedAt: number | null; createdAt: number; size?: number | null; dirty?: boolean; step?: CopyStep | null; branches?: CameBranch[];
  /** What did not go along when it was made, and what did not come with the last fetch. */
  notes?: CopyNote[]; missed?: CopyNote[];
  /** Its databases and volumes in the Docker of the machine, by name. */
  data?: string[];
  /** Its chat has not begun yet and is to begin in it: only another place takes it away, `removeCopy` is refused. */
  begins?: boolean;
  /** May what lies in it run there (its TypeScript, its Python)? null: nobody has said so yet, or it was taken back. */
  trust?: "yes" | "no" | null;
  /** Also of a machine that was removed: then `machineId` is "". */
  machineName?: string;
  /** The branch of the folder of its own its chat works in on the server since it came back; null: none. */
  home?: string | null;
};
/** `kind`, `reason`: server/backend/electron/server/machines/code-out.js, code-back.js. `file`: a new repository came as this file of the chat's outputs. */
export type CopyNote = { kind: string; repo: string; path?: string; reason?: string; count?: number; file?: string };
/** What is on its way to or from a copy, `done` of `total` bytes. `waits`: nothing is, the machine is away. */
export type CopyStep = { step?: string; repo?: string; done?: number; total?: number; waits?: boolean };
/** What stands on the server of the work of a copy. `open`: the open changes, as a branch of their own; `state`: since the fetch before. */
export type CameBranch = { repo: string; branch: string; commits: number; open: boolean; aside?: boolean; state: "new" | "moved" | "same" };
/** For whom is asked: the chat, else the project, else the workspace of a chat that is not made yet and has no project. */
export type MachineScope = { projectId?: string | null; chatId?: string | null; workspaceId?: string | null };

const query = (o: Record<string, string | null | undefined>) => {
  const q = Object.entries(o).filter(([, v]) => v).map(([k, v]) => `${k}=${enc(v as string)}`).join("&");
  return q ? `?${q}` : "";
};
const scopeQuery = ({ chatId, projectId, workspaceId }: MachineScope) => (chatId ? { chatId } : projectId ? { projectId } : { workspaceId });
export const placeMachines = (scope: MachineScope = {}) =>
  api<{ machines: PlaceMachine[] }>(`/api/machines${query(scopeQuery(scope))}`, { cache: "no-store" }).then((r) => r.machines);
export const machineCopies = (machineId?: string) => api<{ copies: MachineCopy[] }>(`/api/machines/copies${query({ machineId })}`, { cache: "no-store" }).then((r) => r.copies);
/** `force`: what the server has not fetched is given up. Refused with COPY_IN_USE, NOT_FETCHED or COPY_LEFT. */
export type RemoveCopyBody = { force: boolean };
export const removeCopy = (id: string, body: RemoveCopyBody) => send<{ ok: boolean }>("DELETE", `/api/machines/copies/${enc(id)}`, body);
/** What was fetched of a copy, into the working folder of its project here: per repository all of it or nothing. */
export type BringBody = { as: "commit" | "open" };
export type Brought = { repo: string; state: "done" | "nothing" | "conflict" | "blocked"; paths: string[]; text?: string; /** Other commits of repositories inside this one are meant; nobody wrote that. */ links?: { path: string; commit: string }[] };
export const bringIn = (copyId: string, body: BringBody) => send<{ repos: Brought[] }>("POST", `/api/machines/copies/${enc(copyId)}/bring`, body).then((r) => r.repos);
/** Fetches what this copy holds, whoever works in it or nobody. */
export const fetchMachineCopy = (copyId: string) => send<unknown>("POST", `/api/machines/copies/${enc(copyId)}/fetch`);
/** What a person says about the folder a chat works in; `folder`: the one they were shown, `answer` null: taken back. `codeBase`: the path of its code view. */
export type TrustBody = { folder: string; answer: "yes" | "no" | null };
export const answerFolderTrust = (codeBase: string, body: TrustBody) => send<unknown>("POST", codeBase.replace(/\/code$/, "/machine/trust"), body);
export const takeTrustBack = (copyId: string) => send<unknown>("DELETE", `/api/machines/copies/${enc(copyId)}/trust`);
export const measureMachine = (id: string) => send<{ checks: MachineChecks }>("POST", `/api/machines/${enc(id)}/checks`).then((r) => r.checks);
/** The way of a sign-in there; `remote` in its body: nobody sits at the machine; its answer names the terminal it runs in. */
export const signInPath = (id: string) => `/api/machines/${enc(id)}/signin`;
export type SetupBody = { what: "claude" | "codex" | "lsp" };
export const setupOnMachine = (id: string, body: SetupBody) => send<unknown>("POST", `/api/machines/${enc(id)}/setup`, body);
/** Ends what is being set up there; nothing of it stays. */
export const cancelSetup = (id: string) => send<unknown>("DELETE", `/api/machines/${enc(id)}/setup`);
export type MachineFolders = { path: string; parent: string | null; folders: { name: string; path: string }[]; more: boolean };
export const machineFolders = (id: string, path: string, scope: MachineScope) =>
  api<MachineFolders>(`/api/machines/${enc(id)}/folders${query({ path, ...scopeQuery(scope) })}`, { cache: "no-store" });

/** What of a project goes along although Git does not know it. `extraFiles` null: nobody has chosen yet. */
export type WhenAway = "wait" | "server";
/** `whenAway`: what a new copy of the project begins with. The minutes null: as the server is set. */
export type ProjectMachineBody = { defaultMachine?: string | null; extraFiles?: string[] | null; whenAway?: WhenAway; awayMinutes?: number | null; backMinutes?: number | null };
export type ProjectMachine = { defaultMachine: string | null; extraFiles: string[] | null; whenAway?: WhenAway; awayMinutes?: number | null; backMinutes?: number | null };
export const projectMachine = (projectId: string) => api<ProjectMachine>(`/api/projects/${enc(projectId)}/machine`, { cache: "no-store" });
export const setProjectMachine = (projectId: string, body: ProjectMachineBody) => send<ProjectMachine>("PUT", `/api/projects/${enc(projectId)}/machine`, body);
/** `chosen`: goes along, as somebody chose it or, as long as nobody has (`asked` false), as the server would. `more`: there are more than are named. */
export type ExtraFile = { path: string; size: number; secret?: boolean; chosen: boolean };
/** `large`: too large to be offered by itself; it goes along when somebody chooses it. */
export type ExtraFiles = { files: ExtraFile[]; more: boolean; large?: { path: string; size: number }[]; asked: boolean };
export const projectMachineFiles = (projectId: string) => api<ExtraFiles>(`/api/projects/${enc(projectId)}/machine-files`, { cache: "no-store" });

// ── The place of a chat ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** `place`: "server" or a machine. `folder`: one that is there; without it a copy of the project. `when`: a running turn ends first, or is stopped.
 *  `endWork`: background work that cannot move ends. `lastState`: back to the server without its machine, with what was fetched last. `instance`: back into this one there ("main", "copy-<name>")
 *  instead of where the chat came from. */
export type PlaceWish = { place: string; folder?: string; when?: "afterTurn" | "now"; endWork?: boolean; lastState?: boolean; instance?: string };
/** `state` "afterTurn": the turn that runs ends where it began, also when it should have been stopped and has not ended yet. "building": the copy is
 *  being made, the chat works on here until it stands. `fetched`: what came back. */
export type PlaceAnswer = { chat: Chat; place: string; state: "now" | "afterTurn" | "building"; copy?: { id: string }; fetched?: { branches?: CameBranch[]; notes?: CopyNote[] } };
export type OpenWork = { kind: string; name: string };
export const changeChatPlace = (chatId: string, wish: PlaceWish) => send<PlaceAnswer>("POST", `/api/chats/${enc(chatId)}/place`, wish);

/** What a chat in a copy does when its machine is away. `onServerSince`: it works on the server for that reason, and goes back by itself; null: it does not.
 *  `goesAt`: a turn waits, and at this moment the chat goes on on the server if the machine is still away. `paused`: it went too often and goes back only when its machine is chosen. */
export type ChatAway = { copyId: string; machine: { id: string; name: string; connected: boolean }; whenAway: WhenAway; awayMinutes: number; backMinutes: number; onServerSince: number | null; goingBack: boolean; goesAt?: number | null; paused?: boolean };
const awayPath = (chatId: string) => `/api/chats/${enc(chatId)}/machine/away`;
/** null: the chat works in no copy, or the server does not know the question yet. */
export async function chatAway(chatId: string): Promise<ChatAway | null> {
  try { return (await api<{ away?: ChatAway | null }>(awayPath(chatId), { cache: "no-store" }))?.away ?? null; } catch (e) {
    if ((e as { httpStatus?: number }).httpStatus === 404) return null;
    throw e;
  }
}
export const setChatAway = (chatId: string, whenAway: WhenAway) => send<{ away: ChatAway | null }>("PUT", awayPath(chatId), { whenAway });

// ── The data of a project's services ────────────────────────────────────────────────────────────────────────────────────────

/** One service with data. `copies`: the way there is for it; "none": it starts empty. `there`: this copy has data of it already. `roles`: its users
 *  beside the administrators; they come along by name only. */
export type DataService = { id: string; name: string; copies: "dump" | "files" | "none"; bytes: number | null; there: boolean; roles?: string[] };
/** `waits`: a start stands still until somebody has chosen. */
export type MachineData = { waits: boolean; running: boolean; error: string; services: DataService[] };
export type DataChoice = { id: string; way: "copy" | "empty"; replace?: boolean };
const dataPath = (chatId: string) => `/api/chats/${enc(chatId)}/machine/data`;
/** null: nothing to choose, also on a server that does not know the question yet. */
export async function machineData(chatId: string): Promise<MachineData | null> {
  try {
    const d = await api<Partial<MachineData>>(dataPath(chatId), { cache: "no-store" });
    return Array.isArray(d?.services) ? { waits: d.waits === true, running: d.running === true, error: typeof d.error === "string" ? d.error : "", services: d.services } : null;
  } catch (e) {
    if ((e as { httpStatus?: number }).httpStatus === 404) return null;
    throw e;
  }
}
/** `cancel`: the start that waits does not happen, or what is being copied ends and goes; whoever asked for it hears that. */
export type DataBody = { services: DataChoice[]; cancel?: boolean };
export const chooseMachineData = (chatId: string, body: DataBody) => send<unknown>("POST", dataPath(chatId), body);
/** The same question once more about the data a service has there already. */
export const askMachineData = (chatId: string, serviceId: number) => send<unknown>("POST", dataPath(chatId), { ask: String(serviceId) });

// ── The services in the folder of a chat ────────────────────────────────────────────────────────────────────────────────────

/** `address`: where it listens there ("localhost:3000"). `exposed`: ports the network of the machine can reach. `waits`: a person has to say first what becomes of its data.
 *  `data`: it stands, and what became of its data can be decided anew. */
export type MachineService = {
  id: number; name: string; kind: string; port: number | null; startCommand: boolean; running: boolean; since: number | null; hasLog: boolean; away: boolean;
  address: string | null; exposed: { port: number; program: string }[]; waits: "data" | null; data?: boolean;
};
/** `instance`: "<project>/machine-<copy>", which the routes of a service take; null: this chat works on no machine. */
export type MachineServices = { machine: { id: string; name: string } | null; instance: string | null; services: MachineService[] };
export const machineServices = (chatId: string) => api<MachineServices>(`/api/chats/${enc(chatId)}/machine/services`, { cache: "no-store" });
/** Of a refusal PORT_OCCUPIED: the service of cbase that has the port, in another copy. */
export type PortHolder = { instance: string; projectId: string; serviceId: number; service: string; chatId: string | null; chat: string };
const servicePath = (instance: string, id: number, what: "start" | "stop" | "log") => `/api/projects/${enc(instance.split("/")[0])}/services/${id}/${what}${query({ instance })}`;
export const startMachineService = (instance: string, id: number) => send<{ waits?: "data" }>("POST", servicePath(instance, id, "start"), { mode: "simple" });
/** `stopped` false: `error` says why, for instance that the machine is away and it ends at the next contact. */
export const stopMachineService = (instance: string, id: number) => send<{ stopped: boolean; error?: string }>("POST", servicePath(instance, id, "stop"), {});
export const machineServiceLog = (instance: string, id: number) => api<{ log: string }>(servicePath(instance, id, "log"), { cache: "no-store" }).then((r) => r.log);
