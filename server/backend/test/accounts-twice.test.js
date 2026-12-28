// The same account is not connected twice (account/sign-in.js, account/accounts-routes.js keyTaken), over the routes and with fakes of the CLIs.
//   (1) a key that is connected is refused wherever one is typed, with the name it is connected under and without the key; its own key again is none
//   (2) a sign-in as somebody who is connected is refused with the name and leaves nothing: no row, no folder, no login, no process, also when the CLI does not
//       end by itself. The same address with another organisation (Claude) or workspace (Codex) is another account
//   (3) signing in again to an account is no second one, also where two have been the same for long and where an older version noted less
//   (4) an account that was signed in before stays when its sign-in is refused, signed out; its next sign-in takes the refusal back
//   (5) the first Claude account, whose name stands in a file every run writes into: the same, but a window that was closed or a run beside it refuses nothing
//   (6) what names nobody in full is connected as always; two sign-ins of one person that end together: one counts
//   (7) while a connected account signs in anew it is still who it was; whom the browser brings is judged, whoever looked before
//   (8) of two that sign in at once the second is judged when the first one counts, also when that took its time
//   (9) the first account of a provider is refused the same way, Codex also with the login its projects share. In (2), (4), (9), (10): no logout is called, by
//       no CLI, and the login of the other account is the same as before; nothing of the refused one is left in a folder
//   (10) on a Mac the keychain entry of a further account goes by its exact name, unread; that of the first one stays, and the refusal says so
//   (11) a sign-in anew that is broken off: Codex has taken the old login back by then, so a further account is signed out; one the CLI never touched, and Claude, stay
//
// SABOTAGE (each seen red): keyTaken false, without `but`, or not asked by PUT /api/openrouter → (1); sign-in.js twinOf always null → (2), (4), (5), (6);
// `org` or the workspace left out of who it is → (2); `clearAway` left out, or the row kept → (2); the terminal not ended → (2) hangs; `same` false →
// (3), (4 for the older row) ; `refused.delete` struck → (4); `it.over.well` not looked at, or without `closed` → (5); runningWith not looked at → (5); `!who` as somebody → (6);
// account-status.js: what is read noted before the gate → (2); judged side by side instead of in turn → (6); another account's open sign-in not looked
// at → (7) hangs or lets it in; `same` as the end of it → (7); `accepted` left out → (8); the logout put back in
// `refuse` or in `clearAway` → (2), (4), (9), (10); healOwnCodexLogin or removeLoginFile left out of dropLogin → (9), (4); `brokenOff` not called, or without a look at the link → (11); `stays` always false → (10); the name left in its file → (4)
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import test, { after, beforeEach } from "node:test";

import { accountsRoutes } from "../electron/server/account/accounts-routes.js";
import { signInOpen } from "../electron/server/account/account-status.js";
import { accountRoutes, codexRoutes } from "../electron/server/account/routes.js";
import { forgetUsage } from "../electron/server/account/usage.js";
import { DIRS, setDirs } from "../electron/server/app-state.js";
import { T } from "../electron/server/i18n.js";
import { configFolder, loginFile, loginFolder, readLogin } from "../electron/server/providers/account-folders.js";
import { beginsWith } from "../electron/server/providers/running.js";
import { NEXT } from "../electron/server/runtime/http.js";
import * as store from "../electron/server/store.js";
import { killTerminal, terminalExists } from "../electron/server/terminal.js";

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cbase-accounts-twice-"))), shim = path.join(root, "shim");
fs.mkdirSync(shim);
const script = (name, text) => fs.writeFileSync(path.join(shim, name), `#!/bin/sh\n${text}`, { mode: 0o755 });
// 44: there is no such entry.
script("security", `echo "$*" >> "${root}/keychain"; exit 44\n`);
// `<root>/person`: who picks what in the browser, "address/organisation". `<root>/stay`: the CLI does not end after it. `<root>/closed`: nobody signs in, and a closed window
// ends without an error. `<root>/mac`: the first Claude account's login lies in no file (its keychain entry: `entry`). A pipe `<root>/browser`: the login waits for it. A pipe `slow` in a login folder: its status waits for it.
const LOGIN = `[ -f "${root}/closed" ] && { tail -f /dev/null & trap "kill $!; exit 0" HUP; touch "${root}/in"; wait; }
    [ -p "${root}/browser" ] && { touch "${root}/in"; cat "${root}/browser"; }`, STAY = `[ -f "${root}/stay" ] && exec cat`;
