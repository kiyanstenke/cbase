// When a copy is made, left and removed: behind the turn and the background work of its chat, and never with something in it that is nowhere else.
//
// SABOTAGE (each seen red; the names are those of the tests):
//   machines/copies.js        no wait for the turn → "a turn that runs here …"; the count of the turns not compared → "what a turn wrote …"; the work not
//                             ended → "work in the background …"; no fetch before the removal, the data of services passed over, the mirror kept → "a copy
//                             goes only …"; the rest not fetched at the next contact → "while a turn runs there …"; `extraFiles` not read → "the files …"
//   machines/place.js         open work not asked → "work in the background …"; the hint without `carried` → "a chat comes back …"
//   machines/copies.js        `sourceOf` with the project alone, `bringCode` too → "a chat with a worktree …"
//   machines/code-out.js      the branches of machines sent along → "a chat comes back …"
//   machines/code-program.js  `left` empty → "a copy goes only …"; `fold` only in lower case → "a chat stays …"
//   server.js                 `setMachineCopyIdleObserver` not called → "the files that were sent …"
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { stepOf } from "../electron/server/machines/copies.js";
import { CODE_LIMITS, ask } from "../electron/server/machines/code-way.js";
import { startMonitor } from "../electron/server/runs/monitors.js";
import { abortedRuns, running } from "../electron/server/runs/state.js";
import { releaseTurn, pinTurn } from "../electron/server/runs/instance.js";
import * as store from "../electron/server/store.js";
import { waitForTruthy } from "./agent-harness.mjs";
import { MACHINE } from "./machine-bench.mjs";
import { PROJECT, commit, git, newRepo, read, withProject, write } from "./machine-code-bench.mjs";

const remove = (b, id, body = {}) => b.ask("DELETE", `/api/machines/copies/${id}`, body);

test("a chat comes back with its work: fetched first, named to the agent, merged by nobody; a second copy sends only what is new", () => withProject(async (b) => {
  const { dir, copy } = await b.copied();
  const oid = commit(dir, "a.txt", "there\n");
  const r = await b.back();
  assert.deepEqual([r.status, r.body.state, r.body.fetched.branches.length], [200, "now", 1], JSON.stringify(r.body));
  assert.equal(b.now().instance ?? null, null);
  const branch = `machine/macbook/${b.here.id.slice(0, 8)}/main`;
  assert.equal(git(b.project, "rev-parse", branch), oid);
  const hint = store.openHints(b.here.id).at(-1).text;
  assert.ok(hint.includes(branch) && hint.includes(`${b.project} is as it was`), hint);
  assert.equal(read(b.project, "a.txt").startsWith("1\n"), true);

  await b.go();
  const second = await b.ready();
  assert.notEqual(second.copy.id, copy.id);
  assert.equal(git(second.dir, "for-each-ref", "refs/heads/machine"), "", "branches that came from a machine stay here");
  assert.equal(b.machine.frames().filter((f) => f.t === "start").length > 0, true);
}));

test("a turn that runs here ends first", () => withProject(async (b) => {
  running.add(b.here.id);
  const r = await b.go();
  assert.deepEqual([r.status, r.body.state], [200, "building"]);
  assert.equal((await b.ask("GET", "/api/projects/5a0b/machine-files")).status, 200); // as long as a first look at the project takes
  newRepo(b.project, { "a.txt": "1\n" }); // whoever looked before the turn was over found no repository
  assert.equal((await b.go()).body.copy.id, r.body.copy.id, "asked twice it is the same one");
  write(b.project, "a.txt", "written by the turn\n");
  running.delete(b.here.id);
  const { copy, dir } = await b.ready();
  assert.equal(copy.error, "");
  assert.equal(read(dir, "a.txt"), "written by the turn\n");
  abortedRuns.delete(b.here.id);
}));

