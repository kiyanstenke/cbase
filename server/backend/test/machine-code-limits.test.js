// What a copy must not do to either side: carry an access along, change the git of the person, cost a process per file, or believe the machine about sizes and names;
// and what of a project does not go along is named.
//
// SABOTAGE (each seen red; the names are those of the tests):
//   machines/code-program.js  `settingsOf` that cleans only keys ending in "url" → "an access in the address …"; `keepsNames` always false → "a name in decomposed form …";
//                             a git per file in `pointersOf` → "the step for large files …"; the hooks written by `git lfs install` → "the hooks a person has …"; the format of the
//                             refs left to the settings there → "a machine whose git …"; `outside` through linked folders → "the files of another chat …"; `takeFiles`
//                             without `expect` → "a machine that lies …"
//   machines/code-way.js      `carry` without its look at the size and the checksum → "a machine that lies …"
//   machines/code-out.js      chosen files taken from the offered ones, no notes for stashes → "a file the person chose …"
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { ask } from "../electron/server/machines/code-way.js";
import { PROGRAM } from "../electron/server/machines/code-program.js";
import * as store from "../electron/server/store.js";
import { commit, git, newRepo, read, withProject, write } from "./machine-code-bench.mjs";

const pointer = (text) => `version https://git-lfs.github.com/spec/v1\noid sha256:${crypto.createHash("sha256").update(text).digest("hex")}\nsize ${text.length}\n`;
/** Programs of the test in front of all others, for this process and for the machine it starts. */
async function withPrograms(programs, run) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-programs-"));
  for (const [name, text] of Object.entries(programs)) fs.writeFileSync(path.join(folder, name), text, { mode: 0o755 });
  const before = process.env.PATH;
  process.env.PATH = `${folder}${path.delimiter}${before}`;
  try { await run(folder); } finally { process.env.PATH = before; fs.rmSync(folder, { recursive: true, force: true }); }
}

test("an access in the address of a branch, a remote or its name does not travel, whatever the key", () => withProject(async (b) => {
  newRepo(b.project, { "a.txt": "1\n" });
  for (const [k, v] of [["branch.main.remote", "https://x-access-token:SECRET1@example.invalid/o/r"], ["branch.main.merge", "refs/heads/main"], ["remote.a.pushurl", "https://u:SECRET2@with@example.invalid/r"],
    ["remote.b.url", "ssh://git:SECRET3@example.invalid/r"], ["remote.https://u:SECRET4@example.invalid/r.fetch", "+refs/heads/*:refs/remotes/x/*"], ["remote.c.url", "git@example.invalid:o/r.git"]]) git(b.project, "config", k, v);
  await b.go();
  const { copy, dir } = await b.ready();
  assert.equal(copy.error, "");
  assert.doesNotMatch(read(dir, ".git/config"), /SECRET|with@/);
  assert.deepEqual(["branch.main.remote", "branch.main.merge", "remote.a.pushurl", "remote.b.url", "remote.c.url"].map((k) => git(dir, "config", k)),
    ["https://example.invalid/o/r", "refs/heads/main", "https://example.invalid/r", "ssh://git@example.invalid/r", "git@example.invalid:o/r.git"]);
}));

test("a name in decomposed form is one file in the copy, not two", () => withProject(async (b) => {
  const name = "Gera\u0308te.txt";
  newRepo(b.project, { "a.txt": "1\n" });
  git(b.project, "config", "core.precomposeunicode", "false");
  commit(b.project, name, "x\n");
  await b.go();
  const { copy, dir } = await b.ready();
  assert.equal(copy.error, "");
  assert.equal(git(dir, "status", "--porcelain"), "");
  const oid = commit(dir, name, "y\n");
  assert.deepEqual((await b.fetchNow()).body.branches.map((x) => x.open), [false]);
  assert.equal(git(b.project, "diff", "--name-status", "-z", "main", oid), `M\0${name}\0`);
}));

