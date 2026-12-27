// Whose sign-ins a browser has, from its start to its end, against the state of the gateway (electron/server/logins/session.js). The real server and its database, browsers that only keep
// cookies: with real ones, login-lines.test.js; the rules on their own, login-rules.test.js; the gateway's half, server/gateway/vault-owned.test.js.
//   (1) PUT /api/login-gate/owned takes the whole state or nothing; hosts become websites
//   (2) unknown is not empty: behind a gateway a project's browser gives nothing to the workspace before the state was said in this run; what waits is not lost, also of a browser that has ended, up to a cap.
//       To fill one, the state from before is good enough. A workspace's browser never waits, nor does a project's that had a login of its own, and without a gateway nobody does. A gateway that says nothing is named in the log, once
//   (3) a website becomes the project's own while its browser runs: what that has of the workspace's there goes nowhere, and is not taken for a sign-out; a switch that is set back loses nothing
//   (4) signed in by hand in a project without a login of its own, and saved for it in time, however it ended: everything of that browser since then is the project's, also of one that has ended. Not saved: the workspace's, when the
//       time is over. A login of the vault waits for nothing. That everything of a project with a login of its own stays there: login-apart.test.js
//   (5) signed out in one browser: another one does not bring it back, neither with what it still has nor with a value that was refreshed meanwhile; a new sign-in does
//   (6) removed by a person: a browser from before brings nothing of it back, one from after does, and so does a new sign-in
//   (7) many websites of one project, and each of them is its own; more projects than the gateway could say: one that is not in the list counts as one that has a login of its own
//   (8) a browser that does not say what it has, a line that is locked, a stock that fails: nothing changes, nothing is lost, nobody is signed out, and no log line has a name or a value
//   (9) a deleted project: its browser writes nothing any more
//  (10) Local Storage as files, against what is due: from a stock that is ahead comes all of it, even over a fresher one, and nothing from one that is behind; what nobody has done yet the browser does
//  (11) the server does it by itself: every two minutes, and at its start it knows nothing of what a gateway said to the one before
//  (12) as (5), however often the website renews the sign-in in the other browser, also when somebody has signed in anew elsewhere meanwhile; signed in again in that browser counts
//  (13) a browser with an old sign-in neither ends the newer one of another browser nor puts the old value back
//  (14) a card nobody answers holds a browser up for 15 minutes; "Done" and "Start anew" are signs of a sign-in by hand like the others. A workspace's browser waits for nothing
//  (15) which of the two a website comes from: whole from the project once its browsers have changed it, until somebody signs in there in the workspace; and what began before a sign-in says nothing about it, on either side. The
//       project's own website is only its own. A copy without anything in it goes after the time a sign-out counts
//  (16) not allowed for the project any more: browsers that run stay the project's, the next ones share, and nothing of before goes along. Set back it is there again, after 30 days it is gone
//  (17) a deleted project's Local Storage goes to nobody, and that of a profile nobody has written down neither
//  (18) what is due is not forgotten before the project's folder has done it; who is behind what was forgotten gives up its Local Storage, once
//  (19) at the start the profiles of an older version are written down, once; those at rest lose their cookies, but for what is still to be read and a person's own
//
// Sabotages, each seen red: beginLogins or the interval out of server.js ⇒ (11); standingOf in `undecided` not asked, "shares" in place of "unknown", `ended` out of nowOwned, makeRoom without its loop, the line of `unsaid` out ⇒ (2);
// `began` ignored, "mixed" as "new" or the other way round, the line with `stay.push` out of keep ⇒ (3); `held` not asked, or never over, "own" in goApart always false, `hand` kept after a login of the vault or dropped though
// something was typed by hand, a code taken for a sign-in of its own ⇒ (4); the comparison with `gone`, `fresh` out of it ⇒ (5); the line with `cuts` ⇒ (6); the list not whole taken for whole, the websites of a project cut off at 200 ⇒ (7); the list not asked in readCookies, `last`
// set to an empty state on an error ⇒ (8); `there` not asked ⇒ (9); `whole`, `chore >= at` out of site-data.js ⇒ (10); wholeState always true, a limit of 100 for the id ⇒ (1);
// `out` not kept, the time of the last reading in place of the start, `got` not set ⇒ (12); valueAt not asked, for the end or for the renewal ⇒ (13); startAnew without its hold ⇒ (14); reachProjects not
// called, `cuts` not asked in keep, a first change written alone, copiesOf not asked in fillOf ⇒ (15); `apart` as the project stands now, projectsNoLongerApart empty ⇒ (16); rowOf with the workspace for an unknown profile ⇒ (17); sweepStock without the stocks, `chore >= swept` always
// true, `at` 0 in place of `swept` ⇒ (18); takeProfiles never, always, or beside a project's folder, dropLeftCookies empty, without `seededAt` or for every profile ⇒ (19).
import assert from "node:assert/strict";
import test from "node:test";
import { OWNED_MAX } from "../electron/server/logins/apart.js";
import { HOLD_MS, READ_MS, WAITING_MAX, beginLogins, loginsOf, readAllLogins } from "../electron/server/logins/session.js";
import { byHandProfile, initLogins, siteDataDir, sweepLogins, workspaceProfiles } from "../electron/server/logins/forget.js";
import { lineOf } from "../electron/server/logins/site-data.js";
import * as stock from "../electron/server/logins/stock.js";
import * as store from "../electron/server/store.js";
import { DIRS } from "../electron/server/app-state.js";
import { chatBrowserTarget } from "../electron/server/devtools/user-browser.js";
import { LIMITS } from "../../gateway/vault-contract.js";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Browser, cookie } from "./login-browser.mjs";
import { json, makeProject, makeWorkspace, ok, waitFor, withServer } from "./server-harness.mjs";

