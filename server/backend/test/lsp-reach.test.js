// A rename that reports success has changed every place, and a change across files is whole or not begun (lsp/reach.js, lsp/limit.js). Against
// the fake server, which takes new files in as slowly as the real ones (test/fake-lsp.mjs `closed`; measured with basedpyright 1.40.2 and
// typescript-language-server 6.0.2). (1) to (9): a server that does not say what it knows; from (10) on it says so, as the real ones do.
//   (1) rename as the first question, for a file created just now, moved, in a moved folder: every file is in the answer - agent and editor
//   (2) references and call hierarchy (also one level further down, `item`) name a new file at once, and still do once the documents opened
//       for the question are closed again
//   (3) what carries the name and is no place of the symbol: `alsoContains`; above the cap or not UTF-8: `unchecked`; not everything
//       looked at: `searchIncomplete`; at most 20 names, then the number; for the editor relative paths
//   (4) the documents opened for a question are guests: closed afterwards, unless somebody asked for them meanwhile
//   (5) a file that cannot be written (read-only, a link, out of the area): 409 before the first write, also at the second try
//   (6) the disk fails between two writes: the answer names what is changed and what is not, and both reach the model (mcp/lib.js)
//   (7) UTF-16 and Latin-1: the right sentence at the first try; a byte order mark: the rename is right at the first try, without a name
//       to compare the answer says why
//   (8) `sha` of a file without a buffer in the editor's edit: the number the file route gives
//   (9) code_action_apply and call_hierarchy of the editor look at the disk first
//   (10) TypeScript: only files outside the project of the asked file are opened; `unchecked` names only those of them above the cap
//   (11) a name that cannot leave its file: no file is opened, nothing is said - and what can leave it is not taken for one
//   (12) Python: a question waits until the server has listed the project and opens nothing; a new file once; the line of an earlier
//       listing does not count; what it never lists is opened; a server that says nothing is asked with the files opened
//   (13) above the cap the files that arose since the start come first; after a rename the project counts as read; a guest of another
//       question is opened once more; nothing is kept of the diagnostics of a closed document
// Counter-tests (one sabotage each, whole file run):
//   askEverywhere without the second question                          => (1) (3) (4) (7) red
//   bounded-worker.js words: in an area no file can be opened           => (1) red
//   withNewFiles only asks                                             => (2) (4) (9) red
//   `item` without withNewFiles; closeDocument without the "created"   => (2) red
//   carrying without marking the files of a cold start                 => (2) red
//   `rest`, `searchIncomplete` or the held documents left out          => (3) red
//   openGuests without release; release without looking at `guests`     => (4) red
//   without `openable`                                                 => (5) red
//   ERROR_LIST without changed/unchanged; brokenOff without `unchanged` => (6) red
//   checkClosed reading loosely; without `mark`                        => (7) red
//   wordsCore leaving out known files with a byte order mark           => (7) red
//   editForEditor without `sha`                                        => (8) (9) red
//   code_action_apply without diskLook and diskReconcile               => (9) red
//   call_hierarchy without lookFor                                     => (2) (9) red
//   unknownTo always "every file"; `seen` left out                     => (10) (12) red
//   staysInFile always false; each of its exceptions left out          => (11) red
//   scanned without waiting; scanNoted without `heard`; fresh kept; the first answer
//   disk.js tell: `heard` told by the promise instead of `answered`     => (12) red (the line in the same piece is lost, 10 s are waited)
//   kept although a listing came meanwhile                             => (12) red
//   without the sort in carrying; without `s.cold = false` after a rename; `held` with the guests; receiveDiagnostic without the look at
//   the documents                                                      => (13) red
//
// Run (from server/backend/): node --test test/lsp-reach.test.js
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { setLspTable } from "../electron/server/lsp/table.js";
import { endAllSessions, runningSession } from "../electron/server/lsp/sessions.js";
import { agentAction } from "../electron/server/lsp/agents.js";
import { lspEditorResponse } from "../electron/server/lsp/routes.js";
import { checkClosed } from "../electron/server/lsp/limit.js";
import { setLookCaps } from "../electron/server/lsp/disk.js";
import { NAMES_MAX, setReachCaps } from "../electron/server/lsp/reach.js";
import { contentSha } from "../electron/server/files.js";
import { realRoots } from "../electron/server/runtime/real-path.js";
import { withMcp } from "./server-harness.mjs";

