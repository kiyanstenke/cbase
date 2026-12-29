// What a lock leaves behind when it is given back (server/browser-lock-leave.js), and that its own look into the profile leaves nothing
// (browser-lock-profile.js, browsers.js askProfile) — real Chromium, the real server, in (5) the real pinned Playwright MCP server.
//
//   (1) A page that came from a POST is not sent again by whoever comes next: behind a harmless page, the history is empty; still shown, the tab is
//       gone and an empty one is there; opened by a form in a window of its own, that window is gone; in a frame, of the same site or another one, the
//       frame is empty; not answered yet, the request ends. An answer that leads on to a GET stays, and so does the tab.
//   (2) A tab the holder only looked at keeps its history, one it loaded by GET stays as it is.
//   (3) A tab that does not answer goes as well.
//   (4) "Leave this page?" does not hold up the holder, whether it listens or not; a question of the page is the holder's to answer.
//   (5) In the browser of a chat an agent goes on in a tab of its own, never in one it was only given: its tab was closed before the lock, or
//       the browser has ended during the lock and come back with the saved tabs. In the second case it is told so.
//   (6) The pages the lock opens are no tabs: neither listed nor marked nor saved; which tab is the agent's and which is in front stays. They are closed
//       when the lock is handed out, also when nobody answers the question; if Chromium takes its time with it, the lock waits.
//   (8) A window that is closed the moment it opens: the other pages of its website go on loading, during the lock and after it.
//   (7) The question to them ends with the browser and with the page, not with its deadline, and is asked again while the page loads and after a while.
//
// Sabotages (each red):
//   (1) no `clearTabs` before the unlock; `cleared` without resetNavigationHistory, without the question for the method, for `transitionType`,
//       without leading the frames elsewhere, without stopLoading; `born` not noted; the marks not moved to the new tab.
//   (2) every session of the holder counts as work.
//   (3) no LEAVE_MS, no `replace`.
//   (4) no `Page.enable` in `undisturbed`.   (8) `closeTarget` without `begun` (hangs).
//   (5) `shared` never set, `anew` never set, one text for both.
//   (6) `rememberActivity` without the question for the lock, `ours` never filled, `asking` never set, no `close` at the end, CLOSING_ROUNDS as CLEAN_ROUNDS.
//   (7) the loop without `ended`, without GONE, without a second try, without `until`; a page that comes late not closed.
//
// Waits for states, never for a deadline; the clock of (7) is a mocked one.
// Run:  CBASE_EMBED_OFFLINE=1 node --test --test-reporter=tap server/backend/test/browser-lock-leave.test.js
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import test, { mock } from "node:test";

import { ASK_MS, STUCK_MS, profileLeadsElsewhere } from "../electron/server/browser-lock-profile.js";
import { issueBrowserTicket } from "../electron/server/browser-tickets.js";
import { act, closeBrowser, ensureUserBrowser, getBrowser, holdForAgent, listBrowsers, lockBrowser, resolveChromium } from "../electron/server/browsers.js";
import { writeMcpConfig } from "../electron/server/toolchain/mcp-config.js";
import { startMcp } from "./playwright-mcp.mjs";
import { makeChat, makeWorkspace, waitFor, withServer } from "./server-harness.mjs";

const skip = resolveChromium() ? false : "Chromium missing";
const posts = [], open = new Set();
const FORM = '<form id=f method=post action="/in"><input name=pw value=throwaway></form><form id=w method=post action="/window" target=_blank><input name=pw value=throwaway></form>'
  + '<form id=r method=post action="/redirect"><input name=pw value=throwaway></form><form id=h method=post action="/hang"><input name=pw value=throwaway></form>';
const web = http.createServer((req, res) => {
  const { pathname } = new URL(req.url, "http://x");
  req.resume();
  if (req.method === "POST") posts.push(pathname);
  if (pathname === "/hang") { open.add(res); res.on("close", () => open.delete(res)); return; }
  if (pathname === "/redirect") { res.writeHead(302, { Location: "/home" }); return res.end(); }
  const other = `http://localhost:${web.address().port}`;
  const body = req.method === "POST" ? "Sorry" : pathname === "/frames" ? `<iframe id=a src="/form"></iframe><iframe id=b src="${other}/form"></iframe>`
    : pathname === "/unload" ? "<input id=i><script>addEventListener('beforeunload', (e) => { e.preventDefault(); e.returnValue = 'x'; });</script>" : FORM;
  res.writeHead(200, { "Content-Type": "text/html", "Cache-Control": "no-store" });
  res.end(`<!doctype html><title>${req.method} ${pathname}</title>${body}`);
});
await new Promise((r) => web.listen(0, "127.0.0.1", r));
const site = `http://127.0.0.1:${web.address().port}`;
test.after(() => { web.closeAllConnections(); web.close(); });

