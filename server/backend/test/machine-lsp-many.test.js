// A change through many files of a folder on a connected machine, and files the server there takes for something else than they are: read again meanwhile,
// under two names, in another case. All of it or nothing, on the text it was meant for, and in few round trips: the machine is behind a network.
//
// SABOTAGE (each seen red):
//   runtime/fileAccess.js   the paths of `leadOut` or `stamp`, or the known files of `words`, as arguments of the start again → "a rename through …"; `writeSeveral`
//                           not going back, or not naming what it could not take back → "a disk that is full …"; `readAll` without `later` → "more than one process …"
//                           a file program that a soft end cuts in half → "asked to end …"
//   lsp/limit.js            the files read one after the other → "a rename through …"; what the disk could not say taken for unchanged (`checkClosed`, for an agent)
//                           → "a file that cannot be read …"; two names of one file not noticed → "two names of one file …"; the place of an edit under two
//                           names counted twice → "a server that writes a name in another case …"; `readExternal` with the disk of this server → "a file outside …"
//   lsp/markdown.js         one process per file → "a rename through …" (Markdown); the stamp of a read file left open (`?`) and taken for unchanged → "the look
//                           at the machine fails …"
//   lsp/actions.js          the look left out before a Markdown rename → "a turn changes a Markdown file …"
//   lsp/text.js             `nameOnDisk` giving the name back as it came, without the listing, or without the open documents → "a server that writes a name in
//                           another case …"; `keptUri` giving the address back as it came → "a server on Windows …"
//   lsp/table.js            `fallbackPath` on a machine → "a server is told nothing of this server's disk"
//   lsp/connection.js       the pieces of a message joined at every piece → "a message in many pieces …"
//   lsp/sessions.js         every wish of a server for new questions handed on → "a server that wants to be asked …"; `endSessions` ending the servers on machines, too → "a lock of the project …"; nobody told of the end of a refusal → "the machine is back …"
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { LANGUAGES } from "../electron/server/lsp/contract.js";
import { checkClosed } from "../electron/server/lsp/limit.js";
import { setMarkdownAccess } from "../electron/server/lsp/markdown.js";
import { Connection } from "../electron/server/lsp/connection.js";
import { endAllSessions, endSessions, sessionsThere, setStatusReporter } from "../electron/server/lsp/sessions.js";
import { uriOfPath } from "../electron/server/lsp/text.js";
import * as access from "../electron/server/runtime/fileAccess.js";
import * as store from "../electron/server/store.js";
import { waitForTruthy } from "./agent-harness.mjs";
import { withServersThere } from "./machine-lsp-bench.mjs";

const at = (line, character) => ({ line, character });
const range = (line, from, to) => ({ start: at(line, from), end: at(line, to) });
const rename = { action: "rename", line: 1, column: 7, newName: "thing" };
const A = "const item = 1;\nitem;\n";
const markdown = { lsp: (home) => `process.env.FAKE_LSP_LOG = ${JSON.stringify(path.join(home, "lsp.jsonl"))}; import(${JSON.stringify(new URL("./fake-markdown-lsp.mjs", import.meta.url).href)});` };
/** The processes that `fn` starts on the machine. */
async function starts(b, fn) {
  const count = () => b.machine.frames().filter((f) => f.t === "start").length;
  const before = count(), answer = await fn();
  return [answer, count() - before];
}
const DEEP = "packages/application/src/components/dashboard/widgets/statistics";
const MANY = Array.from({ length: 400 }, (_, i) => `${DEEP}/component-number-${i}`);

test("a rename through 400 files with long names, by the editor and by an agent, takes a handful of processes", () => withServersThere(async (b, lsp) => {
  const names = MANY.map((n) => b.there(`${n}.ts`));
  b.scenario({ closed: names, projectFiles: [b.there("a.ts"), ...names] });
  await lsp("references", { file: "a.ts", position: at(0, 7) });
  const [editor, looked] = await starts(b, () => lsp("rename", { file: "a.ts", buffer: "one", version: 1, text: A, position: at(0, 7), newName: "thing" }));
  assert.deepEqual([editor.edit?.changes.length, editor.searchIncomplete], [401, undefined], JSON.stringify(editor).slice(0, 300));
  const [agent, wrote] = await starts(b, () => b.agent({ file: b.there("a.ts"), ...rename }));
  assert.equal(agent.changed?.length, 401, JSON.stringify(agent).slice(0, 300));
  assert.ok(looked < 12 && wrote < 12, `${looked} and ${wrote} processes`);
  assert.deepEqual(new Set(MANY.map((n) => b.is(`${n}.ts`))), new Set(["thing;\n"]));
}, { files: { "a.ts": A, ...Object.fromEntries(MANY.map((n) => [`${n}.ts`, "item;\n"])) } }));

