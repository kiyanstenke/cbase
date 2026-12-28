"use client";

// Which machine an agent takes for this project when it starts or moves a chat and names none. With one machine there is nothing to choose, so the
// row only appears with several that may work here. Without a choice the agent asks. Below it what a new chat in a copy does when its machine is away.
import { useState } from "react";
import { Hint, Unread, select } from "@/components/CbKit";
import { placeMachines, projectMachine, setProjectMachine, type ProjectMachineBody } from "@/lib/api/machines";
import { useGateway } from "@/lib/gateway-user";
import { useT } from "@/lib/i18n";
import { told } from "@/lib/told";
import { useRead } from "@/lib/useRead";

export function ProjectMachine({ projectId }: { projectId: string }) {
  const t = useT();
  const behind = useGateway() !== null; // without a gateway there are no machines
  const list = useRead(behind ? `machines:${projectId}` : null, () => placeMachines({ projectId }));
  const [error, setError] = useState("");
  const here = (list.value ?? []).filter((m) => m.allowed !== "no");
  const chosen = (list.value ?? []).find((m) => m.isDefault)?.id ?? "";
  const pick = told(async (id: string) => {
    setError("");
    const r = await setProjectMachine(projectId, { defaultMachine: id || null });
    list.change((ms) => ms.map((m) => ({ ...m, isDefault: m.id === r.defaultMachine })));
  }, setError);
  if (list.value === null) return <Unread of={list} name="project-machine" />;
  if (!here.length && !chosen) return null;
  return (
    <div className="mt-4 px-2.5 text-[12.5px]" data-project-machine>
      {(here.length > 1 || chosen) && <label className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
        <span>{t("Machine for agents")}</span>
        <select className={select} value={chosen} onChange={(e) => void pick(e.target.value)}>
          <option value="">{t("Agent asks")}</option>
          {(list.value ?? []).filter((m) => m.allowed !== "no" || m.id === chosen).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
        </select>
      </label>}
      <WhenAwayRows projectId={projectId} onError={setError} />
      {error && <div className="mt-2"><Hint tone="danger">{error}</Hint></div>}
    </div>
  );
}

const MINUTES = [1, 2, 5, 10, 15, 30, 60];
/** The default of new chats; a chat that has a copy already keeps its own word, at the menu of its place. The minutes hold for all of them. */
function WhenAwayRows({ projectId, onError }: { projectId: string; onError: (text: string) => void }) {
  const t = useT();
  const row = useRead(`project-machine:${projectId}`, () => projectMachine(projectId));
  const now = row.value;
  if (!now) return <Unread of={row} name="project-machine-away" />;
  if (!now.whenAway) return null; // a server that does not know the choice yet
  const change = told(async (body: ProjectMachineBody) => { onError(""); const r = await setProjectMachine(projectId, body); row.change(() => r); }, onError);
  const minutes = (label: string, key: "awayMinutes" | "backMinutes", usual: number) => (
    <label className="mt-1.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
      <span className="text-dim">{label}</span>
      <select className={select} value={now[key] ?? ""} onChange={(e) => void change({ [key]: e.target.value ? Number(e.target.value) : null })} data-project-machine-minutes={key}>
        <option value="">{t("{n} minutes (usual)", { n: usual })}</option>
        {[...new Set([...MINUTES, ...(now[key] ? [now[key]!] : [])])].sort((a, b) => a - b).map((n) => <option key={n} value={n}>{n === 1 ? t("1 minute") : t("{n} minutes", { n })}</option>)}
      </select>
    </label>
  );
  return (
    <div className="mt-2">
      <label className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
        <span>{t("When the machine of a new chat is away")}</span>
        <select className={select} value={now.whenAway} onChange={(e) => void change({ whenAway: e.target.value === "server" ? "server" : "wait" })} data-project-machine-away>
          <option value="wait">{t("Wait")}</option>
          <option value="server">{t("Go on on the server")}</option>
        </select>
      </label>
      {minutes(t("Goes on on the server after"), "awayMinutes", 5)}
      {minutes(t("Goes back when it has been there for"), "backMinutes", 2)}
    </div>
  );
}
