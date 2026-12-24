// Files that change on disk beside a running language server (lsp/disk.js, lsp/actions.js diskLook, lsp/limit.js checkClosed), against the
// fake server: with `closed` it reads files of the project itself, once, and then answers from that text until it is told — what
// basedpyright does. `deaf` ignores the notification. The fake server takes files in as slowly as the real ones; what cbase does about that
// (lsp/reach.js) is in lsp-reach.test.js.
//   (1) references: lines that moved, a file created, a file deleted — each known before the answer; nothing changed, nothing reported
//   (2) a disk document an agent changed with its own tools: the next references compute on the new text
//   (3) rename by an agent: told in time it writes the right places; a deaf server gets 409, NO file is written, the next try works
//   (4) the same for the editor's edit
//   (5) without a name to compare only the stamp counts: moved, or not covered => 409; as told => through
//   (6) cbase writes a file itself (PUT /files/write): the server knows without any further request to the language service
//   (7) the look: node_modules, ignored files and virtual environments stay out, both walks in B and the one for a copy agree; a list cut by
//       a cap is never read as "deleted"; an unreadable root throws
//   (8) a folder named `..foo` lies inside, the folder above and a file beside it do not
// Counter-tests (one sabotage each, whole file run): compare() without the note => (1) (3) (4) (6) red; diskLook without diskReconcile => (2)
// red; writeEdit without checkClosed => (3) red; editForEditor without checkClosed => (4) red; codeRoute without folderTouched => (6) red;
// the deleted branch without `!now.clipped` => (7) red; relativeUnder with startsWith("..") => (8) red; relativeUnder without `rel === ".."` => (8) red.
//
// Run (from server/backend/): node --test test/lsp-disk.test.js
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { setLspTable } from "../electron/server/lsp/table.js";
import { endAllSessions, runningSession } from "../electron/server/lsp/sessions.js";
import { agentAction } from "../electron/server/lsp/agents.js";
import { checkClosed } from "../electron/server/lsp/limit.js";
import { SKIP, reportDisk, setLookCaps } from "../electron/server/lsp/disk.js";
import { lspEditorResponse } from "../electron/server/lsp/routes.js";
import { codeRoute } from "../electron/server/devtools/code-route.js";
import { CORES } from "../electron/server/runtime/fileAccess.js";
import { boundedWork } from "../electron/server/runtime/bounded-work.js";
import { relativeUnder } from "../electron/server/lsp/text.js";
import { realRoots } from "../electron/server/runtime/real-path.js";

const FAKE = path.join(path.dirname(fileURLToPath(import.meta.url)), "fake-lsp.mjs");
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cbase-lsp-disk-")));
const LOG = path.join(root, "lsp.jsonl");
const SCENARIO = path.join(root, "scenario.json");
process.env.FAKE_LSP_LOG = LOG;
const scenario = (o) => fs.writeFileSync(SCENARIO, JSON.stringify(o));
scenario({});
setLspTable({ ts: { command: [process.execPath, FAKE, "--scenario", SCENARIO] } });
test.after(() => { endAllSessions("test"); setLspTable(null); fs.rmSync(root, { recursive: true, force: true }); });

let seq = 0;
// A project of its own with a.ts (declares `old`) and b.ts (uses it) — the server reads b.ts itself.
function project({ deaf = false, more = [] } = {}) {
  const id = `p${++seq}`;
  const dir = path.join(root, id);
  fs.mkdirSync(dir);
  const at = (n) => path.join(dir, n);
  fs.writeFileSync(at("a.ts"), "export const old = 1;\n");
  fs.writeFileSync(at("b.ts"), "import { old } from './a';\nconsole.log(old);\n");
  scenario({ closed: ["b.ts", ...more].map(at), deaf });
  const target = { projectId: id, instance: null, root: dir, base: null };
  return {
    dir, at, target,
    agent: (action, file, body = {}) => agentAction(action, { ...target, abs: at(file) }, body),
    editor: (action, body) => lspEditorResponse(action, body, (f) => ({ ...target, base: dir, abs: at(f) })),
    session: () => runningSession(target, "ts"),
    // Two questions about a word b.ts does not have: the server has read b.ts itself then, and cbase never opened it.
    async settled() { for (let i = 0; i < 2; i++) await this.agent("references", "a.ts", { line: 1, column: 1 }); },
  };
}
const OLD = { line: 1, column: 14 };
const MOVED = "// a new first line\nimport { old } from './a';\nconsole.log(old);\n";
const read = (p) => fs.readFileSync(p, "utf8");
const places = (r) => r.locations.map((l) => `${path.basename(l.file)}:${l.range.start.line}`);
// What the look reported - without the "created" that follows the closing of a document opened for one question (lsp/documents.js closeDocument).
const told = (dir) => fs.readFileSync(LOG, "utf8").trim().split("\n").map((z) => JSON.parse(z)).filter((x) => x.m)
  .filter((x, i, all) => x.m === "workspace/didChangeWatchedFiles" && !(all[i - 1]?.m === "textDocument/didClose" && all[i - 1].p.textDocument.uri === x.p.changes?.[0]?.uri))
  .flatMap((x) => x.p.changes || []).filter((c) => c.uri.startsWith(pathToFileURL(dir).href)).map((c) => `${path.basename(c.uri)}:${c.type}`);

