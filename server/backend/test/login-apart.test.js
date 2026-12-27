// THE PROMISE, as one test of the whole class and not of cases somebody has thought of: a project that has a sign-in of its own keeps EVERYTHING its browsers change to itself (electron/server/logins/apart.js,
// session.js, site-data.js). Played browsers with cookies and Local Storage change any website at every step, on the real server with its real databases; after every step the stock of the workspace and that of another
// project are compared with before, every row and every byte. With a real Chromium and the ways of single sign-on: login-apart-pages.test.js. Which sign-in a browser starts with, and the one thing that waits: login-start.test.js.
//   (1) every kind of sign-in (a login of the vault, by hand, seen or not, with a code) with every end there is, and none, at the project's own website and at any other one; then "Done", taken back, given up or nothing; then the browser goes on,
//       ends, crashes, or the server starts anew
//   (2) long ways, drawn by lot from everything that can happen to such a project: browsers that come and go, profiles that go on in another one, chats' and the project's own, imports and their removal, another login allowed and not any
//       more, a gateway that is silent, a server that starts anew, hours that go by
//   (3) nothing was said yet, and then: it has one of its own. It gets one, by a login or an import, while its browsers run. It has none any more, while they still run
//   (4) in a project without one, somebody signs in by hand and saves the login for the project within 15 minutes: the same from the first sign of it on, also for a browser that ended, and for the one that goes on with its profile
//   (5) the last gate, on its own: Local Storage on the line of the workspace is not given back once the project has one
//   (7) as long as nobody can say whose it is (the gateway is silent, a card asks, somebody has typed a password), nobody else goes on with it: a chat that takes from the profile of the project's own browser tab; the chat itself once it was
//       moved, to the workspace or another project, or its project deleted; the server ends; the next browser breaks off at any step of its start. Said that it is the project's, the project has it, and only the project
//   (8) and with none of that it is shared after 15 minutes, cookies and Local Storage, also over a browser that went on with the profile
//   (9) a `claude` a person starts by hand in the folder of such a project, or in any other: what it signs in to stays in its own profile, and nothing comes into that
//   (6) the instrument: a project without one gives all of it to the workspace, and the comparison sees every kind of change
//
// Sabotages, each seen red: only the project's own websites kept there and the rest given to the workspace, a known sign-in of the project reaching the others ⇒ (1), (2), (3), (4); no line of its own for its Local Storage ⇒ (1);
// `apart` as the project stands now and not to the end of the browser, "unknown" taken for "shares", the browsers that have ended not told, leaveLine empty and the server ends ⇒ (3); settle without `undecided`, `hand` not handed on with the
// profile ⇒ (4); giveBack without its question ⇒ (5); standAlone empty, the profile put back on its line at once, the row of it left at the first sign, `former` for a browser of another project ⇒ (7); a browser that broke off gives back all the same, or
// the one before it does not get its say again, the new number not handed on in moveLine ⇒ (7); backOnLine empty, `former` never, the one before not settled first ⇒ (8); its profile among workspaceProfiles again ⇒ (9).
//
// CBASE_TEST_WAYS, CBASE_TEST_FIRST: more ways, or others, in (2).
//
// Run:  node --test --test-reporter=tap server/backend/test/login-apart.test.js
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { DIRS } from "../electron/server/app-state.js";
import { byHandProfile, initLogins, siteDataDir, sweepLogins, workspaceProfiles } from "../electron/server/logins/forget.js";
import { HOLD_MS, beginLogins, readAllLogins } from "../electron/server/logins/session.js";
import { giveBack, takeOver } from "../electron/server/logins/site-data.js";
import * as stock from "../electron/server/logins/stock.js";
import { chatBrowserTarget, userBrowserTarget } from "../electron/server/devtools/user-browser.js";
import { projectBrowserProfile } from "../electron/server/runs/runtime-location.js";
import * as store from "../electron/server/store.js";
import { STATUSES } from "../electron/server/vault/wire.js";
import { FiledBrowser, cookie as short, localStorageFile } from "./login-browser.mjs";
import { LS, world as importWorld } from "./login-import-world.mjs";
import { others } from "./login-others.mjs";
import { json, ok } from "./server-harness.mjs";

