// What a browser is signed in to while it waits whose that is (electron/server/logins/session.js "THE ONE THING THAT WAITS"), and what becomes of it: in the next browser on its profile, and beside another sign-in that waits as well. The real
// server and its databases, behind a gateway; played browsers whose Local Storage lies in their profiles. That none of it goes where it may not: login-apart.test.js. Cookies and Local Storage of one sign-in: login-whole.test.js.
//   (1) somebody signs in by hand in a project without a sign-in of its own, says "Done", and the browser ends: the next one on the profile is signed in, cookies and Local Storage, and so is the one after it. At a card, with a password a
//       person types, and as long as the gateway is silent; in a chat and in a subagent; after a crash; and also if a start in between broke off, at whatever step. Then it is decided as in one browser: shared, or the project's
//   (2) the workspace has changed meanwhile: a website comes whole from one of the two, the later sign-in as far as it is known
//   (3) two that wait, at the same website: the later sign-in stays, in whatever order they are written down, ended or running, for the project and for the workspace; and a person's import after them. The older one brings its Local Storage nowhere
//   (4) somebody signs in anew at the project's own website: until that browser has given its Local Storage back, the next one has none there, rather than that of the one before
//   (5) the browser tab of a project and a chat of the workspace: the cookie and the Local Storage of the same sign-in, both ways
//   (6) files of a Local Storage that would unpack to more than anybody keeps: read up to a limit, then the profile gives up its Local Storage, and a stock begins anew
//
// Sabotages, each seen red: goOn not called, its differences not undone, `former` left in `ended`, the websites of `hand` not handed on, what is the project's own cleared at the start ⇒ (1); `late` always or never, without what nobody has said anything
// of, or without its Local Storage, `brought` empty, the stocks asked for a profile that goes on ⇒ (2); `newest` not asked in keep, share or reachProjects, or not told of an import, the time of writing in place of signTime, `anew` not handed on, isBehind not asked
// at the end, not all that have ended decided before the first gives back, the cut not behind the one before ⇒ (3); noteChanged in `whole` only for a new copy ⇒ (4); `stocks` out of userBrowserTarget ⇒ (5); `spend` empty, without the bytes of a key or without the
// files, TooMuch swallowed as one broken block or taken for "nothing there", `inStock` without NOBODY, or stockRows without the question for it ⇒ (6).
//
// Run:  node --test --test-reporter=tap server/backend/test/login-goes-on.test.js
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { DIRS } from "../electron/server/app-state.js";
import { chatBrowserTarget, userBrowserTarget } from "../electron/server/devtools/user-browser.js";
import { initLogins, siteDataDir, workspaceProfiles } from "../electron/server/logins/forget.js";
import { READ_MAX, leveldbKeys } from "../electron/server/logins/leveldb-keys.js";
import { HOLD_MS, beginLogins, loginsOf, readAllLogins } from "../electron/server/logins/session.js";
import { originsIn } from "../electron/server/logins/site-data.js";
import * as stock from "../electron/server/logins/stock.js";
import * as store from "../electron/server/store.js";
import { FiledBrowser, cookie as short, levelDbLog, localStorageFile } from "./login-browser.mjs";
import { LS, world as importWorld } from "./login-import-world.mjs";
import { json, makeChat } from "./server-harness.mjs";

const FAR = Math.floor(Date.now() / 1000) + 300 * 86_400, NET = "example.net", HOST = `app.${NET}`, ORG = "example.org";
/** One sign-in: a cookie, and the same value in Local Storage. */
const sign = (b, v, site = NET) => { b.put(short("sid", v, { domain: `.${site}`, expires: FAR })); b.ls[`https://app.${site}`] = { token: v }; };
/** `[whose cookie, whose Local Storage]` */
const who = (b, site = NET) => [[...b.jar.values()].find((c) => c.name === "sid" && c.domain === `.${site}`)?.value.slice(12) ?? null, b.ls[`https://app.${site}`]?.token.replace("placeholder-", "") ?? null];
let n = 0;
const profileOf = (name = `g${++n}`) => path.join(DIRS.data, "browser-profiles", `chat-${name}`);

