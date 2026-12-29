// Child chats in the web chat list (spec "Kind-Chats" KC5, KC9): the pure rules EXECUTED, the wiring anchored by path.
//
// (1) EXECUTED: web/src/lib/chat-tree.ts and web/src/lib/archive.ts, compiled here with tsc:
//     - `chatTree`: a child stands DIRECTLY below its parent whatever the input order (an old parent, a new child, other chats in
//       between); siblings and top-level rows keep the input order; levels 0/1/2, a great-grandchild stays on 2; a collapsed parent
//       keeps its row (children count, expanded false) and hides ALL its descendants; a child whose parent is not in the list is a
//       top-level row; a self-reference and a cycle put the chats on the top level; every chat at most once.
//     - `chatDescendants`: children and grandchildren, not siblings, not the chat itself.
//     - `parseCollapsed`/`toggleCollapsed`: unreadable is "nothing collapsed"; toggling twice is back.
//     - `chatDeleteProcedure`: with children the list knows ONE question with the box (no number), ticked ⇒ `?children=delete`,
//       not ticked ⇒ `?children=detach`, cancelled ⇒ no DELETE; without, the plain question and the plain DELETE; a 409 HAS_CHILDREN
//       asks with the SERVER's number and sends the DELETE again with the choice; any other error throws.
//     - `archiveProcedure` with `archiveChildrenSentence`: child chats that go along ask (with the number) even without open shells; a
//       reported 0 asks nothing; a failed precheck names them without a number.
// (2) TEXT (anchors that throw): the list nests its sections and its folders with `chatTree` and the remembered collapsed set, the
//     rail follows the nested order, the row indents by `CHAT_TREE_INDENT` with a guide line and a chevron that does not open the
//     chat; the delete in ChatPane goes through `chatDeleteProcedure` with the list's descendants, the box of the question, the path
//     of the procedure; the precheck type carries `children`.
// (3) Every t("…") key of chat-tree.ts and the new archive sentences has a German pair in i18n-de.ts.
//
// BUILT-IN SABOTAGE: copies of the compiled modules and of the source texts with ONE changed spot; each must break its named check,
// and each spot must exist exactly once (a stale sabotage is red itself).
//
// Run:  node --test web/test/chat-tree.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(here, "..");
const src = (...p) => fs.readFileSync(path.join(webDir, "src", ...p), "utf8");
const tsc = path.join(webDir, "node_modules", "typescript", "bin", "tsc");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-chat-tree-"));
execFileSync(process.execPath, [
  tsc, path.join(webDir, "src", "lib", "chat-tree.ts"), path.join(webDir, "src", "lib", "archive.ts"),
  "--outDir", tmp, "--module", "es2022", "--target", "es2022", "--moduleResolution", "bundler", "--strict",
], { stdio: "pipe" });
const JS = { tree: fs.readFileSync(path.join(tmp, "chat-tree.js"), "utf8"), archive: fs.readFileSync(path.join(tmp, "archive.js"), "utf8") };
let n = 0;
async function load(which, text) {
  const f = path.join(tmp, `${which}-${n++}.mjs`);
  fs.writeFileSync(f, text);
  return import(pathToFileURL(f).href);
}

// ── The seed: a list in "recently active" order (the caller sorts; the tree keeps it) ────────────────────────────────────────────
// p (parent, oldest) with children c1 (newest of all), c2; c1 has g1, g1 has gg (great-grandchild); x and y are unrelated top-level
// chats standing between them; o is a child whose parent is not in the list; s names itself; a ↔ b are a cycle.
const C = (id, parentChatId = null) => ({ id, parentChatId });
const SEED = [C("c1", "p"), C("x"), C("gg", "g1"), C("c2", "p"), C("y"), C("g1", "c1"), C("o", "gone"), C("p"), C("s", "s"), C("a", "b"), C("b", "a")];
const shape = (rows) => rows.map((r) => `${r.chat.id}:${r.depth}:${r.children}:${r.expanded ? "+" : "-"}`).join(" ");

