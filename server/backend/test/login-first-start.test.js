// The first start after an older version, in a workspace in which a project has a sign-in of its own (electron/server/logins/seed.js). That version carried what a project was signed in to into the profile of the workspace's own browser and that of a `claude` started by hand,
// and nobody can tell any more whose what is: so it is given to nobody. The real server and its database, played browsers; reading the cookies of an older version with a real one: login-lines.test.js (5), (6).
//   (1) the workspace begins with nothing: no cookies, and no Local Storage, neither from those two profiles nor from that of a chat, also not in a project of it. Once: what comes later stays. Also when one of the two is in use just then. A person's own `claude` keeps its cookies
//   (2) the gateway has not spoken yet: a browser waits for it, for a moment. Is it silent, the browser starts without kept sign-ins, nothing it has is kept, and nothing is touched; the next one asks again and waits no more. What it says then decides
//   (3) nothing is there from an older version, or no project has a sign-in of its own, or there is no gateway: nobody waits, and nothing goes
//   (5) meanwhile a person signs in by hand in a project: what its profile keeps of that is nobody's, whatever the gateway says then
//   (4) and the Local Storage a `claude` started by hand kept in an older version comes once; what it keeps from then on is its own. Not while it runs
//
// Sabotages, each seen red: beginAnew not called, the rows of the profiles left, NOBODY not said, or swept with the places that are gone, a stock of nobody taken for the line's, or not emptied first, the cookies of `claude` removed
// too, or those of the workspace's own profile left ⇒ (1); saidWithin not waited for, "unknown" taken for "shares", the `false` of seedWorkspace not asked, every browser waiting anew ⇒ (2); waited for although nothing is there ⇒ (3); carrySiteData out of seedWorkspace, or not asked whether there is a stock already ⇒ (4); the profile of a browser without a line left on the workspace's ⇒ (5).
//
// Run:  node --test --test-reporter=tap server/backend/test/login-first-start.test.js
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { DIRS } from "../electron/server/app-state.js";
import { byHandProfile, initLogins, sweepLogins, workspaceProfiles } from "../electron/server/logins/forget.js";
import { SAID_MS } from "../electron/server/logins/seed.js";
import { beginLogins, loginsOf, readAllLogins } from "../electron/server/logins/session.js";
import * as stock from "../electron/server/logins/stock.js";
import { FiledBrowser, cookie, localStorageFile } from "./login-browser.mjs";
import { json, makeProject, makeWorkspace, ok, withServer } from "./server-harness.mjs";

const SHOP = "https://shop.example.com", MIXED = { [SHOP]: { token: "mixed" } };
const storage = (dir) => { try { return JSON.parse(fs.readFileSync(localStorageFile(dir), "utf8"))[SHOP]?.token ?? null; } catch { return null; } };
const cookiesIn = (dir) => fs.existsSync(path.join(dir, "Default", "Cookies"));
const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };

