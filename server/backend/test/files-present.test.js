// `POST …/files/present {dir, paths}` → `{ present }`: which files an upload would replace, asked by web and iOS before they send one. Both levels here, a copy in
// its container in files-in-copy.test.js (2), a connected machine in machine-files.test.js.
//   (1) hidden files count (`.git`, which the tree leaves out), a link as what it leads to; a folder, a missing one and a file in the way of a folder do not
//   (2) what it says is what an upload would replace: the same paths, the same refusals
//   (3) what cannot be asked is an error, never "not there"
//
// COUNTER-TESTS (one change each, shown red once): files.js `filesPresent`: `.git` left out / lstat instead of stat / a folder counted ⇒ (1);
// `uploadTarget` without its check of ".." ⇒ (2); every error counted as missing ⇒ (3); devtools/code-route.js: the branch dropped ⇒ (1)
//
// Run:  node --test server/backend/test/files-present.test.js
import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import path from "node:path";
import { json, makeProject, makeWorkspace, withServer } from "./server-harness.mjs";
import { filesPresent } from "../electron/server/files.js";
import { realRoots } from "../electron/server/runtime/real-path.js";

const create = (root, rel, content = "mine") => { const abs = path.join(root, rel); fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.writeFileSync(abs, content); };
const ask = (base, route, what, body) => json(`${base}${route}/${what}`, { method: "POST", body: JSON.stringify(body) });
const PATHS = ["repo/a.txt", "repo/.git/HEAD", "repo/new.txt", "repo/link.txt", "repo/dead.txt", "repo/sub", "gone/x.txt", "repo/a.txt/x"];

test("(1)(2) what is there, hidden files with it, on both levels; and what an upload refuses is refused", () => withServer(async ({ base, wsPath, projPath }) => {
  for (const f of ["repo/a.txt", "repo/.git/HEAD", "repo/sub/x"]) create(projPath, f);
  fs.symlinkSync("a.txt", path.join(projPath, "repo", "link.txt"));
  fs.symlinkSync("nowhere", path.join(projPath, "repo", "dead.txt"));
  const ws = await makeWorkspace(base, "Present", wsPath), proj = await makeProject(base, ws.id, projPath, "Shop");
  const there = ["repo/a.txt", "repo/.git/HEAD", "repo/link.txt"], under = path.relative(wsPath, projPath);
  for (const [route, dir] of [[`/api/projects/${proj.id}`, ""], [`/api/workspaces/${ws.id}`, under]]) {
    const r = await ask(base, route, "files/present", { dir, paths: PATHS });
    assert.deepEqual([r.status, r.body], [200, { present: there }], route);
    assert.deepEqual((await ask(base, route, "files/present", { dir })).body, { present: [] });
    for (const bad of ["../a.txt", "/a.txt", "x/../a.txt", ""]) {
      const [asked, sent] = [await ask(base, route, "files/present", { dir, paths: [bad] }), await ask(base, route, "upload", { dir, files: [{ path: bad, dataB64: "" }] })];
      assert.deepEqual([asked.status, asked.body.error], [400, sent.body.error], `${route} ${bad}`);
    }
  }
  // Behind the roots of a project, as the routes read it: the same, and a link that leads out is an error, as for the write.
  const limit = () => realRoots([projPath]);
  assert.deepEqual(filesPresent(projPath, { paths: PATHS }, { limit }).present, there);
  create(wsPath, "outside.txt");
  fs.symlinkSync(path.join(wsPath, "outside.txt"), path.join(projPath, "out.txt"));
  assert.throws(() => filesPresent(projPath, { paths: ["out.txt"] }, { limit }), { code: "EOUTSIDE" });
}));

test("(3) what cannot be asked is an error", { skip: process.getuid?.() === 0 && "root may read everything" }, () => withServer(async ({ base, wsPath, projPath }) => {
  create(projPath, "closed/a.txt");
  const ws = await makeWorkspace(base, "Closed", wsPath), proj = await makeProject(base, ws.id, projPath, "Shop");
  fs.chmodSync(path.join(projPath, "closed"), 0);
  try { assert.equal((await ask(base, `/api/projects/${proj.id}`, "files/present", { paths: ["closed/a.txt"] })).status, 400); }
  finally { fs.chmodSync(path.join(projPath, "closed"), 0o700); }
}));
