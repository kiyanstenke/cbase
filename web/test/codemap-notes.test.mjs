// Notes on the code map's functions (spec "Notizen an Funktionen der Codekarte", NO1/NO2), web side. Three parts:
//
// (1) The pure modules, compiled here with tsc and EXECUTED:
//     - lib/api/notes.ts: the contract's paths and bodies (list per project, create with fn/file/name and the trimmed text, PATCH
//       the text, DELETE); a note without its id or function drops; an answer without a note is an error.
//     - lib/codemap-notes.ts: newest first (by creation, stable), the notes per function and their counts, the orphans (NO1: not in
//       the graph; none without a graph), the first line without markdown markers and cut, the target of a new note
//       (`Class.method`), the text gate (1–8000 after trim), the window's place (left of the point near the right edge, above it in
//       the lower half).
// (2) The wiring, read BY PATH with anchors that throw: the grey note mark with its count on function blocks and rows (no colour),
//     a click opens the window; the context menu's "Add note"; the hover card's first line; the "Notes" button in the selection's
//     head over the question field; both maps get counts, preview and the opener; the orphans from the whole graph in a panel
//     behind the status line; ⌘Enter saves, Escape closes, delete asks first, the text renders as Markdown; every change reloads.
// (3) German pairs for the strings of the notes.
//
// COUNTER-TESTS BUILT IN (each a copy with ONE changed spot; the named check must turn red, a stale spot is red too).
//
// Run:  node --test web/test/codemap-notes.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(here, "..");
const tsc = path.join(webDir, "node_modules", "typescript", "bin", "tsc");
const read = (...p) => fs.readFileSync(path.join(webDir, "src", ...p), "utf8");
const SRC = { core: read("lib", "api", "core.ts"), cm: read("lib", "api", "codemap.ts"), napi: read("lib", "api", "notes.ts"), n: read("lib", "codemap-notes.ts") };

// ── (1) Sabotages ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const SABOTAGES = {
  "api: the project id unescaped": { mod: "napi", old: "return normCodeNotes(await transport(`/api/projects/${enc(projectId)}/notes`));", fresh: "return normCodeNotes(await transport(`/api/projects/${projectId}/notes`));", catches: "api" },
  "api: a note without its function kept": { mod: "napi", old: "  if (!id || !fn) return null;\n", fresh: "  if (!id) return null;\n", catches: "api" },
  "api: the text goes out untrimmed": { mod: "napi", old: "name: body.name, text: body.text.trim() })", fresh: "name: body.name, text: body.text })", catches: "api" },
  "api: the file is not sent": { mod: "napi", old: "{ fn: body.fn, file: body.file, name: body.name,", fresh: "{ fn: body.fn, name: body.name,", catches: "api" },
  "api: edit as PUT": { mod: "napi", old: "json(\"PATCH\", { text: text.trim() })", fresh: "json(\"PUT\", { text: text.trim() })", catches: "api" },
  "api: delete as POST": { mod: "napi", old: "{ method: \"DELETE\" }", fresh: "{ method: \"POST\" }", catches: "api" },
  "api: an answer without a note passes": { mod: "napi", old: "  if (!note) throw new Error(\"no note in the answer\");\n", fresh: "", catches: "api" },
  "order: oldest first": { mod: "n", old: ": a.createdAt < b.createdAt ? 1 : -1));", fresh: ": a.createdAt < b.createdAt ? -1 : 1));", catches: "group" },
  "group: one note per function": { mod: "n", old: "if (l) l.push(n); else out.set(n.fn, [n]);", fresh: "out.set(n.fn, [n]);", catches: "group" },
  "orphans: all without a graph": { mod: "n", old: "if (!functions) return [];", fresh: "if (!functions) return [...notes];", catches: "orphans" },
  "orphans: the living ones": { mod: "n", old: "notes.filter((n) => !ids.has(n.fn))", fresh: "notes.filter((n) => ids.has(n.fn))", catches: "orphans" },
  "first line: markers kept": { mod: "n", old: ".replace(/^\\s*(?:#{1,6}\\s+|>\\s*|[-*+]\\s+(?:\\[[ xX]\\]\\s+)?|\\d+[.)]\\s+)*/, \"\")", fresh: "", catches: "text" },
  "first line: an empty first line": { mod: "n", old: "    if (line) return line.length", fresh: "    return line.length", catches: "text" },
  "first line: not cut": { mod: "n", old: "return line.length > max ?", fresh: "return false ?", catches: "text" },
  "target: the container dropped": { mod: "n", old: "name: f.container ? `${f.container}.${f.name}` : f.name", fresh: "name: f.name", catches: "text" },
  "text: no cap": { mod: "n", old: "return s.length > 0 && s.length <= NOTE_MAX;", fresh: "return s.length > 0;", catches: "text" },
  "text: blanks pass": { mod: "n", old: "  const s = text.trim();\n", fresh: "  const s = text;\n", catches: "text" },
  "place: never to the left": { mod: "n", old: "right ? x + NOTE_GAP : x - NOTE_GAP - NOTE_W", fresh: "x + NOTE_GAP", catches: "place" },
  "place: never above": { mod: "n", old: "if (y > h / 2) return", fresh: "if (false) return", catches: "place" },
};

