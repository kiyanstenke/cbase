// The accounts of the three providers: list, add, rename, replace a key, remove. The contract — paths, fields, codes — stands in
// accounts-contract.js; the choice of a workspace is a route of workspaces/. In the ROUTES of server.js; closed for a project
// container (the fence knows no row of it).
//
// REMOVAL, in this order, each step for a reason:
//   1. the ROW, in the same step as the check that nobody uses it (no `await` in between): a workspace that chooses the account now
//      finds none, and a start finds a signed-out one. Signing out first would leave a chosen account without a login;
//   2. what must not outlive it for the FIRST account: its name in the settings folder the Claude runs share (usage.js), its rollouts in
//      the common sessions folder (connectors/codex-account.js);
//   3. the CLI's own logout, in the account's own folders — it revokes the login;
//   4. the folders (account-folders.js), the Codex homes in the projects, what was measured of it.
// A step after the first that fails is named in the log with its folder; the account is gone all the same, and nothing clears such a
// folder by itself.
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

import { DIRS } from "../app-state.js";
import { T } from "../i18n.js";
import { NEXT, readBody, send } from "../runtime/http.js";
import * as store from "../store.js";
import { createAccountFolders, readLogin, removeAccountFolders, usableLoginFolder } from "../providers/account-folders.js";
import { accountProvider, accountsOf, isFirstAccount, newAccountId, openRouterKey, severalOf } from "../providers/accounts.js";
import { isProviderId, runningWith } from "../providers/index.js";
import { cleanCodexEnv, codexBin } from "../providers/connectors/codex.js";
import { codexAccountBegins, forgetCodexAccount } from "../providers/connectors/codex-account.js";
import { removeCodexHomes, removeCodexLogin } from "../providers/connectors/codex-home.js";
import { forgetCodexLimits } from "../providers/connectors/codex-limits.js";
import { ACCOUNT_CODES, ACCOUNT_NAME_MAX } from "./accounts-contract.js";
import { accountView, accountsChanged, readAccount } from "./account-status.js";
import { claudeAuth, forgetUsage, marksOf, rememberRemoved, usageInMemory } from "./usage.js";
import { OPENROUTER_ID, PROVIDER } from "./usage-contract.js";
import { forgetCredit } from "./usage-report.js";

const refuse = (res, status, error, more = {}) => send(res, status, { error, ...more });
const unknown = (res) => refuse(res, 404, T("There is no such account."), { code: ACCOUNT_CODES.unknown });

/**
 * The account a request names, for the routes that were there before: nothing = the first one of `provider`. Another one, or anything that
 * is no account of it, is answered with 404 — never with the first one's numbers. Returns the id, or null when it has answered.
 */
export function accountOfRequest(res, provider, value) {
  if (value === undefined || value === null) return provider;
  if (accountsOf(provider).includes(value)) return value;
  unknown(res);
  return null;
}

/** `codex logout` for a further account; `{ ok, output }`. */
export const signOutCodex = (account) => new Promise((resolve) => {
  if (!usableLoginFolder(account)) return resolve({ ok: true, output: "" });
  execFile(codexBin(), ["logout"], { timeout: 15_000, env: cleanCodexEnv(account) }, (err, stdout, stderr) => {
    const output = `${stdout || ""}${stderr || ""}`.trim();
    try { removeCodexLogin(account); resolve({ ok: !err, output }); } catch (e) { resolve({ ok: false, output: `${output}\n${e?.message || e}`.trim() }); }
  });
});

const nameOf = (value) => (typeof value === "string" ? value.trim() : null);
/** Why a name cannot be stored, "" when it can. */
function nameRefusal(name, { needed = false } = {}) {
  if (name === null) return T("The name of an account must be a text.");
  if (needed && !name) return T("Give the account a name.");
  return name.length > ACCOUNT_NAME_MAX ? T`The name of an account has at most ${String(ACCOUNT_NAME_MAX)} characters.` : "";
}
const keyOf = (value) => (typeof value === "string" ? value.trim() : "");
const keyTaken = (key, but = "") => accountsOf(OPENROUTER_ID).some((a) => a !== but && openRouterKey(a) === key);
const known = (res) => refuse(res, 409, T("This key is already connected."), { code: ACCOUNT_CODES.known });

async function add(req, res) {
  const b = await readBody(req);
  if (!isProviderId(b.provider)) return refuse(res, 400, T("Unknown provider"));
  const { provider } = b, withKey = provider === OPENROUTER_ID, name = b.name === undefined ? "" : nameOf(b.name), apiKey = keyOf(b.apiKey);
  const why = nameRefusal(name, { needed: withKey });
  if (why) return refuse(res, 400, why);
  if (!withKey && b.apiKey !== undefined) return refuse(res, 400, T("Accounts of this provider sign in; they take no key."));
  if (withKey && !apiKey) return refuse(res, 400, T("The key is empty."));
  if (withKey && keyTaken(apiKey)) return known(res);
  // What the first one says of itself, while the file all Claude runs share still names it — afterwards it names whoever ran last.
  let firstSeen = {};
  if (!severalOf(provider)) {
    firstSeen = await readAccount(provider);
    if (provider === "claude") { try { usageInMemory(); } catch { /* only its name is noted with it */ } }
  }
  if (withKey && keyTaken(apiKey)) return known(res); // asked again: another request may have been here meanwhile
  const id = newAccountId(provider);
  if (!withKey) createAccountFolders(id);
  try { store.addProviderAccount({ id, name, apiKey, seen: { connected: withKey }, firstSeen }); }
  catch (e) { if (!withKey) removeAccountFolders(id); throw e; }
  accountsChanged();
  return send(res, 201, { account: accountView(id) });
}

