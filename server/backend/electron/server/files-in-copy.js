// The code editor's file paths for the project folder of a COPY, or for a folder on a connected MACHINE (its paths follow the machine's
// rules, runtime/machine-paths.js; `projectPath` is its `root`). The async sibling of files.js: the same functions with the same
// answer shapes, but every access goes through the file access (runtime/fileAccess.js) into the copy's container — B sees the main
// project, the overlay view of the copy exists only there. No fallback: if the container fails, the path fails with
// FileAccessError; never a read or write in B in its place.
//
// Caller: devtools/code-route.js, when `opts.instance` is the instance of a copy (project level: the token of a copy or
// `?chat=<chat of the copy>`, devtools/routes.js targetInstance). Workspace level and main stay files.js.
//
// The rules come from files.js (MAX_READ, search caps, resolveInside, toRel — one version); the tree walks have their cores in
// runtime/fileAccess.js (search, names), which carry the same rules into the container. What a copy does NOT have:
//   · the folder download as ZIP (zip.js packs in B): `downloadCopy` reports it, a file goes raw (up to the cap of the line,
//     a message instead of truncation);
//   · the language service of the agents (`/api/lsp` would read B's disk): `supported:false`. The editor of a copy has its own
//     language server INSIDE the copy (`/lsp/*`).
// Guard: server/backend/test/files-in-copy.test.js.
import { pathOf } from "./runtime/machine-paths.js";
import * as access from "./runtime/fileAccess.js";
import { T } from "./i18n.js";
import { HEAVY_DIRS, CHAIN_DEPTH, CHAINS_READ_MAX, MAX_READ, NAME_SEARCH_MAX_FILES, NO_FILE, FAST_WALK_MAX, EMPTY_SEARCH, imageMime, resolveInside, searchDeadlineMs, searchOptions, searchResponse, searchTooLong, textReading, toRel, writeError, uploadTarget } from "./files.js";

const error = (text) => new Error(text);
const there = (inst) => inst.kind === "machine";
const tooMuch = () => Object.assign(error(T`Too large to copy here: at most ${COPY_MAX_IN_COPY} entries, each file at most ${Math.round(access.READ_MAX / 1024 / 1024)} MB. Copy it in the terminal.`), { code: "COPY_TOO_LARGE" });
// What files.js asks via `fs.statSync(abs).isDirectory()` / `statType`: the kind after following the reference.
const targetKind = (e) => (e.kind === "reference" ? e.target?.kind ?? null : e.kind);

/** Directory contents (not recursive) — folders first, then files, alphabetical; `.git` hidden (files.js listDir). */
export async function listDir(inst, projectPath, rel) {
  const path = pathOf(inst);
  const abs = resolveInside(projectPath, rel, path);
  let entries;
  // The container computes the chains of single subfolders (files.js chainsAlongside) in the same call.
  try { entries = await access.list(inst, abs, { chains: { depth: CHAIN_DEPTH, max: CHAINS_READ_MAX, heavy: [...HEAVY_DIRS] } }); } catch (e) {
    if (e?.code === "ENOENT" || e?.code === "ENOTDIR") throw error(T("Not a directory"));
    throw e;
  }
  const out = [];
  for (const e of entries) {
    if (e.name === ".git" || !e.kind) continue; // repo internals out; unreadable → skip
    const symlink = e.kind === "reference";
    const dir = symlink ? e.target?.kind === "folder" : e.kind === "folder";
    const size = symlink ? (e.target ? e.target.size : 0) : e.size;
    const entry = { name: e.name, path: toRel(projectPath, path.join(abs, e.name), path), type: dir ? "dir" : "file", size, symlink, heavy: dir && HEAVY_DIRS.has(e.name) };
    if (dir && !symlink && Array.isArray(e.chain) && e.chain.length) {
      let location = path.join(abs, e.name);
      entry.chain = e.chain.map((name) => { location = path.join(location, name); return { name, path: toRel(projectPath, location, path), type: "dir", size: 0, symlink: false, heavy: HEAVY_DIRS.has(name) }; });
    }
    out.push(entry);
  }
  out.sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === "dir" ? -1 : 1));
  return { path: rel ? String(rel).replace(/^[/\\]+/, "") : "", entries: out };
}

