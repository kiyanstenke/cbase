// Deleting a workspace (workspaces/erase.js, folder.js, unsaved.js), on the real server over HTTP.
//   (1) the question before it: real counts of THIS workspace, archived chats included, a chat nobody wrote in not; what holds it up is
//       named with its chat; nothing is changed by asking
//   (2) only under its name: missing 400, another one 409 — nothing deleted; the same name in another Unicode form is the same
//   (3) with the files: only the workspace's own folder. Refused by name BEFORE anything is deleted: a folder cbase did not assign, one
//       outside, a link, one that holds or lies in another workspace or its project, the home or data folder; the neighbour stays whole and
//       a link inside the folder is removed, not followed. Without the files the folder stays
//   (4) a step that fails in the middle: 500 says what is left and what is gone, the workspace stays, the same request goes on — a browser
//       profile with its logins as well as the folder; what comes back at the very end is removed or named, never called deleted
//   (5) everything goes with it: a row in EVERY table that knows its chats, the settings of its projects, notices, browser profiles, the
//       cache of the code map, service logs — the neighbour keeps all of that; every window hears `workspace_deleted`, a rename too
//   (6) what would be lost with the files: commits only here, changes (every file of a new folder), stashes, no remote, no repo; unreadable is
//       null and never 0. Looked at is the FOLDER: the kept folder of a removed project, a repo and loose files beside the projects or beside
//       the repos of one, a repo inside a repo; not a project that lies elsewhere, not cbase's own files
//       (what git by itself says nothing about: workspace-unsaved.test.js; what still runs and may write or commit meanwhile:
//       workspace-delete-running.test.js)
//   (7) no project container and no tool renames or deletes a workspace
// Counter-tests, each seen red: archived chats left out of the count, `onlyWithMessage` dropped, workflows or credentials of the projects left
// out ⇒ (1);
// the name not asked ⇒ (2); each refusal of folder.js taken out on its own, `stat` for `lstat`, a path compared as it is
// written, the refusal in erase.js taken out ⇒ (3); a failed step not noticed, `left` not reported ⇒ (4); settingsOfGone for the projects, dropNotices, the profiles, dropCodemaps,
// removeServiceLog, deleteQuestionRows, clearActiveRun, either broadcast ⇒ (5); null turned into 0, `--not --remotes` dropped, worktrees not looked at,
// `--untracked-files=normal`, `beside` left empty, `loose` left empty, projects elsewhere named, links or cbase's own file named, a repo inside a repo
// not followed ⇒ (6); the profiles after the rows, their failure not asked, no look at the folder after the rows, its failure not told, one round only in folder.js ⇒ (4); a fence row
// removed ⇒ (7).
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { withServer, makeWorkspace, makeProject, makeChat, json, ok, openStream, waitFor, MCP_SCRIPT } from "./server-harness.mjs";
import * as store from "../electron/server/store.js";
import { db } from "../electron/server/store/db.js";
import { running } from "../electron/server/runs/state.js";
import { DIRS } from "../electron/server/app-state.js";
import { recordNotice, getMonitorEvents } from "../electron/server/services.js";
import { layoutSetting, baseSetting, setCodemapSeams } from "../electron/server/codemap/index.js";
import { statusPaths } from "../electron/server/workspaces/unsaved.js";
import { registerHook } from "../electron/server/runs/hooks.js";
import { FENCE_TABLE } from "../electron/server/projectbox/fence-table.js";

/** `seen: null` — nobody could look at the files — where a test is not about that. */
const erase = (base, ws, body = { name: ws.name }) => json(`${base}/api/workspaces/${ws.id}`, { method: "DELETE", body: JSON.stringify(body.files === true ? { seen: null, ...body } : body) });
const write = (p, text = "x") => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); return p; };
/** Managed operation, as in the container: cbase assigns the folders under `root`. */
async function managed(root, run) {
  const prev = { CBASE_MANAGED_PATHS: process.env.CBASE_MANAGED_PATHS, CBASE_WORKSPACES_DIR: process.env.CBASE_WORKSPACES_DIR };
  Object.assign(process.env, { CBASE_MANAGED_PATHS: "1", CBASE_WORKSPACES_DIR: root });
  try { return await run(); } finally { for (const [k, v] of Object.entries(prev)) if (v === undefined) delete process.env[k]; else process.env[k] = v; }
}
const written = async (base, wsId, more = {}) => {
  const chat = await makeChat(base, wsId);
  store.addMessage(chat.id, "user", "hello");
  store.updateChat(chat.id, more);
  return chat;
};

