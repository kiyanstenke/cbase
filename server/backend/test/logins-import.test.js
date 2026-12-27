// An import of sign-ins through the real server and its databases (electron/server/logins/{routes,import}.js). The browsers are played (login-browser.mjs): with real ones, logins-import-open.test.js; what may
// come in at all, logins-import-rules.test.js; that no project container gets here, login-stock.test.js (9).
//   (1) sealed for this import, this part and this website: it is there for the next browser, in the list, and after a restart; what the place had of the website is gone
//   (2) every refusal, with its code: no such form, never imported, no such place, no own address behind a gateway, too much, no stock. Nothing has changed then, and no answer or log line has a value
//   (3) the key: 15 minutes by the clock, forgotten, so many at once; the same part once more has the same answer and is not done twice; one that failed can be sent again
//   (4) broken off while it writes: cookies, list and Local Storage as before. A part of which nothing may come in changes nothing
//   (5) for a project the website is its own from then on, whatever the gateway says; taken out, it is no more, unless a login says so
//   (6) open browsers: one nobody works in has it at once, and what changes there afterwards counts; one an agent works in brings nothing back and has it as soon as it is free
//   (7) taken out again: gone in the place and in the open browsers, does not come back; what was not imported stays
//   (8) Local Storage: replaced wherever it is known, in the lines of the projects too but for whose own it is; its values lie here no longer once it is taken out, and it is found again long after
//   (9) a browser that does not answer costs ten seconds and not the import
//  (10) full: so many websites per import and per place, so many cookies
//
// Sabotages, each seen red: another number in the bound data, putLoginImport left out, replaceSite with saveCookies' write alone ⇒ (1); the header not asked ("no header: allowed"), checkPlace empty, the message of the
// error in the answer ⇒ (2); `until` not compared, `parts` not asked, the failed part kept, KEYS_MAX without its loop ⇒ (3); the catch around replaceSite, the line that ends an empty part ⇒ (4); `own` out of
// putLoginImport, isOwned not asked in siteReplaced, storage() with the line of the browser alone ⇒ (5); `free` not asked, `renewed` not set, `cuts` not asked in book(), `due` not put back ⇒ (6); swapCookies without `old`, the row not asked in removeImport ⇒ (7); the
// lines of the projects, isOwned in choresFor, `behind` or its isOwned in lineNow, `over` in addAll, importedOrigins ⇒ (8); the race with `late` ⇒ (9) never ends; each of the three comparisons, the corrected row ⇒ (10).
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { DIRS } from "../electron/server/app-state.js";
import { initLogins, siteDataDir } from "../electron/server/logins/forget.js";
import { KEYS_MAX, KEY_MS, openImport, takePart } from "../electron/server/logins/import.js";
import { IMPORT_MAX } from "../electron/server/logins/incoming.js";
import { LIVE_MS, beginLogins, readAllLogins, siteReplaced, takeOwned } from "../electron/server/logins/session.js";
import { lineOf } from "../electron/server/logins/site-data.js";
import * as stock from "../electron/server/logins/stock.js";
import * as store from "../electron/server/store.js";
import { cookie } from "./login-browser.mjs";
import { LS, source, world } from "./login-import-world.mjs";

const OWN = ["cbase.example.net"];
const stockFile = () => path.join(DIRS.data, "logins", "stock.db");
const db = (sql) => { const other = new DatabaseSync(stockFile(), { timeout: 5_000 }); try { other.exec(`PRAGMA secure_delete = ON; ${sql}`); } finally { other.close(); } };
/** What was logged during `fn`. */
async function logged(fn) {
  const lines = [], names = ["log", "warn", "error"], prior = names.map((k) => console[k]);
  for (const k of names) console[k] = (...a) => lines.push(a.map(String).join(" "));
  try { await fn(); } finally { names.forEach((k, i) => { console[k] = prior[i]; }); }
  return lines;
}
/** The chores of a line as `clear <origin>` and `set <origin>`. */
const chores = (line) => stock.choresAfter(line, 0).map((c) => `${c.kind} ${c.origin}`);

