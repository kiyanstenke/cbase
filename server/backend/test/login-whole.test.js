// A website comes whole from one of the two places, never one part from here and one from there (electron/server/logins/, "Which of the two a website comes from"): in a browser of a project with a sign-in of its own, the cookies
// of a website and what its pages keep in Local Storage are of the same sign-in, or one of the two is missing. The real server and its databases, played browsers whose Local Storage lies in their profiles; every sign-in here
// leaves one value in both, at a host no cookie names and in a frame, so any browser that starts can be asked. How the addresses are read from a real Chromium's files: login-lines.test.js (4).
//   (1) long ways, drawn by lot, of a workspace and its project: signed in here and there, browsers that end, break off, or never give anything back, a login allowed for the project and not any more, a server that starts anew.
//       At every start of a browser of the project: no website has the cookie of one sign-in and the storage of another, but where both are the project's; and at its own website nothing of the workspace's
//   (2) one after the other: the workspace changes its account and says nothing; its browser is still open when the project gets its first login; a value that stays the same clears nothing; what the project has signed in to
//       stays whole however often the workspace changes; what an import has brought is there until the workspace has other cookies
//   (3) changed while the project's browser comes up; an address that cannot be cleared: then none of the cookies there, and the next browser has both
//   (4) not allowed any more, and allowed again: set back before a browser of the project began, nothing is lost
//   (6) while browsers of the project are open: an import is taken out, somebody signs in in the workspace, the project gets its first login after a browser had begun with the workspace's
//   (7) two browsers of the project, and the older one ends last; a subagent, whose Local Storage nobody keeps; one that breaks off with a sign-in nobody has read
//   (5) reading the addresses: what is broken, foreign or cut off costs only itself
//
// Sabotages, each seen red: outdated always nothing, or without the project's own rows, `open` not asked at the project's line or in lineNow, moveOver without what was open, nothing reopened in settleChanged, the origins read out
// of the databases alone ⇒ (1); copies not left out, a value that is the same counted as a change, forgetChange out of replaceSite ⇒ (2); `fitting` or the swap in clearStale left out ⇒ (3); the project's own websites not left
// out, forgetChange or the end out of `turned`, moveLine without the copies ⇒ (1), (4); only those that are open still there ⇒ (1); a try out of leveldb-keys.js ⇒ (5); noteChanged out of removeImport ⇒ (6); `knows` always the number of its start, seen not lowered in giveBack, a copy
// not noted in `keep` ⇒ (7).
//
// CBASE_TEST_WAYS, CBASE_TEST_FIRST: more ways, or others, in (1).
//
// Run:  node --test --test-reporter=tap server/backend/test/login-whole.test.js
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { DIRS } from "../electron/server/app-state.js";
import { initLogins, workspaceProfiles } from "../electron/server/logins/forget.js";
import { leveldbKeys } from "../electron/server/logins/leveldb-keys.js";
import { beginLogins, loginsOf, readAllLogins, takeOwned } from "../electron/server/logins/session.js";
import { originsIn } from "../electron/server/logins/site-data.js";
import * as stock from "../electron/server/logins/stock.js";
import { FiledBrowser, cookie as short, levelDbLog, localStorageFile } from "./login-browser.mjs";
import { LS, world as importWorld } from "./login-import-world.mjs";

const FAR = Math.floor(Date.now() / 1000) + 300 * 86_400, cookie = (name, v, over) => short(name, v, { expires: FAR, ...over });
const SITES = ["example.com", "example.net", "example.org"];
const app = (site) => `https://app.${site}`, frame = (site) => `https://frame.idp.example/^0https://${site}`;
/** One sign-in: a cookie for the whole website, and the same value in the storage of a host no cookie names, and of a frame. */
function sign(b, site, v) { b.put(cookie("sid", v, { domain: `.${site}` })); for (const key of [app(site), frame(site)]) b.ls[key] = { ...b.ls[key], token: `placeholder-${v}` }; }
const sid = (b, site) => b.has().find((c) => b.jar.has(stock.cookieKey(cookie("sid", "", { domain: `.${site}` }))) && c === `sid=${b.jar.get(stock.cookieKey(cookie("sid", "", { domain: `.${site}` }))).value.slice(12)}`)?.slice(4) ?? null;
const tokens = (b, site) => [app(site), frame(site)].map((key) => b.ls[key]?.token?.slice(12) ?? null);

