// When a browser starts, ends and is somebody else's (server/browsers.js, devtools/user-browser.js, runs/agent-traces.js): the moments in
// between. The real server with a stand-in for Chromium (fake-chromium.mjs), whose start can be held back; (6) with the real one.
//
//   (1) An agent ends while its browser is still starting: its profile stays until that process is gone. A chat that closes meanwhile waits
//       for the start and ends it.
//   (2) A start that fails is over only when its process has let go of the profile. The deadlines fit into each other.
//   (3) The crash of an agent's browser that somebody holds does not cost another chat its browser.
//   (4) A chat that changes its project closes its own browser; those of its agents stay.
//   (5) An agent that reconnects in the middle of its turn after that never ends the browser the person has at the new place: it hears why,
//       and its next turn has that browser.
//   (6) A browser that is closed keeps its saved tabs, also one that is closed while it is still reopening them.
//       So does one a person quits from its own menu: its tabs go one after the other, and nobody has said that it ends.
//   (7) `unlock` of a browser that no longer answers: it is ended after the grace instead of staying locked.
//   (8) The end of the server: a browser that is starting and never answers holds up neither the others nor the end; none starts any more, for an
//       agent, a person or one that has waited for the end of the last; and there is time left for the project containers. The next server has browsers.
//
// Sabotages, each red in the test of its number: agentBrowserEnd without `ends` after the start, or null while it starts; closeAgentBrowsers without waiting for
// the starts (1); the end registered only after the start; START_DEADLINE_MS above the client's (2); settleAgent without `s.cdp.ended` (3);
// `agents: false` not given, or not read (4); `replace` always true, `movedAway` not asked (5); scheduleMeta without `closed`, no saving in
// destroySession, `restoring` never set, `s.before` never set, never cleared or not read (6); no timer in unlockBrowser (7); closeAllBrowsers waiting for the starts without
// ending them, not waiting for the ends, `ending` not asked, never taken back, SERVER_CLOSE_MS at 20 s (8).
//
// Waits for states, never for a deadline.
// Run:  CBASE_EMBED_OFFLINE=1 node --test --test-reporter=tap server/backend/test/browser-lifecycle.test.js
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { ABORT_MAX_MS } from "../electron/server/browser-display.js";
import { START_DEADLINE_MS } from "../electron/server/browser-launch.js";
import { ASK_MS } from "../electron/server/browser-lock-profile.js";
import { browserTicket } from "../electron/server/browser-tickets.js";
import { chatProfileDir } from "../electron/server/browser-profiles.js";
import {
  ARRIVE_MS, END_DEADLINE_MS, LOCK_TAKING_MS, SERVER_CLOSE_MS, act, agentBrowserEnd, attachBrowserUpgrades, chatBrowsersRunning, closeAllBrowsers, closeBrowser, ensureUserBrowser, getBrowser, holdBrowser, listBrowsers, lockBrowser, resolveChromium,
} from "../electron/server/browsers.js";
import { agentBrowserTicket } from "../electron/server/devtools/agent-browser.js";
import { closeChatBrowser, userBrowserForRun } from "../electron/server/devtools/user-browser.js";
import { PROJECT_STOP_DEADLINE_S } from "../electron/server/projectbox/serverEnd.js";
import { cleanUpAgent } from "../electron/server/runs/agent-traces.js";
import { SERVER_END_CAP_MS } from "../electron/server/runs/server-end.js";
import * as store from "../electron/server/store.js";
import { loginStockRoot, playwrightMcpEntry } from "../electron/server/toolchain/playwright.js";
import { cdpClient } from "./cdp-client.mjs";
import { FAKE_CHROMIUM_PATH } from "./fake-chromium.mjs";
import { json, makeChat, makeProject, makeWorkspace, waitFor, withServer } from "./server-harness.mjs";

process.env.CBASE_CHAT_BROWSER_OFF = "0"; // the gate switches the chats' browser off for all suites
const REAL = resolveChromium();
const root = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-browser-life-"));
test.after(async () => { await closeAllBrowsers(); fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });

const ENDING = /cbase wird gerade beendet/; // the harness's language
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
let n = 0;
async function world(fn, { chromium = FAKE_CHROMIUM_PATH } = {}) {
  const log = path.join(root, `starts-${++n}.jsonl`), go = path.join(root, `go-${n}`);
  const prior = { ...process.env };
  Object.assign(process.env, { CBASE_CHROMIUM: chromium, FAKE_CHROMIUM_LOG: log });
  try {
    await withServer(async ({ base, wsPath }) => {
      const ws = await makeWorkspace(base, "BL", wsPath);
      const address = (ticket) => `${base.replace(/^http/, "ws")}/api/browsers/cdp/${ticket}`;
      const agent = (chatId, agentId) => {
        const profileKey = `${chatId}-agent-${agentId}`;
        const a = { dir: chatProfileDir(loginStockRoot(), profileKey), asked: 0 }; // `asked`: how often its browser was asked for
        a.connect = () => {
          const ticket = agentBrowserTicket({ chatId, agentId, profileKey, workspaceId: ws.id, root: loginStockRoot() });
          const entry = browserTicket(ticket), open = entry.open;
          entry.open = () => { const opening = open(); a.asked += 1; return opening; };
          return cdpClient(address(ticket));
        };
        return a;
      };
      const starts = () => (fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l)) : []);
      const started = (dir) => waitFor(async () => starts().find((s) => s.profile === dir), "the process has started");
      try { await fn({ base, ws, chat: await makeChat(base, ws.id), address, agent, starts, started, slow: () => { process.env.FAKE_CHROMIUM_WAIT = go; }, answerNow: () => fs.writeFileSync(go, "") }); }
      finally { fs.writeFileSync(go, ""); await closeAllBrowsers(); }
    });
  } finally {
    for (const k of ["CBASE_CHROMIUM", "FAKE_CHROMIUM_LOG", "FAKE_CHROMIUM_WAIT"]) if (prior[k] === undefined) delete process.env[k]; else process.env[k] = prior[k];
  }
}

test("(1) an agent ends while its browser starts: the profile goes after the process", () => world(async ({ chat, agent, started, slow, answerNow }) => {
  slow();
  const a = agent(chat.id, "a1");
  const connecting = a.connect().then(() => "connected", (e) => `refused ${e.status || e.message}`);
  const { pid } = await started(a.dir);
  const removed = [];
  cleanUpAgent(chat.id, "a1", { rm: (p, o) => { if (p === a.dir) removed.push(alive(pid)); fs.rmSync(p, o); } });
  assert.deepEqual(removed, [], "not while it starts");
  assert.ok(fs.existsSync(a.dir));
  answerNow();
  assert.notEqual(await connecting, "connected", "its ticket has ended");
  await waitFor(async () => removed.length, "the profile is removed");
  assert.deepEqual(removed, [false], "the process was gone by then");
  assert.equal(listBrowsers().length, 0);
}));

test("(1) an agent ends while its next browser waits for the last one to let go of the profile", () => world(async ({ chat, agent, started, starts }) => {
  const child = spawn("sleep", ["600"], { stdio: "ignore" });
  try {
    const a = agent(chat.id, "a1");
    const first = await a.connect();
    await started(a.dir);
    fs.symlinkSync(`${os.hostname()}-${child.pid}`, path.join(a.dir, "SingletonLock")); // a helper of it still sits there
    first.close();
    await waitFor(async () => !listBrowsers().length, "the first browser is over");
    const again = a.connect().then(() => "connected", (e) => `refused ${e.status || e.message}`);
    await waitFor(async () => a.asked === 2, "it is asked for again");
    const removed = [];
    cleanUpAgent(chat.id, "a1", { rm: (p, o) => { if (p === a.dir) removed.push(starts().filter((s) => s.profile === a.dir).map((s) => alive(s.pid))); fs.rmSync(p, o); } });
    child.kill("SIGKILL");
    await again;
    await waitFor(async () => removed.length, "the profile is removed");
    assert.deepEqual(removed, [[false, false]], "after the second process too");
  } finally { child.kill("SIGKILL"); }
}));

test("(1) a chat that closes waits for a browser that is starting, and ends it", () => world(async ({ chat, agent, started, slow, answerNow }) => {
  slow();
  const a = agent(chat.id, "a1");
  const connecting = a.connect().then((c) => c.closed, () => {});
  const { pid } = await started(a.dir);
  let closed = false;
  const closing = closeChatBrowser(chat.id).then(() => { closed = true; });
  await new Promise((r) => { setImmediate(r); });
  assert.equal(closed, false);
  answerNow();
  await closing;
  assert.deepEqual([alive(pid), chatBrowsersRunning(chat.id)], [false, false]);
  await connecting;
}));

