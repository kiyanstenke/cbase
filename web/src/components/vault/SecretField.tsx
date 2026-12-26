"use client";
// The one field for a password, a note or the secret of a code. React writes the `value` of a controlled input into the document as an
// attribute (`<input value="…">`), where every extension, every copy of the page and every error report finds it. This field gives the text to
// the element's property only. Guard: web/test/vault-ui.test.mjs.
import { useLayoutEffect, useRef, useState } from "react";
import { field, ghostSm } from "@/components/CbKit";
import { useT } from "@/lib/i18n";

type Common = { text: string; onText: (text: string) => void; label?: string; autoFocus?: boolean; disabled?: boolean; className?: string; placeholder?: string };

export function SecretField({ text, onText, label, className, reveal, shown = false, autoComplete, data, ...rest }: Common & {
  /** With a button that shows what was typed; `false` = not now (the vault is closed): no button, and nothing stays readable. `shown`: shown from the start (a suggestion has to be read). */
  reveal?: boolean; shown?: boolean;
  /** `new-password` also where a login is entered: the browser must not put the password of cbase there. */
  autoComplete: "current-password" | "new-password" | "one-time-code"; data?: Record<`data-${string}`, string>;
}) {
  const t = useT();
  const el = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(shown);
  useLayoutEffect(() => { if (el.current && el.current.value !== text) el.current.value = text; }, [text]);
  useLayoutEffect(() => { if (shown) setOpen(true); }, [shown]);
  useLayoutEffect(() => { if (reveal === false) setOpen(false); }, [reveal]);
  const input = (
    <input
      ref={el} type={open ? "text" : "password"} onChange={(e) => onText(e.target.value)} aria-label={label} autoComplete={autoComplete} spellCheck={false} autoCapitalize="off"
      className={className ?? `${field} w-full min-w-0`} {...rest} {...data}
    />
  );
  if (reveal === undefined) return input;
  return (
    <span className="flex items-center gap-2">
      {input}
      {reveal && <button type="button" className={`${ghostSm} shrink-0`} onClick={() => setOpen(!open)} aria-pressed={open}>{open ? t("Hide") : t("Show")}</button>}
    </span>
  );
}

export function SecretArea({ text, onText, label, className, ...rest }: Common) {
  const el = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => { if (el.current && el.current.value !== text) el.current.value = text; }, [text]);
  return <textarea ref={el} rows={3} onChange={(e) => onText(e.target.value)} aria-label={label} spellCheck={false} autoComplete="off" className={className ?? `${field} w-full resize-y`} {...rest} />;
}