let n = 0;
async function world(fn) {
  await withServer(async ({ base, wsPath }) => {
    const ws = await makeWorkspace(base, "LS", wsPath);
    const w = `ws:${ws.id}`;
    stock.setSeeded(w); // nothing from an older version here
    const project = async (name) => (await makeProject(base, ws.id, path.join(wsPath, name), name)).id;
    /** Starts a browser of the workspace or of a project; `end` closes it. */
    const start = async (projectId = null) => {
      const browser = new Browser();
      const logins = loginsOf({ workspaceId: ws.id, projectId, profile: path.join(DIRS.data, "browser-profiles", `test-${++n}`) });
      await logins.prepare();
      await logins.start(browser);
      return Object.assign(browser, { logins, end: async () => { await logins.end(); await logins.over(); } });
    };
    const kept = (place) => stock.cookiesOf(place).map((r) => `${r.cookie.name}=${r.cookie.value.slice(12)}`).sort();
    const owned = (projects) => json(`${base}/api/login-gate/owned`, { method: "PUT", body: JSON.stringify({ projects }) });
    const own = async (projectId, ...names) => { assert.deepEqual(await owned(projectId ? [{ projectId, names }] : []), { status: 200, body: { ok: true } }); await readAllLogins(); };
    await fn({ base, ws, w, project, start, kept, owned, own });
  });
}
/** As behind a gateway that has not said anything yet. */
async function behindGateway(fn) {
  const before = process.env.CBASE_CONTAINER;
  process.env.CBASE_CONTAINER = "1";
  beginLogins();
  try { await fn(); } finally { if (before === undefined) delete process.env.CBASE_CONTAINER; else process.env.CBASE_CONTAINER = before; }
}
const db = (sql) => { const other = new DatabaseSync(path.join(DIRS.data, "logins", "stock.db"), { timeout: 5_000 }); try { other.exec(sql); } finally { other.close(); } };
/** What was logged during `fn`. */
async function logged(fn) {
  const lines = [], names = ["log", "warn", "error"], prior = names.map((k) => console[k]);
  for (const k of names) console[k] = (...a) => lines.push(a.map(String).join(" "));
  try { await fn(); } finally { names.forEach((k, i) => { console[k] = prior[i]; }); }
  return lines.filter((l) => l.includes("[logins]"));
}

test("(1) the state of the gateway: whole or not at all, hosts become websites", () => world(async ({ base, project, owned, own }) => {
  const p = await project("one"), q = await project("two");
  await own(p, "login.shop.example.co.uk", "www.example.com", "example.com", "localhost", "192.0.2.7");
  assert.deepEqual(store.ownedLogins(p), ["192.0.2.7", "example.co.uk", "example.com", "localhost"]);
  for (const wrong of [undefined, null, {}, "x", [null], [{ projectId: p }], [{ names: [] }], [{ projectId: 7, names: [] }], [{ projectId: p, names: "example.com" }], [{ projectId: p, names: ["https://example.com"] }], [{ projectId: p, names: [""] }], [{ projectId: p, names: [] }, 5]]) {
    const r = await owned(wrong);
    assert.deepEqual([r.status, r.body.code, store.ownedLogins(p).length], [400, "BODY", 4], JSON.stringify(wrong));
  }
  assert.equal((await json(`${base}/api/login-gate/owned`)).status, 405);
  // An id only the gateway knows, as long as it lets one be: the others hear of theirs all the same.
  assert.equal((await owned([{ projectId: "x".repeat(LIMITS.id), names: ["example.com"] }, { projectId: p, names: ["example.org"] }])).status, 200);
  assert.deepEqual(store.ownedLogins(p), ["example.org"]);
  assert.equal((await owned([{ projectId: "nobody", names: ["example.com"] }, { projectId: q, names: ["example.org"] }])).status, 200);
  assert.deepEqual([store.ownedLogins(p), store.ownedLogins(q)], [[], ["example.org"]], "what is not in it ends");
}));

