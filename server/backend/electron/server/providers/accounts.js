// WHICH ACCOUNT does this work use? One function answers, `accountFor`; everything that starts something asks it once per START
// (turn, agent turn, one-off call, new shell) and hands the id on. A leaf: `store.js`, the contract of the providers and
// account-folders.js; it never imports index.js.
//
// The rules, in full:
//   - An account is an id (store/accounts.js): the first one is the provider's own id, a further one `<provider>-<8 hex>`.
//   - A workspace may carry one choice per provider. No choice = the first account. Nothing else decides, and nothing falls back:
//     a choice that is signed out, or gone, is still the choice.
//   - The answer holds until the process or engine turn it was given to ends. Whoever asks again in the middle splits a turn.
//   - A CLI on a connected machine uses the sign-in of that machine: `<provider>@<machine>` (machineAccount). It is no choice, has no row
//     and no folder here; runs/place-account.js says when it is the one.
//   - Nothing is ever refused because of `seen`: it is what was last read, for display. Whether an account can work is read from its
//     login at that moment (`accountUsable`).
import crypto from "node:crypto";

import { PROVIDER } from "../account/usage-contract.js";
import * as store from "../store.js";
import { T } from "../i18n.js";
import { readLogin } from "./account-folders.js";

export { configFolder, loginFolder } from "./account-folders.js";

const NAMES = Object.freeze({ claude: "Claude", codex: "Codex", openrouter: "OpenRouter" });

export const firstAccount = (provider) => provider;
/** Is this the first account of its provider? "" and nothing count as the first: nobody said otherwise. */
export const isFirstAccount = (id) => !id || PROVIDER.includes(id);
/** The provider of an account id, "" when it is none. */
export const accountProvider = (id) => { const p = ON_MACHINE.exec(String(id ?? ""))?.[1] || store.accountParts(id)?.provider; return PROVIDER.includes(p) ? p : ""; };

// The id is none of the store (accountParts says null): it can be no choice and names no folder.
const ON_MACHINE = /^([a-z]+)@(.*)$/s;
/** The account a CLI of this provider is signed in with on a connected machine, whichever that is. */
export const machineAccount = (provider, machineId) => `${provider}@${machineId}`;
/** The machine of such an id, null for every account of this server. */
export const machineOfAccount = (id) => ON_MACHINE.exec(String(id ?? ""))?.[2] ?? null;
/** What kind it is, as far as the CLI there says (machine/checks.js), in the words of the CLI here; "" = unknown. It decides which models run there. */
export function machineAccountKind(id) {
  const said = store.getMachine(machineOfAccount(id))?.checks?.cli?.[accountProvider(id)]?.account;
  return { ChatGPT: "chatgpt", "API key": "apikey" }[said] || "";
}
/** Did this session last answer under the account of a machine? Its file, also once it is back here, tells of that one's limits. */
export function ledOnMachine(session) { try { return machineOfAccount(store.sessionAccount(session)) !== null; } catch { return false; } }

/** Every account of a provider: the first, then the further ones, oldest first. */
export function accountsOf(provider) {
  let rows = [];
  // Without a database (a connector on its own) there is one account. Every OTHER read error goes up: "busy" is not "only one".
  try { rows = store.providerAccounts(provider); } catch (e) { if (!(e instanceof TypeError) && !/no such table/i.test(String(e?.message || ""))) throw e; }
  return [provider, ...rows.filter((r) => !r.first).map((r) => r.id)];
}
export const severalOf = (provider) => accountsOf(provider).length > 1;

/**
 * The account work of this origin uses. The first origin that is given counts: `workspaceId`, `chatId` (its workspace),
 * `projectId` (its workspace). A dangling choice is returned as it is. Without an origin it is the first account — right as long as
 * there is only one, a mistake of the caller as soon as there are several: then the log names it, once per place.
 */
export function accountFor({ workspaceId = null, chatId = null, projectId = null, provider } = {}) {
  const ws = workspaceOf({ workspaceId, chatId, projectId });
  if (!ws) {
    if (!chatId && !projectId) withoutOrigin(provider);
    return firstAccount(provider);
  }
  return store.workspaceAccount(ws, provider) || firstAccount(provider);
}
/** The workspace of an origin (the first that is given counts), null without one or when it is gone. */
export const workspaceOf = ({ workspaceId = null, chatId = null, projectId = null } = {}) =>
  workspaceId || (chatId ? store.getChat(String(chatId))?.workspaceId : projectId ? store.getProject(String(projectId))?.workspaceId : null) || null;