test("(1) the question before it counts what is in this workspace and names what holds it up", () => withServer(async ({ base, root }) => {
  const ws = await makeWorkspace(base, "Shop", path.join(root, "shop"));
  const other = await makeWorkspace(base, "Other", path.join(root, "other"));
  const p = await makeProject(base, ws.id, path.join(root, "shop", "till"), "Till");
  await makeProject(base, other.id, path.join(root, "other", "till"), "Foreign");
  const a = await written(base, ws.id, { title: "Fix the till" });
  const b = await written(base, ws.id);
  await written(base, other.id);
  await makeChat(base, ws.id); // nobody has written in it: no list shows it
  await ok(`${base}/api/chats/${b.id}/archive`, { method: "PUT", body: JSON.stringify({ archived: true }) });
  store.setGitCred(ws.id, "git.example", "ada", "s");
  store.createVar(ws.id, { key: "A", kind: "secret", value: "1" });
  store.createProjectVar(p.id, { key: "B", kind: "secret", value: "2" });
  store.createWorkflow({ id: crypto.randomUUID(), workspaceId: ws.id, name: "Of the workspace", createdAt: 1, updatedAt: 1 });
  store.createWorkflow({ id: crypto.randomUUID(), workspaceId: ws.id, projectId: p.id, name: "Of the project", createdAt: 1, updatedAt: 1 });
  const ask = () => ok(`${base}/api/workspaces/${ws.id}/deletion`);
  const quiet = await ask();
  assert.equal(quiet.name, "Shop");
  assert.deepEqual(quiet.counts, { projects: 1, chats: 2, archivedChats: 1, scheduledJobs: 0, workflows: 2, credentials: 3, importedWebsites: 0 });
  assert.deepEqual([quiet.running, quiet.copies], [[], []]);
  assert.equal(quiet.files.code, "NOT_MANAGED");
  assert.equal(quiet.files.path, path.join(root, "shop"));
  running.add(a.id);
  try {
    const busy = await ask();
    assert.deepEqual(busy.running.map((r) => [r.chatId, r.chatTitle, r.reason]), [[a.id, "Fix the till", "running"]]);
    const r = await erase(base, ws);
    assert.equal(r.status, 409);
    assert.deepEqual(r.body.open.map((o) => [o.chatId, o.chatTitle]), [[a.id, "Fix the till"]], "the refusal names it the same way");
  } finally { running.delete(a.id); }
  assert.deepEqual(await ask(), quiet, "asking and a refusal change nothing");
}));

test("(2) a workspace is deleted only under its name", () => withServer(async ({ base, root }) => {
  const ws = await makeWorkspace(base, "Caf\u00e9", path.join(root, "cafe"));
  const chat = await written(base, ws.id);
  for (const [body, status, code] of [[{}, 400, "NAME_REQUIRED"], [{ name: "  " }, 400, "NAME_REQUIRED"], [{ name: "cafe" }, 409, "NAME_MISMATCH"], [{ name: "caf\u00e9" }, 409, "NAME_MISMATCH"]]) {
    const r = await erase(base, ws, body);
    assert.deepEqual([r.status, r.body.code], [status, code], JSON.stringify(body));
  }
  assert.equal((await erase(base, ws, { name: ws.name, files: "yes" })).status, 400, "`files` is a yes or a no");
  assert.ok(store.getWorkspace(ws.id) && store.getChat(chat.id));
  assert.equal((await erase(base, ws, { name: " Cafe\u0301 " })).status, 200);
  assert.ok(!store.getWorkspace(ws.id));
  // Several blanks are drawn as one: what is on the screen is the name.
  const wide = await makeWorkspace(base, "My  Shop", path.join(root, "wide"));
  assert.equal((await erase(base, wide, { name: "MyShop" })).status, 409);
  assert.equal((await erase(base, wide, { name: "My Shop" })).status, 200);
}));