const FAKE = path.join(path.dirname(fileURLToPath(import.meta.url)), "fake-lsp.mjs");
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cbase-lsp-reach-")));
const SCENARIO = path.join(root, "scenario.json");
const scenario = (o) => fs.writeFileSync(SCENARIO, JSON.stringify(o));
scenario({});
setLspTable({ ts: { command: [process.execPath, FAKE, "--scenario", SCENARIO] }, python: { command: [process.execPath, FAKE, "--scenario", SCENARIO, "--language", "python"] } });
test.after(() => { endAllSessions("test"); setLspTable(null); setReachCaps(null); setLookCaps(null); fs.rmSync(root, { recursive: true, force: true }); });

const A = "export const old = 1;\n", USE = "import { old } from './a';\nconsole.log(old);\n", OLD = { line: 1, column: 14 }, TO = { ...OLD, newName: "fresh" };
let seq = 0;
// A project of its own; the server reads every file but a.ts itself. `list`: files that arise later.
function project(files = {}, list = [], more = {}) {
  const id = `p${++seq}`, dir = path.join(root, id), at = (n) => path.join(dir, n);
  const put = (n, text) => { fs.mkdirSync(path.dirname(at(n)), { recursive: true }); fs.writeFileSync(at(n), text); };
  const all = files["a.py"] ? files : { "a.ts": A, "b.ts": USE, ...files };
  for (const [n, text] of Object.entries(all)) put(n, text);
  const set = (o = {}) => scenario({ closed: [...Object.keys(all).filter((n) => !/^a\.(ts|py)$/.test(n)), ...list].map(at), ...more, ...o });
  set();
  const target = { projectId: id, instance: null, root: dir, base: null };
  const names = (l) => (l || []).map((f) => path.relative(dir, f)).sort();
  return {
    dir, at, put, target, set, names, read: (n) => fs.readFileSync(at(n), "utf8"),
    agent: (action, file, body = {}) => agentAction(action, { ...target, abs: at(file) }, body),
    editor: (action, body = {}) => lspEditorResponse(action, { file: "a.ts", position: { line: 0, character: 13 }, buffer: "w1", version: 1, text: A, ...body }, (f) => ({ ...target, base: dir, abs: at(f) })),
    session: () => runningSession(target, "ts"),
    open: () => names([...runningSession(target, "ts").documents.values()].map((d) => d.abs)),
    async settled() { for (let i = 0; i < 2; i++) await this.agent("references", "a.ts", { line: 1, column: 1 }); },
  };
}
const filesIn = (p, r) => [...new Set(p.names(r.locations.map((l) => l.file)))];
const refused = async (promise) => { try { await promise; } catch (e) { return { status: e.status, ...e.body }; } return assert.fail("it went through"); };

test("(1) a rename reaches every file: as the first question, for a file created just now, moved, in a moved folder; agent and editor", async () => {
  for (const [name, change, expected] of [
    ["first question", null, ["a.ts", "b.ts"]],
    ["created", (p) => p.put("n.ts", USE), ["a.ts", "b.ts", "n.ts"]],
    ["moved", (p) => fs.renameSync(p.at("b.ts"), p.at("n.ts")), ["a.ts", "n.ts"]],
    ["created, in an area", (p) => p.put("n.ts", USE), ["a.ts", "b.ts", "n.ts"]],
    ["folder moved", (p) => fs.renameSync(p.at("one"), p.at("two")), ["a.ts", "b.ts", "two/k.ts"]],
  ]) {
    for (const who of ["agent", "editor"]) {
      const p = project(name === "folder moved" ? { "one/k.ts": USE } : {}, ["n.ts", "two/k.ts"]);
      if (name.endsWith("area")) p.target.area = realRoots([p.dir], [p.dir]);
      if (change) { await p.settled(); change(p); }
      if (who === "agent") {
        const r = await p.agent("rename", "a.ts", TO);
        assert.deepEqual(p.names(r.changed), expected, `${name}, agent`);
        assert.deepEqual(Object.keys(r), ["changed"], "nothing is left open");
        for (const f of expected) assert.ok(!/\bold\b/.test(p.read(f)), `${name}: ${f}`);
      } else {
        const r = await p.editor("rename", { newName: "fresh" });
        assert.deepEqual(r.body.edit?.changes.map((c) => c.file).sort(), expected, `${name}, editor`);
        assert.deepEqual(Object.keys(r.body), ["edit"]);
      }
    }
  }
});

