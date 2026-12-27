// The login of a further account on its way to a process (providers/account-environment.js, connectors/codex-home.js, providers/running.js):
//   (1) the Codex home of a further account: everything but the login is the normal home by links, `sessions` and `skills` made there
//       first, `config.toml` linked before it exists; the first account has no home of its own
//   (2) a missing link is placed again and the login stays; a login typed in a shell is taken over; another real thing is set aside
//   (3) in a project: its own homes; whatever stands at auth.json is replaced by the link and never read; a link planted for one of the
//       folders is not followed out of the runtime folder, and the start stays with its account
//   (4) every child is given both CLIs' values: a one-off call of either CLI, a shell, a hook and an MCP server of the loop engine; the
//       account of the run's own provider is the one fixed for it, the other one the workspace's; a one-off call of a further account
//       does not touch the settings folder
//       an MCP server of a Codex chat too, which Codex starts with nothing of its own environment but what is named to it
//   (5) into a running project container both values arrive, by the environment of the exec alone
//   (6) signed out: no process, no request, no other account — a sentence with the name; signed in meanwhile: it starts; unknown starts
//       the file a Codex sign-in leaves in its home counts at once, before anything has asked for that home, and in a project too
//   (7) what runs with an account is known while it runs, with its chat, and not a moment longer
//   (8) an OpenRouter request goes out with the key of the run's account; a replaced key of the SAME account counts at once
//
// Counter-tests, each seen red:
//   codex-home.js: folders not created first; `config.toml` only if it exists                       => (1)
//   codex-home.js: a missing auth link as a sign-out (login file removed); adoptLogin struck         => (2)
//   codex-home.js: auth.json of a project adopted like in the backend; `fs.mkdirSync` for the folders => (3)
//   account-environment.js: only the run's own CLI; `own` ignored                                    => (4)
//   claude.js / codex.js runOnce: `withAccounts` struck; engine.js / mcp-client.js: `process.env`    => (4)
//   codex.js pushMcpConfig: `accounts` left out / runChatCodex: `accountNames` struck               => (4) MCP, both places
//   codex.js runChatCodex: the names always there                                                   => (4) MCP, first accounts
//   inProject.js: CODEX_HOME among the names that never go along (B_OWN_ENV)                       => (5)
//   running.js: `accountUsable(account)` for `=== false`; the check on `seenOf(account).connected`   => (6)
//   account-folders.js readLogin: only the login folder; codex-home.js: the backend's home not prepared before a project's => (6) sign-in
//   index.js: the check struck in runOnce / in runChat; `beginsWith` never ended                     => (6), (7)
//   openai-chat.js: `key()` without the account; engine.js: `account` left out of a request          => (8)
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test, { afterEach, beforeEach } from "node:test";

import { setDirs } from "../electron/server/app-state.js";
import { accountEnvironment, withAccounts } from "../electron/server/providers/account-environment.js";
import { configFolder, createAccountFolders, loginFile, loginFolder, readLogin } from "../electron/server/providers/account-folders.js";
import { accountUsable, newAccountId, noteSeen } from "../electron/server/providers/accounts.js";
import { codexHome, prepareCodexHome } from "../electron/server/providers/connectors/codex-home.js";
import { runChat, runOnce, runningWith } from "../electron/server/providers/index.js";
import { inProject, setInProjectSeam } from "../electron/server/runtime/inProject.js";
import { T } from "../electron/server/i18n.js";
import * as store from "../electron/server/store.js";
import { fakeDocker } from "./fake-docker.mjs";

