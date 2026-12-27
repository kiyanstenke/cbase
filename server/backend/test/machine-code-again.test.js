// What a repository here lacks of a copy comes again, and one thing that cannot come, or whose name is taken, holds back nothing else.
//
// SABOTAGE (each seen red; the names are those of the tests):
//   machines/code-program.js  `own` that lacks nothing, or not `sure` → "what a repository …"; `pack` without `shallow` → "a history that was cut …"; `take` without the single fetches →
//                             "one branch that cannot come …"; `settle` that does not let `rel` make room → "a tag `rel` …"; without its last name → "somebody has a branch …"
//   machines/code-back.js     `gone` never set → "a branch somebody removed …"
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import * as store from "../electron/server/store.js";
import { commit, git, newRepo, withProject } from "./machine-code-bench.mjs";

const remove = (b, id, body = {}) => b.ask("DELETE", `/api/machines/copies/${id}`, body);
const has = (dir, oid) => { try { return git(dir, "cat-file", "-t", oid); } catch { return "missing"; } };
const fetched = async (b) => { const r = await b.fetchNow(); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body; };

test("what a repository here no longer has comes again: it was cloned anew, or its branches are gone", () => withProject(async (b) => {
  newRepo(b.project, { "a.txt": "1\n" });
  git(b.project, "branch", "only-here");
  git(b.project, "switch", "-q", "only-here");
  const own = commit(b.project, "own.txt", "never pushed\n");
  git(b.project, "switch", "-q", "main");
  await b.go();
  const { dir, copy } = await b.ready();
  assert.equal(copy.error, "");
  const oid = commit(dir, "work.txt", "w\n");
  git(dir, "tag", "v1");
  const branch = `machine/macbook/${b.here.id.slice(0, 8)}/main`;
  assert.deepEqual((await fetched(b)).branches.map((x) => x.branch), [branch]);
  const anew = path.join(b.root, "anew");
  git(b.root, "clone", "-q", "--single-branch", "--no-tags", "-b", "main", `file://${b.project}`, anew);
  fs.rmSync(b.project, { recursive: true });
  fs.renameSync(anew, b.project);
  assert.deepEqual([has(b.project, oid), has(b.project, own)], ["missing", "missing"]);
  const back = await b.back();
  assert.deepEqual(back.body.fetched.branches.map((x) => [x.branch.split("/").at(-1), x.state]).sort(), [["main", "new"], ["only-here", "new"]]);
  assert.deepEqual([git(b.project, "rev-parse", branch), has(b.project, own), git(b.project, "rev-parse", `refs/cbase/machine/${copy.id}/tag/v1`)], [oid, "commit", oid]);

  // Before the copy goes only what a ref leads to is here: the rest git throws away some day.
  git(b.project, "branch", "-D", branch);
  git(b.project, "update-ref", "-d", `refs/cbase/machine/${copy.id}/tag/v1`);
  assert.equal(has(b.project, oid), "commit");
  assert.equal((await remove(b, copy.id)).status, 200);
  assert.equal(git(b.project, "for-each-ref", "--contains", oid) === "", false);
}));

test("a branch somebody removed here is not named any more and does not come again by itself, only with new work", () => withProject(async (b) => {
  const { dir } = await b.copied();
  commit(dir, "a.txt", "one\n");
  const [{ branch }] = (await fetched(b)).branches;
  git(b.project, "branch", "-D", branch);
  git(dir, "branch", "other");
  assert.deepEqual((await fetched(b)).branches.map((x) => x.branch.split("/").at(-1)), ["other"]);
  assert.throws(() => git(b.project, "rev-parse", "--verify", "-q", branch));
  const two = commit(dir, "a.txt", "two\n");
  await fetched(b);
  assert.equal(git(b.project, "rev-parse", branch), two);
}));

