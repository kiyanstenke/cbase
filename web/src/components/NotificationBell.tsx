"use client";

import { useEffect, useRef, useState } from "react";
import { api, API_BASE } from "@/lib/api";
import { openCodingChat } from "@/lib/chat-jump";
import { useGateway } from "@/lib/gateway-user";
import { told } from "@/lib/told";
import { useRead } from "@/lib/useRead";
import { Unread } from "@/components/CbKit";
import { boardEntryOf, openBoardTab } from "@/lib/chat-tabs";
import { NoticeMark, noticeAnswered } from "@/components/NoticeMark";
import { useT, tr, dateLocale } from "@/lib/i18n";
import { useEdgeClamp } from "@/lib/viewport";

interface ServiceEvent {
  id: number;
  at: number;
  kind: "down" | "up" | "question" | "login" | "trigger" | "review" | "workflow" | string;
  name?: string;
  projectName?: string | null;
  workspaceId?: string | null;
  port?: number | null;
  title: string;
  body: string;
  chatId?: string | null;      // if set: a click opens this regular chat (workflow trigger)
  boardEntry?: string | null;  // with a chat: the entry of its board the notice is about ("b3"); a click opens it there
  resolved?: boolean; // question/review/login: the card is closed (answered or dismissed)
}

// Highest event id already seen (localStorage). Behind the gateway every account has its own backend, which counts for itself: one key per account.
const SEEN_KEY = "cbase-notif-seen";

