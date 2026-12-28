// The window of the vault and its two doors (client/vault/window.js, preload.cjs), in the shell's main process against the fake Electron of
// shell-harness.mjs. What the page looks like and whether Chromium keeps to the policy is not covered here (client/README.md, "The vault
// window", says how to look at it).
//
// The promises and what breaks them (each seen red):
//  (1) the server's page may name one of eight pages and what it is about (a request; a login or a place; a place and with it a website; a browser and its offer to save), nothing else, and learns only that the
//      window is closed. Sabotages: `.then(() => undefined)` out of preload.cjs; `vaultPageRequest` lets every page through, takes `entryId`
//      beside `place`, passes the whole `place` on, takes any text for a `site`, or an offer with one of its two ids ⇒ red. `pages` of the bridge are the pages of the shell. Sabotage: one name out ⇒ red.
//  (2) `cbase:vault:call` hears this window's main frame at exactly this file. Sabotages: `frame.url === pageUrl` or `ours === true` out of
//      vaultSenderAllowed ⇒ red.
//  (3) the page loads its own files and nothing else, goes nowhere, opens nothing, and stays out of pictures of the screen. Sabotages:
//      the filter of onBeforeRequest; setContentProtection; one of the navigation events ⇒ red.
//  (4) the requests go to the stored server with the session of the app, never on to a redirect. Sabotage: `redirect: "error"` out ⇒ red.
//  (5) screen lock, sleep and another user lock the vault; another server closes the window; after a sleep the deadlines
//      are looked at by the clock. Sabotages: one event out of a list; `clipboard.wake()` or `vault?.wake()` out ⇒ red.
//  (6) the packed app takes no debugging port. Sabotage: the line in main.js ⇒ red. It does not start with a switch that lets another
//      program read along, and forgets SSLKEYLOGFILE. Sabotages: app.exit out; one switch out of the list; the `delete` out ⇒ red.
//  (7) the page of the server cannot read the clipboard while a value of the vault may stand there. Sabotages: `clipboardRefused` out of
//      one of the two handlers ⇒ red.
//  (8) a request raises an open window and leaves the keyboard where it is; closing over something typed asks. Sabotages: `win.focus()` for
//      moveTop; the "will-prevent-unload" line out ⇒ red.
//  (9) whatever would take the window away asks it first: its own button, the main window, the end of the app, another server. After "Stay"
//      nothing has changed. Sabotages: `win.destroy()` for `win.close()` in the page's "close" or in leave; the "close" line of the main
//      window out; "before-quit" without leave; `go()` in leaveServerOrigin before the answer; `goOn = []` out ⇒ red.
// (10) after the account was deleted the main window loads the server's page anew, which shows the sign-in. Sabotage: `accountGone` out of
//      window.js ⇒ red.
// (11) copies of another browser's data that a crash left behind are gone after the next start, and only those; the way to Full Disk Access is one fixed address no page
//      has a say in. Sabotages: `sweep(work)` out; the folder of the app itself as `work`; an address out of the arguments ⇒ red.
//
// (11) the page of the server brings the window up or turns it at most every two seconds: at once the first time, then the latest wish at the end
//      of them; once the window is closed, nothing that still waited opens it again. Sabotages: `asked.ask(wanted)` replaced by its `go`;
//      `asked.drop()` out of "closed"; the first wish kept instead of the latest ⇒ red.
// (12) a click on the chip at a form of the native browser brings up "fill" or "keep" at once and with the keyboard, and the page of the server has no word for it; what the browser knows of the vault
//      is no more than a chip needs. Sabotages: "fill" into VAULT_PAGES; `asked.ask` for `turnTo`; `win?.focus()` out; `kept = null` for an unknown answer out; `logins.forget()` out of "closed";
//      the whole entry in `known` ⇒ red.
// (13) an imported website that was taken out on the server goes out of this app's browser: when its page says that something was taken out, and when the browser of that place opens; the window and that look
//      share one memory. Sabotages: `imported()?.settle()` out of the handler; `senderMay` out of it; `logins?.opened?.(scope)` out of browser.js; a memory per window ⇒ red.
//
// Run:  node --test client/test/vault-window.test.mjs
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildWorld, foreignOrigin, foreignSender, loadMainProcess, loadPreload, untilWindow } from "./shell-harness.mjs";
import { clipboardRefused, REFUSED_SWITCHES, VAULT_OPEN_EVERY_MS, VAULT_PAGES, vaultPageRequest, vaultSenderAllowed } from "../shell-rules.js";
import { turns } from "../vault/turns.js";

const CLIENT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const GATEWAY = "http://gateway.test:7719";
const PAGE = pathToFileURL(path.join(CLIENT, "vault", "vault.html")).href;
const REQUEST = "request-000000000001";
const read = (...p) => fs.readFileSync(path.join(CLIENT, ...p), "utf8");

