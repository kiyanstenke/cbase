// The window for the machine this app runs on, and its doors: connecting it, what may work here, the emergency stop, the end of it (machine/desk.js does the work,
// the program of the service decides). It is the app's own page from the bundle, never the server's: whoever took a server over could otherwise connect
// this machine or allow something on it with a click of their own.
//
//   · the server's page may bring the window up with one of five words (`cbaseShell.machine.connect()` …) and gives nothing along: no pairing, no permission, no
//     name. It learns that the window is closed, and what became of it from the gateway. While the window stands, the page can raise it and no more.
//   · it learns where this machine stands only as far as it is that account's own (desk.js forPage), and gets a folder only when a person chose one.
//   · the window's own page speaks on `cbase:machine:call`. Heard is only this window, its main frame and exactly this file.
//   · the menu stops at once, without a question, a server or a sign-in: that is what it is for.
//
// The page itself can load nothing: a session of its own in memory whose every request but the window's own files is cancelled, a CSP that starts at
// 'none', no navigation, no second window, no permission, no developer tools. All network goes through the main process.
import { app, BrowserWindow, dialog, ipcMain, net, session, shell } from "electron";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createDesk, PAGE_ACTIONS } from "./machine/desk.js";
import { DE } from "./machine/i18n-de.js";
import { loadParts } from "./machine/parts.js";
import { VAULT_OPEN_EVERY_MS, vaultSenderAllowed } from "./shell-rules.js";
import { turns } from "./vault/turns.js";
import { gatewayRequest } from "./vault/window.js";

const HERE = path.join(path.dirname(fileURLToPath(import.meta.url)), "machine");
const PAGE = path.join(HERE, "page.html");
export const PAGE_URL = pathToFileURL(PAGE).href;
/** Everything this window loads in its life. */
export const PAGE_FILES = Object.freeze(["page.html", "page.css", "page.js", "../vault/vault.css"].map((f) => pathToFileURL(path.join(HERE, f)).href));

/** For the package: with the proxy and the certificates of the system, and without the session of whoever is signed in. */
export const packageFetch = (url, options) => net.fetch(url, { ...options, credentials: "omit" });

/** `senderMay`: the check of the server's page; `mainWindow`, `serverUrl`: main.js. → `leave(then)`, asked before this window's parent or its server goes; `stands()`: no page may
 *  open a window of its own now; `menu(lang)`: its entries, in the language of the app's menu. */