test("(1) references: moved lines, a created and a deleted file are known before the answer; nothing changed, nothing reported", async () => {
  const p = project({ more: ["c.ts"] });
  assert.deepEqual(places(await p.agent("references", "a.ts", OLD)), ["a.ts:1", "b.ts:1", "b.ts:2"]);
  await p.agent("references", "a.ts", OLD);
  assert.deepEqual(told(p.dir), [], "nothing changed since the start");
  fs.writeFileSync(p.at("b.ts"), MOVED);
  assert.deepEqual(places(await p.agent("references", "a.ts", OLD)), ["a.ts:1", "b.ts:2", "b.ts:3"]);
  fs.writeFileSync(p.at("c.ts"), "old;\n");
  const r = await p.editor("references", { file: "a.ts", position: { line: 0, character: 13 }, buffer: "w1", version: 1, text: read(p.at("a.ts")) });
  assert.deepEqual(r.body.locations.map((l) => `${l.file}:${l.range.start.line}`), ["a.ts:0", "b.ts:1", "b.ts:2", "c.ts:0"], "the editor waits for the look too");
  fs.rmSync(p.at("b.ts"));
  assert.deepEqual(places(await p.agent("references", "a.ts", OLD)), ["a.ts:1", "c.ts:1"]);
  assert.deepEqual(told(p.dir), ["b.ts:2", "c.ts:1", "b.ts:3"]);
});

test("(2) a disk document changed with an agent's own tools: the next references compute on the new text", async () => {
  const p = project();
  await p.agent("outline", "b.ts"); // b.ts is now a document of the session
  fs.writeFileSync(p.at("b.ts"), MOVED);
  await p.agent("references", "a.ts", OLD);
  assert.equal(p.session().documents.get(pathToFileURL(p.at("b.ts")).href).text, MOVED);
});

test("(3) rename by an agent: told in time it writes the right places; a deaf server gets 409, no file is written, the next try works", async () => {
  const p = project();
  await p.agent("references", "a.ts", OLD);
  fs.writeFileSync(p.at("b.ts"), MOVED);
  assert.deepEqual((await p.agent("rename", "a.ts", { ...OLD, newName: "fresh" })).changed.sort(), [p.at("a.ts"), p.at("b.ts")]);
  assert.equal(read(p.at("b.ts")), MOVED.replaceAll("old", "fresh"));

  const q = project({ deaf: true });
  await q.settled();
  fs.writeFileSync(q.at("b.ts"), MOVED);
  await assert.rejects(q.agent("rename", "a.ts", { ...OLD, newName: "fresh" }), (e) => e.status === 409 && e.body.error.includes(q.at("b.ts")) && !e.body.error.includes(q.at("a.ts")));
  assert.equal(read(q.at("b.ts")), MOVED);
  assert.equal(read(q.at("a.ts")), "export const old = 1;\n", "the file whose place was right is not written either");
  await q.agent("rename", "a.ts", { ...OLD, newName: "fresh" });
  assert.equal(read(q.at("b.ts")), MOVED.replaceAll("old", "fresh"));
});

test("(4) rename in the editor: a deaf server gets 409 and no edit; the next try carries the right places", async () => {
  const p = project({ deaf: true });
  await p.settled();
  const ask = (action, more = {}) => p.editor(action, { file: "a.ts", position: { line: 0, character: 13 }, buffer: "w1", version: 1, text: read(p.at("a.ts")), ...more });
  fs.writeFileSync(p.at("b.ts"), MOVED);
  const no = await ask("rename", { newName: "fresh" });
  assert.equal(no.status, 409);
  assert.equal(no.body.edit, undefined);
  const yes = await ask("rename", { newName: "fresh" });
  assert.equal(yes.status, 200);
  assert.deepEqual(yes.body.edit.changes.find((c) => c.file === "b.ts").edits.map((e) => e.range.start.line), [1, 2]);
});

