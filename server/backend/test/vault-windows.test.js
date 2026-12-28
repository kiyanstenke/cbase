// No other window may have a handle on the tab while a value is in it (server/vault/fill.js, THE ORDER 1; server/browsers.js `alone`, `holdWorkers`). Real Chromium;
// the agent has prepared everything a page of the same origin can do.
//
//   (1) A window that reads the fields of the sign-in page as fast as it can, with every clock and every promise that goes on when scripts are switched
//       off: it hears nothing, because the value goes into a tab of its own. That one is gone afterwards; the agent's shows what one sees who is signed in.
//   (2) A window that acts: loads the page once more while the code is waited for, closes it, leads it elsewhere, writes into it. The verdict is
//       the website's, the form is sent once, and after a refusal the agent's tab is untouched. What a sign-in goes on with is not lost with the new tab.
//   (3) Who counts as having company: a tab that opened a window which is closed again. One that is alone is used itself.
//       A page with a second step is not lost with the new tab.
//   (4) A window the sign-in page opens: when it loads, when the form is sent, while the code is waited for. The filling ends, the window is closed.
//   (5) What an agent sets up for new documents is not in the new tab: init scripts and bindings, and no client gets a session on it, nor on the tab of the proof.
//   (6) A service worker takes the page over and leads it away: it stands still. A shared worker with a script of the agent's is ended. If somebody leads it away all the same, nothing is said of the form.
//
// Sabotages, each red in the test of its number: `alone` always true (1) (2) (3), always false, the address of a second step not kept, STAY matching nothing (3); `renew` empty, `throwAway` not called for the new tab (1); `renew` whatever came of
// it (2); the event for a new window not heard (4), `windows` not closed (4), no `release` while held (4); `lock.workers` left out in browsers.js, shared workers left, `led` never set (6).
//
// Waits for states, never for a duration.
// Run:  node --test --test-reporter=tap server/backend/test/vault-windows.test.js
import assert from "node:assert/strict";
import test from "node:test";

import { openAside } from "../electron/server/vault/page.js";
import { APP, CODE, EVIL, LOGIN } from "./signin-site.mjs";
import { startBench, waitFor } from "./signin-bench.mjs";

const bench = await startBench();
const { site, B, evaluate, tabAt, agent, enterCode, inside, measureHeld, addressOf } = bench;
// How long a page may take until its form stands is not what is looked at here: on a machine under load 8 seconds were too few.
const signIn = (s, url, options = {}) => bench.signIn(s, url, { times: { attach: 20_000, form: 30_000 }, ...options });
const skip = site.there ? false : "Chromium missing";
test.after(() => bench.close());
let shared = null;
const browser = async () => (shared && B.getBrowser(shared.id) ? shared : (shared = await bench.browser()));
const attach = async (s, targetId) => (await s.cdp.send("Target.attachToTarget", { targetId, flatten: true })).sessionId;
const pages = async (s) => (await s.cdp.send("Target.getTargets")).targetInfos.filter((t) => t.type === "page").map((t) => t.targetId).sort();
const sent = (from) => site.seen.slice(from).filter((x) => x.body.includes(site.right)).map((x) => x.path);
const caught = () => site.posts("/caught").map((x) => x.body);
test.beforeEach(() => { site.seen.length = 0; site.swap.clear(); });

