// The accounts of the providers: further ones beside the first (`provider_accounts`), which one a workspace has chosen
// (`workspace_accounts`), and under which one a CLI session last answered (`session_accounts`). Here are only rows; which
// account work uses is answered by providers/accounts.js, and by nothing else.
//
// AN ACCOUNT IS AN ID. The first account of a provider has the provider's own id (`claude`), lies where it always lay and needs
// no row: with one account all three tables stay empty. A further one is `<provider>-<8 hex>`. The first one gets a row (its
// name and what was last read of it) at the moment there is a second.
//
// `api_key` belongs to further OpenRouter accounts only: the first key stays in `providers.openrouter`, where an older release
// looks for it. It leaves this file through `providerAccountKey` alone; every other reader sees only `hasKey`.
//
// `seen` is what was last read of an account (`{ address, plan, org, kind, connected, at }`, for the first one also `others`) —
// for DISPLAY and for the models a kind may run, never a reason to refuse a start. The kind of a further account stands here and
// not in a setting `account_kind_<id>`: providerIdentifiers() (provider.js) reads those keys as provider names, and the migration
// at the start deletes what is no provider. For the same reason a further account never gets a row in `providers`.
//
// A choice may name an account that is gone (a database put back from a backup): it is returned as it is. Whoever starts work
// says so then; falling back to another account would spend the wrong one.
//
// Also here: the column `account` on `usage_events` (whose consumption it was) and on `active_runs` (what a turn that dies with the
// process ran with). '' in both: written before there was the column, or nobody said — the first account.
import { db, inOneTransaction } from "./db.js";
import { parseJson } from "./_util.js";