test("(1) brought, for the next browser, after a restart too", () => world(async ({ w, workspace, start, kept, ask, begin, sealed, list }) => {
  stock.saveCookies(w, { put: [cookie("sid", "old"), cookie("rest", "old"), cookie("other", "stays", { domain: ".example.org" })] });
  const key = await begin();
  assert.ok(Math.abs(key.until - Date.now() - KEY_MS) < KEY_MS / 2);
  const good = sealed(key, "example.com", { cookies: [cookie("sid", "mine"), cookie("foreign", "x", { domain: ".example.net" })], storage: [LS("www.example.com"), LS("example.net")] }, 3);
  for (const wrong of [{ ...good, n: 4 }, { ...good, site: "example.org" }]) assert.equal((await ask("POST", `import/${key.importId}`, wrong)).body.code, "BODY");
  assert.deepEqual([kept(w), await list(workspace)], [["other=stays", "rest=old", "sid=old"], []]);
  const r = await ask("POST", `import/${key.importId}`, good);
  assert.deepEqual(r, { status: 200, body: { site: "example.com", cookies: { set: 1, refused: 1 }, storage: { kept: 1, refused: 1 }, live: 0, waits: 0, over: 0 } });
  beginLogins();
  initLogins(DIRS.data);
  assert.deepEqual(kept(w), ["other=stays", "sid=mine"]);
  const [{ at, ...row }, ...more] = await list(workspace);
  assert.deepEqual([row, more, at <= Date.now()], [{ site: "example.com", ...source, cookies: 1, storage: 1 }, [], true]);
  const b = await start();
  assert.deepEqual([b.has(), b.wrote], [["other=stays", "sid=mine"], ["https://www.example.com"]]);
  await b.end();
}));

test("(2) refused, with a code, and nothing has changed", () => world(async ({ w, workspace, ask, begin, sealed, kept, list }) => {
  stock.saveCookies(w, { put: [cookie("sid", "old")] });
  const key = await begin(), secret = "placeholder-never-said", mine = { cookies: [cookie("sid", "never-said")] };
  const part = (value, site = "example.com", at = 0) => ask("POST", `import/${key.importId}`, sealed(key, site, value, at)), seen = [];
  const refused = async (what, status, code, r) => { const got = await r; seen.push(JSON.stringify(got)); assert.deepEqual([got.status, got.body.code], [status, code], what); };
  const lines = await logged(async () => {
    for (const scope of [undefined, null, {}, { kind: "all", id: "x" }, { kind: "workspace" }, { kind: "project", id: 7 }]) await refused(JSON.stringify(scope), 400, "BODY", ask("POST", "import", { scope }));
    for (const scope of [{ kind: "workspace", id: "nobody" }, { kind: "project", id: workspace.id }]) await refused("nobody's", 404, "SCOPE", ask("POST", "import", { scope }));
    await refused("the list of nobody", 404, "SCOPE", ask("GET", "imports?scope=project&id=nobody"));
    await refused("a list of nothing", 400, "BODY", ask("GET", "imports"));
    for (const body of [{}, { n: "0", site: "example.com", sealed: "x" }, { n: -1, site: "example.com", sealed: "x" }, { n: 0, site: "example.com", sealed: `v1.${secret}` }, { n: 0, site: "example.com" }]) await refused(JSON.stringify(body), 400, "BODY", ask("POST", `import/${key.importId}`, body));
    await refused("no source", 400, "BODY", part({ ...mine, source: null }));
    await refused("no website", 400, "BODY", part(mine, "shop.example.com"));
    for (const site of ["claude.ai", "openai.com", "openrouter.ai", "localhost"]) await refused(site, 403, "EXCLUDED", part({ cookies: [cookie("sid", "never-said", { domain: site })] }, site));
    await refused("too many", 413, "TOO_LARGE", part({ cookies: Array.from({ length: 301 }, (_, i) => cookie(`c${i}`, "never-said")) }));
    await refused("too long", 413, "TOO_LARGE", ask("POST", `import/${key.importId}`, { n: 0, site: "example.com", sealed: `v1.${"A".repeat(3_500_000)}` }));
    await refused("far too long", 413, "TOO_LARGE", ask("POST", `import/${key.importId}`, { n: 0, site: "example.com", sealed: `v1.${"A".repeat(6_000_000)}` }));
    await refused("another key", 410, "OVER", ask("POST", "import/00000000-0000-4000-8000-000000000000", sealed(key, "example.com", mine)));
    for (const [m, way] of [["GET", "import"], ["PUT", `import/${key.importId}`], ["POST", "imports"], ["DELETE", "import"]]) assert.equal((await ask(m, way, m === "GET" ? undefined : {})).status, 405, `${m} ${way}`);
    // Behind a gateway that does not say its address (an older one, or somebody in between).
    process.env.CBASE_CONTAINER = "1";
    try {
      await refused("no address", 409, "HOST", ask("POST", "import", { scope: workspace }));
      await refused("no address, a part", 409, "HOST", part(mine));
      const named = { "x-cbase-public-host": "cbase.example.com" };
      assert.equal((await ask("POST", "import", { scope: workspace }, named)).status, 200);
      const r = await ask("POST", `import/${key.importId}`, sealed(key, "example.com", mine), named);
      assert.deepEqual(r.body.cookies, { set: 0, refused: 1 }, "it goes to this server as well");
    } finally { delete process.env.CBASE_CONTAINER; }
    stock.closeStock();
    await refused("no stock", 503, "STOCK", ask("POST", "import", { scope: workspace }));
    await refused("no stock, a part", 503, "STOCK", part(mine, "example.com", 1));
    initLogins(DIRS.data);
    // Something nobody has thought of: only that it failed is said.
    db("CREATE TRIGGER broken BEFORE INSERT ON cookies BEGIN SELECT RAISE(ABORT, 'placeholder-never-said'); END");
    await refused("it cannot write", 500, undefined, part(mine, "example.com", 2));
    db("DROP TRIGGER broken");
  });
  assert.deepEqual([...seen, ...lines].filter((l) => l.includes("never-said") || l.includes("placeholder")), []);
  assert.ok(lines.some((l) => l.startsWith("[logins] an import:")), "the last one is in the log");
  assert.deepEqual([kept(w), await list(workspace)], [["sid=old"], []]);
}));

