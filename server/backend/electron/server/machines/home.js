// The way back into a folder: a chat that leaves its copy goes on in a working folder of its own on this server (a git worktree beside the project folder),
// at the commit it stood at there and with its open changes open again. The project folder stays as it is — a person or another chat works in it — and
// what the chat did gets there when somebody brings it in (code-back.js bringIn, or the agent itself with Git).
//
//   comeHome({ chat, copy, project, inst, given, always })   → { dir, branch, left, former } or null: nothing was done there, so it goes on where it was before.
//       inst   the instance on this server it goes back to; the repositories the copy was made from lie in it
//       branch the one its work stands on now, in words (runs/own-worktree.js branchNow)
//       former [{ repo, branch }] branches of this folder the work did not go on from: they stay, and what was committed on them here is not in it
//       left   the repositories whose folder could not follow, with the reason: their work stands on its branches (copies.js branchesOf)
//       given  { still }: `chat` is one that is to be (the fields of its row) and the work that of the chat that starts it: it gets a folder also where nothing was
//              done, for the project folder may have gone on since. One that does not come whole is an error and leaves nothing behind, and so is one nobody
//              wants any more when it stands (`still()` throws). Its row says `half` until there is the chat (whoever creates that sets it again without):
//              what a crash leaves is cleared at the next start (workflows/half-tree.js)
//       always { together: [<chat>] }: it gets a folder also where nothing was done, and where nothing was ever fetched: the machine went away and these chats go on here (away.js).
//              Its folder is used again only if nobody else works in it and it can take the whole state; otherwise it stays as it is (`earlier`) and a new one is made
//   → with `always` also took { <repo>: { head, open } }: the state each repository of the folder has now; one that is missing in it stands in `left`
//   stillGiven(info) → does this folder hold exactly what was given to its chat (`info.given`)? Then nothing in it is work of that chat
//
// ITS FOLDER is that of a child chat with a worktree (workflows/worktree.js, kind "machine"; `store.chatWorktree`), marked `fromMachine`. A chat that has one
// already, from an earlier way or since its start, goes on in it: but only if nobody changed it since its state went to the machine (`stood`, or what was
// sent). Otherwise nothing is written over, and the work stands on its branch. A folder in which another chat works too, its own or not, is left to that one: it gets a new one.
// ASKED TWICE it puts the newer state into the same folder: the chat may have begun one more turn there before it could leave.
import path from "node:path";
import { branchNow, earlierOf, ownTree } from "../runs/own-worktree.js";
import { locationForProject, worktreeRoot } from "../runs/runtime-location.js";
import * as store from "../store.js";
import { dropTree, halfTree } from "../workflows/half-tree.js";
import { createGraphWorktree, instanceOfThe } from "../workflows/worktree.js";
import { CodeError, ask, wasAway } from "./code-way.js";

/** The state of a repository of a copy that was fetched last, or what was sent if nothing ever was. */
export const lastKnown = (e) => (e.head === undefined ? { head: e.base, open: e.sentOpen || null } : { head: e.head, open: e.open || null });

const relOf = (info, r) => r.relPath ?? path.relative(info.dir, r.target).split(path.sep).join("/");
const innerOf = (rels, rel) => rels.filter((x) => x !== rel && (rel === "" || x.startsWith(`${rel}/`))).map((x) => (rel ? x.slice(rel.length + 1) : x));
const WHY = {
  changed: "its folder here was changed meanwhile", missing: "its state did not come whole", unfinished: "a merge or rebase is not finished here", locked: "another Git process works here", exists: "files outside Git are in the way",
};

