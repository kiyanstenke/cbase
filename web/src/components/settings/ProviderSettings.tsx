"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  api, addAccount, furtherAccount, loadAccounts, loadSignIns, removeAccount, removeOpenRouterKey, loadOpenRouterAccess, loadConsumption, setOpenRouterAccess, OPENROUTER_ID,
  type Account, type AccountStatus, type OpenRouterAccess, type Provider,
} from "@/lib/api";
import { severalOf, useAccounts } from "@/lib/accounts";
import { AuthLoginConsole } from "@/components/AuthLoginConsole";
import { useT, dateLocale } from "@/lib/i18n";
import { defaultLevelEntries } from "@/lib/effort";
import { AnthropicMark, OpenAIMark, OpenRouterMark } from "@/components/ProviderMarks";
import { ModelChoice, type ModelGroup, type ModelOption } from "@/components/ModelChoice";
import { field, ghostSm, primary, quietDangerSm, Toggle, Unread, select as selectCls } from "@/components/CbKit";
import { Group, Ring, Row, type Tone } from "@/components/settings/SettingsKit";
import { usd } from "@/components/settings/UsageKit";
import {
  AccountList, AccountSheetView, AddAccount, claudeQuota, codexQuota, Dot, planName,
  type AccountDeed, type AccountSheet, type ClaudeUsage, type CodexUsage, type Quota,
} from "@/components/settings/ProviderAccounts";

// Settings → Providers. EXACTLY three: Claude and Codex with their subscription (PTY login), OpenRouter with a key. "Add
// provider", the free-endpoint editor (preset, base URL, model list, tier mapping, extra fields, capabilities) and the
// third-party card are deleted, not parked — the server no longer knows the routes. OpenRouter has a FIXED card: set and
// remove the key plus the two privacy toggles (`GET/PUT/DELETE /api/openrouter`, contract `OPENROUTER_*` in
// account/usage-contract.js, bound in web/test/usage-binding.test.mjs). Models, prices and context windows come from the
// OpenRouter catalog — several hundred models, so the default-model row picks through the shared search
// (components/ModelChoice.tsx).
// Several accounts of a provider: the list in its card and the sheets are in ProviderAccounts.tsx; the sign-in of every account runs here.
type ProviderCaps = { ownsAgentLoop?: boolean; permissionPrompt: boolean; fork: boolean; effort: boolean; plan: boolean; vision?: boolean; streaming?: boolean; reasoning?: boolean };
interface ProviderInfo {
  id: string;
  label: string;
  models: { id: string; label: string; efforts?: string[] }[];
  caps: ProviderCaps;
  connected: boolean;
  authMethod: string;
  defaultModel: string;
  // The default effort level: the chosen one, else the catalog level of the default model, else medium. Optional: an
  // older server does not send it — then there is no selection.
  defaultEffort?: string;
}
interface ProvidersResp { active: string; providers: ProviderInfo[]; }
type SignIn = { provider: Provider; account: string; fresh: boolean; code: boolean };
// An account created for this sign-in goes with it — with "Cancel", with the page, with another sign-in in its place —, unless the sign-in
// got through in the same moment. If that cannot be told it stays, and the list offers its removal.
async function letGo(c: SignIn | null) {
  if (!c?.fresh) return;
  const mine = (await loadAccounts()).find((a) => a.id === c.account);
  if (mine && !mine.connected) await removeAccount(c.account);
}
const leave = (c: SignIn | null) => { letGo(c).catch(() => {}); };

// ── The numbers on the cards come from the SAME routes as the "Usage" page ──────────────────
// `/api/usage` (Claude), `/api/usage/codex` and `/api/usage/consumption` (OpenRouter, 30 days). The number appears in
// two places but has ONE source: a separate computation here would reproduce the error the app-agent catalog carried
// for a week — two lists that drift apart.
// The window choice is not reinvented either: `ring` is the session window and carries a value even when the legacy
// fields stay empty (exactly at the limit) — the header in `TopNav` follows the same order.
const NATIVE = new Set(["claude", "codex"]);

