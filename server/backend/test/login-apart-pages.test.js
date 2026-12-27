// A project with a sign-in of its own keeps everything its browsers change to itself (electron/server/logins/apart.js), with a real Chromium and the ways of single sign-on: wherever a sign-in leads, however it gets there, and
// whoever goes there later. Nobody works out where that is. The whole class with played browsers: login-apart.test.js.
//   (1) signed in at login.example.com, by the vault or by hand, and then led on over a second website to a third: by redirects, after a page of its own, by a link in the same tab or a new one, by a script, by a window, by a form
//       that posts, over a code, over a second password, and by going to the third one by its own address. Every website sets cookies and Local Storage, and one of them is one the workspace is signed in at. Nothing of the
//       workspace changes, not a row and not a byte, neither while it runs, nor later, nor when the browser has ended; another project's browser starts with what the workspace had, and the project's next one with all of its own
//   (2) the same websites in a project without a sign-in of its own: the workspace has all of it. So the comparison sees what it is to see
//
// Sabotages, each seen red: only the project's own websites kept there and the rest given to the workspace; its Local Storage kept on the line of the workspace from the start to the end (takeOver and giveBack without the project, leaveLine and moveLine left out: one alone changes nothing) ⇒ (1).
//
// Run:  node --test --test-reporter=tap server/backend/test/login-apart-pages.test.js
import assert from "node:assert/strict";
import test from "node:test";
import { browserLocked, closeUserBrowser, ensureUserBrowser, getBrowser } from "../electron/server/browsers.js";
import { chatBrowserTarget } from "../electron/server/devtools/user-browser.js";
import { HOLD_MS, readAllLogins, takeOwned } from "../electron/server/logins/session.js";
import * as stock from "../electron/server/logins/stock.js";
import * as store from "../electron/server/store.js";
import { person, site, skip, waitFor } from "./human-world.mjs";
import { others } from "./login-others.mjs";
import { noDownloads } from "./no-downloads.mjs";
import { APP, CODE, LOGIN } from "./signin-site.mjs";

process.env.CBASE_LOGIN_GONE_MS = "120000";
const ENTRY = "00000000-0000-4000-8000-000000000001", HOP = "https://hop.example.org";
let is = "shared"; // the account whose cookies the websites hand out
const lasting = (name) => ({ "set-cookie": `${name}=${is}; Secure; HttpOnly; Path=/; Max-Age=86400` });
const page = (title, body = "") => `<!doctype html><title>${title}</title><h1>${title}</h1><a href=/logout>Sign out</a>${body}<script>localStorage.setItem("who", document.title + "-" + ${JSON.stringify(is)});</script>`;
const swap = (where, fn) => site.swap.set(where, fn), toHop = (q, r, { to }) => to(`${HOP}/hop`, lasting("idp"));
for (const way of ["/session-sso", "/code-check", "/go-on"]) swap(`login.example.com${way}`, toHop);
swap("login.example.com/session-portal", (q, r, { to }) => to("/portal", lasting("idp")));
swap("login.example.com/portal", (q, r, { html }) => html(page("Portal", `<a id=link href="/go-on">open</a><a id=blank target=_blank href="/go-on">open in a tab</a><button id=script onclick="location.href='/go-on'">open</button>
<button id=window onclick="window.open('/go-on')">open in a window</button><form method=post action="${HOP}/hop"><button id=post>send</button></form>`)));
swap("login.example.com/session-second", (q, r, { to }) => to(`${HOP}/second`, lasting("idp")));
swap("hop.example.org/second", (q, r, { html }) => html(site.pages["/form"].replace("/session", "/session-third")));
for (const way of ["/hop", "/session-third"]) swap(`hop.example.org${way}`, (q, r, { to }) => to(`${APP}/home`, lasting("hop")));
swap("app.example.net/home", (q, r, { html }) => html(page("App"), 200, lasting("app")));
swap("app.example.net/start", (q, r, { to }) => to(`${LOGIN}/go-on`));
for (const name of ["portal", "second"]) site.pages[`/form-${name}`] = site.pages["/form"].replace("/session", `/session-${name}`);

const kept = (place) => stock.cookiesOf(place).map((x) => `${x.cookie.name}=${x.cookie.value}`).sort();
const all = () => ["app", "hop", "idp"].map((n) => `${n}=${is}`);
const end = (p) => closeUserBrowser(chatBrowserTarget(store.getChat(p.chat.id)).scopeKey);
const inApp = async (p) => { await waitFor(() => [...p.s.tabs.values()].some((x) => x.url === `${APP}/home`), "the app stands there"); await waitFor(async () => (await jar(p)).includes(`app=${is}`), "and has answered"); };
const free = (p) => waitFor(() => !browserLocked(p.s.id), "the browser is free");
const jar = async (p) => (await free(p), await p.s.cdp.send("Storage.getCookies")).cookies.map((c) => `${c.name}=${c.value}`).sort();

