// The window of the vault and its doors. It is the app's own page from the bundle, never the server's: a server that was taken over
// could otherwise read along what a person types into it.
//
//   · the server's page may say `cbaseShell.vault.open({ page, … })` (shell-rules.js vaultPageRequest: ids and the name of a website, no words) and learns one thing:
//     that the window is closed again. No value, no error text and no outcome goes back to it (it asks the gateway itself). What the window
//     shows comes from the gateway, the requested website too.
//   · the app itself brings up "fill" and "keep", after a click on the chip in the native browser (`logins.open`). No page of the server can: its "keep"
//     names an offer of a streamed browser, and what that is about comes from the gateway like everything else.
//   · the window's own page speaks on `cbase:vault:call`. Heard is only this window, its main frame and exactly this file
//     (shell-rules.js vaultSenderAllowed); what it may ask for is the list in vault.js.
//
// The page itself can load nothing: a session of its own in memory whose every request but the window's own files is cancelled, a CSP that
// starts at 'none', no navigation, no second window, no permission, no developer tools. All network goes through `request` below, in the
// main process with the app's session, so that a sign-in here is one of the main window as well.
import { app, BrowserWindow, dialog, ipcMain, net, powerMonitor, session, webContents } from "electron";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { sweep } from "../import/database.js";
import { importsKept } from "../import/kept.js";
import { nativeCookies } from "../import/native.js";
import { browserReader } from "../import/reader.js";
import { levelDbReader } from "../import/storage.js";
import { loadParts } from "../machine/parts.js";
import { VAULT_OPEN_EVERY_MS, vaultPageRequest, vaultSenderAllowed } from "../shell-rules.js";
import { vaultClipboard, vaultHelper } from "./helper.js";
import { isReadableOnTheWay } from "./entry.js";
import { placesView, vaultView } from "./answers.js";
import { DE } from "./i18n-de.js";
import { deviceMemory } from "./memory.js";
import { LIMITS } from "./sheet.js";
import { turns } from "./turns.js";
import { API_LEVEL, createVault } from "./vault.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PAGE = path.join(HERE, "vault.html");
export const PAGE_URL = pathToFileURL(PAGE).href;
/** Everything this window loads in its life. */
export const PAGE_FILES = Object.freeze(["vault.html", "vault.css", "page-kit.js", "page-account.js", "page-logins.js", "page-place.js", "page-confirm.js", "page-import.js", "page-signins.js", "page-fill.js", "page-keep.js", "page.js"].map((f) => pathToFileURL(path.join(HERE, f)).href));
const SIZES = { "sign-in": [420, 440], setup: [500, 660], logins: [560, 680], confirm: [440, 560], password: [500, 700], "delete-account": [440, 420], import: [560, 720], fill: [440, 460], keep: [440, 600] };
const ANSWER_MS = 60_000; // opening a request can start the user's container first
const ANSWER_BYTES = 32 * 1024 * 1024;
const KNOWN_MS = 30_000; // so long the native browser goes by what it has read of the vault

/** Full Disk Access in the System Settings. No page has a say in this address, so it does not go through the rule for addresses from outside (main.js openExternally). */
const FULL_DISK = "x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles";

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
 *  the window's parent or its server away, `clipboardHolds()`: whether a value of the vault may stand on the clipboard, and `logins`: what the native
 *  browser of this app needs of the vault (below). */
