// The connected machines, as the interface computes them: what a row says, what may be chosen, what a permission still waits for, what stands at
// a chat that works on one. No React, no route (lib/api/machines.ts), no operating system: a machine has a name, a reported system as text and
// capabilities, nothing here asks for more. web/test/machines.test.mjs compiles and runs it.
//
//   machineCopyId(instance)            "machine-<id>" → "<id>": the folder a chat works in; null everywhere else
//   machineBase(chatId)                the code view of such a chat: /api/chats/<id>/code. The chat says where, nothing else does
//   placeRow(machine, own, scope)      one machine in the menu of a chat: its situation, and what a person can do about it
//   grantTree(workspaces, grants)      the permissions as a tree; a workspace covers its projects
//   grantsWith(grants, wish, on)       the list for the PUT after one switch
//   chatsWithout(copies, …)            the chats that lose their permission with it
//   holdsWork(copy)                    does a copy hold work the server has not fetched?
//   noticeAt(…)                        the quiet line at a chat whose machine cannot be reached, was stopped or is no longer allowed
//   cliMissing(checks, provider)       what is missing there before a turn of this provider can begin
//   missingText, missingWay            the same in words, and what the button to the way out says
//   mayBeAsked(checks, path)           may reading this folder bring up a question of the system there?
//   refusalText(e, t)                  why the gateway said no, in the language of the person
//   typedCode(text)                    a code as the gateway wrote it
//   movingAt(copies, chatId)           the copy a chat waits for, or the one that could not be made
//   staysText(copies, projectId)       what of a project stays on the machines when it is removed
//   noteLines(notes, name)             what did not go along, or did not come: per reason one line and its paths
//   signInEnds(s, now)                 how much of a sign-in is left: whether to say so by now
//   cameBack(copies, chatId, instance) the copy whose fetched work can be brought in here
//
// A PERMISSION IS A WISH until the machine has noted it (`confirmed`). Nothing here calls a wish allowed.
import type { ChatAway, CopyNote, CopyStep, DataChoice, DataService, ExtraFile, GrantKind, GrantWish, MachineChecks, MachineCopy, MachineGrant, OwnMachine, PlaceMachine, SignIn } from "./api/machines.js";

type T = (key: string, params?: Record<string, string | number>) => string;

// ── A chat on a machine ─────────────────────────────────────────────────────────────────────────────────────────────────────

