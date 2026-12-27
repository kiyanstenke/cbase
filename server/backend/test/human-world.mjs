// What the tests of a person at the browser share (human-*.test.js, login-offer.test.js): the real server with one browser per chat, the websites of signin-site.mjs, a viewer, and somebody who
// clicks and types. A press goes both ways a real one takes: to the server, as the viewer's client sends it, and into the page, as the display would hand it on (there is none here).
//
// They wait for states and events, never for a duration.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

process.env.CBASE_LOGIN_NEAR_MS = "60000"; // on a machine under load a second is over before the page has said that it was clicked
import { attachDisplay, closeUserBrowser, ensureUserBrowser, getBrowser, holdForAgent } from "../electron/server/browsers.js";
import { chatBrowserTarget } from "../electron/server/devtools/user-browser.js";
import * as store from "../electron/server/store.js";
import { FIELD_KINDS, LOGIN_STATES, OFFER_KINDS, STATUSES, VIEWER_EVENTS } from "../electron/server/vault/wire.js";
import { gatewayAt } from "./login-harness.mjs";
import { noDownloads } from "./no-downloads.mjs";
import { makeChat, makeProject, makeWorkspace, ok, withServer } from "./server-harness.mjs";
import { marker, waitFor } from "./signin-bench.mjs";
import { startSite } from "./signin-site.mjs";

export { marker, waitFor };
export const site = await startSite({ folder: fs.mkdtempSync(path.join(os.tmpdir(), "cbase-person-")) });
site.right = marker();
export const skip = site.there ? false : "Chromium missing";

// One server for the whole file; every test has a chat, and so a browser, of its own.
let up = null, letGo = null, over = null;
const server = () => (up ||= new Promise((ready, no) => {
  over = withServer(async (w) => {
    const ws = await makeWorkspace(w.base, "P", w.wsPath);
    ready({ ...w, ws });
    await new Promise((r) => { letGo = r; });
  });
  over.catch(no);
}));
test.after(async () => { letGo?.(); await over; site.close(); });
const open = new Map(); // scope → what a viewer of its browser has heard
test.afterEach(async () => {
  for (const { event, data } of [...open.values()].flat()) {
    // What a client is told is what the sheet says (wire.js VIEWER_EVENTS), no more and no less.
    if (VIEWER_EVENTS[event] && data.id !== null) assert.deepEqual(Object.keys(data), [...VIEWER_EVENTS[event]], event);
    if (event === "field" && data.id) assert.ok(FIELD_KINDS.includes(data.kind) && Object.keys(data.rect).join() === "x,y,w,h", JSON.stringify(data));
    if (event === "login") assert.ok(LOGIN_STATES.includes(data.state) && (data.status === null || STATUSES.includes(data.status)), JSON.stringify(data));
    if (event === "offer" && data.id) assert.ok(OFFER_KINDS.includes(data.kind), JSON.stringify(data));
  }
  await Promise.all([...open.keys()].map((scope) => closeUserBrowser(scope)));
  open.clear();
});

