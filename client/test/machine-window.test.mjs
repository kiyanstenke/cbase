// The window for the machine this app runs on and its doors (client/machine.js, machine/preload.cjs, preload.cjs, the menu), in the shell's main process against the
// fake Electron of shell-harness.mjs. What the desk behind it does is held by machine-connect.test.mjs, what the page shows by machine-page.test.mjs, what
// Chromium refuses by machine-electron.test.mjs.
//
// The promises and what breaks them (each seen red):
//  (1) the page of the server can say one of seven words and gives nothing along. Sabotages: `(...a) =>` with `...a` in the preload; PAGE_ACTIONS not asked ⇒ red.
//  (2) heard is the cbase window, its main frame, the server's origin; on the window's own channel only that window at exactly its file. Sabotages: `senderMay(ev)` out;
//      `ours` always true; PAGE_URL not compared ⇒ red.
//  (3) the window loads its own files and nothing else, opens nothing, goes nowhere, stays out of pictures and over the other windows of the app; beside it the page
//      opens none. Sabotages: the filter; one navigation event; setContentProtection; `above(true)`; `stands()` out of main.js ⇒ red.
//  (4) while it stands the page can raise it and no more: what it shows stays. Sabotage: `build(wanted)` or a new screen in `show` ⇒ red.
//  (5) the menu stops at once: without a window, without a server. Sabotages: `desk.halt()` after `show` with a wait between, or only from the window; `first`
//      not set; the `catch` out; `drop` out of "did-start-loading"; the log over a piece of work ⇒ red.
//  (6) before the server or the app goes, the window goes, with what is half done; with the main window it goes too; a "Stay" of the vault window keeps it. Sabotages:
//      `machineWindow?.leave` out of leaveServerOrigin; `leave` or `ev.defaultPrevented` out of "before-quit" ⇒ red.
//  (7) a folder only for a machine of whoever is signed in here, before the dialog and after it, one at a time. Sabotages: either `isMine` out; `choosing` out ⇒ red.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildWorld, foreignOrigin, foreignSender, loadMainProcess, loadPreload, untilWindow } from "./shell-harness.mjs";
import { VAULT_OPEN_EVERY_MS } from "../shell-rules.js";
import { turns } from "../vault/turns.js";

const CLIENT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const GATEWAY = "http://gateway.test:7719";
const PAGE = pathToFileURL(path.join(CLIENT, "machine", "page.html")).href;
const ACTIONS = ["connect", "allow", "phone", "stop", "start"];
const turnOf = () => new Promise((r) => { setImmediate(r); });

const handClock = () => {
  const c = { at: 0, due: null, now: () => c.at, later: (run, ms) => { c.due = { run, at: c.at + ms }; return c.due; }, stop: (d) => { if (c.due === d) c.due = null; },
    pass(ms) { c.at += ms; if (c.due && c.due.at <= c.at) { const { run } = c.due; c.due = null; run(); } } };
  return c;
};
/** The shell with a desk of the test in place of machine/desk.js: it notes what it is asked. */
async function startClient({ serverUrl = GATEWAY } = {}) {
  const clock = handClock(), told = [];
  const desk = { mine: true, isBusy: false, async call(action, args) { told.push([action, args]); return { ok: true }; }, forPage: async () => ({ installed: true, id: "m1", server: GATEWAY, state: "ok" }),
    async settle() { told.push(["settle"]); }, async halt() { told.push(["halt"]); return { left: [] }; }, async drop() { told.push(["drop"]); desk.isBusy = false; }, busy: () => desk.isBusy, working: () => desk.isBusy, isMine: async () => desk.mine };
  const world = buildWorld({ fakes: { "./browser.js": { installBrowser: () => ({ unregister() {}, destroyAll() { told.push(["browser gone"]); }, forgetMeasurements() {} }) }, "./turns.js": { turns: (o) => turns({ ...o, ...clock }) },
    "./vault/turns.js": { turns: (o) => turns({ ...o, ...clock }) }, "./machine/desk.js": { PAGE_ACTIONS: ACTIONS, createDesk: (o) => { desk.given = o; return desk; } } } });
  const file = path.join(world.paths.appData, "cbase Client", "client-settings.json");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ serverUrl, forwards: [] }));
  await loadMainProcess(path.join(CLIENT, "main.js"), world);
  const win = await untilWindow(world);
  const machine = () => world.window.find((w) => !w.destroyed && w.opts.webPreferences?.preload?.endsWith(path.join("machine", "preload.cjs"))) ?? null;
  const open = async (action = "connect") => { clock.pass(VAULT_OPEN_EVERY_MS); const closed = world.calls("cbase:machine:open", win, action); await turnOf(); return { closed, window: machine() }; };
  const menu = (label) => world.menu.find((m) => m.label === "This Machine").submenu.find((m) => m.label === label).click();
  return { world, win, desk, told, clock, machine, open, menu };
}
const quiet = async (fn) => { const { warn } = console; console.warn = () => {}; try { return await fn(); } finally { console.warn = warn; } };

