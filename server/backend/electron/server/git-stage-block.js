// The computation of "Stage one change" (git.js gitStageBlock, `POST …/git/stage-block`): the check of the body, the attributes of the
// file and the index content with exactly one block changed. PURE — no git, no file system; what it promises and why stands in git.js at
// "Stage one change", the calls of git too.
// Guard: server/backend/test/git-stage-block.test.js, bound to the client in web/test/quick-diff.test.mjs.
import crypto from "node:crypto";
import { READ_TOGGLE } from "./runtime/git-run.js";
import { T } from "./i18n.js";

/** The largest content of a file side the code view shows or stages (git.js "Content of both sides"). */
export const CONTENT_MAX = 2 * 1024 * 1024;
export const withoutPoint = (p) => p.replace(/^\.\//, "");

const STAGE_BLOCK_ROWS_MAX = 60_000; // web/src/lib/dirty-diff.ts SIZE_MAX: the margin computes no more
export const WITHOUT_REPO_PROGRAMS = READ_TOGGLE; // the same set as for every read path (runtime/git-run.js readingArgs)
export const blockError = (status, code, text) => Object.assign(new Error(text), { stageBlock: true, status, code });
const TOO_BIG_BLOCK = () => blockError(400, "BLOCK_TOO_LARGE",
  T`The block is too large — staging by block goes up to ${STAGE_BLOCK_ROWS_MAX.toLocaleString(T("en-US##locale"))} lines and ${CONTENT_MAX / 1024 / 1024} MB.`);
/** The checksum of an index text, as the client computes it over its base (web/src/lib/quick-diff.ts `stageBody` → `baseSha`):
 *  sha256 (hex) over the UTF-8 of the text with LF instead of CR LF and CR (pure, exported for the guard). */
export function indexChecksum(text) {
  return crypto.createHash("sha256").update(String(text).replace(/\r\n?/g, "\n"), "utf8").digest("hex");
}
/** The argv of `check-attr` (pure, exported for the guard) — the path without "./" behind `--`. */
export function stageAttributeArgs(filePath) {
  return [...WITHOUT_REPO_PROGRAMS, "-c", "core.quotePath=false", "check-attr", "-z", "filter", "working-tree-encoding", "ident", "text", "eol", "--", withoutPoint(filePath)];
}
/** `check-attr -z` → `{ attribute: value }` (`unspecified`, `unset`, `set` or the value). */
export function parseAttribute(out) {
  const t = String(out ?? "").split("\0"), result = {};
  for (let i = 0; i + 2 < t.length; i += 3) result[t[i + 1]] = t[i + 2];
  return result;
}
export const set = (w) => w !== undefined && w !== "unspecified" && w !== "unset";
/** Does the file go through a program or a re-encoding on staging (pure, exported for the guard)? */
export const needsFilter = (a) => set(a.filter) || set(a["working-tree-encoding"]) || set(a.ident);
/** Does git normalize this file's line endings to LF on staging (pure, exported for the guard)? `autocrlf` = `core.autocrlf` ("" without). */
export function normalizedToLf(a, autocrlf) {
  if (a.text === "unset") return false; // -text: never converted
  if (set(a.text) || set(a.eol)) return true; // text, text=auto, eol=… (eol implies text)
  const ac = String(autocrlf || "").trim().toLowerCase();
  return ac === "true" || ac === "input";
}
/** The lines of a text with their separators: `rows[i]` + `separator[i]` gives the text; the last separator is empty. */
function rowsWithSeparators(text) {
  const rows = [], separator = [];
  if (text === "") return { rows, separator };
  const re = /\r\n|\r|\n/g;
  let start = 0, m;
  while ((m = re.exec(text))) { rows.push(text.slice(start, m.index)); separator.push(m[0]); start = m.index + m[0].length; }
  rows.push(text.slice(start)); separator.push("");
  return { rows, separator };
}
const isRows = (a) => Array.isArray(a) && a.every((z) => typeof z === "string" && !/[\r\n]/.test(z));
const isCount = (n) => Number.isInteger(n) && n >= 0;
/** Checks the body of a block request (pure, exported for the guard) — a throw with `status` 400 or the block. */
export function stageBlockBody(b) {
  const r = b && typeof b === "object" ? b : {};
  if (!isCount(r.from) || !isCount(r.until) || r.until < r.from || !isCount(r.rowCount) || r.until > r.rowCount) {
    throw blockError(400, "BLOCK_INVALID", T("from, until and rowCount are integers with 0 ≤ from ≤ until ≤ rowCount"));
  }
  if (!isRows(r.old) || !isRows(r.rows) || r.old.length !== r.until - r.from) {
    throw blockError(400, "BLOCK_INVALID", T("old and rows are lists of lines without line breaks (old has until − from entries)"));
  }
  if (r.rows.length > STAGE_BLOCK_ROWS_MAX || r.rowCount > STAGE_BLOCK_ROWS_MAX
    || r.rows.reduce((n, z) => n + Buffer.byteLength(z) + 2, 0) > CONTENT_MAX) {
    throw TOO_BIG_BLOCK();
  }
  if (r.lineEnding !== "\n" && r.lineEnding !== "\r\n") {
    throw blockError(400, "BLOCK_INVALID", T("lineEnding is \"\\n\" or \"\\r\\n\" (the line ending of the buffer)"));
  }
  if (typeof r.baseSha !== "string" || !/^[0-9a-f]{64}$/.test(r.baseSha)) {
    throw blockError(400, "BLOCK_INVALID", T("baseSha is missing (sha256 of the index text the block was computed against)"));
  }
  return { from: r.from, until: r.until, old: r.old, rows: r.rows, rowCount: r.rowCount, lineEnding: r.lineEnding, baseSha: r.baseSha };
}
export const indexChanged = () => blockError(409, "INDEX_CHANGED", T("The index has changed — the change was not staged. Please try again."));
/** The index content with exactly this block (pure, exported for the guard): `text` = the content in the index. Throws 409 INDEX_CHANGED if
 *  the index is no longer the one the client computed against (checksum, line count, `old`). `lfWithoutEnd`: if the index has no line ending,
 *  new lines get LF instead of the buffer's ending (git normalizes the file on staging, `normalizedToLf`). */
export function blockInIndex(text, block, { lfWithoutEnd = false } = {}) {
  const { rows, separator } = rowsWithSeparators(String(text));
  const { from, until, old, rowCount } = block;
  if (indexChecksum(text) !== block.baseSha || rows.length !== rowCount || old.some((z, i) => rows[from + i] !== z)) throw indexChanged();
  const count = (s) => separator.filter((t) => t === s).length;
  const lf = count("\n"), crlf = count("\r\n"), cr = count("\r");
  const newEnd = lf + crlf + cr === 0 ? (lfWithoutEnd ? "\n" : block.lineEnding) : crlf > lf && crlf >= cr ? "\r\n" : cr > lf && cr > crlf ? "\r" : "\n";
  const parts = [
    ...rows.slice(0, from).map((z, i) => ({ z, t: separator[i] })),
    ...block.rows.map((z) => ({ z, t: newEnd })),
    ...rows.slice(until).map((z, i) => ({ z, t: separator[until + i] })),
  ];
  // The last line never ends (its end is the end of the text); a line before it that had none (the old last one) gets one.
  return parts.map((s, i) => s.z + (i === parts.length - 1 ? "" : s.t || newEnd)).join("");
}
