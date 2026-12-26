// The gate in front of a browser's debugging protocol (server/browser-gate.js) — the module alone, against a stand-in for Chromium that
// answers, or holds its answer back, on command. What only a real Chromium can say (the same tabs for both sides, what a cut leaves in a
// page, the real Playwright MCP) stands in agent-browser.test.js and browser-lock.test.js.
//
//   (1) Framing: messages split over chunks and several in one; a line that is no JSON costs nothing else; a message over the limit is
//       dropped and its request gets an error instead of hanging.
//   (2) Every client has its own root: ids are translated, its root session is invisible to it, sessions inside its sessions are its own.
//       Events reach only the owner of the session; a session of somebody else is "not found", in both directions.
//   (3) What a client may not send, by what its session is on, and not by how it came by it: a session whose target nobody named counts as
//       the browser. Attaching asks for the type first; the filter of the automatic one is the gate's; certificate errors only in its own
//       context. `Browser.close` ends the client, not the browser. (The lists themselves: browser-gate-methods.test.js.)
//   (4) A client that goes (or stops reading) takes its session along; its late answers go nowhere.
//   (5) The end of the browser: open requests fail, clients are closed, the way in is ended — also by `end` while the stream stays open.
//   (6) The cut: dialogs are dismissed BEFORE the sessions are detached; done only with Chromium's answers; a session of B that was being
//       attached and a client that was connecting are cut too.
//   (7) While it is locked `send` fails with LOCKED (except `Browser.close`), a new client waits and is served afterwards, only the line
//       of the lock speaks, no longer once its tabs are being cleared, and its sessions end with `unlock`.
//   (8) A session that ends takes its open requests along, B's fail.
//   (9) Every page session of the lock's holder, its own and one inside it, bypasses service workers and caches before the holder uses it;
//       nobody else's does. "Leave this page?" is answered for it, no other dialog, and nobody else's.
//  (10) A page of Chrome's own: the session of a client on it ends (its dialog first), from the first word about it nothing passes any more in
//       either direction, and the client hears the end; one it never heard of is not told. When a website is there again, a client that
//       attaches automatically gets a session, another one does not. Neither an entry of the history leads there nor attaching.
//  (11) Its own tab: until everything a client asked in the first tab is answered and it has had two pongs' time to ask more, the answers and
//       events of the other tabs wait, in order, also of one that comes meanwhile; the first one may itself still have to come. A client that is gone, or a tab that never answers, holds nobody up.
//  (12) After a cut the first one is the tab the client last did something in, whatever Chromium names first; if it is gone the one before; if
//       none is left a new empty one. In a shared browser one it was only given is not its own; a client that begins anew gets a new one. Another client, and one whose ticket has ended, has no such tab.
//
// Sabotages, each red in the test of its number: no `lost` branch (1); `owners.get` check in fromClient removed, events of unknown sessions
// to B (2); `admit` not asked, its params not used, the type not taken from the event, `getTargetInfo` not asked, `own` always true,
// `Browser.close` passed on (3); no detach in `drop` (4); no `input.end()`, pending not
// rejected (5); `dismissDialogs` after the detach, `lock` without waiting for the detach, without `attaching`, without `connecting` (6);
// `send` without the LOCKED check, `start` without waiting, `unlock` without detaching the holder's sessions (7); `forget` without the
// pending loop (8); no `undisturbed` in `answer`, in `event`, without waiting for it, for every client, no answer to beforeunload, one to every dialog (9). `named` without `leave`, `leave` without
// `who: null` or without the dialog, no `told`, `back` without `auto`, `attachedToTarget` without `chromesOwn`, no question for the history
// entry, for the address before attaching (10); `deliver` without `others`, one `pong` less, without `sent`, without FIRST_MAX_MS or `stop`, no `wake` with an answer (11);
// `ownTab` always null, taking the first of the trail, without the new tab, trails kept after `dropWhere`, `shared` or `anew` not asked, the given tab noted all the same (12); the holder still heard after `clearTabs` (7).
//
// Run:  node --test --test-reporter=tap server/backend/test/browser-gate.test.js
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import test, { mock } from "node:test";

import { CdpGate, FIRST_MAX_MS, LOCKED } from "../electron/server/browser-gate.js";

const tick = () => new Promise((r) => setImmediate(r));
const settle = async () => { for (let i = 0; i < 10; i++) await tick(); };