test("(2) unknown is not empty", () => world(async ({ w, project, start, kept, own }) => {
  const p = await project("one"), q = await project("two"), other = cookie("other", "one", { domain: ".example.org" }), edu = (name, v) => cookie(name, v, { domain: ".example.edu" });
  await own(p, "example.com");
  stock.saveCookies(`proj:${p}`, { put: [cookie("sid", "mine")] });
  stock.saveCookies(w, { put: [cookie("sid", "shared"), other] });
  await behindGateway(async () => {
    const a = await start(q), b = await start(q), mine = await start(p), space = await start();
    assert.deepEqual([a.has(), mine.has(), space.has()], [["other=one", "sid=shared"], ["other=one", "sid=mine"], ["other=one", "sid=shared"]], "filled with what was said last");
    a.put(cookie("sid", "new")); a.drop(other);
    b.put(edu("b"));
    mine.put(cookie("sid", "newer"));
    space.put(cookie("space", "one", { domain: ".example.net" }));
    await readAllLogins();
    assert.deepEqual([kept(w), kept(`proj:${p}`), kept(`proj:${q}`)], [["other=one", "sid=shared", "space=one"], ["sid=newer"], []], "it waits, but where it is certain: a workspace's browser, and a project that had a login of its own");
    b.put(edu("b", "two"));
    await b.end();
    await readAllLogins();
    assert.deepEqual(kept(w), ["other=one", "sid=shared", "space=one"]);
    await own(p, "example.com");
    assert.deepEqual([kept(w), kept(`proj:${q}`)], [["b=two", "sid=new", "space=one"], []], "nothing of what waited is lost");
    a.put(cookie("sid", "last"));
    for (const s of [a, mine, space]) await s.end();
    assert.deepEqual(kept(w), ["b=two", "sid=last", "space=one"]);
  });
  // What waited is the project's when the gateway names it.
  await behindGateway(async () => {
    const a = await start(q);
    a.put(cookie("sid", "ofTwo"), edu("edu"));
    await a.end();
    await own(q, "example.net");
    assert.deepEqual([kept(w), kept(`proj:${q}`)], [["b=two", "sid=last", "space=one"], ["b=two", "edu=one", "sid=ofTwo"]], "each website whole, as that browser had it");
  });
  await own(null);
  // Too much waits: the one that ended first loses, and only as much as is needed.
  const r = await project("three");
  await behindGateway(async () => {
    const first = await start(r), second = await start(r);
    first.put(cookie("lost"));
    second.put(...Array.from({ length: WAITING_MAX }, (_, i) => cookie("many", "x", { path: `/${i}` })));
    const lines = await logged(async () => { await first.end(); await second.end(); });
    const old = lines.filter((l) => l.includes("rolled out")); // two have ended, and it is said once: a gateway that is too old never says it
    assert.deepEqual([old.length, lines.length, /lost|placeholder/.test(lines.join().replace("are lost", ""))], [1, 2, false]);
    await own(null);
    const have = new Set(kept(w));
    assert.deepEqual([have.has("many=x"), have.has("lost=one")], [true, false]);
  });
  // Without a gateway nobody waits for one.
  beginLogins();
  const alone = await start(r);
  alone.put(cookie("alone", "one", { domain: ".example.net" }));
  await alone.end();
  assert.ok(kept(w).includes("alone=one"));
}));

test("(3) a website becomes the project's own while its browser runs", () => world(async ({ w, project, start, kept, own }) => {
  const p = await project("one"), c = cookie("sid", "shared");
  await own(null);
  stock.saveCookies(w, { put: [c] });
  const a = await start(p);
  await own(p, "www.example.com");
  a.put(cookie("sid", "refreshed"), cookie("more"));
  await readAllLogins();
  await own(null); // and back: in between somebody may have signed in for the project
  a.put(cookie("sid", "between"));
  await readAllLogins();
  assert.deepEqual(kept(w), ["sid=shared"]);
  await own(p, "www.example.com");
  a.drop(c);
  await a.end();
  assert.deepEqual([kept(w), kept(`proj:${p}`)], [["sid=shared"], []], "whose this is, nobody knows");

  const b = await start(p);
  assert.deepEqual(b.has(), [], "the workspace's sign-in does not come into the next one");
  b.put(cookie("sid", "mine"));
  await readAllLogins();
  assert.deepEqual([kept(w), kept(`proj:${p}`)], [["sid=shared"], ["sid=mine"]]);
  // Its own no longer, and then again.
  b.put(cookie("late"));
  await own(null);
  assert.deepEqual([kept(w), kept(`proj:${p}`)], [["sid=shared"], ["sid=mine"]], "its own sign-in went to the workspace");
  const c2 = await start(p);
  assert.deepEqual(c2.has(), ["sid=shared"]);
  await c2.end();
  await own(p, "example.com");
  assert.deepEqual([kept(w), kept(`proj:${p}`)], [["sid=shared"], ["late=one", "sid=mine"]]);
  await b.end();
  // Where nobody was signed in when it became its own, there is nothing of the workspace's to be told apart.
  const q = await project("two"), d = await start(q);
  await own(q, "example.org");
  d.put(cookie("org", "new", { domain: ".example.org" }));
  await d.end();
  assert.deepEqual([kept(w), kept(`proj:${q}`)], [["sid=shared"], ["org=new"]]);
}));

