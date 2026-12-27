// What the tests of the sign-in share: one real browser under the server's own rules (browsers.js), the websites (signin-site.mjs), an agent
// at the gate, and one whole sign-in as the server does it — look, approve, fill.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { gateClient } from "./cdp-client.mjs";
import { noDownloads } from "./no-downloads.mjs";
import { startSite } from "./signin-site.mjs";

// What takes so long hangs, on any machine: then it is a red line with a name, not a run without end.
const HANGS_MS = 150_000;
const bounded = async (promise, what) => {
  let timer = null;
  const late = new Promise((_, no) => { timer = setTimeout(() => no(new Error(`it hangs: ${what}`)), HANGS_MS); });
  try { return await Promise.race([promise, late]); } finally { clearTimeout(timer); }
};
export async function waitFor(check, what) {
  for (let i = 1; ; i++) {
    const v = await check();
    if (v) return v;
    if (i % 1200 === 0) console.error(`[waiting] ${what}`);
    if (i > HANGS_MS / 25) throw new Error(`it never came to that: ${what}`);
    await new Promise((r) => { setTimeout(r, 25); });
  }
}
export const marker = () => `Sesame-${crypto.randomBytes(9).toString("hex")}`;

export async function startBench() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-signin-"));
  const site = await startSite({ folder: root, switches: ["--disable-popup-blocking"] });
  const { setDirs } = await import("../electron/server/app-state.js");
  setDirs({ data: path.join(root, "data"), scratch: path.join(root, "scratch") });
  const B = await import("../electron/server/browsers.js");
  const { fillForm, measureHeld, releaseHeld } = await import("../electron/server/vault/fill.js");
  const { measureTab } = await import("../electron/server/vault/page.js");
  let n = 0;
  site.right = marker();

  /** A browser of its own, with a profile the test may have prepared. */
  async function browser(prepare = null) {
    const profileDir = path.join(root, `profile-${++n}`);
    prepare?.(profileDir);
    const { id } = await B.ensureUserBrowser({ scopeKey: `ws:${n}`, profileDir, label: "t", workspaceId: "w" });
    return Object.assign(await noDownloads(B.getBrowser(id)), { dir: profileDir });
  }
  /** B's own line with the comforts of a client, on a new tab at `url`, where nobody is signed in. */
  async function tabAt(s, url, { wait = true } = {}) {
    await forgetful(s);
    const { targetId } = await s.cdp.send("Target.createTarget", { url: "about:blank" });
    const { sessionId } = await s.cdp.send("Target.attachToTarget", { targetId, flatten: true });
    // A page that greets with a dialog waits for a person where one is watching (browsers.js): this is that person.
    const off = greeted(s, sessionId);
    const go = s.cdp.send("Page.navigate", { url }, sessionId);
    if (wait) {
      await go;
      await waitFor(async () => (await evaluate(s.cdp, sessionId, "document.readyState").catch(() => "")) === "complete", `${url} is loaded`);
    } else void go.catch(() => {});
    off();
    return { targetId, sessionId };
  }
  const evaluate = async (line, sessionId, expression) => (await bounded(line.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }, sessionId), expression.slice(0, 80))).result.value;
  // A handler of the line stays for good, so each asks whether it still counts.
  function greeted(s, sessionId) {
    let on = true;
    s.cdp.onEvent((m) => { if (on && m.sessionId === sessionId && m.method === "Page.javascriptDialogOpening") void s.cdp.send("Page.handleJavaScriptDialog", { accept: true }, sessionId).catch(() => {}); });
    void s.cdp.send("Page.enable", {}, sessionId).catch(() => {});
    return () => { on = false; };
  }
  /** An agent at the gate, attached to the tab. */
  async function agent(s, targetId) {
    const c = await gateClient(s.cdp);
    return { ...c, page: targetId ? await c.attach(targetId) : null };
  }
  /** Look until the page has a form, or says for certain why not. */
  const measured = async (s, targetId, wanted = (m) => m.code !== "no_form") => waitFor(async () => { const m = await measureTab(s.cdp, targetId).catch(() => null); return m && wanted(m) ? m : null; }, "the form is measured");

  /** Nobody is signed in anywhere: the pages of the sites show their forms again. */
  const forgetful = async (s) => {
    await s.cdp.send("Storage.clearCookies");
    const { targetId } = await s.cdp.send("Target.createTarget", { url: "about:blank", hidden: true });
    const { sessionId } = await s.cdp.send("Target.attachToTarget", { targetId, flatten: true });
    await s.cdp.send("Storage.clearDataForOrigin", { origin: "https://login.example.com", storageTypes: "local_storage" }, sessionId);
    await s.cdp.send("Target.closeTarget", { targetId });
  };
  /**
   * One sign-in at `url` → `{ measured, status, domains, value, posts, left }`. `prepare({ s, tab })` before the look, `between` after it, `during`
   * beside the filling; `look: false`: the approval is made up from the address.
   */
  async function signIn(s, url, { password = site.right, username = "ada@example.com", prepare, between, during, look = true, request = {}, times, tab: given, codeWaitMs} = {}) {
    const tab = given || await tabAt(s, url);
    if (given) await forgetful(s);
    await prepare?.({ s, tab });
    const m = look ? await measured(s, tab.targetId) : { origin: new URL(url).origin, topOrigin: new URL(url).origin, fields: ["username", "password"], url };
    const from = site.seen.length;
    if (m.code) return { measured: m, tab, posts: [], left: "" };
    await between?.({ s, tab, measured: m });
    const value = { username, password };
    const running = fillForm(s.id, { purpose: "login", url: m.url, origin: m.origin, topOrigin: m.topOrigin, fields: m.fields, ...request }, value, { tab: tab.targetId, times, codeWaitMs });
    const [{ status, domains, detail }] = await bounded(Promise.all([running, during?.({ s, tab })]), `the sign-in at ${url}`);
    return { measured: m, tab, status, domains, detail, value, posts: site.seen.slice(from).filter((x) => x.method === "POST").map((x) => x.path), left: await addressOf(s, tab.targetId) };
  }
  const addressOf = async (s, targetId) => (await s.cdp.send("Target.getTargets").catch(() => ({ targetInfos: [] }))).targetInfos.find((t) => t.targetId === targetId)?.url;
  const enterCode = (s, m, code, { times, tab, signal } = {}) => fillForm(s.id, { purpose: "code", url: m.url, origin: m.origin, topOrigin: m.topOrigin, fields: ["code"], signal }, { code }, { times, tab: tab?.targetId });
  /** Everything an agent can read in the browser as it is now, in one text: every tab with its fields, storage, address and history. */
  async function readable(s) {
    const a = await agent(s);
    const all = [];
    for (const t of await a.pages()) {
      const page = await a.attach(t.targetId);
      all.push(t.url, t.title, JSON.stringify(await a.send("Page.getNavigationHistory", {}, page)));
      await a.send("Runtime.enable", {}, page); // the console so far is told again
      await a.send("Log.enable", {}, page);
      all.push(await a.evaluate(page, `(() => { const seen = []; const walk = (d) => { for (const e of d.querySelectorAll("*")) { if ("value" in e) seen.push(String(e.value)); if (e.shadowRoot) walk(e.shadowRoot); }
        for (const f of d.querySelectorAll("iframe")) { try { walk(f.contentDocument); } catch {} } }; walk(document);
        let kept = ""; try { kept = JSON.stringify([localStorage, sessionStorage, document.cookie]); } catch {}
        return [seen.join("|"), document.documentElement.outerHTML, kept, JSON.stringify(history.state), document.referrer].join("\\n"); })()`));
    }
    all.push(JSON.stringify(a.events));
    a.close();
    return all.join("\n");
  }
  /** The session the holder of the lock has on the tab, and commands on it (to disturb a sign-in from inside). */
  const inside = async (s) => {
    const sessionId = await waitFor(() => s.cdp.holder && [...s.cdp.owners].find(([, o]) => o.who === s.cdp.holder && o.type === "page")?.[0], "the holder is in the tab");
    return (method, params = {}) => s.cdp.request(s.cdp.holder, method, params, sessionId);
  };
  async function close() { await B.closeAllBrowsers(); site.close(); }
  return { forgetful, readable, root, site, B, browser, tabAt, evaluate, agent, measured, signIn, enterCode, inside, addressOf, close, fillForm, measureHeld, releaseHeld, measureTab };
}
