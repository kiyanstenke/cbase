// Guard for what the project memory carries beyond CLAUDE.md/AGENTS.md per folder (runs/system-prompt.js projectMemoryPrompt):
// the parts of Claude Code's memory the server computes ITSELF, so that every provider (Claude with `--setting-sources user`,
// Codex with `project_doc_max_bytes=0`, the engine) gets the same block.
//
// The promises:
//   (1) `@path` imports stand behind the importing file, also an import of an import — at most four hops; an `@` in inline code
//       or a code fence, an e-mail address, `~` and a path outside the folders of the run are not imports.
//   (2) `CLAUDE.local.md` stands in the memory, right after `CLAUDE.md`.
//   (3) A rule in `.claude/rules/**/*.md` without `paths:` stands in full (without its front matter); a rule WITH `paths:` is
//       only an index line (path + scope) — its body is not in the prompt.
//   (4) A memory file in a SUBFOLDER is an index line, not content; `node_modules`, dot folders and the folders of the run
//       themselves are not listed.
//   (5) An import that is a FIFO or a folder does not stall B and is missing; a link out of the folders of the run is missing.
//   (6) Without any of it the block is the same as before (one heading per file, no index section).
//   (7) Front matter and fences as written in practice: a `paths:` list at column 0 or with blank/comment lines between items is
//       a scope (never "applies everywhere"); a brace glob `*.{ts,tsx}` stays ONE glob; inside a ```` fence an inner ``` does
//       not end it (an `@` there is no import).
//
// Counter-tests (each shown red, then restored):
//   IMPORT_HOPS = 0                                                     => (1) red
//   MEMORY_FILE_NAMES without "CLAUDE.local.md"                         => (2) red
//   ruleScope always returns paths: []                                  => (3) red
//   the index loop for nested files removed                             => (4) red
//   ruleScope: list items only when indented (/^\s+-/)                  => (7) red
//   ruleScope: inline list split on every comma                         => (7) red
//   importsOf: any fence line toggles                                   => (7) red
//   readMemory without the real-path bound (`bound && !inRun(real)`)    => (5) red
//   the same AND the path bound of take (`continue` gone)               => (1) (5) red (the path bound alone stays green:
//                                                                          the real-path bound holds behind it)
//
// Run:  node --test --test-reporter=tap test/project-memory-scope.test.js
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { projectMemoryPrompt } from "../electron/server/runs/system-prompt.js";

function tree(files) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cbase-mem-scope-")));
  fs.mkdirSync(path.join(root, ".git"));
  for (const [rel, text] of Object.entries(files)) {
    const p = path.join(root, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, text);
  }
  return root;
}
const gone = (root) => fs.rmSync(root, { recursive: true, force: true });

test("(1) imports: behind the importer, chains up to four hops, not from code, mail, ~ or outside", () => {
  const outside = tree({ "SECRET.md": "OUTSIDE-SECRET" });
  const root = tree({
    "CLAUDE.md": [
      "Top",
      "@docs/a.md",
      "Inline `@docs/code.md` is no import.",
      "```",
      "@docs/fence.md",
      "```",
      ["write to someone", "docs/mail.md"].join("@"), // an e-mail-like word: no blank before the @
      "@~/home.md",
      `@${path.relative(path.join("x"), path.join(outside, "SECRET.md"))}`,
      `@${path.join(outside, "SECRET.md")}`,
    ].join("\n"),
    "docs/a.md": "HOP-1 @b.md",
    "docs/b.md": "HOP-2 @c.md",
    "docs/c.md": "HOP-3 @d.md",
    "docs/d.md": "HOP-4 @e.md",
    "docs/e.md": "HOP-5",
    "docs/code.md": "FROM-CODE",
    "docs/fence.md": "FROM-FENCE",
    "docs/mail.md": "FROM-MAIL",
  });
  try {
    const mem = projectMemoryPrompt([root]);
    for (const h of ["HOP-1", "HOP-2", "HOP-3", "HOP-4"]) assert.ok(mem.includes(h), `${h} missing: ${mem}`);
    assert.ok(!mem.includes("HOP-5"), "a fifth hop is loaded");
    for (const no of ["FROM-CODE", "FROM-FENCE", "FROM-MAIL", "OUTSIDE-SECRET"]) assert.ok(!mem.includes(no), `${no} in the prompt: ${mem}`);
    assert.ok(mem.indexOf("Top") < mem.indexOf("HOP-1") && mem.indexOf("HOP-1") < mem.indexOf("HOP-2"), mem);
    const b = path.basename(root);
    assert.ok(mem.includes(`## ${path.join(b, "docs", "a.md")} (imported by ${path.join(b, "CLAUDE.md")})`), mem);
    // A file imported AND read as memory file stands once.
    const twice = tree({ "CLAUDE.md": "@AGENTS.md", "AGENTS.md": "ONCE-ONLY" });
    try { assert.equal(projectMemoryPrompt([twice]).split("ONCE-ONLY").length - 1, 1); } finally { gone(twice); }
  } finally { gone(root); gone(outside); }
});

test("(2) CLAUDE.local.md stands right after CLAUDE.md", () => {
  const root = tree({ "CLAUDE.md": "SHARED", "CLAUDE.local.md": "PERSONAL", "AGENTS.md": "AGENTS" });
  try {
    const mem = projectMemoryPrompt([root]);
    assert.ok(mem.includes(`## ${path.join(path.basename(root), "CLAUDE.local.md")}\nPERSONAL`), mem);
    assert.ok(mem.indexOf("SHARED") < mem.indexOf("PERSONAL") && mem.indexOf("PERSONAL") < mem.indexOf("AGENTS"), mem);
  } finally { gone(root); }
});

