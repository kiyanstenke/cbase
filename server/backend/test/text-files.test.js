// Text files: what is not valid UTF-8 is never written back changed, and a write replaces exactly the content its change was computed
// on (runtime/text-bytes.js; the ways: runtime/text-file.js, files.js, providers/tool-runtime.js, runtime/fileAccess.js).
//   (1) The rule itself: strict decoding, BOM and CRLF stay, half a surrogate pair is refused.
//   (2) replaceContent: compare, write, cut on ONE descriptor in this order; a failing write puts the old bytes back.
//   (3) The writers, plain and with an area: Latin-1 refused byte for byte, a BOM/CRLF file changed only at the place of the change, a
//       refused write creates nothing, inode and mode stay.
//   (4) The model's tools (Edit, MultiEdit, NotebookEdit, Write, Read) refuse a Latin-1 file with a message that says why.
//   (5) The editor's routes: `notUtf8` without `sha`, saving 400 NOT_UTF8; the workspace's settings file likewise.
//   (6) The editor's write compares and writes in one step: an agent that writes right after the comparison does not lose its text.
//   (7) The program in a copy's container: the same refusal, the same comparison.
//   (8) An editor sends every line with ONE ending: in a file with mixed ones the lines it did not touch keep theirs — the rule itself,
//       the editor's routes (the answered checksum is that of the file), the program of a copy.
//   (9) A hunk of a Latin-1 file is not staged from the shown diff (git.js gitApply): it would enter the index with replacement characters.
// COUNTER-TESTS (each shown red once):
//   text-bytes.js decodeText with `buf.toString("utf8")`                                    => (1)(3)(4)(7) red
//   text-file.js onlyOverText without its throw                                             => (4)(5) red
//   replaceContent cutting to 0 before writing                                              => (2) red
//   code-route.js reading for the comparison first and writing afterwards (the old way)     => (6) red
//   fileAccess.js write without `onlyOverText`                                              => (7) red
//   keepLineEndings without the step for a lone CR before a blank line                       => (8) red
//   keepLineEndings answering `data`                                                        => (8) red
//   files.js answering the checksum of what was sent                                        => (8) red
//   fileAccess.js write ignoring its option `keepLineEndings`                               => (8) red
//   git.js gitApply without the refusal                                                     => (9) red
// Run alone (from server/backend): CBASE_EMBED_OFFLINE=1 node --test test/text-files.test.js
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { gitApply, gitDiff } from "../electron/server/git.js";
import { runBuiltinTool } from "../electron/server/providers/tool-runtime.js";
import { CORES, PROGRAM } from "../electron/server/runtime/fileAccess.js";
import { realRoots } from "../electron/server/runtime/real-path.js";
import { decodeText, encodeText, isUtf8, keepLineEndings, replaceContent } from "../electron/server/runtime/text-bytes.js";
import { editTextFile, onlyOverText, replaceTextFile } from "../electron/server/runtime/text-file.js";
import { json, makeProject, makeWorkspace, withServer } from "./server-harness.mjs";

const LATIN1 = Buffer.from("name = M\xfcller\nport = 1\n", "latin1");
const sha = (b) => crypto.createHash("sha256").update(b).digest("hex");
const notUtf8 = (e) => e.code === "ENOTUTF8" && /not UTF-8/.test(e.message);
function withFolder(fn) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cbase-text-files-")));
  const end = () => fs.rmSync(root, { recursive: true, force: true });
  let r;
  try { r = fn(root); } catch (e) { end(); throw e; }
  return typeof r?.then === "function" ? r.finally(end) : end();
}
const file = (root, name, content) => { const p = path.join(root, name); fs.writeFileSync(p, content); return p; };

