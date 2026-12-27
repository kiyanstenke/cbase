"use client";

// "Your machines": which ones are connected, and how to connect one. One of them opens in place (components/machines/MachineDetail.tsx).
// `at`: the machine another page sent here for (openSettings("machines:<id>")). Only behind a gateway, which holds the list.
import { useEffect, useState } from "react";
import { Chevron, EmptyRow, Unread } from "@/components/CbKit";
import { ConnectRows, useThisMachine } from "@/components/machines/MachineConnect";
import { MachineDetail } from "@/components/machines/MachineDetail";
import { MachineIcon, StateWord } from "@/components/machines/parts";
import { Group } from "@/components/settings/SettingsKit";
import { dateLocale, useT } from "@/lib/i18n";
import { useGateway } from "@/lib/gateway-user";
import { momentText, newSince, platformText } from "@/lib/machines";
import { lookedAtMachines, readMachinesAgain, useMachines } from "@/lib/machines-store";

export function MachinesSettings({ at }: { at?: string }) {
  const t = useT();
  const { own, here, copies, packages, reason, copiesReason } = useMachines();
  const account = useGateway()?.user.username ?? "";
  const [open, setOpen] = useState(at || "");
  const thisMachine = useThisMachine(own);
  // What was new when the page opened stays marked while it is open.
  const [looked] = useState(() => lookedAtMachines(account));
  useEffect(() => { setOpen(at || ""); }, [at]);
  useEffect(() => { void readMachinesAgain(); }, []);
  const fresh = new Set(newSince(own ?? [], looked).map((m) => m.id));
  const one = own?.find((m) => m.id === open) ?? null;
  // Seen is what stands in the list: somebody sent to one machine has not looked at the others.
  useEffect(() => { if (own && !one) lookedAtMachines(account, own); }, [own, one, account]);
  return (
    <div className="space-y-5">
      <Unread of={{ value: own, reason, again: () => void readMachinesAgain() }} name="machines" className="px-0" />
      {one && <MachineDetail machine={one} here={here?.find((m) => m.id === one.id) ?? null} copies={copies?.filter((c) => c.machineId === one.id) ?? null} copiesReason={copiesReason} isThis={thisMachine === one.id} onBack={() => setOpen("")} />}
      {own && !one && (
        <Group>
          {own.length === 0 && <EmptyRow>{t("No machine is connected.")} {t("Chats can work on one of yours instead of on the server.")}</EmptyRow>}
          {own.map((m) => (
            <button key={m.id} type="button" onClick={() => setOpen(m.id)} data-machine-row={m.id} className="flex w-full min-w-0 items-center gap-3 px-3.5 py-2.5 text-left transition-colors hover:bg-hover">
              <span className="shrink-0 text-dim"><MachineIcon size={16} /></span>
              <span className="min-w-0 flex-1">
                <span className="flex min-w-0 items-center gap-1.5 text-[13px] font-medium"><span className="truncate">{m.name}</span>{fresh.has(m.id) && <span className="shrink-0 text-[11.5px] font-normal text-accent" data-machine-new>{t("new##machine")}</span>}</span>
                <span className="block truncate text-[12px] text-dim">{[thisMachine === m.id ? t("This machine##here") : "", platformText(m.platform), m.connected ? "" : t("last seen {time}", { time: momentText(m.lastSeenAt, Date.now(), dateLocale()) })].filter(Boolean).join(" · ")}</span>
              </span>
              <StateWord machine={m} />
              <span className="shrink-0 -rotate-90 text-dim"><Chevron open={false} /></span>
            </button>
          ))}
        </Group>
      )}
      {own && !one && (
        <Group title={t("Connect a machine")}><ConnectRows thisMachine={thisMachine} packages={packages} /></Group>
      )}
    </div>
  );
}
