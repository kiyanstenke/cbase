"use client";

import { useEffect, useRef } from "react";

import { MenuEntry, MenuSeparator, menuHeader, menuKeys, popClassHeader } from "@/components/CbKit";
import { useT } from "@/lib/i18n";
import { useEdgeClamp } from "@/lib/viewport";
import type { Workspace } from "@/lib/api";

// ── The workspace switch in the header ──────────────────────────────────────
//
// The name of the open workspace, in the middle of the header (`HeadersMiddle`), is the switch: a click opens a menu below
// it with all workspaces and "New workspace". A workspace is not a view next to chats and projects but the frame all of
// them sit in, so it is switched where it is named, and takes no column of its own.
//
// Open or closed is the page's state: the project menu stands beside it, and only one of the two is ever open. The page also
// closes it on Escape and on a press outside (`data-kit-pop` on the header content). Not the kit's `Menu`: that one hangs its
// sheet on the body, and a sheet at the header needs to lie in the header's `no-drag` content (HeadersMiddle.tsx).

export function WorkspaceSwitch({ list, active, open, onOpen, onPick, onNew, showPath = false, quiet = false }: {
  list: Workspace[];
  /** The open workspace; null: none is open, the button then invites to choose or create one. */
  active: Workspace | null;
  open: boolean;
  onOpen: (open: boolean) => void;
  onPick: (id: string) => void;
  onNew: () => void;
  /** The path as a tooltip on the name (without gateway); in gateway mode paths are the server's business. */
  showPath?: boolean;
  /** A project is entered: the workspace is then the lesser half of the frame, dimmed and the first to be shortened. */
  quiet?: boolean;
}) {
  const t = useT();
  const sheet = useEdgeClamp<HTMLDivElement>(open);
  const trigger = useRef<HTMLButtonElement>(null);
  // Opened by keyboard, focus goes to the open workspace; by mouse to nowhere: a script's focus would show as a highlighted row.
  const perKey = useRef(false);
  useEffect(() => {
    if (open && perKey.current) (sheet.current?.querySelector<HTMLElement>('[aria-checked="true"]') ?? sheet.current?.querySelector<HTMLElement>("button"))?.focus({ preventScroll: true });
  }, [open, sheet]);
  const name = active?.name ?? (list.length ? t("Choose workspace") : t("New workspace"));
  return (
    <>
      <button
        ref={trigger}
        type="button"
        data-workspace-switch
        onClick={(e) => { perKey.current = e.detail === 0; if (list.length) onOpen(!open); else onNew(); }}
        title={active ? `${showPath ? active.path : active.name} — ${t("Switch workspace")}` : undefined}
        aria-haspopup={list.length ? "menu" : undefined}
        aria-expanded={list.length ? open : undefined}
        className={`flex min-w-[3.5rem] max-w-[210px] items-center gap-1 rounded-full px-1.5 py-0.5 transition-colors hover:bg-hover aria-expanded:bg-hover ${quiet ? "shrink-[4] text-dim hover:text-fg aria-expanded:text-fg" : "text-fg"}`}
      >
        <span className="truncate">{name}</span>
        {list.length > 0 && <span className="shrink-0 text-dim"><CaretMini /></span>}
      </button>
      {open && (
        <div
          ref={sheet}
          role="menu"
          aria-label={t("Workspaces")}
          data-workspace-menu
          onKeyDown={(e) => { if (e.key === "Escape") trigger.current?.focus({ preventScroll: true }); menuKeys(e); }}
          className={`${popClassHeader} absolute left-0 top-full mt-2 flex max-h-[60vh] w-[min(260px,calc(100vw-2rem))] flex-col text-[13px] font-normal tracking-normal`}
        >
          <div className={`${menuHeader} shrink-0`}>{t("Workspaces")}</div>
          <div className="min-h-0 overflow-y-auto">
            {list.map((w) => (
              <MenuEntry
                key={w.id}
                label={w.name}
                selected={w.id === active?.id}
                data={{ "data-workspace": w.id }}
                onClick={() => { onOpen(false); onPick(w.id); }}
              />
            ))}
          </div>
          <div className="shrink-0">
            <MenuSeparator />
            <MenuEntry label={t("New workspace")} icon={<PlusIcon />} onClick={() => { onOpen(false); onNew(); }} />
          </div>
        </div>
      )}
    </>
  );
}

export function CaretMini() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M6 9l6 6 6-6" />
    </svg>
  );
}

function PlusIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M12 5v14" />
      <path d="M5 12h14" />
    </svg>
  );
}