// Chromium's side of the pipe. `asked` is every request in order; `hold(method)` keeps the answers back until `release(method)`.
function browser(options = {}) {
  const input = new PassThrough(), output = new PassThrough();
  const asked = [], held = [], holding = new Set();
  let sessions = 0, text = "";
  const tell = (m) => output.write(`${JSON.stringify(m)}\0`);
  // Like Chromium: what a session is attached to stands in an event before the answer. A target id says its type ("worker:2").
  const typeOf = (id) => /^(\w+):/.exec(id || "")?.[1] || "page";
  const answer = (m) => {
    const on = m.sessionId ? { sessionId: m.sessionId } : {};
    let result = { did: m.method };
    if (m.method === "Target.getTargetInfo") result = { targetInfo: { targetId: m.params.targetId, type: typeOf(m.params.targetId), url: options.urls?.[m.params.targetId] } };
    if (m.method === "Target.createTarget") { result = { targetId: `N${++sessions}` }; tell({ method: "Target.targetCreated", params: { targetInfo: { ...result, type: "page", url: m.params.url } } }); }
    if (m.method === "Page.getNavigationHistory") result = { entries: [{ id: 1, url: "chrome://settings/" }, { id: 2, url: "https://a.example/" }] };
    if (m.method === "Target.createBrowserContext") result = { browserContextId: `C${++sessions}` };
    if (/^Target\.attachTo/.test(m.method)) {
      result = { sessionId: `S${++sessions}` };
      const type = m.method === "Target.attachToTarget" ? typeOf(m.params.targetId) : "browser";
      const browserContextId = /@(\w+)$/.exec(m.params?.targetId || "")?.[1];
      tell({ method: "Target.attachedToTarget", ...on, params: { ...result, targetInfo: { targetId: m.params?.targetId, type, browserContextId, url: options.urls?.[m.params?.targetId] } } });
    }
    tell({ id: m.id, result, ...on });
  };
  input.on("data", (d) => {
    text += d;
    for (let i; (i = text.indexOf("\0")) >= 0;) {
      const m = JSON.parse(text.slice(0, i));
      text = text.slice(i + 1);
      asked.push(m);
      if (holding.has(m.method)) held.push(m); else answer(m);
    }
  });
  let inputEnded = false;
  input.on("end", () => { inputEnded = true; });
  const gate = new CdpGate({ input, output, ...options });
  return {
    gate, output, asked, tell, answer,
    methods: () => asked.map((m) => m.method),
    last: (method) => asked.filter((m) => m.method === method).at(-1),
    hold: (method) => holding.add(method),
    release: (method) => { holding.delete(method); for (const m of held.splice(0)) if (m.method === method) answer(m); else held.push(m); },
    inputEnded: () => inputEnded,
  };
}
class Socket extends EventEmitter {
  constructor() { super(); this.got = []; this.closed = null; this.bufferedAmount = 0; this.pings = 0; }
  ping() { this.pings += 1; if (!this.busy) setImmediate(() => this.emit("pong")); }
  send(t) { this.got.push(JSON.parse(t)); }
  close(code, reason) { this.closed ||= { code, reason }; }
  say(m) { this.emit("message", typeof m === "string" ? m : JSON.stringify(m)); }
}
const answers = (ws) => ws.got.filter((m) => m.method !== "Target.attachedToTarget");
async function client(b, options) {
  const ws = new Socket();
  const c = b.gate.accept(ws, options);
  await settle();
  return { ws, c, root: c.root };
}

test("(1) framing: chunks, several at once, a stray line, a message over the limit", async () => {
  const b = browser({ max: 1000 });
  const seen = [];
  b.gate.onEvent((m) => seen.push(m.method));
  b.output.write('{"method":"A.a"');
  b.output.write('}\0{"method":"B.b"}\0{"meth');
  b.output.write('od":"C.c"}\0[warn] something printed\0{"method":"D.d"}\0\0');
  await settle();
  assert.deepEqual(seen, ["A.a", "B.b", "C.c", "D.d"]);
  assert.equal(b.gate.stray, 1);
  b.hold("Page.big");
  const big = b.gate.send("Page.big");
  await settle();
  const text = `{"id":${b.last("Page.big").id},"result":{"data":"${"x".repeat(5000)}"}}\0`;
  b.output.write(text.slice(0, 1200)); b.output.write(text.slice(1200, 3000)); b.output.write(`${text.slice(3000)}{"method":"E.e"}\0`);
  await assert.rejects(big, /too large/);
  await settle();
  assert.equal(seen.at(-1), "E.e", "what follows the dropped message is read");
});

test("(2) every client has its own root; nobody hears or reaches the sessions of another", async () => {
  const b = browser();
  const own = [];
  b.gate.onEvent((m) => own.push(m));
  const one = await client(b), two = await client(b);
  assert.notEqual(one.root, two.root);
  // A root request goes out on the client's session with an id of the pipe, and comes back with its own.
  one.ws.say({ id: 1, method: "Target.getTargets", params: { a: 1 } });
  two.ws.say({ id: 1, method: "Browser.getVersion" });
  await settle();
  assert.equal(b.last("Target.getTargets").sessionId, one.root);
  assert.notEqual(b.last("Target.getTargets").id, b.last("Browser.getVersion").id);
  assert.deepEqual(one.ws.got, [{ id: 1, result: { did: "Target.getTargets" } }]);
  assert.deepEqual(two.ws.got, [{ id: 1, result: { did: "Browser.getVersion" } }]);
  // A page session of one, and a worker inside it.
  one.ws.say({ id: 2, method: "Target.attachToTarget", params: { targetId: "T", flatten: true } });
  await settle();
  const page = one.ws.got.at(-1).result.sessionId;
  b.tell({ method: "Target.attachedToTarget", sessionId: page, params: { sessionId: "worker" } });
  await settle();
  one.ws.got.length = two.ws.got.length = own.length = 0;
  b.tell({ method: "Page.x", sessionId: page });
  b.tell({ method: "Worker.x", sessionId: "worker" });
  b.tell({ method: "Target.targetCreated", sessionId: one.root, params: {} });
  b.tell({ method: "Page.y", sessionId: "nobody" });
  b.tell({ method: "Target.targetCreated", params: {} });
  await settle();
  assert.deepEqual(one.ws.got, [{ method: "Page.x", sessionId: page }, { method: "Worker.x", sessionId: "worker" }, { method: "Target.targetCreated", params: {} }],
    "its page, the worker in it, and its root without a session id");
  assert.deepEqual(two.ws.got, []);
  assert.deepEqual(own, [{ method: "Target.targetCreated", params: {} }], "B hears the root of the pipe, nothing of the clients");
  // Somebody else's session.
  const before = b.asked.length;
  for (const sessionId of [page, "worker", one.root, "nobody"]) two.ws.say({ id: 5, sessionId, method: "Runtime.evaluate" });
  await settle();
  assert.equal(b.asked.length, before, "nothing of it reaches the browser");
  assert.deepEqual(two.ws.got.map((m) => m.error?.code), [-32001, -32001, -32001, -32001]);
});

