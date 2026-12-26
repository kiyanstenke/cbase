// The window of the vault and its two doors. It is the app's own page from the bundle, never the server's: a server that was taken over
// could otherwise read along what a person types into it.
//
//   · the server's page may say `cbaseShell.vault.open({ page, requestId })` and learns one thing: that the window is closed again. No
//     value, no error text and no outcome goes back to it (it asks the gateway itself). The requested website comes from the gateway.
//   · the window's own page speaks on `cbase:vault:call`. Heard is only this window, its main frame and exactly this file
//     (shell-rules.js vaultSenderAllowed); what it may ask for is the list in vault.js.
//
// The page itself can load nothing: a session of its own in memory whose every request but the window's own files is cancelled, a CSP that
// starts at 'none', no navigation, no second window, no permission, no developer tools. All network goes through `request` below, in the
// main process with the app's session, so that a sign-in here is one of the main window as well.
import { app, BrowserWindow, dialog, ipcMain, net, powerMonitor, session } from "electron";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { vaultPageRequest, vaultSenderAllowed } from "../shell-rules.js";
import { vaultClipboard, vaultHelper } from "./helper.js";
import { isReadableOnTheWay } from "./entry.js";
import { DE } from "./i18n-de.js";
import { deviceMemory } from "./memory.js";
import { LIMITS } from "./sheet.js";
import { API_LEVEL, createVault } from "./vault.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PAGE = path.join(HERE, "vault.html");
export const PAGE_URL = pathToFileURL(PAGE).href;
/** Everything this window loads in its life. */
export const PAGE_FILES = Object.freeze(["vault.html", "vault.css", "page-kit.js", "page-account.js", "page-logins.js", "page-confirm.js", "page.js"].map((f) => pathToFileURL(path.join(HERE, f)).href));
const SIZES = { "sign-in": [420, 440], setup: [500, 660], logins: [560, 680], confirm: [440, 560], password: [500, 700], "delete-account": [440, 420] };
const ANSWER_MS = 60_000; // opening a request can start the user's container first
const ANSWER_BYTES = 32 * 1024 * 1024;

const helperFile = () => (app.isPackaged ? path.join(process.resourcesPath, "..", "Helpers", "cbase Vault") : path.join(HERE, "..", "dist", "native", "cbase Vault"));

/** One JSON request with the session of the app: `{ status, json }`, status 0 = no answer. A redirect is no answer: the body with the proof
 *  must not travel to wherever it points. */
export function gatewayRequest(base) {
  return (method, target, body, headers = {}) => new Promise((resolve) => {
    const r = net.request({ url: `${base}${target}`, method, useSessionCookies: true, redirect: "error" });
    const clock = setTimeout(() => { r.abort(); resolve({ status: 0, json: null }); }, ANSWER_MS);
    const end = (answer) => { clearTimeout(clock); resolve(answer); };
    r.setHeader("accept", "application/json");
    r.setHeader("x-cbase-client", `mac/${app.getVersion()}; api=${API_LEVEL}`);
    for (const [k, v] of Object.entries(headers)) r.setHeader(k, v);
    r.on("response", (res) => {
      const parts = [];
      let size = 0;
      res.on("data", (d) => { size += d.length; if (size > ANSWER_BYTES) { r.abort(); end({ status: 0, json: null }); } else parts.push(d); });
      res.on("end", () => {
        let json = null;
        try { json = JSON.parse(Buffer.concat(parts).toString("utf8")); } catch { /* a page or nothing: the status speaks */ }
        end({ status: res.statusCode, json });
      });
      res.on("error", () => end({ status: 0, json: null }));
    });
    r.on("error", () => end({ status: 0, json: null }));
    if (body === undefined) r.end();
    else { r.setHeader("content-type", "application/json"); r.end(JSON.stringify(body)); }
  });
}

/** `senderMay`: the check of the server's page; `mainWindow`, `serverUrl`: main.js; `startOver`: loads the server's page anew, after the account
 *  was deleted here. Returns `leave(then)`, which main.js asks before it takes
 *  the window's parent or its server away, and `clipboardHolds()`: whether a value of the vault may stand on the clipboard. */
