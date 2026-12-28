// The boundary of the language service — what B passes on to a client from a server's response, what it reads from disk and
// where it writes.
//
// THE TARGET of a request is computed by the caller (lsp/ never imports runs/ — devtools/code-route.js or devtools/routes.js):
//   `{ projectId, instance (object | null), root (project folder), base (root of the relative `file`: project or workspace
//      folder, null for agents), area? (real roots of the instance, runs/runtime-limit.js — only a relocated project),
//      beforeWrite? (setup lock) }`.
//
// INSIDE is a location below the project folder (lexically or after realpath — macOS reports /private/var for /var) or in the
// instance's area. Everything else is OUTSIDE:
//   - a location pointing outside (`lib.dom.d.ts`, the Python standard library) goes out with the absolute path and a token
//     (`external: { token }`, lsp/sessions.js rememberExternal, 30 min) — it is read ONLY through `read` with that token (B reads
//     only what the server itself named), in the project container through `head -c` with a cap and a deadline;
//   - a WorkspaceEdit with ONE location outside ⇒ 403 OUTSIDE, nothing at all is returned; creating/renaming/deleting files
//     (`documentChanges` with `kind`) counts as outside.
// READING from disk (agents without a buffer) only through the descriptor (O_NONBLOCK, a regular file only; in the area through
// runtime/real-path.js readInArea) — never `readFileSync` on a path of the project: a FIFO would stall the WHOLE backend
// (guard: server/backend/test/language-service-fifo.test.js). B never reads a COPY from its own disk (that would be the main
// instance): for an agent B reads and writes there through the copy's container (runtime/fileAccess.js — readDiskAgent,
// writeEverythingOrNothingCopy), never with a fallback to B.
// WRITING is all or nothing: first check every file, compute every new text and open every file for writing once the way it will be
// written (a read-only file, a link out of the area: 409, nothing written), then ask the lock (`beforeWrite`), then write —
// in the area through the opened, checked parent folder (openFileWithoutReference: O_NOFOLLOW|O_NONBLOCK, truncated only after
// the check), in a copy with a sha256 comparison in the container (`expect`). Read strictly (runtime/text-bytes.js decodeText): a file
// that is not UTF-8 is 409, never written back with replacement characters; right before writing the bytes on disk are compared once
// more with those the new text was computed from. Only the agents' path writes (lsp/agents.js); the editor gets the edit and applies
// it to its buffers.
import fs from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { T } from "../i18n.js";
import { inProject } from "../runtime/inProject.js";
import { refusedThere } from "../runtime/onMachine.js";
import { realPath, inArea, readInArea } from "../runtime/real-path.js";
import { decodeText, encodeText } from "../runtime/text-bytes.js";
import { openable, replaceTextFile } from "../runtime/text-file.js";
import * as access from "../runtime/fileAccess.js";
import { LspError, documentReconcile } from "./documents.js";
import { SUFFIXES } from "./contract.js";
import { rememberExternal } from "./sessions.js";
import { toldStamp } from "./disk.js";
import { keptUri, nameOnDisk, pathOfUri, relativeUnder, applyEdits, offsetOf, resolved, rulesOf, under, uriOfPath } from "./text.js";

/** B reads at most this many bytes from a file for a client or an agent. */
export const READ_MAX = 8 * 1024 * 1024;
const EXTERN_DEADLINE_MS = 10_000;

const realOrNull = (p) => { try { return realPath(p); } catch { return null; } };
const isCopy = (inst) => Boolean(inst) && String(inst.instance || "main") !== "main";

/** The path as the client knows it — lexically below `root` (a realpath below the real root is converted), with the name it has on disk. */
export function lexical(s, abs) {
  const inst = s.instance || null;
  const a = resolved(abs, inst, s.root);
  if (relativeUnder(s.root, a, inst) !== null) return nameOnDisk(s, a);
  const rel = relativeUnder(s.rootReal, a, inst);
  return rel === null ? null : nameOnDisk(s, under(s.root, rel, inst));
}

/** Is `abs` inside (see the header)? → the lexical path below the project folder, in the area the real path — or null. */
export function inside(s, target, abs) {
  const lex = lexical(s, abs);
  if (lex) return lex;
  if (target?.area) { const e = realOrNull(abs); if (e && inArea(e, target.area)) return e; }
  return null;
}

