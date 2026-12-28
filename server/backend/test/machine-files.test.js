// Files, git and terminal of a chat that works on a connected machine: the answers of the code view as for any other folder, everything through
// the machine, and a machine that is away is never an empty folder.
//
// SABOTAGE (each seen red; the names are those of the tests):
//   devtools/code-route.js   `refusalThere` not asked and an empty tree answered → "a machine that is away …"; `failed` without `refusedThere` →
//                            "a machine that leaves …"; `root` instead of `inst.root` for the terminal → "a terminal …"; `/lsp/codemap/` let through →
//                            "what does not exist there …"
//   devtools/routes.js       `proj.path` instead of `target.root` → "a chat of a project …"
//   git.js                   `readGitTree` lists a machine that is away as a project with an error → "a machine that leaves …";
//                            `isProjectRepoThere` always no → "git: …"
//   runtime/git-run.js       the marker left where it was → "an access …"
//                            `withdraw` not asked → "what a machine was asked for before it left …"
//   machines/process.js      `withdraw` without `kill`, or always true → the same (its other half: machine-seam.test.js)
//   workspaces/routes.js     `instanceForChat` out → "a chat without a project …"; `chat` not read in /file-search → the same
//   git.js                   the names as arguments again (stage, unstage, check-ignore) → "many files at once …"
//   machines/channel.js      START_TOO_LONG in the words of the machine → the same
//   machines/files.js        `instance` not compared → "a view of another folder …"
//   files-in-copy.js         `toRel` with the rules of the server → "paths of another system …"
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import * as filesThere from "../electron/server/files-in-copy.js";
import * as filesHere from "../electron/server/files.js";
import { readGitTree } from "../electron/server/git.js";
import { machineOnline } from "../electron/server/machines/channel.js";
import * as fileAccess from "../electron/server/runtime/fileAccess.js";
import { accessAsEnvironment, commandRun, gitRun } from "../electron/server/runtime/git-run.js";
import { tmpThere } from "../electron/server/runtime/onMachine.js";
import { instanceFromIdentifier } from "../electron/server/runs/instance.js";
import { waitForTruthy } from "./agent-harness.mjs";
import { withChatThere } from "./machine-bench.mjs";
import { watchBackend } from "./machine-harness.mjs";

const GIT_ENV = { ...process.env, GIT_AUTHOR_NAME: "a", GIT_AUTHOR_EMAIL: "a@example.com", GIT_COMMITTER_NAME: "a", GIT_COMMITTER_EMAIL: "a@example.com", GIT_CONFIG_GLOBAL: "/dev/null" };
const git = (cwd, ...args) => execFileSync("git", args, { cwd, env: GIT_ENV, encoding: "utf8" });

function fill(folder) {
  fs.mkdirSync(path.join(folder, "app", "src"), { recursive: true });
  fs.writeFileSync(path.join(folder, "app", "src", "main.js"), "one\ntwo\n");
  fs.writeFileSync(path.join(folder, "app", ".gitignore"), "secret.txt\n");
  fs.writeFileSync(path.join(folder, "app", "secret.txt"), "x\n");
  git(path.join(folder, "app"), "init", "-q", "-b", "main");
  git(path.join(folder, "app"), "add", ".");
  git(path.join(folder, "app"), "commit", "-qm", "first");
  // The repository cbase keeps for a project is none of the person's: by its mark it is passed over, and the search goes on below it.
  fs.mkdirSync(path.join(folder, "kept", "inner"), { recursive: true });
  for (const f of ["kept", "kept/inner"]) git(path.join(folder, f), "init", "-q", "-b", "main");
  git(path.join(folder, "kept"), "config", "cbase.projectRepo", "true");
}

