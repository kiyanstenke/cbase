// What the window for connected machines shows and which button asks for what (client/machine/page.js), in a DOM (jsdom, from web/) over answers of the test. The
// DOM has no layout: how it looks is not covered here.
//
// SABOTAGE (each seen red): `READ_MS` not asked, "raised" not heard → "a press counts"; the user, the server or the warning out of connectScreen → "before connecting"; `connect`
// called while drawing → the same; markup for text (`innerHTML`) → "text from outside"; the ticks set for everything → "projects"; `here !== turn` out of `route`
// → "an answer that comes late"; the leftovers not named → "what still runs"; `whose` not asked → "somebody else's"; any failed stop shown as nothing, no button while it lasts → "never says that nothing runs"; `booted` not asked → "only just coming up";
// `hung` not shown, no way out at a fault → "a service that hangs"; `at !== turn` out of `press`, `stopped` not asked, no Escape → "stopped, projects"; `untold`, `told`, `removes`
// passed over, "Cancel" kept → "connecting" and "the end is asked about"; a text without its German → translations.test.mjs.
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { DE } from "../machine/i18n-de.js";

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "machine");
const { JSDOM } = createRequire(path.join(DIR, "..", "..", "web", "package.json"))("jsdom");
const turn = () => new Promise((r) => { setImmediate(r); });
const AT = { supported: true, installed: false, id: null, host: "cbase.example.com", base: "https://cbase.example.com", user: "ada", version: "1.2.3", size: 63 * 1048576 };
const HERE = { ...AT, installed: true, id: "m1", server: AT.base, name: "Desk", whose: "mine", service: true, reached: true, stopId: null, grants: [], phones: [], update: null };
const GRANT = { grant: "g1", kind: "project", ref: "project-1", name: "Shop", way: "here", at: 1 };
const CHECK = { tools: [{ name: "git", found: true }], docker: null, claude: { set: false, signedIn: null }, codex: { set: true, signedIn: true }, permissions: [{ id: "documents", state: "unasked" }] };
const PLACES = { name: "Desk", stopped: false, service: true, allowed: [], asked: [{ kind: "project", ref: "project-1", name: "Shop" }], places: [{ ref: "ws", name: "Team", projects: [{ ref: "project-1", name: "Shop" }, { ref: "project-2", name: "Site" }] }] };

/** `answers`: action → its answer, or a function of the arguments. */
async function page(answers, { wanted = "connect", lang = "en" } = {}) {
  const dom = new JSDOM(fs.readFileSync(path.join(DIR, "page.html"), "utf8").replace(/<script[^>]*><\/script>/g, ""), { runScripts: "outside-only", url: "https://window.example.com/" });
  const { window } = dom, { document } = window, listeners = [];
  const p = { window, document, calls: [], now: 0, answers, drawn: [] };
  window.HTMLCanvasElement.prototype.getContext = () => ({ fillRect: (...r) => p.drawn.push(r) });
  Object.defineProperty(window, "performance", { value: { now: () => p.now } });
  window.cbaseMachine = {
    async call(action, args) {
      p.calls.push(args === undefined ? [action] : [action, structuredClone(args)]);
      if (action === "boot" && !p.answers.boot) return { lang, texts: lang === "de" ? DE : null, wanted };
      const a = p.answers[action];
      return structuredClone(await (typeof a === "function" ? a(args) : a ?? { ok: true }));
    },
    onEvent: (fn) => listeners.push(fn),
  };
  p.event = (event, data) => { for (const fn of listeners) fn(event, data); };
  p.idle = async () => { for (let i = 0; i < 20; i++) await turn(); };
  p.text = () => document.getElementById("page").textContent.replace(/\s+/g, " ");
  p.button = (name) => { const b = [...document.querySelectorAll("button")].find((x) => x.textContent === name); assert.ok(b, `no button “${name}”: ${p.text()}`); return b; };
  p.has = (name) => [...document.querySelectorAll("button")].some((x) => x.textContent === name);
  /** After the time a person takes to read. */
  p.press = async (name) => { p.now += 1_000; p.button(name).click(); await p.idle(); };
  p.asked = (action) => p.calls.filter(([a]) => a === action).map(([, args]) => args);
  new vm.Script(fs.readFileSync(path.join(DIR, "page.js"), "utf8"), { filename: "page.js" }).runInContext(dom.getInternalVMContext());
  await p.idle();
  return p;
}