async function world(t, fn) {
  const before = process.env.CBASE_CONTAINER;
  process.env.CBASE_CONTAINER = "1";
  beginLogins();
  try {
    await importWorld(async (iw) => {
      const dates = t.mock.timers, allowed = new Map();
      dates.enable({ apis: ["Date"], now: Date.now() });
      const say = async () => assert.equal((await json(`${iw.base}/api/login-gate/owned`, { method: "PUT", body: JSON.stringify({ projects: [...allowed].map(([projectId, names]) => ({ projectId, names })) }) })).status, 200);
      const allow = (id, ...names) => { if (names.length) allowed.set(id, names); else allowed.delete(id); return say(); };
      /** Starts a browser, or breaks it off at the `at`th question. A Chromium that has written nothing leaves its files as they were. */
      const start = async (projectId, profile = profileOf(), { keeps = true, at = 0, during = null, logins = loginsOf({ workspaceId: iw.ws.id, projectId, profile, stocks: workspaceProfiles(iw.ws.id), keeps }) } = {}) => {
        await logins.prepare();
        const b = Object.assign(new FiledBrowser(profile), { logins }), had = JSON.stringify(b.ls), save = () => { if (JSON.stringify(b.ls) !== had) b.save(); };
        let asked = 0;
        if (at) b.gate = () => { if (++asked >= at) throw new Error("gone"); };
        if (during) b.gate = () => during(++asked);
        try { await logins.start(b); if (during) b.gate = null; } catch (e) { assert.equal(e.message, "gone"); save(); await logins.over(); return null; }
        return Object.assign(b, { end: async () => { await logins.end(); save(); await logins.over(); }, crash: async () => { await logins.read(); save(); await logins.over(); } });
      };
      const restart = () => { beginLogins(); stock.closeStock(); initLogins(DIRS.data); };
      /** Whose sign-in a new browser of this place has. */
      const look = async (id, site) => { const b = await start(id), is = who(b, site); await b.end(); return is; };
      await say();
      await fn({ ...iw, dates, say, allow, start, restart, look, open: (target) => start(null, target.profileDir, { logins: target.logins }) });
    }, { browserOn: (profile) => new FiledBrowser(profile), stocks: (id) => workspaceProfiles(id), always: { "x-cbase-public-host": "cbase.example" } });
  } finally { if (before === undefined) delete process.env.CBASE_CONTAINER; else process.env.CBASE_CONTAINER = before; }
}
const WAITS = {
  "at a card": { before: () => {}, signs: async (b, v) => { b.logins.asked(HOST); sign(b, v); await b.logins.settled(HOST, true); } },
  typed: { before: () => {}, signs: async (b, v) => { await b.logins.typing(HOST, { login: false }); sign(b, v); await b.logins.typed(HOST, "signed_in"); } },
  // Saved for that website it would be nobody's: whether it is the workspace's sign-in or a new one nobody has said (README.md "Beginning and end").
  "the gateway is silent": { before: (w) => w.restart(), signs: async (b, v) => sign(b, v), saved: "login.example.edu" },
};
const DECIDED = {
  shared: async (w) => { w.dates.tick(HOLD_MS); await w.say(); await readAllLogins(); },
  "the project's": async (w, p, site = HOST) => { await w.allow(p, site); await readAllLogins(); },
};

