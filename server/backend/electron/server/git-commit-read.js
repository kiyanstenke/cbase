// What the graph of the git bar asks of one commit (git.js gitShow, "One commit, expanded" and "One commit, hovered"): the check of a path, the argv of each
// call and the reading of its output. PURE — no git, no file system; the calls and the instance they run in stay in git.js, which passes these names on.
import { T } from "./i18n.js";

export const COMMIT_STATUS = Object.freeze(["M", "A", "D", "R", "C", "T", "U"]);
export const COMMIT_FILES_MAX = 1000;
export const COMMIT_DIFF_MAX = 2 * 1024 * 1024;

/** A path in the repo from the body → the path (unchanged) or a throw. Relative to the repo root; a leading `./` is allowed. */
export function commitPath(value, what = "file") {
  const s = typeof value === "string" ? value : "";
  if (!s || s.length > 4096 || s.includes("\0")) {
    throw new Error(T`${what} is missing (a path relative to the repository)`);
  }
  if (s.startsWith("-")) {
    throw new Error(T`Invalid path "${s.slice(0, 80)}" — it must not start with "-" (send a file of that name as "./${s.slice(0, 40)}").`);
  }
  const parts = (s.startsWith("./") ? s.slice(2) : s).split("/");
  // `git status` shows an untracked folder (often an embedded repository) as ONE entry with a trailing "/": say what it is, not "invalid".
  if (parts.length > 1 && s.endsWith("/") && !s.startsWith("/") && parts.slice(0, -1).every((t) => t !== "" && t !== "." && t !== "..")) {
    throw new Error(T`"${s.slice(0, 80)}" is a folder (untracked, or an embedded repository) — Git shows it as one entry and has no diff for it. Open the files inside it, or the embedded repository on its own.`);
  }
  if (s.startsWith("/") || parts.some((t) => t === "" || t === "." || t === "..")) {
    throw new Error(T`Invalid path "${s.slice(0, 80)}" — only a path inside the repository (not absolute, no "..", "." or empty segments).`);
  }
  return s;
}

/** The argv of the file list (pure, exported for the guard). `parent1` null = root commit. */
export function commitFilesArgs(parent1, hash) {
  return ["diff-tree", "-r", "-M", "--no-commit-id", "--name-status", "-z", "--no-ext-diff", "--no-textconv", ...(parent1 ? [parent1, hash] : ["--root", hash])];
}
/** The argv of a file's diff (pure, exported for the guard). */
export function commitFileDiffArgs(parent1, hash, filePath, old = null) {
  return [
    "-c", "core.quotePath=false", "--literal-pathspecs", "diff-tree", "-p", "-M", "--no-commit-id", "--no-color", "--no-ext-diff", "--no-textconv",
    ...(parent1 ? [parent1, hash] : ["--root", hash]), "--", filePath, ...(old && old !== filePath ? [old] : []),
  ];
}

/** The output of `diff-tree --name-status -z` → `{ files, total }` (at most `max` in `files`). `cutOff`: the output ended at the cap
 *  — the last entry may be half and drops out. An unknown letter (X, B — only on an error in git or with `-B`, which never stands
 *  here) skips its path. */
export function parseNameStatus(out, { max = COMMIT_FILES_MAX, cutOff = false } = {}) {
  const parts = String(out || "").split("\0");
  const all = [];
  for (let i = 0; i < parts.length;) {
    const header = parts[i];
    if (!header) { i += 1; continue; }
    const s = header[0];
    const two = s === "R" || s === "C";
    const paths = parts.slice(i + 1, i + (two ? 3 : 2));
    i += two ? 3 : 2;
    if (paths.length < (two ? 2 : 1) || paths.some((p) => !p)) break; // the end of the output in the middle of an entry
    if (!COMMIT_STATUS.includes(s)) continue;
    all.push(two ? { path: paths[1], old: paths[0], status: s } : { path: paths[0], old: null, status: s });
  }
  if (cutOff) all.pop();
  return { files: all.slice(0, max), total: all.length };
}