test("before connecting: whose, where, how much, what it lets in, and nothing happens before the button", async () => {
  const p = await page({ look: AT, connect: { connected: true }, check: CHECK });
  for (const text of ["ada", "cbase.example.com", "63 MB", "anyone who takes over the server", "Nothing is allowed yet", "starts it whenever you sign in"]) assert.ok(p.text().includes(text), text);
  assert.deepEqual(p.calls.map(([a]) => a), ["boot", "look"]);
  await p.press("Connect");
  assert.equal(p.asked("connect").length, 1);
  assert.match(p.text(), /This machine is connected.*git ?there.*Docker ?does not run/);
  assert.deepEqual(p.asked("permission"), [], "no question of the system without a press");
  p.answers.permission = { state: "ok" };
  await p.press("Ask");
  assert.deepEqual([p.asked("permission"), p.has("Ask")], [[{ id: "documents" }], false]);
});

test("a press counts only when the screen has stood for a moment: a window can come up under a finger", async () => {
  const p = await page({ look: AT, connect: { connected: true }, check: CHECK });
  p.button("Connect").click();
  await p.idle();
  assert.deepEqual(p.asked("connect"), []);
  p.now = 599; p.button("Connect").click(); await p.idle();
  assert.deepEqual(p.asked("connect"), []);
  p.now = 5_000; p.event("raised"); p.button("Connect").click(); await p.idle();
  assert.deepEqual(p.asked("connect"), [], "raised by the page of the server just now");
  p.now = 5_600; p.button("Connect").click(); await p.idle();
  assert.equal(p.asked("connect").length, 1);
  assert.equal(p.document.activeElement, p.document.body, "and no button has the keyboard by itself");
});

test("connecting: the steps, a cancel, and every reason in words", async () => {
  let done;
  const p = await page({ look: AT, connect: () => new Promise((r) => { done = r; }) });
  await p.press("Connect");
  p.event("step", { step: "load", part: 0.5 });
  assert.equal(p.document.querySelector("progress").value, 0.5);
  p.event("step", { step: "confirm" });
  assert.match(p.text(), /Confirm it in the window of your system/);
  assert.ok(p.has("Cancel"));
  await p.press("Cancel");
  assert.equal(p.asked("cancel").length, 1);
  done({ error: { code: "CANCELLED", text: "" } });
  await p.idle();
  assert.ok(p.has("Connect"), "back at the question");
  const s = await page({ look: AT, connect: () => new Promise((r) => { done = r; }), check: CHECK });
  await s.press("Connect");
  s.event("step", { step: "start" });
  assert.deepEqual([s.has("Cancel"), s.has("Close")], [false, true], "it is connected by now: there is nothing to cancel");
  done({ connected: false });
  await s.idle();
  assert.match(s.text(), /is connected.*has not reached the server yet.*OpenRouter/);
  const q = await page({ look: { ...AT, removes: true }, connect: { error: { code: "NO_AUTOSTART", text: "" }, untold: true } });
  assert.match(q.text(), /Claude Code, Codex and OpenRouter.*sign-ins of Claude Code and Codex are removed now/);
  await q.press("Connect");
  assert.match(q.text(), /Login Items.*Remove the machine in cbase too/);
  for (const code of ["HALF", "UNTOLD", "SIGN_INS", "TOO_MANY"]) { q.answers.connect = { error: { code, text: "" } }; await q.press("Try again"); await q.press("Connect"); assert.doesNotMatch(q.text(), /It did not work/, code); }
  for (const [error, words] of [[{ code: "NOT_CONFIRMED", text: "" }, /not confirmed/], [{ code: "SIGNATURE", text: "" }, /not signed by the people/], [{ code: null, text: "the disk hums" }, /the disk hums/], [{ code: "UNKNOWN", text: "" }, /did not work/]]) {
    p.answers.connect = { error };
    await p.press("Connect");
    assert.match(p.text(), words);
    await p.press("Try again");
  }
});

test("why this machine cannot be connected stands there instead of the button", async () => {
  for (const code of ["SYSTEM", "BROKEN", "NO_SERVER", "ADDRESS", "NOT_ENCRYPTED", "SIGNED_OUT", "NO_ANSWER", "OLD_SERVER", "NO_PACKAGE", "APP_UNSIGNED", "OTHER_SIGNER"]) {
    const p = await page({ look: { ...AT, fault: code } });
    assert.equal(p.has("Connect"), false, code);
    assert.doesNotMatch(p.text(), /It did not work/, code);
  }
});