script("claude", `F="\${CLAUDE_CONFIG_DIR:-$HOME}/.claude.json"
L="$CLAUDE_SECURESTORAGE_CONFIG_DIR/.credentials.json"
case "$L" in "${root}"/login-*) [ -f "${root}/mac" ] && L="${root}/entry" ;; esac
case "$*" in
  "auth logout") echo "out $L" >> "${root}/calls"; rm -f "$L"; echo '{}' > "$F" ;;
  "auth login") ${LOGIN}
    P=$(cat "${root}/person"); echo '{"claudeAiOauth":{"accessToken":"placeholder"}}' > "$L"; printf '{"oauthAccount":{"accountUuid":"%s"}}' "$P" > "$F"; touch "${root}/in"; ${STAY}; exit 0 ;;
  "auth status --json") [ -p "$CLAUDE_SECURESTORAGE_CONFIG_DIR/slow" ] && cat "$CLAUDE_SECURESTORAGE_CONFIG_DIR/slow"
    echo "$L" >> "${root}/asked"
    [ -f "$L" ] || { echo '{"loggedIn":false}'; exit 1; }
    P=$(sed -n 's/.*"accountUuid":"\\([^"]*\\)".*/\\1/p' "$F" 2>/dev/null)
    printf '{"loggedIn":true,"email":"%s","orgId":"%s","subscriptionType":"max"}' "\${P%%/*}" "\${P#*/}" ;;
esac
`);
script("codex", `L="$CODEX_HOME/auth.json"
case "$*" in
  logout) echo "out $L" >> "${root}/calls"; rm -f "$L" ;;
  "login status") [ -f "$L" ] && { echo "Logged in using ChatGPT"; exit 0; }; echo "Not logged in"; exit 1 ;;
  login*) rm -f "$L"; ${LOGIN}
    rm -f "$L"; cp "${root}/auth" "$L"; touch "${root}/in"; ${STAY}; exit 0 ;;
esac
`);
const NAMES = ["HOME", "PATH", "CLAUDE_BIN", "CODEX_BIN", "CODEX_HOME", "CLAUDE_SECURESTORAGE_CONFIG_DIR", "CLAUDE_CODE_OAUTH_TOKEN", "CLAUDE_CONFIG_DIR", "CBASE_CODEX_LOGIN"];
const saved = Object.fromEntries(NAMES.map((k) => [k, process.env[k]]));
after(() => {
  for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  setDirs(null);
  fs.rmSync(root, { recursive: true, force: true });
});
let home, n = 0, mine;
beforeEach(() => {
  home = path.join(root, `home-${++n}`);
  mine = new Set(["claude", "codex"]);
  const data = path.join(root, `data-${n}`), login = path.join(root, `login-${n}`), codex = path.join(home, ".codex");
  for (const d of [home, data, login, codex]) fs.mkdirSync(d);
  for (const f of ["calls", "stay", "closed", "in", "browser", "asked", "keychain", "mac", "entry"]) fs.rmSync(path.join(root, f), { force: true });
  for (const k of NAMES) delete process.env[k];
  Object.assign(process.env, { HOME: home, PATH: `${shim}:${saved.PATH}`, CLAUDE_BIN: path.join(shim, "claude"), CODEX_BIN: path.join(shim, "codex"), CODEX_HOME: codex, CLAUDE_SECURESTORAGE_CONFIG_DIR: login });
  setDirs({ ...DIRS, data });
  store.initStore(data);
  forgetUsage();
});

