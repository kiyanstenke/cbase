"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { useT } from "@/lib/i18n";
import { ghost } from "@/components/CbKit";

/** Reads a stored setting once. Every PUT REPLACES what is stored with what the page shows, and before loading a page shows defaults
 *  nobody chose (an empty list, a switch that is on): until `loaded`, its controls are locked. A failed read names the reason and offers
 *  another try — it is not a value. `read`: the route, or the call itself. */
export function useStored<T>(read: string | (() => Promise<T>), take: (d: T) => void) {
  const t = useT();
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const load = () => {
    setError("");
    (typeof read === "string" ? api<T>(read) : read()).then((d) => { take(d); setLoaded(true); }).catch((e) => setError(String((e as Error).message)));
  };
  useEffect(load, []); // eslint-disable-line react-hooks/exhaustive-deps
  const failed = !loaded && error ? (
    <div role="alert" className="flex items-center gap-2 px-3.5 py-2.5 text-[12px] text-danger">
      <span className="min-w-0 flex-1">{error}</span>
      <button type="button" onClick={load} className={`${ghost} shrink-0`}>{t("Try again")}</button>
    </div>
  ) : null;
  return { loaded, failed };
}