test("(1) the next browser on the profile goes on signed in", (t) => world(t, async (w) => {
  let steps = 0;
  for (const [how, { before, signs, saved }] of Object.entries(WAITS)) for (const [end, keeps] of [["end", true], ["crash", true], ["end", false]]) for (const [whose, decide] of Object.entries(DECIDED)) {
    const p = await w.project(`${++n}`), profile = profileOf(), what = `${how}, ${end}${keeps ? "" : ", a subagent's"}, ${whose}`, v = `ADA${n}`;
    before(w);
    const a = await w.start(p, profile, { keeps });
    await signs(a, v);
    await a[end]();
    for (const nth of ["the next one", "and the one after it"]) {
      const b = await w.start(p, profile, { keeps });
      assert.deepEqual(who(b), [v, v], `${what}: ${nth}`);
      assert.deepEqual([await w.look(p), await w.look(null)].map(([c]) => c === v), [false, false], `${what}: somebody else has it by now`);
      await b.end();
    }
    const last = await w.start(p, profile, { keeps });
    last.put(short("later", v, { domain: `.${NET}`, expires: FAR }));
    await decide(w, p, saved);
    assert.deepEqual([`proj:${p}`, w.w].map((place) => stock.cookiesOf(place).some((r) => r.cookie.value === `placeholder-${v}`)), whose === "shared" ? [false, true] : [true, false], what);
    last.ls["https://beside.example"] = { token: v };
    await last.end();
    assert.deepEqual([(await w.look(p))[0], stock.cookiesOf(whose === "shared" ? w.w : `proj:${p}`).filter((r) => r.cookie.value === `placeholder-${v}`).length], [v, 2], `${what}: with what came after it`);
    if (keeps) assert.deepEqual(await w.look(whose === "shared" ? null : p), [v, v], `${what}: and the Local Storage of it`);
    if (whose !== "shared") await w.allow(p);
  }
  for (let at = 1; ; at++) {
    const p = await w.project(`${++n}`), profile = profileOf(), a = await w.start(p, profile);
    await WAITS.typed.signs(a, `EVE${at}`);
    await a.end();
    const through = await w.start(p, profile, { at }), b = through ?? await w.start(p, profile);
    assert.deepEqual(who(b), [`EVE${at}`, `EVE${at}`], `the start before it broke off at question ${at}`);
    await b.end();
    if (through) { steps = at - 1; break; }
  }
  t.diagnostic(`a start broke off at each of ${steps} steps`);
  assert.ok(steps >= 3);
  // Saved for the project just while the next one starts, at whatever step: both of them hear of it.
  for (let at = 1; at <= steps; at++) for (const [name, ends] of [["saved", false], ["saved, and everything is read at once", true]]) {
    const p = await w.project(`${++n}`), profile = profileOf(), a = await w.start(p, profile), v = `SUE${n}`, what = `${name} at question ${at}`;
    await WAITS.typed.signs(a, v);
    await a.end();
    const b = await w.start(p, profile, { during: async (asked) => { if (asked !== at) return; await w.allow(p, HOST); if (ends) await a.logins.settle(); } });
    await readAllLogins();
    assert.deepEqual([who(b), stock.cookiesOf(`proj:${p}`).filter((r) => r.cookie.name === "sid").map((r) => r.cookie.value)], [[v, v], [`placeholder-${v}`]], what);
    b.put(short("later", v, { domain: `.${NET}`, expires: FAR }));
    await b.end();
    assert.deepEqual([(await w.look(p))[0], stock.cookiesOf(`proj:${p}`).filter((r) => r.cookie.value === `placeholder-${v}`).length, JSON.stringify([stock.cookiesOf(w.w)]).includes(v)], [v, 2, false], what);
    await w.allow(p);
  }
}));

test("(2) the workspace has changed meanwhile", (t) => world(t, async (w) => {
  const old = await w.start(null);
  for (const site of [NET, ORG]) sign(old, "OLD", site);
  await old.end();
  const MEANWHILE = {
    "somebody signed in there with a login of the vault": [["BOB", null], async () => { const c = await w.start(null); await c.logins.typing(HOST, { login: true }); sign(c, "BOB"); await c.logins.typed(HOST, "signed_in"); await c.end(); }],
    "a person imported the website": [["imported", "imported"], () => w.bring(w.workspace, { cookies: [short("sid", "imported", { domain: `.${NET}`, expires: FAR })], storage: [LS(HOST, "imported")] }, NET)],
    "nobody said anything of a sign-in": [["ADA", "ADA"], async () => { const c = await w.start(null); sign(c, "CAR"); await c.end(); }],
    "at another website": [["ADA", "ADA"], async () => { const c = await w.start(null); sign(c, "DAN", ORG); await c.end(); }],
  };
  for (const [what, [expected, happens]] of Object.entries(MEANWHILE)) {
    const p = await w.project(`${++n}`), profile = profileOf(), a = await w.start(p, profile);
    await WAITS.typed.signs(a, "ADA");
    a.put(short(`beside${n}`, "ADA", { domain: `.${ORG}`, expires: FAR })); // changed too, and nobody signed in there
    await a.end();
    w.dates.tick(1000);
    await happens();
    const b = await w.start(p, profile);
    assert.deepEqual(who(b), expected, what);
    if (what === "at another website") assert.deepEqual([who(b, ORG)[0], b.has().includes(`beside${n}=ADA`)], ["DAN", false], "whole from the workspace, which has the newer one as far as anybody knows");
    w.dates.tick(HOLD_MS);
    await readAllLogins();
    await b.end();
    assert.equal((await w.look(null))[0], expected[0], `${what}: and that is what the workspace has`);
  }
}));