test("what a turn wrote while the copy was on its way is in it", () => withProject(async (b) => {
  newRepo(b.project, { "a.txt": "1\n" });
  fs.writeFileSync(path.join(b.project, "large.bin"), crypto.randomBytes(24 * 1024 * 1024));
  const { id } = (await b.go()).body.copy;
  await waitForTruthy(() => stepOf(id)?.done > 0, "bytes are on their way");
  b.wire.cut();
  pinTurn(b.here.id, { projectId: PROJECT });
  write(b.project, "a.txt", "2\n");
  releaseTurn(b.here.id);
  b.wire.mend();
  const { copy, dir } = await b.ready();
  assert.equal(copy.error, "");
  assert.equal(read(dir, "a.txt"), "2\n");
}));

test("work in the background is named and holds the chat, or ends before the code is read", () => withProject(async (b) => {
  newRepo(b.project, { "a.txt": "1\n" });
  startMonitor(b.here.id, { command: "while :; do sleep 0.2; done", description: "the watch", persistent: true }, { cwd: b.root, outputLocation: path.join(b.root, "logs"), deliver() {} });
  const no = await b.go();
  assert.deepEqual([no.status, no.body.code, no.body.open], [409, "OPEN_WORK", [{ kind: "monitor", name: "the watch" }]], JSON.stringify(no.body));
  assert.equal((await b.go({ endWork: true })).status, 200);
  const { copy } = await b.ready();
  assert.equal(copy.error, "");
  assert.equal(b.now().instance, `machine-${copy.id}`);
}));

test("a chat stays when it cannot leave: no repository, a part of one, too much, two names that are one there, a second thought", () => withProject(async (b) => {
  const failed = async (code) => { const r = await b.go(); assert.equal(r.status, 200, JSON.stringify(r.body)); const { copy } = await b.ready(); assert.equal(copy.state, "error", copy.error); assert.match(copy.error, code); assert.equal(b.now().instance ?? null, null); assert.ok(b.hints().at(-1).includes(copy.error)); };
  write(b.project, "a.txt", "1\n");
  await failed(/Git-Repo|Git repo/);
  git(path.dirname(b.project), "init", "-q");
  await failed(/\/workspace/);
  fs.rmSync(path.join(path.dirname(b.project), ".git"), { recursive: true });

  newRepo(b.project, { "a.txt": "1\n" });
  const max = CODE_LIMITS.pack;
  CODE_LIMITS.pack = 50;
  try { await failed(/GB/); } finally { CODE_LIMITS.pack = max; }
  const free = CODE_LIMITS.free;
  CODE_LIMITS.free = 1e18;
  try { await failed(/Platte|disk/); } finally { CODE_LIMITS.free = free; }

  // `Docs/x` and `docs/y`: two folders here, one on a disk that does not tell them apart. An index of its own, for this disk may be one as well.
  const blob = git(b.project, "hash-object", "-w", "a.txt");
  for (const name of ["Docs/x", "docs/y", "stra\u00dfe", "STRASSE"]) git(b.project, "update-index", "--add", "--cacheinfo", `100644,${blob},${name}`);
  const commits = [git(b.project, "commit-tree", git(b.project, "write-tree"), "-m", "case")];
  assert.deepEqual((await ask({ inst: null, cwd: b.project }, { do: "clashes", repo: b.project, commits })).paths, ["Docs", "STRASSE", "docs", "stra\u00dfe"]);
  assert.deepEqual((await ask({ inst: null, cwd: b.project }, { do: "clashes", repo: b.project, commits: ["HEAD"] })).paths, []);
  git(b.project, "reset", "-q");

  running.add(b.here.id);
  const r = await b.go();
  assert.equal((await b.back()).body.state, "now");
  running.delete(b.here.id);
  await waitForTruthy(() => store.getMachineCopy(r.body.copy.id).state === "removed", "it is made no longer");
  assert.equal(b.now().instance ?? null, null);
  assert.equal(fs.existsSync(path.join(b.machine.home, "copies", "shop")) && fs.readdirSync(path.join(b.machine.home, "copies", "shop")).length > 0, false, "nothing half made is left");
}));

