// Where a child chat begins beyond a copy (cbase_child_chat, `machine` and `folder`; machines/child-place.js): in a folder of the person after their word, and,
// for a parent that works on a machine itself, on the server or on another machine with the parent's commits and open changes.
//
// SABOTAGE (each seen red; the names are those of the tests):
//   machines/child-place.js   `prepared` without askForFolder → "a child in a folder …" (no card, hangs); `settles` without beginInFolder → the same (it works on
//                             the server); the machine not asked again after the card → "whatever stands against …"; the fetch left out → "… goes to the server …";
//                             `at.kind === "folder"` not asked → "nothing is carried …"; `besides` empty → "a parent without a project …"
//   machines/home.js          `given` not asked where nothing was done → "a child gets the parent's code although …"; the open changes left out → "… goes to the server …"
//   chats/child-chats.js      `asText` false → "a fork that begins elsewhere …"
//   chats/child-reports.js    `folder` or `away` left out → "a child in a folder …", "… goes to the server …"
//   mcp/tools/childchats.js   the `error` of the stream not thrown → "a child in a folder …"
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { childChatsView } from "../electron/server/chats/child-chats.js";
import { reportFromChild } from "../electron/server/chats/child-reports.js";
import { machineOnline } from "../electron/server/machines/channel.js";
import { openRequests } from "../electron/server/runs/permissions.js";
import * as store from "../electron/server/store.js";
import { waitForTruthy } from "./agent-harness.mjs";
import { MACHINE, claudeThere, codexThere, withChatThere, wordsOf } from "./machine-bench.mjs";
import { PROJECT, commit, git, newRepo, read, withProject, write } from "./machine-code-bench.mjs";
import { startFakeMachine } from "./machine-harness.mjs";
import { bash, modelOf, resultsIn, withEngineThere } from "./machine-openrouter-bench.mjs";

const TOOL = "cbase_child_chat";
const real = (p) => fs.realpathSync(p);
const start = (b, body, id = b.here.id) => b.ask("POST", `/api/chats/${id}/child-chats`, { task: "Sort the notes", wake: "never", ...body });
const use = (args) => `USE-TOOLS ${JSON.stringify([{ server: "cbase", tool: TOOL, args: { action: "start", task: "Sort the notes", title: "Notes", ...args } }])}`;
const say = (b, id, text) => b.call("POST", `/api/chats/${id}/message`, { text });
const children = (id) => store.childChatIds(id).map((x) => store.getChat(x));
const copyOf = (chat) => store.getMachineCopy(chat.instance.slice("machine-".length));
const card = (id) => waitForTruthy(() => openRequests(id)[0], "the card");
const decide = async (b, id, behavior) => b.call("POST", `/api/chats/${id}/permission-decision`, { requestId: (await card(id)).requestId, behavior });
const answers = (words, n) => waitForTruthy(() => words.mcp().filter((x) => x.tool === TOOL && "text" in x)[n - 1], `answer ${n}`);
/** A folder of the person there: here, and as the machine calls it. */
const notes = (b, name = "notes") => { const dir = path.join(b.machine.home, name); fs.mkdirSync(dir, { recursive: true }); return { dir: real(dir), folder: b.machine.remoteOf(real(dir)) }; };
/** A turn of the parent, so that a card can stand; `words`: where its CLI runs. */
const atWork = async (b, id, words, n = 1) => { await say(b, id, "Work"); await words.reached(n); };