test("projects: only what was asked for is ticked, what a yes means stands above, and only what is ticked goes on", async () => {
  const p = await page({ look: HERE, places: PLACES, allow: { noted: 1 } }, { wanted: "allow" });
  assert.deepEqual([...p.document.querySelectorAll("input")].map((b) => b.checked), [false, true, false]);
  assert.match(p.text(), /anyone who takes over the server/);
  p.document.querySelectorAll("input")[1].checked = false;
  await p.press("Allow");
  assert.match(p.text(), /at least one project/);
  assert.deepEqual(p.asked("allow"), []);
  p.document.querySelectorAll("input")[2].checked = true;
  await p.press("Allow");
  assert.deepEqual(p.asked("allow"), [{ chosen: [{ kind: "project", ref: "project-2" }] }]);
  assert.equal(p.asked("close").length, 1, "the page of the server waits for it");
});

test("an iPhone: the code is drawn with its quiet zone, and is gone with a cancel", async () => {
  let done;
  const p = await page({ look: HERE, phone: () => new Promise((r) => { done = r; }) }, { wanted: "phone" });
  const code = p.document.getElementById("code");
  assert.equal(code.hidden, true);
  p.event("code", { rows: [[true, false], [false, true]], until: Date.UTC(2026, 0, 1) });
  assert.deepEqual([code.hidden, code.width, p.drawn], [false, 80, [[0, 0, 80, 80], [32, 32, 8, 8], [40, 40, 8, 8]]]);
  done({ phone: "Ada's iPhone" });
  await p.idle();
  assert.match(p.text(), /Ada's iPhone may now approve/);
  assert.equal(p.document.getElementById("code"), null);
});

test("what still runs after a stop is named; the menu's stop is only told of", async () => {
  const p = await page({ look: HERE, halt: { left: ["node (17)"], sure: false, silent: true, noted: true } }, { wanted: "stop" });
  assert.deepEqual(p.asked("halt"), []);
  await p.press("Stop");
  assert.match(p.text(), /Stopped, but for some.*node \(17\).*Docker does not answer.*cannot show everything/);
  const menu = await page({ halted: { left: [], sure: true, silent: false, noted: false } }, { wanted: "stopping" });
  assert.match(menu.text(), /The agents are stopped.*could not be written down/);
  assert.deepEqual(menu.calls.map(([a]) => a), ["boot", "halted"]);
});

test("the stop never says that nothing runs unless that was looked at, can always be left, and can be tried again", async () => {
  const p = await page({ halted: { error: { code: "MISSING", text: "" } }, halt: { left: [], ended: true, sure: true, silent: false, noted: true } }, { wanted: "stopping" });
  assert.match(p.text(), /It could not be stopped/);
  await p.press("Try again");
  assert.match(p.text(), /The agents are stopped.*did not answer, so it was ended too/);
  for (const code of ["NOT_CONNECTED", "SILENT", null]) assert.match((await page({ halted: { error: { code, text: "x" } } }, { wanted: "stopping" })).text(), /It could not be stopped/, String(code));
  assert.match((await page({ halted: { error: { code: "NOTHING", text: "" } } }, { wanted: "stopping" })).text(), /No service of cbase was found/);
  let done;
  const slow = await page({ halted: () => new Promise((r) => { done = r; }) }, { wanted: "stopping" });
  assert.match(slow.text(), /Stopping.*goes on when this window is closed/);
  await slow.press("Close");
  assert.equal(slow.asked("close").length, 1);
  done({ left: [], sure: true, noted: true });
});

test("the menu's stop is told of also when this window was only just coming up for something else", async () => {
  let boot;
  const p = await page({ look: AT, boot: () => new Promise((r) => { boot = r; }), halted: { left: [], sure: true, noted: true } });
  p.event("stopping"); await p.idle();
  boot({ lang: "en", texts: null, wanted: "connect" }); await p.idle();
  assert.match(p.text(), /The agents are stopped/);
});

test("a service that hangs, a server that is away: said as what it is, with the way out beside it", async () => {
  const hung = await page({ look: { ...HERE, service: false, hung: true, reached: false } });
  assert.match(hung.text(), /The service does not answer.*may still run/);
  assert.ok(hung.has("Stop the agents") && hung.has("Start it anew") && hung.has("Disconnect"));
  const away = await page({ look: { ...HERE, reached: false, whose: null } });
  assert.match(away.text(), /The server is not reached.*projects cannot be chosen right now/);
  const broken = await page({ look: { ...AT, installed: true, fault: "BROKEN" } });
  await broken.press("Remove from this machine");
  assert.match(broken.text(), /Remove cbase from this machine\?/);
});

test("stopped, projects cannot be chosen: first the agents may run again; and a refusal that comes late stands on no other screen", async () => {
  const p = await page({ look: HERE, places: { ...PLACES, stopped: true } }, { wanted: "allow" });
  assert.match(p.text(), /Let agents run on this machine again\?/);
  let late;
  p.answers.begin = () => new Promise((r) => { late = r; });
  await p.press("Let them run");
  p.answers.log = { entries: [], whole: true };
  p.event("log"); await p.idle();
  late({ error: { code: "NOT_CONFIRMED", text: "" } }); await p.idle();
  assert.doesNotMatch(p.text(), /not confirmed/);
  p.window.dispatchEvent(new p.window.KeyboardEvent("keydown", { key: "Escape" }));
  assert.equal(p.asked("close").length, 1);
});

test("somebody else's connection: told whose, no projects and no iPhone, but the stop and the end", async () => {
  for (const wanted of ["connect", "allow", "phone"]) {
    const p = await page({ look: { ...HERE, whose: "other", user: "bob", server: "https://other.example.com" } }, { wanted });
    assert.match(p.text(), /belongs to bob on other\.example\.com/);
    assert.deepEqual(["Choose projects", "Add an iPhone", "Stop the agents", "Disconnect"].map(p.has), [false, false, true, true], wanted);
    assert.deepEqual(p.asked("places"), []);
  }
});

test("the end is asked about once more, and says what goes and what stays", async () => {
  const p = await page({ look: { ...HERE, grants: [GRANT] }, uninstall: { stays: ["/home/ada/cbase/shop"], told: false, docker: true, signedOut: false }, takeBack: { left: [], silent: false } });
  await p.press("Take back");
  assert.deepEqual(p.asked("takeBack"), [{ grant: "g1" }]);
  await p.press("Remove from this machine");
  assert.deepEqual(p.asked("uninstall"), []);
  assert.match(p.text(), /sign-ins of Claude Code and Codex made for it are deleted/);
  await p.press("Remove");
  assert.match(p.text(), /What stays.*\/home\/ada\/cbase\/shop.*keep in Docker.*could not be removed.*Remove the machine in cbase too/);
  const q = await page({ look: HERE, disconnect: { left: [], sure: true, silent: false, told: false, signIns: "stay" }, uninstall: { error: { code: "LEFT", text: "x", names: ["node (17)"] } } });
  await q.press("Disconnect");
  assert.match(q.text(), /sign-ins made for cbase stay on this machine/);
  const box = q.document.querySelector("input");
  assert.equal(box.checked, false);
  box.checked = true;
  await q.press("Disconnect");
  assert.deepEqual(q.asked("disconnect"), [{ signOut: true }]);
  assert.match(q.text(), /are still on this machine.*Remove the machine in cbase too/);
  const r = await page({ look: HERE, uninstall: q.answers.uninstall }, { lang: "de" });
  await r.press(DE["Remove from this machine"]);
  await r.press(DE.Remove);
  assert.ok(r.text().includes(DE["This machine is disconnected, but not removed yet, because something still runs: {names}"].replace("{names}", "node (17)")));
});

test("text from outside stays text, and an answer that comes late draws over nothing", async () => {
  const evil = '<img src=x onerror="alert(1)"><b>Allowed</b>';
  const p = await page({ look: { ...HERE, name: evil, grants: [{ ...GRANT, name: evil }] } });
  assert.deepEqual([p.document.querySelectorAll("img, b").length, p.text().includes("<b>Allowed</b>")], [0, true]);
  let late;
  p.answers.look = () => new Promise((r) => { late = r; });
  p.answers.log = { entries: [{ at: 1, text: "run agent" }], whole: false };
  p.now += 1_000; p.button("Stop the agents").click(); await p.idle();
  p.now += 1_000; p.button("Cancel").click(); await p.idle();
  p.event("log"); await p.idle();
  late(HERE); await p.idle();
  assert.match(p.text(), /What ran here.*changed or damaged.*run agent/);
});

test("in German every word of it is German", async () => {
  const p = await page({ look: AT }, { lang: "de" });
  for (const text of ["Connect this machine to cbase?", "What runs here runs as you: it can read and change what you can.", "Connect"]) assert.ok(p.text().includes(DE[text]) && !p.text().includes(text), text);
  assert.equal(p.document.documentElement.lang, "de");
});
