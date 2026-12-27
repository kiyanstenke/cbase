// Deleting a workspace that has something on a connected machine (workspaces/erase.js, machines/of-workspace.js), on the real server with a real service.
//   (1) the question names it: what runs there and on which machine, the folders with the work the server does not have, what is allowed there; so do the
//       answer and the event. Nothing is deleted there: folder, work and bytes stay
//   (2) a turn there holds the deletion up, also in a converted project, whose idle state otherwise passes over it
//   (3) a machine that is away holds nothing up: what ran there ends at its next contact, and nobody waits for it here
//   (4) a move that is under way stops and writes nothing into the folder that goes; after a refusal it goes on by itself, and so does a fetch
//   (5) what came back from a machine without a branch exists only in the folder here: it is named before the files go, and counts for the mark
//   (6) a terminal there is ended, also one that does not listen
//   (7) what is carried and was cancelled has ended at once, also while the machine is away
//   (8) sign-ins that cannot be removed are said while the workspace, its folders there and its choice of an account still stand; the same request goes on
//
// SABOTAGE (each seen red):
//   workspaces/erase.js       `machines` left out of the question, `onMachines` of the answer or the event; `workThere` not asked → (1); `machines: true` of
//                             projectIdle left out → (2); `holdCopies` not called → (4) hangs; `copiesGoOn` not called → (4) hangs
//   machines/copies.js        `signal` not handed to codeBack; `copiesGoOn` without waiting for what still ends → (4) hangs
//   machines/of-workspace.js  `missed` not read; the terminals or `data` left out → (1)
//   runtime/work-ends.js      `away` not asked, `giveUp` not called → (3) hangs
//   runs/agents.js, runs/monitors.js, terminal.js   `away` left out → (3); `endHard` of an agent or a monitor left out → (3) hangs
//   workspaces/unsaved.js     `machineRefs` empty; `sent` and `base` counted → (5)
//   machines/terminal.js      `unreachable` or `giveUp` left out → (3) hangs; `kill` that says nothing → (6) hangs
//   workspaces/erase.js       dropLoginsOf after the rows → (8); `workspace_accounts` out of store/workspaces.js deleteWorkspace → (8)
//   machines/code-way.js      one of the two `giveUp` not called → (7) hangs
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { T } from "../electron/server/i18n.js";
import { machineOnline } from "../electron/server/machines/channel.js";
import { ask } from "../electron/server/machines/code-way.js";
import { copiesGoOn, fetchCode, holdCopies } from "../electron/server/machines/copies.js";
import { machineInstance } from "../electron/server/machines/instance.js";
import { agentsOf } from "../electron/server/runs/agents.js";
import { startMonitor } from "../electron/server/runs/monitors.js";
import { running } from "../electron/server/runs/state.js";
import { followWork, workGone, workOf } from "../electron/server/runtime/work-ends.js";
import * as store from "../electron/server/store.js";
import { DIRS } from "../electron/server/app-state.js";
import { siteDataDir } from "../electron/server/logins/forget.js";
import { waitForTruthy } from "./agent-harness.mjs";
import { MACHINE } from "./machine-bench.mjs";
import { PROJECT, commit, git, newRepo, read, withProject, write } from "./machine-code-bench.mjs";
import { openStream } from "./server-harness.mjs";

/** The bench of the copies, its workspace as one cbase created itself. */
const inWorkspace = (run, o) => withProject(async (b) => {
  const prev = { CBASE_MANAGED_PATHS: process.env.CBASE_MANAGED_PATHS, CBASE_WORKSPACES_DIR: process.env.CBASE_WORKSPACES_DIR };
  Object.assign(process.env, { CBASE_MANAGED_PATHS: "1", CBASE_WORKSPACES_DIR: b.root });
  const at = `/api/workspaces/${b.ws.id}`;
  try {
    await run({
      ...b,
      overview: async () => (await b.ask("GET", `${at}/deletion`)).body,
      files: async () => (await b.ask("GET", `${at}/deletion/files`)).body,
      erase: (body = {}) => b.ask("DELETE", at, { name: b.ws.name, ...body }),
      say: (text) => b.call("POST", `/api/chats/${b.here.id}/message`, { text }),
    });
  } finally { for (const [k, v] of Object.entries(prev)) if (v === undefined) delete process.env[k]; else process.env[k] = v; }
}, o);
const folders = (d) => d.machines.flatMap((m) => m.folders.map((f) => [m.name, f.kind, f.projectName, f.chats.join(), f.unfetched]));
const away = async (b) => { b.wire.cut(); await waitForTruthy(() => !machineOnline(MACHINE), "the machine is away"); };
const back = async (b) => { b.wire.mend(); await waitForTruthy(() => machineOnline(MACHINE), "it is there again"); };