// ── The checks: each a function of the module(s); the sabotages name the one that must break ────────────────────────────────────
const CHECKS = {
  tree(m) {
    const rows = m.chatTree(SEED);
    assert.equal(shape(rows), "x:0:0:+ y:0:0:+ o:0:0:+ p:0:2:+ c1:1:1:+ g1:2:1:+ gg:2:0:+ c2:1:0:+ s:0:0:+ a:0:1:+ b:1:0:+",
      "children directly below the parent, siblings in input order, levels capped at 2, orphan/self on top, cycle broken at the top");
    const ids = rows.map((r) => r.chat.id);
    assert.equal(new Set(ids).size, ids.length, "every chat at most once");
    assert.equal(ids.length, SEED.length, "no chat vanishes");
  },
  places(m) {
    const at = m.chatPlaces(SEED);
    assert.equal(SEED.map((c) => `${c.id}:${at.get(c.id).id}`).join(" "), "c1:p x:x gg:p c2:p y:y g1:p o:o p:p s:s a:a b:b", "the topmost chat above it in the list; an orphan and a cycle stand where they are");
  },
  collapse(m) {
    const rows = m.chatTree(SEED, new Set(["p"]));
    assert.equal(shape(rows), "x:0:0:+ y:0:0:+ o:0:0:+ p:0:2:- s:0:0:+ a:0:1:+ b:1:0:+", "a collapsed parent hides ALL descendants, keeps its row");
    const mid = m.chatTree(SEED, new Set(["c1"]));
    assert.equal(shape(mid), "x:0:0:+ y:0:0:+ o:0:0:+ p:0:2:+ c1:1:1:- c2:1:0:+ s:0:0:+ a:0:1:+ b:1:0:+", "collapsing a child hides only its subtree");
    assert.equal(m.CHAT_TREE_MAX_DEPTH, 2);
    assert.equal(m.CHAT_TREE_INDENT, 14);
  },
  descendants(m) {
    assert.deepEqual(m.chatDescendants(SEED, "p").sort(), ["c1", "c2", "g1", "gg"]);
    assert.deepEqual(m.chatDescendants(SEED, "c1").sort(), ["g1", "gg"]);
    assert.deepEqual(m.chatDescendants(SEED, "x"), []);
    assert.deepEqual(m.chatDescendants(SEED, "a").sort(), ["b"], "a cycle ends, the chat itself is not its own descendant");
  },
  stored(m) {
    assert.deepEqual([...m.parseCollapsed('["a","b",3]')], ["a", "b"]);
    for (const raw of [null, undefined, "", "{", "{}", "7"]) assert.deepEqual([...m.parseCollapsed(raw)], [], String(raw));
    const one = m.toggleCollapsed(new Set(["a"]), "b");
    assert.deepEqual([...one].sort(), ["a", "b"]);
    assert.deepEqual([...m.toggleCollapsed(one, "b")], ["a"]);
    assert.equal(m.CHAT_TREE_COLLAPSED_KEY, "cbase-chat-tree-collapsed");
  },
  async deleting(m) {
    const run = async (known, answers, server = []) => {
      const asked = [], paths = [];
      const r = await m.chatDeleteProcedure("id 1", {
        known,
        ask: async (text, box) => { asked.push([text, box]); return answers.shift() ?? null; },
        erase: async (p) => { paths.push(p); const e = server.shift(); if (e) throw e; return { ok: true, deleted: ["id 1", "kid"] }; },
      });
      return { r, asked, paths };
    };
    // Known children: ONE question with the box, without a number.
    let x = await run(2, [{ box: true }]);
    assert.deepEqual(x.paths, ["/api/chats/id%201?children=delete"]);
    assert.equal(x.asked.length, 1);
    assert.equal(x.asked[0][1], "Also delete the child chats");
    assert.match(x.asked[0][0], /It has child chats: keep them/);
    assert.deepEqual(x.r, { status: "deleted", children: "delete", deleted: ["id 1", "kid"] }, "the server's deleted ids come back");
    x = await run(1, [{ box: false }]);
    assert.deepEqual(x.paths, ["/api/chats/id%201?children=detach"], "not ticked ⇒ the children move up");
    x = await run(3, [null]);
    assert.deepEqual(x.paths, [], "cancelled ⇒ no DELETE");
    assert.deepEqual(x.r, { status: "aborted" });
    // No known children: plain question, plain DELETE.
    x = await run(0, [{ box: false }]);
    assert.deepEqual(x.paths, ["/api/chats/id%201"]);
    assert.equal(x.asked[0][1], null);
    assert.equal(x.asked[0][0], "Delete chat? History, attachments, and artifacts will be permanently removed.");
    assert.deepEqual(x.r, { status: "deleted", children: null, deleted: ["id 1", "kid"] });
    x = await run(0, [null]);
    assert.deepEqual(x.paths, [], "plain question cancelled ⇒ no DELETE");
    // The server knows children the list did not show: the question with ITS number, then the DELETE with the choice.
    const has = (children) => Object.assign(new Error("has children"), { code: "HAS_CHILDREN", children, httpStatus: 409 });
    x = await run(0, [{ box: false }, { box: true }], [has(3)]);
    assert.deepEqual(x.paths, ["/api/chats/id%201", "/api/chats/id%201?children=delete"]);
    assert.match(x.asked[1][0], /It has 3 child chats/);
    x = await run(0, [{ box: false }, { box: false }], [has(1)]);
    assert.deepEqual(x.paths, ["/api/chats/id%201", "/api/chats/id%201?children=detach"]);
    assert.match(x.asked[1][0], /It has 1 child chat: keep it/);
    assert.equal(x.asked[1][1], "Also delete the child chat");
    x = await run(0, [{ box: false }, null], [has("3")]);
    assert.deepEqual(x.paths, ["/api/chats/id%201"], "cancelled after the 409 ⇒ nothing more");
    assert.match(x.asked[1][0], /It has child chats/, "an unreadable number is unknown, never 0");
    await assert.rejects(run(0, [{ box: false }], [Object.assign(new Error("running"), { code: "RUNNING" })]), /running/);
  },
  async archiving(m) {
    const run = async (v) => {
      const asked = [];
      let put = 0;
      const ok = await m.archiveProcedure(v, { question: async (t) => { asked.push(t); return true; }, execute: async () => { put++; } });
      return { ok, asked, put };
    };
    let x = await run({ terminals: 0, children: 2 });
    assert.deepEqual(x.asked, ["Archive? Its 2 child chats go to the archive with it."]);
    assert.equal(x.put, 1);
    x = await run({ terminals: 1, children: 1 });
    assert.deepEqual(x.asked, ["Archive? 1 open shell will be ended. Its 1 child chat goes to the archive with it."]);
    x = await run({ terminals: 0, children: 0 });
    assert.deepEqual(x.asked, [], "a reported 0 asks nothing");
    x = await run({ terminals: 0 });
    assert.deepEqual(x.asked, [], "a server without child chats asks nothing");
    x = await run(null);
    assert.equal(x.asked.length, 1);
    assert.match(x.asked[0], /Child chats, if any, go to the archive with it\.$/, "a failed precheck names them without a number");
  },
};