async function ask(m, target, body) {
  const req = Object.assign(Readable.from(body === undefined ? [] : [JSON.stringify(body)]), { headers: { "content-type": "application/json" }, method: m, url: target });
  const res = { code: 0, body: null, writeHead(c) { this.code = c; return this; }, end(s) { this.raw = String(s ?? ""); this.body = JSON.parse(s); } };
  const url = new URL(target, "http://b"), ctx = { req, res, url, p: url.pathname, m };
  for (const routes of [accountsRoutes, accountRoutes, codexRoutes]) if (await routes(ctx) !== NEXT) break;
  return res;
}
const until = async (is) => { while (!is()) await new Promise((r) => { setImmediate(r); }); };
const flag = (name) => fs.writeFileSync(path.join(root, name), "");
const add = async (provider, more = {}) => { const { id } = (await ask("POST", "/api/accounts", { provider, ...more })).body.account; mine.add(id); return id; };
const claims = (x) => `x.${Buffer.from(JSON.stringify(x)).toString("base64url")}.x`;
/** What the CLI finds after the browser: Claude "address/organisation", Codex the same with the workspace; a Codex login may be given whole. */
function browser(person) {
  fs.writeFileSync(path.join(root, "person"), String(person));
  const [email, workspace] = String(person).split("/");
  fs.writeFileSync(path.join(root, "auth"), JSON.stringify(typeof person === "object" ? person : { tokens: { account_id: workspace, id_token: claims({ sub: `sub-${email.toLowerCase()}`, email }) } }));
}
/** Opens the sign-in window; → its terminal, once the CLI is through with the browser. */
async function opens(account, person = "") {
  browser(person);
  fs.rmSync(path.join(root, "in"), { force: true });
  const { body } = await ask("POST", account.startsWith("codex") ? "/api/account/codex/connect" : "/api/account/connect", { account });
  assert.ok(body.id, body.error);
  await until(() => fs.existsSync(path.join(root, "in")));
  return body.id;
}
const signIn = async (account, person) => { const id = await opens(account, person); await until(() => !signInOpen(account) && !terminalExists(id)); return list(account); };
const signOut = (account) => ask("POST", account.startsWith("codex") ? "/api/account/codex/logout" : "/api/account/logout", { account });
/** The accounts of its provider, as "label connected", and who of this test was refused there (the server remembers it for all). */
async function list(account) {
  const provider = account.split("-")[0], { accounts, refused } = (await ask("GET", "/api/accounts")).body;
  return { is: accounts.filter((a) => a.provider === provider).map((a) => `${a.label} ${a.connected}`), refused: refused.filter((x) => mine.has(x.account) && x.account.startsWith(provider)) };
}
const REFUSED = (account, name) => [{ account, error: T`This account is already connected as “${name}”.` }];
const calls = () => lines("calls");
/** Runs a refusal: no logout by any CLI, and the login of `other` is untouched. */
async function withoutLogout(other, refusal) {
  const login = () => fs.readFileSync(other.includes("-") ? loginFile(other) : other === "codex" ? path.join(process.env.CODEX_HOME, "auth.json") : path.join(process.env.CLAUDE_SECURESTORAGE_CONFIG_DIR, ".credentials.json"), "utf8");
  const before = login();
  fs.rmSync(path.join(root, "calls"), { force: true });
  const now = await refusal();
  assert.deepEqual([calls(), login()], [[], before], "the provider heard of it, or the other login is another");
  return now;
}
const lines = (name) => { try { return fs.readFileSync(path.join(root, name), "utf8").trim().split("\n"); } catch { return []; } };
const ADA = "ada@example.com/org-a", WORK = "work@example.com/org-w";

test("(1) a key that is connected already is refused with the name it is connected under", async (t) => {
  const logged = ["log", "warn", "error"].map((k) => t.mock.method(console, k, () => {}).mock);
  const key = (k) => `or-key-placeholder-${k}`, first = (k) => ask("PUT", "/api/openrouter", { onlyWithoutSaving: false, noDataUsage: false, apiKey: key(k) });
  const no = (r, name) => { assert.deepEqual([r.code, r.body], [409, { error: T`This key is already connected as “${name}”.`, code: "KEY_KNOWN" }]); };
  assert.equal((await first(1)).code, 200);
  assert.equal((await first(1)).code, 200, "the key it has");
  no(await ask("POST", "/api/accounts", { provider: "openrouter", name: "Second", apiKey: ` ${key(1)} ` }), "OpenRouter");
  assert.equal((await list("openrouter")).is.length, 1);
  const team = await add("openrouter", { name: "Team", apiKey: key(2) }), other = await add("openrouter", { name: "Other", apiKey: key(3) });
  no(await ask("POST", "/api/accounts", { provider: "openrouter", name: "Again", apiKey: key(2) }), "Team");
  no(await ask("PATCH", `/api/accounts/${other}`, { apiKey: key(2) }), "Team");
  no(await first(2), "Team");
  assert.equal(store.openRouterAccess("openrouter").apiKey, key(1), "nothing of it was stored");
  assert.equal((await ask("PATCH", `/api/accounts/${team}`, { apiKey: key(2) })).code, 200, "the key it has");
  assert.equal(logged.flatMap((m) => m.calls).filter((c) => c.arguments.join(" ").includes("or-key")).length, 0);
});

