// The way back: the work of a copy stands here as branches, nothing is overwritten or merged, and what goes into a folder is a person's word.
//
// SABOTAGE (each seen red; the names are those of the tests):
//   machines/code-program.js  the fetch out of the empty repository without FSCK → "a tree with an entry .git …"; `settle` that moves a branch checked out
//                             here, one somebody moved, or keeps no former state → "nothing somebody did here …"; `instead` passed
//                             over → "several repositories …"; `haves` answered by the repository around the folder → "a repository that is gone …"; `bring` that writes over a file in the way, does not say a
//                             conflict, or knows no "commit" → "what came goes …"
//   machines/copies.js        `missed` not written, or without `file` → "several repositories …"; `dirty` not set at the beginning of a turn, no fetch at its end → "a turn there ends …"
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import * as store from "../electron/server/store.js";
import { waitForTruthy } from "./agent-harness.mjs";
import { commit, git, newRepo, read, stateOf, withProject, write } from "./machine-code-bench.mjs";

const refs = (dir, ...p) => Object.fromEntries(git(dir, "for-each-ref", "--format=%(refname) %(objectname)", ...p).split("\n").filter(Boolean).map((l) => l.split(" ")));

for (const provider of ["claude", "codex"]) test(`${provider}: a turn there ends, and its commits and open changes stand here as branches; the folder here is as it was`, () => withProject(async (b) => {
  const { dir, copy } = await b.copied();
  const base = `machine/macbook/${b.here.id.slice(0, 8)}`;
  const before = git(b.project, "status", "--porcelain=v2", "--branch");
  await b.call("POST", `/api/chats/${b.here.id}/message`, { text: "go" });
  await b.reached(1);
  assert.equal(b.orders()[0].cwd, dir);
  assert.equal(store.getMachineCopy(copy.id).dirty, true);
  const oid = commit(dir, "a.txt", "changed\n");
  git(dir, "switch", "-qc", "topic/one");
  const topic = commit(dir, "t.txt", "t\n");
  write(dir, "open.txt", "open\n");
  b.open(1);
  await waitForTruthy(() => !store.getMachineCopy(copy.id).dirty, "the fetch behind the turn");
  const here = refs(b.project, "refs/heads");
  assert.deepEqual([here[`refs/heads/${base}/main`], here[`refs/heads/${base}/topic/one`]], [oid, topic]);
  const open = `machine-open/macbook/${b.here.id.slice(0, 8)}`;
  assert.equal(git(b.project, "show", `${open}:open.txt`), "open");
  assert.equal(git(b.project, "rev-parse", `${open}^`), topic);
  assert.equal(git(b.project, "status", "--porcelain=v2", "--branch"), before);

  // Without open changes the branch for them goes; its last state stays among the hidden ones.
  fs.rmSync(path.join(dir, "open.txt"));
  const r = await b.fetchNow();
  assert.deepEqual([r.status, r.body.branches.map((x) => [x.branch, x.commits, x.open, x.state])], [200, [[`${base}/main`, 1, false, "same"], [`${base}/topic/one`, 2, false, "same"]]], JSON.stringify(r.body));
  assert.equal(refs(b.project, `refs/heads/${open}`)[`refs/heads/${open}`], undefined);
  assert.equal(git(b.project, "show", `refs/cbase/machine/${copy.id}/former/1/open:open.txt`), "open");
}, { provider }));

test("nothing somebody did here is overwritten: a branch goes forward, else it stands beside; a former state stays", () => withProject(async (b) => {
  const { dir, copy } = await b.copied();
  const base = `refs/heads/machine/macbook/${b.here.id.slice(0, 8)}`;
  const at = (name = "main") => refs(b.project, base)[`${base}/${name}`];
  const states = async () => { const r = await b.fetchNow(); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body.branches.map((x) => [x.branch.slice(base.length - 10), x.state, x.aside]); };
  const one = commit(dir, "a.txt", "one\n");
  assert.deepEqual(await states(), [["main", "new", false]]);
  const two = commit(dir, "a.txt", "two\n");
  assert.deepEqual(await states(), [["main", "moved", false]]);
  assert.equal(at(), two);

  // Rewritten there: the same name goes along, what was there stays.
  git(dir, "reset", "-q", "--hard", one);
  const three = commit(dir, "a.txt", "three\n");
  assert.deepEqual(await states(), [["main", "moved", false]]);
  assert.equal(at(), three);
  assert.equal(git(b.project, "rev-parse", `refs/cbase/machine/${copy.id}/former/1/main`), two);

  // Somebody works on here under that name.
  git(b.project, "switch", "-q", base.slice(11) + "/main");
  const mine = commit(b.project, "mine.txt", "mine\n");
  const four = commit(dir, "a.txt", "four\n");
  assert.deepEqual(await states(), [["main-2", "new", true]]);
  assert.deepEqual([at(), at("main-2")], [mine, four]);
  assert.equal(read(b.project, "a.txt"), "three\n");

  // Checked out here and untouched: moving it would show the folder here as changed.
  git(b.project, "switch", "-q", base.slice(11) + "/main-2");
  const five = commit(dir, "a.txt", "five\n");
  assert.deepEqual(await states(), [["main-3", "new", true]]);
  assert.deepEqual([at("main-2"), at("main-3")], [four, five]);
  assert.equal(git(b.project, "status", "--porcelain"), "");

  // `x` stands here, `x/y` comes.
  git(dir, "switch", "-qc", "x");
  await states();
  git(dir, "switch", "-q", "main");
  git(dir, "branch", "-D", "x");
  git(dir, "switch", "-qc", "x/y");
  const deep = commit(dir, "y.txt", "y\n");
  await states();
  assert.equal(at("x--y"), deep);
}));