// The project's own website first; the others: where the workspace is signed in too, where nobody was, an address, and one whose frame stands in pages of another.
const SITES = ["account.example.com", "app.example.net", "mail.example.org", "sso.idp.example", "new.example.edu", "localhost"];
// Longer than all the hours that go by here: one that is over says nothing.
const FAR = Math.floor(Date.now() / 1000) + 300 * 86_400, cookie = (name, v, over) => short(name, v, { expires: FAR, ...over });
const FRAME = { domain: "sso.idp.example", partitionKey: { topLevelSite: "https://app.example.net", hasCrossSiteAncestor: true } };

let count = 0, whose = "ofP";
/** Changes everything there is: at every website a new cookie, another value for one, one gone, a frame's, and its Local Storage; `storageOnly`: nothing but that. */
function scramble(b, storageOnly = false) {
  const v = `${whose}n${++count}`;
  for (const host of SITES) {
    const domain = host === "localhost" ? host : `.${host.split(".").slice(1).join(".")}`;
    if (!storageOnly) b.put(cookie("sid", v, { domain }), cookie(`c${count % 7}`, v, { domain: host }));
    b.ls[`https://${host}`] = { ...b.ls[`https://${host}`], token: `placeholder-${v}` };
  }
  if (storageOnly) return;
  b.put(cookie("frame", v, FRAME));
  const jar = [...b.jar.values()];
  b.drop(jar[count % jar.length]);
}

/** `fn(w)`: a server behind a gateway, a workspace that is signed in, another project with a sign-in of its own, and project `p`. */
async function world(t, fn) {
  const before = process.env.CBASE_CONTAINER;
  process.env.CBASE_CONTAINER = "1";
  beginLogins();
  try {
    await importWorld(async (iw) => {
      const { base, ws, project, workspace } = iw, q = await project("two"), dates = t.mock.timers;
      dates.enable({ apis: ["Date"], now: Date.now() });
      const allowed = new Map([[q, ["account.example.com"]]]);
      const say = async () => assert.equal((await json(`${base}/api/login-gate/owned`, { method: "PUT", body: JSON.stringify({ projects: [...allowed].map(([projectId, names]) => ({ projectId, names })) }) })).status, 200);
      const allow = (id, ...names) => { if (names.length) allowed.set(id, names); else allowed.delete(id); return say(); };
      const start = async (id, profile) => { const b = await iw.prepared(id, profile ? { profile } : {}); await b.begin(); return b; };
      await say();
      for (const [id, v] of [[null, "shared"], [q, "ofQ"]]) {
        const b = await start(id);
        for (const host of SITES.slice(0, 3)) { b.put(cookie("sid", v, { domain: `.${host.split(".").slice(1).join(".")}` })); b.ls[`https://${host}`] = { token: `placeholder-${v}` }; }
        await b.end();
      }
      await iw.bring(workspace, { cookies: [cookie("imp", "shared", { domain: ".example.gov" })], storage: [LS("example.gov", "shared")] }, "example.gov");
      const settled = await start(null); // what was due in the stocks of the workspace is done
      await settled.end();
      dates.tick(1000);
      /** The server ends without a word to its browsers, and another one starts. The gateway has not spoken yet. */
      const restart = () => { beginLogins(); stock.closeStock(); initLogins(DIRS.data); };
      const same = async (p, expected, what) => { await readAllLogins(); assert.deepEqual(others(p, ws.id), expected, what); };
      await fn({ ...iw, q, dates, allowed, say, allow, start, restart, same, others: (p) => others(p, ws.id) });
    }, { browserOn: (profile) => new FiledBrowser(profile), stocks: (id) => workspaceProfiles(id), always: { "x-cbase-public-host": "cbase.example" } });
  } finally { if (before === undefined) delete process.env.CBASE_CONTAINER; else process.env.CBASE_CONTAINER = before; }
}