test("(3) one key, one import; one part, one answer", () => world(async ({ w, workspace, ask, begin, sealed, kept }) => {
  const key = await begin(), way = `import/${key.importId}`, first = sealed(key, "example.com", { cookies: [cookie("a")] });
  const [r, again] = await Promise.all([ask("POST", way, first), ask("POST", way, first)]), chore = stock.lastChore(w);
  stock.saveCookies(w, { put: [cookie("later")] });
  assert.deepEqual([again, await ask("POST", way, first)], [r, r]);
  assert.deepEqual([kept(w), stock.lastChore(w)], [["a=one", "later=one"], chore], "it was done twice");
  assert.equal((await ask("POST", way, sealed(key, "example.org", { cookies: [] }))).body.code, "BODY", "the number of another website");
  assert.equal((await ask("POST", way, { ...first, n: 1 })).status, 400);
  assert.equal((await ask("POST", way, sealed(key, "example.org", { cookies: [cookie("b", "one", { domain: "example.org" })] }, 1))).body.cookies.set, 1, "the number of one that failed");
  assert.deepEqual([(await ask("DELETE", way)).body, (await ask("DELETE", way)).body], [{ ok: true }, { ok: true }]);
  assert.equal((await ask("POST", way, first)).body.code, "OVER", "forgotten, and what was answered with it");
  const now = Date.now(), old = openImport(workspace, now), late = sealed(old, "example.net", { cookies: [cookie("c", "one", { domain: "example.net" })] });
  await assert.rejects(takePart(old.importId, late, OWN, old.until), { code: "OVER" });
  await assert.rejects(takePart(old.importId, late, OWN, now), { code: "OVER" }, "over is over");
  const keys = Array.from({ length: KEYS_MAX + 1 }, () => openImport(workspace)), use = (k) => takePart(k.importId, sealed(k, "example.net", {}), OWN);
  await assert.rejects(use(keys[0]), { code: "OVER" });
  assert.equal((await use(keys[1])).cookies.set, 0);
  for (const k of keys) await ask("DELETE", `import/${k.importId}`);
}));

