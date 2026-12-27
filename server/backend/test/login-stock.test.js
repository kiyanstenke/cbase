// The kept sign-ins of the agents' browsers (electron/server/logins/stock.js, logins/forget.js).
//   (1) which cookie is which: the fields a browser tells cookies apart by, and none that change with a visit; what is stored is what `Storage.setCookies` takes
//   (2) a place: new, changed, signed out, back again; two places know nothing of each other; cookies of a session and those that are over are not handed out
//   (3) a website: its hosts, what a frame of others keeps for it, and nobody whose name only ends alike; replaced and removed in one step, or not at all
//   (4) full: nothing new comes in, what is there is replaced and deleted, one line in the log without a name or a value
//   (5) Local Storage: chores in their order, per line; how far a profile is
//   (6) the file: only this user reads it, a value that was signed out is not in it any more, and it is there after a restart
//   (7) with a project or a workspace everything goes, on the disk too, also when nobody was there to hear of the deletion; 30 days; what is a project's own again stays
//   (8) through the real server: opened at the start, deleting reaches it; a broken file costs the sign-ins and not the server, and is not taken for an empty one
//  (10) a copy of a website: replaced whole or not at all, with whether it was by hand and whether somebody signed in; given up with what is in it or without; empty it goes after thirty days
//  (11) which cookies are newer than the Local Storage in the stocks or in a profile: once per website, the last time; what a browser that gives back its own knows of; an import brings both; how long it is remembered
//   (9) no project container gets to /api/logins/**, whatever stands behind it
//
// Sabotages, each seen red: each of the seven fields out of cookieKey, "partitionKey" out of FIELDS ⇒ (1); `gone` not written, not lifted by a cookie that is back, the check of `expires` ⇒ (2); a match by ending without the
// dot, `top_site` out of UNDER, atOnce without its transaction ⇒ (3); `room` not asked ⇒ (4); no ORDER BY ⇒ (5); the mode of the file, secure_delete ⇒ (6); forgetGoneLogins without the folders, dropSite out of
// sweepLogins, a table out of PLACE_COLUMNS ⇒ (7); the event of the workspace, initLogins or its `catch` out of server.js ⇒ (8); the row "logins" out of fence-table.js ⇒ (9);
// `cut` in putWhole or dropCopy always or never, the row left with `copy` null, putWhole without its transaction, touchCopies empty, `left` not asked in sweepStock ⇒ (10); dropProfile out of copyProfileRow ⇒ (5); either condition out of the reopening in settleChanged, the number not asked there, forgetChange out of replaceSite, either kind of row swept without its question ⇒ (11).
import "./no-real-cli.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";
import { DatabaseSync } from "node:sqlite";
import * as store from "../electron/server/store.js";
import * as stock from "../electron/server/logins/stock.js";
import { forgetGoneLogins, initLogins, siteDataDir, sweepLogins, unreadProfile } from "../electron/server/logins/forget.js";
import { fenceVerdict } from "../electron/server/projectbox/fence.js";
import { startServer } from "../electron/server/server.js";
import { setDirs } from "../electron/server/app-state.js";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "login-stock-"));
after(() => { stock.closeStock(); fs.rmSync(root, { recursive: true, force: true }); });
const T = 1_800_000_000_000, LATER = T / 1000 + 86_400 * 100, W = "ws:w", P = "proj:p";
/** As `Storage.getCookies` says it. */
const cookie = (name, over = {}) => ({ name, value: `placeholder-${name}`, domain: ".example.com", path: "/", expires: LATER, size: 20, httpOnly: true, secure: true, session: false, sameSite: "Lax", priority: "Medium", sourceScheme: "Secure", sourcePort: 443, ...over });
const names = (place, now = T) => stock.cookiesOf(place, now).map((c) => c.cookie.name).sort();
const workspace = (id) => store.createWorkspace({ id, name: id, path: root, createdAt: 1 }).id, project = (ws, id) => store.addProject(ws, { id, name: id, path: root, createdAt: 1 }).id;
const fresh = (name) => { const dir = path.join(root, name); fs.mkdirSync(dir); stock.openStock(dir); return dir; };