test("(3) two sign-ins that wait, and the later one stays", (t) => world(t, async (w) => {
  for (const [whose, decide] of Object.entries(DECIDED)) for (const silent of [false, true]) for (const ended of ["the older", "the older, and another browser goes on with its profile", "the later", "both", "none"]) for (const swapped of [false, true]) {
    const p = await w.project(`${++n}`), what = `${whose}, ${ended} ended${silent ? ", the gateway was silent" : ""}${swapped ? ", the other one began first" : ""}`, v = `BOB${n}`;
    if (silent) w.restart();
    const [x, y] = [await w.start(p), await w.start(p)], b = swapped ? x : y;
    let a = swapped ? y : x;
    await WAITS.typed.signs(a, "ADA");
    w.dates.tick(60_000);
    await WAITS.typed.signs(b, v);
    if (ended.startsWith("the older") || ended === "both") await a.end();
    if (ended.startsWith("the older,")) a = await w.start(p, a.profile);
    if (["the later", "both"].includes(ended)) await b.end();
    w.dates.tick(1000);
    await decide(w, p);
    const place = whose === "shared" ? w.w : `proj:${p}`, kept = () => stock.cookiesOf(place).filter((r) => r.cookie.domain === `.${NET}`).map((r) => r.cookie.value.slice(12));
    assert.deepEqual(kept(), [v], what);
    // The older one goes on, and ends last.
    if (whose !== "shared" && !["the older", "both"].includes(ended)) { a.put(short("sid", "ADA2", { domain: `.${NET}`, expires: FAR })); await a.logins.read(); assert.deepEqual(kept(), [v], `${what}: renewed in the older one`); }
    if (!["the later", "both"].includes(ended)) await b.end();
    if (!["the older", "both"].includes(ended)) await a.end();
    const [has, token] = await w.look(whose === "shared" ? null : p);
    assert.ok(has === v && [v, null].includes(token), `${what}: the next browser has the cookie of ${has} and the Local Storage of ${token}`);
    await w.allow(p);
  }
  // An import after a sign-in that waits.
  for (const kind of ["workspace", "project"]) for (const ends of [true, false]) {
    const p = await w.project(`${++n}`), a = await w.start(p), v = `imp${n}`, what = `an import into the ${kind}, ${ends ? "ended" : "running"}`;
    await WAITS.typed.signs(a, "ADA");
    if (ends) await a.end();
    w.dates.tick(60_000);
    await w.bring(kind === "project" ? { kind, id: p } : w.workspace, { cookies: [short("sid", v, { domain: `.${NET}`, expires: FAR })], storage: [LS(HOST, v)] }, NET);
    w.dates.tick(HOLD_MS);
    await readAllLogins();
    if (!ends) await a.end();
    assert.deepEqual(await w.look(p), [v, v], what);
  }
  // Somebody signs in in the workspace after it, and then the project gets a login of its own for another website: no copy of the older one.
  const p = await w.project(`${++n}`), a = await w.start(p), c = await w.start(null);
  await WAITS.typed.signs(a, "ADA");
  w.dates.tick(60_000);
  await c.logins.typing(HOST, { login: true });
  sign(c, "CAR");
  await c.logins.typed(HOST, "signed_in");
  await w.allow(p, "login.example.edu");
  await readAllLogins();
  assert.deepEqual(stock.cookiesOf(`proj:${p}`).map((r) => r.cookie.value), []);
  await a.end();
  await c.end();
  assert.equal((await w.look(p))[0], "CAR");
  // Written down late, and the workspace gets its later one even later: the copy ends all the same, and the browser it came from does not begin it anew.
  const [q, r] = [await w.project(`${++n}`), await w.project(`${++n}`)], [d, e] = [await w.start(q), await w.start(r)];
  await WAITS.typed.signs(d, "ADA");
  w.dates.tick(60_000);
  await WAITS.typed.signs(e, "BOB");
  w.dates.tick(60_000);
  await w.allow(q, "login.example.edu");
  await readAllLogins();
  assert.deepEqual(stock.cookiesOf(`proj:${q}`).map((x) => x.cookie.value), ["placeholder-ADA"]);
  w.dates.tick(HOLD_MS);
  await readAllLogins();
  d.put(short("sid", "ADA2", { domain: `.${NET}`, expires: FAR }));
  await d.end();
  await e.end();
  assert.deepEqual([stock.cookiesOf(`proj:${q}`).map((x) => x.cookie.value), (await w.look(q))[0]], [[], "BOB"]);
}));

