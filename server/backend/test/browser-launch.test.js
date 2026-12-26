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
//
// Sabotages (each red): ANY_IMAGE without the grep, always --cdp-pipe (2); PIPE without `3<&0` (2); `--remote-debugging-port=0` added, one of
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
import { launchBrowser, pipeCall } from "../electron/server/browser-launch.js";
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
