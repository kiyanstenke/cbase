// Work on both sides of a machine that was away, on one of them, or in turns: what stands where afterwards (machines/code-again.js).
//
// SABOTAGE (seen red): `keep` null → "work on both sides …"
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { waitForTruthy } from "./agent-harness.mjs";
import { AWAY_MS, BACK_MS, alive, withAway } from "./machine-away-bench.mjs";
import { commit, git, read, write } from "./machine-code-bench.mjs";

test("work on both sides: nothing is mixed. The copy goes to the state of here, and what the server had never seen stands on branches of its own, there and here", () => withAway(async (b) => {
  const home = await b.cutOff();
  const { pid } = b.orders()[1];
  // The agent there works on without a connection.
  const theirs = commit(b.dir, "late.txt", "there, unseen\n");
  write(b.dir, "a.txt", "1\nunseen and open\n");
  const ours = commit(home, "here.txt", "here\n");
  assert.ok(alive(pid));
  await b.comes();
  await waitForTruthy(() => !alive(pid), "the old agent has ended before anything else of the way back");
  assert.equal(b.now().instance ?? null, null);
  b.server.open(1);
  await b.over();
  b.clock.pass(BACK_MS);
  await b.back();
  assert.equal(git(b.dir, "rev-parse", "HEAD"), ours);
  assert.ok(!fs.existsSync(`${b.dir}/late.txt`));
  assert.equal(read(b.dir, "a.txt"), "1\n");
  assert.equal(git(b.dir, "rev-parse", "main"), theirs, "its commits stay on the branch they were made on");
  const open = git(b.dir, "for-each-ref", "--format=%(refname:short)", "refs/heads/cbase/").split("\n").find((n) => n.includes("unfetched"));
  assert.equal(git(b.dir, "show", `${open}:a.txt`), "1\nunseen and open");
  const line = b.lines().find((t) => t.includes("noch nicht geholt"));
  assert.ok(line.includes(open) && line.includes("main"), line);
  const here = git(b.project, "for-each-ref", "--format=%(refname:short)", "refs/heads/machine", "refs/heads/machine-open");
  assert.ok(here.split("\n").some((n) => git(b.project, "rev-parse", n) === theirs), here);
  assert.equal(git(b.project, "show", `${here.split("\n").find((n) => n.startsWith("machine-open/"))}:a.txt`), "1\nunseen and open");
  await b.say("Go on");
  await b.reached(3);
  assert.ok(b.orders()[2].text.includes(open), b.orders()[2].text);
  b.open(3);
  await b.over();
}));

test("nothing was done here: the copy stays exactly as it is, also with work the server had not seen", () => withAway(async (b) => {
  await b.cutOff();
  commit(b.dir, "late.txt", "there\n");
  write(b.dir, "a.txt", "1\nopen there\n");
  const [head, status] = [git(b.dir, "rev-parse", "HEAD"), git(b.dir, "status", "--porcelain")];
  b.server.open(1);
  await b.over();
  await b.comes();
  b.clock.pass(BACK_MS);
  await b.back();
  assert.deepEqual([git(b.dir, "rev-parse", "HEAD"), git(b.dir, "status", "--porcelain"), git(b.dir, "symbolic-ref", "--short", "HEAD")], [head, status, "main"]);
  assert.equal(git(b.dir, "for-each-ref", "refs/heads/cbase/"), "");
}));

test("away once more: the same folder here takes up what was done there since, and a branch the agent changed to goes along", () => withAway(async (b) => {
  const home = await b.cutOff();
  git(home, "checkout", "-qb", "feature");
  git(home, "mv", "b.txt", "B.txt"); // one file on a disk that does not tell the two apart, and nothing in the way
  const feature = commit(home, "f.txt", "1\n");
  b.server.open(1);
  await b.over();
  await b.comes();
  b.clock.pass(BACK_MS);
  await b.back();
  assert.deepEqual([git(b.dir, "symbolic-ref", "--short", "HEAD"), git(b.dir, "rev-parse", "HEAD")], ["feature", feature]);
  await b.say("Third");
  await b.reached(3);
  const further = commit(b.dir, "f.txt", "2\n");
  b.open(3);
  await b.over();
  await waitForTruthy(() => !b.copy().dirty, "it is fetched");
  await b.goes();
  await b.say("Fourth");
  b.clock.pass(AWAY_MS);
  assert.equal(await b.onServer(), home);
  assert.deepEqual([git(home, "rev-parse", "HEAD"), read(home, "f.txt")], [further, "2\n"]);
  await b.server.reached(2);
  b.server.open(2);
  await b.over();
}));