const world = (t, fn) => importWorld(async (iw) => {
  const dates = t.mock.timers;
  dates.enable({ apis: ["Date"], now: Date.now() });
  beginLogins();
  const allow = (id, ...names) => takeOwned(names.length ? [{ projectId: id, names }] : []);
  /** `keeps`: false = a subagent's: its profile goes with it. */
  const open = async (projectId, name, { keeps = true, before = null } = {}) => {
    const profile = path.join(DIRS.data, "browser-profiles", `chat-${name}`), logins = loginsOf({ workspaceId: iw.ws.id, projectId, profile, stocks: workspaceProfiles(iw.ws.id), keeps });
    await logins.prepare();
    const b = Object.assign(new FiledBrowser(profile), { logins });
    await before?.(b);
    await logins.start(b);
    return Object.assign(b, { end: async () => { await logins.end(); b.save(); await logins.over(); }, breaksOff: async () => { b.save(); await logins.over(); } });
  };
  const restart = () => { beginLogins(); stock.closeStock(); initLogins(DIRS.data); };
  await fn({ ...iw, dates, allow, open, restart });
}, { browserOn: (profile) => new FiledBrowser(profile), stocks: (id) => workspaceProfiles(id), always: { "x-cbase-public-host": "cbase.example" } });

/** Ways that have been red, with what goes before them. */
const ONCE_RED = [3029, 7048, 7049];
/** The same row of numbers for the same seed. */
const lot = (seed) => () => { seed = (seed + 0x6d2b79f5) | 0; let x = Math.imul(seed ^ (seed >>> 15), 1 | seed); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };

