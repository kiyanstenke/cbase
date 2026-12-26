"use client";

// Gateway mode (client/server operation): detects at startup whether the UI is served by a
// cbase gateway (GET /gw/info). A local server (no gateway, localhost) does not have the
// endpoint → the app behaves exactly as before. In gateway mode the gate sits in front of
// the app: login (or first-time setup) → start environment → app.
import { useEffect, useState } from "react";
import { GatewayContext, useGateway, type GatewayUser } from "@/lib/gateway-user";
import { tr, useT } from "@/lib/i18n";
import { api } from "@/lib/api";
import { CLIENT_NAME } from "@/lib/api/core";
import { told } from "@/lib/told";
import { SignIn } from "@/components/vault/SignIn";
import { ChangePasswordSheet } from "@/components/vault/ChangePassword";
import type { SignedIn } from "@/lib/vault/sign-in";
import { memory } from "@/lib/vault/memory";
import { vault } from "@/lib/vault/vault";
import { pickVersionInfo, type VersionInfo } from "@/lib/about";

export { useGateway };
export type { GatewayUser };

type Phase = "checking" | "local" | "login" | "starting" | "ready";

/** A failure shows in the app itself: every request of it goes to that environment. */
const startEnvironment = () => fetch("/gw/env/ensure", { method: "POST" }).catch(() => {});

/** Who is signed in now, asked anew. */
async function signedIn(): Promise<SignedIn | null> {
  const j = await api<{ authenticated?: boolean; user?: { username: string; role: "admin" | "user"; provisional?: boolean } }>("/gw/info");
  return j?.authenticated && j.user ? { username: j.user.username, role: j.user.role, provisional: j.user.provisional === true } : null;
}

export function GatewayGate({ children }: { children: React.ReactNode }) {
  const [phase, setPhase] = useState<Phase>("checking");
  const [setup, setSetup] = useState(false);
  const [user, setUser] = useState<GatewayUser | null>(null);
  const [info, setInfo] = useState<VersionInfo>({});
  // An admin chose this password. Asked once per page load; "Later" leaves it to Settings → Environment.
  const [given, setGiven] = useState(false);
  /** Who signed in here last, where the server names somebody else. */
  const [last, setLast] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      try {
        const r = await fetch("/gw/info", { headers: { accept: "application/json", "X-Cbase-Client": CLIENT_NAME } });
        if (!r.ok) return setPhase("local");
        const j = await r.json();
        if (!j?.gateway) return setPhase("local");
        setInfo(pickVersionInfo(j));
        setSetup(!!j.setup);
        if (!j.authenticated) return setPhase("login");
        // The name is the server's word: another one than that of the last sign-in here would be an account this browser knows nothing about.
        if (!memory.isLast(j.user.username)) { setLast(memory.lastName()); return setPhase("login"); }
        vault.signedInAs(j.user.username);
        setUser(j.user);
        setGiven(j.user?.provisional === true);
        setPhase("starting");
        await startEnvironment();
        setPhase("ready");
      } catch {
        setPhase("local");
      }
    })();
  }, []);

  async function handleLogin(u: SignedIn) {
    memory.signedInAs(u.username);
    vault.signedInAs(u.username);
    setUser({ username: u.username, role: u.role });
    setGiven(u.provisional);
    setPhase("starting");
    await startEnvironment();
    setPhase("ready");
  }

  // The session's cookie is the server's alone to end: after a refusal the reload would show the app signed in as before.
  // 401: it is over already.
  const logout = told(async () => {
    await api("/gw/logout", { method: "POST" }).catch((e) => { if ((e as { httpStatus?: number }).httpStatus !== 401) throw e; });
    window.location.reload();
  }, (msg) => alert(tr("You are still signed in, the server did not take the sign-out: {msg}", { msg })));

  if (phase === "checking") return null; // milliseconds — the BootSplash covers it anyway
  if (phase === "login") return <SignIn setup={setup} last={last} onDone={handleLogin} look={signedIn} />;
  if (phase === "starting") return <EnvStarting />;
  if (phase === "local") return <>{children}</>;
  return (
    <GatewayContext.Provider value={{ user: user!, logout, info }}>
      {children}
      {given && <ChangePasswordSheet username={user!.username} given onClose={() => setGiven(false)} />}
    </GatewayContext.Provider>
  );
}

function EnvStarting() {
  const t = useT();
  return (
    <div className="grid h-screen place-items-center bg-bg">
      <div className="flex flex-col items-center gap-4">
        <CbSpinner />
        <div className="text-sm text-dim">{t("Starting your server environment…")}</div>
      </div>
    </div>
  );
}

// Spinning hexagon — the same shape language as the run indicator of the chat sidebar.
function CbSpinner() {
  return (
    <svg width="34" height="34" viewBox="0 0 24 24" className="animate-spin text-accent" style={{ animationDuration: "1.6s" }} aria-hidden>
      <path d="M12 2l8.66 5v10L12 22l-8.66-5V7L12 2z" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
    </svg>
  );
}
