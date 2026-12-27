// What the service brings itself (machine/programs.js), what it measures (machine/checks.js) and where a session goes (machine/sessions.js).
// npm is a dummy here: nothing is loaded from anywhere.
//
// SABOTAGE (each seen red): the old one cleared at once, two set-ups at a time, set up in its place instead of beside it → "set up from the list"; any
// path as a language server → "a program that is no script"; `{}` read as an answer, no answer read as "signed out" → "the sign-ins"; "no" for what
// nobody knows → "images"; the cancelling not handed to npm (hangs), the folder left where it was, `CANCELLED` told as a failure of npm → "a set-up that is
// cancelled"; one name for every set-up → "an npm that outlived …"; no look at the disk, npm's words handed on → "why it could not"; the scripts of the packages allowed → "a language server"; another length of the name → "the name of a session's folder".
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import process from "node:process";
import { once } from "node:events";
import test from "node:test";
import { sessionSlug } from "../../server/backend/electron/server/runs/session-transfer.js";
import { comparable, imageRuns, inPath, signIns } from "../checks.js";
import { LIMITS } from "../protocol.js";
import { platformFor } from "../platform/index.js";
import { Programs } from "../programs.js";
import { folderName } from "../sessions.js";

const platform = await platformFor();

/** A package with lists for codex and lsp, and an npm that lays down what the list names (`fail` in it: it breaks off half way). */
async function place(run) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cbase-machine-")));
  const npm = path.join(dir, "npm-cli.cjs");
  fs.writeFileSync(npm, `const fs = require("node:fs"), path = require("node:path");
    fs.appendFileSync(${JSON.stringify(path.join(dir, "npm.txt"))}, process.argv.slice(2).join(" ") + "\\n");
    fs.writeFileSync(${JSON.stringify(path.join(dir, "cwd.txt"))}, process.cwd());
    const lock = JSON.parse(fs.readFileSync("package-lock.json", "utf8"));
    for (const [name, files] of Object.entries(lock.lay)) for (const [f, text] of Object.entries(files)) { const p = path.join("node_modules", name, f); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text, { mode: 0o755 }); }
    if (lock.fail) { console.error(lock.fail === true ? "no such luck" : lock.fail); process.exit(1); }
    if (lock.hold) require("node:net").connect(lock.hold, "127.0.0.1").on("error", () => process.exit(3));`);
  const h = {
    dir, service: path.join(dir, "service"), sealed: path.join(dir, "sealed"), asked: () => { try { return fs.readFileSync(path.join(dir, "npm.txt"), "utf8").trim().split("\n"); } catch { return []; } },
    list(what, version, lay, more = {}) {
      fs.mkdirSync(path.join(h.sealed, what), { recursive: true });
      fs.writeFileSync(path.join(h.sealed, what, "package.json"), "{}");
      fs.writeFileSync(path.join(h.sealed, what, "package-lock.json"), JSON.stringify({ version, lay, ...more }));
      fs.writeFileSync(path.join(h.sealed, "sizes.json"), JSON.stringify({ [what]: { version, bytes: 5, download: 3 } }));
    },
    codex: (version, more) => h.list("codex", version, { "@openai/codex": { "package.json": JSON.stringify({ version, bin: { codex: "bin/codex.js" } }), "bin/codex.js": "" } }, more),
    open: (more = {}) => new Programs({ service: h.service, sealed: h.sealed, npm, free: () => 1e12, platform, ...more }),
  };
  try { await run(h); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

test("set up from the list in the package, once, whole or not at all; a newer list replaces it at the next start", () => place(async (h) => {
  h.codex("1.0.0");
  const p = h.open();
  assert.deepEqual([p.call("codex"), p.about("codex")], [null, { version: null, offered: "1.0.0", bytes: 5, download: 3 }]);
  await Promise.all([p.setup("codex"), p.setup("codex")]);
  assert.deepEqual(h.asked(), ["ci --omit=dev --no-audit --no-fund --ignore-scripts=false --loglevel=error"]);
  assert.match(fs.readFileSync(path.join(h.dir, "cwd.txt"), "utf8"), /\.part$/, "beside its place until it is whole: a crash in between leaves none");
  const [program, file, ...rest] = p.call("codex", ["login"]);
  assert.deepEqual([program, rest], [process.execPath, ["login"]]);
  assert.ok(fs.existsSync(file) && file.startsWith(h.service));
  h.codex("2.0.0", { fail: true });
  const next = h.open();
  await assert.rejects(next.setup("codex"), /no such luck/);
  assert.equal(next.about("codex").version, "1.0.0", "the old one goes on");
  h.codex("2.0.0");
  await h.open().renew();
  assert.equal(h.open().about("codex").version, "2.0.0");
  assert.ok(fs.existsSync(file), "somebody may still be running from it");
  await h.open().renew();
  assert.ok(!fs.existsSync(file));
  assert.equal(fs.readdirSync(path.join(h.service, "programs")).length, 1);
  await assert.rejects(h.open().setup("claude"), /brings no list/);
}));

test("a set-up that is cancelled, or ends with the service, leaves no process and no file; the next one begins anew", () => place(async (h) => {
  const seat = net.createServer().listen(0, "127.0.0.1");
  await once(seat, "listening");
  try {
    const p = h.open();
    for (const end of [() => p.cancel("lsp"), () => p.stop()]) {
      h.list("lsp", "1.0.0", { server: { "lib/cli.mjs": "" } }, { hold: seat.address().port });
      const setup = assert.rejects(p.setup("lsp"), { code: "CANCELLED" });
      const [npm] = await once(seat, "connection");
      const gone = once(npm.resume(), "close");
      await Promise.all([end(), setup, gone]);
      assert.deepEqual(fs.readdirSync(path.join(h.service, "programs")), []);
      assert.equal(p.about("lsp").version, null);
    }
    await p.cancel("lsp"); // nothing runs
    h.list("lsp", "1.0.0", { server: { "lib/cli.mjs": "" } });
    assert.ok((await p.setup("lsp")).version);
  } finally { seat.close(); }
}));

test("an npm that outlived a crash of the service writes into nothing the next set-up uses", () => place(async (h) => {
  const seat = net.createServer().listen(0, "127.0.0.1");
  await once(seat, "listening");
  const before = h.open();
  try {
    const cwd = () => fs.readFileSync(path.join(h.dir, "cwd.txt"), "utf8");
    h.list("lsp", "1.0.0", { server: { "lib/cli.mjs": "" } }, { hold: seat.address().port });
    const old = assert.rejects(before.setup("lsp"), { code: "CANCELLED" });
    await once(seat, "connection");
    const first = cwd();
    const again = h.open();
    await again.renew(); // the start after the crash
    const setup = again.setup("lsp");
    const [npm] = await once(seat, "connection");
    npm.resume().end();
    assert.ok((await setup).version);
    assert.notEqual(cwd(), first);
    await before.stop();
    await old;
    assert.equal(fs.readdirSync(path.join(h.service, "programs")).length, 1);
  } finally { await before.stop(); seat.close(); }
}));

test("why it could not: said as a code, before anything is loaded where the disk is too full, and nothing half stays", () => place(async (h) => {
  const lay = { server: { "lib/cli.mjs": "" } };
  h.list("lsp", "1.0.0", lay);
  await assert.rejects(h.open({ free: () => LIMITS.freeDisk + 7 }).setup("lsp"), { code: "DISK_FULL" });
  assert.deepEqual(h.asked(), [], "npm was not asked");
  for (const [said, code] of [["npm error code ENOSPC", "DISK_FULL"], ["npm error code ENOTFOUND", "NO_NETWORK"], ["npm error code EINTEGRITY", "CHECKSUM"], ["npm error odd", "FAILED"]]) {
    h.list("lsp", "1.0.0", lay, { fail: said });
    await assert.rejects(h.open().setup("lsp"), { code });
    assert.deepEqual(fs.readdirSync(path.join(h.service, "programs")), []);
  }
}));

test("a program that is no script is started itself; a language server is named by package and script and nothing else", () => place(async (h) => {
  h.list("claude", "1.0.0", { "@anthropic-ai/claude-code": { "package.json": JSON.stringify({ version: "1.0.0", bin: { claude: "bin/claude.exe" } }), "bin/claude.exe": "" } });
  await h.open().setup("claude");
  assert.match(h.open().call("claude", ["-p"]).join(" "), /claude\.exe -p$/);
  h.list("lsp", "1.0.0", { server: { "lib/cli.mjs": "" } });
  await h.open().setup("lsp");
  assert.match(h.asked().at(-1), /--ignore-scripts=true/, "nothing of the packages runs while they are laid down");
  assert.match(h.open().call("lsp", ["server/lib/cli.mjs", "--stdio"]).slice(1).join(" "), /node_modules\/server\/lib\/cli\.mjs --stdio$/);
  for (const bad of ["../../x", "/etc/x", undefined, { text: "0" }]) assert.throws(() => h.open().call("lsp", [bad]), /package and script/);
  assert.deepEqual(h.open({ given: { codex: ["a", "b"] } }).call("codex", ["c"]), ["a", "b", "c"]);
}));

test("the sign-ins as the CLIs name them; no answer is not \"signed out\"", () => place(async (h) => {
  const cli = (name, js) => { const f = path.join(h.dir, `${name}.cjs`); fs.writeFileSync(f, js); return [process.execPath, f]; };
  const asked = async (claude, codex) => signIns({ programs: h.open({ given: { claude: cli("claude", claude), codex: cli("codex", codex) } }), env: process.env, cwd: h.dir });
  const none = { signedIn: null, account: null, endsAt: null };
  assert.deepEqual(await asked("console.log(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', email: 'person@example.com', orgId: 'org-1', loginExpiresAt: '2026-02-01T00:00:00Z' }))", "console.error('Logged in using ChatGPT')"),
    { claude: { signedIn: true, account: "person@example.com", endsAt: "2026-02-01T00:00:00Z", org: "org-1" }, codex: { signedIn: true, account: "ChatGPT", endsAt: null } });
  assert.deepEqual(await asked("console.log(JSON.stringify({ loggedIn: false, authMethod: 'none', loginExpiresAt: null })); process.exitCode = 1", "console.error('Not logged in'); process.exitCode = 1"),
    { claude: { ...none, signedIn: false, org: null }, codex: { ...none, signedIn: false } });
  for (const nothing of ["process.exitCode = 1", "console.log('{}')"]) assert.deepEqual(await asked(nothing, nothing), { claude: { ...none, org: null }, codex: none });
  assert.deepEqual(await signIns({ programs: h.open(), env: process.env, cwd: h.dir }), { claude: { ...none, org: null }, codex: none });
}));

test("images: native, translated, not at all, unknown", () => {
  assert.equal(imageRuns(["linux/amd64", "linux/arm64"], "linux/arm64"), "native");
  assert.equal(imageRuns(["linux/amd64"], "linux/arm64"), "translated");
  assert.equal(imageRuns(["linux/s390x"], "linux/arm64"), "no");
  for (const x of [[null, "linux/arm64"], [[], "linux/arm64"], [["linux/amd64"], null]]) assert.equal(imageRuns(...x), "unknown");
  assert.equal(inPath("node-that-is-not-there", process.env), null);
  assert.ok(inPath("sh", { Path: "/bin:relative" }), "PATH without regard to case");
  assert.equal(comparable({ disk: { freeBytes: LIMITS.freeDisk + 1 }, a: 1 }), comparable({ disk: { freeBytes: LIMITS.freeDisk * 2 }, a: 1 }));
  assert.notEqual(comparable({ disk: { freeBytes: 5 }, a: 1 }), comparable({ disk: { freeBytes: LIMITS.freeDisk }, a: 1 }));
});

test("the name of a session's folder is the one the server calculates", () => {
  for (const cwd of ["/Users/x/Project ø_1.2", "C:\\Users\\x", `/${"long-é/".repeat(60)}`, "/", `/${"a".repeat(199)}`, `/${"a".repeat(200)}`]) assert.equal(folderName(cwd), sessionSlug(cwd), cwd);
});