test("(4) signed in anew at the project's own website, in a browser that is still open", (t) => world(t, async (w) => {
  const p = await w.project("one"), signs = async (b, v) => { await b.logins.typing(HOST, { login: true }); sign(b, v); await b.logins.typed(HOST, "signed_in"); };
  await w.allow(p, HOST);
  const a = await w.start(p);
  await signs(a, "ADA");
  await a.end();
  assert.deepEqual(await w.look(p), ["ADA", "ADA"]);
  const b = await w.start(p);
  await signs(b, "BOB");
  assert.deepEqual(await w.look(p), ["BOB", null]);
  await b.end();
  assert.deepEqual(await w.look(p), ["BOB", "BOB"]);
}));

test("(5) the browser tab of a project and a chat of the workspace", (t) => world(t, async (w) => {
  const p = await w.project("one"), chat = await makeChat(w.base, w.ws.id), tab = () => w.open(userBrowserTarget({ project: store.getProject(p) })), ofWorkspace = () => w.open(chatBrowserTarget(store.getChat(chat.id)));
  const a = await tab();
  sign(a, "ADA");
  await a.end();
  w.dates.tick(5_000);
  const b = await ofWorkspace();
  assert.deepEqual(who(b), ["ADA", "ADA"]);
  sign(b, "BOB");
  await new Promise((r) => { const at = fs.statSync(localStorageFile(b.profile)).mtimeMs; const look = () => (Date.now(), fs.writeFileSync(path.join(DIRS.data, "clock"), "x"), fs.statSync(path.join(DIRS.data, "clock")).mtimeMs > at + 2 ? r() : setImmediate(look)); look(); }); // the files are compared by their time
  await b.end();
  const c = await tab();
  assert.deepEqual(who(c), ["BOB", "BOB"]);
  await c.end();
}));

/** A table of a LevelDB that is small and unpacks to `size` bytes of tiny keys; its index names that one block `times` over. */
function bomb(size, times) {
  const number = (x) => (x < 128 ? [x] : [(x & 127) | 128, ...number(Math.floor(x / 128))]), copies = Math.floor((size - 1) / 64), body = Buffer.alloc(copies * 3);
  for (let i = 0; i < copies; i++) { body[i * 3] = (63 << 2) | 2; body[i * 3 + 1] = 1; }
  const block = Buffer.concat([Buffer.from([...number(1 + copies * 64), 0, 0]), body]), data = Buffer.concat([block, Buffer.from([1, 0, 0, 0, 0])]);
  const handle = Buffer.from([...number(0), ...number(block.length)]), index = Buffer.concat([...Array(times).fill(Buffer.concat([Buffer.from([0, 1, handle.length, 65]), handle])), Buffer.alloc(4)]), foot = Buffer.alloc(48);
  Buffer.from([0, 0, ...number(data.length), ...number(index.length)]).copy(foot);
  return Buffer.concat([data, index, Buffer.alloc(5), foot]);
}
/** One long key, and entries that each begin with all of it. */
function longKeys(length, times) {
  const number = (x) => (x < 128 ? [x] : [(x & 127) | 128, ...number(Math.floor(x / 128))]);
  const block = Buffer.concat([Buffer.from([0, ...number(length), 0]), Buffer.alloc(length, 97), ...Array(times).fill(Buffer.from([...number(length), 0, 0])), Buffer.alloc(4)]);
  const data = Buffer.concat([block, Buffer.alloc(5)]), handle = Buffer.from([...number(0), ...number(block.length)]), index = Buffer.concat([Buffer.from([0, 1, handle.length, 65]), handle, Buffer.alloc(4)]), foot = Buffer.alloc(48);
  Buffer.from([0, 0, ...number(data.length), ...number(index.length)]).copy(foot);
  return Buffer.concat([data, index, Buffer.alloc(5), foot]);
}