test("(1) the bridge: seven calls, nothing a page gives along goes on, a refusal is thrown, and a closed window has no word", async () => {
  const load = (answer) => loadPreload(path.join(CLIENT, "preload.cjs"), { location: { protocol: "http:", origin: GATEWAY }, serverUrl: GATEWAY, answer });
  const { exposed, sent } = load(undefined);
  const { machine } = exposed.cbaseShell;
  assert.deepEqual(Object.keys(machine).sort(), [...ACTIONS, "pickFolder", "status"].sort());
  for (const [name, call] of Object.entries(machine)) assert.equal(await call({ pairing: "p", secret: "placeholder", grant: "g" }, "more"), undefined, name);
  assert.deepEqual(sent, [["invoke", "cbase:machine:status"], ["invoke", "cbase:machine:folder"], ...ACTIONS.map((a) => ["invoke", "cbase:machine:open", a])]);
  await assert.rejects(load({ refused: "not here" }).exposed.cbaseShell.machine.connect(), { message: "not here" });
  assert.equal(loadPreload(path.join(CLIENT, "preload.cjs"), { location: { protocol: "https:", origin: "https://other.example.com" }, serverUrl: GATEWAY }).exposed.cbaseShell, undefined);
  const { world, win, machine: standing } = await startClient();
  for (const bad of ["uninstall", "disconnect", "", null, { toString: () => "connect" }]) assert.deepEqual(await world.calls("cbase:machine:open", win, bad), { refused: "no such page" });
  assert.equal(standing(), null);
});

test("(2) who is heard: the page of the server on its three channels, the window's own page on the fourth, and nobody else", () => quiet(async () => {
  const { world, win, open, told } = await startClient();
  for (const [, sender] of [...foreignSender(world, win), ["foreign origin", foreignOrigin(win)]]) for (const [channel, ...args] of [["cbase:machine:status"], ["cbase:machine:folder"], ["cbase:machine:open", "connect"]]) {
    assert.deepEqual(await world.calls(channel, sender, ...args), { refused: "foreign sender" }, channel);
  }
  const { window } = await open();
  assert.deepEqual(await world.calls("cbase:machine:call", window, "look"), { ok: true });
  const before = told.length;
  const frame = { url: PAGE, parent: null };
  for (const sender of [win, { webContents: win.webContents, frame }, { webContents: window.webContents, frame: { url: `${PAGE}?x`, parent: null } }, { webContents: window.webContents, frame: { url: PAGE, parent: frame } }, { webContents: window.webContents, frame: null }])
    for (const action of ["connect", "halt", "boot", "close"]) assert.equal((await world.calls("cbase:machine:call", sender, action)).error.code, "BODY");
  assert.equal(told.length, before);
  assert.equal(window.destroyed, false);
}));

