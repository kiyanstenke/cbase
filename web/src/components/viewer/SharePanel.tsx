"use client";
// "Share" of a file in the viewer (ops spec 2026-12-20): who the link is for is chosen when sharing.
//   Signed-in people   the deep link of the viewer (lib/viewer/source.ts `viewLink`): only someone signed in to this cbase who may open
//                      the chat sees the file.
//   Anyone with link   a public link (lib/api/public-links.ts, server/gateway/public-links.js): always the current state, until the chosen
//                      expiry or until revoked here or under Settings → Public links. Only behind a gateway — locally there is no
//                      public address, and this half is not shown. It may carry a password, set here with the link or later. The field shows
//                      what is typed: it is there to be passed on, and the browser must not store it as this address's sign-in.
// The panel hangs on the body (portal) under its trigger; a press outside, Escape, or a scroll of the trigger's ancestors closes it.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useT } from "@/lib/i18n";
import { useGateway } from "@/lib/gateway";
import { popSurface } from "@/components/CbKit";
import type { ViewSource } from "@/lib/viewer/source";
import { ProtectedMark } from "@/components/viewer/ProtectedMark";
import { EXPIRIES, PASSWORD_MIN, createPublicLink, publicAddress, publicLinks, revokePublicLink, setPublicLinkPassword, type Expiry, type PublicLink } from "@/lib/api/public-links";

const EXPIRY_LABEL: Record<Expiry, string> = { "1d": "1 day", "7d": "7 days", "30d": "30 days", never: "No expiry" };

