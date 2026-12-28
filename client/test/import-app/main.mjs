// The cookies of an import in the real Electron, for client/test/import-electron.test.mjs: import/native.js over profiles in a data folder of its own (CBASE_BENCH_DATA), and with the real browser.js over
// it, in one window nobody sees, pages from a server of its own on this machine. No network.
// Writes what it saw as JSON into the file of CBASE_BENCH_OUT. The test judges, not this file.
import { app, BrowserWindow, ipcMain, session, webContents } from "electron";
import fs from "node:fs";
import http from "node:http";
import { installBrowser } from "../../browser.js";
import { scopeProfile } from "../../browser-rules.js";
import { nativeCookies } from "../../import/native.js";
import { AT, COOKIES, DAY, OTHERS } from "./cookies.mjs";

const { CBASE_BENCH_OUT: OUT, CBASE_BENCH_DATA: DATA } = process.env;
app.setPath("userData", DATA);
app.commandLine.appendSwitch("use-mock-keychain");
// Nobody sees these pages, and macOS then gives them the lowest priority there is (4 instead of 47, measured): on a busy Mac they stood still for more than 30 s.
app.commandLine.appendSwitch("disable-renderer-backgrounding");
app.setActivationPolicy("accessory"); // no icon in the Dock
const got = {};
app.on("window-all-closed", () => {});
let away = () => {}; // the views go before the process
const end = (error) => { if (error) got.error = String(error?.stack ?? error); fs.writeFileSync(OUT, JSON.stringify(got)); try { away(); } catch { /* told already */ } setImmediate(() => app.exit(0)); };
setInterval(() => { if (process.ppid === 1) app.exit(1); }, 1_000); // the test is gone, killed perhaps
process.on("unhandledRejection", end);
process.on("uncaughtException", end);

const shown = ({ name, value, domain, hostOnly, path, secure, httpOnly, sameSite, expirationDate }) => ({ name, value, domain, hostOnly, path, secure, httpOnly, sameSite, days: Math.round((expirationDate - AT) / 86_400) });
const held = async (scope) => (await session.fromPartition(scopeProfile(scope)).cookies.get({})).map(shown).sort((a, b) => (a.name < b.name ? -1 : 1));
const names = async (scope) => (await held(scope)).map((c) => c.name);

const turn = () => new Promise((r) => { setTimeout(r, 15); });
const seen = []; // every request the website got, with its session
/** Waits for what has to come. Counted in turns: a run in which it never does ends some day, and says where. */
const until = async (what) => { for (let i = 0; i < 2_000; i++) { const v = await what(); if (v) return v; await turn(); } throw new Error(`does not come: ${what}; asked for: ${JSON.stringify(seen)}`); };

/** A website that renews its session with every answer, and gives whoever comes without a cookie one of its own. `/slow…` waits for `go()`. */
async function website() {
  const held = [];
  const server = http.createServer((q, r) => {
    const { cookie = null } = q.headers, sid = /(?:^|; )sid=([^;]*)/.exec(cookie ?? "")?.[1] ?? null;
    seen.push([q.url, sid]);
    const answer = () => {
      r.setHeader("set-cookie", sid ? `sid=${sid}; Path=/; Max-Age=86400; HttpOnly` : cookie ? [] : "visitor=1; Path=/; Max-Age=86400");
      r.setHeader("content-type", q.url === "/sw.js" ? "text/javascript" : "text/html");
      r.end({ "/sw.js": `addEventListener("install", () => skipWaiting()); addEventListener("activate", (e) => e.waitUntil(clients.claim())); addEventListener("fetch", (e) => { if (e.request.url.endsWith("worker")) e.respondWith(fetch(e.request)); });`,
        "/embed": `<iframe src="http://localhost:${server.address().port}/framed"></iframe>` }[q.url] ?? `<title>${q.url}</title>`);
    };
    if (q.url.startsWith("/slow")) held.push({ path: q.url, sid, go: () => new Promise((done) => { r.once("close", done); answer(); }) }); else answer();
  });
  server.keepAliveTimeout = 0; // on a busy Mac it would hang up on a tab that is just asking
  await new Promise((ok) => { server.listen(0, "127.0.0.1", ok); });
  const { port } = server.address();
  return { at: `http://localhost:${port}`, other: `http://127.0.0.1:${port}`, held, go: () => Promise.all(held.splice(0).map((x) => x.go())), asked: (path) => seen.filter(([p]) => p === path).map(([, sid]) => sid) };
}

