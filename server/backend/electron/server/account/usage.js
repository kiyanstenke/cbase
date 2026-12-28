// Usage and credit of a Claude account: credentials (keychain, credentials file, refresh), usage cache with
// backoff, requestClaudeUsage, fetchUsageLimits. One state per account id (providers/accounts.js) — `stateOf` —, without an
// id the first account. A further one is read from its own login folder alone and never answers with the first one's.

import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { cleanClaudeEnv } from "../claude.js";
import * as limits from "../limits.js";
import * as store from "../store.js";
import { T } from "../i18n.js";
import { configFolder, loginFolder, readLogin, usableLoginFolder } from "../providers/account-folders.js";
import { accountLabel, accountsOf, isFirstAccount, noteSeen, seenOf } from "../providers/accounts.js";

const FIRST = "claude";
/** Everything known of one account, in memory. */
const states = new Map();
function stateOf(id) {
  if (!states.has(id)) {
    states.set(id, {
      id,
      cache: { at: 0, data: null, account: "" },
      persisted: null, // the raw text last read FROM app_settings — see the comment in `fetchUsageLimits`
      backoff: { until: 0, account: "" }, // after a 429, do not query the endpoint again for a while
      lastCredential: undefined, // what the last search found (null = nothing, undefined = never searched)
      signedIn: null, // { name, token, expiresAt, mark }, see accountOf
      file: { state: "", mark: null }, // what its `.claude.json` said last, see cliAccount
      refreshAt: 0, refreshInflight: null,
    });
  }
  return states.get(id);
}
// The first account's settings keep the names they always had.
const setting = (name, id) => (isFirstAccount(id) ? name : `${name}:${id}`);

// ── Usage limits (claude.ai subscription) ─────────────────────────────────────────────
// Calls `claude auth …` (status/logout) for an account. Callback-based execFile → promise. Without a login folder nothing is started
// for a further account: it is signed out, whatever a container has made of the place.
function claudeAuth(args, account = FIRST) {
  if (!isFirstAccount(account) && !usableLoginFolder(account)) return Promise.resolve({ err: new Error(`no login folder of ${account}`), stdout: "{\"loggedIn\":false}", stderr: "" });
  return new Promise((resolve) => {
    // Call without the .env token/API key — otherwise the status does not reflect the real
    // keychain login.
    execFile(process.env.CLAUDE_BIN || "claude", args, { timeout: 15_000, env: cleanClaudeEnv(account) }, (err, stdout, stderr) => {
      resolve({ err, stdout: String(stdout || ""), stderr: String(stderr || "") });
    });
  });
}

// Reads Claude Code's OAuth token and queries the usage endpoint (5 h / 7 day windows). 60 s cache — the top
// navigation polls regularly. The last successful value is PERSISTED in app_settings: the endpoint likes to answer
// 429 (rate limit), and right after a restart the cache would otherwise be empty → the ring would be missing for
// minutes. Slightly stale utilization is better than none.
//
// Value and pause belong to the ACCOUNT they were measured with (`account`, see `accountOf`): with another account, or
// signed out, neither counts — otherwise the usage of an account at its limit would stand over the one that was signed in
// because of it, and the credit gate would hold its chats. A state without a mark (stored before there was one) is
// nobody's in particular and keeps serving until a measurement replaces it.
// Claude Code's credentials: token PLUS expiry. The OAuth token only lives for a few hours — without knowing
// the expiry the server would happily send a dead token and the usage ring would disappear (HTTP 401).
function parseClaudeCredential(raw) {
  try {
    const oauth = (typeof raw === "string" ? JSON.parse(raw) : raw)?.claudeAiOauth;
    if (!oauth?.accessToken) return null;
    return { token: oauth.accessToken, expiresAt: Number(oauth.expiresAt) || 0 };
  } catch { return null; }
}
// The keychain service of a further account: the CLI adds the hash of the login folder it is given (read in 2.1.354).
const keychainService = (account) => (isFirstAccount(account) ? "Claude Code-credentials"
  : `Claude Code-credentials-${crypto.createHash("sha256").update(loginFolder(account).normalize("NFC")).digest("hex").slice(0, 8)}`);