/** A person at the browser of a new chat. `project`: the chat belongs to one. */
export async function person({ project = false } = {}) {
  const { base, ws, projPath } = await server();
  const proj = project ? await makeProject(base, ws.id, projPath) : null;
  const chat = await makeChat(base, ws.id);
  if (proj) await ok(`${base}/api/chats/${chat.id}`, { method: "PATCH", body: JSON.stringify({ projectId: proj.id }) });
  const target = chatBrowserTarget(store.getChat(chat.id));
  const s = await noDownloads(getBrowser((await ensureUserBrowser(target)).id));
  const events = [];
  open.set(target.scopeKey, events);
  const p = {
    base, ws, chat, project: proj, s, events, gate: gatewayAt(base), viewer: null,
    async watch() {
      p.viewer = await attachDisplay(s.id, { send: (t) => events.push(JSON.parse(t)), sendBinary() {}, buffered: () => 0, close() {} }, { w: 1280, h: 800 });
      return p.viewer;
    },
    said: (event) => events.filter((e) => e.event === event).map((e) => e.data),
    last: (event) => p.said(event).at(-1),
    /** A tab at `url`, complete. */
    async tab(url) {
      const { targetId } = await s.cdp.send("Target.createTarget", { url: "about:blank" });
      const t = { targetId, sessionId: "" };
      await waitFor(() => !p.side().ear || p.side().ear.hears(targetId), "somebody listens in the new tab");
      await p.go(t, url);
      return t;
    },
    /** A command in a tab. A lock takes the session away, then there is a new one. */
    async send(t, method, params = {}) {
      for (;;) {
        try {
          t.sessionId ||= (await s.cdp.send("Target.attachToTarget", { targetId: t.targetId, flatten: true })).sessionId;
          return await s.cdp.send(method, params, t.sessionId);
        } catch (e) { if (e.code !== -32001) throw e; t.sessionId = ""; }
      }
    },
    async go(t, url) {
      await p.send(t, "Page.navigate", { url });
      await waitFor(async () => (await p.run(t, "document.readyState + ' ' + location.href").catch(() => "")).startsWith(`complete ${url}`), `${url} is loaded`);
    },
    run: async (t, expression) => (await p.send(t, "Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })).result.value,
    value: (t, selector) => p.run(t, `document.querySelector(${JSON.stringify(selector)})?.value`),
    async press(t, selector) {
      await waitFor(() => !p.side().free || p.side().ear?.hears(t.targetId), "somebody listens in the tab");
      const [x, y, above] = await p.run(t, `(() => { const b = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2, outerHeight - innerHeight]; })()`);
      p.viewer.input({ t: "down", x, y: y + above, b: 0 });
      for (const type of ["mousePressed", "mouseReleased"]) await p.send(t, "Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
    },
    /** Steps into a field until something is offered there. → what the viewer heard */
    async into(t, selector) {
      for (let i = 0; ; i++) {
        const from = p.said("field").length;
        await p.press(t, selector);
        const field = await soon(() => { const f = p.said("field").at(-1); return f?.id && (p.said("field").length > from || i > 0) ? f : null; });
        if (field) return field;
        if (i > 20) throw new Error(`nothing was offered at ${selector}`);
      }
    },
    /** Steps into a field where nothing is offered: until the server has looked at it. */
    async nothingAt(t, selector) {
      const side = p.side(), from = side.looks;
      await p.press(t, selector);
      await waitFor(() => side.looks > from && !side.looking, "the field was looked at");
      return p.last("field")?.id ?? null;
    },
    async type(t, text) { p.viewer.input({ t: "text", text }); await p.send(t, "Input.insertText", { text }); },
    async fillIn(t, values) { for (const [selector, text] of Object.entries(values)) { await p.press(t, selector); await p.type(t, text); } },
    async enter(t) {
      p.viewer.input({ t: "key", key: "Enter" });
      for (const type of ["keyDown", "keyUp"]) await p.send(t, "Input.dispatchKeyEvent", { type, key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, ...(type === "keyDown" ? { text: "\r" } : {}) });
    },
    ask: async (method, where, body) => { const r = await fetch(`${base}/api/browsers/${s.id}${where}`, { method, headers: { "content-type": "application/json", connection: "close" }, body: body === undefined ? undefined : JSON.stringify(body) }); return { status: r.status, json: await r.json() }; },
    /** The person takes what is offered at a field. → the id of the request */
    async take(field) { const r = await p.ask("POST", "/login", { field: field.id }); if (r.status !== 200) throw new Error(`refused: ${JSON.stringify(r)}`); return r.json.requestId; },
    over: (id) => waitFor(() => p.said("login").find((l) => l.requestId === id && l.state === "over"), "the sign-in is over"),
    state: (id, state) => waitFor(() => p.said("login").find((l) => l.requestId === id && l.state === state), `the sign-in is at ${state}`),
    agent: () => holdForAgent(target.scopeKey, chat.id),
    history: async (t) => (await p.send(t, "Page.getNavigationHistory")).entries.map((e) => e.url),
    address: async (t) => (await s.cdp.send("Target.getTargets")).targetInfos.find((x) => x.targetId === t.targetId)?.url,
    side: () => sideForTests(s),
  };
  await p.watch();
  return p;
}
const { sideForTests } = await import("../electron/server/vault/human.js");
async function soon(check) { for (let i = 0; i < 160; i++) { const v = check(); if (v) return v; await new Promise((r) => { setTimeout(r, 25); }); } return null; }
/** The posts a website got since `from`. */
export const posts = (from = 0) => site.seen.slice(from).filter((x) => x.method === "POST").map((x) => x.path);
export const gets = (where, from = 0) => site.seen.slice(from).filter((x) => x.method === "GET" && x.path === where).length;
export const newKey = () => { const k = crypto.createECDH("prime256v1"); k.generateKeys(); return k; };