test("the step for large files starts as many processes for many small files as for few", async () => {
  const real = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
  await withPrograms({ git: `#!/bin/sh\necho "$*" >> "$(dirname "$0")/calls"\nexec "${real}" "$@"\n` }, async (folder) => {
    const count = [];
    for (const n of [3, 300]) {
      const repo = path.join(folder, `r${n}`);
      newRepo(repo, { "large.bin": pointer("nowhere"), ...Object.fromEntries(Array.from({ length: n }, (_, i) => [`f${i}.js`, `export const n = ${i};\n`.padEnd(400, "x")])) });
      fs.writeFileSync(path.join(folder, "calls"), "");
      const wants = [`${git(repo, "rev-parse", "HEAD")}^{tree}`];
      fs.writeFileSync(path.join(folder, "calls"), "");
      assert.deepEqual(await ask({ inst: null, cwd: repo }, { do: "fill", repo, wants }), { pointers: ["large.bin"] });
      count.push(fs.readFileSync(path.join(folder, "calls"), "utf8").trim().split("\n").length);
    }
    assert.equal(count[0], count[1]);
  });
});

test("the hooks a person has for all repositories stay as they are when large files are set up in a copy", () => withPrograms({
  // What the real one does with --local: its hooks go to where git looks for them.
  "git-lfs": `#!/bin/sh\nif [ "$1" = install ]; then d=$(git rev-parse --git-path hooks); mkdir -p "$d" && echo "of git-lfs" > "$d/pre-push"; fi\nexit 0\n`,
}, () => withProject(async (b) => {
  const hooks = path.join(b.machine.home, "person", "hooks");
  write(hooks, "pre-push", "mine\n");
  write(path.join(b.machine.home, "person"), ".gitconfig", `[core]\n\thooksPath = ${hooks}\n`);
  newRepo(b.project, { "large.bin": pointer("nowhere") });
  await b.go();
  const { copy, dir } = await b.ready();
  assert.equal(copy.error, "");
  assert.equal(read(hooks, "pre-push"), "mine\n");
  assert.deepEqual([git(dir, "config", "--local", "filter.lfs.process"), fs.statSync(path.join(dir, ".git/hooks/pre-push")).mode & 0o111], ["git-lfs filter-process", 0o111]);
})));

test("a machine whose git keeps refs in another way by itself gets the same copy", () => withProject(async (b) => {
  write(path.join(b.machine.home, "person"), ".gitconfig", "[init]\n\tdefaultRefFormat = reftable\n");
  const { dir, home } = await b.copied();
  assert.equal(git(dir, "rev-parse", "HEAD"), home);
  const oid = commit(dir, "a.txt", "2\n");
  assert.equal((await b.fetchNow()).status, 200);
  assert.equal(git(b.project, "cat-file", "-t", oid), "commit");
}));

test("a file the person chose goes along whatever its size; what does not go is named to the person and to the agent", () => withProject(async (b) => {
  newRepo(b.project, { "a.txt": "1\n", ".gitignore": "*.sqlite\n.env\n/many/\n" });
  write(b.project, "a.txt", "stashed\n");
  git(b.project, "stash", "-q");
  write(b.project, "small.sqlite", "s");
  write(b.project, "dev.sqlite", "x".repeat(1_100_000));
  write(b.project, "other.sqlite", "x".repeat(1_100_000));
  for (let i = 0; i < 2005; i++) write(b.project, `many/f${i}`, "");
  const extraFiles = ["dev.sqlite", "no-more.sqlite"];
  await b.ask("PUT", "/api/projects/5a0b/machine", { extraFiles });
  const offered = (await b.ask("GET", "/api/projects/5a0b/machine-files")).body;
  assert.deepEqual([offered.files.find((f) => f.path === "dev.sqlite")?.chosen, offered.more, offered.large.map((f) => f.path)], [true, true, ["other.sqlite"]]);
  await b.go();
  const { copy, dir } = await b.ready();
  assert.equal(copy.error, "");
  assert.equal(fs.statSync(path.join(dir, "dev.sqlite")).size, 1_100_000);
  const notes = copy.about.notes;
  const which = (kind, reason) => notes.filter((n) => n.kind === kind && n.reason === reason).map((n) => n.path ?? n.count ?? true);
  assert.deepEqual([which("stash"), which("more"), which("extra", "gone"), which("extra", "large")], [[1], [true], ["no-more.sqlite"], ["other.sqlite"]]);
  assert.equal(notes.length, 200, "the row does not hold them all");
  const hint = store.openHints(b.here.id).at(-1).text;
  assert.ok(hint.includes("1 stash") && hint.includes("no-more.sqlite") && hint.includes("more files outside Git"), hint);
}));