/** The clock of `turns`: it goes on when the test says so. */
const handClock = () => {
  const c = { at: 0, due: null, now: () => c.at, later: (run, ms) => { c.due = { run, at: c.at + ms }; return c.due; }, stop: (d) => { if (c.due === d) c.due = null; },
    pass(ms) { c.at += ms; if (c.due && c.due.at <= c.at) { const { run } = c.due; c.due = null; run(); } } };
  return c;
};
async function startClient(more = {}) {
  const clock = handClock();
  const world = buildWorld({ fakes: { "./browser.js": { installBrowser: () => ({ unregister() {}, destroyAll() {}, forgetMeasurements() {} }) }, "./turns.js": { turns: (o) => turns({ ...o, ...clock }) } }, ...more });
  const file = path.join(world.paths.appData, "cbase Client", "client-settings.json");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ serverUrl: GATEWAY, forwards: [] }));
  await loadMainProcess(path.join(CLIENT, "main.js"), world);
  const win = await untilWindow(world);
  /** Asks like the page of the server; the window, and the promise the page holds. */
  const open = async (asked, storm = false) => { if (!storm) clock.pass(VAULT_OPEN_EVERY_MS); const n = world.window.length, closed = world.calls("cbase:vault:open", win, asked); return { closed, vault: world.window.length > n ? world.window.at(-1) : null }; };
  return { world, win, open, clock };
}
const quiet = async (fn) => { const { warn } = console, lines = []; console.warn = (...a) => lines.push(a.join(" ")); try { await fn(lines); } finally { console.warn = warn; } };

test("(1) the server's page: eight pages, a request only for one of them, and nothing else is taken over", () => {
  assert.deepEqual(VAULT_PAGES, ["sign-in", "setup", "logins", "import", "confirm", "password", "delete-account", "keep"]);
  for (const page of ["password", "delete-account"]) assert.deepEqual([vaultPageRequest({ page }), vaultPageRequest({ page, requestId: REQUEST })], [{ page, requestId: null }, null]);
  assert.deepEqual(vaultPageRequest({ page: "logins", text: "x" }), { page: "logins", requestId: null });
  assert.deepEqual(vaultPageRequest({ page: "confirm", requestId: REQUEST }), { page: "confirm", requestId: REQUEST });
  // An offer to save: both ids, in their form, and not a word of what it is about.
  const offer = { page: "keep", browserId: "br-1", offerId: REQUEST };
  assert.deepEqual(vaultPageRequest({ ...offer, text: "https://evil.example.net", username: "x" }), { page: "keep", requestId: null, browserId: "br-1", offerId: REQUEST });
  for (const wrong of [{ offerId: undefined }, { browserId: undefined }, { browserId: "../x" }, { offerId: "short" }, { requestId: REQUEST }, { site: "example.com" }, { offerId: [REQUEST] }]) assert.equal(vaultPageRequest({ ...offer, ...wrong }), null, JSON.stringify(wrong));
  assert.equal(vaultPageRequest({ page: "confirm", requestId: REQUEST, offerId: REQUEST }), null);
  const place = { kind: "project", id: "p1" }, entryId = "00000000-0000-4000-8000-000000000001";
  assert.deepEqual(vaultPageRequest({ page: "logins", entryId }), { page: "logins", requestId: null, entryId });
  assert.deepEqual(vaultPageRequest({ page: "logins", place: { ...place, name: "Pay here", workspaceId: "w1" }, entryId: null }), { page: "logins", requestId: null, place });
  assert.deepEqual(vaultPageRequest({ page: "logins", place: { kind: "workspace", id: "w.1:a_b-c" } }).place, { kind: "workspace", id: "w.1:a_b-c" });
  for (const wrong of [{ entryId, place }, { entryId: "x" }, { entryId: `${entryId}\n` }, { entryId: { toString: () => entryId } }, { place: "p1" }, { place: { kind: "all", id: "" } }, { place: { kind: "project" } }, { place: { kind: "project", id: "" } },
    { place: { kind: "project", id: "a b" } }, { place: { kind: "project", id: "x".repeat(129) } }, { place: { kind: "project", id: ["p1"] } }, { place, requestId: REQUEST }]) assert.equal(vaultPageRequest({ page: "logins", ...wrong }), null, JSON.stringify(wrong));
  for (const page of ["sign-in", "setup", "password", "delete-account"]) for (const more of [{ entryId }, { place }]) assert.equal(vaultPageRequest({ page, ...more }), null);
  assert.equal(vaultPageRequest({ page: "confirm", requestId: REQUEST, entryId }), null);
  assert.deepEqual(vaultPageRequest({ page: "import" }), { page: "import", requestId: null });
  for (const site of ["example.com", "a-b.example.co.uk", "localhost", "127.0.0.1", "[::1]", "xn--mnchen-3ya.example"]) assert.deepEqual(vaultPageRequest({ page: "import", place, site }), { page: "import", requestId: null, place, site });
  assert.deepEqual(vaultPageRequest({ page: "import", place: { ...place, name: "Pay here" } }), { page: "import", requestId: null, place });
  for (const site of ["https://example.com", "Example.com", "example.com/x", "a b", "", "example.com\n", ".example.com", "example..com", "x".repeat(254), 7, { toString: () => "example.com" }]) assert.equal(vaultPageRequest({ page: "import", place, site }), null, String(site));
  for (const more of [{ entryId }, { requestId: REQUEST }, { place: "p1" }]) assert.equal(vaultPageRequest({ page: "import", ...more }), null);
  for (const page of ["logins", "sign-in", "setup", "password", "delete-account"]) assert.equal(vaultPageRequest({ page, site: "example.com" }), null, page);
  for (const wrong of [null, undefined, "logins", {}, { page: "admin" }, { page: "confirm" }, { page: "confirm", requestId: "short" }, { page: "confirm", requestId: `${REQUEST}/../x` }, { page: "confirm", requestId: { toString: () => REQUEST } },
    { page: "logins", requestId: REQUEST }, { page: ["logins"] }, { page: "toString" }]) assert.equal(vaultPageRequest(wrong), null, JSON.stringify(wrong));
});

