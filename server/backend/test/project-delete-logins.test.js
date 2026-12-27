// Deleting a project, and the browsers it has (electron/server/projectbox/erase.js projectDelete, devtools/user-browser.js). Its chats survive it, as chats of the workspace, and none of them may go on in a browser that is signed in as the project.
// The real server and a real Chromium, with throwaway profiles; nothing is loaded from anywhere. Played browsers at every step of a start and an end: workspace-delete-logins.test.js (3).
//   (1) while its browsers run, start or are just ending: that of a chat, of an agent, and its own tab. After the answer none of them is there; the next one of the chat is the workspace's, and what it signs in to is kept there
//   (2) a project that shares its sign-ins: what its browser had not given back yet reaches the workspace before the project goes
//   (3) what lies on the disk: the profile of its tab and those of its copies go, also at the next start if that was missed; the profiles of its chats give up its Local Storage. Those of another project stay
//   (4) whoever deletes the rows alone: a browser whose sign-ins are of another project than the chat's is not handed on
//
// Sabotages, each seen red: closeProjectBrowsers out of projectDelete ⇒ (1); only behind the rows ⇒ (2); the removal of the profiles, clearAtRest, or the look at the start in forget.js out ⇒ (3); ensureUserBrowser without the question for the project ⇒ (4).
//
// Run:  node --test --test-reporter=tap server/backend/test/project-delete-logins.test.js
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { DIRS } from "../electron/server/app-state.js";
import { closeBrowser, getBrowser, listBrowsers, resolveChromium } from "../electron/server/browsers.js";
import { chatProfileDir } from "../electron/server/browser-profiles.js";
import { openAgentBrowser } from "../electron/server/devtools/agent-browser.js";
import { initLogins } from "../electron/server/logins/forget.js";
import { takeOwned } from "../electron/server/logins/session.js";
import * as stock from "../electron/server/logins/stock.js";
import { chatBrowserProfile, projectBrowserProfile } from "../electron/server/runs/runtime-location.js";
import { loginStockRoot } from "../electron/server/toolchain/playwright.js";
import * as store from "../electron/server/store.js";
import { localStorageFile } from "./login-browser.mjs";
import { noDownloads } from "./no-downloads.mjs";
import { json, makeProject, makeWorkspace, ok, withServer } from "./server-harness.mjs";

const skip = resolveChromium() ? false : "Chromium missing";
test.after(() => { for (const b of listBrowsers()) closeBrowser(b.id); });

const world = (fn) => withServer(async ({ base, wsPath }) => {
  const ws = await makeWorkspace(base, "PD", wsPath), w = `ws:${ws.id}`, own = [];
  stock.setSeeded(w);
  /** A project with a chat; `apart`: with a sign-in of its own. */
  const make = async (name, apart = true) => {
    const p = (await makeProject(base, ws.id, path.join(wsPath, name), name)).id, chat = (await ok(`${base}/api/chats`, { method: "POST", body: JSON.stringify({ workspaceId: ws.id, projectId: p, provider: "claude" }) })).id;
    store.addMessage(chat, "user", "x");
    if (apart) { own.push(p); takeOwned(own.map((projectId) => ({ projectId, names: ["login.example.com"] }))); }
    return { p, chat };
  };
  const opened = async (r) => { assert.equal(r.status, 200, JSON.stringify(r.body)); return noDownloads(getBrowser(r.body.id)); };
  const ensure = (way) => json(`${base}/api/${way}/browser/ensure`, { method: "POST" }), open = async (way) => opened(await ensure(way));
  const agent = async (chatId) => noDownloads(getBrowser(await openAgentBrowser({ chatId, agentId: "a1", profileKey: `${chatId}-agent-a1`, workspaceId: ws.id, root: loginStockRoot() })));
  const erase = (p) => json(`${base}/api/workspaces/${ws.id}/projects/${p}`, { method: "DELETE" });
  const kept = () => stock.cookiesOf(w).map((r) => `${r.cookie.name}=${r.cookie.value}`).sort();
  await fn({ base, ws, w, make, ensure, open, agent, erase, kept });
});
const put = (s, name, value) => s.cdp.send("Storage.setCookies", { cookies: [{ url: "https://app.example.net/", name, value, expires: Math.floor(Date.now() / 1000) + 86_400 }] });
const has = async (s) => (await s.cdp.send("Storage.getCookies")).cookies.map((c) => `${c.name}=${c.value}`).sort();

