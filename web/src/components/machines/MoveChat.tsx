"use client";

// A chat changes its place: to a machine (MoveToMachine), back to the server (BackToServer), and what came back into the project (BringIn).
// Whatever ends or stays behind is said before the yes; a refusal of the server is a sentence and stands here. A draft becomes a chat only
// with the yes.
import { useEffect, useState } from "react";
import { ServicesEnd } from "@/components/machines/MachineServices";
import { Hint, Modal, ModalTitle, ghost, primary, select } from "@/components/CbKit";
import { PERM_MODES } from "@/components/chat/ChatCatalog";
import { FolderChoice } from "@/components/machines/FolderChoice";
import { MissingThere } from "@/components/machines/MachineProgram";
import { Stayed, Way } from "@/components/machines/parts";
import { bringIn, changeChatPlace, projectMachineFiles, setProjectMachine, type Brought, type CameBranch, type CopyNote, type ExtraFiles, type MachineCopy, type OpenWork, type PlaceAnswer, type PlaceMachine, type PlaceWish } from "@/lib/api/machines";
import { dateLocale, useT } from "@/lib/i18n";
import { momentText, secretsText, serverText } from "@/lib/machines";
import { useMachines, type ChatMachine } from "@/lib/machines-store";
import { fmtBytes } from "@/lib/services-status";
import { told } from "@/lib/told";

/** The yes of both dialogs: one button for a chat at rest, two where a turn runs. Work that cannot move is named by the server, and ends with the next yes. */
function useMove(onMoved: (answer: PlaceAnswer) => void) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [open, setOpen] = useState<OpenWork[] | null>(null);
  const move = async (work: () => Promise<[chatId: string, wish: PlaceWish]>) => {
    setBusy(true);
    setError("");
    try {
      const [chatId, wish] = await work();
      onMoved(await changeChatPlace(chatId, open ? { ...wish, endWork: true } : wish));
    } catch (e) {
      const list = (e as { open?: OpenWork[] }).open;
      if ((e as { code?: string }).code === "OPEN_WORK" && Array.isArray(list)) setOpen(list); else setError(serverText(e, t));
    } finally { setBusy(false); }
  };
  return { busy, error, open, move };
}
function MoveEnd({ state, turn, may = true, yes, onMove, onClose }: { state: ReturnType<typeof useMove>; turn: boolean; may?: boolean; yes: string; onMove: (when: "afterTurn" | "now") => void; onClose: () => void }) {
  const t = useT();
  const off = state.busy || !may;
  return (
    <>
      {state.open && (
        <div className="mt-3" data-machine-open-work>
          <Hint tone="warn">{t("This cannot move along and ends:")} {state.open.map((o) => o.name).join(", ")}</Hint>
        </div>
      )}
      {state.error && <div className="mt-3" data-machine-move-error><Hint tone="danger">{state.error}</Hint></div>}
      <div className="mt-5 flex flex-wrap justify-end gap-2">
        <button type="button" className={ghost} onClick={onClose}>{t("Cancel")}</button>
        {turn && <button type="button" className={ghost} disabled={off} onClick={() => onMove("now")} data-machine-move="now">{t("Stop and move now")}</button>}
        <button type="button" className={primary} disabled={off} onClick={() => onMove("afterTurn")} data-machine-move="afterTurn">{turn ? t("After this turn") : state.open ? t("End it and continue") : yes}</button>
      </div>
    </>
  );
}

/** What the agent may do there without asking, with the switch of the chat: on a machine it is the person's own computer. */
function ModeThere({ provider, mode }: { provider: string; mode: { now: string; pick: (id: string) => Promise<unknown> } }) {
  const t = useT();
  const [error, setError] = useState("");
  const now = PERM_MODES.find((m) => m.id === (mode.now || "bypassPermissions"));
  const free = now?.id === "bypassPermissions";
  return (
    <div className="mt-3 text-[12.5px]" data-machine-mode={now?.id ?? mode.now}>
      <label className="flex items-center gap-3">
        <span className="min-w-0 flex-1">
          <span className="block">{t("Permission mode")}</span>
          <span className={`mt-0.5 block text-[12px] leading-[1.45] ${free ? "text-warn" : "text-dim"}`}>{free ? t("Runs without asking, as you: it can read and change what you can.") : now ? t((provider === "codex" && now.codexHint) || now.hint) : mode.now}</span>
        </span>
        <select className={`${select} shrink-0`} value={now?.id ?? ""} onChange={(e) => { setError(""); void told(mode.pick, setError)(e.target.value); }}>
          {!now && <option value="">{mode.now}</option>}
          {PERM_MODES.map((m) => <option key={m.id} value={m.id}>{t(m.label)}</option>)}
        </select>
      </label>
      {error && <div className="mt-2"><Hint tone="danger">{error}</Hint></div>}
    </div>
  );
}