// ── One commit, hovered ─────────────────────────────────────────────────────────────────────────────────────────────────
// The third option of `POST …/git/show` — the hover card in the graph of the git bar (web/src/components/git-bar/CommitCard.tsx,
// like VS Code's card: author, time, the whole message, "n files changed, n insertions(+), n deletions(−)", hash):
//   { hash, info: true } → { hash, parent, author, email, time, message, messageClipped, files, plus, minus, binary, countsClipped }
//   `author`/`email` are %an/%ae (the same name as in the graph's row), `time` the AUTHOR time in ms (%at — like VS Code, which shows
//   `authorDate`; the graph's row carries the commit time %ct, a rewritten commit tells them apart), `message` the whole message (%B:
//   subject and body, line breaks kept, only trailing whitespace drops), at most COMMIT_MESSAGE_MAX bytes at a character boundary
//   (`messageClipped`). The counts against the FIRST parent — the same base as the files of the expanded commit (`--root` for a
//   root): `files` counts every changed file, binary ones too; `plus`/`minus` are lines of the text files; `binary` says how many of
//   the files are binary — they have no lines, and "0 insertions" alone would hide them. If the output cap hits, all four are `null`
//   and `countsClipped` is true: unknown, not "this many".
// DECIDED: three calls one after the other (rev-list to resolve as above, `log -1` for header and message, `diff-tree --numstat` for
// the counts), not side by side — the argv anchor (projectbox-git-scenario.mjs, "show-info") fixes the order, and with an instance
// every call is a `docker exec` of the same shell. `log -1 --no-show-signature` (no gpg from `log.showSignature`), `--encoding=UTF-8`
// (a Latin-1 message arrives re-encoded), `--no-color`; the fields are separated by NUL (%x00) — `git commit` accepts no message with
// NUL, a name cannot carry one (an object built by hand with NUL in the message loses it, `parseCommitInfo`). `diff-tree --numstat -z`
// with `-M` (a rename is ONE file, as in the file list and as `git show --shortstat`), `--no-ext-diff --no-textconv` (no program from
// the configuration counts lines).
// Guard: server/backend/test/git-commit-files.test.js (part "info"), in the scenario as step "show-info" with and without an instance.
export const COMMIT_MESSAGE_MAX = 16 * 1024;
export const COMMIT_INFO_FORMAT = "%an%x00%ae%x00%at%x00%B";
// The fields of the answer, in their order — ONE list: server/backend/test/git-commit-files.test.js holds that the route sends exactly
// these; web/test/git-card.test.mjs reads them here (by path, as a literal) and holds that `normGitCommitInfo` (lib/api/git.ts) reads
// exactly these.
export const COMMIT_INFO_FIELDS = ["hash", "parent", "author", "email", "time", "message", "messageClipped", "files", "plus", "minus", "binary", "countsClipped"];

/** The argv of header and message (pure, exported for the guard). */
export function commitInfoArgs(hash) {
  return ["log", "-1", "--no-show-signature", "--no-color", "--encoding=UTF-8", `--format=${COMMIT_INFO_FORMAT}`, hash, "--"];
}
/** The argv of the counts (pure, exported for the guard). `parent1` null = root commit. */
export function commitCountsArgs(parent1, hash) {
  return ["diff-tree", "-r", "-M", "--no-commit-id", "--numstat", "-z", "--no-ext-diff", "--no-textconv", ...(parent1 ? [parent1, hash] : ["--root", hash])];
}

// At most `max` bytes of UTF-8, never in the middle of a character (a continuation byte 10xxxxxx at the cut moves it to the start of its character).
function kappeUtf8(s, max) {
  const b = Buffer.from(s, "utf8");
  if (b.length <= max) return s;
  let end = max;
  while (end > 0 && (b[end] & 0xc0) === 0x80) end -= 1;
  return b.subarray(0, end).toString("utf8");
}

/** The output of `log -1 --format=COMMIT_INFO_FORMAT` → `{ author, email, time, message, messageClipped }`. `cutOff`: the output cap
 *  hit (the message is then clipped in any case). Without the three separators it is no answer — a throw. */
export function parseCommitInfo(out, { cutOff = false, max = COMMIT_MESSAGE_MAX } = {}) {
  const parts = String(out ?? "").split("\0");
  if (parts.length < 4) throw new Error(T("git log returned no header for the commit"));
  const [author, email, at] = parts;
  const sec = /^\d+$/.test(at) ? Number(at) : 0;
  const rawText = parts.slice(3).join("").trimEnd(); // trimEnd, not /\s+$/: that expression would run quadratically over long runs of whitespace
  const message = kappeUtf8(rawText, max);
  return { author, email, time: sec > 0 ? sec * 1000 : null, message, messageClipped: cutOff || message.length < rawText.length };
}

/** The output of `diff-tree --numstat -z` → `{ files, plus, minus, binary }` or `null` if it does not have the shape (then the counts are
 *  unknown — never half-counted). A rename (`a\tb\t` with an empty path) carries the old and the new path after it; a binary file stands
 *  as `-\t-`: it counts as a file, not as lines. */
export function parseNumstat(out) {
  const parts = String(out ?? "").split("\0");
  let files = 0, plus = 0, minus = 0, binary = 0;
  for (let i = 0; i < parts.length;) {
    if (!parts[i]) { i += 1; continue; }
    const m = /^(\d+|-)\t(\d+|-)\t([\s\S]*)$/.exec(parts[i]);
    if (!m) return null;
    if (m[3] === "") {
      if (!parts[i + 1] || !parts[i + 2]) return null;
      i += 3;
    } else i += 1;
    files += 1;
    if (m[1] === "-" || m[2] === "-") binary += 1;
    else { plus += Number(m[1]); minus += Number(m[2]); }
  }
  return { files, plus, minus, binary };
}