// ── Wiring: anchors in the source texts ─────────────────────────────────────────────────────────────────────────────────────────
const TEXT = {
  pane: src("components", "chat", "ChatListPane.tsx"),
  rows: src("components", "chat", "ChatListRows.tsx"),
  chat: src("components", "chat", "ChatPane.tsx"),
  apiArchive: src("lib", "api", "archive.ts"),
};
const has = (text, needle, what) => assert.ok(text.includes(needle), `${what}: \`${needle}\` is missing`);
const WIRING = {
  list(t) {
    has(t.pane, "buildSections(looseChats, focusProjectId ? \"recent\" : sortMode, workspace.projects, treeCollapsed, places)", "sections are nested with the collapsed set");
    has(t.pane, "chatTree(inside, treeCollapsed).map((r) => renderRow(r, active))", "folder chats are nested");
    has(t.pane, "{sec.rows.map((r) => renderRow(r, active))}", "sections render their rows");
    has(t.pane, "sections.flatMap((sec) => sec.rows.map((r) => r.chat))", "the rail follows the nested order");
    has(t.pane, "parseCollapsed(localStorage.getItem(CHAT_TREE_COLLAPSED_KEY))", "the collapsed set is read from the device");
    has(t.pane, "localStorage.setItem(CHAT_TREE_COLLAPSED_KEY, JSON.stringify([...next]))", "the collapsed set is remembered");
    for (const prop of ["depth={r.depth}", "childCount={r.children}", "expanded={r.expanded}", "onToggle={() => toggleTree(c.id)}"]) has(t.pane, prop, "renderRow");
    has(t.rows, "rows: chatTree(sec.chats, collapsed)", "every section is nested");
  },
  row(t) {
    has(t.rows, "style={depth > 0 ? { marginLeft: depth * CHAT_TREE_INDENT } : undefined}", "the row indents per level");
    has(t.rows, "data-tree-guide", "the child row's guide line");
    has(t.rows, "onClick={(e) => { e.stopPropagation(); onToggle?.(); }}", "the chevron toggles without opening the chat");
    has(t.rows, "{childCount > 0 ? (", "only a parent has the chevron");
  },
  delete(t) {
    const at = t.chat.indexOf("async function deleteChat(chat: FateChat) {");
    assert.ok(at >= 0, "ChatPane lost deleteChat");
    const body = t.chat.slice(at, t.chat.indexOf("\n  }\n", at));
    has(body, "const below = chatDescendants(chats, chat.id);", "the list's descendants");
    has(body, "known: below.length,", "the procedure learns the known children");
    has(body, "erase: (path) => api(path, { method: \"DELETE\" }),", "the DELETE goes to the procedure's path");
    has(body, "checkMark", "the question carries the box");
    has(body, "const gone = new Set([chat.id, ...r.deleted]);", "what the server deleted is let go of (archived descendants too)");
    has(body, "if (r.children === \"delete\") below.forEach((id) => gone.add(id));", "deleted children are let go of");
    assert.ok(!/api\(`\/api\/chats\/\$\{chat\.id\}`, \{ method: "DELETE" \}\)/.test(body), "a plain DELETE beside the procedure");
    has(t.apiArchive, "children?: number;", "the chat precheck carries `children`");
  },
};

