// The upper layer of a copy, and the ONE answer to "is everything in this copy secured?".
//
// Everything a copy wrote lies in its upper layers (one per part, returnPath.js layerList); the removal deletes them. A file
// of a layer is SECURED if
//   - the commit its repo was backed up as (branch tip or WIP commit in main, or the trial restore of a new repo's bundle)
//     holds the same content at the same path — read back out of that repo and compared (program `holds`), never concluded from
//     the exit code of the command that wrote it; or
//   - it lies in the tar of the open files (`open.tar` in the copy's backup folder), read back and compared (program `tarred`); or
//   - git ignores it. Then it is only named (and, on an automatic removal, put into `ignored.tar`).
// So whatever slips past a backup for whatever reason — a file the agent may not read (another owner), one staged with
// `add -f`, a content filter, a file in no repo at all — is found here and goes into the tar as root.
//
//   upperLists(k, helper)                 the entries of all layers (form: there)
//   layerFiles(k, { helperInst, listen, owners, proofs })  → { ignored, open } — `open` = not ignored and held by no commit
//   tarOpenFiles(k, { helper, open })     writes the tar → { file, size, count }
//   openNotInTar(k, { helper, open })     the entries of `open` the tar does not hold
//   worktreeRest(k, { helper, missed })   the same kind of entries for what the WIP of a worktree OUTSIDE the layers could not take
//
// An entry is `{ part, rel, inPart }` (`rel` relative to the PROJECT FOLDER); one of a worktree outside the layers carries
// `root` instead of `part` and lies in the tar under `worktrees/<id>/`. A leaf below fetch.js and clearAway.js.
// Guard: server/backend/test/stacks-secured.test.js.
import fs from "node:fs";
import path from "node:path";
import { T } from "../i18n.js";
import { searchProject } from "../projectbox/projectRepo.js";
import { createBackup, dismissBackupFile, placeBackupFile } from "./objects.js";
import { PERL_HELPERS } from "./prepare.js";
import { layerList, notHeld, notInTar, nulBytes, relValid, sizeIn, tarOfTheLayers } from "./returnPath.js";
import { CopyError } from "./state.js";

export const under = (rel, top) => top === "." || rel === top || rel.startsWith(`${top}/`);
export const relTo = (rel, top) => (top === "." ? rel : rel === top ? "." : rel.slice(top.length + 1));
export const full = (partRel, x) => (partRel === "." ? x : x === "." ? partRel : `${partRel}/${x}`);

export const TAR_CAP = 2 * 1024 ** 3;
const count = (raw, preset) => { const n = Number(raw); return Number.isInteger(n) && n > 0 ? n : preset; };
/** The cap of each of the two tars (knob CBASE_COPY_IGNORED_CAP). */
export const tarCap = () => count(process.env.CBASE_COPY_IGNORED_CAP, TAR_CAP);

/** “Backup pending”: the removal stops. `files` = what is not secured, for the dialog (the text names the first ones). */
export const pending = (msg, code = "COPY_BACKUP", files = []) => new CopyError(msg, { code, status: 500, ...(files.length ? { files } : {}) });
export const firstNames = (xs, n = 5) => `${xs.slice(0, n).join(", ")}${xs.length > n ? ` (+${xs.length - n})` : ""}`;

/** The reason why a named path is not in form — or null. */
export function pathError(rel) {
  if (typeof rel !== "string" || !relValid(rel)) return T("not a relative path in form (without `..`, `.`, empty components, line break)");
  if (rel.split("/").includes(".git")) return T("a path in `.git` is never retrieved");
  return null;
}

// Which dependency folders does git NOT ignore? stdin (NUL): the folders relative to the cwd (project folder); output one index
// per folder that a repo holds and does not ignore. In no repo (exit 128) they stay dependency folders: cbase's own rule.
export const DEPENDENT_SCRIPT = `${PERL_HELPERS}
my $i = 0;
open(STDERR, ">", "/dev/null");
for my $r (grep { length } split /\\0/, input()) {
  my ($dir, $name) = $r =~ m{\\A(.*)/([^/]+)\\z}s ? ($1, $2) : (".", $r);
  my $rc = system("git", "-C", $dir, "-c", "core.fsmonitor=false", "check-ignore", "-q", "--", "./$name") >> 8;
  print "$i\\n" if $rc == 1;
  $i++;
}
`;