test("(2) a sign-in as somebody who is connected is refused and leaves nothing behind", async () => {
  for (const provider of ["claude", "codex"]) {
    await signIn(provider, ADA);
    const work = await add(provider);
    assert.deepEqual(await signIn(work, WORK), { is: ["ada@example.com true", "work@example.com true"], refused: [] });
    for (const [person, name, stay] of [["Ada@Example.com/org-a", "ada@example.com", false], [WORK, "work@example.com", true]]) {
      fs.rmSync(path.join(root, "calls"), { force: true });
      const account = await add(provider), folders = [loginFolder(account), configFolder(account)];
      if (stay) flag("stay");
      const terminal = await opens(account, person);
      // Whoever asks meanwhile never hears that it is connected.
      for (let row; (row = (await ask("GET", "/api/accounts")).body.accounts.find((a) => a.id === account));) assert.equal(row.connected, false);
      await until(() => !signInOpen(account));
      fs.rmSync(path.join(root, "stay"), { force: true });
      const now = await list(provider);
      assert.deepEqual([now.is, now.refused.filter((r) => r.account === account)], [["ada@example.com true", "work@example.com true"], REFUSED(account, name)], `${provider} ${person}`);
      assert.deepEqual([store.providerAccount(account), folders.some((f) => fs.existsSync(f)), terminalExists(terminal)], [null, false, false]);
      assert.deepEqual(calls(), [], "a logout may end the other login of that person too");
    }
    const other = await add(provider);
    assert.deepEqual((await signIn(other, "ada@example.com/org-b")).is.length, 3, "the same address, another plan");
  }
});

test("(3) signing in again to an account is no second one", async () => {
  for (const provider of ["claude", "codex"]) {
    await signIn(provider, ADA);
    const work = await add(provider);
    await signIn(work, WORK);
    await signOut(work);
    assert.deepEqual(await signIn(work, WORK), { is: ["ada@example.com true", "work@example.com true"], refused: [] });
    assert.deepEqual((await signIn(work, WORK)).refused, [], "also without signing out");
    // Two that have been the same since before anybody looked.
    const twin = await add(provider);
    fs.copyFileSync(loginFile(work), loginFile(twin));
    if (provider === "claude") fs.copyFileSync(path.join(configFolder(work), ".claude.json"), path.join(configFolder(twin), ".claude.json"));
    assert.equal((await list(provider)).is.filter((x) => x.endsWith(" true")).length, 3, "they stay as they are");
    await signOut(twin);
    const { seen } = store.providerAccount(twin), { who, ...older } = seen;
    store.changeProviderAccount(twin, { seen: older });
    const now = await signIn(twin, WORK);
    assert.deepEqual([now.is.filter((x) => x.endsWith(" true")).length, now.refused], [3, []], provider);
  }
});

test("(4) an account that was signed in before stays, signed out", async () => {
  for (const provider of ["claude", "codex"]) {
    await signIn(provider, ADA);
    const work = await add(provider);
    await signIn(work, WORK);
    await signOut(work);
    assert.deepEqual(await withoutLogout(provider, () => signIn(work, ADA)), { is: ["ada@example.com true", "work@example.com false"], refused: REFUSED(work, "ada@example.com") });
    assert.deepEqual([fs.readdirSync(loginFolder(work)), fs.existsSync(path.join(configFolder(work), "auth.json")), readLogin(work)], [[], false, null]);
    if (provider === "claude") assert.equal(fs.readFileSync(path.join(configFolder(work), ".claude.json"), "utf8"), "{}", "it would name the first account as somebody else");
    assert.deepEqual((await list(provider)).refused, REFUSED(work, "ada@example.com"), "until it signs in again");
    assert.deepEqual(await signIn(work, WORK), { is: ["ada@example.com true", "work@example.com true"], refused: [] });
  }
});