test("the pure rules of child chats hold (tree, collapse, descendants, stored set, delete flow, archive question)", async () => {
  const tree = await load("tree", JS.tree);
  const archive = await load("archive", JS.archive);
  for (const [name, check] of Object.entries(CHECKS)) await check(name === "archiving" ? archive : tree);
});

test("the list, the row and the delete are wired to the rules", () => {
  for (const check of Object.values(WIRING)) check(TEXT);
});

test("every new UI string has a German pair", () => {
  const de = src("lib", "i18n-de.ts");
  const keys = [...src("lib", "chat-tree.ts").matchAll(/\bt\("((?:[^"\\]|\\.)+)"/g)].map((x) => x[1]);
  keys.push("Archive?", "Child chats, if any, go to the archive with it.", "Its 1 child chat goes to the archive with it.",
    "Its {n} child chats go to the archive with it.", "Collapse child chats", "Expand child chats");
  assert.ok(keys.length >= 11, `the key scan found too little (${keys.length})`);
  for (const k of keys) assert.ok(de.includes(`  ${JSON.stringify(k)}: "`), `no German pair for ${JSON.stringify(k)}`);
});

// ── The sabotages ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
const SABOTAGES = {
  "a child stands where its own folder is": { mod: "tree", old: "seen.add(up.id);\n            at = up;", fresh: "seen.add(up.id);", catches: "places" },
  "a cycle stands elsewhere": { mod: "tree", old: "return [c.id, c];", fresh: "return [c.id, at];", catches: "places" },
  "child after its parent only in input order": { mod: "tree", old: "if (p && p !== c.id && present.has(p)) {", fresh: "if (false) {", catches: "tree" },
  "depth not capped": { mod: "tree", old: "depth: Math.min(level, CHAT_TREE_MAX_DEPTH)", fresh: "depth: level", catches: "tree" },
  "orphan dropped": { mod: "tree", old: "        else\n            roots.push(c);", fresh: "        else if (!p)\n            roots.push(c);", catches: "tree" },
  "cycle vanishes": { mod: "tree", old: "    for (const c of chats)\n        if (!placed.has(c.id))\n            walk(c, 0);", fresh: "", catches: "tree" },
  "a placed chat counted as a child": { mod: "tree", old: "(kids.get(c.id) ?? []).filter((k) => !placed.has(k.id));", fresh: "(kids.get(c.id) ?? []);", catches: "tree" },
  "collapse ignored": { mod: "tree", old: "const expanded = !collapsed.has(c.id);", fresh: "const expanded = true;", catches: "collapse" },
  "collapsed descendants lifted to the top": { mod: "tree", old: "        else\n            for (const k of below)\n                hide(k);", fresh: "", catches: "collapse" },
  "grandchildren not counted": { mod: "tree", old: "    stack.push(...(kids.get(k) ?? []));", fresh: "", catches: "descendants" },
  "stored set kept non-strings": { mod: "tree", old: "v.filter((x) => typeof x === \"string\")", fresh: "v", catches: "stored" },
  "known children take the plain path": { mod: "tree", old: "if (known > 0)\n        return withChildren(null);", fresh: "", catches: "deleting" },
  "box inverted": { mod: "tree", old: "a.box ? \"delete\" : \"detach\"", fresh: "a.box ? \"detach\" : \"delete\"", catches: "deleting" },
  "409 HAS_CHILDREN shown as an error": { mod: "tree", old: "if (n === undefined)\n            throw e;", fresh: "throw e;", catches: "deleting" },
  "unreadable number becomes 0": { mod: "tree", old: "n >= 0 ? n : null;", fresh: "n >= 0 ? n : 0;", catches: "deleting" },
  "archive: child chats ask nothing": { mod: "archive", old: ": also ? `${t(\"Archive?\")} ${also}` : null;", fresh: ": null;", catches: "archiving" },
  "archive: failed precheck silent about children": { mod: "archive", old: "if (v == null)\n        return t(\"Child chats, if any, go to the archive with it.\");", fresh: "if (v == null)\n        return \"\";", catches: "archiving" },
};
const SOURCE_SABOTAGES = {
  "sections not nested with the collapsed set": { file: "pane", old: "workspace.projects, treeCollapsed, places)", fresh: "workspace.projects)", catches: "list" },
  "folder chats flat": { file: "pane", old: "chatTree(inside, treeCollapsed).map((r) => renderRow(r, active))", fresh: "inside.map((c) => renderRow({ chat: c, depth: 0, children: 0, expanded: true }, active))", catches: "list" },
  "rail in flat order": { file: "pane", old: "sections.flatMap((sec) => sec.rows.map((r) => r.chat))", fresh: "sections.flatMap((sec) => sec.chats)", catches: "list" },
  "collapsed set not remembered": { file: "pane", old: "localStorage.setItem(CHAT_TREE_COLLAPSED_KEY, JSON.stringify([...next]))", fresh: "void next", catches: "list" },
  "row without indentation": { file: "rows", old: "style={depth > 0 ? { marginLeft: depth * CHAT_TREE_INDENT } : undefined}", fresh: "", catches: "row" },
  "chevron opens the chat": { file: "rows", old: "onClick={(e) => { e.stopPropagation(); onToggle?.(); }}", fresh: "onClick={() => onToggle?.()}", catches: "row" },
  "delete beside the procedure": { file: "chat", old: "erase: (path) => api(path, { method: \"DELETE\" }),", fresh: "erase: () => api(`/api/chats/${chat.id}`, { method: \"DELETE\" }),", catches: "delete" },
  "deleted children kept in the caches": { file: "chat", old: "if (r.children === \"delete\") below.forEach((id) => gone.add(id));", fresh: "", catches: "delete" },
  "the server's deleted ids ignored": { file: "chat", old: "const gone = new Set([chat.id, ...r.deleted]);", fresh: "const gone = new Set([chat.id]);", catches: "delete" },
};

