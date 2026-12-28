"use client";

// Where a chat works, for everything at the chat: the machine it is on, the ones it could go to, and the ways there and back, as ONE object that
// ChatPane makes (`useChatPlace`) and the stage hands on. The sheets hang on it (`sheet`), so one of them stays open while the menu that opened
// it is gone. Choosing never moves a chat by itself: a sheet says what moves, what ends and what stays, then its yes does it.
//
// THE CHAT IS THE ONE IT WAS OPENED FOR. A sheet carries whose it is (`of`: the chat, or the draft of this workspace and project) and what it
// names; it stands only while that one is open. A step that waits for something (the windows of the app) looks again afterwards, and a draft hands
// its sheet on to the one chat that is made of it.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AllowMachine } from "@/components/machines/AllowMachine";
import { useThisMachine } from "@/components/machines/MachineConnect";
import { BackToServer, BringIn, MoveToMachine } from "@/components/machines/MoveChat";
import { Hint, ghostSm } from "@/components/CbKit";
import { errorFields, type Chat, type Workspace } from "@/lib/api";
import { changeChatPlace, removeCopy, type CopyStep, type GrantWish, type MachineCopy, type OwnMachine, type PlaceAnswer } from "@/lib/api/machines";
import { nameRoot } from "@/lib/buffer-coordinates";
import { useT } from "@/lib/i18n";
import { cameBack, cliMissing, machineBase, missingText, missingWay, movingAt, placeRow, startAgainText, worksOnServer, type PlaceRow, type Scope } from "@/lib/machines";
import { machinesNow, readCopies, readMachinesAgain, useChatMachine, useMachines, type ChatMachine } from "@/lib/machines-store";
import { openSettings } from "@/lib/settings-jump";
import { shellMachine, shellMachineCan, shellMachineId } from "@/lib/shell-bridge";
import { instanceTitle } from "@/components/projects/InstanceDialogs";

type Bound = { of: string; chatId: string | null; project: { id: string; name: string } | null };
type Sheet = Bound & ({ kind: "to"; machineId: string } | { kind: "allow"; machineId: string; then: boolean } | { kind: "back"; on: ChatMachine; to: string | null } | { kind: "bring"; copy: MachineCopy });
export type ChatPlace = {
  /** The machine the open chat works on; null: on the server. */
  on: ChatMachine | null;
  rows: PlaceRow[];
  scope: Scope;
  /** A copy this chat waits for, or that could not be made. */
  moving: { copy: MachineCopy; name: string; step: CopyStep | null; /** `false`: it waits for the machine. */ connected: boolean; /** That machine was removed. */ gone: boolean } | null;
  /** Fetched work that nobody has brought in yet. */
  came: MachineCopy | null;
  to: (machineId: string) => void;
  allow: (machineId: string) => void;
  /** To the server; `to`: into this instance instead of the one the chat came from. */
  back: (to?: string) => void;
  bring: () => void;
  /** The chat stays on the server; one that was to begin elsewhere begins here. */
  giveUp: () => Promise<void>;
  /** In the desktop app: this chat goes on on the machine the app runs on. null: a browser, or it is there already. */
  here: { name: string | null; go: () => void; busy: boolean } | null;
  sheet: React.ReactNode;
};

