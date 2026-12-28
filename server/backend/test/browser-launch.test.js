// The start of a streamed browser over the pipe (server/browser-launch.js): who maps its two descriptors, in B and in project containers of
// every age, with stand-ins for Chromium (fake-chromium.mjs) and for Xvfb and openbox. Where it runs: projectbox-network-paths-browser.test.js.
//
//   (1) `pipeCall`: without a display a shell that replaces itself, with one the display script with --cdp-pipe; in a project container the
//       script there is asked. A death signal in front (setpriv) stays in front.
//   (2) Each of the three really carries the protocol: answers come, the display is announced where there is one, the end of the pipe ends
//       everything. The third with the script of TODAY and with one from before --cdp-pipe existed (an older project container).
//   (3) `launchBrowser`: no debugging port, the two switches against leftovers of a page and foreign scripts; an agent's browser has
//       the switches of an automated one, a human's not. What the browser prints before it speaks does not matter; a browser that ends
//       at once fails with its last words, one that cannot be started with the error.
//   (4) One that says nothing is ended and started once more, on a profile nobody holds any more; the second one gets the time that is left. Not if
//       the caller says no, and not where silence is only a slow disk.
//   (6) A browser that is named and not there: none starts, and the error names it. An installed one is not taken in its place.
//   (5) In the registry: the second is the one that counts. The end of the first gives no sign-ins back, however late it is noticed.
//
// Sabotages (each red): the installed ones looked for after a named one (6); no second start, the second before the first is gone, `again` not asked (4); `starting === proc` left out (5); ANY_IMAGE without the grep, always --cdp-pipe (2); PIPE without `3<&0` (2); `--remote-debugging-port=0` added, one of
// the two switches removed, AGENT_SWITCHES for everybody (3); the exit not listened to (3, hangs until its deadline).
// Run:  node --test --test-reporter=tap server/backend/test/browser-launch.test.js
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { CdpGate } from "../electron/server/browser-gate.js";
import { launchBrowser, pipeCall, resolveChromium } from "../electron/server/browser-launch.js";
import { closeUserBrowser, ensureUserBrowser, getBrowser } from "../electron/server/browsers.js";
import { endGroup } from "../electron/server/runtime/process-group.js";
import { FAKE_CHROMIUM_PATH } from "./fake-chromium.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-browser-launch-"));
test.after(() => fs.rmSync(root, { recursive: true, force: true }));
const bin = path.join(root, "bin");
fs.mkdirSync(bin);
const program = (name, text) => { const p = path.join(bin, name); fs.writeFileSync(p, text, { mode: 0o755 }); return p; };
program("Xvfb", "#!/bin/sh\necho 47 >&5\nexec sleep 600\n");
program("openbox", "#!/bin/sh\nexec sleep 600\n");
const today = fs.readFileSync(fileURLToPath(new URL("../cbase-display-run", import.meta.url)), "utf8");
const NOW = program("display-run-now", today);
// The script as it was: it does not know the word and takes it for the program.
const OLD = program("display-run-old", today.split("\n").filter((l) => !l.includes("cdp-pipe")).join("\n"));
assert.doesNotMatch(fs.readFileSync(OLD, "utf8"), /cdp-pipe/);

test("(1) the way to the pipe stands directly in front of the browser", () => {
  const call = { cmd: "setpriv", args: ["--pdeathsig", "KILL", "--", "/c", "--x"], opts: 1 };
  const none = pipeCall(call, "/c");
  assert.deepEqual([none.cmd, ...none.args.slice(0, 5)], ["setpriv", "--pdeathsig", "KILL", "--", "sh", "-c"]);
  assert.deepEqual(none.args.slice(-3), ["sh", "/c", "--x"]);
  assert.equal(none.opts, 1);
  assert.deepEqual(pipeCall({ cmd: "/c", args: ["--x"] }, "/c", { runner: "/r" }), { cmd: "/r", args: ["--cdp-pipe", "/c", "--x"] });
  const inst = pipeCall({ cmd: "/c", args: ["--x"] }, "/c", { runner: "/r", instance: {} });
  assert.deepEqual([inst.cmd, inst.args[0], ...inst.args.slice(2)], ["sh", "-c", "/r", "/c", "--x"]);
});

