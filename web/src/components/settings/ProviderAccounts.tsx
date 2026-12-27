"use client";

import { useEffect, useRef, useState } from "react";
import {
  ACCOUNT_NAME_MAX, OPENROUTER_ID, addAccount, api, changeAccount, furtherAccount, inUseOf, loadArchiveChat, loadOpenRouterCredit, removeAccount, usagePath,
  type Account, type AccountInUse, type Provider,
} from "@/lib/api";
import { openCodingChat } from "@/lib/chat-jump";
import { closeSettings } from "@/lib/settings-jump";
import { openWorkspaceSettings } from "@/lib/workspace-settings-jump";
import { dateLocale, useT } from "@/lib/i18n";
import { useRead } from "@/lib/useRead";
import { Hint, Menu, MenuEntry, MenuSeparator, Modal, ModalTitle, Unread, field, ghost, primary } from "@/components/CbKit";
import { usd } from "@/components/settings/UsageKit";
import type { RingWindow } from "@/components/TopNav";

// Settings → Providers, a provider with several accounts: its list in the card (one row per account), and the sheets behind the row's menu.
// With one account nothing of this is on the page but the button "Add account" (ProviderSettings.tsx). Which workspace works with which
// account is chosen in the settings of the workspace (components/WorkspaceSettings.tsx).

type T = ReturnType<typeof useT>;

// ── What is left ──
export interface ClaudeUsage {
  fiveHour: { utilization: number | null; resetsAt: string | null };
  sevenDay: { utilization: number | null; resetsAt: string | null };
  ring?: RingWindow | null;
  blocking?: RingWindow | null;
}
interface CodexWindow { usedPercent: number | null; windowMinutes: number | null; resetsAt: string | null }
export interface CodexUsage { connected: boolean; primary?: CodexWindow | null; secondary?: CodexWindow | null; planType?: string; ring?: RingWindow | null; blocking?: RingWindow | null }

/**
 * What stands at the top right of the card.
 *
 * `window` is a subscription quota with a reset — the card draws the ring for it.
 * `cost` is the answer for OpenRouter: there is no quota, only a price per token. A ring needs a denominator; without a
 * cap the card would have to invent one, and a ring at 100% ("everything left") would simply be a lie for a credit
 * account. The cost of the last 30 days answers the same question — "how much is gone" — with the only number this
 * provider has for it (the same as under Usage → OpenRouter).
 */
export type Quota =
  | { kind: "window"; utilization: number; resetsAt: string | null; name: string }
  | { kind: "cost"; text: string }
  | null;

// Window name — the same mapping as the bars of the usage page: credits and spend cap have no time window at all, a
// model-specific limit carries its model name.
function windowName(r: RingWindow, t: T): string {
  if (r.group === "credits") return t("Credits");
  if (r.group === "spend") return t("Spend limit");
  if (r.scope) return t("{name} limit", { name: r.scope });
  return r.group === "weekly" ? t("7-day limit") : t("5-hour limit");
}

export function claudeQuota(u: ClaudeUsage | null, t: T): Quota {
  const r = u?.ring;
  // A credit pot is NOT a window. `ring` reports it as `{group:"credits", percent:100}` as soon as it is not open —
  // the 100 mean "not available", not "used up". Led as a ring, the card claimed "0% left" while the 5-hour window
  // stood at 84%. The pot has its own row on the usage page; here the card falls back to the window the user
  // really consumes.
  if (r && r.group !== "credits") return { kind: "window", utilization: r.percent, resetsAt: r.resetsAt, name: windowName(r, t) };
  if (u?.fiveHour?.utilization != null) return { kind: "window", utilization: u.fiveHour.utilization, resetsAt: u.fiveHour.resetsAt, name: t("5-hour limit") };
  return null;
}

