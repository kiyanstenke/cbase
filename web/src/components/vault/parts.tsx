"use client";
// What the sheets of the vault share: one step at a time with its refusal, signing in again on the spot, the sheet with its buttons, a labelled field, a date.
import { useCallback, useEffect, useRef, useState } from "react";
import { Hint, Modal, ModalTitle, ghost, primary, quietDanger } from "@/components/CbKit";
import { SecretField } from "@/components/vault/SecretField";
import { useGateway } from "@/lib/gateway-user";
import { dateLocale, useT } from "@/lib/i18n";
import { hasShellVault, openShellVault } from "@/lib/shell-bridge";
import { api } from "@/lib/vault/ask";
import { codeOf, sessionOver, statusOf } from "@/lib/vault/fault";
import { signIn } from "@/lib/vault/sign-in";
import { faultText } from "@/lib/vault/texts";

/** The gateway's own word on whether this page is still signed in. A refusal of the container behind it (401 of its own) says nothing about
 *  that; one that the gateway gave on the way there does. */
const signedOut = async (e: unknown): Promise<boolean> => sessionOver(e)
  || (statusOf(e) === 401 && codeOf(e) === null && await api<{ authenticated?: unknown }>("/gw/info").then((a) => a?.authenticated === false, () => false));

/** Runs one step at a time and says why it failed. Resolves to whether it went well. If the session has ended and the person can sign in
 *  again on the spot (`Again`), it waits for that and goes on with the same step: nothing that was typed is lost.
 *
 *  `reads`: the step changes nothing, so nobody has to wait for it. The sheet can be closed meanwhile, and what still arrives counts for
 *  nothing. A step that writes has the time limit of every request instead (lib/vault/ask.ts). */
export function useWork() {
  const t = useT();
  const [running, setRunning] = useState(false);
  const [reads, setReads] = useState(false);
  const [error, setError] = useState("");
  const [ended, setEnded] = useState<((signedIn: boolean) => void) | null>(null);
  const busy = useRef(false), gone = useRef(false), asks = useRef(false);
  useEffect(() => { gone.current = false; return () => { gone.current = true; }; }, []);
  const run = useCallback(async (work: () => Promise<unknown>, how: { reads?: boolean } = {}): Promise<boolean> => {
    if (busy.current) return false;
    busy.current = true;
    setRunning(true); setReads(!!how.reads); setError("");
    try {
      for (;;) {
        try { await work(); return !gone.current; } catch (e) {
          if (gone.current) return false;
          const over = await signedOut(e);
          if (gone.current) return false;
          if (over && asks.current && await new Promise<boolean>((done) => setEnded(() => done)).finally(() => setEnded(null))) continue;
          setError(over ? t("Your session has ended. Sign in again.") : faultText(e, t));
          return false;
        }
      }
    } finally { busy.current = false; if (!gone.current) setRunning(false); }
  }, [t]);
  return { running, reads: running && reads, error, setError, run, ended, asks };
}
export type Work = ReturnType<typeof useWork>;

/** What an attempt has to say, brought into view. Every attempt takes the sentence of the last one away first (`run`), so the same one a second
 *  time stands here anew. */
export function InView({ children }: { children: React.ReactNode }) {
  const at = useRef<HTMLDivElement>(null);
  useEffect(() => { at.current?.scrollIntoView?.({ block: "nearest" }); }, []);
  return <div ref={at}>{children}</div>;
}
/** The fields of a form. What is on its way is what stood here when it was sent off: a word typed or suggested after that would be lost without
 *  anybody noticing, and a password on the screen would not be the one that was set. */
export const Fields = ({ sending, children }: { sending: boolean; children: React.ReactNode }) => <fieldset disabled={sending} className="min-w-0 space-y-3 empty:hidden" data-vault-fields>{children}</fieldset>;

/** Over whatever stands there: signing in again as the same person, when a step of `work` found the session ended. */
export function Again({ work }: { work: Work }) {
  const username = useGateway()?.user.username ?? "";
  const { asks, ended } = work;
  useEffect(() => { if (!username) return; asks.current = true; return () => { asks.current = false; }; }, [asks, username]);
  return ended && <SignInAgain username={username} ended={ended} />;
}
function SignInAgain({ username, ended }: { username: string; ended: (signedIn: boolean) => void }) {
  const t = useT();
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const inApp = hasShellVault(window);
  const go = async () => {
    setBusy(true); setError("");
    try {
      if (inApp) await openShellVault(window, "sign-in"); else await signIn(username, password, undefined, true);
      setPassword("");
      ended(true);
    } catch (e) { setError(statusOf(e) === 401 ? t("Wrong password.") : faultText(e, t)); } finally { setBusy(false); }
  };
  // Its submit must not reach the form below it: React passes events on along the components, not along the page.
  return (
    <div onSubmit={(e) => e.stopPropagation()} onInput={(e) => e.stopPropagation()}>
      <Modal onClose={() => { if (!busy) ended(false); }} width={400} label={t("Sign in again")} z="z-[80]">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (!busy && (inApp || password)) void go(); }} data-vault-again>
          <ModalTitle hint={t("Your session has ended. What you typed is still here; after signing in it goes on.")}>{t("Sign in again")}</ModalTitle>
          {!inApp && <Fields sending={busy}><Labelled label={t("Password of {name}", { name: username })}><SecretField text={password} onText={setPassword} autoComplete="current-password" autoFocus data={{ "data-vault-field": "session" }} /></Labelled></Fields>}
          {error && <Hint tone="danger">{error}</Hint>}
          <div className="flex justify-end gap-2 pt-1">
            <button type="button" className={`${ghost} disabled:opacity-40`} disabled={busy} onClick={() => ended(false)}>{t("Not now")}</button>
            <button type="submit" className={`${primary} disabled:opacity-40`} disabled={busy || (!inApp && !password)} data-vault-again-go>{busy ? t("Signing in…") : t("Sign in")}</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