test("(1) whatever its browsers are doing", { skip }, () => world(async ({ make, ensure, open, agent, erase, kept }) => {
  let n = 0;
  for (const state of ["open", "starting", "ending"]) {
    const { p, chat } = await make(state), before = kept();
    let starting = null;
    if (state === "starting") starting = ensure(`chats/${chat}`);
    else {
      const all = [await open(`chats/${chat}`), await agent(chat), await open(`projects/${p}`)];
      for (const s of all) await put(s, "sid", "ofP");
      if (state === "ending") for (const s of all) closeBrowser(s.id);
    }
    assert.equal((await erase(p)).status, 200);
    await starting;
    assert.deepEqual([store.getChat(chat).projectId, listBrowsers().map((b) => b.scopeKey)], [null, []], `${state}: a browser of the project is still there`);
    const next = await open(`chats/${chat}`), value = `new${++n}`;
    assert.deepEqual([await has(next), next.logins.projectId], [before, null], state);
    await put(next, `ws${n}`, value);
    closeBrowser(next.id);
    await next.end;
    assert.deepEqual(kept(), [...before, `ws${n}=${value}`], `${state}: what the chat signs in to afterwards`);
  }
}));

test("(2) a project that shares", { skip }, () => world(async ({ make, open, erase, kept }) => {
  const { p, chat } = await make("shares", false);
  await put(await open(`chats/${chat}`), "sid", "shared");
  assert.deepEqual(kept(), []);
  assert.equal((await erase(p)).status, 200);
  assert.deepEqual(kept(), ["sid=shared"]);
}));

test("(3) what lies on the disk", () => world(async ({ make, erase }) => {
  const leave = (dir, line) => { const file = localStorageFile(dir); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, "placeholder-token"); stock.setProfile(dir, line, 0); return file; };
  const own = (p) => [projectBrowserProfile(p), `${projectBrowserProfile(p)}@copy-one`];
  const a = await make("goes"), b = await make("stays"), left = (x) => own(x.p).map((dir) => leave(dir, `proj:${x.p}`)), chats = (x) => [chatBrowserProfile(store.getChat(x.chat)), chatProfileDir(loginStockRoot(), `${x.chat}-agent-a1`)].map((dir) => leave(dir, `proj:${x.p}`));
  const [of, ofChats, others] = [left(a), chats(a), [...left(b), ...chats(b)]], there = (files) => files.map((f) => fs.existsSync(f));
  assert.equal((await erase(a.p)).status, 200);
  assert.deepEqual([own(a.p).map((d) => fs.existsSync(d)), there(ofChats), there(others)], [[false, false], [false, false], [true, true, true, true]]);
  // Missed: a server that ended in between, or an older version.
  left(a);
  stock.closeStock();
  initLogins(DIRS.data);
  assert.deepEqual([own(a.p).map((d) => fs.existsSync(d)), there(others)], [[false, false], [true, true, true, true]]);
}));

test("(4) the rows alone", { skip }, () => world(async ({ ws, make, open }) => {
  const { p, chat } = await make("rows"), s = await open(`chats/${chat}`);
  await put(s, "sid", "ofP");
  store.deleteProject(ws.id, p);
  const next = await open(`chats/${chat}`);
  assert.deepEqual([next.id === s.id, await has(next), next.logins.projectId], [false, [], null]);
  closeBrowser(next.id);
  await next.end;
}));