export function useChatPlace({ workspace, projectId, activeChat, turn, provider, mode, ensureChat, setChats, pushInfo, tellAgent }: {
  workspace: Workspace; projectId: string | null; activeChat: Chat | undefined;
  /** A turn of the open chat runs. */
  turn: boolean;
  provider: string;
  /** The permission mode of the open chat, or of the draft; "": full access. */
  mode: { now: string; pick: (id: string) => Promise<unknown> };
  ensureChat: () => Promise<string>;
  setChats: React.Dispatch<React.SetStateAction<Chat[]>>;
  pushInfo: (title: string, body: string) => void;
  /** A message of the person into the open chat. */
  tellAgent: (text: string) => void;
}): ChatPlace {
  const t = useT();
  const { own, here: listed, copies, steps, runs } = useMachines();
  const on = useChatMachine(activeChat?.instance);
  const chatId = activeChat?.id ?? null;
  // What its tabs are called, also the ones that stayed open after the chat went back. The same word again changes nothing.
  if (chatId) nameRoot(machineBase(chatId), on?.machine?.name, t("Machine"));
  const fixed = Boolean(activeChat?.instancePinned || activeChat?.archivedAt);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const thisMachine = useThisMachine(own);
  const project = projectId ? workspace.projects.find((p) => p.id === projectId) ?? null : null;
  const scope = useMemo(() => ({ workspaceId: workspace.id, projectId }), [workspace.id, projectId]);
  const rows = useMemo(() => (fixed || !listed ? [] : listed.map((m) => placeRow(m, own?.find((o) => o.id === m.id) ?? null, scope))), [fixed, listed, own, scope]);
  // The folders are read with every chat that is opened, also without a machine: the one a chat was to begin on may have been removed, and then only its
  // row says where the chat stands.
  const read = listed !== null;
  useEffect(() => { if (read && chatId) void readCopies(); }, [read, chatId]);
  const of = chatId ?? `draft ${workspace.id} ${projectId ?? ""}`;
  const ofNow = useRef(of);
  useLayoutEffect(() => { ofNow.current = of; }, [of]);
  useEffect(() => { setSheet((s) => (s && s.of !== of ? null : s)); }, [of, sheet]);
  const bound = (): Bound => ({ of, chatId, project: project && { id: project.id, name: project.name } });

  const failed = useCallback((e: unknown) => pushInfo("Note", errorFields(e).text), [pushInfo]);
  const nameOf = (id: string) => listed?.find((m) => m.id === id)?.name ?? own?.find((m) => m.id === id)?.name ?? "";
  const placed = useCallback((id: string, instance: string | null | undefined) => setChats((cs) => cs.map((c) => (c.id === id ? { ...c, instance: instance ?? null } : c))), [setChats]);
  const moved = (answer: PlaceAnswer) => {
    placed(answer.chat.id, answer.chat.instance);
    if (answer.state === "afterTurn") pushInfo("Note", t("The running turn ends where it began. The next one begins at the new place."));
    void readCopies();
  };
  const wishesFor = (p: Bound["project"]): GrantWish[] => [
    ...(p ? [{ kind: "project" as const, ref: p.id, name: p.name }] : []), { kind: "workspace" as const, ref: workspace.id, name: workspace.name },
  ];

  // In the desktop app one click leads through everything that is missing: connect, start again, allow, then the sheet of the move. Each step asks
  // its person in a window of its own; one that changed nothing (it was cancelled) is said instead of asked again.
  const [going, setGoing] = useState(false);
  const rowNow = (id: string): PlaceRow | null => {
    const now = machinesNow(), m = now.here?.find((x) => x.id === id);
    return m ? placeRow(m, now.own?.find((o) => o.id === id) ?? null, scope) : null;
  };
  const goOn = (id: string) => {
    const row = rowNow(id);
    // The gateway may know the machine a moment before the server of the person does.
    const name = row?.name ?? machinesNow().own?.find((o) => o.id === id)?.name ?? t("This machine##here");
    if (ofNow.current !== of) pushInfo("Note", activeChat?.title ? t("“{chat}” was not moved to {name}: another chat was opened meanwhile.", { chat: activeChat.title, name }) : t("The chat was not moved to {name}: another one was opened meanwhile.", { name }));
    else if (!row) pushInfo("Note", t("{name} is not connected yet. Try again in a moment.", { name }));
    else if (row.situation === "ready") setSheet({ kind: "to", machineId: id, ...bound() });
    else if (row.situation === "forbidden") setSheet({ kind: "allow", machineId: id, then: true, ...bound() });
    else pushInfo("Note", row.situation === "stopped" ? `${startAgainText(row, t)}.` : row.situation === "away" ? t("{name} is not connected yet. Try again in a moment.", { name: row.name }) : t("Confirm it on {name} first.", { name: row.name }));
  };
  const goHere = async () => {
    setGoing(true);
    try {
      const which = () => shellMachineId(window, window.location.origin);
      let id = await which();
      if (!id) {
        await shellMachine(window, "connect");
        await readMachinesAgain();
        id = await which();
        if (!id) return;
      }
      const missing = rowNow(id)?.situation;
      if (missing === "stopped" || missing === "unconfirmed") {
        await shellMachine(window, missing === "stopped" ? "start" : "allow");
        await readMachinesAgain();
      }
      goOn(id);
    } catch (e) { failed(e); } finally { setGoing(false); }
  };

  const waiting = chatId && copies ? movingAt(copies, chatId) : null;
  const ownOf = (id: string): OwnMachine | null => own?.find((m) => m.id === id) ?? null;
  const close = () => setSheet(null);
  const to = (machineId: string) => setSheet({ kind: "to", machineId, ...bound() });
  /** The draft becomes a chat with the yes of its sheet, and the sheet is that chat's from then on, also when a refusal keeps it open. */
  const madeForSheet = async () => {
    const id = await ensureChat();
    setSheet((s) => (s?.of === of ? { ...s, of: id, chatId: id } : s));
    return id;
  };
  const signIn = (machineId: string) => {
    const missing = cliMissing(listed?.find((m) => m.id === machineId)?.checks, provider);
    if (!missing) return undefined;
    const name = nameOf(machineId);
    return (
      <div className="mb-3" data-machine-signin-hint={missing.what}>
        <Hint tone="warn">
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1.5"><span className="min-w-0 flex-1 basis-48">{missingText(missing, t)}</span>
            <button type="button" className={ghostSm} onClick={() => { close(); openSettings(`machines:${machineId}`); }}>{missingWay(missing, name, t)}</button></span>
        </Hint>
      </div>
    );
  };
  const open = sheet?.of === of ? sheet : null;
  const goal = waiting ? listed?.find((m) => m.id === waiting.machineId) : undefined;
  return {
    on, rows, scope,
    moving: waiting ? { copy: waiting, name: nameOf(waiting.machineId) || waiting.machineName || t("Machine"), step: steps.get(waiting.id) ?? waiting.step ?? null, connected: goal?.connected !== false, gone: Boolean(listed) && !goal } : null,
    came: chatId && copies ? cameBack(copies, chatId, activeChat?.instance) : null,
    to, allow: (machineId) => setSheet({ kind: "allow", machineId, then: false, ...bound() }),
    back: (instance) => { if (chatId && on) setSheet({ kind: "back", on, to: instance ?? null, ...bound() }); },
    bring: () => { const copy = chatId && copies ? cameBack(copies, chatId, activeChat?.instance) : null; if (copy) setSheet({ kind: "bring", copy, ...bound() }); },
    giveUp: async () => {
      if (!waiting || !chatId) return;
      // One that failed is only a row any more; one that is being made ends when the chat is said to stay, and so does one it was to begin in.
      await (waiting.state === "error" && !waiting.begins ? removeCopy(waiting.id, { force: true }) : changeChatPlace(chatId, { place: "server" })).then(() => readCopies(), failed);
    },
    here: !fixed && activeChat && thisMachine !== undefined && (thisMachine === null ? shellMachineCan(window, "connect") : on?.machine?.id !== thisMachine)
      ? { name: thisMachine ? nameOf(thisMachine) || null : null, go: () => void goHere(), busy: going } : null,
    sheet: !open ? null
      : open.kind === "to" ? (
        <MoveToMachine machine={{ id: open.machineId, name: nameOf(open.machineId) }} isThis={thisMachine === open.machineId} workspaceId={workspace.id} project={open.project} chatId={open.chatId} turn={turn} hint={signIn(open.machineId)}
          mode={mode} provider={provider} thinksHere={worksOnServer(provider)} ensureChat={madeForSheet} onMoved={(a) => { setSheet((s) => (s?.chatId === a.chat.id ? null : s)); moved(a); }} onClose={close} />
      ) : open.kind === "allow" && ownOf(open.machineId) ? (
        <AllowMachine machine={ownOf(open.machineId)!} wishes={wishesFor(open.project)} onClose={close}
          onAllowed={() => { if (open.then) goOn(open.machineId); }} />
      ) : open.kind === "back" && open.chatId ? (
        // It says what holds now, also when the machine goes away or comes back meanwhile; once the chat has left, what stood there last.
        <BackToServer on={on?.copyId === open.on.copyId ? on : open.on} chatId={open.chatId} turn={turn || runs.get(open.chatId)?.reachable === false} to={open.to} into={open.to === null ? null : instanceTitle(open.to, t)} tellAgent={tellAgent} onMoved={moved} onClose={close} />
      ) : open.kind === "bring" ? <BringIn copy={open.copy} tellAgent={tellAgent} onClose={() => { close(); void readCopies(); }} /> : null,
  };
}