test("SABOTAGE: each changed spot breaks its check", async () => {
  const fresh = { tree: await load("tree", JS.tree), archive: await load("archive", JS.archive) };
  for (const [name, s] of Object.entries(SABOTAGES)) {
    const text = JS[s.mod];
    assert.equal(text.split(s.old).length, 2, `sabotage "${name}": the spot is not exactly once in the compiled ${s.mod} (stale sabotage)`);
    const broken = await load(s.mod, text.replace(s.old, s.fresh));
    const mods = { ...fresh, [s.mod]: broken };
    let red = false;
    try { await CHECKS[s.catches](s.catches === "archiving" ? mods.archive : mods.tree); } catch { red = true; }
    assert.ok(red, `sabotage "${name}" stayed green in "${s.catches}"`);
  }
  for (const [name, s] of Object.entries(SOURCE_SABOTAGES)) {
    const text = TEXT[s.file];
    assert.equal(text.split(s.old).length, 2, `sabotage "${name}": the spot is not exactly once in ${s.file} (stale sabotage)`);
    let red = false;
    try { WIRING[s.catches]({ ...TEXT, [s.file]: text.replace(s.old, s.fresh) }); } catch { red = true; }
    assert.ok(red, `sabotage "${name}" stayed green in "${s.catches}"`);
  }
});