test("(4) signed in by hand, and saved for the project afterwards", (t) => world(async ({ w, project, start, kept, own }) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const p = await project("one"), P = `proj:${p}`, at = (domain) => (name, v = "one") => cookie(name, v, { domain }), other = at(".example.org"), sso = at("accounts.idp.example");
  await own(null);
  stock.saveCookies(w, { put: [cookie("sid", "shared"), other("other", "shared")] });
  // From the first sign on, whatever website it is and however it ended.
  for (const [n, end] of [["signed_in", "typed"], ["second_step", "typed"], ["rejected", "typed"], ["unknown", null], [true, "settled"], [false, "settled"]].entries()) {
    const a = await start(p);
    if (end[1] === "settled") a.logins.asked("www.example.com");
    const typing = end[1] === "settled" ? null : a.logins.typing("www.example.com", { login: false });
    a.put(cookie("sid", `byhand${n}`), sso("sso", `led${n}`), other("other", `renewed${n}`));
    await typing;
    if (end[1] === "typed") await a.logins.typed("www.example.com", end[0]); else if (end[1]) await a.logins.settled("www.example.com", end[0]);
    t.mock.timers.tick(HOLD_MS - 1);
    await readAllLogins();
    assert.deepEqual([kept(w), kept(P)], [["other=shared", "sid=shared"], []], `${end}: nothing of that browser goes anywhere yet`);
    if (n % 2) await a.end(); // it may have ended meanwhile
    await own(p, "example.com");
    assert.deepEqual([kept(w), kept(P)], [["other=shared", "sid=shared"], [`other=renewed${n}`, `sid=byhand${n}`, `sso=led${n}`]], `${end}: saved, everything since then is the project's`);
    if (n % 2 === 0) {
      a.put(cookie("sid", "later"));
      await a.end();
      assert.deepEqual([kept(w), kept(P).includes("sid=later")], [["other=shared", "sid=shared"], true], "it is the project's browser from now on");
    }
    await own(null);
    stock.dropPlace(P);
  }

  // Nobody saved it: the workspace's, when the time is over, also of a browser that has ended.
  const b = await start(p), net = at(".example.net")("net");
  await b.logins.typing("example.net", { login: false });
  b.put(net);
  await b.logins.typed("example.net", "signed_in");
  await b.end();
  t.mock.timers.tick(HOLD_MS - 1);
  await readAllLogins();
  assert.ok(!kept(w).includes("net=one"));
  t.mock.timers.tick(1);
  await readAllLogins();
  assert.deepEqual([kept(w).includes("net=one"), kept(P)], [true, []]);

  // With a login of the vault nothing waits, also when a card stood there before; but a sign-in by hand in the same browser still does.
  const c = await start(p);
  c.logins.asked("example.edu");
  await c.logins.typing("example.edu", { login: true });
  c.put(at(".example.edu")("free"));
  await c.logins.typed("example.edu", "signed_in", ["example.edu"]);
  assert.ok(kept(w).includes("free=one"));
  await c.logins.typing("example.net", { login: false });
  c.put(at(".example.net")("net", "two"));
  await c.logins.typed("example.net", "code_needed");
  await c.logins.typing("example.net", { login: true, code: true }); // the code from the vault, the password by hand
  await c.logins.typed("example.net", "signed_in");
  await c.logins.typing("example.edu", { login: true });
  await c.logins.typed("example.edu", "signed_in");
  assert.ok(kept(w).includes("net=one"), "the password was by hand");
  t.mock.timers.tick(HOLD_MS);
  await readAllLogins();
  assert.ok(kept(w).includes("net=two"));
  await c.logins.typing("example.net", { login: true });
  await c.logins.typed("example.net", "code_needed");
  await c.logins.typing("example.net", { login: false, code: true }); // and the other way round
  c.put(at(".example.net")("net", "three"));
  await c.logins.typed("example.net", "signed_in");
  assert.ok(kept(w).includes("net=three"), "it belongs to the password before it");
  await c.end();
}));

test("(5) signed out in one browser", (t) => world(async ({ w, start, kept }) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const tick = () => t.mock.timers.tick(1000);
  const c = cookie("sid"), rest = cookie("rest");
  stock.saveCookies(w, { put: [c, rest] });
  const a = await start(), b = await start(), d = await start();
  tick();
  a.drop(c);
  await a.logins.read();
  assert.deepEqual(kept(w), ["rest=one"]);
  tick();
  await b.end();
  assert.deepEqual(kept(w), ["rest=one"], "what b still had came back");
  // d heard from its website in the meantime, before it could know.
  d.put(cookie("sid", "refreshed"));
  tick();
  await d.logins.read();
  assert.deepEqual(kept(w), ["rest=one"], "a refreshed value came back");
  tick();
  const next = await start();
  assert.deepEqual(next.has(), ["rest=one"]);
  tick();
  next.put(cookie("sid", "new"));
  await next.logins.read();
  assert.deepEqual(kept(w), ["rest=one", "sid=new"], "somebody signed in again");
  // Signed out while a sign-in in another browser was under way.
  tick();
  const e = await start();
  tick();
  next.drop(c);
  await next.logins.read();
  tick();
  e.put(cookie("sid", "newest"));
  await e.logins.signedIn("example.com", { login: true });
  assert.deepEqual(kept(w), ["rest=one", "sid=newest"]);
  for (const x of [a, d, next, e]) await x.end();
  assert.deepEqual(kept(w), ["rest=one", "sid=newest"]);
}));

test("(6) removed by a person", (t) => world(async ({ w, start, kept }) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const tick = () => t.mock.timers.tick(1000);
  const org = (v) => cookie("org", v, { domain: ".example.org" });
  stock.saveCookies(w, { put: [cookie("sid"), org("one")] });
  const a = await start(), b = await start();
  tick();
  stock.replaceSite(w, "example.com");
  tick();
  a.put(cookie("sid", "refreshed"), cookie("more"), org("two"));
  await a.end();
  assert.deepEqual(kept(w), ["org=two"]);
  b.put(cookie("sid", "signedin"));
  await b.logins.signedIn("example.com", { login: true });
  assert.deepEqual(kept(w), ["org=two", "sid=signedin"], "somebody signed in after it was removed");
  await b.end();
  stock.replaceSite(w, "example.com");
  tick();
  const c = await start();
  c.put(cookie("sid", "after"));
  await c.end();
  assert.deepEqual(kept(w), ["org=two", "sid=after"]);
}));

test("(7) more than the gateway could say", () => world(async ({ w, project, start, kept, owned }) => {
  const p = await project("one"), q = await project("two"), org = (name) => cookie(name, "one", { domain: ".example.org" });
  await behindGateway(async () => {
    assert.equal((await owned([{ projectId: p, names: ["example.com", ...Array.from({ length: 300 }, (_, i) => `s${i}.example`)] }])).status, 200);
    stock.saveCookies(w, { put: [cookie("shared", "one", { domain: ".s299.example" })] });
    const a = await start(p), b = await start(q);
    assert.deepEqual([a.has(), b.has()], [[], ["shared=one"]], "the last one is the project's own as well");
    a.put(org("a"), cookie("own")); b.put(org("b"));
    await a.end(); await b.end();
    assert.deepEqual([kept(w), kept(`proj:${p}`)], [["b=one", "shared=one"], ["a=one", "own=one"]], "many websites of one project");
    assert.equal((await owned(Array.from({ length: OWNED_MAX.projects + 1 }, (_, i) => ({ projectId: i ? `x${i}` : p, names: ["example.com"] })))).status, 200);
    const c = await start(p), d = await start(q);
    c.put(org("c")); d.put(org("d"));
    await c.end(); await d.end();
    assert.deepEqual([kept(w), kept(`proj:${q}`)], [["b=one", "shared=one"], ["b=one", "d=one"]], "a project that is missing in a list that is not whole");
  });
}));

