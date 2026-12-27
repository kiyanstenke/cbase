// Does a password that was filled in (server/vault/) turn up anywhere? A random marker is the password; it is typed into real pages of a real
// Chromium in runs that succeed, are rejected, run out of time and crash. Then everything is searched that anybody but the website could read:
//
//   (1) Meanwhile: the arguments of every process (sampled all the time), what the server writes to its output, the events of a viewer, what an agent
//       hears that was attached before and comes back at once, the answers of `fill`, the saved list of tabs.
//   (2) Afterwards: every tab as an agent reads it (fields, storage, history, console), a picture taken through the server, every file of the server's
//       data folder and of the profile — with the browser running and after it has ended.
//   (3) The counter-test: the same search finds the marker when it is left in a file of the profile, an argument, a log line, an event, a tab.
//   (4) What a website itself does with it is not ours, but it does not stay in front of the agent: an address with the password in it is
//       left, it is in no list of the server. It can be in the profile (a website may store what it likes) — the test says so and does not deny it.
//
//   (5) Nobody can send it once more: whatever the outcome, there is one entry in the tab's history, and loading it and its frames again carries no
//       password. The counter-test: a form that was sent without us is sent again by the same means.
//
//   (6) The cookie of a sign-in, kept for the next browser (server/logins/): the same search over the server with its chats finds it in the stock and, while the browser runs, in the files of Chromium,
//       and nowhere else; not in an answer, an event, a log line or an argument either, when something fails neither.
//
//   (7) What an import brought (server/logins/import.js), cookies and Local Storage: the same, also when a part is refused, cannot be opened or cannot be written.
//
// Sabotages, each red in the test of its number: the part that was opened into a log line of logins/import.js (7); the values, or the browser's own words, into the log line of a failed reading (6); a `console.log` of the value in fill.js, `leave` without `cleanUp` (1); no `Page.resetNavigationHistory` (4) (5); `clean` without
// the question for GET, `typedIn` without the page around a frame (5).
// The same search over a person who signs in at the browser: human-leak.test.js. That the list of tabs is not written during the lock: browser-lock.test.js (7).
//
// Run:  node --test --test-reporter=tap server/backend/test/vault-leak.test.js
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import { DatabaseSync } from "node:sqlite";
import { DIRS } from "../electron/server/app-state.js";
import { launchBrowser } from "../electron/server/browser-launch.js";
import { cookieFile } from "../electron/server/browser-profiles.js";
import { readAllLogins, takeOwned } from "../electron/server/logins/session.js";
import { workspaceProfiles } from "../electron/server/logins/forget.js";
import * as store from "../electron/server/store.js";
import { filesWith as search, holds, shapes, watch } from "./leak-search.mjs";
import { noDownloads } from "./no-downloads.mjs";
import { boundData, sealFill } from "../../gateway/vault-crypto.js";
import { json, makeChat, makeProject, makeWorkspace, withServer } from "./server-harness.mjs";
import { LOGIN } from "./signin-site.mjs";
import { marker, startBench, waitFor } from "./signin-bench.mjs";

const bench = await startBench();
const { site, B, signIn, tabAt, evaluate, agent, readable, inside, root, enterCode, measureHeld, releaseHeld, fillForm, measured } = bench;
const skip = site.there ? false : "Chromium missing";
test.after(() => bench.close());

const filesWith = (folder, secret) => search(folder, secret, [path.join(root, "data"), path.join(root, "scratch")]);
const spyOn = async (s, tab) => {
  const a = await agent(s, tab.targetId);
  for (const m of ["Page.enable", "Runtime.enable", "Network.enable", "DOM.enable", "Log.enable"]) await a.send(m, {}, a.page);
  return a;
};