/** The code view of the chat: `code("GET", "/files/tree")` → { status, ...answer }. */
const viewOf = (b, front = `/api/chats/${b.chat.id}/code`) => async (method, way, body) => {
  const r = await fetch(`${b.base}${front}${way}`, { method, headers: { "Content-Type": "application/json", Connection: "close" }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const text = await r.text();
  let answer;
  try { answer = JSON.parse(text); } catch { answer = { text }; }
  return { status: r.status, ...(Array.isArray(answer) ? { list: answer } : answer) };
};
const withFolder = (run, o = {}) => withChatThere("claude", async (b) => { fill(b.folder); await run(b, viewOf(b)); }, { inProcess: true, ...o });

test("a view of another folder of this chat reads and writes nothing", () => withFolder(async (b, code) => {
  const now = b.chat.instance ?? (await (await fetch(`${b.base}/api/chats/${b.chat.id}`)).json()).instance;
  assert.match(now, /^machine-/);
  assert.equal((await code("GET", `/files/read?path=app/src/main.js&instance=${now}`)).content, "one\ntwo\n");
  for (const other of ["machine-another", "main", ""]) {
    const read = await code("GET", `/files/read?path=app/src/main.js&instance=${other}`);
    const wrote = await code("PUT", `/files/write?instance=${other}`, { path: "app/src/main.js", content: "wrong\n" });
    assert.equal([read.status, read.code, wrote.status, wrote.code].join(), "409,MACHINE_PLACE,409,MACHINE_PLACE", other);
  }
  assert.equal(fs.readFileSync(path.join(b.folder, "app", "src", "main.js"), "utf8"), "one\ntwo\n");
}));

test("files: the answers of the code view as for a folder of the server, and the server's own disk stays out of it", () => withFolder(async (b, code) => {
  const watch = watchBackend({ machine: b.machine });
  const got = {};
  try {
    got.tree = await code("GET", "/files/tree");
    got.sub = await code("GET", "/files/tree?path=app");
    got.read = await code("GET", "/files/read?path=app/src/main.js");
    got.found = await code("POST", "/files/find", { query: "main" });
    got.search = await code("POST", "/files/search", { query: "two" });
    got.missing = await code("GET", "/files/read?path=app/none.js");
    got.outside = await code("GET", "/files/read?path=../../etc/hosts");
    got.created = await code("POST", "/files/create", { path: "app/new.js", type: "file" });
    got.written = await code("PUT", "/files/write", { path: "app/new.js", content: "three\n" });
    got.stale = await code("PUT", "/files/write", { path: "app/new.js", content: "four\n", base: "0".repeat(64) });
    got.already = await code("PUT", "/files/write", { path: "app/new.js", content: "four\n", base: "none" });
    got.arises = await code("PUT", "/files/write", { path: "app/own.txt", content: "own\n", base: "none" });
    await code("DELETE", "/files?path=app/own.txt");
    got.renamed = await code("POST", "/files/rename", { from: "app/new.js", to: "app/NEW.js" });
    got.copied = await code("POST", "/files/copy", { from: "app/src", to: "app/again" });
    got.present = await code("POST", "/files/present", { dir: "app", paths: [".git/HEAD", "src/main.js", "src", "none/x", "NEW.js"] });
    got.uploaded = await code("POST", "/upload", { dir: "app", files: [{ path: "up/b.txt", dataB64: Buffer.from("b").toString("base64") }] });
    got.deleted = await code("DELETE", "/files?path=app/again");
    got.download = await code("GET", "/files/download?path=app/src/main.js");
    got.zip = await code("GET", "/files/download?path=app");
  } finally { watch.restore(); }
  assert.deepEqual(watch.violations, []);
  const inst = instanceFromIdentifier(`~/machine-${b.copy.id}`);
  assert.deepEqual(got.tree.entries.map((e) => [e.name, e.type]), [["app", "dir"], ["kept", "dir"]]);
  assert.deepEqual(await filesThere.listDir(inst, b.folder, "app/src"), filesHere.listDir(b.folder, "app/src"), "the shape of the server");
  assert.deepEqual(got.sub.entries.map((e) => e.path), ["app/src", "app/.gitignore", "app/secret.txt"]);
  assert.equal(got.read.content, "one\ntwo\n");
  assert.match(got.read.sha, /^[0-9a-f]{64}$/);
  assert.ok(JSON.stringify(got.found).includes("app/src/main.js"));
  assert.ok(JSON.stringify(got.search).includes("app/src/main.js"));
  assert.deepEqual([got.missing.status, got.outside.status, got.created.status, got.written.status, got.stale.status], [400, 400, 201, 200, 409]);
  assert.deepEqual([got.stale.code, got.renamed.status, got.copied.status, got.uploaded.status, got.deleted.status], ["CHANGED", 200, 201, 200, 200]);
  assert.deepEqual([got.already.status, got.already.code, got.arises.status, got.arises.sha?.length], [409, "CHANGED", 200, 64], "only a file that is not there arises");
  assert.deepEqual(got.present.present, [".git/HEAD", "src/main.js", "NEW.js"], "what an upload would replace, hidden files with it");
  assert.equal(got.download.text, "one\ntwo\n");
  assert.equal(got.zip.status, 400);
  assert.ok(fs.readdirSync(path.join(b.folder, "app")).includes("NEW.js"));
  assert.equal(fs.readFileSync(path.join(b.folder, "app", "NEW.js"), "utf8"), "three\n");
  assert.equal(fs.readFileSync(path.join(b.folder, "app", "up", "b.txt"), "utf8"), "b");
  assert.equal(fs.existsSync(path.join(b.folder, "app", "again")), false);
}));

test("git: the repositories of the folder, stage, commit, branch, diff and discard — there", () => withFolder(async (b, code) => {
  const watch = watchBackend({ machine: b.machine });
  const got = {};
  const app = path.join(b.folder, "app");
  try {
    got.tree = await code("GET", "/git");
    await code("PUT", "/files/write", { path: "app/src/main.js", content: "one\n2\n" });
    await code("POST", "/files/create", { path: "app/extra.txt", type: "file" });
    got.changed = await code("GET", "/git");
    got.diff = await code("POST", "/git/diff", { repo: "app", file: "src/main.js", content: true });
    got.discarded = await code("POST", "/git/discard", { repo: "app", file: "extra.txt", untracked: true });
    got.staged = await code("POST", "/git/stage", { repo: "app", files: ["src/main.js"] });
    got.branch = await code("POST", "/git/checkout", { repo: "app", branch: "next", create: true });
    got.commit = await code("POST", "/git/commit", { repo: "app", message: "second" });
    got.log = await code("POST", "/git/log", { repo: "app" });
    got.branches = await code("GET", "/git/branches?repo=app");
    got.ignored = await code("GET", "/git/ignored");
    got.kept = await code("POST", "/git/log", { repo: "kept" });
  } finally { watch.restore(); }
  assert.deepEqual(watch.violations, []);
  assert.equal(got.tree.status, 200, JSON.stringify(got.tree));
  assert.deepEqual(got.tree.repos.map((r) => [r.relPath, r.branch]), [["app", "main"], ["kept/inner", "main"]]);
  assert.equal(got.tree.instance, `machine-${b.copy.id}`);
  assert.deepEqual(got.changed.repos[0].changes.map((c) => c.path).sort(), ["extra.txt", "src/main.js"]);
  assert.match(got.diff.diff, /\+2/);
  assert.equal(fs.existsSync(path.join(app, "extra.txt")), false);
  assert.deepEqual([got.discarded.status, got.staged.status, got.branch.status, got.commit.status], [200, 200, 200, 200], JSON.stringify([got.commit, got.branch]).slice(0, 600));
  assert.equal(git(app, "log", "--format=%s", "next").trim(), "second\nfirst");
  assert.equal(got.log.status, 200);
  assert.ok(JSON.stringify(got.branches).includes("next"));
  assert.ok(JSON.stringify(got.ignored).includes("secret.txt"));
  assert.equal(got.kept.status, 400, "the repository of cbase itself");
}));

test("an access for a remote goes along with the start only, and leaves nothing there", () => withFolder(async (b) => {
  const inst = instanceFromIdentifier(`~/machine-${b.copy.id}`);
  const app = path.join(b.folder, "app");
  const env = accessAsEnvironment([{ host: "example.com", access: { username: "someone", secret: "of-the-server" } }], { markersLocation: tmpThere(inst) });
  const asks = "protocol=https\nhost=example.com\n\n";
  const given = await gitRun(inst, app, ["credential", "fill"], { stdin: asks, env });
  assert.match(given.stdout, /password=of-the-server/, given.stderr);
  const before = b.machine.frames().length;
  const refused = await gitRun(inst, app, ["-c", "alias.asks=!git credential reject; ls \"$CBASE_GIT_REJECTED_0\"; exit 1", "asks"], { stdin: `${asks.trimEnd()}\nusername=someone\npassword=of-the-server\n\n`, env });
  assert.equal(refused.stdout.trim(), env.CBASE_GIT_REJECTED_0, "what was refused is remembered during the run");
  assert.ok(env.CBASE_GIT_REJECTED_0.startsWith(`${b.machine.home}/`), "in the folder of the machine");
  assert.equal(fs.existsSync(env.CBASE_GIT_REJECTED_0), false, "and cleared away behind it");
  assert.ok(b.machine.frames().length > before);
  assert.ok(!fs.readFileSync(path.join(app, ".git", "config"), "utf8").includes("of-the-server"));
}));

test("a terminal of the chat runs there, in its folder or one below, and dies with the chat's terminals", () => withFolder(async (b, code) => {
  const { countTerminalsByTag, killTerminalsByTag, subscribeTerminal, terminalSessions, writeTerminal } = await import("../electron/server/terminal.js");
  const outside = await code("POST", "/terminal", { cwd: "../person" });
  assert.deepEqual([outside.status, outside.code], [400, "TERMINAL_FOLDER"]);
  const other = await code("POST", "/terminal", { tag: "chat:0000-1" });
  assert.equal(other.status, 400, "the tag of another chat");
  const t = await code("POST", "/terminal", { cwd: "app/src", cols: 80, rows: 24 });
  assert.deepEqual([t.status, t.available], [201, true], JSON.stringify(t));
  let out = "";
  subscribeTerminal(t.id, { write(d) { out += d; return true; }, end() {}, on() {} });
  writeTerminal(t.id, "pwd; echo done-$((1+1))\r");
  await waitForTruthy(() => out.includes("done-2") && out.includes("app/src"), "the shell answers");
  assert.equal(countTerminalsByTag(`chat:${b.chat.id}`), 1);
  assert.deepEqual(terminalSessions().filter((s) => s.id === t.id), [], "it holds nothing of the server");
  assert.equal(killTerminalsByTag(`chat:${b.chat.id}`), 1);
  await b.machine.forgotten();
}));

test("a machine that is away answers with its name and a code, never with an empty folder", () => withFolder(async (b, code) => {
  b.wire.cut();
  await waitForTruthy(() => !machineOnline("mac00001"), "the loss is noticed");
  const { liesUnderCodeRoute } = await import("../electron/server/devtools/code-route.js");
  const ways = [["GET", "/files/tree"], ["GET", "/files/read?path=app/src/main.js"], ["POST", "/files/search", { query: "x" }], ["POST", "/files/find", { query: "x" }], ["POST", "/files/present", { paths: ["a"] }], ["GET", "/files/download?path=app/src/main.js"],
    ["PUT", "/files/write", { path: "a", content: "" }], ["POST", "/files/create", { path: "a" }], ["POST", "/files/rename", { from: "a", to: "b" }], ["POST", "/files/copy", { from: "a", to: "b" }], ["DELETE", "/files?path=a"],
    ["POST", "/upload", { files: [] }], ["GET", "/git"], ["GET", "/git/branches"], ["GET", "/git/ignored"], ["GET", "/git/stashes"], ["GET", "/git/worktrees"], ["GET", "/git/submodules"], ["POST", "/git/log", {}],
    ["POST", "/git/show", {}], ["POST", "/git/diff", {}], ["POST", "/git/blame", {}], ["POST", "/git/commit", {}], ["POST", "/git/pull", {}], ["POST", "/terminal", {}]];
  for (const [method, way, body] of ways) {
    assert.ok(liesUnderCodeRoute(way.split("?")[0]), way);
    const r = await code(method, way, body);
    assert.deepEqual([r.status, r.code, r.error], [409, "MACHINE_OFFLINE", "Fake machine ist nicht verbunden."], way);
  }
}));

test("what a machine was asked for before it left is not done when it is back", () => withFolder(async (b) => {
  const inst = instanceFromIdentifier(`~/machine-${b.copy.id}`);
  const back = async () => {
    b.wire.mend();
    await waitForTruthy(() => machineOnline("mac00001"), "it is back");
    await fileAccess.stat(inst, b.folder); // behind everything the return brought along
    await b.machine.forgotten();
  };
  const no = (e) => e.code === "MACHINE_OFFLINE" && e.status === 409 && /nachgeholt/.test(e.message);
  const file = path.join(b.folder, "app", "src", "main.js");
  await fileAccess.stat(inst, file);
  // Not begun: the wire is gone, the server does not know it yet.
  for (const ask of [() => fileAccess.erase(inst, file), () => fileAccess.write(inst, file, "of the phone")]) {
    b.wire.cut();
    await assert.rejects(ask(), no);
    fs.writeFileSync(file, "new work\n");
    await back();
    assert.equal(fs.readFileSync(file, "utf8"), "new work\n");
  }
  // Begun, but its input is not there whole: it reads nothing until the wire is cut, so the window of the channel is full.
  const [begun, go, log] = ["begun", "go", "log.txt"].map((n) => path.join(b.folder, n));
  const reads = `const fs = require("node:fs"); fs.writeFileSync(${JSON.stringify(begun)}, "");
    const t = setInterval(() => { if (!fs.existsSync(${JSON.stringify(go)})) return; clearInterval(t); let n = 0; process.stdin.on("data", (d) => { n += d.length; }).on("end", () => fs.writeFileSync(${JSON.stringify(log)}, String(n))); }, 20);`;
  const asked = commandRun(inst, "/", process.execPath, ["-e", reads], { stdin: Buffer.alloc(9 * 1024 * 1024) });
  await waitForTruthy(() => fs.existsSync(begun), "it runs there");
  b.wire.cut();
  await assert.rejects(asked, no);
  fs.writeFileSync(go, "");
  await back();
  assert.equal(fs.existsSync(log), false, "its input never ends");
}));

test("many files at once: staged, unstaged and ignored, and what is too much says so", () => withFolder(async (b, code) => {
  const app = path.join(b.folder, "app");
  const long = "component-with-a-name-that-is-as-long-as-names-in-a-large-repository-tend-to-be";
  const files = Array.from({ length: 300 }, (_, i) => `packages/feature-${i}/${long}-${i}-\u00e4.txt`);
  fs.appendFileSync(path.join(app, ".gitignore"), "__pycache__/\n");
  for (const f of files) {
    const cache = path.join(app, path.dirname(f), long, "__pycache__");
    fs.mkdirSync(cache, { recursive: true });
    fs.writeFileSync(path.join(cache, "x.pyc"), "");
    fs.writeFileSync(path.join(app, f), "x");
  }
  const staged = () => git(app, "diff", "--cached", "--name-only", "-z").split("\0").filter(Boolean).length;
  assert.ok(files.join("").length > 24 * 1024);
  const stage = await code("POST", "/git/stage", { repo: "app", files });
  assert.deepEqual([stage.status, staged()], [200, 300], stage.error);
  const unstage = await code("POST", "/git/unstage", { repo: "app", files });
  assert.deepEqual([unstage.status, staged()], [200, 0], unstage.error);
  const ignored = await code("GET", "/git/ignored");
  assert.equal(ignored.status, 200, ignored.error);
  assert.equal(ignored.repos.find((r) => r.relPath === "app").ignored.filter((f) => f.endsWith("__pycache__/")).length, 300);
  const tooMuch = await code("POST", "/git/commit", { repo: "app", message: "x".repeat(30_000) });
  assert.deepEqual([tooMuch.status, tooMuch.code], [409, "START_TOO_LONG"]);
  assert.match(tooMuch.error, /Fake machine/);
  assert.doesNotMatch(tooMuch.error, /bytes/, "said to a person");
}));

test("a chat without a project has its terminal and its file names from its folder there, also on the ways of the workspace", () => withFolder(async (b) => {
  const { killTerminal, subscribeTerminal, writeTerminal } = await import("../electron/server/terminal.js");
  const store = await import("../electron/server/store.js");
  const workspace = viewOf(b, `/api/workspaces/${b.ws.id}`);
  const here = await b.call("POST", "/api/chats", { workspaceId: b.ws.id, provider: "claude" });
  fs.writeFileSync(path.join(b.root, "workspace", "main-of-the-server.js"), "");
  const pwd = async (chatId) => {
    const t = await workspace("POST", "/terminal", { cols: 200, rows: 24, tag: `chat:${chatId}` });
    assert.deepEqual([t.status, t.available], [201, true], JSON.stringify(t));
    let out = "";
    subscribeTerminal(t.id, { write(d) { out += d; return true; }, end() {}, on() {} });
    writeTerminal(t.id, "pwd; echo done-$((1+1))\r");
    await waitForTruthy(() => out.includes("done-2"), "the shell answers");
    killTerminal(t.id);
    return out;
  };
  assert.ok((await pwd(b.chat.id)).includes(b.folder));
  assert.ok(!(await pwd(here.id)).includes(b.folder), "a chat of the server stays on it");
  const names = async (chatId) => (await workspace("GET", `/file-search?q=main&chat=${chatId}`));
  assert.deepEqual((await names(b.chat.id)).results, ["app/src/main.js"]);
  assert.deepEqual((await names(here.id)).results, ["main-of-the-server.js"]);
  assert.equal((await names("00000000-0000-0000-0000-000000000000")).status, 404);
  b.wire.cut();
  await waitForTruthy(() => !machineOnline("mac00001"), "the loss is noticed");
  for (const r of [await names(b.chat.id), await workspace("POST", "/terminal", { tag: `chat:${b.chat.id}` })]) assert.deepEqual([r.status, r.code], [409, "MACHINE_OFFLINE"]);
  store.changeMachineCopy(b.copy.id, { state: "error" });
  assert.equal((await workspace("POST", "/terminal", { tag: `chat:${b.chat.id}` })).status, 409, "a folder that cannot be resolved is no reason to work here");
}));

test("a machine that leaves in the middle of git is no folder without a repository", () => withFolder(async (b, code) => {
  const inst = instanceFromIdentifier(`~/machine-${b.copy.id}`);
  const starts = () => b.machine.frames().filter((f) => f.t === "start").length;
  const whole = await readGitTree(b.folder, { instance: inst });
  // Cut behind the first, the second … start: every step of the answer is one of them.
  let lost = 0;
  for (let step = 1, over = false; !over; step++) {
    const before = starts();
    const asked = readGitTree(b.folder, { instance: inst }).then((r) => { over = true; return r; });
    asked.catch(() => {});
    await waitForTruthy(() => over || starts() >= before + step, `step ${step}`);
    if (!over) b.wire.cut();
    const r = await asked.catch((e) => e);
    if (r instanceof Error) { lost += 1; assert.equal(r.code, "MACHINE_OFFLINE"); } else assert.deepEqual([r.repos.length, r.projects], [whole.repos.length, whole.projects]);
    over = !(r instanceof Error);
    b.wire.mend();
    await waitForTruthy(() => machineOnline("mac00001"), "it is back");
  }
  assert.ok(lost >= 2, `${lost} steps`);
  const answer = code("GET", "/git");
  await waitForTruthy(() => b.machine.frames().filter((f) => f.t === "start").length > 1, "it asks there");
  b.wire.cut();
  const r = await answer;
  assert.deepEqual([r.status, r.code], [409, "MACHINE_OFFLINE"], JSON.stringify(r).slice(0, 300));
}));

test("what does not exist there says so: the code map, the debugger, the browser", () => withFolder(async (b, code) => {
  for (const way of ["/lsp/codemap/status", "/debug/launch"]) {
    const r = await code("POST", way, { file: "app/src/main.js" });
    assert.deepEqual([r.status, r.code], [409, "MACHINE_PLACE"], way);
  }
  const browser = await viewOf(b, `/api/chats/${b.chat.id}`)("POST", "/browser/ensure");
  assert.match(browser.error, /Browser läuft auf dem Server/);
  const store = await import("../electron/server/store.js");
  store.updateChat(b.chat.id, { instance: null });
  const here = await code("GET", "/files/tree");
  assert.deepEqual([here.status, here.code], [409, "MACHINE_PLACE"], "a chat of the server has no code there");
}));

test("a chat of a project works in the folder there, not in the project's folder here", () => withFolder(async (b) => {
  const store = await import("../electron/server/store.js");
  const shop = path.join(b.root, "workspace", "shop");
  fs.mkdirSync(shop, { recursive: true });
  fs.writeFileSync(path.join(shop, "of-the-server.txt"), "");
  store.addProject(b.ws.id, { id: "5a0b", name: "Shop", path: shop, createdAt: 1 });
  const project = viewOf(b, "/api/projects/5a0b");
  const before = await project("GET", `/files/tree?chat=${b.chat.id}`);
  assert.deepEqual([before.status, before.code], [409, "MACHINE_PLACE"], JSON.stringify(before));
  store.updateChat(b.chat.id, { projectId: "5a0b" });
  store.updateChat(b.chat.id, { instance: `machine-${b.copy.id}` });
  store.changeMachineCopy(b.copy.id, { projectId: "5a0b" });
  const there = await project("GET", `/files/tree?chat=${b.chat.id}`);
  assert.deepEqual(there.entries.map((e) => e.name), ["app", "kept"]);
  const chosen = await project("GET", `/files/tree?instance=${encodeURIComponent(`5a0b/machine-${b.copy.id}`)}`);
  assert.deepEqual(chosen.entries.map((e) => e.name), ["app", "kept"]);
  assert.deepEqual((await project("GET", "/files/tree")).entries.map((e) => e.name), ["of-the-server.txt"], "without a chat: the project");
  assert.equal((await project("GET", `/git?chat=${b.chat.id}`)).repos.length, 2);
  await project("PUT", `/files/write?chat=${b.chat.id}`, { path: "x.txt", content: "x" });
  assert.deepEqual([fs.existsSync(path.join(b.folder, "x.txt")), fs.existsSync(path.join(shop, "x.txt"))], [true, false]);
}));