export function codexQuota(u: CodexUsage | null, t: T): Quota {
  if (!u?.connected) return null;
  const r = u.ring;
  // The same clamp as for Claude — `ring` is the same field for both providers, and what does not occur here today
  // will with the next provider update.
  if (r && r.group !== "credits") return { kind: "window", utilization: r.percent, resetsAt: r.resetsAt, name: windowName(r, t) };
  const long = u.secondary?.usedPercent != null;
  const w = long ? u.secondary : u.primary;
  return w?.usedPercent != null ? { kind: "window", utilization: w.usedPercent, resetsAt: w.resetsAt ?? null, name: long ? t("Long window") : t("Short window") } : null;
}

type Left = { text: string; title?: string; used?: number };
/** What is left of an account: `null` when the provider names no number, and a dash with the reason when it could not be asked. Never a 0.
 *  `keys`: counts the keys stored here — the number of the key before says nothing about the new one, it goes before that one is asked. */
function AccountLeft({ account, keys }: { account: Account; keys: number }) {
  const t = useT(), loc = dateLocale(), { provider } = account, id = furtherAccount(account.id);
  const ofWindow = (q: Quota): Left | null => {
    if (q?.kind !== "window") return null;
    const reset = q.resetsAt ? new Date(q.resetsAt).toLocaleString(loc, { weekday: "short", hour: "2-digit", minute: "2-digit" }) : null;
    return { text: t("{rem} % left", { rem: Math.max(0, Math.min(100, Math.round(100 - q.utilization))) }), title: q.name + (reset ? ` · ${t("resets {reset}", { reset })}` : ""), used: q.utilization };
  };
  const { value, reason, load } = useRead<{ left: Left | null }>(account.connected ? `left ${account.id} ${keys}` : null, async () => {
    if (provider === "claude") return { left: ofWindow(claudeQuota(await api<ClaudeUsage>(usagePath("/api/usage", id)), t)) };
    if (provider === "codex") return { left: ofWindow(codexQuota(await api<CodexUsage>(usagePath("/api/usage/codex", id)), t)) };
    const { restUsd } = await loadOpenRouterCredit(id);
    return { left: restUsd === null ? null : { text: t("{rest} left", { rest: usd(restUsd, loc) }), title: t("Credits") } };
  });
  // The list was read again: something about the accounts changed, here or on another device.
  const read = useRef(account);
  useEffect(() => { if (read.current !== account) { read.current = account; void load(); } }, [account, load]);
  const l = value ? value.left : reason ? { text: "—", title: t("Could not be loaded: {error}", { error: reason }) } as Left : null, used = l?.used ?? 0;
  if (!l) return null;
  return <span className={`shrink-0 text-[12px] tabular-nums ${used >= 90 ? "text-danger" : used >= 70 ? "text-warn" : "text-dim"}`} title={l.title} data-account-left>{l.text}</span>;
}

// ── The list in the card ──
const PLAN: Record<string, string> = { team: "Team", pro: "Pro", max: "Max", plus: "Plus", business: "Business", enterprise: "Enterprise", free: "Free" };
export const planName = (plan: string): string => PLAN[plan] || plan;

export function Dot({ ok }: { ok: boolean }) { return <span className={`h-2 w-2 shrink-0 rounded-full ${ok ? "bg-[#1a7f37]" : "bg-dim/40"}`} />; }

export type AccountDeed = "rename" | "signIn" | "signOut" | "key" | "remove";

