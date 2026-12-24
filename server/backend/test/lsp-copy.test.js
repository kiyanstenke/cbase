// The language service of a COPY looks at the files of the copy (lsp/disk.js, lsp/reach.js, lsp/limit.js): B's disk is the main instance, so a
// look there would report the changes of main and stay silent about those an agent makes in its copy. Against a real copy on the fake docker.
//   (1) the look: a file changed, created and deleted in the copy is reported; one of main alone is not
//   (2) the files that carry a name are read in the copy, with the caps
//   (3) a change across files that meets a read-only file writes nothing in the copy; one that goes through writes there, main stays
// Counter-tests (one sabotage each, whole file run): look() always through B => (1) red; carrying() always through B => (2) red;
// writeEverythingOrNothingCopy without `writable` => (3) red.
//
// Run (from server/backend/): node --test test/lsp-copy.test.js
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import { reportDisk, takeBaseline } from "../electron/server/lsp/disk.js";
import { writeForAgent } from "../electron/server/lsp/limit.js";
import { askEverywhere, setReachCaps } from "../electron/server/lsp/reach.js";
import { uriOfPath } from "../electron/server/lsp/text.js";
import { instanceForProject } from "../electron/server/runs/instance.js";
import { buildCopy, inCopy, situationDefault, withCopy, writeInCopy } from "./stacks-copy-harness.mjs";

test("a copy: the look, the files with a name and the write all go through its container", async () => {
  await withCopy(situationDefault, async ({ b }) => {
    const at = (n) => path.join(b.s.path, n);
    for (const n of ["a.ts", "b.ts", "main.ts"]) fs.writeFileSync(at(n), "old;\n");
    await buildCopy(b);
    const inst = instanceForProject(b.s.projectId, "copy-k1");
    const notes = [];
    const s = { key: "k", language: "ts", instance: inst, area: null, root: b.s.path, rootReal: b.s.path, startedAt: 0, seq: 0, cold: false, fresh: new Set(), documents: new Map(), diagnostics: new Map(), v: { alive: true, note: (m, p) => notes.push([m, p]) } };
    await takeBaseline(s);
    assert.ok(s.disk?.files.has("a.ts"), "the baseline of the copy");

    // (1)
    writeInCopy(b, at("a.ts"), "old; old;\n");
    writeInCopy(b, at("copy.ts"), "// old\n");
    inCopy(b, b.s.path, "rm", at("b.ts"));
    fs.writeFileSync(at("main.ts"), "old; only in main\n");
    fs.writeFileSync(at("only-main.ts"), "old\n");
    const said = (await reportDisk(s)).map((c) => `${path.basename(c.abs)}:${c.type}`).sort();
    // main.ts and only-main.ts lie in the lower layer and show through - what the copy has itself is what counts here.
    for (const x of ["a.ts:2", "copy.ts:1", "b.ts:3"]) assert.ok(said.includes(x), `${x} is missing: ${said.join(" ")}`);
    assert.equal(fs.existsSync(at("copy.ts")), false, "copy.ts lies in B");
    assert.equal(fs.readFileSync(at("b.ts"), "utf8"), "old;\n", "b.ts is still in main");

    // (2)
    const edit = { changes: { [uriOfPath(at("a.ts"))]: [{ range: { start: { line: 0, character: 0 }, end: { line: 0, character: 3 } }, newText: "fresh" }] } };
    const reach = async () => { const r = await askEverywhere(s, async () => edit, () => "old", { uri: uriOfPath(at("a.ts")), abs: at("a.ts"), text: "old; old;\n", position: { line: 0, character: 0 } }); r.release(); return { also: r.also.map((f) => path.basename(f)).sort(), unchecked: r.unchecked.length, incomplete: r.incomplete }; };
    const r = await reach();
    assert.ok(r.also.includes("copy.ts") && !r.also.includes("b.ts") && !r.also.includes("a.ts"), r.also.join(" "));
    assert.deepEqual([r.unchecked, r.incomplete], [0, false]);
    assert.ok(notes.some(([m, p]) => m === "textDocument/didOpen" && p.textDocument.uri === uriOfPath(at("copy.ts")) && p.textDocument.text === "// old\n"));
    setReachCaps({ openFiles: 0 });
    try { assert.deepEqual((await reach()).unchecked, r.also.length); } finally { setReachCaps(null); }

    // (3)
    const target = { instance: inst, root: b.s.path };
    const change = (n) => ({ lex: at(n), edits: [{ range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } }, newText: "// 1\n" }] });
    inCopy(b, b.s.path, "chmod", "444", at("copy.ts"));
    await assert.rejects(writeForAgent(target, [change("a.ts"), change("copy.ts")]), (e) => e.status === 409 && e.body.error.includes(at("copy.ts")) && e.body.error.includes("EACCES") && !e.body.changed);
    assert.equal(inCopy(b, b.s.path, "cat", at("a.ts")), "old; old;", "a.ts was written before copy.ts was found read-only");
    inCopy(b, b.s.path, "chmod", "644", at("copy.ts"));
    assert.deepEqual((await writeForAgent(target, [change("a.ts"), change("copy.ts")])).changed, [at("a.ts"), at("copy.ts")]);
    assert.equal(inCopy(b, b.s.path, "cat", at("copy.ts")), "// 1\n// old");
    assert.equal(fs.readFileSync(at("a.ts"), "utf8"), "old;\n", "main was written");
  });
});