// Compile in ONE tsc run: api/ (core, codemap, notes), the module beside it, one copy per sabotage.
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-codemap-notes-"));
const src = path.join(tmp, "src"), out = path.join(tmp, "out");
fs.mkdirSync(path.join(src, "api"), { recursive: true });
const FILE = { core: "api/core.ts", cm: "api/codemap.ts", napi: "api/notes.ts", n: "codemap-notes.ts" };
for (const [k, f] of Object.entries(FILE)) fs.writeFileSync(path.join(src, f), SRC[k]);
const copies = Object.entries(SABOTAGES).map(([name, s], i) => {
  const file = s.mod === "napi" ? `api/sabotage-${i}.ts` : `sabotage-${i}.ts`;
  fs.writeFileSync(path.join(src, file), SRC[s.mod].replace(s.old, s.fresh));
  return { name, ...s, file, places: SRC[s.mod].split(s.old).length - 1 };
});
try {
  execFileSync(process.execPath, [tsc, ...Object.values(FILE).map((f) => path.join(src, f)), ...copies.map((c) => path.join(src, c.file)), "--outDir", out, "--rootDir", src,
    "--module", "es2022", "--target", "es2022", "--moduleResolution", "bundler", "--lib", "es2022,dom", "--strict", "--types", "node"], { stdio: "pipe", cwd: webDir });
} catch (e) {
  const text = `${String(e.stdout || "")}${String(e.stderr || "")}`;
  const realError = text.split("\n").filter((z) => /error TS\d+/.test(z) && !/sabotage-\d+\.ts\(/.test(z));
  if (realError.length || !fs.existsSync(path.join(out, "codemap-notes.js"))) throw new Error(`tsc: ${text}`.slice(0, 4000));
}
const load = (file) => import(pathToFileURL(path.join(out, file.replace(/\.ts$/, ".js"))).href);
const REAL = { napi: await load(FILE.napi), n: await load(FILE.n) };
const sabotaged = await Promise.all(copies.map(async (c) => ({ ...c, module: await load(c.file) })));
try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* cleanup says nothing about the product */ }

// ── Fixture ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const N = (id, fn, at, text = "x") => ({ id, fn, file: fn.split("#")[0], name: fn.split("#")[1], text, createdAt: at, updatedAt: at });
const NOTES = [
  N("n1", "src/a.ts#outer", "2026-12-01T10:00:00Z", "old"),
  N("n2", "src/a.ts#outer", "2026-12-03T10:00:00Z", "new"),
  N("n3", "src/b.ts#gone", "2026-12-02T10:00:00Z", "orphan"),
  N("n4", "src/a.ts#inner", "2026-12-02T10:00:00Z"),
];
const FNS = [{ id: "src/a.ts#outer" }, { id: "src/a.ts#inner" }];

