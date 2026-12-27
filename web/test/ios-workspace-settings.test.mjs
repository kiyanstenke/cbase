// iOS: the settings of a workspace and its deletion. Models/WorkspaceDeletion.swift, COMPILED out of the app's sources (lib/swift-run.mjs) and driven line by line.
//   (1) against the REAL backend: what goes and what holds it up arrives, the request is one the server takes, its refusals are shown, and the event of the stream is understood
//   (2) the rules, against answers of the test's choice: a number that did not come is unknown and not 0, a list that did not come is a failure and not "nothing"; the name, the files
//       only when switched on and allowed, locked until it is known what only exists here; a refusal over named work is said once; an answer that got lost is no refusal; only the answer to
//       the last question counts; what happens meanwhile is asked once more, and nothing is deleted before that is answered; what was shown goes with the request, and a refusal shows
//       what it is now; that nothing is lost is said only where a repo was read; what the deletion ends itself is named, and what stays on the connected machines; the
//       copies there go to the trash only when switched on
//   (3) the words are those of the web, in English and German
//   (4) the UI tests' fixture server says what the backend says
//   (5) by source: the gears, the sheet, renaming, who leaves when
// Leaving a deleted workspace: ios-workspace-gone.test.mjs. In the app: `WorkspaceUITests`.
// Counter-tests: each sabotage (on a copy) is caught by its check. macOS only (xcrun; latch.json `onlyMacOS`).
//
// Run:  node --test web/test/ios-workspace-settings.test.mjs
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import readline from "node:readline";
import { isDeepStrictEqual } from "node:util";
import { fileURLToPath } from "node:url";
import { json, makeChat, makeProject, makeWorkspace, ok, openStream, waitFor, withServer } from "../../server/backend/test/server-harness.mjs";
import { running } from "../../server/backend/electron/server/runs/state.js";
import * as store from "../../server/backend/electron/server/store.js";
import { resetDeletion, routesDeletion } from "../../mobile/test-fixtures/chat-gateway/routes-deletion.mjs";
import { globalStreams, NEXT, workspaceId } from "../../mobile/test-fixtures/chat-gateway/state.mjs";
import { compileSwift, cut, read, replaced } from "./lib/swift-run.mjs";

const web = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SOURCES = {
  ...Object.fromEntries(["APIClient.swift", "SSERows.swift", "JSONValue.swift", "DecodeHelpers.swift", "ApiContract.swift", "WorkspaceDeletion.swift"].map((f) => [f, read("Models", f)])),
  "FirstLoad.swift": `import Foundation\n${cut(read("Kit", "FirstLoad.swift"), "struct FirstLoad", "/// In place of a list")}`,
  "Shims.swift": `import Foundation
func L(_ s: String, _ p: [String: CustomStringConvertible] = [:]) -> String { p.reduce(s) { $0.replacingOccurrences(of: "{\\($1.key)}", with: $1.value.description) } }
struct Attachment: Decodable {}
struct ChatArtifact: Decodable {}
`,
};
const DRIVER = `import Combine
setvbuf(stdout, nil, _IOLBF, 0)
struct Order: Decodable { let what: String; var a: String?; var on: Bool? }
let model = WorkspaceDeletionModel(client: APIClient(baseURL: URL(string: CommandLine.arguments[1])!), id: CommandLine.arguments[2])
/// Orders that go on while others are given.
var pending: [Task<Void, Never>] = []
@MainActor func state(_ name: String) -> [String: Any] {
  let v = model.value
  return ["contents": v?.contents ?? "-", "losses": v?.losses ?? [], "running": v?.running.map { "\\($0.title) | \\($0.why) | \\($0.leadsSomewhere)" } ?? [], "stopped": v?.stopped ?? [], "checking": model.checking, "copies": v?.copiesFirst ?? "", "filesShown": v?.files.shown ?? false, "without": v?.files.without ?? "",
    "path": v?.files.path ?? "", "outside": v?.files.outside.map(\\.name) ?? [], "unread": model.load.unread ?? "-", "problem": model.problem, "files": model.files, "looking": model.looking,
    "onlyHere": model.unsaved?.onlyHere(name).map { "\\($0.name): \\($0.text)" } ?? ["-"], "nothingLost": model.unsaved?.nothingLost ?? "-", "unsavedUnread": model.unsavedLoad.unread ?? "-", "ready": model.ready(name), "busy": model.busy, "error": model.error, "leftBehind": model.leftBehind,
    "machines": v?.holding.map { "\\($0.title): \\($0.folders.map(\\.line).joined(separator: " | "))" } ?? [], "machinesNote": v?.machinesNote(trash: model.trash) ?? "-", "trash": model.trash, "trashNotes": v?.trashNotes.map { "\\($0.warns ? "! " : "")\\($0.text)" } ?? [], "onMachines": LeftOnMachine.sentences(model.onMachines)]
}
@MainActor func perform(_ o: Order) async -> Any? {
  switch o.what {
  case "read": await model.read()
  case "tick": model.tick(o.on!); if o.on! { await model.readUnsaved() }
  case "trash": model.trashed = o.on!
  case "tickOnly": model.tick(o.on!)
  case "unsaved": await model.readUnsaved()
  case "type": model.typed = o.a!
  case "delete": return "\\(await model.delete())"
  case "deleteLater": pending.append(Task { _ = await model.delete() }); while !model.busy { await Task.yield() }
  case "readLater": pending.append(Task { await model.read() })
  case "look": await model.look()
  case "lookLater": pending.append(Task { await model.look() }); await Task.yield()
  case "join": for t in pending { await t.value }; pending = []
  case "gone": return WorkspaceGone(event: try! JSONDecoder().decode(JSONValue.self, from: Data(o.a!.utf8))).map { [$0.workspaceId, $0.name, $0.projectIds.joined(separator: ","), $0.chatIds.joined(separator: ","), $0.folderIds.joined(separator: ","), $0.leftBehind.joined(separator: ",")] + LeftOnMachine.sentences($0.onMachines) } ?? NSNull()
  default: break
  }
  return nil
}
while let line = await Task.detached(operation: { readLine() }).value {
  let o = try JSONDecoder().decode(Order.self, from: Data(line.utf8))
  let is_ = await perform(o)
  print(String(data: try JSONSerialization.data(withJSONObject: ["is": is_ ?? NSNull(), "state": state(CommandLine.arguments[3])]), encoding: .utf8)!)
}
`;
const programs = new Map(), children = new Set();
after(() => { for (const c of children) c.kill("SIGKILL"); });
/** The phone with the question about ONE workspace: `await phone("read")` → `{ is, ...state }`. */
async function phone(sources, base, ws, run) {
  if (!programs.has(sources)) programs.set(sources, compileSwift(sources, DRIVER));
  const child = spawn(programs.get(sources), [base, ws.id, ws.name], { stdio: ["pipe", "pipe", "inherit"] });
  children.add(child);
  const lines = readline.createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  try {
    return await run(async (what, more = {}) => {
      child.stdin.write(`${JSON.stringify({ what, ...more })}\n`);
      const { value, done } = await lines.next();
      assert.ok(!done, `the program ended at ${what}`);
      const { is, state } = JSON.parse(value);
      return { is, ...state };
    });
  } finally { child.kill("SIGKILL"); children.delete(child); }
}