test("(1) which cookie is which, and what is kept of it", () => {
  const c = cookie("sid"), key = stock.cookieKey(c), frame = (topLevelSite, hasCrossSiteAncestor) => ({ partitionKey: { topLevelSite, hasCrossSiteAncestor } });
  const others = [{ domain: "example.com" }, { path: "/a" }, { name: "SID" }, { sourceScheme: "NonSecure" }, { sourcePort: 8443 }, frame("https://example.net", true), frame("https://example.net", false), frame("https://example.org", true)];
  assert.equal(new Set([key, ...others.map((o) => stock.cookieKey({ ...c, ...o }))]).size, others.length + 1);
  for (const same of [{ value: "x" }, { expires: 1 }, { httpOnly: false }, { sameSite: "None" }, { priority: "High" }, { size: 1 }]) assert.equal(stock.cookieKey({ ...c, ...same }), key, Object.keys(same)[0]);
  assert.ok(!key.includes("sid") && key.length === 43);
  fresh("one");
  const whole = cookie("sid", frame("https://example.net", true));
  stock.saveCookies(W, { put: [whole] }, T);
  const { size: _size, session: _session, ...settable } = whole;
  assert.deepEqual(stock.cookiesOf(W, T), [{ key: stock.cookieKey(whole), at: T, cookie: settable }]);
});

test("(2) a place: new, changed, signed out, back again", () => {
  fresh("two");
  const [a, b] = [cookie("a"), cookie("b")], key = stock.cookieKey(a);
  assert.equal(stock.saveCookies(W, { put: [a, b, cookie("of a session", { expires: -1, session: true })] }, T), 2);
  stock.saveCookies(P, { put: [cookie("p")] }, T);
  assert.deepEqual([names(W), names(P)], [["a", "b"], ["p"]]);
  stock.saveCookies(W, { put: [{ ...a, value: "placeholder-new" }] }, T + 1);
  assert.deepEqual(stock.cookiesOf(W, T).map((c) => [c.cookie.name, c.cookie.value, c.at]), [["a", "placeholder-new", T + 1], ["b", "placeholder-b", T]], "what changed last stands first");
  stock.saveCookies(W, { gone: [key] }, T + 2);
  assert.deepEqual([names(W), [...stock.goneOf(W)], [...stock.goneOf(P)]], [["b"], [[key, T + 2]], []]);
  stock.saveCookies(W, { put: [a] }, T + 3);
  assert.deepEqual([names(W), stock.goneOf(W).size], [["a", "b"], 0], "signed in again");
  assert.deepEqual(names(W, LATER * 1000), [], "what is over is not handed out, whether somebody swept or not");
});

test("(3) a website: its hosts and frames, and nobody whose name ends alike", () => {
  fresh("three");
  const all = [cookie("domain"), cookie("host", { domain: "example.com" }), cookie("below", { domain: "a.b.example.com" }), cookie("ends alike", { domain: ".notexample.com" }), cookie("letter", { domain: "x-example.com" }),
    cookie("other", { domain: ".example.org" }), cookie("framed", { domain: ".example.org", partitionKey: { topLevelSite: "https://example.com", hasCrossSiteAncestor: true } }), cookie("elsewhere", { partitionKey: { topLevelSite: "https://example.net", hasCrossSiteAncestor: true } })];
  stock.saveCookies(W, { put: all }, T); stock.saveCookies(P, { put: all }, T);
  const stay = ["ends alike", "letter", "other"];
  assert.deepEqual(all.filter((c) => !stock.cookieIsUnder(c, "example.com")).map((c) => c.name).sort(), stay);
  const before = stock.cookiesOf(W, T);
  assert.throws(() => stock.replaceSite(W, "example.com", [cookie("new"), { ...cookie("broken"), expires: LATER, domain: "example.com", value: 1n }], [{ kind: "clear", origin: "https://example.com" }], T + 5));
  assert.deepEqual([stock.cookiesOf(W, T), stock.cutsOf(W).size, stock.choresAfter(W, 0)], [before, 0, []], "broken off in the middle: the state from before");
  assert.equal(stock.replaceSite(W, "example.com", [cookie("new"), cookie("of another", { domain: ".example.org" })], [{ kind: "clear", origin: "https://example.com" }], T + 5), 1);
  assert.deepEqual([names(W), [...stock.cutsOf(W)], stock.choresAfter(W, 0).length], [[...stay, "new"].sort(), [["example.com", T + 5]], 1]);
  assert.deepEqual([names(P).length, stock.cutsOf(P).size], [all.length, 0], "another place");
  assert.equal(stock.dropSite(P, "example.com"), all.length - stay.length);
  assert.deepEqual([names(P), stock.cutsOf(P).size], [stay, 0]);
  stock.saveCookies(P, { put: [cookie("under", { domain: "a_b.example" }), cookie("wild", { domain: "x.axb.example" })] }, T);
  assert.equal(stock.dropSite(P, "a_b.example"), 1, "a name is no pattern");
});