export function SharePanel({ source, signedInLink, className, children }: {
  source: ViewSource | null;
  /** The signed-in link (the viewer's deep link), or null where there is none. */
  signedInLink: () => string | null;
  className: string;
  children: React.ReactNode;
}) {
  const t = useT();
  const gateway = useGateway();
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<{ top: number; right: number } | null>(null);
  const [link, setLink] = useState<PublicLink | null | undefined>(undefined); // undefined = not read yet
  const [expires, setExpires] = useState<Expiry>("7d");
  const [password, setPassword] = useState("");
  const [editing, setEditing] = useState(false); // the password of the existing link
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const publicHalf = Boolean(gateway && source);

  useLayoutEffect(() => {
    if (!open || !trigger.current) return;
    const r = trigger.current.getBoundingClientRect();
    setAt({ top: r.bottom + 6, right: Math.max(8, window.innerWidth - r.right) });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { setOpen(false); trigger.current?.focus(); } };
    const beside = (e: PointerEvent) => {
      const el = e.target as Node;
      if (!sheet.current?.contains(el) && !trigger.current?.contains(el)) setOpen(false);
    };
    const scrolled = (e: Event) => {
      const el = e.target instanceof Element ? e.target : document.documentElement;
      if (!sheet.current?.contains(el) && el.contains(trigger.current)) setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", beside, true);
    document.addEventListener("scroll", scrolled, true);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", beside, true);
      document.removeEventListener("scroll", scrolled, true);
    };
  }, [open]);

  // The live public link of this file, read when the panel opens. Keyed by the file, not the object: a host builds `source` anew on
  // every render (a streaming chat would ask on every token), and a panel of another file starts empty — Revoke must never hit the
  // link of the file shown before.
  const sourceKey = source ? JSON.stringify(source) : "";
  useEffect(() => {
    if (!open || !publicHalf || !sourceKey) return;
    const source = JSON.parse(sourceKey) as ViewSource;
    let gone = false;
    setLink(undefined);
    setError("");
    setPassword("");
    setEditing(false);
    publicLinks(source).then((ls) => { if (!gone) setLink(ls[0] ?? null); }).catch((e: unknown) => { if (!gone) { setLink(null); setError(String((e as Error)?.message || e)); } });
    return () => { gone = true; };
  }, [open, publicHalf, sourceKey]);

  const flash = (s: string) => { setNotice(s); window.setTimeout(() => setNotice(""), 1600); };
  const copy = (s: string | null) => { if (s) void navigator.clipboard?.writeText(s).then(() => flash(t("Link copied"))); };
  const until = (ms: number | null) => (ms == null ? t("No expiry")
    : t("Until {date}", { date: new Date(ms).toLocaleString(document.documentElement.lang, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) }));

  const create = async () => {
    if (!source) return;
    setBusy(true); setError("");
    try {
      const l = await createPublicLink(source, expires, password || null);
      setLink(l);
      setPassword("");
      copy(publicAddress(l, window.location.origin));
    } catch (e) { setError(String((e as Error)?.message || e)); } finally { setBusy(false); }
  };
  const revoke = async () => {
    if (!link) return;
    setBusy(true); setError("");
    try { await revokePublicLink(link.id); setLink(null); flash(t("Link revoked")); } catch (e) { setError(String((e as Error)?.message || e)); } finally { setBusy(false); }
  };

  const protect = async (next: string | null) => {
    if (!link) return;
    setBusy(true); setError("");
    try {
      setLink(await setPublicLinkPassword(link.id, next));
      setPassword(""); setEditing(false);
      flash(next === null ? t("Password removed") : t("Password saved"));
    } catch (e) { setError(String((e as Error)?.message || e)); } finally { setBusy(false); }
  };
  const tooShort = password.length > 0 && password.length < PASSWORD_MIN;

  const passwordField = (label: string) => (
    <input type="text" value={password} onChange={(e) => setPassword(e.target.value)} placeholder={label} aria-label={label} aria-invalid={tooShort}
      title={t("At least {n} characters", { n: PASSWORD_MIN })} autoComplete="off" autoCapitalize="off" spellCheck={false}
      className="min-w-0 flex-1 rounded-md border border-edge bg-transparent px-2 py-1 text-[12px]" data-share-password />
  );
  const button = "rounded-md px-2.5 py-1 text-[12px] font-medium";
  return (
    <>
      <button ref={trigger} type="button" className={className} title={t("Share")} aria-label={t("Share")} aria-expanded={open} aria-haspopup="dialog"
        onClick={() => setOpen((o) => !o)} data-share-trigger>
        {children}
      </button>
      {open && at && createPortal(
        <div ref={sheet} role="dialog" aria-label={t("Share")} className={`cb-kit ${popSurface} fixed w-80 p-3`} style={{ top: at.top, right: at.right }} data-share-panel>
          <section className="space-y-1.5">
            <h3 className="text-[12px] font-semibold">{t("Signed-in people")}</h3>
            <p className="text-[11.5px] text-dim">{t("Only people signed in to this cbase who can open the chat.")}</p>
            <button type="button" className={`${button} bg-hover hover:bg-edge`} onClick={() => copy(signedInLink())} data-share-signed-in>{t("Copy link")}</button>
          </section>
          {publicHalf && (
            <section className="mt-3 space-y-1.5 border-t border-edge pt-3" data-share-public>
              <h3 className="text-[12px] font-semibold">{t("Anyone with the link")}</h3>
              <p className="text-[11.5px] text-dim">{t("No sign-in needed. Always shows the current state of the file and the images it shows, nothing else.")}</p>
              {link === undefined ? (
                <p className="text-[11.5px] text-dim">{t("Loading…")}</p>
              ) : link ? (
                <>
                  <input readOnly value={publicAddress(link, window.location.origin)} onFocus={(e) => e.currentTarget.select()} aria-label={t("Public link")}
                    className="w-full rounded-md border border-edge bg-transparent px-2 py-1 font-mono text-[11px]" data-share-address />
                  <div className="flex items-center gap-2">
                    <span className="flex-1 text-[11.5px] text-dim">{until(link.expiresAt)}</span>
                    <button type="button" className={`${button} bg-hover hover:bg-edge`} onClick={() => copy(publicAddress(link, window.location.origin))}>{t("Copy")}</button>
                    <button type="button" disabled={busy} className={`${button} text-danger hover:bg-hover`} onClick={() => void revoke()} data-share-revoke>{t("Revoke")}</button>
                  </div>
                  {editing ? (
                    <form className="flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); void protect(password); }}>
                      {passwordField(t("New password"))}
                      <button type="submit" disabled={busy || !password || tooShort} className={`${button} bg-accent text-white hover:opacity-90 disabled:opacity-50`} data-share-password-save>{t("Save")}</button>
                    </form>
                  ) : link.protected ? (
                    <div className="flex items-center gap-2">
                      <span className="flex-1"><ProtectedMark /></span>
                      <button type="button" className={`${button} bg-hover hover:bg-edge`} onClick={() => setEditing(true)} data-share-password-change>{t("Change")}</button>
                      <button type="button" disabled={busy} className={`${button} text-danger hover:bg-hover`} onClick={() => void protect(null)} data-share-password-remove>{t("Remove")}</button>
                    </div>
                  ) : (
                    <button type="button" className={`${button} -ml-2.5 text-dim hover:bg-hover hover:text-fg`} onClick={() => setEditing(true)} data-share-password-set>{t("Set a password")}</button>
                  )}
                </>
              ) : (
                <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); void create(); }}>
                  <div className="flex items-center gap-2">
                    <select value={expires} onChange={(e) => setExpires(e.target.value as Expiry)} aria-label={t("Expires")}
                      className="w-24 shrink-0 rounded-md border border-edge bg-transparent px-2 py-1 text-[12px]" data-share-expiry>
                      {EXPIRIES.map((x) => <option key={x} value={x}>{t(EXPIRY_LABEL[x])}</option>)}
                    </select>
                    {passwordField(t("Password (optional)"))}
                  </div>
                  <button type="submit" disabled={busy || tooShort} className={`${button} bg-accent text-white hover:opacity-90 disabled:opacity-50`} data-share-create>{t("Create link")}</button>
                </form>
              )}
            </section>
          )}
          {tooShort && <p className="mt-2 text-[11.5px] text-dim">{t("At least {n} characters", { n: PASSWORD_MIN })}</p>}
          {(notice || error) && <p className={`mt-2 text-[11.5px] ${error ? "text-danger" : "text-ok"}`} role="status">{error || notice}</p>}
        </div>,
        document.body,
      )}
    </>
  );
}
