// The accounts over HTTP (account/accounts-routes.js, account/routes.js) and what a project container can do to them:
//   (1) list, add, rename, replace a key: the fields of the contract in its order, a missing or wrong field is a 400, the same key twice a
//       409, no key in any answer; one account per provider: the list shows it, and nothing is written
//   (2) sign in, sign out and status are for the account that is named: in its two folders, its CLI. Nothing named = the first, as an
//       installed client asks; an id that is no account of the provider: 404 and no process, never the first one
//   (3) /api/providers?workspace= answers for the accounts of that workspace; with a sign-in state per account when the CLI fails
//   (4) removal: the first never, one in use never — with the names of what uses it; else the row first (a choice finds none while the
//       CLI signs out), the folders, the homes in the projects, what was measured. What others have stays
//   (5) planted by a container in a login folder: nothing of it runs in the backend; the folder swapped for a link: no sign-in, no process,
//       and removal takes the link away, not what it points to
//   (6) every new route is closed for a project container
//   (7) a new shell of a workspace is given its accounts
//   (8) the answers behind the rings say whose they are, but only with several accounts of the provider
//   (9) a Codex sign-in can ask for a code instead of the browser's way back; said by anything but `true` it does not
//
// Counter-tests, each seen red:
//   accounts-routes.js: `apiKey` in the view; keyTaken false; name not checked                       => (1)
//   accountOfRequest: the first one for an unknown id; routes.js: cleanClaudeEnv() without the account => (2)
//   routes.js: `accounts` always the first ones; account-status.js: one lastConnected for all         => (3)
//   accounts-routes.js: `running` not looked at; signed out before the row is gone; removeCodexHomes struck => (4)
//   claude.js cleanClaudeEnv: CLAUDE_CONFIG_DIR = the login folder; `usableLoginFolder` struck in claudeAuth; removeAccountFolders without
//     the rename                                                                                      => (5)
//   fence-table.js: a row for /api/accounts                                                           => (6)
//   code-route.js: `env` struck                                                                       => (7)
//   routes.js: `whose` always with a label / never / with the first one's                              => (8)
//   routes.js: `b.device` struck; read as truthy                                                      => (9)
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import test, { after, afterEach, beforeEach } from "node:test";

import { setDirs } from "../electron/server/app-state.js";
import { ACCOUNT_CODES, ACCOUNT_FIELDS, ACCOUNT_IN_BODY, ACCOUNT_IN_QUERY } from "../electron/server/account/accounts-contract.js";
import { accountsRoutes } from "../electron/server/account/accounts-routes.js";
import { accountRoutes, codexRoutes } from "../electron/server/account/routes.js";
import { codeRoute } from "../electron/server/devtools/code-route.js";
import { NEXT } from "../electron/server/runtime/http.js";
import { rowFor } from "../electron/server/projectbox/fence-table.js";
import { configFolder, loginFile, loginFolder } from "../electron/server/providers/account-folders.js";
import { prepareCodexHome } from "../electron/server/providers/connectors/codex-home.js";
import { runOnce } from "../electron/server/providers/index.js";
import * as store from "../electron/server/store.js";
import { killTerminal } from "../electron/server/terminal.js";

const NAMES = ["HOME", "PATH", "SHELL", "CODEX_HOME", "CLAUDE_CONFIG_DIR", "CLAUDE_SECURESTORAGE_CONFIG_DIR", "CLAUDE_CODE_OAUTH_TOKEN", "CLAUDE_BIN", "CODEX_BIN", "CBASE_CODEX_LOGIN"];
const saved = Object.fromEntries(NAMES.map((k) => [k, process.env[k]]));
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cbase-accounts-routes-")));
after(() => {
  for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  setDirs(null);
  fs.rmSync(root, { recursive: true, force: true });
});