export function AccountList({ accounts, keys, busy, onDeed }: {
  accounts: Account[];
  /** How many keys were stored here (AccountLeft). */
  keys: number;
  /** A sign-in is open: only one at a time. */
  busy: boolean;
  onDeed: (deed: AccountDeed, account: Account) => void;
}) {
  const t = useT();
  return (
    <ul className="mt-3 divide-y divide-edge border-y border-edge" data-accounts={accounts[0].provider}>
      {accounts.map((a) => {
        const money = a.provider === OPENROUTER_ID;
        const about = [planName(a.plan), a.address].filter((x) => x && !a.label.split(" · ").includes(x)).join(" · ");
        return (
          <li key={a.id} className="flex items-center gap-2.5 py-2" data-account={a.id} data-connected={a.connected ? "1" : "0"}>
            <Dot ok={a.connected} />
            <div className="min-w-0 flex-1">
              <div className="truncate text-[13px]" title={a.label}>{a.label}</div>
              {(about || !a.connected) && (
                <div className={`truncate text-[11.5px] ${a.connected ? "text-dim" : "text-warn"}`} title={a.connected ? about : undefined}>
                  {a.connected ? about : money ? t("No key") : t("Not signed in")}
                </div>
              )}
            </div>
            {a.connected && <AccountLeft account={a} keys={keys} />}
            <Menu label={t("Actions for {name}", { name: a.label })} width={190}>
              <MenuEntry label={t("Rename")} onClick={() => onDeed("rename", a)} />
              {money
                ? <MenuEntry label={a.connected ? t("Replace key") : t("Enter key")} onClick={() => onDeed("key", a)} />
                : a.connected
                  ? <MenuEntry label={t("Sign out")} onClick={() => onDeed("signOut", a)} />
                  : <MenuEntry label={t("Sign in")} disabled={busy} onClick={() => onDeed("signIn", a)} />}
              {money && a.first && a.connected && <MenuEntry label={t("Remove key")} onClick={() => onDeed("signOut", a)} />}
              {!a.first && <><MenuSeparator /><MenuEntry label={t("Remove")} danger onClick={() => onDeed("remove", a)} /></>}
            </Menu>
          </li>
        );
      })}
    </ul>
  );
}

export function AddAccount({ provider, busy, onAdd }: { provider: Provider; busy: boolean; onAdd: () => void }) {
  const t = useT();
  return (
    <button type="button" onClick={onAdd} disabled={busy} data-account-add={provider} className="rounded-full px-2 py-1 text-[11px] font-medium first:-ml-2 text-dim transition-colors hover:bg-hover hover:text-fg disabled:opacity-40">
      {t("Add account")}
    </button>
  );
}

// ── The sheets ──
/** `add` is the one of OpenRouter: name and key. Another provider signs in at once. */
export type AccountSheet = { deed: Exclude<AccountDeed, "signIn">; account: Account } | { deed: "add" };

