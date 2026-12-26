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
// Sabotages, each red in the test of its number: a `console.log` of the value in fill.js, `leave` without `cleanUp` (1); no `Page.resetNavigationHistory` (4) (5); `clean` without
// the question for GET, `typedIn` without the page around a frame (5).
// That the list of tabs is not written during the lock: browser-lock.test.js (7).
//
// Run:  node --test --test-reporter=tap server/backend/test/vault-leak.test.js
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import { LOGIN } from "./signin-site.mjs";
import { marker, startBench, waitFor } from "./signin-bench.mjs";

const bench = await startBench();
const { site, B, signIn, tabAt, evaluate, agent, readable, inside, root, enterCode, measureHeld, releaseHeld, fillForm, measured } = bench;
const skip = site.there ? false : "Chromium missing";
test.after(() => bench.close());

// Every way the marker can stand in a file: as it is, in UTF-16, as base64 (at each of the three offsets), as hex.
function shapes(secret) {
  const b = Buffer.from(secret);
  const base64 = [0, 1, 2].map((n) => Buffer.concat([Buffer.alloc(n), b]).toString("base64").slice(n ? 4 : 0, -4)).map((x) => Buffer.from(x));
  return [b, Buffer.from(secret, "utf16le"), Buffer.from(b.toString("hex")), ...base64];
}
const holds = (data, secret) => { const b = Buffer.isBuffer(data) ? data : Buffer.from(String(data)); return shapes(secret).some((x) => b.includes(x)); };
function filesWith(folder, secret) {
  const found = [];
  let read = 0;
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const at = path.join(dir, e.name);
      if (e.isDirectory()) walk(at);
      else if (e.isFile()) { try { const data = fs.readFileSync(at); read += 1; if (holds(data, secret) || holds(e.name, secret)) found.push(path.relative(folder, at)); } catch { /* gone meanwhile */ } }
    }
  };
  for (const f of [folder, path.join(root, "data"), path.join(root, "scratch")]) if (fs.existsSync(f)) walk(f);
  return { found, read };
}

/** Watches everything of (1) until `stop` → where the marker turned up. */
function watch(secret, s) {
  const found = new Set();
  const see = (where, data) => { if (holds(data, secret)) found.add(where); };
  let over = false, samples = 0;
  const processes = (async () => {
    while (!over) {
      await new Promise((r) => { execFile("ps", ["-axww", "-o", "command"], { maxBuffer: 64e6 }, (_e, out) => { see("process arguments", out); samples += 1; setTimeout(r, 20); }); });
    }
  })();
  const real = [process.stdout, process.stderr].map((stream) => [stream, stream.write]);
  for (const [stream, write] of real) stream.write = function (data, ...rest) { see("output of the server", data); return write.call(this, data, ...rest); };
  const conn = { send: (t) => see("event of a viewer", t), sendBinary: (b) => see("event of a viewer", b), buffered: () => 0, close: () => {} };
  const viewer = s && B.attachDisplay(s.id, conn, { w: 900, h: 700 });
  return {
    see, samples: () => samples,
    stop: async () => { over = true; await processes; for (const [stream, write] of real) stream.write = write; (await viewer)?.close(); return [...found]; },
  };
}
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