function keychainCredential(account) {
  return new Promise((resolve) => {
    if (process.platform !== "darwin") return resolve(null);
    // SEVERAL entries can live under this service: one holds only MCP logins (`mcpOAuth`),
    // another the account token (`claudeAiOauth`). Without `-a`, `security` returns the first
    // one it finds — which may be the one without the account token. So first ask for the
    // signed-in user's account specifically, then without an account filter.
    let user = process.env.USER || "";
    try { user = os.userInfo().username || user; } catch {}
    const accounts = [user, ""].filter((value, index, all) => value !== undefined && all.indexOf(value) === index);
    const attempt = (index) => {
      if (index >= accounts.length) return resolve(null);
      const args = ["find-generic-password", "-w", "-s", keychainService(account)];
      if (accounts[index]) args.push("-a", accounts[index]);
      execFile("security", args, { timeout: 5_000 }, (err, stdout) => {
        const cred = err ? null : parseClaudeCredential(stdout);
        if (cred) return resolve(cred);
        attempt(index + 1);
      });
    };
    attempt(0);
  });
}
/**
 * What of a Claude login is not the login file of a further account (removal.js deletes that): the file of the first one, the name, and on a Mac the
 * keychain entry. Without the CLI and without reading an entry. The service of a further account carries the hash of its own folder, so there it is this
 * login and no other. The first account's entry stays: it is the one the person's own Claude Code uses, and several can lie under its service.
 */