/** Whether something a person entered stands in the form: typed, chosen or ticked. Words looked for are none. */
const filled = (form: HTMLFormElement | null): boolean => [...(form?.querySelectorAll("input, textarea") ?? [])].some((x) => {
  const el = x as HTMLInputElement;
  return !el.hidden && !el.readOnly && el.type !== "search" && (el.type === "checkbox" ? el.checked : el.value !== "");
});

/** A sheet with one thing to do. Without `submit` it only closes. No way out of it throws away what was typed: every one asks. `heading`: the
 *  title with a website set apart in it. */
export function Sheet({ title, heading, hint, work, onClose, submit, ready = true, danger = false, left, children, width = 460, closeLabel }: {
  title: string; heading?: React.ReactNode; hint?: React.ReactNode; work?: Work; onClose: () => void; ready?: boolean; danger?: boolean; left?: React.ReactNode; children?: React.ReactNode; width?: number; closeLabel?: string;
  submit?: { label: string; busy: string; run: () => void };
}) {
  const t = useT();
  const running = !!work?.running, held = running && !work?.reads;
  const form = useRef<HTMLFormElement>(null), touched = useRef(false);
  const [asks, setAsks] = useState(false);
  const entered = () => touched.current && filled(form.current);
  const leave = () => { if (held) return; if (entered()) setAsks(true); else onClose(); };
  // Closing or reloading the page asks too, in the browser's own words.
  useEffect(() => {
    const ask = (e: BeforeUnloadEvent) => { if (entered()) e.preventDefault(); };
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, []);
  return (
    <>
      <Modal onClose={leave} width={width} label={title} z="z-[70]">
        <form ref={form} onInput={() => { touched.current = true; }} onChange={() => { touched.current = true; }} onSubmit={(e) => { e.preventDefault(); if (submit && ready && !running) submit.run(); }} className="space-y-3">
          <ModalTitle hint={hint}>{heading ?? title}</ModalTitle>
          <Fields sending={held}>{children}</Fields>
          {work?.error && <InView><Hint tone="danger">{work.error}</Hint></InView>}
          {asks ? (
            <div className="flex flex-wrap items-center justify-end gap-2 pt-1" role="alert" data-vault-discard>
              <span className="mr-auto text-[12.5px] text-fg">{t("Throw away what you typed?")}</span>
              <button type="button" className={ghost} onClick={() => setAsks(false)} data-vault-keep>{t("Keep it")}</button>
              <button type="button" className={quietDanger} onClick={onClose} data-vault-throw>{t("Throw away")}</button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              {left && <span className="mr-auto flex gap-2">{left}</span>}
              <button type="button" className={`${ghost} disabled:opacity-40`} onClick={leave} disabled={held} data-vault-close>{closeLabel ?? (submit ? t("Cancel") : t("Close"))}</button>
              {submit && (
                <button type="submit" disabled={!ready || running} data-vault-submit
                        className={`${danger ? "rounded-full bg-danger px-3 py-1.5 text-[12px] font-medium text-white transition-opacity hover:opacity-90" : primary} disabled:opacity-40`}>
                  {running ? submit.busy : submit.label}
                </button>
              )}
            </div>
          )}
        </form>
        {work && <Again work={work} />}
      </Modal>
    </>
  );
}

export function Labelled({ label, hint, children }: { label: string; hint?: React.ReactNode; children: React.ReactNode }) {
  return (
    <label className="block text-[12.5px] text-dim">
      {label}
      <span className="mt-1 block text-fg">{children}</span>
      {hint && <span className="mt-1 block text-[11.5px] leading-relaxed">{hint}</span>}
    </label>
  );
}
/** A sentence in a sheet. */
export const Say = ({ children }: { children: React.ReactNode }) => <p className="text-[12.5px] leading-relaxed text-dim [overflow-wrap:anywhere]">{children}</p>;

export const when = (ms: number | null): string => (ms === null ? "–" : new Date(ms).toLocaleString(dateLocale(), { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }));
export const day = (ms: number | null): string => (ms === null ? "–" : new Date(ms).toLocaleDateString(dateLocale(), { day: "2-digit", month: "2-digit", year: "numeric" }));
