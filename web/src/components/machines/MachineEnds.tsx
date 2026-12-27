"use client";

// What ends something on a machine, each with what it does and what it leaves: taking a permission away, stopping everything, removing the machine.
// All three only restrict, so they go from here at once, also for a machine that is not there: it hears of it when it connects.
// WHO WORKS THERE is asked anew for each question. Where nobody could say it, that is what stands there, and only an explicit yes goes on.
import { useEffect, useRef, useState } from "react";
import { Hint, Modal, ModalTitle, Spinner, ghost, quietDanger } from "@/components/CbKit";
import { putGrant } from "@/components/machines/AllowMachine";
import { api, errorFields, subscribeGlobalEvents } from "@/lib/api";
import { fetchMachineCopy, removeMachine, stopMachine, type GrantWish, type MachineCopy, type OwnMachine } from "@/lib/api/machines";
import { loadActiveRuns } from "@/lib/active-runs-status";
import { dateLocale, useT } from "@/lib/i18n";
import { holdsWork, momentText, refusalText, startAgainText } from "@/lib/machines";
import { copiesNow, machineChanged, readMachinesAgain } from "@/lib/machines-store";

type ChatName = { id: string; title: string };

/** The chats that work now, also between two steps of a workflow. One that waits for an answer or at a limit does not. */
const turnsNow = async () => new Set((await loadActiveRuns()).items.flatMap((r) => (r.chatId && (r.kind === "chat" || (r.kind === "workflow" && r.phase === "running")) ? [r.chatId] : [])));
const stopTurn = (chatId: string) => api(`/api/chats/${encodeURIComponent(chatId)}/stop`, { method: "POST" });
/** Stops them all and waits until none of them runs any more; the event `run` tells when to look again. */
async function stopTurns(ids: string[]) {
  if (!ids.length) return;
  const ended = await Promise.allSettled(ids.map(stopTurn));
  const failed = ended.find((r) => r.status === "rejected") as PromiseRejectedResult | undefined;
  if (failed) throw failed.reason;
  await new Promise<void>((done, fail) => {
    const look = () => void turnsNow().then((now) => { if (!ids.some((id) => now.has(id))) { off(); done(); } }, (e) => { off(); fail(e); });
    const off = subscribeGlobalEvents((evt) => { if (evt.type === "run" || evt.type === "init") look(); });
    look();
  });
}

function ChatNames({ chats, runs = null }: { chats: ChatName[]; runs?: ReadonlySet<string> | null }) {
  const t = useT();
  return (
    <ul className="cb-kit-pane mb-3 max-h-40 divide-y divide-edge/60 overflow-y-auto rounded-2xl" data-machine-chats>
      {chats.map((c) => (
        <li key={c.id} className="flex items-baseline gap-3 px-3.5 py-2 text-[12.5px]">
          <span className="min-w-0 flex-1 truncate">{c.title || t("New chat")}</span>
          {runs?.has(c.id) && <span className="shrink-0 text-[11.5px] text-dim" data-machine-chat-runs={c.id}>{t("a turn runs##chat")}</span>}
        </li>
      ))}
    </ul>
  );
}
function Ends({ label, title, hint, children, error, busy, yes, onYes, onClose }: { label: string; title: string; hint?: string; children?: React.ReactNode; error: string; busy: boolean; yes: string; onYes: () => void; onClose: () => void }) {
  const t = useT();
  return (
    <Modal onClose={onClose} width={460} label={label} z="z-[70]">
      <ModalTitle hint={hint}>{title}</ModalTitle>
      {children}
      {error && <div className="mt-3"><Hint tone="danger">{error}</Hint></div>}
      <div className="mt-5 flex justify-end gap-2">
        <button type="button" className={ghost} onClick={onClose}>{t("Cancel")}</button>
        <button type="button" className={quietDanger} disabled={busy} onClick={onYes} data-machine-end-yes>{yes}</button>
      </div>
    </Modal>
  );
}
function useEnd(work: () => Promise<void>) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const go = async () => {
    setBusy(true);
    setError("");
    try { await work(); } catch (e) { setError(refusalText(e, t)); } finally { setBusy(false); }
  };
  return { busy, error, go: () => void go() };
}