test("(2) references and call hierarchy name a new file at once, and again after its document is closed", async () => {
  const p = project({}, ["n.ts"]);
  const callers = (r) => (r.calls || []).filter((c) => c.item.name === "caller").map((c) => path.basename(c.item.file)).sort();
  assert.deepEqual(filesIn(p, await p.agent("references", "a.ts", OLD)), ["a.ts", "b.ts"], "the first question");
  assert.deepEqual(filesIn(p, await p.agent("references", "a.ts", OLD)), ["a.ts", "b.ts"], "the second one");
  await p.settled();
  p.put("n.ts", USE);
  for (const nth of ["first", "second", "third"]) assert.deepEqual(filesIn(p, await p.agent("references", "a.ts", OLD)), ["a.ts", "b.ts", "n.ts"], `${nth} question after n.ts arose`);
  assert.deepEqual(callers(await p.agent("call_hierarchy", "a.ts", OLD)), ["a.ts", "b.ts", "n.ts"]);

  const q = project({}, ["n.ts", "m.ts"]);
  await q.settled();
  const top = (await q.editor("call_hierarchy")).body;
  q.put("n.ts", USE);
  assert.deepEqual(callers((await q.editor("call_hierarchy")).body), ["a.ts", "b.ts", "n.ts"], "the editor's first level");
  q.put("m.ts", USE);
  assert.deepEqual(callers((await q.editor("call_hierarchy", { item: top.root })).body), ["a.ts", "b.ts", "m.ts", "n.ts"], "an item opened later");
  // A document that is there for good when the file arises: closed by its holder, the file stays in the answers.
  const s = q.session();
  await q.editor("sync", { file: "n.ts", buffer: "w2", text: USE });
  await q.editor("close", { file: "n.ts", buffer: "w2" });
  s.fresh.clear(); // from here on the server alone
  await q.agent("references", "a.ts", OLD);
  assert.ok(filesIn(q, await q.agent("references", "a.ts", OLD)).includes("n.ts"), "forgotten with its document");
});

test("(3) what remains is said by name: seen, not shown, not looked at", async () => {
  const p = project({ "c.ts": "// a comment on old\n", "d.ts": "const s = 'old';\n", "e.ts": "older; bold; old2;\n" });
  await p.agent("outline", "d.ts"); // d.ts is a document of the session: not asked anew, but named
  // The fake server renames by word; the files it leaves out stand for a comment and a string.
  p.set({ closed: [p.at("b.ts")] });
  const r = await p.agent("rename", "a.ts", TO);
  assert.deepEqual(p.names(r.changed), ["a.ts", "b.ts"]);
  assert.deepEqual(p.names(r.alsoContains), ["c.ts", "d.ts"], "a whole word only");
  assert.deepEqual([r.unchecked, r.searchIncomplete], [undefined, undefined]);

  const many = Object.fromEntries(Array.from({ length: NAMES_MAX + 5 }, (_, i) => [`x${i}.ts`, "// old\n"]));
  const q = project({ ...many, "u.ts": Buffer.from("\ufeffold;\n", "utf16le"), "l.ts": Buffer.from("// caf\xe9 old\n", "latin1") });
  q.set({ closed: [q.at("b.ts")] });
  await q.settled();
  setReachCaps({ openFiles: 3 });
  try {
    const e = (await q.editor("rename", { newName: "fresh" })).body;
    assert.equal(e.edit.changes.length, 2);
    assert.equal(e.alsoContains.length, 3, "at most three were shown");
    assert.equal(e.unchecked.length, NAMES_MAX);
    assert.equal(e.uncheckedTotal, Object.keys(many).length - 3 + 2, "with u.ts and l.ts: not UTF-8");
    assert.ok(e.unchecked.every((f) => !path.isAbsolute(f)));
    assert.equal(e.searchIncomplete, undefined);
    setReachCaps({ readBytes: 10 });
    assert.equal((await q.editor("rename", { newName: "fresh" })).body.searchIncomplete, true);
  } finally { setReachCaps(null); }
});

