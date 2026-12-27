// The Secure Enclave helper of the vault: how the app calls it (client/vault/helper.js, against small scripts in its place), and the real one
// (client/native/vault-key.swift), compiled and asked for everything that needs no finger. The Touch ID prompt itself cannot be tested:
// client/README.md lists what to try by hand.
//
// The promises and what breaks them (each seen red):
//  · nothing about a key or a text stands in the arguments of a process. Sabotage: the input as an argument in helper.js ⇒ red.
//  · `stop` ends an open prompt and only that; a helper that dies over a key file means the key is gone, any other death "unavailable".
//    Sabotage: `prompts.add` out ⇒ red.
//  · what was copied leaves the clipboard after a minute, by its change count, and at the end of the app. For so long the page of the server gets
//    no look at it (`holds`). Sabotages: the timer out; `last !== null`, `busy > 0` or `stuck` out of holds ⇒ red.
//  · the key asks for a finger enrolled now and has no weaker way in; without a person `agree` gives nothing. Sabotages:
//    `.biometryCurrentSet` → `.userPresence` ⇒ red.
//  · the key of another browser: three browsers and no other entry of the keychain, the question to the person each time and before the keychain is touched, in
//    words of its own; only the derived key goes back. Sabotages: `confirmed(` out, or behind SecItemCopyMatching; the entry named by the caller; "browser-key" out
//    of PROMPTS in helper.js; another number of rounds in `derived` ⇒ red.
//
// Run:  node --test client/test/vault-helper.test.mjs
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { BROWSERS } from "../import/browsers.js";
import { COPY_MS, vaultClipboard, vaultHelper } from "../vault/helper.js";

const CLIENT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

/** A script in the helper's place; `body` sees `given` (its stdin as JSON) and `argv`. */
function standIn(t, body) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-vault-helper-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "cbase Vault");
  fs.writeFileSync(file, `#!${process.execPath}\nconst fs = require("node:fs"), argv = process.argv.slice(2), given = JSON.parse(fs.readFileSync(0, "utf8") || "{}"), out = (o) => process.stdout.write(JSON.stringify(o));\n${body}\n`, { mode: 0o755 });
  return { file, dir };
}

test("the call: one word as argument, everything else on stdin; the answer as it is", async (t) => {
  const { file } = standIn(t, 'out({ argv, given, secureEnclave: true, biometry: "locked", secret: "s" });');
  const helper = vaultHelper(file);
  const r = await helper.agree({ blob: "placeholder-blob", publicKey: "p", reason: "open your vault", interaction: true });
  assert.deepEqual([r.argv, r.given], [["agree"], { blob: "placeholder-blob", publicKey: "p", reason: "open your vault" }]);
  assert.deepEqual((await helper.copy("placeholder-text")).argv, ["copy"]);
  const key = await helper.browserKey({ browser: "chrome", lang: "de", reason: "placeholder" });
  assert.deepEqual([key.argv, key.given], [["browser-key"], { browser: "chrome", lang: "de" }]);
  assert.equal(await helper.state(), "locked");
  assert.equal(await vaultHelper(standIn(t, 'out({ secureEnclave: false, biometry: "ready" });').file).state(), "none", "without the chip there is nothing to switch on");
});

test("no helper, a broken one, one that dies: an answer each time, and never a way in", async (t) => {
  for (const file of [null, path.join(os.tmpdir(), "cbase-no-such-helper")]) {
    assert.equal(await vaultHelper(file).state(), "none");
    assert.deepEqual(await vaultHelper(file).agree({}), { error: "unavailable" });
  }
  const dies = vaultHelper(standIn(t, 'process.kill(process.pid, "SIGTRAP");').file);
  assert.deepEqual([await dies.agree({ blob: "x" }), await dies.create(), await dies.state()], [{ error: "gone" }, { error: "unavailable" }, "none"]);
  assert.deepEqual(await vaultHelper(standIn(t, 'out({ error: "interaction" }); process.exitCode = 1;').file).agree({}), { error: "interaction" });
});

test("stop: takes the open prompt away and leaves the clipboard alone", async (t) => {
  // Both wait at a pipe until the test lets them go on; a prompt that was not stopped then ends with a secret instead of never.
  const { file, dir } = standIn(t, 'fs.writeFileSync(`${__dirname}/${argv[0]}`, ""); fs.readSync(fs.openSync(`${__dirname}/go-${argv[0]}`, "r"), Buffer.alloc(1)); out(argv[0] === "copy" ? { change: 1 } : { secret: "placeholder-late" });');
  for (const pipe of ["go-agree", "go-browser-key", "go-copy"]) assert.equal(spawnSync("mkfifo", [path.join(dir, pipe)]).status, 0);
  // Open for reading and writing: this side waits for nobody. At the end both may go on, or a failed test would never end.
  const [agree, browserKey, copy] = ["go-agree", "go-browser-key", "go-copy"].map((pipe) => fs.openSync(path.join(dir, pipe), "r+"));
  t.after(() => { for (const fd of [agree, browserKey, copy]) fs.writeSync(fd, "x"); });
  const helper = vaultHelper(file), prompts = [helper.agree({ blob: "x" }), helper.browserKey({ browser: "chrome" })];
  for (const started of ["agree", "browser-key"]) while (!fs.existsSync(path.join(dir, started))) await new Promise((r) => setImmediate(r));
  const copied = helper.copy("placeholder");
  while (!fs.existsSync(path.join(dir, "copy"))) await new Promise((r) => setImmediate(r));
  helper.stop();
  for (const fd of [agree, browserKey]) fs.writeSync(fd, "x");
  assert.deepEqual(await Promise.all(prompts), [{ error: "cancelled" }, { error: "cancelled" }]);
  fs.writeSync(copy, "x");
  assert.deepEqual(await copied, { change: 1 });
});

