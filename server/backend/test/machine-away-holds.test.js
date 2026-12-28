// What holds a chat back that would go on on the server or go back to its machine (machines/away.js, code-again.js): what is said, that it is said once, and that it
// goes on as soon as nothing is in the way any more.
//
// SABOTAGE (each seen red; the names are those of the tests):
//   machines/away.js          MOST not asked → "a line that comes and goes …"; SIGN_IN not asked → "nobody signed in …"; no new try after AGAIN_MS → the same and "a merge
//                             nobody finished here …"; `allowed` not asked in mayLeave → "a permission taken away …"; heldThere empty → "an open workflow …"
//                             `unfit` without a new copy → "a merge nobody finished there …"; only the first chat bound → "two chats in one copy …"
//   machines/code-again.js    `shared` empty → "several repositories …"
//   machines/code-program.js  `standing` not asked in advance → "a file outside Git in the way there …"
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { AGAIN_MS, MOST, SIGN_IN } from "../electron/server/machines/away.js";
import { openRequests, requestPermission } from "../electron/server/runs/permissions.js";
import * as store from "../electron/server/store.js";
import { waitForTruthy } from "./agent-harness.mjs";
import { AWAY_MS, BACK_MS, withAway } from "./machine-away-bench.mjs";
import { MACHINE } from "./machine-bench.mjs";
import { commit, git, newRepo, read, write } from "./machine-code-bench.mjs";

const said = (b, word, id) => b.lines(id).filter((t) => word.test(t)).length;
const known = (b, more = {}, grants = [{ grant: "g", kind: "workspace", ref: b.ws.id, name: "w", confirmed: true, approved: false }]) => b.ask("PUT", "/api/machines/known", { machines: [{ id: MACHINE, name: "MacBook", platform: { os: "darwin", arch: "arm64", name: "macOS" }, version: "1", maxChats: 3, state: "ok", stopId: null, lastSeenAt: 1, createdAt: 1, grants, ...more }] });
const stillHere = async (b) => { await b.quiet(); assert.equal(b.now().instance ?? null, null); };
const stillThere = async (b) => { await b.quiet(); assert.deepEqual([b.now().instance, b.server.orders().length], [`machine-${b.copyId}`, 0]); };

test("an open workflow is bound to the folder there: the chat waits, and moves when the workflow is over", () => withAway(async (b) => {
  await b.say("Work");
  await b.reached(1);
  store.startWorkflowRun({ id: "run-1", chatId: b.here.id, workflowId: "flow", workflowName: "Flow", workspaceId: b.ws.id, projectId: "5a0b" });
  await b.goes();
  b.clock.pass(AWAY_MS);
  await waitForTruthy(() => said(b, /weil ein Workflow offen ist/) === 1, "it is said");
  await stillThere(b);
  store.updateWorkflowRunById("run-1", { status: "done" });
  b.clock.pass(AGAIN_MS);
  await b.onServer();
  await b.server.reached(1);
  await b.finish();
}));

test("a card that stood open there is closed as refused when the chat leaves: nobody can answer it any more", () => withAway(async (b) => {
  await b.say("Work");
  await b.reached(1);
  const decided = requestPermission(b.here.id, { toolName: "Bash", input: { command: "ls" } });
  assert.equal(openRequests(b.here.id).length, 1);
  await b.goes();
  b.clock.pass(AWAY_MS);
  await b.onServer();
  assert.notEqual((await decided).behavior, "allow");
  assert.deepEqual(openRequests(b.here.id), []);
  await b.server.reached(1);
  await b.finish();
}));

test("a line that comes and goes: after a few moves the chat stays on the server and says so once", () => withAway(async (b) => {
  for (let n = 1; n <= MOST; n++) {
    await b.goes();
    await b.say(`Message ${n}`);
    b.clock.pass(AWAY_MS);
    await b.onServer();
    await b.server.reached(n);
    b.server.open(n);
    await b.over();
    await b.comes();
    b.clock.pass(BACK_MS);
    if (n < MOST) await b.back();
  }
  await waitForTruthy(() => said(b, /kam und ging mehrmals/) === 1, "it is said");
  await stillHere(b);
  b.clock.pass(AGAIN_MS * 2);
  await stillHere(b);
  assert.equal(said(b, /kam und ging mehrmals/), 1);
  assert.equal((await b.go()).body.copy?.id !== undefined, true, "a person can always send it there");
}));

