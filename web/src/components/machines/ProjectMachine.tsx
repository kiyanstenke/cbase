"use client";

// Which machine an agent takes for this project when it starts or moves a chat and names none. With one machine there is nothing to choose, so the
// row only appears with several that may work here. Without a choice the agent asks.
import { useState } from "react";
import { Hint, Unread, select } from "@/components/CbKit";
import { placeMachines, setProjectMachine } from "@/lib/api/machines";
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
  if (here.length < 2 && !chosen) return null;
  return (
    <div className="mt-4 px-2.5 text-[12.5px]" data-project-machine>
      <label className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
        <span>{t("Machine for agents")}</span>
        <select className={select} value={chosen} onChange={(e) => void pick(e.target.value)}>
          <option value="">{t("Agent asks")}</option>
          {(list.value ?? []).filter((m) => m.allowed !== "no" || m.id === chosen).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
        </select>
      </label>
      {error && <div className="mt-2"><Hint tone="danger">{error}</Hint></div>}
    </div>
  );
}