const NAMES = ["HOME", "CODEX_HOME", "CLAUDE_CONFIG_DIR", "CLAUDE_SECURESTORAGE_CONFIG_DIR", "CLAUDE_BIN", "CODEX_BIN", "CBASE_CODEX_LOGIN", "CBASE_OPENROUTER_BASE", "CBASE_CONTAINER", "CBASE_DIND", "CBASE_DOCKER_BIN"];
const before = Object.fromEntries(NAMES.map((k) => [k, process.env[k]]));
let root, data, normal;
beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cbase-accounts-login-")));
  data = path.join(root, "data");
  normal = path.join(root, "home", ".codex");
  for (const d of [data, path.join(root, "home")]) fs.mkdirSync(d);
  for (const k of NAMES) delete process.env[k];
  Object.assign(process.env, { HOME: path.join(root, "home"), CODEX_HOME: normal });
  setDirs({ data });
  store.initStore(data);
  store.createWorkspace({ id: "ws-a", name: "A", path: path.join(root, "a"), createdAt: 1 });
  store.createChat({ id: "ch-a", workspaceId: "ws-a", title: "C", provider: "claude", model: "", createdAt: 1, updatedAt: 1 });
});
afterEach(() => {
  for (const [k, v] of Object.entries(before)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  setDirs(null);
  setInProjectSeam(null);
  fs.rmSync(root, { recursive: true, force: true });
});

/** A further account, chosen in the workspace, signed in unless said otherwise. */
function further(provider, { signedIn = true, chosen = true, ...more } = {}) {
  const { id } = store.addProviderAccount({ id: newAccountId(provider), ...more });
  if (provider !== "openrouter") createAccountFolders(id);
  if (signedIn && provider !== "openrouter") signIn(id);
  if (chosen) store.setWorkspaceAccount("ws-a", provider, id);
  return id;
}
const signIn = (id) => fs.writeFileSync(loginFile(id), JSON.stringify({ claudeAiOauth: { accessToken: "placeholder" }, tokens: { access_token: id } }));
const linkOf = (p) => (fs.lstatSync(p).isSymbolicLink() ? fs.readlinkSync(p) : "no link");
const LINKS = ["AGENTS.md", "auth.json", "config.toml", "sessions", "skills"];
const linksIn = (home) => Object.fromEntries(LINKS.map((n) => [n, linkOf(path.join(home, n))]));
const expected = (id, place) => ({ ...Object.fromEntries(LINKS.map((n) => [n, path.join(place, n)])), "auth.json": loginFile(id) });
const quiet = () => {};

test("(1) the Codex home of a further account is the normal one by links, but for the login", () => {
  assert.deepEqual([prepareCodexHome("codex"), codexHome("codex")], [null, normal]);
  assert.equal(fs.existsSync(normal), false, "nothing is made for the first account");
  const id = further("codex");
  const home = prepareCodexHome(id);
  assert.equal(home, configFolder(id));
  assert.deepEqual(linksIn(home), expected(id, normal));
  assert.deepEqual(fs.readdirSync(normal).sort(), ["sessions", "skills"], "made in the normal home; a missing config.toml stays missing");
  fs.writeFileSync(path.join(home, "config.toml"), "a = 1\n"); // what the CLI writes through the dangling link
  assert.equal(fs.readFileSync(path.join(normal, "config.toml"), "utf8"), "a = 1\n");
  const made = LINKS.map((n) => fs.lstatSync(path.join(home, n)).ino);
  prepareCodexHome(id);
  assert.deepEqual(LINKS.map((n) => fs.lstatSync(path.join(home, n)).ino), made, "nothing to do: nothing is touched");
});

test("(2) a missing link is no sign-out; a login typed in a shell is taken over; another real thing is set aside", () => {
  const id = further("codex"), home = prepareCodexHome(id), login = fs.readFileSync(loginFile(id), "utf8");
  for (const name of LINKS) fs.rmSync(path.join(home, name));
  prepareCodexHome(id);
  assert.deepEqual(linksIn(home), expected(id, normal));
  assert.equal(fs.readFileSync(loginFile(id), "utf8"), login, "the login stays");
  fs.rmSync(path.join(home, "auth.json"));
  fs.writeFileSync(path.join(home, "auth.json"), "{\"tokens\":\"typed\"}", { mode: 0o644 });
  fs.rmSync(path.join(home, "skills"));
  fs.mkdirSync(path.join(home, "skills"));
  fs.writeFileSync(path.join(home, "skills", "mine"), "x");
  prepareCodexHome(id, null, { log: quiet });
  assert.deepEqual(linksIn(home), expected(id, normal));
  assert.equal(fs.readFileSync(loginFile(id), "utf8"), "{\"tokens\":\"typed\"}");
  assert.equal(fs.statSync(loginFile(id)).mode & 0o777, 0o600);
  assert.deepEqual(fs.readdirSync(loginFolder(id)), ["auth.json"], "no temporary file");
  const aside = fs.readdirSync(home).find((n) => n.startsWith("skills.set-aside-"));
  assert.deepEqual(fs.readdirSync(path.join(home, aside)), ["mine"]);
  assert.deepEqual(fs.readdirSync(path.join(normal, "skills")), []);
});

test("(3) in a project: homes of its own, the login only by its link, nothing followed out", () => {
  const id = further("codex"), instance = { projectId: "p1", instance: "main" }, login = fs.readFileSync(loginFile(id), "utf8");
  const cli = path.join(data, "projects", "p1", "home"), place = path.join(cli, ".codex");
  fs.mkdirSync(path.join(data, "projects", "p1"), { recursive: true });
  const home = prepareCodexHome(id, instance);
  assert.equal(home, path.join(cli, ".codex-accounts", id));
  assert.deepEqual(linksIn(home), expected(id, place));
  fs.rmSync(path.join(home, "auth.json"));
  fs.writeFileSync(path.join(home, "auth.json"), "{\"tokens\":\"planted\"}");
  prepareCodexHome(id, instance, { log: quiet });
  assert.deepEqual([linkOf(path.join(home, "auth.json")), fs.readFileSync(loginFile(id), "utf8")], [loginFile(id), login]);
  // The whole folder of the homes, and then the sessions, turned into a link outward.
  const outside = path.join(root, "outside"), said = [];
  fs.mkdirSync(outside);
  fs.rmSync(path.join(cli, ".codex-accounts"), { recursive: true });
  fs.symlinkSync(outside, path.join(cli, ".codex-accounts"));
  assert.equal(prepareCodexHome(id, instance, { log: (x) => said.push(x) }), home, "the start keeps its account");
  prepareCodexHome(id, instance, { log: (x) => said.push(x) });
  assert.deepEqual([fs.readdirSync(outside), said.length], [[], 1], "nothing arrives there, said once");
  fs.rmSync(path.join(cli, ".codex-accounts"));
  fs.rmSync(place, { recursive: true });
  fs.symlinkSync(outside, place);
  prepareCodexHome(id, instance, { log: quiet });
  assert.deepEqual(fs.readdirSync(outside), []);
});

const VARS = ["CLAUDE_SECURESTORAGE_CONFIG_DIR", "CODEX_HOME", "CLAUDE_CONFIG_DIR"];
const sees = `${VARS.map((v) => `\${${v}-unset}`).join("|")}`;
/** Both CLIs as scripts that write down what they see. */
function clis() {
  const log = path.join(root, "starts.txt");
  const make = (name, rest) => { const f = path.join(root, name); fs.writeFileSync(f, `#!/bin/sh\nprintf '%s\\n' "${name}|${sees}" >> "${log}"\n${rest}\n`, { mode: 0o755 }); return f; };
  process.env.CLAUDE_BIN = make("claude", "cat > /dev/null; echo '{\"type\":\"result\",\"result\":\"ok\"}'");
  process.env.CODEX_BIN = make("codex", 'while [ $# -gt 0 ]; do [ "$1" = "-o" ] && echo ok > "$2"; shift; done; cat > /dev/null');
  return () => { try { return fs.readFileSync(log, "utf8").trim().split("\n"); } catch { return []; } };
}

// OpenRouter on this machine: `answers` one after the other, the last one again and again; streamed when the request asks for it.
const text = (content) => ({ message: { content }, delta: { content }, finish_reason: "stop" });
const toolCall = (name, input) => ({ delta: { tool_calls: [{ index: 0, id: "c1", function: { name, arguments: JSON.stringify(input) } }] }, finish_reason: "tool_calls" });
async function openRouter(answers) {
  const keys = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (d) => { body += d; }).on("end", () => {
      const answer = JSON.stringify({ choices: [answers[Math.min(keys.length, answers.length - 1)]] });
      keys.push(req.headers.authorization);
      res.end(JSON.parse(body).stream ? `data: ${answer}\n\ndata: [DONE]\n\n` : answer);
    });
  });
  await new Promise((r) => { server.listen(0, "127.0.0.1", r); });
  process.env.CBASE_OPENROUTER_BASE = `http://127.0.0.1:${server.address().port}`;
  store.setOpenRouterAccess({ apiKey: "or-key-1" });
  return { keys, close: () => { server.closeAllConnections(); server.close(); } };
}
async function engineTurn(more) {
  let handle;
  const spec = { workspaceId: "ws-a", model: "a/b", input: "x", systemPrompt: "", addDirs: [], mcpServers: {}, transcript: [], permissionMode: "bypassPermissions", cwd: root, engine: {}, ...more };
  const res = await runChat({ providerId: "openrouter", spec, onSpawn: (h) => { handle = h; }, onEvent: (e) => { if (e.type === "result") handle.cbaseEndInput(); } });
  assert.equal(res.code, 0, res.stderr);
}

