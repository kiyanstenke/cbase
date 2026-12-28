"use client";

import { useEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { api, API_BASE } from "@/lib/api";
import { useResolvedTheme, type ResolvedTheme } from "@/lib/theme";
import { getAccent, useAccent, xtermWithAccent } from "@/lib/accent";
import { useT, tr } from "@/lib/i18n";
import { listenTextSize, textCount } from "@/lib/appearance";
import { writeTerminalChunk } from "@/lib/terminal-stream";
import { endTerminalBehind, TerminalInputLost, useTerminalInput } from "@/components/terminal-input";

// Compact terminal for `claude auth login` (via /api/account/connect). Output arrives over SSE, input by POST — the same
// generic /api/terminal/:id endpoints as the project terminal. When the login process ends, onExit tells the parent, which
// then re-checks the connection status.
const THEMES: Record<ResolvedTheme, Record<string, string>> = {
  light: { background: "#ffffff", foreground: "#2a2a2a", cursor: "#1f57f7", cursorAccent: "#ffffff", selectionBackground: "rgba(31,87,247,0.22)" },
  dark: { background: "#181818", foreground: "#d6d6d6", cursor: "#4d89ff", cursorAccent: "#181818", selectionBackground: "rgba(77,137,255,0.30)" },
};

// Read the theme LIVE (like TerminalPanel): useResolvedTheme starts hydration-safe with "light" and flips only after mount —
// the asynchronously created terminal must not freeze the stale closure value (else: white console in dark mode).
// Cursor and selection follow the chosen accent color (as in TerminalPanel).
const liveTheme = (): Record<string, string> => {
  const mode: ResolvedTheme = typeof document !== "undefined" && document.documentElement.dataset.theme === "dark" ? "dark" : "light";
  return xtermWithAccent(THEMES[mode], mode, getAccent());
};

/** `available` false: there is none, `error` says why. Missing it says nothing: what has an `id` runs. */
type Session = { id?: string; available?: boolean; error?: string };
/** `account`: a further account signs in, in its own place; without it the first one. `code`: with a code to type in instead of the browser
 *  coming back to this computer (Codex). `connectBody`: what another route wants to know (a sign-in on a connected machine: whose). `elsewhere`: it does
 *  not run on this server, so the hint at the terminal of this server is left out. */
export function AuthLoginConsole({ onExit, connectPath = "/api/account/connect", connectBody, title = "Claude sign-in", account, code = false, elsewhere = false }: { onExit: () => void; connectPath?: string; connectBody?: Record<string, string | boolean>; title?: string; account?: string; code?: boolean; elsewhere?: boolean }) {
  const t = useT();
  const holder = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<"init" | "ready" | "unavailable">("init");
  const [err, setErr] = useState("");
  const { lost, send } = useTerminalInput();
  const resolved = useResolvedTheme();
  const termRef = useRef<Terminal | null>(null);
  const postRef = useRef<((op: string, body: Record<string, unknown>) => void) | null>(null);

  // Explicit paste button: depending on focus, Cmd+V does not always reach the xterm textarea (modal/client) — but the OAuth
  // code MUST be pasteable.
  async function pasteFromClipboard() {
    try {
      const txt = await navigator.clipboard.readText();
      if (txt) postRef.current?.("input", { data: txt });
    } catch { /* clipboard denied — the user can still type */ }
    termRef.current?.focus();
  }

  const accent = useAccent();
  useEffect(() => {
    if (termRef.current) termRef.current.options.theme = xtermWithAccent(THEMES[resolved], resolved, accent);
  }, [resolved, accent]);

  useEffect(() => {
    let disposed = false;
    let term: Terminal | null = null;
    let es: EventSource | null = null;
    let ro: ResizeObserver | null = null;
    let offTextSize = () => {};
    let tid = "";

    (async () => {
      let sess: Session;
      try {
        const r = await api<Session & { terminal?: Session | string }>(connectPath, { method: "POST", body: JSON.stringify({ ...(connectBody ?? {}), ...(account ? { account } : {}), ...(code ? { device: true } : {}) }) });
        sess = typeof r.terminal === "string" ? { id: r.terminal, available: true } : r.terminal ?? r;
      } catch (e) { if (!disposed) { setErr(String((e as Error).message)); setStatus("unavailable"); } return; }
      if (disposed) { if (sess.id) endTerminalBehind(sess.id); return; }
      /** Nobody will see it here, so what runs does not go on behind it. */
      const giveUp = (why: string) => { if (sess.id) endTerminalBehind(sess.id); tid = ""; setErr(why); setStatus("unavailable"); };
      if (!sess.id || sess.available === false) { giveUp(sess.error || (elsewhere ? "" : tr("node-pty not available"))); return; }
      tid = sess.id;
      if (!holder.current) return;

 // xterm gets a NUMBER, not CSS — the app's text size is folded in by `textCount` (lib/appearance.ts).
      term = new Terminal({ fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace", fontSize: textCount(12), cursorBlink: true, theme: liveTheme(), scrollback: 2000 });
      termRef.current = term;
      const fit = new FitAddon();
      term.loadAddon(fit);
      try { term.open(holder.current); } catch (e) { giveUp(String((e as Error).message)); return; }
      try { fit.fit(); } catch { /* ignore */ }
      setStatus("ready");

      const post = (op: string, body: Record<string, unknown>) =>
        send(tid, op, body);
      postRef.current = post;

      es = new EventSource(`${API_BASE}/api/terminal/${tid}/stream`);
 // A reconnect resumes at Last-Event-ID; `replaced` resets the xterm (lib/terminal-stream.ts).
      es.onmessage = (e) => writeTerminalChunk(term, e.data);
      es.addEventListener("exit", () => { es?.close(); if (!disposed) onExit(); });

      term.onData((d) => post("input", { data: d }));
      const doFit = () => { try { fit.fit(); if (term) post("resize", { cols: term.cols, rows: term.rows }); } catch { /* ignore */ } };
      ro = new ResizeObserver(() => doFit());
      ro.observe(holder.current);
      doFit();
      offTextSize = listenTextSize(() => { if (term) { term.options.fontSize = textCount(12); doFit(); } });
      term.focus();
    })();

    return () => {
      disposed = true;
      offTextSize();
      try { es?.close(); } catch { /* ignore */ }
      try { ro?.disconnect(); } catch { /* ignore */ }
      try { term?.dispose(); } catch { /* ignore */ }
      termRef.current = null;
      if (tid) endTerminalBehind(tid);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (status === "unavailable") {
    return (
      <div className="rounded-2xl border border-edge bg-bg p-4 text-[12.5px] text-dim">
        {elsewhere ? err || t("Login not available") : <>
        {t("Login not available")}{err ? `: ${err}` : ""}.{" "}
        {/* Typed in a terminal it would sign in the first account. */}
        {!account && <>{t("Alternatively, sign in from the terminal with")}{" "}<code className="rounded bg-panel px-1 font-mono text-[11px]">claude auth login</code>{t(".")}</>}</>}
      </div>
    );
  }

  return (
    <div className="overflow-hidden rounded-2xl border border-edge bg-bg">
      <div className="flex items-center justify-between border-b border-edge bg-panel px-3 py-1.5">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-dim">{t(title)}</span>
        <button
          onClick={pasteFromClipboard}
          disabled={status !== "ready"}
          className="rounded-full border border-edge px-2.5 py-0.5 text-[11px] font-medium text-dim transition-colors hover:bg-hover hover:text-fg disabled:opacity-40"
          title={t("Paste clipboard into the console")}
        >
          {t("Paste")}
        </button>
      </div>
      <TerminalInputLost reason={lost} />
      <div ref={holder} className="h-[240px] px-2 py-1.5" />
    </div>
  );
}