export function MoveToMachine({ machine, isThis, workspaceId, project, chatId, turn, here, mode, provider, thinksHere, ensureChat, onMoved, onClose }: {
  machine: { id: string; name: string };
  isThis: boolean;
  workspaceId: string;
  /** null: a chat without a project has nothing to copy, it works in a folder. */
  project: { id: string; name: string } | null;
  chatId: string | null;
  turn: boolean;
  /** What the server knows about that machine; null: it is not in the list any more. */
  here: PlaceMachine | null;
  mode: { now: string; pick: (id: string) => Promise<unknown> };
  provider: string;
  /** The model of this chat works on the server, only its tools there. */
  thinksHere: boolean;
  ensureChat: () => Promise<string>;
  onMoved: (answer: PlaceAnswer) => void;
  onClose: () => void;
}) {
  const t = useT();
  const [way, setWay] = useState<"copy" | "folder">(project ? "copy" : "folder");
  const [folder, setFolder] = useState("");
  const [extra, setExtra] = useState<ExtraFiles | null>(null);
  const [unread, setUnread] = useState("");
  const [chosen, setChosen] = useState<string[]>([]);
  const state = useMove(onMoved);
  const projectId = project?.id ?? null;
  useEffect(() => {
    if (!projectId) return;
    let alive = true;
    // Without the list the server takes what it would take anyway: that is said as long as the list is missing.
    setUnread("");
    projectMachineFiles(projectId).then((f) => { if (alive && Array.isArray(f?.files)) { setExtra(f); setChosen(f.files.filter((x) => x.chosen).map((x) => x.path)); } }, (e) => { if (alive) setUnread(serverText(e, t) || "?"); });
    return () => { alive = false; };
  }, [projectId]); // eslint-disable-line react-hooks/exhaustive-deps
  const move = (when: "afterTurn" | "now") => void state.move(async () => {
    if (way === "copy" && projectId && offered.length) await setProjectMachine(projectId, { extraFiles: chosen });
    const id = chatId ?? await ensureChat();
    return [id, { place: machine.id, when, ...(way === "folder" ? { folder: folder.trim() } : {}) }];
  });
  const large = (extra?.large ?? []).filter((f) => !extra!.files.some((x) => x.path === f.path));
  const offered = [...(extra?.files ?? []), ...large];
  const secrets = secretsText(extra?.files ?? [], chosen, t);
  const flip = (path: string) => setChosen((c) => (c.includes(path) ? c.filter((x) => x !== path) : [...c, path]));
  return (
    <Modal onClose={onClose} width={480} label={t("Continue on {name}", { name: machine.name })} z="z-[70]">
      <ModalTitle>{t("Continue on {name}", { name: machine.name })}</ModalTitle>
      {here && <MissingThere here={here} isThis={isThis} provider={provider} />}
      {project && (
        <div className="cb-kit-pane mb-3 divide-y divide-edge/60 overflow-hidden rounded-2xl">
          <Way name="machine-way" on={way === "copy"} onPick={() => setWay("copy")} data={{ "data-machine-way": "copy" }}
            title={t("In a copy of {project}", { project: project.name })} hint={t("With all branches and open changes. Its work comes back to the server as branches.")} />
          <Way name="machine-way" on={way === "folder"} onPick={() => setWay("folder")} data={{ "data-machine-way": "folder" }}
            title={t("In a folder that is there")} hint={t("Nothing is copied, and nothing comes back.")} />
        </div>
      )}
      {!project && <p className="mb-3 text-[12.5px] leading-relaxed text-dim" data-machine-no-project>{t("A copy needs a project. Choose one for this chat first.")}</p>}
      {way === "folder" && <FolderChoice machineId={machine.id} name={machine.name} checks={here?.checks ?? null} busy={state.busy} isThis={isThis} scope={{ chatId, projectId, workspaceId }} path={folder} onPath={setFolder} />}
      {/* Above the list, so it is read without unfolding anything, also where the choice was made long ago. */}
      {way === "copy" && secrets && <div className="mb-3" data-machine-secrets><Hint tone="warn">{secrets}</Hint></div>}
      {way === "copy" && extra && offered.length > 0 && (
        <details open={!extra.asked} className="text-[12.5px]" data-machine-extra>
          <summary className="cursor-pointer text-dim">{t("Files outside of Git: {n} of {m} go along", { n: chosen.length, m: offered.length })}</summary>
          <div className="cb-kit-pane mt-2 max-h-44 divide-y divide-edge/60 overflow-y-auto rounded-2xl">
            {offered.map((f) => (
              <label key={f.path} className="flex cursor-pointer items-center gap-2.5 px-3 py-1.5 hover:bg-hover">
                <input type="checkbox" checked={chosen.includes(f.path)} onChange={() => flip(f.path)} className="accent-accent" data-machine-extra-file={f.path} />
                <span className="min-w-0 flex-1 truncate font-mono text-[12px]">{f.path}</span>
                <span className="shrink-0 text-[11.5px] text-dim">{fmtBytes(f.size)}</span>
              </label>
            ))}
          </div>
          {extra.more && <div className="mt-1.5 text-[12px] text-dim">{t("There are more than are shown here; they stay behind.")}</div>}
        </details>
      )}
      {way === "copy" && !extra && (
        <p className="text-[12.5px] leading-relaxed text-dim" data-machine-extra-unread={unread ? "failed" : "reading"}>
          <span className="block">{unread ? t("Which files outside of Git there are could not be read: {error}", { error: unread }) : t("Looks for files outside of Git …")}</span>
          {t("Without a choice .env files go along, with the secrets in them, or what was chosen for this project before; the others stay behind.")}
        </p>
      )}
      <ModeThere provider={provider} mode={mode} />
      {thinksHere && <p className="mt-3 text-[12.5px] leading-relaxed text-dim" data-machine-thinks-here>{t("The model of this chat works on the server. Without a connection to {name} only the running command finishes there; the next step waits until it is back.", { name: machine.name })}</p>}
      <MoveEnd state={state} turn={turn} may={way === "copy" || folder.trim() !== ""} yes={t("Continue there")} onMove={move} onClose={onClose} />
    </Modal>
  );
}

