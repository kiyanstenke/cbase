// The file viewer's HTML cleaning: what lib/viewer/markdown.ts made from a file (raw HTML inside it included) goes through DOMPurify
// before it reaches the DOM. A file comes from an agent, a repository or a stranger — its HTML is foreign text.
//
// Kept: the HTML a README uses (`<details>`/`<summary>`, `<kbd>`, `<sup>`, `<br>`, `<img width>`, `<p align>`, tables), the classes and
// `data-*` of the renderer (placeholders for code, math, diagrams; `data-line`; the heading marker).
// Dropped: scripts and `on*` handlers (DOMPurify itself), `javascript:` and other foreign schemes, `style` (attribute and element — a
// file must not lay itself over the app's controls), forms and their fields, frames, `object`/`embed`, `<link>`/`<meta>`/`<base>`, media
// (step 2 brings a player), `srcset` (it would bypass the image resolution).
// Rewritten:
//   - every `<img>` (Markdown image or raw HTML) gets its `src` from `resolve.image` — a path of the file becomes the download address of
//     the file next to it; null removes the image and leaves its alt text; images load lazily and without a referrer;
//   - every link: `resolve.link` classifies it; outward links open in a new window without opener and referrer, a link inside the file
//     set keeps its original target in `data-md-href` for the viewer's click handling; null removes the target (text only);
//   - `<input>` survives only as a disabled checkbox (task lists).
// Classes: only the renderer's own (`md-*`, the alerts', the footnotes') — the app's utility classes (`fixed inset-0 z-[999]`) would let
// a file lay a fake panel over the app. Raw HTML cannot forge the renderer's `data-*` marks either (lib/viewer/markdown.ts renames
// them in raw HTML; a link's or image's own marks are set here, never taken over).
// Pure apart from the DOMPurify instance the caller passes (the browser's, or one over jsdom in the tests).
import type { DOMPurify } from "dompurify";

export type ViewerLink = { href: string; external: boolean };
export type ViewerResolve = {
  /** The address an image is loaded from, or null (not loaded, the alt text stays). */
  image: (src: string) => string | null;
  /** A link's target, or null (text only). */
  link: (href: string) => ViewerLink | null;
};

const FORBID_TAGS = ["style", "form", "button", "textarea", "select", "option", "iframe", "frame", "frameset", "object", "embed", "link", "meta", "base", "video", "audio", "source", "track", "picture", "template", "dialog"];
/** The classes a document may carry: the renderer's. Everything else is dropped. */
export const OWN_CLASS = /^(?:md-[a-z0-9-]+|markdown-alert(?:-[a-z]+)?|footnotes?(?:-[a-z]+)?|footnote-(?:ref|item|backref)|task-list-item)$/;

const FORBID_ATTR = ["style", "srcset", "formaction", "action", "autofocus", "contenteditable", "tabindex", "accesskey"];

export function sanitizeHtml(purify: DOMPurify, html: string, resolve: ViewerResolve): string {
  purify.addHook("afterSanitizeAttributes", (node) => {
    const el = node as Element;
    const tag = el.nodeName;
    const cls = el.getAttribute("class");
    if (cls !== null) {
      const kept = cls.split(/\s+/).filter((c) => OWN_CLASS.test(c));
      if (kept.length) el.setAttribute("class", kept.join(" ")); else el.removeAttribute("class");
    }
    if (tag === "IMG" || tag === "A") for (const a of ["data-md-src", "data-md-image", "data-md-href"]) el.removeAttribute(a);
    if (tag === "IMG") {
      const src = el.getAttribute("src") ?? "";
      const url = src ? resolve.image(src) : null;
      if (!url) {
        const alt = el.getAttribute("alt") ?? "";
        const text = el.ownerDocument.createElement("span");
        text.className = "md-image-missing";
        text.textContent = alt;
        el.replaceWith(text);
        return;
      }
      el.setAttribute("src", url);
      el.setAttribute("data-md-src", src);
      el.setAttribute("data-md-image", "");
      el.setAttribute("loading", "lazy");
      el.setAttribute("referrerpolicy", "no-referrer");
      return;
    }
    if (tag === "A") {
      const href = el.getAttribute("href");
      if (href === null) return;
      const v = resolve.link(href);
      if (!v) { el.removeAttribute("href"); el.removeAttribute("target"); return; }
      el.setAttribute("href", v.href);
      if (v.external) {
        el.setAttribute("target", "_blank");
        el.setAttribute("rel", "noopener noreferrer");
      } else {
        el.removeAttribute("target");
        el.setAttribute("data-md-href", href);
      }
      return;
    }
    if (tag === "INPUT") {
      if ((el.getAttribute("type") ?? "").toLowerCase() !== "checkbox") { el.remove(); return; }
      for (const a of Array.from(el.attributes)) if (!["type", "checked", "class"].includes(a.name)) el.removeAttribute(a.name);
      el.setAttribute("disabled", "");
    }
  });
  try {
    return purify.sanitize(html, {
      USE_PROFILES: { html: true },
      FORBID_TAGS,
      FORBID_ATTR,
      ADD_ATTR: ["target"],
      ALLOW_DATA_ATTR: true,
      ALLOW_UNKNOWN_PROTOCOLS: false,
      RETURN_TRUSTED_TYPE: false,
    }) as string;
  } finally {
    purify.removeHook("afterSanitizeAttributes");
  }
}