const CAPS: { key: keyof ProviderCaps; label: string }[] = [
  { key: "permissionPrompt", label: "Permission prompts" },
  { key: "plan", label: "Plan mode" },
  { key: "effort", label: "Reasoning effort" },
  { key: "vision", label: "Images" },
];

// Card frame — ONE shape for native and third-party cards, so a new provider does not look different from a built-in
// one. `edge`/accent edge means "active" here.
const card = (on: boolean) =>
  `cb-kit-pane flex h-full flex-col rounded-2xl p-4 text-left transition-colors ${on ? "border-accent/55!" : ""}`;
const markerTile = "grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-hover text-fg";

/** The "Active" mark: this provider handles new chats and the side tasks. */
function ActiveMarker() {
  const t = useT();
  return <span className="text-[11.5px] font-medium text-accent">{t("Active")}</span>;
}

/** What this provider cannot do, as one quiet line — nothing when it can do everything. */
function MissingCaps({ caps }: { caps: ProviderInfo["caps"] }) {
  const t = useT();
  const missing = CAPS.filter((c) => !caps[c.key]).map((c) => t(c.label));
  if (!missing.length) return null;
  return <p className="mt-3 text-[11.5px] text-dim">{t("Without: {list}", { list: missing.join(", ") })}</p>;
}

/**
 * The ring (or the cost figure) at the top right of the card.
 *
 * The ring shows what is LEFT — a fuel gauge: a full ring means plenty of quota. The COLOR therefore does not come from
 * its own value (that would invert the thresholds: 95% left would be red) but from the utilization, with the same 70/90
 * marks as the header ring and the bars of the usage page. The tooltip says that the number is the remainder, not the
 * consumption, with the same wording the usage page writes under its bars.
 */
function QuotaBlock({ k }: { k: Quota }) {
  const t = useT();
  const loc = dateLocale();
  if (!k) return null;
  if (k.kind === "cost") {
    return (
      <div className="shrink-0 text-right">
        <div className="text-[10px] uppercase tracking-wide text-dim">{t("Cost, 30 days")}</div>
        <div className="mt-0.5 text-[14px] font-semibold tabular-nums">{k.text}</div>
      </div>
    );
  }
  const rest = Math.max(0, Math.min(100, Math.round(100 - k.utilization)));
  const tone: Tone = k.utilization >= 90 ? "danger" : k.utilization >= 70 ? "warn" : "accent";
  const reset = k.resetsAt ? new Date(k.resetsAt).toLocaleString(loc, { weekday: "short", hour: "2-digit", minute: "2-digit" }) : null;
  return (
    <div
      className="shrink-0"
      title={`${k.name} · ${t("{rem} % left", { rem: rest })}${reset ? ` · ${t("resets {reset}", { reset })}` : ""}`}
    >
      <Ring
        percent={rest}
        tone={tone}
        size={46}
        label={
          <span className="block max-w-[112px]">
            {k.name}
          </span>
        }
      />
    </div>
  );
}

