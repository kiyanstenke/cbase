// The folder of its own a chat works in since it came back from a machine: no commit made here is lost when the work there went another way, everybody hears of
// the branch that is really checked out in it, and what the chat starts works with that code too.
//
// SABOTAGE (each seen red; the names are those of the tests):
//   machines/code-program.js  `advance` moves the branch without asking for the ancestor → "a commit made here …"; without `made(now)` → "… no branch checked out …"
//   machines/home.js          `info.branch` told instead of branchNow, runs/own-worktree.js: branchNow answers with `info.branch` → "the branch that is told …"
//   machines/home.js          comeHome without the look at who else works in the folder → "a chat that comes back once more …"
//   chats/child-chats.js      without shareTree, without `bases` → "a child works …"; childWorktreeClosed without a look at the others → "the folder goes …"
//   workflows/graph-start.js  without shareTree, without `bases` → "a workflow in the background …"
//   runs/system-prompt.js     `info.branch` instead of branchNow → "the branch that is told …"; `info.shared` not read → "a child works …"
//   chats/child-reports.js    without the look at the folder of the chat above → "a child works …"
//   machines/place.js         `own` not handed to bind → "a commit made here …" (the line in the chat does not say where the work is)
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { childChatsView } from "../electron/server/chats/child-chats.js";
import { reportFromChild } from "../electron/server/chats/child-reports.js";
import { chatTreeView } from "../electron/server/chats/tree.js";
import { branchNow, ownTree } from "../electron/server/runs/own-worktree.js";
import { resolveCwd, worktreeSection } from "../electron/server/runs/system-prompt.js";
import * as store from "../electron/server/store.js";
import { waitForTruthy } from "./agent-harness.mjs";
import { commit, git, newRepo, read, withProject, write } from "./machine-code-bench.mjs";

const real = (p) => fs.realpathSync(p);
/** Away and back over the route of a person, with `work(dir)` between. */
async function trip(b, work) {
  assert.equal((await b.go()).status, 200);
  const { copy, dir } = await b.ready();
  assert.equal(copy.error, "");
  await work(dir);
  const r = await b.back();
  assert.deepEqual([r.status, r.body.state], [200, "now"], JSON.stringify(r.body));
  return { copy: store.getMachineCopy(copy.id), hint: store.openHints(b.here.id).at(-1).text, own: store.chatWorktree(b.here.id) };
}
const removed = async (b, copy) => { const r = await b.ask("DELETE", `/api/machines/copies/${copy.id}`, {}); assert.equal(r.status, 200, JSON.stringify(r.body)); };
const holds = (repo, oid) => git(repo, "for-each-ref", "--format=%(refname:short)", "--contains", oid, "refs/heads").split("\n").filter(Boolean);

test("a commit made here is not lost when the work there went on another branch, also not with its copy", () => withProject(async (b) => {
  newRepo(b.project, { "a.txt": "1\n" });
  const first = await trip(b, (dir) => commit(dir, "a.txt", "2\n"));
  const { dir: own, branch } = first.own;
  const mine = commit(own, "here.txt", "made here\n");
  let theirs;
  const second = await trip(b, (dir) => {
    git(dir, "checkout", "-q", "-b", "another", "HEAD~1");
    theirs = commit(dir, "b.txt", "made there\n");
  });
  assert.deepEqual([git(own, "rev-parse", "HEAD"), git(own, "branch", "--show-current"), git(own, "status", "--porcelain")], [theirs, `${branch}-2`, ""]);
  assert.equal(git(own, "rev-parse", branch), mine);
  assert.ok(second.hint.includes(`on the branch ${branch}-2,`) && second.hint.includes(`did not go on from ${branch},`), second.hint);
  assert.ok(b.hints().at(-1).includes(`${branch}-2`), b.hints().at(-1));
  await removed(b, first.copy);
  await removed(b, second.copy);
  assert.deepEqual(holds(b.project, mine), [branch]);

  // Rewritten there: the same. And a name that is taken is not taken over.
  git(own, "branch", `${branch}-3`, mine);
  const third = await trip(b, (dir) => git(dir, "commit", "-q", "--amend", "-m", "other words"));
  assert.deepEqual([git(own, "branch", "--show-current"), git(own, "rev-parse", `${branch}-2`), git(own, "rev-parse", `${branch}-3`)], [`${branch}-4`, theirs, mine], third.hint);
}));

test("a commit made here with no branch checked out gets one", () => withProject(async (b) => {
  newRepo(b.project, { "a.txt": "1\n" });
  const { own: { dir: own, branch } } = await trip(b, (dir) => commit(dir, "a.txt", "2\n"));
  git(own, "checkout", "-q", "--detach");
  const mine = commit(own, "here.txt", "made here\n");
  let theirs;
  const { copy, hint } = await trip(b, (dir) => { git(dir, "checkout", "-q", "-B", "another", "HEAD~1"); theirs = commit(dir, "b.txt", "made there\n"); });
  assert.deepEqual([git(own, "rev-parse", "HEAD"), git(own, "branch", "--show-current")], [theirs, `${branch}-3`], hint);
  await removed(b, copy);
  assert.deepEqual(holds(b.project, mine), [`${branch}-2`]);
  assert.ok(hint.includes(`${branch}-2`), hint);
}));