test("(3) what a client may send goes by what its session is on; Browser.close ends the client and not the browser", async () => {
  const b = browser();
  const { ws, root } = await client(b);
  let id = 0;
  const attach = async (targetId, sessionId = undefined) => { ws.say({ id: ++id, sessionId, method: "Target.attachToTarget", params: { targetId, flatten: true } }); await settle(); return ws.got.at(-1); };
  const page = (await attach("T")).result.sessionId, worker = (await attach("worker:1")).result.sessionId;
  // Not to the browser, not to a part of Chrome's window or a tab, not flat, and not from a page.
  const asked = b.methods().filter((m) => m === "Target.attachToTarget").length;
  for (const t of ["browser:1", "browser_ui:1", "tab:1", "other:1"]) assert.match((await attach(t)).error.message, /does not allow attaching to a target of the type/, t);
  assert.match((await attach("T", page)).error.message, /does not allow/);
  ws.say({ id: ++id, method: "Target.attachToTarget", params: { targetId: "T" } });
  await settle();
  assert.match(ws.got.at(-1).error.message, /only with flatten/);
  assert.equal(b.methods().filter((m) => m === "Target.attachToTarget").length, asked, "none of them reaches the browser");
  // A second session on the browser is allowed (Playwright opens one) and is no more than the first.
  ws.say({ id: ++id, method: "Target.attachToBrowserTarget" });
  await settle();
  const second = ws.got.at(-1).result.sessionId;
  // A session the browser opened inside a page; one whose target it did not name.
  b.tell({ method: "Target.attachedToTarget", sessionId: page, params: { sessionId: "frame", targetInfo: { type: "iframe" } } });
  b.tell({ method: "Target.attachedToTarget", sessionId: page, params: { sessionId: "unnamed" } });
  await settle();
  const before = b.asked.length;
  ws.got.length = 0;
  const everywhere = ["Target.sendMessageToTarget", "Target.exposeDevToolsProtocol", "Target.setRemoteLocations", "Target.openDevTools", "Target.autoAttachRelated",
    "Browser.crash", "Browser.somethingNew", "Extensions.loadUnpacked", "Tethering.bind", "SystemInfo.getInfo", "Storage.trackIndexedDBForOrigin", "NewDomain.x"];
  const refused = [];
  for (const sessionId of [undefined, second, "unnamed", page, worker, "frame"]) for (const method of everywhere) refused.push([method, sessionId]);
  for (const sessionId of [undefined, second, "unnamed"]) refused.push(["Page.navigate", sessionId], ["Runtime.evaluate", sessionId]);
  for (const sessionId of [page, worker, "frame"]) refused.push(["Target.createTarget", sessionId], ["Target.attachToBrowserTarget", sessionId], ["Browser.setDownloadBehavior", sessionId], ["Storage.getCookies", sessionId]);
  for (const [method, sessionId] of refused) ws.say({ id: 9, method, sessionId });
  ws.say("no json"); ws.say({ method: "Page.enable" });
  await settle();
  assert.equal(b.asked.length, before, "nothing of it reaches the browser");
  assert.deepEqual(ws.got.map((m) => m.error.code), [...refused.map(() => -32000), -32700, -32700]);
  // What passes, and as what.
  ws.say({ id: 10, method: "Page.navigate", params: { url: "https://example.org/" }, sessionId: page });
  ws.say({ id: 11, method: "Browser.setDownloadBehavior", params: { behavior: "deny" }, sessionId: second });
  ws.say({ id: 12, method: "Target.setAutoAttach", params: { autoAttach: true, flatten: true }, sessionId: worker });
  ws.say({ id: 13, method: "Target.createBrowserContext", params: { disposeOnDetach: false } });
  ws.say({ id: 14, method: "Security.setIgnoreCertificateErrors", params: { ignore: true }, sessionId: page });
  await settle();
  assert.equal(b.last("Page.navigate").sessionId, page);
  assert.equal(b.last("Browser.setDownloadBehavior").sessionId, second);
  assert.ok(b.last("Target.setAutoAttach").params.filter.length && b.last("Target.setAutoAttach").params.filter.every((f) => f.type && f.type !== "browser_ui"));
  assert.deepEqual(b.last("Target.createBrowserContext").params, { disposeOnDetach: true });
  assert.match(ws.got.find((m) => m.id === 14).error.message, /only in a new context/);
  const context = ws.got.find((m) => m.id === 13).result.browserContextId;
  const inside = (await attach(`page:1@${context}`)).result.sessionId;
  ws.say({ id: 15, method: "Security.setIgnoreCertificateErrors", params: { ignore: true }, sessionId: inside });
  await settle();
  assert.equal(b.last("Security.setIgnoreCertificateErrors").sessionId, inside, "in the context it made itself");
  ws.say({ id: 16, method: "Browser.close" });
  await settle();
  assert.deepEqual(ws.got.at(-1), { id: 16, result: {} });
  assert.equal(ws.closed.code, 1000);
  assert.ok(!b.methods().includes("Browser.close"));
  assert.equal(b.last("Target.detachFromTarget").params.sessionId, root);
  assert.equal(b.gate.ended, false);
});