const KINDS = {
  vault: (b, host) => b.logins.typing(host, { login: true }),
  byHand: (b, host) => b.logins.typing(host, { login: false }),
  atACard: async (b, host) => b.logins.asked(host),
  code: async (b, host) => { await b.logins.typing(host, { login: true }); await b.logins.typed(host, "code_needed"); scramble(b); await b.logins.typing(host, { login: false, code: true }); },
};
const AFTER = {
  nothing: () => {}, done: (b, host) => b.logins.settled(host, true), takenBack: (b, host) => b.logins.settled(host, false), anew: (b, host) => b.logins.startAnew(host),
};
const ENDS = {
  goesOn: () => {}, ends: (b) => b.end(), crashes: async (b) => { b.save(); await b.logins.over(); }, serverToo: (b, w) => { b.save(); w.restart(); },
};

test("(1) every kind of sign-in, with every end", (t) => world(t, async (w) => {
  const p = await w.project("one");
  await w.allow(p, "login.example.com");
  const before = w.others(p);
  let n = 0;
  for (const [kind, begins] of Object.entries(KINDS)) for (const status of [null, ...STATUSES]) for (const host of [SITES[0], SITES[1]]) {
    // Every status with every kind; what comes after and the end of the browser take turns, and all pairs come up.
    const [after, then] = Object.entries(AFTER)[n % 4], [end, ending] = Object.entries(ENDS)[Math.floor(n / 4) % 4], what = `${kind}, ${status}, ${after}, ${end}, at ${host}`;
    n++;
    const b = await w.start(p);
    for (const step of [
      () => {}, () => begins(b, host), () => status && b.logins.typed(host, status, ["example.com", "idp.example", "example.net"]), () => then(b, host), () => ending(b, w), () => w.dates.tick(HOLD_MS), () => w.say(),
    ]) { scramble(b); await step(); await w.same(p, before, what); }
    if (end === "goesOn") { await b.end(); await w.same(p, before, what); }
  }
  const next = await w.start(p);
  assert.ok(next.has().filter((c) => c.startsWith("sid=ofP")).length === SITES.length && !next.has().some((c) => c.startsWith("sid=shared")), `and the project has it: ${next.has()}`);
  scramble(next); // the ones before that broke off gave no Local Storage back
  await next.end();
  assert.ok(JSON.parse(fs.readFileSync(localStorageFile(siteDataDir(p)), "utf8"))["https://app.example.net"].token.startsWith("placeholder-ofP"));
}));

/** The same row of numbers for the same seed. */
const lot = (seed) => () => { seed = (seed + 0x6d2b79f5) | 0; let x = Math.imul(seed ^ (seed >>> 15), 1 | seed); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };

test("(2) long ways, drawn by lot", (t) => world(t, async (w) => {
  const WAYS = Number(process.env.CBASE_TEST_WAYS) || 40, FIRST = Number(process.env.CBASE_TEST_FIRST) || 1, STEPS = 24, used = new Set();
  for (let seed = FIRST; seed < FIRST + WAYS; seed++) {
    const p = await w.project(`way${seed}`), next = lot(seed), pick = (list) => list[Math.floor(next() * list.length)], scope = { kind: "project", id: p }, said = [];
    whose = `ofP${seed}`;
    await w.allow(p, "login.example.com");
    const before = w.others(p), open = new Map(), ownProfile = projectBrowserProfile(p), profiles = [path.join(DIRS.data, "browser-profiles", `chat-w${seed}a`), path.join(DIRS.data, "browser-profiles", `chat-w${seed}b`), ownProfile];
    const some = () => (open.size ? pick([...open.values()]) : null), close = async (b, how) => { open.delete(b.logins.profile); await how(b, w); };
    const STEPS_THERE_ARE = {
      open: async () => { const free = profiles.filter((x) => !open.has(x)); if (free.length) { const profile = pick(free); open.set(profile, await w.start(p, profile)); } },
      signIn: async () => { const b = some(), host = pick(SITES); if (b) { await pick(Object.values(KINDS))(b, host); scramble(b); const status = pick([null, ...STATUSES]); if (status) await b.logins.typed(host, status, [pick(SITES), pick(SITES)]); } },
      settle: async () => { const b = some(); if (b) await pick(Object.values(AFTER))(b, pick(SITES)); },
      ends: async () => { const b = some(); if (b) await close(b, ENDS.ends); },
      crashes: async () => { const b = some(); if (b) await close(b, ENDS.crashes); },
      busy: () => { const b = some(); if (b) b.logins.free = () => false; },
      restart: () => { for (const b of open.values()) b.save(); open.clear(); w.restart(); },
      speaks: () => w.say(),
      bring: () => w.bring(scope, { cookies: [cookie("imp", "ofP", { domain: ".example.org" })], storage: [LS("mail.example.org", "ofP")] }, "example.org"),
      remove: () => w.remove(scope, "example.org"),
      another: () => w.allow(p, "login.example.com", pick(SITES)),
      onlyOne: () => w.allow(p, "login.example.com"),
      time: () => w.dates.tick(pick([1000, HOLD_MS, 3_600_000])),
      day: () => sweepLogins(),
    };
    for (let i = 0; i < STEPS; i++) {
      const what = i === 0 ? "open" : pick(Object.keys(STEPS_THERE_ARE));
      said.push(what); used.add(what);
      for (const b of open.values()) scramble(b);
      await STEPS_THERE_ARE[what]();
      for (const b of open.values()) scramble(b);
      await w.same(p, before, `way ${seed}: ${said.join(", ")}`);
    }
    await w.say();
    for (const b of [...open.values()]) await close(b, ENDS.ends);
    await w.same(p, before, `way ${seed}, at its end`);
    await w.allow(p);
    await w.same(p, before, `way ${seed}, and not allowed any more`);
    // Its profiles go on at another place, as when a chat is moved.
    for (const [i, profile] of profiles.entries()) {
      const there = await w.start(i ? w.q : null, profile);
      assert.equal(JSON.stringify([there.has(), there.ls]).includes(`${whose}n`), false, `way ${seed}: ${said.join(", ")}: in a browser of ${i ? "another project" : "the workspace"}`);
      await there.end();
    }
    assert.equal(JSON.stringify(w.others(p)).includes(`${whose}n`), false, `way ${seed}: ${said.join(", ")}`);
  }
  assert.equal(used.size, 14, "every kind of step came up");
  t.diagnostic(`${WAYS} ways of ${STEPS} steps`);
}));

test("(3) from the moment it has one, to the end of the browsers it had", (t) => world(t, async (w) => {
  const SITE = "example.net", start = async (p) => [await w.start(p), await w.start(p, projectBrowserProfile(p))];
  const brought = (p) => w.bring({ kind: "project", id: p }, { cookies: [cookie("imp", "ofP", { domain: `.${SITE}` })], storage: [LS(`app.${SITE}`, "ofP")] }, SITE);
  for (const [n, [what, silent, begins, ends]] of [
    ["the gateway had not spoken", true, (p) => w.allow(p, "login.example.com"), (p) => w.allow(p)],
    ["a login is allowed", false, (p) => w.allow(p, "login.example.com"), (p) => w.allow(p)],
    ["an import", false, brought, (p) => w.remove({ kind: "project", id: p }, SITE)],
    ["an import, and a gateway that is silent", true, brought, (p) => w.remove({ kind: "project", id: p }, SITE)],
  ].entries()) {
    const p = await w.project(`began${n}`), before = w.others(p);
    if (silent) w.restart();
    const open = await start(p);
    if (silent) for (const b of open) { scramble(b); await w.same(p, before, `${what}: nobody knows yet`); }
    if (silent) { const early = await w.start(p); scramble(early); await early.end(); await w.same(p, before, `${what}: ended before anybody knew`); }
    open[0].logins.free = () => false; // an agent is in it: what is due comes later
    await begins(p);
    for (const b of open) scramble(b);
    await w.same(p, before, what);
    // In one of them somebody signs in with it. Then the project has none any more, and the browsers go on.
    await open[1].logins.typing(SITES[0], { login: true });
    scramble(open[1]);
    await open[1].logins.typed(SITES[0], "signed_in", [SITE]);
    await w.same(p, before, what);
    await ends(p);
    await w.say();
    for (const b of open) { scramble(b); await w.same(p, before, `${what}, and it ended`); }
    await open[0].end();
    open[1].save();
    if (n % 2) w.restart(); else await open[1].logins.over();
    await w.say();
    await w.same(p, before, `${what}, and it ended, and the browsers too`);
    // One that goes on with a profile from then has nothing of it. From here on the project shares again.
    const next = await w.start(p, projectBrowserProfile(p));
    assert.deepEqual([next.has().filter((c) => c.includes("ofP")), JSON.stringify(next.ls).includes("ofP")], [[], false], what);
    await next.logins.end(); await next.logins.over();
    await w.same(p, before, `${what}: nothing has changed since`);
  }
}));