/**
 * A server's Location → Location of the contract, or null (not a file URI). `range` stays as it is (UTF-16). Without `base` (an
 * agent) a location outside carries only `external: true` — an agent reads it with its own tools, a token would only pile up.
 */
export function locationOf(s, target, uri, range) {
  const abs = pathOfUri(uri, s.instance);
  if (!abs || !range) return null;
  const lex = inside(s, target, abs);
  const rel = lex && target?.base ? relativeUnder(target.base, lex, s.instance) : null;
  if (rel !== null) return { file: rel, range };
  if (lex && !target?.base) return { file: lex, range };
  if (!target?.base) return { file: abs, range, external: true };
  return { file: abs, range, external: { token: rememberExternal(s, abs) } };
}

// The changes of a WorkspaceEdit per file URI — throws OUTSIDE for a resource operation (see the header).
function changesOf(edit) {
  const byKey = new Map();
  const alongside = (uri, edits) => { if (!byKey.has(uri)) byKey.set(uri, []); byKey.get(uri).push(...(Array.isArray(edits) ? edits : [])); };
  if (edit && typeof edit === "object") {
    if (Array.isArray(edit.documentChanges)) {
      for (const dc of edit.documentChanges) {
        if (dc?.kind) throw outside(T`The language server wanted to ${dc.kind === "delete" ? T("delete##file") : dc.kind} a file — cbase only applies text edits, nothing applied.`);
        if (dc?.textDocument?.uri) alongside(dc.textDocument.uri, dc.edits);
      }
    } else if (edit.changes && typeof edit.changes === "object") {
      for (const [uri, edits] of Object.entries(edit.changes)) alongside(uri, edits);
    }
  }
  return byKey;
}
/** The files a WorkspaceEdit changes, as the server names them (absolute). */
export const filesOf = (edit, inst = null) => [...changesOf(edit)].filter(([, edits]) => edits.length).map(([uri]) => pathOfUri(uri, inst)).filter(Boolean);
const outside = (error) => new LspError(403, { code: "OUTSIDE", error });
const textEdit = (e) => ({ range: e.range, newText: String(e.newText ?? "") });

/**
 * A server's WorkspaceEdit → `[{ abs, lex, edits }]` (header: everything inside, otherwise 403 OUTSIDE). `abs` is the server's
 * path, `lex` the one computed inside (lexical below the project folder, or the real path in the area).
 */
export function checkEdit(s, target, edit) {
  const out = [];
  const outside2 = [];
  for (const [uri, edits] of changesOf(edit)) {
    const abs = pathOfUri(uri, s.instance);
    const lex = abs ? inside(s, target, abs) : null;
    if (!lex) { outside2.push(abs || uri); continue; }
    if (target?.base && relativeUnder(target.base, lex, s.instance) === null) { outside2.push(abs); continue; }
    const existing = out.find((x) => x.lex === lex);
    const fresh = edits.filter((e) => e && e.range).map(textEdit);
    // Two names of one file (where the disk does not tell their case apart): the same place under both is one edit.
    if (existing) existing.edits.push(...fresh.filter((e) => !existing.edits.some((x) => isDeepStrictEqual(x, e)))); else out.push({ abs, lex, edits: fresh });
  }
  if (outside2.length) throw ledOut(outside2);
  return out.filter((x) => x.edits.length);
}

// The stamp of a file now, in the form of lsp/disk.js — null if it is gone.
async function stampNow(target, abs) {
  if (isCopy(target?.instance)) return (await access.stamp(target.instance, [abs]))[0] ?? null;
  try { const st = await fs.promises.stat(abs); return `f:${st.size}:${st.mtimeMs}`; } catch { return null; }
}
/**
 * The files `paths` as they are on disk now: per path `{ text, stamp, id, sha256, closed }`, or `{ error }` with the `code` of what is wrong with it.
 * In a copy as few processes as the bytes allow, and a call that fails as a whole throws: nothing is known then. `stamp` is taken before the text.
 */
