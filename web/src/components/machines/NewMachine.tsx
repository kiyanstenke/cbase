"use client";

// A machine was connected since this person looked at "Your machines" last: a point at the gear and at the entry of the settings, on every page, so
// that one somebody else connected with a code is noticed. It goes away with the look at the list, not with a click on it. Only behind a gateway.
import { Point } from "@/components/CbKit";
import { useT } from "@/lib/i18n";
import { useNewMachines } from "@/lib/machines-store";

export function NewMachine({ className = "" }: { className?: string }) {
  const t = useT();
  const fresh = useNewMachines();
  if (!fresh.length) return null;
  const text = t("New machine connected: {names}", { names: fresh.map((m) => m.name).join(", ") });
  // A box of its own: the point has a size only inside a flex box.
  return <span className={`flex ${className}`} title={text} data-machine-new-mark={fresh.length}><Point color="bg-accent" /><span className="sr-only">{text}</span></span>;
}