test("(4) documents opened for one question are closed again, unless somebody asked for them meanwhile", async () => {
  const p = project({ "c.ts": "// old\n" });
  await p.agent("references", "a.ts", OLD);
  assert.deepEqual(p.open(), ["a.ts"]);
  await p.editor("rename", { newName: "fresh" });
  assert.deepEqual(p.open(), ["a.ts"]);
  // Another request takes c.ts while the question is under way: its document stays, also when two questions have it as a guest.
  const v = p.session().v, request = v.request;
  let asked = 0;
  v.request = function (method, ...a) {
    if (method === "textDocument/rename" && ++asked === 2) return p.editor("sync", { file: "c.ts", buffer: "w2", text: "// old\n" }).then(() => request.call(v, method, ...a));
    return request.call(v, method, ...a);
  };
  try { await p.editor("rename", { newName: "fresh" }); } finally { v.request = request; }
  assert.equal(asked, 2);
  assert.deepEqual(p.open(), ["a.ts", "c.ts"]);
  const both = await Promise.all([p.agent("references", "a.ts", OLD), p.agent("references", "a.ts", OLD), p.editor("rename", { newName: "fresh" })]);
  assert.deepEqual(filesIn(p, both[0]), filesIn(p, both[1]));
  assert.deepEqual(p.open(), ["a.ts", "c.ts"]);
});

test("(5) a file that cannot be written: 409 before the first write, also at the second try", async () => {
  const readOnly = project();
  fs.chmodSync(readOnly.at("b.ts"), 0o444);
  const link = project({ "real/c.txt": USE }, ["in.ts"]);
  fs.symlinkSync("real/c.txt", link.at("in.ts"));
  const inArea = project({ "real/c.txt": USE }, ["in.ts"]);
  fs.symlinkSync("real/c.txt", inArea.at("in.ts"));
  inArea.target.area = realRoots([inArea.dir], [inArea.dir]);
  for (const [p, file, code] of [[readOnly, "b.ts", "EACCES"], [link, "in.ts", "ELOOP"], [inArea, "in.ts", "EOUTSIDE"]]) {
    p.set();
    await p.settled();
    for (const nth of ["first", "second"]) {
      const e = await refused(p.agent("rename", "a.ts", TO));
      assert.equal(e.status, 409, e.error);
      assert.ok(e.error.includes(p.at(file)) && e.error.includes(code), `${nth}: ${e.error}`);
      assert.equal(e.changed, undefined);
      assert.equal(p.read("a.ts"), A, `${nth} try: a.ts was written`);
    }
  }
});

test("(6) the disk fails between two writes: what is changed and what is not, both reach the model", async () => {
  const p = project({ "c.ts": USE });
  await p.settled();
  const write = fs.writeSync;
  let n = 0, e;
  // The second file: neither its new text nor the way back is refused twice - the old bytes stand again.
  fs.writeSync = (...a) => { if (++n === 2) throw Object.assign(new Error("no space left"), { code: "ENOSPC" }); return write(...a); };
  try { e = await refused(p.agent("rename", "a.ts", TO)); } finally { fs.writeSync = write; }
  assert.equal(e.status, 409);
  assert.match(e.error, /ENOSPC/);
  assert.equal(e.changed.length, 1);
  assert.deepEqual(p.names([...e.changed, ...e.unchanged]), ["a.ts", "b.ts", "c.ts"]);
  for (const f of ["a.ts", "b.ts", "c.ts"]) assert.equal(/\bfresh\b/.test(p.read(f)), e.changed.includes(p.at(f)), f);

  const server = http.createServer((_req, res) => { res.writeHead(409, { "Content-Type": "application/json" }); res.end(JSON.stringify(e)); });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  try {
    await withMcp({ CBASE_BASE_URL: `http://127.0.0.1:${server.address().port}` }, async ({ call }) => {
      const r = await call("cbase_lsp_edit", { file: p.at("a.ts"), action: "rename", ...TO });
      assert.equal(r.isError, true);
      assert.ok(r.text.includes(`\nchanged:\n- ${e.changed[0]}`), r.text);
      assert.ok(r.text.includes(`\nunchanged:\n- ${e.unchanged[0]}\n- ${e.unchanged[1]}`), r.text);
    });
  } finally { server.closeAllConnections(); await new Promise((r) => server.close(r)); }
});

