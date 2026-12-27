// Sign-ins out of a person's own browser, brought by the desktop app: one import = one key, one part per website. And their list, and taking one out again.
//
// A part is sealed to a key that lives in this process alone (vault/sealed.js, kind `import`), so neither the gateway nor what stands in front of it reads along. What of it may come in says incoming.js.
//
// A website is REPLACED, never mixed: what the place had of it goes, cookies and Local Storage, and the new ones come (stock.js replaceSite, one transaction: broken off, the state from before holds). A
// part of which nothing may come in changes nothing. For a project the website is its own from then on, also without a login of the vault.
//
// Two databases, so one is first. The row for the list comes before the values and goes after them: broken off in between, a person sees one too many and can remove it, never one too few.
import crypto from "node:crypto";
import { inOrder } from "../browser-profiles.js";
import * as store from "../store.js";
import { FORM, newReceiver } from "../vault/sealed.js";
import { catchUp } from "./catch-up.js";
import { IMPORT_MAX, checkSite, fault, readPart } from "./incoming.js";
import { FILL_MAX, overOf } from "./rules.js";
import { seedWorkspace } from "./seed.js";
import { clearAtRest, nowOwned, siteReplaced } from "./session.js";
import { choresFor, lineNow, reachProjects } from "./site-data.js";
import { cookiesOf, countOf, noteChanged, placeOf, replaceSite, stockReady } from "./stock.js";

export const KEY_MS = 15 * 60_000;
/** Keys at once; with one more the oldest is over. */
export const KEYS_MAX = 10;
/** The longest sealed part: the caps of the content and some room for where it is from. */
export const SEALED_MAX = FORM.prefix.length + Math.ceil(((IMPORT_MAX.bytes + 8 * 1024 + FORM.publicKeyBytes + FORM.nonceBytes + FORM.tagBytes) * 4) / 3);

const runs = new Map(); // importId → { scope, receiver, until, timer, parts: n → { site, answer (promise) } }
const there = ({ kind, id }) => Boolean(kind === "project" ? store.getProject(id) : store.getWorkspace(id));
/** Throws SCOPE (deleted meanwhile, or never there) and STOCK (the database of the sign-ins could not be opened). */
function checkPlace(scope) {
  if (!there(scope)) throw fault("SCOPE");
  if (!stockReady()) throw fault("STOCK");
}

const workspaceOf = ({ kind, id }) => (kind === "project" ? store.getProject(id)?.workspaceId : id);
// What an older version left in the workspace comes first: only then is known where the website has something, and all of that goes. If it cannot be read now, what is replaced here still wins over it later.
const seeded = (scope) => seedWorkspace(workspaceOf(scope)).catch((e) => console.error("[logins] an import, and what an older version left could not be read:", e?.code || "failed"));
/** How many of the kept cookies no browser of this place gets, because one does not hold so many (rules.js `share`); null: not known. */
export function overIn({ kind, id }) {
  if (!stockReady()) return null;
  const workspace = placeOf({ kind: "workspace", id: workspaceOf({ kind, id }) }), project = placeOf({ kind, id }), all = countOf(workspace) + (kind === "project" ? countOf(project) : 0);
  if (all <= FILL_MAX || kind === "workspace") return Math.max(0, all - FILL_MAX);
  return overOf({ workspace: cookiesOf(workspace), project: cookiesOf(project), owned: store.ownedLogins(id) });
}

export function openImport(scope, now = Date.now()) {
  checkPlace(scope);
  while (runs.size >= KEYS_MAX) forgetImport(runs.keys().next().value);
  const importId = crypto.randomUUID(), receiver = newReceiver(null, "import"), until = now + KEY_MS, timer = setTimeout(forgetImport, KEY_MS, importId);
  timer.unref();
  runs.set(importId, { scope, receiver, until, timer, parts: new Map() });
  return { importId, publicKey: receiver.publicKey, until };
}
let catching = Promise.resolve();
/** The key goes, and with it whatever was sealed to it. The person is through: what came in is made ready for the browsers that start from now on (catch-up.js), after the parts that are still under way. */
export function forgetImport(importId) {
  const run = runs.get(importId);
  if (!run) return;
  clearTimeout(run.timer);
  runs.delete(importId);
  const parts = [...run.parts.values()].map((p) => p.answer);
  if (parts.length) catching = Promise.allSettled([catching, ...parts]).then(() => catchUp(run.scope)).catch((e) => console.warn("[logins] after an import, its Local Storage could not be made ready:", e?.code || "failed"));
}