// ── Checks ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const CHECKS = {
  async api({ napi }) {
    const calls = [];
    const answers = [];
    napi.setNotesTransport(async (url, opts) => { calls.push({ url, method: opts?.method ?? "GET", body: opts?.body ? JSON.parse(opts.body) : undefined }); return answers.shift(); });
    try {
      answers.push({ notes: [{ id: "a", fn: "f#x", text: "t", createdAt: "c" }, { id: "b" }, { fn: "f#y" }] });
      const list = await napi.notesList("p 1");
      assert.equal(calls[0].url, "/api/projects/p%201/notes", "the list path");
      assert.deepEqual(list, [{ id: "a", fn: "f#x", file: "", name: "f#x", text: "t", createdAt: "c", updatedAt: "c" }], "a note without its id or function drops");
      answers.push({ note: { id: "n", fn: "src/a.ts#outer" } });
      const made = await napi.notesCreate("p", { fn: "src/a.ts#outer", file: "src/a.ts", name: "outer", text: "  hi \n" });
      assert.deepEqual(calls[1], { url: "/api/projects/p/notes", method: "POST", body: { fn: "src/a.ts#outer", file: "src/a.ts", name: "outer", text: "hi" } }, "a new note: fn, file, name and the trimmed text");
      assert.equal(made.id, "n");
      answers.push({ note: { id: "n", fn: "f" } });
      await napi.notesPatch("n/1", " edit ");
      assert.deepEqual(calls[2], { url: "/api/notes/n%2F1", method: "PATCH", body: { text: "edit" } }, "an edit");
      answers.push(undefined);
      await napi.notesDelete("n");
      assert.deepEqual([calls[3].url, calls[3].method], ["/api/notes/n", "DELETE"]);
      answers.push({});
      await assert.rejects(napi.notesPatch("n", "x"), /no note/, "an answer without a note is an error");
    } finally { napi.setNotesTransport(null); }
  },
  group({ n }) {
    assert.deepEqual(n.newestFirst(NOTES).map((x) => x.id), ["n2", "n4", "n3", "n1"], "newest first, a tie by id");
    const by = n.notesByFn(NOTES);
    assert.deepEqual(by.get("src/a.ts#outer").map((x) => x.id), ["n2", "n1"], "per function, newest first");
    assert.deepEqual([...n.noteCounts(by)].sort(), [["src/a.ts#inner", 1], ["src/a.ts#outer", 2], ["src/b.ts#gone", 1]], "the counts");
  },
  orphans({ n }) {
    assert.deepEqual(n.orphanNotes(NOTES, FNS).map((x) => x.id), ["n3"], "only notes whose function left the graph");
    assert.deepEqual(n.orphanNotes(NOTES, null), [], "no graph yet: no orphan");
  },
  text({ n }) {
    assert.equal(n.firstLine("\n\n## Why **this** exists\nmore"), "Why this exists", "the first line with words, without markers");
    assert.equal(n.firstLine("- [x] done `here`"), "done here");
    assert.equal(n.firstLine("a".repeat(150), 20), `${"a".repeat(19)}…`, "cut");
    assert.equal(n.firstLine("   \n"), "");
    assert.deepEqual(n.noteTarget({ id: "f#S.load", file: "f", name: "load", container: "S" }), { fn: "f#S.load", file: "f", name: "S.load" }, "a method by its container");
    assert.deepEqual(n.noteTarget({ id: "f#g", file: "f", name: "g", container: null }).name, "g");
    assert.equal(n.noteTextOk("  "), false, "blank");
    assert.equal(n.noteTextOk(" a "), true);
    assert.equal(n.noteTextOk("a".repeat(8000)), true);
    assert.equal(n.noteTextOk("a".repeat(8001)), false, "over the cap");
  },
  place({ n }) {
    assert.deepEqual(n.notePlace(100, 100, 1000, 800), { left: 112, top: 100, maxHeight: 688 }, "right of and below the point");
    const l = n.notePlace(900, 100, 1000, 800);
    assert.equal(l.left, 900 - 12 - n.NOTE_W, "near the right edge: left of the point");
    const up = n.notePlace(100, 700, 1000, 800);
    assert.deepEqual([up.top, up.bottom, up.maxHeight], [undefined, 100, 688], "in the lower half: above the point");
  },
};
const WHICH = { api: "napi", group: "n", orphans: "n", text: "n", place: "n" };

test("(1) notes: the API seam, grouping, orphans, text, place", async () => {
  for (const [name, check] of Object.entries(CHECKS)) {
    try { await check(REAL); } catch (e) { e.message = `${name}: ${e.message}`; throw e; }
  }
});