test("(8) not known is neither empty nor signed out", () => world(async ({ w, start, kept }) => {
  stock.saveCookies(w, { put: [cookie("sid"), cookie("rest")] });
  const a = await start();
  a.put(cookie("new", "secretly"));
  const lines = await logged(async () => {
    for (const broken of [() => ({}), () => ({ cookies: null }), () => { throw Object.assign(new Error("locked placeholder-secretly"), { code: "BROWSER_LOCKED" }); }]) { a.broken = broken; await a.logins.read(); }
    assert.deepEqual(kept(w), ["rest=one", "sid=one"]);
    a.broken = null;
    stock.closeStock();
    await a.logins.read();
    const without = new Browser();
    without.put(cookie("left"));
    const logins = loginsOf({ workspaceId: "x", profile: path.join(DIRS.data, "browser-profiles", "without") });
    await logins.prepare(); await logins.start(without); await logins.end(); await logins.over();
    assert.deepEqual(without.has(), ["left=one"], "a browser was touched although nobody knows what belongs into it");
    stock.openStock(DIRS.data);
    await a.logins.read();
    assert.deepEqual(kept(w), ["new=secretly", "rest=one", "sid=one"], "the next reading makes up for it");
    // The last reading of a browser that ends falls into it: written down later.
    const e = await start();
    e.put(cookie("ended"));
    db(`CREATE TRIGGER full BEFORE INSERT ON cookies BEGIN SELECT RAISE(ABORT, 'no room for secretly'); END`);
    await e.end();
    db("DROP TRIGGER full");
    await readAllLogins();
    assert.ok(kept(w).includes("ended=one"), "lost, although the browser had said it");
    stock.saveCookies(w, { gone: [stock.cookieKey(cookie("ended"))] });
    // Everything at once is no sign-out.
    a.put(...Array.from({ length: 60 }, (_, i) => cookie("many", "x", { path: `/${i}` })));
    await a.logins.read();
    a.jar.clear();
    await a.end();
    assert.equal(kept(w).length, 63);
  });
  assert.equal(lines.length, 3, lines.join("\n")); // the last reading, the try right after the end, the cleared browser
  assert.doesNotMatch(lines.join("\n"), /placeholder|secretly|many|example\.com/);
}));

test("(9) a deleted project", () => world(async ({ base, w, project, start, kept, own }) => {
  const p = await project("one");
  await own(p, "example.com");
  const a = await start(p);
  a.put(cookie("sid"), cookie("org", "one", { domain: ".example.org" }));
  assert.ok((await json(`${base}/api/projects/${p}`, { method: "DELETE" })).status < 300);
  await a.end();
  assert.deepEqual([kept(w), kept(`proj:${p}`)], [[], []]);
}));

test("(10) Local Storage as files, against what is due", () => world(async ({ ws, w }) => {
  const SHOP = "https://shop.example.com", LS = ["Local Storage", "leveldb", "1.log"], IDB = (h) => ["IndexedDB", `https_${h}_0.indexeddb.leveldb`, "1.log"];
  const dir = (name) => path.join(DIRS.data, "browser-profiles", name);
  /** `ago`: seconds since a website last wrote into it. */
  const has = (name, chore, ago, files) => {
    for (const [rel, text] of files) { const p = path.join(dir(name), "Default", ...rel), at = Date.now() / 1000 - ago; fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); fs.utimesSync(p, at, at); }
    stock.setProfile(dir(name), w, chore);
  };
  const files = (name) => [LS, IDB("shop.example.com"), IDB("other.example.org")].map((rel) => { try { return fs.readFileSync(path.join(dir(name), "Default", ...rel), "utf8"); } catch { return null; } });
  const started = async (name) => {
    const browser = new Browser(), logins = loginsOf({ workspaceId: ws.id, profile: dir(name), stocks: [dir("ahead"), dir("behind")] });
    await logins.prepare(); await logins.start(browser);
    return Object.assign(browser, { logins });
  };
  stock.addChores(w, [{ kind: "clear", origin: SHOP }]);
  const done = stock.lastChore(w);
  has("ahead", done, 900, [[LS, "of ahead"]]);
  has("behind", 0, 10, [[LS, "of behind"], [IDB("shop.example.com"), "of behind"], [IDB("other.example.org"), "of behind"]]);
  has("mine", 0, 60, [[LS, "of mine"], [IDB("shop.example.com"), "of mine"], [IDB("other.example.org"), "of mine"]]);
  const a = await started("mine");
  assert.deepEqual([files("mine"), a.cleared, stock.profileOf(dir("mine"))], [["of ahead", null, "of mine"], [], { line: w, chore: done }]);
  // Back: into the one that is behind goes all of it, and what was cleared goes there too.
  await a.logins.over();
  assert.deepEqual([files("behind"), stock.profileOf(dir("behind")).chore], [["of ahead", null, "of behind"], done]);
  // Nobody has done the next one yet: the browser does, and only that one.
  stock.addChores(w, [{ kind: "clear", origin: "https://other.example.org" }]);
  const b = await started("mine");
  assert.deepEqual([b.cleared, files("mine")[2], stock.profileOf(dir("mine")).chore], [["https://other.example.org"], null, stock.lastChore(w)]);
  await b.logins.over();
}));