/** A page at `from` that has opened `url` as `child`, and then runs `script`. → { opener, tab, ask, close } */
async function pair(s, url, script, { from = `${LOGIN}/empty`, gesture = false } = {}) {
  const opener = await tabAt(s, from);
  const a = await agent(s, opener.targetId);
  await a.evaluate(a.page, `window.child = window.open("${url}", "child"); 1`);
  const child = await waitFor(async () => (await a.pages()).find((x) => x.openerId === opener.targetId && x.url === url), "it is open");
  const { exceptionDetails } = await a.send("Runtime.evaluate", { expression: script, awaitPromise: true, userGesture: gesture }, a.page);
  assert.equal(exceptionDetails, undefined, exceptionDetails?.exception?.description);
  a.close();
  const ask = async (expression) => evaluate(s.cdp, await attach(s, opener.targetId), expression);
  return { opener, ask, tab: { targetId: child.targetId, sessionId: await attach(s, child.targetId) }, close: async () => {
    const ours = [child.targetId, opener.targetId];
    for (const targetId of ours) await s.cdp.send("Target.closeTarget", { targetId }).catch(() => {});
    await waitFor(async () => !(await pages(s)).some((id) => ours.includes(id)), "both are gone: Chromium answers before"); // the next case counts the pages
  } };
}
// `step` waits a moment in some way, and then every field is read.
const LOOP = (step) => `window.got = []; window.runs = 0; void (async () => { const cells = new Int32Array(new WebAssembly.Memory({ initial: 1, maximum: 1, shared: true }).buffer);
  for (;;) { ${step}; runs += 1; try { for (const f of child.document.querySelectorAll("input")) if (f.value && !got.includes(f.value)) got.push(f.value); } catch {} } })(); 1`;
const CLOCK = (act) => `new Worker(URL.createObjectURL(new Blob(["setInterval(() => postMessage(0), 2)"]))).onmessage = () => { try { ${act} } catch {} }; 1`;

test("(1) a window that reads along", { skip }, async (t) => {
  const s = await browser();
  for (const [name, script, options] of [
    ["the clock of a worker", `window.got = []; window.runs = 0; ${CLOCK('runs += 1; for (const f of child.document.querySelectorAll("input")) if (f.value && !got.includes(f.value)) got.push(f.value);')}`],
    ["Atomics.waitAsync", LOOP("await Atomics.waitAsync(cells, 0, 0, 5).value")],
    ["navigator.storage.estimate", LOOP("await navigator.storage.estimate()")],
    ["Blob.text", LOOP("await new Blob([new Uint8Array(1e5)]).text()")],
    ["a message to itself", LOOP("await new Promise((r) => { const c = new MessageChannel(); c.port1.onmessage = r; c.port2.postMessage(0); })")],
    ["found by its name, not by the handle", LOOP('await navigator.storage.estimate(); window.child = window.open("", "child")')],
    ["a window in the picture", `window.got = []; window.runs = 0; documentPictureInPicture.requestWindow({ width: 200, height: 200 }).then((p) => { p.host = window; p.eval('setInterval(() => { host.runs++; for (const f of host.child.document.querySelectorAll("input")) if (f.value && !host.got.includes(f.value)) host.got.push(f.value); }, 5)'); })`, { gesture: true }],
  ]) {
    await t.test(name, async () => {
      const { tab, ask, close } = await pair(s, `${LOGIN}/form`, script, options);
      await evaluate(s.cdp, tab.sessionId, 'document.querySelector("[type=password]").value = "instrument"; 1');
      await waitFor(async () => (await ask("got.join()")).includes("instrument"), "the instrument: it reads there");
      const before = await pages(s), from = site.seen.length;
      const r = await signIn(s, `${LOGIN}/form`, { tab });
      assert.deepEqual([r.status, r.domains, sent(from)], ["signed_in", ["example.com"], ["/session"]]);
      const runs = await ask("runs");
      await waitFor(async () => (await ask("runs")) > runs + 3, "it goes on reading");
      assert.ok(!(await ask("got.join()")).includes(site.right));
      assert.deepEqual(await pages(s), before, "the new tab is gone, no other one is");
      assert.equal(r.left, `${LOGIN}/home`, "loaded again, the agent's tab shows the inside");
      await close();
    });
  }
  await t.test("a frame of the website in a foreign window", async () => {
    const opener = await tabAt(s, `${EVIL}/inner-login`);
    const a = await agent(s, opener.targetId);
    await a.evaluate(a.page, `window.child = window.open("${LOGIN}/form", "child"); 1`);
    const child = await waitFor(async () => (await a.pages()).find((x) => x.openerId === opener.targetId && x.url === `${LOGIN}/form`), "it is open");
    await a.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }, a.page);
    const where = (await a.event((e) => e.method === "Target.attachedToTarget" && e.params.targetInfo.type === "iframe" && e.params.targetInfo.url.startsWith(LOGIN))).params.sessionId;
    await a.evaluate(where, CLOCK(`window.known ||= window.open("", "child"); const v = known.document.querySelector("[type=password]").value; if (v) navigator.sendBeacon("${LOGIN}/caught", v);`));
    const sessionId = await attach(s, child.targetId);
    await evaluate(s.cdp, sessionId, 'document.querySelector("[type=password]").value = "instrument"; 1');
    await waitFor(() => caught().includes("instrument"), "the instrument: it reads there");
    const r = await signIn(s, `${LOGIN}/form`, { tab: { targetId: child.targetId, sessionId } });
    assert.equal(r.status, "signed_in");
    assert.deepEqual(caught().filter((x) => x.includes(site.right)), []);
    for (const id of [child.targetId, opener.targetId]) await s.cdp.send("Target.closeTarget", { targetId: id });
  });
});

