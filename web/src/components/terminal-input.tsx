"use client";

import { useCallback, useState } from "react";
import { api } from "@/lib/api";
import { useT } from "@/lib/i18n";
import { told } from "@/lib/told";

/**
 * What goes to a terminal (keys, size). A key that does not arrive is said by ONE line in the pane, not by a message per key; the line
 * goes with the first one that arrives again.
 */
export function useTerminalInput() {
  const [lost, setLost] = useState("");
  const send = useCallback((tid: string, op: string, body: Record<string, unknown>) =>
    told(async () => { await api(`/api/terminal/${tid}/${op}`, { method: "POST", body: JSON.stringify(body) }); setLost(""); }, setLost)(), []);
  return { lost, send };
}

export function TerminalInputLost({ reason }: { reason: string }) {
  const t = useT();
  if (!reason) return null;
  return <div role="status" data-terminal-lost className="shrink-0 px-3 py-1 text-[11px] text-danger">{t("The terminal does not take the input: {msg}", { msg: reason })}</div>;
}

/** Ends a terminal whose surface has already gone: there is no place left to say a failure. */
export const endTerminalBehind = (tid: string) => { void api(`/api/terminal/${tid}`, { method: "DELETE" }).catch(() => {}); };
