// The thread of bounded-work.js: takes one piece of work after the other, says `{ begins: true }` when the deadline starts to count
// and answers `{ result }` or `{ error }`. It may be ended at any point, so it only reads. In B it runs in a worker thread only;
// `WORK` is exported for the guard, which walks a tree that changes under the walk.
import fs from "node:fs";
import path from "node:path";
import { parentPort } from "node:worker_threads";
import { CORES, searchArea, searchLines, searchPattern } from "./fileAccess.js";
import { openFileWithoutReference, traverseWithoutReferences, withLocks } from "./real-path.js";

// The full-text search below `root`. Without `limited` it is the core that also runs in the container of a copy. With it the walk
// goes from pinned folders (O_NOFOLLOW) — a folder the project container replaces by a link between listing and descending does not
// lead out — and the ignore files are read without following links; `area`: the real roots with their locks (real-path.js
// withLocks), null = only pinned. The answer has the shape of `searchCore`.
function search({ root, o, limited, area }, begins) {
  begins();
  if (!limited) return CORES.searchCore(fs, path, root, o);
  const pattern = searchPattern(o);
  if (pattern.error) return { error: pattern.error };
  const areaW = area ? withLocks(area.roots, area.lock) : null;
  const relOf = (abs) => path.relative(root, abs).split(path.sep).join("/");
  const readText = (abs) => {
    let fd;
    try { fd = openFileWithoutReference(abs, areaW); } catch { return null; }
    try { return fs.fstatSync(fd).size <= o.maxFile ? fs.readFileSync(fd, "utf8") : null; } catch { return null; } finally { fs.closeSync(fd); }
  };
  const scope = searchArea(root, o, readText, (w, folder, file) => path.join(w, folder, file));
  const results = [];
  let hits = 0, files = 0, cutOff = false;
  traverseWithoutReferences(root, areaW, (abs, e, { open }) => {
    const rel = relOf(abs);
    if (e.isDirectory()) return !(scope.folderFrom(rel) || pattern.folderFrom(rel));
    if (!e.isFile() || scope.fileFrom(rel) || !pattern.pathMatches(rel)) return false;
    if (++files > o.maxFiles) { cutOff = true; return "hold"; }
    let fd;
    try { fd = open(); } catch { return false; }
    try {
      const st = fs.fstatSync(fd);
      if (!st.isFile() || st.size > o.maxFile) return false;
      const buf = fs.readFileSync(fd);
      if (buf.subarray(0, 8192).includes(0)) return false; // binary
      const r = searchLines(buf.toString("utf8"), pattern, o.maxHits - hits);
      if (r.rows.length) results.push({ rel, matches: r.rows });
      hits += r.n;
      cutOff = hits >= o.maxHits;
    } catch { /* unreadable */ } finally { fs.closeSync(fd); }
    return cutOff ? "hold" : false;
  });
  const openMatches = o.open.filter((rel) => typeof rel === "string" && scope.inArea(rel, pattern));
  return { results, hits, files: results.length, cutOff, openMatches };
}

// The line numbers (1-based) with a match in `content` — `multiline` over the whole text (all spanned lines, empty matches not
// repeated endlessly), otherwise per line. `ms`: the time of the matching itself, for the budget of the caller; the deadline starts
// there too — a huge text that takes long to arrive and to split is not the fault of the expression.
function rows({ source, flags, content, multiline }, begins) {
  const re = new RegExp(source, flags);
  const lines = multiline ? null : content.split("\n");
  begins();
  const start = performance.now();
  const hits = [];
  if (multiline) {
    for (let m; (m = re.exec(content)) !== null;) {
      const startLine = content.slice(0, m.index).split("\n").length;
      const endLine = startLine + (m[0].split("\n").length - 1);
      for (let l = startLine; l <= endLine; l++) hits.push(l);
      if (m.index === re.lastIndex) re.lastIndex++;
    }
  } else {
    for (let i = 0; i < lines.length; i++) { re.lastIndex = 0; if (re.test(lines[i])) hits.push(i + 1); }
  }
  return { hits, ms: performance.now() - start };
}

// The stamps of a language's files (fileAccess.js stampsCore). With `limited` the walk goes from pinned folders like the search above, and
// each file is asked through its opened descriptor.
function stamps({ root, o, limited, area }, begins) {
  begins();
  if (!limited) return CORES.stampsCore(fs, path, root, o);
  const areaW = area ? withLocks(area.roots, area.lock) : null;
  const relOf = (abs) => path.relative(root, abs).split(path.sep).join("/");
  const readText = (abs) => {
    let fd;
    try { fd = openFileWithoutReference(abs, areaW); } catch { return null; }
    try { return fs.fstatSync(fd).size <= 1024 * 1024 ? fs.readFileSync(fd, "utf8") : null; } catch { return null; } finally { fs.closeSync(fd); }
  };
  const scope = searchArea(root, { exclusions: true }, readText, (w, folder, file) => path.join(w, folder, file));
  const files = {};
  let seen = 0, n = 0, clipped = false;
  traverseWithoutReferences(root, areaW, (abs, e, { open }) => {
    const rel = relOf(abs);
    if (e.isDirectory()) return !(o.skip.includes(e.name) || scope.folderFrom(rel));
    if (!e.isFile()) return false;
    if (++seen > o.maxWalk) { clipped = true; return "hold"; }
    if (!o.suffixes.includes(path.extname(e.name).slice(1).toLowerCase()) || scope.fileFrom(rel)) return false;
    if (++n > o.maxFiles) { clipped = true; return "hold"; }
    let fd;
    try { fd = open(); } catch { return false; }
    try { const st = fs.fstatSync(fd); if (st.isFile()) files[rel] = `f:${st.size}:${st.mtimeMs}`; } finally { fs.closeSync(fd); }
    return false;
  }, { onError: (at, e) => { if (path.resolve(at) === path.resolve(root)) throw e; } });
  return { files, clipped };
}

// Which files carry a name (fileAccess.js wordsCore). With `limited` each file is opened through its checked parent folder.
function words({ root, rels, o, limited, area }, begins) {
  begins();
  const areaW = area ? withLocks(area.roots, area.lock) : null;
  return CORES.wordsCore(fs, path, root, rels, o, limited ? (abs) => openFileWithoutReference(abs, areaW) : null);
}

export const WORK = { search, stamps, words, rows };
parentPort?.on("message", ({ kind, data }) => {
  try { parentPort.postMessage({ result: WORK[kind](data, () => parentPort.postMessage({ begins: true })) }); } catch (e) {
    parentPort.postMessage({ error: { code: e?.code, message: String(e?.message || e) } });
  }
});
