// The way out of the code: what a copy of a project on a machine holds, what must not travel, and that nothing here changes by it.
//
// SABOTAGE (each seen red; the names are those of the tests):
//   machines/code-program.js  `untracked` without `secret`, `settingsOf` without `withoutAccess` or with every setting, `openOf` in the real index or without
//                             `staged` as a parent → "a copy has …"; the copied index without its time → "a change of the same size …"
//   machines/code-way.js      whole paths instead of names below the working folder → "a machine that writes its paths …"
//   machines/code-out.js      `contentAlong` left out (code-back.js too) → "the content of large files …"
//   machines/copies.js        `containerReady` without the wait → "a project in its container …"
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import * as store from "../electron/server/store.js";
import { projectLock } from "../electron/server/projectbox/idle.js";
import { PROGRAM } from "../electron/server/machines/code-program.js";
import { setProjectLock } from "../electron/server/runs/project-lock.js";
import { fakeDocker } from "./fake-docker.mjs";
import { PROJECT, git, newRepo, read, stateOf, withProject, write } from "./machine-code-bench.mjs";

const PEM = `-----BEGIN ${"PRIVATE"} KEY-----\n`;

test("a copy has the branches, the open changes and the untracked files, and nothing here changed", () => withProject(async (b) => {
  const { project } = b;
  newRepo(project, { "a.txt": "one\r\ntwo\n", "b.txt": "b\n", "c.txt": "c\n", ".gitignore": "node_modules/\n*.log\n.env\nlocal/\n", "gone.txt": "x\n", "run.sh": "#!/bin/sh\n" });
  newRepo(path.join(project, "libs", "core"), { "core.js": "1\n" });
  fs.appendFileSync(path.join(project, ".git/info/exclude"), "/libs/core/\n/mine/\n");
  git(project, "branch", "feature/x");
  git(project, "tag", "v1");
  git(project, "switch", "-qc", "work");
  git(project, "config", "remote.origin.url", "https://user:tok3n@example.invalid/shop.git?key=1");
  git(project, "config", "http.extraheader", "Authorization: secret");
  write(project, ".git/hooks/post-checkout", "#!/bin/sh\ntouch hooked\n");
  fs.chmodSync(path.join(project, ".git/hooks/post-checkout"), 0o755);
  write(project, "a.txt", "one\r\ntwo changed\r\n");
  write(project, "b.txt", "staged\n");
  git(project, "add", "b.txt");
  write(project, "b.txt", "staged and more\n");
  fs.rmSync(path.join(project, "gone.txt"));
  write(project, "new/\u00fcmlaut.txt", "new\n");
  fs.symlinkSync("a.txt", path.join(project, "link"));
  write(project, "server.pem", PEM);
  write(project, ".env", "KEY=1\n");
  write(project, "local/settings.json", "{}\n");
  write(project, "app.log", "log\n");
  write(project, "node_modules/x/index.js", "1\n");
  write(path.join(project, "libs", "core"), "core.js", "2\n");
  const before = stateOf(project);

  const r = await b.go();
  assert.deepEqual([r.status, r.body.state], [200, "building"], JSON.stringify(r.body));
  const { copy, dir } = await b.ready();
  assert.equal(copy.error, "");
  assert.equal(b.now().instance, `machine-${copy.id}`);
  assert.equal(stateOf(project), before);

  assert.match(copy.root, /copies\/shop\/new-cart-[a-z0-9]{6}$/);
  assert.equal(git(dir, "status", "--porcelain"), git(project, "status", "--porcelain").split("\n").filter((l) => !l.includes("server.pem")).join("\n"));
  for (const name of ["a.txt", "b.txt", "new/\u00fcmlaut.txt", "libs/core/core.js", ".env"]) assert.equal(read(dir, name), read(project, name), name);
  assert.equal(fs.readlinkSync(path.join(dir, "link")), "a.txt");
  assert.equal(git(dir, "show", ":b.txt"), "staged");
  assert.deepEqual(git(dir, "for-each-ref", "--format=%(refname)").split("\n"), ["refs/heads/feature/x", "refs/heads/main", "refs/heads/work", "refs/tags/v1"]);
  assert.equal(git(dir, "branch", "--show-current"), "work");
  assert.equal(git(dir, "config", "remote.origin.url"), "https://example.invalid/shop.git");
  assert.throws(() => git(dir, "config", "http.extraheader"));
  for (const name of ["server.pem", "local", "app.log", "node_modules", "hooked", "gone.txt", ".git/hooks"]) assert.equal(fs.existsSync(path.join(dir, name)), false, name);
  const notes = copy.about.notes.map((n) => [n.kind, n.repo, n.path, n.reason].filter(Boolean).join(" ")).sort();
  assert.deepEqual(notes, ["extra app.log", "extra local/settings.json", "extra server.pem", "left-out server.pem secret"]);
}));