for (const provider of ["claude", "codex"]) {
  test(`(1) (2) what a workspace has on a machine is named before and after, and stays there: ${provider}`, () => inWorkspace(async (b) => {
    const { copy, dir } = await b.copied();
    assert.deepEqual(folders(await b.overview()), [["MacBook", "folder", null, "On the machine", null], ["MacBook", "copy", "Shop", "New cart", false]]);
    await b.say("Build it");
    await b.reached(1);
    const busy = await b.overview();
    assert.deepEqual(busy.running.map((r) => [r.chatId, r.reason, r.text]), [[b.here.id, "running", T`${T("A run is active")} (on ${"MacBook"})`]]);
    assert.deepEqual([busy.machines[0].allowed, folders(busy)[1][4]], [true, true], "a turn writes there");
    const no = await b.erase();
    assert.deepEqual([no.status, no.body.open[0].text], [409, T`${T("A run is active")} (on ${"MacBook"})`]);
    write(dir, "new/a.txt", "x");
    git(path.join(dir, "new"), "init", "-q"); // no repository here can take it, and it has no commit to go into a file
    commit(dir, "a.txt", "there\n");
    b.open(1);
    await waitForTruthy(() => !running.has(b.here.id) && !store.getMachineCopy(copy.id).dirty, "the work is here");
    store.changeMachineCopy(copy.id, { about: { ...store.getMachineCopy(copy.id).about, missed: [{ kind: "refused", repo: "", path: "main", reason: "x" }] } });
    assert.equal(folders(await b.overview())[1][4], true, "the last fetch had to leave something there");
    const term = await b.ask("POST", `/api/chats/${b.here.id}/code/terminal`, { cols: 80, rows: 24 });
    assert.ok(term.status < 300, JSON.stringify(term.body));
    store.saveMachineService(copy.id, "data:db", { state: "there", data: "copied" }); // a database in the Docker there
    const before = await b.overview();
    assert.deepEqual(before.machines[0].folders.map((f) => f.data), [[], ["db"]]);
    assert.deepEqual((await b.ask("GET", "/api/machines/copies")).body.copies.map((c) => c.data).sort((x, y) => x.length - y.length), [[], ["db"]]);
    assert.deepEqual([before.stops.map((s) => [s.chatTitle, s.text]), before.terminals], [[["New cart", T`${T("A terminal is open")} (on ${"MacBook"})`]], 0]);

    const stream = await openStream(`${b.base}/api/events`);
    try {
      const r = await b.erase({ files: true, seen: (await b.files()).seen });
      assert.deepEqual([r.status, r.body.filesDeleted, r.body.leftBehind], [200, true, undefined], JSON.stringify(r.body));
      const stays = [{ machine: "MacBook", root: b.copy.root, projectName: null, unfetched: null, data: [] }, { machine: "MacBook", root: copy.root, projectName: "Shop", unfetched: true, data: ["db"] }];
      assert.deepEqual(r.body.onMachines, stays);
      const told = await waitForTruthy(() => stream.events.find((e) => e.type === "workspace_deleted"), "the event");
      assert.deepEqual(told.onMachines, stays);
    } finally { stream.close(); }
    assert.deepEqual([fs.existsSync(b.ws.path), read(dir, "a.txt"), fs.existsSync(path.join(dir, "new", "a.txt")), fs.existsSync(b.folder)], [false, "there\n", true, true]);
    assert.deepEqual(store.listMachineCopies(), []);
    await b.machine.forgotten();
  }, { provider }));
}

