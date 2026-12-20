"use client";
// An HTML file in the viewer (spec "Datei-Viewer" E3): rendered in a sandbox WITHOUT scripts — `sandbox=""` takes scripts, forms,
// popups, plugins and the page's own origin away (it can read nothing of cbase, not even its cookies), and a Content-Security-Policy in
// the document allows only images, styles and fonts (no fetch, no frames, no beacon). Links do not lead out of the frame (no
// `allow-top-navigation`, no popups). Relative images of the file do not resolve (the frame has no address of its own); images from the
// web load, without a referrer.
import { useMemo } from "react";
import { useT } from "@/lib/i18n";

export const HTML_CSP = "default-src 'none'; img-src data: blob: https: http:; style-src 'unsafe-inline' https:; font-src data: https:; media-src data: https:";

/** The document for the frame: the policy and a no-referrer rule as the first head elements (before anything of the file). */
export function framedHtml(html: string): string {
  const head = `<meta http-equiv="Content-Security-Policy" content="${HTML_CSP}"><meta name="referrer" content="no-referrer">`;
  return `<!DOCTYPE html><html><head>${head}</head><body>${html}</body></html>`;
}

export function HtmlView({ text, name }: { text: string; name: string }) {
  const t = useT();
  const doc = useMemo(() => framedHtml(text), [text]);
  return (
    <div className="flex h-full min-h-0 flex-col" data-viewer-html>
      <p className="shrink-0 border-b border-edge px-3 py-1.5 text-[11.5px] text-dim">{t("Shown without scripts.")}</p>
      <iframe
        title={name}
        sandbox=""
        referrerPolicy="no-referrer"
        srcDoc={doc}
        className="min-h-0 w-full flex-1 bg-white"
      />
    </div>
  );
}