/** A workspace with two projects, as an older version left it; `gateway`: behind one that has not spoken. */
async function world(fn, { gateway = false, cookies = true, old = true } = {}) {
  const before = process.env.CBASE_CONTAINER;
  try {
    await withServer(async ({ base, wsPath }) => {
      const ws = await makeWorkspace(base, "FS", wsPath), w = `ws:${ws.id}`, project = async (name) => (await makeProject(base, ws.id, path.join(wsPath, name), name)).id;
      const p = await project("one"), q = await project("two"), chat = (await ok(`${base}/api/chats`, { method: "POST", body: JSON.stringify({ workspaceId: ws.id, provider: "claude" }) })).id;
      const [own, stocked] = workspaceProfiles(ws.id), byHand = byHandProfile(ws.id), left = path.join(DIRS.data, "browser-profiles", `chat-${chat}`);
      if (old) for (const dir of [own, byHand, left]) { write(localStorageFile(dir), JSON.stringify(MIXED)); if (cookies) write(path.join(dir, "Default", "Cookies"), "placeholder"); }
      if (gateway) process.env.CBASE_CONTAINER = "1";
      beginLogins();
      stock.closeStock();
      for (const f of ["stock.db", "stock.db-wal", "stock.db-shm"]) fs.rmSync(path.join(DIRS.data, "logins", f), { force: true });
      initLogins(DIRS.data);
      const say = async (...projects) => assert.equal((await json(`${base}/api/login-gate/owned`, { method: "PUT", body: JSON.stringify({ projects: projects.map((projectId) => ({ projectId, names: ["shop.example.com"] })) }) })).status, 200);
      let n = 0;
      const make = (projectId = null, profile = path.join(DIRS.data, "browser-profiles", `chat-new${++n}`)) => {
        const logins = loginsOf({ workspaceId: ws.id, projectId, profile, stocks: [own, stocked] });
        return { logins, prepared: logins.prepare(), async start() {
          await this.prepared;
          const b = new FiledBrowser(profile);
          await logins.start(b);
          return Object.assign(b, { logins, end: async () => { await logins.end(); b.save(); await logins.over(); } });
        } };
      };
      await fn({ w, p, q, own, stocked, byHand, left, say, make, start: (...who) => make(...who).start(), kept: (place) => stock.cookiesOf(place).map((r) => `${r.cookie.name}=${r.cookie.value.slice(12)}`).sort() });
    });
  } finally { if (before === undefined) delete process.env.CBASE_CONTAINER; else process.env.CBASE_CONTAINER = before; }
}
/** The workspace has begun anew. */
async function anew({ w, p, q, own, stocked, byHand, left, start, kept }, cookies = true) {
  for (const [who, profile] of [[null], [p], [q], [null, left]]) {
    const b = await start(who, profile);
    assert.deepEqual([b.has(), b.ls], [[], {}], `${who ?? "the workspace"}, ${profile ? "a chat from before" : "a new chat"}`);
    await b.logins.end(); await b.logins.over();
  }
  assert.deepEqual([kept(w), cookiesIn(own), cookiesIn(byHand), storage(own), storage(stocked), storage(byHand)], [[], false, cookies, null, null, null]);
  const b = await start();
  b.put(cookie("sid", "new"));
  b.ls[SHOP] = { token: "new" };
  await b.end();
  const next = await start();
  assert.deepEqual([next.has(), next.ls[SHOP]?.token, storage(own), storage(stocked), storage(byHand), cookiesIn(byHand)], [["sid=new"], "new", "new", "new", null, cookies], "and from here on it is as always");
  await next.end();
}

test("(1) a project has a sign-in of its own: the workspace begins with nothing", () => world(async (x) => { await x.say(x.p); await anew(x); }));

test("(1) one of the two profiles is in use meanwhile: what is in it goes nowhere later either", () => world(async ({ p, own, byHand, say, start }) => {
  const lock = path.join(own, "SingletonLock"), database = path.join(own, "Default", "IndexedDB", "https_shop.example.com_0.indexeddb.leveldb", "MARK");
  write(database, "mixed");
  await say(p);
  fs.symlinkSync(`${os.hostname()}-${process.pid}`, lock);
  const a = await start();
  assert.deepEqual([a.ls, storage(own), storage(byHand)], [{}, "mixed", null]);
  fs.rmSync(lock);
  sweepLogins();
  const b = await start();
  assert.deepEqual(b.ls, {}, "from a profile that was not free");
  b.ls["https://blog.example.com"] = { token: "new" };
  await b.end();
  assert.equal(fs.existsSync(database), false);
  assert.deepEqual([storage(own), JSON.parse(fs.readFileSync(localStorageFile(own), "utf8"))], [null, { "https://blog.example.com": { token: "new" } }]);
  await a.logins.end(); await a.logins.over();
}));