// ── (1) The real backend ──
async function managed(root, run) {
  const prev = { CBASE_MANAGED_PATHS: process.env.CBASE_MANAGED_PATHS, CBASE_WORKSPACES_DIR: process.env.CBASE_WORKSPACES_DIR };
  Object.assign(process.env, { CBASE_MANAGED_PATHS: "1", CBASE_WORKSPACES_DIR: root });
  try { return await run(); } finally { for (const [k, v] of Object.entries(prev)) if (v === undefined) delete process.env[k]; else process.env[k] = v; }
}
/** A workspace with a project, two written chats (one archived) and a credential. */
async function shop(base) {
  const ws = await ok(`${base}/api/workspaces`, { method: "POST", body: JSON.stringify({ name: "Shop" }) });
  const project = await ok(`${base}/api/workspaces/${ws.id}/projects`, { method: "POST", body: JSON.stringify({ name: "Till" }) });
  const chats = [];
  for (const title of ["Fix the till", "Old"]) {
    const chat = await makeChat(base, ws.id);
    store.addMessage(chat.id, "user", "hello");
    store.updateChat(chat.id, { title });
    chats.push(chat);
  }
  await ok(`${base}/api/chats/${chats[1].id}/archive`, { method: "PUT", body: JSON.stringify({ archived: true }) });
  store.createVar(ws.id, { key: "A", kind: "secret", value: "1" });
  return { ws, project, chats };
}
/** `withServer` hands nothing back. */
const onBackend = async (run) => { let out; await withServer(async (s) => { out = await run(s); }); return out; };
const real = (sources) => onBackend(({ base, root }) => managed(path.join(root, "workspaces"), async () => {
  const { ws, project, chats: [chat] } = await shop(base), out = {};
  const stream = await openStream(`${base}/api/events`);
  try {
    await phone(sources, base, ws, async (say) => {
      running.add(chat.id);
      try {
        const busy = await say("read");
        out.busy = [busy.contents, busy.losses, busy.running.length, busy.running[0].startsWith("Fix the till | ") && busy.running[0].endsWith(" | true")];
        await say("type", { a: "Shop" });
        // Work that began after the question was read: the server refuses, and it is read again.
        const refused = await say("delete");
        out.refused = [refused.is, refused.error, refused.ready];
      } finally { running.delete(chat.id); }
      await say("read");
      const other = (await say("type", { a: "shop" })).ready;
      const wrong = await say("delete"); // the button is locked; the server would not take it either
      out.otherName = [other, wrong.is, /Shop/.test(wrong.error)];
      await say("type", { a: " Shop\n" });
      const ticked = await say("tick", { on: true });
      // A commit between the look and the click: refused, and shown.
      fs.writeFileSync(path.join(ws.path, "notes.md"), "x");
      const changed = await say("delete");
      out.changed = [changed.is, !!changed.error, changed.onlyHere, fs.existsSync(ws.path)];
      out.files = [ticked.files, ticked.onlyHere, ticked.ready, ticked.path === ws.path, fs.existsSync(ws.path)];
      out.deleted = [(await say("delete")).is, fs.existsSync(ws.path), !!store.getWorkspace(ws.id)];
      if (out.deleted[2]) return; // it says enough, and no event comes
      const event = await waitFor(() => stream.events.find((e) => e.type === "workspace_deleted"));
      out.event = (await say("gone", { a: JSON.stringify(event) })).is.map((v) => v.split(",").sort().join().replaceAll(ws.id, "<ws>").replaceAll(project.id, "<project>").replaceAll(chat.id, "<chat>"));
      out.event[3] = out.event[3].includes("<chat>");
    });
  } finally { await stream.close?.(); }
  return out;
}));
const REAL = {
  busy: ["1 project · 2 chats", ["1 project", "2 chats, 1 of them archived", "1 credential"], 1, true],
  refused: ["refused", "", false],
  otherName: [false, "refused", true],
  changed: ["refused", true, ["Beside the projects: notes.md (not under version control)"], true],
  files: [true, [], true, true, true],
  deleted: ["deleted", false, false],
  event: ["<ws>", "Shop", "<project>", true, "", ""],
};
test("(1) the question, the refusals and the deletion with its files, on the real backend", async () => assert.deepEqual(await real(SOURCES), REAL));

