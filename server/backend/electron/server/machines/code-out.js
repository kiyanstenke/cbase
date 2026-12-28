// The code of a project goes to a connected machine: every repository of it with its branches, tags, known remote branches and open changes, as a
// working folder of its own there. Nothing on this side changes but for two hidden refs per repository (`refs/cbase/machine/<copyId>/sent`: what went;
// `…/base`: the last state both sides had, for the way back) — no branch, no index, no file of the working folder.
//
//   codeOut({ copy, machine, copies, source, name, about, extraFiles, told, signal }) → { root, size, repos, files, notes }
//     source      { inst, root, own? }: where the chat works now — the project folder in its container (or in this one), or (`own`) a worktree of its own
//     copies      the folder of all copies there (roots.copies of the machine)
//     name        { project, chat }: of the folder there, [a-z0-9-]
//     extraFiles  the files outside Git the person chose (machine_projects.extra_files); null: nobody was asked yet, then only `.env*`
//     told(step)  { step:"look"|"send"|"build"|"files", repo?, done?, total? }
//   filesOutside(source, chosen) → { files:[{ path, size, secret, chosen }], more, large:[{ path, size }] }   what the person can choose from; `large`: ignored
//                files above 1 MiB, which are only named
//
// WHAT GOES  Per repository only what the machine does not have: it keeps a mirror of each (`<copies>/.mirror/<key>`), so the second copy of a project costs
//   what is new. A transfer that broke goes on where it stopped, also after a restart of either side (code-way.js).
// WHAT DOES NOT  Ignored files (but for the chosen ones), packages, builds, hooks, stashes, access data in the address of a remote, headers and helpers of
//   the configuration, a file that looks like a secret, one above 100 MB. What a person may miss is in `notes`, never silent:
//   { kind:"left-out"|"extra"|"worktree"|"broken"|"pointer"|"unfinished"|"stash"|"more", repo, path?, reason?, count? }; "extra" with `reason` "large" was not
//   offered, with "gone" the person chose it and it is not there; "stash": `count` of them. The row holds 200 of them; "more" says that there are others (copies.js).
// NO  COPY_NO_REPO (nothing here is in Git, so nothing could come back) · COPY_PART (the project is a folder inside a larger repository) · COPY_CASE
//   (`paths`: two names that are one there; Git would show one of them as changed for ever, or merge two folders silently) · CODE_TOO_LARGE · DISK_FULL.
import crypto from "node:crypto";
import { T } from "../i18n.js";
import { absIn } from "../runtime/machine-paths.js";
import { operate } from "./channel.js";
import { CodeError, ask, carry, hex, stream, CODE_LIMITS } from "./code-way.js";

const ENV_FILE = /(^|\/)\.env(\.[^/]*)?$/;
const OF_CBASE = /^refs\/heads\/((machine|machine-open)\/|cbase-machine-)/;
/** Is this a branch cbase fetched from a machine? */
export const ofCbase = (ref) => OF_CBASE.test(ref);
export const hiddenRefs = (copyId) => `refs/cbase/machine/${copyId}`;
/** The place on a machine before a copy stands there: the seam gets what it needs to reach it, and the scope the machine checks. */
export const placeThere = (machine, { copyId, workspaceId, projectId }, root) => ({
  inst: { kind: "machine", machineId: machine.id, copyId, workspaceId, projectId, instance: "", identifier: "", root, paths: machine.paths, caseSensitive: true }, cwd: root,
});
export const repoAt = (place, root, rel) => ({ ...place, repo: rel ? absIn(place.inst, root, rel) : root });

export async function filesOutside(source, chosen = null, signal = null) {
  const { files, more, large } = await ask({ inst: source.inst, cwd: source.root, signal }, { do: "extras", root: source.root, chosen: chosen || [], worktrees: source.own === true });
  return { large, files: files.map((f) => ({ path: f.path, size: f.size, secret: f.secret, chosen: chosen === null ? ENV_FILE.test(f.path) : chosen.includes(f.path) })), more };
}