const PREFIX = "machine-";
export function machineCopyId(instance: string | null | undefined): string | null {
  const v = typeof instance === "string" ? instance.trim() : "";
  return v.startsWith(PREFIX) && v.length > PREFIX.length ? v.slice(PREFIX.length) : null;
}
export const machineBase = (chatId: string) => `/api/chats/${chatId}/code`;
const BASE = /^\/api\/chats\/([^/?#\s]+)\/code$/;
/** The chat whose code view on a machine this address is, else null. */
export const chatOfMachineBase = (apiBase: string): string | null => BASE.exec(apiBase)?.[1] ?? null;

// ── What may be chosen ──────────────────────────────────────────────────────────────────────────────────────────────────────

export type Scope = { workspaceId: string; projectId: string | null };
export type Allowed = "yes" | "no" | "unconfirmed";
/** What the wishes say for a chat: one for a workspace holds for its projects and for its chats without one. */
export function allowedBy(grants: MachineGrant[], { workspaceId, projectId }: Scope): Allowed {
  const fitting = grants.filter((g) => (g.kind === "workspace" ? g.ref === workspaceId : projectId !== null && g.ref === projectId));
  return fitting.some((g) => g.confirmed) ? "yes" : fitting.length ? "unconfirmed" : "no";
}

export type Situation = "ready" | "stopped" | "forbidden" | "unconfirmed" | "away";
export type PlaceRow = {
  id: string; name: string; situation: Situation;
  /** A phone has said yes already: the machine only has to hear of it. */
  approved: boolean;
  /** A phone the machine knows can say yes. */
  phone: boolean;
  isDefault: boolean;
};
/** `own`: the machine as the gateway knows it, null where it has not been read: then nobody knows about the permission, nothing is claimed about
 *  it, and the server says no if it has to. What stops a person first comes first: a stop, a missing permission, one nobody has confirmed, and
 *  only then that the machine is not there. */
export function placeRow(m: PlaceMachine, own: OwnMachine | null, scope: Scope): PlaceRow {
  const allowed = m.allowed ?? (own ? allowedBy(own.grants, scope) : "yes");
  const situation: Situation = m.stopped || own?.state === "stopped" ? "stopped" : allowed === "no" ? "forbidden" : allowed === "unconfirmed" ? "unconfirmed" : m.connected ? "ready" : "away";
  const waiting = (own?.grants ?? []).filter((g) => allowedBy([g], scope) === "unconfirmed");
  return {
    id: m.id, name: m.name, situation, isDefault: m.isDefault, phone: Boolean(own?.approvers.some((a) => a.known)),
    approved: situation === "unconfirmed" ? waiting.some((g) => g.approved) : situation === "stopped" && own?.startApproved === true,
  };
}
/** Who can confirm: only what is possible is named. */
export const confirmText = (r: { name: string; phone: boolean; approved: boolean }, t: T) =>
  r.approved ? t("Approved. Takes effect when {name} connects.", { name: r.name })
    : r.phone ? t("Confirm on {name} or your iPhone", { name: r.name }) : t("Confirm on {name}", { name: r.name });
/** Why a machine cannot be chosen now; "" when it can. */
export function situationText(r: PlaceRow, scope: { projectId: string | null }, t: T): string {
  switch (r.situation) {
    case "ready": return "";
    case "stopped": return r.approved ? confirmText(r, t) : t("stopped##machine");
    case "forbidden": return scope.projectId ? t("Not allowed for this project") : t("Not allowed for this workspace");
    case "unconfirmed": return confirmText(r, t);
    case "away": return t("not connected");
  }
}
export const startAgainText = (r: { name: string; phone: boolean }, t: T) =>
  r.phone ? t("Start again only on {name} or with your iPhone", { name: r.name }) : t("Start again only on {name}", { name: r.name });

// ── Permissions ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** off; `wished`: nobody has confirmed it; `approved`: a phone has, the machine does not know yet; `on`: it holds. */
export type GrantState = "off" | "wished" | "approved" | "on";
export type GrantNode = GrantWish & { state: GrantState };
export type GrantProject = GrantNode & { /** Through its workspace. */ covered: boolean };
export type GrantWorkspace = GrantNode & { projects: GrantProject[] };
const stateOf = (g: MachineGrant | undefined): GrantState => (!g ? "off" : g.confirmed ? "on" : g.approved ? "approved" : "wished");

/** `rest`: what is wished for something that is no longer there; it can only be taken away. */
export function grantTree(workspaces: { id: string; name: string; projects: { id: string; name: string }[] }[], grants: MachineGrant[]): { tree: GrantWorkspace[]; rest: GrantNode[] } {
  const of = (kind: GrantKind, ref: string) => grants.find((g) => g.kind === kind && g.ref === ref);
  const tree = workspaces.map((w): GrantWorkspace => {
    const state = stateOf(of("workspace", w.id));
    return {
      kind: "workspace", ref: w.id, name: w.name, state,
      projects: w.projects.map((p) => {
        const mine = stateOf(of("project", p.id));
        const covered = state !== "off" && mine !== "on";
        return { kind: "project" as const, ref: p.id, name: p.name, state: covered ? state : mine, covered };
      }),
    };
  });
  const there = new Set(tree.flatMap((w) => [`workspace ${w.ref}`, ...w.projects.map((p) => `project ${p.ref}`)]));
  const rest = grants.filter((g) => !there.has(`${g.kind} ${g.ref}`)).map((g) => ({ kind: g.kind, ref: g.ref, name: g.name, state: stateOf(g) }));
  return { tree, rest };
}
/** The whole list after one switch: the gateway takes it as it is, and what is missing in it is taken away on the machine. */
export function grantsWith(grants: GrantWish[], wish: GrantWish, on: boolean): GrantWish[] {
  const others = grants.filter((g) => !(g.kind === wish.kind && g.ref === wish.ref)).map(({ kind, ref, name }) => ({ kind, ref, name }));
  return on ? [...others, { kind: wish.kind, ref: wish.ref, name: wish.name.slice(0, 120) }] : others;
}
/** The chats on this machine that lose their permission when only `left` stays of `now`: one that had none before loses nothing, and what is only
 *  wished for covers nobody. */
export function chatsWithout(copies: MachineCopy[], machineId: string, now: MachineGrant[], left: GrantWish[]): { id: string; title: string }[] {
  const stays = now.filter((g) => left.some((x) => x.kind === g.kind && x.ref === g.ref));
  const covered = (c: MachineCopy, list: MachineGrant[]) => allowedBy(list, c) === "yes";
  return copies.filter((c) => c.machineId === machineId && covered(c, now) && !covered(c, stays)).flatMap((c) => c.chats);
}
/** Work that is not on the server. A server that does not say (`dirty`) is asked by its last fetch. */
export const holdsWork = (c: MachineCopy) => c.kind === "copy" && c.state === "ready" && (c.dirty ?? !c.fetchedAt);

// ── The line at a chat ──────────────────────────────────────────────────────────────────────────────────────────────────────

/** What the server said last of the turn of a chat there (event `machine_run`); null: nothing. `waits`: the turn stands until the machine is back. */
export type MachineRun = { reachable: boolean; waits: boolean; since: number };
export function machineRunFrom(evt: Record<string, unknown>): { chatId: string; run: MachineRun | null } | null {
  if (evt.type !== "machine_run" || typeof evt.chatId !== "string") return null;
  return { chatId: evt.chatId, run: evt.reachable === false ? { reachable: false, waits: evt.waits === true, since: typeof evt.since === "number" ? evt.since : 0 } : null };
}
export type Notice = {
  kind: "stopped" | "gone" | "forbidden" | "unconfirmed" | "running" | "waiting" | "away"; name: string; since: number;
  /** As in PlaceRow. */
  phone: boolean; approved: boolean; ofProject: boolean;
};
/** `machine`: null once the list is read and does not carry it. `onServer`: the model of this chat works on the server and only its tools there.
 *  What stops a person first comes first, as in the menu (placeRow). */
export function noticeAt({ machine, own, run, busy, onServer, scope }: { machine: PlaceMachine | null; own: OwnMachine | null; run: MachineRun | null; busy: boolean; onServer: boolean; scope: Scope }): Notice | null {
  if (!machine) return { kind: "gone", name: "", since: 0, phone: false, approved: false, ofProject: false };
  const row = placeRow(machine, own, scope);
  const base = { name: machine.name, since: run?.since || machine.lastSeenAt || 0, phone: row.phone, approved: row.approved, ofProject: scope.projectId !== null };
  if (row.situation === "stopped" || row.situation === "forbidden" || row.situation === "unconfirmed") return { kind: row.situation, ...base };
  if (machine.connected && run?.reachable !== false) return null;
  if (busy || run) return { kind: run ? (run.waits ? "waiting" : "running") : onServer ? "waiting" : "running", ...base };
  return { kind: "away", ...base };
}
export function noticeText(n: Notice, when: string, t: T): string {
  switch (n.kind) {
    case "gone": return t("cbase does not know the machine of this chat any more.");
    case "stopped": return `${t("Everything on {name} is stopped.", { name: n.name })} ${n.approved ? confirmText(n, t) : `${startAgainText(n, t)}.`}`;
    case "forbidden": return `${n.ofProject ? t("This project is no longer allowed on {name}.", { name: n.name }) : t("This workspace is no longer allowed on {name}.", { name: n.name })} ${t("Nothing new of this chat starts there.")}`;
    case "unconfirmed": return `${n.approved ? confirmText(n, t) : `${confirmText(n, t)}.`} ${t("Until then nothing new of this chat starts there.")}`;
    case "running": return t("{name} is not reachable since {time}. The agent goes on working there; the history follows.", { name: n.name, time: when });
    case "waiting": return t("{name} is not reachable since {time}. The running command finishes there; the next step waits, because this model works on the server.", { name: n.name, time: when });
    case "away": return t("{name} is not connected. Wake it, or continue on the server.", { name: n.name });
  }
}
/** Why a chat of a machine works on the server just now. */
export const awayText = (a: ChatAway, when: string, t: T): string =>
  !a.machine.connected ? t("On the server since {time}, {name} is away", { time: when, name: a.machine.name })
    : a.goingBack ? t("Going back to {name}", { name: a.machine.name })
    : t("On the server since {time}, {name} is connected again", { time: when, name: a.machine.name });
/** Why a parked turn waits for its machine: `evidence` of the wait row, "places", "update" or "copy" (the one it begins in is still being made); anything
 *  else: it is not back yet, and `goesAt` says when the chat goes on on the server instead ("": it does not). `m` null: which machine is not known here (yet), and still
 *  nobody waits for a limit. */
export const waitText = (evidence: string, m: { name: string; connected?: boolean; slots?: { used: number; max: number } } | null, goesAt: string, t: T): string =>
  !m ? t("Waits for its machine.")
    : evidence === "copy" && m.connected !== false ? t("Begins as soon as the copy on {name} stands.", { name: m.name })
    : evidence === "places" && m.slots ? t("Waits for a free place on {name} ({used} of {max})", { name: m.name, used: m.slots.used, max: m.slots.max })
    : evidence === "update" ? t("{name} takes a new version of cbase first.", { name: m.name })
    : goesAt && evidence !== "copy" ? t("Waits for {name}. If it is still away at {time}, the chat goes on on the server.", { name: m.name, time: goesAt }) : t("Waits until {name} is connected again.", { name: m.name });
/** What of a project stays on the machines when it is removed, with its databases; "" for nothing. */
export function staysText(copies: MachineCopy[], projectId: string, t: T): string {
  const names = copies.filter((c) => c.projectId === projectId && c.state !== "error").map((c) => `${c.root || t("a copy that is not finished")}${c.data?.length ? ` (${t("with databases in Docker: {names}", { names: c.data.join(", ") })})` : ""}`);
  return names.length ? t("This stays on your machines, and cbase can no longer open or delete it: {names}", { names: names.join(", ") }) : "";
}
/** A moment, as short as it can be said: the time today, else the day with it. */
export function momentText(ms: number, now: number, locale: string): string {
  if (!ms) return "?";
  const d = new Date(ms), n = new Date(now);
  const time: Intl.DateTimeFormatOptions = { hour: "2-digit", minute: "2-digit" };
  return d.toDateString() === n.toDateString() ? d.toLocaleTimeString(locale, time)
    : d.toLocaleString(locale, { day: "numeric", month: "short", ...(d.getFullYear() === n.getFullYear() ? {} : { year: "numeric" }), ...time });
}

/** The newest copy made for this chat, as long as the chat is not in it: being made, or failed. One that was given up is no failure. */
export function movingAt(copies: MachineCopy[], chatId: string): MachineCopy | null {
  const last = copies.filter((c) => c.kind === "copy" && c.chatId === chatId && !c.chats.some((x) => x.id === chatId)).sort((a, b) => b.createdAt - a.createdAt)[0];
  return last && (last.state === "building" || last.state === "error") ? last : null;
}
/** Work of this chat that stands on the server and was not merged by anybody here: only once the chat works on the server again. */
export function cameBack(copies: MachineCopy[], chatId: string, instance: string | null | undefined): MachineCopy | null {
  if (machineCopyId(instance) !== null) return null;
  return copies.filter((c) => c.kind === "copy" && c.chatId === chatId && c.state === "ready" && c.branches?.some((b) => b.open || b.commits > 0)).sort((a, b) => b.createdAt - a.createdAt)[0] ?? null;
}
/** How far a copy is, in a word or in percent. `connected` false: it waits for its machine, whatever was said last. */
export function stepText(step: CopyStep | null | undefined, connected: boolean, t: T): string {
  if (!connected || step?.waits) return t("waits until it is connected again");
  if (step?.total && typeof step.done === "number") return `${Math.min(100, Math.floor((step.done / step.total) * 100))} %`;
  return step?.step === "send" ? t("sends the code") : step?.step === "files" ? t("sends files") : step?.step === "build" ? t("checks it out") : step?.step === "fetch" ? t("fetches the work") : t("prepares");
}

/** `kind` or `kind reason` of a note → what it means; {name}: the machine. Without `reason` a kind stands for all of its reasons. */
export const NOTES: Record<string, string> = {
  "left-out secret": "Looks like a secret",
  "left-out large": "Too large",
  "left-out unreadable": "Could not be read",
  "left-out": "No ordinary file",
  "extra gone": "Chosen, but no longer there",
  "extra large": "Files outside of Git that are too large to be offered by themselves",
  "extra": "Files outside of Git that were not chosen",
  "worktree broken": "A working folder that cannot be read",
  "worktree": "Another working folder of a repository",
  "pointer": "Large files (Git LFS) whose content is missing",
  "stash": "Stashes",
  "unfinished": "A merge or rebase was under way; it did not move along",
  "broken": "A repository that cannot be read",
  "missing": "A repository {name} does not have any more",
  "gone": "A repository that is no longer in the project here",
  "new-repo file": "A new repository; it lies as a file in the outputs of the chat",
  "new-repo": "A new repository; it is only on {name}",
  "refused": "Could not be taken over",
};
export type NoteLine = { key: string; text: string; names: string[] };
/** One line per reason, in the order they were told; `more`: the server names only the first of them. */
export function noteLines(notes: CopyNote[] | undefined, name: string, t: T): { lines: NoteLine[]; more: boolean } {
  const lines = new Map<string, NoteLine>();
  for (const n of notes ?? []) {
    if (n.kind === "more") continue;
    const own = `${n.kind} ${n.file ? "file" : n.reason ?? ""}`, key = NOTES[own] ? own : n.kind;
    const line = lines.get(key) ?? { key, text: NOTES[key] ? t(NOTES[key], { name }) : key, names: [] };
    const where = [n.repo, n.path].filter(Boolean).join("/") || (n.kind === "stash" || n.kind === "unfinished" ? "" : ".");
    line.names.push([where, n.kind === "stash" ? String(n.count ?? "") : n.kind === "refused" ? n.reason : n.file].filter(Boolean).join(": "));
    lines.set(key, line);
  }
  return { lines: [...lines.values()].map((l) => ({ ...l, names: l.names.filter(Boolean) })), more: Boolean(notes?.some((n) => n.kind === "more")) };
}

// ── Connecting ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Letters and length of a code: server/gateway/machine-contract.js CODE_LETTERS, CODE_LENGTH (bound in web/test/machines.test.mjs). */
export const CODE_LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const CODE_LENGTH = 8;
/** What was typed, as the gateway wrote it; null as long as it is none. Case, spaces and dashes do not count. */
export function typedCode(text: string): string | null {
  const code = text.toUpperCase().replace(/[\s-]/g, "");
  return code.length === CODE_LENGTH && [...code].every((c) => CODE_LETTERS.includes(c)) ? code : null;
}
/** The one line for a machine without the app. */
export const installLine = (origin: string) => `curl -fsSL ${origin}/gw/machine/install | sh`;
/** The system as the machine reports it. */
export const platformText = (p: { os?: string; arch?: string; name?: string } | null | undefined): string => p?.name || [p?.os, p?.arch].filter(Boolean).join(" ");
/** Connected since the page was looked at last; for somebody who never looked, every one. */
export const newSince = (machines: OwnMachine[], looked: number) => machines.filter((m) => m.createdAt > looked);

// ── What goes along, and data ───────────────────────────────────────────────────────────────────────────────────────────────

/** What a data card opens with: what is there stays, a database that can be copied is, everything else starts empty. */
export type DataWay = "keep" | "copy" | "empty";
export const dataFirst = (services: DataService[]): Record<string, DataWay> =>
  Object.fromEntries(services.map((s) => [s.id, s.there ? "keep" : s.copies === "dump" ? "copy" : "empty"]));
/** The body of the choice. What stays as it is is not named; what is there and gets something else is replaced, and says so. */
export const dataChoices = (services: DataService[], ways: Record<string, DataWay>): DataChoice[] => services.flatMap((s) => {
  const way = ways[s.id];
  return way === "copy" || way === "empty" ? [{ id: s.id, way, ...(s.there ? { replace: true } : {}) }] : [];
});

// ── What is there ───────────────────────────────────────────────────────────────────────────────────────────────────────────

const PERMISSIONS: Record<string, string> = { desktop: "Folder Desktop", documents: "Folder Documents", downloads: "Folder Downloads", "local-network": "Local network" };
/** What a system asks its person for, by the id the machine reports; an id nobody knows here is shown as it is. */
/** Reading this folder may bring up a question of the system over there, which only somebody in front of that machine can answer: it guards the folder, and
 *  the machine has never put the question itself. What the system would say nobody can ask it, so this is a "may". `~` is the home of the person there. */
export function mayBeAsked(checks: MachineChecks | null | undefined, path: string): boolean {
  const id = /^(?:~|\/Users\/[^/]+)\/(Desktop|Documents|Downloads)(?:\/|$)/.exec(path.trim())?.[1].toLowerCase();
  return Boolean(id) && (checks?.permissions ?? []).some((p) => p.id === id && p.state === "unasked");
}
export const permissionText = (id: string, t: T) => (PERMISSIONS[id] ? t(PERMISSIONS[id]) : id);

/** A standing permission as its list shows it: the call, and where it holds ("" on the server). The rule itself names its machine by the id
 *  (runs/permissions.js); one that neither list has any more was removed, and as long as they are not read nothing is claimed about it. */
export function permissionRule(rule: string, own: readonly Pick<OwnMachine, "id" | "name">[] | null, here: readonly Pick<PlaceMachine, "id" | "name">[] | null, t: T): { call: string; where: string } {
  const [, call, id] = /^(.*) @machine:([A-Za-z0-9_-]+)$/s.exec(rule) ?? [];
  if (!id) return { call: rule, where: "" };
  const name = own?.find((m) => m.id === id)?.name ?? here?.find((m) => m.id === id)?.name;
  return { call, where: name ? t("Only on {name}", { name }) : here ? t("Only on a machine that was removed") : t("Only on a connected machine") };
}

/** A sign-in is worth a word a week before it ends: after that, turns there no longer begin. */
export function signInEnds(s: Pick<SignIn, "signedIn" | "endsAt">, now: number): "soon" | null {
  const at = s.signedIn && s.endsAt ? new Date(s.endsAt).getTime() : NaN;
  return at - now < 7 * 86_400_000 ? "soon" : null;
}
/** The programs that think where they run. The model of every other provider works on the server. */
const CLI: Record<string, string> = { claude: "Claude Code", codex: "Codex" };
const SIGN_IN: Record<string, string> = { claude: "Claude", codex: "Codex" };
export const worksOnServer = (provider: string) => !(provider in CLI);
/** What stands against a turn of this provider there, as measured; null: nothing, or nobody has asked yet. */
export function cliMissing(checks: MachineChecks | null | undefined, provider: string): { what: "load" | "signin"; name: string } | null {
  const cli = worksOnServer(provider) ? undefined : checks?.cli?.[provider as "claude" | "codex"];
  if (!cli) return null;
  return !cli.version ? { what: "load", name: CLI[provider] } : cli.signedIn === false ? { what: "signin", name: SIGN_IN[provider] } : null;
}

type Missing = NonNullable<ReturnType<typeof cliMissing>>;
export const missingText = (m: Missing, t: T) => (m.what === "load" ? t("{provider} is not loaded there yet, so no turn could begin.", { provider: m.name }) : t("Nobody is signed in to {provider} there, so no turn could begin.", { provider: m.name }));
export const missingWay = (m: Missing, name: string, t: T) => (m.what === "load" ? t("Load {provider} on {name}", { provider: m.name, name }) : t("Sign in to {provider} on {name}", { provider: m.name, name }));

// ── What the gateway refuses ────────────────────────────────────────────────────────────────────────────────────────────────

const SECRETS_NAMED = 4;
/** Which of the chosen files outside of Git hold secrets, said before the copy is made; "" when none does. */
export function secretsText(files: ExtraFile[], chosen: string[], t: T): string {
  const paths = files.filter((f) => f.secret && chosen.includes(f.path)).map((f) => f.path);
  const names = paths.slice(0, SECRETS_NAMED).join(", "), n = paths.length - SECRETS_NAMED;
  return paths.length ? t("These files go along, with the secrets in them: {names}", { names: n > 0 ? t("{names} and {n} more", { names, n }) : names }) : "";
}

/** The refusals of server/gateway/machine-contract.js CODES a page can meet: the gateway writes them in English only, the server of the person in
 *  their language. web/test/machines.test.mjs holds that none is missing. */
export const REFUSALS: Record<string, string> = {
  BODY: "The gateway does not take this value.",
  NOT_FOUND: "This machine is not connected to your account any more.",
  MACHINE_UNKNOWN: "This machine is not connected to your account any more.",
  CODE_UNKNOWN: "This code is unknown or has run out. The machine shows a new one when you start there again.",
  APPROVER_UNKNOWN: "This iPhone is not known for this machine any more.",
  REV: "The machine was changed somewhere else meanwhile. Try again.",
  NAME: "Another machine has this name already.",
  FULL: "You can connect at most 10 machines. Remove one first.",
  TOO_MANY: "Too many attempts. Try again later.",
};
/** Only for answers of the gateway: the codes of the person's own server mean other things and bring their sentence. */
export function refusalText(e: unknown, t: T): string {
  const f = (e ?? {}) as { code?: unknown; message?: unknown };
  const known = typeof f.code === "string" && Object.hasOwn(REFUSALS, f.code) ? REFUSALS[f.code] : null;
  return known ? t(known) : String(f.message || e);
}
/** What the person's own server refuses because it does not know what this page sends, or misses something: it is older or newer, and its sentence is
 *  one about fields. */
const OF_FORM = ["BODY", "PLACE_INVALID"];
/** The sentence of the person's own server, but for those: then `instead`, or that the two do not go together. */
export function serverText(e: unknown, t: T, instead = "The app and the server do not understand each other here: one of them is older. Bring both to the same version."): string {
  const f = (e ?? {}) as { code?: unknown; message?: unknown };
  return OF_FORM.includes(String(f.code)) ? t(instead) : String(f.message || e);
}
