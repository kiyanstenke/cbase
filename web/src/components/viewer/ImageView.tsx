"use client";
// An image in the viewer (spec "Datei-Viewer" E3): raster images and SVG (always through <img>: an SVG drawn as an image runs no script and
// loads nothing), fitted to the surface at first. Zoom with the buttons, ⌘/Ctrl + wheel or a trackpad pinch (at the pointer), drag to
// move, double-click switches between fitted and 100 %. A checkerboard shows transparency.
import { useCallback, useEffect, useRef, useState, type PointerEvent as RPointerEvent } from "react";
import { useT } from "@/lib/i18n";

const MIN = 0.05, MAX = 32;
const clamp = (z: number) => Math.min(MAX, Math.max(MIN, z));

export function ImageView({ src, name }: { src: string; name: string }) {
  const t = useT();
  const box = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [failed, setFailed] = useState(false);
  // null = fitted (follows the surface's size); otherwise the scale and the image's offset from the surface's centre.
  const [view, setView] = useState<{ z: number; x: number; y: number } | null>(null);
  const [fit, setFit] = useState(1);
  const drag = useRef<{ id: number; x: number; y: number; ox: number; oy: number } | null>(null);

  useEffect(() => { setView(null); setSize(null); setFailed(false); }, [src]);
  useEffect(() => {
    const el = box.current;
    if (!el || !size) return;
    const measure = () => setFit(Math.min(1, (el.clientWidth - 32) / size.w, (el.clientHeight - 32) / size.h));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [size]);

  const z = view?.z ?? fit;
  const zoomAt = useCallback((next: number, cx?: number, cy?: number) => {
    const el = box.current;
    setView((v) => {
      const cur = v ?? { z: fit, x: 0, y: 0 };
      const nz = clamp(next);
      if (!el || cx === undefined || cy === undefined) return { z: nz, x: cur.x * (nz / cur.z), y: cur.y * (nz / cur.z) };
      const r = el.getBoundingClientRect();
      // Keep the point under the pointer where it is.
      const px = cx - r.left - r.width / 2, py = cy - r.top - r.height / 2;
      const k = nz / cur.z;
      return { z: nz, x: px - (px - cur.x) * k, y: py - (py - cur.y) * k };
    });
  }, [fit]);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) {
        if (!view) return; // fitted: nothing to move
        e.preventDefault();
        setView((v) => (v ? { ...v, x: v.x - e.deltaX, y: v.y - e.deltaY } : v));
        return;
      }
      e.preventDefault();
      zoomAt(z * Math.exp(-e.deltaY * 0.01), e.clientX, e.clientY);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [z, view, zoomAt]);

  const down = (e: RPointerEvent) => {
    if (e.button !== 0 || !view) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, ox: view.x, oy: view.y };
  };
  const move = (e: RPointerEvent) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    setView((v) => (v ? { ...v, x: d.ox + e.clientX - d.x, y: d.oy + e.clientY - d.y } : v));
  };
  const up = () => { drag.current = null; };

  const btn = "grid h-7 min-w-7 place-items-center rounded-md px-1.5 text-[12px] text-dim hover:bg-hover hover:text-fg";
  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col" data-viewer-image>
      <div className="flex shrink-0 items-center gap-1 border-b border-edge px-3 py-1.5">
        <button type="button" className={btn} onClick={() => zoomAt(z / 1.25)} aria-label={t("Zoom out")} title={t("Zoom out")}>−</button>
        <span className="w-12 text-center text-[11.5px] tabular-nums text-dim" data-viewer-zoom>{Math.round(z * 100)} %</span>
        <button type="button" className={btn} onClick={() => zoomAt(z * 1.25)} aria-label={t("Zoom in")} title={t("Zoom in")}>+</button>
        <button type="button" className={btn} onClick={() => setView(null)} aria-pressed={!view}>{t("Fit")}</button>
        <button type="button" className={btn} onClick={() => setView({ z: 1, x: 0, y: 0 })}>100 %</button>
        {size && <span className="ml-auto text-[11px] tabular-nums text-dim">{size.w} × {size.h}</span>}
      </div>
      <div
        ref={box}
        className={`cb-viewer-checker relative min-h-0 flex-1 touch-none overflow-hidden ${view ? "cursor-grab active:cursor-grabbing" : ""}`}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onDoubleClick={(e) => (view ? setView(null) : zoomAt(1, e.clientX, e.clientY))}
      >
        {failed ? (
          <div className="grid h-full place-items-center text-[12.5px] text-dim">{t("The image could not be loaded.")}</div>
        ) : (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={src}
            alt={name}
            draggable={false}
            referrerPolicy="no-referrer"
            onLoad={(e) => { const i = e.currentTarget; setSize({ w: i.naturalWidth || 300, h: i.naturalHeight || 150 }); }}
            onError={() => setFailed(true)}
            className="absolute left-1/2 top-1/2 max-w-none select-none"
            style={size ? {
              width: size.w, height: size.h,
              transform: `translate(calc(-50% + ${view?.x ?? 0}px), calc(-50% + ${view?.y ?? 0}px)) scale(${z})`,
              imageRendering: z > 2 ? "pixelated" : undefined,
            } : { opacity: 0 }}
          />
        )}
      </div>
    </div>
  );
}