test("(1) the bridge: `vault.open` and the pages it knows, and its promise carries no value whatever the main process answers", async () => {
  const { exposed, sent } = loadPreload(path.join(CLIENT, "preload.cjs"), { location: { protocol: "http:", origin: GATEWAY }, serverUrl: GATEWAY, answer: { password: "placeholder" } });
  assert.deepEqual(Object.keys(exposed.cbaseShell.vault), ["open", "pages", "importsChanged"]);
  assert.deepEqual([...exposed.cbaseShell.vault.pages], [...VAULT_PAGES], "the web asks here what this app can open");
  assert.equal(await exposed.cbaseShell.vault.open({ page: "logins" }), undefined);
  assert.deepEqual(sent.at(-1), ["invoke", "cbase:vault:open", { page: "logins" }]);
  await exposed.cbaseShell.vault.open({ page: "confirm", requestId: REQUEST, text: "x" });
  assert.deepEqual(sent.at(-1), ["invoke", "cbase:vault:open", { page: "confirm", requestId: REQUEST }]);
  await exposed.cbaseShell.vault.open({ page: "keep", browserId: "br-1", offerId: REQUEST, username: "x" });
  assert.deepEqual(sent.at(-1), ["invoke", "cbase:vault:open", { page: "keep", browserId: "br-1", offerId: REQUEST }]);
  await exposed.cbaseShell.vault.open({ page: "logins", place: { kind: "workspace", id: "w1" }, text: "x" });
  assert.deepEqual(sent.at(-1), ["invoke", "cbase:vault:open", { page: "logins", place: { kind: "workspace", id: "w1" } }]);
  await exposed.cbaseShell.vault.open({ page: "import", place: { kind: "workspace", id: "w1" }, site: "example.com", text: "x" });
  assert.deepEqual(sent.at(-1), ["invoke", "cbase:vault:open", { page: "import", place: { kind: "workspace", id: "w1" }, site: "example.com" }]);
  exposed.cbaseShell.vault.importsChanged("example.com");
  assert.deepEqual(sent.at(-1), ["send", "cbase:vault:imports"], "it says which one");
  // The window's own bridge knows the server's page as little as that one knows it.
  const own = loadPreload(path.join(CLIENT, "vault", "preload.cjs"), { location: { protocol: "file:", origin: "null" } });
  assert.deepEqual([Object.keys(own.exposed), Object.keys(own.exposed.cbaseVault).sort()], [["cbaseVault"], ["call", "onEvent"]]);
});

test("(1) open and close: one window for everything, every promise ends with it and without a value; a wrong wish opens nothing", () => quiet(async (warnings) => {
  const { world, win, open } = await startClient();
  try {
    for (const wrong of [{ page: "admin" }, { page: "confirm" }, null]) { const r = await open(wrong); assert.equal(r.vault, null); assert.equal(await r.closed, undefined); }
    assert.equal(warnings.length, 3);
    const first = await open({ page: "logins" });
    assert.ok(first.vault);
    let over = 0;
    const second = await open({ page: "confirm", requestId: REQUEST });
    assert.equal(second.vault, null, "a second window");
    assert.deepEqual(first.vault.webContents.sent.at(-1), ["cbase:vault:event", "open", { page: "confirm", requestId: REQUEST }]);
    const both = Promise.all([first.closed, second.closed].map((p) => p.then((v) => { over++; return v; })));
    await new Promise((r) => setImmediate(r));
    assert.equal(over, 0, "the promise ended before the window");
    assert.deepEqual(await world.calls("cbase:vault:call", first.vault, "close"), { ok: true });
    assert.deepEqual(await both, [undefined, undefined]);
    assert.ok((await open({ page: "logins" })).vault, "it does not open again");
    assert.ok(!win.webContents.sent.some(([c]) => /vault/.test(c)), "the server's page was sent something about the vault");
  } finally { world.cleanUp(); }
}));

test("(11) a storm of wishes: one now, the latest after two seconds, none once the window is closed", () => quiet(async () => {
  const { world, open, clock } = await startClient(), place = (id) => ({ page: "logins", place: { kind: "project", id } });
  try {
    const { vault, closed } = await open(place("p1")), shown = () => vault.webContents.sent.filter(([, event]) => event === "open").map(([, , x]) => x.place.id);
    for (const id of ["p2", "p3", "p4"]) await open(place(id), true);
    assert.deepEqual(shown(), []);
    clock.pass(VAULT_OPEN_EVERY_MS - 1);
    assert.deepEqual(shown(), []);
    clock.pass(1);
    assert.deepEqual(shown(), ["p4"], "the latest, once");
    const last = await open(place("p5"), true), n = world.window.length;
    await world.calls("cbase:vault:call", vault, "close");
    assert.deepEqual(await Promise.all([closed, last.closed]), [undefined, undefined]);
    clock.pass(VAULT_OPEN_EVERY_MS);
    assert.deepEqual([shown(), world.window.length], [["p4"], n], "whoever closes the window has it closed");
    assert.ok((await open(place("p6"))).vault, "it opens again when somebody asks later");
  } finally { world.cleanUp(); }
}));