test("(4) a client that goes, or does not read, takes its session along; late answers go nowhere", async () => {
  const b = browser({ behindMax: 100 });
  const left = [];
  const { ws, root } = await client(b, { onLeft: (cut) => left.push(cut) });
  b.hold("Storage.getCookies");
  ws.say({ id: 1, method: "Storage.getCookies" });
  await settle();
  ws.emit("close");
  await settle();
  assert.deepEqual(left, [false]);
  assert.equal(b.last("Target.detachFromTarget").params.sessionId, root);
  b.release("Storage.getCookies");
  await settle();
  assert.deepEqual(ws.got, []);
  assert.equal(b.gate.clients.size, 0);
  const slow = await client(b);
  slow.ws.bufferedAmount = 101;
  slow.ws.say({ id: 1, method: "Target.getTargets" });
  await settle();
  assert.equal(slow.ws.closed.code, 1013);
  assert.equal(b.last("Target.detachFromTarget").params.sessionId, slow.root);
  // The browser ends the root of a client by itself: the client is closed.
  const third = await client(b);
  b.tell({ method: "Target.detachedFromTarget", params: { sessionId: third.root } });
  await settle();
  assert.equal(third.ws.closed.code, 1001);
});

for (const [how, stop] of [["the stream ends", (b) => b.output.end()], ["only the process ends", (b) => b.gate.end("the browser ended")]]) {
  test(`(5) the end of the browser: ${how}`, async () => {
    const b = browser();
    const { ws } = await client(b);
    let told = 0;
    b.gate.onClose(() => { told += 1; });
    b.hold("Page.slow");
    const open = b.gate.send("Page.slow");
    await settle();
    stop(b);
    await assert.rejects(open, /closed/);
    await assert.rejects(b.gate.send("Browser.getVersion"), /closed/);
    await settle();
    assert.equal(ws.closed.code, 1011);
    assert.equal(b.inputEnded(), true, "the way in is ended: a Chromium that still lives ends with it");
    assert.equal(told, 1);
  });
}

test("(6) the cut: dialogs first, then everybody out, done only with Chromium's answers", async () => {
  const b = browser();
  const { sessionId: own } = await b.gate.send("Target.attachToTarget", { targetId: "T" });
  const cut = [];
  const one = await client(b, { onLeft: (c) => cut.push(c) });
  one.ws.say({ id: 1, method: "Target.attachToTarget", params: { targetId: "T", flatten: true } });
  await settle();
  const page = one.ws.got.at(-1).result.sessionId;
  b.tell({ method: "Page.javascriptDialogOpening", sessionId: page, params: {} });
  b.tell({ method: "Page.javascriptDialogOpening", sessionId: own, params: {} });
  await settle();
  // In flight at the moment of the cut: a session of B, and a client.
  b.hold("Target.attachToTarget"); b.hold("Target.attachToBrowserTarget"); b.hold("Target.detachFromTarget");
  const late = b.gate.send("Target.attachToTarget", { targetId: "U" });
  const connecting = await client(b, { onLeft: (c) => cut.push(c) });
  const from = b.asked.length;
  let done = false;
  const locking = b.gate.lock("signing in").then((line) => { done = true; return line; });
  await settle();
  b.release("Target.attachToTarget"); b.release("Target.attachToBrowserTarget");
  const { sessionId: lateSession } = await late;
  await settle();
  assert.equal(done, false, "sent is not confirmed");
  b.release("Target.detachFromTarget");
  await locking;
  const after = b.asked.slice(from);
  for (const id of [page, own]) {
    const dismissed = after.findIndex((m) => m.method === "Page.handleJavaScriptDialog" && m.sessionId === id && m.params.accept === false);
    const detached = after.findIndex((m) => m.method === "Target.detachFromTarget" && [id, id === page ? one.root : id].includes(m.params.sessionId));
    assert.ok(dismissed >= 0 && dismissed < detached, `the dialog of ${id} is dismissed before its session goes`);
  }
  const detached = after.filter((m) => m.method === "Target.detachFromTarget").map((m) => m.params.sessionId);
  for (const id of [one.root, own, lateSession, connecting.c.root]) assert.ok(detached.includes(id), `${id} is detached`);
  assert.deepEqual([one.ws.closed, connecting.ws.closed], [{ code: 1012, reason: "signing in" }, { code: 1012, reason: "signing in" }]);
  assert.deepEqual(cut, [true, true]);
});

test("(6b) without any client: the sessions of B alone, also one that was just being attached", async () => {
  const b = browser();
  b.hold("Target.attachToTarget"); b.hold("Target.getTargets"); b.hold("Target.detachFromTarget");
  const late = b.gate.send("Target.attachToTarget", { targetId: "T" });
  let done = false;
  const locking = b.gate.lock("x").then(() => { done = true; });
  await settle();
  assert.equal(done, false, "it waits for the answer to the attaching");
  b.release("Target.attachToTarget"); b.release("Target.getTargets");
  const { sessionId } = await late;
  await settle();
  assert.equal(b.last("Target.detachFromTarget")?.params.sessionId, sessionId);
  assert.equal(done, false, "sent is not confirmed");
  b.release("Target.detachFromTarget");
  await locking;
});

