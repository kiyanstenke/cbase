"use client";
// What stands at a field of the streamed browser: one button, "Sign in as ada". It is drawn beside its field and in the pane, never in the page. Tab in the picture leads to it, Enter takes it, Esc
// closes it, and Tab goes on in the page (BrowserPane.tsx). Where it stands and what it says: lib/vault/field.ts.
import { useLayoutEffect, useRef, useState } from "react";
import { ic } from "@/components/CbKit";
import type { Display } from "@/lib/browser-display";
import { useT } from "@/lib/i18n";
import { chipAt, type Chip, type Rect } from "@/lib/vault/field";

const KEY = ic(<><circle cx="8" cy="15" r="4" /><path d="m10.8 12.2 8.2-8.2" /><path d="m16 7 3 3" /></>, 13);

export function FieldChip({ chip, rect, display, picture, box, busy, onTake, onClose, onOn, buttonRef }: {
  chip: Chip; rect: Rect; display: Display; picture: { w: number; h: number }; box: { w: number; h: number }; busy: boolean;
  onTake: () => void; onClose: () => void; /** Tab: on to the next field of the page. */ onOn: (back: boolean) => void; buttonRef: React.RefObject<HTMLButtonElement | null>;
}) {
  const t = useT();
  const at = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const label = chip.what === "new" ? t("Suggest a password") : chip.what === "many" ? t("Choose a login") : t("Sign in as {name}", { name: chip.name || t("Without a user name") });
  useLayoutEffect(() => { const e = at.current; if (e && (e.offsetWidth !== size.w || e.offsetHeight !== size.h)) setSize({ w: e.offsetWidth, h: e.offsetHeight }); });
  const place = chipAt(rect, display, picture, box, size);
  if (!place) return null;
  return (
    <div ref={at} className="cb-kit absolute z-10 max-w-full" style={place} data-browser-chip={chip.what}>
      <button ref={buttonRef} type="button" disabled={busy} onClick={onTake} data-browser-chip-take
              className="cb-pop flex max-w-full items-center gap-1.5 rounded-full border border-edge bg-panel px-3 py-1.5 text-[12.5px] text-fg shadow-lg transition-colors hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-60"
              onKeyDown={(e) => {
                if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onClose(); }
                if (e.key === "Tab") { e.preventDefault(); onOn(e.shiftKey); }
              }}>
        <span className="shrink-0 text-accent">{KEY}</span><span className="truncate">{label}</span>
      </button>
    </div>
  );
}