test("(7) not UTF-8: the right sentence at the first try; a byte order mark does not stand in the way of a rename", async () => {
  const LATIN = Buffer.from(`// caf\xe9\n${USE}`, "latin1");
  for (const who of ["agent", "editor"]) {
    const p = project({ "b.ts": LATIN });
    await p.settled();
    const e = who === "agent" ? await refused(p.agent("rename", "a.ts", TO)) : await p.editor("rename", { newName: "fresh" }).then((r) => ({ status: r.status, ...r.body }));
    assert.equal(e.status, 409);
    assert.match(e.error, /b\.ts (is not UTF-8|ist nicht UTF-8)/);
    assert.equal(p.read("a.ts"), A);
    assert.ok(LATIN.equals(fs.readFileSync(p.at("b.ts"))));
  }
  const q = project({ "b.ts": `\ufeff${USE}` });
  await q.settled();
  assert.deepEqual(q.names((await q.agent("rename", "a.ts", TO)).changed), ["a.ts", "b.ts"]);
  assert.equal(q.read("b.ts"), `\ufeff${USE.replaceAll("old", "fresh")}`);

  const m = project({ "b.ts": `\ufeff${USE}` });
  await m.settled();
  const insert = (line) => [{ lex: m.at("b.ts"), edits: [{ range: { start: { line, character: 0 }, end: { line, character: 0 } }, newText: "x" }] }];
  assert.equal((await checkClosed(m.session(), m.target, insert(1))).size, 1, "below the first line the places fit");
  const e = await refused(checkClosed(m.session(), m.target, insert(0)));
  assert.match(e.error, /byte order mark|Byte-Order-Marke/);
  assert.ok(m.open().includes("b.ts"), "the server has the exact text now");
});

test("(8) the editor's edit names the text its places count in - for a file without a buffer", async () => {
  const p = project();
  await p.settled();
  const { edit } = (await p.editor("rename", { newName: "fresh" })).body;
  assert.deepEqual(Object.fromEntries(edit.changes.map((c) => [c.file, c.sha])), { "a.ts": undefined, "b.ts": contentSha(USE) });
});

test("(9) code_action_apply and call_hierarchy of the editor look at the disk first", async () => {
  const p = project({}, ["n.ts"]);
  p.set({ codeActionAt: p.at("b.ts") });
  await p.agent("outline", "b.ts"); // b.ts is a document read from disk
  const range = { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } };
  const list = async () => (await p.editor("code_actions", { range })).body.actions[0].id;
  const id = await list();
  await p.session().diskTail;
  p.session().lookNextAt = Infinity; // no look beside the question
  p.put("b.ts", `// a new first line\n${USE}`);
  const r = await p.editor("code_action_apply", { id });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(p.session().documents.get(pathToFileURL(p.at("b.ts")).href).text, p.read("b.ts"), "computed on the text from before");
  assert.equal(r.body.edit.changes[0].sha, contentSha(p.read("b.ts")));

  await p.settled();
  p.session().lookNextAt = Infinity;
  p.put("n.ts", USE);
  const h = (await p.editor("call_hierarchy")).body;
  assert.ok(h.calls.some((c) => c.item.file === "n.ts"), JSON.stringify(h.calls.map((c) => c.item.file)));
});

// ── A server that says what it knows ────────────────────────────────────────────────────────────────────────────────────────

// The documents opened as guests while `run` runs (a rename opens others to compare their text, lsp/limit.js).
const guestsOf = async (session, run) => {
  const opened = new Set(), note = session.v.note;
  session.v.note = function (method, p) {
    const r = note.call(session.v, method, p);
    if (method === "textDocument/didOpen") queueMicrotask(() => { const d = session.documents.get(p.textDocument.uri); if (d?.guests) opened.add(path.basename(d.abs)); });
    return r;
  };
  try { return { r: await run(), opened: [...opened].sort() }; } finally { session.v.note = note; }
};
const renamed = (p, r) => p.names((r.body ?? r).edit ? (r.body ?? r).edit.changes.map((c) => p.at(c.file)) : r.changed);