test("(1) counter-tests: every sabotage hits exactly one spot and its check turns red", async (t) => {
  const missed = [];
  for (const s of sabotaged) {
    assert.equal(s.places, 1, `sabotage "${s.name}" is stale: its spot appears ${s.places} times`);
    assert.equal(WHICH[s.catches], s.mod, `sabotage "${s.name}" names a check of another module`);
    let red = false;
    try { await CHECKS[s.catches]({ ...REAL, [s.mod]: s.module }); } catch { red = true; }
    if (!red) missed.push(s.name);
  }
  t.diagnostic(`sabotages: ${sabotaged.length}`);
  assert.deepEqual(missed, [], "every sabotage is caught");
});

// ── (2) Wiring, by path ───────────────────────────────────────────────────────────────────────────────────────────────────────────
const V = "components/codemap/CodemapView.tsx", C = "components/codemap/CodemapCanvas.tsx", W = "components/codemap/CodemapNotes.tsx", D = "components/codemap/notesData.ts";
const WIRES = Object.fromEntries([V, C, W, D].map((f) => [f, read(...f.split("/"))]));
const has = (w, file, needle, what) => { if (!w[file].includes(needle)) throw new Error(`${file}: ${what} (anchor ${JSON.stringify(needle)} missing)`); };
const count = (w, file, needle) => w[file].split(needle).length - 1;
const SOURCE_CHECKS = {
  mark(w) {
    has(w, C, "{notedAt(f.id)}", "NO2: the note mark on a function block");
    has(w, C, "{notedAt(id)}", "and on a row");
    const at = w[C].indexOf("const notedAt = ");
    const body = w[C].slice(at, w[C].indexOf("};\n", at));
    if (at < 0 || /accent|danger|warn|ok\//.test(body)) throw new Error(`${C}: the note mark is grey, no colour`);
    has(w, C, "onClick={(e) => { e.stopPropagation(); onNotes(id, at(e), false); }} data-codemap-noted={n}>", "a click opens the window beside it");
    for (const p of ["noted={nt.counts}", "notePreview={notePreview}", "onNotes={openNotes}"]) if (count(w, V, p) !== 2) throw new Error(`${V}: both maps get ${p}`);
  },
  ways(w) {
    has(w, C, "onClick={() => { if (menu.note) onNotes(menu.note, { x: menu.x, y: menu.y }, true); setMenu(null); }} data-codemap-menu-note>", "the context menu's \"Add note\" opens the window to write");
    has(w, C, "openMenu(e, n.key, id, id); }}", "the menu on a row adds to the row's function");
    has(w, C, "openMenu(e, n.key, n.key, n.kind === \"function\" ? n.fn ?? null : null);", "on a box only a function block takes a note");
    has(w, C, "{bar.fn && onNotes && (", "the selection's head offers \"Notes\" for a function");
    has(w, C, "impact: canImpact ? selFn.id : null, fn: selFn.id };", "the bar knows the selected function");
    has(w, V, "compact onNotes={notesFromBar} notes={bar.fn ? nt.counts.get(bar.fn) ?? 0 : 0} />", "the field's head carries it, with the count");
    has(w, C, "{notePreview?.get(f.id) && (", "the hover card shows the newest note's first line");
    has(w, V, "[fn, firstLine(l[0].text)]", "the first line of the newest");
  },
  orphans(w) {
    has(w, V, "orphanNotes(nt.notes, graph ? graph.functions : null)", "NO1: orphans against the whole graph, not the filtered one");
    has(w, V, "{orphans.length > 0 && <button", "a quiet entry in the status line");
    has(w, V, "{panel === \"orphans\" && <OrphanNotes t={t} notes={orphans} onRemove={nt.remove} />}", "listed in the left panel, deletable");
  },
  window(w) {
    has(w, W, "if (saveKey(e)) { e.preventDefault(); onSave(); }", "⌘Enter saves");
    has(w, W, "onEscape={onClose} placeholder={t(\"Add a note… (Markdown)\")}", "Escape in the new note's field closes the window");
    if (count(w, W, "if (window.confirm(t(\"Delete this note? This cannot be undone.\")))") !== 2) throw new Error(`${W}: delete asks first, in the window and the orphans`);
    has(w, W, "<Markdown src={note.text} />", "a note renders as Markdown");
    has(w, W, "const add = async () => { if (noteTextOk(draft) && (await onAdd(draft))) setDraft(\"\"); };", "a saved note empties the field, a failed one keeps it");
    if (count(w, D, "refresh(); return true;") !== 3) throw new Error(`${D}: every change reloads the notes`);
    has(w, D, "}, [projectId, tick]);", "read per project and again after a change");
  },
};
const SOURCE_SABOTAGES = {
  "the note mark in accent": { file: C, old: "rounded-full px-1 text-[10px] tabular-nums text-dim hover:bg-hover hover:text-fg\" title={t(\"{n} notes\"", fresh: "rounded-full px-1 text-[10px] tabular-nums text-accent hover:bg-hover hover:text-fg\" title={t(\"{n} notes\"", catches: "mark" },
  "rows without the note mark": { file: C, old: "{notedAt(id)}", fresh: "", catches: "mark" },
  "the mark opens nothing": { file: C, old: "onNotes(id, at(e), false); }} data-codemap-noted", fresh: "}} data-codemap-noted", catches: "mark" },
  "the menu adds no note": { file: C, old: "if (menu.note) onNotes(menu.note, { x: menu.x, y: menu.y }, true); setMenu(null);", fresh: "setMenu(null);", catches: "ways" },
  "the menu on a row notes nothing": { file: C, old: "openMenu(e, n.key, id, id); }}", fresh: "openMenu(e, n.key, id, null); }}", catches: "ways" },
  "no Notes in the head": { file: V, old: "compact onNotes={notesFromBar}", fresh: "compact", catches: "ways" },
  "the card without the note": { file: C, old: "{notePreview?.get(f.id) && (", fresh: "{false && (", catches: "ways" },
  "orphans against the filtered map": { file: V, old: "orphanNotes(nt.notes, graph ? graph.functions : null)", fresh: "orphanNotes(nt.notes, fg ? fg.functions : null)", catches: "orphans" },
  "orphans listed nowhere": { file: V, old: "{panel === \"orphans\" && <OrphanNotes", fresh: "{false && <OrphanNotes", catches: "orphans" },
  "⌘Enter does nothing": { file: W, old: "if (saveKey(e)) { e.preventDefault(); onSave(); }", fresh: "if (saveKey(e)) { e.preventDefault(); }", catches: "window" },
  "delete without asking": { file: W, old: "onClick={() => { if (window.confirm(t(\"Delete this note? This cannot be undone.\"))) void onRemove(note.id); }}", fresh: "onClick={() => void onRemove(note.id)}", catches: "window" },
  "a note as plain text": { file: W, old: "<Markdown src={note.text} />", fresh: "{note.text}", catches: "window" },
  "an edit does not reload": { file: D, old: "try { await notesPatch(id, text); setError(null); refresh(); return true; }", fresh: "try { await notesPatch(id, text); setError(null); return true; }", catches: "window" },
};

test("(2) wiring: the mark, the ways in, the orphans, the window", () => {
  for (const [name, check] of Object.entries(SOURCE_CHECKS)) {
    try { check(WIRES); } catch (e) { e.message = `${name}: ${e.message}`; throw e; }
  }
});

test("(2) counter-tests on the wiring: every sabotage is caught", () => {
  const missed = [];
  for (const [name, s] of Object.entries(SOURCE_SABOTAGES)) {
    assert.equal(WIRES[s.file].split(s.old).length - 1, 1, `sabotage "${name}" is stale`);
    let red = false;
    try { SOURCE_CHECKS[s.catches]({ ...WIRES, [s.file]: WIRES[s.file].replace(s.old, s.fresh) }); } catch { red = true; }
    if (!red) missed.push(name);
  }
  assert.deepEqual(missed, []);
});

// ── (3) German pairs ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
test("(3) every string of the notes has its German pair", () => {
  const de = read("lib", "i18n-de.ts");
  const keys = new Set(["{n} notes", "Add note", "Notes", "Notes on this function", "Orphaned notes", "Orphaned notes: {n}"]);
  for (const m of WIRES[W].matchAll(/\bt\("((?:[^"\\]|\\.)+)"/g)) keys.add(JSON.parse(`"${m[1]}"`));
  assert.ok(keys.size > 12, `the anchor found the keys (${keys.size})`);
  const missing = [...keys].filter((k) => !de.includes(`  ${JSON.stringify(k)}: "`));
  assert.deepEqual(missing, [], "German pairs");
});