test("stashes, a detached HEAD, tags and what only a reflog knows come back under hidden names", () => withProject(async (b) => {
  const { dir, copy } = await b.copied();
  write(dir, "a.txt", "stashed\n");
  git(dir, "stash");
  const stash = git(dir, "rev-parse", "stash@{0}");
  const lost = commit(dir, "a.txt", "amended away\n");
  git(dir, "commit", "-q", "--amend", "-m", "again");
  git(dir, "switch", "-q", "--detach");
  const detached = commit(dir, "d.txt", "d\n");
  git(dir, "tag", "-am", "ready", "v2");
  assert.equal((await b.fetchNow()).status, 200);
  const hidden = `refs/cbase/machine/${copy.id}`;
  let there = refs(b.project, hidden);
  assert.deepEqual([there[`${hidden}/stash/${stash}`], there[`${hidden}/head/${detached}`], there[`${hidden}/lost/${lost}`]], [stash, detached, undefined]);
  assert.equal(git(b.project, "show", `${hidden}/stash/${stash}:a.txt`), "stashed");
  assert.equal(there[`${hidden}/tag/v2`], git(dir, "rev-parse", "v2"));
  assert.equal(git(b.project, "tag"), "", "no tag of somebody else's appears among those of here");
  // Before the copy goes, the reflog too.
  const { fetchCode } = await import("../electron/server/machines/copies.js");
  await fetchCode(copy.id, { all: true });
  there = refs(b.project, hidden);
  assert.equal(there[`${hidden}/lost/${lost}`], lost);
}));

test("a tree with an entry .git does not get into a repository here", () => withProject(async (b) => {
  const { dir, copy } = await b.copied();
  const blob = git(dir, "hash-object", "-w", "a.txt");
  const { execFileSync } = await import("node:child_process");
  const tree = (input) => execFileSync("git", ["-C", dir, "hash-object", "-t", "tree", "-w", "--stdin", "--literally"], { input, encoding: "utf8" }).trim();
  const inner = tree(Buffer.concat([Buffer.from("100644 config\0"), Buffer.from(blob, "hex")]));
  const evil = tree(Buffer.concat([Buffer.from("40000 .git\0"), Buffer.from(inner, "hex")]));
  const oid = git(dir, "commit-tree", evil, "-m", "evil");
  git(dir, "branch", "evil", oid);
  const r = await b.fetchNow();
  assert.deepEqual([r.status, r.body.branches, r.body.notes.map((n) => [n.kind, n.path])], [200, [], [["refused", "evil"]]], JSON.stringify(r.body));
  assert.match(r.body.notes[0].reason, /hasDotgit|\.git/);
  assert.throws(() => git(b.project, "cat-file", "-e", oid), "not even as a loose object");
  assert.deepEqual(refs(b.project, "refs/heads/machine", `refs/cbase/machine/${copy.id}/in`), {});
}));

test("several repositories, each for itself; one made there comes as a bundle into the folder of the chat", () => withProject(async (b) => {
  newRepo(path.join(b.project, "api"), { "api.js": "1\n" });
  newRepo(path.join(b.project, "web"), { "web.js": "1\n" });
  await b.go();
  const { dir } = await b.ready();
  const oid = commit(path.join(dir, "web"), "web.js", "2\n");
  newRepo(path.join(dir, "tool"), { "tool.js": "1\n" });
  write(dir, "tool/open.js", "open\n");
  const r = await b.fetchNow();
  assert.deepEqual(r.body.branches.map((x) => [x.repo, x.open]), [["web", false]]);
  assert.equal(refs(path.join(b.project, "web"), "refs/heads/machine")[`refs/heads/machine/macbook/${b.here.id.slice(0, 8)}/main`], oid);
  assert.equal(git(path.join(b.project, "api"), "for-each-ref", "refs/heads/machine"), "");
  const [news] = r.body.news;
  assert.equal(news.repo, "tool");
  assert.match(news.file, /\/repositories\/tool-[0-9a-f]{8}\.bundle$/);
  const row = (await b.ask("GET", "/api/machines/copies")).body.copies.find((c) => c.root === dir);
  assert.deepEqual(row.missed, [{ kind: "new-repo", repo: "tool", file: `repositories/${path.basename(news.file)}` }], "it is still known when nobody waited for the fetch");
  const clone = path.join(b.root, "clone");
  git(b.root, "clone", "-q", news.file, clone);
  assert.equal(read(clone, "tool.js"), "1\n");
  assert.equal(git(clone, "ls-remote", news.file, "refs/cbase/open").split("\t").length, 2);
  // Unchanged it does not come again; changed, the new one takes the place of the old one.
  assert.equal((await b.fetchNow()).body.news[0].file, news.file);
  commit(path.join(dir, "tool"), "tool.js", "2\n");
  const next = (await b.fetchNow()).body.news[0].file;
  assert.notEqual(next, news.file);
  assert.deepEqual(fs.readdirSync(path.dirname(next)), [path.basename(next)]);
}));

