// Text typed or pasted into a streamed browser that is no X key line (browser-text.js insertAtFocus, browser-display.js createInput):
// everything beyond printable ASCII, and pastes.
//
// Checked: (a) the input channel — one order for all input, over all viewers, a text for Chrome's own interface goes to `xdotool type`
// over stdin and never as an argument, a leaving viewer loses nothing; `xdotool` is a stand-in that reports what it was called with (the
// real one is only in the image; with a display browser-display.test.js (f) goes through it). (b) The verdicts against a scripted CDP.
// (c) Against REAL Chromium: the text arrives complete in a textarea, a password field, an editable element, an iframe and an iframe of
// another website, in the tab the keyboard goes to — while every tab claims the focus —, a paste is a paste for the page and arrives
// once, the page sees nothing of the probe, a busy page gets its text, one that hangs is waited for once, and nothing stays open.
// (d) The lock of the browser (browsers.js lockBrowser) in the middle of a text: once it has the browser, nothing of the text, of what waits
// behind it or of its keys arrives any more, and neither does it after the unlock, in the field that has the focus then.
//
// (e) Nor what xdotool has pressed already and still waits in the X server or in Chrome: the lock is handed over only when a page has heard that nothing is
// left, also when the focus is in Chrome's own interface; an old probe does not count; if nobody hears one there is no lock, and the next one asks again.
//
// Counter-tests, (a): `text` back as an argument of `xdotool type` ⇒ "in a process argument" red; without `busy = true` ⇒ hangs at "the
// second probe"; without `moved()` in drain ⇒ hangs at "asked again", in moved() itself ⇒ the same; `before === moves` struck ⇒ "moved
// meanwhile" hangs; outsideMs ignored ⇒ "believed for a while" red; rest() ending the channel at once ⇒ "the button is released" red;
// rest() that does not wait for that end ⇒ "the next viewer" red; without `await channelDone()` in deliver ⇒ "overtook" red; no UTF8 in the
// env, or control characters typed as they are ⇒ red; line breaks flattened for a page, too ⇒ "keys" red; without onCut ⇒ "tell" red.
// abort() without `if (aborted) return` in deliver, without the mark in `write`, without emptying the queue, not waiting for the xdotool
// or for the step in `hand` ⇒ "abort" red, without the kill ⇒ it hangs there; without the cap ⇒ hangs at the step that never ends, the cap
// answering true ⇒ red; without `afterQuiet` ⇒ "abort in a project container" red.
// (b): `?? "page"` → `?? "unknown"` ⇒ "never a second time" red; a failing frame without its own catch ⇒ "vanished" red; `check` without
// `inTime` ⇒ "listened too late" red, without the answers of the frames ⇒ "navigated" red, without the targets of now ⇒ "a new tab" red,
// without `await settled()` ⇒ "still on its way" red; "again" answered as "unknown" ⇒ red; the farewell without `cbaseTurn` ⇒ "late
// farewell" red; without `hung` ⇒ "waited for once" red; end() not waiting for the answers ⇒ "the session went before the answers" red.
// One of the two steps not through `hand` ⇒ "no longer the caller's" red; without `over` ⇒ "another try" red.
// (c): the first tab instead of the one that heard the probe ⇒ red; the probe not kept from the page ⇒ "the page saw" red; frames of the
// first level only ⇒ "nested iframe" red; no "iframe" in WITH_FIELDS ⇒ "another website" red; every session ended whether `ready` or not ⇒
// hangs at "takes a text again"; no paste event ⇒ "an editor" and "a terminal" red; Input.insertText after it ⇒ "a terminal" red
// ("twice"); without the look whether anything takes text ⇒ "canvas" red; without `caret()`, or `contains` alone in it ⇒ "the focus has
// left" red, without the comparison with `el` ⇒ "textarea" red; busyMs = probeMs ⇒ "busy" red; `forget` struck in the gate ⇒ hangs at "a
// session that ends"; wireTargets without one of its `moved()` ⇒ hangs at "a tab that came"/"a page that loaded"/"a tab that went"; a new
// input per viewer (browsers.js stopCapture) ⇒ "two viewers" red.
// (d): lockBrowser without `abort()`, with `close()` instead, or keeping `s.input` ⇒ red or hangs at "the next text".
// (e): lockBrowser without `allArrived`, silence taken for an answer, `used` always false ⇒ "handed over" red; without `toFront` ⇒ "Chrome's own interface" red; the
// same word each time, or any probe enough ⇒ "an old probe" red; `s.unproven` taken back although nobody heard ⇒ "the next one asks again" red; always asked ⇒ "nobody
// typed" red; without `letGo` ⇒ refused with "another tab hangs"; without `ended` ⇒ it asks for ever.
//
// Run:  node --test server/backend/test/browser-text.test.js
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { KEYS_TEXT_MAX, createInput } from "../electron/server/browser-display.js";
import { DEADLINES, PROBE_KEY, WORD_LENGTH, inputArrived, insertAtFocus } from "../electron/server/browser-text.js";
import { TEXT_MAX, attachDisplay, closeBrowser, ensureUserBrowser, getBrowser, lockBrowser, readViewerMessage, resolveChromium } from "../electron/server/browsers.js";
import { dockerKind, dockerProgram } from "../electron/server/projectbox/docker.js";
import { setInProjectSeam } from "../electron/server/runtime/inProject.js";
import { fakeDocker } from "./fake-docker.mjs";

const CHROMIUM = resolveChromium();
const UMLAUTS = "Stra\u00dfe \u00c4rger \u20ac \u6f22 \u{1f600}";
const LINES = `first \u00fc\nsecond\tline\n${"x".repeat(300)}`;
const KEY = (k) => `key --clearmodifiers --delay 0 ${k}`;
const typed = (s) => [...s].map((c) => KEY(`U${c.codePointAt(0).toString(16).toUpperCase().padStart(4, "0")}`));

async function until(what, fn) {
  const start = Date.now();
  let reported = 0;
  for (;;) {
    const v = await fn();
    if (v) return v;
    const sec = Math.floor((Date.now() - start) / 30_000);
    if (sec > reported) { reported = sec; console.error(`[waiting] for ${sec * 30} s: ${what}`); }
    await new Promise((r) => setTimeout(r, 10));
  }
}

