// The git actions of a human that are running RIGHT NOW — commit, checkout, push … of the code view (devtools/git-long-action.js) and the
// fetch of the Git overview (gitView/fetch.js). A leaf without imports, like upload-stamp.js.
//
// Such an action may take half an hour (hooks, LFS objects) and outlives its request. Whoever swaps, stops or rebuilds a container in the
// middle of it leaves an `index.lock`, half a checkout, or a push nobody knows the end of. So every "is it quiet?" counts it:
//   runs/routes.js       `projectWork` and `busy` of /api/runs/active (deploy gate, the gateway's idle reaper)
//   projectbox/idle.js   the idle state of a project and of an instance (recreate, relocate, erase, stop, clear a copy away, layout)
//
//   gitWorkBegins(action, places?) → { at(places), end() }   counted from here to `end` (in a `finally`). `places`: `[{ projectId,
//                            instance }]`, the instances it works on; empty = in no project, or not known yet
//   gitWork()                → [{ projectId, instance, action, since }], one entry per place; without a place ids are ""
//   gitWorkOf(projectId, instance)   the names of the actions on this instance, `null` = on any of the project
// In memory of this process: a git action does not outlive it.
// Guard: server/backend/test/git-long-action.test.js.

const open = new Set(); // { action, since, places }

export function gitWorkBegins(action, places = []) {
  const work = { action: String(action), since: Date.now(), places };
  open.add(work);
  return { at: (now) => { work.places = now; }, end: () => { open.delete(work); } };
}

export const gitWork = () => [...open].flatMap(({ action, since, places }) =>
  (places.length ? places : [{ projectId: "", instance: "" }]).map((p) => ({ projectId: p.projectId, instance: p.instance, action, since })));

export const gitWorkOf = (projectId, instance = null) => gitWork()
  .filter((w) => w.projectId === String(projectId) && (instance === null || w.instance === instance)).map((w) => w.action);
