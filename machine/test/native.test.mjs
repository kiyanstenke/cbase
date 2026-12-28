// The starter for macOS as far as it can be tried without a signature: it compiles, its decisions are right, the helper sees what detached,
// and the dummy of the other tests knows the same calls. The starter itself is never started here: it would ask the system.
//
// SABOTAGE (each seen red): a variable without a value in Native.swift → "the starter compiles"; four ends instead of three, the minute not asked, the
// bad version not named → "the way back"; the pid as the scope → "the helper"; a verb missing in the dummy → "the calls"; `&` not escaped → "what
// the system reads"; `collected` or the question after `ending` left out → "asked to end"; `wasUp` always false → "a service that came as far"; `and notarized` out of one of the two rules, or `or` in its place → "a package is asked the same".
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";
import { fileURLToPath } from "node:url";
import { plist } from "../platform/darwin/launch-agent.js";
import { badVersions, switchTo } from "../update.js";

const NATIVE = fileURLToPath(new URL("../native/darwin/", import.meta.url));
const DIR = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cbase-machine-native-")));
after(() => fs.rmSync(DIR, { recursive: true, force: true }));
const swift = (...args) => execFileSync("xcrun", ["swiftc", ...args, "-module-cache-path", path.join(DIR, "modules")], { stdio: ["ignore", "pipe", "pipe"] });
const sources = (folder) => fs.readdirSync(path.join(NATIVE, folder)).filter((n) => n.endsWith(".swift")).map((n) => path.join(NATIVE, folder, n));
const MAC = { skip: process.platform !== "darwin" && "macOS only" };
const run = (file, ...args) => execFileSync(file, args, { encoding: "utf8" }).trim();

test("the starter compiles, without a warning", MAC, () => {
  const { stderr = "" } = (() => { try { return { stderr: String(swift("-warnings-as-errors", ...sources("starter"), "-o", path.join(DIR, "never-started"))) }; } catch (e) { return e; } })();
  assert.equal(String(stderr), "");
});

test("the way back: three ends within a minute, then the version before, once, and the bad one is remembered", MAC, () => {
  const check = path.join(DIR, "check");
  swift(path.join(NATIVE, "starter/Supervisor.swift"), ...sources("check"), "-o", check);
  assert.equal(run(check, "deaths", "0", "30", "59"), "again again back");
  assert.equal(run(check, "deaths", "0", "30", "60", "95"), "again again again again");
  const service = path.join(DIR, "service");
  for (const v of ["1.0.0", "1.1.0"]) { fs.mkdirSync(path.join(service, "versions", v), { recursive: true }); switchTo(service, v); }
  assert.equal(run(check, "back", service), "1.0.0");
  assert.equal(fs.readlinkSync(path.join(service, "current")), "versions/1.0.0");
  assert.deepEqual(badVersions(service), ["1.1.0"], "the service reads what the starter wrote");
  assert.equal(run(check, "back", service), "none", "not a second step back");
  assert.deepEqual(badVersions(service), ["1.1.0"]);
  fs.rmSync(path.join(service, "current"));
  assert.equal(run(check, "back", service), "none");
});

test("a service that came as far as its server is no proof against its version, however it ends", MAC, () => {
  const check = path.join(DIR, "check");
  const service = path.join(DIR, "came");
  fs.mkdirSync(service);
  assert.equal(run(check, "up", service, "77", "0"), "not up not up");
  fs.writeFileSync(path.join(service, "up"), "77");
  assert.equal(run(check, "up", service, "77", "78", "7"), "up not up not up");
});

// The loop for real, with a stand-in for the service and without anything that asks the system (check/loop/). HOME does not lead a native program to its
// home, CFFIXED_USER_HOME does.
test("asked to end while nothing runs below it, the starter ends at once and starts nothing more", MAC, async () => {
  const macos = path.join(DIR, "loop", "Contents", "MacOS");
  const home = path.join(DIR, "loop-home");
  const service = path.join(home, "Library/Application Support/cbase Machine");
  for (const d of [macos, service]) fs.mkdirSync(d, { recursive: true });
  swift("-warnings-as-errors", ...["main", "Supervisor"].map((n) => path.join(NATIVE, "starter", `${n}.swift`)), path.join(NATIVE, "check/loop/Native.swift"), "-o", path.join(macos, "cbase-machine"));
  const begun = path.join(DIR, "begun.txt");
  /** Starts the starter over a service of this shell script. → { ended: its code, times: how often the service began } */
  const loop = async (script, ready) => {
    fs.writeFileSync(path.join(macos, "node"), `#!/bin/sh\necho x >> "${begun}"\n${script}\n`, { mode: 0o755 });
    fs.rmSync(begun, { force: true });
    const child = spawn(path.join(macos, "cbase-machine"), ["run"], { env: { PATH: process.env.PATH, HOME: home, CFFIXED_USER_HOME: home }, stdio: ["ignore", "ignore", "inherit"] });
    const ended = new Promise((r) => { child.once("exit", (code, signal) => r(code ?? signal)); });
    const times = () => { try { return fs.readFileSync(begun, "utf8").trim().split("\n").length; } catch { return 0; } };
    try {
      while (!ready(times, child)) await new Promise((r) => { setImmediate(r); });
      child.kill("SIGTERM");
      return { ended: await ended, times: times() };
    } finally { child.kill("SIGKILL"); }
  };
  const gone = (child) => !run("/bin/ps", "-axo", "ppid=,stat=").split("\n").some((l) => { const [ppid, stat] = l.trim().split(/\s+/); return Number(ppid) === child.pid && !stat.startsWith("Z"); });
  assert.deepEqual(await loop("exit 4", (times, child) => times() === 1 && gone(child)), { ended: 0, times: 1 }, "connected to nobody: it waits a minute, but not for its own end");
  const marker = path.join(DIR, "asked.txt");
  // Node as the real one: the starter ignores the signal itself, a program below it inherits that, and Node takes it back.
  const js = path.join(DIR, "stand-in.cjs");
  fs.writeFileSync(js, `const fs = require("node:fs"); process.on("SIGTERM", () => { fs.writeFileSync(${JSON.stringify(marker)}, "end"); process.exit(0); }); fs.writeFileSync(${JSON.stringify(marker)}, "up"); process.stdin.resume(); setInterval(() => {}, 1e6);`);
  assert.deepEqual(await loop(`exec "${process.execPath}" "${js}"`, () => fs.existsSync(marker) && fs.readFileSync(marker, "utf8") === "up"), { ended: 0, times: 1 });
  assert.equal(fs.readFileSync(marker, "utf8"), "end", "a service that runs is asked, and waited for");
});

