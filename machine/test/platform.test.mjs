// The platform interface (machine/platform/index.js): every system has exactly its functions, and nothing outside the folder knows
// which system it runs on. The functions of THIS computer's system are asked for real; the contract test asks the rest through the
// service. The other system's module is loaded and compared too, so a Mac notices what is missing for Linux and the other way round.
//
// SABOTAGE (each seen red): a function taken out of linux.js → "exactly the functions"; `process.platform` in service.js → "only in
// platform/"; `familyIn` without comparing the start time → "a number that belongs to somebody else"; an unknown system falls back to
// linux → "an unknown system"; the folder of the socket taken as it is → "a folder others can write to"; a question that broke off read as "none" → "a
// question that breaks off"; a door of macOS taken for the program behind it, or another folder of tools for the one that was chosen and is gone
// → "what only stands in"; `noDialogBelow` always {} → the same; `meanwhile` not given to
// the profile, or left in the answer, or darwin.js without it → "the profile"; `name` with the hostname in place of null, or the quotes left on → "the name a person gave".
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { signatureFits } from "../approval.js";
import { FUNCTIONS, SYSTEMS, platformFor } from "../platform/index.js";
import { noDialogBelow, standInsBelow } from "../platform/darwin/developer-tools.js";
import { addressOf } from "../platform/linux.js";
import { familyIn, loginShell } from "../platform/posix-common.js";
import { inPath, measure } from "../checks.js";
import { CAPABILITIES } from "../protocol.js";

// The person's own programs are asked with a home of its own: nothing of theirs is read.
process.env.HOME = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-machine-home-"));
process.once("exit", () => fs.rmSync(process.env.HOME, { recursive: true, force: true }));

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const here = await platformFor();

test("every system has exactly the functions of the contract", async () => {
  const files = fs.readdirSync(path.join(ROOT, "platform")).filter((n) => n.endsWith(".js") && !["index.js", "posix-common.js"].includes(n)).map((n) => n.replace(/\.js$/, ""));
  assert.deepEqual(files.sort(), [...SYSTEMS].sort(), "a file per system, a system per file");
  for (const name of SYSTEMS) {
    const module = await platformFor(name);
    const known = Object.keys(module).filter((n) => n !== "addressOf").sort();
    assert.deepEqual(known, Object.keys(FUNCTIONS).sort(), name);
    for (const n of known) if (n !== "key") assert.equal(typeof module[n], "function", `${name}.${n}`);
    assert.deepEqual(Object.keys(module.key).sort(), ["create", "remove", "sign"], `${name}.key`);
  }
});

test("an unknown system is an error at the start, never a guess", async () => {
  for (const name of ["win32", "freebsd", "", "../service"]) await assert.rejects(platformFor(name), /does not run on/);
});

