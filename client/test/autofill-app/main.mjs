// The native browser with its chip in the real Electron, for client/test/autofill-electron.test.mjs: the real browser.js, autofill/ and chip, one window nobody sees, pages from a server of
// its own on this machine, and a list of logins in place of the vault. Everything a hand would do comes as input of the browser itself (CDP). Writes what it saw as JSON into the file of
// CBASE_BENCH_OUT; its data folder is CBASE_BENCH_DATA, never the one of the installed app. The test judges, not this file.
import { app, BrowserWindow, ipcMain, webContents } from "electron";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import { installBrowser } from "../../browser.js";
import { LOOK_MS } from "../../autofill/autofill.js";
import { CHIP_URL } from "../../autofill/chip.js";
import { PAGES } from "./pages.mjs";

const { CBASE_BENCH_OUT: OUT, CBASE_BENCH_DATA: DATA } = process.env;
app.setPath("userData", DATA);
app.commandLine.appendSwitch("use-mock-keychain");
// Nobody sees these pages, and macOS then gives them the lowest priority there is (4 instead of 47, measured): on a busy Mac they stood still for more than 30 s.
app.commandLine.appendSwitch("disable-renderer-backgrounding");
app.setActivationPolicy("accessory"); // no icon in the Dock
app.on("window-all-closed", () => {});
let away = () => {}; // the views go before the process: with them it ends in a crash
// Written after every step, so that a run that stands still says where.
const got = new Proxy({}, { set(t, k, v) { t[k] = v; fs.writeFileSync(OUT, JSON.stringify(t)); return true; } });
const end = (error) => { if (error) got.error = String(error?.stack ?? error); try { away(); } catch { /* told already */ } setImmediate(() => app.exit(0)); };
setInterval(() => { if (process.ppid === 1) app.exit(1); }, 1_000); // the test is gone, killed perhaps: nobody waits for this window
process.on("unhandledRejection", end);
process.on("uncaughtException", end);
const turn = () => new Promise((r) => { setTimeout(r, 15); });
/** Waits for what has to come. Counted in turns: a run in which it never does ends some day, and says where. */
const until = async (what) => { for (let i = 0; i < 6_000; i++) { const v = await what(); if (v) return v; await turn(); } throw new Error(`does not come: ${what}`); };

const login = (id, username, sites, more = {}) => ({ id, username, sites, hasPassword: true, hasTotp: false, scopes: [{ kind: "all", id: "" }], ...more });