test("(2) a failed start ends when its process has let go of the profile; the deadlines fit into each other", async () => {
  // Its last words come, but a process of it still sits on the profile.
  const child = spawn("sleep", ["600"], { stdio: "ignore" });
  const failing = path.join(root, "failing");
  fs.writeFileSync(failing, `#!/bin/sh\nfor a in "$@"; do case "$a" in --user-data-dir=*) ln -s "${os.hostname()}-${child.pid}" "\${a#--user-data-dir=}/SingletonLock";; esac; done\nexit 3\n`, { mode: 0o755 });
  try {
    await world(async ({ chat, agent }) => {
      const a = agent(chat.id, "a1");
      await assert.rejects(a.connect(), (e) => e.status === 503 && /code 3/.test(e.message));
      const end = agentBrowserEnd(a.dir);
      assert.ok(end, "its end is still to come");
      cleanUpAgent(chat.id, "a1");
      assert.ok(fs.existsSync(a.dir), "so the profile stays");
      child.kill("SIGKILL");
      await end;
      await waitFor(async () => !fs.existsSync(a.dir), "now it goes");
    }, { chromium: failing });
  } finally { child.kill("SIGKILL"); }
  const file = playwrightMcpEntry("npx", { userDataDir: path.join(root, "x"), gate: { address: "ws://x" } }).args.at(-1);
  const { cdpTimeout } = JSON.parse(fs.readFileSync(file, "utf8")).browser;
  assert.ok(LOCK_TAKING_MS > ABORT_MAX_MS + ARRIVE_MS + ASK_MS, "the deadlines within the taking of a lock");
  assert.ok(START_DEADLINE_MS >= 60_000 && cdpTimeout > END_DEADLINE_MS + START_DEADLINE_MS, `${END_DEADLINE_MS} + ${START_DEADLINE_MS} < ${cdpTimeout}`);
});

test("(3) a held agent browser that crashes does not push out another chat's", () => world(async ({ chat, ws, agent }) => {
  const prior = process.env.CBASE_CHAT_BROWSER_MAX;
  process.env.CBASE_CHAT_BROWSER_MAX = "1";
  try {
    const other = await ensureUserBrowser({ scopeKey: "chat:other", profileDir: path.join(root, "other"), label: "other", workspaceId: ws.id });
    const line = await agent(chat.id, "a1").connect();
    const s = getBrowser(listBrowsers().find((b) => b.kind === "agent").id);
    const lost = [];
    holdBrowser(s.id, { onLost: (why) => lost.push(why) });
    s.proc.kill("SIGKILL");
    await line.closed;
    await s.end;
    assert.equal(getBrowser(s.id), null);
    assert.equal(lost.length, 1);
    assert.ok(getBrowser(other.id), "the other chat's browser lives");
  } finally { if (prior === undefined) delete process.env.CBASE_CHAT_BROWSER_MAX; else process.env.CBASE_CHAT_BROWSER_MAX = prior; }
}));

