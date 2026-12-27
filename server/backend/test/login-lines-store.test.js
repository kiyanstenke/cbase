// Whose sign-ins a website's are, and what was imported (electron/server/store/login-lines.js).
//   (1) the state of the gateway is the whole one: what is new begins, what is missing ends, the same again changes nothing; projects nobody knows are left out
//   (2) two reasons for the same website: it is the project's own as long as one of them holds
//   (3) a time that ended is known for as long as asked, and one that began again is not forgotten with it; a project that has none any more, since when
//   (4) an import is one row per place and website; for a project the website is its own until it is removed; no column could hold a cookie
//   (5) deleting a project or a workspace takes its rows, and those of nobody else
//
// Sabotages, each seen red: the loop that ends what is missing out of setOwnedLogins, `since` written anew each time, `before.has(projectId)` ⇒ (1); ownedLogins for one `source` ⇒ (2);
// `COUNT(*) = COUNT(ended_at)` out of endedOwnedLogins, `ended_at <= ?` out of forgetOwnedLogin, `COUNT(*) = COUNT(ended_at)` or MAX out of projectsNoLongerApart ⇒ (3); own or disown out of putLoginImport or dropLoginImport ⇒ (4); each of the four lines in store/workspaces.js ⇒ (5).
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";
import * as store from "../electron/server/store.js";
import { db } from "../electron/server/store/db.js";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "login-lines-"));
store.initStore(root);
after(() => fs.rmSync(root, { recursive: true, force: true }));
let n = 0;
const place = () => {
  const ws = `ws-${++n}`, project = (id) => store.addProject(ws, { id: `${ws}-${id}`, name: id, path: root, createdAt: n }).id;
  store.createWorkspace({ id: ws, name: "W", path: root, createdAt: n });
  return { ws, one: project("one"), two: project("two") };
};
const T = 1_800_000_000_000;
const IMPORTED = { browser: "chrome", profile: "Default", profileLabel: "Work", device: "desk", cookies: 7, storage: 1, at: T };

test("(1) the whole state each time: begun, ended, unchanged", () => {
  const { one, two } = place();
  assert.deepEqual(store.setOwnedLogins([{ projectId: one, domains: ["example.com", "example.org"] }, { projectId: "nobody", domains: ["example.net"] }], T), [{ projectId: one, began: ["example.com", "example.org"], ended: [] }]);
  assert.deepEqual([store.ownedLogins(one), store.ownedLogins(two), store.ownedLogins("nobody")], [["example.com", "example.org"], [], []]);
  assert.deepEqual(store.setOwnedLogins([{ projectId: one, domains: ["example.org"] }, { projectId: one, domains: ["example.com"] }], T + 5), [], "the same in two parts");
  assert.deepEqual(db.prepare("SELECT DISTINCT since FROM login_owned WHERE project_id = ?").all(one).map((r) => r.since), [T], "it holds since the first time");
  assert.deepEqual(store.setOwnedLogins([{ projectId: one, domains: ["example.com"] }, { projectId: two, domains: ["example.org"] }], T + 9), [{ projectId: one, began: [], ended: ["example.org"] }, { projectId: two, began: ["example.org"], ended: [] }]);
  assert.equal(store.setOwnedLogins([], T + 10).length, 2, "an empty state is one, too");
  assert.deepEqual([store.ownedLogins(one), store.ownedLogins(two)], [[], []]);
});

test("(2) a login and an import: the one that is left still holds", () => {
  const { one } = place(), scope = { kind: "project", id: one };
  store.setOwnedLogins([{ projectId: one, domains: ["example.com"] }], T);
  store.putLoginImport(scope, { site: "example.com", ...IMPORTED });
  assert.deepEqual(store.ownedLogins(one), ["example.com"], "once");
  assert.deepEqual(store.setOwnedLogins([], T + 1), [], "nothing has changed for a browser");
  assert.deepEqual(store.ownedLogins(one), ["example.com"]);
  store.dropLoginImport(scope, "example.com", T + 2);
  assert.deepEqual(store.ownedLogins(one), []);
});

