"use client";
// Signing in to the server, and its first account. The password stays in this browser (lib/vault/sign-in.ts). In the Mac app the app's own
// window asks for it, so that no page of the server ever does.
import { useState } from "react";
import { CbaseLens } from "@/components/CbaseLens";
import { SecretField } from "@/components/vault/SecretField";
import { useT } from "@/lib/i18n";
import { hasShellVault, openShellVault } from "@/lib/shell-bridge";
import { SIGN_IN_PASSWORD_MIN } from "@/lib/vault/contract";
import { codeOf, statusOf } from "@/lib/vault/fault";
import { memory } from "@/lib/vault/memory";
import { setUpServer, signIn, type SignedIn } from "@/lib/vault/sign-in";
import { faultText } from "@/lib/vault/texts";

const field = "w-full rounded-full border border-edge bg-bg px-4 py-2.5 text-fg outline-none focus:border-accent";
const wide = "w-full rounded-full bg-accent px-4 py-2.5 font-medium text-white transition-opacity disabled:opacity-50";

export function SignIn({ setup, last = null, onDone, look }: {
  setup: boolean; /** The server named somebody else than this one, who signed in here last. */ last?: string | null; onDone: (u: SignedIn) => void;
  /** Asks the server who is signed in: after the app's window was closed. */
  look: () => Promise<SignedIn | null>;
}) {
  const t = useT();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  // First-time setup: the gateway prints a one-time token in its log and stores it in <data>/setup-token (server/gateway/setup-token.js).
  const [setupToken, setSetupToken] = useState("");
  const [err, setErr] = useState("");
  const [down, setDown] = useState(false);
  const [busy, setBusy] = useState(false);
  const inApp = !setup && hasShellVault(window);

  async function submit(ev: React.FormEvent) {
    ev.preventDefault();
    if (busy) return;
    setBusy(true); setErr(""); setDown(false);
    try {
      if (inApp) {
        await openShellVault(window, "sign-in");
        const u = await look();
        return u ? onDone(u) : setBusy(false);
      }
      if (setup && password.length < SIGN_IN_PASSWORD_MIN) throw new Error(t("At least {n} characters.", { n: SIGN_IN_PASSWORD_MIN }));
      const u = await (setup ? setUpServer(username, password, setupToken.trim()) : signIn(username, password));
      setPassword("");
      onDone(u);
    } catch (e) {
      setErr(statusOf(e) === 401 && !codeOf(e) ? t("Login failed") : faultText(e, t));
      setDown(codeOf(e) === "SCHEME_DOWN");
      setBusy(false);
    }
  }

  return (
    <div className="cb-kit grid h-screen place-items-center bg-bg">
      <form onSubmit={submit} className="cb-kit-pane w-[min(340px,calc(100vw-2rem))] rounded-2xl p-7">
        <div className="mb-6 flex items-center gap-2.5">
          <CbaseLens className="h-8 w-8" />
          <div>
            <div className="text-[15px] font-bold tracking-tight text-fg">cbase</div>
            <div className="text-xs text-dim">{setup ? t("First-time setup — create the admin account") : t("Sign in to the server")}</div>
          </div>
        </div>
        {last !== null && <div className="mb-5 text-xs leading-relaxed text-fg" role="alert" data-vault-renamed>{t("You signed in here as “{name}”, but the server now names another account. Sign in again. If that happens once more, tell the person who runs the server.", { name: last })}</div>}
        <fieldset disabled={busy} className="min-w-0">
        {!inApp && (
          <>
            <label className="mb-3 block text-sm text-dim">
              {t("Username")}
              <input className={`mt-1.5 ${field}`} value={username} onChange={(e) => setUsername(e.target.value)} autoFocus autoComplete="username" autoCapitalize="off" spellCheck={false} />
            </label>
            <label className="mb-5 block text-sm text-dim">
              {t("Password")}
              <SecretField className={`mt-1.5 ${field}`} text={password} onText={setPassword} autoComplete={setup ? "new-password" : "current-password"} />
            </label>
          </>
        )}
        {setup && (
          <label className="mb-5 block text-sm text-dim">
            {t("Setup token")}
            <SecretField className={`mt-1.5 ${field}`} text={setupToken} onText={setSetupToken} autoComplete="new-password" shown />
            <span className="mt-1.5 block text-xs">{t("Printed in the gateway log at start and stored in <data>/setup-token on the server.")}</span>
          </label>
        )}
        </fieldset>
        {err && <div className="mb-3 text-sm text-danger" role="alert">{err}</div>}
        {down && (
          <div className="mb-3 text-xs leading-relaxed text-dim">
            {t("Did you set this server back to an older version yourself? Then this browser can forget what it knows about it.")}{" "}
            <button type="button" className="underline hover:text-fg" onClick={() => { memory.forgetServer(); setErr(""); setDown(false); }} data-vault-forget>{t("Forget this server")}</button>
          </div>
        )}
        <button type="submit" disabled={busy || (!inApp && (!username || !password || (setup && !setupToken.trim())))} className={wide}>
          {busy ? (inApp ? t("Waiting for the sign-in window…") : t("Signing in…")) : setup ? t("Create account") : inApp ? t("Sign in…") : t("Sign in")}
        </button>
      </form>
    </div>
  );
}