test("(4) broken off, or nothing in it: as before", () => world(async ({ w, workspace, project, bring, begin, sealed, ask, kept, list }) => {
  const p = await project("one"), scope = { kind: "project", id: p };
  await bring(workspace, { cookies: [cookie("sid", "first")], storage: [LS("example.com")] });
  const before = [kept(w), await list(workspace), chores(w), stock.importedOrigins(w, "example.com"), [...stock.cutsOf(w)]];
  const now = async () => [kept(w), await list(workspace), chores(w), stock.importedOrigins(w, "example.com"), [...stock.cutsOf(w)]];
  db("CREATE TRIGGER broken BEFORE INSERT ON cookies WHEN NEW.data LIKE '%second%' BEGIN SELECT RAISE(ABORT, 'x'); END");
  const value = { cookies: [cookie("before"), cookie("sid", "second")], storage: [LS("www.example.com")] };
  await logged(async () => { for (const s of [workspace, scope]) { const key = await begin(s); assert.equal((await ask("POST", `import/${key.importId}`, sealed(key, "example.com", value))).status, 500); } });
  db("DROP TRIGGER broken");
  assert.deepEqual([await now(), await list(scope), store.ownedLogins(p)], [before, [], []]);
  const r = await bring(workspace, { cookies: [cookie("foreign", "x", { domain: "example.net" })] });
  assert.deepEqual([r.cookies, await now()], [{ set: 0, refused: 1 }, before]);
}));

test("(5) a project's own, by an import alone", () => world(async ({ w, project, workspace, start, kept, bring, remove, list }) => {
  const p = await project("one"), q = await project("two"), scope = { kind: "project", id: p };
  stock.saveCookies(w, { put: [cookie("sid", "shared")] });
  const open = await start(p);
  assert.deepEqual((await bring(scope, { cookies: [cookie("sid", "mine")], storage: [LS("example.com")] })).live, 1);
  assert.deepEqual([open.has(), open.wrote], [["sid=mine"], ["https://example.com"]], "the one that is open has it, on whatever line it began");
  takeOwned([]);
  assert.deepEqual([store.ownedLogins(p), kept(w), kept(`proj:${p}`), (await list(scope)).length, await list(workspace)], [["example.com"], ["sid=shared"], ["sid=mine"], 1, []]);
  open.put(cookie("sid", "renewed"));
  await open.end();
  assert.deepEqual([kept(w), kept(`proj:${p}`)], [["sid=shared"], ["sid=renewed"]]);
  const mine = await start(p), theirs = await start(q);
  assert.deepEqual([mine.has(), theirs.has()], [["sid=renewed"], ["sid=shared"]]);
  // An import for the workspace is none for this project.
  assert.deepEqual((await bring(workspace, { cookies: [cookie("sid", "all")] })).live, 1);
  assert.deepEqual([mine.has(), theirs.has()], [["sid=renewed"], ["sid=all"]]);
  takeOwned([{ projectId: p, names: ["www.example.com"] }]);
  await remove(scope);
  assert.deepEqual([store.ownedLogins(p), kept(`proj:${p}`), mine.has()], [["example.com"], [], []], "a login says so too");
  takeOwned([]);
  await bring(scope, { cookies: [cookie("sid", "again")] });
  await remove(scope);
  assert.deepEqual([store.ownedLogins(p), kept(`proj:${p}`), mine.has()], [[], [], ["sid=all"]], "from now on the workspace's, as in the next browser");
  await mine.end(); await theirs.end();
  assert.deepEqual(kept(w), ["sid=all"]);
  // Taken out while a browser is open that began before the project had anything of its own.
  const r = await project("three"), early = await start(r), third = { kind: "project", id: r };
  await bring(third, { cookies: [cookie("sid", "its own")], storage: [LS("app.example.com")] });
  assert.deepEqual([early.has(), early.wrote], [["sid=its own"], ["https://app.example.com"]]);
  early.cleared.length = 0;
  assert.equal((await remove(third)).live, 1);
  assert.deepEqual([early.has(), early.cleared.includes("https://app.example.com")], [["sid=all"], true], "its Local Storage is still in the open one");
  await early.end();
}));

