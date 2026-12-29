"use client";

// The two signs that something works.
//
// `WorkLamp`, in the lists (sidebar, rail, tabs) and for the runs of all chats (pills/ActiveRunsPill.tsx): a lamp that blinks once a second while a chat works,
// burns steadily when there is a new reply (in amber: something waits for the person), and is out otherwise. It takes the colour of its place.
//
// `WorkMark`, in the chat itself (chat/RunDisplay.tsx) and while something loads: the mark of cbase, an arc and its block. While the chat works it is drawn picture by picture and
// turns into one shape in space after the other and back (lib/work-figure.ts); at rest it is a drawing. The figure is that of tools/icon/lens.png on its grid of 512.
//
// Reduced motion and a window at rest (lib/at-rest.ts) stop both. The iOS app draws the same (Kit/WorkMark.swift), bound by web/test/work-mark.test.mjs.
import { useEffect, useRef, useState } from "react";
import { everyPicture } from "@/lib/at-rest";
import { BAND, CUT, FACE, SPARK, workScene } from "@/lib/work-figure";

export function WorkLamp({ size = 8, state }: { size?: number; state: "works" | "lit" | "out" }) {
  return <span aria-hidden data-work-lamp={state} className="cb-lamp" style={{ width: size, height: size }} />;
}

type Rgb = [number, number, number];
let sample: CanvasRenderingContext2D | null = null;
/** What a colour of the style is on the screen; it may be a mixture in another colour space. */
function rgb(css: string): Rgb {
  sample ??= Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true });
  if (!sample) return [128, 128, 128];
  sample.clearRect(0, 0, 1, 1);
  sample.fillStyle = css;
  sample.fillRect(0, 0, 1, 1);
  const [r, g, b] = sample.getImageData(0, 0, 1, 1).data;
  return [r, g, b];
}
const mixed = (a: Rgb, b: Rgb, share: number): Rgb => [0, 1, 2].map((i) => a[i] + (b[i] - a[i]) * share) as Rgb;
const text = (c: Rgb) => `rgb(${c.map(Math.round).join(" ")})`;
const WHITE: Rgb = [255, 255, 255], BLACK: Rgb = [0, 0, 0];

/** `ink`: the band, `back`: the ground it fades into, `accent`: the block. The canvas is twice as large as the box. */
export function drawScene(g: CanvasRenderingContext2D, rows: number[], box: number, scale: number, { ink, back, accent }: { ink: Rgb; back: Rgb; accent: Rgb }) {
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(0, 0, g.canvas.width, g.canvas.height);
  g.setTransform(scale, 0, 0, scale, (box * scale) / 2, (box * scale) / 2);
  g.lineJoin = "round";
  for (let i = 0; i < rows.length;) {
    const kind = rows[i], v = i + 1;
    g.beginPath();
    if (kind === CUT) {
      const n = rows[v + 1];
      for (let k = 0; k < n; k++) g.lineTo(rows[v + 2 + 2 * k], rows[v + 3 + 2 * k]);
      g.globalCompositeOperation = "destination-out"; g.lineCap = "butt"; g.lineWidth = rows[v]; g.stroke(); g.globalCompositeOperation = "source-over";
      i = v + 2 + 2 * n;
    } else if (kind === BAND) {
      g.moveTo(rows[v], rows[v + 1]); g.lineTo(rows[v + 2], rows[v + 3]);
      g.lineCap = rows[v + 5] ? "round" : "butt"; g.lineWidth = rows[v + 4]; g.strokeStyle = text(mixed(mixed(ink, accent, rows[v + 7]), back, rows[v + 6])); g.stroke();
      i = v + 8;
    } else if (kind === SPARK) {
      g.arc(rows[v], rows[v + 1], rows[v + 2], 0, Math.PI * 2); g.globalAlpha = rows[v + 3]; g.fillStyle = text(accent); g.fill(); g.globalAlpha = 1;
      i = v + 4;
    } else if (kind === FACE) {
      for (let k = 0; k < 4; k++) g.lineTo(rows[v + 2 * k], rows[v + 1 + 2 * k]);
      g.closePath(); g.fillStyle = text(mixed(accent, rows[v + 8] ? WHITE : BLACK, rows[v + 9])); g.fill();
      i = v + 10;
    } else return;
  }
}

/** From this size on the sign has all its windings and sparks. */
const FINE_FROM = 40;

function MovingMark({ size }: { size: number | string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [drawn, setDrawn] = useState(false); // until the first picture (the page before its script) the drawing stands there
  useEffect(() => {
    const c = ref.current, g = c?.getContext("2d");
    if (!c || !g) return;
    const box = c.offsetWidth / 2, scale = Math.max(2, window.devicePixelRatio || 1);
    c.width = c.height = Math.ceil(box * 2 * scale);
    const look = () => { const s = getComputedStyle(c); return { accent: rgb(s.color), ink: rgb(s.outlineColor), back: rgb(s.borderTopColor) }; };
    let colors = look(), pictures = 0;
    setDrawn(true);
    const draw = (seconds: number) => {
      if (pictures++ % 30 === 0 || document.documentElement.hasAttribute("data-at-rest")) colors = look(); // the theme or the accent may have changed
      drawScene(g, workScene(seconds, box, box >= FINE_FROM), box, scale, colors);
    };
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) { draw(0); return; }
    return everyPicture(draw);
  }, [size]);
  // The colours of the band and its ground ride on two properties that draw nothing here.
  return (
    <span aria-hidden data-work-mark="moves" className="cb-work relative inline-block" style={{ width: size, height: size }}>
      {!drawn && <StillMark size="100%" />}
      <canvas ref={ref} className="pointer-events-none absolute" style={{ left: "-50%", top: "-50%", width: "200%", height: "200%", maxWidth: "none", outline: "0 none var(--color-fg)", borderTop: "0 none var(--color-bg)" }} />
    </span>
  );
}

export function WorkMark({ size = 13, moves = false }: { size?: number | string; moves?: boolean }) {
  return moves ? <MovingMark size={size} /> : <StillMark size={size} />;
}

function StillMark({ size }: { size: number | string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 512 512" fill="none" aria-hidden data-work-mark="still" className="cb-work">
      <path d="M442 115C428 99 411 86 393 75C374 65 354 57 334 52C313 47 291 46 270 48C249 50 228 55 208 63C189 71 170 82 154 96C138 109 123 126 112 144C100 161 92 181 86 202C81 222 78 244 79 265C80 286 84 307 92 327C99 347 109 366 122 383C135 400 151 415 168 427C186 439 205 449 225 455C245 462 267 465 288 465C309 465 330 465 351 465C372 465 394 465 415 465C436 465 457 465 478 465" stroke="var(--color-fg)" strokeWidth="93" />
      <rect x="395" y="268" width="83" height="84" rx="12" fill="currentColor" />
    </svg>
  );
}
