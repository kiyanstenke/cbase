// What Glob and Grep of the loop engine did NOT look at stands in their answer (providers/tool-runtime.js walkFiles/walkNote, its
// twin in the container runtime/fileAccess.js stackWalk). "No matches." alone reads as "it is nowhere" — also when the walk skipped
// `build/` or stopped at its cap.
//
//   (1) Skipped folders are named, with zero hits too, and naming one in `path` searches it; a tree without any gives no line.
//   (2) A walk that stops at the cap says so, with zero hits too — shown at the program of the container with a small cap, whose
//       answer the same walkNote prints.
//   (3) `type`: a known type, or one of its extensions alone (tsx); anything else is an error that names the known ones.
//
// COUNTER-TESTS (each shown red, then restored):
//   walkFiles without `omitted.add` => (1) red; stackWalk returning nothing at the cap => (2) red;
//   `grepExtensions` returning null for an unknown type => (3) red.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { runBuiltinTool } from "../electron/server/providers/tool-runtime.js";
import { CORES } from "../electron/server/runtime/fileAccess.js";

async function withTree(files, fn) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cbase-search-scope-")));
  try {
    for (const [rel, content] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
      fs.writeFileSync(path.join(root, rel), content);
    }
    const tool = (name, args) => runBuiltinTool(name, args, { cwd: root, addDirs: [], env: process.env });
    return await fn({ root, tool });
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
}

test("(1) Glob and Grep name the folders they skipped, with zero hits too; path searches one of them", async () => {
  await withTree({ "src/a.js": "one\n", "build/out.js": "needle\n", ".config/x.js": "needle\n" }, async ({ tool }) => {
    for (const [name, args] of [["Grep", { pattern: "needle" }], ["Glob", { pattern: "**/out.js" }]]) {
      const { content, isError } = await tool(name, args);
      assert.equal(Boolean(isError), false);
      assert.match(content, /^No matches\./, `${name}: nothing outside the skipped folders`);
      assert.match(content, /folders not searched: \.config, build — .*path/, `${name}: names what it skipped and the way in`);
    }
    assert.match((await tool("Grep", { pattern: "one" })).content, /a\.js:1:one\n… \(folders not searched: \.config, build/, "with hits too");
    const inside = await tool("Grep", { pattern: "needle", path: "build" });
    assert.match(inside.content, /out\.js:1:needle$/, "the skipped folder named in path is searched, and nothing is left out there");
  });
  await withTree({ "src/a.js": "one\n" }, async ({ tool }) => {
    assert.equal((await tool("Grep", { pattern: "needle" })).content, "No matches.", "nothing skipped, no line");
  });
});

test("(2) a walk that stops at its cap reports it, with zero hits too", async () => {
  await withTree({ "a.txt": "x", "b.txt": "x", "c.txt": "x" }, async ({ root }) => {
    const o = { skip: ["build"], maxFiles: 2, maxHits: 10, pattern: "nothing", mode: "content", prior: 0, after: 0 };
    for (const [core, options] of [["globCore", o], ["grepCore", o]]) {
      const r = CORES[core](fs, path, root, options);
      assert.equal(r.capped, true, `${core}: stopped at the cap`);
      assert.equal(CORES[core](fs, path, root, { ...options, maxFiles: 3 }).capped, false, `${core}: exactly the cap is complete`);
    }
  });
  const source = fs.readFileSync(new URL("../electron/server/providers/tool-runtime.js", import.meta.url), "utf8");
  const walk = /function walkFiles\([\s\S]*?\n}\n/.exec(source);
  assert.ok(walk, "walkFiles not found in tool-runtime.js");
  assert.match(walk[0], /> maxFiles\) return \{ capped: true/, "the walk in the backend reports the cap like its twin");
});

test("(3) type: a known type or one of its extensions; an unknown one is an error with the known names", async () => {
  await withTree({ "a.tsx": "needle\n", "b.ts": "needle\n", "c.md": "needle\n" }, async ({ tool }) => {
    const files = async (type) => (await tool("Grep", { pattern: "needle", type, output_mode: "files_with_matches" })).content.split("\n").map((f) => path.basename(f)).sort();
    assert.deepEqual(await files("tsx"), ["a.tsx"]);
    assert.deepEqual(await files("ts"), ["a.tsx", "b.ts"]);
    const unknown = await tool("Grep", { pattern: "needle", type: "typescript" });
    assert.equal(unknown.isError, true);
    assert.match(unknown.content, /Unknown type "typescript" — known: js, ts, .*glob/);
  });
});