/** A permission goes while chats work under it. The turns that run there may be ended with it; nothing new starts there either way. `chats` null:
 *  which ones do could not be read (`reason`). */
export function TakeAway({ machine, wish, chats, reason = "", onClose }: { machine: OwnMachine; wish: GrantWish; chats: ChatName[] | null; reason?: string; onClose: () => void }) {
  const t = useT();
  const [halt, setHalt] = useState(true);
  const name = machine.name;
  const end = useEnd(async () => {
    await putGrant(machine, wish, false);
    if (halt && chats) {
      const running = await turnsNow();
      // One chat that cannot be stopped does not keep the others running; what failed is said at the end.
      const ended = await Promise.allSettled(chats.filter((c) => running.has(c.id)).map((c) => stopTurn(c.id)));
      const failed = ended.find((r) => r.status === "rejected") as PromiseRejectedResult | undefined;
      if (failed) throw failed.reason;
    }
    onClose();
  });
  return (
    <Ends label={t("No longer allow {project} on {name}", { project: wish.name, name })} title={t("No longer allow {project} on {name}?", { project: wish.name, name })}
      hint={chats ? t("These chats work there. Nothing new of them starts there after this.") : undefined} error={end.error} busy={end.busy} yes={chats ? t("No longer allow") : t("Take it away anyway")} onYes={end.go} onClose={onClose}>
      {chats ? (
        <>
          <ChatNames chats={chats} />
          <label className="flex items-center gap-2.5 text-[12.5px]">
            <input type="checkbox" checked={halt} onChange={(e) => setHalt(e.target.checked)} className="accent-accent" data-machine-halt />
            {t("Stop what is running there now")}
          </label>
        </>
      ) : (
        <div data-machine-unknown>
          <Hint tone="warn"><span className="block">{t("Which chats work there could not be read: {error}", { error: reason })}</span>{t("Nothing new starts there after this, but what runs there now goes on. “Stop everything” ends that too.")}</Hint>
        </div>
      )}
    </Ends>
  );
}

export function StopMachine({ machine, onClose }: { machine: OwnMachine; onClose: () => void }) {
  const t = useT();
  const name = machine.name;
  const end = useEnd(async () => { machineChanged(await stopMachine(machine.id)); onClose(); });
  return (
    <Ends label={t("Stop everything on {name}", { name })} title={t("Stop everything on {name}?", { name })}
      hint={`${t("Turns, commands and services cbase started there end, and nothing starts any more.")} ${startAgainText({ name, phone: machine.approvers.some((a) => a.known) }, t)}.`}
      error={end.error} busy={end.busy} yes={t("Stop everything")} onYes={end.go} onClose={onClose}>
      {!machine.connected && <Hint tone="warn">{t("{name} is not connected: it stops as soon as it hears of this. To stop it now, run there: cbase-machine stop", { name })}</Hint>}
    </Ends>
  );
}

type There = { copies: MachineCopy[] | null; running: ReadonlySet<string> | null; reason: string };
/** Who works on this machine now, read for this question: which folders there are, and whose turn runs. null: nobody knows. */
async function lookThere(id: string): Promise<There> {
  const [{ copies, reason }, running] = await Promise.all([copiesNow(id), turnsNow().catch((e) => errorFields(e).text || "?")]);
  return typeof running === "string" ? { copies, running: null, reason: reason || running } : { copies, running, reason };
}

/** What the server has not fetched would be lost to it, and no channel is left afterwards to fetch it over: where the machine is there, its turns end
 *  first, then the work comes, and only what is safe goes without another question. Else it is said what stays behind, with the moment of the last state. */