test("(6) browsers that are open: free, or an agent in it", () => world(async ({ w, workspace, start, kept, bring }) => {
  const other = cookie("other", "one", { domain: ".example.org" });
  stock.saveCookies(w, { put: [cookie("sid", "old"), cookie("extra", "old"), other] });
  const free = await start(), busy = await start(), silent = await start();
  busy.logins.free = () => false;
  silent.broken = () => { throw new Error("locked"); };
  free.put(cookie("fresh", "one", { domain: ".example.org" })); // not read yet
  busy.put(cookie("sid", "from an agent"));
  const r = await bring(workspace, { cookies: [cookie("sid", "mine")], storage: [LS("example.com")] });
  assert.deepEqual([r.live, r.waits], [1, 2]);
  assert.deepEqual([free.has(), free.wrote, busy.has(), busy.wrote], [["fresh=one", "other=one", "sid=mine"], ["https://example.com"], ["extra=old", "other=one", "sid=from an agent"], []]);
  busy.put(cookie("sid", "later")); busy.drop(cookie("extra"));
  await readAllLogins();
  assert.deepEqual(kept(w), ["fresh=one", "other=one", "sid=mine"], "what was replaced came back");
  // What changes in the free one from here on counts, also a sign-out.
  free.put(cookie("sid", "renewed")); free.put(cookie("two"));
  await readAllLogins();
  free.drop(cookie("two"));
  await readAllLogins();
  assert.deepEqual(kept(w), ["fresh=one", "other=one", "sid=renewed"]);
  busy.logins.free = () => true;
  silent.broken = null;
  await readAllLogins();
  assert.deepEqual([busy.has(), busy.wrote, silent.has()], [["fresh=one", "other=one", "sid=renewed"].filter((c) => !c.startsWith("fresh")), ["https://example.com"], ["other=one", "sid=renewed"]], "as soon as it is free");
  busy.put(cookie("sid", "from there"));
  // An old one of another browser neither ends nor replaces the newer one, here as everywhere.
  await readAllLogins();
  free.put(cookie("sid", "renewed", { expires: cookie("x").expires + 500 }));
  await readAllLogins();
  assert.deepEqual(kept(w), ["fresh=one", "other=one", "sid=from there"]);
  for (const b of [free, busy, silent]) await b.end();
  const next = await start();
  assert.deepEqual([next.has(), next.wrote], [["fresh=one", "other=one", "sid=from there"], ["https://example.com"]]);
  await next.end();
}));

test("(7) taken out again", () => world(async ({ w, workspace, project, start, kept, bring, remove, list }) => {
  const p = await project("one");
  await bring(workspace, { cookies: [cookie("sid", "mine"), cookie("wide", "one", { domain: "a.example.com" })] });
  const other = cookie("other", "one", { domain: ".example.org" });
  stock.saveCookies(w, { put: [other] });
  const free = await start(p), busy = await start();
  busy.logins.free = () => false;
  assert.deepEqual(await remove(workspace, "example.org"), { ok: true, live: 0, waits: 0 }, "it was never imported");
  assert.deepEqual(kept(w), ["other=one", "sid=mine", "wide=one"]);
  assert.deepEqual(await remove(workspace), { ok: true, live: 1, waits: 1 });
  busy.put(cookie("sid", "renewed"));
  await busy.end();
  assert.deepEqual([kept(w), free.has(), await list(workspace)], [["other=one"], ["other=one"], []]);
  assert.deepEqual(await remove(workspace), { ok: true, live: 0, waits: 0 }, "once more, from another device");
  free.put(cookie("sid", "anew")); // somebody signs in there
  await free.end();
  assert.deepEqual(kept(w), ["other=one", "sid=anew"]);
}));