export function ProviderSettings() {
  const t = useT();
  const loc = dateLocale();
  const [data, setData] = useState<ProvidersResp | null>(null);
  const [account, setAccount] = useState<AccountStatus | null>(null);
  const [error, setError] = useState("");
  const [switching, setSwitching] = useState<string | null>(null);
  // Who is signing in: the account, whether it was created for this sign-in (then it goes again when that does not get through), and whether
  // Codex shows a code instead of waiting for the browser to come back to this computer.
  const [connecting, setShown] = useState<SignIn | null>(null);
  // Why the server has ended a sign-in; stands until the next one, whatever is read meanwhile.
  const [refused, setRefused] = useState("");
  // `open`: the same at once, for the moment the page goes.
  const open = useRef<SignIn | null>(null), here = useRef(true);
  const setConnecting = useCallback((c: SignIn | null) => { open.current = c; setShown(c); }, []);
  const accountsRead = useAccounts(), { load: loadAll } = accountsRead;
  const [sheet, setSheet] = useState<AccountSheet | null>(null);
  const [keys, setKeys] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [savingModel, setSavingModel] = useState<string | null>(null);
  const [claudeUsage, setClaudeUsage] = useState<ClaudeUsage | null>(null);
  const [codexUsage, setCodexUsage] = useState<CodexUsage | null>(null);
  // OpenRouter: the access (key set? two toggles) and the cost of the last 30 days. `null` means "not loaded yet" or
  // "unknown" — never "no key" or "nothing consumed".
  const [access, setAccess] = useState<OpenRouterAccess | null>(null);
  const [orCost, setOrCost] = useState<number | null>(null);

  const load = useCallback(async (): Promise<ProvidersResp | null> => {
    try {
      const [d, a, z] = await Promise.all([
        api<ProvidersResp>("/api/providers"),
        api<AccountStatus>("/api/account").catch(() => null),
        loadOpenRouterAccess().catch(() => null),
      ]);
      setData(d); setAccount(a); setAccess(z); setError("");
      return d;
    } catch (e) { setError(String((e as Error).message)); return null; }
  }, []);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    if (!connecting) return;
    let over = false;
    const iv = setInterval(async () => {
      const [d, now] = await Promise.all([load(), loadSignIns().catch(() => null)]), all = now?.accounts;
      if (over) return;
      // Connected already under another name: the server has ended it and cleared away what was made for it.
      const no = now?.refused.find((r) => r.account === connecting.account);
      if (no) { setConnecting(null); setRefused(no.error); void loadAll(); return; }
      // Closed when THIS account is connected; that the provider is says nothing about a second one. Without a list (an older server)
      // there is only the first.
      const mine = all?.find((a) => a.id === connecting.account);
      if (mine ? mine.connected : !furtherAccount(connecting.account) && d?.providers.find((p) => p.id === connecting.provider)?.connected) { setConnecting(null); void loadAll(); }
    }, 2500);
    return () => { over = true; clearInterval(iv); };
  }, [connecting, setConnecting, load, loadAll]);

  useEffect(() => {
    here.current = true;
    return () => { here.current = false; leave(open.current); };
  }, []);

  const signIn = (provider: Provider, account: string, fresh = false) => {
    setError(""); setRefused("");
    if (open.current && open.current.account !== account) void endSignIn();
    setConnecting({ provider, account, fresh, code: false });
  };
  async function addTo(provider: Provider) {
    if (provider === OPENROUTER_ID) return setSheet({ deed: "add" });
    setBusy(provider); setError("");
    try {
      const a = await addAccount({ provider });
      if (a && !here.current) return await letGo({ provider, account: a.id, fresh: true, code: false }); // the page went meanwhile
      if (a) signIn(provider, a.id, true);
      await loadAll();
    } catch (e) { setError(String((e as Error).message)); }
    finally { setBusy(null); }
  }
  async function endSignIn() {
    const c = open.current;
    setConnecting(null);
    if (!c?.fresh) return;
    try { await letGo(c); } catch (e) { setError(String((e as Error).message)); }
    await loadAll();
  }
  function deed(what: AccountDeed, account: Account) {
    if (what === "signIn") signIn(account.provider, account.id); else setSheet({ deed: what, account });
  }

  // The quotas do NOT hang on the 2.5-second poll of the sign-in flow: they change by the minute, not by the second.
  // They are measured again when the set of connected providers changes — after a sign-in and after a disconnect.
  // `null` means "we do not know yet who is connected" and is not an empty set: measuring starts with the first
  // response of /api/providers.
  const connected = data ? data.providers.filter((p) => p.connected).map((p) => p.id).sort().join(",") : null;
  useEffect(() => {
    if (connected === null) return;
    let stale = false;
    Promise.allSettled([
      api<ClaudeUsage>("/api/usage").then((d) => { if (!stale) setClaudeUsage(d); }),
      api<CodexUsage>("/api/usage/codex").then((d) => { if (!stale) setCodexUsage(d); }),
      loadConsumption(OPENROUTER_ID, "30d").then((v) => { if (!stale) setOrCost(v.sums?.costUsd ?? null); }),
    ]);
    return () => { stale = true; };
  }, [connected]);

  async function setActive(id: string) {
    if (switching || data?.active === id) return;
    setSwitching(id);
    try {
      await api("/api/provider", { method: "POST", body: JSON.stringify({ provider: id }) });
      await load();
      window.dispatchEvent(new CustomEvent("cbase-provider-changed", { detail: { active: id } }));
    } catch (e) { setError(String((e as Error).message)); }
    finally { setSwitching(null); }
  }

  async function changeDefaultModel(id: string, model: string) {
    setSavingModel(id);
    try { await api("/api/default-model", { method: "PUT", body: JSON.stringify({ provider: id, model }) }); await load(); }
    catch (e) { setError(String((e as Error).message)); }
    finally { setSavingModel(null); }
  }

  async function changeDefaultEffort(id: string, effort: string) {
    setSavingModel(id);
    try { await api("/api/default-effort", { method: "PUT", body: JSON.stringify({ provider: id, effort }) }); await load(); }
    catch (e) { setError(String((e as Error).message)); }
    finally { setSavingModel(null); }
  }

  async function signOut(provider: string, account?: string) {
    // The command of the provider may fail although the request went through: 200 with `ok: false` and its output.
    const r = await api<{ ok?: boolean; output?: string }>(provider === "claude" ? "/api/account/logout" : "/api/account/codex/logout", { method: "POST", body: JSON.stringify(account ? { account } : {}) });
    if (r.ok === false) throw new Error(r.output || t("Signing out failed."));
  }
  // With one account the server tells nobody of a change: whether a second one can be added hangs on the list, too.
  const reread = () => Promise.all([load(), loadAll()]);
  async function logoutNative(id: string) {
    setBusy(id); setError("");
    try {
      let failed = "";
      await signOut(id).catch((e) => { failed = String((e as Error).message); });
      await reread();
      setError(failed);
    } catch (e) { setError(String((e as Error).message)); }
    finally { setBusy(null); }
  }

  // OpenRouter: every change goes out as a PUT with BOTH toggles (required fields of the contract — a missing field is
  // not a statement), the key only when one is entered. Afterwards the page re-reads the state instead of trusting the
  // response: the server decides what is stored.
  async function saveOpenRouter(toggle: { onlyWithoutSaving: boolean; noDataUsage: boolean }, apiKey?: string) {
    setBusy(OPENROUTER_ID); setError("");
    try { await setOpenRouterAccess(toggle, apiKey); await (apiKey ? reread() : load()); return true; }
    catch (e) { setError(String((e as Error).message)); return false; }
    finally { setBusy(null); }
  }
  async function removeOpenRouter() {
    setBusy(OPENROUTER_ID); setError("");
    try { await removeOpenRouterKey(); await reread(); }
    catch (e) { setError(String((e as Error).message)); }
    finally { setBusy(null); }
  }

  const active = data?.active;

  const nativeProviders = (data?.providers || []).filter((p) => NATIVE.has(p.id));
  const orderedNative = ["claude", "codex"].map((id) => nativeProviders.find((p) => p.id === id)).filter((p): p is ProviderInfo => !!p);
  const openRouter = (data?.providers || []).find((p) => p.id === OPENROUTER_ID) ?? null;
  // Only providers with at least one model get a "Default model" row below — otherwise it would be an empty select with
  // nothing to choose.
  const withModels = (data?.providers || []).filter((p) => p.models.filter((m) => m.id).length > 0);

  const quotaFor = (p: ProviderInfo): Quota => (!p.connected ? null : p.id === "claude" ? claudeQuota(claudeUsage, t) : p.id === "codex" ? codexQuota(codexUsage, t) : null);
  // The list of a provider's accounts, or with one account the button for a second.
  const accountsOf = (provider: Provider) => {
    const several = severalOf(accountsRead.value, provider), one = accountsRead.value?.find((a) => a.provider === provider);
    const locked = !!connecting || busy === provider;
    return {
      // Whatever one of them can do the provider can: the first may be signed out while a further one works.
      connected: several.some((a) => a.connected),
      list: several.length ? <AccountList accounts={several} keys={keys} busy={locked} onDeed={deed} /> : null,
      add: several.length || one?.connected ? <AddAccount provider={provider} busy={locked} onAdd={() => void addTo(provider)} /> : null,
    };
  };

  return (
    <div>
      {!error && !data && <p className="text-[12.5px] text-dim">{t("Loading providers…")}</p>}

      {/* Grid instead of list: one card per provider, all states comparable side by side. */}
      <div className="grid grid-cols-1 gap-3 @2xl/kit:grid-cols-2">
        {orderedNative.map((p) => (
          <NativeCard key={p.id} p={p} active={active} quota={quotaFor(p)} connecting={connecting}
            switching={switching} busy={busy} account={account} accounts={accountsOf(p.id as Provider)} onActivate={setActive}
            onConnect={(id) => signIn(id as Provider, id)} onLogout={logoutNative} />
        ))}
        {data && (
          <OpenRouterCard
            p={openRouter}
            access={access}
            accounts={accountsOf(OPENROUTER_ID)}
            active={active}
            // Without a key no cost figure — "$ 0.00" could not be told from "never ran".
            quota={(access?.keySet || accountsOf(OPENROUTER_ID).connected) && orCost !== null ? { kind: "cost", text: usd(orCost, loc) } : null}
            switching={switching}
            busy={busy === OPENROUTER_ID}
            onActivate={setActive}
            onSave={saveOpenRouter}
            onRemove={removeOpenRouter}
          />
        )}
      </div>

      {/* The sign-in console sits BELOW the grid, not in the card: only one provider signs in at a time, and a terminal in
          a grid cell would either have burst the cell or squeezed the terminal to 300 px. */}
      {connecting && (
        <div className="mt-4 rounded-2xl border border-edge bg-bg p-4">
          <div className="mb-2 flex items-center gap-2 text-[12.5px] text-dim">
            <span className="h-2 w-2 animate-pulse rounded-full bg-accent" />{t("Waiting for authorization in your browser…")}<span className="flex-1" />
            {connecting.provider === "codex" && furtherAccount(connecting.account) && !connecting.code && (
              <button onClick={() => setConnecting({ ...connecting, code: true })} data-sign-in-code title={t("For a browser or phone without the desktop app")} className={ghostSm}>{t("Use a code instead")}</button>
            )}
            <button onClick={() => void endSignIn()} data-sign-in-cancel className={ghostSm}>{t("Cancel")}</button>
          </div>
          <AuthLoginConsole
            key={`${connecting.account} ${connecting.code}`}
            onExit={load}
            account={furtherAccount(connecting.account)}
            code={connecting.code}
            connectPath={connecting.provider === "claude" ? "/api/account/connect" : "/api/account/codex/connect"}
            title={connecting.provider === "claude" ? "Claude sign-in" : "Codex sign-in"}
          />
        </div>
      )}

      {withModels.length > 0 && (
        <Group title={t("Default model")}>
          {withModels.map((p) => (
            <DefaultModelRow key={p.id} p={p} catalog={data?.providers} savingModel={savingModel} onModelChange={changeDefaultModel} onEffortChange={changeDefaultEffort} />
          ))}
        </Group>
      )}

      {sheet && (
        <AccountSheetView
          sheet={sheet}
          onClose={() => setSheet(null)}
          onDone={() => { if (sheet.deed === "key") setKeys((n) => n + 1); setSheet(null); void load(); void accountsRead.again(); }}
          onSignOut={(a) => (a.provider === OPENROUTER_ID ? removeOpenRouterKey() : signOut(a.provider, furtherAccount(a.id)))}
          onFirstKey={async (key) => {
            // Both switches go with every PUT; without having read them there is nothing to send.
            const now = await loadOpenRouterAccess();
            if (now.onlyWithoutSaving === null || now.noDataUsage === null) throw new Error(t("state unknown"));
            await setOpenRouterAccess({ onlyWithoutSaving: now.onlyWithoutSaving, noDataUsage: now.noDataUsage }, key);
          }}
        />
      )}

      <Unread of={{ value: data, reason: error, again: () => { setError(""); void load(); } }} name="providers" className="px-0" />
      <Unread of={accountsRead} name="accounts" className="px-0" />
      {refused && <p role="alert" data-sign-in-refused className="mt-3 text-[12.5px] text-danger">{refused}</p>}
      {data && error && !connecting && <p className="mt-3 text-[12.5px] text-danger">{error}</p>}
    </div>
  );
}

