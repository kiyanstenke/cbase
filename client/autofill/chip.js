// The chip of autofill.js in the window: a small view of its own above the page, from files of the bundle. Over a native view nothing else can be drawn, and the page
// can neither see nor cover nor press it. It gets words and says what was pressed; it holds no value and loads nothing. With `actions` it is a question and
// stays where it is; without, all of it is one button.
import { WebContentsView, ipcMain, session } from "electron";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { vaultSenderAllowed } from "../shell-rules.js";
import { chipBounds } from "./rules.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const CHIP_URL = pathToFileURL(path.join(HERE, "chip.html")).href;
export const CHIP_FILES = Object.freeze(["chip.html", "chip.css", "chip-page.js"].map((f) => pathToFileURL(path.join(HERE, f)).href));
const LARGEST = 2_000;

/** `act(what)`: what the person did there. */
export function chipView(win, act) {
  let view = null, ready = null, wanted = null, turn = 0;
  function build() {
    const ses = session.fromPartition("cbase-autofill"); // without "persist:": in memory only
    ses.webRequest.onBeforeRequest((d, done) => done({ cancel: !CHIP_FILES.includes(d.url) }));
    ses.setPermissionRequestHandler((_wc, _permission, done) => done(false));
    ses.setPermissionCheckHandler(() => false);
    view = new WebContentsView({ webPreferences: { preload: path.join(HERE, "preload.cjs"), session: ses, sandbox: true, contextIsolation: true, nodeIntegration: false, devTools: false, spellcheck: false } });
    view.setBackgroundColor("#00000000");
    view.setVisible(false);
    const wc = view.webContents;
    wc.setWindowOpenHandler(() => ({ action: "deny" }));
    for (const ev of ["will-navigate", "will-frame-navigate", "will-redirect"]) wc.on(ev, (e) => e.preventDefault());
    win.contentView.addChildView(view);
    ready = wc.loadFile(path.join(HERE, "chip.html")).catch(() => { console.warn("cbase: autofill — the chip could not be loaded"); });
  }
  const ours = (ev) => vaultSenderAllowed({ ours: Boolean(view) && !view.webContents?.isDestroyed() && ev.sender === view.webContents, frame: ev.senderFrame }, CHIP_URL);
  // A second window takes the channels over, as in browser.js.
  const channels = {
    /** The page has drawn what was sent under `n` and says how large it is: only now it is shown. */
    "cbase:chip:size": (ev, n, width, height) => {
      if (!ours(ev) || n !== turn || !wanted || ![width, height].every((v) => Number.isFinite(v) && v > 0 && v <= LARGEST)) return;
      const bounds = chipBounds(wanted.field, wanted.zoom, wanted.area, { width: Math.ceil(width), height: Math.ceil(height) });
      if (!bounds) return;
      view.setBounds(bounds);
      win.contentView.addChildView(view); // above the tabs, whichever came last
      view.setVisible(true);
    },
    "cbase:chip:act": (ev, n, what) => { if (ours(ev) && n === turn && wanted && ["go", "dismiss", ...wanted.actions.map((a) => a.id)].includes(what)) act(what); },
  };
  for (const [name, fn] of Object.entries(channels)) { ipcMain.removeAllListeners(name); ipcMain.on(name, fn); }
  return {
    show(what) {
      if (win.isDestroyed()) return;
      if (!view) build();
      wanted = what;
      const n = ++turn;
      ready.then(() => { if (n === turn && wanted && !view.webContents.isDestroyed()) view.webContents.send("cbase:chip:show", { n, text: what.text, note: what.note, actions: what.actions }); });
    },
    hide() { turn++; wanted = null; if (view && !win.isDestroyed()) view.setVisible(false); },
    focused: () => Boolean(wanted && view && !view.webContents.isDestroyed() && view.webContents.isFocused()),
    focus() { if (wanted && view && !view.webContents.isDestroyed()) view.webContents.focus(); },
    /** The window is gone: Electron does not end its views with it. */
    close() {
      turn++;
      wanted = null;
      for (const name of Object.keys(channels)) ipcMain.removeAllListeners(name);
      if (!view) return;
      try { if (!win.isDestroyed()) win.contentView.removeChildView(view); } catch { /* torn down already */ }
      try { view.webContents.close(); } catch { /* the same */ }
      view = null;
    },
  };
}