// ── (2) The rules ──
const OVERVIEW = {
  id: "w1", name: "Shop", counts: { projects: 2, chats: 12, archivedChats: 4, scheduledJobs: 1, workflows: 0, credentials: 3, importedWebsites: 2 }, running: [], stops: [], terminals: 0, copies: [],
  files: { path: "/srv/shop", exists: true, deletable: true, code: null, reason: null, containers: true, outside: [] },
};
const repo = (more) => ({ path: "", branch: "main", remote: true, commits: 0, changes: 0, stashes: 0, ignored: [], ...more });
const project = (name, more = {}) => ({ projectId: name, projectName: name, missing: false, unreadable: false, repos: [repo()], loose: [], closed: [], ...more });
const NOTHING = { unreadable: false, repos: [], loose: [], closed: [] };
const UNSAVED = { seen: "s1", projects: [
  project("Clean"), project("Gone", { missing: true, repos: [], loose: undefined }), project("Asleep", { unreadable: true, repos: [] }), project("Loose", { repos: [], loose: ["a", "b", "c", "d", "e", "f", "g"] }), { projectId: "x", projectName: "Silent" }, project("Half", { loose: undefined }),
  project("Till", { repos: [repo({ commits: 1 }), repo({ path: "api", commits: 3, changes: 1, stashes: 2 }), repo({ path: "web", remote: false, commits: 2 }), repo({ path: "app", commits: null, changes: 5 })], loose: ["plan.md"] }),
  project("Shut", { repos: [repo({ commits: 1, ignored: ["1", "2", "3", "4", "5", "6"] }), repo({ path: "web", ignored: [".env", "data"] })], loose: ["x"], closed: ["db/pgdata"] }), project("Old", { repos: [repo({ ignored: undefined })] }), project("Older", { closed: undefined }),
], beside: { ...NOTHING, repos: [repo({ path: "former", remote: false, commits: 2 }), repo({ changes: 1 })], loose: ["notes.md"] } };
/** The answers by "METHOD path"; a function gets the response itself. */
async function server(answers, run) {
  const seen = [];
  const s = http.createServer(async (req, res) => {
    let text = "";
    for await (const c of req) text += c;
    const key = `${req.method} ${req.url}`;
    seen.push(text ? `${key} ${JSON.stringify(Object.fromEntries(Object.entries(JSON.parse(text)).sort(([a], [b]) => (a < b ? -1 : 1))))}` : key); // the encoder keeps no order
    const answer = answers[key];
    if (typeof answer === "function") return answer(res);
    const [status, body] = Array.isArray(answer) ? answer : [answer ? 200 : 404, answer ?? { error: "not found" }];
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  });
  await new Promise((r) => s.listen(0, "127.0.0.1", r));
  try { return await run(`http://127.0.0.1:${s.address().port}`, seen); } finally { s.closeAllConnections(); s.close(); }
}
const ASK = "GET /api/workspaces/w1/deletion", LOST = `${ASK}/files`, ERASE = "DELETE /api/workspaces/w1", W1 = { id: "w1", name: "My  Caf\u00e9" };
const held = (list) => (res) => list.push(res);
const send = (res, body) => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
const STAYS = [{ machine: "MacBook", root: "/m/shop", unfetched: true }, { machine: "Tower", root: null, unfetched: false }, { machine: "MacBook", root: "/m/own", unfetched: null }, { machine: "Attic", root: "/m/l", unfetched: false, data: [], trash: "later" }, { machine: "Attic", root: "/m/x", unfetched: false, data: ["db"], trash: "left" }, { machine: "Attic", root: "/m/d", unfetched: true, data: ["db"], trash: "data" }];
async function rules(sources) {
  const out = {};
  const answers = { [ASK]: OVERVIEW, [LOST]: UNSAVED };
  await server(answers, (base, seen) => phone(sources, base, W1, async (say) => {
    const pick = async (keys, ...order) => { const s = await say(...order); return keys.map((k) => s[k]); };
    out.before = await pick(["contents", "unread", "ready"], "nothing");
    out.read = await pick(["contents", "losses", "unread", "filesShown", "without"], "read");
    out.name = [];
    for (const a of ["Cafe", "caf\u00e9", "", "MyCaf\u00e9", "My Caf\u00e9", " My  Cafe\u0301 "]) out.name.push((await say("type", { a })).ready);

    // With the files: locked until it is known what only exists here.
    out.looking = await pick(["files", "looking", "ready"], "tickOnly", { on: true });
    out.onlyHere = await pick(["onlyHere", "looking", "ready"], "unsaved");
    out.clean = [];
    for (const lost of [{ projects: [project("Clean")], beside: NOTHING }, { projects: [], beside: { ...NOTHING, repos: [repo()] } }, { projects: [], beside: NOTHING }, { projects: [], beside: { ...NOTHING, unreadable: true } }, { projects: [] }]) {
      answers[LOST] = { seen: "s2", ...lost };
      const s = await say("unsaved");
      out.clean.push(s.onlyHere.length ? s.onlyHere : s.nothingLost);
    }
    out.off = await pick(["files", "onlyHere", "ready"], "tick", { on: false });
    for (const [name, answer] of [["failed", [500, { error: "disk" }]], ["no list", { ok: true }]]) {
      answers[LOST] = answer;
      out[`files: ${name}`] = (await pick(["onlyHere", "unsavedUnread", "looking", "ready"], "tick", { on: true })).map((v, i) => (i === 1 ? !!v && v !== "-" : v));
    }
    await say("tick", { on: false });

    // What did not come is unknown; a later failure takes nothing away.
    answers[ASK] = { ...OVERVIEW, counts: { projects: 1, chats: 1, archivedChats: 0, workflows: 1 } };
    out.unknown = await pick(["contents", "losses"], "read");
    answers[ASK] = { ...OVERVIEW, counts: { projects: 0, chats: 0, archivedChats: 0, scheduledJobs: 0, workflows: 0, credentials: 0 }, files: { ...OVERVIEW.files, exists: false, containers: false } };
    out.empty = await pick(["losses", "filesShown", "ready"], "read");
    answers[ASK] = { ...OVERVIEW, running: undefined };
    out.noRunning = (await pick(["contents", "problem"], "read")).map((v, i) => (i ? !!v : v));
    answers[ASK] = [500, { error: "The disk is full" }];
    out.later = await pick(["contents", "problem", "unread"], "read");

    // Files that may not go, and those that stay in any case.
    answers[ASK] = { ...OVERVIEW, files: { ...OVERVIEW.files, deletable: false, reason: "The folder is a link." } };
    out.kept = await pick(["files", "without", "filesShown", "ready"], "read");
    out.keptTicked = await pick(["files", "looking", "ready"], "tickOnly", { on: true });
    await say("tick", { on: false });
    answers[ASK] = { ...OVERVIEW, files: { ...OVERVIEW.files, deletable: undefined } };
    await say("read");
    out.unsaid = await pick(["files", "filesShown"], "tickOnly", { on: true });
    await say("tick", { on: false });
    answers[ASK] = { ...OVERVIEW, copies: [{ projectId: "p", projectName: "Till", name: "k1" }, { projectId: "p", projectName: "Till", name: "k2" }], files: { ...OVERVIEW.files, containers: false, outside: [{ id: "a", name: "Away", path: "/x" }] } };
    out.copies = await pick(["copies", "without", "outside", "ready"], "read");

    answers[ASK] = { ...OVERVIEW, stops: [{ chatId: "c1", chatTitle: "Fix the till", text: "A monitor is watching." }, { chatId: "c2", chatTitle: null, text: "A subagent is working." }], terminals: 1 };
    out.stopped = await pick(["stopped", "ready"], "read");
    answers[ASK] = { ...OVERVIEW, terminals: 2 };
    out.stopped.push((await say("read")).stopped);

    out.machines = [];
    for (const list of [[{ id: "m3", name: "Desk", connected: true, allowed: true, folders: [] }], [
      { id: "m1", name: "MacBook", connected: true, allowed: true, folders: [{ root: "/m/shop", kind: "copy", projectName: "Shop", unfetched: true }, { root: "/m/own", kind: "folder", projectName: null, unfetched: null }] },
      { id: "m2", name: "Tower", connected: false, allowed: false, folders: [{ root: null, kind: "copy", projectName: null, unfetched: false }] }]]) {
      answers[ASK] = { ...OVERVIEW, machines: list };
      out.machines.push(await pick(["machines", "machinesNote", "ready"], "read"));
    }
    // The copies to the trash there: switched on by the person only, and only where there is one.
    out.trash = [await pick(["trash", "trashNotes"], "read"), await pick(["trash", "machinesNote"], "trash", { on: true })];
    answers[ASK] = { ...OVERVIEW, machines: [{ id: "m1", name: "MacBook", connected: false, allowed: false, folders: [{ root: "/m/own", kind: "folder", projectName: null, unfetched: null, data: ["own"] }] }] };
    out.trash.push(await pick(["trash", "trashNotes"], "read"));
    answers[ASK] = { ...OVERVIEW, machines: [{ id: "m1", name: "MacBook", connected: true, allowed: false, folders: ["db", "cache"].map((d) => ({ root: `/m/${d}`, kind: "copy", projectName: "Shop", unfetched: true, data: [d, "db"] })) }] };
    out.trash.push(await pick(["trash", "trashNotes"], "read"));
    answers[ERASE] = [500, { error: "No." }];
    await say("delete");
    out.trash.push(seen.filter((r) => r.startsWith("DELETE")).at(-1));
    await say("trash", { on: false });
    // What holds it up, and a refusal because of it: said once.
    const work = [{ chatId: "c1", chatTitle: "Fix the till", projectId: "p", projectName: "Till", reason: "running", text: "A turn is running." }, { chatId: "c2", chatTitle: "", projectId: null, projectName: null, text: "Compacting." }, { chatId: null, chatTitle: null, projectId: "p", projectName: "Till", text: "It is being set up." }, { text: "Something." }];
    answers[ASK] = { ...OVERVIEW, running: work };
    out.running = await pick(["running", "ready"], "read");
    answers[ERASE] = [409, { error: "Work is still open.", open: work }];
    out.held = await pick(["is", "error", "busy"], "delete");
    // Begun after the question was read: the refusal brings it.
    answers[ASK] = OVERVIEW;
    await say("read");
    answers[ASK] = { ...OVERVIEW, running: work.slice(0, 1) };
    out.begun = await pick(["is", "error", "running"], "delete");
    answers[ASK] = OVERVIEW;
    out.over = await pick(["error"], "read");
    answers[ERASE] = [409, { code: "FOLDER_KEPT", error: "The files cannot be deleted." }];
    answers[ASK] = { ...OVERVIEW, running: work };
    out.other = await pick(["is", "error"], "delete");
    answers[ASK] = OVERVIEW;
    answers[ERASE] = [500, { code: "FILES_LEFT", error: "Not all files could be deleted." }];
    out.left = await pick(["is", "error", "ready"], "delete");

    // No answer is no refusal.
    for (const [name, answer] of [["gateway", [502, { error: "Bad gateway" }]], ["line", (res) => res.destroy()]]) {
      answers[ERASE] = answer;
      out[`unanswered: ${name}`] = await pick(["is", "error", "busy"], "delete");
    }

    // The files are sent as they were chosen, and only then looked for again; while it runs nothing can be pressed.
    seen.length = 0;
    answers[ERASE] = [500, { error: "No." }];
    await say("delete");
    answers[LOST] = { seen: "s3", projects: [], beside: NOTHING };
    await say("tick", { on: true });
    await say("delete");
    answers[LOST] = [500, { error: "disk" }];
    await say("tick", { on: true });
    await say("delete");
    out.sent = seen.splice(0).filter((r) => r !== ASK);
    // Something else than was shown: here it is, also when it cannot be read once more, and the next request stands for that.
    answers[ERASE] = [409, { code: "FILES_CHANGED", error: "The files have changed.", unsaved: { seen: "s4", projects: [project("Till", { repos: [repo({ commits: 2 })] })], beside: NOTHING } }];
    out.changed = await pick(["is", "error", "onlyHere", "ready"], "delete");
    await say("delete");
    out.changed.push(JSON.parse(seen.splice(0).filter((r) => r.startsWith("DELETE")).at(-1).slice(ERASE.length)).seen);
    const line = [];
    answers[ERASE] = (res) => { if (line.push(res) > 1) send(res, { ok: true }); }; // a second request is answered at once
    out.busy = await pick(["busy", "ready"], "deleteLater");
    out.twice = await pick(["is"], "delete");
    send(await waitFor(() => line[0]), { ok: true, leftBehind: ["/srv/shop/cache"], onMachines: STAYS });
    out.done = await pick(["busy", "error", "leftBehind", "onMachines"], "join");
    out.requests = seen.filter((r) => r.startsWith("DELETE")).length;
  }));
  // An agent works on while the question stands: two events, one more question, and the button waits for its answer.
  const files = [], reading = (n) => ({ seen: `r${n}`, projects: [project("Till", { repos: [repo({ commits: n })] })], beside: NOTHING });
  // The first two wait for the case; a third one is one too many and is answered at once.
  const answers2 = { [ASK]: OVERVIEW, [LOST]: (res) => { if (files.push(res) > 2) send(res, reading(files.length)); } };
  await server(answers2, (base, seen) => phone(sources, base, W1, async (say) => {
    // Until it is so, or nothing is being read any more: then it never will be.
    const until = async (done) => { let s; do s = await say("nothing"); while (!done(s) && s.checking); return s; };
    const asked = async (n) => [(await until(() => files.length >= n)).ready, files.length];
    await say("read");
    await say("type", { a: W1.name });
    await say("tickOnly", { on: true });
    await say("lookLater");
    out.look = [await asked(1)];
    await say("lookLater");
    await say("lookLater");
    send(files[0], reading(1));
    await until((s) => s.onlyHere[0]?.includes("1 commit"));
    out.look.push(await asked(2));
    send(files[1], reading(2));
    const s = await say("join");
    out.look.push([s.onlyHere[0], s.ready, s.checking, files.length, seen.filter((r) => r === ASK).length]);
    // Nothing is read while it is being deleted.
    const line = [];
    answers2[ERASE] = held(line);
    await say("deleteLater");
    await waitFor(() => line.length === 1);
    await say("look");
    out.look.push(files.length);
    send(line[0], { ok: true });
    await say("join");
  }));
  // Two questions, the answer to the first comes last.
  const line = [];
  await server({ [ASK]: held(line) }, (base) => phone(sources, base, W1, async (say) => {
    await say("readLater");
    await waitFor(() => line.length === 1);
    await say("readLater");
    await waitFor(() => line.length === 2);
    send(line[1], { ...OVERVIEW, counts: { projects: 9, chats: 9 } });
    let s;
    do s = await say("nothing"); while (s.contents === "-");
    send(line[0], OVERVIEW);
    out.overtaken = (await say("join")).contents;
  }));
  await server({ [ASK]: [404, { error: "not found" }] }, (base) => phone(sources, base, W1, async (say) => {
    await say("type", { a: W1.name });
    const s = await say("read");
    out.older = [s.contents, s.unread, s.ready];
    out.noEvent = [(await say("gone", { a: "{}" })).is, (await say("gone", { a: '{"workspaceId":"w1","chatIds":["c",""],"leftBehind":["/srv/x"]}' })).is, (await say("gone", { a: JSON.stringify({ workspaceId: "w1", onMachines: STAYS }) })).is];
  }));
  return out;
}
const STILL = ["Still on MacBook: /m/shop (with work that is not on the server), /m/own", "Still on Tower: a copy that is not finished",
  "Still on Attic: /m/l (goes to the trash at the next contact), /m/x (could not be moved to the trash; with databases in Docker: db), /m/d (in the trash, its databases stay in Docker: db)"];