test("(4) signed in by hand, and saved for the project in time", (t) => world(t, async (w) => {
  let n = 0;
  // Not where the password came from the vault: that waits for nobody. A server that ends loses what waits.
  for (const kind of ["byHand", "atACard"]) for (const end of ["goesOn", "ends", "crashes"]) for (const goesOn of [false, true]) for (const storageOnly of [false, true]) {
    const [after, then] = Object.entries(AFTER)[n % 4], status = [null, ...STATUSES][(n + (storageOnly ? 9 : 0)) % (STATUSES.length + 1)], what = `${kind}, ${status}, ${after}, ${end}${goesOn ? ", and another browser goes on with its profile" : ""}`;
    n++;
    const p = await w.project(`hand${n}`), before = w.others(p), profile = projectBrowserProfile(p), b = await w.start(p, profile);
    await KINDS[kind](b, SITES[1]);
    for (const step of [() => {}, () => status && b.logins.typed(SITES[1], status), () => then(b, SITES[1]), () => w.dates.tick(HOLD_MS - 1), () => ENDS[end](b, w)]) { scramble(b, storageOnly); await step(); await w.same(p, before, what); }
    let next = null;
    if (goesOn && end !== "goesOn") { next = await w.start(p, profile); scramble(next, storageOnly); await w.same(p, before, what); if (n % 4 < 2) await next.end(); }
    await w.allow(p, "app.example.net");
    if (next && n % 4 >= 2) { scramble(next, storageOnly); await next.end(); }
    if (end === "goesOn") { scramble(b, storageOnly); await b.end(); }
    await w.same(p, before, `${what}: and saved`);
    w.dates.tick(HOLD_MS);
    await w.same(p, before, `${what}: later`);
    const own = await w.start(p);
    assert.ok(storageOnly || own.has().some((c) => c.startsWith("sid=ofP")), `${what}: and the project has it`);
    await own.end();
    await w.allow(p);
  }
}));

test("(5) a profile on the line of the workspace, whose project has a sign-in of its own by now, gives nothing back", (t) => world(t, async (w) => {
  const p = await w.project("one"), profile = path.join(DIRS.data, "browser-profiles", "chat-left"), stocks = workspaceProfiles(w.ws.id), before = w.others(p);
  await takeOver({ profile, workspaceId: w.ws.id, projectId: p, stocks });
  const b = new FiledBrowser(profile);
  scramble(b);
  b.save();
  await w.allow(p, "login.example.com");
  await giveBack({ profile, workspaceId: w.ws.id, projectId: p, stocks, line: `ws:${w.ws.id}` });
  await w.same(p, before, "it went to the workspace");
  assert.deepEqual([stock.profileOf(profile), fs.existsSync(localStorageFile(profile))], [null, false], "it has it no more either");
}));