test("(1)(2) nothing is found", { skip }, async (t) => {
  for (const [name, url, options, status] of [
    ["signed in", "/form", {}, "signed_in"],
    ["signed in on one page", "/spa", {}, "signed_in"],
    ["in two steps", "/steps", {}, "signed_in"],
    ["rejected", "/form", { wrong: true }, "rejected"],
    ["rejected on one page", "/spa", { wrong: true }, "rejected"],
    ["out of time", "/spa-silent", { times: { answer: 1_500 } }, "unknown"],
    ["the tab crashes", "/spa", { never: true, during: async ({ s }) => { await waitFor(() => site.posts("/api/login").length > 0, "it is sent"); void (await inside(s))("Page.crash").catch(() => {}); } }, "unknown"],
    ["the browser is killed", "/form", { never: true, during: async ({ s }) => { await waitFor(() => site.posts("/session").length > 0, "it is sent"); s.proc.kill("SIGKILL"); } }, "unknown"],
  ]) {
    await t.test(name, async () => {
      site.seen.length = 0;
      site.right = marker();
      const password = options.wrong ? marker() : site.right;
      if (options.never) for (const p of ["/session", "/api/login"]) site.swap.set(`login.example.com${p}`, (_q, r) => { site.holding.add(r); });
      const s = await bench.browser();
      await tabAt(s, `${LOGIN}/empty`);
      const eyes = watch(password, s);
      const spies = [];
      const r = await signIn(s, `${LOGIN}${url}`, { ...options, password, prepare: async ({ tab }) => { spies.push(await spyOn(s, tab)); },
        // An agent that wants back in the whole time.
        during: async (x) => { await waitFor(() => B.browserLocked(s.id), "it is locked"); spies.push(await agent(s)); await options.during?.(x); } });
      site.swap.clear();
      eyes.see("answer of fill", JSON.stringify([r.status, r.domains, r.value, r.measured]));
      assert.equal(r.status, status);
      assert.ok(site.posts().some((x) => x.body.includes(password)) || name === "out of time", "the instrument: it was typed");
      if (B.getBrowser(s.id)) {
        eyes.see("a tab", await readable(s));
        for (const tab of s.tabs.values()) await B.captureTabScreenshot(s, tab).then((x) => eyes.see("a picture", JSON.stringify(x)), () => {});
        B._tabsSave(s);
        eyes.see("files, while it runs", filesWith(s.dir, password).found.length ? password : "");
      }
      for (const a of spies) { eyes.see("what an agent heard", JSON.stringify(a.events)); a.close(); }
      B.closeBrowser(s.id);
      await s.end;
      const { found, read } = filesWith(s.dir, password);
      assert.deepEqual([await eyes.stop(), found], [[], []]);
      assert.ok(read > 50 && eyes.samples() > 1, `${read} files, ${eyes.samples()} samples`);
    });
  }
});

test("(3) the counter-test: the same search finds it", { skip }, async () => {
  const secret = marker();
  const s = await bench.browser();
  const eyes = watch(secret, null);
  const child = spawn("sh", ["-c", "read x", secret], { stdio: ["pipe", "ignore", "ignore"] });
  console.log(`# the counter-test logs ${secret}`);
  eyes.see("event", JSON.stringify({ event: "x", data: secret }));
  const n = eyes.samples();
  await waitFor(() => eyes.samples() > n + 1, "the processes were looked at");
  child.stdin.end("x\n");
  const tab = await tabAt(s, `${LOGIN}/form`);
  await evaluate(s.cdp, tab.sessionId, `document.querySelector("[type=password]").value = "${secret}"; 1`);
  eyes.see("a tab", await readable(s));
  await evaluate(s.cdp, tab.sessionId, `localStorage.setItem("kept", "${secret}"); 1`);
  B.closeBrowser(s.id);
  await s.end;
  const { found } = filesWith(s.dir, secret);
  assert.ok(found.length > 0, "the profile");
  assert.deepEqual((await eyes.stop()).sort(), ["a tab", "event", "output of the server", "process arguments"]);
  for (const shape of shapes(secret)) assert.ok(holds(Buffer.concat([Buffer.from("xx"), shape]), secret));
});

test("(4) a website that puts the password into its own address", { skip }, async (t) => {
  site.right = marker();
  const s = await bench.browser();
  const eyes = watch(site.right, s);
  const r = await signIn(s, `${LOGIN}/form-silly`);
  assert.equal(r.status, "signed_in");
  assert.ok(site.seen.some((x) => x.url.includes(site.right)), "the instrument: it was in the address");
  eyes.see("a tab", await readable(s));
  B._tabsSave(s);
  eyes.see("the saved tabs", fs.readFileSync(path.join(s.dir, "cbase-tabs.json")));
  B.closeBrowser(s.id);
  await s.end;
  assert.deepEqual(await eyes.stop(), []);
  t.diagnostic(`written by Chromium itself, for the website's sake: ${filesWith(s.dir, site.right).found.join(", ") || "nothing"}`);
});