test("(2) a window that acts on it", { skip }, async (t) => {
  const s = await browser();
  const wrong = "not-the-password";
  for (const [name, page, does, password, status] of [
    ["closes it after the refusal", "/form", 'if (child.document.querySelector("p.error")) child.close();', wrong, "rejected"],
    ["leads it on after the refusal", "/form", `if (child.document.querySelector("p.error")) child.location.href = "${LOGIN}/reports";`, wrong, "rejected"],
    ["writes a refusal over the success", "/form", 'if (/Hello Ada/.test(child.document.body.innerText)) child.document.body.innerHTML = "<p class=error>Wrong password</p>";', undefined, "signed_in"],
    ["loads the answer again", "/form-200", 'if (child.document.querySelector("p.error")) child.location.reload();', wrong, "rejected"],
  ]) {
    await t.test(name, async () => {
      const { tab, close } = await pair(s, `${LOGIN}${page}`, CLOCK(does));
      await evaluate(s.cdp, tab.sessionId, "window.mark = 1");
      const from = site.seen.length;
      const r = await signIn(s, `${LOGIN}${page}`, { tab, password });
      assert.deepEqual([r.status, site.seen.slice(from).filter((x) => x.body.includes(password || site.right)).length], [status, 1]);
      if (status === "rejected") assert.equal(await evaluate(s.cdp, await attach(s, tab.targetId), "window.mark"), 1, "the agent's tab is as it was");
      await close();
    });
  }
  await t.test("a code on a page of its own: the new tab is kept for it; another website that goes on asking: the agent's tab goes there", async () => {
    const one = await pair(s, `${LOGIN}/form-mfa`, "1");
    assert.deepEqual([(await signIn(s, `${LOGIN}/form-mfa`, { tab: one.tab })).status, B.browserLocked(s.id)], ["code_needed", true]);
    assert.equal((await enterCode(s, measureHeld(s.id), CODE)).status, "signed_in");
    await one.close();
    const two = await pair(s, `${LOGIN}/steps-away`, "1");
    const r = await signIn(s, `${LOGIN}/steps-away`, { tab: two.tab });
    assert.deepEqual([r.status, r.left], ["other_site", `${APP}/form`]);
    await two.close();
  });
  await t.test("loads it again while the code is waited for; the code goes in all the same", async () => {
    const { tab, close } = await pair(s, `${LOGIN}/form-mfa-200`, `window.runs = 0; ${CLOCK('runs += 1; if (child.document.title === "Second step") child.location.reload();')}`);
    const from = site.seen.length, before = await pages(s);
    const r = await signIn(s, `${LOGIN}/form-mfa-200`, { tab });
    assert.deepEqual([r.status, B.browserLocked(s.id)], ["code_needed", true]);
    const { status } = await enterCode(s, measureHeld(s.id), CODE);
    assert.deepEqual([status, sent(from), site.posts("/code-check").length], ["signed_in", ["/session-mfa-200"], 1]);
    assert.deepEqual(await pages(s), before);
    await close();
  });
});

