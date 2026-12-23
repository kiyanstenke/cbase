// The import of the folder PROJECT_INFORMATION into the project context (POST /api/projects/:id/context/import-folders →
// files.js entriesBelow, readTextBelow). Whoever can write the project folder decides what lies there, so:
//
//   (1) Every regular file becomes an entry, in the order of the tree, dot files stay silent, a second import skips what is there.
//   (2) A link is never followed — not to a file, not to a folder, not inside the project, not as the folder itself — and a special
//       file (FIFO) is never opened. Both stand under "skipped" with the reason, a file over 2 MB likewise.
//   (3) What was a regular file in the listing and is a link or a FIFO when it is read gives nothing away either: the check is on
//       the opened descriptor.
//   (4) A folder that cannot be read is not an empty one: below PROJECT_INFORMATION it stands under "skipped", PROJECT_INFORMATION itself
//       is an error, and then nothing has been imported.
// For a project in its own container: engine-in-project.test.js (C).
//
// COUNTER-TESTS (each shown red, then restored): the route with its walk over readdirSync/readFileSync (the old state) => (2) red: the
//   content behind the links is imported, a link to a folder or without a target ends the import with 500, a FIFO stops the backend;
//   files.js readTextBelow with fs.readFileSync(abs) => (3) red; files.js entriesBelow without `onError` => (4) red (200, both folders look empty).
//
// Run: node --test server/backend/test/context-import-folders.test.js
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { entriesBelow, readTextBelow } from "../electron/server/files.js";
import { T } from "../electron/server/i18n.js";
import { ok as json, makeWorkspace, withServer } from "./server-harness.mjs";

const put = (root, rel, content) => { const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, content); };

test("(1)(2) regular files are imported in order; links, special and large files are skipped with the reason", { timeout: 60_000 }, async () => {
  await withServer(async ({ base, wsPath }) => {
    const ws = await makeWorkspace(base, "CI", wsPath);
    const dir = path.join(wsPath, "shop");
    const outside = path.join(wsPath, "outside");
    put(outside, "secret.md", "# OUTSIDE-SECRET\n");
    const I = path.join(dir, "PROJECT_INFORMATION");
    put(I, "b.md", "# Bravo\ntext");
    put(I, "a/z.md", "# Zulu");
    put(I, "a/c.md", "# Charlie");
    put(I, ".hidden", "no");
    put(I, "big.md", "x".repeat(2_000_001));
    fs.symlinkSync(path.join(outside, "secret.md"), path.join(I, "note.md"));
    fs.symlinkSync(outside, path.join(I, "folder"));
    fs.symlinkSync("b.md", path.join(I, "inside.md"));
    fs.symlinkSync("nowhere", path.join(I, "dead.md"));
    execFileSync("mkfifo", [path.join(I, "pipe.md")]);
    fs.symlinkSync(outside, path.join(dir, "PROJECT-INFORMATION"));
    const proj = await json(`${base}/api/workspaces/${ws.id}/projects`, { method: "POST", body: JSON.stringify({ name: "shop", path: dir }) });
    const run = () => json(`${base}/api/projects/${proj.id}/context/import-folders`, { method: "POST" });

    const r = await run();
    const I0 = "PROJECT_INFORMATION";
    assert.deepEqual(r.imported, [`${I0}/a/c.md`, `${I0}/a/z.md`, `${I0}/b.md`]);
    const LINK = T("link, not followed");
    const left = [
      `${I0}/big.md (${T("too large")})`, `${I0}/dead.md (${LINK})`, `${I0}/folder (${LINK})`, `${I0}/inside.md (${LINK})`,
      `${I0}/note.md (${LINK})`, `${I0}/pipe.md (${T("not a regular file")})`, `PROJECT-INFORMATION (${LINK})`,
    ];
    assert.deepEqual(r.skipped, left);
    const entries = await json(`${base}/api/projects/${proj.id}/context`);
    assert.ok(!JSON.stringify(entries).includes("OUTSIDE-SECRET"), "nothing from outside in the project context");
    assert.ok(JSON.stringify(entries).includes("Bravo"));

    const again = await run();
    assert.deepEqual(again.imported, []);
    assert.deepEqual(again.skipped, [...left, ...r.imported.map((f) => `${f} (${T("exists already")})`)], "what is already there comes last");
  });
});