async function world(fn) {
  await withServer(async ({ base, wsPath, root }) => {
    const ws = await makeWorkspace(base, "LL", wsPath);
    const chat = await makeChat(base, ws.id);
    const profileDir = path.join(root, "profile");
    const human = async () => {
      const s = getBrowser((await ensureUserBrowser({ scopeKey: `chat:${chat.id}`, profileDir, label: "L", workspaceId: ws.id })).id);
      await waitFor(async () => !s.restoring && s.tabs.get(s.activeTargetId)?.sessionId, "it is open");
      return s;
    };
    // The main agent of the chat, in the person's browser.
    const agent = async () => {
      const ticket = issueBrowserTicket({ chatId: chat.id, open: async () => (await human()).id });
      const { servers } = writeMcpConfig(path.join(root, "main.json"), { chatId: chat.id, workspaceId: ws.id, userBrowser: ticket });
      const mcp = startMcp(servers.playwright.args.at(-1), { cwd: root });
      await mcp.start();
      return mcp;
    };
    try { await fn({ chat, human, agent, profileDir }); } finally {
      for (const b of listBrowsers()) { const s = getBrowser(b.id); closeBrowser(b.id); await s?.end; }
    }
  });
}
const evaluate = async (line, sessionId, expression) => (await line.send("Runtime.evaluate", { expression, returnByValue: true, userGesture: true }, sessionId)).result.value;
const urls = (s) => [...s.tabs.values()].map((t) => t.url.replace(site, "")).toSorted();
const go = async (s, url) => { await act(s.id, { type: "navigate", url: site + url }); await waitFor(async () => s.tabs.get(s.activeTargetId).url === site + url, url); };
/** The line of a holder with what one needs to work in a tab. */
async function hold(s, options) {
  const lock = await lockBrowser(s.id, options), { cdp } = lock;
  const events = [];
  cdp.onEvent((m) => events.push(m));
  const attach = async (targetId) => (await cdp.send("Target.attachToTarget", { targetId, flatten: true })).sessionId;
  const shows = (session, title) => waitFor(async () => (await evaluate(cdp, session, "document.readyState + document.title").catch(() => "")) === `complete${title}`, title);
  const load = async (session, url) => { await cdp.send("Page.navigate", { url: site + url }, session); await shows(session, `GET ${url}`); };
  return { ...lock, events, attach, shows, load };
}
const attached = (s) => waitFor(async () => s.tabs.size && [...s.tabs.values()].every((t) => t.sessionId), "B is attached again");
const history = async (s, targetId) => (await s.cdp.send("Page.getNavigationHistory", {}, s.tabs.get(targetId).sessionId)).entries;
// Load again what the tab shows, and wait for it.
async function reload(s, targetId, title) {
  const { sessionId } = s.tabs.get(targetId);
  await evaluate(s.cdp, sessionId, "window.old = 1");
  await s.cdp.send("Page.reload", {}, sessionId);
  await waitFor(async () => (await evaluate(s.cdp, sessionId, "String(window.old) + document.readyState + document.title").catch(() => "")) === `undefinedcomplete${title}`, "loaded again");
}