for (const provider of ["claude", "codex"]) test(`${provider}: a child in a folder of the person begins only with their word, also in a chat that runs without asking, and its report says where it works`, () => withProject(async (b) => {
  const { dir, folder } = notes(b);
  await say(b, b.here.id, `Have them sorted\n${use({ machine: "MacBook", folder })}`);
  const { requestId } = await card(b.here.id);
  const row = JSON.parse(store.listMessages(b.here.id).filter((m) => m.role === "approval").at(-1).text);
  assert.ok([folder, "MacBook", "Notes"].every((x) => row.description.includes(x)) && row.airlock, row.description);
  assert.match(row.description, /arbeiten\? .*Es geht um einen neuen Kind-Chat/, "the person reads it in the language of the interface, the agent its answers in English");
  assert.deepEqual(children(b.here.id), [], "nothing before the word");
  await b.call("POST", `/api/chats/${b.here.id}/permission-decision`, { requestId, behavior: "deny" });
  const refused = await answers(b.server, 1);
  assert.ok(refused.isError && /did not allow this folder/.test(refused.text), refused.text);
  assert.deepEqual(children(b.here.id), []);
  b.server.open(1);
  await b.over();

  await say(b, b.here.id, `Once more\n${use({ folder })}`); // the only machine that is allowed
  await decide(b, b.here.id, "allow");
  const said = await answers(b.server, 2);
  assert.ok(!said.isError && said.text.includes(folder) && /Nothing was copied/.test(said.text) && !/works? in this folder too/.test(said.text), said.text);
  await b.reached(1);
  const [child] = children(b.here.id), copy = copyOf(child), [order] = b.orders();
  assert.deepEqual([copy.kind, copy.root, copy.chatId, real(order.cwd), store.listMachineCopies({ projectId: PROJECT }).length], ["folder", folder, child.id, dir, 1]);
  assert.ok(order.text.includes("The chat that started you chose this place") && order.text.includes("a folder of the human") && !order.text.includes("in a copy made"), order.text);
  const [shown] = childChatsView(b.now()).body.children;
  assert.deepEqual([shown.machine, shown.folder], ["MacBook", folder]);
  assert.equal(reportFromChild(child, { state: "done", text: "Sorted." }).status, 200);
  b.server.open(2);
  b.open(1);
  const report = await waitForTruthy(() => b.server.orders().find((o) => o.text.includes("Sorted.")), "the parent hears of it");
  assert.ok(report.text.includes("MacBook") && report.text.includes(folder), report.text);
  b.server.open(report.n);
  await b.over();
}, { provider, both: true }));

test("whatever stands against a folder is an error for the parent, before the card or behind it, and leaves no child", () => withProject(async (b) => {
  const { dir, folder } = notes(b);
  const no = async (body) => { const r = await start(b, body); return [r.status, r.body.reason, r.body.code ?? null]; };
  assert.deepEqual(await no({ folder: `${folder}/none` }), [400, "machine", "FOLDER_INVALID"]);
  assert.deepEqual(await no({ folder, machine: "server" }), [400, "machine", "FOLDER_INVALID"]);
  assert.deepEqual(await no({ folder, worktree: true }), [400, "machine", null]);
  assert.deepEqual(await no({ folder: 5 }), [400, "machine", null]);
  assert.deepEqual(await no({ folder, machine: "Laptop" }), [409, "machine", "MACHINE_CHOOSE"]);
  assert.equal(openRequests(b.here.id).length, 0, "nobody was asked");

  await atWork(b, b.here.id, b.server);
  process.env.CBASE_AIRLOCK_DEADLINE_MS = "1";
  try { assert.match((await start(b, { folder })).body.error, /has not answered/); } finally { delete process.env.CBASE_AIRLOCK_DEADLINE_MS; }
  let asked = start(b, { folder });
  await card(b.here.id);
  fs.rmSync(dir, { recursive: true });
  await decide(b, b.here.id, "allow");
  assert.equal((await asked).body.code, "FOLDER_INVALID");
  fs.mkdirSync(dir);
  // Somebody else has taken the task meanwhile, or nobody wants the child any more.
  const { entry } = await b.call("POST", `/api/chats/${b.here.id}/board`, { title: "Sort", text: "", status: "open" });
  asked = start(b, { folder, entry: entry.id });
  await card(b.here.id);
  await b.call("PATCH", `/api/chats/${b.here.id}/board/${entry.id}`, { status: "done", version: entry.version });
  await decide(b, b.here.id, "allow");
  assert.equal((await asked).body.chat, undefined);
  const known = (confirmed) => b.ask("PUT", "/api/machines/known", { machines: [{ id: MACHINE, name: "MacBook", state: "ok", maxChats: 3, grants: [{ grant: "g", kind: "workspace", ref: b.ws.id, name: "w", confirmed }] }] });
  asked = start(b, { folder });
  await card(b.here.id);
  await known(false);
  await decide(b, b.here.id, "allow");
  assert.equal((await asked).body.code, "MACHINE_NOT_CONFIRMED");
  await known(true);
  asked = start(b, { folder });
  await card(b.here.id);
  b.wire.cut();
  await waitForTruthy(() => !machineOnline(MACHINE), "the machine is away");
  await decide(b, b.here.id, "allow");
  assert.equal((await asked).body.code, "MACHINE_OFFLINE");
  b.wire.mend();
  await waitForTruthy(() => machineOnline(MACHINE), "the machine is back");
  // The turn of the parent was stopped, so nobody waits for the answer any more.
  const call = new AbortController();
  asked = fetch(`${b.base}/api/chats/${b.here.id}/child-chats`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ task: "Sort the notes", folder }), signal: call.signal }).then((r) => r.text());
  asked.catch(() => {});
  await card(b.here.id);
  call.abort();
  await waitForTruthy(() => openRequests(b.here.id).length === 0, "the card is gone");
  assert.deepEqual([children(b.here.id), store.listMachineCopies({ projectId: PROJECT })], [[], []]);
  b.server.open(1);
  await b.over();
}, { both: true }));