export function installVault({ mainWindow, serverUrl, senderMay, startOver }) {
  const helper = vaultHelper(helperFile()), clipboard = vaultClipboard(helper);
  let win = null, vault = null, opened = null, boot = null;
  let whenClosed = []; // the promises of `open`
  let goOn = []; // what waits for this window to be gone
  /** The one way out. false: no window stands here, whoever asks goes on at once. true: it closes like by its red button, the person is asked
   *  about what was typed, and `then` runs when it is gone; after "Stay" never. The window hangs on the main one: closed without this,
   *  it would go with its parent and ask nobody. */
  function leave(then) {
    if (!win || win.isDestroyed()) return false;
    goOn.push(then);
    win.close();
    return true;
  }

  async function language() {
    // The language chosen in the web client stands on its page. Only "de" and "en" are taken over, and the page gets a moment, not a say.
    const page = mainWindow()?.webContents;
    const chosen = await Promise.race([
      Promise.resolve(page?.executeJavaScript?.("document.documentElement.lang")).catch(() => null),
      new Promise((r) => { setTimeout(r, 500, null); }),
    ]);
    return chosen === "de" || chosen === "en" ? chosen : /^de\b/i.test(app.getPreferredSystemLanguages()[0] ?? "") ? "de" : "en";
  }

  function build(page) {
    const base = serverUrl().replace(/\/+$/, ""), [width, height] = SIZES[page];
    let lang = "en";
    const ses = session.fromPartition("cbase-vault"); // without "persist:": in memory only
    ses.webRequest.onBeforeRequest((d, done) => done({ cancel: !PAGE_FILES.includes(d.url) }));
    ses.setPermissionRequestHandler((_wc, _permission, done) => done(false));
    ses.setPermissionCheckHandler(() => false);
    const w = new BrowserWindow({
      width, height, minWidth: 380, minHeight: 420, parent: mainWindow() ?? undefined, show: false, title: "cbase", fullscreenable: false, backgroundColor: "#00000000",
      webPreferences: { preload: path.join(HERE, "preload.cjs"), session: ses, sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false, devTools: false, spellcheck: false },
    });
    win = w;
    w.setContentProtection(true); // left out of screenshots, recordings and shared screens
    w.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    for (const ev of ["will-navigate", "will-frame-navigate", "will-redirect", "will-attach-webview"]) w.webContents.on(ev, (e) => e.preventDefault());
    const v = createVault({
      server: new URL(base), request: gatewayRequest(base), helper, clipboard, lang: () => lang,
      memory: deviceMemory(path.join(app.getPath("userData"), "vault-device.json")),
      accountGone: startOver,
      emit: (event, data) => { if (!w.isDestroyed()) w.webContents.send("cbase:vault:event", event, data); },
      saveFile: async () => { const r = await dialog.showSaveDialog(w, { defaultPath: path.join(app.getPath("downloads"), "cbase-logins.csv") }); return r.canceled ? null : r.filePath; },
    });
    vault = v;
    // Closing over something typed asks first (page.js says so with "beforeunload"). A plain question, because the page is not to be trusted
    // less than a person's hand on the red button, but it must not be able to keep the window open.
    const say = (text) => (lang === "de" ? DE[text] ?? text : text);
    w.webContents.on("will-prevent-unload", (ev) => {
      if (w.isMinimized()) w.restore(); // the question hangs on the window: in the Dock nobody would see it
      w.show();
      const yes = dialog.showMessageBoxSync(w, { type: "question", message: say("Leave the form? What you typed there is lost."), buttons: [say("Stay"), say("Leave")], defaultId: 0, cancelId: 0 }) === 1;
      if (yes) ev.preventDefault(); else goOn = [];
    });
    // A page that loads again (View → Reload) starts from the beginning, and so does the vault.
    w.webContents.on("did-start-loading", () => v.restart());
    w.on("closed", () => {
      v.close();
      if (win === w) { win = vault = opened = boot = null; }
      for (const then of [...whenClosed.splice(0), ...goOn.splice(0)]) then();
    });
    w.once("ready-to-show", () => w.show());
    boot = async () => { lang = await language(); return { ...opened, lang, texts: lang === "de" ? DE : null, perHour: LIMITS.standingPerEntryHour, server: { url: base, host: new URL(base).host, encrypted: !isReadableOnTheWay(new URL(base).origin) } }; };
    w.loadFile(PAGE);
  }

  ipcMain.handle("cbase:vault:open", (ev, raw) => {
    const wanted = senderMay(ev) ? vaultPageRequest(raw) : null;
    if (!wanted || !serverUrl()) { if (!wanted) console.warn("cbase: vault window — request rejected"); return undefined; }
    opened = wanted;
    if (!win) build(wanted.page);
    else { win.webContents.send("cbase:vault:event", "open", wanted); if (win.isMinimized()) win.restore(); win.moveTop(); } // to be seen; the keys go on to where the person types
    return new Promise((resolve) => { whenClosed.push(() => resolve(undefined)); });
  });
  ipcMain.handle("cbase:vault:call", (ev, action, args) => {
    const ours = Boolean(win) && !win.isDestroyed() && ev.sender === win.webContents;
    if (!vaultSenderAllowed({ ours, frame: ev.senderFrame }, PAGE_URL)) { console.warn("cbase: vault window — foreign sender rejected"); return { ok: false, code: "BODY" }; }
    if (action === "boot") return boot();
    if (action === "close") { win.close(); return { ok: true }; } // asks like the red button where something typed waits
    return vault.call(action, args);
  });
  for (const ev of ["lock-screen", "suspend", "user-did-resign-active"]) powerMonitor.on(ev, () => vault?.lock("screen"));
  for (const ev of ["resume", "unlock-screen"]) powerMonitor.on(ev, () => { vault?.wake(); clipboard.wake(); });
  // First this window, then the app: a "Stay" ends the quitting, and the clock of the clipboard goes on.
  app.on("before-quit", (ev) => { if (leave(() => app.quit())) ev.preventDefault(); else clipboard.quit(); });
  return { leave, clipboardHolds: () => clipboard.holds() };
}