// ── Default model of a provider — ONE row per provider ─────────────────
//
// A controlled `<select>` whose `value` is in no option silently showed the FIRST entry. The row now picks through the
// shared search (`ModelChoice`; OpenRouter carries several hundred models), and the rule still holds: a value the list
// does not carry stands there as itself. Otherwise the page would claim a default nobody ever set — exactly when the
// stored value does not run: gpt-5.4 and gpt-5.4-mini drop out of /api/providers while the Codex login reports
// "chatgpt" (they answer HTTP 400 there).
//
// Server-side this can no longer happen: `defaultModelFor` picks only from the models visible for THIS account kind,
// and `PUT /api/default-model` rejects an invisible one with 400 and two distinguishable reasons. A display that is only
// right as long as the server does nothing wrong says the wrong thing without a word — so a value without an option
// stands in the list itself, with the reason next to it and in a warning ring.
//
// Next to it the default effort level: the level of every chat of this provider that carries none of its own, resolved
// in the run (`effortRunning`) and clamped there to the chat's model. The selection shows the levels of the default
// model (the same building block as every effort selection, without an empty entry — the default IS a level); it is
// absent when the provider has no thinking level, the default model has no levels, or the server sends none.
function DefaultModelRow({ p, catalog, savingModel, onModelChange, onEffortChange }: {
  p: ProviderInfo;
  catalog: ProviderInfo[] | undefined;
  savingModel: string | null;
  onModelChange: (id: string, model: string) => void;
  onEffortChange: (id: string, effort: string) => void;
}) {
  const t = useT();
  const models = p.models.filter((mo) => mo.id);
  const missing = !models.some((mo) => mo.id === p.defaultModel);
  // No row without a default level, without a thinking level of the provider and on a default model without levels.
  const levels = defaultLevelEntries(p, catalog, t);
  const groups: ModelGroup[] = [{ key: p.id, label: p.label, options: models.map((mo) => ({ value: mo.id, label: mo.label || mo.id })) }];
  // The stored value without an option stands as its own row above the list, with the reason — in warning color, the
  // button in a warning ring (instead of a warning text color: a second text color on the same element wins in Tailwind
  // by its value, not by order — the ring collides with nothing).
  const top: ModelOption[] = missing
    ? [{ value: p.defaultModel, warn: true, label: p.defaultModel ? `${p.defaultModel} — ${t("cannot run on the signed-in account")}` : t("no default set") }]
    : [];
  return (
    <Row title={p.label}>
      <div className="flex items-center gap-2">
      <ModelChoice
        groups={groups}
        top={top}
        value={p.defaultModel}
        onChoice={(value) => { if (value !== p.defaultModel) onModelChange(p.id, value); }}
        disabled={savingModel === p.id}
        label={t("Default model")}
        warn={missing}
        className="max-w-[240px]"
        data={{ "data-default-model": p.id }}
      />
      {levels.length > 0 && (
        <select
          value={p.defaultEffort}
          onChange={(e) => onEffortChange(p.id, e.target.value)}
          disabled={savingModel === p.id}
          aria-label={t("Default effort")}
          data-default-level={p.id}
          className={`${selectCls} max-w-[160px] disabled:opacity-50`}
        >
          {levels.map((e) => <option key={e.id} value={e.id} title={e.marker}>{e.label}</option>)}
        </select>
      )}
      </div>
    </Row>
  );
}