test("(1) strict decoding: Latin-1 throws, BOM and CRLF survive the way there and back, half a surrogate pair is refused", () => {
  assert.throws(() => decodeText(LATIN1, "a.ini"), (e) => notUtf8(e) && e.message.includes("a.ini"));
  assert.equal(isUtf8(LATIN1), false);
  const bom = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from("a\r\nb\u00fc\n")]);
  assert.equal(decodeText(bom), "\ufeffa\r\nb\u00fc\n");
  assert.deepEqual(encodeText(decodeText(bom)), bom);
  assert.throws(() => encodeText("x\ud83d"), (e) => e.code === "ENOTUTF8");
});

test("(2) replaceContent: compare, write, cut — in this order on one descriptor; a write that fails puts the old bytes back", () => withFolder((root) => {
  const p = file(root, "a.txt", "0123456789");
  const steps = [];
  const fake = { readFileSync: (fd) => { steps.push("read"); return fs.readFileSync(fd); }, writeSync: (...a) => { steps.push("write"); return fs.writeSync(...a); }, ftruncateSync: (fd, n) => { steps.push(`cut ${n}`); fs.ftruncateSync(fd, n); } };
  let fd = fs.openSync(p, "r+");
  try { replaceContent(fake, fd, (old) => { steps.push(`compare ${old}`); return Buffer.from("new"); }); } finally { fs.closeSync(fd); }
  assert.deepEqual(steps, ["read", "compare 0123456789", "write", "cut 3"]);
  assert.equal(fs.readFileSync(p, "utf8"), "new");
  // The disk is full after two bytes.
  let n = 0;
  const full = { ...fs, readFileSync: fs.readFileSync, ftruncateSync: fs.ftruncateSync, writeSync: (d, buf, off, len, pos) => {
    n += 1;
    if (n === 1) return fs.writeSync(d, buf, off, 2, pos);
    if (n === 2) throw Object.assign(new Error("full"), { code: "ENOSPC" });
    return fs.writeSync(d, buf, off, len, pos);
  } };
  fd = fs.openSync(p, "r+");
  try { assert.throws(() => replaceContent(full, fd, () => Buffer.from("something longer")), (e) => e.code === "ENOSPC"); } finally { fs.closeSync(fd); }
  assert.equal(fs.readFileSync(p, "utf8"), "new", "the old content stands again");
}));

test("(3) the writers, plain and with an area: Latin-1 refused, the rest of a BOM/CRLF file untouched, inode and mode stay", () => withFolder((root) => {
  for (const area of [null, realRoots([root], [root])]) {
    const p = file(root, "latin.ini", LATIN1);
    assert.throws(() => editTextFile(p, area, (t) => t.replace("port = 1", "port = 2")), notUtf8);
    assert.throws(() => replaceTextFile(p, area, Buffer.from("x"), onlyOverText(p)), notUtf8);
    assert.deepEqual(fs.readFileSync(p), LATIN1, "not a byte changed");
    const q = file(root, "windows.txt", "\ufeffone\r\ntwo\r\n");
    fs.chmodSync(q, 0o755);
    const before = fs.statSync(q);
    editTextFile(q, area, (t) => t.replace("two", "2"));
    assert.deepEqual(fs.readFileSync(q), Buffer.from("\ufeffone\r\n2\r\n"));
    assert.deepEqual([fs.statSync(q).ino, fs.statSync(q).mode], [before.ino, before.mode]);
    // Missing: only with `create`, then with its folders; a judge that says no leaves the content.
    const f = path.join(root, area ? "with" : "without", "deep.txt");
    assert.throws(() => replaceTextFile(f, area, Buffer.from("x"), null), (e) => e.code === "ENOENT");
    assert.equal(fs.existsSync(path.dirname(f)), false);
    replaceTextFile(f, area, Buffer.from("new"), onlyOverText(f), { create: true });
    assert.throws(() => replaceTextFile(f, area, Buffer.from("other"), () => { throw new Error("no"); }, { create: true }), /no/);
    assert.equal(fs.readFileSync(f, "utf8"), "new");
    // A link without a target: the file arises at its target, in the area judged like any other.
    const l = path.join(root, area ? "link-with" : "link-without");
    fs.symlinkSync(`${l}-target`, l);
    replaceTextFile(l, area, Buffer.from("through"), onlyOverText(l), { create: true });
    assert.equal(fs.readFileSync(`${l}-target`, "utf8"), "through");
  }
}));

