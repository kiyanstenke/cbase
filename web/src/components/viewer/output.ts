// Print and copy for the viewer (spec "Datei-Viewer" E13).
//
// Print: the drawn document (code coloured, formulas and diagrams included) goes into a hidden iframe together with the page's style
// sheets, light, without the viewer's controls; the browser's print dialog offers "Save as PDF" itself.
// Copy: the drawn document as HTML (pastes formatted into mail or a word processor) and the Markdown source as plain text (pastes as
// source into an editor or a chat).

/** The document without the viewer's own controls (copy buttons, heading links). */
function cleanCopy(article: HTMLElement): HTMLElement {
  const c = article.cloneNode(true) as HTMLElement;
  for (const el of c.querySelectorAll(".md-copy, .md-anchor")) el.remove();
  return c;
}

export function printDocument(article: HTMLElement, title: string): void {
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.setAttribute("data-over-modal", ""); // printed from a window over the page, too (lib/modal-room.ts)
  frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden";
  document.body.appendChild(frame);
  const doc = frame.contentDocument;
  const win = frame.contentWindow;
  if (!doc || !win) { frame.remove(); return; }
  const styles = [...document.querySelectorAll('link[rel="stylesheet"], style')].map((n) => n.outerHTML).join("\n");
  doc.open();
  doc.write(`<!DOCTYPE html><html data-theme="light" lang="${document.documentElement.lang}"><head><meta charset="utf-8"><title></title>${styles}</head><body class="cb-viewer-print"></body></html>`);
  doc.close();
  doc.title = title;
  const body = doc.body;
  const copy = cleanCopy(article);
  copy.style.maxWidth = "none";
  // Lazy images in a hidden 0×0 frame would never load: the printed copy loads all of them.
  for (const img of copy.querySelectorAll("img")) img.removeAttribute("loading");
  body.appendChild(doc.importNode(copy, true));
  const go = () => {
    win.focus();
    win.print();
    // The dialog blocks until it closes; afterwards the frame goes.
    window.setTimeout(() => frame.remove(), 1000);
  };
  // Images and style sheets must stand before the dialog draws the pages.
  const pending = [...doc.images].filter((i) => !i.complete).map((i) => new Promise((r) => { i.onload = i.onerror = r; }));
  void Promise.race([Promise.all(pending), new Promise((r) => window.setTimeout(r, 3000))]).then(() => window.setTimeout(go, 150));
}

export async function copyDocument(article: HTMLElement, source: string): Promise<boolean> {
  const html = cleanCopy(article).innerHTML;
  try {
    if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
      await navigator.clipboard.write([new ClipboardItem({
        "text/html": new Blob([html], { type: "text/html" }),
        "text/plain": new Blob([source], { type: "text/plain" }),
      })]);
      return true;
    }
    await navigator.clipboard.writeText(source);
    return true;
  } catch {
    return false;
  }
}
