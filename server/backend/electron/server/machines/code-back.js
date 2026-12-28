// The code of a copy on a connected machine comes back: as refs in the repositories it came from. A fetch never merges and never writes into a working
// folder; that is `bringIn`, which a person asks for.
//
//   codeBack({ copy, machine, copies, target, names, bundles, everything, told, signal }) → { repos, branches, open, news, notes }
//     target      { inst, root }: the project folder in its instance
//     names       { machine, chat }: of the branches, [a-z0-9-]
//     bundles     { inst, cwd, root } | null: the folder of the chat for a repository the agent made, which no repository here can take
//     seen        the look at the copy, if the caller had one just now (`lookThere`)
//     everything  before a copy goes: also the commits only a reflog there still knows
//     repos       the new value of machine_copies.repos; the caller writes it down
//     branches    [{ repo, branch, ref, oid, state:"new"|"moved"|"same", aside, commits }]; `aside`: somebody worked on here under that name, so what
//                 came stands beside it under a number
//     open        [{ repo, ref, oid, state, aside }] · news [{ repo, file, size }] · notes [{ kind:"new-repo"|"gone"|"missing"|"broken"|"unfinished"|"left-out"|"worktree"|"refused", repo, path?, reason? }]
//                 "refused": `path` (a branch, a tag, "stash", "open changes" or an id) could not come, `reason` says why; everything else came
//   bringIn({ copy, target, as, repo, title, machine }) → [{ repo, state:"done"|"nothing"|"conflict"|"blocked", paths, files?, commit?, reason?, text?, links? }]
//                 reason      "unfinished"|"exists"|"changed"|"staged"|"locked"|"missing"|"submodule"
//                 links       [{ path, commit }]: another commit of a repository inside this one is meant; as open changes that cannot be written
//
// WHERE IT STANDS   machine/<machine>/<chat>/<branch>         every branch that is not what was sent
//                   machine-open/<machine>/<chat>             the open changes (and what nobody tracks yet) as one commit
//                   machine-open/<machine>/<chat>-<folder>    the same of another working folder (git worktree) of the repository
//                   refs/cbase/machine/<copyId>/{stash,head,lost}/<id>, …/tag/<name>, …/former/<n>/<name>   stashes, a detached HEAD, reflogs, tags,
//                                                             former states
// WHAT IS HERE  is asked of the repository here at every fetch, never believed from the row: what it lacks comes again. With `everything` only what a ref leads
// to counts, for then the copy is the last place that has it.
// CHECKED  What comes from a machine goes into an empty repository first and from there through a fetch with fsck (`take` of the program): a tree with an
// entry `.git` never gets here. Every git runs where the repository lies, so none of its hooks runs beside its container.
import fs from "node:fs";
import { T } from "../i18n.js";
import { CodeError, ask, carry, hex, stream, CODE_LIMITS } from "./code-way.js";
import { contentAlong, hiddenRefs, mirrorKey, placeThere, repoAt } from "./code-out.js";
import { absIn } from "../runtime/machine-paths.js";

const heads = (r) => r.refs.filter(([n, , link]) => !link && n.startsWith("refs/heads/")).map(([n, oid]) => [n.slice(11), oid]);
const tagsOf = (r) => r.refs.filter(([n]) => n.startsWith("refs/tags/")).map(([n, oid]) => [n.slice(10), oid]);
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "repo";

/** What a machine names becomes input of git here and part of a path. */
function checked(s) {
  for (const oid of [s.head, s.open.commit, ...s.refs.map(([, id]) => id), ...s.stashes, ...s.lost, ...s.trees.flatMap((t) => [t.head, t.open])]) if (oid !== null) hex(oid);
  return s;
}

/** What stands in a copy now; it reads with an index of its own and takes no lock, so whoever works there does not notice. */
export const lookThere = (there, copy, everything = false) => ask(there, { do: "look", root: copy.root, everything, trees: true });