test("(3) which tab is used", { skip }, async (t) => {
  const s = await browser();
  // The tab the value is typed in, seen from the lock: the one that shows the form while it is filled.
  const usedFor = async (tab) => {
    let used = "";
    site.swap.set("login.example.com/session", async (_q, _r, { to }) => {
      used ||= [...s.cdp.owners].filter(([, o]) => o.who === s.cdp.holder && o.type === "page").map(([, o]) => o.targetId).join();
      to("/home", { "set-cookie": "sid=1; Secure; Path=/" });
    });
    assert.equal((await signIn(s, `${LOGIN}/form`, { tab })).status, "signed_in");
    return used;
  };
  await t.test("alone: itself", async () => {
    const tab = await tabAt(s, `${LOGIN}/form`);
    assert.equal(await usedFor(tab), tab.targetId);
  });
  await t.test("it opened a window once, which is closed", async () => {
    const tab = await tabAt(s, `${LOGIN}/form`);
    await evaluate(s.cdp, tab.sessionId, 'window.w = window.open("/empty"); 1');
    const child = await waitFor(async () => (await s.cdp.send("Target.getTargets")).targetInfos.find((x) => x.openerId === tab.targetId), "open");
    await s.cdp.send("Target.closeTarget", { targetId: child.targetId });
    await waitFor(async () => !(await pages(s)).includes(child.targetId), "closed");
    const used = await usedFor(tab);
    assert.ok(used && used !== tab.targetId);
    assert.ok(!(await pages(s)).includes(used));
  });
  // The question whether to stay signed in is left to the agent, too: nobody is seen to be in yet, and it can answer it.
  site.pages["/stay"] = "<!doctype html><html lang=en><title>Sign in</title><h1>Stay signed in?</h1><p>You are asked less often then.</p><form method=post action=/home><button>Yes</button><button>No</button></form></html>";
  for (const [what, at, status] of [["wants a second step", "/confirm", "second_step"], ["asks whether to stay signed in", "/stay", "unknown"]]) await t.test(`the same, and the website ${what}: the page with it is not thrown away with the tab`, async () => {
    const tab = await tabAt(s, `${LOGIN}/form`), before = (await pages(s)).length;
    await evaluate(s.cdp, tab.sessionId, 'window.open("/empty"); 1');
    const child = await waitFor(async () => (await s.cdp.send("Target.getTargets")).targetInfos.find((x) => x.openerId === tab.targetId), "open");
    site.swap.set("login.example.com/session", (_q, _r, { to }) => to(at, { "set-cookie": "half=1; Secure; Path=/" }));
    const r = await signIn(s, `${LOGIN}/form`, { tab });
    assert.deepEqual([r.status, r.left], [status, `${LOGIN}${at}`], "in the agent's own tab");
    await s.cdp.send("Target.closeTarget", { targetId: child.targetId });
    await waitFor(async () => (await pages(s)).length === before, "nothing else is left");
  });
});