test("(3) with the files goes the workspace's own folder and nothing else", () => withServer(async ({ base, root }) => {
  const under = path.join(root, "workspaces");
  fs.mkdirSync(under);
  const row = (name, at) => store.createWorkspace({ id: crypto.randomUUID(), name, path: at, createdAt: Date.now() });
  const refused = async (ws, code, kept) => {
    const chat = await written(base, ws.id);
    const asked = await ok(`${base}/api/workspaces/${ws.id}/deletion`);
    assert.deepEqual([asked.files.deletable, asked.files.code], [false, code], `${ws.name}: the question already says it`);
    const r = await erase(base, ws, { name: ws.name, files: true });
    assert.deepEqual([r.status, r.body.code, r.body.folder?.code], [409, "FOLDER_KEPT", code], ws.name);
    assert.ok(r.body.error.includes(asked.files.reason), "the refusal carries the reason");
    assert.ok(store.getWorkspace(ws.id) && store.getChat(chat.id), `${ws.name}: something was deleted all the same`);
    for (const f of kept) assert.ok(fs.existsSync(f), `${ws.name}: ${f} is gone`);
  };
  const free = row("Free", path.join(under, "free"));
  const freeFile = write(path.join(free.path, "a.txt"));
  await refused(free, "NOT_MANAGED", [freeFile]);
  await managed(under, async () => {
    const elsewhere = path.join(root, "elsewhere");
    await refused(row("Outside", elsewhere), "OUTSIDE", [write(path.join(elsewhere, "a.txt"))]);
    await refused(row("Too deep", path.join(under, "free", "deep")), "OUTSIDE", [write(path.join(under, "free", "deep", "a.txt"))]);
    const all = row("The root", under);
    await refused(all, "OUTSIDE", [freeFile]);
    assert.equal((await erase(base, all)).status, 200);
    fs.symlinkSync(elsewhere, path.join(under, "linked"));
    await refused(row("Linked", path.join(under, "linked")), "LINK", [path.join(elsewhere, "a.txt"), path.join(under, "linked")]);
    await refused(row("A file", write(path.join(under, "file"))), "NOT_A_FOLDER", [path.join(under, "file")]);

    // "Too deep" lies in "Free": as long as it stands, "Free" stays.
    await refused(free, "OTHER_WORKSPACE", [freeFile]);
    const deep = store.listWorkspaces().find((w) => w.name === "Too deep");
    assert.equal((await erase(base, deep)).status, 200);
    assert.ok(fs.existsSync(path.join(deep.path, "a.txt")), "without the files the folder stays");

    // A project of another workspace in the folder, given by a path that leads there through a link.
    const guest = store.addProject(store.listWorkspaces().find((w) => w.name === "Outside").id, { id: crypto.randomUUID(), name: "Guest", path: path.join(root, "way", "guest"), createdAt: 1 });
    const guestFile = write(path.join(under, "free", "guest", "a.txt"));
    fs.symlinkSync(path.join(under, "free"), path.join(root, "way"));
    await refused(free, "OTHER_PROJECT", [guestFile]);
    store.deleteProject(store.listWorkspaces().find((w) => w.name === "Outside").id, guest.id);

    for (const [name, env] of [["Home", () => { const h = process.env.HOME; process.env.HOME = path.join(under, "home", "me"); return () => { process.env.HOME = h; }; }],
      ["Data", () => { const d = DIRS.data; DIRS.data = path.join(under, "data", "x"); return () => { DIRS.data = d; }; }],
      ["Below data", () => { const d = DIRS.data; DIRS.data = path.dirname(under); return () => { DIRS.data = d; }; }]]) {
      const ws = row(name, path.join(under, name.toLowerCase().replace(" ", "-")));
      const file = write(path.join(ws.path, "a.txt"));
      const chat = await written(base, ws.id);
      const back = env();
      let r;
      try { r = await erase(base, ws, { name, files: true }); } finally { back(); }
      assert.deepEqual([r.status, r.body.folder?.code], [409, "SYSTEM"], name);
      assert.ok(fs.existsSync(file) && store.getWorkspace(ws.id) && store.getChat(chat.id), name);
    }

    // And the one that may go: a link in it falls itself, a project elsewhere keeps its files and is named before.
    const target = write(path.join(root, "target", "keep.txt"));
    fs.symlinkSync(path.dirname(target), path.join(free.path, "to-target"));
    const away = write(path.join(root, "away", "a.txt"));
    store.addProject(free.id, { id: crypto.randomUUID(), name: "Away", path: path.dirname(away), createdAt: 1 });
    const neighbour = row("Free 2", path.join(under, "free-2"));
    const theirs = write(path.join(neighbour.path, "a.txt"));
    const asked = await ok(`${base}/api/workspaces/${free.id}/deletion`);
    assert.equal(asked.files.deletable, true);
    assert.deepEqual(asked.files.outside.map((p) => p.name), ["Away"]);
    const r = await erase(base, free, { name: "Free", files: true });
    assert.deepEqual([r.status, r.body.filesDeleted], [200, true], JSON.stringify(r.body));
    assert.equal(fs.existsSync(free.path), false);
    for (const f of [target, away, theirs]) assert.ok(fs.existsSync(f), `${f} went too`);

    // A folder that is already gone holds nothing up.
    fs.rmSync(neighbour.path, { recursive: true });
    assert.equal((await erase(base, neighbour, { name: "Free 2", files: true })).status, 200);
  });
}));