async function readFiles(target, paths, { writable = false } = {}) {
  if (isCopy(target?.instance)) {
    let files;
    try { files = await access.readAll(target.instance, paths, { maxBytes: READ_MAX, writable }); } catch (e) { throw readError(e); }
    return files.map((f, i) => {
      if (f.code || !f.data) return { error: { code: f.code || (f.tooBig ? "ETOOBIG" : "ENOFILE") } };
      try { return { ...f, text: decodeText(f.data, paths[i]) }; } catch (error) { return { ...f, error }; }
    });
  }
  const out = [];
  for (const abs of paths) {
    const stamp = await stampNow(target, abs);
    try { out.push({ stamp, text: readDisk(target, abs, { strict: true }) }); } catch (error) { out.push({ error }); }
  }
  return out;
}
/** Per path the text on disk, or null for a file that is not there or cannot be read (a document of the session, lsp/actions.js diskReconcile). */
export async function textsOnDisk(target, paths) {
  if (!isCopy(target?.instance)) return paths.map((p) => { try { return readDisk(target, p); } catch { return null; } });
  return (await readFiles(target, paths)).map((f) => f.text ?? (f.data ? f.data.toString("utf8") : null));
}

/**
 * The files of an edit that the session does NOT hold open: the server computed their places from a text it read itself, some time ago.
 * Nothing is written on trust — a file counts only if the disk still is what the server meant:
 *   - its stamp, taken with its text, is the one the server was last told (lsp/disk.js toldStamp), if the look at the disk covers the file;
 *   - for a rename (`oldName`) the old name stands at EVERY reported place, whatever the stamp says (a server may not listen). Not for
 *     Markdown: its rename turns a heading into the fragments of links, the texts differ by nature;
 *   - without a name to compare, a file the look does not cover is refused — unknown is not unchanged.
 * Read strictly: a file that is not UTF-8 is 409 with that reason, at the first try. One that begins with a byte order mark: the server does
 * not count the mark, the text does — a place in its first line does not hold. One that does not pass: 409, and nothing is written in ANY file. Its present text goes to the server, so the next try computes on it.
 * `files`: `[{ lex, edits }]` → Map lex → text (the write compares with it once more, writeEverythingOrNothing).
 */
export async function checkClosed(s, target, files, { oldName = null } = {}) {
  const texts = new Map();
  const moved = [];
  const marked = [];
  const now = await readFiles(target, files.map((f) => f.lex));
  for (const [i, f] of files.entries()) {
    const { text, stamp, error } = now[i];
    if (error?.code === "ENOTUTF8") throw notText(f.lex);
    // Not readable just now is not unchanged, also if the next try to read it would succeed. An agent (no `base`) learns the reason.
    if (error) { if (!target?.base) throw notReadable(f.lex, error); moved.push(f.lex); continue; }
    const told = toldStamp(s, f.lex);
    const sameStamp = told === undefined ? null : told === stamp;
    const byName = oldName !== null && s.language !== "markdown";
    const nameStands = !byName || f.edits.every((e) => text.slice(offsetOf(text, e.range.start), offsetOf(text, e.range.end)) === oldName);
    const mark = text.startsWith("\ufeff") && (byName ? !nameStands : f.edits.some((e) => e.range.start.line === 0));
    if (sameStamp === false || !nameStands || mark || (sameStamp === null && !byName)) {
      (mark && sameStamp !== false ? marked : moved).push(f.lex);
      const kind = SUFFIXES[rulesOf(s.instance).extname(f.lex).toLowerCase()];
      if (kind?.[0] === s.language && !s.documents.has(uriOfPath(f.lex, s.instance))) documentReconcile(s, { abs: f.lex, text, languageId: kind[1] });
      continue;
    }
    texts.set(f.lex, text);
  }
  if (moved.length) {
    throw new LspError(409, { error: T`${moved.slice(0, 3).join(", ")}: changed on disk since the language server read it — nothing was changed in any file. Try again.` });
  }
  if (marked.length) {
    throw new LspError(409, { error: T`${marked.slice(0, 3).join(", ")}: begins with a byte order mark, so the places of the language server do not fit — nothing was changed in any file. The server has the exact text now, try again.` });
  }
  return texts;
}

/**
 * On a connected machine a name below the folder may be a link that leads out of it, to a file the person never allowed here: an edit through
 * one is refused like a location outside. (On the server the container is the wall, and in the main instance the area.)
 */