test("the clipboard: cleared after a minute by its change count, once per copy, and at the end of the app", async () => {
  const cleared = [], timers = [];
  let change = 0;
  const helper = { copy: async (text) => (text === "fails" ? { error: "unavailable" } : { change: ++change }), clear: (c) => cleared.push(c), clearNow: (c) => cleared.push(`now ${c}`) };
  const board = vaultClipboard(helper, { later: (fn, ms) => { const x = { fn, ms, off: false }; timers.push(x); return x; }, stop: (x) => { if (x) x.off = true; } });
  assert.equal(await board.copy("a"), true);
  assert.equal(await board.copy("b"), true);
  assert.deepEqual(timers.map((x) => [x.ms, x.off]), [[COPY_MS, true], [COPY_MS, false]]);
  timers[1].fn();
  assert.deepEqual(cleared, [2]);
  board.quit();
  assert.deepEqual(cleared, [2], "there was nothing left to clear");
  assert.equal(await board.copy("fails"), false);
  await board.copy("c");
  board.quit();
  assert.deepEqual([cleared, timers.at(-1).off], [[2, "now 3"], true]);
});

test("whether something of the vault may stand on the clipboard: from the copy to its clearing, and on when that did not work", async () => {
  let answer = null, timer = null;
  const waits = () => new Promise((r) => { answer = r; });
  const board = vaultClipboard({ copy: waits, clear: waits, clearNow() {} }, { later: (fn) => { timer = fn; return {}; }, stop() {} });
  assert.equal(board.holds(), false);
  const round = async (cleared) => {
    const copied = board.copy("placeholder");
    assert.equal(board.holds(), true, "while it is being copied");
    answer({ change: 1 });
    await copied;
    assert.equal(board.holds(), true, "during the minute");
    const over = timer();
    assert.equal(board.holds(), true, "while it is being cleared");
    answer(cleared);
    await over;
  };
  await round({});
  assert.equal(board.holds(), false);
  await round({ error: "unavailable" });
  assert.equal(board.holds(), true, "nobody took it away");
  await round({});
  assert.equal(board.holds(), false);
});