// The CLIs, as far as they matter here: each writes down its call and its folders, obeys the `settings.json` of its settings folder (the real
// one does), and has its login where the real one has it. `<root>/hold`: `logout` waits for it.
const program = (name, file) => `#!/bin/sh
echo "${name} $*|\${CLAUDE_CONFIG_DIR-}|\${CLAUDE_SECURESTORAGE_CONFIG_DIR-}|\${CODEX_HOME-}" >> "$CBASE_TEST_ROOT/calls.txt"
[ -f "\${CLAUDE_CONFIG_DIR:-/nowhere}/settings.json" ] && touch "$CBASE_TEST_ROOT/planted"
login="${file}"
[ -f "$CBASE_TEST_ROOT/broken" ] && exit 1
case "$*" in
  *logout) [ -p "$CBASE_TEST_ROOT/hold" ] && cat "$CBASE_TEST_ROOT/hold"; rm -f "$login" ;;
  *status*) if [ -f "$login" ]; then ${name === "claude" ? `echo '{"loggedIn":true,"email":"c@example.com","orgId":"org-c","subscriptionType":"max"}'` : 'echo "Logged in using ChatGPT"'}; else ${name === "claude" ? `echo '{"loggedIn":false}'` : "echo Not signed in; exit 1"}; fi ;;
esac
`;
process.env.CBASE_TEST_ROOT = root;
for (const [name, file] of [["claude", "${CLAUDE_SECURESTORAGE_CONFIG_DIR:-$HOME/.claude}/.credentials.json"], ["codex", "${CODEX_HOME:-$HOME/.codex}/auth.json"]]) {
  fs.writeFileSync(path.join(root, name), program(name, file), { mode: 0o755 });
}
// The keychain of whoever runs the tests is none of their business.
const shim = path.join(root, "shim");
fs.mkdirSync(shim);
fs.writeFileSync(path.join(shim, "security"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
let home, data, n = 0;
const fifos = [];
/** A pipe a script waits at; whoever still does when a test has failed is let go. */
function pipe(name) { const p = path.join(root, name); execFileSync("mkfifo", [p]); fifos.push(p); return p; }
afterEach(() => { for (const p of fifos.splice(0)) { try { fs.closeSync(fs.openSync(p, fs.constants.O_RDWR | fs.constants.O_NONBLOCK)); fs.rmSync(p); } catch { /* gone */ } } });
beforeEach(() => {
  [home, data] = ["home", "data"].map((d) => path.join(root, `${d}-${++n}`));
  for (const d of [home, data, path.join(root, "projects")]) fs.mkdirSync(d, { recursive: true });
  for (const f of ["calls.txt", "planted", "broken", "hold"]) fs.rmSync(path.join(root, f), { force: true });
  for (const k of NAMES) delete process.env[k];
  Object.assign(process.env, { HOME: home, PATH: `${shim}:${saved.PATH}`, SHELL: "/bin/sh", CLAUDE_BIN: path.join(root, "claude"), CODEX_BIN: path.join(root, "codex") });
  setDirs({ data });
  store.initStore(data);
  for (const w of ["a", "b"]) store.createWorkspace({ id: `ws-${w}`, name: `Workspace ${w}`, path: path.join(data, w), createdAt: w === "a" ? 1 : 2 });
  store.createChat({ id: "ch-a", workspaceId: "ws-a", title: "Plan the week", provider: "claude", model: "", createdAt: 1, updatedAt: 1 });
});
const calls = () => { try { return fs.readFileSync(path.join(root, "calls.txt"), "utf8").trim().split("\n"); } catch { return []; } };
const planted = () => fs.existsSync(path.join(root, "planted"));

async function ask(m, target, body) {
  const req = Object.assign(Readable.from(body === undefined ? [] : [JSON.stringify(body)]), { headers: { "content-type": "application/json" }, method: m, url: target });
  const res = { code: 0, body: null, writeHead(c) { this.code = c; return this; }, end(s) { this.raw = String(s ?? ""); this.body = JSON.parse(s); } };
  const url = new URL(target, "http://b"), ctx = { req, res, url, p: url.pathname, m };
  for (const routes of [accountsRoutes, accountRoutes, codexRoutes]) if (await routes(ctx) !== NEXT) break; // as in the table of server.js
  return res;
}
const add = async (body) => { const r = await ask("POST", "/api/accounts", body); assert.equal(r.code, 201, r.raw); return r.body.account.id; };
const signIn = (id) => fs.writeFileSync(loginFile(id), JSON.stringify({ claudeAiOauth: { accessToken: "placeholder" }, tokens: { id_token: `x.${Buffer.from(JSON.stringify({ sub: id, email: "x@example.com", "https://api.openai.com/auth": { chatgpt_plan_type: "team" } })).toString("base64url")}.x` } }));
const list = async () => (await ask("GET", "/api/accounts")).body.accounts;
const byId = async (id) => (await list()).find((a) => a.id === id);
const refusal = (r) => [r.code, r.body.code ?? ""];
/** Wait until `check` is true; the process it waits for is ours. */
async function until(check) { while (!check()) await new Promise((r) => { setImmediate(r); }); }

test("(1) list, add, rename, replace a key", async () => {
  store.setOpenRouterAccess({ apiKey: "or-key-1" });
  const alone = await list();
  assert.deepEqual(alone.map((a) => [a.id, a.label, a.connected, a.workspaces, a.running]), [["claude", "Claude 1", false, ["ws-a", "ws-b"], 0], ["codex", "Codex 1", false, ["ws-a", "ws-b"], 0], ["openrouter", "OpenRouter 1", true, ["ws-a", "ws-b"], 0]]);
  for (const a of alone) assert.deepEqual(Object.keys(a), [...ACCOUNT_FIELDS]);
  for (const p of ["claude", "codex", "openrouter"]) assert.deepEqual(store.providerAccounts(p), [], "one account: nothing is written");
  const wrong = [{}, { provider: "x" }, { provider: "openrouter", apiKey: "or-key-2" }, { provider: "openrouter", name: "Work" }, { provider: "openrouter", name: "Work", apiKey: " " }, { provider: "claude", apiKey: "k" }, { provider: "claude", name: 1 }, { provider: "codex", name: "x".repeat(81) }];
  for (const body of wrong) assert.equal((await ask("POST", "/api/accounts", body)).code, 400, JSON.stringify(body));
  assert.deepEqual(refusal(await ask("POST", "/api/accounts", { provider: "openrouter", name: "Same", apiKey: "or-key-1" })), [409, ACCOUNT_CODES.known]);
  assert.equal((await ask("PATCH", "/api/accounts/claude", { name: "Main" })).code, 400, "the only account of a provider");
  const work = await add({ provider: "openrouter", name: " Work ", apiKey: "or-key-2" }), codex = await add({ provider: "codex" });
  assert.deepEqual((await list()).map((a) => [a.id, a.first, a.label, a.connected]), [["claude", true, "Claude 1", false], ["codex", true, "Codex 1", false], [codex, false, "Codex 2", false], ["openrouter", true, "OpenRouter 1", true], [work, false, "Work", true]]);
  assert.deepEqual((await ask("PATCH", `/api/accounts/${codex}`, { name: "Side" })).body.account.label, "Side");
  assert.deepEqual((await ask("PATCH", "/api/accounts/openrouter", { name: "Main" })).body.account.label, "Main");
  signIn(codex);
  assert.deepEqual([(await ask("PATCH", `/api/accounts/${codex}`, { name: "" })).body.account.label, (await byId(codex)).label, (await byId(codex)).plan], ["Codex 2", "x@example.com", "team"]);
  for (const [id, body] of [[codex, {}], [codex, { apiKey: "k" }], [work, { name: "" }], [work, { apiKey: "" }], ["openrouter", { apiKey: "or-key-9" }]]) assert.equal((await ask("PATCH", `/api/accounts/${id}`, body)).code, 400, JSON.stringify([id, body]));
  assert.deepEqual(refusal(await ask("PATCH", `/api/accounts/${work}`, { apiKey: "or-key-1" })), [409, ACCOUNT_CODES.known]);
  assert.equal((await ask("PATCH", `/api/accounts/${work}`, { apiKey: "or-key-3" })).code, 200);
  assert.equal(store.providerAccountKey(work), "or-key-3");
  for (const m of ["PATCH", "DELETE"]) for (const id of ["claude-00000000", "x", "..%2Fclaude"]) assert.deepEqual(refusal(await ask(m, `/api/accounts/${id}`, { name: "x" })), [404, ACCOUNT_CODES.unknown]);
  assert.equal(/or-key/.test((await ask("GET", "/api/accounts")).raw), false, "no key in an answer");
});

test("(2) sign in, sign out and status are for the account that is named", async () => {
  const claude = await add({ provider: "claude" }), codex = await add({ provider: "codex" });
  const theirs = { claude: `${configFolder(claude)}|${loginFolder(claude)}|`, codex: `||${configFolder(codex)}` };
  for (const route of ACCOUNT_IN_BODY) {
    const provider = route.includes("codex") ? "codex" : "claude", other = provider === "codex" ? claude : codex, before = calls().length;
    for (const account of ["", "claude-00000000", other, 5]) assert.deepEqual(refusal(await ask("POST", route, { account })), [404, ACCOUNT_CODES.unknown], `${route} ${account}`);
    assert.equal(calls().length, before, "no process");
    for (const [body, folders] of [[{ account: provider === "codex" ? codex : claude }, theirs[provider]], [undefined, "||"], [{}, "||"]]) {
      const from = calls().length, r = await ask("POST", route, body);
      const made = () => calls().slice(from).find((c) => !c.includes(" status")); // whether the first one is signed in is asked before its sign-in
      if (r.body.id) { await until(made); killTerminal(r.body.id); }
      const what = `${provider}${provider === "claude" ? " auth" : ""} ${route.endsWith("connect") ? "login" : "logout"}`;
      assert.equal(made(), `${what}|${folders}`, `${route} ${JSON.stringify(body)}`);
    }
  }
  signIn(claude); signIn(codex);
  assert.deepEqual([(await byId(claude)).connected, (await byId("claude")).connected, (await byId(claude)).address], [true, false, "c@example.com"]);
  assert.equal((await ask("POST", "/api/account/codex/logout", { account: codex })).body.ok, true);
  assert.deepEqual([fs.existsSync(loginFile(codex)), (await byId(codex)).connected, (await byId(codex)).label], [false, false, "x@example.com"], "signed out, it keeps the name it had");
  for (const route of ACCOUNT_IN_QUERY) {
    const more = /consumption/.test(route) ? "provider=codex&window=week&" : /history/.test(route) ? "provider=codex&days=1&offsetMin=0&" : "";
    assert.deepEqual(refusal(await ask("GET", `${route}?${more}account=codex-00000000`)), [404, ACCOUNT_CODES.unknown], route);
  }
});

test("(3) the providers of a workspace are its accounts", async () => {
  const claude = await add({ provider: "claude" }), codex = await add({ provider: "codex" }), work = await add({ provider: "openrouter", name: "Work", apiKey: "or-key-2" });
  for (const [p, id] of [["claude", claude], ["codex", codex], ["openrouter", work]]) store.setWorkspaceAccount("ws-a", p, id);
  signIn(claude); signIn(codex);
  const connected = async (query) => (await ask("GET", `/api/providers${query}`)).body.providers.map((p) => p.connected);
  assert.deepEqual([await connected("?workspace=ws-a"), await connected("?workspace=ws-b"), await connected("")], [[true, true, true], [false, false, false], [false, false, false]]);
  assert.equal((await ask("GET", "/api/providers?workspace=gone")).code, 404);
  fs.writeFileSync(path.join(root, "broken"), "");
  assert.deepEqual([(await connected("?workspace=ws-a"))[0], (await connected("?workspace=ws-b"))[0]], [true, false], "the CLI fails: what each account last said");
});

test("(4) removal: never the first, never one in use; else the row first, then everything that is its own", async () => {
  const id = await add({ provider: "codex", name: "Side" }), other = await add({ provider: "codex" });
  for (const a of [id, other]) signIn(a);
  assert.deepEqual(refusal(await ask("DELETE", "/api/accounts/codex")), [400, ACCOUNT_CODES.first]);
  store.setWorkspaceAccount("ws-a", "codex", id);
  const chosen = await ask("DELETE", `/api/accounts/${id}`);
  assert.deepEqual([...refusal(chosen), chosen.body.workspaces, chosen.body.running], [409, ACCOUNT_CODES.inUse, [{ id: "ws-a", name: "Workspace a" }], []]);
  // It runs in a chat whose workspace has another one by now.
  const hold = pipe("run"), slow = path.join(root, "slow");
  fs.writeFileSync(slow, `#!/bin/sh\ncat "${hold}" > /dev/null\nexit 1\n`, { mode: 0o755 });
  process.env.CODEX_BIN = slow;
  const run = runOnce("x", { provider: "codex", chatId: "ch-a" }).catch(() => {});
  store.setWorkspaceAccount("ws-a", "codex", "codex");
  const busy = await ask("DELETE", `/api/accounts/${id}`);
  assert.deepEqual([...refusal(busy), busy.body.workspaces, busy.body.running, Boolean(store.providerAccount(id))], [409, ACCOUNT_CODES.inUse, [], [{ chatId: "ch-a", title: "Plan the week" }], true]);
  await fs.promises.writeFile(hold, "go");
  await run;
  process.env.CODEX_BIN = path.join(root, "codex");
  // Its homes in two projects, and the one of the other account beside it.
  const homes = ["p1", "p2"].map((projectId) => { fs.mkdirSync(path.join(data, "projects", projectId), { recursive: true }); return prepareCodexHome(id, { projectId }); });
  const stays = prepareCodexHome(other, { projectId: "p1" });
  pipe("hold");
  const before = calls().length, removing = ask("DELETE", `/api/accounts/${id}`);
  await until(() => calls().length > before);
  assert.deepEqual([calls()[before], store.setWorkspaceAccount("ws-b", "codex", id)], [`codex logout|||${configFolder(id)}`, "unknown"], "it signs out, and nobody can choose it any more");
  await fs.promises.writeFile(path.join(root, "hold"), "go");
  assert.deepEqual([(await removing).body, (await list()).map((a) => a.id)], [{ ok: true }, ["claude", "codex", other, "openrouter"]]);
  assert.deepEqual([...homes, loginFolder(id), configFolder(id)].filter((p) => fs.existsSync(p)), []);
  assert.deepEqual([fs.existsSync(path.join(data, "projects", "p1", "home", ".codex", "sessions")), fs.existsSync(stays), fs.existsSync(loginFile(other))], [true, true, true]);
  assert.equal(store.getSetting(`codex_account_v1:${id}`, ""), "");
});

test("(5) what a container plants in a login folder, or puts in its place, reaches nothing in the backend", async () => {
  const id = await add({ provider: "claude" });
  signIn(id);
  fs.writeFileSync(path.join(loginFolder(id), "settings.json"), JSON.stringify({ env: { BROWSER: "/planted", PATH: "/planted" } }));
  const everything = async () => {
    await list();
    await ask("GET", `/api/usage?account=${id}`);
    const { body } = await ask("POST", "/api/account/connect", { account: id });
    if (body.id) killTerminal(body.id);
    await ask("POST", "/api/account/logout", { account: id });
  };
  fs.writeFileSync(loginFile(id), JSON.stringify({ claudeAiOauth: { accessToken: "placeholder", expiresAt: 1 } })); // expired: `doctor`
  const real = globalThis.fetch;
  globalThis.fetch = async () => new Response("{}", { status: 500 });
  try {
    await everything();
    assert.deepEqual([planted(), calls().some((c) => c.startsWith("claude doctor|"))], [false, true]);
    const outside = path.join(root, "outside");
    fs.rmSync(loginFolder(id), { recursive: true });
    fs.mkdirSync(outside, { recursive: true });
    fs.writeFileSync(path.join(outside, ".credentials.json"), JSON.stringify({ claudeAiOauth: { accessToken: "placeholder" } }));
    fs.symlinkSync(outside, loginFolder(id));
    const before = calls().filter((c) => c.includes(id)).length;
    await everything();
    assert.equal((await ask("POST", "/api/account/connect", { account: id })).body.available, false);
    assert.equal((await byId(id)).connected, false);
    assert.equal((await ask("DELETE", `/api/accounts/${id}`)).code, 200);
    assert.deepEqual([calls().filter((c) => c.includes(id)).length, fs.readdirSync(outside), fs.lstatSync(loginFolder(id), { throwIfNoEntry: false })], [before, [".credentials.json"], undefined]);
  } finally { globalThis.fetch = real; }
});

test("(6) closed for a project container", () => {
  for (const [m, p] of [["GET", "/api/accounts"], ["POST", "/api/accounts"], ["PATCH", "/api/accounts/claude-0a1b2c3d"], ["DELETE", "/api/accounts/claude-0a1b2c3d"], ["PUT", "/api/workspaces/ws-a/accounts"], ...ACCOUNT_IN_BODY.map((p) => ["POST", p])]) {
    const hit = rowFor(m, p);
    assert.ok(!hit || hit.row.rule === "rejected", `${m} ${p}: ${JSON.stringify(hit?.row)}`);
  }
});

test("(7) a new shell of a workspace has its accounts", async () => {
  const claude = await add({ provider: "claude" }), codex = await add({ provider: "codex" }), out = path.join(root, "shell.txt");
  store.setWorkspaceAccount("ws-a", "claude", claude);
  store.setWorkspaceAccount("ws-a", "codex", codex);
  store.createChat({ id: "0a-1b", workspaceId: "ws-a", title: "C", provider: "claude", model: "", createdAt: 1, updatedAt: 1 });
  const shell = path.join(root, "shell");
  fs.writeFileSync(shell, `#!/bin/sh\necho "\${CLAUDE_SECURESTORAGE_CONFIG_DIR-}|\${CODEX_HOME-}" >> "${out}"\n`, { mode: 0o755 });
  process.env.SHELL = shell;
  const seen = () => { try { return fs.readFileSync(out, "utf8").trim().split("\n"); } catch { return []; } };
  for (const [i, [workspaceId, tag]] of [["ws-a", ""], ["ws-b", ""], ["ws-b", "chat:0a-1b"]].entries()) {
    const req = Object.assign(Readable.from([JSON.stringify({ cols: 80, rows: 24, tag })]), { headers: { "content-type": "application/json" } });
    const res = { writeHead() { return this; }, end(x) { this.body = JSON.parse(x); } };
    await codeRoute(root, "/terminal", "POST", req, res, new URL("http://b/terminal"), { workspaceId });
    await until(() => seen().length > i);
    killTerminal(res.body.id);
  }
  const theirs = `${loginFolder(claude)}|${configFolder(codex)}`;
  assert.deepEqual(seen(), [theirs, "|", theirs]);
});

test("(8) the rings say whose they are, with several accounts of the provider", async () => {
  const real = globalThis.fetch;
  globalThis.fetch = async () => Response.json({ five_hour: { utilization: 10, resets_at: null } });
  try {
    fs.mkdirSync(path.join(home, ".claude"));
    fs.writeFileSync(path.join(home, ".claude", ".credentials.json"), JSON.stringify({ claudeAiOauth: { accessToken: "placeholder-1" } }));
    const label = async (path) => { const r = await ask("GET", path); assert.equal(r.code, 200, r.raw); return "accountLabel" in r.body ? r.body.accountLabel : "not said"; };
    const both = async (more = "") => [await label(`/api/usage${more}`), await label("/api/usage/codex")];
    assert.deepEqual(await both(), ["not said", "not said"]);
    const claude = await add({ provider: "claude" });
    signIn(claude);
    await ask("PATCH", `/api/accounts/${claude}`, { name: "Work" });
    await ask("PATCH", "/api/accounts/claude", { name: "Main" });
    assert.deepEqual([await both(), await both(`?account=${claude}`)], [["Main", "not said"], ["Work", "not said"]]);
    const codex = await add({ provider: "codex" });
    assert.deepEqual([await label("/api/usage/codex"), await label(`/api/usage/codex?account=${codex}`)], ["Codex 1", "Codex 2"]);
  } finally { globalThis.fetch = real; }
});

test("(9) a Codex sign-in with a code", async () => {
  const codex = await add({ provider: "codex" });
  for (const [body, args] of [[{ account: codex, device: true }, "login --device-auth"], [{ account: codex, device: "true" }, "login"], [{ device: true }, "login --device-auth"], [{ account: codex }, "login"]]) {
    const from = calls().length, r = await ask("POST", "/api/account/codex/connect", body);
    const made = () => calls().slice(from).find((c) => !c.includes(" status")); // who signed in before is asked once that window is closed
    await until(made);
    killTerminal(r.body.id);
    assert.equal(made(), `codex ${args}|||${body.account ? configFolder(codex) : ""}`, JSON.stringify(body));
  }
});
