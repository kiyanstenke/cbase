// The name an account has on every screen (account/usage.js, account/account-status.js, providers/accounts.js accountLabel). All Claude runs
// share one settings folder, and each writes ITS account into the `.claude.json` there: a further account may never lend the first one its name.
//   (1) a further account signs out while the shared file names it: the first one keeps its name and its usage, also after a restart
//   (2) a further account signs in as somebody else, by the sign-in window: likewise for the name it had before
//   (3) it is removed after its sign-out: likewise, for every name it had
//   (4) the first account signs out, or its sign-in opens, and it comes back as the person a further one was: then it has that name
//   (5) two accounts of a provider never have the same name: plan, else organisation, else a number; one alone keeps its bare name
//
// Counter-tests, each seen red:
//   account/routes.js: `rememberMark` struck before the sign-out AND in claudeStatus; usage.js marksOf without `seen.marks`   => (1), (2), (3)
//   accounts-routes.js remove: `marksOf` read after the row is gone                                                      => (3)
//   usage.js forgetUsage: forgetRemoved instead of forgetMarks / routes.js: `forgetMarks` struck at the sign-in            => (4), one each
//   accountLabel: always `a.name`; without the plan; without the organisation; account-status.js accountView with its own rule => (5)
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { Readable } from "node:stream";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { after, beforeEach } from "node:test";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-accounts-names-")), shim = path.join(root, "shim");
fs.mkdirSync(shim);
fs.writeFileSync(path.join(shim, "security"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
// As measured at the pinned version: the status names whom the `.claude.json` of the settings folder names; the sign-out deletes the login and
// that name; the sign-in writes both. Who signs in stands in `<root>/person`.
fs.writeFileSync(path.join(shim, "claude"), `#!/bin/sh
F="\${CLAUDE_CONFIG_DIR:-$HOME}/.claude.json"
L="$CLAUDE_SECURESTORAGE_CONFIG_DIR/.credentials.json"
case "$*" in
  "auth logout") rm -f "$L"; echo '{}' > "$F" ;;
  "auth login") P=$(cat "${root}/person"); printf '{"claudeAiOauth":{"accessToken":"placeholder-%s"}}' "$P" > "$L"; printf '{"oauthAccount":{"accountUuid":"%s"}}' "$P" > "$F"; touch "${root}/in" ;;
  "auth status --json") [ -f "$L" ] || { echo '{"loggedIn":false}'; exit 1; }
    printf '{"loggedIn":true,"email":"%s@example.com","orgId":"org","subscriptionType":"max"}' "$(sed -n 's/.*"accountUuid":"\\([^"]*\\)".*/\\1/p' "$F" 2>/dev/null)" ;;
esac
`, { mode: 0o755 });
const NAMES = ["HOME", "PATH", "CLAUDE_BIN", "CLAUDE_SECURESTORAGE_CONFIG_DIR", "CLAUDE_CODE_OAUTH_TOKEN", "CLAUDE_CONFIG_DIR", "CODEX_HOME"];
const saved = Object.fromEntries(NAMES.map((k) => [k, process.env[k]])), realFetch = globalThis.fetch;
for (const k of NAMES.slice(4)) delete process.env[k];
Object.assign(process.env, { PATH: `${shim}:${process.env.PATH}`, CLAUDE_BIN: path.join(shim, "claude") });

const { DIRS, setDirs } = await import("../electron/server/app-state.js");
const store = await import("../electron/server/store.js");
const { fetchUsageLimits, forgetUsage, usageInMemory } = await import("../electron/server/account/usage.js");
const { accountsRoutes } = await import("../electron/server/account/accounts-routes.js");
const { signInOpen } = await import("../electron/server/account/account-status.js");
const { accountRoutes } = await import("../electron/server/account/routes.js");
const { configFolder } = await import("../electron/server/providers/account-folders.js");
const { accountLabel, otherAccounts } = await import("../electron/server/providers/accounts.js");
const { NEXT } = await import("../electron/server/runtime/http.js");
const { killTerminal } = await import("../electron/server/terminal.js");
after(() => {
  for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  globalThis.fetch = realFetch;
  setDirs(null);
  fs.rmSync(root, { recursive: true, force: true });
});

let home, n = 0;
beforeEach(() => {
  home = path.join(root, `home-${++n}`);
  const data = path.join(root, `data-${n}`), login = path.join(root, `login-${n}`);
  for (const d of [home, data, login]) fs.mkdirSync(d);
  Object.assign(process.env, { HOME: home, CLAUDE_SECURESTORAGE_CONFIG_DIR: login });
  setDirs({ ...DIRS, data });
  store.initStore(data);
  forgetUsage();
});

async function ask(m, target, body) {
  const req = Object.assign(Readable.from(body === undefined ? [] : [JSON.stringify(body)]), { headers: { "content-type": "application/json" }, method: m, url: target });
  const res = { code: 0, body: null, writeHead(c) { this.code = c; return this; }, end(s) { this.body = JSON.parse(s); } };
  const url = new URL(target, "http://b"), ctx = { req, res, url, p: url.pathname, m };
  for (const routes of [accountsRoutes, accountRoutes]) if (await routes(ctx) !== NEXT) break;
  return res;
}
let size = 0;
/** Somebody's run rewrites the file all runs share. Never the same length twice: whether it changed is read from time and size. */
const runOf = (person) => fs.writeFileSync(path.join(home, ".claude.json"), JSON.stringify({ numStartups: "x".repeat(++size), oauthAccount: { accountUuid: person } }));
/** The sign-in window of an account, with this person in the browser. */
async function signIn(person, account) {
  fs.writeFileSync(path.join(root, "person"), person);
  fs.rmSync(path.join(root, "in"), { force: true });
  const { body } = await ask("POST", "/api/account/connect", account ? { account } : {});
  while (!fs.existsSync(path.join(root, "in"))) await new Promise((r) => { setImmediate(r); });
  killTerminal(body.id);
  while (signInOpen(account || "claude")) await new Promise((r) => { setImmediate(r); }); // until it is known who that was
}
const signOut = async (account) => assert.equal((await ask("POST", "/api/account/logout", account ? { account } : {})).body.ok, true);
const names = async () => (await ask("GET", "/api/accounts")).body.accounts.filter((a) => a.provider === "claude").map((a) => `${a.label} ${a.connected}`);
/** What every screen says of the first account, and what was measured of it — in this process, and in one that starts now. */
async function first() {
  const { body } = await ask("GET", "/api/account"), again = await import(`../electron/server/account/usage.js?restart=${++size}`);
  return [body.email, store.providerAccount("claude").seen.address, usageInMemory()?.fiveHour.utilization, again.usageInMemory()?.fiveHour.utilization];
}
const FIRST = ["first@example.com", "first@example.com", 40, 40];
/** Signed in as first@, measured; a further one as work@, whose run was the last one here. */
async function two() {
  await signIn("first");
  const { account } = (await ask("POST", "/api/accounts", { provider: "claude" })).body;
  globalThis.fetch = async () => new Response(JSON.stringify({ five_hour: { utilization: 40, resets_at: new Date(Date.now() + 3.6e6).toISOString() } }));
  await fetchUsageLimits({ force: true });
  globalThis.fetch = async () => new Response("{}", { status: 429 });
  await signIn("work", account.id);
  runOf("work");
  return account.id;
}

test("(1) a further account signs out: the first one keeps its name and its usage", async () => {
  const id = await two();
  await signOut(id); // no list was read since its sign-in
  assert.deepEqual([await names(), await first()], [["first@example.com true", "work@example.com false"], FIRST]);
});

test("(2) a further account signs in as somebody else: the first one keeps its name", async () => {
  const id = await two();
  assert.deepEqual([await names(), await first()], [["first@example.com true", "work@example.com true"], FIRST]);
  await signIn("other", id);
  assert.deepEqual([await names(), await first()], [["first@example.com true", "other@example.com true"], FIRST]);
});

test("(3) removed after its sign-out, with two names behind it", async () => {
  const id = await two();
  await names();
  await signIn("other", id);
  await signOut(id);
  assert.equal((await ask("DELETE", `/api/accounts/${id}`)).code, 200);
  for (const person of ["other", "work"]) {
    runOf(person); // the end of a run that began before
    assert.deepEqual([await names(), await first()], [["first@example.com true"], FIRST], person);
  }
  assert.equal(fs.existsSync(configFolder(id)), false);
});

test("(4) the first account comes back as the person a further one was", async () => {
  const id = await two();
  await names();
  await signOut(id);
  await signOut();
  fs.writeFileSync(path.join(root, "person"), "work");
  execFileSync(process.env.CLAUDE_BIN, ["auth", "login"]); // typed in a terminal
  assert.deepEqual((await names())[0], "work@example.com true");
  // The other way round: the first one is signed out before the further one.
  await signIn("other", id);
  await names();
  await signOut();
  await signOut(id);
  await signIn("other");
  assert.deepEqual((await names())[0], "other@example.com true");
});

test("(5) two accounts of a provider can be told apart by their name", async () => {
  const seen = (address, plan = "", orgName = "") => ({ connected: true, address, plan, orgName });
  const further = (provider, i, more) => store.addProviderAccount({ id: `${provider}-0000000${i}`, ...more }).id;
  const labels = (provider) => [provider, ...store.providerAccounts(provider).filter((a) => !a.first).map((a) => a.id)].map((id) => accountLabel(id));
  further("claude", 1, { seen: seen("anna@example.com", "max"), firstSeen: seen("Ben@example.com", "max") });
  assert.deepEqual(labels("claude"), ["Ben@example.com", "anna@example.com"], "nothing to tell apart: the bare name");
  const team = further("claude", 2, { seen: seen("Anna@example.com", "team", "Works") });
  assert.deepEqual(labels("claude"), ["Ben@example.com", "anna@example.com · Max", "Anna@example.com · Team"]);
  assert.deepEqual(otherAccounts(team).map((a) => a.label), ["Ben@example.com", "anna@example.com · Max"]);
  further("claude", 3, { seen: seen("anna@example.com", "team", "Club") });
  assert.deepEqual(labels("claude"), ["Ben@example.com", "anna@example.com", "Anna@example.com · Works", "anna@example.com · Club"], "two plans are the same: the organisation");
  further("claude", 4, { seen: seen("anna@example.com", "team", "Club") });
  assert.deepEqual(labels("claude").slice(1), ["anna@example.com", "Anna@example.com (2)", "anna@example.com (3)", "anna@example.com (4)"]);
  store.setOpenRouterAccess({ apiKey: "or-key-1" });
  const added = [];
  for (const name of ["Work", "Work (2)", "Work"]) added.push((await ask("POST", "/api/accounts", { provider: "openrouter", name, apiKey: `or-key-${name}-${added.length}` })).body.account.label);
  assert.deepEqual(added, ["Work", "Work (2)", "Work (3)"]);
  assert.deepEqual((await ask("GET", "/api/accounts")).body.accounts.filter((a) => a.provider === "openrouter").map((a) => [a.name, a.label]), [["", "OpenRouter 1"], ["Work", "Work"], ["Work (2)", "Work (2)"], ["Work", "Work (3)"]]);
});