test("(3) the window: its own files only, no second window, no way out, not in pictures, over the others; the page opens none beside it", async () => {
  const { world, win, open } = await startClient();
  assert.equal(win.webContents.openWindow({ url: `${GATEWAY}/gw/admin` }).action, "allow");
  const { window, closed } = await open();
  assert.deepEqual([window.webContents.mainFrame.url, window.contentProtection, window.above, window.opts.parent === win], [PAGE, true, "floating", true]);
  const { sandbox, contextIsolation, nodeIntegration, webviewTag, devTools } = window.opts.webPreferences;
  assert.deepEqual([sandbox, contextIsolation, nodeIntegration, webviewTag, devTools], [true, true, false, false, false]);
  const ses = world.partitions.get("cbase-machine"), asked = (url) => { let r; ses.beforeRequest({ url }, (x) => { r = x.cancel; }); return r; };
  for (const f of ["machine/page.html", "machine/page.js", "machine/page.css", "vault/vault.css"]) assert.equal(asked(pathToFileURL(path.join(CLIENT, f)).href), false, f);
  for (const url of [`${GATEWAY}/x.js`, pathToFileURL(path.join(CLIENT, "main.js")).href, "https://example.com/"]) assert.equal(asked(url), true, url);
  let allowed = null;
  ses.permission(null, "notifications", (x) => { allowed = x; });
  assert.deepEqual([allowed, ses.permissionCheck()], [false, false]);
  assert.equal(window.webContents.openWindow({ url: PAGE }).action, "deny");
  for (const ev of ["will-navigate", "will-frame-navigate", "will-redirect", "will-attach-webview"]) { let held = false; window.webContents.emit(ev, { preventDefault: () => { held = true; } }); assert.ok(held, ev); }
  assert.equal(win.webContents.openWindow({ url: `${GATEWAY}/gw/admin` }).action, "deny");
  assert.deepEqual(world.extern, []);
  world.electron.app.emit("did-resign-active");
  assert.equal(window.above, false, "not over the windows of other apps");
  world.electron.app.emit("did-become-active");
  assert.equal(window.above, "floating");
  world.electron.app.emit("browser-window-blur"); await turnOf(); await turnOf();
  assert.equal(window.above, "floating", "a dialog of the system takes the focus, and the app is in front all the same");
  window.close();
  assert.equal(await closed, undefined);
  assert.equal(win.webContents.openWindow({ url: `${GATEWAY}/gw/admin` }).action, "allow");
});

test("(3) on a system that says nothing of the app as a whole, the focus of its windows counts", async () => {
  const { world, open } = await startClient();
  const { window } = await open();
  world.electron.app.emit("browser-window-blur"); await turnOf(); await turnOf();
  assert.equal(window.above, false);
  world.electron.app.emit("browser-window-focus");
  assert.equal(window.above, "floating");
});

test("(4) while the window stands the page raises it and no more; closed, nothing that still waited opens it again", async () => {
  const { world, win, open, clock, machine } = await startClient();
  const { window } = await open("connect");
  assert.equal((await world.calls("cbase:machine:call", window, "boot")).wanted, "connect");
  const { closed } = await open("stop");
  assert.deepEqual([machine() === window, window.raised, window.webContents.sent], [true, 1, [["cbase:machine:event", "raised", undefined]]]);
  const waiting = world.calls("cbase:machine:open", win, "allow"); // within the two seconds
  await turnOf();
  window.close();
  assert.deepEqual([await closed, await waiting], [undefined, undefined]);
  clock.pass(VAULT_OPEN_EVERY_MS);
  assert.equal(machine(), null);
});

test("(5) the menu stops at once, without a server and without asking; the window tells what came of it", async () => {
  const { world, menu, told, machine } = await startClient({ serverUrl: "" });
  menu("Stop Agents on This Machine");
  assert.ok(told.some(([a]) => a === "halt"), "before anything is drawn");
  const window = machine();
  assert.equal((await world.calls("cbase:machine:call", window, "boot")).wanted, "stopping");
  assert.deepEqual(await world.calls("cbase:machine:call", window, "halted"), { left: [] });
  menu("Stop Agents on This Machine");
  assert.deepEqual([told.filter(([a]) => a === "halt").length, window.webContents.sent.at(-1)], [2, ["cbase:machine:event", "stopping", undefined]]);
});

test("(5) a stop while the window is only just coming up for something else, and one that fails", async () => {
  const { world, menu, desk, told, open } = await startClient();
  const { window } = await open("connect");
  desk.halt = async () => { throw new Error("the disk hums"); };
  menu("Stop Agents on This Machine");
  assert.equal((await world.calls("cbase:machine:call", window, "boot")).wanted, "stopping");
  assert.deepEqual(await world.calls("cbase:machine:call", window, "halted"), { error: { code: null, text: "the disk hums" } });
  // The page is loaded anew: what was half done in it goes. And the log does not push away what is being done.
  told.length = 0;
  window.webContents.emit("did-start-loading");
  assert.deepEqual(told, [["drop"]]);
  desk.isBusy = true;
  window.webContents.sent.length = 0;
  menu("Show Log");
  assert.deepEqual(window.webContents.sent.map(([, event]) => event), ["raised"]);
});

