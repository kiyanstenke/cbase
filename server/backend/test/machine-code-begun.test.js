// Work begun in a repository that had no commit yet comes into the folder here too.
//
// SABOTAGE (each seen red; the names are those of the tests):
//   machines/code-program.js  `bases` without a way out → all of them; the open changes that were sent compared by their commit only → "work begun …"; histories
//                             without a common commit refused → "nothing was there when it went …"
import assert from "node:assert/strict";
import test from "node:test";
import { commit, git, read, withProject, write } from "./machine-code-bench.mjs";

const bringer = (b, copy) => async (as, status = 200) => { const r = await b.ask("POST", `/api/machines/copies/${copy.id}/bring`, { as }); assert.equal(r.status, status, JSON.stringify(r.body)); return status === 200 ? r.body.repos[0] : r.body; };

for (const as of ["commit", "open"]) test(`work begun in an empty repository goes into the folder here as ${as === "commit" ? "a commit" : "open changes"}`, () => withProject(async (b) => {
  git(b.project, "init", "-q", "-b", "main");
  write(b.project, "draft.txt", "not committed yet\n");
  await b.go();
  const { copy, dir } = await b.ready();
  assert.equal(copy.error, "");
  assert.equal(read(dir, "draft.txt"), "not committed yet\n");
  const bring = bringer(b, copy);
  const oid = commit(dir, "first.txt", "f\n");
  await b.fetchNow();
  const r = await bring(as);
  assert.deepEqual([r.state, r.paths], ["done", ["first.txt"]], JSON.stringify(r));
  assert.deepEqual([read(b.project, "first.txt"), read(b.project, "draft.txt")], ["f\n", "not committed yet\n"]);
  if (as === "commit") assert.deepEqual([git(b.project, "rev-parse", "HEAD"), git(b.project, "status", "--porcelain")], [oid, "?? draft.txt"]);
  else assert.throws(() => git(b.project, "rev-parse", "-q", "--verify", "HEAD"));
}));

test("nothing was there when it went: its first commit, and open files alone, can be brought in", () => withProject(async (b) => {
  git(b.project, "init", "-q", "-b", "main");
  await b.go();
  const { copy, dir } = await b.ready();
  const bring = bringer(b, copy);
  write(dir, "open.txt", "o\n");
  await b.fetchNow();
  assert.deepEqual([(await bring("commit")).state, git(b.project, "log", "--format=%s|%P"), read(b.project, "open.txt")], ["done", "New cart|", "o\n"]);
  // Begun on both sides: two histories without a common commit.
  commit(b.project, "here.txt", "h\n");
  commit(dir, "there.txt", "t\n");
  await b.fetchNow();
  const r = await bring("commit");
  assert.equal(r.state, "done", JSON.stringify(r));
  assert.deepEqual([git(b.project, "status", "--porcelain"), read(b.project, "here.txt"), read(b.project, "there.txt")], ["", "h\n", "t\n"]);
}));