export function installVault({ mainWindow, serverUrl, senderMay, startOver }) {
  const helper = vaultHelper(helperFile()), clipboard = vaultClipboard(helper);
  // Copies of what another browser keeps lie here for the moment they are read. What a crash left goes now.
  const work = path.join(app.getPath("userData"), "import");
  // One for all windows and for what is compared without any: two of them would write over each other.
  const memory = deviceMemory(path.join(app.getPath("userData"), "vault-device.json")), jar = nativeCookies({ session, webContents });
  const keptAt = (base) => importsKept({ memory, host: new URL(base).hostname, request: gatewayRequest(base), jar });
  /** The imports of the server this app is at right now, null without one. The same object for the same server: it looks once at a time. */
  let atServer = { base: null, kept: null };
  const imported = () => {
    const base = serverUrl()?.replace(/\/+$/, "") || null;
    if (atServer.base !== base) atServer = { base, kept: base && keptAt(base) };
    return atServer.kept;
  };
  sweep(work).catch(() => console.warn("cbase: vault window — copies of an import could not be deleted"));
  let win = null, vault = null, opened = null, boot = null;
  let job = null; // the form a person clicked the chip at (forms.js), as long as this window stands
  let whenClosed = []; // the promises of `open`
  let goOn = []; // what waits for this window to be gone
  /** The one way out. false: no window stands here, whoever asks goes on at once. true: it closes like by its red button, the person is asked
   *  about what was typed, and `then` runs when it is gone; after "Stay" never. The window hangs on the main one: closed without this,
   *  it would go with its parent and ask nobody. */
  function leave(then) {
    if (!win || win.isDestroyed()) { over(); return false; }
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
    const chosen = async (options) => { const r = await dialog.showOpenDialog(w, options); return r.canceled ? null : r.filePaths[0] ?? null; };
    const v = createVault({
      server: new URL(base), request: gatewayRequest(base), helper, clipboard, lang: () => lang,
      memory, kept: imported(),
      accountGone: startOver,
      emit: (event, data) => { if (!w.isDestroyed()) w.webContents.send("cbase:vault:event", event, data); },
      saveFile: async () => { const r = await dialog.showSaveDialog(w, { defaultPath: path.join(app.getPath("downloads"), "cbase-logins.csv") }); return r.canceled ? null : r.filePath; },
      openFile: () => chosen({ properties: ["openFile"], filters: [{ name: "CSV", extensions: ["csv", "txt", "tsv"] }], defaultPath: app.getPath("downloads") }),
      openSettings: () => { execFile("/usr/bin/open", [FULL_DISK], () => { /* the page says where it is, too */ }); },
      job: () => job,
      computerName: async () => (await loadParts()).platform?.name(),
      // In the main process and not in the helper: macOS lets only an app of its own into another one's data, not a program that comes with it.
      reader: browserReader({
        home: app.getPath("home"), work, server: new URL(base), helper, lang: () => lang, readLevelDb: levelDbReader({ BrowserWindow, session }),
        chooseFolder: (folder) => chosen({ properties: ["openDirectory", "showHiddenFiles"], defaultPath: folder }),
      }),
    });
    vault = v;
    // Closing over something typed asks first (page.js says so with "beforeunload"). A plain question, because the page is not to be trusted
    // less than a person's hand on the red button, but it must not be able to keep the window open.
    const say = (text) => (lang === "de" ? DE[text] ?? text : text);
    w.webContents.on("will-prevent-unload", (ev) => {
      if (w.isMinimized()) w.restore(); // the question hangs on the window: in the Dock nobody would see it
      w.show();
      const yes = dialog.showMessageBoxSync(w, { type: "question", message: say("Leave this page? What you have not saved or read yet is lost."), buttons: [say("Stay"), say("Leave")], defaultId: 0, cancelId: 0 }) === 1;
      if (yes) ev.preventDefault(); else goOn = [];
    });
    // A page that loads again (View → Reload) starts from the beginning, and so does the vault.
    w.webContents.on("did-start-loading", () => v.restart());
    w.on("closed", () => {
      asked.drop(); // the person closed it: what the page still wanted does not bring it back
      v.close();
      if (win === w) { win = vault = opened = boot = job = null; }
      logins.forget(); // what was changed here counts at the next field
      for (const then of [...whenClosed.splice(0), ...goOn.splice(0)]) then();
    });
    w.once("ready-to-show", () => w.show());
    boot = async () => { lang = await language(); return { ...opened, lang, texts: lang === "de" ? DE : null, perHour: LIMITS.standingPerEntryHour, server: { url: base, host: new URL(base).host, encrypted: !isReadableOnTheWay(new URL(base).origin) } }; };
    w.loadFile(PAGE);
  }

  const turnTo = (wanted) => {
    if (!serverUrl()) { over(); return; }
    opened = wanted;
    if (!win) build(wanted.page);
    else { win.webContents.send("cbase:vault:event", "open", wanted); if (win.isMinimized()) win.restore(); win.moveTop(); } // to be seen; the keys go on to where the person types
  };
  const asked = turns({ every: VAULT_OPEN_EVERY_MS, go: turnTo });

  // ── For the native browser (../autofill/autofill.js) ──
  // What stands beside a form is told from the list the server shows to whoever is signed in: websites, user names and places, without any key. What it
  // says is checked where it counts, in the window.
  let lang = "en";
  const read = async (target, view) => {
    if (!serverUrl()) return null;
    const r = await gatewayRequest(serverUrl().replace(/\/+$/, ""))("GET", target);
    return r.status === 200 ? view(r.json) : null;
  };
  /** What `load` brought, for a while. null = unknown, and that is asked again at the next field. */
  const remembered = (load) => {
    let kept = null;
    return {
      get() {
        if (!kept || Date.now() - kept.at >= KNOWN_MS) {
          const mine = { at: Date.now() };
          kept = mine;
          mine.answer = load().catch(() => null).then((v) => { if (v === null && kept === mine) kept = null; return v; });
        }
        return kept.answer;
      },
      forget() { kept = null; },
    };
  };
  const list = remembered(async () => {
    const [v] = await Promise.all([read("/gw/vault", vaultView), language().then((l) => { lang = l; })]);
    return v && { exists: v.exists, never: v.exists ? v.never : null, keeps: v.exists && v.aside !== null, entries: v.entries.map(({ id, sites, username, hasPassword, hasTotp, scopes }) => ({ id, sites, username, hasPassword, hasTotp, scopes })) };
  });
  const places = remembered(() => read("/api/workspaces", placesView));
  const logins = {
    /** `{ exists, never, keeps, entries }`, null: unknown. `never`: the websites nobody wants to be asked about, null for a server that keeps no such list; `keeps`: it keeps passwords that were set
     *  aside. Without a ciphertext: nobody here opens one. */
    known: list.get,
    /** `[{ id, projects: [{ id }] }]`, null: unknown. */
    workspaces: places.get,
    /** Somebody else may be signed in, or something was changed. */
    forget() { list.forget(); places.forget(); },
    /** A person clicked the chip: at once, and with the keys, unlike a wish of the server's page. */
    open(wanted) {
      job = { ...wanted, id: randomUUID() };
      asked.drop();
      turnTo({ page: wanted.page, requestId: null });
      win?.focus();
    },
    /** "Never for this website". The list only keeps a question away, so nothing is opened for it. Without an answer the question comes again. */
    async never(origin) {
      if (serverUrl()) await gatewayRequest(serverUrl().replace(/\/+$/, ""))("PUT", "/gw/vault/never", { origin, on: true }).catch(() => null);
      list.forget();
    },
    /** The browser of a place opens: what was imported there and has been taken out since, on whatever device, goes from it. A promise: its pages wait for that; null: nothing of an import lies there. */
    opened(scope) { try { return imported()?.concerns(scope) ? imported().settle() : null; } catch { return null; /* the notes of this Mac cannot be read: the window says so */ } },
    say: (text, params = {}) => (lang === "de" ? DE[text] ?? text : text).replace(/\{(\w+)\}/g, (m, k) => params[k] ?? m),
  };
  /** Nothing waits any more, and no window will come for it. */
  function over() { asked.drop(); for (const then of whenClosed.splice(0)) then(); }
  ipcMain.handle("cbase:vault:open", (ev, raw) => {
    const wanted = senderMay(ev) ? vaultPageRequest(raw) : null;
    if (!wanted || !serverUrl()) { if (!wanted) console.warn("cbase: vault window — request rejected"); return undefined; }
    return new Promise((resolve) => { whenClosed.push(() => resolve(undefined)); asked.ask(wanted); });
  });
  // The page of the server has taken an import out. It says no more than that: which one, the list of the server tells.
  ipcMain.on("cbase:vault:imports", (ev) => { if (senderMay(ev)) void imported()?.settle(); });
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
  return { leave, clipboardHolds: () => clipboard.holds(), logins };
}