test("a parent without a project starts one in a folder too; it is told who works there already, and so is the child", () => withProject(async (b) => {
  const { folder } = notes(b);
  await atWork(b, b.chat.id, b);
  const none = await start(b, { machine: "MacBook" }, b.chat.id);
  assert.ok(none.status === 400 && none.body.error.includes("`folder`"), none.body.error);
  const starts = async (at) => { const asked = start(b, { folder: at, model: "codex::gpt-5.6-sol" }, b.chat.id); await decide(b, b.chat.id, "allow"); return (await asked).body; };
  const first = await starts(folder);
  assert.deepEqual([first.machine, first.folder, /works? in this folder too/.test(first.hint)], ["MacBook", folder, false], first.hint);
  await b.reached(2);
  const second = await starts(folder);
  assert.match(second.hint, /Another chat works in this folder too/);
  await b.reached(3);
  assert.match(b.orders()[2].text, /Another chat works in this folder too/);
  const beside = await starts(b.copy.root);
  assert.match(beside.hint, /You work in this folder too/);
  assert.equal(beside.chat.projectId ?? null, null);
}));

for (const provider of ["claude", "codex"]) test(`${provider}: a child of a parent in a copy goes to the server with its commits and open changes, in a folder of its own`, () => withProject(async (b) => {
  const { dir, copy } = await b.copied({ "a.txt": "1\n" });
  commit(dir, "a.txt", "2\n");
  write(dir, "open.txt", "open\n");
  const home = git(b.project, "rev-parse", "HEAD");
  await say(b, b.here.id, `Have it reviewed\n${use({ machine: "server" })}`);
  const said = await answers(b, 1);
  assert.equal(said.isError, false, said.text);
  await b.server.reached(1); // while its parent works on over there
  const [child] = children(b.here.id), own = store.chatWorktree(child.id), [order] = b.server.orders();
  assert.deepEqual([child.instance ?? null, real(order.cwd), read(own.dir, "a.txt"), read(own.dir, "open.txt")], [null, real(own.dir), "2\n", "open\n"]);
  assert.deepEqual([git(own.dir, "rev-parse", "HEAD"), git(own.dir, "status", "--porcelain")], [git(dir, "rev-parse", "HEAD"), "?? open.txt"]);
  assert.deepEqual([git(b.project, "rev-parse", "HEAD"), git(b.project, "status", "--porcelain"), store.getMachineCopy(copy.id).dirty], [home, "", true]);
  assert.ok(said.text.includes(own.branch) && !said.text.includes(own.dir), said.text);
  assert.ok(order.text.includes("you work on the server, in main") && order.text.includes("open changes of that chat"), order.text);
  const [shown] = childChatsView(b.now()).body.children;
  assert.deepEqual([shown.branch, shown.worktree, shown.machine], [own.branch, undefined, undefined], "no path of the server for an agent on a machine");
  store.setWakeMode(child.id, "each");
  assert.equal(reportFromChild(child, { state: "done", text: "Reviewed." }).status, 200);
  b.server.open(1);
  b.open(1);
  await b.reached(2);
  const told = b.orders()[1].text;
  assert.ok(told.includes("Reviewed.") && told.includes(own.branch) && !told.includes(own.dir) && !/merge it if|führe ihn zusammen/.test(told), told);
  b.open(2);
  await b.over();
}, { provider, both: true }));

test("a child gets the parent's code although nothing was done there and the project folder has gone on since", () => withProject(async (b) => {
  const { home } = await b.copied({ "a.txt": "1\n" });
  commit(b.project, "a.txt", "later\n");
  const { chat, branch, error } = (await start(b, { machine: "server", worktree: true })).body;
  assert.equal(error, undefined);
  await b.server.reached(1);
  const own = store.chatWorktree(chat.id);
  assert.deepEqual([git(own.dir, "rev-parse", "HEAD"), read(own.dir, "a.txt"), own.branch], [home, "1\n", branch]);
  b.server.open(1);
  await b.over();
  // Nothing of its own in it: the folder goes with the chat.
  assert.equal((await b.ask("DELETE", `/api/chats/${chat.id}`)).status, 200);
  await waitForTruthy(() => !fs.existsSync(own.dir), "its folder is gone");
}, { both: true }));