test("(5) the first Claude account: judged by its own sign-in, not by what a run wrote", async () => {
  await signIn("claude", ADA);
  const work = await add("claude");
  await signIn(work, WORK);
  const runOfWork = () => fs.writeFileSync(path.join(home, ".claude.json"), JSON.stringify({ oauthAccount: { accountUuid: WORK } }));
  runOfWork();
  flag("closed");
  killTerminal(await opens("claude"));
  await until(() => !signInOpen("claude"));
  fs.rmSync(path.join(root, "closed"));
  assert.deepEqual([await list("claude"), calls()], [{ is: ["ada@example.com true", "work@example.com true"], refused: [] }, []], "closed without signing in");
  const over = beginsWith(work, null);
  await signIn("claude", ADA);
  runOfWork();
  assert.deepEqual([(await list("claude")).refused, calls()], [[], []]);
  await signIn("claude", WORK);
  assert.deepEqual([(await list("claude")).refused, calls()], [[], []], "a run of the other one may have written that name");
  over();
  await signOut("claude");
  const now = await signIn("claude", WORK);
  assert.deepEqual([now.is.map((x) => x.split(" ").at(-1)), now.refused], [["false", "true"], REFUSED("claude", "work@example.com")]);
  assert.deepEqual((await signIn("claude", ADA)), { is: ["ada@example.com true", "work@example.com true"], refused: [] });
});

test("(6) who is not named in full is connected as always; of two that end together one counts", async () => {
  await signIn("codex", { OPENAI_API_KEY: "placeholder-key" });
  const second = await add("codex"), third = await add("codex");
  assert.deepEqual((await signIn(second, { OPENAI_API_KEY: "placeholder-key" })).is.slice(0, 2).map((x) => x.endsWith("true")), [true, true], "a key names nobody");
  const nameless = { tokens: { access_token: "placeholder", id_token: claims({ sub: "s", email: "ada@example.com" }) } };
  await signIn(second, nameless);
  assert.deepEqual((await signIn(third, nameless)).refused, [], "no workspace is named");
  await signOut(third);
  await signIn(third, WORK);
  await signOut(third);
  assert.deepEqual((await signIn(third, nameless)).refused, [], "nor is it where somebody was named before");
  for (const provider of ["claude", "codex"]) {
    const before = (await list(provider)).refused.length, two = [await add(provider), await add(provider)];
    flag("stay");
    const windows = [await opens(two[0], "both@example.com/org-x"), await opens(two[1], "both@example.com/org-x")];
    fs.rmSync(path.join(root, "stay"));
    await ask("GET", "/api/accounts");
    await until(() => !two.some(signInOpen));
    windows.forEach(killTerminal); // the page closes it once its account is connected
    const now = await list(provider);
    assert.deepEqual([now.is.filter((x) => x === "both@example.com true").length, now.refused.length - before, two.filter((a) => store.providerAccount(a)).length], [1, 1, 1], provider);
  }
});

/** A pipe a fake waits for; → what lets it go on, once it is waiting. */
async function pipe(file) {
  execFileSync("mkfifo", [file]);
  return async () => { const f = await fs.promises.open(file, "w"); return () => { fs.rmSync(file); return f.close(); }; };
}

test("(7) while a connected account signs in anew it is still who it was, and is judged once the browser is through", async () => {
  for (const provider of ["claude", "codex"]) {
    await signIn(provider, ADA);
    const work = await add(provider), third = await add(provider);
    await signIn(work, WORK);
    const waits = await pipe(path.join(root, "browser")), window = await opens(work, WORK), goOn = await waits();
    fs.renameSync(path.join(root, "browser"), path.join(root, "aside")); // for this window alone
    assert.deepEqual(await signIn(third, WORK), { is: ["ada@example.com true", "work@example.com true"], refused: REFUSED(third, "work@example.com") }, provider);
    browser(ADA);
    fs.renameSync(path.join(root, "aside"), path.join(root, "browser"));
    await goOn();
    await until(() => !signInOpen(work) && !terminalExists(window));
    assert.deepEqual((await list(provider)).refused.at(-1), REFUSED(work, "ada@example.com")[0], "the look in between was not the end of it");
  }
});