test("(2) a converted project: its question names the turn on the machine that its deletion waits for", () => inWorkspace(async (b) => {
  await b.copied();
  const { withOps } = await import("./projectbox-scenario.mjs"), { fakeDocker } = await import("./fake-docker.mjs");
  store.createProjectInstance({ projectId: PROJECT, state: "ready", convertedAt: Date.now() });
  const fd = await fakeDocker({});
  running.add(b.here.id);
  try {
    await withOps(fd, async () => {
      const d = await b.overview();
      assert.deepEqual(d.running.map((r) => [r.chatId, r.reason]), [[b.here.id, "running"]]);
      assert.equal((await b.erase()).status, 409);
    });
  } finally { running.delete(b.here.id); store.deleteProjectInstance(PROJECT, "main"); fd.cleanUp(); }
}));

test("(3) with the machine away nobody waits for it, and what ran there ends at its next contact", () => inWorkspace(async (b) => {
  const { copy } = await b.copied();
  await b.say("Delegate");
  await b.reached(1);
  await agentsOf(b.here.id).start({ prompt: "Look", description: "Look" }, { parentToolUseId: "call-1" });
  await b.reached(2);
  b.open(1);
  await waitForTruthy(() => !running.has(b.here.id), "the turn is over, its agent goes on");
  assert.ok((await b.ask("POST", `/api/chats/${b.here.id}/code/terminal`, { cols: 80, rows: 24 })).status < 300);
  startMonitor(b.here.id, { command: `exec '${process.execPath}' -e 'setInterval(() => {}, 1e6)'`, description: "Watch", report: "end", persistent: true }, { instance: machineInstance(copy.id), cwd: copy.root, outputLocation: path.join(b.root, "out") });
  await away(b);
  const d = await b.overview();
  assert.deepEqual([d.running, d.stops.map((s) => s.text), d.machines[0].connected], [[], [T("A background agent is running"), T("A monitor is running"), T("A terminal is open")].map((s) => T`${s} (on ${"MacBook"}, not connected: it ends there at the next contact)`), false]);
  const work = workOf([`chat:${b.here.id}`]);
  assert.deepEqual(work.map((w) => w.away()), [true, true, true]);
  const r = await b.erase();
  assert.equal(r.status, 200, JSON.stringify(r.body));
  await workGone(work, { graceMs: 2 ** 31 - 1 }); // ended here, not given up: it would wait for ever
  await back(b);
  await b.machine.forgotten();
}));

test("(3) whoever cannot be reached is not waited for, everybody else is", async () => {
  const order = [];
  let gone;
  followWork("k", new Promise((r) => { gone = r; }), { kill: () => { order.push("ended"); gone(); }, away: () => true });
  await workGone(workOf(["k"]), { graceMs: 2 ** 31 - 1 });
  assert.deepEqual(order, ["ended"]);
});

