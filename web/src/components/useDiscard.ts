"use client";

import { useCallback, useRef, type RefObject } from "react";
import { useConfirm } from "@/components/Prompts";
import { useT } from "@/lib/i18n";
import type { Room } from "@/lib/modal-room";

/**
 * The close of a sheet in which somebody writes: with something changed since it opened it asks first, for Escape, a press beside the sheet
 * and "Cancel" alike. `draft` is what the sheet edits (null: it is not open), compared by content with what it was at the opening; the first
 * one after `restart` counts as such too (a newer version was loaded into the sheet). `own`: the sheet (`Modal own`).
 */
export function useDiscard(own: RefObject<Room | null>, draft: unknown, onClose: () => void): { close: () => void; restart: () => void } {
  const question = useConfirm(own), t = useT();
  const first = useRef<string | null>(null), asks = useRef(false);
  const now = draft === null ? null : JSON.stringify(draft);
  if (now === null || first.current === null) first.current = now;
  const dirty = now !== first.current;
  const close = useCallback(() => {
    if (!dirty) return onClose();
    if (asks.current) return;
    asks.current = true;
    void question(t("Discard unsaved changes?"), { ok: t("Dismiss"), danger: true }).then((yes) => { asks.current = false; if (yes) onClose(); });
  }, [dirty, onClose, question, t]);
  const restart = useCallback(() => { first.current = null; }, []);
  return { close, restart };
}