// Bell at the top right with a notification centre: shows the status-change history of the
// services (from the background monitor), unread ones as a badge. A click opens the list and
// marks everything as read.
export function NotificationBell() {
  const t = useT();
  const [seenId, setSeenId] = useState(0);
  const seenRef = useRef(0);
  const account = useGateway()?.user.username;
  const seenKey = account ? `${SEEN_KEY}:${account}` : SEEN_KEY;
  const read = useRead("events", async () => {
    const r = await fetch(`${API_BASE}/api/services/events?since=0`);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const d: { events: ServiceEvent[]; seq?: number } = await r.json();
    // `seq` is the highest number this backend ever gave. Below the one seen it counts anew (a new data folder): none of its entries was
    // seen, and without this the badge stayed away until it had passed the old number.
    if (typeof d.seq === "number" && d.seq < seenRef.current) { seenRef.current = 0; setSeenId(0); }
    return (d.events ?? []).slice().reverse(); // newest first
  });
  const { value, change: setEvents, load } = read;
  const events = value ?? [];
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  // In narrow windows the trigger sits far left after the header wraps; without this
  // correction the right-anchored popover would extend past the left edge.
  const popRef = useEdgeClamp<HTMLDivElement>(open);

  useEffect(() => {
    // The one number for all accounts from before goes to the account that is there first.
    const old = seenKey === SEEN_KEY ? null : localStorage.getItem(SEEN_KEY);
    if (old !== null) {
      if (localStorage.getItem(seenKey) === null) localStorage.setItem(seenKey, old);
      localStorage.removeItem(SEEN_KEY);
    }
    const v = Number(localStorage.getItem(seenKey) || 0) || 0;
    seenRef.current = v;
    setSeenId(v);
  }, [seenKey]);

  useEffect(() => {
    const t = setInterval(load, 15000);
    const onVisible = () => document.visibilityState === "visible" && load();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [load]);

  const maxId = events.reduce((m, e) => Math.max(m, e.id), 0);
  const unread = events.filter((e) => e.id > seenId).length;

  function toggle() {
    const next = !open;
    setOpen(next);
    if (next && maxId > seenRef.current) {
      // Opening marks everything as read.
      seenRef.current = maxId;
      setSeenId(maxId);
      localStorage.setItem(seenKey, String(maxId));
    }
  }

  async function clearAll() {
    setError("");
    if (await told(() => api("/api/services/events", { method: "DELETE" }), setError)()) setEvents([]);
  }

  return (
    <span className="relative">
      <button
        onClick={toggle}
        title={t("Notifications")}
        className="relative grid h-8 w-8 place-items-center rounded-full text-dim transition-colors hover:bg-hover hover:text-fg"
      >
        <BellIcon />
        {unread > 0 && (
          <span className="absolute -right-0.5 -top-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-danger px-1 text-[10px] font-bold leading-none text-white">
            {unread > 9 ? "9+" : unread}
          </span>
        )}
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div data-overlay ref={popRef} className="absolute right-0 top-full z-50 mt-2 w-[min(360px,calc(100vw-2rem))] max-w-[calc(100vw-2rem)] overflow-hidden rounded-2xl cb-pop">
            <div className="flex items-center justify-between border-b border-edge px-4 py-2.5">
              <span className="text-[13px] font-bold tracking-tight">{t("Notifications")}</span>
              {events.length > 0 && (
                <button onClick={clearAll} className="text-[11px] font-medium text-dim hover:text-fg">
                  {t("Clear all")}
                </button>
              )}
            </div>
            {error && <div role="status" className="border-b border-edge px-4 py-2 text-[12px] text-danger">{error}</div>}
            <div className="max-h-[60vh] overflow-y-auto">
              <Unread of={read} name="notifications" className="px-4" />
              {value?.length === 0 ? (
                <div className="px-4 py-10 text-center text-[13px] text-dim">
                  {t("No notifications.")}
                  <div className="mt-1 text-[11px]">{t("Service outages and recoveries appear here.")}</div>
                </div>
              ) : (
                events.map((e) => {
                  // A RESOLVED question no longer prompts: the card is closed (answered or dismissed).
                  // It stays as an entry (the bell is a history), but
                  // without a prompt and without an accent.
                  const answered = noticeAnswered(e);
                  const review = e.kind === "review" && !answered;
                  const login = e.kind === "login" && !answered; // an agent waits until somebody signs in
                  // Managing is gone: an old notification that pointed only at the manager page (manager chat,
                  // extraction, suggestion batch) carries no `chatId` and is no longer clickable; a jump to
                  // that page would land nowhere. The same holds for an old notification of the context
                  // agent (`agentChatId`, its chat in the orb dock): its jump target is in no list any more.
                  const clickable = !!e.chatId;
                  const entry = boardEntryOf(e.boardEntry);
                  const openChat = () => {
                    setOpen(false);
                    // As the notice that slides in (ServiceToasts): another page, or another workspace, loads the chat's own — a notice of the board at its entry.
                    if (e.chatId && e.workspaceId) openCodingChat(e.chatId, e.workspaceId, { board: entry });
                    else if (e.chatId) {
                      window.dispatchEvent(new CustomEvent("cbase-open-chat", { detail: e.chatId }));
                      if (entry) openBoardTab(e.chatId, entry);
                    }
                  };
                  return (
                    <div
                      key={e.id}
                      onClick={clickable ? openChat : undefined}
                      data-notice-resolved={answered ? "1" : undefined}
                      className={`flex items-start gap-3 border-b border-edge px-4 py-2.5 last:border-b-0 ${clickable ? "cursor-pointer hover:bg-hover" : ""} ${answered ? "opacity-70" : ""}`}
                    >
                      <NoticeMark notice={e} className="h-7 w-7" />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline gap-2">
                          <span className="truncate text-[12.5px] font-semibold">{e.title}</span>
                          <span className="ml-auto shrink-0 text-[10px] tabular-nums text-dim">{fmtWhen(e.at)}</span>
                        </div>
                        <div className="line-clamp-2 text-[12px] text-dim">{e.body}</div>
                        {answered ? (
                          <div className="mt-0.5 text-[11px] font-medium text-dim">{e.kind === "login" ? t("Done") : t("Answered")}</div>
                        ) : clickable && <div className="mt-0.5 text-[11px] font-medium text-accent">{review ? t("Answer review →") : login ? t("Sign in →") : entry ? t("Open on the board →") : t("Open chat →")}</div>}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </>
      )}
    </span>
  );
}

// Relative time ("3 min ago", "2 h ago") or the date for older entries.
function fmtWhen(ms: number) {
  const diff = Date.now() - ms;
  const min = Math.floor(diff / 60000);
  if (min < 1) return tr("just now");
  if (min < 60) return tr("{min} min ago", { min });
  const h = Math.floor(min / 60);
  if (h < 24) return tr("{h} h ago", { h });
  return new Date(ms).toLocaleDateString(dateLocale(), { day: "2-digit", month: "2-digit" });
}

const svg = (children: React.ReactNode, size = 17) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    {children}
  </svg>
);
const BellIcon = () => svg(<><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" /><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" /></>);