/** How often the program of the repositories was started there: it alone works in the folder of all copies. */
const carries = (b) => b.machine.frames().filter((f) => f.t === "start" && f.purpose === "file" && path.basename(f.cwd) === "copies").length;
/** A move that stands in the middle, because nothing arrives at the machine, and a deletion that has told it to end. */
async function standing(b, body) {
  newRepo(b.project, { "a.txt": "1\n" });
  const { seen } = await b.files();
  b.wire.hold();
  assert.equal((await b.go()).body.state, "building");
  assert.deepEqual((await b.overview()).stops.map((s) => [s.chatTitle, s.text]), [["New cart", T`Its move to ${"MacBook"} is under way`]]);
  await waitForTruthy(() => workOf([`ws:${b.ws.id}`]).length, "it is on its way");
  write(b.project, "b.txt", "new\n");
  const going = b.erase({ ...body, ...(body.files ? { seen } : {}) });
  await waitForTruthy(async () => (await b.erase()).body.code === "BEING_DELETED", "the deletion stands"); // and has told everything to end: up to there it waits for nothing
  b.wire.flow();
  return going;
}
test("(4) a move that is under way stops with the deletion, and goes on by itself when that was refused", () => inWorkspace(async (b) => {
  const no = await standing(b, { files: true });
  assert.deepEqual([no.status, no.body.code], [409, "FILES_CHANGED"]);
  const { dir, copy } = await b.ready();
  assert.deepEqual([copy.state, copy.error, read(dir, "b.txt")], ["ready", "", "new\n"], "made once more, with what is here now");
  assert.deepEqual(b.hints().filter((t) => t.startsWith(T`The chat stays here. Its copy on ${"MacBook"} could not be made: ${""}`)), [], "nobody is told of a failure");
}));
test("(4) one that has not ended yet when its workspace stays is made once more all the same", () => inWorkspace(async (b) => {
  newRepo(b.project, { "a.txt": "1\n" });
  b.wire.hold();
  assert.equal((await b.go()).body.state, "building");
  await waitForTruthy(() => workOf([`ws:${b.ws.id}`]).length, "it is on its way");
  holdCopies(b.ws.id);
  const goesOn = copiesGoOn(b.ws.id); // its end cannot arrive before the bytes flow again
  b.wire.flow();
  await goesOn;
  assert.equal((await b.ready()).copy.state, "ready");
}));
test("(4) a fetch that is under way stops with the deletion", () => inWorkspace(async (b) => {
  const { copy } = await b.copied();
  b.wire.hold();
  const refused = assert.rejects(fetchCode(copy.id), { code: "WORKSPACE_HELD" });
  await waitForTruthy(() => workOf([`ws:${b.ws.id}`]).length, "it is on its way");
  holdCopies(b.ws.id);
  b.wire.flow();
  await refused;
  await assert.rejects(fetchCode(copy.id), { code: "WORKSPACE_HELD" }, "and none begins");
  await copiesGoOn(b.ws.id);
}));
test("(4) the half of a copy that lies there when its workspace goes is named", () => inWorkspace(async (b) => {
  const r = await standing(b, {});
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const half = r.body.onMachines.find((m) => m.projectName === "Shop");
  assert.match(half.root, /shop\/new-cart-[a-z0-9]{6}$/);
  assert.equal(half.unfetched, false);
  await b.machine.forgotten();
}));
test("(4) nothing is fetched into a folder that goes; after a refusal what an agent had written there comes", () => inWorkspace(async (b) => {
  const { copy, dir } = await b.copied();
  await b.say("Delegate");
  await b.reached(1);
  await agentsOf(b.here.id).start({ prompt: "Look", description: "Look" }, { parentToolUseId: "call-1" });
  await b.reached(2);
  b.open(1);
  await waitForTruthy(() => !running.has(b.here.id) && store.getMachineCopy(copy.id).fetchedAt, "fetched behind the turn");
  const { seen } = await b.files();
  const late = commit(dir, "a.txt", "by the agent\n");
  write(b.project, "b.txt", "new\n");
  const branch = `machine/macbook/${b.here.id.slice(0, 8)}/main`;
  const no = await b.erase({ files: true, seen });
  assert.deepEqual([no.status, no.body.code, no.body.unsaved.projects[0].repos[0].commits], [409, "FILES_CHANGED", 1], "nothing came meanwhile");
  await waitForTruthy(() => !store.getMachineCopy(copy.id).dirty, "it is fetched now");
  assert.equal(git(b.project, "rev-parse", branch), late);

  await b.say("Delegate");
  await b.reached(3);
  await agentsOf(b.here.id).start({ prompt: "Look", description: "Look" }, { parentToolUseId: "call-2" });
  await b.reached(4);
  const { fetchedAt } = store.getMachineCopy(copy.id);
  b.open(3);
  await waitForTruthy(() => !running.has(b.here.id) && store.getMachineCopy(copy.id).fetchedAt !== fetchedAt, "fetched behind the turn");
  const before = carries(b);
  assert.equal((await b.erase({ files: true, seen: (await b.files()).seen })).status, 200);
  await b.machine.forgotten();
  assert.deepEqual([carries(b), fs.existsSync(b.ws.path)], [before, false]);
}));

