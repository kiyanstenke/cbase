// A child chat gets no code from the middle of a merge or the like (machines/child-place.js `whole`): git could not say there what is whose. Its parent hears
// what to do, and nothing is left behind.
//
// SABOTAGE (each seen red; the names are those of the tests):
//   machines/child-place.js   `whole` empty → both
//   machines/code-program.js  `conflict` or `sequencer` left out → "any other step that is not finished …"
import assert from "node:assert/strict";
import test from "node:test";
import * as store from "../electron/server/store.js";
import { NOTHING, PROVIDERS, withParent } from "./machine-child-bench.mjs";
import { commit, git, read, withProject, write } from "./machine-code-bench.mjs";

const start = async (b, body) => (await b.ask("POST", `/api/chats/${b.here.id}/child-chats`, { task: "Sort the notes", wake: "never", ...body })).body;
const fails = (dir, ...args) => assert.throws(() => git(dir, ...args));
/** `main` and `other` both changed a.txt. */
function apart(dir) {
  git(dir, "switch", "-qc", "other");
  commit(dir, "a.txt", "other\n");
  git(dir, "switch", "-q", "main");
  commit(dir, "a.txt", "mine\n");
}

for (const provider of PROVIDERS) test(`${provider}: a child does not begin in the middle of a merge of its parent, which hears what to do`, () => withParent(provider, async (b) => {
  const { dir } = await b.copied({ "a.txt": "1\n" });
  apart(dir);
  fails(dir, "merge", "other");
  const no = await b.wants({ machine: "server" }, b);
  assert.ok(/a merge is not finished/.test(no.text) && no.text.includes("git merge --abort"), no.text);
  assert.deepEqual(b.left(), NOTHING);
  await b.rest();
  git(dir, "merge", "--abort");
  const yes = await b.wants({ machine: "server" }, b);
  assert.match(yes.text, /with your commits and open changes as they are now\. /);
  assert.equal(read(store.chatWorktree(b.children()[0].id).dir, "a.txt"), "mine\n");
  await b.rest();
}));

test("any other step that is not finished counts too: rebase, cherry-pick, revert, one with a commit in between, files in conflict", () => withProject(async (b) => {
  const { dir } = await b.copied({ "a.txt": "1\n" });
  apart(dir);
  const says = async (what, ...back) => {
    const { code, error, chat } = await start(b, { machine: "server" });
    assert.ok(code === "CODE_UNFINISHED" && error.includes(what) && !chat, `${what}: ${error}`);
    for (const args of back) git(dir, ...args);
  };
  fails(dir, "rebase", "other");
  await says("a rebase is not finished", ["rebase", "--abort"]);
  fails(dir, "cherry-pick", "other");
  await says("a cherry-pick is not finished", ["cherry-pick", "--abort"]);
  commit(dir, "a.txt", "later\n");
  fails(dir, "revert", "--no-edit", "HEAD~1");
  await says("a revert is not finished", ["revert", "--abort"]);
  commit(dir, "b.txt", "one\n"); const one = git(dir, "rev-parse", "HEAD");
  git(dir, "reset", "-q", "--hard", "HEAD~1");
  fails(dir, "cherry-pick", "other", one);
  write(dir, "a.txt", "both\n"); git(dir, "add", "a.txt"); git(dir, "commit", "-qm", "both");
  await says("cherry-pick or revert is not finished", ["cherry-pick", "--abort"]);
  git(dir, "reset", "-q", "--hard", "other");
  write(dir, "a.txt", "put aside\n"); git(dir, "stash", "-q");
  commit(dir, "a.txt", "since\n");
  fails(dir, "stash", "pop");
  await says("files stand in conflict", ["checkout", "-q", "--ours", "a.txt"], ["add", "a.txt"]);
  assert.equal((await start(b, { machine: "server" })).error, undefined);
  await b.server.reached(1);
  b.server.open(1);
  await b.over();
}, { both: true }));