test("(2) who may speak for the window: its main frame at exactly its file", () => quiet(async (warnings) => {
  const main = { url: PAGE, parent: null };
  assert.equal(vaultSenderAllowed({ ours: true, frame: main }, PAGE), true);
  for (const wrong of [{ ours: false, frame: main }, { ours: 1, frame: main }, { ours: true, frame: null }, { ours: true, frame: { url: PAGE, parent: main } }, { ours: true, frame: { url: `${PAGE}#x`, parent: null } },
    { ours: true, frame: { url: PAGE.replace("vault.html", "other.html"), parent: null } }, { ours: true, frame: { url: GATEWAY, parent: null } }, {}, undefined]) assert.equal(vaultSenderAllowed(wrong, PAGE), false, JSON.stringify(wrong));
  assert.equal(vaultSenderAllowed({ ours: true, frame: { url: "", parent: null } }, ""), false);
  const { world, win, open } = await startClient();
  try {
    const no = { ok: false, code: "BODY" };
    assert.deepEqual(await world.calls("cbase:vault:call", win, "boot"), no, "without a window");
    const { vault } = await open({ page: "logins" });
    const others = [...foreignSender(world, vault), ["foreign origin", foreignOrigin(vault)], ["server's page", win], ["the server's window at the vault's address", { webContents: win.webContents, frame: main }]];
    for (const [name, sender] of others) for (const action of ["boot", "state", "close"]) assert.deepEqual(await world.calls("cbase:vault:call", sender, action), no, `${action} ← ${name}`);
    assert.equal(vault.destroyed, false);
    assert.ok(warnings.length >= others.length);
    for (const [name, sender] of [...foreignSender(world, win), ["the vault's window", vault]]) assert.equal(await world.calls("cbase:vault:open", sender, { page: "logins" }), undefined, name);
    world.language = "de";
    const boot = await world.calls("cbase:vault:call", vault, "boot");
    assert.deepEqual([boot.page, boot.lang, boot.texts.Password, boot.server], ["logins", "de", "Passwort", { url: GATEWAY, host: "gateway.test:7719", encrypted: false }]);
    world.language = "<script>";
    assert.deepEqual([(await world.calls("cbase:vault:call", vault, "boot")).lang], ["en"], "a language nobody knows was taken over");
  } finally { world.cleanUp(); }
}));

test("(3) the window: its files and nothing else, no way out, left out of pictures of the screen", async () => {
  const { world, open } = await startClient();
  try {
    const { vault } = await open({ page: "logins" });
    const { webPreferences: w } = vault.opts, ses = world.partitions.get("cbase-vault");
    assert.deepEqual([w.sandbox, w.contextIsolation, w.nodeIntegration, w.webviewTag, w.devTools, w.spellcheck, w.session === ses], [true, true, false, false, false, false, true]);
    assert.equal([...world.partitions.keys()].some((k) => k.startsWith("persist:")), false);
    assert.equal(vault.contentProtection, true);
    const cancelled = (url) => { let r = null; ses.beforeRequest({ url }, (x) => { r = x.cancel; }); return r; };
    const html = read("vault", "vault.html"), named = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1]);
    assert.ok(named.length >= 6);
    for (const f of ["vault.html", ...named]) assert.equal(cancelled(new URL(f, PAGE).href), false, f);
    for (const url of [GATEWAY, `${GATEWAY}/gw/info`, "https://evil.example.net/x.js", new URL("vault.js", PAGE).href, `${PAGE}?x`, "file:///etc/passwd", "ws://evil.example.net", "data:text/html,x"]) assert.equal(cancelled(url), true, url);
    let granted = null;
    ses.permission({}, "media", (r) => { granted = r; });
    assert.deepEqual([granted, ses.permissionCheck()], [false, false]);
    assert.deepEqual(vault.webContents.openWindow({ url: "https://example.com" }), { action: "deny" });
    for (const ev of ["will-navigate", "will-frame-navigate", "will-redirect", "will-attach-webview"]) { let held = false; vault.webContents.emit(ev, { preventDefault() { held = true; } }); assert.ok(held, ev); }
    const policy = /http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(html)[1].split(";").map((s) => s.trim());
    for (const rule of ["default-src 'none'", "base-uri 'none'", "form-action 'none'", "script-src 'self'", "style-src 'self'", "require-trusted-types-for 'script'"]) assert.ok(policy.includes(rule), rule);
    assert.ok(!/unsafe|https?:|\*/.test(policy.join()), policy.join("; "));
    assert.ok(!/<script(?![^>]*src=)|\son\w+=|style=/.test(html), "something inline in the page");
  } finally { world.cleanUp(); }
});

test("(4) the requests of the window: the stored server, the app's session, no redirect, its own name", async () => {
  const { world, open } = await startClient();
  try {
    const asked = [];
    world.electron.net.request = (o) => {
      const r = new EventEmitter(), head = {};
      return Object.assign(r, { setHeader(k, v) { head[k] = v; }, abort() {}, end(body) {
        asked.push({ ...o, head, body });
        setImmediate(() => { const res = Object.assign(new EventEmitter(), { statusCode: 200 }); r.emit("response", res); res.emit("data", Buffer.from('{"gateway":true,"authenticated":false}')); res.emit("end"); });
      } });
    };
    const { vault } = await open({ page: "logins" });
    assert.deepEqual(await world.calls("cbase:vault:call", vault, "state"), { ok: false, code: "SIGNED_OUT", setup: false });
    const [{ url, method, useSessionCookies, redirect, head }] = asked;
    assert.deepEqual([url, method, useSessionCookies, redirect, head["x-cbase-client"]], [`${GATEWAY}/gw/info`, "GET", true, "error", "mac/9.8.7-fake; api=3"]);
  } finally { world.cleanUp(); }
});