test("a turn changes a Markdown file beside 400 others while the server runs: a rename through them counts on the new text", () => withServersThere(async (b) => {
  const ask = { file: b.there("a.md"), line: 1, column: 9 };
  const [before, looked] = await starts(b, () => b.agent({ ...ask, action: "references" }));
  assert.equal(before.locations?.length, 402, JSON.stringify(before).slice(0, 300));
  assert.ok(looked < 100, `${looked} processes for 402 files`); // it reads twenty at a time, and those go together
  fs.writeFileSync(path.join(b.folder, "b.md"), "A line that is new and long enough to be hit in the middle\nsee [x](a.md#target) here\n");
  const [r, wrote] = await starts(b, () => b.agent({ ...ask, action: "rename", newName: "goal" }));
  assert.equal(r.changed?.length, 402, JSON.stringify(r).slice(0, 300));
  assert.ok(wrote < 12, `${wrote} processes`);
  assert.equal(b.is("b.md"), "A line that is new and long enough to be hit in the middle\nsee [x](a.md#goal) here\n");
}, { scripts: markdown, files: { "a.md": "# target here\n[self](#target)\n", "b.md": "see [x](a.md#target) here\nA second line that is long enough\n", ...Object.fromEntries(MANY.map((n) => [`${n}.md`, "[x](/a.md#target)\n"])) } }));

test("the look at the machine fails, so nobody told the Markdown server what changed: nothing is written, and the next try counts on the new text", () => withServersThere(async (b) => {
  const ask = { file: b.there("a.md"), line: 1, column: 9 };
  await b.agent({ ...ask, action: "references" });
  const text = "A line that is new and long enough to be hit in the middle\nsee [x](a.md#target) here\n";
  fs.writeFileSync(path.join(b.folder, "b.md"), text);
  setMarkdownAccess({ ...access, stamp: async () => { throw new Error("nobody could look"); } });
  try {
    const r = await b.agent({ ...ask, action: "rename", newName: "goal" });
    assert.equal(r.status, 409, JSON.stringify(r));
    assert.deepEqual([b.is("a.md"), b.is("b.md")], ["# target here\n[self](#target)\n", text]);
    assert.equal((await b.agent({ ...ask, action: "rename", newName: "goal" })).changed?.length, 2);
  } finally { setMarkdownAccess(null); }
  assert.equal(b.is("b.md"), text.replace("#target", "#goal"));
}, { scripts: markdown, files: { "a.md": "# target here\n[self](#target)\n", "b.md": "see [x](a.md#target) here\nA second line that is long enough\n" } }));

test("more than one process where the bytes are too many for one: every file is read, in its place", () => withServersThere(async (b) => {
  const names = ["1", "missing", "2", "3", "1"];
  const [files, n] = await starts(b, () => access.readAll(b.instance(), names.map(b.there), { total: 25 }));
  assert.deepEqual(files.map((f) => f.data?.toString("utf8") ?? f.code), ["1".repeat(20), "ENOENT", "2".repeat(20), "3".repeat(4), "1".repeat(20)]);
  assert.equal(n, 2);
  const { size, mtimeMs } = fs.statSync(path.join(b.folder, "3"));
  assert.deepEqual([files[3].stamp, files[3].sha256], [`f:${size}:${mtimeMs}`, crypto.createHash("sha256").update("3333").digest("hex")]);
}, { files: { 1: "1".repeat(20), 2: "2".repeat(20), 3: "3333" } }));

