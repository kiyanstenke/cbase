"use client";
// The file window's size (spec "Datei-Viewer" E4): drag the right or bottom edge or the corner — the window stays centred and grows on
// both sides — double-click an edge for the default size, or switch to full screen (the whole app window; Esc goes back first, a second
// Esc closes). The size is remembered per device (lib/viewer/prefs.ts) and clamped to the viewport on every resize of the browser.
// Light on purpose: no Markdown here, the window shell is part of the chat's bundle.
import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { clampWindow, defaultWindow, dragWindow, type WindowSize } from "@/lib/viewer/prefs";
import { useViewerPrefs } from "@/components/viewer/usePrefs";

const viewport = (): WindowSize => ({ w: window.innerWidth, h: window.innerHeight });

export function useViewerWindow(): {
  /** The sheet's inline size (none in full screen). */
  style: CSSProperties | undefined;
  full: boolean;
  setFull: (full: boolean) => void;
  /** The three drag handles (right edge, bottom edge, corner), to be placed inside the sheet. */
  handles: ReactNode;
  /** Whether a drag is running (the veil must not close on its pointer release). */
  dragging: () => boolean;
} {
  const [prefs, setPrefs] = useViewerPrefs();
  const [full, setFull] = useState(false);
  const [vp, setVp] = useState<WindowSize>(() => (typeof window === "undefined" ? { w: 1280, h: 800 } : viewport()));
  const [live, setLive] = useState<WindowSize | null>(null);
  const drag = useRef<{ start: WindowSize; x: number; y: number; edges: { x: boolean; y: boolean } } | null>(null);

  useEffect(() => {
    const on = () => setVp(viewport());
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, []);

  const size = live ?? clampWindow(prefs.window ?? defaultWindow(vp), vp);

  const begin = useCallback((edges: { x: boolean; y: boolean }) => (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { start: size, x: e.clientX, y: e.clientY, edges };
    document.body.style.userSelect = "none";
  }, [size]);
  const move = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    setLive(dragWindow(d.start, e.clientX - d.x, e.clientY - d.y, d.edges, viewport()));
  };
  const end = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    document.body.style.userSelect = "";
    try { e.currentTarget.releasePointerCapture(e.pointerId); } catch { /* already released */ }
    const next = dragWindow(d.start, e.clientX - d.x, e.clientY - d.y, d.edges, viewport());
    setLive(null);
    setPrefs({ window: next });
  };
  const reset = () => setPrefs({ window: null });

  const handle = (edges: { x: boolean; y: boolean }, className: string, label: string) => (
    <div
      aria-hidden
      data-viewer-resize={label}
      className={className}
      onPointerDown={begin(edges)}
      onPointerMove={move}
      onPointerUp={end}
      onPointerCancel={end}
      onDoubleClick={reset}
    />
  );
  const handles = full ? null : (
    <>
      {handle({ x: true, y: false }, "absolute -right-1.5 top-6 bottom-6 z-10 w-3 cursor-ew-resize", "x")}
      {handle({ x: false, y: true }, "absolute -bottom-1.5 left-6 right-6 z-10 h-3 cursor-ns-resize", "y")}
      {handle({ x: true, y: true }, "absolute -bottom-1.5 -right-1.5 z-20 h-6 w-6 cursor-nwse-resize", "xy")}
    </>
  );
  return {
    style: full ? undefined : { width: size.w, height: size.h },
    full,
    setFull,
    handles,
    dragging: () => drag.current !== null,
  };
}