export async function staysThere(target, files) {
  if (target?.instance?.kind !== "machine" || !files.length) return;
  let out;
  try { out = await access.leadOut(target.instance, target.root, files); } catch (e) { throw readError(e); }
  if (out.length) throw ledOut(out);
}
const ledOut = (files) => outside(T`${files.length} location(s) of the edit lie outside the instance (${files.slice(0, 3).join(", ")}) — nothing applied.`);

/** The name a rename replaces: the text at the edit over the position of the request, otherwise null (`d`: the request's document). */
export function renamedText(s, d, edit, position) {
  const at = offsetOf(d.text, position);
  for (const [uri, edits] of changesOf(edit)) {
    if (keptUri(s, uri) !== d.uri && pathOfUri(uri, s.instance) !== d.abs) continue;
    for (const e of edits) {
      if (!e?.range) continue;
      const a = offsetOf(d.text, e.range.start), b = offsetOf(d.text, e.range.end);
      if (a <= at && at <= b && a < b) return d.text.slice(a, b);
    }
  }
  return null;
}

// Reading through a non-blocking descriptor — a regular file only, with a cap.
function readWithoutBlock(abs, encoding = "utf8") {
  let fd;
  try { fd = fs.openSync(abs, fs.constants.O_RDONLY | (fs.constants.O_NONBLOCK || 0)); } catch (e) { throw e; }
  try {
    const st = fs.fstatSync(fd);
    if (!st.isFile()) throw Object.assign(new Error(T("Not a regular file")), { code: "ENOFILE" });
    if (st.size > READ_MAX) throw Object.assign(new Error(T("File too large for the language service")), { code: "ETOOBIG" });
    return fs.readFileSync(fd, encoding);
  } finally { fs.closeSync(fd); }
}

/** The text of a file of the instance from disk (agents, `source: "disk"`) — throws with the file system's code. `strict`: a file that is
 *  not UTF-8 throws `ENOTUTF8` instead of a text with replacement characters. */
export function readDisk(target, abs, { strict = false } = {}) {
  if (isCopy(target?.instance)) {
    throw new LspError(409, { error: T("In a copy the language service does not read files from B's disk (that is the main instance) — open the file in the copy's editor.") });
  }
  try {
    const bytes = target?.area ? readInArea(abs, target.area, undefined, { maxBytes: READ_MAX }) : readWithoutBlock(abs, null);
    return strict ? decodeText(bytes, abs) : bytes.toString("utf8");
  } catch (e) { throw strict && e?.code === "ENOTUTF8" ? e : readError(e); }
}
/**
 * The text of a file for an AGENT (no buffer): in a copy through its container (runtime/fileAccess.js read — follows links in
 * the container, opens no folder and no FIFO), otherwise readDisk. Throws like readDisk (readError).
 */
export async function readDiskAgent(target, abs, { strict = false } = {}) {
  if (!isCopy(target?.instance)) return readDisk(target, abs, { strict });
  let r;
  try { r = await access.read(target.instance, abs, { maxBytes: READ_MAX }); } catch (e) { throw readError(e); }
  if (r.kind !== "file") throw readError({ code: r.kind ? "ENOFILE" : "ENOENT" });
  if (r.tooBig) throw new LspError(400, { error: T("File too large for the language service") });
  return strict ? decodeText(r.data, abs) : r.data.toString("utf8");
}

/** A read error as a response: missing file 404, not a regular file 400, a location outside 403. `cause`: what the disk said. */
export function readError(e) {
  if (e instanceof LspError || refusedThere(e)) return e; // a machine that is not there says nothing about the file
  return Object.assign(asResponse(e), { cause: e });
}
function asResponse(e) {
  if (e?.code === "ENOENT") return new LspError(404, { error: T("File not found") });
  if (e?.code === "ENOFILE") return new LspError(400, { error: T("Not a regular file") });
  if (e?.code === "EOUTSIDE") return new LspError(403, { error: T`Language service: ${e.message}` });
  return new LspError(400, { error: String(e?.message || e) });
}

/** Read a named target outside (`read`) — in the project container through `head -c` (cap and deadline), on a machine through the file access,
 *  otherwise in B. */