test("(4) the model's tools refuse a Latin-1 file and say why; Read names it", () => withFolder(async (root) => {
  const ctx = { cwd: root, addDirs: [], env: process.env };
  const p = file(root, "latin.ini", LATIN1);
  const nb = file(root, "latin.ipynb", Buffer.from('{"cells":[{"cell_type":"code","source":["M\xfcller"]}]}', "latin1"));
  const nbBefore = fs.readFileSync(nb);
  const calls = [
    ["Edit", { file_path: p, old_string: "port = 1", new_string: "port = 2" }],
    ["MultiEdit", { file_path: p, edits: [{ old_string: "port = 1", new_string: "port = 2" }] }],
    ["Write", { file_path: p, content: "name = M\ufffdller\nport = 2\n" }],
    ["NotebookEdit", { notebook_path: nb, cell_number: 0, new_source: "x" }],
  ];
  for (const [name, args] of calls) {
    const r = await runBuiltinTool(name, args, ctx);
    assert.equal(r.isError, true, name);
    assert.match(r.content, /not UTF-8 text.*nothing written/, name);
  }
  assert.deepEqual(fs.readFileSync(p), LATIN1);
  assert.deepEqual(fs.readFileSync(nb), nbBefore);
  const r = await runBuiltinTool("Read", { file_path: p }, ctx);
  assert.match(r.content, /port = 1[\s\S]*not UTF-8/);
  const good = file(root, "good.txt", "M\u00fcller\n");
  assert.doesNotMatch((await runBuiltinTool("Read", { file_path: good }, ctx)).content, /UTF-8/);
}));

const write = (url, body) => json(url, { method: "PUT", body: JSON.stringify(body) });

test("(5) the editor's routes: a Latin-1 file is shown with `notUtf8` and without `sha`, saving it answers 400 NOT_UTF8 — on both levels", async () => {
  await withServer(async ({ base, wsPath, projPath }) => {
    const ws = await makeWorkspace(base, "Text", wsPath);
    const proj = await makeProject(base, ws.id, projPath, "Till");
    for (const [route, root] of [[`${base}/api/projects/${proj.id}`, projPath], [`${base}/api/workspaces/${ws.id}`, wsPath]]) {
      const p = file(root, "latin.ini", LATIN1);
      const r = await json(`${route}/files/read?path=latin.ini`);
      assert.deepEqual([r.status, r.body.notUtf8, "sha" in r.body, r.body.content], [200, true, false, "name = M\ufffdller\nport = 1\n"]);
      const w = await write(`${route}/files/write`, { path: "latin.ini", content: r.body.content.replace("1", "2") });
      assert.deepEqual([w.status, w.body.code], [400, "NOT_UTF8"], JSON.stringify(w.body));
      // With the checksum of the shown text (an editor opened before this rule) it is no longer that state.
      const old = await write(`${route}/files/write`, { path: "latin.ini", content: "x", base: sha(Buffer.from(r.body.content)) });
      assert.deepEqual([old.status, old.body.code, old.body.current], [409, "CHANGED", null]);
      assert.deepEqual(fs.readFileSync(p), LATIN1);
    }
    // The workspace's settings file goes the same way.
    const settings = path.join(wsPath, ".claude", "settings.json");
    const put = (content) => write(`${base}/api/workspaces/${ws.id}/settings-json`, { content });
    assert.equal((await put('{"a":1}')).status, 200);
    assert.equal(fs.readFileSync(settings, "utf8"), '{"a":1}\n');
    const foreign = Buffer.from('{"a":"M\xfcller"}\n', "latin1");
    fs.writeFileSync(settings, foreign);
    assert.equal((await put('{"a":"M\ufffdller"}')).status, 400);
    assert.deepEqual(fs.readFileSync(settings), foreign);
  });
});