export function BackToServer({ on, chatId, turn, to, into, tellAgent, onMoved, onClose }: { on: ChatMachine; chatId: string; turn: boolean; /** The instance that was chosen for it, and its name for people. */ to: string | null; into: string | null; tellAgent: (text: string) => void; onMoved: (answer: PlaceAnswer) => void; onClose: () => void }) {
  const t = useT();
  const [came, setCame] = useState<{ branches: CameBranch[]; missed?: CopyNote[] } | null>(null);
  const state = useMove((answer) => {
    onMoved(answer);
    const branches = (answer.fetched?.branches ?? []).filter((b) => b.open || b.commits > 0);
    if (branches.length) setCame({ branches, missed: answer.fetched?.notes }); else onClose();
  });
  const { copy, machine, own } = on;
  const name = machine?.name ?? own?.name ?? "";
  const there = machine?.connected === true && !machine.stopped;
  if (came && copy) return <BringIn copy={{ ...copy, ...came }} tellAgent={tellAgent} onClose={onClose} />;
  const move = (when: "afterTurn" | "now") => void state.move(async () => [chatId, { place: "server", when, ...(copy?.kind === "copy" && !there ? { lastState: true } : {}), ...(to !== null ? { instance: to } : {}) }]);
  return (
    <Modal onClose={onClose} width={460} label={t("Continue on the server")} z="z-[70]">
      <ModalTitle>{t("Continue on the server")}</ModalTitle>
      <div className="text-[12.5px] leading-relaxed text-dim" data-machine-back={copy?.kind ?? "gone"}>
        {!copy || !name ? t("cbase does not know the machine of this chat any more.")
          : copy.kind === "folder" ? <>{t("The folder stays on {name} as it is; nothing of it comes along.", { name })} <span className="font-mono text-[12px] [overflow-wrap:anywhere]">{copy.root}</span></>
          : there ? t("Its work is fetched from {name} first. The chat then goes on in a folder of its own, on a branch of its own; the project folder stays as it is.", { name })
          : <Hint tone="warn">{copy.fetchedAt
            ? t("The server has the state of {time}. The agent on {name} may still be working until it reconnects.", { time: momentText(copy.fetchedAt, Date.now(), dateLocale()), name })
            : t("The server has not fetched any work of this chat yet. The agent on {name} may still be working until it reconnects.", { name })}</Hint>}
      </div>
      {/* A turn that cannot be reached cannot be waited for either. */}
      {turn && !there && (
        <div className="mt-3" data-machine-turn-ends>
          <Hint tone="warn">{t("The running turn ends here.")}{copy?.kind === "folder" && name ? ` ${t("The agent on {name} may go on changing files in this folder until it reconnects.", { name })}` : ""}</Hint>
        </div>
      )}
      {copy && copy.chats.length < 2 && <ServicesEnd chatId={chatId} name={name} />}
      {into !== null && (
        <p className="mt-3 text-[12.5px] leading-relaxed text-dim" data-machine-into>
          {t("It then works in: {instance}", { instance: into })}
        </p>
      )}
      <MoveEnd state={state} turn={turn && there} yes={t("Continue on the server")} onMove={(when) => move(turn && !there ? "now" : when)} onClose={onClose} />
    </Modal>
  );
}

