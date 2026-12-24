// Conflict markers nobody took out: `git add -A` marks a file with "<<<<<<<" in it as resolved, and the next commit carries it. Asked
// before "Commit" stages everything itself (git.js gitCommit), before a commit in the middle of a merge, rebase, cherry-pick or revert, and
// before "Continue" (git-operation.js).
//
// `git diff --check` is the cheap question and names the lines; it also takes a line of seven "=" for a marker, which underlines a heading
// in many texts, and it cannot tell a file ABOUT conflicts from one IN conflict. So a hit only counts if the file holds more opening or
// closing markers than each of the sides it was made of. Whoever wants to commit such lines outside of an operation stages the file: a
// commit of what was staged by hand is not asked.
// Guard: server/backend/test/git-operation.test.js (15).
import { GIT_RUN_CAP_MS } from "./runtime/git-run.js";

const MARKER = "^(<{7,}|>{7,}|[|]{7,})( |$)";
const QUIET = ["-c", "core.whitespace=-blank-at-eol,-blank-at-eof,-space-before-tab"];

/** `cached`: the index against HEAD, otherwise the work tree against the index. `sides`: revisions that may bring such lines themselves. → names */
export async function leftoverMarkers({ raw, root }, { cached = false, sides = [] } = {}) {
  const where = cached ? ["--cached"] : [];
  const read = (args) => raw(root, args, { timeout: GIT_RUN_CAP_MS });
  if (!/: leftover conflict marker$/m.test(await read([...QUIET, "diff", ...where, "--check"]))) return [];
  const count = async (...args) => (await read(["--literal-pathspecs", "grep", "-z", "-c", "-I", "-E", "--no-recurse-submodules", "-e", MARKER, ...args]))
    .split("\n").map((z) => z.split("\0")).filter((z) => z.length > 1);
  const now = new Map((await count(...where)).map(([name, n]) => [name, Number(n)]));
  const left = [];
  for (const [name, n] of now) {
    // `<revision>:<name> NUL <n>` — asked one side at a time, the name may contain anything.
    let most = 0;
    for (const side of ["HEAD", ...sides]) for (const z of await count(side, "--", name)) most = Math.max(most, Number(z.at(-1)));
    if (n > most) left.push(name);
  }
  return left;
}