test("(4) every child gets the logins of both CLIs", async () => {
  const claude = further("claude"), codex = further("codex"), other = further("claude", { chosen: false });
  const env = { CLAUDE_SECURESTORAGE_CONFIG_DIR: loginFolder(claude), CODEX_HOME: configFolder(codex) };
  assert.deepEqual(accountEnvironment("ws-a"), env);
  assert.deepEqual(accountEnvironment("ws-a", null, { provider: "claude", account: other }), { ...env, CLAUDE_SECURESTORAGE_CONFIG_DIR: loginFolder(other) }, "the run's own account is the one it began with");
  assert.deepEqual(accountEnvironment("ws-a", null, { provider: "claude", account: "claude" }), { CODEX_HOME: env.CODEX_HOME }, "also when that is the first");
  const starts = clis(), line = Object.values(env).join("|");
  await runOnce("x", { provider: "claude", workspaceId: "ws-a" });
  await runOnce("x", { provider: "codex", chatId: "ch-a" });
  assert.deepEqual(starts(), [`claude|${line}|unset`, `codex|${line}|unset`]);
  // The loop engine: the MCP server it starts, the hook before a tool, the shell.
  const out = path.join(root, "child.txt"), script = path.join(root, "child.sh");
  fs.writeFileSync(script, `#!/bin/sh\nprintf '%s\\n' "$1|${sees}" >> "${out}"\n`, { mode: 0o755 });
  const or = await openRouter([toolCall("Bash", { command: `${script} shell` }), text("done")]);
  try {
    await engineTurn({ account: "openrouter", mcpServers: { x: { command: script, args: ["mcp"] } }, engine: { hooks: [{ event: "PreToolUse", matcher: "Bash", command: `${script} hook` }] } });
  } finally { or.close(); }
  assert.deepEqual(fs.readFileSync(out, "utf8").trim().split("\n"), ["mcp", "hook", "shell"].map((what) => `${what}|${line}|unset`));
});