test("nobody signed in here: the turn waits for its machine, that is said once, and with a sign-in the chat goes on here", () => withAway(async (b) => {
  SIGN_IN.of = async () => false;
  await b.say("Work");
  await b.reached(1);
  await b.goes();
  b.clock.pass(AWAY_MS);
  await waitForTruthy(() => said(b, /niemand bei seinem Anbieter/) === 1, "it is said");
  b.clock.pass(AGAIN_MS);
  await stillThere(b);
  assert.equal(said(b, /niemand bei seinem Anbieter/), 1);
  SIGN_IN.of = async () => true;
  b.clock.pass(AGAIN_MS);
  await b.onServer();
  await b.server.reached(1);
  await b.finish();
}));

test("a permission taken away is the word of a person, on both ways: nothing moves until it is there again", () => withAway(async (b) => {
  await b.say("Work");
  await b.reached(1);
  await b.goes();
  await known(b, {}, []);
  b.clock.pass(AWAY_MS * 2);
  await stillThere(b);
  await known(b);
  b.clock.pass(AWAY_MS);
  await b.onServer();
  await b.server.reached(1);
  await b.finish();
  await known(b, {}, []);
  await b.comes();
  b.clock.pass(BACK_MS);
  await waitForTruthy(() => said(b, /bleibt aber auf dem Server/) === 1, "it is said");
  await stillHere(b);
  await known(b);
  b.clock.pass(AGAIN_MS);
  await b.back();
}));

test("the agents of a machine stopped by a person: that is not away", () => withAway(async (b) => {
  await b.say("Work");
  await b.reached(1);
  await b.goes();
  await known(b, { state: "stopped", stopId: "s1" });
  b.clock.pass(AWAY_MS * 3);
  await b.quiet();
  assert.deepEqual([b.now().instance, b.copy().about.away], [`machine-${b.copyId}`, undefined]);
}));

for (const [what, spoil, whole] of [
  ["a merge nobody finished there", (dir) => { git(dir, "checkout", "-qb", "side"); commit(dir, "a.txt", "side\n"); git(dir, "checkout", "-q", "main"); commit(dir, "a.txt", "main\n"); try { git(dir, "merge", "side"); } catch { /* the conflict is what is wanted */ } },
    (dir) => assert.ok(fs.existsSync(`${dir}/.git/MERGE_HEAD`))],
  ["a file outside Git in the way there", (dir) => write(dir, "installed/here.txt", "mine\n"), (dir) => assert.equal(read(dir, "installed/here.txt"), "mine\n")],
]) test(`${what}: the old copy stays as it is, and the chat goes on in a new one beside it with what was done here`, () => withAway(async (b) => {
  const home = await b.cutOff();
  spoil(b.dir);
  const head = git(b.dir, "rev-parse", "HEAD");
  write(home, "installed/here.txt", "from here\n");
  git(home, "add", "-f", "installed/here.txt");
  git(home, "commit", "-qm", "here");
  const ours = git(home, "rev-parse", "HEAD");
  await b.finish();
  await b.comes();
  b.clock.pass(BACK_MS);
  const id = await waitForTruthy(() => b.now().instance, "the chat is there again");
  assert.notEqual(id, `machine-${b.copyId}`);
  const fresh = store.getMachineCopy(id.slice("machine-".length));
  assert.equal(git(b.dirOf(fresh), "rev-parse", "HEAD"), ours);
  assert.equal(git(b.dir, "rev-parse", "HEAD"), head);
  whole(b.dir);
  assert.equal(fresh.about.whenAway, "server", "the choice goes along");
  assert.ok(said(b, /entsteht eine neue/) >= 1, b.lines().join("\n"));
}));

test("a merge nobody finished here: the chat stays, that is said once, and it goes back when the merge is done", () => withAway(async (b) => {
  const home = await b.cutOff();
  git(home, "checkout", "-qb", "side");
  commit(home, "a.txt", "side\n");
  git(home, "checkout", "-q", "-");
  commit(home, "a.txt", "own\n");
  assert.throws(() => git(home, "merge", "side"));
  await b.finish();
  await b.comes();
  b.clock.pass(BACK_MS);
  await waitForTruthy(() => said(b, /bleibt aber auf dem Server/) === 1, "it is said");
  await stillHere(b);
  git(home, "checkout", "--ours", "a.txt");
  git(home, "add", "a.txt");
  git(home, "commit", "-qm", "merged");
  b.clock.pass(AGAIN_MS);
  await b.back();
  assert.equal(git(b.dir, "rev-parse", "HEAD"), git(home, "rev-parse", "HEAD"));
  assert.equal(said(b, /bleibt aber auf dem Server/), 1);
}));