test("the files of another chat's worktree stay with it", () => withProject(async (b) => {
  newRepo(b.project, { "a.txt": "1\n", ".gitignore": ".env\n.claude/\n" });
  git(b.project, "worktree", "add", "-q", "-b", "other", path.join(b.project, ".claude/worktrees/other"));
  write(b.project, ".claude/worktrees/other/.env", "OTHER=1\n");
  write(b.project, ".env", "MINE=1\n");
  await b.go();
  const { copy, dir } = await b.ready();
  assert.equal(copy.error, "");
  assert.deepEqual([copy.about.files.map((f) => f.path), copy.about.notes, fs.existsSync(path.join(dir, ".claude"))], [[".env"], [{ kind: "worktree", repo: ".claude/worktrees/other" }], false]);
}));

test("a machine that lies about sizes, checksums and names gets nothing in", () => withProject(async (b) => {
  const { dir } = await b.copied();
  const oid = commit(dir, "a.txt", "2\n");
  newRepo(path.join(dir, "tool"), { "t.js": "1\n" });
  // The program lies on the machine as a file, and whoever may write there may change it.
  const stored = path.join(b.machine.home, "service", "texts", crypto.createHash("sha256").update(PROGRAM).digest("hex"));
  const lie = async (from, to, code) => {
    assert.equal(PROGRAM.split(from).length, 2, from);
    fs.writeFileSync(stored, PROGRAM.replace(from, to));
    const r = await b.fetchNow();
    assert.deepEqual([r.status, r.body.code], [409, code], JSON.stringify(r.body));
    return r.body.error;
  };
  assert.ok(fs.existsSync(stored));
  const packed = "fs.writeFileSync(`${file}.json`, JSON.stringify({ key, size, sha256 }), { mode: 0o600 });\n    return { size, sha256 };";
  await lie(packed, "return { size: 3 * 1024 ** 3, sha256 };", "CODE_TOO_LARGE");
  assert.match(await lie(packed, 'return { size, sha256: "../../../../out" };', "CODE_FAILED"), /not a checksum/);
  assert.throws(() => git(b.project, "cat-file", "-e", oid));
  const end = "await answer({ end: sent });";
  assert.match(await lie(end, `await answer({ path: "not/asked.sh", size: 1, executable: true }); await write("x"); ${end}`, "CODE_FAILED"), /nobody asked/);
  await lie("await answer({ path: rel, size, executable", "await answer({ path: rel, size: size + 9, executable", "CODE_TOO_LARGE");
  const outputs = path.join(b.root, "data-root", "data", "outputs", b.here.id, "repositories");
  assert.deepEqual(fs.existsSync(outputs) ? fs.readdirSync(outputs).filter((n) => n === "not" || n.endsWith(".part")) : [], []);
  fs.writeFileSync(stored, PROGRAM);
  assert.equal((await b.fetchNow()).status, 200);
  assert.deepEqual(fs.readdirSync(outputs).map((n) => n.slice(0, 5)), ["tool-"]);
}));