test("(10) TypeScript: only what lies outside the project of the asked file is opened, and only that can be unchecked", async () => {
  const many = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`m${i}.ts`, "// old\n"]));
  const p = project({ "tests/t.ts": USE, "tests/u.ts": USE, ...many });
  p.set({ closed: ["b.ts", "tests/t.ts", "tests/u.ts"].map(p.at), projectFiles: ["a.ts", "b.ts", ...Object.keys(many)].map(p.at) });
  await p.agent("outline", "a.ts");
  const first = await guestsOf(p.session(), () => p.agent("references", "a.ts", OLD));
  assert.deepEqual([filesIn(p, first.r), first.opened, first.r.unchecked], [["a.ts", "b.ts"], [], undefined], "references as the first question");
  const e = await guestsOf(p.session(), () => p.editor("rename", { newName: "fresh" }));
  assert.deepEqual(renamed(p, e.r), ["a.ts", "b.ts", "tests/t.ts", "tests/u.ts"]);
  assert.deepEqual(e.opened, ["t.ts", "u.ts"]);
  assert.deepEqual([e.r.body.alsoContainsTotal, e.r.body.unchecked, e.r.body.searchIncomplete], [30, undefined, undefined], "the server knows them: a comment");
  setReachCaps({ openFiles: 1 });
  try {
    const r = (await p.editor("rename", { newName: "fresh" })).body;
    assert.deepEqual([r.unchecked, r.uncheckedTotal], [["tests/u.ts"], undefined]);
  } finally { setReachCaps(null); }

  // New files: opened until the server has them in the project by itself, then never again.
  p.put("n.ts", USE);
  p.put("tests/n.ts", USE);
  p.set({ closed: ["b.ts", "n.ts"].map(p.at), projectFiles: ["a.ts", "b.ts"].map(p.at) });
  assert.deepEqual((await guestsOf(p.session(), () => p.agent("references", "a.ts", OLD))).opened, ["n.ts"]);
  p.set({ closed: ["b.ts", "n.ts"].map(p.at), projectFiles: ["a.ts", "b.ts", "n.ts"].map(p.at) });
  await p.agent("references", "a.ts", OLD);
  assert.deepEqual(p.names([...p.session().fresh]), ["tests/n.ts"]);
  // Above the cap it is said - but not for a name that cannot be in that file.
  setReachCaps({ openFiles: 0 });
  try {
    assert.deepEqual(p.names((await p.agent("references", "a.ts", OLD)).unchecked), ["tests/n.ts"]);
    p.set({ closed: [], projectFiles: ["a.ts", "b.ts", "n.ts"].map(p.at), quick: { kind: "parameter", kindModifiers: "" } });
    assert.equal((await p.agent("references", "a.ts", OLD)).unchecked, undefined);
  } finally { setReachCaps(null); }
});

