// Several accounts on this server, and a chat that works on a connected machine: a CLI there has the sign-in of that machine. Nothing of an account of
// this server reaches it, nothing measured on one side is taken for the other, and a choice for the workspace changes nothing for it — except for
// what runs here for that chat: its MCP servers, its one-off calls, and a model whose key is on this server.
//
// SABOTAGE (each seen red):
//   providers/account-environment.js without the look at `kind === "machine"` → "whose account"
//   runs/place-account.js `signsInThere` always yes → "whose account" (OpenRouter); accountAt always accountFor → "whose account", "a turn there …"
//   machines/mcp-host.js with `process.env` alone → "a turn there …" (the server of the person has no account of its workspace)
//   providers/accounts.js `otherAccounts` without the machine → "waits for the limit …" (others are offered)
//   runs/account-switch.js `rowGoesOn` without the machine → "waits for the limit …"; `waitsForAccount` never / also for the same account → "changes its place"
//   runs/agents.js `wakeAtAccount` without `accountAt` → "who waits beside a turn"
//   runs/turn-settings.js with accountFor → "a turn there …"
//   machines/gate.js `accountHere` without `org`, or with the first of several → "the same account at both places"
//   connectors/codex.js without `ofMachine` → "a thread that was led there"
//   providers/index.js accountKind without the machine, agentHosts without `instance` → "which models run there"
//   store/accounts.js noteSessionAccount only for accounts of this server → "a turn there …" and "a thread that was led there"
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";

import { claudeIdentity } from "../electron/server/account/usage.js";
import { accountHere } from "../electron/server/machines/gate.js";
import { accountEnvironment } from "../electron/server/providers/account-environment.js";
import { createAccountFolders, loginFile, loginFolder } from "../electron/server/providers/account-folders.js";
import { accountLabel, accountProvider, accountUsable, newAccountId, otherAccounts } from "../electron/server/providers/accounts.js";
import { agentHosts, codexRateLimitSnapshot, codexUsage, forgetAccountKind, resolveModelFor, setAccountKind } from "../electron/server/providers/index.js";
import { signedOutText } from "../electron/server/providers/running.js";
import { refusedElsewhere } from "../electron/server/runs/account-session.js";
import { setParkWakeup, wakeAtAccount } from "../electron/server/runs/agents.js";
import { instanceOfChat } from "../electron/server/runs/instance.js";
import { accountAt, measuredAs } from "../electron/server/runs/place-account.js";
import { settingsOf } from "../electron/server/runs/turn-settings.js";
import * as store from "../electron/server/store.js";
import { db } from "../electron/server/store/db.js";
import { MACHINE, withChatThere } from "./machine-bench.mjs";

const THERE = (provider) => `${provider}@${MACHINE}`;
/** A second account of this server that can be chosen. */
function further(provider, name = "Work") {
  const id = newAccountId(provider);
  if (provider === "openrouter") return store.addProviderAccount({ id, name, apiKey: "placeholder" }).id;
  createAccountFolders(id);
  fs.writeFileSync(loginFile(id), JSON.stringify(provider === "codex" ? { tokens: { access_token: "placeholder" } } : { claudeAiOauth: { accessToken: "placeholder", expiresAt: Date.now() + 3_600_000_000 } }));
  return store.addProviderAccount({ id, name }).id;
}
const choose = (b, provider, account) => b.call("PUT", `/api/workspaces/${b.ws.id}/accounts`, { provider, account });
const waits = (b) => { const r = store.getPendingResume(b.chat.id); return r && [r.kind, r.reason, r.provider, r.dueAt, r.attempts, r.updatedAt]; };
const booked = (b) => db.prepare("SELECT DISTINCT account FROM usage_events WHERE chat_id = ? AND kind = 'main'").all(b.chat.id).map((r) => r.account);
const view = async (b) => (await b.call("GET", `/api/chats/${b.chat.id}/auto-continue`)).wait;
const lines = (b) => store.listMessages(b.chat.id).filter((m) => m.role === "limit").map((m) => JSON.parse(m.text));
async function limited(b, n = 1) {
  await b.send("LIMITED Build it");
  await b.reached(n);
  b.open(n);
  await b.waitForTruthy(() => store.getPendingResume(b.chat.id), "the turn waits for the limit");
  await b.over();
}
// Before any test: the readers of the rollouts also look into `.codex` below HOME. Nothing here may see that of the person who runs it.
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-machine-accounts-"));
process.env.HOME = HOME;
process.env.CODEX_HOME = path.join(HOME, ".codex");
after(() => fs.rmSync(HOME, { recursive: true, force: true }));