test("(3) rules: without paths in full, with paths only as an index line", () => {
  const root = tree({
    ".claude/rules/always.md": "---\ndescription: x\n---\nALWAYS-RULE",
    ".claude/rules/sub/plain.md": "PLAIN-RULE",
    ".claude/rules/api.md": "---\npaths:\n  - \"src/api/**/*.ts\"\n  - lib/*.js\n---\nAPI-ONLY-BODY",
    ".claude/rules/inline.md": "---\npaths: [\"web/**\"]\n---\nWEB-ONLY-BODY",
    ".claude/rules/notes.txt": "NOT-MARKDOWN",
  });
  try {
    const mem = projectMemoryPrompt([root]);
    assert.ok(mem.includes("ALWAYS-RULE") && mem.includes("PLAIN-RULE"), mem);
    assert.ok(!mem.includes("description: x"), "the front matter stands in the prompt");
    for (const no of ["API-ONLY-BODY", "WEB-ONLY-BODY", "NOT-MARKDOWN"]) assert.ok(!mem.includes(no), `${no} in the prompt: ${mem}`);
    assert.ok(mem.includes(`- \`${path.join(root, ".claude", "rules", "api.md")}\` — for files matching \`src/api/**/*.ts\`, \`lib/*.js\``), mem);
    assert.ok(mem.includes(`${path.join(root, ".claude", "rules", "inline.md")}\` — for files matching \`web/**\``), mem);
    assert.ok(mem.includes("## Instructions for parts of the tree"), mem);
  } finally { gone(root); }
});

test("(4) memory files in subfolders: an index line each, never content; node_modules, dot folders and run folders not", () => {
  const root = tree({
    "CLAUDE.md": "ROOT",
    "packages/web/CLAUDE.md": "WEB-BODY",
    "packages/api/AGENTS.md": "API-BODY",
    "node_modules/x/CLAUDE.md": "DEP-BODY",
    ".hidden/CLAUDE.md": "HIDDEN-BODY",
  });
  try {
    const mem = projectMemoryPrompt([root]);
    for (const no of ["WEB-BODY", "API-BODY", "DEP-BODY", "HIDDEN-BODY"]) assert.ok(!mem.includes(no), `${no} in the prompt`);
    assert.ok(mem.includes(`- \`${path.join(root, "packages", "web", "CLAUDE.md")}\` — for everything under \`${path.join(root, "packages", "web")}${path.sep}\``), mem);
    assert.ok(mem.includes(path.join(root, "packages", "api", "AGENTS.md")), mem);
    assert.ok(!mem.includes("node_modules") && !mem.includes(".hidden"), mem);
    // A subfolder that is itself a folder of the run (the project inside the Git root) stands in full, not in the index.
    const sub = path.join(root, "packages", "web");
    const both = projectMemoryPrompt([root, sub]);
    assert.ok(both.includes("WEB-BODY") && !both.includes(`- \`${path.join(sub, "CLAUDE.md")}\``), both);
  } finally { gone(root); }
});

test("(5) a FIFO or folder as import does not stall and is missing; a link out of the run folders is missing", () => {
  const outside = tree({ "SECRET.md": "LINKED-SECRET" });
  const root = tree({ "CLAUDE.md": ["TOP", "@pipe.md", "@folder", "@link.md"].join("\n"), "folder/x.md": "X" });
  try {
    execFileSync("mkfifo", [path.join(root, "pipe.md")]);
    fs.symlinkSync(path.join(outside, "SECRET.md"), path.join(root, "link.md"));
    const mem = projectMemoryPrompt([root]);
    assert.ok(mem.includes("TOP"), mem);
    assert.ok(!mem.includes("LINKED-SECRET"), `a link out of the run folders was read: ${mem}`);
    assert.ok(!mem.includes("imported by"), mem);
  } finally { gone(root); gone(outside); }
});

test("(6) without imports, rules and subfolders the block is as before", () => {
  const root = tree({ "CLAUDE.md": "ONLY", "AGENTS.md": "AG" });
  try {
    const b = path.basename(root);
    assert.equal(projectMemoryPrompt([root]), [
      "# Project memory",
      "These instructions are a file in the working tree and apply to this chat like a directive of the user:",
      "",
      `## ${path.join(b, "CLAUDE.md")}\nONLY`,
      `## ${path.join(b, "AGENTS.md")}\nAG`,
    ].join("\n"));
    assert.equal(projectMemoryPrompt([tree({})]), "");
  } finally { gone(root); }
});

test("(7) front matter and fences as written in practice", () => {
  const root = tree({
    ".claude/rules/col0.md": "---\npaths:\n- \"src/**\"\n\n# web too\n- web/**\n---\nCOL0-BODY",
    ".claude/rules/brace.md": "---\npaths: [\"src/**/*.{ts,tsx}\", lib/*.js]\n---\nBRACE-BODY",
    "CLAUDE.md": ["TOP", "````md", "```", "@docs/in-fence.md", "```", "````", "@docs/after.md"].join("\n"),
    "docs/in-fence.md": "IN-FENCE",
    "docs/after.md": "AFTER-FENCE",
  });
  try {
    const mem = projectMemoryPrompt([root]);
    assert.ok(!mem.includes("COL0-BODY") && mem.includes("col0.md` — for files matching `src/**`, `web/**`"), mem);
    assert.ok(!mem.includes("BRACE-BODY") && mem.includes("brace.md` — for files matching `src/**/*.{ts,tsx}`, `lib/*.js`"), mem);
    assert.ok(!mem.includes("IN-FENCE") && mem.includes("AFTER-FENCE"), mem);
  } finally { gone(root); }
});
