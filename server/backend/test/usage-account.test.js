// Guard: usage, quota block and the pause after a 429 belong to the ACCOUNT they were measured with. Whoever signs in with
// another account because the first one is at its limit must not see — or be held by — the first one's 100 %; a renewed
// token of the same account is no change, a token replaced long before it ran out is a new sign-in, whatever name the CLI gives.
//
// Counter-tests: usage.js usageOf always returns `usageCache.data` => "another account" and "signed out" red; the condition
// `usageBackoff.account === account` removed => "the pause after a 429" red; accountOf: `renewed` always false => "a renewed
// token" red, always true => "in a project container" red; `account` not stored along, or `claude_account_v1` not written => "after a
// restart" red; the organisation left out of the mark => "another organisation" red; the mark of a fixed token empty => "from the
// environment" red; codex-limits.js codexLiveCached returns `cache` / codex.js without the `since` filter => the Codex tests red.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-usage-account-"));
const home = path.join(root, "home");
const login = path.join(root, "login");
const shim = path.join(root, "shim");
for (const d of [home, login, shim]) fs.mkdirSync(d, { recursive: true });
fs.writeFileSync(path.join(shim, "security"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
fs.writeFileSync(path.join(shim, "claude"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
Object.assign(process.env, { HOME: home, PATH: `${shim}:${process.env.PATH}`, CLAUDE_BIN: path.join(shim, "claude"), CLAUDE_SECURESTORAGE_CONFIG_DIR: login });
for (const k of ["CLAUDE_CODE_OAUTH_TOKEN", "CLAUDE_CONFIG_DIR", "CODEX_HOME"]) delete process.env[k];

const { DIRS, setDirs } = await import("../electron/server/app-state.js");
const store = await import("../electron/server/store.js");
const { fetchUsageLimits, usageInMemory } = await import("../electron/server/account/usage.js");
const { accountRoutes } = await import("../electron/server/account/routes.js");
const { CREDIT_GATE_SETTING, gateVerdictHook } = await import("../electron/server/runs/limit-gate.js");
const { codexLiveCached, codexLiveLimits, codexRateLimitSnapshot, codexUsage } = await import("../electron/server/providers/index.js");
const { setCodexLimitsReader } = await import("../electron/server/providers/connectors/codex-limits.js");
const { codexAccountNow } = await import("../electron/server/providers/connectors/codex-account.js");
setDirs({ ...DIRS, data: path.join(root, "data") });
fs.mkdirSync(path.join(root, "data"), { recursive: true });
store.initStore(path.join(root, "data"));

const HOUR = 3_600_000;
const credentials = path.join(login, ".credentials.json");
function signIn(token, account = "", { expiresAt = Date.now() + 8 * HOUR, organization = `org-${account}` } = {}) {
  fs.writeFileSync(credentials, JSON.stringify({ claudeAiOauth: { accessToken: token, expiresAt } }));
  if (account) fs.writeFileSync(path.join(home, ".claude.json"), JSON.stringify({ numStartups: account.length, oauthAccount: { accountUuid: account, organizationUuid: organization } }));
  else fs.rmSync(path.join(home, ".claude.json"), { force: true });
}
function signOut() { fs.rmSync(credentials, { force: true }); fs.rmSync(path.join(home, ".claude.json"), { force: true }); }

// The usage endpoint: the utilisation by token, every question written down.
const percentOf = new Map();
const asked = [];
let limited = false;
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, o) => {
  assert.match(String(url), /^https:\/\/api\.anthropic\.com\/api\/oauth\/usage$/);
  const token = o.headers.Authorization.replace("Bearer ", "");
  asked.push(token);
  if (limited) return new Response("{}", { status: 429, headers: { "retry-after": "1500" } });
  const window = { utilization: percentOf.get(token), resets_at: new Date(Date.now() + 5 * 24 * HOUR).toISOString() };
  return new Response(JSON.stringify({ five_hour: window, seven_day: window }), { status: 200 });
};
test.after(() => { globalThis.fetch = realFetch; fs.rmSync(root, { recursive: true, force: true }); });

const route = async (p, m = "GET") => {
  const res = { code: 0, body: null, writeHead(c) { this.code = c; }, end(s) { this.body = JSON.parse(s); } };
  await accountRoutes({ req: {}, res, url: {}, p, m });
  return res;
};
const shown = async (o) => (await fetchUsageLimits(o)).sevenDay.utilization;

test("another account: its own usage at once, for the display, the credit gate and the readers without a fetch", async () => {
  percentOf.set("placeholder-a", 100).set("placeholder-b", 3);
  signIn("placeholder-a", "account-a");
  store.setSetting(CREDIT_GATE_SETTING, "1");
  assert.equal(await shown({ force: true }), 100);
  assert.equal((await gateVerdictHook({ provider: "claude" })).ok, false, "the gate holds the account at its limit");
  signIn("placeholder-b", "account-b-longer");
  assert.equal(usageInMemory(), null, "nothing measured with this account yet — not the 100 % of the other");
  assert.equal((await gateVerdictHook({ provider: "claude" })).ok, true, "the gate reads the new account");
  assert.equal(await shown(), 3);
});

test("a renewed token of the same account keeps the value: no question, no gap", async () => {
  percentOf.set("placeholder-a", 41).set("placeholder-a2", 42);
  signIn("placeholder-a", "account-a", { expiresAt: Date.now() + 4 * 60_000 }); // the CLI renews up to five minutes ahead
  assert.equal(await shown({ force: true }), 41);
  const before = asked.length;
  signIn("placeholder-a2", "account-a");
  assert.equal(await shown(), 41);
  assert.equal(usageInMemory().sevenDay.utilization, 41);
  assert.equal(asked.length, before);
});

test("a sign-in in a project container: the token changes long before it ran out, the CLI's name for the account does not", async () => {
  percentOf.set("placeholder-a", 100).set("placeholder-b", 3);
  signIn("placeholder-a", "account-a");
  assert.equal(await shown({ force: true }), 100);
  signIn("placeholder-b", "account-a");
  assert.equal(usageInMemory(), null, "not the other account's 100 %");
  assert.equal((await gateVerdictHook({ provider: "claude" })).ok, true);
  assert.equal(await shown(), 3);
});

test("another organisation of the same person is another account", async () => {
  percentOf.set("placeholder-a", 100).set("placeholder-a2", 6);
  signIn("placeholder-a", "account-a", { expiresAt: Date.now() + 2 * 60_000 });
  assert.equal(await shown({ force: true }), 100);
  signIn("placeholder-a2", "account-a", { organization: "another-org" });
  assert.equal(await shown(), 6);
});

let restarts = 0;
/** The module as a new process loads it: nothing in memory, the settings as they are. */
const restarted = () => import(`../electron/server/account/usage.js?restart=${++restarts}`);
test("after a restart: the same account finds its usage again, another one does not get it", async () => {
  percentOf.set("placeholder-a", 100).set("placeholder-a3", 100);
  signIn("placeholder-a", "account-a");
  assert.equal(await shown({ force: true }), 100);
  assert.equal((await restarted()).usageInMemory()?.sevenDay.utilization, 100);
  signIn("placeholder-b", "account-b-longer");
  assert.equal((await restarted()).usageInMemory(), null);
  signIn("placeholder-b", "account-a");
  assert.equal((await restarted()).usageInMemory(), null, "also when only the token tells");
  signIn("placeholder-a3", "account-a", { expiresAt: Date.now() + 4 * 60_000 });
  assert.equal(await shown({ force: true }), 100);
  signIn("placeholder-a2", "account-a"); // renewed while the server was down
  assert.equal((await restarted()).usageInMemory()?.sevenDay.utilization, 100);
});

test("usage stored before there was a mark keeps serving until a measurement replaces it", async () => {
  signIn("placeholder-a", "account-a");
  store.setSetting("usage_cache_v1", JSON.stringify({ sevenDay: { utilization: 77, resetsAt: null }, at: Date.now() }));
  const anew = await restarted();
  assert.equal(anew.usageInMemory()?.sevenDay.utilization, 77);
  percentOf.set("placeholder-a", 12);
  assert.equal((await anew.fetchUsageLimits({ force: true })).sevenDay.utilization, 12);
  assert.ok(JSON.parse(store.getSetting("usage_cache_v1")).account);
});

test("a token from the environment is an account of its own", async () => {
  percentOf.set("placeholder-env", 100).set("placeholder-other", 8);
  signOut();
  try {
    process.env.CLAUDE_CODE_OAUTH_TOKEN = "placeholder-env";
    assert.equal(await shown({ force: true }), 100);
    process.env.CLAUDE_CODE_OAUTH_TOKEN = "placeholder-other";
    assert.equal(usageInMemory(), null);
    assert.equal(await shown(), 8);
  } finally { delete process.env.CLAUDE_CODE_OAUTH_TOKEN; }
});

test("without a named account the token decides: replaced after it ran out is a renewal, before that another sign-in", async () => {
  percentOf.set("placeholder-c", 50).set("placeholder-c2", 51).set("placeholder-d", 7);
  signIn("placeholder-c", "", { expiresAt: Date.now() + 2 * 60_000 });
  assert.equal(await shown({ force: true }), 50);
  signIn("placeholder-c2");
  assert.equal(await shown(), 50, "renewed");
  signIn("placeholder-d");
  assert.equal(await shown(), 7, "another sign-in");
});

test("the pause after a 429 is the account's: another account asks at once, the same one keeps waiting", async () => {
  percentOf.set("placeholder-a", 90).set("placeholder-b", 4);
  signIn("placeholder-a", "account-a");
  assert.equal(await shown({ force: true }), 90);
  limited = true;
  assert.equal(await shown({ force: true }), 90, "429: the last value of the same account");
  limited = false;
  let before = asked.length;
  assert.equal(await shown({ force: true }), 90);
  assert.equal(asked.length, before, "the same account does not ask during the pause");
  signIn("placeholder-b", "account-b-longer");
  assert.equal(await shown({ force: true }), 4);
  assert.deepEqual(asked.slice(before), ["placeholder-b"]);
});

test("signed out: no usage of the account that is gone, and the sign-out route forgets a state without a mark too", async () => {
  percentOf.set("placeholder-a", 100);
  signIn("placeholder-a", "account-a");
  assert.equal(await shown({ force: true }), 100);
  signOut();
  assert.equal((await route("/api/usage")).code, 503);
  assert.equal(usageInMemory(), null);
  store.setSetting("usage_cache_v1", JSON.stringify({ sevenDay: { utilization: 100, resetsAt: null }, at: Date.now() }));
  assert.equal((await route("/api/account/logout", "POST")).body.ok, true);
  assert.equal(store.getSetting("usage_cache_v1"), "");
  assert.equal(usageInMemory(), null);
});

// ── Codex ───────────────────────────────────────────────────────────────────────────────────────────────────────────
const idToken = (sub, n) => `x.${Buffer.from(JSON.stringify({ sub, iat: n })).toString("base64url")}.x`;
const codexHome = path.join(home, ".codex");
function codexSignIn(workspace, person, n = 1) {
  fs.mkdirSync(codexHome, { recursive: true });
  fs.writeFileSync(path.join(codexHome, "auth.json"), JSON.stringify({ tokens: { account_id: workspace, id_token: idToken(person, n), access_token: `placeholder-${n}` } }));
}
const answer = (usedPercent) => ({ ordinaryUsageAllowed: usedPercent < 100, rateLimitsByLimitId: { codex: { limitId: "codex", primary: { usedPercent, windowDurationMins: 300, resetsAt: Math.floor((Date.now() + HOUR) / 1000) } } } });

test("Codex, live answer: another person of the same workspace is another account, a renewed token is not", async () => {
  let used = 100, reads = 0;
  codexSignIn("workspace", "person-a");
  setCodexLimitsReader(async () => { reads++; return answer(used); });
  try {
    assert.equal((await codexLiveLimits()).usage.primary.usedPercent, 100);
    codexSignIn("workspace", "person-a", 2);
    await codexLiveLimits();
    assert.equal(reads, 1, "renewed: from the cache");
    used = 5;
    codexSignIn("workspace", "person-b");
    assert.equal(codexLiveCached(), null);
    assert.equal((await codexLiveLimits()).usage.primary.usedPercent, 5);
    fs.writeFileSync(path.join(codexHome, "auth.json"), "{ half a fi"); // being written
    assert.equal(codexLiveCached()?.usage.primary.usedPercent, 5, "a file that cannot be read says nothing");
    // Another account signs in while the question runs: the answer is nobody's.
    codexSignIn("workspace", "person-b");
    setCodexLimitsReader(async () => { codexSignIn("workspace", "person-c"); return answer(100); });
    assert.equal(await codexLiveLimits(), null);
    assert.equal(codexLiveCached(), null);
    fs.rmSync(path.join(codexHome, "auth.json"));
    assert.equal(codexLiveCached(), null, "signed out");
  } finally { setCodexLimitsReader(null); }
});

test("Codex, rollouts: what was written before the change of account does not count, also after a restart", async () => {
  codexSignIn("workspace", "person-a");
  codexAccountNow();
  const dir = path.join(codexHome, "sessions", "2026", "12", "20");
  fs.mkdirSync(dir, { recursive: true });
  const rollout = (name, percent, at) => {
    const f = path.join(dir, `rollout-${name}.jsonl`);
    fs.writeFileSync(f, `${JSON.stringify({ payload: { rate_limits: { limit_id: "codex", primary: { used_percent: percent, window_minutes: 300, resets_at: Math.floor((Date.now() + HOUR) / 1000) } } } })}\n`);
    fs.utimesSync(f, at / 1000, at / 1000);
  };
  const { since } = codexAccountNow();
  rollout("a", 100, since + 1);
  assert.equal(codexUsage().primary.usedPercent, 100);
  codexSignIn("workspace", "person-b");
  const change = codexAccountNow(since + 60_000).since;
  assert.equal(change, since + 60_000);
  assert.equal(codexUsage().primary, undefined, "the other account's rollout");
  assert.equal(codexRateLimitSnapshot(), null, "nor for the wait after a limit");
  assert.deepEqual(JSON.parse(store.getSetting("codex_account_v1")).since, change, "kept for the next start");
  rollout("b", 12, change + 1);
  assert.equal(codexUsage().primary.usedPercent, 12);
  assert.equal(codexRateLimitSnapshot()?.primary.used_percent, 12);
});