test("(1) what was sent by POST is not sent again", { skip }, () => world(async ({ human }) => {
  const s = await human(), tab = s.activeTargetId;
  await go(s, "/person");
  // The instrument: Chromium sends it once more.
  let lock = await hold(s), page = await lock.attach(tab);
  await lock.load(page, "/form");
  await evaluate(lock.cdp, page, "f.submit()");
  await lock.shows(page, "POST /in");
  await lock.cdp.send("Page.reload", {}, page);
  await waitFor(async () => posts.length === 2, "sent twice");
  await lock.shows(page, "POST /in");
  // Behind a harmless page.
  await lock.load(page, "/home");
  await lock.unlock();
  await attached(s);
  assert.deepEqual((await history(s, tab)).map((e) => e.url), [`${site}/home`], "the same tab, nothing to go back to");

  // An answer that leads on.
  lock = await hold(s); page = await lock.attach(tab);
  await lock.load(page, "/form");
  await evaluate(lock.cdp, page, "r.submit()");
  await lock.shows(page, "GET /home");
  await lock.unlock();
  await attached(s);
  let sent = posts.length;
  assert.deepEqual((await history(s, tab)).map((e) => e.url), [`${site}/home`]);
  await reload(s, tab, "GET /home");
  assert.equal(posts.length, sent);

  // In frames, one of them of another site.
  lock = await hold(s); page = await lock.attach(tab);
  await lock.cdp.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }, page);
  await lock.load(page, "/frames");
  const other = () => lock.events.findLast((m) => m.method === "Target.attachedToTarget" && m.params.targetInfo.type === "iframe")?.params.sessionId;
  await waitFor(async () => other() && (await evaluate(lock.cdp, other(), "document.title").catch(() => "")) === "GET /form", "the other site's frame");
  await evaluate(lock.cdp, page, "a.contentWindow.f.submit()");
  await evaluate(lock.cdp, other(), "f.submit()");
  await waitFor(async () => (await evaluate(lock.cdp, page, "a.contentDocument.title")) === "POST /in" && (await evaluate(lock.cdp, other(), "document.title").catch(() => "")) === "POST /in", "both sent");
  await lock.unlock();
  await attached(s);
  sent = posts.length;
  const { sessionId } = s.tabs.get(tab);
  assert.equal(await evaluate(s.cdp, sessionId, "document.title"), "GET /frames", "the page itself stays");
  const { frameTree } = await s.cdp.send("Page.getFrameTree", {}, sessionId);
  assert.ok(!JSON.stringify(frameTree).includes("/in"), "no frame shows an answer");
  const { targetInfos } = await s.cdp.send("Target.getTargets", { filter: [{}] });
  assert.ok(!targetInfos.some((t) => t.type === "iframe" && t.url.endsWith("/in")), "of the other site neither");
  assert.equal(posts.length, sent);

  // In a window of its own nobody is attached to; the tab that opened it stays.
  lock = await hold(s); page = await lock.attach(tab);
  await lock.load(page, "/form");
  await evaluate(lock.cdp, page, "w.submit()");
  await waitFor(async () => (await lock.cdp.send("Target.getTargets")).targetInfos.some((t) => t.title === "POST /window"), "the window");
  const window = (await lock.cdp.send("Target.getTargets")).targetInfos.find((t) => t.title === "POST /window").targetId;
  await lock.unlock();
  await waitFor(async () => !s.tabs.has(window), "it is gone");
  assert.ok(s.tabs.has(tab));
  await waitFor(async () => urls(s).join() === "/form,about:blank", "an empty one in its place");

  // Not answered yet.
  lock = await hold(s); page = await lock.attach(tab);
  await lock.load(page, "/form");
  await evaluate(lock.cdp, page, "h.submit()");
  await waitFor(async () => open.size === 1, "on its way");
  await lock.unlock();
  await waitFor(async () => open.size === 0, "given up");
  await attached(s);
  assert.deepEqual((await history(s, tab)).map((e) => e.url), [`${site}/form`]);

  // Still shown, in the agent's tab behind the person's, and then in the only one.
  const theirs = [...s.tabs.keys()].find((id) => id !== tab);
  Object.assign(s, { agentTab: tab, activeTargetId: theirs });
  for (const only of [false, true]) {
    const mine = s.agentTab;
    lock = await hold(s); page = await lock.attach(mine);
    await lock.load(page, "/form");
    await evaluate(lock.cdp, page, "f.submit()");
    await lock.shows(page, "POST /in");
    await lock.unlock();
    await waitFor(async () => !s.tabs.has(mine), "the tab is gone");
    assert.deepEqual([urls(s), Boolean(getBrowser(s.id))], [only ? ["about:blank"] : ["about:blank", "about:blank"], true], "an empty one, and the browser lives");
    assert.ok(s.agentTab !== theirs && s.tabs.has(s.agentTab), "the agent's is the new one");
    assert.equal(s.activeTargetId, only ? s.agentTab : theirs);
    if (!only) { await attached(s); await act(s.id, { type: "closeTab", tab: theirs }); await waitFor(async () => s.tabs.size === 1, "one tab"); }
  }
}));

