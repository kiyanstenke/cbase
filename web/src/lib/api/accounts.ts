// Accounts of the providers: several per provider, one chosen per workspace. The lists of the contract
// `server/backend/electron/server/account/accounts-contract.js` stand here a second time (a client imports nothing of the server);
// web/test/accounts-binding.test.mjs pins them to it. The first account of a provider has the provider's own id, a further one its own.
//
// Empty is not unknown: an answer without `accounts` comes from a server that knows only the first ones. Nothing is asked with an account
// where the first one is meant, so such a server goes on answering.
import { api } from "./core.js";
import { PROVIDER, type Provider } from "./usage.js";

export const ACCOUNT_FIELDS = ["id", "provider", "first", "name", "label", "address", "plan", "connected", "workspaces", "running"] as const;
export const CHOICE_FIELDS = ["claude", "codex", "openrouter"] as const;
export const OTHER_FIELDS = ["id", "label"] as const;
export const IN_USE_FIELDS = ["workspaces", "running"] as const;
export const REFUSED_FIELDS = ["account", "error"] as const;
export const ACCOUNT_NAME_MAX = 80;
export const ACCOUNT_CODES = {
  known: "KEY_KNOWN", first: "FIRST_ACCOUNT", inUse: "ACCOUNT_IN_USE", unknown: "UNKNOWN_ACCOUNT", signedOut: "SIGNED_OUT",
} as const;
/** On /api/events: a choice was stored · an account was added, renamed, signed in or out, removed. */
export const CHOICE_EVENT = "workspace_accounts";
export const ACCOUNTS_EVENT = "accounts_changed";

export type Account = {
  id: string;
  provider: Provider;
  /** Cannot be removed, only signed out. */
  first: boolean;
  /** What the person typed; `label` is what every screen shows. */
  name: string; label: string; address: string; plan: string;
  connected: boolean;
  /** The workspaces that work with it, and how much runs with it now. */
  workspaces: string[]; running: number;
};
/** One account per provider: what the work of a workspace uses. */
export type AccountChoice = Record<Provider, string>;
/** Another account the person can choose while a chat waits (`others` of the wait view). */
export type OtherAccount = { id: string; label: string };
/** A sign-in the server has ended, because that account is connected already: whose, and the sentence with the name it is connected under. */
export type RefusedSignIn = { account: string; error: string };
/** Why an account is not removed yet (409 ACCOUNT_IN_USE). */
export type AccountInUse = { workspaces: { id: string; name: string }[]; running: { chatId: string; title: string }[] };

const obj = (x: unknown): Record<string, unknown> => (x && typeof x === "object" && !Array.isArray(x) ? (x as Record<string, unknown>) : {});
const rows = (x: unknown): Record<string, unknown>[] => (Array.isArray(x) ? x.map(obj) : []);
const str = (x: unknown): string => (typeof x === "string" ? x : "");

export function normAccount(raw: unknown): Account | null {
  const r = obj(raw), id = str(r.id), provider = PROVIDER.find((p) => p === r.provider);
  if (!id || !provider) return null;
  return {
    id, provider, first: r.first === true, name: str(r.name), label: str(r.label) || id, address: str(r.address), plan: str(r.plan),
    connected: r.connected === true, workspaces: Array.isArray(r.workspaces) ? r.workspaces.map(String) : [], running: typeof r.running === "number" ? r.running : 0,
  };
}
/** A provider the server says nothing about works with its first account. */
export function normChoice(raw: unknown): AccountChoice {
  const r = obj(raw);
  return { claude: str(r.claude) || "claude", codex: str(r.codex) || "codex", openrouter: str(r.openrouter) || "openrouter" };
}
export const normOthers = (raw: unknown): OtherAccount[] => rows(raw).map((r) => ({ id: str(r.id), label: str(r.label) || str(r.id) })).filter((o) => o.id);
/** What a refusal names, or null for any other failure. */
export function inUseOf(e: unknown): AccountInUse | null {
  const f = obj(e instanceof Error ? { ...e } : e);
  if (f.code !== ACCOUNT_CODES.inUse) return null;
  return {
    workspaces: rows(f.workspaces).map((w) => ({ id: str(w.id), name: str(w.name) })).filter((w) => w.id),
    running: rows(f.running).map((c) => ({ chatId: str(c.chatId), title: str(c.title) })).filter((c) => c.chatId || c.title), // work without a chat has only a title
  };
}

/** `undefined` for the first account: every route means that one when nothing is said. */
export const furtherAccount = (id: string | null | undefined): string | undefined => (!id || PROVIDER.includes(id as Provider) ? undefined : id);

const notThere = (e: unknown): boolean => (e as { httpStatus?: number })?.httpStatus === 404;
/** The accounts and the sign-ins that were refused. An older server has no list: then there is nothing to choose. */
export async function loadSignIns(): Promise<{ accounts: Account[]; refused: RefusedSignIn[] }> {
  try {
    const r = await api<{ accounts?: unknown; refused?: unknown }>("/api/accounts");
    return { accounts: rows(r.accounts).map(normAccount).filter((a): a is Account => !!a), refused: rows(r.refused).map((x) => ({ account: str(x.account), error: str(x.error) })).filter((x) => x.account && x.error) };
  } catch (e) { if (notThere(e)) return { accounts: [], refused: [] }; throw e; }
}
export const loadAccounts = async (): Promise<Account[]> => (await loadSignIns()).accounts;
const one = async (path: string, method: string, body: object): Promise<Account | null> =>
  normAccount((await api<{ account?: unknown }>(path, { method, body: JSON.stringify(body) })).account);
export const addAccount = (body: { provider: Provider; name?: string; apiKey?: string }) => one("/api/accounts", "POST", body);
export const changeAccount = (id: string, body: { name: string } | { apiKey: string }) => one(`/api/accounts/${encodeURIComponent(id)}`, "PATCH", body);
export async function removeAccount(id: string): Promise<void> { await api(`/api/accounts/${encodeURIComponent(id)}`, { method: "DELETE" }); }

export async function chooseAccount(workspaceId: string, provider: string, account: string): Promise<AccountChoice> {
  return normChoice((await api<{ accounts?: unknown }>(`/api/workspaces/${encodeURIComponent(workspaceId)}/accounts`, { method: "PUT", body: JSON.stringify({ provider, account }) })).accounts);
}
/** What a workspace works with; one that is gone (a remembered id) with the first accounts. */
export async function loadChoice(workspaceId: string): Promise<AccountChoice> {
  try { return normChoice((await api<{ accounts?: unknown }>(`/api/workspaces/${encodeURIComponent(workspaceId)}`)).accounts); }
  catch (e) { if (notThere(e)) return normChoice(null); throw e; }
}

/** `/api/providers` as the accounts of the workspace see it: connected, models, default. Without a workspace, or with one that is gone, the first ones. */
export async function loadProviders<T>(workspaceId: string | null | undefined, opts?: RequestInit): Promise<T> {
  if (workspaceId) {
    try { return await api<T>(`/api/providers?workspace=${encodeURIComponent(workspaceId)}`, opts); } catch (e) { if (!notThere(e)) throw e; }
  }
  return api<T>("/api/providers", opts);
}