/** Text content of a file; too large / binary → a flag instead of content, an image marked as such (files.js readFile). */
export async function readFile(inst, projectPath, rel) {
  const path = pathOf(inst);
  const abs = resolveInside(projectPath, rel, path);
  const mime = imageMime(abs);
  // An image is not loaded into the editor: `maxBytes` 0 fetches only kind and size (the download delivers the bytes).
  const r = await access.read(inst, abs, { maxBytes: mime ? 0 : MAX_READ });
  if (r.kind === "folder") throw error(T("Is a directory"));
  if (r.kind !== "file") throw error(T("Not a regular file"));
  const p = toRel(projectPath, abs, path);
  if (mime) return { path: p, binary: true, image: true, mime, size: r.size };
  if (r.tooBig) return { path: p, tooLarge: true, size: r.size };
  if (r.data.subarray(0, 8192).includes(0)) return { path: p, binary: true, size: r.size };
  return textReading(p, r.data);
}

/** Which of these files an upload would replace (files.js filesPresent) — one call for all of them. */
export async function filesPresent(inst, projectPath, { dir = "", paths = [] } = {}) {
  const path = pathOf(inst);
  const base = resolveInside(projectPath, dir, path);
  const stamps = await access.stamp(inst, paths.map((rel) => uploadTarget(base, rel, path)));
  return { present: paths.filter((_rel, i) => stamps[i]?.startsWith("f:")) };
}

/** File batch (base64) into a folder; `append` continues a follow-up chunk (files.js uploadFiles). */
export async function uploadFiles(inst, projectPath, { dir = "", files = [] } = {}) {
  const path = pathOf(inst);
  const target = resolveInside(projectPath, dir, path);
  const st = await access.stat(inst, target);
  if (!st || targetKind(st) !== "folder") throw error(T("Target folder not found"));
  const base = path.resolve(target);
  let written = 0;
  for (const f of files) {
    await access.write(inst, uploadTarget(base, f?.path, path), Buffer.from(String(f.dataB64 || ""), "base64"), { append: Boolean(f?.append) });
    written++;
  }
  return { written, dir: toRel(projectPath, base, path) };
}

/**
 * Target of a download: a file raw (`{ dir: false, name, size, data }`, up to the cap of the line — above it an error WITH a message,
 * nothing truncated). A folder as ZIP does not exist from a copy: `{ dir: true, name }`, the caller reports it.
 */
export async function downloadCopy(inst, projectPath, rel) {
  const path = pathOf(inst);
  const abs = resolveInside(projectPath, rel, path);
  const st = await access.stat(inst, abs);
  const kind = st ? targetKind(st) : null;
  if (!kind) throw error(T("Not found"));
  const name = path.basename(abs) || path.basename(path.resolve(projectPath)) || "download";
  if (kind === "folder") return { dir: true, name };
  const r = await access.read(inst, abs);
  if (r.kind !== "file") throw error(T("Not a regular file"));
  if (r.tooBig && there(inst)) throw error(T`File too large to download from here: ${Math.round(r.size / 1024 / 1024)} MB, at most ${Math.round(access.READ_MAX / 1024 / 1024)} MB.`);
  if (r.tooBig) throw error(T`File too large to download from the copy (${r.size} bytes, limit ${access.READ_MAX}) — pack it in the copy's terminal or fetch it.`);
  return { dir: false, name, size: r.data.length, data: r.data };
}

/** Write a file — with `base` only onto that state, without it over nothing but UTF-8 text (files.js writeFile). */
export async function writeFile(inst, projectPath, rel, content, { base = null } = {}) {
  const path = pathOf(inst);
  const abs = resolveInside(projectPath, rel, path);
  const data = Buffer.from(String(content ?? ""), "utf8");
  try {
    const w = await access.write(inst, abs, data, { ...(base ? { expect: base === NO_FILE ? null : base } : { onlyOverText: true }), keepLineEndings: true });
    return { ok: true, path: toRel(projectPath, abs, path), size: w.size, sha: w.sha256 };
  } catch (e) { throw writeError(e, base); }
}