/** The numbers a script printed, one per line, each below `n`. */
function numbersFrom(stdout, n, broken) {
  return String(stdout || "").split("\n").filter(Boolean).map((z) => {
    if (!/^\d+$/.test(z) || Number(z) >= n) throw broken(z);
    return Number(z);
  });
}

async function notIgnoredDependents(k, rels) {
  if (!rels.length) return new Set();
  const r = await k.run(k.projectPath, "perl", ["-e", DEPENDENT_SCRIPT], { stdin: nulBytes(rels), what: "check-ignore (dependency folders)" });
  if (r.code !== 0) throw pending(T`the dependency folders of the copy cannot be checked (exit ${r.code ?? r.signal}): ${String(r.stderr || "").trim().split("\n").pop()}`);
  return new Set(numbersFrom(r.stdout, rels.length, (z) => pending(T`check-ignore returned ${JSON.stringify(z.slice(0, 40))} instead of a number of the input`)).map((i) => rels[i]));
}

/**
 * Per part the upper layer (returnPath.js layerList), every entry `{ part, rel, inPart }` — `rel` relative to the PROJECT
 * FOLDER, `inPart` relative to the part —, without the `.git` of a repo of the snapshot and without the mount points of other
 * parts. Entries with a path component `.git` (the `.git` of a new or embedded repo) are not in `files` but in `gitFiles`,
 * and yield `gitInside` (the folders into whose `.git` the copy wrote, "." the project folder). `parts`: `{ part, rel, path }`
 * per listed part. `dependent`: dependency folders git ignores, named as a whole — one it does NOT ignore is entered like any
 * folder. `depIncomplete`: the dependency folders in which the search for `.git` stopped at the cap.
 */
export async function upperLists(k, helper) {
  const out = { parts: [], files: [], gitFiles: [], dependent: [], deleted: [], opaque: [], special: [], unreadable: [], depIncomplete: [], gitInside: new Set() };
  const parts = [{ part: "p", rel: "." }, ...k.snapshot.repos.filter((r) => r.part !== "p")];
  for (const t of parts) {
    const filePath = k.location.root.layer(t.part);
    if (!fs.existsSync(filePath)) continue;
    const inner = k.snapshot.repos.filter((r) => r.part !== t.part && r.rel !== t.rel && under(r.rel, t.rel)).map((r) => relTo(r.rel, t.rel));
    // The `.git` of a repo of the snapshot is fetched as refs. Without one there (an empty project folder) it is the copy's own.
    const without = [...(k.snapshot.repos.some((r) => r.rel === t.rel) ? [".git"] : []), ...inner];
    let l = await layerList(helper, filePath, { without });
    const enter = await notIgnoredDependents(k, l.dependent.map((x) => full(t.rel, x)));
    if (enter.size) l = await layerList(helper, filePath, { without, enter: l.dependent.filter((x) => enter.has(full(t.rel, x))) });
    out.parts.push({ part: t.part, rel: t.rel, path: filePath });
    for (const kind of ["dependent", "deleted", "opaque", "special", "unreadable", "depIncomplete"]) out[kind].push(...l[kind].map((x) => ({ part: t.part, rel: full(t.rel, x || "."), inPart: x })));
    // A repo in a dependency folder (record `i` of the list) — like a `.git` the copy wrote into.
    for (const x of l.gitInside || []) out.gitInside.add(full(t.rel, x));
    for (const x of l.files) {
      const stages = x.split("/");
      const g = stages.indexOf(".git");
      const e = { part: t.part, rel: full(t.rel, x), inPart: x };
      if (g >= 0) { out.gitInside.add(full(t.rel, stages.slice(0, g).join("/") || ".")); out.gitFiles.push(e); continue; }
      out.files.push(e);
    }
  }
  return out;
}

/** The files of the upper layer below `rel` (relative to the project folder) — relative to `rel`. */
export function topUnder(listen, rel) {
  return listen.files.filter((d) => d.rel !== rel && under(d.rel, rel)).map((d) => relTo(d.rel, rel));
}