test("the branch that is told is the one that is checked out there, after a second way and after a change by its agent", () => withProject(async (b) => {
  newRepo(b.project, { "a.txt": "1\n" });
  const { own } = await trip(b, (dir) => commit(dir, "a.txt", "2\n"));
  git(own.dir, "checkout", "-q", "-b", "feature/of-the-agent");
  const { hint } = await trip(b, (dir) => commit(dir, "a.txt", "3\n"));
  assert.equal(git(own.dir, "branch", "--show-current"), "feature/of-the-agent");
  assert.ok(hint.includes("on the branch feature/of-the-agent,"), hint);
  assert.equal(branchNow(store.chatWorktree(b.here.id)), "feature/of-the-agent");
  const { copies } = await b.call("GET", "/api/machines/copies");
  assert.deepEqual(copies.filter((c) => c.kind === "copy").map((c) => c.home), ["feature/of-the-agent", "feature/of-the-agent"]);
  const child = await b.call("POST", "/api/chats", { workspaceId: b.ws.id, provider: "claude", model: b.now().model, permissionMode: "bypassPermissions" });
  store.updateChat(child.id, { projectId: b.now().projectId, parentChatId: b.here.id });
  store.setChatWorktree(child.id, store.chatWorktree(b.here.id));
  assert.equal(chatTreeView(b.here.id, 0).members[1].branch, "feature/of-the-agent");
  assert.ok(JSON.stringify(childChatsView(b.now())).includes("feature/of-the-agent"));
  assert.match(worktreeSection(b.now()), /This chat works in its own Git worktree: .*\(branch feature\/of-the-agent, with the work this chat brought back/);
  // What stands there instead of a branch is said, and what cannot be read is what it was created with.
  git(own.dir, "checkout", "-q", "--detach");
  assert.equal(branchNow(own), `no branch, at ${git(own.dir, "rev-parse", "HEAD").slice(0, 12)}`);
  assert.equal(branchNow({ ...own, repos: [{ relPath: "", target: path.join(b.root, "none") }] }), own.branch);
}));

const start = async (b, body) => { const r = await b.ask("POST", `/api/chats/${b.here.id}/child-chats`, { task: "Test the app", wake: "never", ...body }); assert.equal(r.status, 201, JSON.stringify(r.body)); return r.body; };

for (const provider of ["claude", "codex"]) test(`${provider}: a child works in the folder of the chat that came back, one with a folder of its own begins at its last commit`, () => withProject(async (b) => {
  newRepo(b.project, { "a.txt": "1\n" });
  const { own } = await trip(b, (dir) => commit(dir, "a.txt", "2\n"));
  write(own.dir, "open.txt", "open\n");
  const { chat: beside, hint: note } = await start(b, { wake: "each" });
  assert.ok(note.includes(own.dir) && note.includes(own.branch), note);
  await b.server.reached(1);
  const [order] = b.server.orders();
  assert.equal(real(order.cwd), real(own.dir));
  assert.deepEqual([read(own.dir, "a.txt"), store.chatWorktree(beside.id).shared], ["2\n", b.here.id]);
  assert.equal(resolveCwd(store.getChat(beside.id)), own.dir);
  assert.match(worktreeSection(store.getChat(beside.id)), /works in the Git worktree of the chat that started it.*with the work that chat brought back[\s\S]*You share this worktree with the chat that started you/);
  // Its parent is in the same folder: the report names none.
  const said = reportFromChild(store.getChat(beside.id), { state: "done", text: "Tested." });
  assert.equal(said.status, 200);
  b.server.open(1);
  await b.server.reached(2);
  const [, report] = /<cbase-message (from="Test the app"[\s\S]*?)<\/cbase-message>/.exec(b.server.orders()[1].text);
  assert.deepEqual([report.includes("Tested."), report.includes(own.branch)], [true, false], report);
  b.server.open(2);
  await b.over();

  const { chat: apart, hint: apartNote } = await start(b, { worktree: true });
  await b.server.reached(3);
  const its = store.chatWorktree(apart.id);
  assert.equal(real(b.server.orders()[2].cwd), real(its.dir));
  assert.deepEqual([its.dir === own.dir, read(its.dir, "a.txt"), git(its.dir, "rev-parse", "HEAD"), fs.existsSync(path.join(its.dir, "open.txt"))], [false, "2\n", git(own.dir, "rev-parse", "HEAD"), false]);
  assert.match(apartNote, /what is open there is not in it/);
  b.server.open(3);
  await b.over();
}, { provider, both: true }));

test("a chat that comes back once more does not go into its folder while a child works there: it gets one of its own, and the other goes with the child", () => withProject(async (b) => {
  newRepo(b.project, { "a.txt": "1\n" });
  const { own } = await trip(b, (dir) => write(dir, "open.txt", "there\n"));
  fs.rmSync(path.join(own.dir, "open.txt")); // nothing of it is left: it may go with whoever works there last
  const { chat: child } = await start(b, {});
  await b.server.reached(1);
  const before = [git(own.dir, "rev-parse", "HEAD"), git(own.dir, "status", "--porcelain")];
  const { own: second } = await trip(b, (dir) => { commit(dir, "a.txt", "3\n"); write(dir, "open.txt", "of the parent\n"); });
  assert.ok(store.getActiveRun(child.id), "the child still works");
  assert.deepEqual([git(own.dir, "rev-parse", "HEAD"), git(own.dir, "status", "--porcelain")], before, "its folder changed under it");
  assert.deepEqual([second.dir === own.dir, read(second.dir, "a.txt"), read(second.dir, "open.txt")], [false, "3\n", "of the parent\n"]);
  b.server.open(1);
  await waitForTruthy(() => !store.getActiveRun(child.id), "it is over");
  await b.call("DELETE", `/api/chats/${child.id}`);
  await waitForTruthy(() => !fs.existsSync(own.dir), "nobody works there any more");
  assert.equal(resolveCwd(b.now()), second.dir);
}, { both: true }));

test("the folder goes with the last chat that works in it", () => withProject(async (b) => {
  newRepo(b.project, { "a.txt": "1\n" });
  const { own } = await trip(b, (dir) => write(dir, "open.txt", "there\n"));
  fs.rmSync(path.join(own.dir, "open.txt")); // nothing of it is left: it may go
  const kids = [];
  for (const n of [1, 2]) { kids.push((await start(b, {})).chat.id); await b.server.reached(n); b.server.open(n); await b.over(); }
  await b.call("DELETE", `/api/chats/${kids[0]}`);
  assert.equal(ownTree(b.now())?.dir, own.dir);
  store.updateChat(kids[1], { parentChatId: null }); // it would go with its parent
  await b.call("DELETE", `/api/chats/${b.here.id}`);
  await waitForTruthy(() => store.chatWorktree(kids[1])?.shared === undefined, "it is the folder of the one that is left");
  assert.ok(fs.existsSync(own.dir));
  assert.equal(resolveCwd(store.getChat(kids[1])), own.dir);
  await b.call("DELETE", `/api/chats/${kids[1]}`);
  await waitForTruthy(() => !fs.existsSync(own.dir), "it is gone");
}, { both: true }));

for (const provider of ["claude", "codex"]) test(`${provider}: a workflow in the background works in that folder too, one with a folder of its own begins at its last commit`, () => withProject(async (b) => {
  newRepo(b.project, { "a.txt": "1\n" });
  const { own } = await trip(b, (dir) => commit(dir, "a.txt", "2\n"));
  const { workspaceId, projectId } = b.now();
  for (const [n, worktree] of [[0, false], [1, true]]) {
    const flow = store.createWorkflow({ id: `one-step-${n}`, workspaceId, projectId, name: `One step ${n}`, createdAt: 1, updatedAt: 1, graph: {
      nodes: [{ id: "s", type: "start", title: "Start" }, { id: "a", type: "instruction", title: "A", text: `ONLY-STEP-${n}` }, { id: "e", type: "end", title: "End" }],
      edges: [{ from: "s", to: "a" }, { from: "a", to: "e" }],
    } });
    store.updateWorkflow(flow.id, { run: { doneAll: false }, lock: { scope: "off" } });
    const args = { workflow: `one-step-${n}`, input: "Go", background: true, ...(worktree ? { worktree } : {}) };
    await b.call("POST", `/api/chats/${b.here.id}/message`, { text: `Please run /workflow:one-step-${n} in the background\nUSE-TOOLS ${JSON.stringify([{ server: "cbase", tool: "cbase_workflow_start", args }])}` });
    const at = (text) => waitForTruthy(() => b.server.orders().find((x) => x.text.includes(text) && !x.text.includes("USE-TOOLS")), `an order with ${text}`);
    const said = await waitForTruthy(() => b.server.mcp().filter((x) => x.tool === "cbase_workflow_start" && "text" in x)[n], "the answer");
    assert.equal(said.isError, false, said.text);
    const step = await at(`ONLY-STEP-${n}`);
    assert.equal(real(step.cwd) === real(own.dir), !worktree, step.cwd);
    assert.deepEqual([read(step.cwd, "a.txt"), git(step.cwd, "rev-parse", "HEAD")], ["2\n", git(own.dir, "rev-parse", "HEAD")]);
    // Its end begins a turn of the chat that started it: only behind that one nothing is left.
    await waitForTruthy(() => {
      for (const { n: at } of b.server.orders()) b.server.open(at);
      return b.server.orders().filter((x) => x.text.includes("completed</summary>")).length > n;
    }, "it is done, and its chat has heard of it");
    for (const { n: at } of b.server.orders()) b.server.open(at);
    await b.over();
  }
}, { provider, both: true }));