const LATER = "The server has not answered yet. If the deletion is still running, this window closes when it is done.";
const VOLUMES = "Otherwise the project code and the volumes of the project containers stay on the server.";
const RULES = {
  before: ["-", "", false],
  read: ["2 projects · 12 chats", ["2 projects", "12 chats, 4 of them archived", "1 scheduled job", "3 credentials", "2 imported websites"], "-", true, VOLUMES],
  name: [false, false, false, false, true, true],
  looking: [true, true, false],
  onlyHere: [["Asleep: could not be checked", "Loose: a, b, c, d, e and 2 more (not under version control)", "Silent: could not be checked", "Half: not everything could be checked", "Till: 1 commit not pushed", "Till · api: 3 commits not pushed, 1 changed file, 2 stashes", "Till · web: 2 commits, no remote", "Till · app: 5 changed files, not everything could be checked",
    "Till: plan.md (not under version control)", "Shut: 1 commit not pushed, ignored by git: 1, 2, 3, 4, 5 and 1 more", "Shut · web: ignored by git: .env, data", "Shut: x (not under version control), could not be read: db/pgdata", "Old: not everything could be checked", "Older: not everything could be checked", "former: 2 commits, no remote", "My  Caf\u00e9: 1 changed file", "Beside the projects: notes.md (not under version control)"], false, true],
  clean: ["Everything git tracks is committed and pushed.", "Everything git tracks is committed and pushed.", "There is nothing in the folder.", ["Beside the projects: could not be checked"], ["Beside the projects: could not be checked"]],
  off: [false, ["-"], true],
  "files: failed": [["-"], true, false, true],
  "files: no list": [["-"], true, false, true],
  unknown: ["1 project · 1 chat", ["1 project", "1 chat", "? scheduled jobs", "1 workflow", "? credentials"]],
  empty: [[], false, true],
  noRunning: ["0 projects · 0 chats", true],
  later: ["0 projects · 0 chats", "The disk is full", "-"],
  kept: [false, "The folder is a link.", true, true],
  keptTicked: [false, false, true],
  unsaid: [false, true],
  copies: ["Copies of the stack are cleared away first: Till · k1, Till · k2. Delete again after that.", "Otherwise the project code stays on the server.", ["Away"], true],
  stopped: [["Fix the till · A monitor is watching.", "New chat · A subagent is working.", "1 terminal"], true, ["2 terminals"]],
  machines: [[[], "The permission to work for this workspace ends on: Desk", true],
    [["MacBook: Shop: /m/shop · with work that is not on the server | Your own folder: /m/own", "Tower · not connected: Workspace: a copy that is not finished"], "Nothing is deleted there. cbase can no longer open these folders or fetch from them afterwards. The permission to work for this workspace ends on: MacBook", true]],
  trash: [[false, ["! With work in them that is not on the server: Shop (MacBook)", "Not connected, it happens at the next contact: Tower"]],
    [true, "Your own folders stay as they are. cbase can no longer open or fetch anything there afterwards. The permission to work for this workspace ends on: MacBook"], [false, []],
    [true, ["! With work in them that is not on the server: Shop (MacBook)", "! Their databases in Docker are deleted, they do not go to the trash: db, cache"]], `${ERASE} {"files":false,"machineCopies":true,"name":" My  Cafe\u0301 "}`],
  running: [["Fix the till | Till · A turn is running. | true", "New chat | Compacting. | true", "Till | It is being set up. | true", "Workspace | Something. | false"], false],
  held: ["refused", "", false],
  begun: ["refused", "", ["Fix the till | Till · A turn is running. | true"]],
  over: [""],
  other: ["refused", "The files cannot be deleted."],
  left: ["refused", "Not all files could be deleted.", true],
  "unanswered: gateway": ["unanswered", LATER, false],
  "unanswered: line": ["unanswered", LATER, false],
  sent: [`${ERASE} {"files":false,"machineCopies":false,"name":" My  Cafe\u0301 "}`, LOST, `${ERASE} {"files":true,"machineCopies":false,"name":" My  Cafe\u0301 ","seen":"s3"}`, LOST, LOST, `${ERASE} {"files":true,"machineCopies":false,"name":" My  Cafe\u0301 ","seen":null}`, LOST],
  changed: ["refused", "The files have changed.", ["Till: 2 commits not pushed"], true, "s4"],
  look: [[false, 1], [false, 2], ["Till: 2 commits not pushed", true, false, 2, 3], 2],
  busy: [true, false],
  twice: ["refused"],
  done: [true, "", ["/srv/shop/cache"], STILL],
  requests: 1,
  overtaken: "9 projects · 9 chats",
  older: ["-", "not found", false],
  noEvent: [null, ["w1", "", "", "c", "", "/srv/x"], ["w1", "", "", "", "", "", ...STILL]],
};
/** The order of the keys in a request is the encoder's own. */
const plain = (got) => ({ ...got, sent: got.sent.map((r) => (r.startsWith("DELETE") ? `${ERASE} ${JSON.stringify(Object.fromEntries(Object.entries(JSON.parse(r.slice(ERASE.length))).sort()))}` : r)) });
test("(2) the rules of the question and the deletion", async () => assert.deepEqual(plain(await rules(SOURCES)), RULES));