test("a history that was cut here and is whole there: old branches and tags come with everything they need", () => withProject(async (b) => {
  const up = path.join(b.root, "up");
  newRepo(up, { "a.txt": "0\n" });
  for (let i = 1; i < 6; i++) { commit(up, "a.txt", `${i}\n`); if (i === 2) git(up, "tag", "v1"); }
  git(b.root, "clone", "-q", "--depth", "1", `file://${up}`, b.project);
  await b.go();
  const { dir, copy } = await b.ready();
  assert.equal(copy.error, "");
  git(dir, "fetch", "-q", "--unshallow", "--tags", `file://${up}`);
  git(dir, "branch", "old", "HEAD~4");
  const oid = commit(dir, "new.txt", "n\n");
  const r = await fetched(b);
  assert.deepEqual([r.branches.map((x) => x.branch.split("/").at(-1)).sort(), r.notes], [["main", "old"], []]);
  const base = `machine/macbook/${b.here.id.slice(0, 8)}`;
  assert.equal(git(b.project, "rev-parse", `${base}/main`), oid);
  assert.equal(git(b.project, "show", `${base}/old:a.txt`), "1");
  assert.equal(git(b.project, "show", `refs/cbase/machine/${copy.id}/tag/v1:a.txt`), "2");
  assert.equal(git(b.project, "fsck", "--connectivity-only", "--no-dangling"), "");
  assert.deepEqual(fs.readdirSync(path.join(b.project, ".git", "cbase-transfer")), []);
}));

test("one branch that cannot come does not hold back the others: it is named, and keeps the copy", () => withProject(async (b) => {
  const { dir, copy } = await b.copied();
  const up = path.join(b.root, "up");
  newRepo(up, { "u.txt": "0\n" });
  commit(up, "u.txt", "1\n");
  git(dir, "fetch", "-q", "--depth", "1", `file://${up}`, "main:refs/heads/cut"); // its history ends where only the machine knows
  const oid = commit(dir, "new.txt", "n\n");
  const r = await fetched(b);
  assert.equal(git(b.project, "rev-parse", `machine/macbook/${b.here.id.slice(0, 8)}/main`), oid);
  assert.deepEqual(r.notes.map((n) => [n.kind, n.path]), [["refused", "cut"]]);
  assert.equal((await b.back()).status, 200, "the chat is not stuck there");
  assert.match(store.openHints(b.here.id).at(-1).text, /this stayed on the machine: cut/);
  assert.deepEqual((await remove(b, copy.id)).body.left, [{ kind: "code", name: "cut" }]);
}));

test("a tag `rel` that came earlier does not block `rel/1`, and stays among the former states", () => withProject(async (b) => {
  const { dir, copy, home } = await b.copied();
  git(dir, "tag", "rel");
  await fetched(b);
  git(dir, "tag", "-d", "rel");
  const oid = commit(dir, "z.txt", "z\n");
  git(dir, "tag", "rel/1");
  await fetched(b);
  const hidden = `refs/cbase/machine/${copy.id}`;
  assert.deepEqual([git(b.project, "rev-parse", `${hidden}/tag/rel/1`), git(b.project, "rev-parse", `${hidden}/former/1/tag/rel`)], [oid, home]);
  git(dir, "tag", "-d", "rel/1");
  git(dir, "tag", "rel");
  await fetched(b);
  assert.deepEqual([git(b.project, "rev-parse", `${hidden}/tag/rel`), git(b.project, "rev-parse", `${hidden}/former/2/tag/rel/1`)], [oid, oid]);
}));

test("somebody has a branch `machine` here: the work gets another name", () => withProject(async (b) => {
  const { dir } = await b.copied();
  git(b.project, "branch", "machine");
  const oid = commit(dir, "a.txt", "one\n");
  const [{ branch }] = (await fetched(b)).branches;
  assert.equal(branch, `cbase-machine-macbook-${b.here.id.slice(0, 8)}-main`);
  assert.equal(git(b.project, "rev-parse", branch), oid);
}));