test("(2) the gateway has not spoken yet", (t) => world(async (x) => {
  const { w, p, own, stocked, byHand, left, say, make, start, kept } = x;
  // Silent for as long as a browser waits.
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const first = make(null, left);
  let ready = false;
  void first.prepared.then(() => { ready = true; });
  for (let i = 0; i < 50; i++) await new Promise((r) => { setImmediate(r); });
  t.mock.timers.tick(SAID_MS - 1);
  for (let i = 0; i < 50; i++) await new Promise((r) => { setImmediate(r); });
  assert.equal(ready, false, "it waits");
  t.mock.timers.tick(1);
  await first.prepared;
  t.mock.timers.reset();
  const a = await first.start();
  assert.deepEqual([a.has(), a.ls[SHOP].token, storage(own), storage(byHand)], [[], "mixed", "mixed", "mixed"], "nothing is put in, and nothing is touched");
  a.put(cookie("sid", "nobodys"));
  await readAllLogins();
  await a.end();
  assert.deepEqual([kept(w), stock.seededAt(w)], [[], null], "and nothing is kept");
  // Nobody waits a second time.
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const second = make();
  ready = false;
  void second.prepared.then(() => { ready = true; });
  for (let i = 0; i < 50; i++) await new Promise((r) => { setImmediate(r); });
  t.mock.timers.tick(SAID_MS);
  t.mock.timers.reset();
  assert.equal(ready, true, "it waited anew");
  assert.deepEqual([(await second.start()).has(), stock.seededAt(w)], [[], null]);
  // The server starts anew, and it speaks while the next one waits.
  beginLogins();
  const third = make();
  await say(p);
  await (await third.start()).end();
  assert.notEqual(stock.seededAt(w), null);
  for (const dir of [own, stocked, byHand]) fs.rmSync(localStorageFile(dir), { force: true });
  await anew(x, false);
}, { gateway: true, cookies: false }));

for (const [what, options, has] of [
  ["nothing from an older version, behind a silent gateway", { gateway: true, old: false }, undefined], ["no gateway", { cookies: false }, "mixed"], ["the gateway names nobody", { gateway: true, cookies: false }, "mixed"],
]) test(`(3) nothing goes: ${what}`, (t) => world(async ({ w, p, q, say, make, start }) => {
  if (options.gateway && has) await say();
  if (!has) { // no timer is let run out
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const first = make();
    let ready = false;
    void first.prepared.then(() => { ready = true; });
    for (let i = 0; i < 2_000 && !ready; i++) await new Promise((r) => { setImmediate(r); });
    t.mock.timers.reset();
    assert.equal(ready, true, "it waits, and there is nothing to wait for");
    await (await first.start()).end();
  }
  for (const who of [null, q]) {
    const b = await start(who);
    assert.equal(b.ls[SHOP]?.token, has);
    await b.logins.end(); await b.logins.over();
  }
  assert.notEqual(stock.seededAt(w), null);
  if (options.gateway) await say(p);
  const b = await start(q);
  assert.equal(b.ls[SHOP]?.token, has, "later on it is as always");
}, options));

test("(4) what a `claude` started by hand kept in an older version comes once", () => world(async ({ own, stocked, byHand, start }) => {
  fs.rmSync(path.join(own, "Default"), { recursive: true });
  const a = await start();
  assert.deepEqual([a.ls[SHOP]?.token, storage(stocked)], ["mixed", "mixed"]);
  await a.logins.end(); await a.logins.over();
  write(localStorageFile(byHand), JSON.stringify({ [SHOP]: { token: "later" } }));
  fs.utimesSync(localStorageFile(byHand), new Date(Date.now() + 60_000), new Date(Date.now() + 60_000));
  stock.dropPlace(stock.placesHeld().find((place) => place.startsWith("ws:"))); // as after a first start in which something could not be read
  const b = await start();
  assert.deepEqual([b.ls[SHOP]?.token, storage(stocked), storage(byHand)], ["mixed", "mixed", "later"]);
  await b.logins.end(); await b.logins.over();
}, { cookies: false }));

test("(5) signed in by hand in a project while the gateway is silent", (t) => world(async ({ w, p, say, make, left, start }) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const waits = make(p, left);
  for (let i = 0; i < 50; i++) await new Promise((r) => { setImmediate(r); });
  t.mock.timers.tick(SAID_MS);
  await waits.prepared;
  t.mock.timers.reset();
  assert.equal(stock.seededAt(w), null);
  const a = await waits.start();
  await a.logins.typing("shop.example.com", { login: false });
  a.ls[SHOP] = { token: "ofP" };
  await a.logins.typed("shop.example.com", "signed_in");
  await a.end();
  await say(); // nobody has a login of its own yet: the person is asked just now whether to save this one for the project
  const moved = await start(null, left);
  assert.equal(moved.ls[SHOP]?.token, "mixed", "the chat was moved, and has what the workspace has");
  await moved.end();
}, { gateway: true, cookies: false }));
