// Deleting a workspace, and what is kept of its sign-ins and those of its projects (electron/server/logins/, workspaces/erase.js). On the real server with its real databases; the browsers are played, the one with
// a real process that is just ending is in chat-browser.test.js (5). What the gateway keeps of the logins allowed there: server/gateway/workspace-gone.test.js.
//   (1) all of it goes, with the files and without: a row in EVERY table of stock.db and every `login_` table of the main database, read from the schema, so a new one is asked without anyone knowing this list; the folders with
//       Local Storage; requests that wait; a key for an import. The neighbour keeps every row and every byte. Before it, a person reads how many imported websites go
//   (2) a browser that is closing brings nothing back: of the workspace, of a project with and without a sign-in of its own, of a chat; undecided, or still in the middle of a sign-in; ended before the deletion, or after it.
//       Its profile goes too
//   (3) the deletion falls into any step of a start and of an end, wherever that asks and waits: nothing is there afterwards
//   (4) an older version left sign-ins that are still to be taken over, and the deletion comes in between: nobody begins anything for a workspace that is not there
//   (5) what could not be removed is said BEFORE the workspace is gone, and the same request goes on; a database that cannot be opened is named and holds nothing up
//
// Sabotages, each seen red: dropLoginsOf or loginFoldersOf out of erase.js, a table out of PLACE_COLUMNS, `login_imports` out of deleteWorkspace, forgetGoneImports empty, the count out of deletionOverview ⇒ (1); `there()` always true, forgetGoneBrowsers
// empty, dropWholeProfile out of over() ⇒ (2); each of the four questions in site-data.js, that of storage() ⇒ (3); each one in seed.js ⇒ (4); the failure of dropLoginsOf swallowed, loginsLeft without stockReady ⇒ (5).
//
// Run:  node --test --test-reporter=tap server/backend/test/workspace-delete-logins.test.js
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { DIRS } from "../electron/server/app-state.js";
import { setProfileLockSeam } from "../electron/server/browser-profiles.js";
import { byHandProfile, forgetGoneLogins, siteDataDir, unreadProfile, workspaceProfiles } from "../electron/server/logins/forget.js";
import { HOLD_MS, loginsOf, readAllLogins } from "../electron/server/logins/session.js";
import * as stock from "../electron/server/logins/stock.js";
import { projectBrowserProfile } from "../electron/server/runs/runtime-location.js";
import { db } from "../electron/server/store/db.js";
import * as store from "../electron/server/store.js";
import { FiledBrowser, cookie } from "./login-browser.mjs";
import { json, makeChat, ok, waitFor, withServer } from "./server-harness.mjs";

const T = Date.now();
const file = (p, text = "placeholder") => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); return p; };