const FILE = "WorkspaceDeletion.swift";
async function caught(expected, run, edits) {
  const green = [];
  for (const edit of edits) {
    const sources = { ...SOURCES, [FILE]: replaced(SOURCES[FILE], edit) };
    let got;
    try { got = await run(sources); } catch (e) { if (/does not compile/.test(e.message)) throw e; got = "did not finish"; }
    if (isDeepStrictEqual(got, expected)) green.push(edit);
  }
  assert.deepEqual(green, [], "stayed green");
}
test("(1) counter-tests: a request or an event the backend knows otherwise", async () => caught(REAL, real, [
  ["enum Keys: String, CodingKey { case name, files, machineCopies, seen }", "enum Keys: String, CodingKey { case name = \"title\", files, machineCopies, seen }"],
  ["enum Keys: String, CodingKey { case name, files, machineCopies, seen }", "enum Keys: String, CodingKey { case name, files, machineCopies, seen = \"mark\" }"],
  ["body: Body(name: typed, files: files, machine", "body: Body(name: typed, files: false, machine"],
  ["ids(\"projectIds\")", "ids(\"projects\")"],
  ["/deletion/files\"", "/deletion/unsaved\""],
]));
test("(2) counter-tests: each rule taken out is caught", async () => {
  const run = async (s) => plain(await rules(s));
  await caught(RULES, run, [
    ["n.map(String.init) ?? \"?\"", "String(n ?? 0)"],
    ["lines.filter { $0.0 != 0 }", "lines.filter { $0.0 ?? 0 != 0 }"],
    ["unreadable = c.bool(.unreadable) || read == nil", "unreadable = c.bool(.unreadable)"],
    ["projects.filter { !$0.missing }", "projects"],
    [" + Self.loose(p.name, p.place)", ""],
    [" + Self.loose(L(\"Beside the projects\"), beside)", ""],
    ["(beside?.repos ?? [])", "([] as [Repo])"],
    ["guard let place, !place.unreadable else", "guard let place else"],
    ["guard let all = place.loose, let closed = place.closed else { return [Row(name: name, text: L(\"not everything could be checked\"))] }", "let all = place.loose ?? [], closed = place.closed ?? []"],
    ["guard let all = place.loose, let closed = place.closed else {", "let closed = place.closed ?? []; guard let all = place.loose else {"],
    ["(closed.isEmpty ? [] :", "(true ? [] :"],
    ["if let names = r.ignored, !names.isEmpty {", "if let names = r.ignored, false {"],
    [" || r.ignored == nil", ""],
    ["all.prefix(5)", "all.prefix(9)"],
    [".contains { !$0.repos.isEmpty } ?", ".contains { _ in true } ?"],
    ["([beside].compactMap { $0 } + projects.map(\\.place))", "projects.map(\\.place)"],
    ["&& !checking && Self", "&& Self"],
    ["        guard !busy else { return }\n        lookAgain", "        lookAgain"],
    ["        guard !checking else { return }\n", ""],
    ["        while lookAgain {\n            lookAgain = false\n", "        do {\n            lookAgain = false\n"],
    ["if files { try c.encode(seen, forKey: .seen) }", "if files { try c.encodeIfPresent(seen, forKey: .seen) }"],
    ["seen: unsaved?.seen)", "seen: nil)"],
    ["{ unsaved = fresh }", "{ _ = fresh }"],
    [".split(whereSeparator: \\.isWhitespace).joined(separator: \" \")", ".trimmingCharacters(in: .whitespacesAndNewlines)"],
    ["terminals > 0 ? [", "false ? ["],
    ["$0.chatTitle.isEmpty ? L(\"New chat\")", "false ? L(\"New chat\")"],
    ["leftBehind: ids(\"leftBehind\"), onM", "leftBehind: [], onM"],
    ["onMachines: LeftOnMachine.all(event[\"onMachines\"]))", "onMachines: [])"],
    ["onMachines = LeftOnMachine.all(said?[\"onMachines\"])", "onMachines = []"],
    ["c.list(.machines, Machine.self)", "[]"],
    ["(unfetched == true ?", "(unfetched != nil ?"],
    ["own = c.str(.kind) == \"folder\"", "own = false"],
    ["connected ? name :", "true ? name :"],
    ["machines.filter(\\.allowed)", "holding"],
    ["(holding.isEmpty ? []", "(machines.isEmpty ? []"],
    ["all.filter { $0.machine == machine }", "all"],
    ["trashed && value?.hasCopies == true", "trashed"],
    ["$0.folders.contains { !$0.own }", "!$0.folders.isEmpty"],
    ["m.folders.filter { !$0.own }.map", "m.folders.map"],
    ["if !$0.contains($1) { $0.append($1) }", "$0.append($1)"],
    ["copies.filter { !$0.on.connected }", "copies"],
    ["machineCopies: trash, seen", "machineCopies: false, seen"],
    ["[trash ? L(\"Your own", "[false ? L(\"Your own"],
    ["x.trash == \"data\" ?", "false ?"],
    ["x.trash == \"later\" ?", "false ?"],
    ["x.trash == \"left\" ?", "false ?"],
    ["if r.commits == nil || r.changes == nil || r.stashes == nil || r.ignored == nil", "if r.ignored == nil"],
    ["r.remote == false", "false"],
    ["deletable = c.bool(.deletable)", "deletable = c.bool(.deletable, true)"],
    ["ticked && value?.files.deletable == true", "ticked"],
    ["value.running.isEmpty && !looking", "!looking"],
    ["value.running.isEmpty && !looking", "value.running.isEmpty"],
    ["sameName(typed, name) && !busy", "sameName(typed, name)"],
    ["            if held, !fresh.running.isEmpty { error = \"\"; held = false }\n", ""],
    ["if held, !fresh.running.isEmpty {", "if !fresh.running.isEmpty {"],
    ["?[\"leftBehind\"]", "?[\"left\"]"],
    ["no.status <= 500", "no.status <= 599"],
    ["        guard !busy else { return .refused }\n", ""],
    ["            guard mine == asked else { return }\n            value = fresh", "            value = fresh"],
    ["        unsaved = nil\n", ""],
    ["return name.flatMap { $0.isEmpty ? nil : $0 } ?? L(\"Workspace\")", "return name ?? \"\""],
    ["            await read()\n            if files", "            if files"],
    ["            if files { await readUnsaved() }\n", ""],
    ["        await look()\n        return outcome", "        return outcome"],
  ]);
});

