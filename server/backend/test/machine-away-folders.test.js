// The folder there and the one here, when a chat goes on on the server and back: a copy that cannot take the state of here, a merge nobody finished, several repositories, submodules
// (machines/code-again.js).
//
// SABOTAGE (each seen red; the names are those of the tests):
//   machines/away.js          `unfit` without a new copy → "a merge nobody finished there …"; no new try after AGAIN_MS → "a merge nobody finished here …"
//   machines/copies.js        makeIt() without the look at `about.folder` → "the folder here is gone …"
//   machines/code-again.js    `shared` empty → "several repositories …"
//   machines/code-program.js  `standing` not asked in advance → "a file outside Git in the way there …"
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { AGAIN_MS } from "../electron/server/machines/away.js";
import { stepOf } from "../electron/server/machines/copies.js";
import * as store from "../electron/server/store.js";
import { waitForTruthy } from "./agent-harness.mjs";
import { BACK_MS, said, stillHere, withAway } from "./machine-away-bench.mjs";
import { commit, git, newRepo, read, write } from "./machine-code-bench.mjs";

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

test("the folder here is gone before the new copy is made: none is made of anything else, and the chat stays", () => withAway(async (b) => {
  const home = await b.cutOff();
  commit(home, "here.txt", "1\n");
  git(b.dir, "checkout", "-qb", "side");
  commit(b.dir, "a.txt", "side\n");
  git(b.dir, "checkout", "-q", "main");
  commit(b.dir, "a.txt", "main\n");
  assert.throws(() => git(b.dir, "merge", "side"));
  await b.finish();
  write(b.project, "a.txt", "open work of the person\n");
  await b.comes();
  b.clock.pass(BACK_MS);
  const making = await waitForTruthy(() => { const c = store.listMachineCopies({ chatId: b.here.id }).find((x) => x.id !== b.copyId); if (c) b.wire.cut(); return c; }, "a new copy is being made");
  assert.equal(making.state, "building");
  await b.goes();
  await waitForTruthy(() => stepOf(making.id)?.waits, "it waits for the machine");
  fs.rmSync(home, { recursive: true });
  await b.comes();
  await waitForTruthy(() => store.getMachineCopy(making.id)?.state === "error", "it cannot be made");
  assert.match(store.getMachineCopy(making.id).error, /auf dem Server gearbeitet hat, ist weg/);
  assert.equal(b.at(), null);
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