test("(5) without a name to compare only the stamp counts: moved or not covered => 409, as told => through", async () => {
  const p = project();
  await p.agent("outline", "a.ts");
  const s = p.session();
  const insert = { range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } }, newText: "x" };
  const files = [{ lex: p.at("b.ts"), edits: [insert] }];
  assert.deepEqual([...(await checkClosed(s, p.target, files))], [[p.at("b.ts"), read(p.at("b.ts"))]]);
  fs.writeFileSync(p.at("b.ts"), MOVED);
  await assert.rejects(checkClosed(s, p.target, files), (e) => e.status === 409);
  await reportDisk(s);
  await checkClosed(s, p.target, files);
  fs.mkdirSync(p.at("node_modules"));
  fs.writeFileSync(p.at("node_modules/m.ts"), "x\n");
  await reportDisk(s);
  await assert.rejects(checkClosed(s, p.target, [{ lex: p.at("node_modules/m.ts"), edits: [insert] }]), (e) => e.status === 409, "unknown is not unchanged");
});

test("(6) cbase writes a file itself: the running server knows without a further request to the language service", async () => {
  const p = project();
  await p.agent("references", "a.ts", OLD);
  const req = Object.assign(Readable.from([Buffer.from(JSON.stringify({ path: "b.ts", content: MOVED }))]), { headers: { "content-type": "application/json" }, method: "PUT" });
  let status = 0;
  const res = { writeHead(s) { status = s; return this; }, setHeader() {}, end() {}, on() {} };
  await codeRoute(p.dir, "/files/write", "PUT", req, res, new URL("http://x/files/write"), {});
  assert.equal(status, 200);
  const s = p.session();
  await s.diskTail;
  await s.v.request("workspace/symbol", { query: "" }); // messages are read in order: the note has arrived
  assert.deepEqual(told(p.dir), ["b.ts:2"]);
});

test("(7) the look: what stays out, all walks agree, a cut list never means deleted, an unreadable root throws", async () => {
  const dir = path.join(root, "look");
  const put = (rel, text = "x\n") => { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text); };
  put(".gitignore", "generated/\n*.gen.py\n");
  for (const f of ["a.py", "sub/b.pyi", "sub/c.txt", "d.gen.py", "generated/e.py", "node_modules/f.py", ".venv/lib/g.py", "venv/h.py", "__pycache__/i.py"]) put(f);
  const o = { suffixes: ["py", "pyi"], skip: [...SKIP], maxFiles: 100, maxWalk: 1000 };
  const inCopy = CORES.programCore(fs, path, null, "stamps", o, [dir], null);
  assert.deepEqual(Object.keys(inCopy.files).sort(), ["a.py", "sub/b.pyi"]);
  assert.match(inCopy.files["a.py"], /^f:2:\d/);
  assert.deepEqual(await boundedWork("stamps", { root: dir, o, limited: false, area: null }, { ms: 60_000 }), inCopy);
  const area = realRoots([dir], [dir]);
  assert.deepEqual(await boundedWork("stamps", { root: dir, o, limited: true, area: { roots: [...area], lock: [] } }, { ms: 60_000 }), inCopy);
  assert.equal(CORES.stampsCore(fs, path, dir, { ...o, maxFiles: 1 }).clipped, true);
  await assert.rejects(boundedWork("stamps", { root: path.join(dir, "missing"), o, limited: false, area: null }, { ms: 60_000 }), (e) => e.code === "ENOENT");

  const notes = [];
  const s = { key: "k", language: "python", instance: null, root: dir, startedAt: 0, fresh: new Set(), v: { alive: true, note: (m, p) => notes.push(p) } };
  const all = new Map([...Object.entries(inCopy.files), ["gone.py", "f:1:1"]]);
  s.disk = { files: new Map(all), clipped: true };
  assert.deepEqual(await reportDisk(s), []);
  setLookCaps({ maxFiles: 1 });
  s.disk = { files: new Map(all), clipped: false };
  try { assert.deepEqual(await reportDisk(s), []); } finally { setLookCaps(null); }
  s.disk = { files: new Map(all), clipped: false };
  assert.deepEqual(await reportDisk(s), [{ abs: path.join(dir, "gone.py"), type: 3 }]);
  assert.equal(notes.length, 1);
  s.root = path.join(dir, "missing");
  assert.equal(await reportDisk(s), null, "a failed look is unknown, not \"everything deleted\"");
  s.root = dir; s.disk = null;
  assert.deepEqual((await reportDisk(s)).map((c) => c.type), [2, 2], "without a baseline every file touched since the start counts");
});

test("(8) a folder whose name begins with two dots lies inside", async () => {
  const p = project();
  scenario({});
  fs.mkdirSync(p.at("..foo"));
  fs.writeFileSync(p.at("..foo/a.ts"), "export const old = 1;\n");
  assert.deepEqual((await p.agent("rename", "..foo/a.ts", { ...OLD, newName: "fresh" })).changed, [p.at("..foo/a.ts")]);
  assert.equal(relativeUnder(p.dir, p.at("..foo/a.ts")), "..foo/a.ts");
  assert.equal(relativeUnder(p.dir, path.dirname(p.dir)), null, "the folder above");
  assert.equal(relativeUnder(p.dir, path.join(p.dir, "..", "a.ts")), null, "beside it");
});