/** `list`: in place of the one state, when a provider has several accounts, and whether one of them is connected. `add`: the button for a second. */
type Accounts = { connected: boolean; list: React.ReactNode; add: React.ReactNode };

// ── Native card (Claude/Codex, PTY login) ──────────────────────────────────
// Deliberately at MODULE level: a component defined in render would get a NEW identity on every parent render → React
// remounts the card. On the 2.5 s connection poll that used to destroy the login terminal continuously (typing/pasting
// impossible).
function NativeCard({ p, active, quota, connecting, switching, busy, account, accounts, onActivate, onConnect, onLogout }: {
  p: ProviderInfo;
  active: string | undefined;
  quota: Quota;
  connecting: { account: string } | null;
  switching: string | null;
  busy: string | null;
  account: AccountStatus | null;
  accounts: Accounts;
  onActivate: (id: string) => void;
  onConnect: (id: string) => void;
  onLogout: (id: string) => void;
}) {
  const t = useT();
  const on = active === p.id;
  const isClaude = p.id === "claude";
  const mark = isClaude ? <AnthropicMark /> : <OpenAIMark />;
  const statusSuffix = !isClaude && p.connected && p.authMethod === "chatgpt" ? t("ChatGPT subscription") : "";
  const plan = isClaude && p.connected && account?.subscriptionType ? planName(account.subscriptionType) : statusSuffix;
  const email = isClaude && p.connected ? account?.email : "";
  return (
    <article className={card(on)} data-set-provider={p.id}>
      <div className="flex items-start gap-3">
        <span className={markerTile}>{mark}</span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <h3 className="text-[14.5px] font-semibold">{p.label}</h3>
            {on && <ActiveMarker />}
          </div>
          {!accounts.list && (
            <p className="mt-1 flex items-center gap-1.5 text-[12px] text-dim">
              <Dot ok={p.connected} />
              <span className="min-w-0 truncate">{p.connected ? t("Connected") : t("Not connected")}{plan && ` · ${plan}`}</span>
            </p>
          )}
          {!accounts.list && email && <p className="mt-0.5 truncate text-[12px] text-dim" title={account?.orgName || undefined}>{email}</p>}
          <MissingCaps caps={p.caps} />
        </div>
        {!accounts.list && <QuotaBlock k={quota} />}
      </div>
      {accounts.list}

      <span className="flex-1" />
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {!on && (p.connected || accounts.connected) && (
          <button onClick={() => onActivate(p.id)} disabled={!!switching} className={`${ghostSm} disabled:opacity-50`}>
            {switching === p.id ? t("Switching…") : t("Activate")}
          </button>
        )}
        {!accounts.list && !p.connected && connecting?.account !== p.id && (
          <button onClick={() => onConnect(p.id)} className={primary}>{isClaude ? t("Connect with Claude") : t("Connect with ChatGPT")}</button>
        )}
        {!accounts.list && p.connected && (
          <button onClick={() => onLogout(p.id)} disabled={busy === p.id} className={`${quietDangerSm} disabled:opacity-40`}>
            {busy === p.id ? t("Signing out…") : t("Disconnect")}
          </button>
        )}
        {accounts.add}
      </div>

    </article>
  );
}