export async function readExternal(e) {
  const inst = e.inst || null;
  if (!inst) return readWithoutBlock(e.abs);
  if (inst.kind === "machine") return readDiskAgent({ instance: inst }, e.abs);
  return await new Promise((resolve, reject) => {
    let kind;
    try { kind = inProject(inst, "head", ["-c", String(READ_MAX), "--", e.abs], { stdio: ["ignore", "pipe", "pipe"] }); }
    catch (f) { reject(f); return; }
    const parts = [];
    let length = 0;
    let error = "";
    const tick = setTimeout(() => { try { kind.kill("SIGKILL"); } catch { /* gone */ } reject(Object.assign(new Error(T("Reading took too long")), { code: "EDEADLINE" })); }, EXTERN_DEADLINE_MS);
    tick.unref?.();
    kind.stdout.on("data", (c) => { length += c.length; if (length <= READ_MAX) parts.push(c); });
    kind.stderr.on("data", (c) => { error = (error + String(c)).slice(-400); });
    kind.on("error", (f) => { clearTimeout(tick); reject(f); });
    kind.on("close", (code) => {
      clearTimeout(tick);
      if (code === 0) resolve(Buffer.concat(parts).toString("utf8"));
      else reject(new Error(error.trim() || `head: Exit ${code}`));
    });
  });
}

const notText = (lex) => new LspError(409, { error: T`${lex} is not UTF-8 — a change would damage its other characters, nothing written` });
const notReadable = (lex, e) => new LspError(409, { error: T`${lex}: not readable (${e?.cause?.code || e?.code || e?.message || e}) — nothing written` });
const notWritable = (lex, code) => new LspError(409, { error: T`${lex} cannot be written (${code}) — nothing written` });
// A disk that failed between two files of one change: `changed` carries the new text, `unchanged` the old one.
function brokenOff(plan, f, e, changed) {
  const unchanged = plan.filter((x) => x.fresh !== x.old && !changed.includes(x.lex)).map((x) => x.lex);
  const reason = e?.code || e?.message || e;
  if (!changed.length) return new LspError(409, { error: T`Writing failed at ${f.lex} (${reason}) — nothing written`, changed });
  return new LspError(409, { error: T`Writing failed at ${f.lex} (${reason}) — the change is HALF done: the files under changed carry it, those under unchanged do not`, changed, unchanged });
}
// The new text of one file of the plan from the bytes on disk (B and copy) — throws 409/400 with "nothing written".
function newText(p, bytes) {
  let old;
  try { old = decodeText(bytes); } catch { throw notText(p.lex); }
  if (typeof p.text === "string" && p.text !== old) throw stale(p.lex);
  let fresh, data;
  try { fresh = applyEdits(old, p.edits); data = encodeText(fresh); } catch (e) { throw new LspError(400, { error: T`${p.lex}: ${e?.message || e} — nothing written` }); }
  return { lex: p.lex, old, fresh, data };
}
// Before the first write: every name can be written (`closed(f)`: why not, or null), and two names of one file (a linked folder) mean the same text: it is
// written once, the second one is marked `twin`.
function oncePerFile(finished, closed) {
  const byId = new Map();
  for (const f of finished.filter((x) => x.fresh !== x.old)) {
    const why = closed(f);
    if (why) throw notWritable(f.lex, why);
    const id = f.id ?? f, twin = byId.get(id);
    if (twin && twin.fresh !== f.fresh) throw new LspError(409, { error: T`${twin.lex} and ${f.lex} are one file, and the change gives them different texts — nothing written` });
    if (twin) f.twin = true; else byId.set(id, f);
  }
}
export const stale = (lex) => new LspError(409, { error: T`${lex} changed since the language server computed — nothing written` });

/**
 * All or nothing (see the header): `plan` = `[{ lex, edits, text? }]` (`text` = the state the server computed against; without
 * it the disk counts). The computation ALWAYS runs on the text from disk; if it differs from `text` that is a 409 and nothing is
 * written — as in the copy (writeEverythingOrNothingCopy). Taking `text` as the old state without reading the disk would write
 * back stale text plus edits whenever an agent changed the file since its last language service request.
 * → `{ changed: [lex…] }` · `{ changed: [], locked }` (the lock answered) · throws before the first write with the reason.
 */