// ── (3) The words ──
const swift = { model: SOURCES[FILE], sheet: read("Shell", "WorkspaceSettings.swift"), state: read("Models", "AppState.swift") };
const keys = (text, call) => new Set([...text.matchAll(new RegExp(`\\b${call}\\(\\s*"((?:[^"\\\\]|\\\\.)*)"`, "g"))].map((m) => m[1]));
const table = (text) => new Map([...text.matchAll(/^\s*"((?:[^"\\]|\\.)*)":\s*"((?:[^"\\]|\\.)*)"/gm)].map((m) => [m[1], m[2]]));
const webFile = (...p) => fs.readFileSync(path.join(web, "src", ...p), "utf8");
test("(3) the same words as on the web, in both languages", () => {
  const theirs = keys(webFile("components", "WorkspaceSettings.tsx"), "t"), mine = new Set([...keys(swift.model, "L"), ...keys(swift.sheet, "L")]);
  assert.ok(theirs.size > 40, `only ${theirs.size} texts found on the web: the search is broken`);
  // There as a button of its own; here ✕ and ‹ say it, and a failed renaming is told by `ToldLine`.
  const itsOwn = ["Close", "Cancel", "Error: {msg}"];
  assert.deepEqual([...theirs].filter((k) => !mine.has(k) && !itsOwn.includes(k)), [], "said on the web and not here");
  const notices = keys(webFile("components", "ServiceToasts.tsx"), "t");
  assert.deepEqual([...mine].filter((k) => !theirs.has(k) && !notices.has(k)), [], "said here and not on the web");
  const german = table(webFile("lib", "i18n-de.ts")), app = new Map();
  for (const f of fs.readdirSync(path.join(web, "..", "mobile", "CbaseMobile", "Kit")).filter((n) => /^LocDE.+\.swift$/.test(n))) for (const [k, v] of table(read("Kit", f))) app.set(k, v);
  for (const k of new Set([...mine, ...table(read("Kit", "LocDEWorkspaces.swift")).keys()])) {
    if (!german.has(k) && !app.has(k)) continue; // the same word in both languages; the audit (loc-audit.test.mjs) sees the rest
    assert.equal(app.get(k), german.get(k), k);
  }
  for (const k of ["The workspace was deleted.", "The workspace was deleted. Left on the server: {names}", "This workspace no longer exists"]) assert.ok(swift.state.includes(`L("${k}"`) && german.has(k), k);
});