/** A person at the browser of a new project; the workspace is signed in at the app, with cookies and Local Storage. */
async function begin(...names) {
  is = "shared";
  const first = await person();
  await first.go(await first.tab("about:blank"), `${APP}/home`);
  await first.s.logins.read();
  await end(first);
  const p = await person({ project: true });
  takeOwned(names.length ? [{ projectId: p.project.id, names }] : []);
  await readAllLogins();
  is = p.chat.id.slice(0, 8);
  return p;
}
async function byVault(p, id) { const o = await p.gate.open(id); assert.equal((await p.gate.deliver(id, p.gate.sealed(o, { username: "ada", password: site.right }, { over: { entryId: ENTRY } }))).status, 200); }
const signIn = {
  async "the vault"(p, t) { const id = await p.take(await p.into(t, "[name=password]")); await byVault(p, id); return id; },
  async "hand"(p, t) { await p.fillIn(t, { "[name=user]": "ada", "[name=password]": site.right }); await p.enter(t); },
};
const at = async (p, form) => p.tab(`${LOGIN}${form}`);
const portal = (selector) => async (p, by) => {
  const t = await at(p, "/form-portal"), id = await signIn[by](p, t);
  if (id) await p.over(id);
  await waitFor(() => p.run(t, "document.title").then((x) => x === "Portal", () => false), "signed in");
  t.sessionId = "";
  await selector(p, t);
};
const press = (selector) => portal((p, t) => p.press(t, selector));
const WAYS = {
  redirects: async (p, by) => { await signIn[by](p, await at(p, "/form-sso")); },
  "a link": press("#link"), "a link to a new tab": press("#blank"), "a script": press("#script"), "a window": press("#window"), "a form that posts": press("#post"),
  "its own address": portal((p, t) => p.send(t, "Page.navigate", { url: `${APP}/start` })),
  "its own address in a new tab": portal((p) => p.s.cdp.send("Target.createTarget", { url: `${APP}/start` })),
  "a second password": async (p, by) => {
    const t = await at(p, "/form-second"), id = await signIn[by](p, t);
    if (id) await p.over(id);
    await waitFor(() => p.run(t, "location.pathname + document.readyState").then((x) => x === "/secondcomplete", () => false), "the second form");
    t.sessionId = "";
    await signIn.hand(p, t);
  },
  "a code": async (p, by) => {
    const t = await at(p, "/three"), id = await signIn[by](p, t);
    if (id) { await p.state(id, "code"); await p.gate.approve(id, { code: CODE }); }
  },
};
site.pages["/three"] = site.pages["/three"].replace("/session-three", "/code-check");

for (const [way, go] of Object.entries(WAYS)) for (const by of way === "a code" ? ["the vault"] : Object.keys(signIn)) test(`(1) ${way}, signed in by ${by}`, { skip }, async () => {
  const p = await begin("login.example.com"), w = p.ws.id, before = others(p.project.id, w), same = async (what) => { await readAllLogins(); assert.deepEqual(others(p.project.id, w), before, what); };
  assert.ok(before.cookies.some((r) => r.includes("shared")) && before.files.some((f) => f.includes("App-shared")), "starting point: the workspace is signed in there");
  await go(p, by);
  await inApp(p);
  await same("while it runs");
  assert.deepEqual(kept(`proj:${p.project.id}`), all(), "all of it is the project's");
  const real = Date.now;
  Date.now = () => real() + HOLD_MS + 1_000;
  try { await same("later"); } finally { Date.now = real; }
  await end(p);
  await same("after its end");
  const q = await person({ project: true });
  assert.deepEqual(await jar(q), ["app=shared"], "another project");
  // The project's next browser, with its Local Storage.
  p.s = await noDownloads(getBrowser((await ensureUserBrowser(chatBrowserTarget(store.getChat(p.chat.id)))).id));
  assert.deepEqual(await jar(p), all(), "its own next one");
});

test("(2) in a project without a sign-in of its own", { skip }, async () => {
  const p = await begin(), w = p.ws.id;
  await WAYS.redirects(p, "the vault");
  await inApp(p);
  await readAllLogins();
  assert.deepEqual([kept(`ws:${w}`), kept(`proj:${p.project.id}`)], [all(), []]);
  await end(p);
  assert.ok(others(p.project.id, w).files.some((f) => f.includes(`App-${is}`)), "its Local Storage too");
});