test("while a turn runs there the way back waits for it; with the machine away it is refused, or goes with the state fetched last", () => withProject(async (b) => {
  const { dir, copy } = await b.copied();
  const first = commit(dir, "a.txt", "first\n");
  await b.fetchNow();
  await b.call("POST", `/api/chats/${b.here.id}/message`, { text: "go" });
  await b.reached(1);
  assert.equal((await b.back()).body.state, "afterTurn");
  assert.equal((await b.go()).body.state, "now"); // thought better of it
  assert.equal(store.getMachineCopy(copy.id).about.leaving, undefined);
  assert.equal((await b.back()).body.state, "afterTurn");
  assert.equal(b.now().instance, `machine-${copy.id}`);
  const second = commit(dir, "a.txt", "second\n");
  const branch = `machine/macbook/${b.here.id.slice(0, 8)}/main`;
  b.open(1);
  await waitForTruthy(() => !b.now().instance, "the chat is back");
  assert.equal(git(b.project, "rev-parse", branch), second);
  assert.notEqual(first, second);

  store.updateChat(b.here.id, { instance: `machine-${copy.id}` });
  store.changeMachineCopy(copy.id, { dirty: true });
  const { machineOnline } = await import("../electron/server/machines/channel.js");
  const third = commit(dir, "a.txt", "third\n");
  b.wire.cut();
  await waitForTruthy(() => !machineOnline(MACHINE), "the machine is away");
  const no = await b.back();
  assert.deepEqual([no.status, no.body.code], [409, "MACHINE_OFFLINE"]);
  assert.equal((await b.back({ lastState: true })).body.state, "now");
  assert.equal(b.now().instance ?? null, null);
  assert.equal(git(b.project, "rev-parse", branch), second);
  b.wire.mend();
  await waitForTruthy(() => !store.getMachineCopy(copy.id).dirty, "the rest came with the next contact");
  assert.equal(git(b.project, "rev-parse", branch), third);
  assert.match(store.openHints(b.here.id).at(-1).text, /More work of this chat/);
}));

test("a copy goes only when nothing in it is lost, and into the trash", () => withProject(async (b) => {
  const { dir, copy } = await b.copied({ "a.txt": "1\n", ".gitignore": "*.log\n.env\nnode_modules/\n" });
  assert.deepEqual([(await remove(b, copy.id)).body.code], ["COPY_IN_USE"]);
  await b.back();
  const oid = commit(dir, "late.txt", "nobody fetched this\n");
  write(dir, "node_modules/x/i.js", "1\n");
  write(dir, "result.log", "kept nowhere else\n");
  write(dir, "key.pem", `-----BEGIN ${"PRIVATE"} KEY-----\n`);
  git(dir, "worktree", "add", "-q", path.join(b.machine.home, "copies", "beside"));
  write(path.join(b.machine.home, "copies", "beside"), "w.txt", "w\n");
  store.saveMachineService(copy.id, "db", { state: "ready", data: "volume" });
  const no = await remove(b, copy.id);
  assert.deepEqual([no.status, no.body.code], [409, "NOT_FETCHED"], JSON.stringify(no.body));
  assert.deepEqual(no.body.left.map((x) => [x.kind, path.basename(x.name)]).sort(), [["data", "db"], ["file", "key.pem"], ["file", "result.log"]]);
  assert.equal(git(b.project, "show", `machine-open/macbook/${b.here.id.slice(0, 8)}-beside:w.txt`), "w", "so was the open work beside it");
  assert.equal(git(b.project, "rev-parse", `machine/macbook/${b.here.id.slice(0, 8)}/main`), oid, "its commits were fetched on the way");
  assert.equal(fs.existsSync(dir), true);
  const yes = await remove(b, copy.id, { force: true });
  assert.equal(yes.status, 200, JSON.stringify(yes.body));
  assert.deepEqual([fs.existsSync(dir), store.getMachineCopy(copy.id).state], [false, "removed"]);
  assert.equal(read(path.join(b.machine.home, "trash", path.basename(dir)), "result.log"), "kept nowhere else\n");
  assert.equal(fs.readdirSync(path.join(b.machine.home, "copies", ".mirror")).filter((n) => n !== "bundles").length, 0, "the last copy of a project takes its mirror along");
  assert.equal(git(b.project, "for-each-ref", `refs/cbase/machine/${copy.id}/base`), "");
}));