// The files a start passes through on its way here: the place that has to name the origin is the one before them.
const PASSED = /\/providers\/(?:accounts|index|account-environment|running)\.js|\/connectors\//;
const named = new Set();
function withoutOrigin(provider) {
  try { if (!severalOf(provider)) return; } catch { return; } // the store is not open yet
  const way = String(new Error().stack || "").split("\n").slice(3);
  const place = (way.find((line) => !PASSED.test(line)) || way[0] || "").trim();
  if (named.has(place)) return;
  named.add(place);
  console.warn(`[accounts] a start of ${provider} names no workspace, chat or project — it uses the first account (${place})`);
}
/** The account per provider a workspace works with — `{ claude, codex, openrouter }`, always all three. */
export const workspaceAccounts = (workspaceId) => Object.fromEntries(PROVIDER.map((p) => [p, accountFor({ workspaceId, provider: p })]));

// ── A further account ───────────────────────────────────────────────────────────────────────────
export function newAccountId(provider) {
  for (;;) {
    const id = `${provider}-${crypto.randomBytes(4).toString("hex")}`;
    if (!store.providerAccount(id)) return id;
  }
}

/** The key of an OpenRouter account, "" without one. It goes to the connector and never into an answer. */
export const openRouterKey = (id) => String(store.openRouterAccess(id).apiKey || "");

/**
 * Can this account work right now — read from its login (or key), never from what was remembered: a remembered state would go on
 * refusing somebody who has just signed in. null = unknown, and unknown starts. The first account of Claude and Codex is always
 * unknown here: nothing is refused for it that was not refused before there were several.
 */
export function accountUsable(id) {
  const provider = accountProvider(id);
  if (provider === "openrouter") return Boolean(openRouterKey(id));
  if (isFirstAccount(id) || machineOfAccount(id) !== null) return null; // what a machine says of its sign-in: machines/gate.js
  if (!store.providerAccount(id)) return false; // gone, even where its folder was left behind
  const login = readLogin(id);
  if (provider === "codex") return Boolean(login?.tokens || login?.OPENAI_API_KEY);
  // On a Mac the CLI keeps the login in the keychain, under a service of its own per login folder: no file says nothing.
  if (provider === "claude") return login?.claudeAiOauth?.accessToken ? true : process.platform === "darwin" ? null : false;
  return false;
}

/**
 * The other accounts of this one's provider that somebody could choose now — `[{ id, label }]`, [] with one account. For the wait
 * at a limit: the button on it, and whether waiting for a choice makes sense at all. Where the login does not say whether it is
 * there, what was last read counts, and without that the account is offered (the choice itself looks again). [] for the account of a
 * machine: a choice here changes nothing there.
 */
export const otherAccounts = (id) => (machineOfAccount(id) !== null ? [] : accountsOf(accountProvider(id))).filter((a) => a !== id && (accountUsable(a) ?? seenOf(a).connected ?? true))
  .map((a) => ({ id: a, label: accountLabel(a) }));

// ── What a screen shows ─────────────────────────────────────────────────────────────────────────
/** What was last read of an account (store/accounts.js `seen`); `{}` when nothing was. */
export const seenOf = (id) => store.providerAccount(id)?.seen || {};
/** Note what was read, field by field. The first account keeps nothing as long as it is the only one. */
export function noteSeen(id, fields) {
  const before = store.providerAccount(id);
  if (!before) return;
  const seen = { ...before.seen, ...fields };
  if (JSON.stringify(seen) !== JSON.stringify(before.seen)) store.changeProviderAccount(id, { seen });
}
const word = (plan) => (plan ? plan[0].toUpperCase() + plan.slice(1) : "");
const same = (text) => text.toLowerCase();
/**
 * The ONE name of an account, on every screen: what the person typed, the address of the login, "<Provider> <n>". Two accounts of a
 * provider never have the same: one address can be signed in with a plan of its own and with that of a team, and whoever chooses must know
 * whose quota it is. Then the plan stands behind it, else the organisation, else a number.
 * `now`: what was just read of this account, where that is newer than `seen`.
 */
export function accountLabel(id, now = null) {
  const machine = machineOfAccount(id);
  if (machine !== null) return T`sign-in on ${store.getMachine(machine)?.name || "?"}`;
  const provider = accountProvider(id), ids = accountsOf(provider);
  if (!ids.includes(id)) return NAMES[provider] || String(id);
  const all = ids.map((a, i) => {
    const row = store.providerAccount(a), seen = (a === id && now) || row?.seen || {};
    return { id: a, name: row?.name || seen.address || `${NAMES[provider]} ${i + 1}`, more: [word(seen.plan), seen.orgName || ""] };
  });
  const taken = new Set();
  for (const a of all) {
    const twins = all.filter((b) => same(b.name) === same(a.name));
    const by = twins.length > 1 ? [0, 1].find((k) => new Set(twins.map((b) => same(b.more[k]))).size === twins.length) : undefined;
    const text = by !== undefined && a.more[by] ? `${a.name} · ${a.more[by]}` : a.name;
    let label = text;
    for (let n = 2; taken.has(same(label)); n++) label = `${text} (${n})`;
    if (a.id === id) return label;
    taken.add(same(label));
  }
  return id;
}