test("(6) the editor's write is one step: an agent writing right after the comparison keeps its text", async () => {
  await withServer(async ({ base, wsPath, projPath }) => {
    const ws = await makeWorkspace(base, "Step", wsPath);
    const proj = await makeProject(base, ws.id, projPath, "Till");
    const p = file(projPath, "a.txt", "read\n");
    const ino = fs.statSync(p).ino;
    // The first time the server has read the file for this request, an agent's write is due at the next chance the event loop gives.
    const real = fs.readFileSync;
    let due = true;
    fs.readFileSync = (what, ...rest) => {
      const r = real(what, ...rest);
      const own = what === p || (typeof what === "number" && fs.fstatSync(what).ino === ino);
      if (own && due) { due = false; queueMicrotask(() => fs.writeFileSync(p, "the agent's\n")); }
      return r;
    };
    let w;
    try { w = await write(`${base}/api/projects/${proj.id}/files/write`, { path: "a.txt", content: "the person's\n", base: sha("read\n") }); }
    finally { fs.readFileSync = real; }
    assert.equal(due, false, "the server read the file");
    assert.equal(w.status, 200, JSON.stringify(w.body));
    assert.equal(fs.readFileSync(p, "utf8"), "the agent's\n", "the agent wrote after the person — its text must not be gone");
  });
});

test("(7) the program of a copy: Latin-1 refused, compared and written through one descriptor", () => withFolder((root) => {
  const inB = (o, p, data) => { try { return { ok: true, ...CORES.programCore(fs, path, crypto, "write", o, [p], () => data) }; } catch (e) { return { ok: false, code: e.code, message: e.message }; } };
  const program = (o, p, data) => JSON.parse(execFileSync(process.execPath, ["-e", PROGRAM, "--", "write", JSON.stringify({ bytes: Buffer.byteLength(data), ...o }), p], { input: data, encoding: "utf8" }));
  for (const run of [inB, program]) {
    const p = file(root, "latin.ini", LATIN1);
    const r = run({ onlyOverText: true }, p, Buffer.from("x"));
    assert.deepEqual([r.ok, r.code], [false, "ENOTUTF8"], JSON.stringify(r));
    assert.equal(run({ expect: sha("other") }, p, Buffer.from("x")).code, "ECONFLICT");
    assert.deepEqual(fs.readFileSync(p), LATIN1);
    assert.equal(run({ expect: sha(LATIN1) }, p, Buffer.from("short")).sha256, sha("short"));
    assert.equal(fs.readFileSync(p, "utf8"), "short");
    assert.equal(run({ onlyOverText: true }, path.join(root, "new", run.name), Buffer.from("y")).ok, true, "a missing file arises with its folder");
    assert.equal(run({ expect: null }, p, Buffer.from("z")).code, "ECONFLICT", "expect null: the file must not exist");
  }
}));