test("the files that were sent do not hold it; changed ones do; with its last chat it goes by itself", () => withProject(async (b) => {
  newRepo(b.project, { "a.txt": "1\n", ".gitignore": ".env\nlocal.json\n" });
  write(b.project, ".env", "A=1\n");
  write(b.project, "local.json", "{}\n");
  write(b.project, "node_modules.txt", "x\n");
  const files = await b.ask("GET", `/api/projects/5a0b/machine-files`);
  assert.deepEqual([files.body.asked, files.body.files.map((f) => [f.path, f.secret, f.chosen])], [false, [[".env", true, true], ["local.json", false, false]]]);
  assert.equal((await b.ask("PUT", "/api/projects/5a0b/machine", { extraFiles: ["local.json"] })).status, 200);
  await b.go();
  const { copy, dir } = await b.ready();
  assert.deepEqual([fs.existsSync(path.join(dir, "local.json")), fs.existsSync(path.join(dir, ".env"))], [true, false], "what the person chose, no more");
  await b.back();
  write(dir, "local.json", "{\"changed\":1}\n");
  assert.deepEqual((await remove(b, copy.id)).body.left, [{ kind: "file", name: "local.json", size: 14 }]);
  write(dir, "local.json", "{}\n");
  const listed = (await b.ask("GET", `/api/machines/copies?machineId=${MACHINE}`)).body.copies.find((c) => c.id === copy.id);
  assert.deepEqual([listed.state, listed.chatId, listed.dirty, listed.size > 0, listed.notes.map((n) => n.path)], ["ready", b.here.id, false, true, [".env"]]);
  await b.call("DELETE", `/api/chats/${b.here.id}`);
  await waitForTruthy(() => store.getMachineCopy(copy.id).state === "removed", "it went by itself");
  assert.equal(fs.existsSync(dir), false);
}));

test("a chat with a worktree of its own takes that one along, and what is brought in goes there", () => withProject(async (b) => {
  const own = path.join(b.root, "own");
  for (const name of ["api", "web"]) {
    newRepo(path.join(b.project, name), { "a.txt": "1\n" });
    git(path.join(b.project, name), "worktree", "add", "-q", "-b", "child", path.join(own, name));
  }
  write(own, "web/a.txt", "in the worktree\n");
  store.setChatWorktree(b.here.id, { dir: own, branch: "child", repos: ["api", "web"].map((name) => ({ root: path.join(b.project, name), target: path.join(own, name) })) });
  await b.go();
  const { copy, dir } = await b.ready();
  assert.equal(copy.error, "");
  assert.deepEqual([read(dir, "web/a.txt"), git(path.join(dir, "api"), "branch", "--show-current")], ["in the worktree\n", "child"]);
  commit(path.join(dir, "api"), "a.txt", "2\n");
  await b.fetchNow();
  const r = await b.ask("POST", `/api/machines/copies/${copy.id}/bring`, { as: "commit", repo: "api" });
  assert.deepEqual(r.body.repos.map((x) => x.state), ["done"], JSON.stringify(r.body));
  assert.deepEqual([read(own, "api/a.txt"), read(b.project, "api/a.txt")], ["2\n", "1\n"]);
  store.deleteChatWorktree(b.here.id);
}));
