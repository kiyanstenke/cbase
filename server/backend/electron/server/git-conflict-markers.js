// Conflict markers nobody took out: `git add -A` marks a file with "<<<<<<<" in it as resolved, and the next commit carries it. Asked
// before "Commit" stages everything itself (git.js gitCommit), before a commit in the middle of a merge, rebase, cherry-pick or revert, and
// before "Continue" (git-operation.js). A question, not a refusal: a guide may show such lines on purpose.
//
// `git diff --check` is the cheap question and names the lines; it also takes a line of seven "=" for a marker, which underlines a heading
// in many texts, and it cannot tell a file ABOUT conflicts from one IN conflict. So a hit only counts if the file holds more opening or
// closing markers than EACH of the sides it was made of (not than all of them together: a real conflict in such a file would pass). Only the
// files it names are read, all in one `git grep` per side.
// Guard: server/backend/test/git-operation.test.js (15).
import { GIT_RUN_CAP_MS } from "./runtime/git-run.js";

const MARKER = "^(<{7,}|>{7,}|[|]{7,})( |$)";
const QUIET = ["-c", "core.whitespace=-blank-at-eol,-blank-at-eof,-space-before-tab"];

/** `of`: "tree" = the work tree against the index, "all" = the work tree against HEAD, "index" = the index against HEAD. `sides`: revisions
 *  that may bring such lines themselves. → names */
export async function leftoverMarkers({ raw, root }, { of = "tree", sides = [] } = {}) {
  const against = { tree: [], all: ["HEAD"], index: ["--cached"] }[of];
  const read = (args) => raw(root, args, { timeout: GIT_RUN_CAP_MS });
  const last = (name) => name.slice(name.lastIndexOf("\n") + 1);
  // A line names its file raw: of a name with a line break in it only the end stands here, the whole name comes from `-z`.
  const hits = new Set([...(await read([...QUIET, "diff", "--check", ...against])).matchAll(/^(.*):\d+: leftover conflict marker$/gm)].map((m) => m[1]));
  if (!hits.size) return [];
  const names = [...new Set((await read(["diff", "--name-only", "--no-renames", "--diff-filter=d", "-z", ...against])).split("\0"))].filter((n) => n && hits.has(last(n)));
  // `<prefix><name> NUL <n> LF` per file.
  const count = async (prefix, ...where) => {
    const out = new Map();
    for (let i = 0; i < names.length; i += 400) {
      const parts = (await read(["--literal-pathspecs", "grep", "-z", "-c", "-I", "-E", "--no-recurse-submodules", "-e", MARKER, ...where, "--", ...names.slice(i, i + 400)])).split("\0");
      let name = parts[0];
      for (const part of parts.slice(1)) { const n = part.indexOf("\n"); out.set(name.slice(prefix.length), Number(part.slice(0, n))); name = part.slice(n + 1); }
    }
    return out;
  };
  const now = await count("", ...(of === "index" ? against : []));
  const before = [];
  for (const side of ["HEAD", ...sides]) before.push(await count(`${side}:`, side));
  return names.filter((n) => (now.get(n) ?? 0) > Math.max(...before.map((b) => b.get(n) ?? 0)));
}