test("(8) a window that is closed as soon as it is there takes no other page along", { skip }, () => world(async ({ human }) => {
  const s = await human(), tab = s.activeTargetId;
  await go(s, "/person");
  const h = await hold(s), session = await h.attach(tab), closed = [];
  h.cdp.onEvent(({ method, params: p }) => { if (method === "Target.targetCreated" && p.targetInfo.openerId === tab) closed.push(h.cdp.send("Target.closeTarget", { targetId: p.targetInfo.targetId })); });
  for (let i = 1; i <= 15; i++) {
    void evaluate(h.cdp, session, 'window.open("/form"); 1').catch(() => {});
    await waitFor(async () => closed.length === i, "it was there");
    await Promise.all(closed);
    await h.load(session, `/after-${i}`); // of the same website, so of the same process
  }
  await h.unlock();
  await attached(s);
  await reload(s, tab, "GET /after-15");
}));

test("(2) a tab the holder only looked at keeps its history", { skip }, () => world(async ({ human }) => {
  const s = await human(), tab = s.activeTargetId;
  for (const p of ["/a", "/b"]) await go(s, p);
  const before = await history(s, tab);
  assert.ok(before.length > 1, "the instrument");
  const lock = await hold(s), page = await lock.attach(tab);
  assert.equal(await evaluate(lock.cdp, page, "location.pathname"), "/b");
  await lock.unlock();
  await attached(s);
  assert.deepEqual((await history(s, tab)).map((e) => e.url), before.map((e) => e.url));
}));

test("(3) a tab that does not answer goes", { skip }, () => world(async ({ human }) => {
  const s = await human(), tab = s.activeTargetId;
  const lock = await hold(s), page = await lock.attach(tab);
  await lock.load(page, "/form");
  void evaluate(lock.cdp, page, "document.title = 'busy'; for (;;);").catch(() => {});
  await lock.unlock();
  await waitFor(async () => s.closed || !s.tabs.has(tab), "it is gone");
  assert.deepEqual([s.closed, urls(s)], [false, ["about:blank"]]);
}));

test("(4) \"Leave this page?\" is answered, a question of the page is not", { skip }, () => world(async ({ human }) => {
  const s = await human(), tab = s.activeTargetId;
  for (const listens of [false, true]) {
    const lock = await hold(s), page = await lock.attach(tab);
    if (listens) await lock.cdp.send("Page.enable", {}, page);
    await lock.load(page, "/unload");
    await lock.cdp.send("Emulation.setFocusEmulationEnabled", { enabled: true }, page);
    await evaluate(lock.cdp, page, "i.focus()");
    await lock.cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: "x", text: "x" }, page);
    const r = await lock.cdp.send("Page.navigate", { url: `${site}/next` }, page);
    assert.ok(r.loaderId && !r.errorText, JSON.stringify(r));
    assert.ok(lock.events.some((m) => m.method === "Page.javascriptDialogOpening" && m.params.type === "beforeunload"), "the instrument: it was asked");
    await lock.shows(page, "GET /next");
    const asking = evaluate(lock.cdp, page, "confirm('sure?')");
    await waitFor(async () => lock.events.some((m) => m.method === "Page.javascriptDialogOpening" && m.params.type === "confirm"), "a question");
    await lock.cdp.send("Page.handleJavaScriptDialog", { accept: true }, page);
    assert.equal(await asking, true, "the holder's answer");
    await lock.unlock();
    await attached(s);
  }
}));

test("(5) in a shared browser an agent goes on in a tab of its own", { skip }, () => world(async ({ human, agent }) => {
  let s = await human();
  await go(s, "/person");
  const mcp = await agent();
  const settled = (list) => waitFor(async () => urls(s).join() === list.join(), list.join());
  try {
    await mcp.tool("browser_tabs", { action: "new", url: `${site}/agent` });
    const mine = [...s.tabs.values()].find((t) => t.url === `${site}/agent`).targetId;
    await act(s.id, { type: "closeTab", tab: mine });
    await waitFor(async () => !s.tabs.has(mine), "closed");
    await (await lockBrowser(s.id)).unlock();
    let told = await mcp.answer("browser_snapshot", {});
    assert.ok(told.failed && /has renewed your connection/.test(told.text), told.text);
    await mcp.tool("browser_navigate", { url: `${site}/next` });
    await settled(["/next", "/person"]);
    // The browser ends during the next one.
    await waitFor(async () => !s.metaTimer && !s.saveTimer, "saved");
    const lock = await lockBrowser(s.id);
    s.proc.kill("SIGKILL");
    await s.end;
    await lock.unlock();
    told = await mcp.answer("browser_snapshot", {});
    assert.ok(told.failed && /The browser has ended while cbase was signing in/.test(told.text) && !/renewed your connection/.test(told.text), told.text);
    s = await human();
    await settled(["/next", "/person"]);
    await mcp.tool("browser_navigate", { url: `${site}/afterwards` });
    await settled(["/afterwards", "/next", "/person"]);
    // The next one is an ordinary one again.
    await (await lockBrowser(s.id)).unlock();
    told = await mcp.answer("browser_snapshot", {});
    assert.ok(told.failed && /has renewed your connection/.test(told.text), told.text);
    await mcp.tool("browser_navigate", { url: `${site}/last` });
    await settled(["/last", "/next", "/person"]);
  } finally { mcp.kill(); }
}));