test("(1) long ways, drawn by lot: never two sign-ins at one website", (t) => world(t, async (w) => {
  const WAYS = Number(process.env.CBASE_TEST_WAYS) || 60, FIRST = Number(process.env.CBASE_TEST_FIRST) || 1, STEPS = 40, met = { whole: 0, "without storage": 0, "the project's own": 0 };
  let n = 0;
  for (const seed of [...Array.from({ length: WAYS }, (_, i) => FIRST + i), ...ONCE_RED]) {
    const p = await w.project(`way${seed}`), next = lot(seed), pick = (list) => list[Math.floor(next() * list.length)], said = [], open = new Map(), OWN = SITES[0];
    let owns = false, ownIs = false;
    const some = (kind) => { const all = [...open.values()].filter((b) => b.kind === kind); return all.length ? pick(all) : null; };
    const begin = async (kind, name, keeps = true) => {
      if (open.has(name)) return;
      said.push(`(${name})`);
      const b = Object.assign(await w.open(kind === "p" ? p : null, name, { keeps }), { kind, name });
      open.set(name, b);
      if (kind !== "p" || !owns) return;
      for (const site of SITES) {
        const cookieIs = sid(b, site), what = `way ${seed}: ${said.join(", ")}: at ${site} the cookie of ${cookieIs}, the storage of ${tokens(b, site)}`;
        for (const token of tokens(b, site)) {
          if (site === OWN && ownIs) assert.ok(![cookieIs, token].some((v) => v?.startsWith("ws")), `${what}: the project's own website`);
          if (token && cookieIs) assert.ok(token === cookieIs || (token.startsWith("p") && cookieIs.startsWith("p")), what);
          met[cookieIs && token ? (cookieIs.startsWith("p") ? "the project's own" : "whole") : "without storage"]++;
        }
      }
    };
    const signs = async (kind, reads) => { const b = some(kind), site = pick(SITES); if (!b) return; sign(b, site, `${kind}${seed}x${++n}`); said.push(`(${b.name}: ${kind}${seed}x${n} at ${site})`); if (reads) await b.logins.read(); };
    const ends = async (kind, how) => { const b = some(kind); if (!b) return; open.delete(b.name); said.push(`(${b.name})`); await b[how](); };
    const STEPS_THERE_ARE = {
      wsBegins: () => begin("ws", `w${seed}${pick(["a", "b"])}`), wsHelper: () => begin("ws", `w${seed}h${++n}`, false), pBegins: () => begin("p", `p${seed}${pick(["a", "b", "c"])}`), pHelper: () => begin("p", `p${seed}h${++n}`, false),
      wsSigns: () => signs("ws", true), wsSignsUnread: () => signs("ws", false), pSigns: () => signs("p", true), pSignsUnread: () => signs("p", false),
      wsKnown: async () => { const b = some("ws"), site = pick(SITES); if (!b) return; await b.logins.typing(`login.${site}`, { login: true }); sign(b, site, `ws${seed}x${++n}`); await b.logins.typed(`login.${site}`, "signed_in"); },
      pKnown: async () => { const b = some("p"), site = pick(SITES); if (!b || !owns) return; await b.logins.typing(`login.${site}`, { login: true }); sign(b, site, `p${seed}x${++n}`); await b.logins.typed(`login.${site}`, "signed_in"); },
      wsSignsOut: async () => { const b = some("ws"), site = pick(SITES); if (!b) return; b.drop(cookie("sid", "", { domain: `.${site}` })); for (const key of [app(site), frame(site)]) delete b.ls[key]; await b.logins.read(); },
      wsEnds: () => ends("ws", "end"), pEnds: () => ends("p", "end"), pBreaksOff: () => ends("p", "breaksOff"),
      wsBreaksOff: async () => { await readAllLogins(); await ends("ws", "breaksOff"); }, // what nobody has read is the workspace's in both parts
      allowed: () => { owns = ownIs = true; w.allow(p, `login.${OWN}`, "login.example.edu"); }, onlyTheOther: () => { ownIs = false; if (owns) w.allow(p, "login.example.edu"); }, notAllowed: () => { owns = ownIs = false; w.allow(p); },
      restart: async () => { await readAllLogins(); for (const b of open.values()) b.save(); open.clear(); w.restart(); },
      time: () => w.dates.tick(1000),
    };
    for (let i = 0; i < STEPS; i++) { const what = pick(Object.keys(STEPS_THERE_ARE)); said.push(what); await STEPS_THERE_ARE[what](); }
    for (const name of [...open.keys()]) { const b = open.get(name); open.delete(name); await b.end(); }
    await begin("p", `p${seed}last`);
    for (const b of open.values()) await b.end();
    w.allow(p);
  }
  t.diagnostic(`${WAYS} ways of ${STEPS} steps, at one website of a browser that started: ${JSON.stringify(met)}`);
  assert.ok(Object.values(met).every((times) => times > 0), `nothing was compared: ${JSON.stringify(met)}`);
}));

test("(2) one after the other", (t) => world(t, async (w) => {
  const NET = "example.net", look = async (id, name, what, expected) => { const b = await w.open(id, name); assert.deepEqual([sid(b, NET), ...tokens(b, NET)], expected, what); await b.end(); };
  const signs = async (id, name, v) => { const b = await w.open(id, name); sign(b, NET, v); await b.end(); };
  const own = async (name) => { const id = await w.project(name); w.allow(id, "login.example.edu"); return id; };
  await signs(null, "a", "ADA");
  const p = await own("one");
  await look(p, "p1", "the workspace's sign-in comes along, whole", ["ADA", "ADA", "ADA"]);
  const open = await w.open(null, "b");
  sign(open, NET, "BOB");
  await open.logins.read();
  await look(p, "p2", "the workspace has another one, and its browser is still open", ["BOB", null, null]);
  await look(p, "p1", "the same for one that has browsed before", ["BOB", null, null]);
  const q = await w.project("two");
  takeOwned([p, q].map((projectId) => ({ projectId, names: ["login.example.edu"] })));
  await look(q, "q1", "its first login came while that browser was open", ["BOB", null, null]);
  await open.end();
  w.allow(q);
  const r = await own("three");
  await look(r, "r1", "and once it has ended", ["BOB", "BOB", "BOB"]);
  const renews = await w.open(null, "c");
  renews.put(cookie("sid", "BOB", { domain: `.${NET}`, expires: FAR + 1000 }));
  await renews.end();
  await look(r, "r2", "the same value, for longer: nothing is older than it", ["BOB", "BOB", "BOB"]);
  await signs(r, "r1", "OWN");
  await signs(null, "a", "EVE");
  await look(r, "r2", "what it has signed in to stays whole", ["OWN", "OWN", "OWN"]);
  const s = await own("four");
  await look(s, "s1", "", ["EVE", "EVE", "EVE"]);
  await signs(null, "a", "EVE2");
  await w.bring(w.workspace, { cookies: [cookie("sid", "imported", { domain: `.${NET}` })], storage: [LS(`app.${NET}`, "imported")] }, NET);
  await look(s, "s2", "an import into the workspace, whole", ["imported", "imported", null]);
  await look(s, "s1", "also in one that has browsed before", ["imported", "imported", null]);
  await signs(null, "a", "ZOE");
  await look(s, "s2", "until the workspace has another one", ["ZOE", null, null]);
}));