test("several repositories: only the one something was done in moves, and the branches of others stay out of it", () => withAway(async (b) => {
  const home = await b.cutOff(`${b.dir}/api`);
  assert.deepEqual([read(home, "api/b.txt"), read(home, "web/a.txt")], ["fetched\n", "web\n"]);
  const web = commit(`${home}/web`, "a.txt", "2\n");
  git(`${b.project}/web`, "branch", "someone-elses");
  const api = git(`${b.dir}/api`, "rev-parse", "HEAD");
  await b.finish();
  await b.comes();
  b.clock.pass(BACK_MS);
  await b.back();
  assert.deepEqual([git(`${b.dir}/web`, "rev-parse", "HEAD"), git(`${b.dir}/api`, "rev-parse", "HEAD"), git(`${b.dir}/web`, "branch", "--show-current")], [web, api, "main"]);
  assert.equal(git(`${b.dir}/web`, "branch", "--list", "someone-elses"), "");
}, { files: null, before: (b) => { for (const n of ["api", "web"]) newRepo(`${b.project}/${n}`, { "a.txt": `${n}\n` }); } }));

test("a submodule has no folder of its own here: the agent hears it, and what was done in it there stays as it is", () => withAway(async (b) => {
  const inner = commit(`${b.dir}/lib`, "x.txt", "2\n");
  const home = await b.cutOff();
  assert.match(b.server.orders()[0].text, /Not brought here: lib/);
  const oid = commit(home, "here.txt", "1\n");
  await b.finish();
  await b.comes();
  b.clock.pass(BACK_MS);
  await b.back();
  assert.deepEqual([git(b.dir, "rev-parse", "HEAD"), git(`${b.dir}/lib`, "rev-parse", "HEAD"), read(b.dir, "lib/x.txt")], [oid, inner, "2\n"]);
}, { files: null, before: (b) => {
  newRepo(`${b.root}/lib`, { "x.txt": "1\n" });
  newRepo(b.project, { "a.txt": "1\n" });
  git(b.project, "-c", "protocol.file.allow=always", "submodule", "add", "-q", `${b.root}/lib`, "lib");
  git(b.project, "commit", "-qm", "with lib");
} }));

test("two chats in one copy leave together into one folder and go back together, also the one that has nothing to do", () => withAway(async (b) => {
  const other = await b.call("POST", "/api/chats", { workspaceId: b.ws.id, projectId: "5a0b", provider: "codex", permissionMode: "bypassPermissions" });
  store.updateChat(other.id, { title: "Beside it", instance: `machine-${b.copyId}` });
  const at = (id) => store.getChat(id).instance ?? null;
  const home = await b.cutOff();
  await waitForTruthy(() => at(other.id) === null, "the other one is here too");
  assert.equal(store.chatWorktree(other.id)?.dir, home);
  await b.say("And you", other.id);
  await b.server.reached(2);
  assert.equal(fs.realpathSync(b.server.orders().at(-1).cwd), fs.realpathSync(home));
  assert.ok(b.server.orders().at(-1).text.includes("is not connected"), "it is told as well");
  const oid = commit(home, "both.txt", "1\n");
  await b.comes();
  b.clock.pass(BACK_MS);
  b.server.open(1);
  await waitForTruthy(() => !store.getActiveRun(b.here.id), "the first turn is over");
  assert.deepEqual([at(b.here.id), at(other.id)], [null, null], "one of them still works here");
  b.server.open(2);
  await b.back();
  assert.equal(at(other.id), `machine-${b.copyId}`);
  assert.equal(git(b.dir, "rev-parse", "HEAD"), oid);
}));

test("the machine goes again in the middle of the way back: the chat is here, whole, and the next time it arrives", () => withAway(async (b) => {
  const home = await b.cutOff();
  const oid = commit(home, "big.txt", "x".repeat(200_000));
  await b.finish();
  await b.comes();
  const broke = b.wire.passed(3_000, () => b.wire.cut());
  b.clock.pass(BACK_MS);
  await broke;
  await b.goes();
  await stillHere(b);
  assert.equal(git(home, "rev-parse", "HEAD"), oid);
  await b.comes();
  b.clock.pass(BACK_MS);
  await b.back();
  assert.equal(git(b.dir, "rev-parse", "HEAD"), oid);
}));