// ── What is kept, asked of the schema and of the disk ──
const tables = (of, like) => of.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE '${like}' AND name NOT LIKE 'sqlite_%' ORDER BY name`).all().map((t) => ({ name: t.name, cols: of.prepare(`PRAGMA table_info(${t.name})`).all() }));
const withStock = (fn) => { const of = new DatabaseSync(path.join(DIRS.data, "logins", "stock.db"), { timeout: 5_000 }); try { return fn(of); } finally { of.close(); } };
/** Every row that names one of `ids`, of every table: `table: row`. */
const rowsOf = (...ids) => withStock((of) => [[of, "%"], [db, "login\\_%' ESCAPE '\\"]].flatMap(([from, like]) => tables(from, like).flatMap(({ name }) => from.prepare(`SELECT * FROM ${name}`).all().map((r) => `${name}: ${JSON.stringify(r)}`).filter((r) => ids.some((id) => r.includes(id))))).sort());
/** Every path below the data folder that names one of `ids`, with what is in it. */
const pathsOf = (...ids) => ["logins", "browser-profiles", "playwright-profiles"].flatMap((n) => { const at = path.join(DIRS.data, n); return fs.existsSync(at) ? fs.readdirSync(at, { recursive: true }).map((f) => path.join(at, f)) : []; })
  .filter((p) => ids.some((id) => p.includes(id))).map((p) => (fs.lstatSync(p).isFile() ? `${p} ${fs.readFileSync(p, "latin1")}` : p)).sort();
const nothingOf = (ids, what) => assert.deepEqual([rowsOf(...ids), pathsOf(...ids)], [[], []], what);

let n = 0;
/** `fn(w)`: a server that assigns the folders of its workspaces itself, so they can go with the files. */
async function world(fn) {
  const before = { CBASE_MANAGED_PATHS: process.env.CBASE_MANAGED_PATHS, CBASE_WORKSPACES_DIR: process.env.CBASE_WORKSPACES_DIR };
  try {
    await withServer(async ({ base, root }) => {
      Object.assign(process.env, { CBASE_MANAGED_PATHS: "1", CBASE_WORKSPACES_DIR: path.join(root, "workspaces") });
      /** A workspace that is signed in, with project `own`, which has a sign-in of its own, and `plain`, which has none. `seeded: false`: nothing was taken over from an older version yet. */
      const make = async (name, { seeded = true } = {}) => {
        const ws = await ok(`${base}/api/workspaces`, { method: "POST", body: JSON.stringify({ name: `${name} ${++n}` }) });
        const project = async (p) => (await ok(`${base}/api/workspaces/${ws.id}/projects`, { method: "POST", body: JSON.stringify({ name: p }) })).id;
        const own = await project("own"), plain = await project("plain"), ids = [ws.id, own, plain];
        if (seeded) stock.setSeeded(stock.placeOf({ kind: "workspace", id: ws.id }));
        store.setOwnedLogins([...allowed.keys(), own].map((projectId) => ({ projectId, domains: ["example.com"] })), T);
        allowed.set(own, true);
        return { ws, own, plain, ids, places: [["workspace", ws.id], ["project", own], ["project", plain]].map(([kind, id]) => ({ kind, id })) };
      };
      const allowed = new Map();
      const prepared = async (x, projectId, profile = path.join(DIRS.data, "browser-profiles", `chat-t${++n}`)) => {
        const logins = loginsOf({ workspaceId: x.ws.id, projectId, profile, stocks: workspaceProfiles(x.ws.id) });
        await logins.prepare();
        const b = new FiledBrowser(profile);
        return Object.assign(b, { logins, begin: () => logins.start(b), end: async () => { await logins.end(); b.save(); await logins.over(); } });
      };
      const start = async (...who) => { const b = await prepared(...who); await b.begin(); return b; };
      const erase = (x, files = false) => json(`${base}/api/workspaces/${x.ws.id}`, { method: "DELETE", body: JSON.stringify({ name: x.ws.name, ...(files ? { files: true, seen: null } : {}) }) });
      await fn({ base, root, make, prepared, start, erase, own: (x, id) => { allowed.set(id, true); store.setOwnedLogins([...allowed.keys()].map((projectId) => ({ projectId, domains: ["example.com"] })), T); return x; } });
    });
  } finally { for (const [k, v] of Object.entries(before)) if (v === undefined) delete process.env[k]; else process.env[k] = v; }
}
/** Signs in at a website of its project and at another one, with cookies and Local Storage. */
function signIn(b, v = "new") {
  b.put(cookie("sid", v), cookie("other", v, { domain: ".example.org" }));
  for (const host of ["shop.example.com", "www.example.org"]) b.ls[`https://${host}`] = { token: `placeholder-${v}` };
}