test("(8) Local Storage, in every line it is in", () => world(async ({ ws, w, workspace, project, bring, remove }) => {
  const shared = await project("one"), own = await project("two"), plain = await project("three"), line = (p) => `proj:${p}`;
  takeOwned([{ projectId: shared, names: ["example.org"] }, { projectId: own, names: ["example.com"] }]);
  for (const projectId of [shared, own]) await lineOf({ workspaceId: ws.id, projectId });
  assert.deepEqual([shared, own, plain].map((p) => fs.existsSync(siteDataDir(p))), [true, true, false]);
  const [before] = [chores(line(own))];
  stock.saveCookies(w, { put: [cookie("old", "one", { domain: "old.example.com" })] });
  await bring(workspace, { cookies: [cookie("sid")], storage: [LS("app.example.com", "in-the-storage"), { origin: "https://none.example.com", items: [] }] });
  for (const l of [w, line(shared)]) {
    const all = chores(l).filter((c) => c.includes("example.com"));
    for (const o of ["https://example.com", "https://www.example.com", "https://old.example.com", "https://app.example.com", "https://none.example.com"]) assert.ok(all.includes(`clear ${o}`), `${l} ${o}`);
    assert.deepEqual([all.at(-1), all.filter((c) => c.startsWith("set")).length], ["set https://app.example.com", 1], l);
  }
  assert.deepEqual([chores(line(own)), chores(line(plain))], [before, []], "whose own it is, and who has no line");
  // It gets one now, a copy of the workspace's state, in which nobody has done this yet. Of its own website nothing comes along.
  await bring(workspace, { cookies: [cookie("sid", "one", { domain: "example.net" })], storage: [LS("example.net")] }, "example.net");
  takeOwned([{ projectId: shared, names: ["example.org"] }, { projectId: own, names: ["example.com"] }, { projectId: plain, names: ["example.net"] }]);
  await lineOf({ workspaceId: ws.id, projectId: plain });
  const copied = chores(line(plain));
  assert.deepEqual([copied.includes("clear https://old.example.com"), copied.filter((c) => c.startsWith("set"))], [true, ["set https://app.example.com"]]);
  const values = () => ["", "-wal"].some((e) => fs.existsSync(stockFile() + e) && fs.readFileSync(stockFile() + e).includes("in-the-storage"));
  assert.ok(values(), "the search finds it");
  // Long after: its chores are over, its cookies too.
  db("DELETE FROM chores; DELETE FROM cookies");
  await bring(workspace, { cookies: [cookie("sid")], storage: [LS("late.example.com", "in-the-storage")] });
  assert.ok(chores(w).includes("clear https://app.example.com"), "what the import before had brought");
  await remove(workspace);
  for (const l of [w, line(shared)]) assert.ok(chores(l).includes("clear https://late.example.com") && !chores(l).some((c) => c.startsWith("set")), l);
  assert.equal(values(), false, "taken out, and its values are still here");
  assert.deepEqual(stock.importedOrigins(w, "example.com"), []);
}));

test("(9) a browser that does not answer", (t) => world(async ({ workspace, start }) => {
  const b = await start(), good = await start();
  let asked, answer;
  const hanging = new Promise((r) => { asked = r; });
  b.broken = () => { asked(); return new Promise((r) => { answer = r; }); };
  t.mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const r = siteReplaced(workspace, "example.com");
    await hanging;
    await good.logins.read();
    t.mock.timers.tick(LIVE_MS);
    assert.deepEqual(await r, { live: 1, waits: 1 });
  } finally { t.mock.timers.reset(); }
  answer({ cookies: [] });
  b.broken = null;
  await b.end(); await good.end();
}));

test("(10) full", () => world(async ({ w, workspace, ask, begin, sealed, list, kept }) => {
  const key = await begin(), send = (site, at, value = {}) => ask("POST", `import/${key.importId}`, sealed(key, site, value, at));
  for (let i = 0; i < IMPORT_MAX.websites; i++) await takePart(key.importId, sealed(key, "example.com", {}, i), OWN);
  assert.equal((await send("example.com", IMPORT_MAX.websites)).body.code, "TOO_LARGE");
  assert.equal((await send("example.com", 0)).status, 200, "the ones before still have their answer");
  const row = { ...source, cookies: 1, storage: 0, at: 1 };
  for (let i = 0; i < IMPORT_MAX.perPlace; i++) store.putLoginImport(workspace, { site: `s${i}.example`, ...row });
  const next = await begin(), more = (site, at) => ask("POST", `import/${next.importId}`, sealed(next, site, { cookies: [cookie("sid", "one", { domain: site })] }, at));
  assert.deepEqual([(await more("example.com", 0)).body.code, (await more("s7.example", 1)).body.cookies], ["TOO_LARGE", { set: 1, refused: 0 }]);
  store.dropLoginImport(workspace, "s8.example");
  stock.saveCookies(w, { put: Array.from({ length: stock.PLACE_MAX - 1 - kept(w).length }, (_, i) => cookie(`c${i}`, "one", { domain: ".example.org" })) });
  await logged(async () => { assert.deepEqual((await ask("POST", `import/${next.importId}`, sealed(next, "example.com", { cookies: [cookie("a"), cookie("b"), cookie("c")] }, 2))).body.cookies, { set: 1, refused: 2 }); });
  assert.equal((await list(workspace)).find((i) => i.site === "example.com").cookies, 1, "the list says what is kept");
}));