/** The deepest entry of `owners` (Map rel → value, "." the project folder) a path lies in → `{ rel, kind }`, kind "without" for none. */
export function ownerFrom(owners) {
  const sorted = [...owners.entries()].sort((a, b) => (b[0] === "." ? 0 : b[0].length) - (a[0] === "." ? 0 : a[0].length));
  return (rel) => {
    for (const [o, kind] of sorted) if (under(rel, o)) return { rel: o, kind };
    return { rel: null, kind: "without" };
  };
}

// `check-ignore` INSIDE the copy — stdin (NUL): the repo relative to the cwd (project folder), then paths relative to it, as
// BYTES (returnPath.js nulBytes); output per ignored path its NUMBER in the input — never the path itself: a name that is not
// UTF-8 would come back as text with U+FFFD and match none of the asked ones — and `x` behind it if only the repo's
// info/exclude ignores it (cbase itself lists there what the agent cannot read). Exit 22: git failed (exit > 1 — 1 only means
// “none ignored”); exit 23: git named a path that was not asked.
export const IGNORED_SCRIPT = `${PERL_HELPERS}
my @paths = split /\\0/, input(), -1; pop @paths if @paths && $paths[-1] eq "";
my $target = shift @paths;
chdir $target or die "chdir $target: $!\\n";
my %seq; $seq{$paths[$_]} = $_ for 0 .. $#paths;
my ($fh, $tmp) = tempfile(UNLINK => 1); binmode $fh; print $fh join("", map { "$_\\0" } @paths); close($fh) or die "tmp: $!\\n";
open(STDIN, "<", $tmp) or die "$tmp: $!\\n";
open(my $p, "-|", "git", "-c", "core.fsmonitor=false", "check-ignore", "-v", "-z", "--stdin") or die "check-ignore: $!\\n";
binmode $p; my $o = do { local $/; <$p> }; close $p;
exit 22 if ($? >> 8) > 1;
my @f = split /\\0/, (defined $o ? $o : ""), -1;
while (@f >= 4) {
  my ($source, undef, $pattern, $x) = splice(@f, 0, 4);
  exit 23 unless exists $seq{$x};
  next if $pattern =~ /\\A!/;
  print $seq{$x} . ($source =~ m{info/exclude\\z} ? "x" : "") . "\\n";
}
`;

async function ignoredOf(k, owner, paths) {
  if (!paths.length) return new Map();
  const r = await k.run(k.projectPath, "perl", ["-e", IGNORED_SCRIPT], { stdin: nulBytes([owner, ...paths]), what: "check-ignore" });
  if (r.code === 23) throw pending(T`${owner}: check-ignore named a path that was not asked`);
  if (r.code !== 0) throw pending(T`${owner}: check-ignore in the copy failed (exit ${r.code ?? r.signal}): ${String(r.stderr || "").trim().split("\n").pop()}`);
  const out = new Map();
  for (const z of String(r.stdout || "").split("\n").filter(Boolean)) {
    const m = /^(\d+)(x?)$/.exec(z);
    if (!m || Number(m[1]) >= paths.length) throw pending(T`${owner}: check-ignore returned ${JSON.stringify(z.slice(0, 40))} instead of a number of the input`);
    out.set(paths[Number(m[1])], { byExclude: m[2] === "x" });
  }
  return out;
}

const fileOf = (listen) => {
  const paths = new Map(listen.parts.map((t) => [t.part, t.path]));
  return (d) => path.join(paths.get(d.part), d.inPart);
};

/**
 * The files of the layers that no commit holds, split by the header's rule. `owners`: Map rel → "repo" | "without"; `proofs`:
 * `{ [rel]: { at, commit, lfs } }` per owner "repo" — the repo the backup went into (a path in the helper), its commit, the LFS
 * stores beside it. `gitKept`: does a `.git` file of the layer belong to a repo that has its bundle (then only its LFS objects
 * are not in there)?
 */