test("(4) what fails in the middle says what is left, and a second attempt goes on", { skip: process.getuid?.() === 0 && "root removes everything" }, () => withServer(async ({ base, root }) => {
  const under = path.join(root, "workspaces");
  await managed(under, async () => {
    const ws = await ok(`${base}/api/workspaces`, { method: "POST", body: JSON.stringify({ name: "Half" }) });
    assert.equal(ws.path, path.join(under, "half"));
    const chat = await written(base, ws.id);
    const gone = write(path.join(ws.path, "a", "gone.txt")), stuck = write(path.join(ws.path, "stuck", "held.txt"));
    fs.chmodSync(path.dirname(stuck), 0o500);
    try {
      const r = await erase(base, ws, { name: "Half", files: true });
      assert.deepEqual([r.status, r.body.code, r.body.gone], [500, "FILES_LEFT", { containers: [], files: false }]);
      assert.equal(r.body.leftBehind.length, 1);
      assert.ok(r.body.leftBehind[0].startsWith(path.dirname(stuck)) && r.body.error.includes(path.dirname(stuck)), r.body.error);
      assert.equal(fs.existsSync(gone), false);
      assert.ok(store.getWorkspace(ws.id) && store.getChat(chat.id), "the workspace is still there to be deleted again");
    } finally { fs.chmodSync(path.dirname(stuck), 0o700); }
    assert.equal((await erase(base, ws, { name: "Half", files: true })).status, 200);
    assert.equal(fs.existsSync(ws.path), false);
    assert.ok(!store.getWorkspace(ws.id));

    // The logins of its browser: with or without the files, never left behind in silence.
    const shop = await ok(`${base}/api/workspaces`, { method: "POST", body: JSON.stringify({ name: "Shop" }) });
    const cookies = write(path.join(DIRS.data, "browser-profiles", `ws-${shop.id}`, "Default", "Cookies")), code = write(path.join(shop.path, "a.txt"));
    fs.chmodSync(path.dirname(cookies), 0o500);
    try {
      const r = await erase(base, shop);
      assert.deepEqual([r.status, r.body.code, r.body.leftBehind?.length], [500, "FILES_LEFT", 1]);
      assert.ok(r.body.leftBehind[0].startsWith(path.dirname(path.dirname(cookies))), r.body.leftBehind[0]);
      assert.ok(store.getWorkspace(shop.id) && fs.existsSync(code), "there is a second attempt");
    } finally { fs.chmodSync(path.dirname(cookies), 0o700); }
    assert.equal((await erase(base, shop)).status, 200);
    assert.equal(fs.existsSync(cookies), false);
  });
}));

