"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api, API_BASE } from "@/lib/api";
import { GONE_STATE_START, ensureAfterGone, ensureTarget, responseApplies, countGone } from "@/lib/browser-stream";
import { nativeAvailable, scopeFromApiBase } from "@/lib/browser-native";
import {
  CUT_NOTE_MS, PING_MS, SILENT_PINGS_MAX, SIZE_DEBOUNCE_MS, TEXT_MAX, afterClose, displayDecodable, displaySink, keyMessage, pasteMessage, readDisplay, readEvent, readFrame,
  realClock, shownSize, streamUrl, toWindow, wheelPixels, type Clock, type Display,
} from "@/lib/browser-display";
import { chatPath } from "@/lib/chat-instance";
import { BrowserNative } from "@/components/BrowserNative";
import { dateLocale, useT } from "@/lib/i18n";
import { Hint, Placeholder, ghostSm } from "@/components/CbKit";
import { BrowserLogins, type LoginKeys } from "@/components/vault/BrowserLogins";
import { NOTHING_BESIDE, heard } from "@/lib/vault/field";

// Streamed browser: a server-side Chromium that runs headful on its own virtual display; the server streams the WHOLE display as
// H.264 over one WebSocket and takes mouse, wheel, keys and text back on it (lib/browser-display.ts, the wire and the decoder). So it
// works identically without the gateway AND in client/server operation (through the gateway, like the terminal). The picture carries
// Chrome's own interface — tabs, address bar, menus, dialogs, its DevTools (F12) —, so the pane draws no tab or address row of its own.
// The pane sends its box size; the server sets the window to it, so the picture stands 1:1 in the box. Two modes:
//  • apiBase set   → browser tab: own user browser per scope (ensure)
//  • browserId set → viewer (agent browser): the agent's browser, watch and intervene
// Two forms: `page` is the page's browser tab (edge-to-edge), `bar` the browser section of the right chat bar (an inset tray).
//
// In front of it sits a VERSION SWITCH: in the cbase Client with the bridge `window.cbaseClient.browser` the USER browser gets a
// real WebContentsView of the window (BrowserNative) instead of the stream — rendered locally, no round trip per frame. The
// AGENT browser (browserId) streams in every case: it belongs to the agent and runs in the container. An old client without
// the bridge falls back to the stream because it does not exist — a switch, not an error path.
//
// `chatId` and `onlyStream`: the right chat bar passes its chat along — `/browser/ensure?chat=<id>` (lib/chat-instance.ts
// `chatPath`, only on a project route) then returns the browser of THAT chat's INSTANCE: in a copy chat that of the copy
// (scope `proj:<id>@copy-<name>`, own profile), otherwise that of the project. `onlyStream` turns the switch off: the native
// browser is that of scope `proj:<id>` (the page's tab), never the copy.

export function BrowserPane(props: {
  apiBase?: string;
  chatId?: string | null;
  onlyStream?: boolean;
  browserId?: string;
  active?: boolean;
  variant?: "page" | "bar";
  /** For a test. */
  clock?: Clock;
}) {
  // The switch stands BEFORE the hooks of the streamed pane, in a thin component of its own: an `if` in the middle of
  // BrowserStream would break the hook order as soon as the bridge appears. And it decides only AFTER mount — the SSR build has
  // no `window`, and a first render that already assumes the bridge would be a hydration mismatch.
  //
  // Until the decision stands (`null`), NEITHER pane is mounted. The reason is React's order: child effects run before parent
  // effects — a pre-mounted BrowserStream would first call `/browser/ensure` (starts Chromium in the container) and then be
  // thrown out of the tree. An empty surface for one frame is cheaper than a browser nobody wanted.
  const [native, setNative] = useState<boolean | null>(null);
  useEffect(() => { setNative(nativeAvailable(window)); }, []);
  const scope = props.apiBase ? scopeFromApiBase(props.apiBase) : null;
  if (native === null) {
    return <div className="min-h-0 flex-1" />;
  }
  if (native && scope && !props.browserId && !props.onlyStream) {
    return <BrowserNative scope={scope} active={props.active} variant={props.variant} />;
  }
  return <BrowserStream {...props} />;
}