/** Create a file or folder (error if it exists — a reference without a target is an existing name too). */
export async function createEntry(inst, projectPath, rel, type) {
  const path = pathOf(inst);
  const abs = resolveInside(projectPath, rel, path);
  try { await access.create(inst, abs, type === "dir" ? "folder" : "file"); } catch (e) {
    if (e?.code === "EEXIST") throw error(T("Already exists"));
    throw e;
  }
  return { ok: true, path: toRel(projectPath, abs, path), type: type === "dir" ? "dir" : "file" };
}

/** Rename / move. */
export async function renameEntry(inst, projectPath, fromRel, toRel_) {
  const path = pathOf(inst);
  const from = resolveInside(projectPath, fromRel, path);
  const to = resolveInside(projectPath, toRel_, path);
  try { await access.name(inst, from, to); } catch (e) {
    if (e?.code === "ENOENT") throw error(T("Source not found"));
    if (e?.code === "EEXIST") throw error(T("Target already exists"));
    throw e;
  }
  return { ok: true, path: toRel(projectPath, to, path) };
}

/**
 * Copy (explorer like VS Code): the same rules as files.js `copyEntry` (never overwrite ⇒ `TARGET_EXISTS`, no folder into itself —
 * not even through a reference in the target's path, compared by the real location in the container (`stat` → `real`) — not the
 * project folder), every access through the copy's file access. The file access knows no reference as the target of a write: a
 * reference INSIDE a folder is dropped and counted in `omitted` (a reference as the source itself is an error). Every file is one
 * call into the container — hence its own small cap COPY_MAX_IN_COPY; it and the size of each file (limit of the file access) are
 * checked from the plan BEFORE the first effect (otherwise a half copy would be left standing). The permissions (+x) go along.
 */
export const COPY_MAX_IN_COPY = 200;
const targetExists = () => Object.assign(error(T("Target already exists")), { code: "TARGET_EXISTS" });
export async function copyEntry(inst, projectPath, fromRel, toRel_) {
  const path = pathOf(inst);
  const base = path.resolve(projectPath);
  const from = resolveInside(projectPath, fromRel, path);
  const to = resolveInside(projectPath, toRel_, path);
  if (from === base) throw error(T("The project folder itself cannot be copied"));
  if (to === base) throw targetExists();
  if (to === from || to.startsWith(from + path.sep)) throw error(T("A folder cannot be copied into itself"));
  const st = await access.stat(inst, from);
  if (!st) throw error(T("Source not found"));
  if (st.kind === "reference") throw error(there(inst) ? T("A link cannot be copied here. Copy it in the terminal.") : T("A reference cannot be copied in a copy — copy in the copy's terminal."));
  if (await access.stat(inst, to)) throw targetExists();
  // No folder into itself through a reference in the target's path: the real location of the deepest existing target folder against the source's.
  if (st.kind === "folder") {
    let location = path.dirname(to), zst = null;
    while (!(zst = await access.stat(inst, location)) && path.dirname(location) !== location) location = path.dirname(location);
    if (!st.real || !zst?.real) throw error(T("The location of source or target cannot be determined in the copy"));
    if (zst.real === st.real || zst.real.startsWith(st.real + path.sep)) throw error(T("A folder cannot be copied into itself"));
  }
  // The plan BEFORE the first effect: folders before their contents, references and the rest omitted; size and permissions from the listing.
  const plan = [];
  let omitted = 0;
  const collect = async (abs, kind, size, mode) => {
    if (plan.length > COPY_MAX_IN_COPY) return;
    if (kind === "file") { plan.push({ abs, kind, size, mode }); return; }
    if (kind !== "folder") { omitted++; return; }
    plan.push({ abs, kind });
    for (const e of await access.list(inst, abs)) await collect(path.join(abs, e.name), e.kind, e.size, e.mode);
  };
  await collect(from, st.kind, st.size, st.mode);
  const tooBig = plan.find((x) => x.kind === "file" && x.size > access.READ_MAX);
  if (there(inst) && (tooBig || plan.length > COPY_MAX_IN_COPY)) throw tooMuch();
  if (plan.length > COPY_MAX_IN_COPY) {
    throw Object.assign(error(T`Too large to copy in a copy: more than ${COPY_MAX_IN_COPY} entries (cap — each is a call into the container). Copy in the copy's terminal.`), { code: "COPY_TOO_LARGE" });
  }
  if (tooBig) {
    throw Object.assign(error(T`File too large to copy in a copy (${path.relative(path.dirname(from), tooBig.abs)}: ${tooBig.size} bytes, limit ${access.READ_MAX}) — copy in the copy's terminal.`), { code: "COPY_TOO_LARGE" });
  }
  let copied = 0;
  for (const { abs, kind, mode } of plan) {
    const target = path.join(to, path.relative(from, abs));
    try {
      if (kind === "folder") await access.create(inst, target, "folder");
      else {
        const r = await access.read(inst, abs);
        if (r.kind !== "file") { omitted++; continue; }
        if (r.tooBig) throw error(T`File too large to copy in a copy (${r.size} bytes, limit ${access.READ_MAX}) — copy in the copy's terminal.`);
        // expect null: the file must not exist; the source's permissions (+x) go along.
        await access.write(inst, target, r.data, { expect: null, ...(typeof mode === "number" ? { mode } : {}) });
      }
    } catch (e) {
      if (e?.code === "EEXIST" || e?.code === "ECONFLICT") throw targetExists();
      throw e;
    }
    copied++;
  }
  return { ok: true, path: toRel(projectPath, to, path), copied, omitted };
}