test("code that does not come whole is an error, and neither a child nor a folder is left", () => withProject(async (b) => {
  const { dir } = await b.copied({ "a.txt": "1\n" });
  // What git refuses to take: an entry `.git` in a tree.
  const blob = git(dir, "rev-parse", "HEAD:a.txt");
  const { execFileSync } = await import("node:child_process");
  const inner = execFileSync("git", ["-C", dir, "mktree"], { input: `100644 blob ${blob}\tconfig\n`, encoding: "utf8" }).trim();
  const tree = execFileSync("git", ["-C", dir, "mktree"], { input: `040000 tree ${inner}\t.git\n`, encoding: "utf8" }).trim();
  git(dir, "update-ref", "HEAD", git(dir, "commit-tree", tree, "-p", "HEAD", "-m", "bad"));
  const trees = git(b.project, "worktree", "list");
  const r = await start(b, { machine: "server" });
  assert.ok(/not in the project here/.test(r.body.error) && !r.body.chat, JSON.stringify(r.body));
  assert.deepEqual([children(b.here.id), git(b.project, "worktree", "list"), git(b.project, "branch", "--list", "cbase/*")], [[], trees, ""]);
}, { both: true }));

test("a child of a parent in a copy goes on to another machine with its commits and open changes, and its work comes to the server", () => withProject(async (b) => {
  const STUDIO = "mac00002";
  const grants = [{ grant: "g", kind: "workspace", ref: b.ws.id, name: "w", confirmed: true, approved: false }];
  const about = (id, name) => ({ id, name, platform: { os: "x", arch: "a", name: "System" }, version: "1", maxChats: 3, state: "ok", stopId: null, lastSeenAt: 1, createdAt: 1, grants });
  const studio = await startFakeMachine({ url: `ws://127.0.0.1:${b.wire.port}/api/machines/channel`, headers: { "x-cbase-machine": STUDIO }, limits: { retryFirstMs: 20 }, scripts: { claude: (home) => claudeThere(home), codex: codexThere } });
  try {
    await b.ask("PUT", "/api/machines/known", { machines: [about(MACHINE, "MacBook"), about(STUDIO, "Studio")] });
    await waitForTruthy(() => machineOnline(STUDIO), "the second machine is there");
    const { dir } = await b.copied({ "a.txt": "1\n" });
    commit(dir, "a.txt", "2\n");
    write(dir, "open.txt", "open\n");
    const r = (await start(b, { machine: "Studio", model: "codex::gpt-5.6-sol" })).body;
    assert.ok(r.machine === "Studio" && /open changes as they are now/.test(r.hint), JSON.stringify(r));
    const words = wordsOf(studio.home);
    await words.reached(1);
    const child = store.getChat(r.chat.id), copy = copyOf(child), there = studio.local(copy.root);
    assert.deepEqual([copy.machineId, copy.kind, real(words.orders()[0].cwd), read(there, "a.txt"), read(there, "open.txt")], [STUDIO, "copy", real(there), "2\n", "open\n"]);
    commit(there, "b.txt", "of the child\n");
    words.open(1);
    await b.over();
    const branch = await waitForTruthy(() => git(b.project, "branch", "--list", `machine/studio/${child.id.slice(0, 8)}/*`, "--format=%(refname:short)"), "its branch is here");
    assert.deepEqual([git(b.project, "show", `${branch}:b.txt`), git(b.project, "show", `${branch}:a.txt`), read(b.project, "a.txt"), fs.existsSync(path.join(dir, "b.txt"))], ["of the child", "2", "1\n", false]);
    assert.equal(b.server.orders().length, 0, "nothing of it ran on the server");
  } finally {
    const { removeMachine } = await import("./machine-harness.mjs");
    await removeMachine(STUDIO);
    await studio.close();
  }
}, { both: true }));

test("nothing is carried out of a folder of the person, and the error says what is possible; without a place the child shares that folder", () => withProject(async (b) => {
  const { dir, folder } = notes(b);
  assert.equal((await b.go({ folder })).status, 200);
  for (const machine of ["server", "Laptop"]) {
    const r = await start(b, { machine });
    assert.deepEqual([r.status, r.body.code, /without `machine`/.test(r.body.error), /`folder`/.test(r.body.error)], [409, "MACHINE_PLACE", true, true], r.body.error);
  }
  assert.match((await start(b, { machine: "macbook" })).body.error, /You work on "MacBook" yourself/);
  assert.deepEqual(children(b.here.id), []);
  const { chat } = (await start(b, {})).body;
  await b.reached(1);
  assert.deepEqual([store.getChat(chat.id).instance, real(b.orders()[0].cwd)], [b.now().instance, dir]);
  b.open(1);
  await b.over();
  // On the server already, "server" is where its parent works.
  assert.equal((await b.back()).status, 200);
  const { chat: here } = (await start(b, { machine: "Server" })).body;
  await b.server.reached(1);
  assert.deepEqual([store.getChat(here.id).instance ?? null, store.chatWorktree(here.id) ?? null, real(b.server.orders()[0].cwd)], [null, null, real(b.server.orders()[0].cwd)]);
  b.server.open(1);
  await b.over();
}, { both: true }));

