// The accounts of the providers, the ground everything stands on: store/accounts.js, providers/accounts.js and the account parameter of
// the shared functions. Without a server and without a CLI.
//   (1) with one account per provider nothing is written, and every question answers with the first
//   (2) a choice counts for its workspace, its chats and its projects, for that provider only; it is never replaced by another one
//   (3) a choice of something that is no account of the provider is not stored; the same choice twice is told apart from a new one
//   (4) an account a workspace has chosen is not removed; afterwards it is, and a later choice of it is refused
//   (5) deleting a workspace takes its choice, not the account and not the choice of its neighbour
//   (6) a one-off call knows its account from workspace, chat or project: the gate, the connector and the consumption report get it, an
//       error says provider, account and model — of the provider it RAN at
//   (7) kind and models, key, usage and Codex limits of a further account are its own: unknown is unknown, never the first one's
//   (8) the note under which account a session last answered begins with a further account and falls with the session
//   (9) a start that names no origin is named in the log, once, and only when there are several accounts
//  (10) the other accounts that can be chosen: a signed-out one is not among them, an unknown one is, with one account there is none
//  (11) a hook runs in the environment of its agent; without one in the server's
//  (12) the contract's fields and codes are what the store and the registry know
//
// Counter-tests, each seen red:
//   accountFor: `|| firstAccount(provider)` for a dangling choice as well                       => (2)
//   accountFor: the project not looked at                                                       => (2), (6)
//   setWorkspaceAccount: the provider of the account not compared; "same" left out              => (3)
//   deleteProviderAccount: without the look at the workspaces                                   => (4)
//   workspaces.js deleteWorkspace: the line of workspace_accounts left out                      => (5)
//   runOnce: `account` left out of the gate, of `opt`, of the report; no catch                  => (6), one each
//   accountKind: the setting of the provider for every account                                  => (7)
//   openRouterAccess: the first key when a further account has none                             => (7)
//   usageInMemory / codexLiveCached: the account ignored                                        => (7)
//   noteSessionAccount: always written; sessions.js: forgetSessionAccount left out              => (8)
//   otherAccounts: `accountUsable(a) !== false` alone                                           => (10)
//   hook-run.js: `env: process.env` in executeHook; `env` not handed on in fireAgentHook        => (11)
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";

import { setDirs } from "../electron/server/app-state.js";
import { ACCOUNT_FIELDS, CHOICE_FIELDS } from "../electron/server/account/accounts-contract.js";
import { fetchUsageLimits, usageInMemory } from "../electron/server/account/usage.js";
import { PROVIDER } from "../electron/server/account/usage-contract.js";
import { cleanUpSessions, collectChat, newCollection } from "../electron/server/chats/sessions.js";
import {
  accountFor, accountLabel, accountProvider, accountUsable, accountsOf, isFirstAccount, newAccountId, noteSeen, openRouterKey, otherAccounts, seenOf, severalOf, workspaceAccounts,
} from "../electron/server/providers/accounts.js";
import {
  agentHosts, codexLiveCached, codexLiveLimits, codexRateLimitSnapshot, codexUsage, defaultModelFor, forgetAccountKind, getConnector, modelsFor,
  registerConnector, resolveModelFor, runOnce, setAccountKind, setStartGate, visibleModels,
} from "../electron/server/providers/index.js";
import { createAccountFolders, loginFile } from "../electron/server/providers/account-folders.js";
import { executeHook, fireAgentHook } from "../electron/server/providers/hook-run.js";
import { setCodexLimitsReader } from "../electron/server/providers/connectors/codex-limits.js";
import { T } from "../electron/server/i18n.js";
import * as store from "../electron/server/store.js";
import { db } from "../electron/server/store/db.js";