function initAccountsSchema() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS provider_accounts (
      id TEXT PRIMARY KEY,
      provider TEXT NOT NULL,
      name TEXT NOT NULL DEFAULT '',
      api_key TEXT NOT NULL DEFAULT '',
      seen TEXT NOT NULL DEFAULT '{}',
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS workspace_accounts (
      workspace_id TEXT NOT NULL,
      provider TEXT NOT NULL,
      account TEXT NOT NULL,
      PRIMARY KEY (workspace_id, provider)
    );
    CREATE TABLE IF NOT EXISTS session_accounts (
      session TEXT PRIMARY KEY,
      account TEXT NOT NULL
    );
  `);
  const has = (table) => db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === "account");
  if (!has("usage_events")) db.exec("ALTER TABLE usage_events ADD COLUMN account TEXT NOT NULL DEFAULT ''");
  if (!has("active_runs")) db.exec("ALTER TABLE active_runs ADD COLUMN account TEXT NOT NULL DEFAULT ''");
}

// ── The id ──────────────────────────────────────────────────────────────────────────────────────
const ID = /^([a-z]+)(-[0-9a-f]{8})?$/;
/** `{ provider, first }` of an account id, null for anything else (an id becomes a folder name: nothing else gets through). */
function accountParts(id) {
  const m = ID.exec(String(id ?? ""));
  return m ? { provider: m[1], first: !m[2] } : null;
}

// ── The accounts ────────────────────────────────────────────────────────────────────────────────
const COLS = "id, provider, name, api_key <> '' AS hasKey, seen, created_at AS createdAt";
const accountRow = (r) => {
  if (!r) return null;
  const seen = parseJson(r.seen, {});
  return { ...r, hasKey: !!r.hasKey, first: r.id === r.provider, seen: seen && typeof seen === "object" && !Array.isArray(seen) ? seen : {} };
};
/** The rows of a provider: the first account's (if it has one), then the further ones, oldest first. */
const providerAccounts = (provider) =>
  db.prepare(`SELECT ${COLS} FROM provider_accounts WHERE provider = ? ORDER BY id <> provider, created_at, rowid`).all(String(provider)).map(accountRow);
const providerAccount = (id) => accountRow(db.prepare(`SELECT ${COLS} FROM provider_accounts WHERE id = ?`).get(String(id)));
/** The key of a further OpenRouter account, "" without one. Goes to the connector and nowhere else. */
const providerAccountKey = (id) => String(db.prepare("SELECT api_key FROM provider_accounts WHERE id = ?").get(String(id))?.api_key || "");

/** A further account. The first one gets its row in the same step (see the head): with `firstSeen`, what is known of it now. */
function addProviderAccount({ id, name = "", apiKey = "", seen = {}, firstSeen = {}, createdAt = Date.now() }) {
  const parts = accountParts(id);
  if (!parts || parts.first) throw new Error(`addProviderAccount: no id of a further account: ${id}`);
  const add = db.prepare("INSERT INTO provider_accounts (id, provider, name, api_key, seen, created_at) VALUES (?, ?, ?, ?, ?, ?)");
  inOneTransaction(() => {
    if (!providerAccount(parts.provider)) add.run(parts.provider, parts.provider, "", "", JSON.stringify(firstSeen || {}), createdAt);
    add.run(id, parts.provider, String(name || ""), String(apiKey || ""), JSON.stringify(seen || {}), createdAt);
  });
  return providerAccount(id);
}
/** Change what is given (`name`, `apiKey`, `seen` whole); an account without a row stays without one. Returns whether there was one. */
function changeProviderAccount(id, { name, apiKey, seen } = {}) {
  const set = Object.entries({ name, api_key: apiKey, seen: seen === undefined ? undefined : JSON.stringify(seen || {}) }).filter(([, v]) => v !== undefined);
  if (!set.length) return Boolean(providerAccount(id));
  return db.prepare(`UPDATE provider_accounts SET ${set.map(([c]) => `${c} = ?`).join(", ")} WHERE id = ?`).run(...set.map(([, v]) => String(v)), String(id)).changes > 0;
}
/**
 * Take a further account away, unless a workspace has chosen it: the check and the deletion are ONE step, a choice that comes
 * later finds no such account. Returns `{ deleted, workspaces: [{ id, name }] }`. The row of the first one stays.
 */
function deleteProviderAccount(id) {
  if (accountParts(id)?.first !== false) throw new Error(`deleteProviderAccount: no id of a further account: ${id}`);
  return inOneTransaction(() => {
    const workspaces = workspacesOfAccount(id);
    if (workspaces.length) return { deleted: false, workspaces };
    return { deleted: db.prepare("DELETE FROM provider_accounts WHERE id = ?").run(id).changes > 0, workspaces };
  });
}

// ── The choice of a workspace ───────────────────────────────────────────────────────────────────
/** The account a workspace has chosen for a provider, "" without a choice (= the first). */
const workspaceAccount = (workspaceId, provider) =>
  String(db.prepare("SELECT account FROM workspace_accounts WHERE workspace_id = ? AND provider = ?").get(String(workspaceId), String(provider))?.account || "");
/**
 * Store a choice; the first account = no row. Returns "changed", "same" (it was the choice already: nobody is woken a second
 * time) or "unknown" (no such account of this provider — also one that has just been removed; nothing is written).
 */
function setWorkspaceAccount(workspaceId, provider, account) {
  const parts = accountParts(account);
  if (!parts || parts.provider !== provider || (!parts.first && !providerAccount(account))) return "unknown";
  if ((workspaceAccount(workspaceId, provider) || provider) === account) return "same";
  if (parts.first) db.prepare("DELETE FROM workspace_accounts WHERE workspace_id = ? AND provider = ?").run(String(workspaceId), provider);
  else {
    db.prepare(`INSERT INTO workspace_accounts (workspace_id, provider, account) VALUES (?, ?, ?)
                ON CONFLICT(workspace_id, provider) DO UPDATE SET account = excluded.account`).run(String(workspaceId), provider, account);
  }
  return "changed";
}
/** Which workspaces work with this account — `[{ id, name }]`; for the first one those that chose no other. */
function workspacesOfAccount(account) {
  const parts = accountParts(account);
  if (!parts) return [];
  return db.prepare(`SELECT w.id, w.name FROM workspaces w LEFT JOIN workspace_accounts c ON c.workspace_id = w.id AND c.provider = ?
                     WHERE COALESCE(c.account, ?) = ? ORDER BY w.created_at, w.rowid`).all(parts.provider, parts.provider, account).map((r) => ({ ...r }));
}

// ── Under which account a session last answered ─────────────────────────────────────────────────
/** "" = nothing noted: the first account. */
const sessionAccount = (session) => String(db.prepare("SELECT account FROM session_accounts WHERE session = ?").get(String(session))?.account || "");
/** Noted only for a further account and that of a machine (providers/accounts.js machineAccount), or where something is noted already: with one account the table stays empty. */
function noteSessionAccount(session, account) {
  const parts = accountParts(account);
  if (!session || !(parts || String(account).includes("@"))) return;
  if (parts?.first && !sessionAccount(session)) return;
  db.prepare("INSERT INTO session_accounts (session, account) VALUES (?, ?) ON CONFLICT(session) DO UPDATE SET account = excluded.account").run(String(session), String(account));
}
/** The session is gone (chats/sessions.js). */
const forgetSessionAccount = (session) => { db.prepare("DELETE FROM session_accounts WHERE session = ?").run(String(session)); };

export {
  accountParts, addProviderAccount, changeProviderAccount, deleteProviderAccount, forgetSessionAccount, initAccountsSchema, noteSessionAccount,
  providerAccount, providerAccountKey, providerAccounts, sessionAccount, setWorkspaceAccount, workspaceAccount, workspacesOfAccount,
};
