// The window for connected machines in the real Electron, for client/test/machine-electron.test.mjs: the real machine.js with its page, preload and session, never shown, and a server
// of its own on this machine in place of the gateway. Its home is a throwaway folder, so no service is found and none is installed; this Electron is signed by nobody, so none could be.
// Writes what it saw as JSON into the file of CBASE_BENCH_OUT; its data folder is CBASE_BENCH_DATA. The test judges, not this file.
import { app, BrowserWindow, ipcMain, session } from "electron";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { installMachine, packageFetch } from "../../machine.js";
import { loadParts } from "../../machine/parts.js";
import { gatewayRequest } from "../../vault/window.js";

const { CBASE_BENCH_OUT: OUT, CBASE_BENCH_DATA: DATA } = process.env;
const HOME = path.join(DATA, "home");
fs.mkdirSync(HOME, { recursive: true });
app.setPath("userData", DATA);
app.setPath("home", HOME);
process.env.HOME = HOME;
app.commandLine.appendSwitch("use-mock-keychain");
// Nobody sees these pages, and macOS then gives them the lowest priority there is (4 instead of 47, measured): on a busy Mac they stood still for more than 30 s.
app.commandLine.appendSwitch("disable-renderer-backgrounding");
app.setActivationPolicy("accessory"); // no icon in the Dock
app.on("window-all-closed", () => {});
BrowserWindow.prototype.show = () => {}; // the window comes up for nobody
const got = new Proxy({}, { set(t, k, v) { t[k] = v; fs.writeFileSync(OUT, JSON.stringify(t)); return true; } });
const end = (error) => { if (error) got.error = String(error?.stack ?? error); setImmediate(() => app.exit(0)); };
setInterval(() => { if (process.ppid === 1) app.exit(1); }, 1_000); // the test is gone, killed perhaps
process.on("unhandledRejection", end);
process.on("uncaughtException", end);
const turn = () => new Promise((r) => { setTimeout(r, 15); });
const until = async (what) => { for (let i = 0; i < 6_000; i++) { const v = await what(); if (v) return v; await turn(); } throw new Error(`does not come: ${what}`); };

app.whenReady().then(async () => {
  const bytes = crypto.randomBytes(200_000), sha256 = crypto.createHash("sha256").update(bytes).digest("hex"), heard = [];
  const { target } = await loadParts();
  const server = http.createServer((q, r) => {
    const { pathname } = new URL(q.url, "http://localhost");
    heard.push([q.method, pathname, { cookie: q.headers.cookie ?? null, origin: q.headers.origin ?? null, site: q.headers["sec-fetch-site"] ?? null }]);
    const json = (status, body) => r.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
    if (pathname === "/gw/me") json(200, { user: { username: "ada", role: "user" } });
    else if (pathname === "/gw/machines") json(200, { machines: [], packages: [], offers: [{ target: target(), version: "1.2.3", sha256, size: bytes.length }] });
    else if (pathname === "/gw/machines/pairings") json(201, {});
    else if (pathname === `/gw/machine/package/${sha256}`) r.writeHead(200).end(bytes);
    else if (pathname.startsWith("/gw/machine/package/")) r.writeHead(302, { location: `/gw/machine/package/${sha256}` }).end();
    else r.writeHead(200, { "content-type": "text/html" }).end("<!doctype html><html lang=de><title>cbase</title>");
  });
  await new Promise((ok) => { server.listen(0, "127.0.0.1", ok); });
  const base = `http://localhost:${server.address().port}`;
  await session.defaultSession.cookies.set({ url: base, name: "cbase_gw", value: "session-placeholder" });
  const win = new BrowserWindow({ show: false, focusable: false, frame: false, opacity: 0, skipTaskbar: true, width: 900, height: 700 });
  await win.loadURL(base);

  const { leave, stands } = installMachine({ mainWindow: () => win, serverUrl: () => base, senderMay: () => true });
  const pane = (channel, ...args) => ipcMain._invokeHandlers.get(channel)({ sender: win.webContents, senderFrame: win.webContents.mainFrame }, ...args);
  got.status = await pane("cbase:machine:status");
  let closed = false;
  void pane("cbase:machine:open", "connect").then((v) => { closed = v === undefined; });
  const own = await until(() => BrowserWindow.getAllWindows().find((w) => w !== win));
  const faults = [];
  own.webContents.on("console-message", (e) => faults.push(e.message));
  const inPage = (js) => own.webContents.executeJavaScript(js);
  await until(() => inPage("!!document.querySelector('h1')").catch(() => false));
  got.page = await inPage("({ text: document.body.textContent.replace(/\\s+/g, ' '), radius: getComputedStyle(document.querySelector('button')).borderRadius, bridge: Object.keys(window.cbaseMachine).sort(), node: typeof require + typeof process, lang: document.documentElement.lang })");
  got.faults = [...faults];
  // What the page would try if somebody else's script ran in it.
  const before = heard.length;
  got.tries = await inPage(`(async () => {
    const no = async (run) => { try { return String(await run()); } catch { return "refused"; } };
    const image = () => new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok("loaded"); i.onerror = bad; i.src = "${base}/x.png"; });
    return [await no(() => fetch("${base}/x").then(() => "loaded")), await no(image), String(window.open("${base}/x")), await no(() => { document.body.innerHTML = "<b>x</b>"; return "written"; }), await no(() => { (0, eval)("1"); return "ran"; })];
  })()`);
  await inPage(`void (location.href = "${base}/away")`).catch(() => {});
  await turn();
  got.still = own.webContents.getURL().endsWith("/machine/page.html");
  got.heard = heard.length - before;
  got.stands = stands();
  leave(() => setImmediate(() => { got.left = [closed, stands()]; }));
  await until(() => got.left);

  // What the gateway sees of the requests of the main process.
  heard.length = 0;
  await gatewayRequest(base)("POST", "/gw/machines/pairings", {});
  const { Gateway } = await loadParts(), gateway = new Gateway({ server: base, key: null, fetch: packageFetch }), file = path.join(DATA, "package");
  await gateway.download({ sha256, file, most: 1_000_000 });
  got.whole = fs.readFileSync(file).equals(bytes);
  got.redirected = await gateway.download({ sha256: "0".repeat(64), file: `${file}-2`, most: 1_000_000 }).then(() => "followed", () => "refused");
  const abort = new AbortController();
  abort.abort();
  got.aborted = await gateway.download({ sha256, file: `${file}-3`, most: 1_000_000, signal: abort.signal }).then(() => "loaded", () => "refused");
  got.requests = heard;
  got.home = fs.readdirSync(HOME);
  end();
}).catch(end);