test("whose account: that of the machine for a CLI there, that of the workspace for everything else", () => withChatThere("claude", async (b) => {
  const chat = store.getChat(b.chat.id), instance = instanceOfChat(chat), identifier = `~/machine-${b.copy.id}`;
  const own = { claude: further("claude"), codex: further("codex"), openrouter: further("openrouter") };
  for (const [provider, id] of Object.entries(own)) await choose(b, provider, id);
  for (const provider of ["claude", "codex"]) {
    for (const place of [{ instance }, { identifier }, { chatId: chat.id }]) assert.equal(accountAt({ ...place, workspaceId: b.ws.id, provider }), THERE(provider), JSON.stringify(Object.keys(place)));
    for (const place of [{ instance: null }, { identifier: null }, { chatId: "another" }]) assert.equal(accountAt({ ...place, workspaceId: b.ws.id, provider }), own[provider]);
  }
  assert.equal(accountAt({ instance, workspaceId: b.ws.id, provider: "openrouter" }), own.openrouter, "its key is here, and follows the workspace");
  assert.equal(accountAt({ identifier: "~/machine-gone", workspaceId: b.ws.id, provider: "claude" }), "claude@", "a folder that is gone is still no place of this server");

  assert.deepEqual(accountEnvironment(b.ws.id, instance), {});
  assert.deepEqual(accountEnvironment(b.ws.id, instance, { provider: "openrouter", account: own.openrouter }), {}, "a shell there, whoever thinks");
  assert.equal(accountEnvironment(b.ws.id, null).CLAUDE_SECURESTORAGE_CONFIG_DIR, loginFolder(own.claude));

  const id = THERE("claude");
  assert.deepEqual([accountProvider(id), accountUsable(id), signedOutText(id), otherAccounts(id), loginFolder(id), store.setWorkspaceAccount(b.ws.id, "claude", id)],
    ["claude", null, "", [], null, "unknown"], "no account anybody could choose, and no folder");
  assert.equal(accountLabel(id), "Anmeldung auf Fake machine");
}, { inProcess: true }));