test("a fork that begins elsewhere than its parent on a machine reads the history as text", () => withProject(async (b) => {
  await b.copied({ "a.txt": "1\n" });
  await say(b, b.here.id, "Remember the plan");
  await b.reached(1);
  b.open(1);
  await b.over();
  assert.equal((await start(b, { machine: "server", fork: true })).status, 200);
  await b.server.reached(1);
  const [order] = b.server.orders();
  assert.deepEqual([order.resume || "", order.text.includes("Remember the plan"), order.text.includes("Sort the notes")], ["", true, true], order.text);
  b.server.open(1);
  await b.over();
}, { both: true }));

for (const provider of ["claude", "codex"]) test(`${provider}: a child that waits for a free place there survives a restart of the server and begins in its folder`, () => withChatThere(provider, async (b) => {
  await b.known({ maxChats: 1 });
  const { dir, folder } = notes(b);
  await b.send(`Have them sorted\n${use({ folder, wake: "never" })}`);
  const asked = await waitForTruthy(() => b.query("SELECT text FROM messages WHERE role = 'approval'").map((r) => JSON.parse(r.text)).find((r) => r.requestId), "the card");
  await b.call("POST", `/api/chats/${b.chat.id}/permission-decision`, { requestId: asked.requestId, behavior: "allow" });
  assert.equal((await b.answered(TOOL)).isError, false);
  const waits = () => b.query("SELECT p.chat_id FROM pending_resumes p JOIN chats c ON c.id = p.chat_id WHERE c.parent_chat_id = ?", b.chat.id);
  await waitForTruthy(() => waits().length === 1, "its parent holds the only place");
  await b.crash();
  assert.equal(waits().length, 1);
  b.open(1);
  await b.reached(2);
  const order = b.orders()[1];
  assert.ok(real(order.cwd) === dir && order.text.includes("Sort the notes"), order.text);
  b.open(2);
  await b.over();
}));

/** The model of the parent starts `wishes`, that of a child notes where it is; both then say "done". */
const lead = (wishes) => {
  let begun = false;
  return (request) => {
    const child = JSON.stringify(request.messages.slice(1)).includes("<cbase-message");
    if (child) return Object.keys(resultsIn(request)).length ? null : { tools: [bash("pwd > here.txt")] };
    if (begun) return null;
    begun = true;
    return { tools: wishes.map((w) => [`mcp__cbase__${TOOL}`, { action: "start", task: "Sort the notes", wake: "never", ...w() }]) };
  };
};
test("OpenRouter: a chat in a folder there has children of its own provider and of Claude begin in another one, each after a word", () => {
  let at;
  return withEngineThere(lead([() => ({ folder: at.folder }), () => ({ folder: at.folder, model: "claude::claude-haiku-4-5-20251001" })]), async (b) => {
    at = notes(b);
    await b.send("Have them sorted");
    for (const n of [1, 2]) { await decide(b, b.chat.id, "allow"); await waitForTruthy(() => children(b.chat.id).length === n, `child ${n}`); }
    await b.reached(1);
    assert.equal(real(b.orders()[0].cwd), at.dir);
    b.open(1);
    await b.over();
    assert.equal(read(at.dir, "here.txt").trim(), at.dir);
    assert.deepEqual(children(b.chat.id).map((c) => copyOf(c).root), [at.folder, at.folder]);
  }, { inProcess: true });
});

test("OpenRouter: a chat in a copy sends a child to the server with its open changes", () => {
  const { engine } = modelOf(lead([() => ({ machine: "server" })]));
  return withProject(async (b) => {
    const { dir } = await b.copied({ "a.txt": "1\n" });
    write(dir, "open.txt", "open\n");
    await say(b, b.here.id, "Have it reviewed");
    const [child] = await waitForTruthy(() => { const c = children(b.here.id); return c.length && c; }, "its child");
    await b.over();
    const own = store.chatWorktree(child.id);
    assert.deepEqual([read(own.dir, "here.txt").trim(), read(own.dir, "open.txt"), fs.existsSync(path.join(dir, "here.txt"))], [real(own.dir), "open\n", false]);
  }, { provider: "openrouter", engine });
});