/** `onSignOut`, `onFirstKey`: the first account has routes of its own. */
export function AccountSheetView({ sheet, onClose, onDone, onSignOut, onFirstKey }: {
  sheet: AccountSheet;
  onClose: () => void;
  onDone: () => void;
  onSignOut: (account: Account) => Promise<void>;
  onFirstKey: (key: string) => Promise<void>;
}) {
  const t = useT();
  const account = sheet.deed === "add" ? null : sheet.account;
  const [name, setName] = useState(account?.name ?? "");
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [held, setHeld] = useState<AccountInUse | null>(null);
  const going = useRef(false); // a second click can come before the render
  const used = sheet.deed === "signOut" ? sheet.account.workspaces : [];
  const workspaces = useRead(used.length ? "workspaces" : null, () => api<{ id: string; name: string }[]>("/api/workspaces"));
  const names = (workspaces.value ?? []).filter((w) => used.includes(w.id)).map((w) => w.name);

  const { deed } = sheet;
  const asksName = deed === "add" || deed === "rename", asksKey = deed === "add" || deed === "key";
  // An account that signs in falls back to its address; a key has none.
  const nameNeeded = deed === "add" || (deed === "rename" && account?.provider === OPENROUTER_ID && !account.first);
  const ready = !busy && (!asksKey || !!key.trim()) && (!nameNeeded || !!name.trim());

  async function run() {
    if (account === null) await addAccount({ provider: OPENROUTER_ID, name: name.trim(), apiKey: key.trim() });
    else if (deed === "rename") await changeAccount(account.id, { name: name.trim() });
    else if (deed === "key") await (account.first ? onFirstKey(key.trim()) : changeAccount(account.id, { apiKey: key.trim() }));
    else if (deed === "signOut") await onSignOut(account);
    else await removeAccount(account.id);
  }
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!ready || going.current) return;
    going.current = true;
    setBusy(true); setError(""); setHeld(null);
    try { await run(); onDone(); } catch (err) {
      setError(String((err as Error).message || err));
      setHeld(inUseOf(err));
      setBusy(false);
    } finally { going.current = false; }
  }
  async function toChat(chatId: string) {
    try {
      const chat = await loadArchiveChat(chatId);
      if (chat) openCodingChat(chatId, chat.workspaceId, { prior: closeSettings }); else setError(t("The chat no longer exists."));
    } catch (e) { setError(String((e as Error).message || e)); }
  }

  const label = account?.label ?? "", money = !account || account.provider === OPENROUTER_ID;
  const [title, action] = {
    add: [t("Add account"), t("Add")],
    rename: [t("Rename “{name}”", { name: label }), t("Save")],
    key: [t("Key of “{name}”", { name: label }), t("Save")],
    signOut: money ? [t("Remove the key of “{name}”?", { name: label }), t("Remove key")] : [t("Sign out “{name}”?", { name: label }), t("Sign out")],
    remove: [t("Remove “{name}”?", { name: label }), t("Remove")],
  }[deed];
  const link = "max-w-full truncate text-left font-medium underline decoration-dim/50 underline-offset-2 hover:decoration-current";
  return (
    <Modal onClose={busy ? () => {} : onClose} width={420} label={title} z="z-[70]">
      <form onSubmit={submit} className="space-y-3" data-account-sheet={deed}>
        <ModalTitle hint={deed === "remove" ? (money ? t("Its key is deleted.") : t("Its sign-in is deleted.")) : undefined}>{title}</ModalTitle>
        {asksName && (
          <label className="block text-[12.5px] text-dim">
            {t("Name")}
            <input autoFocus value={name} maxLength={ACCOUNT_NAME_MAX} placeholder={nameNeeded ? undefined : account?.address} onChange={(e) => setName(e.target.value)} autoComplete="off" data-account-name className={`${field} mt-1 w-full text-fg`} />
          </label>
        )}
        {asksKey && (
          <label className="block text-[12.5px] text-dim">
            {t("API key")}
            <input type="password" autoFocus={!asksName} value={key} placeholder="sk-or-…" onChange={(e) => setKey(e.target.value)} autoComplete="off" data-account-key className={`${field} mt-1 w-full text-fg`} />
          </label>
        )}
        {account && deed === "signOut" && (names.length > 0 || account.running > 0) && (
          <div className="space-y-0.5 text-[12.5px] text-dim [overflow-wrap:anywhere]" data-account-used>
            {names.length > 0 && <p>{t("Workspaces that use it: {names}", { names: names.length > 5 ? t("{names} and {n} more", { names: names.slice(0, 5).join(", "), n: names.length - 5 }) : names.join(", ") })}</p>}
            {account.running > 0 && <p>{t("Running with it now: {n}", { n: account.running })}</p>}
          </div>
        )}
        <Unread of={workspaces} name="account-workspaces" className="px-0" />
        {error && <Hint tone="danger">{error}</Hint>}
        {held && (
          <ul className="space-y-1 text-[12.5px]" data-account-held>
            {held.workspaces.map((w) => <li key={w.id}><button type="button" className={link} data-held-workspace={w.id} onClick={() => { onClose(); closeSettings(); openWorkspaceSettings(w.id); }}>{w.name || t("Workspace")}</button></li>)}
            {held.running.map((c) => <li key={c.chatId}>{!c.chatId ? c.title : <button type="button" className={link} data-held-chat={c.chatId} onClick={() => void toChat(c.chatId)}>{c.title || t("New chat")}</button>}</li>)}
          </ul>
        )}
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} disabled={busy} className={`${ghost} disabled:opacity-40`}>{t("Cancel")}</button>
          <button type="submit" disabled={!ready} data-account-do className={`${primary} ${deed === "remove" || deed === "signOut" ? "bg-danger!" : ""} disabled:opacity-40`}>{busy ? "…" : action}</button>
        </div>
      </form>
    </Modal>
  );
}
