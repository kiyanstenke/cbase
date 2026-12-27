// Which websites are a project's own is written down whatever lies in the profiles (electron/server/logins/{session,site-data}.js, browser-profiles.js `originsWithDatabase`). A program in a project container can give a
// folder any name, and a page at an address in brackets gets one that is no address as it stands. The real server and its databases, played browsers whose files lie in their profile.
//   (1) the folders of databases: an address in brackets is read as one, a name that is no website's belongs to nobody
//   (2) with such folders in the stock of the workspace: the state of the gateway, an import and its removal go through, and a project's sign-in stays the project's
//   (3) what the project's line has of the workspace's there cannot be marked for clearing: whose the website is counts all the same, and the marking is made up for
//   (4) the state cannot be written down: from then on a project's browser gives nothing to anybody, until the gateway has said it once more
//
// Sabotages, each seen red: the brackets left as they are, or the comparison with `u.origin` out of originOfFolder ⇒ (1); its `try` ⇒ (2); the `try` of takeOut, or the loop over `unclear` ⇒ (3); `gatewaySaid(null)` out of the `catch` of takeOwned ⇒ (4).
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { DIRS } from "../electron/server/app-state.js";
import { dropDatabases, originsWithDatabase } from "../electron/server/browser-profiles.js";
import { workspaceProfiles } from "../electron/server/logins/forget.js";
import { beginLogins, readAllLogins } from "../electron/server/logins/session.js";
import * as stock from "../electron/server/logins/stock.js";
import * as store from "../electron/server/store.js";
import { db } from "../electron/server/store/db.js";
import { FiledBrowser, cookie } from "./login-browser.mjs";
import { LS, world } from "./login-import-world.mjs";
import { json } from "./server-harness.mjs";

const FOLDERS = ["http_[__1]_8080", "http_[__1]_80", "https_%_0", "https_ada@pay.example.com_0", "https_[_0", "https_a b_0", "https_shop.example.com_99999"];
const databases = (profile, names = FOLDERS) => { for (const n of names) { const dir = path.join(profile, "Default", "IndexedDB", `${n}.indexeddb.leveldb`); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, "1.log"), "x"); } };
const filed = { browserOn: (profile) => new FiledBrowser(profile), stocks: (id) => workspaceProfiles(id) };
const say = (base, ...projects) => json(`${base}/api/login-gate/owned`, { method: "PUT", body: JSON.stringify({ projects: projects.map(([projectId, ...names]) => ({ projectId, names })) }) });
/** What was logged as an error during `fn`. */
async function errors(fn) { const lines = [], real = console.error; console.error = (...a) => lines.push(a.join(" ")); try { await fn(); } finally { console.error = real; } return lines; }

test("(1) the names of the folders", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-names-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  databases(dir, [...FOLDERS, "https_shop.example.com_0"]);
  assert.deepEqual(originsWithDatabase(dir).sort(), ["http://[::1]", "http://[::1]:8080", "https://shop.example.com"]);
  dropDatabases(dir, ["http://[::1]:8080", "https://pay.example.com"]);
  const left = fs.readdirSync(path.join(dir, "Default", "IndexedDB"));
  assert.deepEqual([left.length, left.some((n) => n.startsWith("http_[__1]_8080"))], [FOLDERS.length, false]);
});

test("(2) with such folders in the stock", () => world(async ({ base, ws, w, workspace, project, prepared, bring, remove, kept, list }) => {
  const p = await project("one"), q = await project("two"), profile = path.join(DIRS.data, "browser-profiles", "proj-container");
  await bring(workspace, { cookies: [cookie("sid", "bank")], storage: [LS("example.com")] });
  const a = await prepared(p, { profile });
  await a.begin();
  a.ls["https://seen.example"] = { a: "b" };
  databases(profile);
  await a.end();
  assert.ok(workspaceProfiles(ws.id).some((s) => fs.existsSync(path.join(s, "Default", "IndexedDB", "https_%_0.indexeddb.leveldb"))), "starting point: they are in the stock");

  assert.deepEqual(await say(base, [p, "shop.example.org"]), { status: 200, body: { ok: true } });
  assert.deepEqual(store.ownedLogins(p), ["example.org"]);
  const b = await prepared(p);
  await b.begin();
  b.put(cookie("shop", "ofOne", { domain: "shop.example.org" }));
  await b.end();
  assert.deepEqual([kept(w), kept(`proj:${p}`)], [["sid=bank"], ["shop=ofOne"]]);
  const other = await prepared(q);
  await other.begin();
  assert.deepEqual(other.has(), ["sid=bank"], "another project has this one's account");
  await other.end();

  await bring(workspace, { cookies: [cookie("sid", "again")], storage: [LS("example.com", "again")] });
  await remove(workspace);
  assert.deepEqual([kept(w), await list(workspace)], [[], []]);
}, filed));

test("(3) what is due cannot be written down", () => world(async ({ base, project }) => {
  const p = await project("one"), other = new DatabaseSync(path.join(DIRS.data, "logins", "stock.db"), { timeout: 5_000 }), cleared = () => stock.choresAfter(`proj:${p}`, 0).map((c) => c.origin);
  try {
    other.exec("CREATE TRIGGER full BEFORE INSERT ON chores BEGIN SELECT RAISE(ABORT, 'no room for secretly'); END");
    const lines = await errors(async () => { assert.equal((await say(base, [p, "login.example.com"])).status, 200); await readAllLogins(); });
    assert.deepEqual([store.ownedLogins(p), cleared()], [["example.com"], []]);
    assert.ok(lines.length > 0 && !/secretly|example\.com/.test(lines.join()), lines.join("\n"));
    other.exec("DROP TRIGGER full");
  } finally { other.close(); }
  await readAllLogins();
  assert.ok(cleared().includes("https://login.example.com"), `${cleared()}`);
  const n = cleared().length;
  await readAllLogins();
  assert.equal(cleared().length, n, "once");
}));

test("(4) the state cannot be written down", () => world(async ({ base, w, project, start, kept }) => {
  const p = await project("one"), before = process.env.CBASE_CONTAINER;
  process.env.CBASE_CONTAINER = "1";
  try {
    beginLogins();
    await say(base);
    const a = await start(p), shop = cookie("sid", "ofOne");
    db.exec("CREATE TRIGGER full BEFORE INSERT ON login_owned BEGIN SELECT RAISE(ABORT, 'full'); END");
    try { await errors(async () => assert.equal((await say(base, [p, "example.com"])).status, 500)); } finally { db.exec("DROP TRIGGER full"); }
    a.put(shop);
    await readAllLogins();
    assert.deepEqual(kept(w), [], "the gateway had said that it is the project's");
    assert.equal((await say(base, [p, "example.com"])).status, 200);
    a.put(cookie("free", "one", { domain: ".example.net" }));
    await a.end();
    assert.deepEqual([kept(w), kept(`proj:${p}`)], [[], ["free=one", "sid=ofOne"]]);
  } finally { if (before === undefined) delete process.env.CBASE_CONTAINER; else process.env.CBASE_CONTAINER = before; }
}));