for (const [what, options, display] of [
  ["without a display", {}, false],
  ["with a display", { runner: NOW }, true],
  ["in a project container of today", { runner: NOW, instance: {} }, true],
  ["in a project container from before --cdp-pipe", { runner: OLD, instance: {} }, true],
]) {
  test(`(2) the protocol runs ${what}`, async () => {
    const profile = path.join(root, "profile");
    const run = pipeCall({ cmd: FAKE_CHROMIUM_PATH, args: ["--remote-debugging-pipe", `--user-data-dir=${profile}`] }, FAKE_CHROMIUM_PATH, options);
    const p = spawn(run.cmd, run.args, { stdio: ["pipe", "pipe", "pipe"], env: { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}` } });
    let said = "";
    p.stderr.on("data", (d) => { said += d; });
    const exit = new Promise((r) => p.once("exit", r));
    const gate = new CdpGate({ input: p.stdin, output: p.stdout });
    p.once("exit", () => gate.end("exit"));
    assert.equal((await gate.send("Browser.getVersion")).userAgent, profile, said);
    assert.equal(/^cbase-display :47$/m.test(said), display);
    assert.equal(gate.stray, 0);
    gate.end("enough"); // B lets go: the browser sees the end of its pipe
    assert.equal(await exit, 0, said);
  });
}

async function withChromium(file, fn) {
  const prior = process.env.CBASE_CHROMIUM;
  process.env.CBASE_CHROMIUM = file;
  try { return await fn(); } finally { if (prior === undefined) delete process.env.CBASE_CHROMIUM; else process.env.CBASE_CHROMIUM = prior; }
}
const window = { w: 800, h: 600 };

test("(3) launchBrowser: no port, the switches, an agent's more", () => withChromium(FAKE_CHROMIUM_PATH, async () => {
  const argv = async (agent) => {
    const { proc, gate } = await launchBrowser({ profileDir: path.join(root, `p-${agent}`), window, agent });
    const exit = new Promise((r) => proc.once("exit", r));
    gate.end("enough");
    await exit;
    return proc.spawnargs;
  };
  const human = await argv(false), agent = await argv(true);
  for (const a of [human, agent]) {
    assert.ok(a.includes("--remote-debugging-pipe") && !a.some((x) => x.startsWith("--remote-debugging-port")));
    for (const flag of ["--disable-back-forward-cache", "--disable-extensions", "--disable-component-extensions-with-background-pages", "--disable-field-trial-config"]) assert.equal(a.filter((x) => x === flag).length, 1, flag);
  }
  assert.ok(human.includes("--window-size=800,600"));
  for (const flag of ["--disable-popup-blocking", "--disable-prompt-on-repost", "--disable-renderer-backgrounding"]) assert.deepEqual([human.includes(flag), agent.includes(flag)], [false, true], flag);
  assert.ok(!human.some((x) => x.startsWith("--disable-blink-features")), "a human's browser says what it is");
}));

test("(3) a browser that does not start says why", async () => {
  const dying = program("dying", "#!/bin/sh\necho 'missing library x' >&2\nexit 21\n");
  await withChromium(dying, () => assert.rejects(launchBrowser({ profileDir: path.join(root, "d"), window }), /Chromium ended \(code 21\): missing library x/));
});

// The first start says nothing and lives on; every later one is the stand-in. Each writes down whether the first one is still there.
const halting = (name, before = "") => {
  const first = path.join(root, `${name}-first`), later = path.join(root, `${name}-later`);
  const file = program(name, `#!/bin/bash
if [ ! -e "${first}" ]; then echo $$ > "${first}.new"; mv "${first}.new" "${first}"; ${before}trap "" TERM; while :; do sleep 600; done; fi
if kill -0 "$(cat "${first}")" 2>/dev/null; then echo there >> "${later}"; else echo gone >> "${later}"; fi
exec "${process.execPath}" "${FAKE_CHROMIUM_PATH}" "$@"
`);
  return { file, first, starts: () => (fs.existsSync(later) ? fs.readFileSync(later, "utf8").trim().split("\n") : []) };
};
async function silentAfter(ms, fn) {
  const awake = setInterval(() => {}, 60_000); // the waits for a process that ends hold nobody awake, and here is no server that does
  const prior = process.env.CBASE_BROWSER_SILENT_MS;
  process.env.CBASE_BROWSER_SILENT_MS = String(ms);
  try { return await fn(); } finally { clearInterval(awake); if (prior === undefined) delete process.env.CBASE_BROWSER_SILENT_MS; else process.env.CBASE_BROWSER_SILENT_MS = prior; }
}
// A shell that has not written its number yet when it is ended would leave the second start to be the silent one: enough time for one.
const SILENT = 3_000;

test("(4) a browser that says nothing is ended and started once more", (t) => silentAfter(SILENT, async () => {
  const h = halting("halting"), pids = [], all = [], started = (p) => { pids.push(p.pid); all.push(p); };
  t.after(() => Promise.all(all.map((p) => endGroup(p, { graceMs: 0 })))); // red, too, this file ends
  await withChromium(h.file, async () => {
    const { proc, gate } = await launchBrowser({ profileDir: path.join(root, "h"), window, onProcess: started });
    const exit = new Promise((r) => proc.once("exit", r));
    assert.deepEqual([h.starts(), pids.length, pids[1]], [["gone"], 2, proc.pid], "the second begins after the first");
    gate.end("enough");
    await exit;
    const no = halting("halting-no");
    process.env.CBASE_CHROMIUM = no.file;
    await assert.rejects(launchBrowser({ profileDir: path.join(root, "h2"), window, again: () => false, onProcess: started }), /said nothing/);
    assert.deepEqual(no.starts(), []);
    assert.throws(() => process.kill(Number(fs.readFileSync(no.first, "utf8")), 0), { code: "ESRCH" });
  });
}));

test("(4) where silence is a slow disk nobody is ended for it", () => silentAfter(0, () => withChromium(FAKE_CHROMIUM_PATH, async () => {
  const go = path.join(root, "go"), pids = [];
  process.env.FAKE_CHROMIUM_WAIT = go;
  try {
    const opening = launchBrowser({ profileDir: path.join(root, "slow"), window, onProcess: (p) => pids.push(p.pid) });
    fs.writeFileSync(go, "");
    const { proc, gate } = await opening, exit = new Promise((r) => proc.once("exit", r));
    assert.deepEqual(pids, [proc.pid]);
    gate.end("enough");
    await exit;
  } finally { delete process.env.FAKE_CHROMIUM_WAIT; }
})));

test("(5) the end of the silent one gives no sign-ins back", (t) => silentAfter(SILENT, async () => {
  t.after(() => closeUserBrowser("ws:silent"));
  const profileDir = path.join(root, "registry"), lock = path.join(profileDir, "SingletonLock");
  // The first leaves a lock of somebody who lives (this process): its end is waited for beyond the start of the second.
  const h = halting("halting-lock", `mkdir -p "${profileDir}"; ln -s "${os.hostname()}-${process.pid}" "${lock}"; `);
  const calls = [], logins = { projectId: null, due: new Set(), prepare: async () => {}, start: async () => { calls.push("start"); }, read: async () => {}, end: async () => { calls.push("end"); }, over: async () => { calls.push("over"); } };
  await withChromium(h.file, async () => {
    const b = await ensureUserBrowser({ scopeKey: "ws:silent", profileDir, label: "x", workspaceId: "silent", logins });
    const s = getBrowser(b.id);
    assert.deepEqual([h.starts(), calls], [["gone"], ["start"]]);
    // Now the first one's end is noticed: its next look at the lock finds none, and what follows from that has happened a turn later.
    const looked = new Promise((r) => {
      const real = fs.readlinkSync;
      t.mock.method(fs, "readlinkSync", (p, ...a) => { try { return real(p, ...a); } catch (e) { if (p === lock) r(); throw e; } });
    });
    fs.rmSync(lock);
    await looked;
    await new Promise((r) => { setImmediate(r); });
    assert.deepEqual([calls, s.closed ?? false], [["start"], false], "the second one runs");
    await closeUserBrowser("ws:silent");
    assert.equal(calls.filter((c) => c === "over").length, 1, "its own end does");
  });
}));

test("(6) a named browser that is not there is no reason to take another one", async (t) => {
  const prior = process.env.CBASE_CHROMIUM, exists = fs.existsSync, none = path.join(bin, "no-such-browser");
  t.after(() => { if (prior === undefined) delete process.env.CBASE_CHROMIUM; else process.env.CBASE_CHROMIUM = prior; });
  t.mock.method(fs, "existsSync", (p) => p !== none && (/chrom/i.test(p) || exists(p))); // whatever may be installed is
  process.env.CBASE_CHROMIUM = none;
  assert.equal(resolveChromium(), null);
  const profileDir = path.join(root, "profile-6");
  await assert.rejects(launchBrowser({ profileDir, window: { width: 800, height: 600 } }), (e) => e.message.includes(none));
  delete process.env.CBASE_CHROMIUM;
  assert.ok(resolveChromium(), "without a name one that is installed");
});