// Codex as measured at 0.179.0: a stdio server gets HOME, PATH, PWD and SHELL, its `env`, and of Codex's own environment what `env_vars` names.
const CODEX_WITH_MCP = `#!/usr/bin/env node
const { execFileSync } = require("node:child_process");
const of = (key) => { const p = "mcp_servers.mine." + key + "="; const a = process.argv.find((x) => x.startsWith(p)); return a ? JSON.parse(a.slice(p.length)) : null; };
const pass = ["HOME", "PATH", "PWD", "SHELL", ...(of("env_vars") || [])];
execFileSync(of("command"), of("args"), { env: Object.fromEntries(pass.filter((k) => process.env[k] !== undefined).map((k) => [k, process.env[k]])) });
process.stdin.resume().on("end", () => {
  for (const e of [{ type: "thread.started", thread_id: "t-1" }, { type: "item.completed", item: { id: "1", type: "agent_message", text: "ok" } }, { type: "turn.completed", usage: { input_tokens: 1, output_tokens: 1 } }]) console.log(JSON.stringify(e));
});
`;
for (const place of ["the backend", "a project container"]) {
  test(`(4) MCP: a server of a Codex chat in ${place} finds the logins of the workspace`, async () => {
    const out = path.join(root, "child.txt"), script = path.join(root, "child.sh"), codexBin = path.join(root, "codex-mcp");
    fs.writeFileSync(script, `#!/bin/sh\nprintf '%s\\n' "${sees}" >> "${out}"\n`, { mode: 0o755 });
    fs.writeFileSync(codexBin, CODEX_WITH_MCP, { mode: 0o755 });
    process.env.CODEX_BIN = codexBin;
    let fd = null, instance = null;
    try {
      if (place !== "the backend") {
        fd = await fakeDocker();
        Object.assign(process.env, { CBASE_CONTAINER: "1", CBASE_DIND: "1", CBASE_DOCKER_BIN: fd.bin });
        execFileSync(fd.bin, ["run", "-d", "--name", "cbase-p-a", "cbase-projectbox:test"], { env: { ...process.env, ...fd.env } });
        const { dockerKind, dockerProgram } = await import("../electron/server/projectbox/docker.js");
        setInProjectSeam({ kind: dockerKind, program: dockerProgram, processLocation: () => path.join(root, "processes"), container: (i) => i.containerId });
        instance = { projectId: "p1", instance: "main", identifier: "p1/main", containerId: "cbase-p-a" };
        fs.mkdirSync(path.join(data, "projects", "p1"), { recursive: true });
      }
      const turn = async (account) => {
        let handle;
        const res = await runChat({ providerId: "codex", spec: { workspaceId: "ws-a", account, input: "x", cwd: root, permissionMode: "bypassPermissions", mcpServers: { mine: { command: script, args: ["x"] } }, instance }, onSpawn: (h) => { handle = h; }, onEvent: (e) => { if (e.type === "result") handle.cbaseEndInput?.(); } });
        assert.equal(res.code, 0, res.stderr);
      };
      await turn("codex");
      const claude = further("claude"), codex = further("codex");
      await turn(codex);
      const home = instance ? path.join(data, "projects", "p1", "home", ".codex-accounts", codex) : configFolder(codex);
      assert.deepEqual(fs.readFileSync(out, "utf8").trim().split("\n"), ["unset|unset|unset", `${loginFolder(claude)}|${home}|unset`], "first accounts: nothing is named, as ever");
    } finally { fd?.cleanUp(); }
  });
}