const dirs = [];
// Nobody's real login is looked at: the homes of the CLIs are empty ones.
const realHome = Object.fromEntries(["HOME", "CODEX_HOME", "CLAUDE_CONFIG_DIR", "CLAUDE_SECURESTORAGE_CONFIG_DIR"].map((k) => [k, process.env[k]]));
for (const k of Object.keys(realHome)) delete process.env[k];
process.env.HOME = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-accounts-home-"));
dirs.push(process.env.HOME);
after(() => {
  for (const [k, v] of Object.entries(realHome)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
});
/** A fresh store with two workspaces, a project and a chat in each. */
function fresh() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-accounts-"));
  dirs.push(dir);
  setDirs({ data: dir });
  store.initStore(dir);
  for (const w of ["a", "b"]) {
    store.createWorkspace({ id: `ws-${w}`, name: `Workspace ${w}`, path: path.join(dir, w), createdAt: w === "a" ? 1 : 2 });
    store.addProject(`ws-${w}`, { id: `pr-${w}`, name: `P${w}`, path: path.join(dir, w, "p"), createdAt: 1 });
    store.createChat({ id: `ch-${w}`, workspaceId: `ws-${w}`, title: "C", provider: "claude", model: "", createdAt: 1, updatedAt: 1 });
  }
  return dir;
}
const TABLES = ["provider_accounts", "workspace_accounts", "session_accounts"];
const rows = () => Object.fromEntries(TABLES.map((t) => [t, db.prepare(`SELECT count(*) AS n FROM ${t}`).get().n]));
/** A login for a further account of a CLI: without one a start is refused. */
function signIn(id) {
  createAccountFolders(id);
  fs.writeFileSync(loginFile(id), JSON.stringify({ claudeAiOauth: { accessToken: "placeholder" }, OPENAI_API_KEY: "placeholder" }));
}
const further = (provider, more = {}) => store.addProviderAccount({ id: newAccountId(provider), ...more }).id;

test("(1) one account per provider: no row, and the first one is the answer everywhere", () => {
  fresh();
  for (const provider of PROVIDER) {
    assert.deepEqual([accountsOf(provider), severalOf(provider)], [[provider], false]);
    for (const origin of [{ workspaceId: "ws-a" }, { chatId: "ch-a" }, { projectId: "pr-a" }, { chatId: "gone" }, {}]) assert.equal(accountFor({ ...origin, provider }), provider);
    assert.equal(store.setWorkspaceAccount("ws-a", provider, provider), "same");
    noteSeen(provider, { address: "first@example.com" });
    store.noteSessionAccount("s-1", provider);
    assert.equal(accountLabel(provider), { claude: "Claude 1", codex: "Codex 1", openrouter: "OpenRouter 1" }[provider]);
  }
  assert.deepEqual(rows(), { provider_accounts: 0, workspace_accounts: 0, session_accounts: 0 });
});

test("(2) a choice counts for its workspace, its chats and projects, for one provider, and nothing falls back", () => {
  fresh();
  const work = further("codex", { name: "Work", firstSeen: { address: "first@example.com" } });
  assert.match(work, /^codex-[0-9a-f]{8}$/);
  assert.deepEqual([accountsOf("codex"), accountsOf("claude"), accountLabel("codex"), accountLabel(work)], [["codex", work], ["claude"], "first@example.com", "Work"]);
  assert.equal(store.setWorkspaceAccount("ws-a", "codex", work), "changed");
  for (const origin of [{ workspaceId: "ws-a" }, { chatId: "ch-a" }, { projectId: "pr-a" }]) assert.equal(accountFor({ ...origin, provider: "codex" }), work, JSON.stringify(origin));
  assert.deepEqual(workspaceAccounts("ws-a"), { claude: "claude", codex: work, openrouter: "openrouter" });
  assert.deepEqual(workspaceAccounts("ws-b"), { claude: "claude", codex: "codex", openrouter: "openrouter" });
  assert.deepEqual([store.workspacesOfAccount(work).map((w) => w.id), store.workspacesOfAccount("codex").map((w) => w.id)], [["ws-a"], ["ws-b"]]);
  db.prepare("DELETE FROM provider_accounts WHERE id = ?").run(work); // a database put back from a backup
  assert.equal(accountFor({ workspaceId: "ws-a", provider: "codex" }), work, "the choice stands; whoever starts says that it is gone");
  assert.equal(accountUsable(work), false);
  assert.equal(store.setWorkspaceAccount("ws-a", "codex", "codex"), "changed");
  assert.deepEqual([accountFor({ workspaceId: "ws-a", provider: "codex" }), rows().workspace_accounts], ["codex", 0], "the first account is no row");
});

test("(3) only an account of the provider can be chosen, and the same choice twice changes nothing", () => {
  fresh();
  const work = further("claude");
  for (const [provider, account] of [["codex", work], ["claude", "codex"], ["claude", "claude-00000000"], ["claude", "../claude"], ["claude", ""], ["claude", undefined]]) {
    assert.equal(store.setWorkspaceAccount("ws-a", provider, account), "unknown", `${provider} ${account}`);
  }
  assert.equal(rows().workspace_accounts, 0);
  assert.deepEqual([1, 2].map(() => store.setWorkspaceAccount("ws-a", "claude", work)), ["changed", "same"]);
  for (const id of ["claude", "bogus-1", "claude-1", "claude-0000000g", "claude-00000000/x"]) assert.throws(() => store.addProviderAccount({ id }), /no id of a further account/, id);
});

