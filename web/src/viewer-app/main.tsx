// The file viewer inside the iOS app (spec "Datei-Viewer" step 3, E5): the web viewer's own reading view and format views
// (components/viewer/), bundled with everything they need into ONE file (web/tools/viewer-app.mjs → mobile/CbaseMobile/Viewer/
// viewer.html) that the app loads from its bundle into a WKWebView — no network, no sign-in in the web view. The app hands the file
// over (`window.cbaseViewer.show`); images and linked files the page asks for over `cbase-file:` (the app answers that scheme with
// its own signed-in client); everything else goes back as a message (`webkit.messageHandlers.cbase`): ready, the table of contents,
// a link to another file, a link outward.
import { createRoot } from "react-dom/client";
import { useEffect, useState } from "react";
import { Format, Live } from "@/components/viewer/lazy";
import { keepPlace, onPlace, type Place } from "@/components/viewer/live/places";
import { viewKind, type ViewKind } from "@/lib/viewer/kind";
import { applyMode } from "@/lib/theme";

type Shown = { path: string; name: string; text: string; kind?: ViewKind; rendered?: boolean; font: number; anchor?: string | null; editable?: boolean; place?: Place | null };
type Message =
  | { type: "ready" }
  | { type: "outline"; entries: Array<{ id: string; level: number; text: string }> }
  | { type: "link"; path: string }
  | { type: "external"; href: string }
  | { type: "change"; text: string }
  | { type: "place"; path: string; pos: number; past: number }
  | { type: "scroll"; top: number };

const post = (m: Message) => {
  const w = window as unknown as { webkit?: { messageHandlers?: { cbase?: { postMessage: (m: unknown) => void } } } };
  w.webkit?.messageHandlers?.cbase?.postMessage(m);
};

/** The address the app answers for a file next to the shown one. */
export const fileAddress = (path: string) => `cbase-file://f/?path=${encodeURIComponent(path)}`;

let show: (s: Shown) => void = () => {};
let setFont: (n: number) => void = () => {};
/** The live surface's own jump (set while it stands): it moves the caret along and goes through the app (`scrollHost`). */
let scrollToHeading: ((id: string) => void) | null = null;
/** A link outward goes to the app (Safari): the web view opens no windows. Stable, so the editor's drawing is not made anew. */
const external = (href: string) => post({ type: "external", href });

function App() {
  const [shown, setShown] = useState<Shown | null>(null);
  const [font, setFontState] = useState(15);
  useEffect(() => {
    show = (s) => { setFontState(s.font); setShown(s); };
    setFont = setFontState;
    post({ type: "ready" });
  }, []);
  if (!shown) return null;
  const kind = shown.kind ?? viewKind(shown.path);
  return (
    <div className="h-dvh">
      {kind === "markdown" ? (
        // One surface, drawn and edited in place (ops spec 2026-12-21 "Live-Editor"); an own file reports every edit to the app,
        // which keeps the draft and saves it.
        <Live
          key={shown.path}
          scrollKey={shown.path}
          // WebKit's native scroll layer keeps its offset over a write from the page: the app moves it.
          scrollHost={(top) => post({ type: "scroll", top })}
          text={shown.text}
          onChange={shown.editable ? (text) => post({ type: "change", text }) : undefined}
          path={shown.path}
          imageUrl={fileAddress}
          onFile={(p) => post({ type: "link", path: p })}
          onOutline={(entries) => post({ type: "outline", entries: entries.map((h) => ({ id: h.id, level: h.level, text: h.text })) })}
          control={(api) => { scrollToHeading = api.scrollTo; }}
          onExternal={external}
          openOnTap
          anchor={shown.anchor ?? null}
          bare
          font={font}
        />
      ) : (
        <Format kind={kind} path={shown.path} name={shown.name} text={shown.text} url={fileAddress(shown.path)} rendered={shown.rendered ?? true} />
      )}
    </div>
  );
}

// Outward links leave through the app (Safari); the page itself never navigates away.
document.addEventListener("click", (e) => {
  const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
  if (!a || a.hasAttribute("data-md-href") || a.getAttribute("href")?.startsWith("#")) return;
  if (/^(https?|mailto):/i.test(a.href)) { e.preventDefault(); post({ type: "external", href: a.href }); }
}, true);

(window as unknown as { cbaseViewer: unknown }).cbaseViewer = {
  show: (s: Shown & { dark?: boolean; lang?: "de" | "en"; accent?: string }) => {
    applyMode(s.dark ? "dark" : "light");
    // The language as the web app keeps it (lib/i18n.ts reads it when the views mount) — not `setLang`, which would also tell a backend.
    if (s.lang) { try { localStorage.setItem("cbase-lang", s.lang); } catch { /* none */ } document.documentElement.lang = s.lang; }
    if (s.accent) document.documentElement.style.setProperty("--color-accent", s.accent);
    // The app's web view is made anew per file: the place it kept comes back in before the surface mounts.
    if (s.place) keepPlace(s.path, s.place, false);
    scrollToHeading = null; // the surface that comes sets it again
    show(s);
  },
  setFont: (n: number) => setFont(n),
  setTheme: (dark: boolean) => { applyMode(dark ? "dark" : "light"); },
  scrollTo: (id: string) => {
    if (scrollToHeading) { scrollToHeading(id); return; }
    document.getElementById(id)?.scrollIntoView({ block: "start" });
  },
};

// Every reading place goes to the app, which keeps it per file across views.
onPlace((path, p) => post({ type: "place", path, pos: p.pos, past: p.past }));

createRoot(document.getElementById("root") as HTMLElement).render(<App />);
