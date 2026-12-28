"use client";

// The quiet lines at a chat that has to do with a machine: its copy is being made or could not be made, or the machine cannot be reached, was stopped,
// is no longer allowed or is gone, or nobody is signed in there, or the chat works on the server because it is away. One line at a time, the first that explains why nothing moves. "Continue on the server" is a button here, never only a word.
import { useEffect, useState } from "react";
import { ghostSm } from "@/components/CbKit";
import { AwayWords } from "@/components/machines/ChatAway";
import type { ChatPlace } from "@/components/machines/chatPlace";
import { MachineDataCard } from "@/components/machines/MachineData";
import { MachineServiceList } from "@/components/machines/MachineServices";
import { MachineIcon } from "@/components/machines/parts";
import { dateLocale, useT } from "@/lib/i18n";
import { cliMissing, missingText, missingWay, momentText, noticeAt, noticeText, stepText, worksOnServer } from "@/lib/machines";
import { useMachines } from "@/lib/machines-store";
import { openSettings } from "@/lib/settings-jump";

export function MachineNotice(p: Parameters<typeof MachineLine>[0]) {
  const { on } = p.place;
  return <><MachineLine {...p} />{on?.machine && <><MachineDataCard key={`data-${p.chatId}`} chatId={p.chatId} name={on.machine.name} /><MachineServiceList key={p.chatId} chatId={p.chatId} name={on.machine.name} /></>}</>;
}
function MachineLine({ place, chatId, busy, provider }: { place: ChatPlace; chatId: string; busy: boolean; provider: string }) {
  const t = useT();
  const { runs } = useMachines();
  const { on, moving } = place;
  const notice = on?.known ? noticeAt({ machine: on.machine, own: on.own, run: runs.get(chatId) ?? null, busy, onServer: worksOnServer(provider), scope: place.scope }) : null;
  const line = (kind: string, text: React.ReactNode, buttons: React.ReactNode) => (
    <div className="cb-kit-pane flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-xl px-2.5 py-1.5 text-[12px]" data-machine-notice={kind}>
      <span className="flex min-w-0 flex-1 basis-56 items-start gap-2"><span className="mt-[2px] shrink-0 text-dim"><MachineIcon size={13} /></span><span className="min-w-0 leading-[1.45] [overflow-wrap:anywhere]">{text}</span></span>
      <span className="ml-auto flex shrink-0 gap-1.5">{buttons}</span>
    </div>
  );
  // A chat that is to begin there begins nowhere else, unless somebody says so: that is what this button says.
  const here = <button type="button" className={ghostSm} onClick={() => void place.giveUp()} data-machine-give-up>{t("Work on the server")}</button>;
  if (moving?.copy.state === "building") {
    return line("moving", <>{moving.copy.begins ? t("Begins on {name}", { name: moving.name }) : t("Moves to {name}", { name: moving.name })} <span className="text-dim">· {stepText(moving.step, moving.connected, t)}</span></>,
      moving.copy.begins ? here : <button type="button" className={ghostSm} onClick={() => void place.giveUp()} data-machine-give-up>{t("Cancel")}</button>);
  }
  if (moving) {
    return line("failed", <>{moving.copy.begins ? t("This chat cannot begin on {name}.", { name: moving.name }) : t("Moving to {name} did not work.", { name: moving.name })} {moving.copy.error}</>, (
      <>
        {moving.copy.begins ? here : <button type="button" className={ghostSm} onClick={() => void place.giveUp()} data-machine-give-up>{t("Dismiss")}</button>}
        {!moving.gone && <button type="button" className={ghostSm} onClick={() => place.to(moving.copy.machineId)} data-machine-again>{t("Try again")}</button>}
      </>
    ));
  }
  if (!on && place.away?.now.onServerSince) {
    return line("on-server", <AwayWords now={place.away.now} />, <button type="button" className={ghostSm} onClick={() => place.away?.choose("wait")} data-machine-stay-here>{t("Stay here")}</button>);
  }
  const missing = !notice && on?.machine ? cliMissing(on.machine.checks, provider) : null;
  if (missing) return line("missing", missingText(missing, t), <button type="button" className={ghostSm} onClick={() => openSettings(`machines:${on!.machine!.id}`)} data-machine-signin-way>{missingWay(missing, on!.machine!.name, t)}</button>);
  if (!notice) return null;
  return line(notice.kind, <NoticeWords notice={notice} />, <button type="button" className={ghostSm} onClick={() => place.back()} data-machine-to-server>{t("Continue on the server")}</button>);
}

/** The day belongs to the moment once it is another one, so the words are made anew every minute. */
function NoticeWords({ notice }: { notice: NonNullable<ReturnType<typeof noticeAt>> }) {
  const t = useT();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), 60_000); return () => clearInterval(id); }, []);
  return <>{noticeText(notice, momentText(notice.since, now, dateLocale()), t)}</>;
}