test("a repository that is gone here, inside of another one, does not land in that one", () => withProject(async (b) => {
  newRepo(path.join(b.project, "libs"), { "l.js": "1\n" });
  newRepo(b.project, { "a.txt": "1\n", ".gitignore": "libs/\n" });
  await b.go();
  const { copy, dir } = await b.ready();
  assert.equal(copy.error, "");
  fs.rmSync(path.join(b.project, "libs", ".git"), { recursive: true });
  commit(path.join(dir, "libs"), "l.js", "2\n");
  const r = await b.fetchNow();
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual([r.body.branches, r.body.news.map((n) => n.repo), r.body.notes.map((n) => n.kind)], [[], ["libs"], ["gone"]]);
  assert.equal(git(b.project, "for-each-ref", "refs/heads/machine"), "");
}));

test("what came goes into the folder here as a commit or as open changes, and a conflict is named and changes nothing", () => withProject(async (b) => {
  const { dir, copy } = await b.copied({ "a.txt": "1\n2\n3\n4\n5\n6\n7\n8\n9\n", "b.txt": "b\n" });
  const bring = async (as) => { const r = await b.ask("POST", `/api/machines/copies/${copy.id}/bring`, { as }); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body.repos[0]; };
  assert.equal((await bring("open")).state, "nothing");
  write(b.project, "a.txt", "1\n2\n3\n4\n5\n6\n7\n8\nnine\n"); // open here
  commit(dir, "a.txt", "one\n2\n3\n4\n5\n6\n7\n8\n9\n", "one");
  write(dir, "new.txt", "new\n");
  await b.fetchNow();
  const head = git(b.project, "rev-parse", "HEAD");
  let r = await bring("open");
  assert.deepEqual([r.state, r.paths], ["done", ["a.txt", "new.txt"]]);
  assert.equal(read(b.project, "a.txt"), "one\n2\n3\n4\n5\n6\n7\n8\nnine\n");
  assert.equal(read(b.project, "new.txt"), "new\n");
  assert.equal(git(b.project, "rev-parse", "HEAD"), head);
  assert.equal((await bring("open")).state, "nothing", "a second time there is nothing new");

  // As a commit, on top of one that was made here, with the open change of here still open.
  git(b.project, "add", "-A");
  git(b.project, "commit", "-qm", "taken over");
  write(b.project, "b.txt", "b here\n");
  commit(dir, "c.txt", "c\n", "c");
  await b.fetchNow();
  r = await bring("commit");
  assert.equal(r.state, "done", JSON.stringify(r));
  assert.equal(git(b.project, "log", "-1", "--format=%s"), `Merge the work of "New cart" from MacBook`);
  assert.equal(git(b.project, "show", "HEAD:c.txt"), "c");
  assert.equal(git(b.project, "status", "--porcelain"), "M b.txt");
  assert.equal(git(b.project, "log", "--format=%s", "HEAD^2").split("\n")[0], "New cart");

  // A conflict: named, and not a byte is touched.
  write(b.project, "a.txt", "mine\n2\n3\n4\n5\n6\n7\n8\nnine\n");
  write(dir, "a.txt", "theirs\n2\n3\n4\n5\n6\n7\n8\n9\n");
  await b.fetchNow();
  const before = stateOf(b.project);
  for (const as of ["open", "commit"]) assert.deepEqual([(r = await bring(as)).state, r.paths], ["conflict", ["a.txt"]], JSON.stringify(r));
  assert.equal(stateOf(b.project), before);

  // A file git does not know stands in the way.
  git(b.project, "checkout", "-q", "a.txt");
  git(dir, "checkout", "-q", "a.txt");
  fs.appendFileSync(path.join(b.project, ".git/info/exclude"), "/z.txt\n");
  write(b.project, "z.txt", "ignored here\n");
  write(dir, "z.txt", "from there\n");
  await b.fetchNow();
  assert.deepEqual([(r = await bring("open")).state, r.reason, r.paths], ["blocked", "exists", ["z.txt"]]);
  assert.equal(read(b.project, "z.txt"), "ignored here\n");
}));