export async function codeBack({ copy, machine, copies, target, names, bundles = null, everything = false, told = () => {}, signal = null, seen: looked = null }) {
  const here = { inst: target.inst, cwd: target.root, signal };
  const there = { ...placeThere(machine, { copyId: copy.id, workspaceId: copy.workspaceId, projectId: copy.projectId }, copies), signal };
  told({ step: "look" });
  const seen = looked || await lookThere(there, copy, everything);
  const hidden = hiddenRefs(copy.id);
  const openRef = `refs/heads/machine-open/${names.machine}/${names.chat}`;
  const result = { repos: [], branches: [], open: [], news: [], notes: seen.others.filter((x) => x.reason === "broken").map((x) => ({ kind: "broken", repo: x.rel })) };
  const known = new Map(copy.repos.map((e) => [e.rel, { base: null, sent: {}, tags: {}, sentOpen: null, kept: [], refused: {}, ...e, last: { heads: {}, open: null, trees: {}, ...e.last } }]));

  for (const s of seen.repos.map(checked)) {
    const its = known.get(s.rel);
    const e = its && { ...its, branch: s.branch, head: s.head, open: s.open.commit };
    result.notes.push(...s.leftOut.map((x) => ({ kind: "left-out", repo: s.rel, path: x.path, reason: x.reason })));
    for (const t of s.trees) result.notes.push(...(t.broken ? [{ kind: "worktree", repo: s.rel, path: t.dir, reason: "broken" }] : t.leftOut.map((x) => ({ kind: "left-out", repo: s.rel, path: `${t.dir}/${x.path}`, reason: x.reason }))));
    if (s.unfinished) result.notes.push({ kind: "unfinished", repo: s.rel, reason: s.unfinished });
    const from = repoAt(there, copy.root, s.rel);
    const at = e ? repoAt(here, target.root, s.rel) : null;
    // The row says what was fetched; only the repository says what is still here. It may have been cloned anew since, or be that of another instance.
    const opensBefore = e ? [e.last.open, ...Object.values(e.last.trees)].filter(Boolean) : [];
    const noted = e ? [e.base, e.sentOpen, ...Object.values(e.sent), ...Object.values(e.tags), ...e.kept, ...[...Object.values(e.last.heads), ...opensBefore].map((x) => x.oid)].filter(Boolean) : [];
    const mine = at ? await ask(here, { do: "haves", repo: at.repo, known: [...new Set(noted)], named: [...Object.values(e.last.heads), ...opensBefore].map((x) => x.ref), sure: everything })
      .catch((error) => { if (error.reason !== "GIT") throw error; return null; }) : null;
    known.delete(s.rel);
    if (!mine) {
      result.notes.push({ kind: e ? "gone" : "new-repo", repo: s.rel });
      const news = await asBundle({ copy, copies, there, from, s, bundles, before: e?.bundle || null, everything });
      if (news?.there) result.news.push({ repo: s.rel, file: news.bundle.file, size: news.bundle.size });
      result.repos.push({ ...(e || { rel: s.rel }), ...(news ? { bundle: news.bundle } : {}) });
      continue;
    }
    const lacks = new Set(mine.lacks);
    const has = (oid) => Boolean(oid) && !lacks.has(oid);
    const all = heads(s);
    // What could not come does not travel again at every turn, only before the copy goes.
    const asks = (oid) => everything || !Object.hasOwn(e.refused, oid);
    let changed = all.filter(([n, oid]) => !(has(oid) && (e.sent[n] === oid || e.last.heads[n]?.oid === oid)));
    const back = all.filter(([n, oid]) => has(oid) && e.sent[n] === oid && e.last.heads[n] && e.last.heads[n].oid !== oid).map(([n]) => n);
    const isKept = (oid) => has(oid) && e.kept.includes(oid);
    let detached = [...new Set([s.branch ? null : s.head, ...s.trees.map((t) => (t.detached ? t.head : null))])].filter((oid) => oid && !(oid === e.base && has(oid)) && !all.some(([, x]) => x === oid) && !isKept(oid));
    let stashes = s.stashes.filter((oid) => !isKept(oid));
    let lost = s.lost.filter((oid) => !isKept(oid));
    let tags = tagsOf(s).filter(([n, oid]) => !(has(oid) && e.tags[n] === oid));
    // The open changes of the working folder, and of every other one of this repository: `oid` null where there are none any more.
    const trees = s.trees.filter((t) => t.id && !t.broken);
    let opens = [
      { id: "", ref: openRef, oid: s.open.commit === e.sentOpen && has(e.sentOpen) ? null : s.open.commit, mine: e.last.open },
      ...trees.map((t) => ({ id: t.id, ref: `${openRef}-${slug(t.id)}`, oid: t.open, mine: e.last.trees[t.id] || null })),
      ...Object.entries(e.last.trees).filter(([id]) => !s.trees.some((t) => t.id === id || t.broken)).map(([id, m]) => ({ id, ref: m.ref, oid: null, mine: m })),
    ].filter((o) => (o.oid ? !(has(o.oid) && o.mine?.oid === o.oid) : o.mine));
    const label = new Map([...tags.map(([n, oid]) => [oid, n]), ...stashes.map((oid) => [oid, "stash"]), ...[...detached, ...lost].map((oid) => [oid, oid.slice(0, 12)]), ...opens.map((o) => [o.oid, o.id || "open changes"]), ...changed.map(([n, oid]) => [oid, n])]);
    const wished = () => [...new Set([...changed.map(([, oid]) => oid), ...opens.map((o) => o.oid), ...detached, ...stashes, ...lost, ...tags.map(([, oid]) => oid)].filter(Boolean))];
    const without = (no) => {
      changed = changed.filter(([, oid]) => !no(oid)); tags = tags.filter(([, oid]) => !no(oid)); opens = opens.filter((o) => !o.oid || !no(o.oid));
      detached = detached.filter((oid) => !no(oid)); stashes = stashes.filter((oid) => !no(oid)); lost = lost.filter((oid) => !no(oid));
    };
    const refused = Object.fromEntries(wished().filter((oid) => !asks(oid)).map((oid) => [oid, e.refused[oid]]));
    without((oid) => Object.hasOwn(refused, oid));
    const wants = wished();
    if (wants.length) {
      const step = { step: "fetch", repo: s.rel, done: 0, total: 0 };
      const way = { from, to: at, wants, haves: mine.haves, shallow: mine.shallow, free: CODE_LIMITS.freeHere };
      // The content of large files first: a pointer nobody can follow is worth nothing.
      if (s.lfs) await contentAlong(way);
      const r = await carry({ ...way, name: `back-${copy.id}`, checked: { hidden }, onSize: (n) => { step.total = n; told({ ...step }); }, onBytes: (n) => { step.done += n; told({ ...step }); } });
      for (const x of r.refused) refused[x.oid] = x.text;
      without((oid) => Object.hasOwn(refused, oid));
    }
    result.notes.push(...Object.entries(refused).map(([oid, reason]) => ({ kind: "refused", repo: s.rel, path: label.get(oid), reason })));
    const settled = wants.length || back.length || opens.length ? await ask(here, {
      do: "settle", repo: at.repo, base: `refs/heads/machine/${names.machine}/${names.chat}`, hidden, heads: changed, back, tags, opens, stashes, detached, lost, last: e.last, since: e.base,
      sent: [e.sentOpen, e.base].filter(Boolean),
    }) : { branches: [], opens: [] };
    const short = (ref) => ref.replace(/^refs\/heads\//, "");
    const stands = new Set(mine.stands);
    // A branch somebody removed here is not named any more, and does not come again as long as it is the same there.
    const still = (x) => ({ ...x, gone: !stands.has(x.ref) });
    const lastHeads = Object.fromEntries(Object.entries(e.last.heads).filter(([n]) => !back.includes(n)).map(([n, x]) => [n, still(x)]));
    for (const x of settled.branches) lastHeads[x.branch] = { ref: x.ref, oid: x.oid, commits: x.commits, aside: x.aside };
    const lastOpens = Object.fromEntries([["", e.last.open], ...Object.entries(e.last.trees)].filter(([id, x]) => x && !opens.some((o) => o.id === id && !o.oid)).map(([id, x]) => [id, still(x)]));
    for (const x of settled.opens) lastOpens[x.id] = { ref: x.ref, oid: x.oid, aside: x.aside };
    const { "": open = null, ...ofTrees } = lastOpens;
    result.branches.push(...settled.branches.map((x) => ({ repo: s.rel, ...x, ref: short(x.ref) })));
    result.open.push(...settled.opens.map((x) => ({ repo: s.rel, ...x, ref: short(x.ref) })));
    result.repos.push({
      ...e, ...(wants.length ? { fetched: Date.now() } : {}), refused, tags: { ...e.tags, ...Object.fromEntries(tags) }, kept: [...new Set([...e.kept, ...stashes, ...lost, ...detached])], last: { heads: lastHeads, open, trees: ofTrees },
    });
  }
  // One that is no longer there: somebody removed it on the machine; what was fetched before stays.
  for (const e of known.values()) { result.repos.push(e); if (!e.bundle) result.notes.push({ kind: "missing", repo: e.rel }); }
  return result;
}

/** A repository no repository here can take goes as one file into the folder of its chat. → { bundle: { key, name, file, size }, there } or null: nothing is in it, or
 *  nobody is there to give it to. `there`: this fetch has seen that the file is there and holds the present state; `everything`: one that is gone is made again. */
async function asBundle({ copy, copies, there, from, s, bundles, before, everything }) {
  if (!bundles) return null;
  const folder = absIn(there.inst, copies, ".mirror/bundles");
  const file = `${copy.id}-${mirrorKey(copy.id, s.rel)}.bundle`;
  const stands = before !== null && fs.statSync(before.file, { throwIfNoEntry: false })?.size === before.size;
  const keep = [...new Set([...s.stashes, ...s.lost, ...s.trees.flatMap((t) => [t.head, t.open])].filter(Boolean))];
  const made = await ask(there, { do: "bundle", repo: from.repo, file: absIn(there.inst, folder, file), max: CODE_LIMITS.pack, known: stands || !everything ? before?.key || null : null, keep });
  if (!made.key) return null;
  hex(made.key);
  if (made.key === before?.key && (stands || !everything)) return { bundle: before, there: stands };
  if (!Number.isSafeInteger(made.size) || made.size > CODE_LIMITS.pack) throw new CodeError("CODE_TOO_LARGE", T("The repository made there is larger than cbase carries."));
  const name = `${slug(s.rel || "project")}-${made.key.slice(0, 8)}.bundle`;
  // Named by its content, so one that is there already is this one; the one before it goes when the new one is there.
  await ask(there, { do: "rename", folder, from: file, to: name });
  await stream(there, { do: "sendFiles", root: folder, files: [name] }, { inst: bundles.inst, cwd: bundles.cwd, signal: there.signal }, { do: "takeFiles", root: bundles.root, instead: before?.name || null, expect: [name], max: made.size, free: CODE_LIMITS.freeHere });
  await ask(there, { do: "rename", folder, from: name, to: null });
  return { bundle: { key: made.key, name, file: `${bundles.root}/${name}`, size: made.size }, there: true };
}

const REASONS = {
  unfinished: () => T("A merge or rebase is not finished here. End it first."),
  exists: () => T("These files are there already and are not in Git. They were not overwritten."),
  changed: () => T("These files were changed while this was working. Nothing was written."),
  staged: () => T("These files have staged changes here that a commit would overwrite. Commit or unstage them first."),
  locked: () => T("Another Git process is working in this repository, or its lock was left behind (.git/index.lock). Nothing was written."),
  missing: () => T("This work is not in the repository here any more. Fetch it again first."),
  submodule: () => T("Only the commit of a repository inside this one changed. That can be brought in as a commit, not as open changes."),
};
/** What the last fetch brought, into the working folder of `target`: as "commit" on its branch or as "open" changes. All of one repository or nothing.
 *  `history`: the copy was made from another working folder than this one (a chat with one of its own), so what this one has already is asked of its
 *  history, never taken from what was sent. */
export async function bringIn({ copy, target, as, repo = null, title, machine, history = false }) {
  const place = { inst: target.inst, cwd: target.root };
  const wanted = copy.repos.filter((e) => e.last && !e.bundle && (repo === null || e.rel === repo));
  if (!wanted.length) throw new CodeError("NOT_FOUND", T("There is no such repository in this copy."), { status: 404 });
  const out = [];
  const brought = `${hiddenRefs(copy.id)}/brought`;
  for (const e of wanted) {
    const at = repoAt(place, target.root, e.rel);
    const tip = e.head === undefined ? e.base : e.head; // as it is there now, also when that is less than what was fetched before
    const open = e.open || null;
    if (!history && tip === e.base && open === e.sentOpen) { out.push({ repo: e.rel, state: "nothing", paths: [] }); continue; }
    const inner = copy.repos.filter((x) => x.rel !== e.rel && (e.rel === "" || x.rel.startsWith(`${e.rel}/`))).map((x) => (e.rel ? x.rel.slice(e.rel.length + 1) : x.rel));
    const r = await ask(place, {
      do: "bring", repo: at.repo, inner, there: tip, open, sent: { open: e.sentOpen, base: e.base }, bases: history ? [brought] : [`${hiddenRefs(copy.id)}/base`, e.sentOpen, e.base].filter(Boolean), history, baseRef: history ? brought : `${hiddenRefs(copy.id)}/base`, as,
      message: `${title}\n\nOpen changes from ${machine}`, merge: `Merge the work of "${title}" from ${machine}`,
    });
    out.push({ repo: e.rel, ...r, ...(r.reason ? { text: REASONS[r.reason]() } : r.state === "conflict" ? { text: T("Both sides changed these files. Nothing was written; the work stands on its branch.") } : {}) });
  }
  return out;
}
