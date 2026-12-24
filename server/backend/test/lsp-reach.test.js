// A rename that reports success has changed every place, and a change across files is whole or not begun (lsp/reach.js, lsp/limit.js). Against
// the fake server, which takes new files in as slowly as the real ones (test/fake-lsp.mjs `closed`; measured with basedpyright 1.40.2 and
// typescript-language-server 6.0.2).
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
import { NAMES_MAX, setReachCaps } from "../electron/server/lsp/reach.js";
import { contentSha } from "../electron/server/files.js";
import { realRoots } from "../electron/server/runtime/real-path.js";
import { withMcp } from "./server-harness.mjs";

const FAKE = path.join(path.dirname(fileURLToPath(import.meta.url)), "fake-lsp.mjs");
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cbase-lsp-reach-")));
const SCENARIO = path.join(root, "scenario.json");
const scenario = (o) => fs.writeFileSync(SCENARIO, JSON.stringify(o));
scenario({});
setLspTable({ ts: { command: [process.execPath, FAKE, "--scenario", SCENARIO] } });
test.after(() => { endAllSessions("test"); setLspTable(null); setReachCaps(null); fs.rmSync(root, { recursive: true, force: true }); });

const A = "export const old = 1;\n", USE = "import { old } from './a';\nconsole.log(old);\n", OLD = { line: 1, column: 14 }, TO = { ...OLD, newName: "fresh" };
let seq = 0;
// A project of its own; the server reads every file but a.ts itself. `list`: files that arise later.
function project(files = {}, list = [], more = {}) {
  const id = `p${++seq}`, dir = path.join(root, id), at = (n) => path.join(dir, n);
  const put = (n, text) => { fs.mkdirSync(path.dirname(at(n)), { recursive: true }); fs.writeFileSync(at(n), text); };
  const all = { "a.ts": A, "b.ts": USE, ...files };
  for (const [n, text] of Object.entries(all)) put(n, text);
  const set = (o = {}) => scenario({ closed: [...Object.keys(all).filter((n) => n !== "a.ts"), ...list].map(at), ...more, ...o });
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