export function writeEverythingOrNothing(target, plan) {
  // A copy writes only through its container (writeEverythingOrNothingCopy) — this path would write into the main instance.
  if (isCopy(target?.instance)) throw new LspError(409, { error: T("In a copy B does not write to its own disk (that is the main instance).") });
  const finished = [];
  for (const p of plan) {
    let bytes;
    try { bytes = target?.area ? readInArea(p.lex, target.area, undefined, { maxBytes: READ_MAX }) : readWithoutBlock(p.lex, null); }
    catch (e) { throw notReadable(p.lex, e); }
    let id = null;
    try { const st = fs.statSync(p.lex, { bigint: true }); id = `${st.dev}:${st.ino}`; } catch { /* gone just now: the write says so */ }
    finished.push({ ...newText(p, bytes), bytes, id });
  }
  oncePerFile(finished, (f) => { try { openable(f.lex, target?.area, { link: false }); } catch (e) { return e?.code || e?.message || e; } return null; });
  if (typeof target?.beforeWrite === "function") {
    const locked = target.beforeWrite(finished.map((f) => f.lex));
    if (locked) return { changed: [], locked };
  }
  const changed = [];
  for (const f of finished) {
    if (f.fresh === f.old) continue;
    if (!f.twin) try { replaceTextFile(f.lex, target?.area, f.data, (now) => { if (!now.equals(f.bytes)) throw Object.assign(new Error("changed"), { code: "ECONFLICT" }); }, { link: false }); }
    catch (e) { throw brokenOff(finished, f, e, changed); }
    changed.push(f.lex);
  }
  return { changed, texts: new Map(finished.map((f) => [f.lex, f.fresh])) };
}

/**
 * All or nothing IN A COPY: read all files through its container (with sha256, and whether each can be opened for writing), check it against the state the server computed
 * against (`text`, otherwise the disk counts), compute every new text, then ask the lock, then write — every file with `expect`
 * = sha256 of what was read (runtime/fileAccess.js: comparison in the container, no window between read and write in B).
 * → like writeEverythingOrNothing.
 */
export async function writeEverythingOrNothingCopy(target, plan) {
  const inst = target?.instance;
  if (!isCopy(inst)) throw new TypeError("writeEverythingOrNothingCopy: without a copy there is no copy container");
  const now = await readFiles(target, plan.map((p) => p.lex), { writable: true });
  const finished = plan.map((p, i) => {
    if (now[i].error && now[i].error.code !== "ENOTUTF8") throw notReadable(p.lex, now[i].error);
    return { ...newText(p, now[i].data), sha: now[i].sha256, id: now[i].id, closed: now[i].closed };
  });
  oncePerFile(finished, (f) => f.closed);
  if (typeof target?.beforeWrite === "function") {
    const locked = target.beforeWrite(finished.map((f) => f.lex));
    if (locked) return { changed: [], locked };
  }
  if (inst.kind === "machine") return writtenThere(target, finished);
  const changed = [];
  for (const f of finished) {
    if (f.fresh === f.old) continue;
    if (!f.twin) try { await access.write(inst, f.lex, f.data, { expect: f.sha }); }
    catch (e) { throw brokenOff(finished, f, e, changed); }
    changed.push(f.lex);
  }
  return { changed, texts: new Map(finished.map((f) => [f.lex, f.fresh])) };
}

// On a machine the change is ONE process: a connection that breaks in the middle leaves all of it or nothing, and says that it is not certain which.
async function writtenThere(target, finished) {
  const changed = finished.filter((f) => f.fresh !== f.old), toWrite = changed.filter((f) => !f.twin);
  if (toWrite.length) {
    const { no, half } = await access.writeSeveral(target.instance, target.root, toWrite.map((f) => ({ path: f.lex, data: f.data, expect: f.sha })));
    if (no?.code === "EOUTSIDE") throw ledOut([no.path]);
    if (no?.code === "ECONFLICT") throw stale(no.path);
    if (no && !half.length) throw notWritable(no.path, no.code);
    if (no) throw brokenOff(finished, { lex: no.path }, { code: no.code }, half);
  }
  return { changed: changed.map((f) => f.lex), texts: new Map(finished.map((f) => [f.lex, f.fresh])) };
}

/** An agent's write path: in a copy through its container, otherwise through the descriptor in B. */
export async function writeForAgent(target, plan) {
  return isCopy(target?.instance) ? await writeEverythingOrNothingCopy(target, plan) : writeEverythingOrNothing(target, plan);
}