// ── (4) The fixture ──
/** What a value is made of: keys and kinds. */
const shape = (v) => (Array.isArray(v) ? v.slice(0, 1).map(shape) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, shape(x)])) : v === null ? "null" : typeof v);
test("(4) the fixture of the UI tests answers like the backend", async () => {
  const conversation = async (base, ws, run) => {
    const at = `${base}/api/workspaces/${ws.id}`, ask = (p, method = "GET", body) => json(`${base}${p}`, { method, ...(body ? { body: JSON.stringify(body) } : {}) });
    const rows = [];
    const say = async (name, r, keep = Object.keys(r.body)) => rows.push([name, r.status, r.body.code ?? null, shape(Object.fromEntries(keep.map((k) => [k, r.body[k]])))]);
    await say("overview", await json(`${at}/deletion`), ["id", "name", "counts", "running", "stops", "terminals", "copies", "machines", "files"]);
    const lost = await json(`${at}/deletion/files`);
    await say("files", lost);
    await run.busy(async () => {
      const busy = (await json(`${at}/deletion`)).body;
      rows.push(["running", ["chatId", "chatTitle", "projectId", "projectName", "reason", "text"].filter((k) => !(k in busy.running[0]))]);
      const no = await ask(`/api/workspaces/${ws.id}`, "DELETE", { name: ws.name });
      rows.push(["refused", no.status, typeof no.body.error, no.body.open.length, no.body.open[0].chatId === busy.running[0].chatId]);
    });
    await say("no name", await ask(`/api/workspaces/${ws.id}`, "DELETE", {}));
    await say("another name", await ask(`/api/workspaces/${ws.id}`, "DELETE", { name: "Other" }));
    await say("renamed", await ask(`/api/workspaces/${ws.id}`, "PATCH", { name: "Till" }), []);
    await say("not looked", await ask(`/api/workspaces/${ws.id}`, "DELETE", { name: "Till", files: true }));
    const other = await ask(`/api/workspaces/${ws.id}`, "DELETE", { name: "Till", files: true, seen: "x" });
    rows.push(["another reading", other.status, other.body.code, typeof other.body.error, other.body.unsaved.seen === lost.body.seen]);
    await say("deleted", await ask(`/api/workspaces/${ws.id}`, "DELETE", { name: "  Till", files: true, seen: lost.body.seen }), ["ok", "filesDeleted", "note"]);
    await waitFor(() => run.events().some((e) => e.type === "workspace_deleted"));
    rows.push(["events", run.events().filter((e) => e.type?.startsWith("workspace_")).map((e) => [e.type, e.name, Object.keys(e).sort()])]);
    rows.push(["gone", (await json(`${at}/deletion`)).status, (await json(`${base}/api/workspaces`)).body.some((w) => w.id === ws.id)]);
    return rows;
  };
  const backend = await onBackend(({ base, root }) => managed(path.join(root, "workspaces"), async () => {
    const { ws, project: p, chats: [chat] } = await shop(base);
    fs.mkdirSync(p.path, { recursive: true });
    const { execFileSync } = await import("node:child_process");
    const git = (...a) => execFileSync("git", ["-C", p.path, "-c", "user.name=T", "-c", "user.email=t@example.com", ...a], { stdio: "pipe" });
    git("init", "-b", "main"); git("commit", "--allow-empty", "-m", "one"); git("remote", "add", "origin", "https://git.example.com/x.git");
    const stream = await openStream(`${base}/api/events`);
    try {
      return await conversation(base, ws, { events: () => stream.events, busy: async (work) => { running.add(chat.id); try { await work(); } finally { running.delete(chat.id); } } });
    } finally { await stream.close?.(); }
  }));
  resetDeletion();
  const events = [], listener = { write: (t) => { events.push(JSON.parse(t.replace(/^data: /, ""))); return true; } };
  globalStreams.add(listener);
  const s = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    if ((await routesDeletion({ req, res, url, path: url.pathname, method: req.method })) === NEXT) { res.writeHead(404); res.end("{}"); }
  });
  await new Promise((r) => s.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${s.address().port}`;
  const set = (b) => json(`${base}/fixture/deletion`, { method: "POST", body: JSON.stringify(b) });
  try {
    const fixture = await conversation(base, { id: workspaceId, name: "Mobile Fixture" }, { events: () => events, busy: async (work) => {
      await set({ running: [{ chatId: "c1", chatTitle: "Queue-Test", projectId: null, projectName: null, reason: "running", text: "A turn is running." }] });
      await work();
      await set({ running: [] });
    } });
    assert.deepEqual(fixture, backend);
  } finally { globalStreams.delete(listener); resetDeletion(); s.closeAllConnections(); s.close(); }
});

// ── (5) By source ──
const VIEWS = { shell: read("Shell", "AppShell.swift"), drawer: read("Shell", "LeftDrawerBody.swift"), root: read("Shell", "RootView.swift"), sheet: swift.sheet };
const between = (text, from, to) => { const a = text.indexOf(from), b = text.indexOf(to, a + 1); return a < 0 || b < 0 ? "" : text.slice(a, b); };
const WIRED = {
  "the gear stands at the bottom of the drawer, outside what scrolls": (v) => {
    const drawer = between(v.shell, "struct RightDrawer: View", "private func categoryRow("), fixed = drawer.slice(drawer.lastIndexOf("ForEach(state.categories)"));
    return /\n {12}if state\.tab == \.workspaces, let workspace = state\.activeWorkspace \{\n\s+Button \{\n\s+state\.workspaceSettings = workspace\n[\s\S]*?systemName: "gearshape\.2"[\s\S]*?L\("Workspace settings"\)[\s\S]*?"drawer-workspace-settings"[\s\S]*?"drawer-settings"/.test(fixed);
  },
  "at every workspace of the page of workspaces": (v) => /WorkspaceGear\(workspace: workspace\) \{ state\.workspaceSettings = workspace \}/.test(between(v.shell, "struct WorkspacePickerPage: View", "struct TopBar: View")),
  "at every workspace of the left drawer's list": (v) => /WorkspaceGear\(workspace: workspace\) \{\n\s+state\.closeDrawersAfterChoice\(fadeIn: false\)\n\s+state\.workspaceSettings = workspace/.test(v.drawer),
  "and of the header's list, which closes first": (v) => { const p = between(v.shell, "private struct ScopePicker: View", "struct RightDrawer: View"); return p.includes("WorkspaceGear(workspace: workspace) { settings(of: workspace) }") && /func settings\(of workspace: Workspace\) \{\n\s+dismiss\(\)\n[\s\S]*?Task\.sleep[^\n]*\n\s+state\.workspaceSettings = workspace/.test(p); },
  "one sheet for all of them, at the shell, where it outlives the workspace": (v) => /\.sheet\(item: \$state\.workspaceSettings\) \{ workspace in\n\s+if let client = state\.client \{\n\s+WorkspaceSettingsSheet\(client: client, workspace: workspace\)/.test(v.shell),
  "renaming is a request whose failure is told, and counts here at once": (v) => /guard await told\.send\(\{ try await client\.send\("\/api\/workspaces\/\\\(given\.id\)", method: \.patch, body: Rename\(name: next\)\) \}\) else \{ return \}\n\s+state\.workspaceRenamed\(given\.id, to: next\)/.test(v.sheet) && v.sheet.includes("ToldLine(told: told)"),
  "nothing closes the sheet while it deletes": (v) => v.sheet.includes(".interactiveDismissDisabled(model.busy)") && v.sheet.includes(".navigationBarBackButtonHidden(model.busy)") && v.sheet.includes("if gone, !model.busy { close() }"),
  "what holds it up is read again when work begins or ends": (v) => ["runningChats", "workflowChats", "instanceEvents"].every((k) => v.sheet.includes(`.onChange(of: state.${k}) { Task { await model.look() } }`)),
  "what the deletion ends itself, and what exists only here": (v) => /ForEach\(Array\(stopped\.enumerated\(\)\)[\s\S]*?L\("Stopped with it"\)/.test(v.sheet) && v.sheet.includes("Text(verbatim: work.nothingLost)") && v.sheet.includes("let rows = work.onlyHere(workspace.name)"),
  "what stays on the machines, each with its folders, and where the permission ends": (v) => v.sheet.includes("if !value.machines.isEmpty { machines(value) }") && /ForEach\(Array\(value\.holding\.enumerated\(\)\)[\s\S]*?machine\.title[\s\S]*?ForEach\(Array\(machine\.folders\.enumerated\(\)\)[\s\S]*?folder\.line[\s\S]*?L\("Stays on your machines"\)[\s\S]*?value\.machinesNote/.test(v.sheet),
  "the copies go to the trash there only when switched on, and what that means stands at the switch": (v) => /if value\.hasCopies \{\n\s+Toggle\(L\("Move the copies on your machines to the trash there"\), isOn: Binding\(get: \{ model\.trash \}, set: \{ model\.trashed = \$0 \}\)\)[\s\S]{0,160}\.disabled\(model\.busy\)[\s\S]{0,140}ForEach\(Array\(value\.trashNotes\.enumerated/.test(v.sheet),
  "said to be deleting from here before the request, and taken back after a refusal": (v) => /state\.deletesHere\(last\.id, true\)\n\s+switch await model\.delete\(\) \{\n\s+case \.deleted:\n\s+[^\n]*\n\s+state\.workspaceDeleted\(state\.gone\(last, leftBehind: model\.leftBehind, onMachines: model\.onMachines\)\)[\s\S]*?case \.refused:\n\s+state\.deletesHere\(last\.id, false\)/.test(v.sheet),
  "an answer that was lost closes the sheet once the workspace is gone": (v) => /case \.unanswered:\n\s+if state\.deletedWorkspaces\.contains\(last\.id\) \{ close\(\) \}/.test(v.sheet),
  "the button waits for the rules, and the name to type is not in a header": (v) => v.sheet.includes(".disabled(!model.ready(workspace.name))") && !/header: \{[^}]*Type “/.test(v.sheet),
  "the switch is off and locked where the server says no": (v) => /Toggle\(L\("Also delete the files on the server"\), isOn: Binding\(get: \{ model\.files \}[\s\S]{0,260}\.disabled\(!files\.deletable \|\| model\.busy\)/.test(v.sheet),
  "the way to the work leads into its workspace, a project's straight into the project": (v) => /openCodingChat\(row\.chatId \?\? "", workspaceId: workspace\.id, projectId: row\.projectId \?\? ""\)[\s\S]*?enteredProject\?\.id == project else \{ return \}\n\s+state\.instancesShow\(projectId: project\)/.test(v.sheet),
  "the notice stands over the shell and goes by itself only where it was deleted from": (v) => v.root.includes("WorkspaceNoticeBanner()") && /guard notice\.passing else \{ return \}\n[^\n]*Task\.sleep/.test(v.sheet),
};
test("(5) the gears, the sheet and the notice are wired", (t) => {
  for (const [name, holds] of Object.entries(WIRED)) assert.ok(holds(VIEWS), name);
  t.diagnostic(`${Object.keys(WIRED).length} wires`);
});
test("(5) counter-tests: each wire cut is caught", () => {
  const CUTS = {
    "the gear stands at the bottom of the drawer, outside what scrolls": ["shell", "            if state.tab == .workspaces, let workspace = state.activeWorkspace {", "            if state.category == .chats, let workspace = state.activeWorkspace {"],
    "at every workspace of the page of workspaces": ["shell", "WorkspaceGear(workspace: workspace) { state.workspaceSettings = workspace }", "EmptyView()"],
    "at every workspace of the left drawer's list": ["drawer", "WorkspaceGear(workspace: workspace) {", "WorkspaceGear(workspace: state.activeWorkspace!) {"],
    "and of the header's list, which closes first": ["shell", "    private func settings(of workspace: Workspace) {\n        dismiss()\n", "    private func settings(of workspace: Workspace) {\n"],
    "one sheet for all of them, at the shell, where it outlives the workspace": ["shell", "$state.workspaceSettings", "$workspaceSettings"],
    "renaming is a request whose failure is told, and counts here at once": ["sheet", "        state.workspaceRenamed(given.id, to: next)\n", ""],
    "nothing closes the sheet while it deletes": ["sheet", "if gone, !model.busy { close() }", "if gone { close() }"],
    "what holds it up is read again when work begins or ends": ["sheet", "        .onChange(of: state.runningChats) { Task { await model.look() } }\n", ""],
    "what the deletion ends itself, and what exists only here": ["sheet", "ForEach(Array(stopped.enumerated())", "ForEach(Array(losses.enumerated())"],
    "what stays on the machines, each with its folders, and where the permission ends": ["sheet", "        if !value.machines.isEmpty { machines(value) }\n", ""],
    "the copies go to the trash there only when switched on, and what that means stands at the switch": ["sheet", "ForEach(Array(value.trashNotes.enumerated())", "ForEach(Array(value.trashNotes.prefix(0).enumerated())"],
    "said to be deleting from here before the request, and taken back after a refusal": ["sheet", "            state.deletesHere(last.id, false)\n", ""],
    "an answer that was lost closes the sheet once the workspace is gone": ["sheet", "        case .unanswered:\n            if state.deletedWorkspaces.contains(last.id) { close() }", "        case .unanswered:\n            break"],
    "the button waits for the rules, and the name to type is not in a header": ["sheet", ".disabled(!model.ready(workspace.name))", ".disabled(model.busy)"],
    "the switch is off and locked where the server says no": ["sheet", ".disabled(!files.deletable || model.busy)", ".disabled(model.busy)"],
    "the way to the work leads into its workspace, a project's straight into the project": ["sheet", "workspaceId: workspace.id, projectId: row.projectId", "workspaceId: \"\", projectId: row.projectId"],
    "the notice stands over the shell and goes by itself only where it was deleted from": ["sheet", "            guard notice.passing else { return }\n", ""],
  };
  assert.deepEqual(Object.keys(CUTS), Object.keys(WIRED));
  for (const [name, [file, old, fresh]] of Object.entries(CUTS)) assert.ok(!WIRED[name]({ ...VIEWS, [file]: replaced(VIEWS[file], [old, fresh]) }), `stayed green: ${name}`);
});