test("(4) full: nothing new, what is there goes on, one line in the log", (t) => {
  fresh("four");
  const lines = [], many = Array.from({ length: stock.PLACE_MAX }, (_, i) => cookie(`c${i}`));
  t.mock.method(console, "warn", (...a) => lines.push(a.join(" ")));
  assert.equal(stock.saveCookies(W, { put: many }, T), stock.PLACE_MAX);
  assert.equal(stock.saveCookies(W, { put: [cookie("one more"), cookie("and another"), { ...many[0], value: "placeholder-changed" }] }, T + 1), 1);
  assert.deepEqual([stock.cookiesOf(W, T).length, stock.cookiesOf(W, T)[0].cookie.value], [stock.PLACE_MAX, "placeholder-changed"]);
  assert.equal(lines.length, 1);
  assert.ok(!/one more|placeholder|example/.test(lines[0]), lines[0]);
  assert.equal(stock.saveCookies(W, { gone: [stock.cookieKey(many[1])], put: [cookie("one more")] }, T + 2), 1, "a sign-out makes room");
  assert.equal(stock.saveCookies(P, { put: [cookie("p")] }, T), 1);
});

test("(5) chores in their order, per line, and how far a profile is", () => {
  fresh("five");
  const origin = "https://example.com";
  assert.equal(stock.lastChore(W), 0);
  stock.addChores(W, [{ kind: "clear", origin }, { kind: "set", origin, items: [["k", "placeholder \u5bc6"], ["", ""]] }], T);
  stock.addChores(P, [{ kind: "clear", origin: "https://example.org" }], T);
  const [first, second] = stock.choresAfter(W, 0);
  assert.deepEqual([first.kind, first.items, second.kind, second.items, second.id > first.id], ["clear", null, "set", [["k", "placeholder \u5bc6"], ["", ""]], true]);
  assert.deepEqual([stock.choresAfter(W, first.id), stock.choresAfter(W, stock.lastChore(W)), stock.choresAfter(P, 0).length], [[second], [], 1]);
  assert.equal(stock.profileOf("main"), null);
  stock.setProfile("main", W, first.id); stock.setProfile("main", P, 0);
  assert.deepEqual(stock.profileOf("main"), { line: P, chore: 0 });
  stock.dropProfile("main");
  assert.equal(stock.profileOf("main"), null);
  assert.equal(stock.seededAt(W), null);
  stock.setSeeded(W, T); stock.setSeeded(W, T + 1);
  assert.equal(stock.seededAt(W), T, "once");
  // A copy under a name that stood on a line before: whoever is on none has a copy on none.
  stock.setProfile("from", W, 3); stock.setSeen("from", 7);
  stock.copyProfileRow("from", "to");
  assert.deepEqual([stock.profileOf("to"), stock.seenOf("to")], [{ line: W, chore: 3 }, 7]);
  stock.dropProfile("from");
  stock.copyProfileRow("from", "to");
  assert.equal(stock.profileOf("to"), null);
});