test("(4) an account in use is not removed; removed, it cannot be chosen any more", () => {
  fresh();
  const work = further("claude");
  store.setWorkspaceAccount("ws-b", "claude", work);
  assert.deepEqual(store.deleteProviderAccount(work), { deleted: false, workspaces: [{ id: "ws-b", name: "Workspace b" }] });
  assert.ok(store.providerAccount(work));
  store.setWorkspaceAccount("ws-b", "claude", "claude");
  assert.deepEqual(store.deleteProviderAccount(work), { deleted: true, workspaces: [] });
  assert.equal(store.setWorkspaceAccount("ws-b", "claude", work), "unknown");
  assert.throws(() => store.deleteProviderAccount("claude"), /no id of a further account/);
});

test("(5) a deleted workspace takes its choice along, nothing else", () => {
  fresh();
  const work = further("openrouter", { name: "Work", apiKey: "or-key-2" });
  for (const w of ["ws-a", "ws-b"]) store.setWorkspaceAccount(w, "openrouter", work);
  store.deleteWorkspace("ws-a");
  assert.deepEqual(db.prepare("SELECT workspace_id AS w, account FROM workspace_accounts").all().map((r) => ({ ...r })), [{ w: "ws-b", account: work }]);
  assert.equal(openRouterKey(work), "or-key-2");
});

test("(6) a one-off call runs with the account of its origin, and its error says where it failed", async () => {
  fresh();
  const real = Object.fromEntries(PROVIDER.map((id) => [id, getConnector(id)]));
  const work = { claude: further("claude"), codex: further("codex") };
  for (const p of ["claude", "codex"]) { store.setWorkspaceAccount("ws-a", p, work[p]); signIn(work[p]); }
  const gate = [], calls = [], reports = [];
  let fails = null;
  try {
    for (const id of ["claude", "codex"]) registerConnector({ ...real[id], runOnce: async (_p, o) => { calls.push(o.account); if (fails) throw fails; o.atConsumption?.({ input: 1, output: 1 }); return "ok"; } });
    setStartGate((o) => { gate.push(o.account); return { ok: true }; });
    const atConsumption = (v) => reports.push(v.account);
    const origins = [[{ workspaceId: "ws-a" }, work.claude], [{ chatId: "ch-a" }, work.claude], [{ projectId: "pr-a" }, work.claude], [{ chatId: "ch-b" }, "claude"], [{ chatId: "ch-b", account: work.claude }, work.claude]];
    for (const [origin] of origins) await runOnce("x", { provider: "claude", ...origin, atConsumption });
    const expected = origins.map(([, account]) => account);
    assert.deepEqual({ gate, calls, reports }, { gate: expected, calls: expected, reports: expected });
    // An app agent that names another provider than the chat: it is THAT provider's account.
    await runOnce("x", { provider: "claude", model: "codex::gpt-5.6-sol", chatId: "ch-a", atConsumption });
    assert.deepEqual([gate.at(-1), calls.at(-1), reports.at(-1)], [work.codex, work.codex, work.codex]);
    const said = (e) => ({ provider: e.provider, account: e.account, model: e.model, message: e.message });
    fails = new Error("limit");
    await assert.rejects(runOnce("x", { provider: "claude", model: "codex::gpt-5.6-sol", chatId: "ch-a" }), (e) => { assert.deepEqual(said(e), { provider: "codex", account: work.codex, model: "gpt-5.6-sol", message: "limit" }); return true; });
    await assert.rejects(runOnce("x", { provider: "claude", chatId: "ch-b" }), (e) => { assert.equal(e, fails); return true; });
    fails = Object.freeze(new Error("frozen"));
    await assert.rejects(runOnce("x", { provider: "claude", chatId: "ch-b" }), /^Error: frozen$/);
    setStartGate(() => ({ ok: false, text: "full" }));
    await assert.rejects(runOnce("x", { provider: "claude", chatId: "ch-a" }), (e) => { assert.deepEqual(said(e), { provider: "claude", account: work.claude, model: defaultModelFor("claude"), message: "full" }); return true; });
  } finally {
    setStartGate(null);
    for (const c of Object.values(real)) registerConnector(c);
  }
});

