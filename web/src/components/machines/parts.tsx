"use client";

// Small parts the views of the connected machines share: the icon, a state as dot and word, a row to choose, a command to copy, what stayed behind.
import { useState } from "react";
import { Point, ghostSm, ic } from "@/components/CbKit";
import { useT } from "@/lib/i18n";
import { noteLines } from "@/lib/machines";
import type { CopyNote, OwnMachine } from "@/lib/api/machines";

/** A machine: a screen on its foot. The same for every system. */
export const MachineIcon = ({ size = 14 }: { size?: number }) => ic(<><rect x="3" y="4" width="18" height="12" rx="2" /><path d="M8.5 20h7M12 16v4" /></>, size);
export const ServerIcon = ({ size = 14 }: { size?: number }) => ic(<><rect x="3.5" y="4" width="17" height="6.5" rx="1.8" /><rect x="3.5" y="13.5" width="17" height="6.5" rx="1.8" /><path d="M7 7.25h.01M7 16.75h.01" /></>, size);
export const FolderIcon = ({ size = 14 }: { size?: number }) => ic(<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />, size);

export function StateWord({ machine }: { machine: Pick<OwnMachine, "state" | "connected"> }) {
  const t = useT();
  const [color, word] = machine.state === "stopped" ? ["bg-warn", t("stopped##machine")] : machine.connected ? ["bg-ok", t("connected")] : ["border border-dim/60", t("not connected")];
  return <span className="flex shrink-0 items-center gap-1.5 text-[12px] text-dim" data-machine-state={machine.state === "stopped" ? "stopped" : machine.connected ? "connected" : "away"}><Point color={color} />{word}</span>;
}

/** One of a few ways, with a sentence of its own. */
export function Way({ name, on, onPick, title, hint, disabled, data }: { name: string; on: boolean; onPick: () => void; title: React.ReactNode; hint?: React.ReactNode; disabled?: boolean; data?: Record<string, string> }) {
  return (
    <label className={`flex cursor-pointer items-start gap-2.5 px-3.5 py-2.5 ${disabled ? "opacity-50" : "hover:bg-hover"}`} {...data}>
      <input type="radio" name={name} checked={on} disabled={disabled} onChange={onPick} className="mt-[3px] accent-accent" />
      <span className="min-w-0 flex-1">
        <span className="block text-[13px] leading-snug [overflow-wrap:anywhere]">{title}</span>
        {hint && <span className="mt-0.5 block text-[12px] leading-[1.45] text-dim">{hint}</span>}
      </span>
    </label>
  );
}

/** What did not go along, or did not come; nothing where there is nothing to say. */
export function Stayed({ title, notes, name }: { title: string; notes: CopyNote[] | undefined; name: string }) {
  const t = useT();
  const { lines, more } = noteLines(notes, name, t);
  if (!lines.length) return null;
  return (
    <details className="mt-1.5 text-[12px] text-dim" data-machine-stayed>
      <summary className="cursor-pointer">{title}</summary>
      <ul className="mt-1 space-y-1">
        {lines.map((l) => (
          <li key={l.key} data-machine-note={l.key}>{l.text}{l.names.length > 0 && <span className="block font-mono text-[11.5px] [overflow-wrap:anywhere]">{l.names.slice(0, 20).join(", ")}{l.names.length > 20 ? " …" : ""}</span>}</li>
        ))}
        {more && <li>{t("There is more than is named here.")}</li>}
      </ul>
    </details>
  );
}

/** A command that is typed exactly like this. */
export function Command({ text }: { text: string }) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  return (
    <span className="flex min-w-0 items-center gap-2 rounded-xl bg-bg py-1.5 pl-3 pr-1.5">
      <code className="cb-strip min-w-0 flex-1 overflow-x-auto whitespace-nowrap font-mono text-[11.5px]">{text}</code>
      <button type="button" className={`${ghostSm} shrink-0`} onClick={() => { void navigator.clipboard?.writeText(text).then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 1600); }, () => setCopied(false)); }}>
        {copied ? t("Copied") : t("Copy")}
      </button>
    </span>
  );
}