// ── OpenRouter: the fixed third card ─────────────────
// Only the key and two privacy toggles are settable: "Only providers without data storage" (OpenRouter `zdr`) and "No
// data use by providers" (`data_collection: deny`). Routing, sorting, extra fields and capabilities of the old editor
// are gone. The key never leaves the server — the card only sees `keySet`; the field is for setting or replacing and is
// cleared after saving. A toggle without a loaded state (`null`) is locked: a PUT always sends BOTH, and a guessed
// second value would overwrite the stored one.
function OpenRouterCard({ p, access, accounts, active, quota, switching, busy, onActivate, onSave, onRemove }: {
  p: ProviderInfo | null;
  access: OpenRouterAccess | null;
  accounts: Accounts;
  active: string | undefined;
  quota: Quota;
  switching: string | null;
  busy: boolean;
  onActivate: (id: string) => void;
  onSave: (toggle: { onlyWithoutSaving: boolean; noDataUsage: boolean }, apiKey?: string) => Promise<boolean>;
  onRemove: () => void;
}) {
  const t = useT();
  const [key, setKey] = useState("");
  const on = active === OPENROUTER_ID;
  const set = access?.keySet === true;
  const connected = (p?.connected ?? set) || accounts.connected;
  const state = access && access.onlyWithoutSaving !== null && access.noDataUsage !== null
    ? { onlyWithoutSaving: access.onlyWithoutSaving, noDataUsage: access.noDataUsage }
    : null;
  const modelCount = p ? p.models.filter((m) => m.id).length : 0;

  async function save() {
    const k = key.trim();
    if (!k || !state) return;
    if (await onSave(state, k)) setKey("");
  }

  return (
    <article className={card(on)} data-set-provider={OPENROUTER_ID}>
      <div className="flex items-start gap-3">
        <span className={markerTile}><OpenRouterMark /></span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <h3 className="text-[14.5px] font-semibold">{p?.label || "OpenRouter"}</h3>
            {on && <ActiveMarker />}
          </div>
          {!accounts.list && <p className="mt-1 flex items-center gap-1.5 text-[12px] text-dim" data-openrouter-key={access === null ? "unknown" : set ? "set" : "missing"}>
            <Dot ok={set} />
            <span className="min-w-0 truncate">
              {access === null ? t("state unknown") : set ? t("Key stored") : t("No key")}
              {set && modelCount > 0 && ` · ${t("{n} models", { n: modelCount })}`}
            </span>
          </p>}
          {p && <MissingCaps caps={p.caps} />}
        </div>
        <QuotaBlock k={quota} />
      </div>
      {accounts.list}

      {(set || accounts.add || (!on && connected)) && <div className="mt-3 flex flex-wrap items-center gap-2">
        {!on && connected && (
          <button onClick={() => onActivate(OPENROUTER_ID)} disabled={!!switching} className={`${ghostSm} disabled:opacity-50`}>
            {switching === OPENROUTER_ID ? t("Switching…") : t("Activate")}
          </button>
        )}
        {set && !accounts.list && (
          <button onClick={onRemove} disabled={busy} className={`${quietDangerSm} disabled:opacity-40`} data-openrouter-remove>
            {busy ? "…" : t("Remove key")}
          </button>
        )}
        {accounts.add}
      </div>}

      {!accounts.list && <form className="mt-3 flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <input
          type="password"
          value={key}
          onChange={(e) => setKey(e.target.value)}
          placeholder={set ? t("Enter a new key to replace it") : "sk-or-…"}
          aria-label={t("API key")}
          autoComplete="off"
          data-openrouter-input
          className={`${field} min-w-0 flex-1`}
        />
        <button type="submit" disabled={busy || !state || !key.trim()} className={`${primary} shrink-0 disabled:opacity-40`}>
          {busy ? t("Saving…") : set ? t("Replace") : t("Save")}
        </button>
      </form>}

      <div className="mt-3 flex flex-col gap-2.5 border-t border-edge pt-3">
        <div className="flex items-center gap-3" data-openrouter-toggle="onlyWithoutSaving">
          <div className="min-w-0 flex-1">
            <div className="text-[12.5px]">{t("Only providers without data retention")}</div>
          </div>
          <Toggle
            on={state?.onlyWithoutSaving === true}
            disabled={!state || busy}
            onClick={() => { if (state) void onSave({ ...state, onlyWithoutSaving: !state.onlyWithoutSaving }); }}
          />
        </div>
        <div className="flex items-center gap-3" data-openrouter-toggle="noDataUsage">
          <div className="min-w-0 flex-1">
            <div className="text-[12.5px]">{t("No data use by providers")}</div>
          </div>
          <Toggle
            on={state?.noDataUsage === true}
            disabled={!state || busy}
            onClick={() => { if (state) void onSave({ ...state, noDataUsage: !state.noDataUsage }); }}
          />
        </div>
      </div>
    </article>
  );
}