/** A row for `place` in every table of stock.db, and for its ids in every `login_` table of the main one. */
function seedTables({ kind, id }, chat) {
  const place = stock.placeOf({ kind, id }), profile = path.join(DIRS.data, "browser-profiles", `chat-seed${++n}`);
  fs.mkdirSync(profile, { recursive: true }); // one that is not there has no row for long
  const fill = (of, { name, cols }, known) => {
    const sql = of.prepare("SELECT sql FROM sqlite_master WHERE name = ?").get(name).sql, one = new Map([...sql.matchAll(/CHECK\s*\(\s*(\w+)\s+IN\s*\(\s*'([^']*)'/gi)].map((m) => [m[1], m[2]]));
    const row = cols.filter((c) => c.name in known || (c.notnull && c.dflt_value === null) || (c.pk && !/INT/i.test(c.type))).map((c) => [c.name, known[c.name] ?? one.get(c.name) ?? (/INT|REAL/i.test(c.type) ? T : `seed-${name}-${++n}`)]);
    of.prepare(`INSERT OR REPLACE INTO ${name} (${row.map((f) => f[0]).join(", ")}) VALUES (${row.map(() => "?").join(", ")})`).run(...row.map((f) => f[1]));
  };
  withStock((of) => { for (const t of tables(of, "%")) { assert.ok(t.cols.some((c) => ["place", "line"].includes(c.name)), `${t.name} knows no place: nobody clears it`); fill(of, t, { place, line: place, profile }); } });
  const request = `request-${++n}`;
  for (const t of tables(db, "login\\_%' ESCAPE '\\")) {
    if (t.name === "login_owned" && kind !== "project") continue;
    fill(db, t, { ...(kind === "project" ? { project_id: id } : { workspace_id: id }), scope_kind: kind, scope_id: id, ...(t.name === "login_requests" ? { id: request } : { request_id: request }), ...(chat ? { chat_id: chat } : {}) });
  }
}

test("(1) every row, every folder, what waits and every key go with the workspace, with its files and without", () => world(async (w) => {
  const full = async (name) => {
    const x = await w.make(name), chat = await makeChat(w.base, x.ws.id);
    store.updateChat(chat.id, { projectId: x.own });
    for (const place of x.places) seedTables(place, chat.id);
    for (const dir of [...workspaceProfiles(x.ws.id), unreadProfile(x.ws.id), byHandProfile(x.ws.id), siteDataDir(x.own), siteDataDir(x.plain), projectBrowserProfile(x.own)]) file(path.join(dir, "Default", "Cookies"), `placeholder of ${name}`);
    const keys = await Promise.all(x.places.map((scope) => ok(`${w.base}/api/logins/import`, { method: "POST", body: JSON.stringify({ scope }) })));
    return { ...x, chat, keys };
  };
  for (const files of [false, true]) {
    const [a, b] = [await full("Falls"), await full("Stays")];
    file(path.join(`${siteDataDir(a.own)}.new`, "Default", "half")); // broken off while it was made
    const has = (x) => [rowsOf(...x.ids, x.chat.id), pathsOf(...x.ids)], before = has(b);
    assert.deepEqual([new Set(before[0].map((r) => r.split(":")[0])).size, has(a)[0].length], [withStock((of) => tables(of, "%").length) + tables(db, "login\\_%' ESCAPE '\\").length - 1, before[0].length], "the seed reached every table but the one of the outcomes, which knows its request");
    const outcomes = () => db.prepare("SELECT COUNT(*) AS n FROM login_outcomes").get().n, had = outcomes();
    assert.equal((await ok(`${w.base}/api/workspaces/${a.ws.id}/deletion`)).counts.importedWebsites, 3);
    const r = await w.erase(a, files);
    assert.deepEqual([r.status, r.body.filesDeleted, r.body.leftBehind], [200, files || undefined, undefined], JSON.stringify(r.body));
    assert.equal(fs.existsSync(a.ws.path), !files);
    nothingOf([...a.ids, a.chat.id], `files: ${files}`);
    assert.equal(outcomes(), had / 2);
    assert.deepEqual(has(b), before, "the neighbour lost something");
    const answers = async (x) => Promise.all(x.keys.map(async (k) => (await json(`${w.base}/api/logins/import/${k.importId}`, { method: "POST", body: "{}" })).body.code));
    assert.deepEqual([await answers(a), await answers(b)], [["OVER", "OVER", "OVER"], ["BODY", "BODY", "BODY"]], "the key for a place that is gone");
    for (const scope of a.places) assert.equal((await json(`${w.base}/api/logins/import`, { method: "POST", body: JSON.stringify({ scope }) })).body.code, "SCOPE");
    assert.equal((await w.erase(b, files)).status, 200);
    nothingOf([...b.ids, b.chat.id]);
  }
}));

test("(2) a browser that is closing brings nothing back", (t) => world(async (w) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const UNDECIDED = { decided: () => {}, asked: (b) => b.logins.asked("shop.example.com"), typing: (b) => b.logins.typing("www.example.org", { login: false }) };
  for (const [state, waits] of Object.entries(UNDECIDED)) for (const ends of ["before", "after"]) {
    const x = await w.make("Closing"), chat = (id) => path.join(DIRS.data, "browser-profiles", `chat-${id}`), open = [];
    for (const [projectId, profile] of [[null, workspaceProfiles(x.ws.id)[0]], [null, chat(`w${++n}`)], [x.own, projectBrowserProfile(x.own)], [x.own, chat(`o${++n}`)], [x.plain, projectBrowserProfile(x.plain)], [x.plain, chat(`p${++n}`)]]) {
      const b = await w.start(x, projectId, profile);
      await waits(b);
      signIn(b);
      await b.logins.read();
      b.save();
      open.push(b);
    }
    if (ends === "before") for (const b of open) await b.end();
    const r = await w.erase(x);
    assert.deepEqual([r.status, r.body.leftBehind], [200, undefined], JSON.stringify(r.body));
    if (ends === "before") assert.deepEqual(open.map((b) => b.logins.holds), open.map(() => false), `${state}: what waited stays in memory`);
    else for (const b of open) { signIn(b, "late"); await b.end(); }
    t.mock.timers.tick(HOLD_MS + 1);
    await readAllLogins();
    nothingOf(x.ids, `${state}, ended ${ends} the deletion`);
    if (ends === "after") assert.deepEqual(open.filter((b) => fs.existsSync(b.profile)).map((b) => b.profile), [], `${state}: a profile stayed`);
  }
}));

// A lock nobody here can judge: every look at it asks the seam, as with one of a project's container.
const lock = (profile) => { fs.mkdirSync(profile, { recursive: true }); fs.rmSync(path.join(profile, "SingletonLock"), { force: true }); fs.symlinkSync("elsewhere-7", path.join(profile, "SingletonLock")); };
/** `run({ step })` over and over, each time with `falls()` at the next step, until it goes through without. A step is a look at a lock, or `step()`. → how many there are. */
async function atEveryStep(run) {
  for (let at = 1; ; at++) {
    let steps = 0, falls = null, fell = false;
    const step = async () => { if (falls && ++steps === at) { fell = true; await falls(); } return false; };
    setProfileLockSeam(step);
    try { await run({ step, at, fallsWith: (fn) => { falls = fn; }, fell: () => fell }); } finally { setProfileLockSeam(null); }
    if (!fell) return at - 1;
  }
}

test("(3) the deletion falls into any step of a start and of an end", (t) => world(async (w) => {
  const chores = [{ kind: "set", origin: "https://www.example.org", items: [["token", "placeholder-due"]] }, { kind: "clear", origin: "https://old.example.org" }];
  for (const [kind, who] of Object.entries({ workspace: () => null, own: (x) => x.own, plain: (x) => x.plain, "gets one of its own": (x) => x.plain })) for (const what of ["workspace", "project"]) {
    if (kind === "workspace" && what === "project") continue;
    const steps = await atEveryStep(async ({ step, at, fallsWith, fell }) => {
      const x = await w.make("Steps"), projectId = who(x), ids = what === "workspace" ? x.ids : [projectId];
      const first = await w.start(x, null);
      signIn(first, "shared");
      await first.end();
      for (const place of x.places) stock.addChores(stock.placeOf(place), chores, T);
      const profile = path.join(DIRS.data, "browser-profiles", `chat-s${++n}`);
      for (const p of [...workspaceProfiles(x.ws.id), profile]) lock(p);
      let over = false, meanwhile = false;
      fallsWith(() => {
        meanwhile = !over;
        if (what === "project") return void store.deleteProject(x.ws.id, projectId);
        store.deleteWorkspace(x.ws.id); // with what the route does around it, erase.js
        for (const p of [...workspaceProfiles(x.ws.id), projectBrowserProfile(x.own), projectBrowserProfile(x.plain)]) fs.rmSync(p, { recursive: true, force: true });
      });
      const b = await w.prepared(x, projectId, profile);
      b.gate = step;
      await b.begin();
      if (kind === "gets one of its own") w.own(x, projectId);
      signIn(b);
      await b.logins.read();
      const inIt = siteDataDir(projectId ?? "none");
      if (fs.existsSync(inIt)) lock(inIt);
      await b.end();
      over = true;
      await step(); // and right behind it
      if (!fell()) return;
      nothingOf(ids, `${kind}, the ${what} is deleted at step ${at}`);
      if (what === "workspace" && meanwhile) assert.equal(fs.existsSync(profile), false, `${kind}, step ${at}: its profile stayed`);
    });
    t.diagnostic(`${kind}, ${what} deleted: ${steps} steps`);
    assert.ok(steps > 5, `${kind}: ${steps} steps`);
  }
}));

test("(4) what an older version left is not begun for a workspace that went meanwhile", (t) => world(async (w) => {
  const before = process.env.CBASE_CHROMIUM;
  // What it left cannot be read: then it is set aside, for the next time. A program that is there and ends at once: of a path without one the server would look for a browser of this machine.
  const none = file(path.join(w.root, "no-browser"), "#!/bin/sh\nexit 1\n");
  fs.chmodSync(none, 0o755);
  process.env.CBASE_CHROMIUM = none;
  t.mock.method(console, "warn", () => {});
  try {
    for (const apart of [false, true]) {
      const steps = await atEveryStep(async ({ step, at, fallsWith, fell }) => {
        const x = await w.make("Older", { seeded: false }), [own, inherited] = workspaceProfiles(x.ws.id), byHand = byHandProfile(x.ws.id);
        if (!apart) store.deleteProject(x.ws.id, x.own);
        for (const p of apart ? [own, inherited, byHand] : [own, byHand]) { file(path.join(p, "Default", "Cookies")); file(path.join(p, "Default", "Preferences"), "{}"); lock(p); }
        fallsWith(() => { for (const p of [own, inherited, byHand]) fs.rmSync(p, { recursive: true, force: true }); store.deleteWorkspace(x.ws.id); });
        const b = await w.prepared(x, null);
        b.gate = step;
        await b.begin();
        await b.end();
        await step();
        if (fell()) nothingOf(x.ids, `${apart ? "one of its own" : "none"}, step ${at}`);
      });
      t.diagnostic(`${steps} steps`);
      assert.ok(steps > 3, `${steps} steps`);
    }
    // While the browser that reads it is still starting. Here the profile is there all the time: what is in it goes with the route, not with the rows.
    const go = path.join(w.root, "go"), slow = file(path.join(w.root, "slow-browser"), `#!/bin/sh\nwhile [ ! -e "${go}" ]; do sleep 0.05; done\nexit 1\n`), x = await w.make("Older", { seeded: false }), [own] = workspaceProfiles(x.ws.id);
    fs.chmodSync(slow, 0o755);
    process.env.CBASE_CHROMIUM = slow;
    store.deleteProject(x.ws.id, x.own);
    file(path.join(own, "Default", "Cookies"));
    const starts = w.prepared(x, null);
    await waitFor(() => fs.readdirSync(path.join(DIRS.data, "logins")).some((name) => name.startsWith("seed-")), "it is being read");
    store.deleteWorkspace(x.ws.id);
    file(go);
    await starts;
    assert.deepEqual([rowsOf(...x.ids), pathsOf(...x.ids).filter((p) => p.startsWith(path.join(DIRS.data, "logins")))], [[], []], "set aside for a workspace that is not there");
  } finally { if (before === undefined) delete process.env.CBASE_CHROMIUM; else process.env.CBASE_CHROMIUM = before; }
}));

test("(5) what cannot be removed is said while the workspace is still there", { skip: process.getuid?.() === 0 && "root removes everything" }, () => world(async (w) => {
  const x = await w.make("Held"), stockFile = path.join(DIRS.data, "logins", "stock.db");
  for (const place of x.places) seedTables(place);
  const refused = async (names) => {
    const r = await w.erase(x);
    assert.deepEqual([r.status, r.body.code, r.body.leftBehind.some((l) => l.includes(names))], [500, "FILES_LEFT", true], JSON.stringify(r.body));
    assert.ok(store.getWorkspace(x.ws.id) && r.body.error.includes(names));
  };
  withStock((of) => of.exec("CREATE TRIGGER held BEFORE DELETE ON cookies BEGIN SELECT RAISE(ABORT, 'held'); END"));
  await refused(stockFile);
  assert.ok(rowsOf(x.own).length, "half of it went");
  withStock((of) => of.exec("DROP TRIGGER held"));
  const held = path.dirname(file(path.join(siteDataDir(x.own), "Default", "Cookies")));
  fs.chmodSync(held, 0o500);
  try { await refused(siteDataDir(x.own)); } finally { fs.chmodSync(held, 0o700); }
  assert.equal((await w.erase(x)).status, 200);
  nothingOf(x.ids);
  // Not opened at the start: nobody can look into it, and that is no reason to keep the workspace.
  const y = await w.make("Closed");
  seedTables(y.places[0]);
  stock.closeStock();
  try {
    const r = await w.erase(y);
    assert.deepEqual([r.status, r.body.leftBehind], [200, [stockFile]], JSON.stringify(r.body));
  } finally { stock.openStock(DIRS.data); }
  assert.ok(rowsOf(y.ws.id).length);
  forgetGoneLogins(); // the next start
  nothingOf(y.ids);
}));