function BrowserStream({
  apiBase,
  chatId = null,
  browserId: fixedId,
  active = true,
  variant = "page",
  clock = realClock,
}: {
  apiBase?: string;
  chatId?: string | null;
  onlyStream?: boolean;
  browserId?: string;
  active?: boolean;
  variant?: "page" | "bar";
  clock?: Clock;
}) {
  const page = variant !== "bar";
  const t = useT();
  const [browserId, setBrowserId] = useState(fixedId || "");
  const [kind, setKind] = useState<"user" | "agent">(fixedId ? "agent" : "user");
  const [label, setLabel] = useState("");
  const [held, setHeld] = useState(false); // an agent's turn works in this browser right now (input stays allowed)
  const [display, setDisplay] = useState<Display | null>(null);
  const [shown, setShown] = useState(false); // the first picture is drawn
  const [error, setError] = useState("");
  const [starting, setStarting] = useState(false);
  const [gone, setGone] = useState(false);
  const [noDecoder, setNoDecoder] = useState(false);
  const [lost, setLost] = useState(false); // the line broke: the picture is old, a new connection is on its way
  const [round, setRound] = useState(0); // "Connect again" in a viewer
  const [beside, setBeside] = useState(NOTHING_BESIDE); // what is offered beside the picture, and whether a sign-in has locked it: then the server sends no picture and drops every input (lib/vault/field.ts)
  const loginKeys = useRef<LoginKeys>(null);
  const written = useRef(false); // something was typed since the person stepped to where they are
  const [cut, setCut] = useState<{ n?: number; max: number } | null>(null); // a paste of `n` characters was too long; without `n`: not whole
  useEffect(() => (cut ? clock.after(CUT_NOTE_MS, () => setCut(null)) : undefined), [cut, clock]);

  // The elements enter the state through callback refs: the surface is rendered only after the start/error branch — an effect with
  // [] would never find it.
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [canvasEl, setCanvasEl] = useState<HTMLCanvasElement | null>(null);
  const canvasCb = useCallback((el: HTMLCanvasElement | null) => { canvasRef.current = el; setCanvasEl(el); }, []);
  const [wrapEl, setWrapEl] = useState<HTMLDivElement | null>(null);
  const wrapCb = useCallback((el: HTMLDivElement | null) => setWrapEl(el), []);
  // The keyboard's target: an invisible textarea over the picture. Keys go to the stream only while IT has the focus; it is
  // editable, so an IME composes in it (compositionend → `text`) and the paste event carries the local clipboard.
  const keysRef = useRef<HTMLTextAreaElement>(null);
  const [box, setBox] = useState<{ w: number; h: number } | null>(null);
  const boxRef = useRef<{ w: number; h: number } | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const displayRef = useRef<Display | null>(null);
  const shownRef = useRef(false);
  const sizeSent = useRef(""); // the last `size` on THIS socket (a new socket sends again)
  const idRef = useRef(""); // browserId for callbacks without re-subscribing
  idRef.current = browserId;
  // Loop breaker: "gone" calls ensure() at most ONCE per incident — lib/browser-stream.
  const goneRef = useRef(GONE_STATE_START);

  // ── The pane's target ── If it changes (another chat, another scope), nothing of the old one belongs any more: session, display,
  // held state and picture drop, the stream ends with the session (its effect hangs on browserId), and a still-running ensure()
  // answer no longer applies (responseApplies).
  const target = ensureTarget(apiBase, chatId);
  const targetRef = useRef(target);
  targetRef.current = target;
  const targetPrior = useRef(target);
  useEffect(() => {
    if (targetPrior.current === target) return;
    targetPrior.current = target;
    goneRef.current = GONE_STATE_START;
    setBrowserId(fixedId || "");
    displayRef.current = null;
    setDisplay(null);
    shownRef.current = false;
    setShown(false);
    setHeld(false);
    setBeside(NOTHING_BESIDE);
    setError("");
    setGone(false);
    setLost(false);
    const c = canvasRef.current;
    c?.getContext("2d")?.clearRect(0, 0, c.width, c.height);
  }, [target, fixedId]);

  // ── Ensure the user browser (browser tab) ──
  const ensure = useCallback(async () => {
    if (!apiBase) return;
    const asked = ensureTarget(apiBase, chatId);
    setStarting(true);
    setError("");
    try {
      const r = await api<{ id?: string; error?: string }>(chatPath(apiBase, "/browser/ensure", chatId), { method: "POST" });
      if (!responseApplies(asked, targetRef.current)) return; // the pane meanwhile shows another target (chat switch)
      if (r.error || !r.id) setError(r.error || "Error");
      else {
        setGone(false);
        setBrowserId(r.id);
      }
    } catch (e) {
      if (responseApplies(asked, targetRef.current)) setError(String((e as Error).message || e));
    } finally {
      setStarting(false);
    }
  }, [apiBase, chatId]);

  useEffect(() => {
    if (!fixedId && active && !browserId && ensureAfterGone(goneRef.current)) void ensure();
  }, [fixedId, active, browserId, ensure]);

  // ── Sending ── One JSON object per text message; nothing goes while the socket is not open (input of that moment is lost, as a
  // click into a page that is still loading).
  const send = useCallback((o: Record<string, unknown>) => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return false;
    if (o.t === "text" || (o.t === "key" && (o.key === "Backspace" || o.key === "Delete"))) written.current = true;
    else if (o.t === "down" || (o.t === "key" && (o.key === "Tab" || o.key === "Enter"))) written.current = false;
    ws.send(JSON.stringify(o));
    return true;
  }, []);
  const sendSize = useCallback((b: { w: number; h: number } | null) => {
    if (!b || b.w < 1 || b.h < 1) return;
    const key = `${b.w}x${b.h}`;
    if (sizeSent.current === key) return;
    if (send({ t: "size", w: b.w, h: b.h })) sizeSent.current = key;
  }, [send]);

  // ── The stream: hello → kind, label, held, display; display → new window size; frames → decoder → canvas ──
  useEffect(() => {
    if (!browserId || !active) return;
    if (!displayDecodable()) { setNoDecoder(true); return; }
    let ended = false; // cleanup or "gone": no reconnect
    let failures = 0; // closes in a row that never opened
    let attempt = 0;
    let had = false; // this pane was connected once
    let silent = 0; // pings in a row without a word from the server
    let drop: () => void = () => {}; // give the current socket up without waiting for its close
    let retry: (() => void) | null = null;
    let sink: ReturnType<typeof displaySink<VideoFrame>> | null = null;

    const draw = (frame: VideoFrame) => {
      const c = canvasRef.current;
      if (c) {
        // The backing store is the video's pixel size (window × device scale); CSS shows it at the window size.
        if (c.width !== frame.displayWidth || c.height !== frame.displayHeight) {
          c.width = frame.displayWidth;
          c.height = frame.displayHeight;
        }
        c.getContext("2d")?.drawImage(frame, 0, 0);
        if (!shownRef.current) { shownRef.current = true; setShown(true); }
      }
      frame.close();
    };
    const applyDisplay = (d: Display | null) => {
      if (!d) return;
      const old = displayRef.current;
      if (old && old.w === d.w && old.h === d.h && old.scale === d.scale) return;
      displayRef.current = d;
      setDisplay(d);
    };

    const connect = () => {
      retry = null;
      const ws = new WebSocket(streamUrl(API_BASE, window.location.href, browserId, boxRef.current));
      ws.binaryType = "arraybuffer";
      wsRef.current = ws;
      let opened = false;
      silent = 0;
      sizeSent.current = "";
      sink = displaySink<VideoFrame>({
        Decoder: VideoDecoder,
        Chunk: EncodedVideoChunk,
        onImage: draw,
        onKeyNeeded: () => { send({ t: "keyframe" }); },
      });
      const mySink = sink;
      ws.onopen = () => {
        opened = true;
        had = true;
        failures = 0;
        attempt = 0;
        sendSize(boxRef.current);
      };
      ws.onmessage = (ev) => {
        silent = 0; // any word counts, the pong is the one that comes when nothing else does
        if (typeof ev.data !== "string") {
          const f = readFrame(ev.data as ArrayBuffer);
          if (!f) return;
          // A picture means the browser lives — only that ends a "gone" incident (not "hello").
          goneRef.current = countGone(goneRef.current, "frame");
          mySink.push(f);
          return;
        }
        const m = readEvent(ev.data);
        if (!m) return;
        const d = m.data;
        setBeside((b) => heard(b, m.event, d));
        if (m.event === "hello") {
          setKind(d.kind === "agent" ? "agent" : "user");
          setLabel(typeof d.label === "string" ? d.label : "");
          setHeld(d.held === true);
          setGone(false);
          setLost(false);
          applyDisplay(readDisplay(d.display));
        } else if (m.event === "display") {
          applyDisplay(readDisplay(d));
        } else if (m.event === "held") {
          setHeld(d.held === true);
        } else if (m.event === "textCut") {
          if (typeof d.max === "number") setCut({ max: d.max });
        } else if (m.event === "gone") {
          // The session ended. Close for good — in viewer mode browserId stays the same, no effect would clean up.
          ended = true;
          ws.close();
          mySink.close();
          // Count first, then clear the id: the ensure effect reads the state in the same render.
          goneRef.current = countGone(goneRef.current, "gone");
          setGone(true);
          setLost(false);
          setBrowserId(fixedId || "");
        }
      };
      ws.onclose = () => {
        mySink.close();
        if (wsRef.current === ws) wsRef.current = null;
        if (ended) return;
        if (!opened) failures++;
        const next = afterClose(failures, attempt++, had);
        if (next.action === "retry") { setLost(had); retry = clock.after(next.delay, connect); return; }
        // Never opened, several times: the browser is not there (the backend lost the session) — the "gone" path.
        ended = true;
        setLost(false);
        goneRef.current = countGone(goneRef.current, "gone");
        setGone(true);
        setBrowserId(fixedId || "");
      };
      // The close of a dead line comes when the handshake times out, a minute later or never: its handler runs now, and only once.
      drop = () => {
        const closed = ws.onclose as (() => void) | null;
        ws.onopen = ws.onmessage = ws.onclose = null;
        ws.close();
        closed?.();
      };
    };
    connect();
    const stopPing = clock.every(PING_MS, () => {
      if (!wsRef.current) return; // between two connections
      if (silent >= SILENT_PINGS_MAX) { drop(); return; }
      silent++;
      send({ t: "ping", c: Date.now() });
    });
    return () => {
      ended = true;
      stopPing();
      retry?.();
      sink?.close();
      const ws = wsRef.current;
      wsRef.current = null;
      ws?.close();
    };
  }, [browserId, active, fixedId, send, sendSize, clock, round]);

  // ── The box: measured on every change; `size` goes SIZE_DEBOUNCE_MS after the last one (the server resizes the window) ──
  useEffect(() => {
    if (!wrapEl) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const measure = () => {
      const b = { w: Math.floor(wrapEl.clientWidth), h: Math.floor(wrapEl.clientHeight) };
      const old = boxRef.current;
      if (old && old.w === b.w && old.h === b.h) return;
      boxRef.current = b;
      setBox(b);
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => { timer = null; sendSize(boxRef.current); }, SIZE_DEBOUNCE_MS);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(wrapEl);
    return () => {
      ro.disconnect();
      if (timer) clearTimeout(timer);
    };
  }, [wrapEl, sendSize]);

  // ── Input ── Coordinates are window CSS pixels through the canvas rectangle (lib/browser-display toWindow). A move goes once per
  // animation frame (the newest); a press, a release, a key flush a waiting move first, so the order on the wire is the order here.
  const moveRef = useRef<{ x: number; y: number } | null>(null);
  const rafRef = useRef(0);
  const flushMove = useCallback(() => {
    if (rafRef.current) { cancelAnimationFrame(rafRef.current); rafRef.current = 0; }
    const m = moveRef.current;
    moveRef.current = null;
    if (m) send({ t: "move", x: m.x, y: m.y });
  }, [send]);
  const at = useCallback((e: { clientX: number; clientY: number }) => {
    const c = canvasRef.current;
    const d = displayRef.current;
    if (!c || !d) return null;
    return toWindow(e, c.getBoundingClientRect(), d);
  }, []);
  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const p = at(e);
    if (!p) return;
    moveRef.current = p;
    if (!rafRef.current) rafRef.current = requestAnimationFrame(() => { rafRef.current = 0; flushMove(); });
  };
  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const p = at(e);
    if (!p || e.button < 0 || e.button > 2) return;
    // The press holds the pointer until release: the release then reaches the page even when the mouse leaves the picture
    // mid-drag — without it Chromium kept the button down. The keyboard target takes the focus (onMouseDown keeps it there).
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* the pointer is gone already */ }
    keysRef.current?.focus({ preventScroll: true });
    flushMove();
    send({ t: "down", x: p.x, y: p.y, b: e.button });
  };
  const onPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const p = at(e);
    if (!p || e.button < 0 || e.button > 2) return;
    flushMove();
    send({ t: "up", x: p.x, y: p.y, b: e.button });
  };
  useEffect(() => () => { if (rafRef.current) cancelAnimationFrame(rafRef.current); }, []);

  // The wheel: summed per animation frame, position the newest. A NATIVE listener — React registers `wheel` as passive, and without
  // preventDefault the page around would scroll along and macOS would swipe the cbase page back at the edge.
  useEffect(() => {
    if (!canvasEl) return;
    let sum: { x: number; y: number; dx: number; dy: number } | null = null;
    let raf = 0;
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const p = at(e);
      if (!p) return;
      const { dx, dy } = wheelPixels(e, displayRef.current?.h ?? 800);
      sum = { x: p.x, y: p.y, dx: (sum?.dx ?? 0) + dx, dy: (sum?.dy ?? 0) + dy };
      if (!raf) raf = requestAnimationFrame(() => {
        raf = 0;
        const s = sum;
        sum = null;
        if (s) { flushMove(); send({ t: "wheel", ...s }); }
      });
    };
    canvasEl.addEventListener("wheel", wheel, { passive: false });
    return () => {
      canvasEl.removeEventListener("wheel", wheel);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [canvasEl, at, flushMove, send]);

  // Keys (lib/browser-display keyMessage): printable → `text`, named keys and shortcuts → `key`; a composition and ⌘/Ctrl+V are left
  // to the textarea (compositionend and paste deliver them).
  const skipInput = useRef<string | null>(null);
  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    // A login offered at the field: Tab leads to it, Esc closes it. Without one both belong to the page. So does Tab once something was typed: whoever types a login by hand goes on to the next
    // field, and what they type there must not land on the button.
    const plain = !e.ctrlKey && !e.altKey && !e.metaKey && !e.nativeEvent.isComposing;
    if (plain && ((e.key === "Tab" && !e.shiftKey && !written.current && loginKeys.current?.enter()) || (e.key === "Escape" && loginKeys.current?.close()))) { e.preventDefault(); e.stopPropagation(); return; }
    const msg = keyMessage({
      key: e.key, code: e.code, ctrlKey: e.ctrlKey, altKey: e.altKey, shiftKey: e.shiftKey, metaKey: e.metaKey,
      isComposing: e.nativeEvent.isComposing || e.keyCode === 229, altGraph: e.getModifierState?.("AltGraph"),
    });
    if (!msg) return;
    e.preventDefault();
    e.stopPropagation();
    flushMove();
    send(msg);
  };
  const toKeys = () => keysRef.current?.focus({ preventScroll: true });
  const goOn = (back: boolean) => { toKeys(); if (!back) send({ t: "key", key: "Tab", code: "Tab", ctrl: false, alt: false, shift: false, meta: false }); };
  const onCompositionEnd = (e: React.CompositionEvent<HTMLTextAreaElement>) => {
    if (e.data) { send({ t: "text", text: e.data }); skipInput.current = e.data; }
    e.currentTarget.value = "";
  };
  // An input the keydown did not take (a keyboard that only reports "Unidentified"): its text. The commit of a composition that the
  // browser repeats as an input event right after compositionend is not sent twice.
  const onInput = (e: React.FormEvent<HTMLTextAreaElement>) => {
    const n = e.nativeEvent as InputEvent;
    if (!n.isComposing && n.inputType === "insertText" && n.data) {
      if (skipInput.current === n.data) skipInput.current = null;
      else send({ t: "text", text: n.data });
    }
    if (!n.isComposing) e.currentTarget.value = "";
  };
  const onPaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const text = e.clipboardData.getData("text");
    e.preventDefault();
    const msg = pasteMessage(text);
    if (msg) send(msg);
    setCut(text && !msg ? { n: text.length, max: TEXT_MAX } : null);
  };

  if (!fixedId && (error || gone) && !starting) {
    return (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 p-6">
        {error
          ? <div className="w-full max-w-[420px]"><Hint tone="warn">{error}</Hint></div>
          : <Placeholder title={t("Browser was closed.")} />}
        <button onClick={() => { goneRef.current = GONE_STATE_START; void ensure(); }} className={ghostSm}>
          {t("Start browser")}
        </button>
      </div>
    );
  }

  const size = display ? shownSize(display, box) : null;
  const badge = kind === "agent" && page;
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {/* A slim strip: whose browser this is (agent, on the page — in the bar the header says it) and whether an agent's turn works
          in it right now. Input stays allowed while it does. */}
      {(badge || held) && (
        <div className={`flex shrink-0 items-center gap-3 px-2 py-1 text-[11.5px] text-dim ${page ? "border-b border-edge" : ""}`}>
          {badge && (
            <span className="flex min-w-0 items-center gap-1.5">
              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent" />
              <span className="truncate">{t("Agent browser")}{label ? ` · ${label}` : ""}</span>
            </span>
          )}
          {held && (
            <span data-browser-held className="flex shrink-0 items-center gap-1.5 text-accent">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-accent" />
              {t("Agent has control")}
            </span>
          )}
        </div>
      )}
      {cut && (
        <div role="status" className="shrink-0 px-2 py-1">
          <Hint tone="warn">
            {cut.n
              ? t("Nothing was pasted: the text has {n} characters, at most {max} are possible.", { n: cut.n.toLocaleString(dateLocale()), max: cut.max.toLocaleString(dateLocale()) })
              : t("Only the first {max} characters were pasted: this place takes text only key by key.", { max: cut.max.toLocaleString(dateLocale()) })}
          </Hint>
        </div>
      )}
      {/* The picture: top left, at the window size — the server fits the window to this box. */}
      <div ref={wrapCb} className={`relative min-h-0 flex-1 overflow-hidden ${page ? "" : "mx-2 mb-2 rounded-xl bg-code"}`}>
        <canvas
          ref={canvasCb}
          data-browser-display
          className="block touch-none select-none"
          style={size ? { width: size.w, height: size.h } : { width: 0, height: 0 }}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onMouseDown={(e) => e.preventDefault()}
          onContextMenu={(e) => e.preventDefault()}
        />
        <textarea
          ref={keysRef}
          data-browser-keys
          aria-label={t("Browser input")}
          tabIndex={0}
          autoCapitalize="off"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          className="pointer-events-none absolute left-0 top-0 h-px w-px resize-none overflow-hidden border-0 p-0 opacity-0 outline-none"
          onKeyDown={onKeyDown}
          onCompositionEnd={onCompositionEnd}
          onInput={onInput}
          onPaste={onPaste}
        />
        {/* A new browser starts with nothing of the last one, an open sheet included. */}
        {browserId && !noDecoder && !gone && <BrowserLogins key={browserId} browserId={browserId} beside={beside} display={shown && !lost ? display : null} picture={size} box={box} keys={loginKeys} onBack={toKeys} onOn={goOn} />}
        {noDecoder ? (
          <div className="absolute inset-0 flex items-center justify-center p-6">
            <div className="w-full max-w-[420px]"><Hint tone="warn">{t("This browser cannot play the stream (WebCodecs is missing).")}</Hint></div>
          </div>
        ) : gone && fixedId ? (
          // A viewer has no browser to start: it says that the stream ended, and offers to look again.
          <div data-browser-ended className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-panel/80 p-6">
            <Placeholder title={t("The connection to the browser has ended.")} />
            <button onClick={() => { setGone(false); setRound((n) => n + 1); }} className={ghostSm}>{t("Connect again")}</button>
          </div>
        ) : lost ? (
          <div role="status" data-browser-lost className="pointer-events-none absolute inset-x-0 top-3 z-30 flex justify-center px-3">
            <span className="rounded-full bg-dark px-3 py-1.5 text-[12px] text-white">{t("Connection lost — connecting again …")}</span>
          </div>
        ) : !shown && !beside.locked && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-[13px] text-dim">
            {t("Browser starting …")}
          </div>
        )}
      </div>
    </div>
  );
}