/** Delete (file or folder, recursive). The project folder itself cannot be deleted. */
export async function deleteEntry(inst, projectPath, rel) {
  const path = pathOf(inst);
  const abs = resolveInside(projectPath, rel, path);
  if (abs === path.resolve(projectPath)) throw error(T("The project folder cannot be deleted"));
  try { await access.erase(inst, abs); } catch (e) {
    if (e?.code === "ENOENT") throw error(T("Not found"));
    throw e;
  }
  return { ok: true };
}

/** Capped full-text search over the copy's project tree (binary/large files skipped) — like files.js `searchFiles`: exclusions and
 *  ignore files like VS Code (`exclusions`), per line the columns of every hit, `openMatches`; the same deadline and message. */
export async function searchFiles(inst, projectPath, fields, { signal = null } = {}) {
  const path = pathOf(inst);
  const o = searchOptions(fields);
  if (!o.query) return { ...EMPTY_SEARCH };
  const timeout = searchDeadlineMs();
  let r;
  try { r = await access.search(inst, path.resolve(projectPath), o, { timeout, signal }); } catch (e) {
    throw e?.cap === "deadline" ? searchTooLong(timeout) : e;
  }
  return searchResponse(r);
}

/** Quick Open (⌘P) in the copy — like files.js `quickOpenFiles` (scope of the search, order like VS Code), computed in the container. */
export async function quickOpenFiles(inst, projectPath, query, limit = 512, { maxHits = NAME_SEARCH_MAX_FILES, maxWalk = FAST_WALK_MAX } = {}) {
  const path = pathOf(inst);
  const r = await access.fast(inst, path.resolve(projectPath), { query: String(query ?? ""), cap: limit, maxFiles: maxHits, maxWalk });
  return { results: r.results, truncated: Boolean(r.truncated), ...(r.aborted ? { aborted: true, searched: r.searched } : {}) };
}

/** File/path search by NAME (@ mentions): project-relative paths whose path contains the query; shallow and basename hits first. */
export async function findFilesByName(inst, projectPath, query, limit = 30) {
  const path = pathOf(inst);
  const q = String(query || "").toLowerCase();
  const r = await access.names(inst, path.resolve(projectPath), { query: q, skip: [...HEAVY_DIRS], maxFiles: NAME_SEARCH_MAX_FILES });
  const out = r.files;
  const rank = (rel) => {
    const bn = rel.split("/").pop().toLowerCase();
    let x = rel.split("/").length + rel.length / 200;
    if (q && bn.includes(q)) x -= 100;
    if (q && bn.startsWith(q)) x -= 50;
    return x;
  };
  out.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
  return { results: out.slice(0, limit), truncated: out.length > limit || r.stopped };
}
