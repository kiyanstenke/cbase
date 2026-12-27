"use client";

// The accounts of the providers as the pages read them (routes and shapes: lib/api/accounts.ts). The server says on /api/events when
// something about them changed; what stands here follows by itself.
import { useCallback, useEffect } from "react";
import {
  ACCOUNTS_EVENT, CHOICE_EVENT, loadAccounts, loadChoice, loadProviders, normChoice, subscribeGlobalEvents,
  type Account, type AccountChoice, type GlobalEvent, type Provider,
} from "@/lib/api";
import { useRead, type Read } from "@/lib/useRead";

/** Every account with its state. Reads each login on the server: for settings and sign-in, nothing polls it. */
export function useAccounts(): Read<Account[]> {
  const read = useRead("accounts", loadAccounts), { load } = read;
  useEffect(() => subscribeGlobalEvents((evt) => { if (evt.type === ACCOUNTS_EVENT || evt.type === CHOICE_EVENT) void load(); }), [load]);
  return read;
}
/** The accounts of a provider if there is something to choose, otherwise none. */
export function severalOf(accounts: Account[] | null, provider: Provider): Account[] {
  const mine = (accounts ?? []).filter((a) => a.provider === provider);
  return mine.length > 1 ? mine : [];
}

/** What a workspace works with; `null` = not known (yet). Another workspace keeps the answer of the one before until its own is
 *  here: most work with the same accounts. */
export function useAccountChoice(workspaceId: string | null, known = true): { choice: AccountChoice | null; read: Read<AccountChoice> } {
  const read = useRead<AccountChoice>(known ? workspaceId ?? "" : null, async () => (workspaceId ? loadChoice(workspaceId) : normChoice(null)), "choice");
  const { load, change, reason } = read;
  useEffect(() => subscribeGlobalEvents((evt) => {
    if (evt.type === CHOICE_EVENT && evt.workspaceId === workspaceId) change(normChoice(evt.accounts));
    else if (evt.type === "init") void load();
  }), [workspaceId, change, load]);
  // Not read: once more in a while, and when the window comes back.
  useEffect(() => {
    if (!reason) return;
    const again = () => void load(), timer = setInterval(again, 15_000);
    window.addEventListener("focus", again);
    return () => { clearInterval(timer); window.removeEventListener("focus", again); };
  }, [reason, load]);
  return { choice: read.value ?? (reason ? null : read.old), read };
}

/** The providers with their models as the accounts of the workspace see them (`loadProviders`), for every model picker. */
export function useProviders<T>(workspaceId: string | null | undefined, reading = true): Read<T> {
  const read = useRead<T>(reading ? `providers ${workspaceId ?? ""}` : null, () => loadProviders<T>(workspaceId), "providers");
  const { load } = read;
  const changed = useCallback((evt: GlobalEvent) => evt.type === ACCOUNTS_EVENT || (evt.type === CHOICE_EVENT && evt.workspaceId === workspaceId), [workspaceId]);
  useEffect(() => (reading ? subscribeGlobalEvents((evt) => { if (changed(evt)) void load(); }) : undefined), [reading, changed, load]);
  return { ...read, value: read.value ?? (read.reason ? null : read.old) };
}
