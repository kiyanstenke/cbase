// The page of a public file link (`/s/<token>`, server/gateway/public-links.js): the web viewer's reading view and format views, bundled
// into ONE file (web/tools/viewer-app.mjs --share writes share.html into the web build) that the gateway serves to anyone with the link — no app, no
// sign-in, no request to anything but this link's two addresses. Read only: links to other files of the chat lead nowhere (the
// gateway would not serve them); images the document shows come from the link's own file address.
//
// A protected link without its password gets this same page with nothing but `{ error: "password" }` in it: the form below. After the
// right password the page is loaded again, now with the file.
//
// While the page is open it asks for news of the file: when the tab comes back into view and every ASK_MS while it is visible. What
// the answer means is ./news.ts, how the reading position survives a redraw ./keep-place.ts. A failed question keeps what is shown.
import { createRoot } from "react-dom/client";
import { useEffect, useState } from "react";
import { Format, Reader } from "@/components/viewer/lazy";
import { textKind, viewKind } from "@/lib/viewer/kind";
import { resolveReference } from "@/lib/md-preview";
import { applyMode, getStoredMode } from "@/lib/theme";
import { useT } from "@/lib/i18n";
import { newsAsker, type Shared } from "./news";
import { placeKeeper } from "./keep-place";
import { unlock } from "./unlock";

const token = (/^\/s\/([A-Za-z0-9_-]+)\/?$/.exec(location.pathname) ?? [])[1] ?? "";
const base = `/gw/public/${token}`;
const ASK_MS = 30_000;

// The gateway puts the file's data into the page (server/gateway/public-links.js `pageData`). `key`: the page of a protected link runs in
// an opaque origin, where no cookie goes with its requests — this stands in for it, in the addresses of this link.
type Embedded = Partial<Shared> & { error?: string; key?: string };
const embedded: Embedded = (() => {
  try { return JSON.parse(document.getElementById("cbase-share")?.textContent ?? "null") ?? { error: "gone" }; } catch { return { error: "gone" }; }
})();
const key = embedded.key ? `&k=${encodeURIComponent(embedded.key)}` : "";
/** The address of the shared file, or of an image it shows; `version` makes it a new one when the file changed. */
export const fileAddress = (path: string, version = "") => `${base}/file?path=${encodeURIComponent(path)}${key}&v=${version}`;

// The language and the theme as the signed-in app on this device keeps them — read only: a public page never changes them.
try {
  const l = localStorage.getItem("cbase-lang");
  document.documentElement.lang = l === "de" || l === "en" ? l : /^de\b/i.test(navigator.language || "") ? "de" : "en";
} catch { document.documentElement.lang = /^de\b/i.test(navigator.language || "") ? "de" : "en"; }
// The page runs in an opaque origin (the gateway's CSP `sandbox`): storage throws there — then the system's theme.
try { applyMode(getStoredMode()); } catch { applyMode("system"); }

/** A protected link: the password, nothing about the file. The hidden name keeps a saved password apart from other links' and from the
 *  sign-in's on the same address. */
function Unlock() {
  const t = useT();
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy || !password) return;
    setBusy(true); setError("");
    try {
      const answer = await unlock(async () => {
        const r = await fetch(`${base}/unlock`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password }) });
        return { status: r.status, retryAfter: (await r.json().catch(() => null))?.retryAfter };
      }, (seconds) => new Promise((done) => window.setTimeout(done, seconds * 1000)));
      if (answer === "open") { location.reload(); return; }
      setError(answer === "wrong" ? t("Wrong password.")
        : answer === "failed" ? t("That did not work. Try again.")
        : answer.waitSeconds < 60 ? t("Try again in a moment.")
        : t("Too many attempts. Try again in {n} min.", { n: Math.ceil(answer.waitSeconds / 60) }));
    } catch { setError(t("That did not work. Try again.")); }
    setBusy(false);
  };
  return (
    <main className="cb-kit grid h-dvh place-items-center bg-bg p-6 text-fg">
      <form onSubmit={(e) => void submit(e)} className="w-full max-w-xs space-y-3" data-share-unlock>
        <input type="text" name="username" autoComplete="username" value={`link-${token.slice(0, 8)}`} readOnly hidden />
        <label className="block text-[13px] text-dim">
          {t("This link needs a password.")}
          <input type="password" name="password" autoComplete="current-password" autoFocus required value={password} onChange={(e) => setPassword(e.target.value)}
            aria-label={t("Password")} aria-invalid={Boolean(error)}
            className="mt-2 w-full rounded-full border border-edge bg-panel px-4 py-2.5 text-[16px] text-fg outline-none focus:border-accent" />
        </label>
        <button type="submit" disabled={busy || !password} className="w-full rounded-full bg-accent px-4 py-2.5 text-[14px] font-medium text-white transition-opacity disabled:opacity-50">{t("Open")}</button>
        <p className="min-h-5 text-center text-[12.5px] text-danger" role="alert">{error}</p>
      </form>
    </main>
  );
}

const inUse = () => [...document.querySelectorAll<HTMLMediaElement>("video, audio")].some((m) => m.currentTime > 0 && !m.ended);

