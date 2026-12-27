// Does a project keep what its browsers change to itself? One answer for cookies, Local Storage and what an older version left.
//
//   "apart"    it has a sign-in of its own: a login of the vault is allowed for it by name, or somebody imported a website for it. Then EVERYTHING its browsers change stays in the project: not for any website, and
//              at no time, does it go into the workspace's stock or into another project's. Nobody works out where a sign-in has led; that was tried, and a way out was found each time
//   "shares"   it has none: its browsers take from the workspace and give back to it
//   "unknown"  behind a gateway that has not said in THIS run of the server whose logins are allowed where. Then nothing goes to the workspace either, and what its browsers change waits (session.js)
//
// What was said last is written down (store.ownedLogins). That is enough to say "apart", and never enough to say "shares".
import * as store from "../store.js";

/** What the gateway may send (server/gateway/vault-contract.js LIMITS): one more means there are more than it says. Of a project it names all websites. */
export const OWNED_MAX = Object.freeze({ projects: 2_000 });

let said = null; // null: nothing yet in this run; otherwise { whole: every project is in it, projects: those that are }
let heard = () => {};
let wait = null; // the one there is until it speaks

/** `projects`: the ids in what the gateway said; null: nobody knows any more. */
export function gatewaySaid(projects) {
  said = projects && { whole: projects.length <= OWNED_MAX.projects, projects: new Set(projects) };
  if (said) heard(); else wait = null;
}
/** → promise: did it say anything within `ms`? It is waited for once: who comes later waits no longer than the first, and after that nobody does. */
export const saidWithin = (ms) => (said ? Promise.resolve(true) : wait ??= new Promise((resolve) => {
  const timer = setTimeout(resolve, ms, false);
  timer.unref?.();
  heard = () => { clearTimeout(timer); resolve(true); };
}));

export function standingOf(projectId) {
  if (store.ownedLogins(projectId).length) return "apart";
  if (process.env.CBASE_CONTAINER !== "1") return "shares"; // without a gateway only an import makes a difference
  if (!said) return "unknown";
  return said.whole || said.projects.has(projectId) ? "shares" : "apart"; // more projects have one than anybody could say here
}