test("(7) while it is locked only the line of the lock speaks; a new client waits", async () => {
  const b = browser();
  const heard = [];
  b.gate.onEvent((m) => heard.push(m.method));
  const line = await b.gate.lock("x");
  await assert.rejects(b.gate.lock("again"), { code: LOCKED });
  await assert.rejects(b.gate.send("Target.getTargets"), { code: LOCKED });
  const { ws } = await client(b), from = b.methods().length;
  ws.say({ id: 1, method: "Target.getTargets" });
  await settle();
  assert.deepEqual([b.methods().slice(from), ws.got, ws.closed], [[], [], null], "the client neither reaches the browser nor is refused");
  const mine = [];
  line.onEvent((m) => mine.push(m.method));
  const { sessionId } = await line.send("Target.attachToTarget", { targetId: "T" });
  mine.length = heard.length = 0;
  b.tell({ method: "Page.secret", sessionId });
  b.tell({ method: "Target.targetCreated", params: {} });
  await settle();
  assert.deepEqual(mine, ["Page.secret", "Target.targetCreated"]);
  assert.deepEqual(heard, ["Target.targetCreated"], "B's ordinary line hears nothing from the page of the lock");
  assert.equal(await b.gate.clearTabs(new Map()), true);
  await assert.rejects(line.send("Runtime.evaluate", {}, sessionId), { code: LOCKED }, "what has been cleared the holder does not touch again");
  b.hold("Target.detachFromTarget");
  const opening = b.gate.unlock();
  await settle();
  assert.equal(b.last("Target.detachFromTarget").params.sessionId, sessionId);
  await assert.rejects(line.send("Runtime.evaluate", {}, sessionId), { code: LOCKED });
  assert.equal(ws.got.length, 0, "nobody is let in before the session of the lock is gone");
  b.release("Target.detachFromTarget");
  await opening;
  await settle();
  assert.deepEqual(ws.got, [{ id: 1, result: { did: "Target.getTargets" } }], "what it sent meanwhile is answered now");
  await b.gate.send("Target.getTargets");
  await b.gate.lock("y");
  await b.gate.send("Browser.close");
});

test("(8) a session that ends takes its open requests along", async () => {
  const b = browser();
  const { sessionId } = await b.gate.send("Target.attachToTarget", { targetId: "T" });
  b.hold("Page.captureScreenshot");
  const shot = b.gate.send("Page.captureScreenshot", {}, sessionId);
  await settle();
  b.tell({ method: "Target.detachedFromTarget", params: { sessionId } });
  await assert.rejects(shot, /session closed/);
  assert.equal(b.gate.pending.size, 0);
});

test("(9) the pages of the lock's holder come from their server, not from a service worker or a cache", async () => {
  const b = browser();
  const { ws } = await client(b);
  ws.say({ id: 1, method: "Target.attachToTarget", params: { targetId: "T", flatten: true } });
  await b.gate.send("Target.attachToTarget", { targetId: "T" });
  await settle();
  const WANTED = ["Page.stopLoading", "Emulation.setDeviceMetricsOverride", "Emulation.clearDeviceMetricsOverride", "Page.enable", "Network.enable", "Network.setBypassServiceWorker", "Network.setCacheDisabled"];
  assert.ok(!b.methods().some((m) => WANTED.includes(m)), "neither a client's nor B's ordinary ones");
  const line = await b.gate.lock("x");
  b.hold("Network.setBypassServiceWorker");
  let sessionId = "";
  const attaching = line.send("Target.attachToTarget", { targetId: "T" }).then((r) => { sessionId = r.sessionId; });
  await settle();
  assert.equal(sessionId, "", "the holder has it only when that is confirmed");
  b.release("Network.setBypassServiceWorker");
  await attaching;
  const on = (id) => b.asked.filter((m) => m.sessionId === id).map((m) => m.method);
  assert.deepEqual(on(sessionId), WANTED);
  assert.deepEqual([b.last("Network.setBypassServiceWorker").params, b.last("Network.setCacheDisabled").params], [{ bypass: true }, { cacheDisabled: true }]);
  b.tell({ method: "Target.attachedToTarget", sessionId, params: { sessionId: "frame", targetInfo: { type: "iframe" } } });
  b.tell({ method: "Target.attachedToTarget", sessionId, params: { sessionId: "worker", targetInfo: { type: "worker" } } });
  await settle();
  assert.deepEqual([on("frame"), on("worker")], [WANTED.slice(3), []], "a frame of another site too; a worker has no pages");
  // "Leave this page?" is answered here, everything else by the holder.
  const answered = () => b.asked.filter((m) => m.method === "Page.handleJavaScriptDialog").map((m) => [m.sessionId, m.params.accept]);
  for (const type of ["alert", "confirm", "prompt", "beforeunload"]) b.tell({ method: "Page.javascriptDialogOpening", sessionId, params: { type } });
  await settle();
  assert.deepEqual(answered(), [[sessionId, true]]);
  await b.gate.unlock();
  const { sessionId: ordinary } = await b.gate.send("Target.attachToTarget", { targetId: "T" });
  const before = answered().length;
  b.tell({ method: "Page.javascriptDialogOpening", sessionId: ordinary, params: { type: "beforeunload" } });
  await settle();
  assert.equal(answered().length, before, "nobody else's");
});

