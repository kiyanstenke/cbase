"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { NoticeMark } from "@/components/NoticeMark";
import { API_BASE, subscribeGlobalEvents } from "@/lib/api";
import { openCodingChat } from "@/lib/chat-jump";
import { boardEntryOf } from "@/lib/chat-tabs";
import type { LeftOnMachine } from "@/lib/api/workspace-deletion";
import { useT, dateLocale } from "@/lib/i18n";
import { readActiveScope } from "@/lib/active-scope";
import { importsChanged } from "@/lib/shell-bridge";
import { WORKSPACE_GONE_EVENT, deletedHere, forgetPlaces, workspaceGoneOf, type WorkspaceGone } from "@/lib/workspace-gone";

// Status-change event of a service (from the background monitor), or a notice of a chat (`chatId`): the same list as the bell's.
interface ServiceEvent {
  id: number;
  at: number;
  kind: "down" | "up" | "question" | "login" | "trigger" | "review" | "workflow" | string;
  key?: string;
  name?: string;
  projectId: string | null;
  projectName: string | null;
  workspaceId: string | null;
  chatId?: string | null;
  port: number | null;
  title: string;
  body: string;
  boardEntry?: string | null; // the entry of that chat's board it is about ("b3"), as in the bell
  left?: boolean; // something of a deleted workspace is still on the server: read to its end, it is said only here
  native: boolean; // true = already delivered as a native macOS push, so no in-app toast
}

const AUTO_DISMISS_MS = 9000;