async function change(req, res, id) {
  const b = await readBody(req);
  const provider = accountProvider(id), change = {};
  if (b.name === undefined && b.apiKey === undefined) return refuse(res, 400, T("Nothing to change was named."));
  const name = b.name === undefined ? undefined : nameOf(b.name);
  if (name !== undefined) {
    const why = nameRefusal(name, { needed: provider === OPENROUTER_ID && !isFirstAccount(id) });
    if (why) return refuse(res, 400, why);
    change.name = name;
  }
  if (b.apiKey !== undefined) {
    if (provider !== OPENROUTER_ID) return refuse(res, 400, T("Accounts of this provider sign in; they take no key."));
    if (isFirstAccount(id)) return refuse(res, 400, T("The key of the first account is changed in the provider's own settings."));
    change.apiKey = keyOf(b.apiKey);
    if (!change.apiKey) return refuse(res, 400, T("The key is empty."));
    if (keyTaken(change.apiKey, id)) return known(res);
  }
  if (!accountsOf(provider).includes(id)) return unknown(res); // removed while the body was read
  if (!store.changeProviderAccount(id, change)) return refuse(res, 400, T("The only account of a provider needs no name."));
  if (change.apiKey) { forgetCredit(id); store.changeProviderAccount(id, { seen: { ...store.providerAccount(id).seen, connected: true } }); }
  accountsChanged();
  return send(res, 200, { account: accountView(id) });
}

// What runs with an account, one entry per chat; work without a chat is one entry of its own.
const runningView = (id) => [...new Set(runningWith(id).map((r) => r.chatId))]
  .map((chatId) => ({ chatId, title: (chatId && store.getChat(chatId)?.title) || (chatId ? T("Untitled") : T("Work in the background")) }));

async function remove(res, id) {
  if (isFirstAccount(id)) return refuse(res, 400, T("The first account of a provider cannot be removed, only signed out."), { code: ACCOUNT_CODES.first });
  const provider = accountProvider(id), running = runningView(id), marks = provider === "claude" ? marksOf(id) : [];
  const { deleted, workspaces } = running.length ? { deleted: false, workspaces: store.workspacesOfAccount(id) } : store.deleteProviderAccount(id);
  if (!deleted && (running.length || workspaces.length)) return refuse(res, 409, T("The account is still in use."), { code: ACCOUNT_CODES.inUse, workspaces, running });
  if (!deleted) return unknown(res);
  rememberRemoved(marks);
  if (provider === "codex") codexAccountBegins();
  const step = async (what, fn) => { try { await fn(); } catch (e) { console.error(`[accounts] ${id} is removed, but ${what} is left: ${e?.message || e}`); } };
  if (provider === "claude" && (readLogin(id) || (process.platform === "darwin" && usableLoginFolder(id)))) await step("its login may still be valid", async () => { const { err } = await claudeAuth(["auth", "logout"], id); if (err) throw err; });
  if (provider === "codex") {
    await step("its login may still be valid", async () => { const { ok, output } = await signOutCodex(id); if (!ok) throw new Error(output); });
    await step("a Codex home in a project", () => {
      let projects = [];
      try { projects = fs.readdirSync(path.join(DIRS.data, "projects")); } catch { /* none */ }
      const failed = removeCodexHomes(id, projects);
      if (failed.length) throw new Error(failed.join("; "));
    });
    forgetCodexAccount(id);
    forgetCodexLimits(id);
  }
  await step("a folder of its login", () => removeAccountFolders(id));
  if (provider === "claude") forgetUsage(id);
  if (provider === OPENROUTER_ID) forgetCredit(id);
  accountsChanged();
  return send(res, 200, { ok: true });
}

export async function accountsRoutes({ req, res, p, m }) {
  if (p === "/api/accounts" && m === "GET") {
    const ids = PROVIDER.flatMap((provider) => accountsOf(provider));
    const now = await Promise.all(ids.map((id) => readAccount(id)));
    // One that was removed while its login was read is not listed.
    return send(res, 200, { accounts: ids.map((id, i) => [id, now[i]]).filter(([id]) => accountsOf(accountProvider(id)).includes(id)).map(([id, seen]) => accountView(id, seen)) });
  }
  if (p === "/api/accounts" && m === "POST") return add(req, res);
  const one = /^\/api\/accounts\/([^/]+)$/.exec(p);
  if (one && ["PATCH", "DELETE"].includes(m)) {
    const id = one[1], provider = accountProvider(id);
    if (!provider || !accountsOf(provider).includes(id)) return unknown(res);
    return m === "PATCH" ? change(req, res, id) : remove(res, id);
  }
  return NEXT;
}