app.whenReady().then(async () => {
  const posted = [];
  const server = http.createServer((q, r) => {
    const { pathname } = new URL(q.url, "http://localhost");
    if (q.method === "POST") posted.push(pathname);
    r.writeHead(pathname === "/denied-by-status" ? 401 : 200, { "content-type": "text/html; charset=utf-8", "content-security-policy": "script-src 'unsafe-inline'; require-trusted-types-for 'script'" });
    r.end(`<!doctype html><title>${pathname}</title><body style="margin:0;font:14px sans-serif">${PAGES[pathname] ?? "<p>another page</p>"}`);
  });
  await new Promise((ok) => { server.listen(0, "127.0.0.1", ok); });
  const { port } = server.address(), site = `http://localhost:${port}`;
  const win = new BrowserWindow({ show: false, focusable: false, frame: false, opacity: 0, skipTaskbar: true, width: 900, height: 700, webPreferences: { backgroundThrottling: false } });
  win.setIgnoreMouseEvents(true);
  win.showInactive();
  await win.loadURL("about:blank");
  const state = { entries: [login("a", "ada", [site])] }, opened = [], settings = {};
  const { unregister } = installBrowser({
    win, startForward: async () => ({ error: "none here" }), forwards: new Map([["x", { port, localPort: port, instance: "p1/main" }]]), serverUrl: () => "http://gateway.test", sessionRequest: async () => "{}",
    readSettings: () => settings, writeSettings: (s) => Object.assign(settings, s), senderMay: () => true, openExternally() {}, activeInstance: () => null,
    logins: { known: async () => ({ exists: true, never: [], keeps: true, ...state }), workspaces: async () => [{ id: "w1", projects: [{ id: "p1" }] }], forget() {}, open: (job) => opened.push(job), never: (origin) => { state.never = [...(state.never ?? []), origin]; }, say: (text, params = {}) => text.replace(/\{(\w+)\}/g, (m, k) => params[k] ?? m) },
  });
  away = unregister;
  // The page of the server speaks here with the main process alone.
  const pane = (channel, ...args) => (ipcMain._invokeHandlers?.get(channel) ?? (() => { throw new Error(`no handler ${channel}`); }))({ sender: win.webContents, senderFrame: win.webContents.mainFrame }, ...args);
  await pane("cbase:browser:open", "proj:p1");
  await pane("cbase:browser:newTab", "proj:p1", `${site}/`);
  ipcMain.emit("cbase:browser:bounds", { sender: win.webContents }, "proj:p1", "host", { x: 50, y: 60, width: 800, height: 600 });
  const page = await until(() => webContents.getAllWebContents().find((c) => c !== win.webContents && c.getURL() !== CHIP_URL));
  page.debugger.attach("1.3");
  const cdp = (method, params) => page.debugger.sendCommand(method, params);
  await cdp("Emulation.setFocusEmulationEnabled", { enabled: true });
  await until(() => page.getURL() === `${site}/` && !page.isLoading()); // else the next address calls this one off, and that counts as a failure of its own
  // Every look at the page passes here, so that "no chip" is said once the look is over and not after some time.
  let looks = 0;
  const stills = []; // the answers to "is the form still there"
  const inWorld = page.executeJavaScriptInIsolatedWorld.bind(page);
  page.executeJavaScriptInIsolatedWorld = async (...args) => { const r = await inWorld(...args); if (args[1][0].code.includes(')("look", ')) looks++; if (args[1][0].code.includes(')("still", ')) stills.push(r); return r; };
  const own = (code) => page.executeJavaScript(code); // as a script of the page
  const chip = () => win.contentView.children.find((v) => v.webContents?.getURL() === CHIP_URL && v.getVisible()) ?? null;
  const middle = (selector) => own(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  let before = 0;
  async function click(selector) {
    before = looks;
    const at = await middle(selector), where = { x: Math.round(at.x), y: Math.round(at.y), button: "left", clickCount: 1 };
    await cdp("Input.dispatchMouseEvent", { type: "mousePressed", ...where });
    await cdp("Input.dispatchMouseEvent", { type: "mouseReleased", ...where });
  }
  const nobodyThere = () => new Promise((done) => { const c = net.connect({ host: "::1", port }); for (const e of ["connect", "error"]) c.once(e, () => { c.destroy(); done(); }); });
  /** What the chip says, once the look a click set off is over, with the question of the port and the drawing after it; null = there is none. */
  const settled = async (looked = true) => {
    if (looked) await until(() => looks > before);
    for (let i = 0; i < 3; i++) { await nobodyThere(); await turn(); await win.contentView.children.at(-1).webContents.executeJavaScript("1"); }
    const v = chip();
    return v && { text: await v.webContents.executeJavaScript(`[...document.querySelectorAll("#chip > *")].map((e) => e.textContent)`), bounds: v.getBounds() };
  };
  /** Chromium throws input away until a document has been drawn for the first time. */
  const drawn = () => own("new Promise((r) => { requestAnimationFrame(() => requestAnimationFrame(() => r(1))); })");
  const go = async (path) => { await page.loadURL(`${site}${path}`); await drawn(); };
  const chipAt = async (path, selector) => { await go(path); await click(selector); return settled(); };
  const press = async () => {
    const v = chip(), n = opened.length;
    for (const type of ["mouseDown", "mouseUp"]) v.webContents.sendInputEvent({ type, x: 20, y: 12, button: "left", clickCount: 1 });
    await until(() => opened.length > n);
    return opened.at(-1);
  };
  const values = () => own(`[...document.querySelectorAll("input")].map((e) => e.value)`);

  // The plain form: the chip, where it stands, and the values.
  got.plain = await chipAt("/login", "[name=p]");
  got.field = await own(`(() => { const r = document.querySelector("[name=p]").getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`);
  await own(`window.seen = []; for (const type of ["input", "submit"]) addEventListener(type, (e) => seen.push([type, e.target.name ?? ""]), true)`);
  const first = await press();
  got.job = Object.fromEntries(Object.entries(first).filter(([, v]) => typeof v !== "function"));
  got.gone = chip() === null;
  got.put = await first.put({ username: "ada", password: "placeholder-\u00e4 \u2028\"'</script>" });
  got.values = await values();
  got.events = await own("seen");
  got.world = await own(`[typeof cbaseAutofill, typeof chooseForm]`);
  got.filledChip = (await click("[name=p]"), await settled());
  got.note = (await chipAt("/login", "[name=p]")).text;

  // Escape and the way with the keys.
  before = looks;
  await cdp("Input.dispatchKeyEvent", { type: "keyDown", key: "x", code: "KeyX", text: "x", windowsVirtualKeyCode: 88 });
  await cdp("Input.dispatchKeyEvent", { type: "keyUp", key: "x", code: "KeyX", windowsVirtualKeyCode: 88 });
  got.typed = await settled();

  // Another document, another address in the same one, another field in the place of the one that was there.
  const later = async (path, meanwhile) => { await chipAt(path, "[name=u]"); const job = await press(); await meanwhile(); return [await job.put({ username: "ada", password: "placeholder" }), await values()]; };
  got.reloaded = await later("/login", () => go("/login"));
  got.pushed = await later("/login", () => own(`history.pushState(null, "", "/elsewhere"); 1`));
  got.swapped = await later("/swaps", () => {});
  got.covered = await later("/login", () => own(`document.body.insertAdjacentHTML; const d = document.createElement("div"); d.style.cssText = "position:fixed;inset:0;background:#fff"; document.body.append(d); 1`));
  got.redirected = await later("/login", () => own(`document.querySelector("form").action = "https://evil.example.net/"; 1`));

  got.rerouted = await later("/login", () => own(`document.querySelector("button").setAttribute("formaction", "https://evil.example.net/"); 1`));

  // What gets no chip.
  got.none = {};
  for (const [path, selector] of [["/abroad", "[name=p]"], ["/get", "[name=p]"], ["/search", "[name=q]"], ["/faint", "[name=u]"], ["/framed", "iframe"]]) got.none[path] = await chipAt(path, selector);
  await go("/login");
  await own(`document.querySelector("[name=p]").focus(); 1`);
  before = looks;
  await new Promise((r) => { setTimeout(r, 2 * LOOK_MS); });
  got.none.focusedByThePage = [looks - before, await settled(false)];
  state.entries = [login("a", "ada", ["https://www.example.com"])];
  got.none.otherSite = await chipAt("/login", "[name=p]");

  // Steps and codes.
  state.entries = [login("a", "ada", [site], { hasTotp: true }), login("b", "bob", [site])];
  got.several = (await chipAt("/login", "[name=p]")).text[0];
  await own(`document.querySelector("[name=u]").value = "Bob"; 1`);
  got.named = (await click("[name=p]"), await settled()).text[0];
  got.shadow = (await chipAt("/shadow", "#host")).text[0];
  got.step = [(await chipAt("/step", "[name=u]")).text[0]];
  { const job = await press(); got.step.push(job.kind, await job.put({ username: "ada" }), await values()); }
  got.boxes = [(await chipAt("/boxes", "[name=d1]")).text[0]];
  { const job = await press(); got.boxes.push(job.kind, await job.put({ code: "012345" }), await values()); }
  await chipAt("/short", "[name=p]");
  { const job = await press(); got.tooLong = [await job.put({ username: "ada", password: "placeholder" }), await values()]; }

  // A new password: into its field and the one that asks again, not into the one for the password there is.
  got.signup = [(await chipAt("/signup", "[name=p]")).text[0]];
  { const job = await press(); got.signup.push(job.kind, job.limits, await job.put({ fresh: "placeholder-new" }), await values()); }
  await chipAt("/by-hand", "[name=p]");
  { const job = await press(); got.byHand = [await job.put({ fresh: "placeholder-new" }), await values()]; }
  got.change = [await chipAt("/change", "[name=old]"), (await chipAt("/change", "[name=p]")).text[0]];
  { const job = await press(); got.change.push(await job.put({ fresh: "placeholder-new" }), await values()); }

  // What a person types and sends is offered for saving once the form is gone.
  state.entries = [];
  const type = async (selector, text) => { await click(selector); await cdp("Input.insertText", { text }); };
  const enter = async () => { for (const type of ["keyDown", "char", "keyUp"]) page.sendInputEvent({ type, keyCode: "Enter" }); }; // as a real key: before the page has it, the main process is asked
  /** What stands on the chip after `send`: null once the form was looked for and found often enough, or nothing asks for it any more. */
  const offered = async () => {
    const from = stills.length;
    await until(() => chip() || stills.slice(from).filter(Boolean).length >= 5);
    const v = chip();
    return v && { text: await v.webContents.executeJavaScript(`[...document.querySelectorAll("#chip p, #chip button")].map((e) => e.textContent)`), bounds: v.getBounds() };
  };
  const answer = async (i) => { const v = chip(), at = await v.webContents.executeJavaScript(`(() => { const r = document.querySelectorAll("#chip button")[${i}].getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; })()`);
    for (const type of ["mouseDown", "mouseUp"]) v.webContents.sendInputEvent({ type, ...at, button: "left", clickCount: 1 }); await until(() => chip() === null); };
  got.offers = {};
  got.saved = [];
  for (const [path, send] of [["/login", () => click("button")], ["/script", enter], ["/clears", () => click("button")], ["/clear-text", async () => { await click("#eye"); await click("button:not([id])"); }], ["/fails", () => click("button")]]) {
    await go(path);
    await type("[name=u]", "eve");
    await type("[name=p]", `placeholder${path}`);
    await send();
    got.offers[path] = await offered();
    if (!chip()) continue;
    await answer(0);
    got.saved.push(opened.at(-1));
  }
  for (const path of ["/disables", "/hides", "/spinner"]) {
    await go(path);
    await type("[name=u]", "eve");
    await type("[name=p]", "placeholder-wrong");
    await click("button");
    got.offers[path] = await offered();
  }
  { const from = stills.length; await own("refuse(); 1"); await until(() => chip() === null || stills.slice(from).filter(Boolean).length >= 5); got.withdrawn = chip() === null; }
  await go("/two");
  await type("[name=u]", "tom");
  await click("button");
  await until(async () => page.getURL().endsWith("/second") && !page.isLoading());
  await drawn();
  await type("[name=p]", "placeholder-two");
  await enter();
  got.offers["/two"] = await offered();
  await answer(2);
  got.never = state.never;
  got.world2 = await own(`Object.keys(globalThis).filter((k) => /cbase/i.test(k))`);

  state.entries = [login("a", "ada", [site])];

  // Where the chip stands: page zoom, and a field at the lower edge.
  await go("/login");
  page.setZoomFactor(1.5);
  await until(async () => (await own("innerWidth")) < 600);
  await drawn();
  got.zoomed = (await click("[name=p]"), await settled()).bounds;
  page.setZoomFactor(1);
  got.lowest = (await chipAt("/lowest", "[name=p]")).bounds;
  await own("scrollTo(0, 7); 1");
  { const job = await press(); got.scroll = [await job.put({ username: "ada", password: "placeholder" }), await values(), await own("scrollY")]; }
  await chipAt("/lowest", "[name=p]");
  await cdp("Input.dispatchMouseEvent", { type: "mouseWheel", x: 100, y: 100, deltaX: 0, deltaY: 40 });
  got.scrolled = await until(() => chip() === null);
  // An overlay of the web client: the page goes, and its chip with it.
  await chipAt("/login", "[name=p]");
  await pane("cbase:browser:stillFrame", "proj:p1", true);
  got.behindOverlay = chip();

  await go("/fails"); // the page is done with, whatever was sent
  got.posted = posted;
  unregister();
  got.left = await until(() => webContents.getAllWebContents().every((c) => c === win.webContents));
  end();
}).catch(end);
