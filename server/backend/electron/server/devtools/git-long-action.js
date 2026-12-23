// A git action that takes longer than a request may live. A commit runs its hooks, a checkout moves a big working tree, a push sends LFS
// objects: that takes minutes, and somewhere on the way the REQUEST is given up — by the tunnel after about 100 s (524), by the iOS app
// after 45 s of silence. The client then showed "failed" while git went on and finished.
//
// So every writing git path of the code view (code-route.js) answers after ANSWER_AFTER_MS at the latest: 409
// `{ code: "GIT_RUNNING", id, action, error }` — still working, not failed (409 and not 2xx: a client that knows nothing of this shows
// `error`, which says so). The action itself runs on untouched, and its answer is fetched with
//   GET …/git/action?id=<id>   → exactly the answer the action would have given (status and body), or once more GIT_RUNNING after
//                                ANSWER_AFTER_MS; 410 `GIT_ACTION_UNKNOWN` for an id this process does not know (it was restarted).
// The web client does that inside `api()` (web/src/lib/api/core.ts), for every caller at once.
//
// While it runs it counts as work on its project (runtime/git-work.js): no container is swapped or stopped under it.
//
// Answers are kept in memory, the newest KEPT ones; an id is only valid under the folder it was given out for.
// Guard: server/backend/test/git-long-action.test.js.
import crypto from "node:crypto";
import { gitWorkBegins } from "../runtime/git-work.js";
import { send } from "../runtime/http.js";
import { T } from "../i18n.js";

export const ANSWER_AFTER_MS = 25_000;
const KEPT = 20;

let answerAfter = ANSWER_AFTER_MS;
/** Test seam: the time until GIT_RUNNING (`null` = ANSWER_AFTER_MS). */
export function setAnswerAfter(ms) { answerAfter = ms ?? ANSWER_AFTER_MS; }

const actions = new Map(); // id → { root, action, answer: { status, body } | null, waiters: Set<fn> }

const stillRunning = (id, action) => ({
  code: "GIT_RUNNING", id, action,
  error: T`Git is still working on "${action}" — this can take a while (hooks, large files). It continues on the server; the Git view shows the result afterwards.`,
});

function remember(id, entry) {
  actions.set(id, entry);
  const finished = [...actions].filter(([, e]) => e.answer);
  for (const [old] of finished.slice(0, Math.max(0, finished.length - KEPT))) actions.delete(old);
}

/** Run a writing git path: `run(answer, work)` with `answer(res, status, body)` in the place of `send`; `work.at(places)` says where it
 *  works (git-work.js). → what `run` returns. */
export async function runGitAction({ root, sub, res }, run) {
  const action = sub.replace(/^\/git\//, "");
  const work = gitWorkBegins(action);
  let entry = null; // set as soon as the request has been answered with GIT_RUNNING
  const tick = setTimeout(() => {
    const id = crypto.randomUUID();
    entry = { root, action, answer: null, waiters: new Set() };
    remember(id, entry);
    send(res, 409, stillRunning(id, action));
  }, answerAfter);
  const answer = (_res, status, body) => {
    clearTimeout(tick);
    if (!entry) { send(res, status, body); return; }
    entry.answer = { status, body };
    for (const w of [...entry.waiters]) w();
  };
  try { return await run(answer, work); } catch (e) {
    if (!entry) throw e;
    answer(res, 500, { error: String(e?.message || e) }); // the request is answered already — the error belongs to the id
    return true;
  } finally { clearTimeout(tick); work.end(); }
}

/** `GET …/git/action?id=` (see the header). */
export async function gitActionAnswer({ root, id, res }) {
  const entry = actions.get(String(id || ""));
  if (!entry || entry.root !== root) {
    send(res, 410, { code: "GIT_ACTION_UNKNOWN", error: T("The server no longer knows this Git action (it was restarted in between). Check the Git view: it shows what is there now.") });
    return;
  }
  if (!entry.answer) {
    await new Promise((resolve) => {
      const end = () => { clearTimeout(tick); entry.waiters.delete(end); res.off("close", end); resolve(); };
      const tick = setTimeout(end, answerAfter);
      entry.waiters.add(end);
      res.on("close", end);
    });
  }
  if (res.destroyed) return;
  if (entry.answer) send(res, entry.answer.status, entry.answer.body);
  else send(res, 409, stillRunning(id, entry.action));
}