test("which system this is stands only in platform/", () => {
  const files = fs.globSync("**/*.{js,mjs}", { cwd: ROOT }).map((f) => f.split(path.sep).join("/")).filter((f) => !f.startsWith("node_modules/") && !f.startsWith("dist/") && !f.startsWith("platform/") && !f.startsWith("test/"));
  assert.ok(files.includes("service.js") && files.includes("processes.js"), "the search finds the service");
  const asks = /process\.platform|os\.(platform|type|release|version)\(|darwin|navigator\./;
  assert.match("if (process.platform === x)", asks);
  for (const f of files) assert.doesNotMatch(fs.readFileSync(path.join(ROOT, f), "utf8").replace(/^\s*\/\/.*$/gm, ""), asks, f);
});

test("what is reported comes from the fixed list, and what cannot be done is not reported", async () => {
  const can = await here.can({ terminal: false });
  assert.deepEqual(can.filter((c) => !CAPABILITIES.includes(c)), []);
  assert.ok(!can.includes("terminal"), "the service said there is none");
  assert.ok((await here.can({ terminal: true })).includes("terminal"));
  if ((await here.confirm("x")) === FUNCTIONS.confirm) assert.ok(!can.includes("confirm"));
  if ((await here.notify("x", "y")) === false) assert.ok(!can.includes("notify"));
  for (const p of Object.values(here.paths())) assert.ok(path.isAbsolute(p));
});

test("a number that belongs to somebody else is never in the family", () => {
  const row = (pid, ppid, pgid, startedAt = `t${pid}`) => ({ pid, ppid, pgid, startedAt });
  const pids = (rows, proc) => familyIn(rows, proc).map((x) => x.pid).sort((a, b) => a - b);
  const rows = [row(10, 1, 10), row(11, 10, 10), row(12, 11, 12), row(20, 1, 20), row(13, 1, 10)];
  assert.deepEqual(pids(rows, { pid: 10, startedAt: "t10" }), [10, 11, 12, 13], "children, a child in a group of its own, an orphan in the group");
  assert.deepEqual(pids(rows, { pid: 10, startedAt: "earlier" }), [], "the number was given away again: nothing, not even its group");
  assert.deepEqual(pids(rows, { pid: 10, startedAt: null }), [], "a number without a start time proves nothing");
  assert.deepEqual(pids(rows, { pid: 10, startedAt: null, own: true }), [10, 11, 12, 13]);
  assert.deepEqual(pids(rows.slice(1), { pid: 10, startedAt: "t10", own: true }), [11, 12, 13], "the leader ended, its group still answers");
  assert.deepEqual(pids(rows, { pid: 10, startedAt: "earlier", known: [{ pid: 20, startedAt: "t20" }, { pid: 13, startedAt: "earlier" }] }), [20]);
  assert.ok(!pids([row(process.pid, 10, 10), row(10, 1, 10)], { pid: 10, startedAt: "t10" }).includes(process.pid), "never the service itself");
});

test("family and stop on this computer: a foreign start time reaches nobody, the right one everybody", async () => {
  const child = spawn(process.execPath, ["-e", `require("node:child_process").spawn(process.execPath, ["-e", "console.log('up'); setInterval(() => {}, 1e6)"], { detached: true, stdio: "inherit" }); setInterval(() => {}, 1e6)`], { detached: true, stdio: ["ignore", "pipe", "inherit"] });
  const gone = new Promise((r) => child.once("close", r)); // the grandchild holds the output too
  await new Promise((r) => child.stdout.once("data", r));
  const list = await here.family({ pid: child.pid, startedAt: null, own: true });
  assert.equal(list.length, 2);
  const { startedAt } = list.find((x) => x.pid === child.pid);
  assert.deepEqual(await here.stop({ pid: child.pid, startedAt: `${startedAt} not` }, "hard"), []);
  assert.equal((await here.family({ pid: child.pid, startedAt })).length, 2, "nobody was reached");
  assert.equal((await here.stop({ pid: child.pid, startedAt }, "hard")).length, 2);
  await gone;
});

test("a folder others can write to is no place for the socket of the commands", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-machine-tmp-"));
  const before = process.env.TMPDIR;
  process.env.TMPDIR = tmp;
  try {
    const long = `/x/${"long/".repeat(30)}`;
    const dir = path.dirname(here.endpoint(long));
    assert.equal(path.dirname(dir), tmp, "too long for its own folder");
    assert.equal(fs.statSync(dir).mode & 0o777, 0o700);
    assert.equal(here.endpoint(long), path.join(dir, "local"), "its own is taken again");
    fs.chmodSync(dir, 0o777);
    assert.throws(() => here.endpoint(long), /others can write/);
    fs.rmdirSync(dir);
    fs.symlinkSync(tmp, dir); // somebody else's folder under this name
    assert.throws(() => here.endpoint(long), /others can write/);
  } finally {
    if (before === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = before;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("the name a person gave the computer is what the system holds, and nothing when nobody gave one", async () => {
  const [mac, linux] = await Promise.all(["darwin", "linux"].map(platformFor));
  const bin = path.join(process.env.HOME, "names"), before = process.env.PATH;
  fs.mkdirSync(bin);
  process.env.PATH = `${bin}:${before}`;
  try {
    for (const [script, expected] of [['[ "$*" = "--get ComputerName" ] && echo "Ada’s MacBook Pro"', "Ada’s MacBook Pro"], ["echo", null], ["echo ComputerName: not set; exit 1", null]]) {
      fs.writeFileSync(path.join(bin, "scutil"), `#!/bin/sh\n${script}\n`, { mode: 0o755 });
      assert.equal(await mac.name(), expected, script);
    }
  } finally { process.env.PATH = before; }
  const file = path.join(process.env.HOME, "machine-info");
  for (const [text, expected] of [['CHASSIS=laptop\nPRETTY_HOSTNAME="Ada\'s \\"big\\" box"\n', 'Ada\'s "big" box'], ["PRETTY_HOSTNAME=Workbench\nICON_NAME=x\n", "Workbench"], ["PRETTY_HOSTNAME='Work bench'", "Work bench"], ['PRETTY_HOSTNAME=""\nCHASSIS=vm\n', null], ["#PRETTY_HOSTNAME=x\n", null]]) {
    fs.writeFileSync(file, text);
    assert.equal(await linux.name(file), expected, text);
  }
  assert.equal(await linux.name(path.join(process.env.HOME, "none")), null);
});

test("a question that breaks off is no yes and no missing one: only the starter itself says that nobody can be asked", async () => {
  const { confirm } = await platformFor("darwin");
  const starter = path.join(process.env.HOME, "starter");
  process.env.CBASE_MACHINE_STARTER = starter;
  try {
    for (const [script, expected] of [["kill -9 $$", "no"], ["exit 1", "no"], ["echo nonsense", "no"], ["echo '{}'", "no"], ["echo '{\"answer\":\"none\"}'", "none"], ["echo '{\"answer\":\"yes\"}'", "yes"]]) {
      fs.writeFileSync(starter, `#!/bin/sh\n${script}\n`, { mode: 0o755 });
      assert.equal(await confirm("x"), expected, script);
    }
  } finally { delete process.env.CBASE_MACHINE_STARTER; }
  assert.equal(await confirm("x"), "none", "without a starter there is nobody to ask");
});

test("what only stands in for a program is seen without starting it, counts as not there, and the next one in the PATH is taken", async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cbase-machine-tools-")));
  try {
    const lay = (...parts) => { const file = path.join(root, ...parts); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, `#!/bin/sh\necho "$0" >> "${root}/ran"\necho 2.1.0\n`, { mode: 0o755 }); return file; };
    const named = (env = {}) => Object.entries(noDialogBelow(root, env)).map(([n, v]) => [n, fs.existsSync(v)]);
    const names = (env = {}) => standInsBelow(root, env).map((f) => path.relative(root, f));
    const [git, python, xcodebuild] = ["git", "python3", "xcodebuild"].map((n) => path.relative(root, lay("usr", "bin", n)));
    assert.deepEqual(names(), [git, python, xcodebuild], "no developer tools at all");
    assert.deepEqual(named(), [["DEVELOPER_DIR", false]]);
    assert.deepEqual(named({ DEVELOPER_DIR: path.join(root, "none") }), [], "what the person named stays");
    for (const n of ["git", "python3"]) lay("Library/Developer/CommandLineTools/usr/bin", n);
    assert.deepEqual(names(), [xcodebuild], "the small ones");
    assert.deepEqual(named(), [], "git is there: nothing would ask");
    fs.mkdirSync(path.join(root, "var/db"), { recursive: true });
    fs.symlinkSync("/Applications/Tools.app/Contents/Developer", path.join(root, "var/db/xcode_select_link"));
    assert.deepEqual(names(), [git, python, xcodebuild], "the ones that were chosen are gone: no others take their place");
    for (const n of ["git", "python3", "xcodebuild"]) lay("Applications/Tools.app/Contents/Developer/usr/bin", n);
    assert.deepEqual(names(), []);
    assert.deepEqual(names({ DEVELOPER_DIR: path.join(root, "none") }), [git, python, xcodebuild]);
    assert.deepEqual(names({ DEVELOPER_DIR: path.join(root, "Applications/Tools.app") }), []);

    const [door, mine] = [path.join(root, "usr/bin"), path.join(root, "mine")];
    fs.mkdirSync(mine);
    fs.symlinkSync(path.join(door, "git"), path.join(mine, "git"));
    const standIns = [path.join(door, "git")];
    assert.equal(inPath("git", { PATH: [mine, door].join(path.delimiter) }, standIns), null, "also through a link");
    const real = lay("real", "git");
    assert.equal(inPath("git", { PATH: [door, path.dirname(real)].join(path.delimiter) }, standIns), real);
    lay("mine", "git-lfs");
    const env = { PATH: [mine, door].join(path.delimiter) };
    const { tools } = await measure({ platform: { ...here, standIns: () => standIns }, programs: { call: () => null, about: () => ({ version: null }) }, env, cliEnv: env, dir: root });
    assert.deepEqual(tools.filter((t) => t.name.startsWith("git")).map((t) => [t.name, t.found]), [["git", false], ["git-lfs", false]]);
    assert.equal(fs.existsSync(path.join(root, "ran")), false, "nothing was started");
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
  for (const f of here.standIns(process.env)) assert.ok(path.isAbsolute(f));
});

test("a named folder that is missing: the door of the system says so and ends, it opens no dialog", { skip: !fs.existsSync("/usr/bin/xcrun") && "no Mac" }, () => {
  const DEVELOPER_DIR = path.join(process.env.HOME, "none");
  for (const door of ["git", "python3"]) {
    const { status, stderr } = spawnSync(path.join("/usr/bin", door), ["--version"], { env: { PATH: "/usr/bin:/bin", DEVELOPER_DIR }, encoding: "utf8" });
    assert.deepEqual([status, stderr.trim()], [1, `xcrun: error: missing DEVELOPER_DIR path: ${DEVELOPER_DIR}`], door);
  }
});

test("xcode-select says that folder is there: only what asks for a tool hears that it is not", { skip: !fs.existsSync("/usr/bin/xcode-select") && "no Mac" }, () => {
  const DEVELOPER_DIR = path.join(process.env.HOME, "none"), env = { PATH: "/usr/bin:/bin", DEVELOPER_DIR };
  const said = spawnSync("/usr/bin/xcode-select", ["-p"], { env, encoding: "utf8" });
  assert.deepEqual([said.status, said.stdout.trim()], [0, DEVELOPER_DIR], "if this fails one day, developer-tools.js and the CHANGELOG promise too little");
  assert.equal(spawnSync("/usr/bin/xcrun", ["--find", "git"], { env, encoding: "utf8" }).status, 1);
});

test("the profile is read with what keeps the dialog away, and it is no part of the person's environment", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-profile-")), { SHELL } = process.env;
  const shell = (profile) => { fs.writeFileSync(path.join(dir, "sh"), `#!/bin/sh\necho "$DEVELOPER_DIR" >> "${dir}/seen"\n${profile}\neval "$2"\n`, { mode: 0o755 }); };
  try {
    process.env.SHELL = path.join(dir, "sh");
    shell("export MINE=1");
    const plain = await loginShell({ DEVELOPER_DIR: "/none" });
    shell("export DEVELOPER_DIR=/own");
    const own = await loginShell({ DEVELOPER_DIR: "/none" });
    shell("exit 1");
    const broken = await loginShell({ DEVELOPER_DIR: "/none" });
    assert.equal(fs.readFileSync(path.join(dir, "seen"), "utf8"), "/none\n/none\n/none\n");
    assert.deepEqual([plain.env.MINE, plain.env.DEVELOPER_DIR, own.env.DEVELOPER_DIR, broken.env.DEVELOPER_DIR], ["1", process.env.DEVELOPER_DIR, "/own", process.env.DEVELOPER_DIR]);
  } finally { if (SHELL === undefined) delete process.env.SHELL; else process.env.SHELL = SHELL; fs.rmSync(dir, { recursive: true, force: true }); }
  assert.match(fs.readFileSync(path.join(ROOT, "platform", "darwin.js"), "utf8"), /^export const shell = \(\) => loginShell\(noDialog\(\)\);/m);
});

test("listeners names address and port", async () => {
  const server = net.createServer();
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  try {
    const { port } = server.address();
    assert.deepEqual((await here.listeners()).filter((l) => l.port === port).map((l) => l.address), ["127.0.0.1"]);
  } finally { server.close(); }
});

test("the addresses of /proc/net/tcp", { skip: os.endianness() !== "LE" && "written for the byte order of these computers" }, () => {
  assert.deepEqual(["0100007F", "00000000", "00000000000000000000000000000000", "00000000000000000000000001000000", "0000000000000000FFFF00000100007F"].map(addressOf),
    ["127.0.0.1", "0.0.0.0", "::", "::1", "127.0.0.1"]);
});

test("the key file of Linux: made once, read by nobody else, signs what the other side checks", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-machine-key-"));
  const before = process.env.XDG_DATA_HOME;
  process.env.XDG_DATA_HOME = home;
  try {
    const { key } = await platformFor("linux");
    const publicKey = await key.create();
    assert.equal(await key.create(), publicKey);
    assert.equal(fs.statSync(path.join(home, "cbase-machine/key.pem")).mode & 0o777, 0o600);
    const text = crypto.randomUUID();
    assert.equal(signatureFits(publicKey, text, await key.sign(Buffer.from(text))), true);
    await key.remove();
    assert.notEqual(await key.create(), publicKey);
  } finally {
    if (before === undefined) delete process.env.XDG_DATA_HOME; else process.env.XDG_DATA_HOME = before;
    fs.rmSync(home, { recursive: true, force: true });
  }
});