test("(6) the pages the lock opens are no tabs", { skip }, () => world(async ({ chat, human, profileDir }) => {
  let s = await human();
  await go(s, "/one");
  const one = s.activeTargetId;
  await act(s.id, { type: "newTab", url: `${site}/two` });
  await waitFor(async () => urls(s).join() === "/one,/two" && s.tabs.get(s.activeTargetId).url.endsWith("/two"), "two tabs");
  assert.ok(holdForAgent(s.scopeKey, chat.id), "the instrument: an agent is in it");
  Object.assign(s, { agentTab: one, humanAt: 0 });
  const listed = [], set = s.tabs.set.bind(s.tabs);
  s.tabs.set = (id, t) => { listed.push(t.url); return set(id, t); };
  const chromes = async (line) => (await line.send("Target.getTargets")).targetInfos.filter((t) => t.type === "page" && t.url.startsWith("chrome://")).map((t) => t.url);
  const marks = [s.activeTargetId, one, s.activeAt];
  const asked = s.cdp.request.bind(s.cdp), evaluated = new Set();
  s.cdp.request = (who, method, params, session) => { if (who === s.cdp.own && method === "Runtime.evaluate") evaluated.add(session); return asked(who, method, params, session); };
  const lock = await lockBrowser(s.id);
  assert.equal(evaluated.size, 3, "the instrument: all were asked");
  assert.deepEqual(await chromes(lock.cdp), []);
  assert.deepEqual(lock.closed, [], "they are not among those a person had open");
  // Where the holder works is not where the agent does.
  const { sessionId } = await lock.cdp.send("Target.attachToTarget", { targetId: s.activeTargetId, flatten: true });
  for (const p of ["/signin", "/two"]) {
    await lock.cdp.send("Page.navigate", { url: site + p }, sessionId);
    await waitFor(async () => urls(s).join() === ["/one", p].toSorted().join(), p);
  }
  await lock.unlock();
  assert.deepEqual([[s.activeTargetId, s.agentTab, s.activeAt], listed], [marks, []]);
  // Nobody answers the question any more.
  await attached(s);
  s.cdp.request = (who, method, ...rest) => (who === s.cdp.own && method === "Runtime.evaluate" ? Promise.reject(new Error("CDP session closed")) : asked(who, method, ...rest));
  await assert.rejects(lockBrowser(s.id), { code: "BROWSER_BUSY" });
  s.cdp.request = asked;
  await waitFor(async () => !(await chromes(s.cdp)).length, "they are closed all the same"); // refused, a lock does not wait for the last of them
  assert.deepEqual([urls(s), listed], [["/one", "/two"], []]);
  // Chromium takes its time to close them.
  await attached(s);
  const close = s.cdp.closeTarget.bind(s.cdp), closing = [];
  let rounds = 0;
  s.cdp.closeTarget = async (id) => { closing.push(id); };
  s.cdp.request = (who, method, ...rest) => { if (who === s.cdp.holder && method === "Target.getTargets" && ++rounds === 45) closing.map(close); return asked(who, method, ...rest); };
  const patient = await lockBrowser(s.id);
  assert.deepEqual([closing.length, await chromes(patient.cdp), patient.closed], [3, [], []]);
  assert.ok(rounds >= 45, "the instrument");
  await patient.unlock();
  delete s.cdp.closeTarget;
  // The browser ends while they are open, and is asked for again: with the tabs of the person.
  await attached(s);
  await waitFor(async () => !s.metaTimer && !s.saveTimer && fs.existsSync(path.join(profileDir, "cbase-tabs.json")), "the list is saved");
  s.cdp.request = (who, method, ...rest) => { if (who === s.cdp.own && method === "Runtime.evaluate") s.proc.kill("SIGKILL"); return asked(who, method, ...rest); };
  s.metaTimer ||= setTimeout(() => {}, 0); // the list is about to be written
  await assert.rejects(lockBrowser(s.id), { code: "BROWSER_GONE" });
  await s.end;
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(profileDir, "cbase-tabs.json"), "utf8")).urls.toSorted(), [`${site}/one`, `${site}/two`]);
  s = await human();
  await waitFor(async () => urls(s).join() === "/one,/two", "both again");
}));