// Whatever cbase does not know may make the folder anew while the rows go.
let comesBack = null;
test("(4) the folder that comes back at the very end is removed, or it is not called deleted", { skip: process.getuid?.() === 0 && "root removes everything" }, (t) => withServer(async ({ base, root }) => {
  registerHook("chatClosed", () => comesBack?.(), { name: "test-comes-back" });
  const stream = await openStream(`${base}/api/events`);
  await managed(path.join(root, "workspaces"), async () => {
    const make = async (name) => { const ws = await ok(`${base}/api/workspaces`, { method: "POST", body: JSON.stringify({ name }) }); await written(base, ws.id); return ws; };
    let held = "";
    try {
      const a = await make("Again");
      comesBack = () => write(path.join(a.path, "cache", "x"));
      const r = await erase(base, a, { name: "Again", files: true });
      assert.deepEqual([r.status, r.body.filesDeleted, r.body.leftBehind, fs.existsSync(a.path)], [200, true, undefined, false]);

      // The same earlier: written into while the folder is being removed.
      comesBack = null;
      const early = await make("Early"), rmdir = fs.promises.rmdir;
      const mocked = t.mock.method(fs.promises, "rmdir", async (p) => { if (mocked.mock.callCount() === 0) write(path.join(p, "late.txt")); return rmdir(p); });
      const e = await erase(base, early, { name: "Early", files: true });
      mocked.mock.restore();
      assert.deepEqual([e.status, e.body.filesDeleted, fs.existsSync(early.path)], [200, true, false], JSON.stringify(e.body));

      const b = await make("Stuck");
      comesBack = () => { held = path.dirname(write(path.join(b.path, "cache", "x"))); fs.chmodSync(held, 0o500); };
      const s = await erase(base, b, { name: "Stuck", files: true });
      assert.deepEqual([s.status, s.body.filesDeleted, s.body.leftBehind?.length], [200, false, 1]);
      assert.ok(s.body.note.includes(held), s.body.note);
      const event = await waitFor(() => stream.events.find((e) => e.type === "workspace_deleted" && e.workspaceId === b.id), "the event");
      assert.deepEqual(event.leftBehind, s.body.leftBehind, "every window can say it");
    } finally { comesBack = null; if (held) fs.chmodSync(held, 0o700); stream.close(); }
  });
}));

// Every table that knows a chat: read from the schema, so a new one is asked without anyone knowing this list.
const CHAT_COLUMN = /(^|_)chat_id$|^root_id$/;
// Rows that stay on purpose.
const STAYS = { usage_events: "what was spent stays counted, also when its chat is gone", stack_copies: "the history of the copies (schema-register.test.js)" };
// What hangs on something else that is deleted, held elsewhere.
const ELSEWHERE = new Set(["project_instances" /* projectbox-delete.test.js */, "graph_messages" /* on their graph start: closePath.test.js */]);
const chatTables = () => db.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all()
  .filter((t) => !/^CREATE\s+VIRTUAL/i.test(t.sql || ""))
  .map((t) => ({ ...t, cols: db.prepare(`PRAGMA table_info(${t.name})`).all() }))
  .filter((t) => !ELSEWHERE.has(t.name) && t.cols.some((c) => CHAT_COLUMN.test(c.name)));