const branchName = (b: CameBranch) => (b.repo ? `${b.repo}: ${b.branch}` : b.branch);

/** What was fetched stands on branches of its own, and the chat goes on in a folder of its own; into the project folder it goes only by hand, or because the
 *  agent is told to: that knows its work and can solve a conflict. */
export function BringIn({ copy, tellAgent, onClose }: { copy: MachineCopy; tellAgent: (text: string) => void; onClose: () => void }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState<Brought[] | null>(null);
  const bring = async (as: "commit" | "open") => {
    setBusy(true);
    setError("");
    try { setDone(await bringIn(copy.id, { as })); } catch (e) { setError(serverText(e, t)); } finally { setBusy(false); }
  };
  const { here, copies } = useMachines();
  const home = copies?.find((c) => c.id === copy.id)?.home ?? null;
  const name = here?.find((m) => m.id === copy.machineId)?.name ?? t("Machine");
  const branches = (copy.branches ?? []).filter((b) => b.open || b.commits > 0);
  const word = (r: Brought) => (r.state === "done" ? t("brought in") : r.state === "nothing" ? t("nothing new") : r.text || t("not brought in"));
  return (
    <Modal onClose={onClose} width={480} label={t("The work is here")} z="z-[70]">
      <ModalTitle hint={done ? undefined : home ? t("The chat goes on in a folder of its own, on the branch {branch}. The project folder is as it was.", { branch: home }) : t("It stands on branches of its own. The project folder is as it was.")}>{t("The work is here")}</ModalTitle>
      <ul className="cb-kit-pane max-h-52 divide-y divide-edge/60 overflow-y-auto rounded-2xl text-[12.5px]" data-machine-came={done ? "done" : "open"}>
        {done ? done.map((r) => (
          <li key={r.repo} className="px-3.5 py-2" data-machine-brought={r.state}>
            {r.repo && <span className="font-mono text-[12px]">{r.repo}: </span>}<span className={r.state === "done" || r.state === "nothing" ? "" : "text-warn"}>{word(r)}</span>
            {r.paths.length > 0 && r.state !== "done" && <span className="mt-0.5 block font-mono text-[11.5px] text-dim [overflow-wrap:anywhere]">{r.paths.slice(0, 12).join(", ")}{r.paths.length > 12 ? " …" : ""}</span>}
            {(r.links?.length ?? 0) > 0 && <span className="mt-0.5 block text-[12px] text-dim" data-machine-brought-links>{t("Another state of these repositories inside it is meant; check it out there:")} <span className="font-mono text-[11.5px] [overflow-wrap:anywhere]">{r.links!.map((l) => `${l.path} (${l.commit.slice(0, 8)})`).join(", ")}</span></span>}
          </li>
        )) : branches.map((b) => (
          <li key={`${b.repo} ${b.branch}`} className="flex items-baseline gap-3 px-3.5 py-2">
            <span className="min-w-0 flex-1 font-mono text-[12px] [overflow-wrap:anywhere]">{branchName(b)}</span>
            <span className="shrink-0 text-[11.5px] text-dim">{b.open ? t("open changes") : b.commits === 1 ? t("1 commit") : t("{n} commits", { n: b.commits })}</span>
          </li>
        ))}
      </ul>
      {!done && <Stayed title={t("Did not come back")} notes={copy.missed} name={name} />}
      {error && <div className="mt-3"><Hint tone="danger">{error}</Hint></div>}
      <div className="mt-5 flex flex-wrap justify-end gap-2">
        {done ? <button type="button" className={primary} onClick={onClose}>{t("OK")}</button> : (
          <>
            <button type="button" className={ghost} onClick={onClose} data-machine-bring="later">{t("Leave it there")}</button>
            {home && (
              <button type="button" className={ghost} disabled={busy} data-machine-bring="agent"
                onClick={() => { tellAgent(t("Bring your work into the project folder: commit what is open on your branch {branch}, merge it there and solve what conflicts.", { branch: home })); onClose(); }}>{t("Have the agent do it")}</button>
            )}
            <button type="button" className={ghost} disabled={busy} onClick={() => void bring("open")} data-machine-bring="open">{t("As open changes")}</button>
            <button type="button" className={primary} disabled={busy} onClick={() => void bring("commit")} data-machine-bring="commit">{t("As a commit")}</button>
          </>
        )}
      </div>
    </Modal>
  );
}
