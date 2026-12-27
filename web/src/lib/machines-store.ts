"use client";

// The connected machines for everything that shows them, read ONCE per page: what the gateway knows (wishes, phones, stop, log), what the
// person's server knows (what was measured there, places in use), and the folders chats work in, which give a chat's place its name. All of
// it is read again on the event `machine`, and after the event stream came back: what was missed meanwhile nobody says again.
//
// A list that was not read is null, never empty; what was read once stays when a later read fails. Without a gateway there is no list of it.
// Whoever is about to end something asks anew (`copiesNow`): an old list or none is no answer to who works there.
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { subscribeGlobalEvents } from "@/lib/api";
import { machineCopies, ownMachines, placeMachines, type CopyStep, type MachineCopy, type OwnMachine, type PlaceMachine } from "@/lib/api/machines";
import { useGateway } from "@/lib/gateway-user";
import { machineCopyId, machineRunFrom, newSince, type MachineRun } from "@/lib/machines";

export type Machines = {
  own: OwnMachine[] | null; packages: string[]; here: PlaceMachine[] | null; copies: MachineCopy[] | null;
  /** Why the last read of the first two failed; "" after it went well. `copiesReason`: the same for the folders. */
  reason: string; copiesReason: string;
  /** What was said of the turns on a machine that cannot be reached, per chat. */
  runs: ReadonlyMap<string, MachineRun>;
  /** What is on its way for a copy right now. */
  steps: ReadonlyMap<string, CopyStep>;
};
const NOTHING: Machines = { own: null, packages: [], here: null, copies: null, reason: "", copiesReason: "", runs: new Map(), steps: new Map() };
let held = NOTHING;
const listeners = new Set<() => void>();
const set = (part: Partial<Machines>) => { held = { ...held, ...part }; for (const f of [...listeners]) f(); };

let gateway = false, off: (() => void) | null = null, inits = 0;
const text = (e: unknown) => String((e as Error)?.message || e);

/** One question at a time; what is asked for meanwhile is asked once more behind it, so an older answer never stands last. */
function asking(read: () => Promise<void>) {
  let running: Promise<void> | null = null, again = false;
  return () => {
    if (running) { again = true; return running; }
    running = (async () => { do { again = false; await read(); } while (again); })().finally(() => { running = null; });
    return running;
  };
}
const readMachines = asking(async () => {
  const [own, here] = await Promise.allSettled([gateway ? ownMachines() : Promise.resolve(null), placeMachines()]);
  const failed = [own, here].find((r) => r.status === "rejected") as PromiseRejectedResult | undefined;
  set({
    ...(own.status === "fulfilled" && own.value ? { own: own.value.machines, packages: own.value.packages } : {}),
    ...(here.status === "fulfilled" && Array.isArray(here.value) ? { here: here.value } : {}), reason: failed ? text(failed.reason) : "",
  });
});
/** Reads the folders; a failure leaves the names out until the next chat or event asks again. */
export const readCopies = asking(async () => { try { set({ copies: await machineCopies(), copiesReason: "" }); } catch (e) { set({ copiesReason: text(e) || "?" }); } });
/** The folders of this machine as they are now, read for this question; null: nobody knows, `reason` says why. */
export async function copiesNow(machineId: string): Promise<{ copies: MachineCopy[] | null; reason: string }> {
  await readCopies();
  return held.copiesReason || !held.copies ? { copies: null, reason: held.copiesReason } : { copies: held.copies.filter((c) => c.machineId === machineId), reason: "" };
}
/** Reads the machines again: after a change of one's own, and by hand. */
export const readMachinesAgain = () => { void readCopies(); return readMachines(); };
/** What is known now, for a step that has just waited for something and cannot wait for the next picture. */
export const machinesNow = () => held;
/** The answer to a change of one's own: it stands before the event comes. */
export const machineChanged = (m: OwnMachine) => set({ own: (held.own ?? []).map((x) => (x.id === m.id ? m : x)) });