const folderOf = (profile) => path.dirname(localStorageFile(profile));
const leave = (profile, files) => { fs.mkdirSync(folderOf(profile), { recursive: true }); for (const [name, bytes] of Object.entries(files)) fs.writeFileSync(path.join(folderOf(profile), name), bytes); return profile; };
test("(6) files that would unpack to more than anybody keeps", () => { // without a server: this holds up its process
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-login-files-")), folder = () => path.join(root, `${++n}`);
  try {
    const good = { "000003.log": levelDbLog([`META:https://${HOST}`]) };
    // Counted, not timed: every key costs, and so does every byte, however often it is unpacked. More than so many keys are never seen.
    for (const [what, files] of Object.entries({
      "one block, named once": { "000005.ldb": bomb(60 << 20, 1) }, "a small block, named over and over": { "000005.ldb": bomb(1 << 20, 5_000) }, "one long key in front of every entry": { "000005.ldb": longKeys(1 << 20, 100_000) },
      "many files": Object.fromEntries(Array.from({ length: 2_100 }, (_, i) => [`${i}.ldb`, Buffer.alloc(0)])),
    })) {
      const dir = leave(folder(), { ...good, ...files });
      let keys = 0, bytes = 0, over = false;
      try { for (const k of leveldbKeys(folderOf(dir))) { keys++; bytes += k.length; if (keys > READ_MAX / 100 || bytes > 2 * READ_MAX) break; } } catch (e) { over = e.code === "TOO_MUCH"; }
      assert.ok(over, `${what}: ${keys} keys, ${bytes} bytes of them, and no end`);
      assert.equal(originsIn(dir), null, `${what}: not known, which is not "nothing there"`);
    }
    // What somebody really has: many websites with a lot in each of them.
    const much = leave(folder(), Object.fromEntries(Array.from({ length: 10 }, (_, f) => [`00001${f}.log`, levelDbLog([...Array.from({ length: 2_000 }, (_, i) => `_https://shop${f}x${i}.example\0key`), `_https://big.example\0${"v".repeat(2 << 20)}`])])));
    assert.equal(originsIn(much).length, 20_001);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("(6) and what becomes of the profile, and of the stock", (t) => world(t, async (w) => {
  // At rest in the profile of a project's chat, and the workspace has a new cookie: it gives up its Local Storage, and starts with the cookies.
  const p = await w.project("one"), profile = profileOf();
  await w.allow(p, "login.example.edu");
  const a = await w.start(p, profile);
  sign(a, "ADA");
  await a.end();
  leave(profile, { "000099.ldb": bomb(60 << 20, 1) });
  const other = await w.start(null);
  sign(other, "NEW", ORG);
  await other.end();
  const b = await w.start(p, profile);
  assert.deepEqual([who(b), who(b, ORG)[0], fs.existsSync(path.join(folderOf(profile), "000099.ldb"))], [["ADA", null], "NEW", false]);
  await b.end();
  // In a stock: nobody can say for which addresses there is something, and a person replaces a website. It begins anew, with what the next browser of the place gives back.
  const [own, shared] = workspaceProfiles(w.ws.id), scope = { kind: "project", id: p };
  await w.bring(scope, { cookies: [], storage: [LS(HOST, "imported")] }, NET);
  const deep = await w.start(p);
  deep.ls[`https://deep.${NET}`] = { token: "OLD" }; // an address nobody knows but from the files
  await deep.end();
  for (const dir of [own, shared, siteDataDir(p)]) leave(dir, { "000099.ldb": bomb(60 << 20, 1) });
  await w.bring(scope, { cookies: [], storage: [LS(HOST, "again")] }, NET);
  for (const [id, dir, has] of [[p, siteDataDir(p), { [`https://${HOST}`]: { token: "placeholder-again" } }], [null, shared, {}]]) {
    const c = await w.start(id);
    assert.deepEqual(c.ls, has, "it comes out of nobody's stock");
    sign(c, "ZOE", "example.edu");
    await c.end();
    assert.deepEqual([fs.existsSync(path.join(folderOf(dir), "000099.ldb")), await w.look(id, "example.edu")], [false, ["ZOE", "ZOE"]]);
  }
}));