test("(4)(5) the chat moves in the middle of a turn", () => world(async ({ base, ws, chat, address, agent }) => {
  const move = async (projectId) => {
    const r = await json(`${base}/api/chats/${chat.id}`, { method: "PATCH", body: JSON.stringify({ projectId }) });
    assert.equal(r.status, 200, JSON.stringify(r.body));
  };
  const projects = [];
  for (const name of ["one", "two"]) {
    const dir = path.join(root, `project-${name}`);
    fs.mkdirSync(dir);
    const r = await makeProject(base, ws.id, dir, name);
    projects.push((r.project || r).id);
  }
  store.createProjectInstance({ projectId: projects[1], state: "ready", convertedAt: Date.now() }); // its chats keep their profiles in its own folder
  await move(projects[0]);
  const own = () => listBrowsers().find((b) => b.kind === "user" && b.scopeKey === `chat:${chat.id}`) || null;
  const run = await userBrowserForRun(store.getChat(chat.id), {});
  const main = await cdpClient(address(run.ticket)), sub = await agent(chat.id, "s1").connect();
  const first = getBrowser(own().id), second = getBrowser(listBrowsers().find((b) => b.kind === "agent").id);

  await move(projects[1]);
  await main.closed;
  await first.end;
  assert.equal(getBrowser(first.id), null, "its own browser is closed");
  assert.ok(getBrowser(second.id), "its agent's is not");
  assert.ok((await sub.pages()).length, "and still answers");

  // Before anybody has opened the new one, and with it: the agent of the old turn gets neither.
  const refused = (e) => e.status === 503 && /this chat was moved to another project or copy during your turn/.test(e.message) && /from your next turn on/.test(e.message);
  await assert.rejects(cdpClient(address(run.ticket)), refused);
  assert.equal(own(), null, "nothing was started at the old place");
  const r = await json(`${base}/api/chats/${chat.id}/browser/ensure`, { method: "POST", body: "{}" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const persons = own();
  assert.ok(persons && persons.id !== first.id);
  await assert.rejects(cdpClient(address(run.ticket)), refused);
  assert.equal(own()?.id, persons.id, "the person's browser lives");
  run.approve();
  // The next turn.
  const next = await userBrowserForRun(store.getChat(chat.id), {});
  assert.equal(next.error, undefined);
  await cdpClient(address(next.ticket));
  assert.equal(own()?.id, persons.id, "the same browser");
  next.approve();

  // Moved to where the browser stays the same: the agent has it back.
  const other = await makeChat(base, ws.id);
  const turn = await userBrowserForRun(store.getChat(other.id), {});
  const before = await cdpClient(address(turn.ticket));
  assert.equal((await json(`${base}/api/chats/${other.id}`, { method: "PATCH", body: JSON.stringify({ projectId: projects[0] }) })).status, 200);
  await before.closed;
  await cdpClient(address(turn.ticket));
  assert.ok(listBrowsers().some((b) => b.scopeKey === `chat:${other.id}`));
  turn.approve();
  // And without asking the chat (another reason for another place): the session of the scope stays.
  const { profileDir } = getBrowser(persons.id);
  await assert.rejects(ensureUserBrowser({ scopeKey: `chat:${chat.id}`, profileDir: `${profileDir}-x`, label: "x", workspaceId: ws.id, replace: false }), { code: "BROWSER_ELSEWHERE" });
  assert.equal(own()?.id, persons.id);
}));

test("(6) closing a browser keeps its saved tabs", { skip: REAL ? false : "Chromium missing" }, async () => {
  attachBrowserUpgrades(http.createServer()); // a server begins
  const web = http.createServer((req, res) => { res.writeHead(200, { "Content-Type": "text/html" }); res.end(`<title>${req.url}</title>`); });
  await new Promise((r) => web.listen(0, "127.0.0.1", r));
  const site = `http://127.0.0.1:${web.address().port}`;
  const profileDir = path.join(root, "tabs");
  const saved = () => { try { return JSON.parse(fs.readFileSync(path.join(profileDir, "cbase-tabs.json"), "utf8")).urls.toSorted(); } catch { return []; } };
  const all = ["/a", "/b", "/c"].map((p) => site + p);
  const open = async () => getBrowser((await ensureUserBrowser({ scopeKey: "chat:tabs", profileDir, label: "t", workspaceId: "w" })).id);
  const here = (s) => [...s.tabs.values()].map((t) => t.url).filter((u) => u.startsWith(site)).toSorted();
  try {
    let s = await open();
    for (const url of all) await act(s.id, { type: "newTab", url });
    await waitFor(async () => here(s).length === 3, "three tabs");
    // Closed before the list was ever saved, and with the timer for it running.
    closeBrowser(s.id);
    s.metaTimer = null;
    for (const h of s.cdp.own.handlers) h({ method: "Target.targetDestroyed", params: { targetId: s.tabOrder[0] } }); // as it reports them while it ends
    assert.equal(s.metaTimer, null, "nothing is about to write another list");
    await s.end;
    assert.deepEqual(saved(), all);
    // It comes back with them, and is closed at once, before they are open.
    s = await open();
    closeBrowser(s.id);
    await s.end;
    assert.deepEqual(saved(), all);
    s = await open();
    await waitFor(async () => here(s).length === 3, "all three are open again");
    await waitFor(async () => !s.metaTimer && !s.saveTimer && !s.restoring, "the list is saved");
    assert.deepEqual(saved(), all);
    // What is closed by hand is gone from it.
    const tab = [...s.tabs.values()].find((t) => t.url === all[1]).targetId;
    await act(s.id, { type: "closeTab", tab });
    await waitFor(async () => here(s).length === 2, "one less");
    closeBrowser(s.id);
    await s.end;
    assert.deepEqual(saved(), [all[0], all[2]]);
    // Quit by the person: Chromium reports one tab after the other as gone, then it is.
    s = await open();
    await waitFor(async () => here(s).length === 2 && !s.metaTimer && !s.saveTimer && !s.restoring, "both are open again and saved");
    const say = (method, params) => { for (const h of s.cdp.own.handlers) h({ method, params }); };
    say("Target.targetDestroyed", { targetId: [...s.tabs.values()].find((t) => t.url === all[0]).targetId });
    await waitFor(async () => !s.metaTimer && !s.saveTimer, "one closed by hand, and saved");
    assert.deepEqual(saved(), [all[2]]);
    await act(s.id, { type: "newTab", url: all[1] });
    await waitFor(async () => here(s).length === 2, "another one");
    for (const targetId of [...s.tabOrder]) say("Target.targetDestroyed", { targetId });
    assert.ok(s.metaTimer || s.saveTimer, "the list without them is about to be written");
    s.cdp.end("quit");
    await s.end;
    assert.deepEqual(saved(), [all[1], all[2]], "as it was before the first of them went");
  } finally { web.closeAllConnections(); web.close(); }
});

test("(7) an unlock the browser never confirms ends it", () => world(async ({ ws }) => {
  const s = getBrowser((await ensureUserBrowser({ scopeKey: "ws:life", profileDir: path.join(root, "hang"), label: "x", workspaceId: ws.id })).id);
  const lock = await lockBrowser(s.id, { graceMs: 100 });
  s.cdp.unlock = () => new Promise(() => {});
  void lock.unlock();
  await s.end;
  assert.equal(getBrowser(s.id), null);
  // What the holder left could not be cleared: nobody is let in.
  const next = getBrowser((await ensureUserBrowser({ scopeKey: "ws:life", profileDir: path.join(root, "left"), label: "x", workspaceId: ws.id })).id);
  const held = await lockBrowser(next.id);
  let opened = 0;
  next.cdp.clearTabs = async () => false;
  next.cdp.unlock = async () => { opened += 1; };
  await held.unlock();
  await next.end;
  assert.deepEqual([getBrowser(next.id), opened], [null, 0]);
}));

test("(8) the end of the server waits for no browser that is starting, and none starts after it", async () => {
  assert.ok(SERVER_END_CAP_MS > SERVER_CLOSE_MS + PROJECT_STOP_DEADLINE_S * 1000, "the project containers come after it");
  await world(async ({ chat, ws, agent, started, starts, slow }) => {
    const running = agent(chat.id, "a1"), waiting = agent(chat.id, "a2"), late = agent(chat.id, "a3");
    await running.connect();
    // a2's browser is over, but something still sits on its profile: its next one has not been started yet.
    const child = spawn("sleep", ["600"], { stdio: "ignore" });
    try {
      const first = await waiting.connect();
      await started(waiting.dir);
      fs.symlinkSync(`${os.hostname()}-${child.pid}`, path.join(waiting.dir, "SingletonLock"));
      first.close();
      await waitFor(async () => listBrowsers().length === 1, "it is over");
      const again = waiting.connect().then(() => "connected", (e) => e.message);
      await waitFor(async () => waiting.asked === 2, "it is asked for again");
      slow(); // from here on they start and never answer
      const starting = agent(chat.id, "a4");
      const connecting = starting.connect().then(() => "connected", (e) => e.message);
      const { pid } = await started(starting.dir);
      const all = starts().length;
      const [{ id }] = listBrowsers();
      const { proc } = getBrowser(id);
      const closing = closeAllBrowsers();
      assert.equal(getBrowser(id), null, "the one that runs is told at once");
      await assert.rejects(late.connect(), ENDING);
      await assert.rejects(ensureUserBrowser({ scopeKey: "ws:late", profileDir: path.join(root, "late"), label: "x", workspaceId: ws.id }), ENDING);
      child.kill("SIGKILL");
      await closing;
      assert.deepEqual([alive(pid), alive(proc.pid)], [false, false], "both are gone, also the one that never answers");
      assert.match(await connecting, ENDING);
      assert.match(await again, ENDING, "nor does the one that has waited");
      assert.equal(starts().length, all, "none was started");
      assert.equal(listBrowsers().length, 0);
    } finally { child.kill("SIGKILL"); }
  });
  await world(async ({ chat, agent }) => {
    for (const id of ["a1", "a2"]) await agent(chat.id, id).connect();
    const pids = listBrowsers().map((b) => getBrowser(b.id).proc.pid);
    assert.equal(pids.length, 2, "the next server has browsers");
    await closeAllBrowsers();
    assert.deepEqual(pids.filter(alive), [], "over means that their processes are gone");
  });
});