function heard(evt: { type?: string } & Record<string, unknown>) {
  if (evt.type === "init" && inits++ > 0) { set({ runs: new Map(), steps: new Map() }); void readMachinesAgain(); }
  if (evt.type === "machine") {
    void readMachines();
    if (held.copies) void readCopies();
    if (evt.connected === true && held.runs.size) {
      const there = new Set((held.copies ?? []).filter((c) => c.machineId === evt.id).flatMap((c) => c.chats.map((x) => x.id)));
      set({ runs: new Map([...held.runs].filter(([chat]) => !there.has(chat))) });
    }
  }
  if (evt.type === "machine_copy" && typeof evt.id === "string") {
    const id = evt.id, steps = new Map(held.steps), going = typeof evt.step === "string" || evt.waits === true;
    if (going) steps.set(id, evt as CopyStep); else steps.delete(id);
    // A percent more changes no row; the list is only read again when the row did.
    const row = held.copies?.find((c) => c.id === id);
    set({ steps });
    if (!going || !row || row.state !== evt.state) void readCopies();
  }
}
/** What the stream of a CHAT says of the turn it has on a machine (`machine_run`): only that stream carries it, nobody else is told. */
export function heardAtChat(evt: Record<string, unknown>) {
  const said = machineRunFrom(evt);
  if (!said) return;
  const runs = new Map(held.runs);
  if (said.run) runs.set(said.chatId, said.run); else runs.delete(said.chatId);
  set({ runs });
}
function subscribe(f: () => void) {
  listeners.add(f);
  if (!off) { inits = 0; off = subscribeGlobalEvents(heard); void readMachines(); }
  return () => {
    listeners.delete(f);
    // Nobody listens any more, so what is held grows old unseen: whoever comes next reads anew, with the old standing until then.
    if (!listeners.size) { off?.(); off = null; }
  };
}

export function useMachines(): Machines {
  const behind = useGateway() !== null;
  gateway = behind;
  return useSyncExternalStore(subscribe, () => held, () => NOTHING);
}

// A folder nobody has heard of is asked for once: a chat that has just moved stands in a list that was read before.
const asked = new Set<string>();
export type ChatMachine = { copyId: string; copy: MachineCopy | null; machine: PlaceMachine | null; own: OwnMachine | null; /** Both lists are read: null then means that it is gone. */ known: boolean };
/** The machine a chat works on; null for a chat on the server. */
export function chatMachine(m: Machines, instance: string | null | undefined): ChatMachine | null {
  const copyId = machineCopyId(instance);
  if (copyId === null) return null;
  const copy = m.copies?.find((c) => c.id === copyId) ?? null;
  return {
    copyId, copy, machine: (copy && m.here?.find((x) => x.id === copy.machineId)) ?? null, own: (copy && m.own?.find((x) => x.id === copy.machineId)) ?? null,
    known: m.copies !== null && m.here !== null && (copy !== null || asked.has(copyId)),
  };
}
export function useChatMachine(instance: string | null | undefined): ChatMachine | null {
  const m = useMachines();
  const copyId = machineCopyId(instance);
  const missing = copyId !== null && !m.copies?.some((c) => c.id === copyId);
  useEffect(() => {
    if (!missing || copyId === null || asked.has(copyId)) return;
    void readCopies().then(() => { if (held.copies) { asked.add(copyId); set({}); } });
  }, [missing, copyId]);
  return useMemo(() => chatMachine(m, instance), [m, instance]);
}
/** The names of the machines by the folder of a chat, for lists: "machine-<id>" → name. Folders are only read where a chat works on one. */
export function useMachineNames(instances: readonly (string | null | undefined)[]): (instance: string | null | undefined) => string | null {
  const m = useMachines();
  const wanted = instances.map(machineCopyId).filter((id): id is string => id !== null && !m.copies?.some((c) => c.id === id) && !asked.has(id)).sort().join(" ");
  useEffect(() => {
    if (wanted) void readCopies().then(() => { if (held.copies) for (const id of wanted.split(" ")) asked.add(id); });
  }, [wanted]);
  return useMemo(() => (instance) => chatMachine(m, instance)?.machine?.name ?? null, [m]);
}

// The moment of the newest machine this person has seen on the page, per account: behind the gateway several share a browser.
const LOOKED = "cbase-machines-looked";
const lookedHere = new Map<string, number>(); // also where nothing can be stored
/** 0 for somebody who never looked: every machine is new then, also one that somebody else connected. With `shown` it is noted. */
export function lookedAtMachines(account: string, shown?: OwnMachine[]): number {
  const key = `${LOOKED}:${account}`;
  let before = lookedHere.get(key) ?? 0;
  try { before = Math.max(before, Number(localStorage.getItem(key)) || 0); } catch { /* as remembered here */ }
  const now = Math.max(before, ...(shown ?? []).map((m) => m.createdAt));
  if (now > before) {
    lookedHere.set(key, now);
    try { localStorage.setItem(key, String(now)); } catch { /* until the page is loaded anew */ }
    set({});
  }
  return now;
}
/** The machines connected since this person looked at the page last; none without a gateway or before the list is read. */
export function useNewMachines(): OwnMachine[] {
  const account = useGateway()?.user.username;
  const { own } = useMachines();
  return account !== undefined && own ? newSince(own, lookedAtMachines(account)) : [];
}