export async function comeHome({ chat, copy, project, inst, given = null, always = null }) {
  // As it is there now; one nobody has fetched yet has no `head`.
  const work = copy.repos.filter((e) => !e.bundle && (always || e.head !== undefined)).map((e) => ({ ...e, ...lastKnown(e) }));
  if (!given && !always && !work.some((e) => e.head !== e.base || (e.open || null) !== e.sentOpen)) return null;
  const left = [], former = [];
  let info = ownTree(chat, inst?.instance || "main"); // the chat itself still works there
  // Never the folder of anybody who does not come along: it would change under them. One that is shared belongs to another chat of the same copy.
  const together = always ? always.together : [chat.id], had = Boolean(info);
  if (info && !store.chatsInWorktree(info.dir).every((c) => together.includes(c))) info = null;
  if (always) {
    if (info) {
      const home = await follow({ chat, copy, inst, work, info, fresh: false, left, former, given });
      if (home.dir && !home.left.some((x) => info.repos.some((r) => relOf(info, r) === x.repo))) return home;
      left.length = former.length = 0;
    }
    info = null;
  }
  if (info?.shared) info = null;
  const fresh = !info;
  if (fresh) {
    const bases = new Map();
    for (const e of work) {
      const repo = e.rel ? path.join(project.path, ...e.rel.split("/")) : project.path;
      const has = await ask({ inst, cwd: project.path }, { do: "haves", repo, known: [e.head].filter(Boolean) }).catch((x) => { if (x?.reason !== "GIT") throw x; return null; });
      if (e.head && has && !has.lacks.length) bases.set(e.rel, e.head);
    }
    if (!bases.size) return null;
    info = await createGraphWorktree({ startId: chat.id, project, root: worktreeRoot(locationForProject(project.id), inst?.instance), instance: inst, kind: "machine", bases, plan: given && halfTree(chat.id), numbered: Boolean(always) || had }).catch(async (e) => { if (given) await dropTree(chat.id); throw e; });
    info.fromMachine = store.getMachine(copy.machineId)?.name || copy.machineId;
    if (given) Object.assign(info, { half: true, given: {} });
    if (always || had) Object.assign(info, earlierOf(chat.id, together));
  }
  if (given) {
    try {
      const home = await follow({ chat, copy, inst, work, info, fresh, left, former, given });
      given.still();
      return home;
    } catch (e) {
      await dropTree(chat.id); // everything in it stands on the branches of the chat it is from
      throw e;
    }
  }
  return follow({ chat, copy, inst, work, info, fresh, left, former, given });
}

/** Its folder goes to the state its work has. */
async function follow({ chat, copy, inst, work, info, fresh, left, former, given }) {
  const stood = info.stood?.copyId === copy.id ? info.stood.repos : {};
  const rels = info.repos.map((r) => relOf(info, r));
  const begun = info.repos.map((r) => r.base);
  // What was done there is work of this folder: with its chat only a folder without any goes (chats/child-chats.js childWorktreeClosed).
  if (fresh && !given) for (const [i, r] of info.repos.entries()) r.base = work.find((x) => x.rel === rels[i])?.base || r.base;
  const now = {};
  for (const [i, r] of info.repos.entries()) {
    const rel = rels[i];
    const e = work.find((x) => x.rel === rel);
    if (!e || !e.head) continue;
    const to = { head: e.head, open: e.open || null };
    const from = fresh ? { head: begun[i], open: null } : stood[rel] || { head: e.base, open: e.sentOpen };
    const done = await ask({ inst, cwd: r.target }, { do: "advance", repo: r.target, inner: innerOf(rels, rel), ...to, from, branch: info.branch });
    if (done.state !== "done" && given) throw new CodeError("CODE_FAILED", `The code${rel ? ` of ${rel}` : ""} did not come whole: ${WHY[done.reason] || done.reason}.`);
    if (done.state !== "done") { left.push({ repo: rel, reason: WHY[done.reason] || done.reason }); continue; }
    now[rel] = to;
    if (given) info.given[rel] = to;
    r.now = done.branch;
    if (done.left) former.push({ repo: rel, branch: done.left });
  }
  // What no working folder here took: a repository without one (made there, or without a checkout here).
  for (const e of work) if (!rels.includes(e.rel) && (given || e.head !== e.base || (e.open || null) !== e.sentOpen)) left.push({ repo: e.rel, reason: "it has no folder of its own here" });
  if (fresh || Object.keys(now).length) store.setChatWorktree(chat.id, { ...info, stood: { copyId: copy.id, repos: { ...stood, ...now } } });
  else return { dir: null, branch: null, left, former };
  return { dir: info.dir, branch: branchNow(info), left, former, took: now };
}

/** Asked of the same program that filled the folder: the commit it makes of open changes is the same for the same ones. */
export async function stillGiven(info) {
  const rels = info.repos.map((r) => relOf(info, r));
  const { repos, others } = await ask({ inst: instanceOfThe(info), cwd: info.dir }, { do: "look", root: info.dir, worktrees: true });
  return !others.length && repos.length === rels.length && repos.every((r) => {
    const given = rels.includes(r.rel) ? info.given[r.rel] || { head: r.head, open: null } : null; // of one the copy did not have, it got the last commit here
    return given && !r.leftOut.length && !r.unfinished && r.head === given.head && r.open.commit === given.open;
  });
}

/** The same for the way out: no error of a folder here holds a chat on a machine. → what comeHome says, or { dir: null, branch: null, left, former } */
export async function comeHomeOrNot(o) {
  try { return await comeHome(o); } catch (e) {
    if (wasAway(e) || e?.name === "AbortError") throw e;
    console.warn(`[machine] ${o.chat.id}: no folder of its own here: ${e?.message || e}`);
    return { dir: null, branch: null, former: [], left: [{ repo: "", reason: String(e?.message || e).split("\n")[0].slice(0, 200) }] };
  }
}