test("(7) the question ends with the browser and with the page", async () => {
  const settle = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };
  // A line that answers as `say(n, expression)` does, n-th look; `create` may keep a page back.
  const line = ({ say, create = () => {} }) => {
    const seen = { asked: 0, opened: [], closed: [], ended: false };
    let n = 0;
    const cdp = {
      ended: () => seen.ended,
      send: async (method, params, session) => {
        if (method === "Target.createTarget") { const targetId = `P${++n}`; await create(targetId); return { targetId }; }
        if (method === "Target.attachToTarget") return { sessionId: `S${params.targetId}` };
        seen.asked += 1;
        return say(seen.asked, seen, session);
      },
    };
    const run = profileLeadsElsewhere(cdp, { opened: (id) => seen.opened.push(id), close: async (id) => { seen.closed.push(id); } });
    run.catch(() => {});
    return { seen, run };
  };
  const nobody = { found: [], warned: [], silent: [] }, clean = { result: { value: [] } }, nothing = { result: { type: "undefined" } };
  const clock = mock.timers;
  clock.enable({ apis: ["setTimeout"] });
  try {
    const gone = line({ say: (_n, seen) => { seen.ended = true; throw new Error("the browser closed"); } });
    await assert.rejects(gone.run, /the browser closed/);
    assert.deepEqual([gone.seen.asked, gone.seen.closed], [3, ["P1", "P2", "P3"]], "asked once each");

    const closed = line({ say: (n) => { if (n === 1) throw new Error("Session with given id not found."); return clean; } });
    assert.deepEqual(await closed.run, { ...nobody, silent: ["chrome://settings/"] });
    assert.deepEqual([closed.seen.asked, closed.seen.closed], [3, ["P1", "P2", "P3"]]);

    const loading = line({ say: (n) => { if (n <= 3) throw new Error("Cannot find default execution context"); return n <= 6 ? nothing : clean; } });
    for (let i = 0; i < 2; i++) { await settle(); clock.tick(20); }
    assert.deepEqual(await loading.run, nobody);
    assert.equal(loading.seen.asked, 9, "looked again");

    // One page is stuck: either no look at it is answered, or none says anything. A new one is asked beside it, and all four are closed.
    for (const stuck of [() => new Promise(() => {}), () => nothing]) {
      const one = line({ say: (n, _seen, session) => (session === "SP1" ? stuck() : clean) });
      await settle();
      assert.deepEqual(one.seen.opened, ["P1", "P2", "P3"]);
      clock.tick(STUCK_MS);
      for (let i = 0; i < 2; i++) { await settle(); clock.tick(20); }
      assert.equal(one.seen.opened.length, 4, "a new one is asked"); // before the wait, which would not end without it
      assert.deepEqual(await one.run, nobody);
      assert.deepEqual([one.seen.opened, one.seen.closed], [["P1", "P2", "P3", "P4"], ["P1", "P2", "P3", "P4"]]);
    }

    // Never an answer, and one page Chromium opens only after the deadline.
    let late = null;
    const silent = line({ say: () => new Promise(() => {}), create: (id) => (id === "P2" ? new Promise((r) => { late = r; }) : null) });
    await settle();
    assert.deepEqual(silent.seen.closed, []);
    clock.tick(ASK_MS);
    assert.deepEqual(await silent.run, { ...nobody, silent: ["Chrome"] });
    assert.deepEqual(silent.seen.closed, ["P1", "P3"]);
    late();
    await settle();
    assert.deepEqual([silent.seen.opened, silent.seen.closed], [["P1", "P3", "P2"], ["P1", "P3", "P2"]], "the late one too");

    // It answers, but never what was asked: looking ends with the deadline.
    const mute = line({ say: () => nothing });
    await settle();
    clock.tick(ASK_MS);
    assert.deepEqual(await mute.run, { ...nobody, silent: ["Chrome"] });
    await settle();
    const { asked } = mute.seen;
    clock.tick(ASK_MS);
    await settle();
    assert.equal(mute.seen.asked, asked, "nobody looks any more");
  } finally { clock.reset(); }
});