async function dropClaudeLogin(account) {
  if (isFirstAccount(account)) {
    const file = path.join(process.env.CLAUDE_SECURESTORAGE_CONFIG_DIR || process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude"), ".credentials.json");
    const inKeychain = process.platform === "darwin" && !fs.existsSync(file);
    if (inKeychain) console.warn(`[accounts] the refused login of ${account} lies in the keychain of this Mac and stays there: sign out there, or sign in as somebody else`);
    fs.rmSync(file, { force: true });
    return inKeychain ? "keychain" : ""; // the name in the file all runs share is that of the account it was refused for, and is known as such (namesAnother)
  }
  // Whom its own file names counts as somebody else than the first account (marksOf), and it may have been refused for being that one.
  const file = accountFile(account);
  let state = null;
  try { state = JSON.parse(fs.readFileSync(file, "utf8")); } catch (e) { if (e?.code !== "ENOENT") fs.rmSync(file, { force: true }); }
  if (state?.oauthAccount) {
    delete state.oauthAccount;
    const tmp = `${file}.cbase-${process.pid}-${Date.now()}`;
    fs.writeFileSync(tmp, JSON.stringify(state), { mode: 0o600 });
    fs.renameSync(tmp, file);
  }
  if (process.platform !== "darwin") return "";
  await new Promise((resolve, reject) => {
    execFile("security", ["delete-generic-password", "-s", keychainService(account)], { timeout: 5_000 }, (err) => {
      if (!err || err.code === 44) resolve(); else reject(new Error(`its keychain entry could not be deleted (${err.code ?? err.message})`)); // 44: there is none
    });
  });
  return "";
}
// Access token for the Anthropic usage endpoint. Sources in this order:
//  1. macOS keychain — where the Claude Code login of a backend on the Mac lives (local runs only;
//     the suites replace `security`, check.mjs).
//  2. ~/.claude/.credentials.json — on Linux (and thus in the per-user container) there is NO keychain;
//     `claude auth login` creates the file. Without this source /api/usage would always answer 503 in
//     client/server operation and the usage ring would be missing in EVERY client.
//  3. CLAUDE_CODE_OAUTH_TOKEN — the second login kind supported in the container.
// In front of these stands the shared login directory `$CLAUDE_SECURESTORAGE_CONFIG_DIR/.credentials.json` — ONLY when
// the variable is set (image ENV of the user container; on the Mac it does not exist, there the keychain stays).
// entry.sh moves the file there at start and the CLI writes it there from then on. An empty value means "~/.claude"
// to the CLI, and the list checks exactly that place anyway.
export function credentialsCandidates(env = process.env, home = os.homedir()) {
  const login = env.CLAUDE_SECURESTORAGE_CONFIG_DIR;
  return [
    ...(login ? [path.join(login, ".credentials.json")] : []),
    path.join(home, ".claude", ".credentials.json"),
    path.join(home, ".config", "claude", ".credentials.json"),
  ];
}
export function credentialsFileCredential() {
  const candidates = credentialsCandidates();
  for (const file of candidates) {
    try {
      const cred = parseClaudeCredential(fs.readFileSync(file, "utf8"));
      if (cred) return cred;
    } catch {}
  }
  return null;
}
// Static token from the environment: no known expiry (expiresAt 0) → it is never renewed
// proactively; a 401 still triggers one attempt.
const environmentCredential = () => (process.env.CLAUDE_CODE_OAUTH_TOKEN ? { token: process.env.CLAUDE_CODE_OAUTH_TOKEN, expiresAt: 0, fixed: true } : null);
// Without a process: the file, and for the first account the environment. A further one has only its own login folder — the places
// above are the first one's, and a token from there would show and spend it.
const nearCredential = (account) => (isFirstAccount(account) ? credentialsFileCredential() || environmentCredential() : parseClaudeCredential(readLogin(account)));
async function claudeUsageCredential(s) {
  const fromKeychain = await keychainCredential(s.id);
  s.lastCredential = fromKeychain ? { ...fromKeychain, keychain: true } : nearCredential(s.id);
  return s.lastCredential;
}

// ── Whose usage is it? ───────────────────────────────────────────────────────────────
const short = (text) => crypto.createHash("sha256").update(text).digest("hex").slice(0, 16);
// The account the CLI names: `oauthAccount` of its `.claude.json` (written at sign-in, removed at sign-out).
// Read again only when the file changed — it also holds the CLI's project history and can be large.
//
// SEVERAL ACCOUNTS share the settings folder of the runs, and every `claude -p` writes ITS account into that one file: then it names
// whoever ran last. A name that belongs to a further account therefore says nothing about the first one, and what the file said before
// stands. A further account has a `.claude.json` of its own, but that names only who is signed in there NOW: nobody after a sign-out,
// somebody else after another sign-in, and with its removal it is gone. The shared file goes on naming the one before, so every name a
// further account had is kept (`seen.marks` of it, `seen.others` of the first one for the removed ones).
const accountFile = (id) => path.join(isFirstAccount(id) ? process.env.CLAUDE_CONFIG_DIR || os.homedir() : configFolder(id), ".claude.json");
function namedIn(file) {
  const a = JSON.parse(fs.readFileSync(file, "utf8"))?.oauthAccount;
  return a?.accountUuid ? short(`account:${a.accountUuid}/${a.organizationUuid || ""}`) : "";
}
/** Every mark a further Claude account has or had. */
export function marksOf(id) {
  let now = "";
  try { now = namedIn(accountFile(id)); } catch { /* nobody is signed in there */ }
  return [...new Set([...(seenOf(id).marks || []), now])].filter(Boolean);
}
/** The marks of the accounts that are not the first one, the removed ones included. */
const otherMarks = () => new Set([...accountsOf(FIRST).filter((id) => id !== FIRST).flatMap(marksOf), ...(seenOf(FIRST).others || [])]);
/** Does the shared file name somebody else than the first account right now? */
export function namesAnother() {
  try {
    const others = otherMarks(); // first: with one account the file, which can be large, is not read at all
    return others.size > 0 && others.has(namedIn(accountFile(FIRST)));
  } catch { return false; }
}
/** Keep who a further account is signed in as: whenever that was read, and before its own file may stop saying it (sign-out, sign-in). */
export function rememberMark(id) {
  const marks = marksOf(id);
  if (marks.length > (seenOf(id).marks || []).length) noteSeen(id, { marks });
}
/** A further Claude account is gone: its runs left its name in the shared file, and it must not pass for the first one. `marks`: what
 *  `marksOf` said before its row went. */
export function rememberRemoved(marks) {
  if (marks.length) noteSeen(FIRST, { others: [...new Set([...(seenOf(FIRST).others || []), ...marks])] });
}
/** The first account signs out or in: whoever the shared file names after that is the first one, also if a further account was the same
 *  person before. A further one that is signed in is still known by its own file. */
export function forgetMarks() {
  forgetRemoved();
  for (const id of accountsOf(FIRST)) if (id !== FIRST && seenOf(id).marks?.length) noteSeen(id, { marks: [] });
}
// The file names the first account again (or nobody, after its sign-out): from here on the name of a removed one can only come from a
// person who signs in with it.
function forgetRemoved() { if (seenOf(FIRST).others?.length) noteSeen(FIRST, { others: [] }); }
function cliAccount(s) {
  const file = accountFile(s.id);
  try {
    const st = fs.statSync(file);
    const state = `${file}:${st.mtimeMs}:${st.size}`;
    if (s.file.state !== state) {
      const mark = namedIn(file);
      const another = Boolean(mark) && isFirstAccount(s.id) && otherMarks().has(mark);
      s.file = { state, mark: another ? s.file.mark ?? kept(s).name : mark };
      if (mark && !another && isFirstAccount(s.id)) forgetRemoved();
    }
  } catch (e) { if (e?.code === "ENOENT") return ""; /* being written: what it said last */ }
  return s.file.mark ?? "";
}
/** Who a Claude account of this server is signed in as: `{ address, org }`, both "" when nobody is or it cannot be said (machines/gate.js). For the
 *  first one while the shared file names another: what was last read of it. */
export function claudeIdentity(id = FIRST) {
  const nobody = { address: "", org: "" };
  try {
    if (!isFirstAccount(id) || namesAnother()) {
      const seen = seenOf(id);
      return seen.connected === false ? nobody : { address: String(seen.address || ""), org: String(seen.org || "") };
    }
    const a = JSON.parse(fs.readFileSync(accountFile(FIRST), "utf8"))?.oauthAccount;
    return { address: String(a?.emailAddress || ""), org: String(a?.organizationUuid || "") };
  } catch { return nobody; }
}
// The account a credential belongs to, "" without one (signed out). Neither the token nor the CLI's name for the account tells
// alone: the token is renewed every few hours for the same account, and a sign-in in a project container changes the token (the
// login is shared) but not the name (each container has its own `.claude.json`). So the same name with a new token is the same
// account only when the old token had run out (the CLI renews up to five minutes ahead); replaced long before, it is a new
// sign-in — if it was the same account after all, that costs one more question. Kept in the settings: usage measured before a
// restart must find its account again.
function kept(s) {
  if (!s.signedIn) {
    try { s.signedIn = JSON.parse(store.getSetting(setting("claude_account_v1", s.id), "") || "null"); } catch { /* none kept */ }
    s.signedIn ??= { name: "", token: "", expiresAt: 0, mark: "" };
  }
  return s.signedIn;
}
function accountOf(cred, s) {
  if (cred?.fixed) return short(`token:${cred.token}`);
  const signedIn = kept(s), name = cliAccount(s);
  // The keychain can refuse to answer: as long as the CLI still names its account, nothing found is not signed out.
  if (!cred) return process.platform === "darwin" && name === signedIn.name ? signedIn.mark : "";
  const token = short(`token:${cred.token}`);
  if (signedIn.name === name && signedIn.token === token) return signedIn.mark;
  const renewed = signedIn.name === name && signedIn.expiresAt > 0 && signedIn.expiresAt <= Date.now() + 5 * 60_000;
  s.signedIn = { name, token, expiresAt: cred.expiresAt, mark: renewed ? signedIn.mark : short(`${name}/${token}`) };
  try { store.setSetting(setting("claude_account_v1", s.id), JSON.stringify(s.signedIn)); } catch { /* applies in this process */ }
  return s.signedIn.mark;
}
// The same without starting a process. null = unknown: on the Mac the login may lie in the keychain nobody has asked yet.
function accountNow(s) {
  if (s.lastCredential?.keychain) return accountOf(s.lastCredential, s);
  const cred = nearCredential(s.id);
  return !cred && process.platform === "darwin" && s.lastCredential === undefined ? null : accountOf(cred, s);
}
const usageOf = (account, s) => (account === null || !s.cache.account || s.cache.account === account ? s.cache.data : null);
/** After a sign-out: nothing measured before counts, a state without a mark included. */
function forgetUsage(account = FIRST) {
  if (isFirstAccount(account)) forgetMarks();
  states.delete(account);
  try { for (const name of ["usage_cache_v1", "claude_account_v1"]) store.setSetting(setting(name, account), ""); } catch {}
}
// Have an expired OAuth token renewed. IMPORTANT: the CLI does the refresh, not this server. A refresh of our
// own would rotate the refresh token behind the CLI's back and log the user out of Claude Code. `claude doctor`
// renews the credentials at start and spends NO model request doing so.
// For a further account the CLI runs in the folders of that account, and only if its login folder is really one (account-folders.js).
function refreshClaudeCredentials(s) {
  if (s.refreshInflight) return s.refreshInflight;
  if (!isFirstAccount(s.id) && !usableLoginFolder(s.id)) return Promise.resolve();
  // Cooldown: if the refresh fails (expired refresh token, no login), the clients' 45 s poll
  // must not start one CLI per call forever.
  if (Date.now() - s.refreshAt < 120_000) return Promise.resolve();
  s.refreshAt = Date.now();
  s.refreshInflight = new Promise((resolve) => {
    execFile(process.env.CLAUDE_BIN || "claude", ["doctor"], {
      timeout: 60_000, cwd: os.homedir(), env: cleanClaudeEnv(s.id),
    }, () => resolve());
  }).finally(() => { s.refreshInflight = null; });
  return s.refreshInflight;
}
// How long not to ask again after a 429. The endpoint names the real lock in `Retry-After`, and every request
// before it keeps the lock open. So the header applies — seconds or an HTTP date —, at least 90 s, at most
// 30 min (an absurd value must not freeze the ring for a day).
export function usageBackoffMs(retryAfter, now = Date.now()) {
  const MIN = 90_000, MAX = 30 * 60_000;
  const raw = String(retryAfter ?? "").trim();
  let ms = NaN;
  if (/^\d+(\.\d+)?$/.test(raw)) ms = Number(raw) * 1_000;
  else if (raw) { const t = Date.parse(raw); if (Number.isFinite(t)) ms = t - now; }
  if (!Number.isFinite(ms)) return MIN;
  return Math.min(MAX, Math.max(MIN, Math.ceil(ms)));
}
function requestClaudeUsage(token) {
  // Hard timeout: a hanging request (network/sleep) must not block the polls for minutes —
  // rather fail fast and serve the cache.
  return fetch("https://api.anthropic.com/api/oauth/usage", {
    headers: { Authorization: `Bearer ${token}`, "anthropic-beta": "oauth-2025-04-20" },
    signal: AbortSignal.timeout(8_000),
  });
}
// at:0 → a live attempt is still made immediately; the persisted value only serves as a fallback in case that
// fails (e.g. with 429). The rule is in the comment of `fetchUsageLimits`.
function persistedReload(s) {
  if (s.cache.data && s.cache.at !== 0) return;
  try {
    const raw = store.getSetting(setting("usage_cache_v1", s.id));
    if (raw && raw !== s.persisted) {
      s.persisted = raw;
      const { account = "", ...data } = JSON.parse(raw);
      s.cache = { at: 0, data, account };
    }
  } catch {}
}
// The state cbase currently knows — WITHOUT a network call, without refreshing the token. For the sweeper of the
// wait rows (runs/auto-continue.js), which checks every minute whether a NEWER measurement shows the credit gate open:
// it must not ask the provider itself (the endpoint locks quickly with 429, and an expired token would start
// `claude doctor`). Whoever asks anyway keeps the state fresh — the clients' poll, the gate, the wakeup. When it was
// measured is in `data.at` (null = never measured, or measured with another account than the one signed in now).
function usageInMemory(account = FIRST) {
  const s = stateOf(account);
  persistedReload(s);
  return usageOf(accountNow(s), s);
}
async function fetchUsageLimits({ account: whose = FIRST, force = false } = {}) {
  const s = stateOf(whose);
  // Look again AS LONG AS we sit on the fallback (`at === 0` means: no successful live fetch yet). A CHANGED raw
  // text is adopted — a state another path writes to `app_settings` later would otherwise stay invisible for the
  // life of the process, and a test could not RENEW its seed. A state fetched live (`at > 0`) is never
  // overwritten — it is fresher than anything stored. After the first successful fetch this line costs nothing.
  persistedReload(s);
  // force: auto-continue at the limit needs the state as of NOW. A cache up to 60 s old still shows
  // "56 %" after a limit hit — chooseWait would then find no exhausted window and the run would
  // probe blindly instead of waiting for the real reset.
  if (!force && Date.now() - s.cache.at < 60_000) {
    const own = usageOf(accountNow(s), s);
    if (own) return own;
  }
  let account = null;
  try {
    let cred = await claudeUsageCredential(s);
    account = accountOf(cred, s);
    if (!cred && !isFirstAccount(whose)) throw new Error(T`The account “${accountLabel(whose)}” is signed out.`);
    if (!cred) throw new Error(T("No Claude Code token found (keychain, $CLAUDE_SECURESTORAGE_CONFIG_DIR/.credentials.json, ~/.claude/.credentials.json, CLAUDE_CODE_OAUTH_TOKEN)"));
    // Cooldown after 429: do NOT query the endpoint again (it only extends the rate limit) — the path below serves the
    // cache, without one this fails fast. The lock is the account's, another one may ask.
    if (Date.now() < s.backoff.until && s.backoff.account === account) throw new Error(T("Usage endpoint: rate limit (429), waiting for the cooldown"));
    if (cred.expiresAt && cred.expiresAt <= Date.now() + 60_000) {
      await refreshClaudeCredentials(s);
      cred = (await claudeUsageCredential(s)) || cred;
      account = accountOf(cred, s);
    }
    let r = await requestClaudeUsage(cred.token);
    if (r.status === 401) {
      // Token no longer valid after all (unknown expiry, revoked server-side):
      // have it renewed once and retry exactly once — never in a loop.
      await refreshClaudeCredentials(s);
      const fresh = await claudeUsageCredential(s);
      if (fresh && fresh.token !== cred.token) { account = accountOf(fresh, s); r = await requestClaudeUsage(fresh.token); }
    }
    if (r.status === 429) s.backoff = { until: Date.now() + usageBackoffMs(r.headers.get("retry-after")), account };
    if (!r.ok) throw new Error(T`Usage endpoint: HTTP ${r.status}`);
    const j = await r.json();
    // All windows in one form (session | weekly_all | weekly_scoped with model reference).
    // IMPORTANT: the legacy fields five_hour/seven_day are a compatibility layer and `null` there
    // as soon as the endpoint lists a window only in `limits[]` — the client would then lack every
    // percentage and the usage ring would DISAPPEAR. So they are filled in from `limits[]` when missing.
    const wins = limits.claudeWindows(j);
    const winOf = (id) => wins.find((w) => w.id === id) || null;
    const legacy = (raw, id) => {
      const w = winOf(id);
      return {
        utilization: raw?.utilization ?? (typeof w?.percent === "number" ? w.percent : null),
        resetsAt: raw?.resets_at ?? (typeof w?.resetsAt === "number" ? new Date(w.resetsAt).toISOString() : null),
      };
    };
    const data = {
      fiveHour: legacy(j.five_hour, "session"),
      sevenDay: legacy(j.seven_day, "weekly_all"),
      // All windows the endpoint knows — auto-continue needs the complete list
      // to find the window that REALLY blocks.
      limits: Array.isArray(j.limits) ? j.limits : null,
      // Credit. These fields are what /api/oauth/usage really delivers; `spend_limit_reached` (which this
      // endpoint does not carry) is still passed along so that an old cache loaded from app_settings
      // is not suddenly read differently than when it was written.
      extra_usage: {
        is_enabled: j.extra_usage?.is_enabled === true,
        monthly_limit: typeof j.extra_usage?.monthly_limit === "number" ? j.extra_usage.monthly_limit : null,
        used_credits: typeof j.extra_usage?.used_credits === "number" ? j.extra_usage.used_credits : null,
        utilization: typeof j.extra_usage?.utilization === "number" ? j.extra_usage.utilization : null,
        currency: String(j.extra_usage?.currency || ""),
        disabled_reason: String(j.extra_usage?.disabled_reason || ""),
        spend_limit_reached: j.extra_usage?.spend_limit_reached === true,
      },
      // WHEN this was measured. Without this number a response from the error path (network gone,
      // 429) cannot be told from a fresh one — the error path below passes the old cache through
      // WITHOUT LIMIT, and the credit gate would decide on yesterday's value.
      // It is persisted too, so it also survives a backend restart.
      at: Date.now(),
      // For display (limits.js): `ring` is the SESSION WINDOW (5 h, all models) — with a value even
      // when the legacy fields stay empty. `blocking` additionally names the window currently at its
      // limit (e.g. a model-specific weekly limit); it belongs in tooltip and settings, but NOT in
      // the ring value.
      ring: limits.ringPayload(wins),
      blocking: limits.blockingPayload(wins),
    };
    s.cache = { at: Date.now(), data, account };
    s.backoff = { until: 0, account };
    try { store.setSetting(setting("usage_cache_v1", s.id), JSON.stringify({ ...data, account })); } catch {}
    return data;
  } catch (e) {
    // Short outage (token/network/rate limit): keep serving the last known values so the display
    // does not disappear. at stays old → the next call tries live again. Only when it has NEVER
    // worked with this account, pass the error through.
    const own = usageOf(account, s);
    if (own) return own;
    throw e;
  }
}

export { claudeAuth, dropClaudeLogin, fetchUsageLimits, forgetUsage, usageInMemory };