test("(11) a name that cannot leave its file: nothing is opened and nothing is said; in doubt it can", async () => {
  const others = Object.fromEntries(Array.from({ length: 5 }, (_, i) => [`tests/m${i}.ts`, "const old = 1;\n"]));
  const local = { kind: "const", kindModifiers: "" }, own = [{ kind: "const", isLocal: true }], property = [{ kind: "property", isLocal: false }];
  const T = "export const x = 1;\nconst old = 1;\n", at = { line: 2, column: 7 };
  for (const [name, text, place, quick, full, stays] of [
    ["a constant", T, at, local, own, true],
    ["a parameter", "export function f(old) { return old; }\n", { line: 1, column: 19 }, { kind: "parameter", kindModifiers: "" }, [{ kind: "parameter", isLocal: false }], true],
    ["{ old } taken out of an object", "export const { x } = y;\nconst { old } = x;\n", { line: 2, column: 9 }, local, property, true],
    ["the same in a script", "var x = 1;\nconst { old } = x;\n", { line: 2, column: 9 }, local, property, false],
    ["an exported constant", "export const old = 1;\n", { line: 1, column: 14 }, { kind: "const", kindModifiers: "export" }, own, false],
    ["exported further down", `${T}export { x as y, old };\n`, at, local, own, false],
    ["CommonJS", `${T}module.exports = { old };\n`, at, local, own, false],
    ["a property", "export const x = { old: 1 };\n", { line: 1, column: 20 }, { kind: "property", kindModifiers: "" }, own, false],
    ["a global of a script", "var old = 1;\n", { line: 1, column: 5 }, { kind: "var", kindModifiers: "" }, [{ kind: "var", isLocal: false }], false],
  ]) {
    const p = project({ "a.ts": text, ...others });
    p.set({ closed: [], projectFiles: [p.at("a.ts")], quick, full });
    await p.agent("outline", "a.ts");
    setReachCaps({ openFiles: 2 });
    try {
      const { r, opened } = await guestsOf(p.session(), () => p.agent("rename", "a.ts", { ...place, newName: "fresh" }));
      assert.deepEqual([p.names(r.changed), opened.length, Object.keys(r)], [["a.ts"], stays ? 0 : 2, stays ? ["changed"] : ["changed", "alsoContains", "unchecked"]], name);
    } finally { setReachCaps(null); }
  }
  // Python: from the outline. The answer of the fake server names the first occurrence as the definition.
  const range = (a, b, c, d) => ({ start: { line: a, character: b }, end: { line: c, character: d } });
  const f = (children, more = {}) => [{ name: "f", kind: 12, range: range(0, 0, 9, 0), selectionRange: range(0, 4, 0, 5), children, ...more }];
  const leaf = (l, c, kind = 13) => ({ name: "old", kind, range: range(l, c, l, c + 3), selectionRange: range(l, c, l, c + 3) });
  for (const [name, text, place, symbols, stays] of [
    ["a variable in a function", "def f(a=(1, 2)) -> int:\n    old = 1\n", { line: 2, column: 5 }, f([leaf(1, 4)]), true],
    ["a function in a function", "def f():\n    def old(): pass\n", { line: 2, column: 9 }, f([leaf(1, 8, 12)]), true],
    ["a parameter", "def f(a, old): pass\n", { line: 1, column: 10 }, f([leaf(0, 9)]), false],
    ["behind a signature with a string", "def f(a=')', old=1): pass\n", { line: 1, column: 14 }, f([leaf(0, 13)]), false],
    ["at the top", "old = 1\n", { line: 1, column: 1 }, [leaf(0, 0)], false],
    ["an attribute", "class f(x):\n    old = 1\n", { line: 2, column: 5 }, f([leaf(1, 4)], { kind: 5, selectionRange: range(0, 6, 0, 7) }), false],
    ["global", "def f():\n    global x, old\n    old = 1\n", { line: 3, column: 5 }, f([leaf(1, 14)]), false],
  ]) {
    const p = project({ "a.py": text, "u.py": "old\n" });
    p.set({ closed: [], symbols: { [p.at("a.py")]: symbols } });
    const r = await p.agent("rename", "a.py", { ...place, newName: "fresh" });
    assert.deepEqual(Object.keys(r), stays ? ["changed"] : ["changed", "alsoContains"], `Python: ${name}`);
  }
});

const PY = "old = 1\n", PYUSE = "from a import old\nprint(old)\n", AT = { line: 1, column: 1 }, TO_PY = { ...AT, newName: "fresh" };
// Until the session waits for a listing (nothing here has a clock: B gets there by itself).
const waits = async (s) => { while (!s.scan.waiting.size) await new Promise((r) => setImmediate(r)); };

