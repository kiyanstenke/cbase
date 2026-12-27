"use client";

// The services of the project in the folder a chat works in on a machine: what runs there and where, starting, stopping and the output of each. One quiet
// line until somebody opens it; nothing at all for a project without a start command. What is in the way of a start is said in the words of the server;
// when another copy of the project holds the port, the button that stops it there stands beside them.
//
// AN ADDRESS IS A LINK ONLY ON THE MACHINE ITSELF: "localhost" of any other computer is another place, so there it is text with the name of the machine.
import { useCallback, useEffect, useState } from "react";
import { ghostSm, quietDangerSm, Unread } from "@/components/CbKit";
import { useThisMachine } from "@/components/machines/MachineConnect";
import { MachineIcon } from "@/components/machines/parts";
import { subscribeGlobalEvents } from "@/lib/api";
import { askMachineData, machineServiceLog, machineServices, startMachineService, stopMachineService, type MachineService, type MachineServices, type PortHolder } from "@/lib/api/machines";
import { useT } from "@/lib/i18n";
import { useRead } from "@/lib/useRead";

export function MachineServiceList({ chatId, name }: { chatId: string; name: string }) {
  const t = useT();
  const [list, setList] = useState<MachineServices | null>(null);
  const [open, setOpen] = useState(false);
  const thisMachine = useThisMachine(list?.machine?.id);
  // A read that failed claims nothing; the next word of the server asks again.
  const read = useCallback(async () => { try { setList(await machineServices(chatId)); } catch { /* see above */ } }, [chatId]);
  useEffect(() => {
    void read();
    return subscribeGlobalEvents((evt) => { if (evt.type === "init" || evt.type === "machine" || ((evt.type === "machine_services" || evt.type === "machine_data") && evt.chatId === chatId)) void read(); });
  }, [chatId, read]);

  const shown = (list?.services ?? []).filter((s) => s.startCommand || s.running);
  if (!list?.machine || !list.instance || !shown.length) return null;
  const here = thisMachine === list.machine.id;
  const running = shown.filter((s) => s.running);
  return (
    <section aria-label={t("Services on {name}", { name })} className="cb-kit-pane rounded-xl px-2.5 py-1.5 text-[12px] leading-[1.45]" data-machine-services={open ? "open" : "closed"}>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex w-full min-w-0 items-center gap-2 text-left" data-machine-services-toggle>
        <span className="shrink-0 text-dim"><MachineIcon size={13} /></span>
        <span className="min-w-0 flex-1 truncate">{t("Services on {name}", { name })} <span className="text-dim">· {running.length ? running.map((s) => [s.name, s.address].filter(Boolean).join(" ")).join(", ") : t("none is running")}</span></span>
      </button>
      {open && <ul className="mt-1.5 flex flex-col gap-1.5">{shown.map((s) => <Row key={s.id} chatId={chatId} service={s} instance={list.instance!} here={here} name={name} onChange={read} />)}</ul>}
    </section>
  );
}

/** In the sheet of the way back: with the last chat of a folder its services end. What could not be read is not claimed to be nothing. */
export function ServicesEnd({ chatId, name }: { chatId: string; name: string }) {
  const t = useT();
  const read = useRead(chatId, () => machineServices(chatId));
  const names = (read.value?.services ?? []).filter((s) => s.running).map((s) => s.name);
  if (read.reason) return <Unread of={read} name="machine-services-end" className="mt-3" />;
  return names.length ? <p className="mt-3 text-[12.5px] leading-relaxed text-dim" data-machine-services-end>{t("Ends on {name}: {services}", { name, services: names.join(", ") })}</p> : null;
}

function Row({ chatId, service: s, instance, here, name, onChange }: { chatId: string; service: MachineService; instance: string; here: boolean; name: string; onChange: () => Promise<void> }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [wrong, setWrong] = useState<{ text: string; by: PortHolder | null } | null>(null);
  const [log, setLog] = useState<string | null>(null);
  const run = async (work: () => Promise<void>) => {
    setBusy(true); setWrong(null);
    try { await work(); } catch (e) { setWrong({ text: String((e as Error).message || e), by: (e as { by?: PortHolder }).by ?? null }); }
    await onChange();
    setBusy(false);
  };
  const stop = async (where: string, id: number) => { const r = await stopMachineService(where, id); if (!r.stopped) throw new Error(r.error || t("It did not end.")); };
  const state = s.waits ? t("waits for an answer about its data") : !s.running ? t("not running") : s.away ? t("{name} is not connected", { name }) : s.address ? null : t("running");
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1" data-machine-service={s.id}>
      <span className="min-w-0 flex-1 basis-40 [overflow-wrap:anywhere]">
        {s.name}{" "}
        <span className="text-dim">
          {state ?? (here
            ? <a className="underline hover:text-fg" href={`http://${s.address}`} target="_blank" rel="noreferrer" data-machine-service-link>{s.address}</a>
            : t("{address} on {name}", { address: s.address!, name }))}
        </span>
      </span>
      <span className="ml-auto flex shrink-0 gap-1.5">
        {s.hasLog && <button type="button" className={ghostSm} aria-expanded={log !== null} onClick={() => (log !== null ? setLog(null) : void run(async () => setLog(await machineServiceLog(instance, s.id))))} data-machine-service-log>{t("Log")}</button>}
        {s.data && !s.away && !s.waits && <button type="button" disabled={busy} className={ghostSm} onClick={() => void run(async () => { await askMachineData(chatId, s.id); })} data-machine-service-data>{t("Data …")}</button>}
        {s.running
          ? <button type="button" disabled={busy} className={quietDangerSm} onClick={() => void run(() => stop(instance, s.id))} data-machine-service-stop>{t("Stop")}</button>
          : <button type="button" disabled={busy || s.away || Boolean(s.waits)} className={ghostSm} onClick={() => void run(async () => { await startMachineService(instance, s.id); })} data-machine-service-start>{t("Start")}</button>}
      </span>
      {s.exposed.length > 0 && <p className="basis-full text-danger">{t("Everybody in the network of {name} can reach port {ports}.", { name, ports: s.exposed.map((x) => x.port).join(", ") })}</p>}
      {wrong && (
        <p role="alert" className="flex basis-full flex-wrap items-center gap-x-3 gap-y-1 text-danger">
          <span className="min-w-0 flex-1 basis-40 [overflow-wrap:anywhere]">{wrong.text}</span>
          {wrong.by && <button type="button" disabled={busy} className={ghostSm} onClick={() => { const { by } = wrong; void run(async () => { await stop(by!.instance, by!.serviceId); await startMachineService(instance, s.id); }); }} data-machine-service-stop-there>{t("Stop there and start here")}</button>}
        </p>
      )}
      {log !== null && <pre className="cb-code max-h-56 basis-full overflow-auto rounded-lg bg-bg px-2.5 py-2 text-[11px] whitespace-pre-wrap [overflow-wrap:anywhere]">{log || t("No output yet.")}</pre>}
    </li>
  );
}