test("two names of one file in one change: written once where both mean the same, not at all where they do not", () => withServersThere(async (b) => {
  const text = "item; // one\nitem; // two\n";
  const link = path.join(b.folder, "link.ts");
  fs.symlinkSync("b.ts", link);
  const change = (one, two) => b.scenario({ renameAlongside: [{ path: b.there("b.ts"), range: range(one, 0, 4) }, { path: b.there("link.ts"), range: range(two, 0, 4) }] });
  change(0, 1);
  const no = await b.agent({ file: b.there("a.ts"), ...rename });
  assert.deepEqual([no.status, b.is("a.ts"), b.is("b.ts")], [409, A, text], JSON.stringify(no));
  assert.match(no.error, /sind eine Datei/);
  change(1, 1);
  const r = await b.agent({ file: b.there("a.ts"), ...rename });
  assert.deepEqual(r.changed?.map((f) => path.basename(f)).sort(), ["a.ts", "b.ts", "link.ts"], JSON.stringify(r));
  assert.deepEqual([b.is("b.ts"), fs.lstatSync(link).isSymbolicLink()], ["item; // one\nthing; // two\n", true]);
}, { files: { "a.ts": A, "b.ts": "item; // one\nitem; // two\n" } }));

test("a file that cannot be read just now is not one that did not change: an agent's edit through it is refused before it is written", () => withServersThere(async (b) => {
  await b.agent({ file: b.there("a.ts"), action: "outline" });
  const [s] = sessionsThere(b.instance());
  const target = { instance: b.instance(), root: b.copy.root, base: null };
  const edit = [{ lex: b.there("gone.ts"), edits: [{ range: range(0, 0, 4), newText: "thing" }] }];
  await assert.rejects(checkClosed(s, target, edit, { oldName: "item" }), (e) => e.status === 409 && /ENOENT/.test(e.body.error));
}, { files: { "a.ts": A } }));