test("(3) what ended is known until it is forgotten, what began again stays", () => {
  const { one } = place(), scope = { kind: "project", id: one }, state = (...domains) => store.setOwnedLogins([{ projectId: one, domains }], T);
  const ended = (before) => store.endedOwnedLogins(before).filter((r) => r.projectId === one).map((r) => r.domain);
  state("example.com", "example.org", "example.net");
  store.putLoginImport(scope, { site: "example.net", ...IMPORTED });
  store.setOwnedLogins([{ projectId: one, domains: ["example.org"] }], T + 100);
  assert.deepEqual([ended(T + 99), ended(T + 100)], [[], ["example.com"]], "the import still holds the third");
  store.setOwnedLogins([{ projectId: one, domains: ["example.org", "example.com"] }], T + 200);
  assert.deepEqual([ended(T + 300), store.forgetOwnedLogin(one, "example.com", T + 300), store.ownedLogins(one)], [[], 0, ["example.com", "example.net", "example.org"]]);
  store.setOwnedLogins([], T + 400);
  const none = (before) => store.projectsNoLongerApart(before).includes(one);
  assert.equal(none(T + 500), false, "the import still holds the project");
  store.dropLoginImport(scope, "example.net", T + 500);
  assert.deepEqual([none(T + 499), none(T + 500)], [false, true]);
  store.setOwnedLogins([{ projectId: one, domains: ["example.edu"] }], T + 600);
  assert.equal(none(T + 700), false, "it has one again");
  assert.deepEqual([store.forgetOwnedLogin(one, "example.com", T + 399), store.forgetOwnedLogin(one, "example.com", T + 400), ended(T + 400)], [0, 1, ["example.org"]]);
  store.setOwnedLogins([], T + 700);
});

test("(4) an import: one row per place and website, its own for a project alone", () => {
  const { ws, one } = place(), project = { kind: "project", id: one }, workspace = { kind: "workspace", id: ws };
  store.putLoginImport(workspace, { site: "example.com", ...IMPORTED });
  store.putLoginImport(project, { site: "example.org", ...IMPORTED });
  store.putLoginImport(project, { site: "example.org", ...IMPORTED, cookies: 9, at: T + 1 });
  assert.deepEqual([store.loginImports(workspace), store.loginImports(project)], [[{ site: "example.com", ...IMPORTED }], [{ site: "example.org", ...IMPORTED, cookies: 9, at: T + 1 }]]);
  assert.deepEqual(store.ownedLogins(one), ["example.org"]);
  assert.deepEqual([store.dropLoginImport(project, "example.com"), store.dropLoginImport(project, "example.org"), store.dropLoginImport(project, "example.org")], [false, true, false]);
  assert.deepEqual([store.ownedLogins(one), store.loginImports(project), store.loginImports(workspace).length], [[], [], 1]);
  assert.deepEqual(db.prepare("SELECT name FROM pragma_table_info('login_imports') ORDER BY cid").all().map((r) => r.name), ["scope_kind", "scope_id", "site", "browser", "profile", "profile_label", "device", "cookies", "storage", "at"], "a new column: is it one a cookie could end up in?");
  assert.throws(() => store.putLoginImport({ kind: "all", id: "" }, { site: "example.com", ...IMPORTED }), /CHECK/);
});

test("(5) deleting takes the rows of exactly this one", () => {
  const a = place(), b = place(), rows = (id) => [db.prepare("SELECT COUNT(*) AS n FROM login_owned WHERE project_id = ?").get(id).n, db.prepare("SELECT COUNT(*) AS n FROM login_imports WHERE scope_id = ?").get(id).n];
  store.setOwnedLogins([a.one, a.two, b.one].map((projectId) => ({ projectId, domains: ["example.com"] })), T);
  for (const [kind, id] of [["project", a.one], ["project", a.two], ["project", b.one], ["workspace", a.ws], ["workspace", b.ws]]) store.putLoginImport({ kind, id }, { site: "example.org", ...IMPORTED });
  assert.equal(store.deleteProject(a.ws, a.one), true);
  assert.deepEqual([a.one, a.two, b.one, a.ws].map(rows), [[0, 0], [2, 1], [2, 1], [0, 1]]);
  store.deleteWorkspace(a.ws);
  assert.deepEqual([a.two, a.ws, b.one, b.ws].map(rows), [[0, 0], [0, 0], [2, 1], [0, 1]]);
});