test("(5) an existing project container is given both values with the exec, and nothing else of it changes", async () => {
  const claude = further("claude"), codex = further("codex");
  const fd = await fakeDocker();
  try {
    Object.assign(process.env, { CBASE_CONTAINER: "1", CBASE_DIND: "1", CBASE_DOCKER_BIN: fd.bin });
    execFileSync(fd.bin, ["run", "-d", "--name", "cbase-p-a", "-e", "CLAUDE_SECURESTORAGE_CONFIG_DIR=/image", "cbase-projectbox:test"], { env: { ...process.env, ...fd.env } });
    const { dockerKind, dockerProgram } = await import("../electron/server/projectbox/docker.js");
    setInProjectSeam({ kind: dockerKind, program: dockerProgram, processLocation: () => path.join(root, "processes"), container: (i) => i.containerId });
    const instance = { projectId: "p1", instance: "main", identifier: "p1/main", containerId: "cbase-p-a" };
    fs.mkdirSync(path.join(data, "projects", "p1"), { recursive: true });
    const seen = [];
    for (const ws of ["ws-a", null]) {
      const child = inProject(instance, "/bin/sh", ["-c", `printf '%s' "${sees}"`], { cwd: root, env: withAccounts(process.env, ws, instance) });
      let out = "";
      child.stdout.on("data", (d) => { out += d; });
      await new Promise((r) => { child.on("close", r); });
      seen.push(out);
    }
    assert.deepEqual(seen, [`${loginFolder(claude)}|${path.join(data, "projects", "p1", "home", ".codex-accounts", codex)}|unset`, "/image|unset|unset"]);
    assert.deepEqual([...new Set(fd.calls({ daemon: "host" }).map((c) => c.args[0]))], ["run", "exec"]);
  } finally { fd.cleanUp(); }
});