test("(7) what a further account can run, spend and has left is its own", async () => {
  fresh();
  const work = further("codex");
  const list = [{ id: "m" }, { id: "k", onlyApiKey: true }];
  const seen = (account) => visibleModels("codex", list, account).map((m) => m.id);
  setAccountKind("codex", "chatgpt");
  try {
    assert.deepEqual([seen(), seen("codex"), seen(work)], [["m"], ["m"], ["m", "k"]], "unknown shows everything");
    setAccountKind("codex", "chatgpt", work);
    setAccountKind("codex", "apikey");
    assert.deepEqual([seen(), seen(work)], [["m", "k"], ["m"]]);
    assert.equal(seenOf(work).kind, "chatgpt");
    assert.deepEqual(store.providerIdentifiers().filter((p) => !PROVIDER.includes(p)), [], "no setting names an account like a provider");
    // The alias "haiku" is the one model whose resolution asks the kind.
    assert.deepEqual([resolveModelFor("codex", "haiku"), resolveModelFor("codex", "haiku", work)], ["gpt-5.4-mini", "gpt-6-sol"]);
    assert.ok(modelsFor("codex").some((m) => m.id === "gpt-5.4-mini") && !modelsFor("codex", work).some((m) => m.id === "gpt-5.4-mini"));
    store.setSetting("default_model_codex", "gpt-5.4-mini");
    assert.deepEqual([defaultModelFor("codex"), defaultModelFor("codex", work) === "gpt-5.4-mini"], ["gpt-5.4-mini", false]);
    store.setWorkspaceAccount("ws-a", "codex", work);
    const offers = (ws) => agentHosts(ws).find((h) => h.id === "codex").models.some((m) => m.id === "gpt-5.4-mini");
    assert.deepEqual([offers("ws-a"), offers("ws-b"), offers()], [false, true, true]);
    forgetAccountKind("codex", work);
    assert.deepEqual([seen(work), seenOf(work).kind], [["m", "k"], ""]);
  } finally { forgetAccountKind("codex"); }

  store.setOpenRouterAccess({ apiKey: "or-key-1", extraBody: { provider: { zdr: true } } });
  const key = further("openrouter", { name: "Two", apiKey: "or-key-2" });
  const bare = further("openrouter", { name: "Three" });
  assert.deepEqual(["openrouter", key, bare].map((id) => store.openRouterAccess(id)).map((a) => [a.apiKey, a.extraBody]),
    [["or-key-1", { provider: { zdr: true } }], ["or-key-2", { provider: { zdr: true } }], ["", { provider: { zdr: true } }]]);
  assert.deepEqual(["openrouter", key, bare].map(accountUsable), [true, true, false]);
  assert.ok(!JSON.stringify(store.providerAccounts("openrouter")).includes("or-key"), "a list never carries a key");
  store.setWorkspaceAccount("ws-a", "openrouter", bare);
  assert.deepEqual(["ws-a", "ws-b"].map((ws) => agentHosts(ws).some((h) => h.id === "openrouter")), [false, true]);

  const other = further("claude");
  store.setSetting("usage_cache_v1", JSON.stringify({ at: 5, ring: { percent: 90 } }));
  assert.equal(usageInMemory()?.at, 5, "the first account's measurement is there");
  assert.equal(usageInMemory(other), null);
  await assert.rejects(fetchUsageLimits({ account: other, force: true }), { message: T`The account “${"Claude 2"}” is signed out.` });
  store.setSetting(`usage_cache_v1:${other}`, JSON.stringify({ at: 7, ring: { percent: 10 } }));
  assert.deepEqual([usageInMemory(other), (await fetchUsageLimits({ account: other })).at, usageInMemory("claude").at], [{ at: 7, ring: { percent: 10 } }, 7, 5]);

  setCodexLimitsReader(async () => ({ ordinaryUsageAllowed: true, rateLimits: { limitId: "codex", primary: { usedPercent: 12, windowDurationMins: 300, resetsAt: 1 } } }));
  try {
    assert.equal((await codexLiveLimits({ account: "codex" })).usage.primary.usedPercent, 12);
    assert.deepEqual([await codexLiveLimits({ account: work, force: true }), codexLiveCached(work), codexRateLimitSnapshot({ account: work }), codexUsage("", { account: work })], [null, null, null, { connected: false }]);
    assert.ok(codexLiveCached());
  } finally { setCodexLimitsReader(null); }
});