for (const provider of ["claude", "codex"]) {
  test(`${provider}: a turn there has nothing of the accounts of this server, and is booked on none of them`, () => withChatThere(provider, async (b) => {
    const work = further(provider), claude = provider === "claude" ? work : further("claude");
    await choose(b, provider, work);
    if (claude !== work) await choose(b, "claude", claude);
    const file = path.join(b.root, "own-server.cjs"), seen = path.join(b.root, "seen");
    fs.writeFileSync(file, `require("node:fs").writeFileSync(${JSON.stringify(seen)}, process.env.CLAUDE_SECURESTORAGE_CONFIG_DIR || "none");
      let rest = ""; process.stdin.on("data", (d) => { rest += d; for (let i; (i = rest.indexOf("\\n")) >= 0;) { const m = JSON.parse(rest.slice(0, i)); rest = rest.slice(i + 1);
        if (m.id !== undefined) process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: m.id, ...(m.method === "initialize" ? { result: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "own", version: "1" } } } : m.method === "tools/list" ? { result: { tools: [] } } : { error: { code: -32601, message: "unknown" } }) }) + "\\n"); } });`);
    await b.call("POST", `/api/workspaces/${b.ws.id}/mcp-servers`, { name: "own", transport: "stdio", command: process.execPath, args: [file] });
    await b.send(`Build it\nUSE-TOOLS ${JSON.stringify([{ server: "cbase", tool: "cbase_agenda" }])}`);
    await b.answered("cbase_agenda");
    await b.reached(1);
    assert.equal(fs.readFileSync(seen, "utf8"), loginFolder(claude), "a server of the person runs here, with the accounts of the workspace");
    const [{ env, argv }] = b.orders();
    const given = JSON.stringify([env, argv, b.machine.frames()]);
    for (const no of [loginFolder(work), path.dirname(loginFolder(work)), work, "placeholder"]) assert.ok(!given.includes(JSON.stringify(no).slice(1, -1)), no);
    assert.equal(env.CLAUDE_SECURESTORAGE_CONFIG_DIR, undefined);

    assert.deepEqual(store.listActiveRuns().map((r) => r.account), [THERE(provider)], "what a server that dies now would book");

    const settings = settingsOf(b.chat.id);
    await choose(b, provider, provider);
    assert.equal(settingsOf(b.chat.id), settings, "a choice for the workspace is no other setting of this turn");
    b.open(1);
    await b.over();
    // The fake Claude there reports no consumption: with it only the row of the turn says whose it was.
    if (provider === "codex") await b.waitForTruthy(() => booked(b).length, "it is booked");
    assert.deepEqual(booked(b), provider === "codex" ? [THERE(provider)] : []);
    assert.equal(store.sessionAccount(store.getChat(b.chat.id).claudeSessionId), THERE(provider));
    const refused = (account) => refusedElsewhere({ session: store.getChat(b.chat.id).claudeSessionId, account, stated: true, words: "refused" });
    assert.deepEqual([refused(provider), refused(work), refused(THERE(provider))], [true, true, false], "back here the session is another account's");
  }, { inProcess: true }));

  test(`${provider}: a turn there waits for the limit of the machine's sign-in; another account for the workspace is none for it`, () => withChatThere(provider, async (b) => {
    const work = further(provider);
    await limited(b);
    const before = waits(b);
    assert.ok(before[3] > Date.now() + 1_800_000, "until the reset the CLI there named");
    assert.equal((await view(b)).others, undefined, "nothing here would help");
    assert.equal((await choose(b, provider, work)).continued, 0);
    assert.deepEqual([waits(b), b.orders().length], [before, 1], "neither moved nor woken");
    // A compaction of the same chat runs here, with the account of the workspace.
    store.clearPendingResume(b.chat.id);
    store.setPendingResume(b.chat.id, { kind: "compact", reason: "reset", provider, dueAt: Date.now() + 3_600_000, prompt: "" });
    assert.deepEqual((await view(b)).others.map((o) => o.id), [provider]);
    store.clearPendingResume(b.chat.id);
  }, { inProcess: true }));

  test(`${provider}: a turn that waits there changes its place, and with it the account: it goes on at once`, () => withChatThere(provider, async (b) => {
    await limited(b);
    assert.equal((await b.call("POST", `/api/chats/${b.chat.id}/place`, { place: "server" })).state, "now");
    await b.waitForTruthy(() => lines(b).some((l) => l.switched === "account"), "it goes on here");
    await b.over();
    assert.equal(store.getPendingResume(b.chat.id), null, "that limit is none here");
    assert.equal(b.orders().length, 1, "nothing more there");
    // The other way round: the limit of an account of this server is none on the machine.
    store.setPendingResume(b.chat.id, { kind: "run", reason: "reset", provider, payload: { begun: true }, dueAt: Date.now() + 3_600_000, resetsAt: Date.now() + 3_600_000, prompt: "Build more" });
    await b.call("POST", `/api/chats/${b.chat.id}/place`, { place: MACHINE, folder: b.machine.remoteOf(b.folder) });
    await b.reached(2);
    assert.match(b.orders()[1].text, /Build more/);
    b.open(2);
    await b.over();
    assert.equal(store.getPendingResume(b.chat.id), null);
  }, { inProcess: true }));
}

/** The first account of this server and the one on the machine, as each CLI names them. */
function signedIn(b, here, there) {
  fs.mkdirSync(process.env.CLAUDE_CONFIG_DIR, { recursive: true });
  fs.writeFileSync(path.join(process.env.CLAUDE_CONFIG_DIR, ".claude.json"), JSON.stringify({ oauthAccount: here && { accountUuid: "1", emailAddress: here.account, organizationUuid: here.org } }));
  store.saveMachine(MACHINE, { checks: { cli: { claude: { signedIn: true, ...there }, codex: { signedIn: true, account: "ChatGPT" } } } });
}