test("(3) while it comes up, and what cannot be cleared", (t) => world(t, async (w) => {
  const NET = "example.net", has = (b) => [sid(b, NET), ...tokens(b, NET)], a = await w.open(null, "a");
  sign(a, NET, "ADA");
  await a.end();
  const p = await w.project("one");
  w.allow(p, "login.example.edu");
  await (await w.open(p, "p")).end();
  const c = await w.open(null, "a"), late = await w.open(p, "p", { before: async () => { sign(c, NET, "BOB"); await c.logins.read(); } });
  assert.deepEqual(has(late), [null, "ADA", "ADA"], "changed after its storage was made ready: no cookies of somebody else beside it");
  await late.end();
  const stuck = await w.open(p, "p", { before: (b) => { b.gate = (method) => { if (method.startsWith("Storage.clearDataFor")) throw new Error("not now"); }; } });
  assert.deepEqual(has(stuck), [null, "ADA", "ADA"], "it could not be cleared");
  stuck.gate = null;
  await stuck.end();
  const next = await w.open(p, "p2");
  assert.deepEqual(has(next), ["BOB", null, null], "and the next one has it");
  await next.end(); await c.end();
}));

test("(4) not allowed any more, and allowed again", (t) => world(t, async (w) => {
  const COM = "example.com", has = (b) => [sid(b, COM), ...tokens(b, COM)], a = await w.open(null, "a");
  sign(a, COM, "ADA");
  await a.end();
  const p = await w.project("one"), both = () => w.allow(p, "login.example.com", "login.example.edu"), other = () => w.allow(p, "login.example.edu");
  both();
  const own = await w.open(p, "p");
  assert.deepEqual(has(own), [null, null, null]);
  sign(own, COM, "OWN");
  await own.end();
  other(); both();
  const eve = await w.open(null, "a");
  sign(eve, COM, "ADA2");
  await eve.end();
  const back = await w.open(p, "p2");
  assert.deepEqual(has(back), ["OWN", "OWN", "OWN"], "set back at once: nothing is lost, and what the workspace does there is nothing to it");
  await back.end();
  other();
  const between = await w.open(p, "p");
  assert.deepEqual(has(between), ["ADA2", null, null], "the workspace's cookies, and nothing of the project's beside them");
  between.ls[app(COM)] = { token: `placeholder-${"ADA2"}` }; // what a page keeps of the one it is signed in as
  both();
  await between.end();
  const last = await w.open(p, "p2");
  assert.deepEqual(has(last), ["OWN", null, null], "nor the other way round");
  await last.end();
  // The project has a sign-in at another website from a browser whose Local Storage nobody keeps. One that began while the project shared has the workspace's there, and its Local Storage becomes the project's.
  const NET = "example.net", at = (b) => [sid(b, NET), ...tokens(b, NET)], ada = await w.open(null, "a");
  sign(ada, NET, "ADA");
  await ada.end();
  const q = await w.project("two");
  w.allow(q, "login.example.edu");
  const helper = await w.open(q, "h", { keeps: false });
  sign(helper, NET, "HER");
  await helper.end();
  w.allow(q);
  const shares = await w.open(q, "q");
  assert.deepEqual(at(shares), ["ADA", "ADA", "ADA"]);
  w.allow(q, "login.example.edu");
  await shares.end();
  const after = await w.open(q, "q2");
  assert.deepEqual(at(after), ["HER", null, null], "the project's sign-in, and nothing of the workspace's beside it");
  await after.end();
}));