function App() {
  const t = useT();
  const [shared, setShared] = useState<Shared | null>(embedded.error ? null : (embedded as Shared));
  const [unavailable, setUnavailable] = useState(Boolean(embedded.error) && embedded.error !== "gone");
  const [rendered, setRendered] = useState(true);
  const [place] = useState(placeKeeper);

  useEffect(() => {
    const ask = newsAsker({
      shown: embedded.error ? null : (embedded as Shared),
      visible: () => document.visibilityState === "visible",
      playing: inUse,
      ask: async (version) => {
        const r = await fetch(`${base}?have=${encodeURIComponent(version)}${key}`, { cache: "no-store", credentials: "omit" });
        return { status: r.status, body: await r.json().catch(() => null) };
      },
      onStep: (news) => {
        if (news.step === "password") { location.reload(); return; } // comes back as the password form
        place.note();
        setShared(news.step === "draw" ? news.shared : null);
        setUnavailable(false);
      },
    });
    const now = () => void ask();
    const timer = window.setInterval(now, ASK_MS);
    document.addEventListener("visibilitychange", now);
    window.addEventListener("focus", now);
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", now); window.removeEventListener("focus", now); };
  }, [place]);
  const name = shared?.name;
  useEffect(() => { document.title = name ? `${name} · cbase` : "cbase"; }, [name]);

  if (!shared) {
    return (
      <main className="grid h-dvh place-items-center p-6 text-center text-[14px] text-dim" role="alert">
        {unavailable ? t("The file is unavailable right now.") : t("This link does not exist or has expired.")}
      </main>
    );
  }
  const address = (path: string) => fileAddress(path, shared.version);
  const kind = viewKind(shared.path, shared.text === null ? "" : "text/plain"); // the gateway decided over the content
  const media = !textKind(kind);
  const at = resolveReference("", location.hash); // a `#…` that is no valid one (`#50%`) names no place, it does not break the page
  const until = shared.expiresAt ? new Date(shared.expiresAt).toLocaleDateString(document.documentElement.lang, { day: "numeric", month: "long", year: "numeric" }) : null;
  return (
    <div className="flex h-dvh flex-col bg-panel text-fg">
      <header className="flex shrink-0 items-center gap-3 border-b border-edge px-4 py-2">
        <span className="min-w-0 flex-1 truncate text-[13.5px] font-medium" title={shared.path}>{shared.name}</span>
        {until && <span className="shrink-0 text-[11.5px] text-dim">{t("Shared until {date}", { date: until })}</span>}
        <a href={`${address(shared.path)}&download=1`} download={shared.name} className="shrink-0 text-[12px] font-medium text-accent hover:underline">{t("Download")}</a>
      </header>
      {shared.truncated && (
        <p className="shrink-0 border-b border-edge px-4 py-2 text-[11.5px] text-warn">{t("Preview truncated after 1 MiB. Download the file for the full content.")}</p>
      )}
      <main className="flex min-h-0 flex-1 flex-col">
        {media ? (
          kind === "pdf" || kind === "office" || kind === "none"
            ? <div className="grid flex-1 place-items-center p-6 text-[12.5px] text-dim">{t("No preview is available for this file type.")}</div>
            : <Format kind={kind} path={shared.path} name={shared.name} text={null} url={address(shared.path)} />
        ) : shared.text == null ? (
          <div className="grid flex-1 place-items-center p-6 text-[12.5px] text-dim">{t(shared.tooBig ? "No preview is available for this file type." : "This file holds binary data and cannot be shown as text.")}</div>
        ) : kind === "markdown" ? (
          <Reader text={shared.text} path={shared.path} imageUrl={address} onFile={() => {}} surfaceRef={place.surface} onDrawn={place.drawn} anchor={at.kind === "anchor" ? at.id : null} />
        ) : (
          <>
            {(kind === "table" || kind === "tree" || kind === "html") && (
              <div role="radiogroup" aria-label={t("View")} className="flex shrink-0 items-center gap-1 border-b border-edge px-3 py-1">
                {([[true, t("Preview")], [false, t("Source##mode")]] as [boolean, string][]).map(([r, label]) => (
                  <button key={label} type="button" role="radio" aria-checked={rendered === r} onClick={() => setRendered(r)}
                    className={`rounded px-2 py-0.5 text-[12px] ${rendered === r ? "bg-hover text-fg" : "text-dim hover:text-fg"}`}>{label}</button>
                ))}
              </div>
            )}
            <Format kind={kind} path={shared.path} name={shared.name} text={shared.text} url={address(shared.path)} rendered={rendered} />
          </>
        )}
      </main>
    </div>
  );
}

// Links to other files of the chat lead nowhere here; outward links open in a new tab without a referrer.
document.addEventListener("click", (e) => {
  const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
  if (!a || a.hasAttribute("download") || a.getAttribute("href")?.startsWith("#")) return;
  if (/^(https?|mailto):/i.test(a.href) && new URL(a.href).origin !== location.origin) { a.target = "_blank"; a.rel = "noopener noreferrer"; return; }
  e.preventDefault();
}, true);

createRoot(document.getElementById("root") as HTMLElement).render(embedded.error === "password" ? <Unlock /> : <App />);