/** The source without comments: what belongs to the vault, and what reads the key of another browser, for which the password of the Mac is enough. */
function parts() {
  const source = fs.readFileSync(path.join(CLIENT, "native", "vault-key.swift"), "utf8").replace(/\/\/.*$/gm, ""), out = [];
  const rest = [["let browserKeys = [", "switch CommandLine.arguments"], ['case "browser-key":', 'case "copy":']].reduce((s, [from, to]) => {
    const [a, b] = [s.indexOf(from), s.indexOf(to, s.indexOf(from))];
    assert.ok(a > 0 && b > a, from);
    out.push(s.slice(a, b));
    return s.slice(0, a) + s.slice(b);
  }, source);
  return [rest, out.join("\n")];
}
test("the key of another browser in the source: three entries, asked each time, in words of its own, before the keychain", () => {
  const [vault, other] = parts();
  assert.doesNotMatch(vault, /SecItem|kSecAttrService/, "the keychain is read somewhere else, too");
  const entries = [...other.matchAll(/^ {4}"(\w+)": \(name: "([^"]+)", service: "([^"]+)", account: "([^"]+)"\),$/gm)].map((m) => m.slice(1));
  assert.deepEqual(entries, [["chrome", "Chrome", "Chrome Safe Storage", "Chrome"], ["edge", "Edge", "Microsoft Edge Safe Storage", "Microsoft Edge"], ["brave", "Brave", "Brave Safe Storage", "Brave"]]);
  assert.deepEqual(entries.map(([id, name]) => [id, name]), Object.entries(BROWSERS).map(([id, b]) => [id, b.name]), "import/browsers.js offers others");
  const run = other.slice(other.indexOf('case "browser-key":'));
  assert.ok(run.indexOf("confirmed(browser.name") > 0 && run.indexOf("confirmed(browser.name") < run.indexOf("SecItemCopyMatching("), "the keychain is touched before the person was asked");
  assert.match(run, /kSecAttrService: browser\.service, kSecAttrAccount: browser\.account/);
  assert.equal((other.match(/given\[/g) ?? []).length, 3, "the caller has a say in something else than the browser, the language and whether anybody is there");
  assert.match(other, /context\.evaluatePolicy\(\.deviceOwnerAuthentication, localizedReason: reason\)/);
  assert.match(other, /let reason = german \? "[^"]*\\\(name\)[^"]*" : "[^"]*\\\(name\)[^"]*"/);
  assert.match(other, /touchIDAuthenticationAllowableReuseDuration = 0/);
  assert.match(run, /password\.resetBytes\(in: 0 \.\.< password\.count\)\s+finish\(\["key": text\(key\)\]\)/, "what goes back is not the derived key alone");
  assert.doesNotMatch(other, /localizedDescription|NSLog|print\(/, "a text of the system could reach a log");
});

test("the key in the source: this Mac, a passcode, the fingers of today — and no other way in", () => {
  const [source, other] = parts();
  assert.match(other, /deviceOwnerAuthentication/, "the part of the other browsers was not found");
  assert.match(source, /SecAccessControlCreateWithFlags\(nil, kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly, \[\.privateKeyUsage, \.biometryCurrentSet\], nil\)/);
  assert.doesNotMatch(source, /userPresence|devicePasscode|biometryAny|\.watch|\.companion|deviceOwnerAuthentication\)/);
  assert.match(source, /touchIDAuthenticationAllowableReuseDuration = 0/);
  assert.doesNotMatch(source, /localizedDescription|NSLog|print\(/, "a text of the system could reach a log");
});

test("the real helper: compiled, answers, and gives no secret without a person", { skip: process.platform !== "darwin" && "macOS only" }, (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-vault-native-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const built = spawnSync(process.execPath, [path.join(CLIENT, "tools", "build-helper.mjs"), dir], { encoding: "utf8" });
  assert.equal(built.status, 0, built.stderr);
  const ask = (command, given) => { const r = spawnSync(path.join(dir, "cbase Vault"), [command], { input: given === undefined ? "" : JSON.stringify(given), encoding: "utf8" }); return { ...r, json: r.stdout ? JSON.parse(r.stdout) : null }; };
  const probe = ask("probe");
  assert.equal(probe.status, 0);
  assert.equal(typeof probe.json.secureEnclave, "boolean");
  assert.ok(["ready", "locked", "unset", "none"].includes(probe.json.biometry));
  const peer = crypto.createECDH("prime256v1").generateKeys("base64url");
  for (const [command, given] of [["nonsense", {}], ["agree", undefined], ["agree", { blob: "", publicKey: peer }], ["agree", { blob: "AAAA", publicKey: "AAAA" }], ["copy", {}], ["browser-key", {}], ["browser-key", { browser: "safari" }], ["browser-key", { browser: "Chrome Safe Storage" }]]) {
    const r = ask(command, given);
    assert.deepEqual([r.status, r.json], [1, { error: "input" }], command);
  }
  // Without a person there is no key either. The question comes before the keychain, so no entry of this Mac is touched.
  const key = ask("browser-key", { browser: "chrome", interaction: false });
  assert.equal(key.status, 1);
  assert.ok(["interaction", "unavailable"].includes(key.json.error), JSON.stringify(key.json));
  // The derivation by itself, compiled apart from the keychain: the key Chromium on a Mac would make.
  const derive = /^func derived\([\s\S]*?\n}\n/m.exec(fs.readFileSync(path.join(CLIENT, "native", "vault-key.swift"), "utf8"))?.[0];
  assert.ok(derive, "the derivation was not found");
  fs.writeFileSync(path.join(dir, "derive.swift"), `import CommonCrypto\nimport Foundation\nfunc refuse(_ error: String) -> Never { exit(1) }\n${derive}\nFileHandle.standardOutput.write(derived(FileHandle.standardInput.readDataToEndOfFile()))\n`);
  const compiled = spawnSync("xcrun", ["swiftc", path.join(dir, "derive.swift"), "-o", path.join(dir, "derive")], { encoding: "utf8" });
  assert.equal(compiled.status, 0, compiled.stderr);
  assert.deepEqual(spawnSync(path.join(dir, "derive"), { input: "placeholder" }).stdout, crypto.pbkdf2Sync("placeholder", "saltysalt", 1003, 16, "sha1"));
  // A key can be made only where a finger is enrolled and the screen is unlocked. Where it can, using it without a person must fail.
  const made = ask("create");
  if (made.status !== 0) { assert.deepEqual(made.json, { error: "unavailable" }); t.diagnostic("no key could be made here (no finger enrolled, or the screen is locked): the refusal without a person was not tried"); return; }
  const r = ask("agree", { blob: made.json.blob, publicKey: peer, reason: "nobody sees this", interaction: false });
  assert.deepEqual([r.status, r.json], [1, { error: "interaction" }]);
});