test("(11) what changed, and who knows of it", () => {
  fresh("eleven");
  const said = (place, after = 0) => stock.changedAfter(place, after).map((c) => `${c.site}${c.open ? "?" : ""}`), DAY = 86_400_000;
  assert.equal(stock.lastChange(), 0);
  const one = stock.noteChanged(W, ["a.example", "b.example"], T), before = stock.lastChange(), two = stock.noteChanged(W, ["a.example"], T);
  assert.deepEqual([said(W), said(W, before), said(P)], [["b.example?", "a.example?"], ["a.example?"], []], "once per website, the last time");
  stock.settleChanged(W, { noted: one, seen: before, unsure: [] });
  assert.deepEqual(said(W), ["b.example", "a.example?"], "a later change is not its own");
  stock.settleChanged(W, { noted: two, seen: before, unsure: [] });
  assert.deepEqual([said(W), stock.openChanges(W)], [["b.example", "a.example"], []]);
  stock.settleChanged(W, { noted: new Map(), seen: before, unsure: ["b.example"] });
  assert.deepEqual(said(W), ["b.example?", "a.example?"], "one that began before the change, with a storage that was too old for the other one already");
  // With the time: a workspace's as soon as it has no cookie there, a project's as soon as every profile of it knows.
  stock.saveCookies(W, { put: [cookie("sid", { domain: ".b.example", expires: (T + 90 * DAY) / 1000 })] }, T);
  stock.noteChanged(P, ["c.example", "d.example"], T);
  stock.setProfile("folder", P, 0); stock.setSeen("folder", stock.lastChange() - 1);
  stock.sweepStock(T + 29 * DAY);
  assert.deepEqual([said(W).length, said(P).length], [2, 2]);
  stock.sweepStock(T + 31 * DAY);
  assert.deepEqual([said(W), said(P)], [["b.example?"], ["d.example?"]]);
  stock.replaceSite(W, "b.example", [], [{ line: P, kind: "clear", origin: "https://d.example" }], T);
  assert.deepEqual([said(W), said(P)], [[], ["d.example?"]], "both parts of that website are new, and of no other one");
  stock.replaceSite(P, "d.example", [], [], T);
  assert.deepEqual(said(P), []);
});

test("(6) the file is this user's alone, forgets what was signed out, and is there after a restart", () => {
  const dir = fresh("six"), folder = path.join(dir, "logins"), mode = (f) => (fs.statSync(f).mode & 0o777).toString(8);
  stock.saveCookies(W, { put: [cookie("kept"), cookie("out", { value: "placeholder-signed-out-7f3a" })] }, T);
  assert.deepEqual([mode(folder), ...fs.readdirSync(folder).map((f) => mode(path.join(folder, f)))], ["700", ...fs.readdirSync(folder).map(() => "600")]);
  stock.saveCookies(W, { gone: [stock.cookieKey(cookie("out"))] }, T);
  stock.closeStock(); // brings the log beside the file into it
  assert.deepEqual(fs.readdirSync(folder).filter((f) => fs.readFileSync(path.join(folder, f)).includes("signed-out-7f3a")), []);
  assert.ok(fs.readFileSync(path.join(folder, "stock.db")).includes("placeholder-kept"), "the search finds what is there");
  assert.equal(stock.stockReady(), false);
  fs.chmodSync(path.join(folder, "stock.db"), 0o644);
  stock.openStock(dir);
  assert.deepEqual([stock.stockReady(), names(W), mode(path.join(folder, "stock.db"))], [true, ["kept"], "600"]);
});