export function installMachine({ mainWindow, serverUrl, senderMay }) {
  const server = () => (serverUrl() || "").replace(/\/+$/, "");
  let win = null, lang = "en", first = null;
  let halted = null; // what the stop of the menu came to
  const whenClosed = []; // the promises of the server's page
  const goOn = []; // what waits for this window to be gone
  const send = (event, data) => { if (win && !win.isDestroyed()) win.webContents.send("cbase:machine:event", event, data); };
  const desk = createDesk({
    parts: loadParts, home: app.getPath("home"), ownApp: process.execPath, server, emit: send,
    request: (method, target, body) => gatewayRequest(server())(method, target, body),
    fetch: packageFetch,
    account: async () => (server() ? (await session.defaultSession.cookies.get({ url: server(), name: "cbase_gw" })).map((c) => c.value).join(" ") : ""),
    openFolder: (folder) => { void shell.openPath(folder); },
  });
  const inLanguage = (l) => (text) => (l === "de" ? DE[text] ?? text : text);
  const say = (text) => inLanguage(lang)(text);

  async function language() {
    // As in the vault window: what was chosen in the web client, and only one of the two.
    const page = mainWindow()?.webContents;
    const chosen = await Promise.race([Promise.resolve(page?.executeJavaScript?.("document.documentElement.lang")).catch(() => null), new Promise((r) => { setTimeout(r, 500, null); })]);
    lang = chosen === "de" || chosen === "en" ? chosen : /^de\b/i.test(app.getPreferredSystemLanguages()[0] ?? "") ? "de" : "en";
  }

  function build(wanted) {
    first = wanted;
    const ses = session.fromPartition("cbase-machine"); // without "persist:": in memory only
    ses.webRequest.onBeforeRequest((d, done) => done({ cancel: !PAGE_FILES.includes(d.url) }));
    ses.setPermissionRequestHandler((_wc, _permission, done) => done(false));
    ses.setPermissionCheckHandler(() => false);
    const w = new BrowserWindow({
      width: 520, height: 640, minWidth: 420, minHeight: 420, parent: mainWindow() ?? undefined, show: false, title: "cbase", fullscreenable: false, backgroundColor: "#00000000",
      webPreferences: { preload: path.join(HERE, "preload.cjs"), session: ses, sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false, devTools: false, spellcheck: false },
    });
    win = w;
    w.setContentProtection(true); // the code for an iPhone stands in it
    above(true);
    w.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    for (const ev of ["will-navigate", "will-frame-navigate", "will-redirect", "will-attach-webview"]) w.webContents.on(ev, (e) => e.preventDefault());
    // A page that loads again (View → Reload) starts from the beginning.
    w.webContents.on("did-start-loading", () => { void desk.drop(); });
    w.on("closed", () => {
      asked.drop(); // the person closed it: what the page still wanted does not bring it back
      if (win === w) win = null;
      const waiting = [...whenClosed.splice(0), ...goOn.splice(0)];
      void desk.drop().then(() => { for (const then of waiting) then(); });
    });
    w.once("ready-to-show", () => w.show());
    w.loadFile(PAGE);
  }
  /** Over every window of this app while it is in front, so that none of the server's pages lies on it; not over the windows of other apps. */
  const above = (on) => { if (win && !win.isDestroyed()) win.setAlwaysOnTop(on, "floating"); };
  // Where the system tells of the app as a whole, that counts: a dialog of the system takes the focus from every window, and the app is in front all the same. Elsewhere
  // the app is in front as long as one of its windows has the focus; between two of them there is a moment without any.
  let told = false;
  app.on("did-become-active", () => { told = true; above(true); });
  app.on("did-resign-active", () => { told = true; above(false); });
  app.on("browser-window-focus", () => { if (!told) above(true); });
  app.on("browser-window-blur", () => { setImmediate(() => { if (!told && !BrowserWindow.getFocusedWindow()) above(false); }); });

  /** Brings it up; a window that stands already keeps what it shows. → a new one was made */
  function show(wanted) {
    if (!win) { build(wanted); return true; }
    send("raised");
    if (win.isMinimized()) win.restore();
    win.moveTop();
    return false;
  }
  const asked = turns({ every: VAULT_OPEN_EVERY_MS, go: show });

  /** The one way out: closes the window, breaks off what is half done, and then goes on. false: nothing stands here. */
  function leave(then) {
    asked.drop();
    if (win) { goOn.push(then); win.close(); return true; }
    for (const waiting of whenClosed.splice(0)) waiting(); // no window comes for them any more
    if (!desk.busy()) return false;
    void desk.drop().then(then);
    return true;
  }

  // ── The server's page ──
  /** A refusal goes back as a word, and what went wrong here stays here: an error of the system can name folders of the person. */
  const answer = (channel, run) => ipcMain.handle(channel, async (ev, ...args) => {
    if (!senderMay(ev)) return { refused: "foreign sender" };
    try { return await run(...args); } catch (e) { console.warn(`cbase: machine — ${e.message}`); return { refused: say("It did not work.") }; }
  });
  answer("cbase:machine:status", () => desk.forPage());
  answer("cbase:machine:open", (wanted) => {
    if (!PAGE_ACTIONS.includes(wanted)) return { refused: "no such page" };
    return new Promise((resolve) => { whenClosed.push(() => resolve(undefined)); asked.ask(wanted); });
  });
  let choosing = false;
  answer("cbase:machine:folder", async () => {
    if (choosing) return null;
    choosing = true;
    try {
      if (!(await desk.isMine())) { await language(); return { refused: say("This machine is not connected here.") }; }
      const r = await dialog.showOpenDialog(mainWindow(), { properties: ["openDirectory", "createDirectory"] });
      // A dialog may stand there for long: who asked may be somebody else by now.
      return r.canceled || !(await desk.isMine()) ? null : r.filePaths[0] ?? null;
    } finally { choosing = false; }
  });

  // ── The window's own page ──
  ipcMain.handle("cbase:machine:call", async (ev, action, args) => {
    const ours = Boolean(win) && !win.isDestroyed() && ev.sender === win.webContents;
    if (!vaultSenderAllowed({ ours, frame: ev.senderFrame }, PAGE_URL)) { console.warn("cbase: machine window — foreign sender rejected"); return { error: { code: "BODY", text: "" } }; }
    if (action === "boot") { await language(); return { lang, texts: lang === "de" ? DE : null, wanted: first }; }
    if (action === "halted") return halted;
    if (action === "close") { win?.close(); return { ok: true }; }
    return desk.call(action, args);
  });

  // ── The menu ──
  /** Stops first. The window only tells of it, and comes up in the state it is in by then. */
  function stopNow() {
    halted = desk.halt().catch((e) => ({ error: { code: null, text: e.message } }));
    if (!show("stopping")) { first = "stopping"; send("stopping"); } // `first`: its page may not have asked for it yet
  }
  // Half a connection of a former start is finished or cleared; what fails here says itself when the window is opened.
  desk.settle().catch(() => {});
  app.on("before-quit", (ev) => { if (!ev.defaultPrevented && leave(() => app.quit())) ev.preventDefault(); }); // after the vault's: its "Stay" counts for this window too
  return {
    leave, stands: () => Boolean(win),
    menu: (l, t = inLanguage(l)) => [
      { label: t("Connection…"), click: () => { show("connect"); } },
      { label: t("Show Log"), click: () => { if (!show("log") && !desk.working()) send("log"); } },
      { type: "separator" },
      { label: t("Stop Agents on This Machine"), click: stopNow },
    ],
  };
}