test("(4) an unreadable folder is named, an unreadable PROJECT_INFORMATION is an error before anything is imported", { timeout: 60_000 }, async () => {
  await withServer(async ({ base, wsPath }) => {
    const ws = await makeWorkspace(base, "CU", wsPath);
    const dir = path.join(wsPath, "shop");
    put(dir, "PROJECT_INFORMATION/a.md", "# A");
    put(dir, "PROJECT_INFORMATION/closed/b.md", "# B");
    put(dir, "PROJECT-INFORMATION/c.md", "# C");
    const proj = await json(`${base}/api/workspaces/${ws.id}/projects`, { method: "POST", body: JSON.stringify({ name: "shop", path: dir }) });
    const url = `${base}/api/projects/${proj.id}/context/import-folders`;
    const closed = [path.join(dir, "PROJECT_INFORMATION", "closed"), path.join(dir, "PROJECT-INFORMATION")];
    try {
      for (const c of closed) fs.chmodSync(c, 0o000);
      const refused = await fetch(url, { method: "POST" });
      assert.equal(refused.status, 400);
      assert.equal((await refused.json()).error, T`Folder not readable: ${"PROJECT-INFORMATION"}`);
      assert.deepEqual(await json(`${base}/api/projects/${proj.id}/context`), [], "nothing half done");
      fs.chmodSync(closed[1], 0o755);
      assert.deepEqual(await json(url, { method: "POST" }), {
        imported: ["PROJECT_INFORMATION/a.md", "PROJECT-INFORMATION/c.md"], skipped: [`PROJECT_INFORMATION/closed (${T("not readable")})`],
      });
    } finally { for (const c of closed) fs.chmodSync(c, 0o755); }
  });
});

test("(3) a file swapped after the listing is checked at the opened descriptor", { timeout: 60_000 }, () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-import-"));
  try {
    const dir = path.join(root, "project");
    put(root, "outside/secret.md", "OUTSIDE-SECRET");
    put(root, "outside/deep/x.md", "OUTSIDE-SECRET");
    for (const f of ["link.md", "pipe.md", "deep/x.md", "ok.md"]) put(dir, `INFO/${f}`, "inside");
    assert.deepEqual(entriesBelow(dir, "INFO").map((e) => [e.rel, e.kind]), [["INFO/deep/x.md", "file"], ["INFO/link.md", "file"], ["INFO/ok.md", "file"], ["INFO/pipe.md", "file"]]);
    assert.deepEqual(entriesBelow(dir, "MISSING"), []);
    const swap = (rel, make) => { fs.rmSync(path.join(dir, rel), { recursive: true }); make(path.join(dir, rel)); };
    swap("INFO/link.md", (p) => fs.symlinkSync(path.join(root, "outside/secret.md"), p));
    swap("INFO/deep", (p) => fs.symlinkSync(path.join(root, "outside/deep"), p)); // a folder on the way
    swap("INFO/pipe.md", (p) => execFileSync("mkfifo", [p]));
    const o = { maxBytes: 100 };
    assert.throws(() => readTextBelow(dir, "INFO/link.md", o), { code: "EOUTSIDE" });
    assert.throws(() => readTextBelow(dir, "INFO/deep/x.md", o), { code: "EOUTSIDE" });
    assert.throws(() => readTextBelow(dir, "INFO/pipe.md", o), { code: "ENOFILE" });
    assert.throws(() => readTextBelow(dir, "INFO/ok.md", { maxBytes: 3 }), { code: "ETOOLARGE" });
    assert.equal(readTextBelow(dir, "INFO/ok.md", o), "inside");
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