/** The real targets, as a person's browser tab and a chat get them; `open` starts one, or breaks it off at the `at`th question. */
async function open(target, at = 0) {
  await target.logins.prepare();
  const b = Object.assign(new FiledBrowser(target.profileDir), { logins: target.logins });
  const had = JSON.stringify(b.ls), save = () => { if (JSON.stringify(b.ls) !== had) b.save(); }; // a Chromium that has written nothing leaves the time of its files as it was
  let asked = 0;
  if (at) b.gate = () => { if (++asked >= at) throw new Error("gone"); };
  const end = async () => { await b.logins.end(); save(); await b.logins.over(); };
  try { await b.logins.start(b); } catch (e) { save(); await b.logins.over(); assert.equal(e.message, "gone"); return null; }
  return Object.assign(b, { end, asked });
}
const WAITS = {
  "the gateway is silent": { before: (w) => w.restart(), sign: () => {} },
  "a card asks": { before: () => {}, sign: (b) => b.logins.asked(SITES[1]) },
  "a password was typed": { before: () => {}, sign: async (b) => { await b.logins.typing(SITES[1], { login: false }); scramble(b); await b.logins.typed(SITES[1], "signed_in"); } },
};
const of = (b, whose) => JSON.stringify([b.has(), b.ls]).includes(whose);

test("(7) as long as nobody can say whose it is, nobody else goes on with it", (t) => world(t, async (w) => {
  whose = "ofP";
  let broken = 0;
  const newChat = (projectId) => ok(`${w.base}/api/chats`, { method: "POST", body: JSON.stringify({ workspaceId: w.ws.id, projectId, provider: "claude" }) }), target = (id) => chatBrowserTarget(store.getChat(id));
  const moveTo = async (id, projectId) => { await ok(`${w.base}/api/chats/${id}`, { method: "PATCH", body: JSON.stringify({ projectId }) }); assert.equal(store.getChat(id).projectId, projectId); };
  for (const [waits, { before, sign }] of Object.entries(WAITS)) {
    let n = 0;
    const share = await w.project(`shares ${waits}`), begins = async (tab) => {
      await w.say();
      const p = await w.project(`${waits} ${++n}`), chat = await newChat(p), others = w.others(p);
      before(w);
      const b = await open(tab ? userBrowserTarget({ project: store.getProject(p) }) : target(chat.id));
      await sign(b);
      scramble(b);
      return { p, chat: chat.id, others, b };
    };
    const saved = async ({ p, others }, what, project = true) => {
      await w.same(p, others, `${waits}, ${what}`);
      await w.allow(p, "app.example.net");
      await w.same(p, others, `${waits}, ${what}: and saved`);
      w.dates.tick(HOLD_MS);
      await w.same(p, others, `${waits}, ${what}: later`);
      const own = await open(target((await newChat(p)).id));
      if (project) assert.deepEqual([of(own, "ofP"), JSON.stringify(own.ls).includes("ofP")], [true, true], `${waits}, ${what}: the project has it, with its Local Storage`);
      await own.end();
      await w.allow(p);
    };
    { // a chat takes from the profile of the tab
      const x = await begins(true);
      await x.b.end();
      const c = await open(target(x.chat));
      assert.equal(of(c, "ofP"), false, `${waits}: a chat of the project has it already`);
      await c.end();
      await saved(x, "and a chat of the project beside its browser tab");
    }
    for (const [where, to] of [["the workspace", null], ["another project", share]]) {
      const x = await begins();
      await x.b.end();
      await moveTo(x.chat, to);
      const c = await open(target(x.chat));
      assert.equal(of(c, "ofP"), false, `${waits}: the chat has it in ${where}`);
      await c.end();
      await saved(x, `and the chat moved to ${where}`, false);
    }
    {
      const x = await begins();
      await x.b.end();
      await ok(`${w.base}/api/workspaces/${w.ws.id}/projects/${x.p}`, { method: "DELETE" });
      assert.equal(store.getChat(x.chat).projectId, null);
      const c = await open(target(x.chat));
      assert.equal(of(c, "ofP"), false, `${waits}: the project is gone, and its chat has it in the workspace`);
      await c.end();
      await w.same(x.p, x.others, `${waits}, and the project deleted`);
    }
    for (const said of [false, true]) {
      const x = await begins();
      x.b.save();
      w.restart();
      if (said) await w.say();
      const c = await open(target(x.chat));
      assert.equal(of(c, "ofP"), false, `${waits}: the server has ended, and what waited is still there`);
      await c.end();
      await saved(x, "and the server ended", false);
    }
    for (let at = 1; ; at++) {
      const x = await begins();
      await x.b.end();
      const c = await open(target(x.chat), at);
      if (c) { await c.end(); await saved(x, "and the next browser goes on"); assert.ok(at > 3, `it broke off ${at - 1} times`); break; }
      broken++;
      await saved(x, `and the next browser broke off at question ${at}`);
    }
  }
  t.diagnostic(`${broken} times a start broke off`);
}));

