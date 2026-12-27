"use client";

// The question before a service of a project first starts on a machine: with the data of the server, or empty. Always a person answers it, also
// when an agent asked for the start, which waits until then. What cannot be copied is named before.
//
// ONE NEW DATABASE is a click: copy it, or start empty. Several, or one that is there already, are chosen one by one, and one button starts with
// that choice. WHAT IS THERE STAYS until somebody replaces it here: then the card names what is deleted, the button says it, and an empty
// replacement asks once more. Which way is offered first: lib/machines.ts `dataFirst`.
import { useCallback, useEffect, useState } from "react";
import { ghostSm, pillSm, select } from "@/components/CbKit";
import { MachineIcon } from "@/components/machines/parts";
import { useConfirm } from "@/components/Prompts";
import { subscribeGlobalEvents } from "@/lib/api";
import { chooseMachineData, machineData, type DataBody, type DataService, type MachineData } from "@/lib/api/machines";
import { useT } from "@/lib/i18n";
import { dataChoices, dataFirst, type DataWay } from "@/lib/machines";
import { fmtBytes } from "@/lib/services-status";
import { told } from "@/lib/told";

/** A choice made while it was not there yet says nothing about what is there now. */
const slot = (s: DataService) => `${s.id} ${s.there}`;

export function MachineDataCard({ chatId, name }: { chatId: string; name: string }) {
  const t = useT();
  const question = useConfirm();
  const [data, setData] = useState<MachineData | null>(null);
  const [chosen, setChosen] = useState<Record<string, DataWay>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Nothing is claimed after a failed read; the next word of the server asks again.
  const read = useCallback(async () => { try { setData(await machineData(chatId)); } catch { /* see above */ } }, [chatId]);
  useEffect(() => {
    void read();
    return subscribeGlobalEvents((evt) => { if (evt.type === "init" || evt.type === "machine" || (evt.type === "machine_data" && evt.chatId === chatId)) void read(); });
  }, [chatId, read]);

  if (!data || !(data.waits || data.running)) return null;
  const first = dataFirst(data.services);
  const ways = Object.fromEntries(data.services.map((s) => [s.id, chosen[slot(s)] ?? first[s.id]]));
  const bases = data.services.filter((s) => s.copies === "dump");
  const single = bases.length === 1 && !bases[0].there ? bases[0] : null;
  const users = bases.filter((s) => ways[s.id] === "copy" || single).flatMap((s) => s.roles ?? []);
  const kept = data.services.filter((s) => s.copies !== "dump" && s.there), empty = data.services.filter((s) => s.copies !== "dump" && !s.there);
  const lost = bases.filter((s) => s.there && ways[s.id] !== "keep"), copied = bases.filter((s) => ways[s.id] === "copy");
  const names = (list: DataService[]) => list.map((s) => s.name).join(", ");
  const sized = (list: DataService[]) => (list.length && list.every((s) => s.bytes !== null) ? fmtBytes(list.reduce((n, s) => n + (s.bytes ?? 0), 0)) : null);
  const copyText = (list: DataService[]) => { const size = sized(list); return size ? t("Copy {size} from the server", { size }) : t("Copy from the server"); };
  const send = async (body: DataBody) => {
    setBusy(true); setError("");
    await told(async () => { await chooseMachineData(chatId, body); await read(); setChosen({}); }, setError)();
    setBusy(false);
  };
  const start = async (by: Record<string, DataWay>) => {
    const gone = data.services.filter((s) => s.there && by[s.id] === "empty");
    if (gone.length && !(await question(t("The data of {db} on {name} is deleted, and nothing takes its place.", { db: names(gone), name }), { title: t("Replace it with an empty one?"), ok: t("Delete and start empty"), danger: true }))) return;
    await send({ services: dataChoices(data.services, by) });
  };
  const wrong = error || data.error;
  const primarySm = `${pillSm} bg-dark text-white hover:opacity-90`;
  return (
    <section aria-label={t("Data for {name}", { name })} className="cb-kit-pane rounded-xl px-2.5 py-2 text-[12px] leading-[1.5]" data-machine-data={data.running ? "running" : "open"}>
      <div className="flex items-start gap-2">
        <span className="mt-[2px] shrink-0 text-dim"><MachineIcon size={13} /></span>
        <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
          {data.running ? (
            <>
              <p role="status">{t("Data is copied to {name} …", { name })}</p>
              {error && <p role="alert" className="text-danger">{error}</p>}
            </>
          ) : (
            <>
              <p className="font-medium">{single ? t("Data for {name}: {what}", { name, what: single.name }) : t("Data for {name}", { name })}</p>
              {!single && bases.map((s) => (
                <label key={s.id} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 py-0.5">
                  <span className="min-w-0 flex-1 basis-24">{s.name}</span>
                  <select className={select} value={ways[s.id]} disabled={busy} onChange={(e) => setChosen((c) => ({ ...c, [slot(s)]: e.target.value as DataWay }))} data-machine-data-way={s.id}>
                    {s.there && <option value="keep">{t("stays as it is there")}</option>}
                    <option value="copy">{s.there ? (s.bytes === null ? t("Replace it from the server") : t("Replace it with {size} from the server", { size: fmtBytes(s.bytes) })) : copyText([s])}</option>
                    <option value="empty">{s.there ? t("Replace it with an empty one") : t("Start empty")}</option>
                  </select>
                </label>
              ))}
              {kept.map((s) => <p key={s.id} className="text-dim">{t("{db} is there already and stays.", { db: s.name })}</p>)}
              {empty.map((s) => <p key={s.id} className="text-dim">{t("{db} is not copied and starts empty.", { db: s.name })}</p>)}
              {lost.length > 0 && <p className="text-danger" data-machine-data-lost>{t("The data of {db} on {name} is deleted. It cannot be brought back.", { db: names(lost), name })}</p>}
              {users.length > 0 && <p className="text-dim" data-machine-data-users>{t("These database users come along without their passwords and rights: {names}", { names: [...new Set(users)].join(", ") })}</p>}
              <p className="text-dim">{t("Data changed on {name} does not come back.", { name })}</p>
              {wrong && <p role="alert" className="text-danger">{wrong}</p>}
            </>
          )}
        </div>
      </div>
      <div className="mt-2 flex flex-wrap justify-end gap-1.5">
        <button type="button" disabled={busy} className={ghostSm} onClick={() => void send({ services: [], cancel: true })} data-machine-data-cancel>{t("Cancel")}</button>
        {data.running ? null : single ? (
          <>
            <button type="button" disabled={busy} className={ghostSm} onClick={() => void start({ ...first, [single.id]: "empty" })} data-machine-data-empty>{t("Start empty")}</button>
            <button type="button" disabled={busy} className={primarySm} onClick={() => void start({ ...first, [single.id]: "copy" })} data-machine-data-copy>{copyText([single])}</button>
          </>
        ) : (
          <button type="button" disabled={busy} className={primarySm} onClick={() => void start(ways)} data-machine-data-start>
            {lost.length ? t("Replace {db} and start", { db: names(lost) }) : copied.length ? (sized(copied) ? t("Copy {size} and start", { size: sized(copied)! }) : t("Copy and start")) : t("Start")}
          </button>
        )}
      </div>
    </section>
  );
}
