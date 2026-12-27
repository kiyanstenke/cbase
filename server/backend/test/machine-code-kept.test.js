// Nothing that was done in a copy is lost by where it stands there, and what was given up there does not come back as work.
//
// SABOTAGE (each seen red; the names are those of the tests):
//   machines/code-program.js  `treesOf` without the detached ones → "commits on a detached HEAD …", without `open` → "open work in another …"; `back` passed over → "work that
//                             was given up …"; `keep` not named in the bundle → "a repository made there …"
//   machines/code-back.js     the bundle of the row believed → "a repository made there …"
//   machines/copies.js        `leftIn` that counts the bundle in the row → "a repository made there …"
//   machines/place.js         `dirty` not set when a chat leaves without a fetch → "what a person did …"
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { machineOnline } from "../electron/server/machines/channel.js";
import * as store from "../electron/server/store.js";
import { waitForTruthy } from "./agent-harness.mjs";
import { MACHINE } from "./machine-bench.mjs";
import { commit, git, newRepo, read, withProject, write } from "./machine-code-bench.mjs";

const remove = (b, id, body = {}) => b.ask("DELETE", `/api/machines/copies/${id}`, body);
const has = (dir, oid) => { try { return git(dir, "cat-file", "-t", oid); } catch { return "missing"; } };
const fetched = async (b) => { const r = await b.fetchNow(); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body; };

test("a repository made there holds its copy until its present state is in the folder of the chat", () => withProject(async (b) => {
  const { dir, copy } = await b.copied();
  newRepo(path.join(dir, "tool"), { "t.js": "1\n" });
  write(dir, "tool/t.js", "stashed\n");
  git(path.join(dir, "tool"), "stash", "-q");
  write(dir, "tool/t.js", "stashed later\n");
  git(path.join(dir, "tool"), "stash", "-q");
  const [first, second] = ["stash@{1}", "stash@{0}"].map((n) => git(path.join(dir, "tool"), "rev-parse", n));
  const { file } = (await fetched(b)).news[0];
  assert.ok(fs.existsSync(file));
  const clone = path.join(b.root, "clone");
  git(b.root, "clone", "-q", "--mirror", file, clone);
  assert.deepEqual([has(clone, first), has(clone, second)], ["commit", "commit"], "not only what a ref there names");
  await b.back();
  // Somebody threw the file away: it does not come again with every fetch, but before the copy goes.
  fs.rmSync(file);
  assert.deepEqual((await fetched(b)).news, []);
  assert.equal(fs.existsSync(file), false);
  commit(path.join(dir, "tool"), "t.js", "newer\n");
  await b.call("DELETE", `/api/chats/${b.here.id}`);
  await waitForTruthy(() => store.getMachineCopy(copy.id).chatId === null, "the chat is gone");
  const no = await remove(b, copy.id);
  assert.deepEqual([no.status, no.body.code, no.body.left], [409, "NOT_FETCHED", [{ kind: "repo", name: "tool" }]], JSON.stringify(no.body));
  assert.equal(read(dir, "tool/t.js"), "newer\n");
}));

test("commits on a detached HEAD of another working folder come back, and hold nothing up afterwards", () => withProject(async (b) => {
  const { dir, copy } = await b.copied();
  const beside = path.join(b.machine.home, "copies", "beside");
  git(dir, "worktree", "add", "-q", "--detach", beside);
  commit(beside, "w.txt", "first try\n");
  git(beside, "reset", "-q", "--hard", "HEAD~1");
  const oid = commit(beside, "w.txt", "work\n");
  await fetched(b);
  assert.equal(git(b.project, "rev-parse", `refs/cbase/machine/${copy.id}/head/${oid}`), oid);
  await b.back();
  const later = commit(beside, "w.txt", "and more\n");
  fs.rmSync(beside, { recursive: true }); // the folder is gone, git there still knows its HEAD
  assert.equal((await remove(b, copy.id)).status, 200);
  assert.equal(git(b.project, "rev-parse", `refs/cbase/machine/${copy.id}/head/${later}`), later);
}));

test("open work in another working folder of a repository comes back as a branch of its own, named to the agent", () => withProject(async (b) => {
  const { dir, copy } = await b.copied({ "a.txt": "1\n", ".gitignore": ".wt/\n" });
  const inside = path.join(dir, ".wt", "Side One");
  git(dir, "worktree", "add", "-q", "-b", "side", inside);
  write(inside, "open.txt", "open\n");
  write(inside, "key.pem", `-----BEGIN ${"PRIVATE"} KEY-----\n`);
  const back = await b.back();
  assert.equal(back.status, 200, JSON.stringify(back.body));
  const branch = `machine-open/macbook/${b.here.id.slice(0, 8)}-side-one`;
  assert.deepEqual(back.body.fetched.branches.filter((x) => x.open).map((x) => x.branch), [branch]);
  assert.equal(git(b.project, "show", `${branch}:open.txt`), "open");
  const hint = store.openHints(b.here.id).at(-1).text;
  assert.ok(hint.includes(branch) && hint.includes("key.pem (secret)"), hint);
  // Done with: the branch goes, its last state stays.
  git(inside, "add", "open.txt");
  git(inside, "commit", "-qm", "open");
  assert.deepEqual((await fetched(b)).branches.map((x) => [x.branch.split("/").at(-1), x.open]), [["side", false]]);
  assert.throws(() => git(b.project, "rev-parse", "--verify", "-q", branch));
  assert.equal(git(b.project, "show", `refs/cbase/machine/${copy.id}/former/1/open:open.txt`), "open");
}));

test("work that was given up there is not shown as the state of its branch, nor brought in", () => withProject(async (b) => {
  const { dir, copy, home } = await b.copied();
  const wrong = commit(dir, "wrong.txt", "wrong\n");
  await fetched(b);
  git(dir, "reset", "-q", "--hard", "HEAD~1");
  assert.deepEqual((await fetched(b)).branches, []);
  assert.equal(git(b.project, "rev-parse", `refs/cbase/machine/${copy.id}/former/1/main`), wrong);
  for (const as of ["commit", "open"]) assert.equal((await b.ask("POST", `/api/machines/copies/${copy.id}/bring`, { as })).body.repos[0].state, "nothing");
  // Back only a part of the way.
  const good = commit(dir, "good.txt", "good\n");
  commit(dir, "wrong.txt", "wrong again\n");
  await fetched(b);
  git(dir, "reset", "-q", "--hard", good);
  await fetched(b);
  assert.deepEqual((await b.ask("POST", `/api/machines/copies/${copy.id}/bring`, { as: "commit" })).body.repos[0].paths, ["good.txt"]);
  assert.deepEqual([git(b.project, "rev-parse", "HEAD"), git(b.project, "rev-parse", "HEAD^")], [good, home]);
}));

test("what a person did in the copy after the last turn follows when the chat went back without it", () => withProject(async (b) => {
  const { dir, copy } = await b.copied();
  commit(dir, "a.txt", "turn\n");
  await fetched(b);
  const hand = commit(dir, "hand.txt", "typed in the terminal\n");
  b.wire.cut();
  await waitForTruthy(() => !machineOnline(MACHINE), "the machine is away");
  assert.equal((await b.back({ lastState: true })).body.state, "now");
  assert.equal(store.getMachineCopy(copy.id).dirty, true, "nobody has looked since");
  b.wire.mend();
  await waitForTruthy(() => !store.getMachineCopy(copy.id).dirty, "the rest came with the next contact");
  assert.equal(git(b.project, "rev-parse", `machine/macbook/${b.here.id.slice(0, 8)}/main`), hand);
}));