// A stand-in `xdotool` first in PATH. Every call reports over a socket: its arguments and locale, each stdin line of the channel, the
// whole stdin of a `type`, its end — and ends only once `mayEnd` lets it.
async function fakeXdotool({ onLine = () => {}, mayEnd = () => {} } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-xdotool-"));
  const log = [];
  const server = net.createServer((c) => {
    let rest = "";
    c.on("error", () => {});
    c.on("data", (d) => {
      rest += d;
      const rows = rest.split("\n");
      rest = rows.pop();
      for (const r of rows) { const e = JSON.parse(r); log.push(e); if (e.line !== undefined) onLine(e.line); if (e.end || e.typed !== undefined) Promise.resolve(mayEnd()).then(() => c.end()); }
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  fs.writeFileSync(path.join(dir, "xdotool"), `#!${process.execPath}
const s = require("node:net").connect(${server.address().port}, "127.0.0.1");
const tell = (o) => s.write(JSON.stringify(o) + "\\n");
const args = process.argv.slice(2);
const channel = args[0] === "-";
tell({ args, lang: process.env.LANG, all: process.env.LC_ALL, display: process.env.DISPLAY });
let text = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (d) => {
  text += d;
  if (!channel) return;
  const rows = text.split("\\n");
  text = rows.pop();
  for (const line of rows) tell({ line });
});
process.stdin.on("end", () => { tell(channel ? { end: true } : { typed: text }); });
s.on("end", () => process.exit(0));
s.resume();
`, { mode: 0o755 });
  fs.writeFileSync(path.join(dir, "ffmpeg"), `#!${process.execPath}\nsetInterval(() => {}, 60_000);\n`, { mode: 0o755 }); // an encoder without a picture
  const before = process.env.PATH;
  process.env.PATH = `${dir}${path.delimiter}${before}`;
  return {
    log,
    // What reached the display, in order.
    get input() { return log.filter((e) => e.line !== undefined || e.typed !== undefined).map((e) => e.line ?? { typed: e.typed }); },
    get calls() { return log.filter((e) => e.args); },
    async end() {
      process.env.PATH = before;
      await new Promise((r) => server.close(r));
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

test("(a) one order for all input: what is typed before a text is there before it, what comes after waits for it", async () => {
  const x = await fakeXdotool();
  let arrived = null;
  const asked = [];
  const input = createInput({ display: ":7", insert: (what, { press }) => { asked.push(what); press(); return new Promise((r) => { arrived = r; }); } });
  try {
    input.send({ t: "text", text: "foo" });
    input.send({ t: "text", text: UMLAUTS });
    input.send({ t: "key", key: "Enter" });
    input.send({ t: "text", text: LINES });
    input.send({ t: "text", text: "bar" });
    await until("the probe", () => x.input.length === 4);
    assert.deepEqual(x.input, [...typed("foo"), KEY(PROBE_KEY)], "the probe goes through the same channel, behind what was typed; Enter waits");
    arrived("page");
    await until("the second probe", () => x.input.length === 6);
    assert.deepEqual(x.input.slice(4), [KEY("Return"), KEY(PROBE_KEY)]);
    arrived("page");
    await until("the rest", () => x.input.length === 9);
    assert.deepEqual(x.input.slice(6), typed("bar"));
    assert.deepEqual(asked, [{ text: UMLAUTS, paste: false }, { text: LINES, paste: true }], "both texts whole, line breaks included; what nobody types is a paste");
    assert.equal(x.calls.length, 1, "one channel, no `type` for a text the page took");
  } finally {
    input.close();
    await until("the channel ended", () => x.log.some((e) => e.end));
    await x.end();
  }
});

test("(a) the focus in Chrome's own interface: `xdotool type` over stdin with a UTF-8 locale, on one line, and no text in a process argument", async () => {
  const x = await fakeXdotool();
  const asked = [];
  const cuts = [];
  let where = "elsewhere";
  let meanwhile = () => {};
  const input = createInput({ display: ":7", outsideMs: 1e9, onCut: (max) => cuts.push(max), insert: async ({ text }) => { asked.push(text); meanwhile(); return where; } });
  try {
    input.send({ t: "text", text: UMLAUTS });
    input.send({ t: "text", text: `one\r\ntwo\t${"y".repeat(KEYS_TEXT_MAX)}` });
    input.send({ t: "move", x: 1, y: 1 });
    input.send({ t: "text", text: "z".repeat(65) });
    await until("three typed texts", () => x.input.length === 4);
    assert.deepEqual(x.input, [{ typed: UMLAUTS }, { typed: `one two ${"y".repeat(KEYS_TEXT_MAX - 8)}` }, "mousemove 2 2", { typed: "z".repeat(65) }]);
    assert.deepEqual(asked, [UMLAUTS], "the focus is known until something may have moved it");
    assert.deepEqual(cuts, [KEYS_TEXT_MAX], "nobody was told that the text was cut");
    const types = x.calls.filter((c) => c.args[0] === "type");
    assert.deepEqual(types.map((c) => c.args), ["30", "0", "0"].map((d) => ["type", "--clearmodifiers", "--delay", d, "--file", "-"]), "no text in a process argument");
    // The channel is another process: it has carried out everything before a text is typed.
    const at = (from, check) => x.log.findIndex((e, i) => i > from && check(e));
    const move = at(-1, (e) => e.line === "mousemove 2 2"), over = at(move, (e) => e.end), third = at(move, (e) => e.args?.[0] === "type");
    assert.ok(move >= 0 && over > move && third > over, "the typed text overtook the channel");
    for (const c of types) assert.deepEqual([c.lang, c.all, c.display], ["C.UTF-8", "C.UTF-8", ":7"]);
    for (const move of [() => input.send({ t: "key", key: "Escape" }), () => input.send({ t: "down", x: 1, y: 1, b: 0 }), () => input.moved()]) {
      const n = asked.length;
      move();
      input.send({ t: "text", text: "\u00e4" });
      await until("asked again", () => asked.length === n + 1);
    }
    // A page loaded while the question was open: its answer is not kept.
    meanwhile = () => input.moved();
    input.moved();
    input.send({ t: "text", text: "\u00e4" });
    input.send({ t: "text", text: "\u00f6" });
    const n = asked.length;
    await until("moved meanwhile", () => asked.length >= n + 1 && asked.at(-1) === "\u00f6");
    meanwhile = () => {};
    // Nobody could say where the focus is, or the page takes only keys: typed with its line breaks, and asked again with the next text.
    for (where of ["unknown", "keys"]) {
      input.send({ t: "key", key: "Escape" });
      input.send({ t: "text", text: "ls\r\npwd\n", paste: true });
      input.send({ t: "text", text: "\u00fc" });
      await until("both typed", () => x.input.at(-1)?.typed === "\u00fc");
      assert.deepEqual(x.input.at(-2), { typed: "ls\npwd\n" }, where);
      assert.deepEqual(asked.slice(-2), ["ls\r\npwd\n", "\u00fc"]);
      input.send({ t: "text", text: "\u00df" });
      await until("the next one", () => x.input.at(-1)?.typed === "\u00df");
    }
  } finally {
    input.close();
    await until("the button is released and the last channel ended", () => x.input.at(-1) === "mouseup 1" && x.log.at(-1).end);
    await x.end();
  }
});

test("(a) that the focus is in Chrome's own interface is believed for a while only", async () => {
  const x = await fakeXdotool();
  let asked = 0;
  const input = createInput({ display: ":7", outsideMs: 1, insert: async () => { asked++; return "elsewhere"; } });
  try {
    for (const n of [1, 2]) { // typing takes longer than that millisecond
      input.send({ t: "text", text: "\u00e4" });
      await until("typed", () => x.input.length === n);
    }
    assert.equal(asked, 2, "believed for a while: not asked again");
  } finally { input.close(); await x.end(); }
});

test("(a) the last viewer leaves while a text is on its way: it arrives, the button is released, the channel ends — and what the next viewer types comes after all of it", async () => {
  let hold = null;
  const x = await fakeXdotool({ mayEnd: () => hold });
  const arrived = [];
  const input = createInput({ display: ":7", insert: ({ text }) => new Promise((r) => { arrived.push([text, r]); }) });
  try {
    input.send({ t: "down", x: 0, y: 0, b: 0 });
    input.send({ t: "text", text: "\u00e4" });
    input.rest();
    input.send({ t: "text", text: "\u00f6" });
    input.send({ t: "text", text: "b" });
    assert.deepEqual(arrived.map(([text]) => text), ["\u00e4"], "the next viewer did not wait");
    arrived[0][1]("page");
    await until("the next viewer's text", () => arrived.length === 2);
    arrived[1][1]("page");
    await until("its key", () => x.input.length === 4);
    assert.deepEqual(x.input, ["mousemove 0 0", "mousedown 1", "mouseup 1", ...typed("b")]);
    // The channel of the one who left is slow to end. What the next one types waits — a process started for it would have reported by the
    // time another one, started later, has come and gone.
    let release;
    hold = new Promise((r) => { release = r; });
    input.rest();
    input.send({ t: "text", text: "c" });
    await until("the channel ends", () => x.log.some((e) => e.end));
    const other = spawn("xdotool", ["type"], { stdio: ["pipe", "ignore", "ignore"] });
    await until("another process", () => x.calls.some((c) => c.args[0] === "type"));
    assert.equal(x.calls.length, 2, "the next viewer: its channel started before the last one's had ended");
    hold = null;
    release();
    other.kill();
    await until("the channel after it", () => x.input.length === 5);
    input.close();
    input.send({ t: "text", text: "late" });
    await until("the channel ended", () => x.log.at(-1).end);
    assert.equal(x.input.length, 5);
  } finally { await x.end(); }
});

test("(a) a paste of up to TEXT_MAX characters is read, whatever is in it; no other message that long", () => {
  for (const c of ["a", "\u0001", "\u20ac"]) {
    const text = c.repeat(TEXT_MAX);
    const json = JSON.stringify({ t: "text", text, paste: true });
    assert.ok(Buffer.byteLength(json) <= 6 * TEXT_MAX + 1024, "the socket takes no message that long");
    assert.equal(readViewerMessage(json)?.text.length, TEXT_MAX);
  }
  assert.equal(readViewerMessage(JSON.stringify({ t: "text", text: "a".repeat(TEXT_MAX + 1) })), null);
  assert.equal(readViewerMessage(JSON.stringify({ t: "key", key: "a".repeat(70_000) })), null);
});

test("(a) abort: nothing arrives any more — not what waits, not the text whose page lets go, not the rest of one being typed", async () => {
  const x = await fakeXdotool();
  try {
    let arrived = null, press = null, asked = 0;
    const input = createInput({ display: ":7", insert: (_what, keyboard) => { asked++; ({ press } = keyboard); return new Promise((r) => { arrived = r; }); } });
    input.send({ t: "down", x: 0, y: 0, b: 0 });
    input.send({ t: "text", text: "\u00e4" });
    input.send({ t: "key", key: "Enter" });
    input.send({ t: "text", text: "\u00fc" });
    await input.abort();
    assert.ok(x.log.at(-1).end, "it resolves once the channel has ended");
    press();
    arrived("unknown"); // its sessions were cut: the text would be typed into whatever has the focus now
    input.send({ t: "key", key: "Enter" });
    // Another channel, started afterwards: once its line is there, one of the first would have been too.
    const next = createInput({ display: ":8", insert: async () => "elsewhere" });
    next.send({ t: "key", key: "Escape" });
    await until("the other channel", () => x.input.includes(KEY("Escape")));
    next.close();
    await until("its end", () => x.log.at(-1).end);
    assert.deepEqual([x.input, x.calls.length, asked], [["mousemove 0 0", "mousedown 1", "mouseup 1", KEY("Escape")], 2, 1]);

    const dir = process.env.PATH.split(path.delimiter)[0];
    const other = createInput({ display: ":7", insert: async () => "elsewhere" });
    fs.writeFileSync(path.join(dir, "xdotool"), `#!/bin/sh\n: > ${path.join(dir, "typing")}\nexec sleep 1000\n`, { mode: 0o755 });
    other.send({ t: "text", text: "\u00f6" });
    await until("a text is being typed", () => fs.existsSync(path.join(dir, "typing")));
    await other.abort(); // it would never end by itself

    // The page is just being given the text: that step is waited for, the next one does not begin.
    let given = null, keyboard = null;
    const third = createInput({ display: ":7", insert: (_what, k) => { keyboard = k; return k.hand(() => new Promise((r) => { given = r; })); } });
    third.send({ t: "text", text: "\u00e4" });
    assert.equal(keyboard.over(), false);
    const order = [];
    const over = third.abort().then(() => order.push("aborted"));
    await new Promise((r) => setImmediate(r)); // an abort that does not wait is through by now
    order.push("given");
    given("page");
    await over;
    assert.deepEqual(order, ["given", "aborted"], "it waits for the step on its way");
    assert.deepEqual([keyboard.over(), keyboard.hand(() => assert.fail("a step after the abort"))], [true, null]);
    // A step that never ends is not waited for for ever, and whoever asked hears that it may still arrive.
    const fourth = createInput({ display: ":7", abortMaxMs: 50, insert: (_what, k) => k.hand(() => new Promise(() => {})) });
    fourth.send({ t: "text", text: "\u00e4" });
    assert.equal(await fourth.abort(), false);
    const fifth = createInput({ display: ":7", insert: async () => "page" });
    fifth.send({ t: "text", text: "\u00e4" });
    assert.equal(await fifth.abort(), true);
  } finally { await x.end(); }
});

test("(a) abort in a project container: over is what types there, not its docker client", async () => {
  const x = await fakeXdotool();
  const docker = await fakeDocker();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-text-box-")), pidFile = path.join(root, "typing");
  const prior = { ...process.env };
  Object.assign(process.env, { CBASE_CONTAINER: "1", CBASE_DIND: "1", CBASE_DOCKER_BIN: docker.bin });
  setInProjectSeam({ kind: dockerKind, program: dockerProgram, processLocation: () => path.join(root, "processes"), container: (i) => i.containerId });
  try {
    execFileSync(docker.bin, ["run", "-d", "--name", "cbase-p-text", "cbase-projectbox:test"], { env: { ...process.env, ...docker.env } });
    // It does not end when it is asked to, only by force, which comes later than the end of the client.
    fs.writeFileSync(path.join(process.env.PATH.split(path.delimiter)[0], "xdotool"), `#!/bin/sh\ntrap "" TERM INT HUP PIPE\necho $$ > ${pidFile}.new; mv ${pidFile}.new ${pidFile}\nwhile :; do sleep 0.05; done\n`, { mode: 0o755 });
    const input = createInput({ display: ":7", instance: { projectId: "p1", instance: "main", identifier: "p1/main", containerId: "cbase-p-text" }, abortMaxMs: 600_000, insert: async () => "elsewhere" });
    input.send({ t: "text", text: "\u00f6" });
    await until("a text is being typed", () => fs.existsSync(pidFile));
    const pid = Number(fs.readFileSync(pidFile, "utf8"));
    const lives = () => { try { process.kill(pid, 0); return true; } catch { return false; } };
    assert.equal(lives(), true);
    assert.equal(await input.abort(), true);
    assert.equal(lives(), false);
  } finally {
    setInProjectSeam(null);
    for (const k of ["CBASE_CONTAINER", "CBASE_DIND", "CBASE_DOCKER_BIN"]) if (prior[k] === undefined) delete process.env[k]; else process.env[k] = prior[k];
    docker.cleanUp();
    await x.end();
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

// A CDP that answers from a table; `never` leaves a question open. `hears`: a frame that has the focus hears the key.
const never = () => new Promise(() => {});
function scriptedCdp(answers = {}, { hears = true } = {}) {
  const sent = [];
  const listening = new Map(); // context → the answer to "cbaseHeard"
  let turn = 0;
  const c = {
    sent, presses: 0, there: true, // is the listener still in place?
    hear: () => [...listening.values()].forEach((r) => r({ result: { value: true } })),
    keyboard: { press: () => { c.presses++; if (hears) c.hear(); }, settled: async () => {} },
    send(method, params, sessionId) {
      sent.push(params?.expression ? `${method} ${params.expression}` : method);
      if (answers[method]) { const a = answers[method](params, sessionId, c); if (a !== undefined) return a; }
      if (method === "Target.getTargets") return Promise.resolve({ targetInfos: [{ type: "page", targetId: "T" }, { type: "service_worker", targetId: "W" }] });
      if (method === "Target.attachToTarget") return Promise.resolve({ sessionId: `S-${params.targetId}` });
      if (method === "Page.getFrameTree") return Promise.resolve({ frameTree: { frame: { id: "F" } } });
      if (method === "Page.createIsolatedWorld") return Promise.resolve({ executionContextId: 1 });
      if (params?.awaitPromise) return new Promise((r) => listening.set(sessionId, r));
      const asked = /cbaseTurn (?:===|=) (\d+)/.exec(params?.expression ?? "");
      if (asked && /cbaseHeard = /.test(params.expression)) { turn = Number(asked[1]); return Promise.resolve({ result: { value: true } }); }
      if (asked) return Promise.resolve({ result: { value: c.there && Number(asked[1]) === turn } });
      return Promise.resolve({ result: /^\(/.test(params?.expression ?? "") ? { value: "insert" } : {} });
    },
  };
  return c;
}
const SHORT = { listenMs: 20, probeMs: 20, busyMs: 60, insertMs: 20, endMs: 20 };
const T = { text: "t" };
const attached = (c) => c.sent.filter((m) => m === "Target.attachToTarget").length;

test("(b) the verdicts: a page that took the text and does not answer never gets it a second time; nobody heard the key; a page could not be asked", async () => {
  const run = async (answers, options) => { const c = scriptedCdp(answers, options); return [await insertAtFocus(c, T, c.keyboard, SHORT), c]; };
  const taking = (answer) => ({ "Runtime.evaluate": (p) => (/^\(\(text/.test(p.expression) ? answer() : undefined) });
  assert.equal((await run({}))[0], "page");
  assert.equal((await run({ "Input.insertText": never }))[0], "page", "an open dialog behind the text: never a second time");
  assert.equal((await run({ "Input.insertText": () => Promise.reject(new Error("Session with given id not found.")) }))[0], "unknown", "refused: not inserted");
  // What the page itself did with it.
  for (const [answer, where, inserted] of [[() => Promise.resolve({ result: { value: "done" } }), "page", false], [() => Promise.resolve({ result: { value: "keys" } }), "keys", false], [never, "page", false],
    [() => Promise.reject(new Error("Execution context was destroyed.")), "page", false]]) {
    const [got, c] = await run(taking(answer));
    assert.deepEqual([got, c.sent.includes("Input.insertText")], [where, inserted], "never a second time");
  }
  const [deaf, c] = await run({}, { hears: false });
  assert.equal(deaf, "elsewhere");
  assert.ok(!c.sent.includes("Input.insertText"), "no text into a page that did not hear the key");
  assert.equal(attached(c), 1, "only what can hold a field is asked");
  // One frame of the page vanished before it could listen, the other answers late: the key waits for it.
  const [two] = await run({
    "Page.getFrameTree": async () => ({ frameTree: { frame: { id: "gone" }, childFrames: [{ frame: { id: "F" } }] } }),
    "Page.createIsolatedWorld": ({ frameId }) => (frameId === "gone" ? Promise.reject(new Error("No frame for given id found")) : new Promise((r) => { setImmediate(r, { executionContextId: 1 }); })),
  });
  assert.equal(two, "page", "a frame that vanished took the others along");
  assert.equal((await run({ "Target.getTargets": () => Promise.reject(new Error("CDP connection closed")) }))[0], "unknown");
});

test("(b) silence is only believed when every page was listening and still is; otherwise the question is asked again", async () => {
  const LONG = { listenMs: 20, probeMs: 20, busyMs: 60_000, insertMs: 60_000, endMs: 20 };
  const ask = (c, limits = LONG) => insertAtFocus(c, T, c.keyboard, limits);
  // It listened too late: the key had passed it. The second one arrives.
  let first = true;
  const late = scriptedCdp({ "Page.getFrameTree": (p, sid, c) => { if (!first) return undefined; first = false; return until("the key", () => c.presses).then(() => ({ frameTree: { frame: { id: "F" } } })); } }, { hears: false });
  late.keyboard.press = () => { if (++late.presses === 2) late.hear(); };
  assert.deepEqual([await ask(late), late.presses], ["page", 2], "listened too late");
  // It was busy when the key came, and hears it behind its work.
  const busy = scriptedCdp({ "Page.getFrameTree": (p, sid, c) => { if (!c.presses) return undefined; c.hear(); return never(); } }, { hears: false });
  assert.deepEqual([await ask(busy), busy.presses], ["page", 1], "busy when the key came");
  // The key was still on its way to the display.
  const slow = scriptedCdp({}, { hears: false });
  slow.keyboard.settled = async () => slow.hear();
  assert.equal(await ask(slow), "page", "still on its way");
  // Its listener went with the document; a new tab came: asked again, and then answered for good.
  const navigated = scriptedCdp({}, { hears: false });
  navigated.keyboard.press = () => { navigated.there = ++navigated.presses > 1; };
  assert.deepEqual([await ask(navigated), navigated.presses], ["elsewhere", 2], "navigated");
  const page = (targetId) => ({ type: "page", targetId });
  const more = scriptedCdp({ "Target.getTargets": (p, sid, c) => Promise.resolve({ targetInfos: c.presses ? [page("T"), page("new")] : [page("T")] }) }, { hears: false });
  assert.deepEqual([await ask(more), more.presses], ["elsewhere", 2], "a new tab");
  // It went away before the text could be handed over.
  let gone = 0;
  const away = scriptedCdp({ "Runtime.evaluate": (p) => (/^\(\(text/.test(p.expression) && !gone++ ? Promise.reject(new Error("Cannot find context with specified id")) : undefined) });
  assert.deepEqual([await ask(away), away.presses], ["page", 2], "gone before the text");
  // Frames that never hold still: an end nevertheless.
  const restless = scriptedCdp({}, { hears: false });
  restless.there = false;
  assert.equal(await ask(restless), "unknown");
  // A page that hangs is waited for once, for the whole cap; the next text does not wait for it, but does not believe the silence either.
  const hung = scriptedCdp({ "Page.getFrameTree": never }, { hears: false });
  assert.equal(await ask(hung, SHORT), "unknown", "a page that does not answer may be the one");
  const before = hung.presses;
  assert.deepEqual([await ask(hung), attached(hung), hung.presses - before], ["unknown", 1, 1], "waited for once");
  // The late farewell of an old listener leaves the next one alone.
  const farewells = away.sent.filter((m) => /&& cbaseEnd\(\)/.test(m));
  assert.equal(new Set(farewells).size, 2, "a late farewell names its own turn");
  // The session goes only after the answers.
  const polite = scriptedCdp({ "Runtime.evaluate": (p, sid, c) => (/cbaseEnd\(\)$/.test(p.expression) ? new Promise((r) => { setImmediate(() => { c.sent.push("answered"); r({ result: {} }); }); }) : undefined) });
  await ask(polite);
  await until("the session ended", () => polite.sent.includes("Target.detachFromTarget"));
  assert.ok(polite.sent.indexOf("answered") > 0 && polite.sent.indexOf("answered") < polite.sent.indexOf("Target.detachFromTarget"), "the session went before the answers");
});

const FRAME = "<!doctype html><input id=\"f\">";
const page = (port) => `<!doctype html><body>
<textarea id="area"></textarea><input id="secret" type="password"><div id="edit" contenteditable></div>
<iframe id="own" srcdoc="<iframe id=&quot;nested&quot; srcdoc=&quot;<input id='f'>&quot;></iframe>"></iframe>
<iframe id="other" src="http://localhost:${port}/frame"></iframe>
<script>window.keys = []; for (const n of ["keydown", "keyup"]) document.addEventListener(n, (e) => keys.push(n + " " + e.key), true);</script></body>`;

test("(b) a browser that is no longer the caller's: the page gets nothing, and is not asked again", async () => {
  const LONG = { listenMs: 60_000, probeMs: 60_000, busyMs: 60_000, insertMs: 60_000, endMs: 20 };
  const given = (c) => c.sent.filter((m) => /^Runtime.evaluate \(\(text|^Input.insertText/.test(m)).length;
  // Taken away before the first step, between the two, not at all.
  for (const steps of [0, 1, 2]) {
    const c = scriptedCdp();
    let left = steps;
    await insertAtFocus(c, T, { ...c.keyboard, hand: (step) => (left-- > 0 ? step() : null) }, LONG);
    assert.equal(given(c), steps, "no longer the caller's");
  }
  const c = scriptedCdp({ "Runtime.evaluate": (p) => (/^\(\(text/.test(p.expression) ? Promise.reject(new Error("Session with given id not found.")) : undefined) });
  assert.equal(await insertAtFocus(c, T, { ...c.keyboard, over: () => true }, LONG), "unknown");
  assert.equal(attached(c), 1, "another try");
});

// A loaded machine may take seconds where the product gives up after half of one, and says "unknown", rightly. So the real browser is
// asked with deadlines nothing here depends on; BUSY only has to be shorter than `compute` below.
const PATIENT = { listenMs: 60_000, probeMs: 60_000, busyMs: 600_000, insertMs: 60_000 };
const BUSY = { ...PATIENT, arriveMs: 600_000, listenMs: 1000, probeMs: 1000 };
test("a busy page gets more time than one question takes", () => {
  assert.ok(DEADLINES.busyMs > 3 * (DEADLINES.listenMs + DEADLINES.probeMs), JSON.stringify(DEADLINES));
});

test("(c) against real Chromium: the text arrives complete where the keyboard goes, in whatever frame of whatever tab", { skip: !CHROMIUM ? "Chromium missing" : false }, async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-text-"));
  const web = http.createServer((q, res) => { res.writeHead(200, { "Content-Type": "text/html" }); res.end(q.url === "/frame" ? FRAME : page(web.address().port)); });
  await new Promise((r) => web.listen(0, r));
  let id = "", proc = null;
  try {
    id = (await ensureUserBrowser({ scopeKey: `test:text:${path.basename(root)}`, profileDir: path.join(root, "profile"), label: "Text", workspaceId: "ws-test" })).id;
    const s = getBrowser(id);
    proc = s.proc;
    const { cdp } = s;
    const attach = async (targetId) => (await cdp.send("Target.attachToTarget", { targetId, flatten: true })).sessionId;
    const evaluate = async (expression, sessionId) => {
      const r = await cdp.send("Runtime.evaluate", { expression, returnByValue: true }, sessionId);
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
      return r.result.value;
    };
    const targets = async (type) => (await cdp.send("Target.getTargets")).targetInfos.filter((x) => x.type === type);
    // Two tabs of the same page; the keyboard goes to the second, while both claim the focus.
    const tabs = [];
    for (let i = 0; i < 2; i++) {
      const { targetId } = await cdp.send("Target.createTarget", { url: `http://127.0.0.1:${web.address().port}/` });
      const sessionId = await attach(targetId);
      await until("the page", () => evaluate("document.readyState === 'complete' && !!document.getElementById('own')?.contentDocument?.getElementById('nested')?.contentDocument?.getElementById('f')", sessionId));
      await until("its frame of another website", async () => (await targets("iframe")).length === i + 1);
      await cdp.send("Emulation.setFocusEmulationEnabled", { enabled: true }, sessionId);
      tabs.push({ targetId, sessionId });
    }
    for (const x of tabs) assert.equal(await evaluate("document.hasFocus() + document.visibilityState", x.sessionId), "truevisible", "every tab claims the focus");
    const [other, here] = tabs;
    const press = () => {
      for (const type of ["rawKeyDown", "keyUp"]) cdp.send("Input.dispatchKeyEvent", { type, key: PROBE_KEY, code: PROBE_KEY, windowsVirtualKeyCode: 19 }, here.sessionId).catch(() => {});
    };
    const keyboard = { press, settled: async () => {} };
    const insert = (text, paste = false, limits = PATIENT) => insertAtFocus(cdp, { text, paste }, keyboard, limits);
    const value = (what) => evaluate(`((e) => e.value ?? e.innerText)(${what})`, here.sessionId);
    const NESTED = "document.getElementById('own').contentDocument.getElementById('nested').contentDocument.getElementById('f')";
    for (const [what, field, expected] of [
      ["textarea", "document.getElementById('area')", UMLAUTS + LINES],
      ["password field", "document.getElementById('secret')", UMLAUTS + LINES.replaceAll("\n", " ")],
      ["editable element", "document.getElementById('edit')", UMLAUTS + LINES.replace("\t", " ")], // innerText: as it is drawn
      ["nested iframe", NESTED, UMLAUTS + LINES.replaceAll("\n", " ")],
    ]) {
      await evaluate(`${field}.focus()`, here.sessionId);
      assert.deepEqual([await insert(UMLAUTS), await insert(LINES, true)], ["page", "page"], what);
      assert.equal(await value(field), expected, what);
    }
    // The iframe of another website: a process of its own, a target of its own. Which of the two iframe targets belongs to this tab: the
    // one that gets the text. The frame first, then its field, as with a click: a frame that gets the focus starts without a focused field.
    const frames = await Promise.all((await targets("iframe")).map((x) => attach(x.targetId)));
    await evaluate("document.getElementById('other').focus()", here.sessionId);
    for (const f of frames) await evaluate("document.getElementById('f').focus()", f);
    assert.equal(await insert(UMLAUTS), "page");
    const inFrames = await Promise.all(frames.map((f) => evaluate("document.getElementById('f').value", f)));
    assert.deepEqual(inFrames.sort(), ["", UMLAUTS], "an iframe of another website: in the focused one, and only there");
    assert.equal(await evaluate("[document.getElementById('area').value, document.getElementById('secret').value, document.getElementById('edit').innerText].join('')", other.sessionId), "", "nothing in the other tab");
    assert.deepEqual(await evaluate("keys", here.sessionId), [], "the page saw the probe");

    // The key that no page hears: Chrome's own interface has it.
    assert.equal(await insertAtFocus(cdp, { text: "x" }, { ...keyboard, press: () => {} }, { ...PATIENT, probeMs: 50 }), "elsewhere");

    // A paste is a paste. An editor takes it from the event and nothing comes after; a terminal takes it from the event WITHOUT saying
    // so, and sends what its field reports as typed (xterm.js): once, with its line breaks. A mask may refuse it. A long one is one edit.
    const field = async (html, script) => { await evaluate(`(() => { document.getElementById("edit").innerHTML = ""; const f = document.getElementById("area"); f.value = ""; window.got = []; let e = document.getElementById("test"); e?.remove(); document.body.insertAdjacentHTML("beforeend", ${JSON.stringify(html)}); e = document.getElementById("test"); ${script}; e.focus(); })()`, here.sessionId); };
    const got = () => evaluate("got.join('|')", here.sessionId);
    const it = "document.getElementById('test')";
    await field('<div id="test" contenteditable></div>', 'e.addEventListener("paste", (x) => { x.preventDefault(); got.push(x.clipboardData.getData("text/plain")); }); e.addEventListener("input", () => got.push("input"))');
    assert.deepEqual([await insert(LINES, true), await got(), await value(it)], ["page", LINES, ""], "an editor");
    await field('<textarea id="test"></textarea>', 'e.addEventListener("paste", (x) => { x.stopPropagation(); got.push(x.clipboardData.getData("text/plain")); }); e.addEventListener("input", (x) => { if (x.data && x.inputType === "insertText") got.push(x.data); })');
    assert.deepEqual([await insert("cd /srv\r\nls\n", true), await got()], ["page", "cd /srv\nls\n"], "a terminal: twice, or without its line breaks");
    assert.deepEqual([await insert("\u00e4"), await got()], ["page", "cd /srv\nls\n|\u00e4"], "a terminal: what is typed is no paste");
    await field('<input id="test">', 'e.addEventListener("beforeinput", (x) => { got.push(x.inputType); x.preventDefault(); })');
    assert.deepEqual([await insert("no", true), await got(), await value(it)], ["page", "insertFromPaste", ""]);
        // The line breaks at the end are the ones a terminal's command hangs on.
    for (const [html, ends] of [['<textarea id="test"></textarea>', "one\n\ntwo\n\n|"], ['<div id="test" contenteditable="plaintext-only"></div>', "one\n\ntwo\n|"], ['<input id="test">', "one  two|"]]) {
      await field(html, "");
      assert.deepEqual([await insert(`one\n\ntwo${ends.includes("two\n\n") ? "\n\n" : "\n"}`, true), await insert("|\u00e4")], ["page", "page"]);
      assert.equal(await value(it), `${ends}\u00e4`, html);
    }
    await field('<textarea id="test"></textarea>', 'e.addEventListener("input", () => got.push(1))');
    const long = "0123456789 <b>&amp;  x\n".repeat(5000);
    assert.equal(await insert(long, true), "page");
    assert.deepEqual([await value(it) === long, await got()], [true, "1"], "complete, in one edit");
    await evaluate("document.execCommand('undo')", here.sessionId);
    assert.equal(await value(it), "", "undone in one step");
    // Nothing that takes text: the page wants keys, and gets none of it here.
    for (const html of ['<canvas id="test" tabindex="0"></canvas>', '<textarea id="test" readonly></textarea>']) {
      await field(html, "");
      assert.deepEqual([await insert("abc", true), await insert("\u00e4")], ["keys", "keys"], "canvas");
    }
    // The focus has left a field, the caret stays in it: a canvas, and a dialog around the field.
    for (const [html, ask] of [['<canvas id="test" tabindex="0"></canvas>', "document.getElementById('area')"], ['<div id="test" tabindex="0">text<input></div>', "e.querySelector('input')"]]) {
      await field(html, `window.left = ${ask}; left.value = "a"; left.focus(); e.focus()`);
      assert.deepEqual([await insert("abc", true), await insert("\u00e4"), await value("left"), await evaluate("document.activeElement.id", here.sessionId)], ["keys", "keys", "a", "test"], "the field the focus has left");
    }
    await field('<div id="test"></div>', 'window.inner = e.attachShadow({ mode: "closed" }).appendChild(document.createElement("input")); inner.focus()');
    assert.deepEqual([await insert("a b", true), await insert("\u00e4"), await value("inner")], ["page", "page", "a b\u00e4"], "a closed shadow root");

    // Nothing stays open: neither the questions nor the sessions they went through.
    await until("the farewells", () => cdp.pending.size === 0);
    for (let i = 0; i < 5; i++) await insert("\u00e4");
    await until("nothing stays open", () => cdp.pending.size === 0);
    const over = await attach(other.targetId);
    const open = assert.rejects(cdp.send("Runtime.evaluate", { expression: "new Promise(() => {})", awaitPromise: true }, over), /CDP session closed/, "a session that ends takes its open questions along");
    await cdp.send("Target.detachFromTarget", { sessionId: over });
    await until("a session that ends", () => cdp.pending.size === 0);
    await open;

    // The page computes for longer than one try waits: from before the question on, and from the key on.
    const compute = () => cdp.send("Runtime.evaluate", { expression: "(() => { const t = performance.now(); while (performance.now() - t < 3000); })()" }, here.sessionId).catch(() => {});
    await evaluate("document.getElementById('area').focus(); document.getElementById('area').value = ''", here.sessionId);
    void compute();
    assert.equal(await insert(LINES, true, BUSY), "page", "busy from before");
    assert.equal(await insertAtFocus(cdp, { text: "\u00e4" }, { ...keyboard, press: () => { void compute(); press(); } }, BUSY), "page", "busy from the key on");
    assert.equal(await value("document.getElementById('area')"), `${LINES}\u00e4`);

    // Two viewers, one after the other: the first leaves while its text is on the way, the page is busy. One order, and nothing typed.
    const x = await fakeXdotool({ onLine: (line) => { if (line === KEY(PROBE_KEY)) press(); } });
    try {
      s.display = ":7";
      s.textDeadlines = BUSY;
      await evaluate("document.getElementById('area').value = ''", here.sessionId);
      const conn = () => ({ send() {}, sendBinary() {}, buffered: () => 0, close() {} });
      const one = await attachDisplay(id, conn());
      await evaluate("document.getElementById('area').focus()", here.sessionId);
      void compute();
      one.input({ t: "text", text: "\u00e4" });
      one.close();
      const two = await attachDisplay(id, conn());
      two.input({ t: "text", text: "\u00f6" });
      two.input({ t: "text", text: "x\ny", paste: true });
      await until("two viewers", async () => (await value("document.getElementById('area')")).endsWith("x\ny"));
      assert.equal(await value("document.getElementById('area')"), "\u00e4\u00f6x\ny");
      assert.deepEqual(x.input.filter((e) => e !== KEY(PROBE_KEY)), [], "two viewers: a text went another way");
      two.close();
      await until("the channel ended", () => x.log.at(-1).end);
    } finally { s.display = null; await x.end(); }

    // What may move the focus reaches the input channel (createInput `moved`): a page that loads, comes or goes — not the question itself.
    let moved = 0;
    s.input.moved = () => { moved++; };
    assert.equal(await insert("\u00e4"), "page");
    assert.equal(moved, 0, "the question where the focus is counts as a move");
    const { targetId: passing } = await cdp.send("Target.createTarget", { url: "about:blank" });
    await until("a tab that came", () => moved > 0);
    await until("its page", () => s.tabs.get(passing)?.sessionId);
    const tab = s.tabs.get(passing).sessionId;
    await cdp.send("Page.navigate", { url: `http://127.0.0.1:${web.address().port}/frame` }, tab);
    await until("its field", () => evaluate("document.readyState === 'complete' && !!document.getElementById('f')", tab));
    let seen = moved;
    await cdp.send("Page.reload", {}, tab);
    await until("a page that loaded", () => moved > seen);
    seen = moved;
    await cdp.send("Target.closeTarget", { targetId: passing });
    await until("a tab that went", () => moved > seen);

    // The other tab hangs in a script: the text still arrives, and the next one does not wait for that tab again.
    // (Not before the last question to it has ended: a tab that hangs in the middle of one is not asked anew at all.)
    await until("no question open", () => cdp.pending.size === 0);
    await evaluate("document.getElementById('area').focus(); document.getElementById('area').value = ''", here.sessionId);
    const hangs = evaluate("for (;;) {}", other.sessionId).catch(() => {});
    const real = cdp.send;
    const asked = [];
    cdp.send = function (method, params, sessionId) { if (method === "Target.attachToTarget") asked.push(params.targetId); return real.call(this, method, params, sessionId); };
    try {
      assert.deepEqual([await insert("\u00e4", false, { ...PATIENT, listenMs: 5000 }), await insert("\u00f6")], ["page", "page"]);
      assert.equal(await value("document.getElementById('area')"), "\u00e4\u00f6");
      assert.equal(asked.filter((x) => x === other.targetId).length, 1, "a tab that hangs is waited for once");
    } finally { delete cdp.send; }
    await cdp.send("Runtime.terminateExecution", {}, other.sessionId);
    await hangs;
    // … and is asked again once it has answered the old question.
    await until("the old question", () => cdp.pending.size === 0);
    const press2 = () => { cdp.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: PROBE_KEY, code: PROBE_KEY, windowsVirtualKeyCode: 19 }, other.sessionId).catch(() => {}); };
    await evaluate("document.getElementById('area').focus()", other.sessionId);
    await until("the tab that hung takes a text again", async () => (await insertAtFocus(cdp, { text: "\u00df" }, { ...keyboard, press: press2 }, PATIENT)) === "page");
    assert.equal(await evaluate("document.getElementById('area').value", other.sessionId), "\u00df");
    t.diagnostic(`Chromium ${(await cdp.send("Browser.getVersion")).product}`);
  } finally {
    if (id) closeBrowser(id);
    if (proc) await new Promise((r) => { if (proc.exitCode !== null || proc.signalCode) r(); else proc.once("exit", r); });
    web.closeAllConnections();
    web.close();
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  }
});

// The X side for a browser without a display: what a line of xdotool does to the tab that has the keyboard. Over the gate's own line, which works during a lock, too.
async function pressIn(s, targetId, line) {
  const [, shift, key] = /(shift\+)?(\S+)$/.exec(line);
  const char = /^U[0-9A-F]{4}$/.test(key) ? String.fromCodePoint(parseInt(key.slice(1), 16)) : "";
  const send = (method, params, sessionId) => s.cdp.request(s.cdp.own, method, params, sessionId);
  if (s.cdp.locked && !s.unproven) return; // the last probes, when a lock has its proof: this session would be one too many then
  let sessionId = fingers.get(s);
  if (!s.cdp.owners.has(sessionId)) { // the first key, or a lock has ended it
    ({ sessionId } = await send("Target.attachToTarget", { targetId, flatten: true }));
    fingers.set(s, sessionId);
    await send("Emulation.setFocusEmulationEnabled", { enabled: true }, sessionId);
  }
  const what = { key: char || key, modifiers: shift ? 8 : 0, ...(key === PROBE_KEY ? { code: key, windowsVirtualKeyCode: 19 } : {}) };
  await send("Input.dispatchKeyEvent", { type: char ? "keyDown" : "rawKeyDown", ...what, ...(char ? { text: char } : {}) }, sessionId);
  await send("Input.dispatchKeyEvent", { type: "keyUp", ...what }, sessionId);
}
const fingers = new WeakMap();

test("(d) a browser that is locked in the middle of a text: nothing of it arrives any more, not after the unlock either", { skip: !CHROMIUM ? "Chromium missing" : false }, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-text-"));
  let started = 0;
  const web = http.createServer((q, res) => { if (q.url === "/started") started++; res.writeHead(200, { "Content-Type": "text/html" }); res.end("<!doctype html><textarea id=area></textarea><input id=next>"); });
  await new Promise((r) => web.listen(0, "127.0.0.1", r));
  let id = "", proc = null, press = () => {}, pressing = Promise.resolve();
  const x = await fakeXdotool({ onLine: (line) => { if (line.endsWith(PROBE_KEY)) pressing = pressing.then(() => press(line)).catch(() => {}); } });
  try {
    id = (await ensureUserBrowser({ scopeKey: `test:text:${path.basename(root)}`, profileDir: path.join(root, "profile"), label: "Text", workspaceId: "ws-test" })).id;
    const s = getBrowser(id);
    ({ proc } = s);
    s.display = ":7";
    const viewer = await attachDisplay(id, { send() {}, sendBinary() {}, buffered: () => 0, close() {} });
    const { targetId } = await s.cdp.send("Target.createTarget", { url: `http://127.0.0.1:${web.address().port}/` });
    const over = async (line) => {
      const { sessionId } = await line.send("Target.attachToTarget", { targetId, flatten: true });
      return async (expression) => (await line.send("Runtime.evaluate", { expression, returnByValue: true }, sessionId)).result.value;
    };
    const values = "[area.value, next.value]";
    // The page says that it has begun, and is busy for longer than all of this takes.
    const work = `(() => { const q = new XMLHttpRequest(); q.open("GET", "/started", false); q.send(); const t = performance.now(); while (performance.now() - t < 1500); })()`;
    for (const [what, busy, text, limits] of [
      ["the question where the focus is", `setTimeout(() => ${work})`, { text: "\u00e4", paste: true }, BUSY],
      ["the page is taking a paste", `area.addEventListener("paste", () => ${work}, { once: true })`, { text: "a\u00e4\nb", paste: true }, BUSY],
      ["the same, and nobody waits for its answer", `area.addEventListener("paste", () => ${work}, { once: true })`, { text: "a\u00e4\nb", paste: true }, { ...BUSY, insertMs: 50 }],
      ["the page is taking what was typed, and nobody waits", `area.addEventListener("beforeinput", () => ${work}, { once: true })`, { text: "\u00e4" }, { ...BUSY, insertMs: 50 }],
    ]) {
      const page = await over(s.cdp);
      await until("the page", () => page("document.readyState === 'complete' && !!document.getElementById('next')"));
      const { sessionId } = s.tabs.get(targetId);
      await s.cdp.send("Emulation.setFocusEmulationEnabled", { enabled: true }, sessionId);
      press = (line) => pressIn(s, targetId, line);
      s.textDeadlines = limits;
      await page("area.value = next.value = ''; area.focus()");
      const before = started;
      await page(`void ${busy}`);
      viewer.input({ t: "text", ...text });
      viewer.input({ t: "key", key: "Enter" });
      viewer.input({ t: "text", text: "behind \u00fc", paste: true });
      await until(what, () => started > before);

      const lock = await lockBrowser(id);
      const locked = await over(lock.cdp);
      const [had] = await locked("next.focus(), [area.value]");
      assert.ok(["", text.text].includes(had), `${what}: ${had}`);
      const lines = x.input.length;
      viewer.input({ t: "text", text: "meanwhile" });
      await lock.unlock();

      // The next text goes the same way and arrives, alone: whatever was left would have been there before it.
      await until("its tab again", () => s.tabs.get(targetId).sessionId);
      const again = await over(s.cdp);
      await s.cdp.send("Emulation.setFocusEmulationEnabled", { enabled: true }, s.tabs.get(targetId).sessionId);
      s.textDeadlines = BUSY;
      viewer.input({ t: "text", text: "\u00f6" });
      await until("the next text", async () => (await again(values))[1].includes("\u00f6"));
      assert.deepEqual(await again(values), [had, "\u00f6"], what);
      assert.deepEqual([...new Set(x.input.slice(lines))], [KEY(PROBE_KEY)], `${what}: keys`);
      assert.ok(!x.input.includes(KEY("Return")), `${what}: the key behind it`);
    }
    viewer.close();
  } finally {
    if (id) { getBrowser(id).display = null; closeBrowser(id); }
    await x.end();
    if (proc) await new Promise((r) => { if (proc.exitCode !== null || proc.signalCode) r(); else proc.once("exit", r); });
    web.closeAllConnections();
    web.close();
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  }
});

test("(e) it stops asking a browser that has ended", async () => {
  let pressed = 0;
  const cdp = { ended: () => pressed > 0, send: async (method) => { if (method === "Target.getTargets") return { targetInfos: [] }; throw new Error("closed"); } };
  assert.equal(await inputArrived(cdp, { press: () => { pressed += 1; }, settled: async () => {} }, { ms: 3_600_000 }), false);
  assert.equal(pressed, 1);
});
test("(e) a lock waits until what was typed before it has arrived", { skip: !CHROMIUM ? "Chromium missing" : false }, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-text-"));
  const web = http.createServer((_q, res) => { res.writeHead(200, { "Content-Type": "text/html" }); res.end("<!doctype html><textarea id=area autofocus></textarea>"); });
  await new Promise((r) => web.listen(0, "127.0.0.1", r));
  // The X server's queue: `allowed` lines of it go on to where the focus is, one after the other.
  const waiting = [];
  let allowed = 0, going = false, inChrome = false, s = null, targetId = "", proc = null, held = null;
  const flow = async () => {
    if (going) return;
    going = true;
    while (waiting.length && allowed > 0) { allowed--; const line = waiting.shift(); if (!inChrome) await pressIn(s, targetId, line).catch(() => {}); }
    going = false;
  };
  const allow = (n) => { allowed = n; void flow(); };
  const x = await fakeXdotool({ onLine: (line) => { waiting.push(line); void flow(); } });
  try {
    const { id } = await ensureUserBrowser({ scopeKey: `test:text:${path.basename(root)}`, profileDir: path.join(root, "profile"), label: "Text", workspaceId: "ws-test" });
    s = getBrowser(id);
    ({ proc } = s);
    s.display = ":7";
    const patient = { arriveMs: 600_000 };
    s.textDeadlines = patient;
    const viewer = await attachDisplay(id, { send() {}, sendBinary() {}, buffered: () => 0, close() {} });
    ({ targetId } = await s.cdp.send("Target.createTarget", { url: `http://127.0.0.1:${web.address().port}/` }));
    const read = async (line, expression = "area.value") => {
      const { sessionId } = await line.send("Target.attachToTarget", { targetId, flatten: true });
      try { return (await line.send("Runtime.evaluate", { expression, returnByValue: true }, sessionId)).result.value; } finally { await line.send("Target.detachFromTarget", { sessionId }); }
    };
    await until("the page", () => read(s.cdp, "document.readyState === 'complete' && document.activeElement?.id === 'area'"));
    const settled = () => until("its tabs again", () => [...s.tabs.values()].every((t) => t.sessionId));
    const probes = () => waiting.filter((l) => l.endsWith(PROBE_KEY)).length;
    await settled();

    const nobody = x.calls.length;
    await (await lockBrowser(id)).unlock();
    assert.equal(x.calls.length, nobody, "nobody typed: nothing is pressed");
    await settled();

    viewer.input({ t: "text", text: "abc" });
    await until("pressed", () => waiting.length === 3);
    let handed = false;
    const taking = () => lockBrowser(id).then((l) => { handed = true; held = l; return l; });
    const locking = taking();
    await until("it asks, or is there", () => handed || probes() >= WORD_LENGTH);
    assert.equal(handed, false, "handed over although three keys are still on their way");
    allow(Infinity);
    let lock = await locking;
    assert.equal(await read(lock.cdp), "abc", "all there before the lock is");
    const { targetInfos } = await lock.cdp.send("Target.getTargets");
    assert.ok(!targetInfos.some((t) => t.attached), "its sessions are gone");
    const pressed = x.input.length;
    viewer.input({ t: "text", text: "meanwhile" });
    await lock.unlock();
    await settled();
    assert.equal(x.input.length, pressed, "what is typed during the lock goes nowhere");

    // Nobody hears it: the focus is in Chrome's own interface, until the page in front gets it.
    inChrome = true;
    const request = s.cdp.request;
    s.cdp.request = (who, method, ...rest) => { if (method === "Page.bringToFront") inChrome = false; return request.call(s.cdp, who, method, ...rest); };
    viewer.input({ t: "text", text: "d" });
    lock = await lockBrowser(id);
    assert.deepEqual([inChrome, await read(lock.cdp)], [false, "abc"], "Chrome's own interface had it");
    await lock.unlock();
    delete s.cdp.request;
    await settled();

    // It never arrives: no lock, and the next one asks again although nobody has typed since.
    allow(0);
    s.textDeadlines = { arriveMs: 1_500 };
    viewer.input({ t: "text", text: "e" });
    await until("pressed", () => waiting.length > 0);
    for (const next of ["", ", and the next one asks again"]) await assert.rejects(lockBrowser(id), { code: "BROWSER_BUSY" }, `no lock${next}`);
    await settled();
    // An old probe arrives in front of what was typed after it.
    const old = waiting.length;
    viewer.input({ t: "text", text: "f" });
    await until("behind the old ones", () => waiting.length === old + 1);
    s.textDeadlines = patient;
    handed = false;
    const again = taking();
    await until("it asks, or is there", () => handed || probes() >= old - 1 + WORD_LENGTH);
    allow(old);
    await until("the old ones are through", () => allowed === 0 && !going);
    const asked = probes();
    await until("it asks once more, or is there", () => handed || probes() >= asked + WORD_LENGTH);
    assert.equal(handed, false, `an old probe proves nothing: ${JSON.stringify([old, asked, waiting.map((l) => l.slice(28)), s.unproven])}`);
    allow(Infinity);
    lock = await again;
    assert.equal(await read(lock.cdp), "abcef");
    await lock.unlock();
    await settled();

    // Another tab hangs: its listener never says goodbye, and must not stay attached.
    const { targetId: hung } = await s.cdp.send("Target.createTarget", { url: `http://localhost:${web.address().port}/`, background: true });
    await until("the other tab", () => s.tabs.get(hung)?.sessionId && s.tabs.get(hung).url.includes("localhost"));
    await s.cdp.send("Runtime.evaluate", { expression: "setTimeout(() => { for (;;); }); 1" }, s.tabs.get(hung).sessionId);
    allow(0);
    viewer.input({ t: "text", text: "g" });
    await until("pressed", () => waiting.length === 1);
    handed = false;
    const last = taking();
    await until("it asks, or is there", () => handed || probes() >= WORD_LENGTH);
    allow(Infinity);
    lock = await last;
    assert.equal(await read(lock.cdp), "abcefg");
    await lock.unlock();
    viewer.close();
  } finally {
    allow(Infinity);
    await held?.unlock();
    if (s) { s.display = null; closeBrowser(s.id); }
    await x.end();
    if (proc) await new Promise((r) => { if (proc.exitCode !== null || proc.signalCode) r(); else proc.once("exit", r); });
    web.closeAllConnections();
    web.close();
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  }
});
