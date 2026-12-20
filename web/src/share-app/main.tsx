// The page of a public file link (`/s/<token>`, server/gateway/public-links.js): the web viewer's reading view and format views, bundled
// into ONE file (web/tools/viewer-app.mjs --share writes share.html into the web build) that the gateway serves to anyone with the link — no app, no
// sign-in, no request to anything but this link's two addresses. Read only: links to other files of the chat lead nowhere (the
// gateway would not serve them); images the document shows come from the link's own file address.
import { createRoot } from "react-dom/client";
import { useEffect, useState } from "react";
import { Format, Reader } from "@/components/viewer/lazy";
import { textKind, viewKind } from "@/lib/viewer/kind";
import { applyMode, getStoredMode } from "@/lib/theme";
import { useT } from "@/lib/i18n";

const token = (/^\/s\/([A-Za-z0-9_-]+)\/?$/.exec(location.pathname) ?? [])[1] ?? "";
const base = `/gw/public/${token}`;
/** The address of the shared file, or of an image it shows. */
export const fileAddress = (path: string) => `${base}/file?path=${encodeURIComponent(path)}`;

type Shared = { name: string; path: string; text: string | null; truncated: boolean; tooBig?: boolean; expiresAt: number | null };

// The language and the theme as the signed-in app on this device keeps them — read only: a public page never changes them.
try {
  const l = localStorage.getItem("cbase-lang");
  document.documentElement.lang = l === "de" || l === "en" ? l : /^de\b/i.test(navigator.language || "") ? "de" : "en";
} catch { document.documentElement.lang = /^de\b/i.test(navigator.language || "") ? "de" : "en"; }
// The page runs in an opaque origin (the gateway's CSP `sandbox`): storage throws there — then the system's theme.
try { applyMode(getStoredMode()); } catch { applyMode("system"); }

function App() {
  const t = useT();
  const [shared, setShared] = useState<Shared | null>(null);
  const [error, setError] = useState("");
  const [rendered, setRendered] = useState(true);
  useEffect(() => {
    // The gateway puts the file's data into the page (server/gateway/public-links.js `pageData`): the page runs in an opaque origin
    // and asks for nothing but the images its document shows.
    let body: (Partial<Shared> & { error?: string }) | null = null;
    try { body = JSON.parse(document.getElementById("cbase-share")?.textContent ?? "null"); } catch { body = null; }
    if (!token || !body || body.error === "gone") { setError(t("This link does not exist or has expired.")); return; }
    if (body.error) { setError(t("The file is unavailable right now.")); return; }
    setShared(body as Shared);
    document.title = `${(body as Shared).name} · cbase`;
  }, [t]);

  if (error) {
    return <main className="grid h-dvh place-items-center p-6 text-center text-[14px] text-dim" role="alert">{error}</main>;
  }
  if (!shared) return <main className="grid h-dvh place-items-center text-[12px] text-dim">{t("Loading…")}</main>;
  const kind = viewKind(shared.path);
  const media = !textKind(kind);
  const until = shared.expiresAt ? new Date(shared.expiresAt).toLocaleDateString(document.documentElement.lang, { day: "numeric", month: "long", year: "numeric" }) : null;
  return (
    <div className="flex h-dvh flex-col bg-panel text-fg">
      <header className="flex shrink-0 items-center gap-3 border-b border-edge px-4 py-2">
        <span className="min-w-0 flex-1 truncate text-[13.5px] font-medium" title={shared.path}>{shared.name}</span>
        {until && <span className="shrink-0 text-[11.5px] text-dim">{t("Shared until {date}", { date: until })}</span>}
        <a href={fileAddress(shared.path)} download={shared.name} className="shrink-0 text-[12px] font-medium text-accent hover:underline">{t("Download")}</a>
      </header>
      {shared.truncated && (
        <p className="shrink-0 border-b border-edge px-4 py-2 text-[11.5px] text-warn">{t("Preview truncated after 1 MiB. Download the file for the full content.")}</p>
      )}
      <main className="flex min-h-0 flex-1 flex-col">
        {media ? (
          kind === "pdf" || kind === "office" || kind === "none"
            ? <div className="grid flex-1 place-items-center p-6 text-[12.5px] text-dim">{t("No preview is available for this file type.")}</div>
            : <Format kind={kind} path={shared.path} name={shared.name} text={null} url={fileAddress(shared.path)} />
        ) : shared.text == null ? (
          <div className="grid flex-1 place-items-center p-6 text-[12.5px] text-dim">{t("No preview is available for this file type.")}</div>
        ) : kind === "markdown" ? (
          <Reader text={shared.text} path={shared.path} imageUrl={fileAddress} onFile={() => {}} anchor={decodeURIComponent(location.hash.slice(1)) || null} />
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
            <Format kind={kind} path={shared.path} name={shared.name} text={shared.text} url={fileAddress(shared.path)} rendered={rendered} />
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

createRoot(document.getElementById("root") as HTMLElement).render(<App />);