test("(7) everything goes with the project and the workspace, and with the time", () => {
  const dir = path.join(root, "seven"), kept = () => stock.placesHeld();
  fs.mkdirSync(dir);
  setDirs({ data: dir, scratch: path.join(dir, "scratch"), attachments: path.join(dir, "attachments"), outputs: path.join(dir, "outputs") });
  store.initStore(dir); initLogins(dir);
  const ws = workspace("ws-7"), p = project(ws, "p7"), q = project(ws, "q7");
  const [w, one, two] = [stock.placeOf({ kind: "workspace", id: ws }), stock.placeOf({ kind: "project", id: p }), stock.placeOf({ kind: "project", id: q })];
  assert.deepEqual([w, one], [`ws:${ws}`, `proj:${p}`]);
  // One in each table, and nothing else of that place in it.
  const fill = (place) => { stock.saveCookies(place, { put: [cookie("a")], gone: ["k"] }, T); stock.replaceSite(place, "example.org", [], [{ kind: "clear", origin: "https://example.org" }], T); stock.putWhole(place, "example.net", { cookies: [], old: [], copy: { byHand: false } }, T); stock.setProfile(`of ${place}`, place, 0); stock.setSeeded(place, T); };
  const unread = (id) => path.join(unreadProfile(id), "Default");
  for (const place of [w, one, two]) fill(place);
  for (const id of [p, q]) { fs.mkdirSync(siteDataDir(id), { recursive: true }); fs.writeFileSync(path.join(siteDataDir(id), "file"), "placeholder"); }
  fs.mkdirSync(unread(ws), { recursive: true });
  forgetGoneLogins();
  assert.deepEqual([kept(), fs.existsSync(unread(ws))], [[w, one, two].sort(), true], "nobody was deleted");
  stock.addChores(one, [{ kind: "clear", origin: "https://example.org" }], 1);
  stock.sweepStock(T);
  store.deleteProject(ws, p); // nobody listens here: the next look makes up for it
  forgetGoneLogins();
  assert.deepEqual([kept(), fs.existsSync(siteDataDir(p)), fs.existsSync(siteDataDir(q))], [[w, two].sort(), false, true]);
  const db = new DatabaseSync(path.join(dir, "logins", "stock.db"), { readOnly: true });
  for (const [table, column] of [["copies", "place"], ["cookies", "place"], ["gone", "place"], ["cuts", "place"], ["places", "place"], ["chores", "line"], ["profiles", "line"], ["swept", "line"]]) assert.deepEqual(db.prepare(`SELECT ${column} AS x FROM ${table} WHERE ${column} = ?`).all(one), [], table);
  db.close();
  // Time. What was the project's own stays as long as it is, and thirty days longer.
  store.setOwnedLogins([{ projectId: q, domains: ["example.com"] }], T);
  store.setOwnedLogins([], T + 1);
  sweepLogins(T + stock.KEEP_MS);
  assert.deepEqual([names(two), stock.goneOf(two).size, stock.choresAfter(two, 0).length], [["a"], 0, 0], "sign-outs and chores are thirty days old, the website one moment less");
  store.setOwnedLogins([{ projectId: q, domains: ["example.com"] }], T + 2);
  sweepLogins(T + stock.KEEP_MS + 1);
  assert.deepEqual(names(two), ["a"], "it is its own again");
  store.setOwnedLogins([], T + 3);
  sweepLogins(T + stock.KEEP_MS + 3);
  assert.deepEqual([names(two), names(w), store.endedOwnedLogins(Infinity).length], [[], ["a"], 0]);
  store.deleteWorkspace(ws);
  forgetGoneLogins();
  assert.deepEqual([kept(), fs.readdirSync(path.join(dir, "logins", "site-data")), fs.readdirSync(path.join(dir, "logins", "unread"))], [[], [], []]);
});

