// The code goes to a connected machine once more: into the copy a chat worked in before it went on here (away.js). Only what is new travels, straight into the
// repositories of that copy, and its folder goes from the state it has to the one of here.
//
//   codeAgain({ copy, machine, copies, source, branches, began, given, onWay, onKept, still, signal })   → { state: "done", repos, stood, stayed, sent } or { state: "unfit", reason, repo }
//     source   { inst, root, own }: the folder the chats worked in here, and no other (away.js `away.folder`)
//     branches { <repo>: name }: the branch that folder was given; what stands on it goes onto the branch of the copy
//     began    { <repo>: { head, open } }: the state that folder took up when the chats came here. One that is not in it was never brought here, and does not go back
//     given    { <repo>: [{ head, open }] }: what an earlier way back that broke may have put into the copy already
//     onWay    ({ <repo>: { head, open } }): called once, before the first folder there changes, so that `given` of the next way knows of it
//     still    () throws when anybody works in the copy or in the folder here; asked before every folder that changes
//     repos    the new value of machine_copies.repos · stood  { <repo>: { head, open } }: the state both sides have now, for home.js
//     onKept   ([{ repo, branch, open, seen }]): branches in the copy with a state of there that is not in what the chat goes on with; `open`: it was not committed; `seen`: the chat
//              had it here and went on without it
//     stayed   [{ repo, reason }]: work of here that could not go along; it stands on its branches here
//
// WHY THE OLD COPY and not a new one: it holds what no repository does — installed packages, builds, the files outside Git, the data of its services — and nothing of the
// person's or the agent's may be lost with it. A folder that cannot take the state (`unfit`: a merge or rebase nobody finished, a file in the way, a
// repository it does not have) stays exactly as it is, and whoever asked makes a new copy beside it.
// NOTHING LEAVES THE COPY THAT IS NOT PROVED TO BE IN WHAT COMES. Proved is a commit the new state descends from, and open changes the folder here began with (`began`, by the very
// commit it made of them) or got from here before (`given`). Everything else is put on a branch there first, and named (`kept`). What is only guessed counts as not
// proved: a branch too many costs a line, one too few costs work.
// NOTHING IS MIXED. A repository in which nothing was done here is left alone, whatever happened there, unless the copy has something from here that is not true here any more (`given`).
// WHAT DOES NOT TRAVEL is what never does (code-out.js): ignored files, secrets, large files, stashes. away.js names them (`besideOf`).
import { T } from "../i18n.js";
import { CodeError, ask, carry } from "./code-way.js";
import { contentAlong, ofCbase, placeThere, repoAt } from "./code-out.js";

const same = (a, b) => Boolean(a && b) && a.head === b.head && (a.open || null) === (b.open || null);
const innerOf = (rels, rel) => rels.filter((x) => x !== rel && (rel === "" || x.startsWith(`${rel}/`))).map((x) => (rel ? x.slice(rel.length + 1) : x));