test("a change of the same size in the same moment as the last look at the index goes along", () => withProject(async (b) => {
  newRepo(b.project, { "a.txt": "one\n" });
  git(b.project, "config", "core.trustctime", "false");
  const file = path.join(b.project, "a.txt"), index = path.join(b.project, ".git", "index");
  const then = 1_700_000_000;
  fs.utimesSync(file, then, then);
  git(b.project, "update-index", "--refresh");
  fs.utimesSync(index, then, then);
  write(b.project, "a.txt", "two\n");
  fs.utimesSync(file, then, then);
  await b.go();
  const { dir, copy } = await b.ready();
  assert.equal(copy.error, "");
  assert.equal(read(dir, "a.txt"), "two\n");
  assert.equal(git(dir, "status", "--porcelain"), "M a.txt");
}));

test("a machine that writes its paths in another way gets the same copy and gives the same work back", () => withProject(async (b) => {
  newRepo(b.project, { "a.txt": "one\n" });
  newRepo(path.join(b.project, "libs", "core"), { "core.js": "1\n" });
  write(b.project, ".env", "KEY=1\n");
  await b.go();
  const { copy, dir } = await b.ready();
  assert.equal(copy.error, "");
  assert.match(copy.root, /^C:\\cbase-fake\\copies\\shop\\new-cart-[a-z0-9]{6}$/);
  assert.deepEqual([read(dir, "a.txt"), read(dir, "libs/core/core.js"), read(dir, ".env")], ["one\n", "1\n", "KEY=1\n"]);
  write(dir, "libs/core/core.js", "2\n");
  const r = await b.fetchNow();
  assert.deepEqual(r.body.branches.map((x) => [x.repo, x.open]), [["libs/core", true]], JSON.stringify(r.body));
}, { paths: "win32" }));

test("the content of large files the server has goes along and comes back; what nobody has is named", () => withProject(async (b) => {
  const pointer = (text) => { const oid = crypto.createHash("sha256").update(text).digest("hex"); return { oid, text: `version https://git-lfs.github.com/spec/v1\noid sha256:${oid}\nsize ${text.length}\n` }; };
  const keep = (dir, { oid }, text) => write(dir, `.git/lfs/objects/${oid.slice(0, 2)}/${oid.slice(2, 4)}/${oid}`, text);
  const has = (dir, { oid }) => fs.existsSync(path.join(dir, `.git/lfs/objects/${oid.slice(0, 2)}/${oid.slice(2, 4)}/${oid}`));
  const here = pointer("here"), nowhere = pointer("nowhere"), made = pointer("made there");
  newRepo(b.project, { "here.bin": here.text, "nowhere.bin": nowhere.text });
  keep(b.project, here, "here");
  await b.go();
  const { copy, dir } = await b.ready();
  assert.equal(copy.error, "");
  assert.deepEqual([has(dir, here), has(dir, nowhere)], [true, false]);
  assert.ok(copy.about.notes.some((n) => n.kind === "pointer" && n.path === "nowhere.bin"));
  write(dir, "made.bin", made.text);
  keep(dir, made, "made there");
  assert.equal((await b.fetchNow()).status, 200);
  assert.equal(has(b.project, made), true);
}));

test("a project in its container: git runs there on the way out and on the way back, and a container that is not ready is waited for", async () => {
  const docker = await fakeDocker();
  const own = { CBASE_CONTAINER: "1", CBASE_DIND: "1", CBASE_DOCKER_BIN: docker.bin };
  const before = Object.fromEntries(Object.keys(own).map((k) => [k, process.env[k]]));
  Object.assign(process.env, own);
  try {
    await withProject(async (b) => {
      const name = `cbase-p-${PROJECT}`;
      execFileSync(docker.bin, ["run", "-d", "--name", name, "cbase-projectbox:test"], { env: { ...process.env, ...docker.env } });
      store.createProjectInstance({ projectId: PROJECT, state: "ready", convertedAt: Date.now(), containerId: name, ip: "127.0.0.1" });
      newRepo(b.project, { "a.txt": "1\n" });
      const programs = () => docker.calls({ daemon: "host" }).filter((c) => c.args[0] === "exec" && c.args.includes(PROGRAM)).length;
      let asked = 0;
      setProjectLock((chatId, purpose, o) => { if (o?.inContainer && asked++ < 2) return { kind: "wait", reason: "start", state: "start", projectId: PROJECT, text: "starting" }; return null; });
      await b.go();
      const { copy, dir } = await b.ready();
      assert.equal(copy.error, "");
      assert.ok(asked >= 3, "it waited");
      const out = programs();
      assert.ok(out >= 3, `look, pack and send in the container: ${out}`);
      write(dir, "a.txt", "2\n");
      assert.equal((await b.fetchNow()).body.branches.length, 1);
      assert.ok(programs() >= out + 4, "haves, had, take and settle too");
      setProjectLock(() => ({ kind: "error", reason: "error", state: "error", projectId: PROJECT, text: "the container is broken" }));
      const no = await b.fetchNow();
      assert.deepEqual([no.status, no.body.code, no.body.error], [409, "PROJECT_NOT_READY", "the container is broken"]);
    });
  } finally {
    setProjectLock(projectLock);
    for (const [k, v] of Object.entries(before)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
    await docker.cleanUp();
  }
});