test("(5) it cannot be sent once more, whatever the outcome", { skip }, async (t) => {
  const s = await bench.browser();
  const sent = (secret) => site.seen.filter((x) => x.body.includes(secret)).length;
  // With B's own line, which may do more than an agent's: the frames again, then the page. → how many entries the history has.
  const again = async (targetId) => {
    const { sessionId } = await s.cdp.send("Target.attachToTarget", { targetId, flatten: true });
    const complete = () => waitFor(async () => (await evaluate(s.cdp, sessionId, "document.readyState").catch(() => "")) === "complete" && evaluate(s.cdp, sessionId, "!window.old").catch(() => false), "loaded again");
    const { entries } = await s.cdp.send("Page.getNavigationHistory", {}, sessionId);
    await evaluate(s.cdp, sessionId, `Promise.all([...document.querySelectorAll("iframe")].map((f) => new Promise((r) => { f.onload = r; f.contentWindow.location.reload(); }))).then(() => 1)`);
    await evaluate(s.cdp, sessionId, "window.old = 1");
    await s.cdp.send("Page.reload", {}, sessionId);
    await complete();
    return entries.length;
  };
  const wrong = { password: marker() }, quick = { times: { answer: 1_500 } };
  const release = async () => { assert.ok(measureHeld(s.id), "it waits for the code"); await releaseHeld(s.id); };
  site.swap.set("login.example.com/session-in-frame", (_q, _r, { html }) => html(site.pages["/home"], 200, { "set-cookie": "sid=1; Secure; Path=/" }));
  site.pages["/form-in-frame"] = site.pages["/form"].replace('"/session"', '"/session-in-frame"');
  site.pages["/inner-200"] = '<!doctype html><iframe src="/form-in-frame" width=500 height=300></iframe>';
  for (const [page, status, options = {}, then = null] of [
    ["/form", "signed_in"], ["/form-200", "signed_in"], ["/inner-200", "signed_in"], ["/form-200", "rejected", wrong], ["/form-429", "unknown", wrong],
    ["/form-quiet", "unknown", { ...wrong, ...quick }], ["/form-captcha", "captcha"], ["/form-slow", "unknown", quick], ["/form-slow", "unknown", { times: { whole: 6_000 } }],
    ["/form-mfa-200", "code_needed", {}, release], ["/form-mfa", "code_needed"],
    ["/form-mfa-200", "code_needed", {}, async (r) => assert.equal((await enterCode(s, measureHeld(s.id), "111111", { tab: r.tab })).status, "rejected")],
  ]) {
    const name = `${page} ${status}`, secret = options.password || site.right, before = sent(secret);
    const r = await signIn(s, `${LOGIN}${page}`, options);
    assert.equal(r.status, status, name);
    await then?.(r);
    assert.equal(sent(secret), before + 1, `${name}: sent once`);
    assert.equal(await again(r.tab.targetId), 1, `${name}: one entry in the history`);
    assert.equal(sent(secret), before + 1, `${name}: not once more`);
    await s.cdp.send("Target.closeTarget", { targetId: r.tab.targetId });
  }
  await t.test("the caller gives up in the middle", async () => {
    const tab = await tabAt(s, `${LOGIN}/form-slow`), m = await measured(s, tab.targetId), stop = new AbortController(), before = sent(site.right);
    const running = fillForm(s.id, { purpose: "login", ...m, signal: stop.signal }, { username: "ada", password: site.right }, { tab: tab.targetId });
    await waitFor(() => sent(site.right) > before, "it was sent");
    stop.abort();
    assert.equal((await running).status, "unknown");
    assert.equal(await again(tab.targetId), 1);
    assert.equal(sent(site.right), before + 1);
  });
  await t.test("the counter-test: sent without us", async () => {
    const tab = await tabAt(s, `${LOGIN}/form-200`), before = sent(site.right);
    await evaluate(s.cdp, tab.sessionId, `document.forms[0].password.value = ${JSON.stringify(site.right)}; document.forms[0].requestSubmit(); 1`);
    await waitFor(async () => (await evaluate(s.cdp, tab.sessionId, "document.title").catch(() => "")) === "Home", "signed in");
    assert.ok(await again(tab.targetId) > 1);
    assert.equal(sent(site.right), before + 2);
  });
  site.swap.clear();
});