test("(11) by itself, and anew with every start", async (t) => {
  await world(({ own }) => own(null)); // the state was said to this server
  t.mock.timers.enable({ apis: ["setInterval"] });
  await world(async ({ w, project, start, kept }) => {
    const prior = process.env.CBASE_CONTAINER, p = await project("one");
    process.env.CBASE_CONTAINER = "1";
    try {
      const space = await start(), a = await start(p);
      space.put(cookie("space"));
      a.put(cookie("waits"));
      t.mock.timers.tick(READ_MS);
      await waitFor(async () => kept(w).length > 0, "the server has read the browsers");
      await a.logins.read();
      assert.deepEqual(kept(w), ["space=one"]);
      await a.end(); await space.end();
    } finally { if (prior === undefined) delete process.env.CBASE_CONTAINER; else process.env.CBASE_CONTAINER = prior; }
  });
});

test("(12) signed out in one browser, and the website goes on renewing the sign-in in another", (t) => world(async ({ w, start, kept }) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const tick = () => t.mock.timers.tick(READ_MS);
  stock.saveCookies(w, { put: [cookie("sid")] });
  const a = await start(), d = await start(), read = async (s) => { tick(); await s.logins.read(); };
  tick();
  a.drop(cookie("sid"));
  await a.logins.read();
  for (const v of ["second", "third", "fourth"]) { d.put(cookie("sid", v)); await read(d); assert.deepEqual(kept(w), [], v); }
  assert.deepEqual((await start()).has(), []);
  // Somebody signs in anew elsewhere: what d goes on renewing is still the old one.
  a.put(cookie("sid", "new"));
  await read(a);
  d.put(cookie("sid", "fifth"));
  await read(d);
  assert.deepEqual(kept(w), ["sid=new"], "an old sign-in replaced the new one");
  d.drop(cookie("sid"));
  await read(d);
  assert.deepEqual(kept(w), ["sid=new"], "the end of the old one ended the new one");
  // It was gone in d as well, and there is one again: somebody signed in there by hand.
  d.put(cookie("sid", "indeed"));
  await read(d);
  assert.deepEqual(kept(w), ["sid=indeed"]);
}));

test("(13) a browser with an old sign-in says nothing about the newer one", (t) => world(async ({ w, start, kept }) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const tick = () => t.mock.timers.tick(READ_MS);
  stock.saveCookies(w, { put: [cookie("sid", "old"), cookie("same")] });
  const a = await start(), b = await start(), c = await start();
  a.put(cookie("sid", "new"));
  tick(); await a.logins.read();
  tick(); await b.logins.read(); // nothing has changed in b
  c.put(cookie("sid", "old", { expires: Math.floor(Date.now() / 1000) + 90_000 })); // only its time was renewed
  tick(); await c.logins.read();
  assert.deepEqual(kept(w), ["same=one", "sid=new"], "an old value was put back");
  b.drop(cookie("sid")); b.drop(cookie("same"));
  tick(); await b.logins.read();
  assert.deepEqual([kept(w), stock.goneOf(w).size], [["sid=new"], 1], "the website threw the old one out of b; what both had, b signed out of");
  for (const s of [a, b, c]) await s.end();
  assert.deepEqual((await start()).has(), ["sid=new"]);
}));

test("(14) nobody answers a card, or the profile goes on in another browser: 15 minutes, and no longer", (t) => world(async ({ w, project, start, kept, own }) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const p = await project("one"), org = (v) => cookie("org", v, { domain: ".example.org" });
  await own(null);
  const a = await start(p);
  a.logins.asked("example.com");
  a.put(org("waits"));
  t.mock.timers.tick(HOLD_MS - 1);
  await a.logins.read();
  assert.deepEqual(kept(w), []);
  t.mock.timers.tick(1);
  await a.logins.read();
  assert.deepEqual(kept(w), ["org=waits"], "the card stands, and the browser shares again");
  // "Done" much later: from then on once more.
  a.put(cookie("sid", "byhand"));
  await a.logins.settled("example.com", true);
  assert.deepEqual(kept(w), ["org=waits"]);
  await own(p, "example.com");
  assert.deepEqual([kept(w), kept(`proj:${p}`)], [["org=waits"], ["sid=byhand"]]);
  await a.end();
  // What waited for its code is given up, and a person signs in by hand there: the password from the vault says nothing about that.
  await own(null);
  const b = await start(await project("two"));
  await b.logins.typing("example.net", { login: true });
  await b.logins.typed("example.net", "code_needed");
  b.logins.startAnew("example.net");
  b.put(cookie("net", "byhand", { domain: ".example.net" }));
  await b.logins.read();
  assert.deepEqual(kept(w), ["org=waits"]);
  await b.logins.settled("example.net", true);
  t.mock.timers.tick(HOLD_MS - 1);
  await b.logins.read();
  assert.deepEqual(kept(w), ["org=waits"], "\"Done\" there is a sign-in by hand");
  await b.end();
  stock.saveCookies(w, { gone: stock.cookiesOf(w).filter((r) => r.cookie.name === "net").map((r) => r.key) });
  // A workspace's browser waits for nothing.
  const space = await start();
  space.logins.asked("example.com");
  await space.logins.typing("example.com", { login: false });
  space.put(cookie("sid", "space"));
  await space.logins.typed("example.com", "second_step");
  await space.logins.read();
  assert.deepEqual(kept(w), ["org=waits", "sid=space"]);
  await space.end();
}));