test("the helper names the scope of a process that detached twice, and it is the one of its origin", MAC, async () => {
  const helper = path.join(DIR, "cbase-processes");
  swift(...sources("processes"), "-o", helper);
  // It lives as long as its fourth channel stands, so it ends with this test in any case.
  const inner = "process.stdout.write(String(process.pid)); new (require('node:net').Socket)({ fd: 3 }).resume().on('close', () => process.exit())";
  const outer = `require("node:child_process").spawn(process.execPath, ["-e", ${JSON.stringify(inner)}], { detached: true, stdio: ["ignore", "inherit", "inherit", 3], env: {} }).unref(); process.exit()`;
  const child = spawn(process.execPath, ["-e", outer], { stdio: ["ignore", "pipe", "inherit", "pipe"] });
  const pid = Number(await new Promise((r) => { child.stdout.once("data", r); }));
  try {
    const scopes = new Map(run(helper).split("\n").map((l) => l.split(" ")).map(([p, s]) => [Number(p), s]));
    assert.match(scopes.get(pid), /^\d+@[0-9A-F-]{36}$/);
    assert.equal(scopes.get(pid), scopes.get(process.pid));
    assert.ok(new Set(scopes.values()).size > 1, "not one for everything");
  } finally { child.stdio[3].destroy(); }
});

test("a package is asked the same by the starter and by the desktop app: name, team and Apple's check", MAC, () => {
  const read = (f) => fs.readFileSync(fileURLToPath(new URL(f, import.meta.url)), "utf8");
  const swiftRule = /let text = "((?:[^"\\]|\\.)*)"\n/.exec(read("../native/darwin/starter/Native.swift"))[1].replaceAll('\\(bundleId)', /let bundleId = "([^"]+)"/.exec(["main", "Native"].map((n) => read(`../native/darwin/starter/${n}.swift`)).join("\n"))[1]).replaceAll("\\(team)", "ABCDE12345").replaceAll('\\"', '"');
  const js = read("../platform/darwin/signature.js"), own = /const rule = `=(.*)`;/.exec(js)[1].replace("${PACKAGE_ID}", /const PACKAGE_ID = "([^"]+)"/.exec(js)[1]).replace("${team}", "ABCDE12345");
  assert.equal(swiftRule, own);
  // The system reads it, and reads it as meant.
  assert.equal(run("/usr/bin/csreq", "-r", `=${own}`, "-t").trim(), 'identifier "dev.cbase.machine" and anchor apple generic and certificate leaf[subject.OU] = ABCDE12345 and notarized');
});

test("the calls of the starter, of the bridge and of the dummy are the same", () => {
  const read = (f) => fs.readFileSync(fileURLToPath(new URL(f, import.meta.url)), "utf8");
  const inStarter = [...read("../native/darwin/starter/Native.swift").matchAll(/^ {8}case "([a-z-]+)":/gm)].map((m) => m[1]).sort();
  const asked = [...new Set(["../platform/darwin.js", "../platform/darwin/launch-agent.js"].flatMap((f) => [...read(f).matchAll(/native\("([a-z-]+)"/g)].map((m) => m[1])))].sort();
  const dummy = [...read("fake-starter.mjs").matchAll(/^ {2}"?([a-z-]+)"?(?::|\()/gm)].map((m) => m[1]).sort();
  assert.ok(inStarter.length > 7);
  assert.deepEqual(asked, inStarter);
  assert.deepEqual(dummy, inStarter);
});

test("what the system reads is well formed, and names the program behind `current` with every character of its path", MAC, () => {
  const file = path.join(DIR, "agent.plist");
  const program = "/Users/x/Library/A & B <c>/current/cbase-machine";
  fs.writeFileSync(file, plist({ program, logs: "/x/logs" }));
  const read = JSON.parse(run("/usr/bin/plutil", "-convert", "json", "-o", "-", file));
  assert.deepEqual([read.ProgramArguments, read.KeepAlive, read.RunAtLoad, read.ProcessType], [[program, "run"], true, true, "Interactive"]);
  for (const n of ["Info.plist", "node.entitlements"]) run("/usr/bin/plutil", "-lint", path.join(NATIVE, n));
});