test("(6) while browsers of the project are open", (t) => world(t, async (w) => {
  const NET = "example.net", COM = "example.com", has = (b, site) => [sid(b, site), ...tokens(b, site)], signs = async (b, site, v) => { sign(b, site, v); await b.logins.read(); };
  const a = await w.open(null, "a");
  for (const site of [NET, COM]) await signs(a, site, "ADA");
  await a.end();
  const p = await w.project("one"), q = await w.project("two"), scope = { kind: "project", id: p }, both = () => takeOwned([p, q].map((projectId) => ({ projectId, names: ["login.example.edu"] })));
  w.allow(p, "login.example.edu");
  await w.bring(scope, { cookies: [cookie("sid", "imported", { domain: `.${COM}` })], storage: [] }, COM);
  const open = await w.open(p, "p");
  assert.deepEqual(has(open, COM), ["imported", null, null]);
  open.logins.free = () => false; // an agent is in it
  for (const site of [COM, NET]) { open.ls[`https://new.${site}`] = { token: "placeholder-OWN" }; await signs(open, site, "OWN"); } // the first at a host nobody else has been to
  await w.remove(scope, COM);
  const b = await w.open(null, "b");
  await b.logins.typing(`login.${NET}`, { login: true });
  sign(b, NET, "BOB");
  await b.logins.typed(`login.${NET}`, "signed_in");
  await open.end();
  const next = await w.open(p, "p2");
  assert.deepEqual([has(next, COM), has(next, NET)], [["ADA", null, null], ["BOB", null, null]], "an import that was taken out, and a sign-in in the workspace");
  assert.deepEqual([COM, NET].map((site) => next.ls[`https://new.${site}`]), [undefined, undefined]);
  await next.end();
  // `b` has not given back its storage: this one begins with BOB's cookies and ADA's storage, as the workspace's own next browser does, and goes over to the project.
  const shares = await w.open(q, "q");
  assert.deepEqual(has(shares, NET), ["BOB", "ADA", "ADA"]);
  both();
  await shares.end();
  const last = await w.open(q, "q2");
  assert.deepEqual(has(last, NET), ["BOB", null, null], "it brought both into the project");
  await last.end(); await b.end();
}));

test("(7) two browsers of the project at once, and one that breaks off", (t) => world(t, async (w) => {
  const NET = "example.net", ORG = "example.org", has = (b, site) => [sid(b, site), ...tokens(b, site)], a = await w.open(null, "a");
  for (const site of [NET, ORG, "example.com"]) sign(a, site, "ADA");
  await a.end();
  const p = await w.project("one");
  w.allow(p, "login.example.edu");
  const long = await w.open(p, "p"), b = await w.open(null, "b");
  assert.deepEqual([has(long, NET), has(long, ORG)], [["ADA", "ADA", "ADA"], ["ADA", "ADA", "ADA"]]);
  sign(b, NET, "BOB");
  await b.end();
  const short = await w.open(p, "p2");
  assert.deepEqual(has(short, NET), ["BOB", null, null]);
  await short.end();
  // A subagent's profile goes with it: its cookies are kept, and what lies in the folder is of somebody else.
  const helper = await w.open(p, "h", { keeps: false });
  sign(helper, "example.com", "OWN");
  await helper.end();
  const next = await w.open(p, "p2");
  assert.deepEqual(has(next, "example.com"), ["OWN", null, null]);
  await next.end();
  long.ls["https://else.example"] = { token: "placeholder-x" };
  await long.end(); // it began before that, and brings back what the other one had cleared
  const after = await w.open(p, "p3");
  assert.deepEqual([has(after, NET), has(after, ORG)], [["BOB", null, null], ["ADA", "ADA", "ADA"]]);
  sign(after, ORG, "OWN");
  await after.breaksOff(); // nobody has read the cookies of that
  const last = await w.open(p, "p2"), same = await w.open(p, "p3");
  for (const x of [last, same]) { assert.deepEqual(has(x, ORG), ["ADA", null, null], "the storage of a sign-in whose cookies nobody has"); await x.end(); }
}));