test("a disk that is full in the middle of a change: every file goes back to its old text, and one that cannot is named", () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cbase-many-")));
  try {
    const sha = (t) => crypto.createHash("sha256").update(t).digest("hex");
    const files = ["one", "two", "three"].map((n) => path.join(dir, n));
    // The disk takes the first file and `room` bytes of the second; `stuck`: afterwards it takes nothing for the first one either.
    const broken = ({ stuck }) => {
      let writes = 0;
      const full = () => { throw Object.assign(new Error("full"), { code: "ENOSPC" }); };
      return { ...fs, constants: fs.constants, writeSync: (fd, buf, off, length, pos) => { writes++; if (writes === 2) { fs.writeSync(fd, buf, off, 2, pos); return 2; } if (writes === 3 || (stuck && writes === 4)) full(); return fs.writeSync(fd, buf, off, length, pos); } };
    };
    for (const stuck of [false, true]) {
      for (const f of files) fs.writeFileSync(f, `old ${path.basename(f)}`);
      const list = files.map((f) => ({ path: f, expect: sha(`old ${path.basename(f)}`), data: Buffer.from(`something new for ${path.basename(f)}`).toString("base64") }));
      const r = access.CORES.programCore(broken({ stuck }), path, crypto, "writeSeveral", {}, [dir], () => Buffer.from(JSON.stringify(list)));
      assert.deepEqual(r, { no: { path: files[1], code: "ENOSPC" }, half: stuck ? [files[0]] : [] });
      assert.deepEqual(files.slice(stuck ? 1 : 0).map((f) => fs.readFileSync(f, "utf8")), files.slice(stuck ? 1 : 0).map((f) => `old ${path.basename(f)}`));
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("a server that writes a name in another case than the disk, which does not tell them apart: it is the same file, open or not", () => withServersThere(async (b, lsp) => {
  store.changeMachineCopy(b.copy.id, { caseSensitive: false });
  const unsaved = `// not saved yet\n${A}`;
  b.scenario({ definition: [{ path: b.there("src/A.ts"), range: range(1, 6, 10) }, { path: b.there("src/a.ts"), range: range(1, 6, 10) }, { path: b.there("src/Shut.ts"), range: range(0, 0, 1) }],
    renameAlongside: [["src/A.ts", 2], ["src/a.ts", 2], ["SRC/Main.ts", 0]].map(([n, l]) => ({ path: b.there(n), range: range(l, 0, 4) })) });
  await lsp("diagnostics", { file: "src/a.ts", buffer: "one", version: 1, text: unsaved });
  const found = await lsp("definition", { file: "src/main.ts", position: at(0, 1) });
  assert.deepEqual(found.locations?.map((l) => l.file), ["src/a.ts", "src/shut.ts"], JSON.stringify(found)); // shut: only the listing knows its name
  const r = await lsp("rename", { file: "src/c.ts", position: at(0, 1), newName: "thing" });
  assert.deepEqual(r.edit?.changes.map((c) => [c.file, c.edits.length, Boolean(c.sha)]).sort(), [["src/a.ts", 1, false], ["src/c.ts", 1, true], ["src/main.ts", 1, true]], JSON.stringify(r));
  // Of a language whose files nobody lists: by the document that is open.
  await lsp("diagnostics", { file: "src/s.css", buffer: "two", version: 1, text: "a { }\n" });
  b.scenario({ definition: [{ path: b.there("src/S.css"), range: range(0, 0, 1) }] });
  assert.deepEqual((await lsp("definition", { file: "src/s.css", buffer: "two", version: 1, position: at(0, 0) })).locations?.map((l) => l.file), ["src/s.css"]);
  store.changeMachineCopy(b.copy.id, { caseSensitive: true });
  await lsp("restart", { file: "src/s.css", language: "css" });
  assert.deepEqual((await lsp("definition", { file: "src/s.css", buffer: "two", version: 1, text: "a { }\n", position: at(0, 0) })).locations?.map((l) => l.file), ["src/S.css"], "where the disk tells them apart they are two");
}, { files: { "src/a.ts": A, "src/main.ts": "item;\n", "src/c.ts": "item;\n", "src/shut.ts": "else;\n", "src/s.css": "a { }\n" } }));

test("a server on Windows writes the drive its own way: its errors are those of the open file", () => withServersThere(async (b, lsp) => {
  const r = await lsp("diagnostics", { file: "a.ts", buffer: "one", version: 1, text: "FAILED;\n" });
  assert.equal(r.diagnostics?.length, 1, JSON.stringify(r));
}, { files: { "a.ts": "" }, paths: "win32", more: "const w = process.stdout.write.bind(process.stdout); process.stdout.write = (t, ...rest) => { const [, ...body] = String(t).split('\\r\\n\\r\\n'); const text = body.join('\\r\\n\\r\\n').replaceAll('file:///C:/', 'file:///c%3A/'); return w('Content-Length: ' + Buffer.byteLength(text) + '\\r\\n\\r\\n' + text, ...rest); };" }));

test("a file outside the folder that the server names is read on the machine, not on this server", () => withServersThere(async (b, lsp) => {
  const lib = b.machine.remoteOf(path.join(b.machine.home, "lib.d.ts")); // `C:…`, no path of this server
  fs.writeFileSync(path.join(b.machine.home, "lib.d.ts"), "declare const there: 1;\n");
  b.scenario({ definition: [{ path: uriOfPath(lib, b.instance()), range: range(0, 0, 1) }] });
  const { locations } = await lsp("definition", { file: "a.ts", position: at(0, 7) });
  const r = await lsp("read", { token: locations?.[0].external?.token });
  assert.deepEqual([r.path, r.text], [lib, "declare const there: 1;\n"], JSON.stringify([locations, r]));
}, { files: { "a.ts": A }, paths: "win32" }));

test("a server is told nothing of this server's disk", () => withServersThere(async (b, lsp) => {
  await lsp("diagnostics", { file: "a.ts" });
  const { initializationOptions } = b.heard().find((x) => x.m === "initialize").p;
  assert.deepEqual(initializationOptions?.tsserver, { useSyntaxServer: "never" });
}, { files: { "a.ts": A } }));

test("a lock of the project ends the servers of its copies here, not those in a folder on a machine; its end does", () => withServersThere(async (b, lsp) => {
  await lsp("diagnostics", { file: "a.ts" });
  const [s] = sessionsThere(b.instance());
  s.projectId = "project-1"; // as in a clone of a project
  assert.equal(endSessions("project-1"), 0);
  assert.equal(sessionsThere(b.instance()).length, 1);
  assert.equal(endSessions("project-1", null, "erase"), 1);
  await b.ended(b.begun()[0].pid);
}, { files: { "a.ts": A } }));

test("the machine is back, or its permission: the open editors ask for their errors again, those of this folder alone", () => withServersThere(async (b, lsp) => {
  const stop = new AbortController();
  const stream = await fetch(`${b.base}/api/events`, { signal: stop.signal });
  let told = "";
  void (async () => { for await (const part of stream.body.pipeThrough(new TextDecoderStream())) told += part; })().catch(() => {});
  const refresh = () => [...told.matchAll(/data: (\{.*"lsp\/diagnostic_refresh".*\})/g)].map((m) => JSON.parse(m[1]));
  try {
    await lsp("diagnostics", { file: "a.ts" });
    const asked = async () => (await b.state("a.ts")).code?.startsWith("MACHINE_");
    // An editor that had errors before and asked nothing since, one that is opened while the machine is away, and one while it is not allowed there.
    for (const [away, back, refused] of [[() => b.wire.cut(), () => b.wire.mend(), () => !sessionsThere(b.instance()).length],
      [() => b.wire.cut(), () => b.wire.mend(), asked], [() => b.known({ grants: [] }), () => b.known(), asked]]) {
      told = "";
      await away();
      await waitForTruthy(refused, "refused");
      assert.deepEqual(refresh(), []);
      await back();
      await waitForTruthy(() => new Set(refresh().map((e) => e.language)).size === LANGUAGES.length, "they are told");
      assert.deepEqual([...new Set(refresh().map((e) => e.instance))], [b.instance().identifier]);
      assert.equal((await lsp("diagnostics", { file: "a.ts" })).diagnostics?.length, 1);
      endAllSessions("test"); // so that at the next turn there is nothing but the question that was refused
    }
  } finally { stop.abort(); }
}, { files: { "a.ts": "FAILED;\n" } }));

test("a server that wants to be asked again and again: the windows hear of it once, until one of them has asked", () => withServersThere(async (b, lsp) => {
  const told = [];
  setStatusReporter((e) => { if (e.type === "lsp/diagnostic_refresh") told.push(e); });
  try {
    for (const [i, text] of ["FAILED;\n", "FAILED; FAILED;\n"].entries()) {
      await lsp("diagnostics", { file: "a.ts", buffer: "one", version: i, text });
      await lsp("hover", { file: "a.ts", buffer: "one", version: i, position: at(0, 0) }); // behind all it wanted
      assert.equal(told.length, i + 1);
    }
  } finally { setStatusReporter(null); }
}, { files: { "a.ts": "" }, more: `let n = 0; const w = process.stdout.write.bind(process.stdout); process.stdout.write = (t, ...rest) => { if (String(t).includes("publishDiagnostics")) for (let i = 0; i < 30; i++) {
  const x = JSON.stringify({ jsonrpc: "2.0", id: "again" + n++, method: "workspace/diagnostic/refresh" }); w("Content-Length: " + x.length + "\\r\\n\\r\\n" + x); } return w(t, ...rest); };` }));

test("a message in many pieces is joined once, not at every piece", async () => {
  const kind = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter() });
  const v = new Connection(kind);
  const text = JSON.stringify({ jsonrpc: "2.0", method: "x", params: { long: "y".repeat(4 * 1024 * 1024) } });
  const got = [];
  v.atNote("x", (p) => got.push(p.long.length));
  const concat = Buffer.concat;
  let copied = 0;
  Buffer.concat = (list, ...rest) => { const all = concat(list, ...rest); copied += all.length; return all; };
  try {
    const all = Buffer.from(`Content-Length: ${text.length}\r\n\r\n${text}`.repeat(2));
    for (let i = 0; i < all.length; i += 4096) kind.stdout.emit("data", all.subarray(i, i + 4096));
    assert.ok(copied < 3 * all.length, `${copied} bytes copied for ${all.length}`);
  } finally { Buffer.concat = concat; }
  assert.deepEqual(got, [4 * 1024 * 1024, 4 * 1024 * 1024]);
});

test("asked to end in the middle of a write, the program there still finishes the file it has begun", () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cbase-many-")));
  try {
    const files = ["one", "two"].map((n) => path.join(dir, n));
    for (const f of files) fs.writeFileSync(f, "old");
    const list = files.map((f) => ({ path: f, expect: crypto.createHash("sha256").update("old").digest("hex"), data: Buffer.from("new").toString("base64") }));
    const asked = "const fs = require('node:fs'), w = fs.writeSync; fs.writeSync = (...a) => { process.kill(process.pid, 'SIGTERM'); return w(...a); };";
    const r = spawnSync(process.execPath, ["-r", (() => { const f = path.join(dir, "asked.cjs"); fs.writeFileSync(f, asked); return f; })(), "-e", access.PROGRAM, "--", "writeSeveral", "{}", dir], { input: JSON.stringify(list) });
    assert.deepEqual([r.signal, files.map((f) => fs.readFileSync(f, "utf8"))], [null, ["new", "new"]]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
