// Text typed or pasted into a streamed browser that is no X key line (browser-text.js insertAtFocus, browser-display.js createInput):
// everything beyond printable ASCII, and pastes.
//
// Checked: (a) the input channel — one order for all input, a text for Chrome's own interface goes to `xdotool type` over stdin and
// never as an argument, a closing viewer loses nothing; `xdotool` is a stand-in that reports what it was called with (the real one is
// only in the image; with a display browser-display.test.js (f) goes through it). (b) The verdicts against a scripted CDP. (c) Against REAL
// Chromium: the text arrives complete in a textarea, a password field, an editable element, an iframe and an iframe of another website,
// in the tab the keyboard goes to — while every tab claims the focus —, the page sees nothing of the probe, a page that hangs is
// waited for once.
//
// Counter-tests: `text` back as an argument of `xdotool type` ⇒ (a) "in a process argument" red; without `typing = true` ⇒ (a) hangs at
// "the second probe"; without `moves` ⇒ (a) hangs at "asked again"; close() ending the channel at once ⇒ (a) "the button is released"
// red; without `await channelDone()` ⇒ (a) "overtook" red; no UTF8 in the env, or control characters typed as they are ⇒ (a) red.
// `done ?? "page"` → `done ?? "unknown"` ⇒ (b) "never a second time" red; a failing frame without its own catch ⇒ (b) "vanished" red.
// The first tab instead of the one that heard the probe ⇒ (b), (c) red; the probe not kept from the page ⇒ (c) "the page saw" red;
// frames of the first level only ⇒ (c) "nested iframe" red; no "iframe" in WITH_FIELDS ⇒ (c) "another website" red; without `open` ⇒ (c)
// "waited for once" red; every session ended whether `ready` or not ⇒ (c) hangs at "takes a text again".
//
// Run:  node --test server/backend/test/browser-text.test.js
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { INTERFACE_TEXT_MAX, createInput } from "../electron/server/browser-display.js";
import { PROBE_KEY, insertAtFocus } from "../electron/server/browser-text.js";
import { closeBrowser, ensureUserBrowser, getBrowser, resolveChromium } from "../electron/server/browsers.js";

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
// whole stdin of a `type`, its end.
async function fakeXdotool() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-xdotool-"));
  const log = [];
  const server = net.createServer((c) => {
    let rest = "";
    c.on("error", () => {});
    c.on("data", (d) => {
      rest += d;
      const rows = rest.split("\n");
      rest = rows.pop();
      for (const r of rows) log.push(JSON.parse(r));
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
process.stdin.on("end", () => { tell(channel ? { end: true } : { typed: text }); s.end(); });
`, { mode: 0o755 });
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
  const input = createInput({ display: ":7", insert: (text, press) => { asked.push(text); press(); return new Promise((r) => { arrived = r; }); } });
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
    assert.deepEqual(asked, [UMLAUTS, LINES], "both texts whole, line breaks included");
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
  let where = "elsewhere";
  const input = createInput({ display: ":7", insert: async (text) => { asked.push(text); return where; } });
  try {
    input.send({ t: "text", text: UMLAUTS });
    input.send({ t: "text", text: `one\r\ntwo\t${"y".repeat(INTERFACE_TEXT_MAX)}` });
    input.send({ t: "move", x: 1, y: 1 });
    input.send({ t: "text", text: "z".repeat(65) });
    await until("three typed texts", () => x.input.length === 4);
    assert.deepEqual(x.input, [{ typed: UMLAUTS }, { typed: `one two ${"y".repeat(INTERFACE_TEXT_MAX - 9)}` }, "mousemove 2 2", { typed: "z".repeat(65) }]);
    assert.deepEqual(asked, [UMLAUTS], "the focus is known until a click or a key may have moved it");
    const types = x.calls.filter((c) => c.args[0] === "type");
    assert.deepEqual(types.map((c) => c.args), ["30", "0", "0"].map((d) => ["type", "--clearmodifiers", "--delay", d, "--file", "-"]), "no text in a process argument");
    // The channel is another process: it has carried out everything before a text is typed.
    const at = (from, check) => x.log.findIndex((e, i) => i > from && check(e));
    const move = at(-1, (e) => e.line === "mousemove 2 2"), over = at(move, (e) => e.end), third = at(move, (e) => e.args?.[0] === "type");
    assert.ok(move >= 0 && over > move && third > over, "the typed text overtook the channel");
    for (const c of types) assert.deepEqual([c.lang, c.all, c.display], ["C.UTF-8", "C.UTF-8", ":7"]);
    for (const e of [{ t: "key", key: "Escape" }, { t: "down", x: 1, y: 1, b: 0 }]) {
      const n = asked.length;
      input.send(e);
      input.send({ t: "text", text: "\u00e4" });
      await until("asked again", () => asked.length === n + 1);
    }
    // Nobody could say where the focus is: typed, but asked again with the next text.
    where = "unknown";
    input.send({ t: "key", key: "Escape" });
    input.send({ t: "text", text: "\u00f6" });
    input.send({ t: "text", text: "\u00fc" });
    await until("both typed", () => x.input.at(-1)?.typed === "\u00fc");
    assert.deepEqual(asked.slice(-2), ["\u00f6", "\u00fc"]);
  } finally {
    input.close();
    await until("the button is released and the last channel ended", () => x.input.at(-1) === "mouseup 1" && x.log.at(-1).end);
    await x.end();
  }
});

test("(a) a viewer that leaves while a text is on its way: the text arrives, the button is released, the channel ends", async () => {
  const x = await fakeXdotool();
  let arrived = null;
  const input = createInput({ display: ":7", insert: () => new Promise((r) => { arrived = r; }) });
  try {
    input.send({ t: "down", x: 0, y: 0, b: 0 });
    input.send({ t: "text", text: "\u00e4" });
    input.close();
    input.send({ t: "text", text: "late" });
    arrived("page");
    await until("the channel ended", () => x.log.some((e) => e.end));
    assert.deepEqual(x.input, ["mousemove 0 0", "mousedown 1", "mouseup 1"]);
    assert.equal(x.calls.length, 1);
  } finally { await x.end(); }
});

// A CDP that answers from a table; `never` leaves a question open.
const never = () => new Promise(() => {});
function scriptedCdp(answers) {
  const sent = [];
  const heard = [];
  return {
    sent, press: () => heard.splice(0).forEach((r) => r({ result: { value: true } })),
    send(method, params, sessionId) {
      sent.push(method);
      if (answers[method]) return answers[method](params, sessionId);
      if (method === "Target.getTargets") return Promise.resolve({ targetInfos: [{ type: "page", targetId: "T" }, { type: "service_worker", targetId: "W" }] });
      if (method === "Target.attachToTarget") return Promise.resolve({ sessionId: `S-${params.targetId}` });
      if (method === "Page.getFrameTree") return Promise.resolve({ frameTree: { frame: { id: "F" } } });
      if (method === "Page.createIsolatedWorld") return Promise.resolve({ executionContextId: 1 });
      if (params?.awaitPromise) return new Promise((r) => heard.push(r));
      return Promise.resolve({ result: {} });
    },
  };
}
const SHORT = { listenMs: 20, probeMs: 20, insertMs: 20 };

test("(b) the verdicts: a page that took the text and does not answer never gets it a second time; nobody heard the key; a page could not be asked", async () => {
  const run = async (answers, deadlines = SHORT) => { const c = scriptedCdp(answers); return [await insertAtFocus(c, "t", c.press, deadlines), c.sent]; };
  assert.equal((await run({}))[0], "page");
  assert.equal((await run({ "Input.insertText": never }))[0], "page", "an open dialog behind the text: never a second time");
  assert.equal((await run({ "Input.insertText": () => Promise.reject(new Error("Session with given id not found.")) }))[0], "unknown", "refused: not inserted");
  const silentCdp = scriptedCdp({});
  assert.equal(await insertAtFocus(silentCdp, "t", () => {}, SHORT), "elsewhere");
  assert.ok(!silentCdp.sent.includes("Input.insertText"), "no text into a page that did not hear the key");
  assert.equal(silentCdp.sent.filter((m) => m === "Target.attachToTarget").length, 1, "only what can hold a field is asked");
  // One frame of the page vanished before it could listen, the other answers late: the key waits for it.
  const two = scriptedCdp({
    "Page.getFrameTree": async () => ({ frameTree: { frame: { id: "gone" }, childFrames: [{ frame: { id: "F" } }] } }),
    "Page.createIsolatedWorld": ({ frameId }) => (frameId === "gone" ? Promise.reject(new Error("No frame for given id found")) : new Promise((r) => { setImmediate(r, { executionContextId: 1 }); })),
  });
  assert.equal(await insertAtFocus(two, "t", two.press), "page", "a frame that vanished took the others along");
  assert.equal((await run({ "Page.getFrameTree": never }))[0], "unknown", "a page that does not answer may be the one");
  assert.equal((await run({ "Target.getTargets": () => Promise.reject(new Error("CDP connection closed")) }))[0], "unknown");
});

const FRAME = "<!doctype html><input id=\"f\">";
const page = (port) => `<!doctype html><body>
<textarea id="area"></textarea><input id="secret" type="password"><div id="edit" contenteditable></div>
<iframe id="own" srcdoc="<iframe id=&quot;nested&quot; srcdoc=&quot;<input id='f'>&quot;></iframe>"></iframe>
<iframe id="other" src="http://localhost:${port}/frame"></iframe>
<script>window.keys = []; for (const n of ["keydown", "keyup"]) document.addEventListener(n, (e) => keys.push(n + " " + e.key), true);</script></body>`;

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
    const insert = (text) => insertAtFocus(cdp, text, press);
    const value = (what) => evaluate(`((e) => e.value ?? e.innerText)(${what})`, here.sessionId);
    const NESTED = "document.getElementById('own').contentDocument.getElementById('nested').contentDocument.getElementById('f')";
    for (const [what, field, expected] of [
      ["textarea", "document.getElementById('area')", UMLAUTS + LINES],
      ["password field", "document.getElementById('secret')", UMLAUTS + LINES.replaceAll("\n", " ")],
      ["editable element", "document.getElementById('edit')", UMLAUTS + LINES.replace("\t", " ")], // innerText: as it is drawn
      ["nested iframe", NESTED, UMLAUTS + LINES.replaceAll("\n", " ")],
    ]) {
      await evaluate(`${field}.focus()`, here.sessionId);
      assert.deepEqual([await insert(UMLAUTS), await insert(LINES)], ["page", "page"], what);
      assert.equal(await value(field), expected, what);
    }
    // The iframe of another website: a process of its own, a target of its own. Which of the two iframe targets belongs to this tab: the
    // one that has a focused field once this tab's frame is focused and its field is asked.
    const frames = await Promise.all((await targets("iframe")).map((x) => attach(x.targetId)));
    for (const f of frames) await evaluate("document.getElementById('f').focus()", f);
    await evaluate("document.getElementById('other').focus()", here.sessionId);
    assert.equal(await insert(UMLAUTS), "page");
    const inFrames = await Promise.all(frames.map((f) => evaluate("document.getElementById('f').value", f)));
    assert.deepEqual(inFrames.sort(), ["", UMLAUTS], "an iframe of another website: in the focused one, and only there");
    assert.equal(await evaluate("[document.getElementById('area').value, document.getElementById('secret').value, document.getElementById('edit').innerText].join('')", other.sessionId), "", "nothing in the other tab");
    assert.deepEqual(await evaluate("keys", here.sessionId), [], "the page saw the probe");

    // The key that no page hears: Chrome's own interface has it.
    assert.equal(await insertAtFocus(cdp, "x", () => {}, { probeMs: 50 }), "elsewhere");

    // The other tab hangs in a script: the text still arrives, and the next one does not wait for that tab again.
    await evaluate("document.getElementById('area').focus(); document.getElementById('area').value = ''", here.sessionId);
    const hangs = evaluate("for (;;) {}", other.sessionId).catch(() => {});
    const real = cdp.send;
    const asked = [];
    cdp.send = function (method, params, sessionId) { if (method === "Target.attachToTarget") asked.push(params.targetId); return real.call(this, method, params, sessionId); };
    try {
      assert.deepEqual([await insert("\u00e4"), await insert("\u00f6")], ["page", "page"]);
      assert.equal(await value("document.getElementById('area')"), "\u00e4\u00f6");
      assert.equal(asked.filter((x) => x === other.targetId).length, 1, "a tab that hangs is waited for once");
    } finally { delete cdp.send; }
    await cdp.send("Runtime.terminateExecution", {}, other.sessionId);
    await hangs;
    // … and is asked again once it answers.
    const press2 = () => { cdp.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: PROBE_KEY, code: PROBE_KEY, windowsVirtualKeyCode: 19 }, other.sessionId).catch(() => {}); };
    await evaluate("document.getElementById('area').focus()", other.sessionId);
    await until("the tab that hung takes a text again", async () => (await insertAtFocus(cdp, "\u00df", press2)) === "page");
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
