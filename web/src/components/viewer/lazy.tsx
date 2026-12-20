"use client";
// The ONE way into the file viewer (the reading view and the other formats): loaded on demand, so the page (and the chat) carry nothing of markdown-it, Shiki,
// KaTeX or Mermaid until a file is opened. Never import components/viewer/ReaderPane.tsx statically (guard:
// web/test/viewer.test.mjs).
import { lazy, Suspense } from "react";
import { useT } from "@/lib/i18n";
import type { ReaderProps } from "@/components/viewer/ReaderPane";
import type { FormatProps } from "@/components/viewer/FormatView";

const Pane = lazy(() => import("./ReaderPane"));
const Formats = lazy(() => import("./FormatView"));

export function Reader(props: ReaderProps) {
  const t = useT();
  return (
    <Suspense fallback={<div className="grid h-full place-items-center text-[12px] text-dim">{t("Loading…")}</div>}>
      <Pane {...props} />
    </Suspense>
  );
}
/** Every other format (code, tables, trees, HTML, images, audio, video), the same way: loaded when a file opens. */
export function Format(props: FormatProps) {
  const t = useT();
  return (
    <Suspense fallback={<div className="grid h-full place-items-center text-[12px] text-dim">{t("Loading…")}</div>}>
      <Formats {...props} />
    </Suspense>
  );
}
export type { ReaderProps, FormatProps };