export async function layerFiles(k, { helperInst, listen, owners, proofs, gitKept = () => true }) {
  const ownerOf = ownerFrom(owners);
  const inLayer = fileOf(listen);
  const perOwner = new Map();
  const open = [];
  for (const d of listen.files) {
    const o = ownerOf(d.rel);
    if (o.kind === "without") { open.push(d); continue; }
    if (!perOwner.has(o.rel)) perOwner.set(o.rel, []);
    perOwner.get(o.rel).push(d);
  }
  const ignored = [];
  let unreadable = null;
  for (const [owner, ds] of perOwner) {
    const inRepo = ds.map((d) => relTo(d.rel, owner));
    const proof = proofs[owner];
    const files = ds.map((d, i) => [inRepo[i], inLayer(d)]);
    const not = proof ? await notHeld({ helperInst, at: proof.at, commit: proof.commit || null, lfs: proof.lfs || [], files, bytes: await sizeIn(helperInst, proof.at, files.map((f) => f[1])) }) : ds.map((_, i) => i);
    const ign = await ignoredOf(k, owner, not.map((i) => inRepo[i]));
    for (const i of not) {
      const z = ign.get(inRepo[i]);
      if (z?.byExclude) {
        // Only info/exclude: a file cbase put there because the agent cannot read it is nobody's decision to ignore it.
        unreadable ??= (await searchProject(k.projectPath, { instance: k.inst() })).unreadable.map((x) => x.replace(/\/$/, ""));
        if (unreadable.some((x) => under(ds[i].rel, x))) { open.push(ds[i]); continue; }
      }
      (z ? ignored : open).push(ds[i]);
    }
  }
  for (const d of listen.gitFiles) {
    const stages = d.rel.split("/");
    const g = stages.indexOf(".git");
    if (!gitKept(stages.slice(0, g).join("/") || ".") || (stages[g + 1] === "lfs" && stages[g + 2] === "objects")) open.push(d);
  }
  const byRel = (a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0);
  return { ignored: ignored.sort(byRel), open: open.sort(byRel) };
}

const tarEntries = (k, entries) => entries.map((d) => (d.root ? [d.root, d.inRoot, d.rel] : [k.location.root.layer(d.part), d.inPart, d.rel]));

/** The open files as one tar in the backup folder — as root, so an owner or mode that locks the agent out does not matter. */
export async function tarOpenFiles(k, { helper, open }) {
  createBackup(k.location);
  const file = k.location.openTar;
  const part = `${file}.part`; // the tar of an earlier fetch stays until this one is whole
  try {
    const t = await tarOfTheLayers({ helper, entries: tarEntries(k, open), file: part, cap: tarCap() });
    placeBackupFile(k.location, part, file);
    return { file, size: t.size, count: open.length - t.missingCount };
  } catch (e) {
    try { dismissBackupFile(k.location, part); } catch { /* the error above counts */ }
    const names = open.map((d) => d.rel);
    throw pending(T`${names.length} open file(s) lie in no commit and could not be backed up (${firstNames(names)}): ${String(e?.message || e).split("\n")[0]}`, e?.code === "COPY_CAP" ? "COPY_CAP" : "COPY_UNSECURED", names);
  }
}

/** The entries of `open` the tar does not hold as they are now. */
export async function openNotInTar(k, { helper, open }) {
  if (!open.length) return [];
  if (!fs.existsSync(k.location.openTar)) return open;
  const not = await notInTar({ helper, entries: tarEntries(k, open), file: k.location.openTar, bytes: fs.statSync(k.location.openTar).size });
  return not.map((i) => open[i]);
}

/**
 * What the WIP commit of a worktree outside the layers could not take (`missed`: [{ worktree, id, paths }], a folder with "/")
 * as entries for the tar; folders are listed as root. A worktree at a place the helper does not see stays unsecured.
 */
export async function worktreeRest(k, { helper, missed }) {
  const out = [];
  for (const { worktree, id, paths } of missed) {
    const names = paths.map((p) => `${worktree}/${p}`);
    if (!under(worktree, k.runtimeRoot)) throw pending(T`${names.length} open file(s) of the worktree ${worktree} could not be backed up (${firstNames(names)})`, "COPY_UNSECURED", names);
    const entry = (rel) => out.push({ root: worktree, inRoot: rel, rel: `worktrees/${id}/${rel}` });
    for (const p of paths) {
      if (!p.endsWith("/")) { entry(p); continue; }
      const dir = p.slice(0, -1);
      const l = await layerList(helper, path.join(worktree, dir), {});
      if (l.unreadable.length) throw pending(T`${names.length} open file(s) of the worktree ${worktree} could not be backed up (${firstNames(names)})`, "COPY_UNSECURED", names);
      for (const x of l.files) entry(`${dir}/${x}`);
    }
  }
  return out;
}