/** A table of a LevelDB with one block, as Chromium writes it: `pack` as in Snappy. */
function table(keys, pack = true) {
  const number = (n) => (n < 128 ? [n] : [(n & 127) | 128, ...number(Math.floor(n / 128))]), le = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
  const block = (rows) => {
    let before = Buffer.alloc(0);
    const parts = rows.map(([key, value]) => { let same = 0; while (same < key.length && key[same] === before[same]) same++; before = key; return Buffer.concat([Buffer.from([...number(same), ...number(key.length - same), ...number(value.length)]), key.subarray(same), value]); });
    return Buffer.concat([...parts, le(0), le(1)]);
  };
  const snappy = (raw) => {
    const out = [Buffer.from(number(raw.length))];
    for (let at = 0; at < raw.length;) {
      const from = at >= 4 ? raw.lastIndexOf(raw.subarray(at, at + 4), at - 1) : -1;
      let n = 0;
      if (from >= 0 && at + 4 <= raw.length) while (n < 64 && at + n < raw.length && raw[from + n] === raw[at + n]) n++;
      if (n >= 4) { out.push(Buffer.from([((n - 1) << 2) | 2, (at - from) & 255, (at - from) >> 8])); at += n; } else out.push(Buffer.from([0]), raw.subarray(at, ++at));
    }
    return Buffer.concat(out);
  };
  const stored = (raw) => Buffer.concat([pack ? snappy(raw) : raw, Buffer.from([pack ? 1 : 0]), le(0)]), inner = (k) => Buffer.concat([Buffer.from(k), Buffer.alloc(8, 1)]);
  const data = stored(block(keys.map((k) => [inner(k), Buffer.from("value")]))), index = stored(block([[inner("~"), Buffer.from([...number(0), ...number(data.length - 5)])]])), foot = Buffer.alloc(48);
  Buffer.from([0, 0, ...number(data.length), ...number(index.length - 5)]).copy(foot);
  return Buffer.concat([data, index, foot]);
}

test("(5) the addresses in the files of a profile", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "login-whole-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  let n = 0;
  const profile = (files) => { const dir = path.join(root, `p${++n}`), folder = path.dirname(localStorageFile(dir)); fs.mkdirSync(folder, { recursive: true }); for (const [name, bytes] of Object.entries(files)) fs.writeFileSync(path.join(folder, name), bytes); return dir; };
  const A = "https://app.example.net", B = "http://shop.example.org:8080", F = "https://frame.idp.example/^0https://example.net", keys = ["VERSION", `META:${A}`, `METAACCESS:${B}`, `_${F}\0\x01token`];
  assert.deepEqual(originsIn(profile({ "000003.log": levelDbLog(keys) })).sort(), [B, A, F].sort());
  for (const pack of [false, true]) assert.deepEqual(originsIn(profile({ "000005.ldb": table([...keys].sort(), pack) })).sort(), [B, A, F].sort(), `a table, ${pack ? "packed" : "plain"}`);
  assert.deepEqual(originsIn(profile({ "000003.log": levelDbLog([`META:${A}`, `META:${"x".repeat(40_000)}`, `META:${B}`]) })).sort(), [B, A].sort(), "over two blocks");
  assert.deepEqual(originsIn(profile({ "000003.log": levelDbLog(["META:chrome-extension://abc", "META:file://", "META:https://", "META:https://a.example/way", "META:https://user@b.example", "_nothing"]) })), [], "no website's");
  assert.deepEqual(originsIn(path.join(root, "none")), []);
  // Cut off, or a byte changed, at every place: never an error, and the other file is read all the same.
  for (const [name, whole] of [["000003.log", levelDbLog(keys)], ["000005.ldb", table([...keys].sort())]]) for (let at = 0; at < whole.length; at++) for (const bytes of [whole.subarray(0, at), Buffer.concat([whole.subarray(0, at), Buffer.from([whole[at] ^ 255]), whole.subarray(at + 1)])]) {
    const dir = profile({ [name]: bytes, "000009.log": levelDbLog([`META:https://last.example`]) });
    assert.ok(originsIn(dir).includes("https://last.example"), `${name}, byte ${at}`);
    fs.rmSync(dir, { recursive: true, force: true });
  }
  assert.equal([...leveldbKeys(path.dirname(localStorageFile(profile({ "000003.log": levelDbLog(keys) }))))].length, keys.length);
});