// In-app push at the top right (macOS look): shows service outages/recoveries while the app
// is in the foreground. If the app is not focused, the main process has shown the native macOS
// notification (event.native=true); those are hidden here.
export function ServiceToasts() {
  const t = useT();
  const [toasts, setToasts] = useState<ServiceEvent[]>([]);
  const sinceRef = useRef<number>(-1); // -1 = baseline not set yet
  const timersRef = useRef<Map<number, ReturnType<typeof setTimeout>>>(new Map());

  const dismiss = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
    const tm = timersRef.current.get(id);
    if (tm) {
      clearTimeout(tm);
      timersRef.current.delete(id);
    }
  }, []);

  useEffect(() => {
    let alive = true;
    const poll = async () => {
      try {
        const since = sinceRef.current < 0 ? 0 : sinceRef.current;
        const r = await fetch(`${API_BASE}/api/services/events?since=${since}`);
        if (!r.ok) return;
        const data: { events: ServiceEvent[] } = await r.json();
        const evs = data.events ?? [];
        if (!alive) return;
        const maxId = evs.reduce((m, e) => Math.max(m, e.id), sinceRef.current);
        if (sinceRef.current < 0) {
          // First pass: only set the baseline, do not toast historical events after the fact.
          sinceRef.current = maxId < 0 ? 0 : maxId;
          return;
        }
        sinceRef.current = maxId;
        const fresh = evs.filter((e) => !e.native); // native was already shown as a macOS push
        if (fresh.length) {
          setToasts((prev) => [...prev, ...fresh].slice(-4)); // at most 4 at a time
          for (const e of fresh) {
            if (timersRef.current.has(e.id)) continue;
            timersRef.current.set(e.id, setTimeout(() => dismiss(e.id), AUTO_DISMISS_MS));
          }
        }
      } catch {
        /* monitor possibly briefly unreachable; the next tick retries */
      }
    };
    poll();
    const t = setInterval(poll, 8000);
    // Check immediately on returning to the app (background tabs throttle the timer).
    const onVisible = () => {
      if (document.visibilityState === "visible") poll();
    };
    document.addEventListener("visibilitychange", onVisible);
    const timers = timersRef.current;
    return () => {
      alive = false;
      clearInterval(t);
      document.removeEventListener("visibilitychange", onVisible);
      for (const tm of timers.values()) clearTimeout(tm);
      timers.clear();
    };
  }, [dismiss]);

  // A workspace was deleted: whoever had it open is told, once, however this window found out (lib/workspace-gone.ts). The notice stays until
  // it is closed — on another device nobody may be looking — except in the window it was deleted from. What stayed on the server or on a
  // machine is said everywhere and stays; the event that names it may come after the list.
  const said = useRef(new Map<string, number>());
  useEffect(() => {
    const tell = (gone: WorkspaceGone, open: boolean) => {
      forgetPlaces(gone);
      importsChanged(window); // the desktop app's own browser has the cookies that were imported for it
      // Notices that lead into it lead nowhere any more.
      setToasts((prev) => prev.filter((e) => e.workspaceId !== gone.workspaceId));
      const server = gone.leftBehind ?? [], machines = gone.onMachines ?? [], before = said.current.get(gone.workspaceId), left = server.length + machines.length > 0;
      if (!open || (before !== undefined && !left)) return;
      const id = before ?? -(said.current.size + 1); // the server's notices count up from 1
      said.current.set(gone.workspaceId, id);
      clearTimeout(timersRef.current.get(id));
      setToasts((prev) => [...prev.filter((e) => e.id !== id), {
        id, at: Date.now(), kind: "workspace", projectId: null, projectName: null, workspaceId: null, port: null, native: false, left,
        title: gone.name || t("Workspace"), body: [
          server.length ? t("The workspace was deleted. Left on the server: {names}", { names: server.join(", ") }) : t("The workspace was deleted."),
          ...stayedOn(machines, t),
        ].join("\n"),
      }].slice(-4));
      if (deletedHere.has(gone.workspaceId) && !left) timersRef.current.set(id, setTimeout(() => dismiss(id), AUTO_DISMISS_MS));
    };
    const off = subscribeGlobalEvents((evt) => {
      const gone = workspaceGoneOf(evt);
      if (gone) tell(gone, readActiveScope().workspaceId === gone.workspaceId || deletedHere.has(gone.workspaceId));
    });
    const fromPage = (e: Event) => tell((e as CustomEvent<WorkspaceGone>).detail, true);
    window.addEventListener(WORKSPACE_GONE_EVENT, fromPage);
    return () => { off(); window.removeEventListener(WORKSPACE_GONE_EVENT, fromPage); };
  }, [dismiss, t]);

  function openNotice(e: ServiceEvent) {
    dismiss(e.id);
    // The chat it is about, the way of the bell; the page is only left where the chat belongs to another workspace.
    if (e.chatId && e.workspaceId) openCodingChat(e.chatId, e.workspaceId, { board: boardEntryOf(e.boardEntry) });
    else if (e.chatId) window.dispatchEvent(new CustomEvent("cbase-open-chat", { detail: e.chatId }));
    else if (e.workspaceId) window.location.href = `/workspaces?ws=${encodeURIComponent(e.workspaceId)}`;
  }

  if (!toasts.length) return null;

  return (
    <div data-overlay data-over-modal className="pointer-events-none fixed right-4 top-24 z-[80] flex w-[min(340px,calc(100vw-2rem))] max-w-[calc(100vw-2rem)] flex-col gap-2">
      {toasts.map((e) => {
        return (
          <div
            key={e.id}
            onClick={() => openNotice(e)}
            data-toast={e.kind}
            className="cb-pop pointer-events-auto flex cursor-pointer items-start gap-3 rounded-2xl p-3.5"
            style={{ animation: "cb-toast-in 220ms ease-out" }}
          >
            <NoticeMark notice={e} className="h-8 w-8" />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span className="truncate text-[13px] font-semibold">{e.title}</span>
                <span className="ml-auto shrink-0 text-[10px] tabular-nums text-dim">{fmtTime(e.at)}</span>
              </div>
              <div data-toast-body className={`mt-0.5 text-[12.5px] text-dim ${e.left ? "whitespace-pre-line [overflow-wrap:anywhere]" : "truncate"}`}>{e.body}</div>
            </div>
            <button
              onClick={(ev) => {
                ev.stopPropagation();
                dismiss(e.id);
              }}
              title={t("Close")}
              className="-mr-1 -mt-1 shrink-0 rounded-md p-1 text-dim hover:bg-hover hover:text-fg"
            >
              <XIcon />
            </button>
          </div>
        );
      })}
      <style>{`@keyframes cb-toast-in{from{opacity:0;transform:translateY(-8px)}to{opacity:1;transform:none}}`}</style>
    </div>
  );
}

/** One line per machine: its folders, whether work in them exists only there, and what became of the way to the trash. */
function stayedOn(left: LeftOnMachine[], t: ReturnType<typeof useT>): string[] {
  return [...new Set(left.map((x) => x.machine))].map((machine) => {
    const names = left.filter((x) => x.machine === machine).map((x) => {
      const holds = x.trash === "data" ? t("in the trash, its databases stay in Docker: {names}", { names: x.data.join(", ") }) : [x.trash === "later" ? t("goes to the trash at the next contact") : x.trash === "left" ? t("could not be moved to the trash") : "", x.unfetched ? t("with work that is not on the server") : "", x.data.length ? t("with databases in Docker: {names}", { names: x.data.join(", ") }) : ""].filter(Boolean).join("; ");
      return `${x.root ?? t("a copy that is not finished")}${holds ? ` (${holds})` : ""}`;
    }).join(", ");
    return t("Still on {machine}: {names}", { machine, names });
  });
}

const fmtTime = (ms: number) =>
  new Date(ms).toLocaleTimeString(dateLocale(), { hour: "2-digit", minute: "2-digit" });

const svg = (children: React.ReactNode, size = 16) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    {children}
  </svg>
);
const XIcon = () => svg(<><path d="M18 6 6 18" /><path d="M6 6l12 12" /></>, 13);