test("(6) the cookie of a sign-in: only in the stock and in Chromium's own files", { skip }, () => withServer(async ({ base, wsPath }) => {
  const secret = marker(), ws = await makeWorkspace(base, "LK", wsPath), project = await makeProject(base, ws.id, path.join(wsPath, "p"), "p");
  const chat = await makeChat(base, ws.id);
  store.updateChat(chat.id, { projectId: project.id });
  const cookies = ["example.com", "example.org"].map((d) => ({ name: "sid", value: `${secret}-${d}`, url: `https://${d}/`, expires: Math.floor(Date.now() / 1000) + 86_400, httpOnly: true }));
  // An older version left one, too: it is read out by a browser of its own.
  const old = workspaceProfiles(ws.id)[0], start = async (of) => noDownloads(B.getBrowser((await json(`${base}${of}/browser/ensure`, { method: "POST" })).body.id));
  fs.mkdirSync(old, { recursive: true });
  const { proc, gate } = await launchBrowser({ profileDir: old, window: { w: 800, h: 600 } });
  await noDownloads(gate);
  await gate.send("Storage.setCookies", { cookies: [{ ...cookies[1], name: "old" }] });
  const left = new Promise((r) => proc.once("exit", r));
  await gate.send("Browser.close").catch(() => {});
  await left;
  const where = () => filesWith(DIRS.data, secret).found.map((f) => (f.startsWith(path.join("logins", "stock.db")) ? "stock" : /(^|\/)browser-profiles\//.test(f) ? "profile" : f)).filter((f, i, all) => all.indexOf(f) === i).sort();
  assert.ok(cookieFile(old), "starting point: the old profile has cookies");

  const eyes = watch(secret, null), chatAt = `/api/chats/${chat.id}`;
  const answers = async () => { for (const p of ["/api/browsers", chatAt, `${chatAt}/messages`, `/api/projects/${project.id}`]) { const r = await fetch(`${base}${p}`); eyes.see(`answer of ${p}`, await r.text()); } };
  const events = await fetch(`${base}/api/events`), reader = events.body.getReader();
  void (async () => { for (;;) { const { done, value } = await reader.read(); if (done) return; eyes.see("event", Buffer.from(value)); } })().catch(() => {});
  let s = await start(chatAt);
  takeOwned([{ projectId: project.id, names: ["example.com"] }]); // not before: then nobody would read what the older version left (login-first-start.test.js)
  await s.cdp.send("Storage.setCookies", { cookies });
  await readAllLogins();
  assert.deepEqual([where().includes("stock"), where().filter((f) => !["stock", "profile"].includes(f))], [true, []]);
  await answers();
  // Everything that can fail does: the browser's line, the stock while it is read and while it is written.
  const send = s.cdp.send.bind(s.cdp);
  await s.cdp.send("Storage.setCookies", { cookies: cookies.map((c) => ({ ...c, name: "more" })) });
  for (const broken of [async () => { throw new Error(`the browser says ${secret}`); }, async () => ({ said: secret })]) { s.cdp.send = (m, ...rest) => (m === "Storage.getCookies" ? broken() : send(m, ...rest)); await readAllLogins(); }
  s.cdp.send = send;
  const other = new DatabaseSync(path.join(DIRS.data, "logins", "stock.db"), { timeout: 5_000 });
  other.exec("CREATE TRIGGER full BEFORE INSERT ON cookies BEGIN SELECT RAISE(ABORT, 'no room'); END");
  await readAllLogins();
  other.exec("DROP TRIGGER full");
  other.close();
  await s.logins.signedIn("example.com", { login: true });
  await B.closeUserBrowser(`chat:${chat.id}`);
  fs.rmSync(old, { recursive: true });
  assert.deepEqual(where(), ["stock"], "after the end");
  s = await start(chatAt);
  assert.equal((await s.cdp.send("Storage.getCookies")).cookies.filter((c) => c.value.startsWith(secret)).length, 5, "the instrument: the next one is signed in, and nothing was lost over the errors");
  await answers();
  await B.closeUserBrowser(`chat:${chat.id}`);
  await reader.cancel();
  assert.deepEqual([await eyes.stop(), where()], [[], ["stock"]]);
}));

test("(7) an import: only in the stock and in Chromium's own files", { skip }, () => withServer(async ({ base, wsPath }) => {
  const secret = marker(), ws = await makeWorkspace(base, "LM", wsPath), chat = await makeChat(base, ws.id), scope = { kind: "workspace", id: ws.id }, eyes = watch(secret, null);
  const where = () => [...new Set(filesWith(DIRS.data, secret).found.map((f) => (f.startsWith(path.join("logins", "stock.db")) ? "stock" : /(^|\/)((browser|playwright)-profiles|logins\/workspace-data)\//.test(f) ? "profile" : f)))].sort();
  const ask = async (method, way, body) => { const r = await fetch(`${base}/api/logins/${way}`, { method, headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body) }), text = await r.text(); eyes.see(`answer of ${method} ${way}`, text); return { status: r.status, body: JSON.parse(text) }; };
  const events = await fetch(`${base}/api/events`), reader = events.body.getReader();
  void (async () => { for (;;) { const { done, value } = await reader.read(); if (done) return; eyes.see("event", Buffer.from(value)); } })().catch(() => {});
  const cookies = [{ name: secret, value: secret, domain: "example.com", path: "/", secure: true, httpOnly: true }], storage = [{ origin: "https://example.com", items: [[secret, secret]] }], source = { browser: "chrome", profile: "Default", profileLabel: "", device: "" };
  const { importId, publicKey } = (await ask("POST", "import", { scope })).body;
  const send = (n, value, site = "example.com") => ask("POST", `import/${importId}`, { n, site, sealed: sealFill(value, publicKey, boundData("import", { importId, n, site }), { kind: "import" }) });
  const s = await noDownloads(B.getBrowser((await json(`${base}/api/chats/${chat.id}/browser/ensure`, { method: "POST" })).body.id));
  // Refused, not to be opened, not to be written.
  assert.equal((await send(1, { source: { ...source, browser: `${secret}\n` }, cookies, storage })).status, 400);
  assert.equal((await send(1, { source, cookies: secret, storage })).status, 400);
  assert.equal((await send(1, { source, cookies, storage }, "claude.ai")).status, 403);
  assert.equal((await ask("POST", `import/${importId}`, { n: 1, site: "example.com", sealed: secret })).status, 400);
  assert.equal((await send(1, { source, cookies: [{ ...cookies[0], domain: "example.net" }], storage: [] })).body.cookies.refused, 1);
  const other = new DatabaseSync(path.join(DIRS.data, "logins", "stock.db"), { timeout: 5_000 });
  other.exec("CREATE TRIGGER full BEFORE INSERT ON cookies BEGIN SELECT RAISE(ABORT, 'no room'); END");
  assert.equal((await send(2, { source, cookies, storage })).status, 500);
  other.exec("DROP TRIGGER full");
  other.close();
  assert.deepEqual(where(), []);
  assert.deepEqual((await send(2, { source, cookies, storage })).body, { site: "example.com", cookies: { set: 1, refused: 0 }, storage: { kept: 1, refused: 0 }, live: 1, waits: 0, over: 0 });
  assert.deepEqual([where().includes("stock"), where().filter((f) => !["stock", "profile"].includes(f))], [true, []], "the instrument: it finds it in the stock");
  for (const way of [`imports?scope=workspace&id=${ws.id}`]) assert.equal((await ask("GET", way)).body.imports.length, 1);
  assert.equal((await s.cdp.send("Storage.getCookies")).cookies.filter((c) => c.value === secret).length, 1);
  await ask("DELETE", "imports", { scope, site: "example.com" });
  await B.closeUserBrowser(`chat:${chat.id}`);
  await reader.cancel();
  // Chromium's own files keep a value of Local Storage until it tidies them up (measured): cleared is not overwritten.
  assert.deepEqual([await eyes.stop(), where().filter((f) => f !== "profile")], [[], []], "taken out, and it is still in the stock or elsewhere");
}));