test("(12) Python: a question waits for the server's listing of the project, and then no file has to be opened", async () => {
  const make = (more = {}, files = {}) => { const p = project({ "a.py": PY, "k.py": PYUSE, ...files }, ["n.py"], more); return Object.assign(p, { s: () => runningSession(p.target, "python") }); };
  for (const action of ["rename", "references"]) {
    const p = make({}, { "c.py": "# old\n" });
    p.set({ closed: [p.at("k.py")], listing: "held" });
    await p.agent("outline", "a.py");
    const asked = guestsOf(p.s(), () => p.agent(action, "a.py", action === "rename" ? TO_PY : AT));
    await waits(p.s());
    p.s().v.note("fake/list");
    const { r, opened } = await asked;
    assert.deepEqual([p.names(r.changed ?? r.locations.map((l) => l.file)).filter((f, i, l) => l.indexOf(f) === i), opened], [["a.py", "k.py"], []], action);
    assert.equal(r.unchecked, undefined);
    assert.deepEqual([p.s().cold, p.s().fresh.size], [false, 0]);
    // A file that arises: known with the listing that follows the report. (After a rename the name is another one.)
    if (action === "rename") continue;
    p.set({ closed: ["k.py", "n.py"].map(p.at), listing: "stale" });
    p.put("n.py", PYUSE);
    for (const nth of ["first", "second"]) {
      const n = await guestsOf(p.s(), () => p.agent("references", "a.py", AT));
      assert.deepEqual([filesIn(p, n.r), n.opened], [["a.py", "k.py", "n.py"], []], `${nth} question after n.py arose`);
    }
    assert.equal(p.s().fresh.size, 0);
  }

  // The listing arrives while the first answer is on its way: that answer is from before.
  const h = make({ listing: "held" });
  await h.agent("outline", "a.py");
  const v = h.s().v, request = v.request;
  let asks = 0;
  v.request = async function (method, ...a) {
    const r = await request.call(v, method, ...a);
    if (method === "textDocument/rename" && ++asks === 1) { v.note("fake/list"); await request.call(v, "workspace/symbol", { query: "x" }); }
    return r;
  };
  try { assert.deepEqual(h.names((await h.agent("rename", "a.py", TO_PY)).changed), ["a.py", "k.py"]); } finally { v.request = request; }

  // What the server never lists: a folder beginning with a dot; what the configuration leaves out (it finds fewer files than there are).
  for (const [file, excluded] of [[".tool/x.py", false], ["left/x.py", true]]) {
    const p = make({}, { [file]: PYUSE });
    p.set({ closed: [p.at("k.py"), p.at(file)], ...(excluded ? { excluded: [p.at(file)] } : {}) });
    const r = await p.agent("rename", "a.py", TO_PY);
    assert.deepEqual(p.names(r.changed), [file, "a.py", "k.py"].sort(), file);
  }

  // A server that says nothing: waited for once, then the files are opened; what is above the cap stays unchecked.
  const p = make({ listing: "never" });
  setLookCaps({ scanWaitMs: 0 });
  try {
    await p.agent("outline", "a.py");
    const { r, opened } = await guestsOf(p.s(), () => p.agent("references", "a.py", AT));
    assert.deepEqual([filesIn(p, r), opened, p.s().scan.late], [["a.py", "k.py"], ["k.py"], true]);
    setReachCaps({ openFiles: 0 });
    assert.deepEqual(p.names((await p.agent("references", "a.py", AT)).unchecked), ["k.py"]);
  } finally { setLookCaps(null); setReachCaps(null); }
});

test("(13) new files first; a rename reads the project too; a guest of another question; no diagnostics of closed documents", async () => {
  // Above the cap: the new file, although others come before it in the look.
  const p = project({ "c.ts": "// old\n", "d.ts": "// old\n" }, ["z.ts"]);
  await p.settled();
  p.put("z.ts", USE);
  p.set({ closed: [p.at("b.ts"), p.at("z.ts")] });
  setReachCaps({ openFiles: 1 });
  try {
    const { r, opened } = await guestsOf(p.session(), () => p.editor("rename", { newName: "fresh" }));
    assert.deepEqual([renamed(p, r), opened], [["a.ts", "b.ts", "z.ts"], ["z.ts"]]);
  } finally { setReachCaps(null); }

  // After a rename as the first question, a question about another name opens no file for the start's sake.
  const q = project({ "o.ts": "other;\n", "w.ts": "other;\n" });
  await q.editor("rename", { newName: "fresh" });
  assert.deepEqual((await guestsOf(q.session(), () => q.agent("references", "w.ts", { line: 1, column: 1 }))).opened, []);

  // Two questions at once: the first one closes its guests before the second one is asked.
  const t = project({}, ["n.ts"]);
  await t.settled();
  t.put("n.ts", USE);
  const v = t.session().v, request = v.request;
  let nth = 0, second, secondAsks;
  const secondThere = new Promise((r) => { secondAsks = r; });
  const first = new Promise((resolve) => {
    v.request = function (method, ...a) {
      if (method !== "textDocument/references") return request.call(v, method, ...a);
      if (++nth === 1) { second = t.agent("references", "a.ts", OLD); return secondThere.then(() => request.call(v, method, ...a)); }
      secondAsks();
      return first.then(() => request.call(v, method, ...a));
    };
    t.agent("references", "a.ts", OLD).then(resolve);
  });
  try {
    assert.deepEqual(filesIn(t, await first), ["a.ts", "b.ts", "n.ts"]);
    assert.deepEqual(filesIn(t, await second), ["a.ts", "b.ts", "n.ts"], "the guest of the first question was gone");
  } finally { v.request = request; }

  const g = project({ "c.ts": "// old FAILED\n" });
  await g.editor("rename", { newName: "fresh" });
  await g.agent("outline", "a.ts"); // the server's reports lie before this answer
  assert.deepEqual([...g.session().diagnostics.keys()], [pathToFileURL(g.at("a.ts")).href]);
});