test("(10) a copy: a website whole, as one browser has it", () => {
  fresh("ten");
  const old = stock.cookieKey(cookie("old")), sites = () => [...stock.copiesOf(P)], put = (more, now) => stock.putWhole(P, "example.com", { cookies: [cookie("new")], old: [old], ...more }, now);
  stock.saveCookies(P, { put: [cookie("old"), cookie("other", { domain: ".example.org" })] }, T);
  put({ copy: { byHand: true } }, T + 1);
  assert.deepEqual([names(P), sites(), [...stock.goneOf(P).keys()], stock.cutsOf(P).size], [["new", "other"], [["example.com", { byHand: true }]], [old], 0]);
  put({ copy: { byHand: false }, anew: true }, T + 2);
  assert.deepEqual([sites(), [...stock.cutsOf(P)]], [[["example.com", { byHand: false }]], [["example.com", T + 2]]], "somebody has signed in there");
  put({}, T + 3);
  assert.deepEqual([sites(), names(P)], [[], ["new", "other"]], "its own website is no copy");
  // Broken off, nothing has happened.
  assert.throws(() => put({ copy: { byHand: true }, cookies: [cookie("whole"), null] }, T + 4));
  assert.deepEqual([sites(), names(P)], [[], ["new", "other"]]);
  // Given up: with what is in it, or without.
  const key = stock.cookieKey(cookie("new"));
  put({ copy: { byHand: true } }, T + 5);
  stock.dropCopy(P, "example.com", null, {}, T + 6);
  assert.deepEqual([sites(), names(P), stock.cutsOf(P).get("example.com")], [[], ["new", "other"], T + 2]);
  put({ copy: { byHand: true } }, T + 7);
  stock.dropCopy(P, "example.com", [key], { anew: true }, T + 8);
  assert.deepEqual([sites(), names(P), stock.goneOf(P).has(key), stock.cutsOf(P).get("example.com")], [[], ["other"], false, T + 8], "nobody has signed out there");
  // Empty, it stands as long as a sign-out counts, from the last change of its browsers on; with something in it, for as long as that is there.
  put({ copy: { byHand: true }, cookies: [] }, T + 9);
  stock.saveCookies(P, { gone: [key] }, T + 9);
  stock.touchCopies(P, ["example.com"], T + 100);
  stock.sweepStock(T + 99 + stock.KEEP_MS);
  assert.equal(sites().length, 1);
  stock.saveCookies(P, { put: [cookie("new")] }, T + 100);
  stock.sweepStock(T + 100 + stock.KEEP_MS);
  assert.equal(sites().length, 1);
  stock.saveCookies(P, { gone: [key] }, T + 100);
  stock.sweepStock(T + 100 + stock.KEEP_MS);
  assert.equal(sites().length, 0);
});

test("(8) through the real server", async (t) => {
  const errors = [], start = async (dir) => { const server = await startServer({ port: 0, dataRoot: dir, webDir: path.join(root, "web"), pickDirectory: null, notify: null }); return { end: () => new Promise((r) => server.close(r)) }; };
  t.mock.method(console, "error", (...a) => errors.push(a.join(" ")));
  const dir = path.join(root, "eight");
  fs.mkdirSync(dir);
  const a = await start(dir);
  try {
    assert.equal(stock.stockReady(), true);
    const ws = workspace("ws-8"), p = project(ws, "p8");
    for (const [kind, id] of [["workspace", ws], ["project", p]]) stock.saveCookies(stock.placeOf({ kind, id }), { put: [cookie("a")] }, T);
    store.deleteProject(ws, p);
    assert.deepEqual(stock.placesHeld(), [`ws:${ws}`]);
    store.deleteWorkspace(ws);
    assert.deepEqual(stock.placesHeld(), [], "a workspace without a project");
  } finally { await a.end(); }
  stock.closeStock();
  const file = path.join(dir, "data", "logins", "stock.db");
  for (const f of fs.readdirSync(path.dirname(file))) fs.rmSync(path.join(path.dirname(file), f), { recursive: true });
  fs.writeFileSync(file, "placeholder: no database ".repeat(100));
  errors.length = 0;
  const b = await start(dir);
  try {
    assert.equal(stock.stockReady(), false, "a broken file passed for an empty one");
    assert.ok(errors.some((e) => e.includes("[logins]")) && !errors.some((e) => e.includes("placeholder")), errors.join("\n"));
    store.deleteWorkspace(workspace("ws-9"));
    assert.ok(fs.readFileSync(file, "utf8").startsWith("placeholder"), "the broken file was written over");
  } finally { await b.end(); }
});

test("(9) the fence: imports and their list belong to a person", () => {
  const instance = { projectId: "pA", instance: "main", identifier: "pA/main", subnet: "10.230.5.0/24", ip: "10.230.5.2" };
  for (const [method, p] of [["GET", "/api/logins/imports"], ["POST", "/api/logins/import"], ["POST", "/api/logins/import/i1"], ["DELETE", "/api/logins/imports"], ["GET", "/api/logins"]]) {
    const v = fenceVerdict({ source: instance.ip, token: "tA", method, path: p, instances: [instance], identifierOfToken: (x) => (x === "tA" ? instance.identifier : null) });
    assert.deepEqual([v.verdict, v.row?.family], ["403", "logins"], `${method} ${p}`);
    assert.match(v.reason, /only by a person/);
  }
});