test("(8) after 15 minutes it is shared, all of it", (t) => world(t, async (w) => {
  for (const [goesOn, name] of [[false, "first"], [true, "second"], ["late", "third"]]) {
    whose = name;
    const p = await w.project(whose), profile = path.join(DIRS.data, "browser-profiles", `chat-${whose}`), b = await w.start(p, profile);
    await b.logins.typing(SITES[1], { login: false });
    scramble(b);
    await b.logins.typed(SITES[1], "signed_in");
    await b.end();
    if (goesOn === "late") { // the time is over, and nobody has looked since
      w.dates.tick(HOLD_MS);
      const next = await w.start(p, profile);
      assert.deepEqual([next.has().some((c) => c.startsWith(`sid=${whose}`)), JSON.stringify(next.ls).includes(whose)], [true, true], "the next browser there has it all at once");
      await next.end();
    } else if (goesOn) { const next = await w.start(p, profile); assert.ok(JSON.stringify(next.ls).includes(whose), "it goes on with the profile"); await next.end(); }
    w.dates.tick(HOLD_MS);
    await readAllLogins();
    const there = await w.start(null);
    assert.deepEqual([there.has().some((c) => c.startsWith(`sid=${whose}`)), JSON.stringify(there.ls).includes(whose)], [true, true], whose);
    await there.end();
  }
}));

test("(9) a `claude` started by hand exchanges with nobody", (t) => world(t, async (w) => {
  whose = "ofP";
  const p = await w.project("one"), r = await w.project("three"), dir = byHandProfile(w.ws.id), byHand = new FiledBrowser(dir), before = w.others(p);
  await w.allow(p, "login.example.com");
  scramble(byHand);
  byHand.save();
  const kept = fs.readFileSync(localStorageFile(dir), "utf8");
  for (const id of [null, r, p]) {
    const b = await w.start(id);
    assert.equal(of(b, whose), false, `${id === p ? "the project" : id ? "another project" : "the workspace"} has it`);
    b.ls["https://app.example.net"] = { token: "placeholder-other" };
    if (id === p) { await b.end(); continue; }
    await b.logins.end(); await b.logins.over();
  }
  await w.same(p, before, "it went into a stock");
  const chat = chatBrowserTarget(store.getChat((await ok(`${w.base}/api/chats`, { method: "POST", body: JSON.stringify({ workspaceId: w.ws.id, provider: "claude" }) })).id)).logins;
  assert.deepEqual(chat.stocks, workspaceProfiles(w.ws.id));
  assert.equal(chat.stocks.includes(dir) || JSON.parse(kept)["https://app.example.net"].token === undefined, false);
  assert.equal(fs.readFileSync(localStorageFile(dir), "utf8"), kept, "something came into its profile");
}));

test("(6) the instrument", (t) => world(t, async (w) => {
  whose = "ofP";
  const p = await w.project("one"), before = w.others(p), b = await w.start(p);
  scramble(b);
  b.drop(cookie("imp", "", { domain: ".example.gov" }));
  await b.end();
  const now = w.others(p), differ = Object.keys(before).filter((k) => JSON.stringify(before[k]) !== JSON.stringify(now[k]));
  assert.deepEqual(differ.sort(), ["changed", "cookies", "files", "gone"]);
  assert.ok(now.cookies.filter((r) => r.includes("ofP")).length > SITES.length && now.files.some((f) => f.includes("ofP")));
}));