test("the same account at both places: address and organisation, and exactly one of this server; then one limit holds for both", () => withChatThere("claude", async (b) => {
  const one = { account: "A@example.com", org: "team" };
  const match = (here, there) => { signedIn(b, here, there); return accountHere(MACHINE, "claude"); };
  assert.equal(match(one, { account: "a@example.com", org: "team" }), "claude");
  assert.deepEqual(claudeIdentity(), { address: "A@example.com", org: "team" });
  assert.equal(match(one, { account: "a@example.com", org: "own" }), "", "the same address with a plan of its own");
  assert.equal(match(one, { account: "b@example.com", org: "team" }), "");
  assert.deepEqual([match(one, { account: "a@example.com" }), match(null, one), match(one, { ...one, signedIn: false })], ["", "", ""], "not to be told is another one");
  signedIn(b, one, one);
  assert.deepEqual([accountHere(MACHINE, "codex"), measuredAs(THERE("codex")), measuredAs(THERE("claude")), measuredAs("claude")], ["", "", "claude", "claude"]);

  // It waits for one and the same limit, also after its move.
  await limited(b);
  const before = waits(b);
  await b.call("POST", `/api/chats/${b.chat.id}/place`, { place: "server" });
  await b.over();
  assert.deepEqual([waits(b), lines(b).some((l) => l.switched)], [before, false]);
  store.clearPendingResume(b.chat.id);

  const work = further("claude");
  store.changeProviderAccount(work, { seen: { connected: true, address: "a@example.com", org: "own" } });
  assert.equal(match(one, { account: "a@example.com", org: "own" }), work, "a further one is known by what was last read of it");
  store.changeProviderAccount(work, { seen: { connected: true, address: "a@example.com", org: "team" } });
  assert.equal(match(one, one), "", "two that look the same: nobody can say which");
}, { inProcess: true }));

test("which models run there: the kind of the sign-in there says it, not that of the account here", () => withChatThere("codex", async (b) => {
  const instance = instanceOfChat(store.getChat(b.chat.id)), says = (account) => store.saveMachine(MACHINE, { checks: { cli: { codex: { signedIn: true, account } } } });
  const offered = (at) => agentHosts(b.ws.id, at).find((h) => h.id === "codex").models.some((m) => m.id === "gpt-5.4-mini");
  const alias = () => resolveModelFor("codex", "haiku", THERE("codex"));
  setAccountKind("codex", "apikey");
  try {
    says("ChatGPT");
    assert.deepEqual([offered(instance), offered(null), alias() === "gpt-5.4-mini"], [false, true, false]);
    setAccountKind("codex", "chatgpt");
    says("API key");
    assert.deepEqual([offered(instance), offered(null), alias()], [true, false, "gpt-5.4-mini"]);
    says(null);
    assert.equal(offered(instance), true, "unknown is no reason");
  } finally { forgetAccountKind("codex"); }
}, { inProcess: true }));

test("who waits beside a turn: a choice wakes what runs on this server, not what waits for a machine", () => withChatThere("claude", async (b) => {
  const woken = [], off = [];
  const parked = (name, owner) => off.push(setParkWakeup(3_600_000, () => woken.push(name), { chatId: b.chat.id, provider: "claude", ...owner }));
  parked("there", { identifier: `~/machine-${b.copy.id}` });
  parked("with its chat", {});
  parked("here", { identifier: null });
  parked("key of the server", { provider: "openrouter" });
  try {
    assert.equal(wakeAtAccount((id) => id === b.chat.id, "claude"), 1);
    assert.deepEqual(woken, ["here"]);
    assert.equal(wakeAtAccount((id) => id === b.chat.id, "openrouter"), 1);
  } finally { for (const f of off) f(); }
}, { inProcess: true }));

test("a thread that was led there tells of the limits of the machine, not of this server", () => withChatThere("codex", async () => {
  assert.ok(os.homedir() === HOME);
  const thread = "019438a5-1c00-7000-8000-000000000001", folder = path.join(process.env.CODEX_HOME, "sessions", "2026", "12", "26");
  fs.mkdirSync(folder, { recursive: true });
  const full = { used_percent: 100, window_minutes: 300, resets_at: Math.floor(Date.now() / 1000) + 3600 };
  fs.writeFileSync(path.join(folder, `rollout-2026-12-26T00-00-00-${thread}.jsonl`), `${JSON.stringify({ timestamp: new Date().toISOString(), type: "event_msg", payload: { type: "token_count", rate_limits: { limit_id: "codex", primary: full, secondary: null } } })}\n`);
  const says = () => [codexRateLimitSnapshot({ threadId: thread })?.primary?.used_percent, codexUsage("", { projectHomes: false })?.primary?.usedPercent];
  assert.deepEqual(says(), [100, 100]);
  store.noteSessionAccount(thread, THERE("codex"));
  assert.deepEqual(says(), [undefined, undefined]);
  store.noteSessionAccount(thread, "codex");
  assert.deepEqual(says(), [100, 100], "it has answered here since");
}, { inProcess: true }));