// One at a time per machine and project: two copies share their mirrors.
const lines = new Map();
function inLine(key, fn) {
  const run = (lines.get(key) || Promise.resolve()).then(fn, fn);
  const end = run.catch(() => {}).then(() => { if (lines.get(key) === end) lines.delete(key); });
  lines.set(key, end);
  return run;
}

export const mirrorKey = (projectId, rel) => crypto.createHash("sha256").update(`${projectId}\0${rel}`).digest("hex").slice(0, 20);

export function codeOut(o) { return inLine(`${o.machine.id} ${o.copy.projectId}`, () => bringOut(o)); }

async function bringOut({ copy, machine, copies, source, name, about, extraFiles, told = () => {}, signal = null }) {
  const here = { inst: source.inst, cwd: source.root, signal };
  const there = { ...placeThere(machine, { copyId: copy.id, workspaceId: copy.workspaceId, projectId: copy.projectId }, copies), signal };
  told({ step: "look" });
  const seen = await ask(here, { do: "look", root: source.root, worktrees: source.own === true });
  if (seen.above) throw new CodeError("COPY_PART", T`The project is only a part of the repository ${seen.above}. Choose a folder on the machine instead.`);
  const live = seen.repos.filter((r) => r.head || r.open.commit || r.rel === "");
  if (!live.length) throw new CodeError("COPY_NO_REPO", T("Nothing in this project is in a Git repository, so its work could not come back. Choose a folder on the machine instead."));
  const notes = seen.others.map((x) => ({ kind: x.reason, repo: x.rel }));
  for (const r of live) {
    notes.push(...r.leftOut.map((x) => ({ kind: "left-out", repo: r.rel, path: x.path, reason: x.reason })));
    if (r.unfinished) notes.push({ kind: "unfinished", repo: r.rel, reason: r.unfinished });
    if (r.stashes.length) notes.push({ kind: "stash", repo: r.rel, count: r.stashes.length });
  }
  const { caseSensitive } = await operate(machine.id, "place", { folder: copies });
  if (caseSensitive !== true) {
    for (const r of live) {
      const commits = [r.open.commit || r.head].filter(Boolean);
      const { paths } = commits.length ? await ask(here, { do: "clashes", repo: repoAt(here, source.root, r.rel).repo, commits }) : { paths: [] };
      if (paths.length) throw new CodeError("COPY_CASE", T`${machine.name} does not tell upper from lower case, so these names would be one there: ${paths.slice(0, 20).join(", ")}`, { paths });
    }
  }

  const repos = [];
  for (const r of live) {
    const at = repoAt(here, source.root, r.rel);
    // The branches cbase fetched from machines stay here, unless the chat works on one of them.
    const refs = r.refs.filter(([n]) => !OF_CBASE.test(n) || n === `refs/heads/${r.branch}`);
    const wants = [...new Set([r.head, r.open.commit, r.open.staged, ...refs.filter(([, , link]) => !link).map(([, oid]) => oid)].filter(Boolean))];
    let mirror = null;
    if (wants.length) {
      mirror = absIn(there.inst, copies, `.mirror/${mirrorKey(copy.projectId, r.rel)}`);
      const { haves } = await ask(there, { do: "mirror", dir: mirror, format: r.format, shallow: r.shallow });
      const has = new Set(haves);
      if (wants.some((oid) => !has.has(oid))) {
        const step = { step: "send", repo: r.rel, done: 0, total: 0 };
        try {
          await carry({ from: at, to: { ...there, repo: mirror }, name: `out-${copy.id}`, wants, haves, onSize: (n) => { step.total = n; told({ ...step }); }, onBytes: (n) => { step.done += n; told({ ...step }); } });
        } catch (e) {
          if (r.partial && e.code === "CODE_FAILED") throw new CodeError("COPY_PARTIAL", T`The repository ${r.rel || "."} was cloned without its whole content. Fetch the rest first: git fetch --refetch --no-filter`);
          throw e;
        }
      }
      for (const end of ["base", "sent"]) await ask(here, { do: "note", repo: at.repo, ref: `${hiddenRefs(copy.id)}/${end}`, oid: r.open.commit || r.head });
    }
    repos.push({ ...r, refs, mirror });
  }

  told({ step: "build" });
  const folder = absIn(there.inst, copies, `${name.project}/${name.chat}`);
  await ask(there, {
    do: "build", root: copies, folder, about: { ...about, copyId: copy.id },
    repos: repos.map(({ rel, mirror, format, shallow, refs, branch, head, settings, exclude, open }) => ({ rel, mirror, format, shallow, refs, branch, head, settings, exclude, open })),
  });
  const { root, caseSensitive: tells } = await operate(machine.id, "place", { copyId: copy.id });

  told({ step: "files" });
  for (const r of repos.filter((x) => x.head || x.open.commit)) {
    const to = repoAt(there, root, r.rel);
    if (r.lfs) await contentAlong({ from: repoAt(here, source.root, r.rel), to, wants: [`${r.open.commit || r.head}^{tree}`] });
    const { pointers } = await ask(to, { do: "fill", repo: to.repo, wants: [`${r.open.commit || r.head}^{tree}`] });
    notes.push(...pointers.map((path) => ({ kind: "pointer", repo: r.rel, path })));
  }
  const outside = await filesOutside(source, extraFiles, signal);
  const chosen = outside.files.filter((f) => f.chosen).map((f) => f.path);
  const { taken, present } = chosen.length ? await stream(here, { do: "sendFiles", root: source.root, files: chosen }, there, { do: "takeFiles", root, free: CODE_LIMITS.free }) : { taken: [], present: [] };
  const arrived = new Set([...taken.map((f) => f.path), ...present]);
  notes.push(...[...new Set([...chosen, ...(extraFiles || [])])].filter((f) => !arrived.has(f)).map((path) => ({ kind: "extra", repo: "", path, reason: "gone" })));
  notes.push(...outside.large.map((f) => ({ kind: "extra", repo: "", path: f.path, reason: "large" })));
  notes.push(...outside.files.filter((f) => !f.chosen).map((f) => ({ kind: "extra", repo: "", path: f.path })));
  const went = new Set(taken.map((f) => f.path));
  return {
    root, caseSensitive: tells, files: taken, notes: notes.filter((n) => n.kind !== "left-out" || !went.has(n.repo ? `${n.repo}/${n.path}` : n.path)),
    repos: repos.map((r) => ({
      rel: r.rel, projectRepo: r.settings.some(([k, v]) => k === "cbase.projectrepo" && v === "true"), base: r.head, branch: r.branch, fetched: null,
      sent: Object.fromEntries(r.refs.filter(([n, , link]) => !link && n.startsWith("refs/heads/")).map(([n, oid]) => [n.slice(11), oid])),
      tags: Object.fromEntries(r.refs.filter(([n]) => n.startsWith("refs/tags/")).map(([n, oid]) => [n.slice(10), oid])), sentOpen: r.open.commit, last: { heads: {}, open: null }, kept: [],
    })),
  };
}

/** The content of Git LFS behind the pointers of `wants` that one side has and the other lacks. */
export async function contentAlong({ from, to, wants, haves = [], shallow = [], free = CODE_LIMITS.free }) {
  const { pointers, store } = await ask(from, { do: "pointers", repo: from.repo, wants, haves, shallow });
  const sizes = new Map(pointers.filter((p) => p.have).map((p) => [hex(p.oid), Number.isSafeInteger(p.size) ? p.size : 0]));
  const mine = [...sizes.keys()];
  if (!mine.length) return;
  const lack = await ask(to, { do: "lack", repo: to.repo, oids: mine });
  if (!lack.oids.length) return;
  const files = lack.oids.map((oid) => `${oid.slice(0, 2)}/${oid.slice(2, 4)}/${oid}`);
  await stream(from, { do: "sendFiles", root: store, files }, to, { do: "takeFiles", root: lack.store, checksums: true, free, expect: files, max: lack.oids.reduce((sum, oid) => sum + sizes.get(oid), 0) });
}