test("(8) a session's account is noted from the first further one on, and goes with the session", () => {
  const dir = fresh();
  const work = further("codex");
  const sid = "11111111-2222-4333-8444-555555555555";
  store.noteSessionAccount(sid, "codex");
  assert.deepEqual([store.sessionAccount(sid), rows().session_accounts], ["", 0]);
  store.noteSessionAccount(sid, work);
  assert.equal(store.sessionAccount(sid), work);
  store.noteSessionAccount(sid, "codex");
  assert.equal(store.sessionAccount(sid), "codex", "back on the first: said, not forgotten");
  const gone = () => { const c = newCollection(); collectChat(c, sid); cleanUpSessions(c, { homes: { claude: [path.join(dir, "h")], codex: [path.join(dir, "h")] } }); };
  store.updateChat("ch-a", { claudeSessionId: sid });
  gone();
  assert.equal(store.sessionAccount(sid), "codex", "a chat still carries it");
  store.deleteWorkspace("ws-a");
  db.prepare("DELETE FROM previous_sessions").run();
  gone();
  assert.equal(rows().session_accounts, 0);
});

test("(9) a start without an origin is named once, and only with several accounts", (t) => {
  fresh();
  const lines = [];
  t.mock.method(console, "warn", (...a) => lines.push(a.join(" ")));
  const start = () => accountFor({ provider: "claude" });
  assert.deepEqual([start(), lines.length], ["claude", 0]);
  further("claude");
  assert.deepEqual([start(), start(), start(), lines.length], ["claude", "claude", "claude", 1]);
  assert.match(lines[0], /names no workspace, chat or project/);
  assert.ok(lines[0].includes("accounts-core.test.js"), lines[0]);
});

test("(10) the other accounts are those that could be chosen now", () => {
  fresh();
  store.setOpenRouterAccess({ apiKey: "or-key-1", extraBody: {} });
  assert.deepEqual(PROVIDER.map(otherAccounts), [[], [], []]);
  const two = further("openrouter", { name: "Two", apiKey: "or-key-2" });
  const bare = further("openrouter", { name: "Bare" });
  const ids = (id) => otherAccounts(id).map((a) => a.id);
  assert.deepEqual(otherAccounts("openrouter"), [{ id: two, label: "Two" }]);
  assert.deepEqual([ids(two), ids(bare)], [["openrouter"], ["openrouter", two]]);
  const work = further("claude", { name: "Work" });
  assert.deepEqual(ids(work), ["claude"], "nobody has said anything of the first one yet");
  noteSeen("claude", { connected: false });
  assert.deepEqual(ids(work), [], "last read as signed out");
});

test("(11) a hook gets the environment of its agent", async (t) => {
  const command = 'printf "%s" "${CODEX_HOME-unset}"';
  t.after(((v) => () => { if (v === undefined) delete process.env.CODEX_HOME; else process.env.CODEX_HOME = v; })(process.env.CODEX_HOME));
  process.env.CODEX_HOME = "/of-the-server";
  assert.equal((await executeHook(command, {}, { cwd: os.tmpdir() })).out, "/of-the-server");
  assert.equal((await executeHook(command, {}, { cwd: os.tmpdir(), env: { ...process.env, CODEX_HOME: "/of-the-agent" } })).out, "/of-the-agent");
  const file = path.join(fresh(), "fired");
  await fireAgentHook("SubagentStop", {}, { hooks: [{ event: "SubagentStop", command: `${command} > "${file}"` }], cwd: os.tmpdir(), env: { ...process.env, CODEX_HOME: "/of-the-agent" } });
  assert.equal(fs.readFileSync(file, "utf8"), "/of-the-agent");
});

test("(12) the contract names the three providers, and an id belongs to exactly one of them", () => {
  assert.deepEqual(CHOICE_FIELDS, PROVIDER);
  assert.deepEqual(Object.keys(workspaceAccounts("none")), PROVIDER);
  assert.ok(!ACCOUNT_FIELDS.some((f) => /key|token/i.test(f)), "no field for a secret");
  for (const p of PROVIDER) assert.deepEqual([accountProvider(p), accountProvider(`${p}-0a1b2c3d`), isFirstAccount(p), isFirstAccount(`${p}-0a1b2c3d`)], [p, p, true, false]);
  assert.deepEqual(["nebius", "", null, "claude-1"].map(accountProvider), ["", "", "", ""]);
});