test("(15) the last sign-in, as far as it is known, is the one a project starts with", (t) => world(async ({ w, project, start, kept, own }) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const tick = () => t.mock.timers.tick(1000), p = await project("one"), P = `proj:${p}`, seen = async () => { const s = await start(p), has = s.has(); await s.end(); return has; };
  await own(p, "example.org");
  stock.saveCookies(w, { put: [cookie("sid", "shared"), cookie("rest", "shared")] });
  const old = await start(p);
  tick();
  // Its first change takes the website along whole, and never one part from here and one from there.
  const a = await start(p);
  a.put(cookie("sid", "ofOne"));
  await a.logins.read();
  assert.deepEqual([kept(w), kept(P)], [["rest=shared", "sid=shared"], ["rest=shared", "sid=ofOne"]]);
  stock.saveCookies(w, { put: [cookie("rest", "renewed"), cookie("more", "renewed")] });
  assert.deepEqual(await seen(), ["rest=shared", "sid=ofOne"], "the workspace's renewals do not come in between");
  // Somebody signs in in the workspace: from the next browser on the project has that one.
  tick();
  const space = await start();
  space.put(cookie("sid", "anew"));
  await space.logins.signedIn("login.example.com", { login: true });
  tick();
  assert.deepEqual([kept(P), await seen()], [[], ["more=renewed", "rest=renewed", "sid=anew"]]);
  // What began before that brings nothing of it back, neither one that had a copy nor one that did not.
  for (const s of [a, old]) { s.put(cookie("sid", "before")); await s.logins.read(); }
  assert.deepEqual([kept(P), kept(w)], [[], ["more=renewed", "rest=renewed", "sid=anew"]]);
  // And the other way round.
  await old.logins.signedIn("example.com", { login: false });
  tick();
  assert.deepEqual([await seen(), kept(w)], [["rest=shared", "sid=before"], ["more=renewed", "rest=renewed", "sid=anew"]]);
  a.put(cookie("sid", "older"));
  await a.logins.read();
  assert.deepEqual(kept(P), ["rest=shared", "sid=before"], "an older browser of the project says nothing about the new one");
  // Signed out in the project: there only, and the workspace's does not come instead.
  const c = await start(p);
  c.drop(cookie("sid")); c.drop(cookie("rest"));
  await c.end();
  assert.deepEqual([await seen(), kept(w)], [[], ["more=renewed", "rest=renewed", "sid=anew"]]);
  stock.sweepStock(Date.now() + stock.KEEP_MS + 1000);
  assert.equal(stock.copiesOf(P).size, 0, "for as long as a sign-out counts");
  // Its own website is always and only its own, whoever signs in in the workspace.
  space.put(cookie("org", "shared", { domain: ".example.org" }));
  await space.logins.signedIn("example.org", { login: true });
  tick();
  assert.ok(!(await seen()).some((c) => c.startsWith("org=")));
  for (const s of [a, old, space]) await s.end();
}));

test("(16) a login that is not allowed for the project any more: it shares again, and nothing of before goes along", (t) => world(async ({ w, project, start, kept, own }) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const p = await project("one"), P = `proj:${p}`, org = (v) => cookie("org", v, { domain: ".example.org" });
  await own(p, "example.com");
  stock.saveCookies(w, { put: [org("shared")] });
  const a = await start(p);
  a.put(cookie("sid", "mine"), org("mine"));
  await a.logins.read();
  await own(null);
  a.put(cookie("sid", "renewed"), org("renewed"), cookie("net", "mine", { domain: ".example.net" }));
  await a.logins.typing("example.org", { login: true });
  await a.logins.typed("example.org", "signed_in", ["example.net"]);
  await a.end();
  assert.deepEqual(kept(w), ["org=shared"], "a browser that began before stays the project's to its end");
  const b = await start(p);
  assert.deepEqual(b.has(), ["org=shared"]);
  b.put(org("again"));
  await b.end();
  assert.deepEqual(kept(w), ["org=again"]);
  // Set back: what it had is there again. After 30 days without one it is not.
  await own(p, "example.com");
  const c = await start(p);
  assert.deepEqual(c.has(), ["net=mine", "org=renewed", "sid=mine"]);
  await c.end();
  await own(null);
  const swept = Date.now() + stock.KEEP_MS + 1;
  sweepLogins(swept - 1000);
  assert.ok(stock.copiesOf(P).size && fs.existsSync(siteDataDir(p)));
  sweepLogins(swept);
  assert.deepEqual([kept(P), stock.copiesOf(P).size, fs.existsSync(siteDataDir(p)), store.everOwnedLogins(p)], [[], 0, false, []]);
}));

const LEVELDB = ["Default", "Local Storage", "leveldb", "1.log"];
const storage = (dir, text) => { const f = path.join(dir, ...LEVELDB); if (text !== undefined) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); } try { return fs.readFileSync(f, "utf8"); } catch { return null; } };
const newChat = async (base, workspaceId, projectId = null) => (await ok(`${base}/api/chats`, { method: "POST", body: JSON.stringify({ workspaceId, projectId, provider: "claude" }) })).id;
/** A browser of a chat, as the server starts it, but scripted. */
async function ofChat(id) {
  const chat = store.getChat(id), { logins, profileDir } = chatBrowserTarget(chat), browser = new Browser();
  await logins.prepare(); await logins.start(browser);
  return Object.assign(browser, { logins, dir: profileDir, end: async () => { await logins.end(); await logins.over(); } });
}