const MIXED = "one\r\ntwo\nthree\r\nfour\nfive\r\n"; // the majority is CRLF: an editor sends every line with it
const SENT = "one\r\ntwo\r\nnew\r\nTHREE\r\nfour\r\nfive\r\n", KEPT = "one\r\ntwo\nnew\r\nTHREE\r\nfour\nfive\r\n";
test("(8) mixed line endings: the lines an editor did not touch keep theirs", async () => {
  const keep = (old, data) => keepLineEndings(Buffer.from(old), Buffer.from(data)).toString();
  for (const [old, sent, kept, why] of [
    [MIXED, SENT, KEPT, "changed and new lines get the ending of the majority"],
    [MIXED, MIXED.replace(/\r?\n/g, "\r\n"), MIXED, "nothing typed: nothing changed"],
    ["a\nb\r\nc\n", "b\nc\nd", "b\r\nc\nd", "a line gone, a last line without an end"],
    ["a\rb\r", "a\nx\nb\n", "a\rx\rb\r", "only CR: no editor sends it back"],
    ["a\r\nb\r\n", "a\nb\n", "a\nb\n", "one ending in the file, another sent: a deliberate change"],
    ["a\nb\n", "a\r\nb\r\n", "a\r\nb\r\n", "the same the other way round"],
    [MIXED, "one\ntwo\r\n", "one\ntwo\r\n", "mixed endings sent: they are meant"],
    [MIXED, "", "", "emptied"],
    ["a\rb\n\nc\n", "a\n\nc\n", "a\n\nc\n", "a CR in front of a blank line would swallow it"],
    ["\u00fc\r\nb\n", "\u00fc\nb!\n", "\u00fc\r\nb!\n", "beyond ASCII"],
  ]) assert.equal(keep(old, sent), kept, why);
  // Every file of up to three lines against every text of up to three lines with one ending: only endings change, never a line.
  const texts = (n) => (n ? texts(n - 1).flatMap((t) => ["", "a"].map((x) => [...t, x])) : [[]]);
  const files = (n) => (n ? files(n - 1).flatMap((f) => ["\n", "\r", "\r\n", "a\n", "a\r", "a\r\n"].map((x) => f + x)) : [""]);
  const lines = (s) => s.replace(/\r\n?/g, "\n");
  for (const old of [1, 2, 3].flatMap(files)) for (const t of [1, 2, 3].flatMap(texts)) for (const end of ["\n", "\r\n"]) {
    const sent = t.map((x) => x + end).join("");
    assert.equal(lines(keep(old, sent)), lines(sent), JSON.stringify([old, sent]));
  }

  await withServer(async ({ base, wsPath, projPath }) => {
    const ws = await makeWorkspace(base, "Ends", wsPath);
    const proj = await makeProject(base, ws.id, projPath, "Till");
    for (const [route, root] of [[`${base}/api/projects/${proj.id}`, projPath], [`${base}/api/workspaces/${ws.id}`, wsPath]]) {
      const p = file(root, "mixed.txt", MIXED);
      const w = await write(`${route}/files/write`, { path: "mixed.txt", content: SENT, base: sha(MIXED) });
      assert.equal(w.status, 200, JSON.stringify(w.body));
      assert.equal(fs.readFileSync(p, "utf8"), KEPT);
      assert.deepEqual([w.body.sha, w.body.size], [sha(KEPT), Buffer.byteLength(KEPT)], "the next save starts from what stands there");
      assert.equal((await write(`${route}/files/write`, { path: "mixed.txt", content: SENT, base: w.body.sha })).status, 200);
    }
  });

  withFolder((root) => {
    const p = file(root, "mixed.txt", MIXED);
    const program = (o, data) => JSON.parse(execFileSync(process.execPath, ["-e", PROGRAM, "--", "write", JSON.stringify({ bytes: Buffer.byteLength(data), ...o }), p], { input: data, encoding: "utf8" }));
    assert.equal(program({ expect: sha(MIXED), keepLineEndings: true }, SENT).sha256, sha(KEPT));
    assert.equal(fs.readFileSync(p, "utf8"), KEPT);
    assert.equal(program({ expect: sha(KEPT) }, SENT).sha256, sha(SENT), "whoever does not ask for it writes exactly what it sends");
  });
});

test("(9) a hunk of a Latin-1 file is not staged from the diff as it was shown", () => withFolder(async (root) => {
  const g = (...a) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...a], { cwd: root, encoding: "utf8" });
  g("init", "-q");
  file(root, "a.txt", "one\n"); g("add", "."); g("commit", "-qm", "x");
  file(root, "a.txt", Buffer.from("one\nM\xfcller\n", "latin1"));
  const { diff } = await gitDiff(root, "", "a.txt");
  assert.match(diff, /^\+M\ufffdller$/m);
  await assert.rejects(gitApply(root, "", diff), /UTF-8/);
  assert.equal(g("diff", "--cached", "--name-only"), "", "nothing reached the index");
}));