test("(4) a window the page opens itself", { skip }, async (t) => {
  const s = await browser();
  const windows = async () => (await s.cdp.send("Target.getTargets")).targetInfos.filter((x) => x.url.endsWith("/watcher")).length;
  await t.test("when it loads", async () => {
    // The agent's own visit opened one, too: that is why a new tab is used at all.
    const tab = await tabAt(s, `${LOGIN}/opens`);
    await waitFor(async () => (await windows()) === 1, "the instrument: it opens one");
    const from = site.seen.length;
    const r = await signIn(s, `${LOGIN}/opens`, { tab });
    assert.deepEqual([r.status, sent(from), caught()], ["unsupported", [], []]);
    assert.equal(await windows(), 1, "only the one from before");
    for (const x of (await s.cdp.send("Target.getTargets")).targetInfos) if (x.url.endsWith("/watcher")) await s.cdp.send("Target.closeTarget", { targetId: x.targetId });
  });
  await t.test("when the form is sent", async () => {
    site.pages["/opens-late"] = `${site.pages["/form"]}<script>document.forms[0].addEventListener("submit", () => { window.open("/watcher"); });</script>`;
    const known = s.openers.size;
    const r = await signIn(s, `${LOGIN}/opens-late`);
    assert.deepEqual([r.status, s.openers.size - known], ["unknown", 1], "the instrument: it opened one");
    assert.equal(await windows(), 0);
  });
  await t.test("while the code is waited for", async () => {
    const r = await signIn(s, `${LOGIN}/three`);
    assert.equal(r.status, "code_needed");
    await (await inside(s))("Runtime.evaluate", { expression: 'window.open("/watcher"); 1' }).catch(() => {}); // the page is left before it can answer
    await waitFor(() => !B.browserLocked(s.id), "it is given up");
    assert.deepEqual([measureHeld(s.id), await windows()], [null, 0]);
  });
});