test("(5) stashes and states that came back without a branch are named before the files go", () => inWorkspace(async (b) => {
  newRepo(b.project, { "a.txt": "1\n" });
  write(b.project, "a.txt", "2\n"); // goes along, as a commit of cbase's own that no branch names
  assert.equal((await b.go()).body.state, "building");
  const { copy, dir } = await b.ready();
  const before = await b.files();
  const repo = (w) => { const { commits, stashes } = w.projects[0].repos[0]; return [commits, stashes]; };
  assert.deepEqual(repo(before), [1, 0], "the marks of the copy are no work");
  await b.say("Build it");
  await b.reached(1);
  write(dir, "a.txt", "laid aside\n");
  git(dir, "stash", "push", "-q");
  git(dir, "checkout", "-q", "--detach");
  commit(dir, "a.txt", "no branch\n");
  b.open(1);
  await waitForTruthy(() => !running.has(b.here.id) && !store.getMachineCopy(copy.id).dirty, "the work is here");
  assert.equal(git(b.project, "for-each-ref", "refs/heads/machine"), "", "no branch names it");
  const after = await b.files();
  assert.deepEqual(repo(after), [2, 1]);
  assert.notEqual(after.seen, before.seen);
  const r = await b.erase({ files: true, seen: before.seen });
  assert.deepEqual([r.status, r.body.code], [409, "FILES_CHANGED"]);
}));

test("(6) a terminal there that does not listen is ended", () => inWorkspace(async (b) => {
  await b.copied();
  const term = (await b.ask("POST", `/api/chats/${b.here.id}/code/terminal`, { cols: 80, rows: 24 })).body;
  const stands = path.join(b.machine.home, "stands");
  await b.ask("POST", `/api/terminal/${term.id}/input`, { data: `trap '' HUP TERM; : > '${stands}'\n` });
  await waitForTruthy(() => fs.existsSync(stands), "the shell");
  const work = workOf([`chat:${b.here.id}`]);
  assert.equal(work.length, 1);
  assert.equal((await b.erase()).status, 200);
  await workGone(work, { graceMs: 2 ** 31 - 1 });
  await b.machine.forgotten();
}));

test("(7) what is carried is cancelled at once, also while the machine is away", () => inWorkspace(async (b) => {
  const { copy } = await b.copied();
  const begun = () => { // it stands there: its start does not arrive
    const cancel = new AbortController();
    return { cancel, answer: assert.rejects(ask({ inst: machineInstance(copy.id), cwd: copy.root, signal: cancel.signal }, { do: "look" }), { code: "CANCELLED" }) };
  };
  b.wire.hold();
  const [before, after] = [begun(), begun()];
  before.cancel.abort();
  await away(b);
  after.cancel.abort();
  await Promise.all([before.answer, after.answer]);
}));

test("(8) sign-ins that cannot be removed are said while everything of the workspace still stands", { skip: process.getuid?.() === 0 && "root removes everything" }, () => inWorkspace(async (b) => {
  const { copy, dir } = await b.copied();
  const work = store.addProviderAccount({ id: "openrouter-0123abcd", name: "Work", apiKey: "placeholder" }).id;
  assert.equal(store.setWorkspaceAccount(b.ws.id, "openrouter", work), "changed");
  const held = path.join(siteDataDir(copy.projectId), "Default");
  assert.ok(held.startsWith(DIRS.data));
  write(held, "Cookies", "placeholder");
  fs.chmodSync(held, 0o500);
  try {
    const no = await b.erase();
    assert.deepEqual([no.status, no.body.code, no.body.leftBehind.some((l) => l.includes(siteDataDir(copy.projectId)))], [500, "FILES_LEFT", true], JSON.stringify(no.body));
    assert.deepEqual(folders(await b.overview()).map((f) => f[1]), ["folder", "copy"], "its folders there are still named");
    assert.deepEqual([store.workspaceAccount(b.ws.id, "openrouter"), store.getMachineCopy(copy.id).state], [work, "ready"]);
  } finally { fs.chmodSync(held, 0o700); }
  const r = await b.erase();
  assert.deepEqual([r.status, r.body.leftBehind, r.body.onMachines.length], [200, undefined, 2], JSON.stringify(r.body));
  assert.deepEqual([fs.existsSync(siteDataDir(copy.projectId)), store.workspaceAccount(b.ws.id, "openrouter"), store.listMachineCopies().length, fs.existsSync(dir)], [false, "", 0, true]);
}));