export function RemoveMachine({ machine, onClose, onGone }: { machine: OwnMachine; onClose: () => void; onGone: () => void }) {
  const t = useT();
  const { id, name } = machine;
  const [there, setThere] = useState<There | null>(null);
  const [anyway, setAnyway] = useState(false);
  const [ending, setEnding] = useState(false);
  const closed = useRef(false);
  useEffect(() => {
    closed.current = false;
    void lookThere(id).then((x) => { if (!closed.current) setThere(x); });
    return () => { closed.current = true; };
  }, [id]);
  const unknown = there !== null && (there.copies === null || there.running === null);
  const used = (there?.copies ?? []).filter((c) => c.chats.length), chats = used.flatMap((c) => c.chats);
  const alone = (there?.copies ?? []).filter((c) => !c.chats.length && holdsWork(c));
  const runs = chats.filter((c) => there?.running?.has(c.id));
  const states = [...used.filter((c) => c.kind === "copy"), ...alone].map((c) => c.fetchedAt ?? 0);
  const end = useEnd(async () => {
    if (machine.connected && !anyway && !unknown) {
      const now = await lookThere(id);
      setThere(now);
      if (!now.copies || !now.running) return;
      const inside = now.copies.flatMap((c) => c.chats).filter((c) => now.running!.has(c.id));
      setEnding(inside.length > 0);
      await stopTurns(inside.map((c) => c.id));
      setEnding(false);
      const got = await Promise.allSettled(now.copies.filter((c) => c.kind === "copy" && c.state === "ready" && (c.chats.length || holdsWork(c)))
        .map((c) => fetchMachineCopy(c.id)));
      const failed = got.find((r) => r.status === "rejected") as PromiseRejectedResult | undefined;
      const after = await copiesNow(id);
      if (after.copies) setThere({ ...now, copies: after.copies, running: new Set() });
      if (failed || !after.copies || after.copies.some(holdsWork)) {
        setAnyway(true);
        throw new Error([failed ? errorFields(failed.reason).text : after.reason, t("Remove it anyway and the work that was not fetched stays only in its folders on {name}.", { name })].filter(Boolean).join(" "));
      }
    }
    if (closed.current) return; // thought better of it while the turns ended
    await removeMachine(id);
    void readMachinesAgain();
    onClose();
    onGone();
  });
  return (
    <Ends label={t("Remove {name}", { name })} title={t("Remove {name}?", { name })} error={end.error} busy={end.busy || !there} yes={anyway || unknown ? t("Remove anyway") : t("Remove")} onYes={end.go} onClose={onClose}
      hint={t("What cbase started there ends. Folders, sign-ins, .env files and data stay on {name}; to delete them, run there: cbase-machine uninstall", { name })}>
      {!there && <div className="flex items-center gap-2 text-[12.5px] text-dim" data-machine-looking><Spinner />{t("Looks which chats work there …")}</div>}
      {unknown && <div className="mb-3" data-machine-unknown><Hint tone="warn"><span className="block">{t("Which chats work there could not be read: {error}", { error: there.reason })}</span>{t("Nothing is fetched then, and what was not fetched stays only in its folders on {name}.", { name })}</Hint></div>}
      {chats.length > 0 && <><div className="mb-1.5 text-[12.5px]">{t("These chats go on on the server:")}</div><ChatNames chats={chats} runs={there?.running ?? null} /></>}
      {alone.length > 0 && (
        <>
          <div className="mb-1.5 text-[12.5px]">{t("Folders with work that is not on the server, and no chat in them:")}</div>
          <ul className="cb-kit-pane mb-3 max-h-40 divide-y divide-edge/60 overflow-y-auto rounded-2xl" data-machine-alone>
            {alone.map((c) => <li key={c.id} className="px-3.5 py-2 font-mono text-[12px] [overflow-wrap:anywhere]">{c.root}</li>)}
          </ul>
        </>
      )}
      {machine.connected && !unknown && !anyway && (runs.length > 0 || states.length > 0) && (
        <p className="text-[12.5px] leading-relaxed text-dim" data-machine-first>
          {ending ? t("Waits until the turns there have ended …") : runs.length ? t("The turns that run there end first, then the work is fetched.") : t("The work is fetched first.")}
        </p>
      )}
      {!machine.connected && (
        <Hint tone="warn">
          {t("{name} is not connected: it hears of this when it connects again, and what runs there goes on until then.", { name })}
          {states.length > 0 && ` ${Math.min(...states) ? t("The server has the work of these chats as of {time}.", { time: momentText(Math.min(...states), Date.now(), dateLocale()) }) : t("The server has never fetched their work.")}`}
        </Hint>
      )}
    </Ends>
  );
}