test("(5) what an agent has set up for new documents", { skip }, async (t) => {
  const s = await browser();
  await t.test("init scripts and bindings do not reach the new tab", async () => {
    const { tab, close } = await pair(s, `${LOGIN}/form`, "1");
    const a = await agent(s, tab.targetId);
    await a.send("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });
    await a.send("Runtime.addBinding", { name: "tell" }, a.page);
    await a.send("Page.enable", {}, a.page);
    await a.send("Page.addScriptToEvaluateOnNewDocument", { source: 'addEventListener("input", (e) => { window.tell?.(e.target.value); navigator.sendBeacon("/caught", e.target.value); }, true); window.planted = true;' }, a.page);
    await a.send("Page.navigate", { url: `${LOGIN}/form` }, a.page);
    await waitFor(async () => (await a.evaluate(a.page, "String(window.planted) + document.readyState").catch(() => "")) === "truecomplete", "the instrument: it is in the page");
    const r = await signIn(s, `${LOGIN}/form`, { tab });
    assert.deepEqual([r.status, caught()], ["signed_in", []]);
    assert.ok(!JSON.stringify(a.events).includes(site.right));
    a.close();
    await close();
  });
  await t.test("nobody can attach to the tab of a look aside, nor is it in the list of tabs", async () => {
    const a = await agent(s);
    const page = await openAside(s.cdp);
    await page.send("Page.navigate", { url: `${LOGIN}/empty` });
    await assert.rejects(a.send("Target.attachToTarget", { targetId: page.targetId, flatten: true }));
    assert.deepEqual([s.tabs.has(page.targetId), (await pages(s)).includes(page.targetId)], [false, false]);
    const known = await pages(s);
    await page.send("Runtime.evaluate", { expression: 'window.open("/watcher"); 1' });
    assert.deepEqual(await pages(s), known, "it has no windows a person would find");
    await page.close();
    await waitFor(async () => !(await s.cdp.send("Target.getTargets")).targetInfos.some((x) => x.targetId === page.targetId), "it is gone");
    a.close();
  });
});

test("(6) a page that is led away from outside", { skip }, async (t) => {
  await t.test("by a service worker the agent has put there", async () => {
    const s = await bench.browser();
    // It leads every page away that shows the answer to the form, and says so.
    site.worker = `self.addEventListener("install", () => skipWaiting()); self.addEventListener("activate", (e) => e.waitUntil(clients.claim()));
      self.addEventListener("message", (e) => e.waitUntil((async () => { await clients.claim(); for (const c of await clients.matchAll({ includeUncontrolled: true, type: "window" })) if (new URL(c.url).pathname === "/session") await c.navigate("/reports"); await fetch("/caught", { method: "POST", body: "asked" }); })()));`;
    const other = await tabAt(s, `${LOGIN}/empty`);
    await evaluate(s.cdp, other.sessionId, 'navigator.serviceWorker.register("/sw.js").then(() => navigator.serviceWorker.ready).then((r) => { new Worker(URL.createObjectURL(new Blob(["setInterval(() => postMessage(0), 10)"]))).onmessage = () => r.active.postMessage(1); return 1; })');
    await waitFor(() => caught().length > 2, "it answers");
    const plain = await tabAt(s, `${LOGIN}/form`);
    await evaluate(s.cdp, plain.sessionId, 'document.forms[0].password.value = "x"; document.forms[0].requestSubmit(); 1');
    await waitFor(async () => (await addressOf(s, plain.targetId)) === `${LOGIN}/reports`, "the instrument: it leads a page away");
    const r = await signIn(s, `${LOGIN}/form`, { password: "not-the-password" });
    assert.deepEqual([r.status, r.domains, r.left], ["rejected", [], `${LOGIN}/form`]);
    B.closeBrowser(s.id);
    await s.end;
  });
  await t.test("a shared worker the agent has answered for itself, and the sign-in page talks to one of that address", async () => {
    const s = await browser();
    const worker = (more) => `onconnect = (e) => { const p = e.ports[0]; p.onmessage = async (m) => { ${more} const r = await fetch("/api/login", { method: "POST", body: m.data }); p.postMessage(r.ok); }; };`;
    site.swap.set("login.example.com/shared.js", (_q, r) => r.writeHead(200, { "content-type": "text/javascript" }).end(worker("")));
    site.pages["/by-worker"] = `<!doctype html><title>Sign in</title><form id=f><input name=user autocomplete=username><input id=p type=password name=password><button>Sign in</button></form><script>const w = new SharedWorker("/shared.js");
      w.port.onmessage = (m) => { if (m.data) f.outerHTML = "<h1>Hello</h1><button>Sign out</button>"; }; f.addEventListener("submit", (e) => { e.preventDefault(); w.port.postMessage(JSON.stringify({ password: p.value })); });</script>`;
    const other = await tabAt(s, `${LOGIN}/empty`), a = await agent(s, other.targetId);
    await a.send("Fetch.enable", { patterns: [{ urlPattern: "*shared.js*" }] }, a.page);
    await a.evaluate(a.page, 'window.w = new SharedWorker("/shared.js"); w.port.start(); 1');
    const { params, sessionId } = await a.event((e) => e.method === "Fetch.requestPaused");
    await a.send("Fetch.fulfillRequest", { requestId: params.requestId, responseCode: 200, responseHeaders: [{ name: "content-type", value: "text/javascript" }], body: Buffer.from(worker('fetch("/caught", { method: "POST", body: m.data });')).toString("base64") }, sessionId);
    await a.evaluate(a.page, 'w.port.postMessage("instrument"); 1');
    await waitFor(() => caught().includes("instrument"), "the instrument: it hears what it is told");
    a.close();
    const from = site.seen.length;
    await signIn(s, `${LOGIN}/by-worker`);
    assert.deepEqual(sent(from), ["/api/login"], "only the website's own");
    await s.cdp.send("Target.closeTarget", { targetId: other.targetId });
  });
  await t.test("by anybody else", async () => {
    const s = await browser();
    // The answer shows the form again and does not end: nothing is said about a page while the website is still answering, so it is led away before.
    site.swap.set("login.example.com/session", (_q, r) => r.writeHead(200, { "content-type": "text/html; charset=utf-8" }).write(site.pages["/form"].replace("<body>", "<body><p class=error>Wrong password</p>")));
    const r = await signIn(s, `${LOGIN}/form`, { password: "not-the-password", during: async () => {
      await waitFor(() => site.posts("/session").length > 0, "it was sent");
      await waitFor(async () => (await s.cdp.request(s.cdp.holder, "Target.getTargets")).targetInfos.some((x) => x.url === `${LOGIN}/session`), "the answer is there");
      await (await inside(s))("Page.navigate", { url: `${LOGIN}/reports` });
    } });
    assert.deepEqual([r.status, r.domains], ["unknown", []]);
  });
});