export async function codeAgain({ copy, machine, copies, source, branches = {}, began, given = {}, onWay = () => {}, onKept = () => {}, still = () => {}, told = () => {}, signal = null }) {
  const here = { inst: source.inst, cwd: source.root, signal };
  const there = { ...placeThere(machine, { copyId: copy.id, workspaceId: copy.workspaceId, projectId: copy.projectId }, copies), signal };
  told({ step: "look" });
  const seen = await ask(here, { do: "look", root: source.root, worktrees: true });
  const rels = copy.repos.map((e) => e.rel);
  const stayed = [], ways = [];
  for (const r of seen.repos) {
    const now = { head: r.head, open: r.open.commit };
    const e = copy.repos.find((x) => x.rel === r.rel);
    if (e && !began[r.rel]) { stayed.push({ repo: r.rel, reason: "its state had not come here, so what was done in it here stays on the server" }); continue; }
    const { oids } = await ask(here, { do: "reached", repo: repoAt(here, source.root, r.rel).repo });
    const shared = [e?.base, began[r.rel]?.head]; // a branch that only names one of these holds no work of here
    const refs = movedHere(r, e, branches, new Set(oids.filter((x) => !shared.includes(x))));
    // Nothing was done here, unless a way back that broke has put something newer into the copy: that is taken back there as it was here.
    if (same(now, began[r.rel]) && !refs.length && (!given[r.rel]?.length || same(now, e))) continue;
    if (r.unfinished) throw new CodeError("CODE_UNFINISHED", T`A merge or rebase is not finished in the folder here (${r.rel || source.root}), so the chat stays. End it first.`);
    if (!e || e.head === undefined || (e.bundle && !e.base) || !r.head) return { state: "unfit", reason: "missing", repo: r.rel };
    ways.push({ r, e, now, refs });
  }
  // Every folder is asked before the first one changes.
  if (ways.length) {
    const { repos } = await ask(there, { do: "look", root: copy.root, skipOpen: true });
    for (const { r } of ways) {
      const its = repos.find((x) => x.rel === r.rel);
      if (!its) return { state: "unfit", reason: "missing", repo: r.rel };
      if (its.unfinished) return { state: "unfit", reason: "unfinished", repo: r.rel };
    }
  }
  const hidden = `refs/cbase/server/${copy.id}`;
  const stood = Object.fromEntries(seen.repos.map((r) => [r.rel, { head: r.head, open: r.open.commit }]));
  const after = new Map();
  const orders = [];
  for (const { r, e, now, refs } of ways) {
    const at = repoAt(here, source.root, r.rel), to = repoAt(there, copy.root, r.rel);
    const wants = [...new Set([r.head, r.open.commit, r.open.staged, ...refs.map(([, oid]) => oid)].filter(Boolean))];
    const mine = await ask(to, { do: "haves", repo: to.repo, known: wants });
    if (mine.lacks.length) {
      const step = { step: "send", repo: r.rel, done: 0, total: 0 };
      const way = { from: at, to, wants: mine.lacks, haves: mine.haves, shallow: mine.shallow };
      if (r.lfs) await contentAlong(way);
      const { refused } = await carry({ ...way, name: `again-${copy.id}`, checked: { hidden }, onSize: (n) => { step.total = n; told({ ...step }); }, onBytes: (n) => { step.done += n; told({ ...step }); } });
      const no = refused.find((x) => [r.head, r.open.commit].includes(x.oid));
      if (no) return { state: "unfit", reason: no.text, repo: r.rel };
      for (const x of refused) stayed.push({ repo: r.rel, reason: x.text });
    }
    const theirs = { head: e.head, open: e.open || null }, had = [began[r.rel], ...(given[r.rel] || []), now];
    const chat = copy.about.names?.chat || copy.id;
    const onto = r.branch && r.branch !== branches[r.rel] && r.branch !== e.branch ? `refs/heads/${r.branch}` : null;
    const order = {
      do: "takeUp", repo: to.repo, inner: innerOf(rels, r.rel), ...now, from: theirs, branch: `cbase/server-${chat}`, onto, refs, former: e.sent || {}, hidden,
      keep: theirs.open && !had.some((x) => (x.open || null) === theirs.open) ? `cbase/unfetched-${chat}` : null,
    };
    orders.push({ r, e, now, to, order, theirs, had });
    // The bytes are there and nothing has changed yet: a folder that cannot take its state is found before the first one does.
    const could = await ask(to, { ...order, dry: true });
    if (could.state !== "done") return { state: "unfit", reason: could.reason, repo: r.rel };
  }
  if (orders.length) onWay(Object.fromEntries(orders.map(({ r, now }) => [r.rel, now])));
  for (const { r, e, now, to, order, theirs, had } of orders) {
    still();
    const done = await ask(to, order);
    if (done.state !== "done") return { state: "unfit", reason: done.reason, repo: r.rel };
    onKept([...done.kept.map((branch) => ({ repo: r.rel, branch, open: true, seen: false })), ...(done.apart && done.left ? [{ repo: r.rel, branch: done.left, open: false, seen: had.some((x) => x.head === theirs.head) }] : [])]);
    const asked = new Set(order.refs.map(([n]) => n));
    for (const name of Object.keys(done.heads || {})) if (!asked.has(`refs/heads/${name}`)) stayed.push({ repo: r.rel, reason: `a branch of that name was moved in the copy too: the state from the server stands beside it as ${name}` });
    after.set(r.rel, { ...e, head: now.head, open: now.open, branch: done.branch });
  }
  return { state: "done", repos: copy.repos.map((e) => after.get(e.rel) || e), stood, stayed, sent: ways.length > 0 };
}

/** The branches and tags this folder has made or moved since the copy was made. The folder shares its repository with the project and with other chats: only what stands on a
 *  commit this folder itself has stood on (`mine`) is of this chat. The branch of the folder is what `takeUp` puts on the branch of the copy. */
function movedHere(r, e, branches, mine) {
  const sent = e?.sent || {}, tags = e?.tags || {};
  return r.refs.filter(([n, oid, link]) => {
    if (link || ofCbase(n) || !mine.has(oid)) return false;
    if (n.startsWith("refs/tags/")) return tags[n.slice(10)] !== oid;
    return n.startsWith("refs/heads/") && n !== `refs/heads/${branches[r.rel]}` && sent[n.slice(11)] !== oid && e?.last?.heads?.[n.slice(11)]?.oid !== oid; // what the copy has already is no news to it
  }).map(([n, oid]) => [n, oid]);
}