/** What happens to the sign-ins of a website while its tabs are there: browser.js, native.js and a server that answers late. */
async function withTabs(jar) {
  const web = await website(), win = new BrowserWindow({ show: false, focusable: false, frame: false, opacity: 0, skipTaskbar: true, width: 900, height: 700, webPreferences: { backgroundThrottling: false } });
  await win.loadURL("about:blank");
  const tabs = (...urls) => ({ urls, active: 0 }), tidy = {};
  const settings = { browserTabs: { "proj:open": tabs(`${web.at}/page`, `${web.other}/embed`), "proj:waits": tabs(`${web.at}/waits`), "proj:left": tabs(`${web.at}/left`), "proj:silent": tabs(`${web.at}/silent`) } };
  ({ unregister: away } = installBrowser({
    win, startForward: async () => ({ error: "none here" }), forwards: new Map([["x", { port: 1, localPort: Number(new URL(web.at).port), instance: "p1/main" }]]), serverUrl: () => "http://gateway.test", sessionRequest: async () => "{}",
    readSettings: () => settings, writeSettings: (s) => Object.assign(settings, s), senderMay: () => true, openExternally() {}, activeInstance: () => null,
    logins: { known: async () => null, workspaces: async () => null, forget() {}, open() {}, never() {}, say: (text) => text, opened: (scope) => tidy[scope] ?? null },
  }));
  const pane = (channel, ...args) => ipcMain._invokeHandlers.get(channel)({ sender: win.webContents, senderFrame: win.webContents.mainFrame }, ...args);
  const ses = (scope) => session.fromPartition(scopeProfile(scope)), sid = (value) => ({ ...COOKIES[0], value, domain: "localhost", secure: false, sourceScheme: "NonSecure" });
  const cookies = async (scope) => (await ses(scope).cookies.get({ domain: "localhost" })).map((c) => `${c.name}=${c.value}`).sort();
  /** After this whatever was sent before has arrived, and what came with an answer lies in the profile. */
  const passed = async (scope) => { for (let i = 0; i < 3; i++) await (await ses(scope).fetch(`${web.other}/passed`)).text(); };

  // A tab stands open, and three requests are under way: of the page, one that outlives it, and one of its service worker.
  // Its first sign-in came without native.js: nothing of that listens yet when the first requests go out, as after a start of the app.
  await ses("proj:open").cookies.set({ url: web.at, name: "sid", value: "one", httpOnly: true, expirationDate: AT + DAY });
  await pane("cbase:browser:open", "proj:open");
  const page = await until(() => webContents.getAllWebContents().find((w) => w.getURL() === `${web.at}/page` && !w.isLoading()));
  await until(() => web.asked("/framed").length);
  await page.executeJavaScript(`navigator.serviceWorker.register("/sw.js").then(() => navigator.serviceWorker.controller ?? new Promise((r) => { navigator.serviceWorker.addEventListener("controllerchange", r); })).then(() => 1)`);
  const slow = async () => {
    await page.executeJavaScript(`for (const [p, o] of [["page", {}], ["outlives", { keepalive: true }], ["worker", {}]]) fetch("/slow-" + p, o).catch(() => {}); 1`);
    const under = () => Object.fromEntries(web.held.map((x) => [x.path, x.sid]));
    // Seen missing in two gates of 28.12.2026, before the pages kept their priority: if it happens again, this says who did not answer.
    await until(() => Object.keys(under()).length === 3).catch(async (e) => {
      const within = (p) => Promise.race([p.catch(String), new Promise((r) => { setTimeout(r, 2_000, "no answer"); })]);
      const state = await within(page.executeJavaScript(`navigator.serviceWorker.ready.then((r) => [document.visibilityState, r.active?.state, r.waiting?.state, navigator.serviceWorker.controller?.state].join())`));
      const past = await within(ses("proj:open").fetch(`${web.other}/passed`).then((r) => r.status));
      throw new Error(`${e.message}; held: ${JSON.stringify(under())}; page crashed: ${page.isCrashed()}, its worker: ${state}; running workers: ${JSON.stringify(ses("proj:open").serviceWorkers.getAllRunning())}; past the worker: ${past}`);
    });
    return under();
  };
  await slow();
  await jar.put(["proj:open"], "localhost", [sid("two")]);
  await web.go();
  await passed("proj:open");
  got.imported = await cookies("proj:open");
  got.under = await slow();
  got.takenOut = await jar.take(["proj:open"], "localhost");
  got.empty = await cookies("proj:open");
  await web.go();
  await until(() => web.asked("/page").length > 1 && web.asked("/framed").length > 1 && !page.isLoading());
  await passed("proj:open");
  got.since = { cookies: await cookies("proj:open"), page: web.asked("/page"), embed: web.asked("/embed").length, frame: web.asked("/framed").length };

  // The tabs a place remembers wait for the comparison, and go out without what was taken away.
  const open = async (scope) => { let done; tidy[scope] = new Promise((r) => { done = r; }); await jar.put([scope], "localhost", [sid("one")]); got.loading = (await pane("cbase:browser:open", scope)).tabs[0].loading; await passed(scope); return done; };
  let done = await open("proj:waits");
  got.waits = [got.loading, [...web.asked("/waits")]];
  await jar.take(["proj:waits"], "localhost");
  done();
  await until(() => web.asked("/waits").length);
  got.waits.push(web.asked("/waits"));
  // The person goes somewhere else in the meantime: that stays.
  done = await open("proj:left");
  await pane("cbase:browser:navigate", "proj:left", `${web.at}/elsewhere`);
  await until(() => web.asked("/elsewhere").length);
  done();
  await turn();
  await passed("proj:left");
  got.left = web.asked("/left").length;
  // No answer ever: the tab loads all the same.
  await open("proj:silent");
  got.silent = web.asked("/silent").length;
  await until(() => web.asked("/silent").length);
}

app.whenReady().then(async () => {
  const jar = nativeCookies({ session, webContents }), [ws, proj] = ["ws:W1", "proj:p1"], [sid] = COOKIES;
  for (const scope of [ws, proj]) for (const c of OTHERS) await session.fromPartition(scopeProfile(scope)).cookies.set(c);
  got.before = await names(ws);
  got.out = await jar.put([ws], "shop.example", COOKIES);
  got.after = await held(ws);
  got.elsewhere = await names(proj);
  got.localOut = await jar.put([proj], "localhost", [{ ...sid, name: "dev", domain: "localhost", secure: false, sourceScheme: "NonSecure", sourcePort: 3000 }]);
  got.local = (await held(proj)).find((c) => c.name === "dev");
  for (const name of ["one", "two"]) await jar.put([proj], `${name}.github.io`, [{ ...sid, name, domain: `${name}.github.io` }]);
  got.neighbours = await names(proj);
  await jar.take([ws, proj], "shop.example");
  got.taken = [await names(ws), await names(proj)];
  await withTabs(jar);
  end();
});