test("(8) who was let in a moment ago is somebody who is connected", async () => {
  await signIn("claude", ADA);
  const two = [await add("claude"), await add("claude")], old = await add("claude"); // asked last, so nothing holds up the look at the one let in
  await signIn(old, WORK);
  fs.rmSync(loginFile(old)); // it still counts as connected until it is asked
  const waits = await pipe(path.join(loginFolder(old), "slow"));
  flag("stay");
  const windows = [await opens(two[0], WORK), await opens(two[1], WORK)];
  fs.rmSync(path.join(root, "asked"), { force: true });
  windows.forEach(killTerminal);
  const goOn = await waits(), asked = () => { try { return fs.readFileSync(path.join(root, "asked"), "utf8"); } catch { return ""; } };
  await until(() => two.every((a) => asked().includes(loginFile(a))));
  await goOn();
  await until(() => !two.some(signInOpen));
  assert.equal(two.filter((a) => store.providerAccount(a)).length, 1);
});

test("(9) the first account: its login goes from where it lies, shared or not, and the CLI is not asked", async () => {
  for (const [provider, shared] of [["claude"], ["codex"], ["codex", true]]) {
    if (shared) process.env.CBASE_CODEX_LOGIN = "shared"; else delete process.env.CBASE_CODEX_LOGIN;
    const work = await add(provider);
    await signIn(work, WORK);
    const places = [path.join(process.env.CLAUDE_SECURESTORAGE_CONFIG_DIR, ".credentials.json"), path.join(process.env.CODEX_HOME, "auth.json"), path.join(home, ".codex-login", "auth.json")];
    const now = await withoutLogout(work, async () => {
      const terminal = await opens(provider, WORK);
      await until(() => !signInOpen(provider) && !terminalExists(terminal));
      assert.deepEqual(places.filter((f) => fs.existsSync(f)), [], "gone with the refusal, not with the next look at the account");
      return list(provider);
    });
    assert.deepEqual([now.is.at(0).endsWith(" false"), now.is.at(-1), now.refused.at(-1)], [true, "work@example.com true", REFUSED(provider, "work@example.com")[0]], provider);
    assert.equal((await signIn(provider, ADA)).is[0], "ada@example.com true");
    await signOut(provider);
    await ask("DELETE", `/api/accounts/${work}`);
  }
});

test("(10) in the keychain of a Mac only the entry of that very login folder is deleted, and nothing is read for it", { skip: process.platform !== "darwin" }, async () => {
  await signIn("claude", ADA);
  const account = await add("claude"), hash = crypto.createHash("sha256").update(loginFolder(account).normalize("NFC")).digest("hex").slice(0, 8);
  fs.rmSync(path.join(root, "keychain"), { force: true });
  await withoutLogout("claude", () => signIn(account, ADA));
  assert.deepEqual(lines("keychain").filter((l) => l.startsWith("delete") || l.includes(hash)), [`delete-generic-password -s Claude Code-credentials-${hash}`]);
  const work = await add("claude");
  await signIn(work, WORK);
  await signOut("claude");
  fs.rmSync(path.join(root, "keychain"), { force: true });
  await withoutLogout(work, () => signIn("claude", WORK));
  assert.deepEqual(lines("keychain").filter((l) => l.startsWith("delete")), [], "the first one's entry is the person's own");
  flag("mac");
  await signIn("claude", WORK);
  assert.deepEqual((await list("claude")).refused.at(-1), { account: "claude", error: T`This account is already connected as “${"work@example.com"}”. Its login stays in the keychain of this computer until you sign in here as somebody else.` });
});

test("(11) a sign-in anew that is broken off leaves nobody connected with a login that is taken back", async () => {
  for (const provider of ["claude", "codex"]) {
    await signIn(provider, ADA);
    const work = await add(provider);
    await signIn(work, WORK);
    flag("closed");
    killTerminal(await opens(work));
    await until(() => !signInOpen(work));
    fs.rmSync(path.join(root, "closed"));
    const stays = provider === "claude";
    assert.deepEqual([(await list(provider)).is, Boolean(readLogin(work))], [["ada@example.com true", `work@example.com ${stays}`], stays], provider);
    assert.deepEqual(await signIn(work, WORK), { is: ["ada@example.com true", "work@example.com true"], refused: [] });
  }
  const work = (await ask("GET", "/api/accounts")).body.accounts.filter((a) => a.provider === "codex").at(-1).id, bin = process.env.CODEX_BIN;
  process.env.CODEX_BIN = "/nonexistent/codex"; // it never came to the login
  await ask("POST", "/api/account/codex/connect", { account: work });
  await until(() => !signInOpen(work));
  process.env.CODEX_BIN = bin;
  assert.equal((await list("codex")).is.at(-1), "work@example.com true");
});