test("(17) a project is deleted: its Local Storage goes to nobody", () => world(async ({ base, ws, w, project, own }) => {
  const p = await project("one"), id = await newChat(base, ws.id, p);
  await own(p, "example.com");
  const a = await ofChat(id);
  assert.equal(stock.profileOf(a.dir).line, `proj:${p}`);
  storage(a.dir, "PROJECT-TOKEN");
  await a.end();
  store.deleteProject(ws.id, p); // the rows alone: the route clears it away at once (project-delete-logins.test.js), and a browser that starts must not count on that
  assert.deepEqual([store.getChat(id).projectId ?? null, storage(a.dir)], [null, "PROJECT-TOKEN"], "starting point: chat and profile are still there");
  const b = await ofChat(id);
  assert.deepEqual([b.logins.line, storage(b.dir)], [w, null]);
  storage(b.dir, "WORKSPACE");
  await b.end();
  const c = await ofChat(await newChat(base, ws.id));
  assert.equal(storage(c.dir), "WORKSPACE");
  await c.end();
  // The same profile at another place, as after a move of the chat: nobody knows whose it is.
  const moved = await newChat(base, ws.id);
  storage(chatBrowserTarget(store.getChat(moved)).profileDir, "SOMEBODY'S");
  const d = await ofChat(moved);
  assert.equal(storage(d.dir), "WORKSPACE");
  await d.end();
  assert.deepEqual(workspaceProfiles(ws.id).map((dir) => storage(dir)), ["WORKSPACE", "WORKSPACE"]);
}));

test("(18) what is due outlives its time as long as a stock has not done it, and who is too far behind gives up what it has", () => world(async ({ base, ws, w, project, own }) => {
  const DAY = 86_400_000, p = await project("one"), old = await newChat(base, ws.id), before = await ofChat(old);
  storage(before.dir, "SHARED");
  await before.end();
  await own(p, "example.com");
  await lineOf({ workspaceId: ws.id, projectId: p });
  assert.equal(storage(siteDataDir(p)), "SHARED", "starting point: a copy, and the own website still in it");
  sweepLogins(Date.now() + 31 * DAY);
  const a = await ofChat(await newChat(base, ws.id, p));
  assert.ok(a.cleared.includes("https://example.com"), "nobody clears it any more");
  await a.end();
  sweepLogins(Date.now() + 31 * DAY);
  const last = stock.profileOf(siteDataDir(p)).chore;
  assert.deepEqual([stock.choresAfter(`proj:${p}`, 0), stock.sweptUpTo(`proj:${p}`), last > 0], [[], last, true], "done: then it goes");
  // In the workspace something was cleared, everywhere but in one old chat, and that was so long ago that nobody knows what.
  stock.addChores(w, [{ kind: "clear", origin: "https://shop.example.com" }]);
  const b = await ofChat(await newChat(base, ws.id));
  assert.deepEqual(b.cleared, ["https://shop.example.com"]);
  storage(b.dir, "CLEARED");
  await b.end();
  sweepLogins(Date.now() + 31 * DAY);
  storage(before.dir, "OLD");
  // The stocks are in use, so nothing comes in from there.
  const locks = workspaceProfiles(ws.id).map((dir) => path.join(dir, "SingletonLock"));
  for (const lock of locks) fs.symlinkSync(`${os.hostname()}-${process.pid}`, lock);
  for (const has of [null, "WRITTEN"]) {
    const c = await ofChat(old);
    assert.equal(storage(c.dir), has, "too far behind, and only once");
    storage(c.dir, "WRITTEN");
    await c.end();
  }
  for (const lock of locks) fs.rmSync(lock);
}));

test("(19) at the start: whose the profiles of an older version are, and no cookies in one at rest", () => world(async ({ base, ws, w, project }) => {
  const p = await project("one"), chat = await newChat(base, ws.id), flat = path.join(DIRS.data, "browser-profiles"), agents = path.join(DIRS.data, "playwright-profiles"), [own] = workspaceProfiles(ws.id), byHand = byHandProfile(ws.id);
  const left = { chat: path.join(flat, `chat-${chat}`), agent: path.join(agents, `chat-${chat}-agent-a1`), tab: path.join(flat, `proj-${p}@copy-x`), inside: path.join(DIRS.data, "projects", p, "browser-profiles", `proj-${p}`), nobody: path.join(flat, "chat-gone"), own, byHand };
  const cookies = () => Object.entries(left).filter(([, dir]) => fs.existsSync(path.join(dir, "Default", "Cookies"))).map(([k]) => k);
  const again = () => { stock.closeStock(); initLogins(DIRS.data); };
  const lose = () => { stock.closeStock(); for (const f of ["stock.db", "stock.db-wal", "stock.db-shm"]) fs.rmSync(path.join(DIRS.data, "logins", f), { force: true }); initLogins(DIRS.data); };
  for (const dir of Object.values(left)) { fs.mkdirSync(path.join(dir, "Default"), { recursive: true }); fs.writeFileSync(path.join(dir, "Default", "Cookies"), "placeholder"); }
  lose(); // the first start of this version: no database yet
  assert.deepEqual(Object.values(left).map((dir) => stock.profileOf(dir)?.line ?? null), [w, w, w, w, null, w, null], "a `claude` started by hand is on no line");
  assert.deepEqual(cookies(), ["own", "byHand"], "still to be read");
  stock.setSeeded(w);
  again();
  assert.deepEqual(cookies(), ["byHand"], "a server that ended before its browser left them; the other one is a person's own");
  // Once: a profile without a row later on is nobody's. And not from a database that was lost.
  stock.dropProfile(left.chat);
  again();
  assert.equal(stock.profileOf(left.chat), null);
  fs.mkdirSync(siteDataDir(p), { recursive: true });
  lose();
  assert.equal(stock.profileOf(left.chat), null);
}));