// What Chromium says on B's line about a target, and on a client's root about one it attached to by itself.
const at = (b, targetId, url, method = "targetInfoChanged") => b.tell({ method: `Target.${method}`, params: { targetInfo: { targetId, type: "page", url } } });
const auto = (b, root, targetId, sessionId, url = "https://a.example/") => b.tell({ method: "Target.attachedToTarget", sessionId: root, params: { sessionId, targetInfo: { targetId, type: "page", url } } });
// A client attaches to everything: Chromium names the tabs before it answers. `tabs`: [target id, session id, address].
async function attachAll(b, { ws, root }, tabs) {
  b.hold("Target.setAutoAttach");
  ws.say({ id: 1, method: "Target.setAutoAttach", params: { autoAttach: true, flatten: true } });
  for (const t of tabs) auto(b, root, ...t);
  b.release("Target.setAutoAttach");
}

test("(10) no session on a page of Chrome's own, whoever opens it", async () => {
  const b = browser({ urls: { S: "chrome://settings/" } });
  const all = await client(b), one = await client(b);
  await attachAll(b, all, [["T", "A1"]]);
  one.ws.say({ id: 1, method: "Target.attachToTarget", params: { targetId: "T", flatten: true } });
  await settle();
  const single = one.ws.got.at(-1).result.sessionId;
  b.tell({ method: "Target.attachedToTarget", sessionId: "A1", params: { sessionId: "A1-frame", targetInfo: { targetId: "F", type: "iframe", url: "" } } });
  b.tell({ method: "Page.javascriptDialogOpening", sessionId: "A1", params: {} });
  await settle();
  all.ws.got.length = one.ws.got.length = 0;
  const from = b.asked.length;
  // A person opens the settings in the tab.
  at(b, "T", "chrome://settings/");
  b.tell({ method: "Runtime.consoleAPICalled", sessionId: "A1", params: { of: "settings" } });
  b.hold("Runtime.evaluate");
  await settle();
  all.ws.say({ id: 2, method: "Runtime.evaluate", sessionId: "A1", params: { expression: "1" } });
  one.ws.say({ id: 2, method: "Runtime.evaluate", sessionId: single, params: { expression: "1" } });
  await settle();
  const after = b.asked.slice(from);
  assert.deepEqual(after.filter((m) => m.method === "Runtime.evaluate"), [], "nothing reaches it");
  assert.deepEqual(after.filter((m) => m.method === "Target.detachFromTarget").map((m) => [m.params.sessionId, m.sessionId]).sort(), [["A1", all.root], [single, one.root]].sort(), "ended where they were attached");
  assert.ok(after.some((m) => m.method === "Page.handleJavaScriptDialog" && m.sessionId === "A1"), "its dialog is dismissed");
  assert.ok(after.findIndex((m) => m.method === "Page.handleJavaScriptDialog" && m.sessionId === "A1") < after.findIndex((m) => m.params?.sessionId === "A1"), "its dialog first");
  for (const { ws } of [all, one]) assert.match(ws.got.find((m) => m.id === 2).error.message, /a page of Chrome's own/);
  assert.ok(!all.ws.got.some((m) => m.method === "Runtime.consoleAPICalled"), "nothing comes from it");
  b.tell({ method: "Target.detachedFromTarget", sessionId: all.root, params: { sessionId: "A1", targetId: "T" } });
  b.tell({ method: "Target.detachedFromTarget", sessionId: one.root, params: { sessionId: single, targetId: "T" } });
  await settle();
  for (const { ws } of [all, one]) assert.equal(ws.got.filter((m) => m.method === "Target.detachedFromTarget").length, 1, "the client hears that the tab is gone for it");
  assert.ok(!b.gate.owners.has("A1-frame"), "what was attached inside goes along");
  // A tab that begins as one, and what attaching says.
  auto(b, all.root, "N", "A2", "chrome://newtab/");
  await settle();
  assert.equal(b.last("Target.detachFromTarget").params.sessionId, "A2");
  b.tell({ method: "Target.detachedFromTarget", sessionId: all.root, params: { sessionId: "A2", targetId: "N" } });
  one.ws.say({ id: 3, method: "Target.attachToTarget", params: { targetId: "S", flatten: true } });
  await settle();
  assert.match(one.ws.got.find((m) => m.id === 3).error.message, /a page of Chrome's own/);
  assert.ok(!b.asked.some((m) => m.method === "Target.attachToTarget" && m.params.targetId === "S"), "and that is not even tried");
  assert.ok(!JSON.stringify(all.ws.got).includes("A2"), "it never heard of that one, neither that it came nor that it went");
  // A website again.
  const before = b.asked.length;
  for (const id of ["T", "N"]) at(b, id, "https://a.example/");
  at(b, "T", "https://a.example/next");
  await settle();
  assert.deepEqual(b.asked.slice(before).filter((m) => m.method === "Target.attachToTarget").map((m) => [m.params.targetId, m.sessionId]), [["T", all.root], ["N", all.root]], "once each, and only for the one that attaches to everything");
  const again = all.ws.got.filter((m) => m.method === "Target.attachedToTarget").map((m) => m.params.sessionId);
  assert.equal(again.length, 2);
  assert.ok(!all.ws.got.some((m) => m.id === undefined && !m.method), "the answer to a question it has not asked stays here");
  b.release("Runtime.evaluate");
  all.ws.say({ id: 5, method: "Runtime.evaluate", sessionId: again[0], params: { expression: "1" } });
  // The history.
  for (const entryId of [1, 2, 3, "2"]) all.ws.say({ id: 10 + Number(entryId) * (typeof entryId === "string" ? 10 : 1), method: "Page.navigateToHistoryEntry", sessionId: again[0], params: { entryId } });
  await settle();
  assert.ok(all.ws.got.find((m) => m.id === 5).result);
  assert.deepEqual(b.asked.filter((m) => m.method === "Page.navigateToHistoryEntry").map((m) => m.params.entryId), [2]);
  assert.match(all.ws.got.find((m) => m.id === 11).error.message, /a page of Chrome's own/);
});

test("(11) the first tab gets ready before the others are heard", async () => {
  const b = browser();
  const { ws, c, root } = await client(b);
  ws.busy = true; // a client that has not come to the ping yet
  await attachAll(b, { ws, root }, [["T1", "A"], ["T2", "B"]]);
  await settle();
  ws.say({ id: 2, sessionId: "B", method: "Page.enable" });
  ws.say({ id: 3, sessionId: "A", method: "Page.enable" });
  ws.say({ id: 4, sessionId: "A", method: "Runtime.enable" });
  const heard = () => ws.got.filter((m) => m.sessionId).map((m) => `${m.sessionId}${m.id ?? m.method}`);
  await settle();
  assert.deepEqual(ws.got.filter((m) => m.method === "Target.attachedToTarget").map((m) => m.params.sessionId), ["A", "B"], "it hears of all tabs at once");
  assert.deepEqual(heard(), ["A3", "A4"], "of the other one nothing more");
  ws.emit("pong");
  await settle();
  // After the first pong it asks more, as one that handled the last answer only then.
  ws.say({ id: 5, sessionId: "A", method: "Page.getFrameTree" });
  b.tell({ method: "Page.frameNavigated", sessionId: "B", params: {} });
  await settle();
  for (let i = 0; i < 2; i++) { assert.deepEqual(heard(), ["A3", "A4", "A5"], `pong ${i}`); ws.emit("pong"); await settle(); }
  assert.deepEqual(heard(), ["A3", "A4", "A5"], "a message in between begins it anew, and then one pong is not enough");
  auto(b, root, "T3", "C");
  b.tell({ method: "Page.frameNavigated", sessionId: "C", params: {} });
  await settle();
  assert.deepEqual(heard(), ["A3", "A4", "A5"], "nor is one heard that comes meanwhile");
  ws.emit("pong"); await settle();
  assert.deepEqual(heard().slice(3), ["B2", "BPage.frameNavigated", "CPage.frameNavigated"], "in their order");
  assert.equal(c.first, null);
  auto(b, root, "T4", "G");
  b.tell({ method: "Page.frameNavigated", sessionId: "G", params: {} });
  await settle();
  assert.equal(heard().at(-1), "GPage.frameNavigated", "afterwards nobody waits");
  ws.busy = false;
  const only = await client(b);
  await attachAll(b, only, [["T1", "D"]]);
  await settle();
  assert.equal(only.c.first, null);
  // A first tab that never answers, and a client that goes.
  const stuck = await client(b), left = await client(b);
  const clock = mock.timers; clock.enable({ apis: ["setTimeout"] });
  try {
    // Its answer comes later than the pongs: that alone lets the others through, without any time passing.
    const slow = await client(b);
    await attachAll(b, slow, [["T1", "S1"], ["T2", "S2"]]);
    b.hold("Page.enable");
    slow.ws.say({ id: 2, sessionId: "S1", method: "Page.enable" });
    slow.ws.say({ id: 3, sessionId: "S2", method: "Runtime.enable" });
    await settle();
    assert.ok(!slow.ws.got.some((m) => m.id === 3) && slow.c.first, "the instrument: it waits for the answer");
    b.release("Page.enable");
    await settle();
    assert.deepEqual([slow.ws.got.filter((m) => m.id > 1).map((m) => m.id), slow.c.first], [[2, 3], null]);
    for (const [x, i] of [[stuck, 1], [left, 2]]) {
      b.hold("Page.enable");
      x.ws.busy = true;
      await attachAll(b, x, [["T1", `E${i}`], ["T2", `F${i}`]]);
      await settle();
      x.ws.say({ id: 2, sessionId: `E${i}`, method: "Page.enable" });
      x.ws.say({ id: 3, sessionId: `F${i}`, method: "Runtime.enable" });
      x.ws.busy = false;
      x.ws.emit("pong");
      await settle();
      assert.ok(!x.ws.got.some((m) => m.id === 3));
    }
    left.ws.emit("close");
    await settle();
    assert.equal(left.c.first, null, "its waiting is over");
    clock.tick(FIRST_MAX_MS);
    await settle();
    assert.ok(stuck.ws.got.some((m) => m.id === 3), "the others are let through all the same");
  } finally { clock.reset(); }
});

test("(12) after a cut a client goes on in the tab it worked in", async () => {
  const b = browser();
  const run = { its: "ticket" };
  for (const t of ["T1", "T2", "T3"]) at(b, t, "https://a.example/", "targetCreated");
  const cut = async () => { await b.gate.lock("x"); await b.gate.unlock(); };
  const firstOf = async (tag, named = ["T1", "T2", "T3"]) => {
    const x = await client(b, { tag });
    const { targetId } = x.c.first;
    await attachAll(b, x, named.map((t) => [t, `${x.root}-${t}`]));
    await settle();
    const heard = x.ws.got.filter((m) => m.method === "Target.attachedToTarget" && !m.sessionId).map((m) => m.params.targetInfo.targetId);
    const answer = x.ws.got.findIndex((m) => m.id === 1), last = x.ws.got.findLastIndex((m) => m.method === "Target.attachedToTarget");
    if (named.includes(targetId)) assert.deepEqual([heard[0], heard.toSorted(), answer > last], [targetId, named.toSorted(), true], "it hears of its own first, of all before the answer");
    return { ...x, targetId, say: (id, t, method, params = {}) => x.ws.say({ id, sessionId: `${x.root}-${t}`, method, params }) };
  };
  let x = await firstOf(run);
  assert.equal(x.targetId, null, "the first time it is the one Chromium names first");
  await cut();
  x = await firstOf(run, ["T2", "T1", "T3"]);
  assert.equal(x.targetId, "T1", "and it stays that one, also if the client did nothing in it");
  for (const [i, [t, method, params]] of [["T3", "Page.navigate", { url: "https://a.example/" }], ["T2", "Input.insertText", { text: "x" }], ["T1", "Runtime.evaluate", { expression: "document.title" }]].entries()) x.say(10 + i, t, method, params);
  await settle();
  const other = await firstOf({ another: "run" });
  await cut();
  assert.equal((await firstOf({ another: "third" })).targetId, null, "another client has no tab here");
  x = await firstOf(run);
  assert.equal(x.targetId, "T2", "to look into a tab is not to work in it");
  b.tell({ method: "Target.targetDestroyed", params: { targetId: "T2" } });
  at(b, "T3", "chrome://settings/");
  await settle();
  await cut();
  x = await firstOf(run, ["T1", "T3"]);
  assert.equal(x.targetId, "T1", "gone or showing the settings: the one before");
  x.ws.say({ id: 20, method: "Target.createTarget", params: { url: "https://a.example/" } });
  await settle();
  const { targetId: made } = x.ws.got.find((m) => m.id === 20).result;
  at(b, made, "https://a.example/", "targetCreated");
  await settle();
  await cut();
  x = await firstOf(run);
  assert.equal(x.targetId, made, "the one it opened last");
  for (const targetId of ["T1", "T3", made]) b.tell({ method: "Target.targetDestroyed", params: { targetId } });
  await settle();
  await cut();
  const tabs = b.methods().filter((m) => m === "Target.createTarget").length;
  x = await firstOf(run, ["P"]);
  assert.deepEqual([b.methods().filter((m) => m === "Target.createTarget").length - tabs, b.last("Target.createTarget").params], [1, { url: "about:blank", background: true }], "none left: a new one, behind the person's");
  assert.notEqual(x.targetId, "P");
  // Chromium names the new one a little later than the person's.
  const mine = x.targetId;
  await cut();
  x = await firstOf(run, ["P"]);
  assert.equal(x.targetId, mine);
  x.say(30, "P", "Page.enable");
  await settle();
  assert.deepEqual(x.ws.got.filter((m) => m.id !== undefined || m.method), [], "it is waited for");
  auto(b, x.root, x.targetId, "NEW", "about:blank");
  await settle();
  assert.deepEqual(x.ws.got.filter((m) => m.method === "Target.attachedToTarget").map((m) => m.params.targetInfo.targetId), [mine, "P"]);
  assert.ok(x.ws.got.findIndex((m) => m.id === 1) < x.ws.got.findIndex((m) => m.id === 30));
  await cut();
  // One that never comes holds nobody up for ever.
  const clock = mock.timers; clock.enable({ apis: ["setTimeout"] });
  try {
    x = await firstOf(run, ["P"]);
    assert.deepEqual(x.ws.got.filter((m) => m.method === "Target.attachedToTarget"), []);
    clock.tick(FIRST_MAX_MS);
    await settle();
    assert.deepEqual(x.ws.got.filter((m) => m.method === "Target.attachedToTarget").map((m) => m.params.targetInfo.targetId), ["P"]);
    assert.ok(x.ws.got.some((m) => m.id === 1));
  } finally { clock.reset(); }
  await cut();
  await b.gate.dropWhere((tag) => tag === run, 1000, "over");
  assert.equal((await firstOf(run)).targetId, null, "its run has ended");
  // Where the tabs are not all its own, the one it was given is not.
  const shared = { shared: true }, opened = () => b.methods().filter((m) => m === "Target.createTarget").length;
  at(b, "T9", "https://a.example/", "targetCreated");
  const guest = await client(b, { tag: shared, shared: true });
  await attachAll(b, guest, [["T9", "guest-T9"]]);
  await settle();
  assert.equal(guest.c.first, null);
  await cut();
  let count = opened();
  const again = await client(b, { tag: shared, shared: true });
  assert.deepEqual([opened() - count, again.c.first.targetId === null], [1, false], "a new one");
  // And in a browser it has never been in, when it begins anew.
  count = opened();
  const anew = await client(b, { tag: {}, shared: true, anew: true });
  assert.deepEqual([opened() - count, anew.c.first.targetId === null], [1, false]);
  assert.equal((await client(b, { tag: {}, shared: true })).c.first.targetId, null, "the first time it is the one Chromium names first");
  assert.ok(other);
});