test("(6) another server, the main window, the end of the app: first this window, with what is half done in it", async () => {
  const s = await startClient();
  const go = { server: () => s.world.menu.find((m) => m.label === "Server").submenu[0].click(), app: () => s.world.electron.app.quit(), window: () => s.win.close() };
  const { window, closed } = await s.open();
  s.desk.isBusy = true;
  s.told.length = 0;
  go.server();
  await closed; await turnOf();
  assert.ok(window.destroyed);
  assert.deepEqual(s.told.map(([a]) => a), ["drop", "browser gone"], "what was half done ends before the server goes");
  assert.match(s.win.loaded, /connect\.html$/);
  // Nothing on the screen, but an attempt is still being cleared: the end waits for it.
  s.desk.isBusy = true;
  go.app();
  assert.equal(s.world.electron.app.ended, undefined);
  await turnOf();
  assert.equal(s.world.electron.app.ended, true);
  s.world.electron.app.ended = undefined;
  s.win.loadURL(`${GATEWAY}/`); // back at the server
  const again = await s.open();
  s.told.length = 0;
  go.window();
  await again.closed; await turnOf();
  assert.deepEqual([again.window.destroyed, s.win.destroyed, s.told[0]], [true, true, ["drop"]]);
});

test("(6) a \"Stay\" at the vault window ends the quitting, and this window stays too", async () => {
  const { world, win, open, clock } = await startClient();
  const { window } = await open();
  clock.pass(VAULT_OPEN_EVERY_MS);
  void world.calls("cbase:vault:open", win, { page: "sign-in" });
  await turnOf();
  const vault = world.window.at(-1);
  assert.notEqual(vault, window);
  vault.typed = true;
  world.dialogResponses.push(0);
  world.electron.app.quit();
  await turnOf();
  assert.deepEqual([vault.destroyed, window.destroyed, world.electron.app.ended], [false, false, undefined]);
});

test("(7) a folder: chosen by a person, and only where this machine belongs to whoever is signed in", async () => {
  const { world, win, desk } = await startClient();
  world.dialogResponses.push({ canceled: false, filePaths: ["/somewhere/project"] });
  assert.equal(await world.calls("cbase:machine:folder", win), "/somewhere/project");
  assert.equal(await world.calls("cbase:machine:folder", win), null);
  let answers;
  const { showOpenDialog } = world.electron.dialog;
  world.electron.dialog.showOpenDialog = () => new Promise((r) => { answers = r; });
  const one = world.calls("cbase:machine:folder", win);
  await turnOf();
  assert.equal(await world.calls("cbase:machine:folder", win), null, "one dialog at a time");
  desk.mine = false; // somebody else has signed in while it stood there
  answers({ canceled: false, filePaths: ["/somewhere/project"] });
  assert.equal(await one, null);
  world.electron.dialog.showOpenDialog = showOpenDialog;
  desk.mine = false;
  const asked = world.dialogs.length;
  assert.match((await world.calls("cbase:machine:folder", win)).refused, /not connected/);
  assert.equal(world.dialogs.length, asked);
});

test("the app gives the desk the throwaway home, settles half a connection at its start, and a failing question becomes a word", async () => {
  const { world, win, desk, told } = await startClient();
  assert.deepEqual([desk.given.home, desk.given.ownApp, desk.given.server()], [world.paths.home, process.execPath, GATEWAY]);
  assert.deepEqual(told[0], ["settle"]);
  world.cookies = [{ url: GATEWAY, name: "cbase_gw", value: "one" }, { url: GATEWAY, name: "theme", value: "dark" }];
  assert.equal(await desk.given.account(), "one", "what tells one sign-in from another");
  assert.deepEqual(await world.calls("cbase:machine:status", win), { installed: true, id: "m1", server: GATEWAY, state: "ok" });
  desk.forPage = async () => { throw new Error("ENOENT: /home/ada/secret-folder"); };
  assert.deepEqual(await quiet(() => world.calls("cbase:machine:status", win)), { refused: "It did not work." }, "no folder of the person goes to the page");
});

test("which system this is, nothing here asks: that stands in machine/platform/ of the service", () => {
  for (const f of ["machine.js", ...["desk.js", "program.js", "parts.js", "page.js"].map((n) => path.join("machine", n))]) assert.doesNotMatch(fs.readFileSync(path.join(CLIENT, f), "utf8"), /process\.platform|os\.platform|navigator\.platform|darwin|win32/, f);
});
