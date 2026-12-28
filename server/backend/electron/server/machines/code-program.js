// The ONE program that reads and writes repositories for a copy of a project on a connected machine. It runs as `node -e` where the repository
// lies: in the project container (or in this backend's container, for a project without one) and on the machine. So the same rules hold on both
// sides, no git of a project runs beside its container, and nothing here knows which system it is on. Callers: code-way.js, never anybody else.
//
// ONE JOB PER PROCESS. The first line of stdin is the job as JSON, `do` names it; `take` and `takeFiles` read bytes behind it. The answer is JSON on
// stdout; `send` and `sendFiles` write bytes instead. What goes wrong is `{ code, text }` on stderr with exit 3.
//
//   look        { root, skipOpen?, everything?, worktrees?, trees? }   the repositories below `root` and what each holds (see `stateOf`); `everything`: also
//                                            what only a reflog knows; `worktrees: true`: linked ones below it count too, the folder is made of them; `trees`: also what
//                                            the linked working folders of each hold, wherever they lie
//   mirror      { dir, format, shallow }     a bare repository that is ready to take → { haves }
//   haves       { repo, known?, named?, sure? }   the tips a working folder has → { haves, shallow, lacks, stands }; an error if it is no repository of its own
//   pack        { repo, name, wants, haves, shallow?, max }   everything of `wants` that `haves` does not hold for one whose history is cut at `shallow`, as a
//                                            file beside the repository → { size, sha256 }.
//                                            Asked again with the same wants and haves it is the same file: a transfer that broke goes on
//   send        { repo, name, from }         the bytes of that file
//   had         { repo, sha256 }             how much of it has arrived already → { have }
//   take        { repo, sha256, size, have, wants, free, checked? }   the rest of it; then its objects are in the repository. `checked: { hidden }`: it comes
//                                            from outside, so it goes into an empty repository first and from there through a fetch with fsck
//                                            → { refused: [{ oid, text }] }: what could not come; the others are there
//   drop        { repo, name?, sha256? }     the files of a transfer go
//   build       { folder, about, repos }     the working folder of a copy from mirrors
//   settle      …                            refs for what came back, see there
//   bring       …                            what came back into a working folder, see there
//   advance     { repo, inner, head, open, from: { head, open }, branch }   a working folder of ours from one state to another → { state: "done", branch, left? } or
//                                            { state: "blocked", reason }: it is not at `from` any more, and nothing was written. A branch only goes forward: where
//                                            `head` does not hold what stands there, the folder changes to a new one (`branch` with a number), `left` names the old;
//                                            `branch` in the answer: the one it stands on now, null: none; `onto`: the branch it is to stand on then, if that
//                                            loses nothing by it; `apart`: commits that stood here are not in `head`, they stand on `left`
//   lacks       { names }                    the programs of these names nobody would find here → { names }
//   beside      { repo, inner, names? }      what neither a commit nor an open change of this folder holds, by name and mark, never by content; see there
//   reached     { repo }                     the commits this very folder has stood on → { oids }: what was made in it, and not in another one of the same repository
//   takeUp      { …advance, refs, former, keep, hidden }   the same in a copy whose chat worked elsewhere meanwhile, with the branches it made or moved there; see there
//   extras      { root, chosen?, worktrees? }   files outside Git a person may want to take along
//   sendFiles   { root, files } · takeFiles { root, checksums?, expect?, max? }
//   pointers    { repo, wants, haves } · lack { repo, oids }   the content of Git LFS that is here · is missing here
//   left        { root, known }              what no fetch brings back · size { root }
//   forget      { repo, hidden, but?, name? }   the refs below `hidden` go, those in `but` stay; so does the file of a transfer
//   bundle      { repo, file, max, known?, keep? }   a repository the server does not know, as a bundle file → { size, key }; `known`: the key of the last
//                                            one, the same one is not made again; `keep`: commits no ref names, they get one
//   rename      { folder, from, to }         a file of ours, for `bundle`; `to` null: it goes
//   clear       { root, folder, copyId? }    a folder of ours goes: a mirror, or a copy that never became ready
//
// OPEN CHANGES are a commit nobody sees: `W` holds the working tree, its parents are HEAD and `I`, which holds the index. They are written with an
// index of their own, so neither the working tree nor the index nor a branch changes. Its author and time are fixed: the same state is the same commit.
//
// WHAT NEVER TRAVELS IN A COMMIT although nobody ignored it: an untracked file that is a secret by its name or its first bytes, one above OPEN_MAX,
// one that cannot be read. It is named (`leftOut`), never silent.
//
// HARDENING. No hook, no `core.fsmonitor`, no redirecting GIT_* of the environment, no question on a terminal, no lazy fetch.
export function codeProgram(require, process) {
  const fs = require("node:fs"), os = require("node:os"), path = require("node:path"), crypto = require("node:crypto");
  const { spawn, spawnSync } = require("node:child_process");
  const OPEN_MAX = 100 * 1024 * 1024;
  const EXTRA_MAX = 1024 * 1024;
  const LIST_MAX = 2000;
  const BESIDE_MAX = 300;
  const FOLDERS_MAX = 200_000;
  const REPOS_MAX = 200;
  const FORMER_MAX = 10;
  const COPY_FILE = ".cbase-copy";
  // Installed packages and what a build makes: fetched and made anew on the other side, and nobody's loss.
  const MADE = new Set(["node_modules", "dist", "build", ".next", "out", "target", "vendor", ".venv", "venv", "__pycache__", ".cache", "coverage", ".turbo", ".pptx-venv",
    ".playwright-mcp", ".gradle", "DerivedData", "Pods", ".dart_tool", ".terraform", ".nuxt", ".svelte-kit", ".parcel-cache", ".pytest_cache", ".mypy_cache", ".ruff_cache", ".tox"]);
  const NOT_ENTERED = new Set(["node_modules", ".venv", ".pptx-venv", ".playwright-mcp"]); // where nobody looks for a repository

  class Stop extends Error { constructor(code, text, more) { super(text); this.code = code; this.more = more; } }
  const stop = (code, text, more) => { throw new Stop(code, text, more); };

  // ── git ────────────────────────────────────────────────────────────────────────────────────────────────────────────────
  const SAFE = ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false", "-c", "core.quotePath=false", "-c", "core.safecrlf=false", "-c", "log.showSignature=false", "-c", "submodule.recurse=false", "-c", "gc.auto=0", "-c", "maintenance.auto=false", "-c", "protocol.file.allow=always"];
  const kept = /^GIT_(SSH\w*|ASKPASS|EXEC_PATH|CONFIG_NOSYSTEM|CONFIG_GLOBAL|TRACE\w*)$/i;
  const cleanEnv = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_/i.test(k) || kept.test(k)));
  Object.assign(cleanEnv, { GIT_TERMINAL_PROMPT: "0", GIT_NO_LAZY_FETCH: "1", GIT_OPTIONAL_LOCKS: "0", GIT_LFS_SKIP_SMUDGE: "1", GIT_DEFAULT_REF_FORMAT: "files" });
  // The git in the PATH may only stand in for one (machine/platform/index.js `standIns`): starting it would open a dialog of the system.
  const standIns = JSON.parse(process.env.CBASE_STAND_INS || "[]");
  const standsIn = standIns.length > 0 && standIns.includes((process.env.PATH || "").split(path.delimiter).map((d) => path.join(d, "git")).filter((f) => fs.existsSync(f)).map((f) => fs.realpathSync(f))[0]);
  /** → { code, out: Buffer, err } */
  function ask(dir, args, { input = "", env = {} } = {}) {
    if (standsIn) stop("GIT_MISSING", "git is not installed");
    const r = spawnSync("git", [...SAFE, "-C", dir, ...args], { input, env: { ...cleanEnv, ...env }, maxBuffer: 512 * 1024 * 1024, windowsHide: true });
    if (r.error) stop(r.error.code === "ENOENT" ? "GIT_MISSING" : "GIT", `git ${args[0]}: ${r.error.message}`);
    return { code: r.status, out: r.stdout, err: String(r.stderr || "").trim() };
  }
  function git(dir, args, o) {
    const r = ask(dir, args, o);
    if (r.code !== 0) stop("GIT", `git ${args.find((a) => !a.startsWith("-"))} (${r.code}): ${r.err.slice(-600)}`);
    return r.out;
  }
  const word = (dir, args, o) => git(dir, args, o).toString("utf8").trim();
  /** The same, or null when git says no. */
  const maybe = (dir, args, o) => { const r = ask(dir, args, o); return r.code === 0 ? r.out.toString("utf8").trim() : null; };
  // Names as bytes: a string with one character per byte, so that a name that is not UTF-8 survives. `shown` is for people and for JSON.
  const parts = (buffer) => buffer.toString("latin1").split("\0").filter(Boolean);
  const raw = (s) => Buffer.from(s, "latin1");
  const shown = (s) => raw(s).toString("utf8");
  const bytes = (s) => Buffer.from(s, "utf8").toString("latin1");
  const at = (root, name) => Buffer.concat([Buffer.from(root + path.sep), raw(name)]);
  const commonDir = (repo) => path.resolve(repo, word(repo, ["rev-parse", "--git-common-dir"]));
  const workDir = (repo) => { const d = path.join(commonDir(repo), "cbase-transfer"); fs.mkdirSync(d, { recursive: true, mode: 0o700 }); return d; };
  /** What a transfer left that nobody went on with for a week. */
  function sweep(dir) {
    for (const n of fs.readdirSync(dir)) if (Date.now() - (lstat(path.join(dir, n))?.mtimeMs ?? 0) > 7 * 24 * 3600_000) fs.rmSync(path.join(dir, n), { recursive: true, force: true });
  }
  const lstat = (p) => { try { return fs.lstatSync(p); } catch { return null; } };
  const ofCbase = (time) => Object.fromEntries(["AUTHOR", "COMMITTER"].flatMap((who) => [[`GIT_${who}_NAME`, "cbase"], [`GIT_${who}_EMAIL`, "cbase@cbase.invalid"], [`GIT_${who}_DATE`, `@${time} +0000`]]));
  const treeOf = (repo, commit) => (commit ? word(repo, ["rev-parse", `${commit}^{tree}`]) : word(repo, ["hash-object", "-t", "tree", "-w", "--stdin"]));
  function refsOf(repo, ...patterns) {
    return git(repo, ["for-each-ref", "--format=%(refname)%00%(objectname)%00%(symref)", ...patterns]).toString("utf8").split("\n").filter(Boolean).map((l) => l.split("\0"));
  }
  /** Those of `oids` this repository has. */
  function present(repo, oids) {
    if (!oids.length) return [];
    return git(repo, ["cat-file", "--batch-check=%(objectname) %(objecttype)"], { input: `${oids.join("\n")}\n` }).toString("utf8").split("\n").filter((l) => /^[0-9a-f]+ (commit|tag|tree|blob)$/.test(l)).map((l) => l.split(" ")[0]);
  }
  const shallowOf = (repo) => { try { return fs.readFileSync(path.join(commonDir(repo), "shallow"), "utf8").split("\n").filter(Boolean).sort(); } catch { return []; } };

  // ── Stdin and stdout ───────────────────────────────────────────────────────────────────────────────────────────────────
  const input = process.stdin[Symbol.asyncIterator]();
  let rest = Buffer.alloc(0);
  async function more() {
    const r = await input.next();
    if (r.done) return false;
    rest = rest.length ? Buffer.concat([rest, r.value]) : r.value;
    return true;
  }
  async function line() {
    for (;;) {
      const i = rest.indexOf(10);
      if (i >= 0) { const l = rest.subarray(0, i).toString("utf8"); rest = rest.subarray(i + 1); return l; }
      if (!(await more())) stop("INPUT", "the input ended early");
    }
  }
  async function* next(size) {
    for (let left = size; left > 0;) {
      if (!rest.length && !(await more())) stop("INPUT", "the input ended early");
      const part = rest.subarray(0, left);
      rest = rest.subarray(part.length);
      left -= part.length;
      yield part;
    }
  }
  const write = (data) => new Promise((resolve, reject) => { process.stdout.write(data, (e) => (e ? reject(e) : resolve())); });
  const answer = (o) => write(`${JSON.stringify(o)}\n`);
  function writeAll(fd, data) { for (let done = 0; done < data.length;) done += fs.writeSync(fd, data, done); }

  // ── What there is ──────────────────────────────────────────────────────────────────────────────────────────────────────
  /** Every `.git` below `root` → [{ rel, dir }], a repository inside another one too. Links are not followed. */
  function findRepos(root) {
    const found = [];
    let folders = 0;
    const walk = (dir, rel) => {
      if (++folders > FOLDERS_MAX || found.length > REPOS_MAX) stop("TOO_MUCH", `more than ${FOLDERS_MAX} folders or ${REPOS_MAX} repositories below ${root}`);
      let entries = [];
      try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
      if (entries.some((e) => e.name === ".git")) found.push({ rel, dir });
      for (const e of entries) if (e.isDirectory() && e.name !== ".git" && !NOT_ENTERED.has(e.name)) walk(path.join(dir, e.name), rel ? `${rel}/${e.name}` : e.name);
    };
    walk(root, "");
    return found;
  }
  const EXAMPLE = /\.(example|sample|template|dist)$/;
  /** A secret by its name, or by its first bytes when the name only suggests it. */
  function secret(name, file) {
    const base = name.slice(name.lastIndexOf("/") + 1);
    if (/^\.env(\..+)?$/.test(base)) return !EXAMPLE.test(base);
    if (/^(id_(rsa|dsa|ecdsa|ed25519)|\.netrc|_netrc|\.pypirc|\.git-credentials)$/.test(base) || /\.(p12|pfx|p8|jks|keystore)$/i.test(base)) return true;
    if (!/^\.npmrc$|\.(pem|key)$|(credential|service.?account|secret).*\.json$/i.test(base)) return false;
    try {
      const fd = fs.openSync(file, "r");
      try { const head = Buffer.alloc(4096); return /PRIVATE KEY|_authToken|private_key|client_secret/.test(head.subarray(0, fs.readSync(fd, head, 0, 4096, 0)).toString("latin1")); } finally { fs.closeSync(fd); }
    } catch { return true; }
  }

  /** The files nobody tracks and nobody ignores → { fresh:[name], leftOut:[{ path, reason, size }] }; `inner`: the repositories below this one. */
  function untracked(repo, inner, env) {
    const nested = inner.map((r) => `${bytes(r)}/`);
    const fresh = [], leftOut = [];
    for (const name of parts(git(repo, ["ls-files", "-z", "--others", "--exclude-standard"], { env }))) {
      if (name.endsWith("/") || nested.some((n) => name.startsWith(n)) || name === COPY_FILE) continue; // a repository of its own travels as one
      const file = at(repo, name);
      const s = lstat(file);
      if (!s) continue;
      let reason = s.isFile() || s.isSymbolicLink() ? null : "special";
      if (!reason && s.isFile()) {
        reason = s.size > OPEN_MAX ? "large" : null;
        try { fs.accessSync(file, fs.constants.R_OK); } catch { reason = "unreadable"; }
        if (!reason && secret(name, file)) reason = "secret";
      }
      if (reason) leftOut.push({ path: shown(name), reason, size: s.size }); else fresh.push(name);
    }
    return { fresh, leftOut };
  }
  /** The open changes of a working folder → { commit: W | null, staged: I | null, tree, leftOut } */
  function openOf(repo, head, inner) {
    const index = path.join(os.tmpdir(), `cbase-index-${crypto.randomBytes(8).toString("hex")}`);
    const own = { GIT_INDEX_FILE: index };
    try {
      const real = path.resolve(repo, word(repo, ["rev-parse", "--git-path", "index"]));
      const s = lstat(real);
      // With its time: from it git knows which files were written in the same moment as the index, and looks into those.
      if (s) { fs.copyFileSync(real, index); fs.utimesSync(index, Math.floor(s.atimeMs / 1000), Math.floor(s.mtimeMs / 1000)); } else git(repo, ["read-tree", "--empty"], { env: own });
      const stagedTree = maybe(repo, ["write-tree"], { env: own }); // null: conflicts of a merge stand in it
      // git does not look at a file somebody told it to take as unchanged; its content is open all the same.
      const hidden = parts(git(repo, ["ls-files", "-v", "-z"], { env: own })).filter((l) => /^[a-z] /.test(l)).map((l) => l.slice(2));
      if (hidden.length) git(repo, ["update-index", "--no-assume-unchanged", "-z", "--stdin"], { env: own, input: raw(`${hidden.join("\0")}\0`) });
      const { fresh, leftOut } = untracked(repo, inner, own);
      // One that is just being written cannot be read whole: a moment later it can.
      let added = null;
      for (let n = 0; n < 3 && added?.code !== 0; n++) added = ask(repo, ["add", "-u", "--ignore-errors", "--", "."], { env: own });
      if (added.code !== 0) for (const name of parts(git(repo, ["diff-files", "-z", "--name-only"], { env: own }))) leftOut.push({ path: shown(name), reason: "unreadable" });
      if (fresh.length) git(repo, ["update-index", "--add", "--remove", "-z", "--stdin"], { env: own, input: raw(`${fresh.join("\0")}\0`) });
      const tree = word(repo, ["write-tree"], { env: own });
      const headTree = treeOf(repo, head);
      if (tree === headTree && (stagedTree === null || stagedTree === headTree)) return { commit: null, staged: null, tree, leftOut };
      const env = ofCbase(head ? word(repo, ["show", "-s", "--format=%ct", head]).split("\n").at(-1) : 0);
      const above = head ? ["-p", head] : [];
      const staged = stagedTree === null ? null : word(repo, ["commit-tree", stagedTree, ...above, "-m", "Staged changes"], { env });
      return { commit: word(repo, ["commit-tree", tree, ...above, ...(staged ? ["-p", staged] : []), "-m", "Open changes"], { env }), staged, tree, leftOut };
    } finally { fs.rmSync(index, { force: true }); }
  }

  // The settings that go along. Everything else stays: a header of a request, a helper, a hook folder or a filter is a secret or a program.
  const SETTINGS = "^(remote\\..*\\.(url|pushurl|fetch)|branch\\..*\\.(remote|merge|rebase)|user\\.(name|email)|lfs\\.url|remote\\..*\\.lfsurl|cbase\\.projectrepo)$";
  // Whatever the key: `git push -u <address>` writes the whole address into `branch.<name>.remote`.
  const withoutAccess = (v) => (/^(https?|ftps?):\/\//i.test(v) ? v.replace(/^([a-z]+:\/\/)[^/]*@/i, "$1").replace(/[?#].*$/, "") : v.replace(/^([a-z][a-z0-9+.-]*:\/\/[^/:@]*):[^/]*@/i, "$1@"));
  function settingsOf(repo) {
    const r = ask(repo, ["config", "--local", "-z", "--get-regexp", SETTINGS]);
    if (r.code !== 0) return [];
    return r.out.toString("utf8").split("\0").filter(Boolean).map((e) => { const i = e.indexOf("\n"); return i < 0 ? [e, "true"] : [e.slice(0, i), e.slice(i + 1)]; })
      .filter(([k]) => !/:\/\/.*@/.test(k)).map(([k, v]) => [k, withoutAccess(v)]);
  }
  const UNFINISHED = { MERGE_HEAD: "merge", "rebase-merge": "rebase", "rebase-apply": "rebase", CHERRY_PICK_HEAD: "cherry-pick", REVERT_HEAD: "revert", sequencer: "cherry-pick or revert" };
  const unfinishedOf = (repo) => Object.entries(UNFINISHED).find(([f]) => fs.existsSync(path.resolve(repo, word(repo, ["rev-parse", "--git-path", f]))))?.[1] || null;

  /** The other working folders of a repository → [{ id, dir, head, detached, open, leftOut, broken }]. Their commits and open changes lie in its objects, but on
   *  a detached HEAD no ref of it names them. */
  function treesOf(repo) {
    const mine = fs.realpathSync(repo);
    const rows = (maybe(repo, ["worktree", "list", "--porcelain"]) || "").split("\n\n").map((b) => Object.fromEntries(b.split("\n").filter(Boolean).map((l) => { const i = l.indexOf(" "); return i < 0 ? [l, true] : [l.slice(0, i), l.slice(i + 1)]; })));
    return rows.filter((t) => t.worktree && !t.bare && !(lstat(t.worktree) && fs.realpathSync(t.worktree) === mine)).map((t) => {
      const head = t.HEAD && !/^0+$/.test(t.HEAD) ? t.HEAD : null;
      const row = { id: "", dir: t.worktree, head, detached: Boolean(head && t.detached), open: null, leftOut: [], broken: false };
      if (!lstat(t.worktree)) return row;
      const its = maybe(t.worktree, ["rev-parse", "--absolute-git-dir"]);
      if (its === null || fs.realpathSync(commonDir(t.worktree)) !== fs.realpathSync(commonDir(repo))) return { ...row, broken: true };
      try {
        const { commit, leftOut } = openOf(t.worktree, head, findRepos(t.worktree).map((r) => r.rel).filter(Boolean));
        return { ...row, id: path.basename(its), open: commit, leftOut: leftOut.slice(0, LIST_MAX) };
      } catch { return { ...row, broken: true }; }
    });
  }
  function stateOf({ rel, dir }, inner, { skipOpen, everything, trees: withTrees }) {
    const head = maybe(dir, ["rev-parse", "-q", "--verify", "HEAD^{commit}"]);
    const branch = maybe(dir, ["symbolic-ref", "-q", "--short", "HEAD"]);
    const refs = refsOf(dir, "refs/heads", "refs/tags", "refs/remotes");
    const open = skipOpen ? { commit: null, staged: null, leftOut: [] } : openOf(dir, head, inner);
    const stashes = (maybe(dir, ["reflog", "show", "--format=%H", "refs/stash"]) || "").split("\n").filter(Boolean);
    const trees = withTrees ? treesOf(dir) : [];
    // Commits only a reflog still knows: amended, rebased, reset away. Not `--all`: that counts the HEAD of every other working folder as a ref.
    const lost = everything ? tipsOf(word(dir, ["rev-list", "--reflog", "--parents", "--not", ...(head ? ["HEAD"] : []), "--branches", "--tags", "--remotes", ...trees.filter((t) => t.detached).map((t) => t.head)]), stashes) : [];
    return {
      rel, head, branch, refs, shallow: shallowOf(dir), format: maybe(dir, ["rev-parse", "--show-object-format"]) || "sha1", settings: settingsOf(dir),
      exclude: (() => { try { return fs.readFileSync(path.resolve(dir, word(dir, ["rev-parse", "--git-path", "info/exclude"])), "utf8").slice(0, 1024 * 1024); } catch { return ""; } })(),
      open: { commit: open.commit, staged: open.staged }, leftOut: open.leftOut.slice(0, LIST_MAX), stashes, lost, trees, unfinished: unfinishedOf(dir) || (git(dir, ["ls-files", "-u", "-z"]).length ? "conflict" : null), // the last one: of a stash, say
      partial: maybe(dir, ["config", "--local", "--get-regexp", "^remote\\..*\\.promisor$"]) !== null, lfs: fs.existsSync(path.join(commonDir(dir), "lfs", "objects")),
    };
  }
  function tipsOf(listing, without) {
    const rows = listing.split("\n").filter(Boolean).map((l) => l.split(" "));
    const parents = new Set(rows.flatMap(([, ...above]) => above));
    return rows.map(([oid]) => oid).filter((oid) => !parents.has(oid) && !without.includes(oid)).slice(0, LIST_MAX);
  }
  /** Is it a working folder of a repository that lies elsewhere? */
  const linked = (dir, its) => fs.realpathSync(its) !== fs.realpathSync(commonDir(dir));
  function look({ root, skipOpen = false, everything = false, worktrees = false, trees = false }) {
    const here = fs.realpathSync(root);
    const top = maybe(here, ["rev-parse", "--show-toplevel"]);
    const above = top !== null && fs.realpathSync(top) !== here ? fs.realpathSync(top) : null;
    const repos = [], others = [];
    const all = findRepos(here);
    for (const r of all) {
      const its = maybe(r.dir, ["rev-parse", "--absolute-git-dir"]);
      if (its === null || fs.realpathSync(maybe(r.dir, ["rev-parse", "--show-toplevel"]) || "/") !== fs.realpathSync(r.dir)) { others.push({ rel: r.rel, reason: "broken" }); continue; }
      if (r.rel && !worktrees && linked(r.dir, its)) { others.push({ rel: r.rel, reason: "worktree" }); continue; }
      const inner = all.filter((x) => x.rel !== r.rel && (r.rel === "" || x.rel.startsWith(`${r.rel}/`))).map((x) => (r.rel ? x.rel.slice(r.rel.length + 1) : x.rel));
      repos.push(stateOf(r, inner, { skipOpen, everything, trees }));
    }
    return { above, repos, others };
  }

  // Paths that are one and the same where upper and lower case or two forms of a letter are: files and folders. Folded like the disk of such a system
  // does (measured pair by pair), not only in lower case.
  const fold = (s) => s.normalize("NFD").toLowerCase().toUpperCase().toLowerCase().normalize("NFD");
  function clashes({ repo, commits }) {
    const found = new Set();
    for (const commit of commits) {
      const seen = new Map();
      for (const name of git(repo, ["ls-tree", "-r", "-z", "--name-only", commit]).toString("utf8").split("\0").filter(Boolean)) {
        for (let p = name; p; p = p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "") {
          const f = fold(p);
          if (!seen.has(f)) seen.set(f, p); else if (seen.get(f) === p) break; else { found.add(seen.get(f)); found.add(p); break; }
        }
      }
    }
    return { paths: [...found].sort().slice(0, LIST_MAX) };
  }

  // ── A transfer ─────────────────────────────────────────────────────────────────────────────────────────────────────────
  function mirror({ dir, format, shallow }) {
    const same = () => JSON.stringify(shallowOf(dir)) === JSON.stringify(shallow);
    // A history that was cut elsewhere: what is there would count as there whole.
    if (fs.existsSync(dir) && (maybe(dir, ["rev-parse", "--is-bare-repository"]) !== "true" || !same())) fs.rmSync(dir, { recursive: true, force: true });
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      git(dir, ["init", "-q", "--bare", "--template=", `--object-format=${format}`, "."]);
      if (shallow.length) fs.writeFileSync(path.join(dir, "shallow"), `${shallow.join("\n")}\n`);
    }
    return { haves: haves({ repo: dir }).haves };
  }
  /** Asked for a folder that only lies in a repository, git answers for that one: such a folder has none of its own. */
  function itself(repo) {
    const top = maybe(repo, ["rev-parse", "--show-toplevel"]);
    if (top === null || fs.realpathSync(top) !== fs.realpathSync(repo)) stop("GIT", `no repository of its own: ${repo}`);
  }
  /** `known`: the ids whoever asks counts as here → `lacks`, those that are not; `sure`: only what a ref leads to counts as here, for the rest goes
   *  some day. `named` refs → `stands`, those that are still there. */
  function own({ repo, known = [], named = [], sure = false }) {
    itself(repo);
    const refs = refsOf(repo);
    const types = new Map(known.length ? git(repo, ["cat-file", "--batch-check=%(objectname) %(objecttype)"], { input: `${known.join("\n")}\n` }).toString("utf8").split("\n").map((l) => l.split(" ")).filter(([, type]) => ["commit", "tag"].includes(type)) : []);
    let lacks = known.filter((oid) => !types.has(oid));
    if (sure) {
      const tips = new Set(refs.map(([, oid]) => oid));
      const loose = [...types.keys()].filter((oid) => !tips.has(oid));
      const lonely = new Set(loose.length ? word(repo, ["rev-list", "--stdin", "--not", "--all"], { input: `${loose.join("\n")}\n` }).split("\n") : []);
      lacks = [...lacks, ...loose.filter((oid) => types.get(oid) === "tag" || lonely.has(oid))];
    }
    const there = new Set(refs.map(([n]) => n));
    return { haves: haves({ repo }).haves, shallow: shallowOf(repo), lacks, stands: named.filter((n) => there.has(n)) };
  }
  const haves = ({ repo }) => ({ haves: [...new Set(refsOf(repo).map(([, oid]) => oid))] });

  /** The history as somebody sees it who has it cut at `shallow`: what lies behind the cut he does not have, although it leads to what he has.
   *  → the environment for git; the file goes with `sweep`. */
  function cutAt(repo, shallow) {
    const mine = shallowOf(repo);
    if (shallow.every((oid) => mine.includes(oid))) return {};
    const all = [...new Set([...mine, ...shallow])].sort().join("\n");
    const file = path.join(workDir(repo), `cut-${crypto.createHash("sha256").update(all).digest("hex").slice(0, 16)}`);
    fs.writeFileSync(file, `${all}\n`, { mode: 0o600 });
    return { GIT_SHALLOW_FILE: file };
  }
  async function pack({ repo, name, wants, haves: there, shallow = [], max }) {
    const file = path.join(workDir(repo), `${name}.pack`);
    sweep(path.dirname(file));
    const known = present(repo, there);
    const key = crypto.createHash("sha256").update(JSON.stringify([wants, [...known].sort(), shallow])).digest("hex");
    try { const noted = JSON.parse(fs.readFileSync(`${file}.json`, "utf8")); if (noted.key === key && fs.statSync(file).size === noted.size) return { size: noted.size, sha256: noted.sha256 }; } catch { /* none yet */ }
    fs.rmSync(`${file}.json`, { force: true });
    const fd = fs.openSync(file, "w", 0o600);
    const hash = crypto.createHash("sha256");
    let size = 0;
    const list = `${file}.list`;
    fs.writeFileSync(list, `${wants.join("\n")}\n--not\n${known.join("\n")}\n`, { mode: 0o600 });
    const asked = fs.openSync(list, "r");
    const cut = cutAt(repo, shallow);
    try {
      const child = spawn("git", [...SAFE, "-C", repo, "pack-objects", "--revs", "--thin", "--stdout", "--delta-base-offset", "-q"], { stdio: [asked, "pipe", "pipe"], env: { ...cleanEnv, ...cut }, windowsHide: true });
      let err = "";
      child.stderr.on("data", (d) => { err = (err + d).slice(-2000); });
      const over = new Promise((resolve) => { child.on("error", (e) => resolve(e.message)); child.on("close", (code) => resolve(code === 0 ? null : `git pack-objects (${code}): ${err.trim()}`)); });
      for await (const part of child.stdout) {
        size += part.length;
        if (size > max) { child.kill("SIGKILL"); stop("TOO_LARGE", `more than ${max} bytes`); }
        hash.update(part);
        writeAll(fd, part);
      }
      const why = await over;
      if (why) stop("GIT", why);
    } catch (e) { fs.rmSync(file, { force: true }); throw e; } finally { fs.closeSync(fd); fs.closeSync(asked); fs.rmSync(list, { force: true }); if (cut.GIT_SHALLOW_FILE) fs.rmSync(cut.GIT_SHALLOW_FILE, { force: true }); }
    const sha256 = hash.digest("hex");
    fs.writeFileSync(`${file}.json`, JSON.stringify({ key, size, sha256 }), { mode: 0o600 });
    return { size, sha256 };
  }
  async function send({ repo, name, from }) {
    for await (const part of fs.createReadStream(path.join(workDir(repo), `${name}.pack`), { start: from, highWaterMark: 256 * 1024 })) await write(part);
  }
  const partOf = (repo, sha256) => path.join(workDir(repo), `in-${sha256}.part`);
  function had({ repo, sha256 }) {
    sweep(workDir(repo));
    return { have: lstat(partOf(repo, sha256))?.size || 0 };
  }
  function room(dir, size, free) {
    const { bavail, bsize } = fs.statfsSync(dir);
    if (bavail * bsize - size < free) stop("DISK_FULL", "too little room on the disk");
  }
  // Rules of fsck that whole histories break since old tools wrote them so: harmless, and no reason to refuse a branch (stacks/returnPath.js has the same).
  const OLD_FLAWS = ["badTimezone", "missingSpaceBeforeDate", "missingSpaceBeforeEmail", "missingNameBeforeEmail", "missingEmail", "badEmail", "zeroPaddedDate", "multipleAuthors", "zeroPaddedFilemode"];
  const FSCK = ["-c", "transfer.fsckObjects=true", "-c", "fetch.fsckObjects=true", ...OLD_FLAWS.flatMap((id) => ["-c", `fetch.fsck.${id}=ignore`])];

  async function take({ repo, sha256, size, have, wants, free = 0, checked = null }) {
    const file = partOf(repo, sha256);
    room(workDir(repo), size - have, free);
    const fd = fs.openSync(file, have ? "r+" : "w", 0o600);
    try {
      let off = have;
      for await (const part of next(size - have)) { for (let done = 0; done < part.length;) done += fs.writeSync(fd, part, done, part.length - done, off + done); off += part.length; }
      fs.ftruncateSync(fd, size);
    } finally { fs.closeSync(fd); }
    const hash = crypto.createHash("sha256");
    for await (const part of fs.createReadStream(file)) hash.update(part);
    if (hash.digest("hex") !== sha256) { fs.rmSync(file, { force: true }); stop("CHECKSUM", "the content is not the announced one"); }
    const refused = [];
    const into = checked ? path.join(workDir(repo), `empty-${sha256.slice(0, 16)}`) : repo;
    try {
      if (checked) {
        fs.rmSync(into, { recursive: true, force: true });
        const format = maybe(repo, ["rev-parse", "--show-object-format"]) || "sha1";
        git(repo, ["init", "-q", "--bare", "--template=", `--object-format=${format}`, into]);
        fs.mkdirSync(path.join(into, "objects", "info"), { recursive: true });
        fs.writeFileSync(path.join(into, "objects", "info", "alternates"), `${path.join(commonDir(repo), "objects")}\n`);
        const cut = shallowOf(repo);
        if (cut.length) fs.writeFileSync(path.join(into, "shallow"), `${cut.join("\n")}\n`);
      }
      const source = fs.openSync(file, "r");
      try {
        const r = spawnSync("git", [...SAFE, "-C", into, "index-pack", "--stdin", "--fix-thin"], { stdio: [source, "pipe", "pipe"], env: cleanEnv, windowsHide: true });
        if (r.status !== 0) stop("GIT", `git index-pack (${r.status}): ${String(r.stderr).trim().slice(-600)}`);
      } finally { fs.closeSync(source); }
      // Every object the wanted ones lead to is there: otherwise nothing may be built on them.
      if (!checked) git(into, ["rev-list", "--objects", "--quiet", "--stdin", "--not", "--all"], { input: `${wants.join("\n")}\n` }); // a fetch looks itself
      const lines = wants.map((oid, i) => `${oid} refs/${checked ? "in" : "cbase/has"}/${checked ? i : oid}`);
      if (checked) {
        fs.writeFileSync(path.join(into, "packed-refs"), `${lines.join("\n")}\n`);
        const fetch = (which) => ask(repo, [...FSCK, "fetch", "--no-tags", "--no-write-fetch-head", "--no-recurse-submodules", "--no-auto-maintenance", "-q", into, `+refs/in/${which}:${checked.hidden}/in/${which}`]);
        // One that cannot come does not hold back the others.
        if (fetch("*").code !== 0) for (const [i, oid] of wants.entries()) {
          const r = fetch(i);
          if (/No space left|quota exceeded/i.test(r.err)) stop("DISK_FULL", r.err.slice(-600));
          if (r.code !== 0) refused.push({ oid, text: r.err.slice(-300) });
        }
      } else {
        const all = new Set([...lines, ...refsOf(repo).map(([n, oid]) => `${oid} ${n}`)]);
        fs.writeFileSync(path.join(repo, "packed-refs"), `${[...all].slice(0, 20_000).join("\n")}\n`);
      }
    } finally { if (checked) fs.rmSync(into, { recursive: true, force: true }); }
    fs.rmSync(file, { force: true });
    return { refused };
  }
  function drop({ repo, name, sha256 }) {
    if (name) for (const end of [".pack", ".pack.json"]) fs.rmSync(path.join(workDir(repo), name + end), { force: true });
    if (sha256) fs.rmSync(partOf(repo, sha256), { force: true });
    return {};
  }

  // ── The working folder of a copy ───────────────────────────────────────────────────────────────────────────────────────
  const aboutOf = (folder) => { try { return JSON.parse(fs.readFileSync(path.join(folder, COPY_FILE), "utf8")); } catch { return null; } };
  function clear({ root, folder, copyId = null }) {
    const rel = path.relative(root, folder);
    if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) stop("NOT_OURS", `not below ${root}: ${folder}`);
    if (!lstat(folder)) return {};
    if (copyId !== null && aboutOf(folder)?.copyId !== copyId) stop("NOT_OURS", `not the copy ${copyId}: ${folder}`);
    fs.rmSync(folder, { recursive: true, force: true });
    return {};
  }
  /** `dir` below `root`, every folder on the way made or a real one: never through a link that leads out. */
  function folderBelow(root, rel) {
    let dir = root;
    for (const part of rel.split("/").filter(Boolean)) {
      if (part === "." || part === ".." || part.toLowerCase() === ".git" || part.includes("\0") || (path.sep === "\\" && /[\\:]/.test(part))) stop("PATH", `not a name below the folder: ${rel}`);
      dir = path.join(dir, part);
      const s = lstat(dir);
      if (!s) fs.mkdirSync(dir); else if (!s.isDirectory()) stop("PATH", `not a folder: ${rel}`);
    }
    return dir;
  }
  /** Does this disk give a name back as it was written? */
  function keepsNames(dir) {
    const name = "cbase-\u00e4", file = path.join(dir, name);
    fs.writeFileSync(file, "");
    try { return fs.readdirSync(dir).includes(name); } finally { fs.rmSync(file); }
  }
  function build({ root, folder, about, repos }) {
    clear({ root, folder, copyId: about.copyId });
    fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(folder, COPY_FILE), `${JSON.stringify(about)}\n`, { mode: 0o600 });
    for (const r of repos) {
      const dir = folderBelow(folder, r.rel);
      git(dir, ["init", "-q", "--template=", `--object-format=${r.format}`, "."]);
      const its = path.join(dir, ".git");
      // Where git would rewrite the names it reads although the disk keeps them, a tracked name in decomposed form would be a second, untracked file.
      if (maybe(dir, ["config", "--local", "core.precomposeunicode"]) === "true" && keepsNames(its)) git(dir, ["config", "core.precomposeunicode", "false"]);
      // Its own files, but where the disk can share the blocks until one of them changes, no room of their own.
      if (r.mirror) fs.cpSync(path.join(r.mirror, "objects"), path.join(its, "objects"), { recursive: true, mode: fs.constants.COPYFILE_FICLONE, filter: (s) => path.basename(s) !== "info" && !path.basename(s).startsWith("tmp_") });
      if (r.shallow.length) fs.writeFileSync(path.join(its, "shallow"), `${r.shallow.join("\n")}\n`);
      // All of them in one file: two branches that differ only in upper and lower case are two here on every system.
      const refs = r.refs.filter(([, , link]) => !link);
      if (refs.length) fs.writeFileSync(path.join(its, "packed-refs"), `${refs.map(([n, oid]) => `${oid} ${n}`).join("\n")}\n`);
      for (const [n, , link] of r.refs) if (link) git(dir, ["symbolic-ref", n, link]);
      if (r.branch) git(dir, ["symbolic-ref", "HEAD", `refs/heads/${r.branch}`]); else if (r.head) git(dir, ["update-ref", "--no-deref", "HEAD", r.head]);
      for (const [k, v] of [["core.autocrlf", "false"], ...r.settings]) git(dir, ["config", ...(k === "core.autocrlf" ? [] : ["--add"]), k, v]);
      fs.mkdirSync(path.join(its, "info"), { recursive: true });
      fs.writeFileSync(path.join(its, "info", "exclude"), `${r.exclude}${r.exclude && !r.exclude.endsWith("\n") ? "\n" : ""}${r.rel ? "" : `/${COPY_FILE}\n`}`);
      const work = r.open.commit || r.head;
      if (work) {
        git(dir, ["read-tree", "--reset", "-u", work]);
        const index = r.open.commit ? r.open.staged || r.head : null;
        if (index) git(dir, ["read-tree", index]); else if (r.open.commit) git(dir, ["read-tree", "--empty"]);
        ask(dir, ["update-index", "-q", "--refresh"]);
      }
    }
    return { size: sizeOf(folder) };
  }
  function sizeOf(folder) {
    let size = 0;
    const walk = (dir) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) walk(p); else size += lstat(p)?.size || 0; } };
    try { walk(folder); } catch { /* what cannot be read does not count */ }
    return size;
  }

  // ── What came back becomes refs ────────────────────────────────────────────────────────────────────────────────────────
  // `heads` [[name, oid]] under `base`/<name>, `opens` [{ id, ref, oid, mine }] at `ref` (`oid` null: there are no open changes any more), everything else under
  // `hidden`. `back`: branches that are again as they were sent; what they held meanwhile was given up there and stays among the former states. A ref is moved only if it still is what the last
  // fetch wrote there and nobody has it checked out; otherwise the new state stands beside it under a number (`aside`), and what was there stays. A
  // branch that was rewritten leaves its former state in `hidden`/former.
  function settle({ repo, base, hidden, heads, back = [], tags = [], opens = [], stashes, detached, lost, last, since, sent }) {
    const refs = new Map(refsOf(repo).map(([n, oid]) => [n, oid]));
    const out = new Set(git(repo, ["worktree", "list", "--porcelain"]).toString("utf8").split("\n").filter((l) => l.startsWith("branch ")).map((l) => l.slice(7)));
    const put = (name, oid) => {
      git(repo, ["update-ref", "--no-deref", name, oid, refs.get(name) || "0".repeat(oid.length)]);
      refs.set(name, oid);
    };
    const gone = (name) => { git(repo, ["update-ref", "-d", name, refs.get(name)]); refs.delete(name); };
    const blocked = (name) => [...refs.keys()].some((r) => r.startsWith(`${name}/`) || name.startsWith(`${r}/`));
    const above = (a, b) => ask(repo, ["merge-base", "--is-ancestor", a, b]).code === 0;
    const keepFormer = (name, oid) => {
      const numbers = [...refs.keys()].map((r) => (r.startsWith(`${hidden}/former/`) ? Number(r.slice(hidden.length + 8).split("/")[0]) : 0));
      put(`${hidden}/former/${Math.max(0, ...numbers) + 1}/${name}`, oid);
    };
    /** → { ref, state:"new"|"moved"|"same", aside }; `moves`: a branch, which goes forward by itself */
    const place = (wish, name, oid, mine, moves) => {
      const first = !refs.has(wish) && blocked(wish) ? wish.replace(/\/([^/]+)$/, "--$1") : wish;
      const names = [...(mine ? [mine.ref] : []), first];
      for (let n = 2; n < 1000; n++) names.push(`${first}-${n}`);
      names.push(`refs/heads/cbase-${wish.slice(11).replaceAll("/", "-")}`); // somebody has a branch `machine` here
      for (const ref of names) {
        const now = refs.get(ref);
        const aside = ref !== first;
        if (now === oid) return { ref, state: "same", aside };
        if (now === undefined) { if (blocked(ref)) continue; put(ref, oid); return { ref, state: "new", aside }; }
        const ours = mine?.ref === ref && mine.oid === now;
        if (out.has(ref) || !(ours || (moves && above(now, oid)))) continue;
        if (!moves || !above(now, oid)) keepFormer(name, now);
        put(ref, oid);
        return { ref, state: "moved", aside };
      }
      return stop("GIT", `no free name for ${wish}`);
    };
    const branches = heads.map(([name, oid]) => {
      const plain = name.replace(/^machine\/[^/]+\/[^/]+\//, "");
      const r = place(`${base}/${plain}`, plain, oid, last.heads[name] || null, true);
      return { branch: name, oid, ...r, commits: Number(word(repo, ["rev-list", "--count", oid, ...(since && present(repo, [since]).length ? [`^${since}`] : [])])) };
    });
    const retire = (name, mine) => { if (mine && refs.get(mine.ref) === mine.oid && !out.has(mine.ref)) { keepFormer(name, mine.oid); gone(mine.ref); } };
    for (const name of back) retire(name, last.heads[name]);
    const opened = [];
    for (const { id, ref, oid, mine } of opens) if (oid) opened.push({ id, oid, ...place(ref, "open", oid, mine, false) }); else retire("open", mine);
    const olds = [...refs.keys()].filter((r) => r.startsWith(`${hidden}/former/`) && r.endsWith("/open")).sort((a, b) => Number(b.slice(hidden.length + 8).split("/")[0]) - Number(a.slice(hidden.length + 8).split("/")[0]));
    for (const r of olds.slice(FORMER_MAX)) gone(r);
    for (const [kind, oids] of [["stash", stashes], ["head", detached], ["lost", lost]]) for (const oid of oids) if (!refs.has(`${hidden}/${kind}/${oid}`)) put(`${hidden}/${kind}/${oid}`, oid);
    for (const [name, oid] of tags) {
      const ref = `${hidden}/tag/${name}`;
      // `rel` came earlier, now there is `rel/1`: the one of before makes room.
      for (const r of [...refs.keys()]) if (r.startsWith(`${hidden}/tag/`) && (r.startsWith(`${ref}/`) || ref.startsWith(`${r}/`))) { keepFormer(r.slice(hidden.length + 1), refs.get(r)); gone(r); }
      if (refs.has(ref) && refs.get(ref) !== oid) keepFormer(`tag/${name}`, refs.get(ref));
      put(ref, oid);
    }
    const common = refs.has(`${hidden}/base`) ? null : sent.find((oid) => present(repo, [oid]).length);
    if (common) put(`${hidden}/base`, common);
    for (const r of [...refs.keys()]) if (r.startsWith(`${hidden}/in/`)) gone(r);
    return { branches, opens: opened };
  }
  /** `ref` now names `oid`, whatever it named before. For names only cbase uses. */
  const note = ({ repo, ref, oid }) => { if (!ref.startsWith("refs/cbase/")) stop("NOT_OURS", ref); git(repo, ["update-ref", ref, oid]); return {}; };

  function forget({ repo, hidden, but = [], name = null }) {
    itself(repo); // not in the one around it
    if (!hidden.startsWith("refs/cbase/")) stop("NOT_OURS", hidden);
    for (const [n] of refsOf(repo, hidden)) if (!but.some((b) => n.startsWith(`${hidden}/${b}/`))) git(repo, ["update-ref", "-d", n]);
    return name ? drop({ repo, name }) : {};
  }

  // ── Into a working folder ──────────────────────────────────────────────────────────────────────────────────────────────
  // `there`: the commit that is checked out there (null: none yet), `open`: its open changes or null; `base`: the state both sides had, the first of these that
  // is here; none, and nothing was sent: the empty one. `history`: the copy was made from another folder than this one, so without one of them it is where the
  // two histories parted. as "open": the difference stands open in the folder. as "commit": what was open there becomes a commit with
  // `message`, and the branch of this folder goes on with a merge of it. Either way the open and the staged changes of this folder stay as they are (those of
  // the other side too as long as they are the ones that were sent: `sent` { open, base }).
  // ALL OR NOTHING. It holds the lock of the index from the first look to the end, so no other git works here; a conflict, a file in the way or a staged
  // change of the same file is a list of paths and nothing is written; and what fails in the middle is undone from copies of every file it touches.
  function mergeTrees(repo, base, here, there) {
    if (here === there || base === there) return { tree: here };
    if (base === here) return { tree: there };
    const env = ofCbase(0);
    const root = word(repo, ["commit-tree", base, "-m", "base"], { env });
    const [a, b] = [here, there].map((t) => word(repo, ["commit-tree", t, "-p", root, "-m", "side"], { env }));
    return mergeCommits(repo, a, b);
  }
  function mergeCommits(repo, a, b) {
    const r = ask(repo, ["merge-tree", "--write-tree", "-z", "--name-only", "--no-messages", "--allow-unrelated-histories", a, b], { env: ofCbase(0) });
    if (r.code !== 0 && r.code !== 1) stop("GIT", `git merge-tree (${r.code}): ${r.err.slice(-600)}`);
    const [tree, ...paths] = parts(r.out);
    return r.code === 0 ? { tree } : { conflicts: [...new Set(paths.map(shown))] };
  }
  /** [[kind, name]] of what differs between two trees, but for the repositories inside. */
  function changedIn(repo, one, other) {
    const listed = parts(git(repo, ["diff-tree", "-r", "-z", "--no-renames", "--name-status", "--ignore-submodules=all", one, other]));
    return listed.flatMap((x, i) => (i % 2 === 0 ? [[x, listed[i + 1]]] : []));
  }
  /** What stands where a new file or its folder has to be, and does not go with this very change (`inTheWay`); the folders that are made for it. Git itself would write
   *  over an ignored file without a word. A file that only changes the case of its name is itself what stands there. */
  function standing(repo, changed, same = null) {
    const fold = (name) => shown(name).normalize("NFC").toLowerCase();
    const goes = new Set(changed.filter(([kind]) => kind === "D").map(([, name]) => name)), folded = new Map([...goes].map((name) => [fold(name), name]));
    const leaves = (name, s) => { if (goes.has(name)) return true; const other = folded.get(fold(name)), its = other && lstat(at(repo, other)); return Boolean(its && its.ino === s.ino && its.dev === s.dev); };
    const full = (name) => fs.readdirSync(at(repo, name), { encoding: "latin1", withFileTypes: true }).some((e) => { const x = `${name}/${e.name}`; return e.isDirectory() ? full(x) : !goes.has(x); });
    const above = (name) => name.split("/").slice(0, -1).map((_, i, all) => all.slice(0, i + 1).join("/"));
    const inTheWay = new Set(), made = new Set();
    for (const [kind, name] of changed) {
      if (kind !== "A") continue;
      for (const dir of above(name)) { const s = lstat(at(repo, dir)); if (!s) made.add(dir); else if (!s.isDirectory()) { if (goes.has(dir)) made.add(dir); else inTheWay.add(shown(dir)); } }
      const s = lstat(at(repo, name));
      if (s && !leaves(name, s) && (!s.isDirectory() || full(name)) && !(same && s.isFile() && same(name))) inTheWay.add(shown(name));
    }
    return { inTheWay, made, above };
  }
  function bring(job) {
    const blocked = (reason, paths = []) => ({ state: "blocked", reason, paths });
    const { repo, there, open } = job;
    if (!there && !open) return { state: "nothing", paths: [] };
    if (unfinishedOf(repo) || git(repo, ["ls-files", "-u", "-z"]).length) return blocked("unfinished");
    const needed = [...new Set([there, open].filter(Boolean))];
    if (present(repo, needed).length < needed.length) return blocked("missing");
    const index = path.resolve(repo, word(repo, ["rev-parse", "--git-path", "index"]));
    const lock = { index, file: `${index}.lock`, held: true };
    try { fs.closeSync(fs.openSync(lock.file, "wx")); } catch (e) { if (e.code === "EEXIST") return blocked("locked"); throw e; }
    // Asked to end in the middle, it ends when the folder is whole again.
    const later = () => {}, signals = ["SIGTERM", "SIGINT", "SIGHUP"];
    for (const n of signals) process.on(n, later);
    const folder = fs.mkdtempSync(path.join(workDir(repo), "undo-"));
    try { return bringLocked(job, { lock, folder, blocked }); } finally {
      if (lock.held) fs.rmSync(lock.file, { force: true });
      if (!lock.keep) fs.rmSync(folder, { recursive: true, force: true });
      for (const n of signals) process.off(n, later);
    }
  }
  function bringLocked({ repo, inner, there, open, bases, history = false, baseRef, as, message, merge, sent }, { lock, folder, blocked }) {
    const head = maybe(repo, ["rev-parse", "-q", "--verify", "HEAD^{commit}"]);
    const here = openOf(repo, head, inner).tree;
    const theirs = treeOf(repo, open || there);
    const known = bases.map((b) => maybe(repo, ["rev-parse", "-q", "--verify", `${b}^{commit}`])).find(Boolean) || ((bases.length > 1 || history) && head && there ? maybe(repo, ["merge-base", head, there]) : null);
    const work = mergeTrees(repo, treeOf(repo, known), here, theirs);
    if (work.conflicts) return { state: "conflict", paths: work.conflicts };
    let next = null;
    if (as === "commit") {
      const env = maybe(repo, ["config", "user.email"]) === null ? ofCbase(Math.floor(Date.now() / 1000)) : {};
      // Compared by what they change, for their commit has another parent as soon as something was committed below them.
      const opened = (commit, on) => git(repo, ["diff-tree", "-r", "-z", "--no-renames", treeOf(repo, on), commit]).toString("latin1");
      const went = [sent.open, sent.base].filter(Boolean);
      const asSent = open === sent.open || Boolean(open && sent.open && present(repo, went).length === went.length && opened(open, there) === opened(sent.open, sent.base));
      const own = open && !asSent && !(there && theirs === treeOf(repo, there));
      const theirCommit = own ? word(repo, ["commit-tree", theirs, ...(there ? ["-p", there] : []), "-m", message], { env }) : there;
      const above = (a, b) => ask(repo, ["merge-base", "--is-ancestor", a, b]).code === 0;
      if (!theirCommit) return { state: "nothing", paths: [] };
      if (!head || above(head, theirCommit)) next = theirCommit;
      else if (!above(theirCommit, head)) {
        const merged = mergeCommits(repo, head, theirCommit);
        if (merged.conflicts) return { state: "conflict", paths: merged.conflicts };
        next = word(repo, ["commit-tree", merged.tree, "-p", head, "-p", theirCommit, "-m", merge], { env });
      }
      if (next === head) next = null;
    }
    // Which commit of a repository inside this one is meant goes along only with a commit; in a folder it is that repository's own.
    const links = as === "commit" ? [] : parts(git(repo, ["diff-tree", "-r", "-z", "--no-renames", here, work.tree])).flatMap((l, i, all) => (i % 2 === 0 && / 160000 /.test(` ${l.slice(1)}`) ? [{ path: shown(all[i + 1]), commit: /^0+$/.test(l.split(" ")[3]) ? null : l.split(" ")[3] }] : []));
    const changed = changedIn(repo, here, work.tree);
    if (!changed.length && !next) return links.length ? { ...blocked("submodule", links.map((l) => l.path)), links } : { state: "nothing", paths: [] };
    const paths = changed.map(([, name]) => shown(name));

    const { inTheWay, made, above } = standing(repo, changed);
    if (inTheWay.size) return blocked("exists", [...inTheWay].slice(0, LIST_MAX));
    // The index of the new commit, in a file of its own: only the paths that differ between the two commits change in it.
    const own = { GIT_INDEX_FILE: path.join(folder, "index") };
    if (next) {
      const s = lstat(lock.index);
      if (s) { fs.copyFileSync(lock.index, own.GIT_INDEX_FILE); fs.utimesSync(own.GIT_INDEX_FILE, Math.floor(s.atimeMs / 1000), Math.floor(s.mtimeMs / 1000)); } else git(repo, ["read-tree", "--empty"], { env: own });
      const before = treeOf(repo, head);
      if (ask(repo, ["read-tree", "-m", "-i", before, next], { env: own }).code !== 0) {
        const differ = (a) => new Set(parts(git(repo, ["diff-index", "--cached", "-z", "--name-only", "--no-renames", a], { env: own })));
        const staged = differ(before), other = differ(next);
        return blocked("staged", parts(git(repo, ["diff-tree", "-r", "-z", "--no-renames", "--name-only", before, next])).filter((n) => staged.has(n) && other.has(n)).map(shown).slice(0, LIST_MAX));
      }
    }
    const patch = changed.length ? git(repo, ["diff-tree", "-r", "-p", "--binary", "--full-index", "--no-renames", "--no-ext-diff", "--no-textconv", "--ignore-submodules=all", here, work.tree]) : null;
    const apply = (...more) => ask(repo, ["apply", "--whitespace=nowarn", ...more], { input: patch });
    if (patch) { const r = apply("--check"); if (r.code !== 0) return { ...blocked("changed", paths.slice(0, LIST_MAX)), text: r.err.slice(-600) }; }

    const copies = changed.map(([, name], i) => {
      const file = at(repo, name), copy = path.join(folder, String(i)), s = lstat(file);
      if (!s || s.isDirectory()) return null;
      if (s.isSymbolicLink()) fs.symlinkSync(fs.readlinkSync(file, { encoding: "buffer" }), copy);
      else { fs.copyFileSync(file, copy, fs.constants.COPYFILE_FICLONE); fs.chmodSync(copy, s.mode & 0o7777); fs.utimesSync(copy, s.atimeMs / 1000, s.mtimeMs / 1000); }
      return copy;
    });
    const undo = () => {
      for (const [, name] of changed) { const s = lstat(at(repo, name)); if (s && !s.isDirectory()) fs.unlinkSync(at(repo, name)); }
      for (const dir of [...made].sort((a, b) => b.length - a.length)) { try { fs.rmdirSync(at(repo, dir)); } catch { /* it was never made, or somebody put something in */ } }
      for (const [i, copy] of copies.entries()) {
        if (!copy) continue;
        const name = changed[i][1];
        for (const dir of above(name)) if (!lstat(at(repo, dir))) fs.mkdirSync(at(repo, dir));
        try { fs.renameSync(copy, at(repo, name)); } catch (e) { if (e.code !== "EXDEV") throw e; fs.cpSync(copy, at(repo, name).toString("utf8"), { verbatimSymlinks: true, preserveTimestamps: true }); }
      }
    };
    let moved = false;
    try {
      if (patch) { const r = apply(); if (r.code !== 0) stop(/No space left|quota exceeded/i.test(r.err) ? "DISK_FULL" : "GIT", `git apply (${r.code}): ${r.err.slice(-600)}`); }
      if (next) {
        ask(repo, ["update-index", "-q", "--refresh"], { env: own });
        const s = fs.statSync(own.GIT_INDEX_FILE);
        fs.writeFileSync(lock.file, fs.readFileSync(own.GIT_INDEX_FILE));
        fs.utimesSync(lock.file, Math.floor(s.atimeMs / 1000), Math.floor(s.mtimeMs / 1000));
        git(repo, ["update-ref", "-m", "cbase: work of a connected machine", "HEAD", next, head || "0".repeat(next.length)]);
        moved = true;
        fs.renameSync(lock.file, lock.index);
        lock.held = false;
      }
    } catch (e) {
      if (moved) ask(repo, head ? ["update-ref", "-m", "cbase: undone", "HEAD", head, next] : ["update-ref", "-d", "HEAD", next]);
      try { undo(); } catch (e2) { lock.keep = true; e.message += ` — not everything could be put back (${e2.message}); the files as they were lie in ${folder}`; }
      throw e;
    }
    ask(repo, ["update-ref", baseRef, open || there]);
    return { state: "done", paths: paths.slice(0, LIST_MAX), files: paths.length, commit: next, ...(links.length ? { links } : {}) };
  }

  /** Its branch then names `head`, and `open` is open in it, staged as it was. Only where the folder holds exactly `from`: whatever anybody did there since
   *  would be lost. The files change in one step of git, which looks at all of them before it writes the first.
   *  NO BRANCH LOSES A COMMIT: work that went on beside what stands here (another branch there, a rewritten one) gets a branch of its own, and so does work
   *  in a folder that has none checked out. */
  function advance({ repo, inner, head, open, from, branch, onto = null, dry = false }) {
    const blocked = (reason) => ({ state: "blocked", reason });
    if (unfinishedOf(repo) || git(repo, ["ls-files", "-u", "-z"]).length) return blocked("unfinished");
    if (fs.existsSync(path.resolve(repo, word(repo, ["rev-parse", "--git-path", "index.lock"])))) return blocked("locked");
    const needed = [...new Set([head, open].filter(Boolean))];
    if (present(repo, needed).length < needed.length) return blocked("missing");
    const now = maybe(repo, ["rev-parse", "-q", "--verify", "HEAD^{commit}"]);
    const mine = openOf(repo, now, inner);
    const done = (left = null, apart = false) => ({ state: "done", branch: maybe(repo, ["symbolic-ref", "-q", "--short", "HEAD"]), ...(left ? { left: left.replace(/^refs\/heads\//, "") } : {}), ...(apart ? { apart } : {}) });
    if (now === head && mine.commit === open) return done();
    if (now !== from.head || mine.commit !== from.open) return blocked("changed");
    const goal = treeOf(repo, open || head);
    // One that holds what is to stand there anyway is not in the way.
    const same = (name) => { const its = /^100(644|755) blob ([0-9a-f]+)\t/.exec(git(repo, ["ls-tree", "-z", goal, "--", shown(name)]).toString("latin1")); return Boolean(its) && maybe(repo, ["hash-object", "--", shown(name)]) === its[2]; };
    if (standing(repo, changedIn(repo, mine.tree, goal), same).inTheWay.size) return blocked("exists");
    if (dry) return done();
    const own = { GIT_INDEX_FILE: path.join(workDir(repo), `advance-${crypto.randomBytes(6).toString("hex")}`) };
    try {
      git(repo, ["read-tree", mine.tree], { env: own });
      ask(repo, ["update-index", "-q", "--refresh"], { env: own });
      if (ask(repo, ["read-tree", "-m", "-u", mine.tree, goal], { env: own }).code !== 0) return blocked("exists");
    } finally { fs.rmSync(own.GIT_INDEX_FILE, { force: true }); fs.rmSync(`${own.GIT_INDEX_FILE}.lock`, { force: true }); }
    const why = "cbase: work of a connected machine";
    const on = maybe(repo, ["symbolic-ref", "-q", "HEAD"]);
    const further = !now || ask(repo, ["merge-base", "--is-ancestor", now, head]).code === 0;
    let left = null;
    const there = onto && onto !== on ? maybe(repo, ["rev-parse", "-q", "--verify", `${onto}^{commit}`]) : null;
    const change = Boolean(onto && onto !== on && further && (!there || ask(repo, ["merge-base", "--is-ancestor", there, head]).code === 0)
      && ask(repo, ["update-ref", "-m", why, onto, head, there || "0".repeat(head.length)]).code === 0);
    if (change) { left = on; git(repo, ["symbolic-ref", "-m", why, "HEAD", onto]); } else if (on && further) git(repo, ["update-ref", "-m", why, "HEAD", head, now || "0".repeat(head.length)]);
    else {
      const made = (oid) => {
        const names = refsOf(repo, "refs/heads").map(([n]) => n);
        let ref;
        for (let n = 2; !ref; n++) { const wish = `refs/heads/${branch}-${n}`; if (!names.some((x) => x === wish || x.startsWith(`${wish}/`) || wish.startsWith(`${x}/`))) ref = wish; }
        git(repo, ["update-ref", "-m", why, ref, oid, "0".repeat(oid.length)]);
        return ref;
      };
      const held = on || further || refsOf(repo, "--contains", now, "refs/heads", "refs/tags", "refs/remotes").length > 0;
      left = held ? further ? null : on : made(now);
      git(repo, ["symbolic-ref", "-m", why, "HEAD", made(head)]);
    }
    const staged = open ? maybe(repo, ["rev-parse", "-q", "--verify", `${open}^2^{commit}`]) : null;
    git(repo, ["read-tree", staged || head]);
    ask(repo, ["update-index", "-q", "--refresh"]);
    if (fs.existsSync(path.join(commonDir(repo), "lfs", "objects"))) ask(repo, ["lfs", "checkout"]);
    return done(left, !further); // `apart`: commits of this folder are not in what it goes on with; they stand on `left`
  }

  function lacks({ names }) {
    const ends = path.sep === "\\" ? (process.env.PATHEXT || ".EXE").split(";") : [""], dirs = (process.env.PATH || "").split(path.delimiter).filter(Boolean);
    return { names: names.filter((n) => !/^[\w.+-]+$/.test(n) || !dirs.some((d) => ends.some((e) => fs.existsSync(path.join(d, n + e))))) };
  }
  /** What no commit and no open change of this folder holds: ignored files and those that are left out, each with a mark of what is in it, and its stashes. `names`: only the marks
   *  of these, null for one that is not there. No content leaves this program, only names and marks. → { branch, files: { path: mark }, more, stashes: [{ oid, text }] } */
  function beside({ repo, inner = [], names = null }) {
    const digest = (parts) => { const h = crypto.createHash("sha256"); for (const p of parts) h.update(p); return h.digest("hex").slice(0, 32); };
    const markOf = (rel) => {
      const p = path.join(repo, ...rel.split("/").filter(Boolean)), s = lstat(p);
      if (!s) return null;
      if (s.isSymbolicLink()) return `link ${digest([fs.readlinkSync(p)])}`;
      if (s.isFile()) { try { return s.size > EXTRA_MAX ? `size ${s.size}` : digest([fs.readFileSync(p)]); } catch { return `size ${s.size}`; } }
      if (!s.isDirectory()) return "special";
      if (MADE.has(path.basename(p))) return "made";
      const all = [];
      const walk = (dir, at) => { for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) { if (all.length > 5000) return; const x = path.join(dir, e.name); if (e.isDirectory()) { if (!MADE.has(e.name)) walk(x, `${at}${e.name}/`); } else all.push(`${at}${e.name}\0${lstat(x)?.size}\n`); } };
      try { walk(p, ""); } catch { /* what cannot be read says nothing */ }
      return `folder ${digest(all)}`;
    };
    if (names) return { files: Object.fromEntries(names.map((n) => [n, markOf(n)])) };
    const nested = inner.map((r) => `${r}/`);
    const found = [...parts(git(repo, ["ls-files", "-z", "--others", "--ignored", "--exclude-standard", "--directory"])).map(shown), ...untracked(repo, inner, {}).leftOut.map((x) => x.path)]
      .filter((n) => !nested.some((x) => n.startsWith(x)) && ![COPY_FILE, ".DS_Store"].includes(n.split("/").at(-1)));
    const stashes = (maybe(repo, ["stash", "list", "--format=%H%x00%gs"]) || "").split("\n").filter(Boolean).map((l) => { const [oid, text] = l.split("\0"); return { oid, text: text.slice(0, 200) }; });
    return { branch: maybe(repo, ["symbolic-ref", "-q", "--short", "HEAD"]), files: Object.fromEntries(found.slice(0, BESIDE_MAX).map((n) => [n, markOf(n)])), more: found.length > BESIDE_MAX, stashes: stashes.slice(0, BESIDE_MAX) };
  }
  const reached = ({ repo }) => ({ oids: [...new Set((maybe(repo, ["reflog", "show", "--format=%H", "HEAD"]) || "").split("\n").filter(Boolean))].slice(0, 20_000) });
  /** A copy takes up what its chat did elsewhere: its folder goes from `from` to `head` and `open` (`advance`), and of `refs` [[name, oid]] every branch and tag that is
   *  not what this side had when they parted (`former` { branch: oid }). A branch only goes forward: one that would lose a commit stays as it is, and the other state stands beside it under
   *  a name of its own. `keep`: the open changes of this folder are nowhere in what comes, so they get a branch of their own first. `hidden`: the refs under
   *  which the objects travelled. `dry`: only the answer, nothing changes. → { state: "done", branch, left?, kept: [branch], heads: { branch: oid } } or what `advance` says when it is blocked */
  function takeUp({ repo, refs = [], former = {}, keep = null, hidden = null, ...way }) {
    const names = () => new Map(refsOf(repo, "refs/heads", "refs/tags").map(([n, oid]) => [n, oid]));
    const free = (all, wish) => { for (let n = 1; ; n++) { const ref = n === 1 ? wish : `${wish}-${n}`; if (![...all.keys()].some((x) => x === ref || x.startsWith(`${ref}/`) || ref.startsWith(`${x}/`))) return ref; } };
    const why = "cbase: work done on the server";
    const make = (ref, oid) => git(repo, ["update-ref", "-m", why, ref, oid, "0".repeat(oid.length)]);
    const kept = [];
    if (way.dry) return advance({ repo, ...way });
    if (keep && way.from.open && present(repo, [way.from.open]).length) {
      const all = names();
      const has = [...all].find(([n, oid]) => n.startsWith(`refs/heads/${keep}`) && oid === way.from.open); // asked a second time
      const ref = has ? has[0] : free(all, `refs/heads/${keep}`);
      if (!has) make(ref, way.from.open);
      kept.push(ref);
    }
    const done = advance({ repo, ...way });
    if (done.state !== "done") { for (const ref of kept) git(repo, ["update-ref", "-d", ref]); return done; }
    const out = new Set(git(repo, ["worktree", "list", "--porcelain"]).toString("utf8").split("\n").filter((l) => l.startsWith("branch ")).map((l) => l.slice(7)));
    const heads = {};
    for (const [name, oid] of refs) {
      const all = names(), plain = name.slice(11), branch = name.startsWith("refs/heads/");
      const now = all.get(name);
      if (now === oid || (branch && former[plain] === oid) || !present(repo, [oid]).length) continue;
      if (!branch) { if (!now && free(all, name) === name) make(name, oid); continue; } // a tag that is there already means what it means here
      let ref = name;
      if (now) {
        if (!out.has(name) && ask(repo, ["merge-base", "--is-ancestor", now, oid]).code === 0) git(repo, ["update-ref", "-m", why, name, oid, now]);
        else if (ask(repo, ["merge-base", "--is-ancestor", oid, now]).code === 0) continue;
        else ref = [...all].find(([n, x]) => x === oid && n.startsWith(`${name}-server`))?.[0] || null;
      }
      if (!ref || (!now && free(all, name) !== name)) { ref = free(all, `${name}-server`); make(ref, oid); } else if (!now) make(ref, oid);
      heads[ref.slice(11)] = oid;
    }
    if (hidden) forget({ repo, hidden });
    return { ...done, kept: kept.map((r) => r.slice(11)), heads };
  }

  // ── Files outside Git ──────────────────────────────────────────────────────────────────────────────────────────────────
  /** Every file no commit of `look` holds, without packages and builds → [{ path, size, secret }], paths from `root` with "/". */
  function outside(root, { all = false, worktrees = true } = {}) {
    const here = fs.realpathSync(root);
    const repos = findRepos(here);
    const found = [], large = [];
    const inner = new Set(repos.map((r) => r.rel));
    const add = (rel, reason = null) => {
      const s = lstat(path.join(here, ...rel.split("/")));
      const base = rel.slice(rel.lastIndexOf("/") + 1);
      if (!s?.isFile() || base === COPY_FILE || base === ".DS_Store") return;
      if (!all && s.size > EXTRA_MAX) { if (large.length < LIST_MAX) large.push({ path: rel, size: s.size }); return; }
      if (found.length > LIST_MAX) return;
      found.push({ path: rel, size: s.size, secret: secret(rel, path.join(here, rel)), ...(reason ? { reason } : {}) });
    };
    const walk = (rel) => {
      if (found.length > LIST_MAX || (rel && inner.has(rel))) return;
      let entries = [];
      try { entries = fs.readdirSync(path.join(here, rel), { withFileTypes: true }); } catch { return; }
      for (const e of entries) {
        const name = rel ? `${rel}/${e.name}` : e.name;
        if (e.isDirectory()) { if (!MADE.has(e.name) && e.name !== ".git") walk(name); } else add(name);
      }
    };
    if (!inner.has("")) walk("");
    for (const r of repos) {
      const its = maybe(r.dir, ["rev-parse", "--absolute-git-dir"]);
      if (its === null || (r.rel && !worktrees && linked(r.dir, its))) continue; // the folder of another chat: it stays here, and so does what lies in it
      const from = r.rel ? `${r.rel}/` : "";
      for (const name of parts(git(r.dir, ["ls-files", "-z", "--others", "--ignored", "--exclude-standard", "--directory"])).map(shown)) {
        if (!name.endsWith("/")) add(from + name); else if (!MADE.has(path.posix.basename(name))) walk(from + name.slice(0, -1));
      }
      const below = repos.filter((x) => x.rel !== r.rel && (from === "" || x.rel.startsWith(from))).map((x) => x.rel.slice(from.length));
      for (const x of untracked(r.dir, below).leftOut) add(from + x.path, x.reason);
    }
    const once = (list) => { const seen = new Set(); return list.filter((f) => !seen.has(f.path) && seen.add(f.path)).sort((a, b) => (a.path < b.path ? -1 : 1)); };
    return { files: once(found), large: once(large) };
  }
  /** `chosen`: paths a person chose earlier; they are in the list whatever their size. → { files, more, large: [{ path, size }] }, `large` not offered by itself */
  function extras({ root, chosen = [], worktrees = false }) {
    const { files, large } = outside(root, { worktrees });
    const here = fs.realpathSync(root);
    const list = files.slice(0, LIST_MAX);
    const has = new Set(list.map((f) => f.path));
    for (const rel of chosen) { const s = has.has(rel) ? null : lstat(path.join(here, ...rel.split("/"))); if (s?.isFile()) list.push({ path: rel, size: s.size, secret: secret(rel, path.join(here, rel)) }); }
    return { files: list, more: files.length > LIST_MAX, large: large.filter((f) => !chosen.includes(f.path)) };
  }

  const sumOf = (file) => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
  async function sendFiles({ root, files }) {
    const here = fs.realpathSync(root);
    let sent = 0;
    for (const rel of files) {
      const file = path.join(here, ...rel.split("/"));
      let fd = null;
      try {
        const real = fs.realpathSync(path.dirname(file));
        const away = path.relative(here, real);
        if (away.startsWith("..") || path.isAbsolute(away) || !lstat(file)?.isFile()) continue;
        fd = fs.openSync(file, "r");
      } catch { continue; }
      try {
        const { size, mode } = fs.fstatSync(fd);
        await answer({ path: rel, size, executable: (mode & 0o100) !== 0 });
        const buffer = Buffer.alloc(256 * 1024);
        for (let left = size; left > 0;) { const n = fs.readSync(fd, buffer, 0, Math.min(left, buffer.length), null); if (!n) stop("CHANGED", `it became shorter while it was read: ${rel}`); await write(Buffer.from(buffer.subarray(0, n))); left -= n; }
        sent++;
      } finally { fs.closeSync(fd); }
    }
    await answer({ end: sent });
  }
  /** Lays files down that are not there yet; one that is there stays as it is. `checksums`: each is named by its content (Git LFS). `instead`: the
   *  file of ours the new one takes the place of. `expect`, `max`: the names that were asked for and how much they may be together; the other side only
   *  says what it sends. */
  async function takeFiles({ root, checksums = false, free = 0, instead = null, expect = null, max = Infinity }) {
    fs.mkdirSync(root, { recursive: true });
    const here = fs.realpathSync(root);
    const taken = [], present = [];
    const open = expect && new Set(expect);
    let total = 0;
    for (;;) {
      const h = JSON.parse(await line());
      if (h.end !== undefined) {
        if (instead && taken.length && !taken.some((t) => t.path === instead)) fs.rmSync(path.join(here, path.basename(instead)), { force: true });
        return { taken, present, root: here };
      }
      if (open && !open.delete(h.path)) stop("UNASKED", `nobody asked for ${h.path}`);
      if (!Number.isSafeInteger(h.size) || h.size < 0 || (total += h.size) > max) stop("TOO_LARGE", `more than ${max} bytes`);
      room(here, h.size, free);
      const names = h.path.split("/");
      const file = path.join(folderBelow(here, names.slice(0, -1).join("/")), names.at(-1));
      if (!names.at(-1) || [".", "..", ".git"].includes(names.at(-1).toLowerCase()) || (path.sep === "\\" && /[\\:]/.test(names.at(-1)))) stop("PATH", `not a name below the folder: ${h.path}`);
      const temp = `${file}.${crypto.randomBytes(6).toString("hex")}.part`;
      const hash = crypto.createHash("sha256");
      const fd = fs.openSync(temp, "wx", h.executable ? 0o700 : 0o600);
      try { for await (const part of next(h.size)) { hash.update(part); writeAll(fd, part); } } catch (e) { fs.closeSync(fd); fs.rmSync(temp, { force: true }); throw e; }
      fs.closeSync(fd);
      const sum = hash.digest("hex");
      if (checksums && sum !== names.at(-1)) { fs.rmSync(temp, { force: true }); stop("CHECKSUM", `not what its name says: ${h.path}`); }
      if (lstat(file)) { fs.rmSync(temp, { force: true }); present.push(h.path); continue; }
      fs.renameSync(temp, file);
      taken.push({ path: h.path, sha256: sum });
    }
  }

  // ── Git LFS ────────────────────────────────────────────────────────────────────────────────────────────────────────────
  const lfsPath = (oid) => `${oid.slice(0, 2)}/${oid.slice(2, 4)}/${oid}`;
  /** The pointers among the blobs of `wants` that `haves` does not hold → [{ path, oid, size, have }]: `have`, its content is here. */
  const BATCH = 20_000;
  function pointersOf(repo, wants, there, shallow = []) {
    const known = present(repo, there);
    const named = new Map();
    const cut = cutAt(repo, shallow);
    for (const l of git(repo, ["rev-list", "--objects", "--stdin"], { input: `${wants.join("\n")}\n${known.map((o) => `^${o}\n`).join("")}`, env: cut }).toString("utf8").split("\n")) { const i = l.indexOf(" "); if (i > 0 && l.length > i + 1) named.set(l.slice(0, i), l.slice(i + 1)); }
    if (cut.GIT_SHALLOW_FILE) fs.rmSync(cut.GIT_SHALLOW_FILE, { force: true });
    const small = git(repo, ["cat-file", "--batch-check=%(objectname) %(objecttype) %(objectsize)"], { input: `${[...named.keys()].join("\n")}\n` }).toString("utf8").split("\n")
      .map((l) => l.split(" ")).filter(([, type, size]) => type === "blob" && Number(size) > 100 && Number(size) < 1024).map(([oid]) => oid);
    const store = path.join(commonDir(repo), "lfs", "objects");
    const found = [];
    // One git for many of them: a process per file would take minutes in a project of many small ones.
    for (let i = 0; i < small.length; i += BATCH) for (const [blob, text] of contentOf(repo, small.slice(i, i + BATCH))) {
      const m = /^version https:\/\/git-lfs\.github\.com\/spec\/v1\n(?:.*\n)*?oid sha256:([0-9a-f]{64})\nsize (\d+)\n?$/.exec(text);
      if (m) found.push({ path: named.get(blob), oid: m[1], size: Number(m[2]), have: Boolean(lstat(path.join(store, lfsPath(m[1])))?.isFile()) });
    }
    return found;
  }
  function* contentOf(repo, blobs) {
    const out = git(repo, ["cat-file", "--batch"], { input: `${blobs.join("\n")}\n` });
    for (let i = 0; i < out.length;) {
      const end = out.indexOf(10, i);
      const [oid, , size] = out.subarray(i, end).toString("latin1").split(" ");
      yield [oid, out.subarray(end + 1, end + 1 + Number(size)).toString("utf8")];
      i = end + 1 + Number(size) + 1;
    }
  }
  const pointers = ({ repo, wants, haves: there, shallow }) => ({ pointers: pointersOf(repo, wants, there, shallow), store: path.join(commonDir(repo), "lfs", "objects") });
  function lack({ repo, oids }) {
    const store = path.join(commonDir(repo), "lfs", "objects");
    return { oids: oids.filter((oid) => !lstat(path.join(store, lfsPath(oid)))), store };
  }
  /** The content for the pointers in the working folder, from here or with the access this place has; → those that stay pointers. */
  function fill({ repo, wants }) {
    const open = pointersOf(repo, wants, []).filter((p) => { try { return fs.readFileSync(path.join(repo, p.path), "utf8").startsWith("version https://git-lfs.github.com/spec/v1"); } catch { return false; } });
    if (!open.length) return { pointers: [] };
    if (ask(repo, ["lfs", "version"]).code === 0) {
      // What `git lfs install` does, by hand and only in this copy: that one writes its hooks to where git looks for them, which may be a folder of the person for
      // all their repositories.
      for (const [k, v] of [["clean", "git-lfs clean -- %f"], ["smudge", "git-lfs smudge -- %f"], ["process", "git-lfs filter-process"], ["required", "true"]]) git(repo, ["config", "--local", `filter.lfs.${k}`, v]);
      const hook = path.join(commonDir(repo), "hooks", "pre-push"); // it pushes the content with a branch
      fs.mkdirSync(path.dirname(hook), { recursive: true });
      if (!lstat(hook)) fs.writeFileSync(hook, "#!/bin/sh\ncommand -v git-lfs >/dev/null 2>&1 || { echo 'git-lfs is missing: the content of large files was not pushed' >&2; exit 2; }\ngit lfs pre-push \"$@\"\n", { mode: 0o755 });
      ask(repo, ["lfs", "checkout"]);
      if (open.some((p) => !p.have)) ask(repo, ["lfs", "pull"], { env: { GIT_LFS_SKIP_SMUDGE: "0" } });
    }
    return { pointers: open.filter((p) => { try { return fs.statSync(path.join(repo, p.path)).size !== p.size; } catch { return false; } }).map((p) => p.path).slice(0, LIST_MAX) };
  }

  // ── Before a copy goes ─────────────────────────────────────────────────────────────────────────────────────────────────
  /** What a fetch of commits and open changes does not bring: files outside Git that are not the ones that were sent, a worktree nobody can read. One that lies
   *  elsewhere keeps its files. */
  function left({ root, known }) {
    const sent = new Map(known.map((f) => [f.path, f.sha256]));
    const here = fs.realpathSync(root);
    const files = outside(root, { all: true }).files.filter((f) => { try { return sent.get(f.path) !== sumOf(path.join(here, f.path)); } catch { return true; } });
    const found = files.slice(0, LIST_MAX).map((f) => ({ kind: "file", name: f.path, size: f.size }));
    for (const r of findRepos(here)) {
      if (maybe(r.dir, ["rev-parse", "--absolute-git-dir"]) === null) found.push({ kind: "repo", name: r.rel });
    }
    return { left: found, more: files.length > LIST_MAX };
  }

  function bundle({ repo, file, max, known = null, keep = [] }) {
    const head = maybe(repo, ["rev-parse", "-q", "--verify", "HEAD^{commit}"]);
    const open = openOf(repo, head, findRepos(repo).map((r) => r.rel).filter(Boolean));
    if (!head && !open.commit && !keep.length && !refsOf(repo).length) return { size: 0, key: "" };
    for (const oid of keep) git(repo, ["update-ref", `refs/cbase/keep/${oid}`, oid]); // what no ref names would not be in it
    const key = crypto.createHash("sha256").update(JSON.stringify([refsOf(repo).filter(([n]) => n !== "refs/cbase/open"), open.commit])).digest("hex");
    if (key === known) return { size: 0, key };
    if (open.commit) git(repo, ["update-ref", "refs/cbase/open", open.commit]); else ask(repo, ["update-ref", "-d", "refs/cbase/open"]);
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    git(repo, ["bundle", "create", "-q", file, "--all", ...(head ? ["HEAD"] : [])]);
    const { size } = fs.statSync(file);
    if (size > max) { fs.rmSync(file, { force: true }); stop("TOO_LARGE", `more than ${max} bytes`); }
    return { size, key };
  }

  /** A file of ours in a folder of ours gets another name, or goes (`to` null). */
  function rename({ folder, from, to }) {
    if (to) fs.renameSync(path.join(folder, path.basename(from)), path.join(folder, path.basename(to))); else fs.rmSync(path.join(folder, path.basename(from)), { force: true });
    return {};
  }

  // ── The job ────────────────────────────────────────────────────────────────────────────────────────────────────────────
  const JOBS = { look, clashes, mirror, haves: own, pack, send, had, take, drop, clear, build, settle, note, forget, bring, advance, lacks, beside, reached, takeUp, extras, sendFiles, takeFiles, pointers, lack, fill, left, bundle, rename, size: ({ root }) => ({ size: sizeOf(root) }) };
  return line().then((text) => {
    const { do: name, ...given } = JSON.parse(text);
    const PATHS = ["root", "repo", "dir", "folder", "file", "mirror"]; // names below the working folder, or whole paths
    const whole = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, PATHS.includes(k) && typeof v === "string" ? path.resolve(v) : k === "repos" ? v.map(whole) : v]));
    const job = whole(given);
    if (!Object.hasOwn(JOBS, name)) stop("JOB", `no such job: ${name}`);
    return JOBS[name](job);
  }).then((result) => (result === undefined ? undefined : answer(result))).then(() => { process.stdin.destroy(); }, (e) => {
    const code = e.code === "ENOSPC" || e.code === "EDQUOT" ? "DISK_FULL" : e instanceof Stop ? e.code : "FAILED";
    process.stderr.write(JSON.stringify({ code, text: String(e?.message || e).slice(0, 2000) }), () => { process.exitCode = 3; process.stdin.destroy(); });
  });
}

export const PROGRAM = `"use strict";(${codeProgram})(require, process);`;