/** A project or a workspace was deleted: the keys for it go at once. */
export function forgetGoneImports() { for (const [importId, run] of [...runs]) if (!there(run.scope)) forgetImport(importId); }

/** One website. The same `n` once more has the same answer: the one who asks may not have heard the first. `own`: the hosts of this server. → promise */
export async function takePart(importId, { n, site, sealed }, own, now = Date.now()) {
  const run = runs.get(importId);
  if (!run || now >= run.until) { forgetImport(importId); throw fault("OVER"); } // no timer runs while a machine sleeps
  if (!Number.isInteger(n) || n < 0 || typeof site !== "string" || typeof sealed !== "string") throw fault("BODY");
  const before = run.parts.get(n);
  if (before) { if (before.site !== site) throw fault("BODY"); return before.answer; }
  if (sealed.length > SEALED_MAX || run.parts.size >= IMPORT_MAX.websites) throw fault("TOO_LARGE");
  const answer = bring(run, importId, { n, site, sealed }, own);
  run.parts.set(n, { site, answer });
  answer.catch(() => run.parts.delete(n)); // nothing came in: it can be sent anew
  return answer;
}

async function bring({ scope, receiver }, importId, { n, site, sealed }, own) {
  checkPlace(scope);
  checkSite(site, own);
  const opened = receiver.open(sealed, { importId, n, site });
  if (opened === null) throw fault("BODY");
  const { source, cookies, storage, refused } = readPart(opened, site, own);
  const answer = (set, live) => ({ site, cookies: { set, refused: refused.cookies + cookies.length - set }, storage: { kept: storage.length, refused: refused.storage }, ...live, over: overIn(scope) });
  if (!cookies.length && !storage.length) return answer(0, { live: 0, waits: 0 });
  await seeded(scope);
  const set = await inOrder(() => write(scope, site, { source, cookies, storage }));
  return answer(set, await siteReplaced(scope, site));
}

async function write(scope, site, { source, cookies, storage }) {
  checkPlace(scope);
  const now = Date.now(), all = store.loginImports(scope), before = all.find((i) => i.site === site);
  if (!before && all.length >= IMPORT_MAX.perPlace) throw fault("TOO_LARGE");
  const row = { site, ...source, cookies: cookies.length, storage: storage.length, at: now };
  store.putLoginImport(scope, row);
  if (scope.kind === "project") nowOwned(scope.id, [site]); // from this moment on nothing its browsers have goes to the workspace
  let set;
  try {
    // From here on the project's Local Storage is its own, for good, before anything of the website is in it: a browser that has it could otherwise give it back to the workspace, also once it is taken out again.
    // Broken off after this, the project has a line of its own and nothing else has changed.
    if (scope.kind === "project") { await lineNow({ workspaceId: workspaceOf(scope), projectId: scope.id }); checkPlace(scope); }
    set = replaceSite(placeOf(scope), site, cookies, choresFor(scope, site, storage), now);
    if (scope.kind === "workspace") reachProjects(scope.id, site, now, { storage: false }); // choresFor has done that
  } catch (e) {
    if (!there(scope)) throw e; // deleted meanwhile, and its rows with it
    if (before) store.putLoginImport(scope, before); else store.dropLoginImport(scope, site, now);
    throw e;
  }
  if (set !== cookies.length) store.putLoginImport(scope, { ...row, cookies: set }); // the place is full
  return set;
}

/** `[{ site, browser, profile, profileLabel, device, cookies, storage, at }]` of a place. */
export function importsOf(scope) {
  if (!there(scope)) throw fault("SCOPE");
  return store.loginImports(scope);
}
/** Takes an imported website out again, with everything the place has of it by now. One that was not imported (any more) stays as it is. → `{ live, waits }` of session.js siteReplaced */
export async function removeImport(scope, site) {
  const lines = await inOrder(() => {
    checkPlace(scope);
    if (!store.loginImports(scope).some((i) => i.site === site)) return null;
    const now = Date.now(), chores = choresFor(scope, site);
    replaceSite(placeOf(scope), site, [], chores, now);
    if (scope.kind === "workspace") reachProjects(scope.id, site, now, { storage: false });
    store.dropLoginImport(scope, site, now);
    if (scope.kind === "project") noteChanged(placeOf(scope), [site], now); // what a browser that is open still has of it
    return [...new Set(chores.map((c) => c.line))];
  });
  if (!lines) return { live: 0, waits: 0 };
  const open = await siteReplaced(scope, site);
  await clearAtRest(lines);
  return open;
}