test("(5) the screen locks, the Mac sleeps, another user comes: the vault locks; without a window nothing happens", async () => {
  const { world, open } = await startClient();
  try {
    const { powerMonitor } = world.electron, events = ["lock-screen", "suspend", "user-did-resign-active"];
    for (const ev of events) powerMonitor.emit(ev);
    const { vault, closed } = await open({ page: "logins" });
    // What a lock does stands in vault-desk.test.mjs (4); here that every event reaches it: the helper of an open prompt is stopped.
    const window = read("vault", "window.js");
    assert.match(window, /for \(const ev of \["lock-screen", "suspend", "user-did-resign-active"\]\) powerMonitor\.on\(ev, \(\) => vault\?\.lock\("screen"\)\);/);
    for (const ev of events) assert.equal(powerMonitor.handler.get(ev)?.length, 1, ev);
    vault.close();
    await closed;
    for (const ev of events) powerMonitor.emit(ev);
  } finally { world.cleanUp(); }
});

test("(5) the Mac wakes up: what ran out while no timer ran ends at once, vault and clipboard", async () => {
  let woken = 0;
  const { world, open } = await startClient({ fakes: { "./browser.js": { installBrowser: () => ({ unregister() {}, destroyAll() {}, forgetMeasurements() {} }) }, "./helper.js": { vaultHelper: () => ({ stop() {}, state: async () => "none" }), vaultClipboard: () => ({ holds: () => false, quit() {}, wake() { woken++; } }) } } });
  try {
    const { powerMonitor } = world.electron;
    powerMonitor.emit("resume"); // the clipboard outlives the window
    assert.equal(woken, 1);
    await open({ page: "logins" });
    powerMonitor.emit("unlock-screen");
    assert.equal(woken, 2);
    assert.match(read("vault", "window.js"), /for \(const ev of \["resume", "unlock-screen"\]\) powerMonitor\.on\(ev, \(\) => \{ vault\?\.wake\(\); clipboard\.wake\(\); \}\);/);
  } finally { world.cleanUp(); }
});

test("(5) another server: the window of the old one closes", async () => {
  const { world, win, open } = await startClient();
  try {
    const { vault, closed } = await open({ page: "logins" });
    const connect = world.menu.flatMap((m) => m.submenu ?? []).find((p) => /server/i.test(p.label ?? ""));
    assert.ok(connect, `no menu item for the server: ${world.menu.flatMap((m) => m.submenu ?? []).map((p) => p.label).join()}`);
    connect.click();
    await closed;
    assert.equal(vault.destroyed, true);
    assert.equal(win.destroyed, false);
  } finally { world.cleanUp(); }
});

test("(6) the packed app takes no debugging port, the one from the working tree may", async () => {
  for (const [isPackaged, removed] of [[true, ["remote-debugging-port", "remote-debugging-pipe"]], [false, []]]) {
    const { world } = await startClient({ isPackaged });
    try { assert.deepEqual([world.electron.app.commandLine.removed, world.electron.app.exitCode], [removed, undefined]); } finally { world.cleanUp(); }
  }
});

test("(6) the packed app does not start with a switch that lets another program read along; the keys of its connections go into no file", async () => {
  const { error } = console, lines = [], former = process.env.SSLKEYLOGFILE;
  console.error = (...a) => lines.push(a.join(" "));
  try {
    for (const name of ["log-net-log", "net-log-capture-mode", "ssl-key-log-file", "host-resolver-rules", "host-rules", "ignore-certificate-errors", "proxy-server"]) assert.ok(REFUSED_SWITCHES.includes(name), name);
    for (const [isPackaged, switches, code] of [...REFUSED_SWITCHES.map((s) => [true, [s], 1]), [true, ["lang"], undefined], [false, ["log-net-log"], undefined]]) {
      process.env.SSLKEYLOGFILE = "/placeholder";
      const { world } = await startClient({ isPackaged, switches });
      try { assert.deepEqual([world.electron.app.exitCode, process.env.SSLKEYLOGFILE], [code, isPackaged ? undefined : "/placeholder"], `${isPackaged} ${switches}`); } finally { world.cleanUp(); }
    }
    assert.equal(lines.length, REFUSED_SWITCHES.length);
  } finally { console.error = error; if (former === undefined) delete process.env.SSLKEYLOGFILE; else process.env.SSLKEYLOGFILE = former; }
});

test("(7) the clipboard: closed to the page of the server while a value of the vault may stand there, and as before afterwards", async () => {
  let holds = false;
  const { world } = await startClient({ fakes: { "./browser.js": { installBrowser: () => ({ unregister() {}, destroyAll() {}, forgetMeasurements() {} }) }, "./vault/window.js": { gatewayRequest() {}, installVault: () => ({ leave: () => false, clipboardHolds: () => holds }) } } });
  const asked = (permission) => { let r = null; world.permissionsHandler({}, permission, (x) => { r = x; }, {}); return [r, world.permissionCheck({}, permission)]; };
  try {
    for (const permission of ["clipboard-read", "deprecated-sync-clipboard-read", "clipboard-sanitized-write", "notifications"]) assert.deepEqual(asked(permission), [true, true], permission);
    holds = true;
    for (const permission of ["clipboard-read", "deprecated-sync-clipboard-read"]) assert.deepEqual(asked(permission), [false, false], permission);
    for (const permission of ["clipboard-sanitized-write", "notifications"]) assert.deepEqual(asked(permission), [true, true], permission);
    holds = false;
    assert.deepEqual(asked("clipboard-read"), [true, true]);
    // The real window hands through what the real clipboard says.
    const { world: other } = await startClient({ fakes: { "./browser.js": { installBrowser: () => ({ unregister() {}, destroyAll() {}, forgetMeasurements() {} }) }, "./helper.js": { vaultHelper: () => ({ stop() {}, state: async () => "none" }), vaultClipboard: () => ({ holds: () => holds, quit() {} }) } } });
    try {
      assert.equal(other.permissionCheck({}, "clipboard-read"), true);
      holds = true;
      assert.equal(other.permissionCheck({}, "clipboard-read"), false);
    } finally { other.cleanUp(); }
    assert.deepEqual([clipboardRefused("clipboard-read", undefined), clipboardRefused("clipboard-read", true)].map(Boolean), [false, true]);
  } finally { world.cleanUp(); }
});