let seedNumber = 0;
function seedChatTables(chatId, wsId, projectId) {
  for (const { name, sql, cols } of chatTables()) {
    const allowed = new Map([...sql.matchAll(/CHECK\s*\(\s*(\w+)\s+IN\s*\(\s*'([^']*)'/gi)].map((m) => [m[1], m[2]]));
    const single = cols.filter((c) => c.pk).length === 1;
    const fields = [];
    for (const c of cols) {
      if (`${name}.${c.name}` === "board_follows.tag") fields.push([c.name, ""]); // an entry or a tag, never both
      else if (CHAT_COLUMN.test(c.name)) fields.push([c.name, chatId]);
      else if (c.name === "workspace_id") fields.push([c.name, wsId]);
      else if (c.name === "project_id") { if (c.notnull || !cols.some((x) => x.name === "workspace_id")) fields.push([c.name, projectId]); }
      else if (`${name}.${c.name}` === "stack_copies.name") fields.push([c.name, "k1"]);
      else if (`${name}.${c.name}` === "stack_copies.state") fields.push([c.name, "removed"]); // a living one is cleared away first
      else if (`${name}.${c.name}` === "chat_worktrees.info") fields.push([c.name, JSON.stringify({ dir: "/gone/worktree", repos: [], own: [] })]);
      else if (c.pk && single && /INT/i.test(c.type)) continue;
      else if (c.pk || (c.notnull && c.dflt_value == null)) fields.push([c.name, allowed.get(c.name) ?? (/INT|REAL|NUM/i.test(c.type) ? (c.pk ? ++seedNumber : 1) : `seed-${name}-${c.name}-${chatId}`)]);
    }
    db.prepare(`INSERT OR IGNORE INTO ${name} (${fields.map((f) => f[0]).join(", ")}) VALUES (${fields.map(() => "?").join(", ")})`).run(...fields.map((f) => f[1]));
  }
}
const tablesNaming = (chatId) => chatTables().filter((t) => db.prepare(`SELECT COUNT(*) AS n FROM ${t.name} WHERE ${t.cols.filter((c) => CHAT_COLUMN.test(c.name)).map((c) => `${c.name} = '${chatId}'`).join(" OR ")}`).get().n).map((t) => t.name);

test("(5) everything that belongs to a workspace goes with it, and every window hears of it", () => withServer(async ({ base, root }) => {
  const cache = path.join(root, "codemap");
  setCodemapSeams({ cacheDir: cache });
  const stream = await openStream(`${base}/api/events`);
  const seeded = chatTables();
  try {
    const make = async (name) => {
      const ws = await makeWorkspace(base, name, path.join(root, name));
      const p = await makeProject(base, ws.id, path.join(root, name, "till"), `Till of ${name}`);
      const chat = await written(base, ws.id, { projectId: p.id });
      store.setSetting(layoutSetting(p.id), '{"positions":{}}');
      store.setSetting(baseSetting(p.id), '{"kind":"head"}');
      store.replaceProjectServices(p.id, [{ name: "web", port: 4100, startCommand: "true" }]);
      const service = store.listProjectServices(p.id)[0];
      const files = {
        "browser of the workspace": write(path.join(DIRS.data, "browser-profiles", `ws-${ws.id}`, "Cookies")),
        "browser of the project": write(path.join(DIRS.data, "browser-profiles", `proj-${p.id}`, "Cookies")),
        "browser of a copy": write(path.join(DIRS.data, "browser-profiles", `proj-${p.id}@copy-k1`, "Cookies")),
        "logins of the workspace": write(path.join(DIRS.data, "playwright-profiles", ws.id, "Cookies")),
        "code map": write(path.join(cache, `${p.id}-main.json`), "{}"),
        "service log": write(path.join(DIRS.data, "service-logs", `${p.id}_${service.id}.log`)),
      };
      recordNotice({ kind: "chat", title: name, chatId: chat.id, workspaceId: ws.id });
      recordNotice({ kind: "down", title: name, projectId: p.id });
      seedChatTables(chat.id, ws.id, p.id);
      assert.deepEqual(tablesNaming(chat.id), chatTables().map((t) => t.name), "the seed reached every table");
      return { ws, p, chat, files };
    };
    const a = await make("Falls"), b = await make("Stays");
    const settingsOf = (x) => db.prepare("SELECT COUNT(*) AS n FROM app_settings WHERE key LIKE '%' || ?").get(x.p.id).n;
    const noticesOf = (x) => getMonitorEvents(0).filter((e) => e.workspaceId === x.ws.id || e.projectId === x.p.id).length;
    await ok(`${base}/api/workspaces/${a.ws.id}`, { method: "PATCH", body: JSON.stringify({ name: "Falls soon" }) });

    const r = await erase(base, a.ws, { name: "Falls soon" });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(tablesNaming(a.chat.id).filter((t) => !(t in STAYS)), [], "tables still point at a chat of the deleted workspace");
    assert.deepEqual(Object.keys(STAYS).filter((t) => !tablesNaming(a.chat.id).includes(t)), [], "an exception that holds nothing any more");
    assert.equal(settingsOf(a), 0, "settings of its project");
    assert.equal(noticesOf(a), 0, "notices that lead to it");
    for (const [what, f] of Object.entries(a.files)) assert.equal(fs.existsSync(f), false, `${what} stayed`);

    assert.deepEqual(tablesNaming(b.chat.id), chatTables().map((t) => t.name), "the neighbour lost rows");
    assert.deepEqual([settingsOf(b), noticesOf(b)], [2, 2]);
    for (const [what, f] of Object.entries(b.files)) assert.ok(fs.existsSync(f), `${what} of the neighbour went too`);

    // The stream keeps the order: rename, deletion, a rename of the neighbour as the mark. Waited for is whatever comes of the last two, so a
    // missing event is a red line and no wait without an end.
    await ok(`${base}/api/workspaces/${b.ws.id}`, { method: "PATCH", body: JSON.stringify({ name: "Stays on" }) });
    await waitFor(() => stream.events.find((e) => e.type === "workspace_deleted" || (e.type === "workspace_renamed" && e.workspaceId === b.ws.id)), "an event after the deletion");
    assert.deepEqual(stream.events.filter((e) => /^workspace_/.test(e.type)).slice(0, 2).map((e) => [e.type, e.workspaceId, e.name]), [["workspace_renamed", a.ws.id, "Falls soon"], ["workspace_deleted", a.ws.id, "Falls soon"]]);
    const { workspaceId, name, projectIds, chatIds, folderIds } = stream.events.find((e) => e.type === "workspace_deleted");
    assert.deepEqual({ workspaceId, name, projectIds, folderIds, chat: chatIds.includes(a.chat.id) }, { workspaceId: a.ws.id, name: "Falls soon", projectIds: [a.p.id], folderIds: [], chat: true });
  } finally {
    // The seeded rows are no work: whatever still stands goes, or the server would wait for it to end.
    for (const t of seeded.filter((x) => x.name !== "timeline_events")) for (const c of t.cols.filter((x) => CHAT_COLUMN.test(x.name))) db.prepare(`DELETE FROM ${t.name} WHERE ${c.name} IS NOT NULL`).run();
    stream.close();
    setCodemapSeams(null);
  }
}));

const git = (cwd, ...args) => execFileSync("git", ["-c", "user.name=Ada", "-c", "user.email=ada@example.org", "-c", "init.defaultBranch=main", "-c", "protocol.file.allow=always", ...args], { cwd, encoding: "utf8" });
const repo = (at) => { fs.mkdirSync(at, { recursive: true }); git(at, "init", "-q"); write(path.join(at, "a.txt")); git(at, "add", "."); git(at, "commit", "-qm", "one"); return at; };
const commit = (at, n) => { for (let i = 0; i < n; i++) git(at, "commit", "-q", "--allow-empty", "-m", `more ${i}`); };

test("(6) what would be lost with the files", () => withServer(async ({ base, root }) => {
  const ws = await makeWorkspace(base, "Code", path.join(root, "code"));
  const at = (n) => path.join(root, "code", n);

  const origin = path.join(root, "origin.git");
  git(root, "init", "-q", "--bare", origin);
  repo(at("pushed"));
  git(at("pushed"), "remote", "add", "origin", origin);
  git(at("pushed"), "push", "-q", "origin", "main");
  commit(at("pushed"), 2); // on main
  git(at("pushed"), "worktree", "add", "-q", "-b", "side", path.join(root, "side"));
  commit(path.join(root, "side"), 1); // on another branch, in another worktree
  for (const n of [1, 2, 3]) write(path.join(root, "side", "fresh", `${n}.txt`)); // a new folder is as many files as are in it
  write(path.join(at("pushed"), "a.txt"), "stashed");
  git(at("pushed"), "stash", "-q");
  write(path.join(at("pushed"), "a.txt"), "changed");
  repo(at("alone"));
  commit(at("alone"), 3);
  write(path.join(at("plain"), "notes.txt"));
  repo(at("broken"));
  fs.writeFileSync(path.join(at("broken"), ".git", "HEAD"), "nonsense");
  // Two repos, and beside them what neither knows; around another one the repo cbase itself keeps.
  repo(path.join(at("two"), "api"));
  repo(path.join(at("two"), "api", "inside"));
  repo(path.join(at("two"), "web"));
  write(path.join(at("two"), "plan.md"));
  repo(at("kept-by-cbase"));
  git(at("kept-by-cbase"), "config", "cbase.projectRepo", "true");
  const names = ["pushed", "alone", "plain", "broken", "two", "kept-by-cbase", "missing"];
  for (const n of names) await makeProject(base, ws.id, at(n), n);
  await makeProject(base, ws.id, repo(path.join(root, "elsewhere")), "elsewhere");
  fs.rmSync(at("missing"), { recursive: true, force: true });

  const { projects, beside } = await ok(`${base}/api/workspaces/${ws.id}/deletion/files`);
  const of = (n) => projects.find((p) => p.projectName === n);
  assert.deepEqual(of("pushed").repos, [{ path: "", branch: "main", remote: true, commits: 3, changes: 4, stashes: 1, ignored: [] }]);
  assert.deepEqual(of("alone").repos, [{ path: "", branch: "main", remote: false, commits: 4, changes: 0, stashes: 0, ignored: [] }]);
  assert.deepEqual([of("plain").repos, of("plain").loose, of("plain").missing, of("plain").unreadable], [[], ["notes.txt"], false, false]);
  assert.equal(of("missing").missing, true);
  const broken = of("broken").repos;
  assert.deepEqual(broken.map((r) => [r.commits, r.changes]), [[null, null]], "what cannot be read is unknown, never 0");
  assert.deepEqual([of("two").repos.map((r) => [r.path, r.commits, r.changes]), of("two").loose], [[["api", 1, 0], ["api/inside", 1, 0], ["web", 1, 0]], ["plan.md"]]);
  assert.deepEqual([of("kept-by-cbase").repos.map((r) => [r.path, r.commits]), of("kept-by-cbase").loose], [[["", 1]], []]);
  assert.equal(of("elsewhere"), undefined, "its files stay, whatever is ticked");
  assert.deepEqual(beside, { unreadable: false, repos: [], loose: [], closed: [] }, "nothing lies beside the projects but what cbase wrote there");
  assert.ok(fs.existsSync(at(".mcp.json")));
  assert.deepEqual(statusPaths("R  new\0former name\0 M other\0?? third\0!! kept\0"), { changed: ["new", "other", "third"], ignored: ["kept"] }, "a rename is one change");

  // A removed project whose folder was kept, a repo a chat cloned there, loose files, and what is no loss.
  const removed = projects.find((p) => p.projectName === "alone");
  assert.equal((await json(`${base}/api/projects/${removed.projectId}`, { method: "DELETE" })).status, 200);
  repo(path.join(at("group"), "cloned"));
  write(path.join(at("group"), "todo.md"));
  write(at("notes.md"));
  fs.mkdirSync(at("empty"));
  fs.symlinkSync(root, at("a-link"));
  write(at(".mcp.json"), JSON.stringify({ mcpServers: { cbase: {}, mine: {} } }));
  const later = await ok(`${base}/api/workspaces/${ws.id}/deletion/files`);
  assert.equal(later.projects.some((p) => p.projectName === "alone"), false);
  assert.deepEqual(later.beside.repos.map((r) => [r.path, r.remote, r.commits]).sort(), [["alone", false, 4], ["group/cloned", false, 1]]);
  assert.deepEqual(later.beside.loose.sort(), [".mcp.json", "group/todo.md", "notes.md"]);

  // The workspace's folder is a repo itself: told once, with the projects that have none of their own.
  const whole = await makeWorkspace(base, "Whole", repo(path.join(root, "whole")));
  write(path.join(root, "whole", "part", "b.txt"));
  await makeProject(base, whole.id, path.join(root, "whole", "part"), "Part");
  const one = await ok(`${base}/api/workspaces/${whole.id}/deletion/files`);
  assert.deepEqual([one.projects, one.beside.repos.map((r) => [r.path, r.commits, r.changes]), one.beside.loose], [[], [["", 1, 2]], []]);
}));

test("(7) no project container and no tool renames or deletes a workspace", () => {
  const rows = FENCE_TABLE.filter((r) => ["workspace-itself", "workspace-deletion"].includes(r.family));
  assert.deepEqual(rows.map((r) => [r.pattern, r.methods.join(), r.rule]), [["/api/workspaces/:workspace", "PATCH,DELETE", "rejected"], ["/api/workspaces/:workspace/deletion/**", "*", "rejected"]]);
  const mcp = fs.readFileSync(MCP_SCRIPT, "utf8");
  assert.equal(/\/deletion\b/.test(mcp), false);
  assert.equal(/workspaces\/\$\{[^}]*\}`\s*,\s*\{[^}]*(DELETE|PATCH)/.test(mcp), false);
});