const SIGNED_OUT = T`The account “${"Work"}” of this workspace is signed out. Sign in under Settings → Providers or choose another account in the workspace settings.`;
test("(6) signed out: a sentence, no start and no other account; signed in meanwhile it starts", async () => {
  const starts = clis();
  const id = further("codex", { signedIn: false, name: "Work" });
  noteSeen(id, { connected: true }); // what was remembered decides nothing
  await assert.rejects(runOnce("x", { provider: "codex", workspaceId: "ws-a" }), (e) => { assert.deepEqual([e.message, e.account], [SIGNED_OUT, id]); return true; });
  const events = [];
  const res = await runChat({ providerId: "codex", spec: { account: id, workspaceId: "ws-a", sessionId: "s-1", input: "x", cwd: root }, onEvent: (e) => events.push(e), onSpawn: () => events.push("spawn") });
  assert.deepEqual([res, events], [{ code: 1, sessionId: "s-1", resultText: null, errorText: SIGNED_OUT, stderr: SIGNED_OUT }, []]);
  assert.deepEqual([starts(), runningWith(id)], [[], []]);
  signIn(id);
  noteSeen(id, { connected: false });
  await runOnce("x", { provider: "codex", workspaceId: "ws-a" });
  assert.equal(starts().length, 1);
  // The first account is not asked: there the provider answers for itself. And the OTHER CLI's account stops nobody.
  fs.rmSync(loginFile(id));
  await runOnce("x", { provider: "claude", workspaceId: "ws-a" });
  assert.equal(starts().length, 2);
  // Unknown is no refusal: on a Mac the login of the Claude CLI lies in the keychain, no file says nothing.
  const claude = further("claude", { signedIn: false }), real = Object.getOwnPropertyDescriptor(process, "platform");
  const ask = (platform) => { Object.defineProperty(process, "platform", { ...real, value: platform }); return runOnce("x", { provider: "claude", workspaceId: "ws-a" }).then(() => "ran", (e) => e.account); };
  try { assert.deepEqual([await ask("linux"), await ask("darwin")], [claude, "ran"]); } finally { Object.defineProperty(process, "platform", real); }
});

test("(6) what a Codex sign-in leaves counts at once: `codex login` removes the link in its home and writes a file", async () => {
  const starts = clis(), id = further("codex", { signedIn: false }), home = prepareCodexHome(id), signInAs = (token) => {
    fs.rmSync(path.join(home, "auth.json"));
    fs.writeFileSync(path.join(home, "auth.json"), JSON.stringify({ tokens: { access_token: token } }), { mode: 0o600 });
  };
  assert.equal(accountUsable(id), false);
  signInAs("first");
  assert.equal(accountUsable(id), true, "nobody has asked for its home since");
  await runOnce("x", { provider: "codex", workspaceId: "ws-a" });
  assert.equal(starts().length, 1);
  signInAs("second");
  assert.equal(readLogin(id).tokens.access_token, "second", "not the revoked one in the login folder");
  fs.mkdirSync(path.join(data, "projects", "p1"), { recursive: true });
  prepareCodexHome(id, { projectId: "p1", instance: "main" }, { log: quiet });
  assert.equal(JSON.parse(fs.readFileSync(loginFile(id), "utf8")).tokens.access_token, "second", "a project starts with it too");
});

test("(7) what runs with an account is known while it runs", async () => {
  const id = further("codex"), hold = path.join(root, "hold"), codex = path.join(root, "codex-slow");
  execFileSync("mkfifo", [hold]);
  fs.writeFileSync(codex, `#!/bin/sh\ncat "${hold}" > /dev/null\nwhile [ $# -gt 0 ]; do [ "$1" = "-o" ] && echo ok > "$2"; shift; done\n`, { mode: 0o755 });
  process.env.CODEX_BIN = codex;
  const running = runOnce("x", { provider: "codex", chatId: "ch-a" });
  assert.deepEqual([runningWith(id), runningWith("codex")], [[{ chatId: "ch-a" }], []]);
  await fs.promises.writeFile(hold, "go"); // opens only when the script reads: it is running
  await running;
  assert.deepEqual(runningWith(id), []);
});

test("(8) a request to OpenRouter carries the key of the run's account, read anew for each", async () => {
  const or = await openRouter([text("ok")]);
  try {
    const id = further("openrouter", { name: "Work", apiKey: "or-key-2" });
    await runOnce("x", { provider: "openrouter", model: "a/b", workspaceId: "ws-a" });
    store.changeProviderAccount(id, { apiKey: "or-key-3" });
    await engineTurn({ account: id });
    assert.deepEqual(or.keys, ["Bearer or-key-2", "Bearer or-key-3"]);
    store.changeProviderAccount(id, { apiKey: "" });
    await assert.rejects(runOnce("x", { provider: "openrouter", model: "a/b", workspaceId: "ws-a" }), { message: SIGNED_OUT });
    assert.equal(or.keys.length, 2, "without a key nothing is sent");
  } finally { or.close(); }
});