test("(8) a request raises the open window without taking the keyboard; closing over something typed asks first", async () => {
  const { world, open } = await startClient();
  try {
    const { vault } = await open({ page: "logins" });
    vault.focused = false;
    await open({ page: "confirm", requestId: REQUEST });
    assert.deepEqual([vault.raised, vault.focused], [1, false]);
    const leaves = (answer) => { world.dialogResponses.push(answer); let left = false; vault.webContents.emit("will-prevent-unload", { preventDefault() { left = true; } }); return left; };
    assert.deepEqual([leaves(0), leaves(1)], [false, true]);
    assert.deepEqual(world.dialogs.at(-1).buttons, ["Stay", "Leave"]);
    assert.deepEqual([world.dialogs.at(-1).defaultId, world.dialogs.at(-1).cancelId], [0, 0]);
  } finally { world.cleanUp(); }
});

test("(9) something typed waits: every way to close asks once, Stay leaves everything as it is, Leave goes on by itself", async () => {
  const ways = {
    "the page's own button": { go: ({ world, vault }) => world.calls("cbase:vault:call", vault, "close"), gone: () => {} },
    "the red button": { go: ({ vault }) => vault.close(), gone: () => {} },
    "the main window": { go: ({ win }) => win.close(), gone: ({ win }) => assert.equal(win.destroyed, true) },
    "the end of the app": { go: ({ world }) => world.electron.app.quit(), gone: ({ world }) => assert.equal(world.electron.app.ended, true) },
    "another server": { go: ({ world }) => world.menu.flatMap((m) => m.submenu ?? []).find((p) => /switch server/i.test(p.label ?? "")).click(), gone: ({ win, views }) => { assert.match(win.loaded, /connect\.html$/); assert.equal(views.gone, 1); } },
  };
  for (const [name, { go, gone }] of Object.entries(ways)) {
    const views = { gone: 0 }, clip = { over: 0 };
    const { world, win, open } = await startClient({ fakes: { "./browser.js": { installBrowser: () => ({ unregister() {}, destroyAll() { views.gone++; }, forgetMeasurements() {} }) }, "./helper.js": { vaultHelper: () => ({ stop() {}, state: async () => "none" }), vaultClipboard: () => ({ holds: () => false, quit() { clip.over++; } }) } } });
    try {
      const { vault, closed } = await open({ page: "logins" }), before = win.loaded, all = { world, win, vault, views };
      vault.typed = true;
      for (let i = 1; i <= 2; i++) {
        world.dialogResponses.push(0);
        await go(all);
        assert.deepEqual([vault.destroyed, win.destroyed, world.electron.app.ended, win.loaded, views.gone, clip.over, world.dialogs.length], [false, false, undefined, before, 0, 0, i], `${name}: Stay`);
      }
      // What was called off stays called off: the red button afterwards closes this window alone.
      if (name === "the red button") { world.dialogResponses.push(1); vault.close(); await closed; assert.deepEqual([win.destroyed, world.electron.app.ended], [false, undefined]); continue; }
      world.dialogResponses.push(1);
      await go(all);
      await closed;
      assert.deepEqual([vault.destroyed, world.dialogs.length], [true, 3], `${name}: Leave`);
      gone(all);
    } finally { world.cleanUp(); }
  }
  // Called off once, and later the window goes for another reason: the app does not end after all.
  const { world, win, open } = await startClient();
  try {
    const { vault, closed } = await open({ page: "logins" });
    vault.typed = true;
    world.dialogResponses.push(0, 1);
    world.electron.app.quit();
    win.close();
    await closed;
    assert.deepEqual([win.destroyed, world.electron.app.ended], [true, undefined]);
  } finally { world.cleanUp(); }
});

test("(9) nothing typed: the main window, the end and another server take the window along without a question; without one nothing waits", async () => {
  for (const withVault of [true, false]) {
    const { world, win, open } = await startClient();
    try {
      const opened = withVault ? await open({ page: "logins" }) : null;
      world.electron.app.quit();
      assert.deepEqual([world.electron.app.ended, world.dialogs.length], [true, 0]);
      await opened?.closed;
      if (withVault) await open({ page: "logins" });
      win.close();
      assert.deepEqual([win.destroyed, world.dialogs.length], [true, 0]);
    } finally { world.cleanUp(); }
  }
});

test("(10) the account is gone: the main window starts over, the window of the vault stays until it is closed", async () => {
  let given = null;
  const vault = { call: async () => ({ ok: true }), lock() {}, wake() {}, restart() {}, close() {} };
  const { world, win, open } = await startClient({ fakes: {
    "./browser.js": { installBrowser: () => ({ unregister() {}, destroyAll() {}, forgetMeasurements() {} }) }, "./vault.js": { API_LEVEL: 3, createVault: (o) => { given = o; return vault; } },
    "../machine/parts.js": { loadParts: async () => ({ platform: { name: async () => "Ada’s Studio" } }) },
  } });
  try {
    const { vault: own } = await open({ page: "delete-account" }), loads = [], { loadURL } = win;
    win.loadURL = function (u) { loads.push(u); return loadURL.call(this, u); };
    assert.equal(await given.computerName(), "Ada’s Studio", "the name of the settings of this Mac, by the module that knows the system");
    given.accountGone();
    assert.deepEqual([loads, own.destroyed], [[GATEWAY], false]);
    win.isDestroyed = () => true; // the main window went first
    given.accountGone();
    assert.equal(loads.length, 1);
  } finally { delete win.isDestroyed; world.cleanUp(); }
});

test("(11) what a crash left of an import goes at the next start; the system settings are opened by one fixed address", async () => {
  const world = buildWorld({ fakes: { "./browser.js": { installBrowser: () => ({ unregister() {}, destroyAll() {}, forgetMeasurements() {} }) } } });
  try {
    const own = path.join(world.paths.appData, "cbase Client"), left = path.join(own, "import", "read-abc123");
    fs.mkdirSync(left, { recursive: true });
    for (const [f, text] of [[path.join(left, "copy.db"), "placeholder"], [path.join(own, "client-settings.json"), JSON.stringify({ serverUrl: GATEWAY, forwards: [] })]]) fs.writeFileSync(f, text);
    await loadMainProcess(path.join(CLIENT, "main.js"), world);
    await untilWindow(world);
    const files = () => fs.readdirSync(own);
    for (let i = 0; i < 10_000 && files().includes("import"); i++) await new Promise((r) => setImmediate(r));
    assert.ok(!files().includes("import"), "the copy lies there still");
    assert.ok(files().includes("client-settings.json"), "more than the copies is gone");
  } finally { world.cleanUp(); }
  const source = read("vault", "window.js");
  assert.match(source, /openSettings: \(\) => \{ execFile\("\/usr\/bin\/open", \[FULL_DISK\], /);
  assert.match(source, /^const FULL_DISK = "x-apple\.systempreferences:com\.apple\.preference\.security\?Privacy_AllFiles";$/m);
  assert.equal((source.match(/execFile\(/g) ?? []).length, 1);
});

test("(12) the native browser: a click on the chip brings up the page \"fill\" at once and with the keyboard, what the server asks for never does", async () => {
  let given = null, job = null, vaultJob = null;
  const vault = { call: async () => ({ ok: true }), lock() {}, wake() {}, restart() {}, close() {} };
  const { world, open } = await startClient({ fakes: {
    "./browser.js": { installBrowser: (a) => { given = a.logins; return { unregister() {}, destroyAll() {}, forgetMeasurements() {} }; } }, "./vault.js": { API_LEVEL: 3, createVault: (o) => { vaultJob = o.job; return vault; } },
  } });
  try {
    await quiet(async () => { for (const page of ["fill", "keep"]) assert.equal((await open({ page })).vault, null, `the page of the server opened "${page}"`); });
    job = { page: "fill", kind: "login", origin: "https://shop.example.com", put: async () => ({ code: null }) };
    const before = world.window.length;
    given.open(job);
    const own = world.window.at(-1);
    assert.equal(world.window.length, before + 1);
    assert.deepEqual({ ...await world.calls("cbase:vault:call", own, "boot"), texts: null }.page, "fill");
    const first = vaultJob();
    assert.deepEqual([first.origin, first.put === job.put, typeof first.id], [job.origin, true, "string"]);
    // It stands already: the next click takes it over, without the pause the server's page has to keep.
    own.focused = false;
    given.open({ ...job, origin: "https://other.example.com" });
    assert.equal(world.window.length, before + 1);
    assert.deepEqual([own.webContents.sent.at(-1), own.focused], [["cbase:vault:event", "open", { page: "fill", requestId: null }], true], "neither the ids nor the website go to the page by this way");
    assert.notEqual(vaultJob().id, first.id);
    given.open({ ...job, page: "keep" });
    assert.deepEqual(own.webContents.sent.at(-1), ["cbase:vault:event", "open", { page: "keep", requestId: null }]);
    own.close();
    assert.equal(vaultJob(), null, "the form of a click outlives its window");
  } finally { world.cleanUp(); }
});

test("(12) what the native browser knows of the vault: read once for a while, never kept while unknown, and read anew after the window was open", async () => {
  let given = null;
  const { world, open } = await startClient({ fakes: { "./browser.js": { installBrowser: (a) => { given = a.logins; return { unregister() {}, destroyAll() {}, forgetMeasurements() {} }; } } } });
  const asked = [], id = "00000000-0000-4000-8000-000000000001";
  let answer = [500, null];
  world.electron.net.request = ({ url, method }) => {
    const on = {}, r = { setHeader() {}, abort() {}, on: (e, fn) => { on[e] = fn; }, end(body) {
      asked.push(`${method} ${url}${body ? ` ${body}` : ""}`);
      const res = {}, [status, json] = url.endsWith("/api/workspaces") ? [200, [{ id: "w1", name: "Webshop", projects: [{ id: "p1", name: "Storefront" }] }]] : answer;
      setImmediate(() => { on.response({ statusCode: status, on: (e, fn) => { res[e] = fn; } }); res.data(Buffer.from(JSON.stringify(json))); res.end(); });
    } };
    return r;
  };
  const entry = { id, rev: 1, accessRev: 1, keyGen: 1, sites: ["https://shop.example.com"], username: "ada", hasPassword: true, hasTotp: false, hasNote: false, scopes: [{ kind: "all", id: "" }], standing: false, standingTotp: false, domains: null, cipher: "v1.placeholder", createdAt: 1, updatedAt: 1, passwordAt: 1, lastUsedAt: null, rejectedAt: null, rejectedPurpose: null, deleted: false, deletedAt: null };
  try {
    assert.equal(await given.known(), null);
    answer = [200, { exists: false, userId: "u1", needsNewPassword: false, standing: { key: "none" }, oldClients: [] }];
    assert.deepEqual(await given.known(), { exists: false, never: null, keeps: false, entries: [] }, "unknown was kept");
    given.forget();
    answer = [200, { ...answer[1], exists: true, epoch: id, keyGen: 1, revision: 1, password: { state: "current" }, wraps: [], entries: [entry] }];
    const v = await given.known();
    assert.ok(v, "the answer has another form than the real one");
    assert.deepEqual(v.entries, [{ id, sites: entry.sites, username: "ada", hasPassword: true, hasTotp: false, scopes: entry.scopes }], "more than a chip needs");
    assert.deepEqual((await given.workspaces()).map((w) => [w.id, w.projects.map((p) => p.id)]), [["w1", ["p1"]]]);
    const n = asked.length;
    await Promise.all([given.known(), given.known(), given.workspaces()]);
    assert.equal(asked.length, n, "every field asks the server");
    const { vault, closed } = await open({ page: "logins" });
    vault.close();
    await closed;
    await given.known();
    assert.equal(asked.length, n + 1, "what was changed in the window does not count");
    const m = asked.length;
    await given.never("https://shop.example.com");
    assert.deepEqual(asked.splice(m), [`PUT ${GATEWAY}/gw/vault/never {"origin":"https://shop.example.com","on":true}`]);
    await given.known();
    assert.equal(asked.length, m + 1, "the website is asked about until the list is old");
    assert.ok(asked.every((x) => /^GET http:\/\/gateway\.test:7719\/(gw\/vault|api\/workspaces)$/.test(x)), asked.join("\n"));
  } finally { world.cleanUp(); }
});

test("(13) an import that was taken out goes out of this app's browser: at the word of the page, and when the browser of the place opens", async () => {
  let given = null, vaultOf = null;
  const { world, win, open } = await startClient({ fakes: { "./browser.js": { installBrowser: (a) => { given = a.logins; return { unregister() {}, destroyAll() {}, forgetMeasurements() {} }; } },
    "./vault.js": { API_LEVEL: 3, createVault: (o) => { vaultOf = o; return { call: async () => ({ ok: true }), lock() {}, wake() {}, restart() {}, close() {} }; } } } });
  const asked = [], place = { kind: "project", id: "p1" };
  let list = [];
  world.electron.net.request = ({ url }) => {
    const on = {};
    return { setHeader() {}, abort() {}, on: (e, fn) => { on[e] = fn; }, end() {
      asked.push(url.slice(GATEWAY.length));
      const res = {}, json = url.endsWith("/gw/info") ? { gateway: true, authenticated: true, user: { username: "ada" } } : { imports: list.map((site) => ({ site })), over: 0 };
      setImmediate(() => { on.response({ statusCode: 200, on: (e, fn) => { res[e] = fn; } }); res.data(Buffer.from(JSON.stringify(json))); res.end(); });
    } };
  };
  const jar = () => world.partitions.get("persist:browser-proj-p1")?.jar ?? [], quietly = async () => { const n = asked.length; for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); return asked.length - n; };
  const until = async (what) => { for (let i = 0; i < 2_000 && !what(); i++) await new Promise((r) => setImmediate(r)); assert.ok(what(), String(what)); };
  try {
    assert.equal(given.opened("proj:p1"), null, "its pages wait for nothing");
    assert.equal(await quietly(), 0, "a browser nothing was imported into asks the server");
    await open({ page: "import", place });
    vaultOf.memory.belongs("gateway.test", "ada", "u1");
    const cookie = { name: "sid", value: "placeholder", domain: ".example.com", path: "/", expires: 4e9, httpOnly: true, secure: true, sameSite: "Lax" };
    for (const site of ["example.com", "example.net", "example.org"]) assert.equal(await vaultOf.kept.took("u1", { id: "r1", place, browser: "chrome", profile: "Default", label: "Ada" }, ["proj:p1"], site, [cookie]), 0);
    assert.deepEqual(jar().slice(0, 2), [["clear", "https://example.com"], ["set", "sid"]]);
    jar().length = 0;
    list = ["example.net", "example.org"];
    await world.send("cbase:vault:imports", win);
    await until(() => jar().length);
    assert.deepEqual(jar(), [["clear", "https://example.com"]]);
    await quietly();
    list = ["example.org"];
    await given.opened("proj:p1"); // what the pages of the browser wait for: by then it is gone
    assert.deepEqual(jar().at(-1), ["clear", "https://example.net"]);
    await quietly();
    list = [];
    await quiet(() => { for (const [, sender] of foreignSender(world, win)) world.send("cbase:vault:imports", sender); });
    given.opened("ws:w1");
    assert.equal(await quietly(), 0, "a foreign frame, or the browser of a place without an import, asks the server");
    assert.equal(jar().length, 2);
  } finally { world.cleanUp(); }
});
