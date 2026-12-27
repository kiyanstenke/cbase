// The sign-ins of ONE browser, from its start to its end, and what the gateway says of whose a website is. browsers.js calls the steps, for every kind of browser:
//
//   prepare()    its process is not there yet: Local Storage out of the stocks (site-data.js), and once per workspace what an older version left in its profiles (seed.js)
//   start(cdp)   it runs, with an empty page, and nobody else is in it: the cookies of its place replace whatever was in the profile; read back, they are what everything later is
//                compared with. Then what is due in its Local Storage. Only after that its tabs open and an agent gets in
//   read()       every READ_MS, after a sign-in and before the end: what has changed since the last reading goes into the stock (rules.js). Not while a lock holds the browser
//   over()       its process is gone, in order or not: the cookies in the profile go, Local Storage goes back
//
// WHOSE. A browser of a project with a sign-in of its own (apart.js) is `apart`: everything it changes goes to the project, whatever website it is and however a sign-in ended. It stays that to its end, also when the project
// has none any more, and it is that from the moment the project gets one: what it had not given back by then is the project's too. Of a website that is the project's own from then on it still has the workspace's
// sign-in: "mixed", nobody's, until somebody signs in there anew. Every other browser gives to its workspace.
//
// UNKNOWN IS NOT EMPTY. Behind a gateway a project's browser gives nothing to the workspace before the gateway has spoken in THIS run of the server; until then what it has changed waits here, also after it has ended.
// And without a database (stock.js) nothing is put in and nothing is read.
//
// THE ONE THING THAT WAITS BESIDE THAT. In a project without a sign-in of its own somebody signs in by hand and saves the login for the project afterwards. From the first sign of it (`asked`, `typing`) nothing of that browser goes
// to the workspace, for HOLD_MS after the last one (`hand`). Saved for the project in that time, it is the project's; otherwise the workspace's. Only in memory: a server that ends in between loses it.
// A browser that ends meanwhile hands all of it to the next one on its profile (`former`, goOn): that one is signed in, and it alone, and decides in its place.
//
// SIGNED IN ANEW (`anew`). Where a sign-in is known to have worked, the website goes into the project's place whole, as this browser has it, and what older browsers have of it is worth nothing. In a workspace it ends the
// copies its projects have of that website (site-data.js reachProjects): the last sign-in counts, as far as it is known. What waited is written down in any order, so each place knows from when its newest one is (`newest`), and an older one
// is worth nothing there.
//
// REPLACED BY A PERSON (import.js): an import brings a website, or takes away what one brought. A browser nobody works in gets that at once, every other one as soon as nobody does (`due`), at the latest with
// its next start. Until then nothing it has of that website goes anywhere (`cuts`); from then on what it changes there counts like in a browser that was started after it (`renewed`). A project's browser that
// began before the project had a line of its own goes over to it then (site-data.js moveOver). One that is starting is through first, and has it when it is ready.
//
// SIGNED OUT, AND BY WHOM. Several browsers have the same sign-in, and one of them may have an old one. A cookie that is gone was signed out of only if what is kept is still the value this browser had.
// And a browser that had a cookie when another one signed out of it does not bring it back, however often its website renews it: only a new sign-in there does (`got`).
import { dropCookies, dropWholeProfile } from "../browser-profiles.js";
import * as store from "../store.js";
import { OUTCOMES_OPEN } from "../vault/wire.js";
import { siteDataDir } from "./forget.js";
import { gatewaySaid, standingOf } from "./apart.js";
import { doChores, putCookies, readCookies, swapCookies } from "./browser-steps.js";
import { differences, fillOf, homeOf, overOf, stateOf, websiteOfHost } from "./rules.js";
import { seedWorkspace, stillUnread } from "./seed.js";
import { clearInLine, giveBack, giveUpAtRest, isOwned, lineOf, moveOver, originIsUnder, outdated, reachProjects, storedOf, takeOver } from "./site-data.js";
import { choresAfter, cookieIsUnder, cookiesOf, copiesOf, cutsOf, dropCopy, dropProfile, forgetChange, goneOf, lastChange, noteChanged, placeOf, putWhole, saveCookies, seenOf, setProfile, settleChanged, stockReady, touchCopies, valueAt, changedAfter } from "./stock.js";

export const READ_MS = 2 * 60_000;
/** So long after the last sign of a sign-in by hand a person may still save it for the project. */
export const HOLD_MS = 15 * 60_000;
/** So long a person waits for the browsers that are open; one that has not got it by then gets it later. */
export const LIVE_MS = 10_000;
/** Of browsers that have ended: so many changes may wait. Beyond it the browser that ended first loses its own. */
export const WAITING_MAX = 5_000;

// ── What the gateway said ────────────────────────────────────────────────────────────────────────────────────────────────────
let unsaid = false; // that nothing was said is in the log
const running = new Set(), ended = new Set(); // BrowserLogins; `ended`: those whose browser is gone and some of whose changes still wait
const between = new Set(); // profiles that were made ready for a browser which does not run yet (or never came), and those whose browser has just ended
const holder = new Map(); // profile → the last one that began on it: what is in it goes with that one
const newest = new Map(); // place and website → when somebody signed in there, of the last sign-in or import that is written down. In memory, like everything that waits
const newestIn = (place, site) => newest.get(`${place} ${site}`) ?? 0;
/** At the start of the server. */
export function beginLogins() { gatewaySaid(null); unsaid = false; for (const all of [running, ended, between, holder, newest, unclear]) all.clear(); }

const unclear = new Map(); // project → the arguments of takeOut, a list: its own by now, but what it has of the workspace's there could not be taken out

/** The whole state, `[{ projectId, names }]`: `names` are hosts. */
export function takeOwned(projects) {
  const list = projects.map(({ projectId, names }) => ({ projectId, names, domains: [...new Set(names.map((n) => websiteOfHost(n.toLowerCase())))] }));
  for (const { projectId, names, domains } of list) if (store.getProject(projectId)) {
    const now = store.ownedLogins(projectId);
    takeOut(projectId, domains.filter((d) => !now.includes(d)), names);
  }
  try { turned(new Map(list.map((p) => [p.projectId, p.domains]))); } catch (e) { console.error("[logins] which sign-ins a project has from elsewhere now could not be written down:", e?.code || "failed"); }
  let changes;
  try { changes = store.setOwnedLogins(list); } catch (e) { gatewaySaid(null); throw e; } // what counts now nobody knows, until the gateway has said it once more
  gatewaySaid(list.map((p) => p.projectId));
  for (const { projectId, began } of changes) nowOwned(projectId, began);
  void readAllLogins();
}
// The sign-ins of these websites come from the other of the two places from now on: what lies of them in the project's Local Storage is of the one before. Set back before any browser of the project has begun, nothing has happened.
function turned(said) {
  if (!stockReady()) return;
  for (const { id } of store.listWorkspaces().flatMap((w) => store.listProjects(w.id))) {
    const domains = said.get(id) ?? [], scope = { kind: "project", id }, place = placeOf(scope), now = store.ownedLogins(id), earlier = store.everOwnedLogins(id), brought = store.loginImports(scope).map((i) => i.site);
    const began = domains.filter((site) => !now.includes(site)), ended = now.filter((site) => !domains.includes(site) && !brought.includes(site));
    if (!began.length && !ended.length) continue;
    const there = seenOf(siteDataDir(id)), newest = Math.max(there < 0 ? Infinity : there, ...[...holder.values()].filter((b) => b.projectId === id && b.line === place).map((b) => b.seen)), open = new Map(changedAfter(place, 0).map((c) => [c.site, c.id]));
    const back = began.filter((site) => earlier.includes(site) && open.get(site) > newest);
    for (const site of back) forgetChange(place, site);
    noteChanged(place, [...ended, ...began.filter((site) => !back.includes(site))]);
  }
}
// Before websites become a project's own: what it has of the workspace's there goes. Whatever goes wrong with that must not keep whose they are from being written down: it is made up for.
function takeOut(projectId, sites, hosts, before = store.everOwnedLogins(projectId)) {
  if (!sites.length || !stockReady()) return;
  try {
    const project = store.getProject(projectId), place = placeOf({ kind: "project", id: projectId }), first = sites.filter((d) => !before.includes(d));
    if (!project) return;
    if (first.length) clearInLine(projectId, project.workspaceId, first, hosts);
    // What somebody signed in to by hand in this project is the project's; every other copy began with what the workspace had.
    for (const [site, { byHand }] of copiesOf(place)) if (sites.includes(site)) dropCopy(place, site, byHand ? null : keysOf(place, site, store.ownedLogins(projectId)));
  } catch (e) {
    console.error("[logins] what a project has of the workspace's sign-ins could not be taken out, tried again:", e?.code || "failed");
    unclear.set(projectId, [...(unclear.get(projectId) ?? []), [sites, hosts, before]]);
  }
}
const keysOf = (place, site, owned) => cookiesOf(place, 0).filter((r) => homeOf(r.cookie, owned) === site).map((r) => r.key);
/** `sites`: the project has a sign-in of its own there from now on. At once, in every browser of it. */
export function nowOwned(projectId, sites) {
  if (!sites.length) return;
  for (const b of [...running, ...ended]) if (b.projectId === projectId) b.began(sites);
  const project = store.getProject(projectId);
  if (project && stockReady()) void lineOf({ workspaceId: project.workspaceId, projectId }).catch(() => {}); // made again when it is needed
}
/** Every browser, and what waits of those that have ended. → promise. */
export async function readAllLogins() {
  for (const [projectId, all] of [...unclear]) { unclear.delete(projectId); for (const args of all) takeOut(projectId, ...args); }
  await Promise.all([...running].map((b) => b.read()));
  const over = [...ended].filter((b) => b.decided()); // all of them, before the first gives its Local Storage back: another one may have the later sign-in
  await Promise.all(over.map((b) => b.settle()));
}

/** A project or a workspace was deleted: what waited of its browsers is worth nothing any more, and stays in no memory. */
export function forgetGoneBrowsers() {
  for (const b of [...ended]) if (!b.there()) void b.settle();
  for (const projectId of [...unclear.keys()]) if (!store.getProject(projectId)) unclear.delete(projectId);
}

/** Something was taken out of the Local Storage of these lines (site-data.js). */
export const clearAtRest = async (lines) => stockReady() && giveUpAtRest(lines, (profile) => between.has(profile) || [...running].some((b) => b.profile === profile));
/** What is kept of `site` in a place was replaced, or removed. → `{ live, waits }`: how many of the open browsers of the place have it now, and how many will later, for an agent works in them. */
export async function siteReplaced({ kind, id }, site) {
  newest.set(`${placeOf({ kind, id })} ${site}`, Date.now());
  const theirs = [...running].filter((b) => !b.hidden && (kind === "project" ? b.projectId === id : b.workspaceId === id && !(b.projectId && isOwned(b.projectId, site))));
  let timer;
  const late = new Promise((r) => { timer = setTimeout(r, LIVE_MS, false); });
  const live = (await Promise.all(theirs.map((b) => { b.due.add(site); return Promise.race([b.catchUp(), late]); }))).filter(Boolean).length;
  clearTimeout(timer);
  return { live, waits: theirs.length - live };
}

// ── One browser ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
/** `stocks`: the profiles it exchanges Local Storage with on the line of the workspace, `first`: older ones of the same chat. `keeps`: false = its profile goes with it, only its cookies count.
 *  `hidden`: nobody has opened it (catch-up.js). */
export const loginsOf = (whose) => new BrowserLogins(whose);

class BrowserLogins {
  constructor({ workspaceId, projectId = null, profile, stocks = [], first = [], keeps = true, hidden = false }) {
    Object.assign(this, { workspaceId, projectId, profile, stocks, first, keeps, hidden, cdp: null, line: null, chore: 0, seen: 0, stale: [], unsure: [], reading: Promise.resolve() });
    this.places = { workspace: placeOf({ kind: "workspace", id: workspaceId }), project: projectId && placeOf({ kind: "project", id: projectId }) };
    this.startedAt = 0; // its cookies have been put in since then
    this.filled = 0; // number of the last change they know of (stock.js `changed`)
    this.given = null; // what it had then (rules.js stateOf)
    this.base = null; // what it had when everything until then was decided
    this.last = null; // what it had at the last reading
    this.got = new Map(); // key of a cookie that was not there at some reading → when it was there again; the others it has since its start
    this.out = new Map(); // key → when another browser signed out of what this one still has
    this.apart = false; // everything it changes is its project's
    this.sites = new Map(); // website of the project's own → "own" | "new" | "mixed": whose sign-in is in here
    this.theirs = new Set(); // websites it was given from the project
    this.byHand = new Set(); // websites whose sign-in in here somebody made by hand in this project
    this.signedInAt = new Map(); // website → when somebody last signed in here
    this.anew = new Map(); // website → { at, byHand }: that is not written down yet
    this.gave = new Map(); // website → when somebody signed in by hand: that waited here, and went to the workspace
    this.hand = null; // { until, sites, typed }: somebody may have signed in by hand, and may still save it for the project
    this.form = null; // { login }: the last one that was filled in
    this.underWay = false; // a form is being filled in, and what comes of it is told next
    this.carries = false; // it has ended, and its Local Storage is still to go back
    this.final = false; // its end was in order: it was read once more, and nobody was in it after that
    this.through = false; // its start was: only then does its Local Storage go back
    this.alone = false; // undecided: its profile stands on no line (standAlone)
    this.noted = new Map(); // website → number of the change this browser wrote down, or of which its Local Storage is the right state (stock.js `changed`)
    this.former = null; // until it has started: the undecided one before it on this profile, of the same project
    this.kept = null; // of that one: the websites whose sign-in goes on in here
    this.free = () => true; // whether nobody works in it and no lock holds it (browsers.js)
    this.due = new Set(); // websites a person has replaced, which are still the old ones in here
    this.renewed = new Map(); // website → when it was replaced, and this browser has that
    this.done = new Map(); // on the line of its workspace: website of the project's own → up to which chore of the project's line it is done here
  }
  there() { return Boolean(this.projectId ? store.getProject(this.projectId) : store.getWorkspace(this.workspaceId)); }

  // ── Whose ──
  /** Nobody can say yet whose what it changes is. */
  get undecided() { return this.projectId !== null && !this.apart && (this.held || standingOf(this.projectId) === "unknown"); }
  get held() { return this.hand !== null && Date.now() < this.hand.until; }
  /** When somebody signed in here, as far as it is known: said so, or the last sign of it, or before this browser began. */
  signTime(site) { return this.signedInAt.get(site) ?? (this.hand ? this.hand.until - HOLD_MS : this.startedAt); }
  /** Its project has a sign-in of its own. */
  goApart() {
    const owned = store.ownedLogins(this.projectId), hand = this.held ? this.hand : null;
    const changed = new Set(hand && this.base ? differences(this.base, this.last).put.map(({ cookie }) => homeOf(cookie, owned)) : []);
    this.apart = true;
    this.noted.clear(); // none of it reaches the workspace
    this.leaveLine();
    for (const site of owned) this.own(site, Boolean(hand) && (hand.sites.has(site) || changed.has(site)));
    this.hand = null;
  }
  /** Up to which change its Local Storage goes with its cookies (stock.js `changed`), for site-data.js. Without a last reading it may be signed in somewhere, and nobody has seen the cookies: -1. */
  get knows() { return this.final && !this.stale.length ? this.seen : -1; }
  get holds() { return holder.get(this.profile) === this; }
  // From this moment on nothing says any more that the Local Storage in its profile is the workspace's, also if the server ends now.
  leaveLine() { this.alone = false; if (this.line && this.line !== this.places.project && this.holds) dropProfile(this.profile); }
  // Undecided is not the workspace's: as long as it is, no other browser takes anything from its profile, one of another place that goes on with it empties it, and after an end of the server it is nobody's.
  // Only what is in memory knows more: the next browser of the same project on this profile (`former`), and this one itself once it may share (backOnLine).
  standAlone() { if (this.line && this.line !== this.places.project && !this.alone && this.holds) { dropProfile(this.profile); this.alone = true; } }
  backOnLine() { if (this.alone && this.holds) setProfile(this.profile, this.line, this.chore); this.alone = false; }
  // Whose sign-in is in here, where the project has one of its own now? The project's (`mine`), or still the workspace's ("mixed"). Where it has nothing the workspace has or had, every cookie is the project's ("new"); its
  // Local Storage may still be the workspace's (moveLine).
  own(site, mine) {
    const now = this.sites.get(site);
    if (now === "own" || (now && !mine)) return;
    this.sites.set(site, mine ? "own" : [...this.base?.cookies.values() ?? []].some((c) => cookieIsUnder(c, site)) ? "mixed" : "new");
    if (mine) { this.anew.set(site, { at: this.signTime(site), byHand: true }); this.claim(site); }
  }
  // What it has of the project's own website in its Local Storage is the project's.
  claim(site) { for (const c of changedAfter(this.places.project, 0)) if (c.site === site) this.noted.set(site, c.id); }
  note(place, sites, now) { if (sites.size) for (const [site, id] of noteChanged(place, sites, now)) this.noted.set(site, id); }
  whole(site) { return ["own", "new"].includes(this.sites.get(site)); }
  began(sites) { if (this.apart) for (const site of sites) this.own(site, this.byHand.has(site)); else this.goApart(); }
  /** Somebody signs in by hand, or may do so from now on. */
  holdOn(hosts, typed) {
    if (!this.projectId || this.apart) return;
    if (!this.held) this.hand = { until: 0, sites: new Set(), typed: false };
    this.hand.until = Date.now() + HOLD_MS;
    this.hand.typed ||= typed;
    this.standAlone();
    for (const host of hosts) this.hand.sites.add(websiteOfHost(host));
  }
  /** What a browser of its place has now (rules.js fillOf). */
  wanted() {
    const workspace = cookiesOf(this.places.workspace);
    return this.apart ? { workspace, project: cookiesOf(this.places.project), owned: store.ownedLogins(this.projectId), copies: copiesOf(this.places.project) } : { workspace };
  }

  // A stock that fails costs the sign-ins, not the browser: it starts as it is, and nothing of it is read or carried back.
  async prepare() {
    try {
      if (!stockReady()) return;
      if (!await seedWorkspace(this.workspaceId)) return void console.error("[logins] a browser starts without the kept sign-ins: nobody can say yet whose the ones are that an older version left");
      if (stillUnread(this.workspaceId, this.profile)) return void console.error("[logins] a browser starts without the kept sign-ins: what an older version left in its profile could not be set aside");
      between.add(this.profile);
      const before = holder.get(this.profile);
      if (before) await before.settle().catch((e) => console.error("[logins] what the browser before had could not be handed on:", e?.code || "failed")); // its time may be over by now
      holder.set(this.profile, this);
      if (before?.alone && before.undecided && before.projectId === this.projectId) this.former = before; // what it was signed in to is still in the profile
      if (this.former?.held) this.hand = { ...before.hand, typed: true };
      const waits = this.former?.waitsOn();
      this.kept = waits?.kept ?? null;
      const { line, chore, seen, stale, unsure } = await takeOver(this, { goesOn: this.former && { line: before.line, chore: before.chore, seen: before.seen, unsure: before.unsure, stays: waits.kept.size > 0, late: waits.late, brought: waits.brought }, alone: () => this.undecided });
      Object.assign(this, { line, chore, seen, stale, unsure, alone: Boolean(line) && this.undecided && line !== this.places.project });
    } catch (e) { console.error("[logins] what a browser gets could not be prepared:", e?.code || "failed"); }
    // It runs all the same, and nobody will read what it is signed in to: then its profile says nothing of the workspace either.
    finally { if (!this.line && this.projectId && stockReady()) dropProfile(this.profile); }
  }
  /** Throws if the browser does not take it. In one line with the readings: what is replaced meanwhile would be done at the same time, and then once more at the next start. */
  start(cdp) {
    const run = this.reading.then(() => this.begin(cdp));
    this.reading = run.catch(() => {});
    return run;
  }
  async begin(cdp) {
    if (!stockReady() || !this.line) return void between.delete(this.profile);
    let fill, over, goesOn = null;
    try {
      await this.former?.settle().catch((e) => console.error("[logins] what the browser before had could not be handed on:", e?.code || "failed")); // whose it is may be known by now: then it comes out of the stock
      if (this.projectId) this.apart = this.line === this.places.project || standingOf(this.projectId) === "apart";
      const places = this.wanted();
      if (this.line === this.places.project) places.workspace = this.fitting(places.workspace);
      fill = fillOf(places);
      over = overOf(places);
      this.filled = lastChange();
      if (ended.has(this.former) && this.former.undecided && !this.apart) fill = (goesOn = this.goOn(fill)).fill;
      if (this.apart) {
        this.leaveLine();
        this.sites = new Map(places.owned.map((site) => [site, "own"]));
        this.theirs = new Set([...places.owned, ...places.copies.keys()]);
        this.byHand = new Set([...places.copies].filter(([, c]) => c.byHand).map(([site]) => site));
      }
    } catch (e) { this.line = null; return console.error("[logins] the sign-ins for a browser could not be read:", e?.code || "failed"); } finally { between.delete(this.profile); } // it holds the lock now
    if (over) console.warn(`[logins] a browser holds ${fill.length} cookies, ${over} more are kept for its place and not put in`);
    this.cdp = cdp;
    this.startedAt = Date.now();
    running.add(this); // from here on it hears of changes
    const always = () => true; // nobody is in it before this is through, whoever it is for
    try {
      await putCookies(cdp, fill);
      this.given = this.base = this.last = stateOf(await readCookies(cdp));
      await this.storage([...this.sites.keys()].filter((site) => !this.anew.has(site)), always); // signed in there in the one before it: that is the state it goes on with
      await this.clearStale();
    } catch (e) { running.delete(this); throw e; }
    this.through = true;
    if (this.former) this.takeOn(this.former, goesOn);
    this.former = this.kept = null;
    await this.renew(always).catch((e) => console.error("[logins] what was replaced while a browser started:", e?.code || "failed")); // the next reading does it
  }

  // ── The one before it on its profile, undecided still ──
  // Of the websites somebody has signed in at, or that have changed there: `kept`, those whose sign-in goes on in the next browser, and `late`, where the place has a later one, `brought` if by an import. A sign-in nobody has said anything of counts as earlier.
  waitsOn() {
    const { put, gone } = this.base ? differences(this.base, this.last) : { put: [], gone: [] }, signed = new Set([...this.anew.keys(), ...(this.held ? this.hand.sites : [])]);
    const cuts = Object.values(this.places).map(cutsOf), changed = changedAfter(this.places.workspace, this.filled), kept = new Set(), late = new Set(), brought = new Set();
    for (const site of new Set([...signed, ...[...put, ...gone].map(({ cookie }) => homeOf(cookie))])) {
      const from = Math.max(this.from({ domain: site }), signed.has(site) ? this.signTime(site) : 0);
      const other = changed.some((c) => c.site === site && this.noted.get(site) !== c.id);
      if (!cuts.some((c) => (c.get(site) ?? 0) > from) && (signed.has(site) || !other)) { kept.add(site); continue; }
      late.add(site);
      if (!other) brought.add(site);
    }
    return { kept, late, brought, put, gone };
  }
  // A website comes whole from one of the two, the one before or `fill`. What had changed there is still a difference in here (`waiting`). One the place has got a later sign-in of since this one's Local Storage was made ready: neither, as in `fitting`.
  goOn(fill) {
    const { former } = this, { kept, put, gone } = former.waitsOn(), here = ({ cookie }) => this.kept.has(homeOf(cookie)) && kept.has(homeOf(cookie)), has = [...former.last.cookies.values()].filter((cookie) => here({ cookie }));
    const before = stateOf(fill).cookies;
    const waiting = (state) => {
      const cookies = new Map(state.cookies);
      for (const { key } of put.filter(here)) if (before.has(key)) cookies.set(key, before.get(key)); else cookies.delete(key);
      for (const { key, cookie } of gone.filter(here)) if (before.get(key)?.value === cookie.value) cookies.set(key, before.get(key));
      return { cookies, crowd: state.crowd };
    };
    return { fill: [...fill.filter((c) => !this.kept.has(homeOf(c))), ...has], waiting };
  }
  // From here on this one decides, with everything the one before knew. If that one was written down just now, by somebody else, the same is written once more.
  takeOn(former, goesOn) {
    for (const [site, id] of former.noted) this.noted.set(site, id);
    if (!goesOn) return;
    ended.delete(former);
    this.given = this.base = goesOn.waiting(this.last);
    for (const what of ["sites", "anew", "byHand", "signedInAt"]) this[what] = former[what];
    for (const site of former.theirs) this.theirs.add(site);
    if (!former.hand) this.hand = null;
  }

  // Changed in the workspace while this browser came up, and its profile still has what goes with the cookies from before: then it gets none, rather than those of somebody else. The next one has both anew.
  fitting(rows) {
    const late = outdated(this, this.seen), stored = storedOf(this.profile, late);
    return stored?.length !== 0 ? rows.filter((r) => !late.has(homeOf(r.cookie))) : rows;
  }
  // What is older than the cookies it has now (site-data.js takeOver).
  async clearStale() {
    if (!this.stale.length) return;
    const { failed } = await doChores(this.cdp, this.stale.map((origin) => ({ id: 0, kind: "clear", origin })));
    if (!failed) return void (this.stale = []);
    // Then rather none of the cookies, and the next browser tries it again.
    console.warn(`[logins] ${failed} changes to the Local Storage of a browser failed: it starts without the sign-ins there`);
    await swapCookies(this.cdp, (await readCookies(this.cdp)).filter((c) => this.stale.some((origin) => originIsUnder(origin, [homeOf(c)]))), []);
    this.given = this.base = this.last = stateOf(await readCookies(this.cdp));
  }

  /** Never throws. One after the other: two readings at once would count a change twice. */
  read() { return this.next(async () => { await this.look(); await this.renew(); }); }
  next(step) { this.reading = this.reading.then(step).catch((e) => { console.error("[logins] reading a browser:", e?.code || "failed"); }); return this.reading; }
  async look() {
    if (!this.base || !running.has(this)) return;
    const at = Date.now();
    let cookies;
    try { cookies = await readCookies(this.cdp); } catch { return false; } // locked, or gone: the next reading sees it
    const before = this.last;
    this.last = stateOf(cookies);
    for (const key of this.last.cookies.keys()) if (!before.cookies.has(key)) this.got.set(key, at);
    this.book();
    return true;
  }
  /** Writes down what has changed between `base` and `last`. What cannot be decided yet stays a difference. → how much waits. */
  book() {
    if (!this.there()) return this.waits = 0;
    if (!stockReady()) return 0;
    const now = Date.now(), { put, gone, lapsed, cleared } = differences(this.base, this.last, now), changes = [...put, ...gone.map((g) => ({ ...g, gone: true }))];
    this.waits = changes.length + this.anew.size; // until it is written, also when the stock fails
    if (this.projectId && !this.apart && standingOf(this.projectId) === "apart") this.goApart();
    if (this.undecided) return this.waits;
    if (cleared) console.warn(`[logins] ${cleared} cookies of a browser went at once: taken for a cleared browser, not for sign-outs`);
    if (!this.apart) this.backOnLine();
    const stay = this.apart ? this.keep(changes, now) : this.share(changes, now);
    // Only what is written, or worth nothing, is no longer a difference.
    const cookies = new Map(this.last.cookies);
    for (const { key } of stay) {
      const prior = this.base.cookies.get(key);
      if (prior) cookies.set(key, prior); else cookies.delete(key);
    }
    for (const key of lapsed) cookies.delete(key);
    this.base = { cookies, crowd: this.last.crowd };
    this.anew.clear();
    this.hand = null;
    this.waits = 0;
    return 0;
  }
  // What waited here is older than what the workspace has of that website by now.
  isBehind(site) { return newestIn(this.places.workspace, site) > (this.gave.get(site) ?? Infinity); }
  // Into the workspace. → what stays a difference
  share(changes, now) {
    const place = this.places.workspace;
    for (const [site, { at, byHand }] of this.anew) {
      if (this.projectId && byHand) this.gave.set(site, at); else this.gave.delete(site);
      if (this.isBehind(site)) this.anew.delete(site);
    }
    this.note(place, new Set(this.anew.keys()), now);
    this.write(place, changes.filter(({ cookie }) => !this.isBehind(homeOf(cookie))), now);
    for (const [site, { at }] of this.anew) { newest.set(`${place} ${site}`, at); reachProjects(this.workspaceId, site, at, { signedIn: newestIn }); }
    return [];
  }
  // Into the project, and nowhere else. A website that is not its own comes whole the first time: from then on the project has it from here, and nothing of it from the workspace.
  keep(changes, now) {
    const place = this.places.project, owned = store.ownedLogins(this.projectId), copies = copiesOf(place), stay = [], single = [], touched = new Set();
    const whole = (site, { byHand, anew }, away = []) => {
      const own = owned.includes(site), theirs = this.theirs.has(site), given = this.given.cookies, text = (c) => JSON.stringify(c);
      // Of the project's own website this browser may have had the workspace's: what it was given and never changed is still that.
      const has = [...this.last.cookies].filter(([key, c]) => homeOf(c, owned) === site && !(own && !theirs && given.has(key) && text(given.get(key)) === text(c)));
      // Behind the cut of a sign-in this one replaces, also in the same moment: what that browser changes from now on is worth nothing.
      const when = anew ? Math.max(now, (cutsOf(place).get(site) ?? 0) + 1) : now;
      if (anew || (!own && !copies.has(site))) this.note(place, new Set([site]), now); // until its Local Storage is back, what lies there is of the sign-in before
      putWhole(place, site, { cookies: has.map(([, c]) => c), old: [...keysOf(place, site, owned), ...away], copy: own ? null : { byHand }, anew: Boolean(anew) }, when);
      if (own) { this.sites.set(site, "own"); this.claim(site); }
      if (byHand) this.byHand.add(site); else this.byHand.delete(site);
      if (!anew) return;
      this.signedInAt.set(site, anew);
      this.renewed.set(site, when);
      newest.set(`${place} ${site}`, anew);
    };
    // Not one that is older than what is there by now, or than the workspace's, where the website is not the project's own.
    for (const [site, { at, byHand }] of this.anew) if (newestIn(place, site) <= at && (owned.includes(site) || newestIn(this.places.workspace, site) <= at)) whole(site, { byHand, anew: at });
    const cuts = cutsOf(place);
    for (const [site, list] of Map.groupBy(changes, ({ cookie }) => homeOf(cookie, owned))) {
      if (this.anew.has(site)) continue;
      if (owned.includes(site)) { single.push(...list.filter(({ cookie }) => owned.every((o) => this.whole(o) || !cookieIsUnder(cookie, o)))); continue; }
      // It was the project's own when the browser began, is not just now, and may be again: a switch that is set back loses nothing.
      if (this.whole(site)) { stay.push(...list); continue; }
      if (copies.has(site)) { single.push(...list); touched.add(site); continue; }
      if ((cuts.get(site) ?? 0) <= this.from({ domain: site })) whole(site, { byHand: false, anew: false }, list.filter((c) => c.gone).map((c) => c.key));
    }
    this.write(place, single, now);
    touchCopies(place, touched, now);
    return stay;
  }
  latest(times, cookie) { return Math.max(0, ...[...times].filter(([site]) => cookieIsUnder(cookie, site)).map(([, t]) => t)); }
  // Since when what it has there says anything.
  from(cookie) { return Math.max(this.startedAt, this.latest(this.signedInAt, cookie), this.latest(this.renewed, cookie)); }
  // Cookie by cookie, for a place that has the website already.
  write(place, changes, now) {
    if (!changes.length) return;
    const out = { put: [], gone: [] }, sites = new Set(), cuts = [...cutsOf(place)], signedOut = goneOf(place);
    for (const { key, cookie, gone } of changes) {
      const from = this.from(cookie), mine = Math.max(this.got.get(key) ?? 0, from);
      if (cuts.some(([site, cut]) => cut > from && cookieIsUnder(cookie, site))) continue;
      const outAt = Math.max(signedOut.get(key) ?? 0, this.out.get(key) ?? 0);
      if (!gone && outAt >= mine) { this.out.set(key, outAt); continue; }
      // Another browser has a newer one: neither the end nor the renewal of this old one says anything about it.
      const kept = valueAt(place, key), had = this.base.cookies.get(key)?.value;
      if (kept !== null && kept !== had && (gone || (cookie.value === had && !this.latest(this.signedInAt, cookie)))) continue;
      if (gone) out.gone.push(key); else out.put.push(cookie);
      if (gone || cookie.value !== had) sites.add(homeOf(cookie));
    }
    if (place === this.places.workspace) this.note(place, sites, now);
    if (out.put.length || out.gone.length) saveCookies(place, out, now);
  }

  /** What is `due` comes in, if it can. → promise: whether nothing is any more. */
  async catchUp() { await this.read(); return !this.due.size; }
  async renew(go = () => this.free()) {
    if (!this.due.size || !this.base || !running.has(this) || !stockReady() || !this.there() || !go()) return;
    const sites = [...this.due], here = (c) => sites.some((site) => cookieIsUnder(c, site));
    this.due = new Set(); // what is replaced from here on is due again
    let done = false;
    try {
      const cuts = [...Object.values(this.places)].filter(Boolean).flatMap((place) => [...cutsOf(place)]), kept = fillOf(this.wanted()).filter(here);
      await swapCookies(this.cdp, (await readCookies(this.cdp)).filter(here), kept);
      const now = stateOf(await readCookies(this.cdp)), renewed = (state) => new Map([...[...state.cookies].filter(([, c]) => !here(c)), ...[...now.cookies].filter(([, c]) => here(c))]);
      this.base = { cookies: renewed(this.base), crowd: now.crowd };
      this.given = { cookies: renewed(this.given), crowd: now.crowd };
      this.last = now;
      for (const site of sites) {
        this.renewed.set(site, Math.max(0, ...cuts.filter(([of]) => of === site).map(([, at]) => at)));
        const own = this.projectId !== null && isOwned(this.projectId, site);
        if (own) { this.sites.set(site, "own"); this.theirs.add(site); } else { this.sites.delete(site); this.theirs.delete(site); }
        this.anew.delete(site);
        this.byHand.delete(site);
        this.gave.delete(site);
        this.hand?.sites.delete(site);
      }
      done = await this.storage(sites.filter((site) => this.projectId && isOwned(this.projectId, site)), go);
    } finally { if (!done) for (const site of sites) this.due.add(site); }
  }
  /**
   * What is due in its Local Storage → whether all of it was tried. A project may have got a line of its own since this browser began: then nothing of the workspace's comes in for the project's own websites, and for
   * those whose cookies in here are the project's by now (`mine`, and the ones before them) what is due on the project's line does. With that it can go over to it, unless one of the project's websites is still the
   * workspace's in here.
   */
  async storage(mine, go) {
    const theirs = this.places.project, late = this.apart && this.line !== theirs, owned = late ? store.ownedLogins(this.projectId) : [];
    const due = choresAfter(this.line, this.chore), own = late ? choresAfter(theirs, 0) : [], upTo = own.at(-1)?.id ?? 0;
    const tried = (id) => { this.chore = id; if (!late && !this.alone && this.there()) setProfile(this.profile, this.line, id); };
    const all = await this.work(due.filter((c) => !originIsUnder(c.origin, owned)), go, tried);
    if (!all) return false;
    if (due.length) tried(due.at(-1).id); // the project's own ones are done by leaving them out
    if (!late) return true;
    for (const site of mine) if (!this.done.has(site)) this.done.set(site, 0);
    if (!await this.work(own.filter((c) => [...this.done].some(([site, id]) => c.id > id && originIsUnder(c.origin, [site]))), go)) return false;
    for (const site of this.done.keys()) this.done.set(site, upTo);
    this.line = await moveOver(this, upTo, () => !this.due.size && store.ownedLogins(this.projectId).every((site) => this.done.has(site))) ?? this.line;
    if (this.line === theirs) this.chore = upTo;
    return true;
  }
  async work(chores, go, tried = () => {}) {
    const { failed, last } = await doChores(this.cdp, chores, go);
    if (failed) console.warn(`[logins] ${failed} of ${chores.length} changes to the Local Storage of a browser failed`);
    if (last !== null) tried(last);
    return last === (chores.at(-1)?.id ?? null);
  }

  // ── What it hears of a sign-in (../vault/login-browser.js, ../vault/save-offer.js) ──
  /** An agent waits for a person to sign in at `host`: they may do it by hand, and say no more than "Done". */
  asked(host) { this.holdOn([host], false); }
  /** Something is about to be typed into a form at `host`, or was typed there by a person and is on its way. `login`: it is a login of the vault. `code`: a one-time code, it belongs to the password before it. → promise */
  async typing(host, { login, code = false }) {
    if (!code || !this.form) this.form = { login };
    this.underWay = true;
    if (!this.form.login) this.holdOn([host], true); // from this very call on: the answer of the website may be there before a reading is
    await this.read(); // what was there before is no part of it
  }
  /** What came of it: `status` of vault/wire.js, `domains`: the websites it led through. → promise */
  async typed(host, status, domains = []) {
    this.underWay = false;
    if (status === "signed_in") return this.signedIn(host, { login: this.form?.login ?? false, domains });
    if (!OUTCOMES_OPEN.includes(status)) this.form = null; // it has come to nothing: "Done" is a sign-in by hand then
  }
  /** What waited for its code is given up, and a person begins a sign-in of their own there. */
  startAnew(host) { this.form = null; this.underWay = false; this.holdOn([host], false); }
  /** Nobody waits for this sign-in any more. `done`: a person says that it has succeeded in this browser. → promise */
  async settled(host, done) {
    this.underWay = false;
    if (done) await this.signedIn(host, { login: this.form?.login ?? false });
    this.form = null;
  }
  /** Somebody has signed in here at `host`; `login`: with a login of the vault; `domains`: the other websites it took. → promise */
  async signedIn(host, { login, domains = [] }) {
    const at = Date.now(), hosts = [host, ...domains];
    this.form = null;
    for (const site of new Set(hosts.map(websiteOfHost))) { this.signedInAt.set(site, at); this.anew.set(site, { at, byHand: !login }); }
    if (!login) this.holdOn(hosts, true); else if (this.hand && !this.hand.typed) this.hand = null; // a login of the vault: whose it is, is known
    await this.read();
  }

  /** Its browser is about to end in order. */
  async end() { this.final = Boolean(await this.next(() => this.look())); }
  async over() {
    between.add(this.profile);
    const ran = running.delete(this);
    this.cdp = null;
    if (this.startedAt || !this.there()) { try { dropCookies(this.profile); } catch (e) { console.error("[logins] the cookies of a profile could not be removed:", e?.code || "unknown"); } }
    this.carries = Boolean(this.keeps && this.line && this.through);
    if (ran || this.carries) ended.add(this);
    else if (this.holds) { if (ended.has(this.former)) holder.set(this.profile, this.former); else holder.delete(this.profile); } // it never began: the one before it still has its say
    try { await this.settle(); } finally { between.delete(this.profile); }
    // Its workspace was deleted while it was still ending: it has written its folder anew since, and nobody will ever look into that again.
    if (this.workspaceId && !store.getWorkspace(this.workspaceId)) try { dropWholeProfile(this.profile); } catch (e) { console.error("[logins] the profile of a deleted workspace could not be removed:", e?.code || "unknown"); }
    if (this.waits && ended.has(this) && this.projectId && !unsaid && standingOf(this.projectId) === "unknown") { unsaid = true; console.warn("[logins] a project's browser has ended, and what it was signed in to is not kept yet: the gateway has not said which projects have a login of their own. If it stays like that, the gateway is older than this server and has to be rolled out too"); }
    makeRoom();
  }
  /** Its browser has ended: what waited is written down, and its Local Storage goes back, as soon as it is known whose it is. → promise */
  async settle() {
    if (!ended.has(this) || !this.decided()) return;
    ended.delete(this);
    const { carries } = this;
    this.carries = false;
    const mine = () => this.holds; // else another browser has gone on with this profile, and gives back what is in it
    try {
      if (carries && stockReady() && this.there()) {
        if (this.apart && this.line !== this.places.project) this.line = await this.moveLine();
        else if (!this.apart && [...this.gave.keys()].some((site) => this.isBehind(site))) this.line = null; // its Local Storage cannot be divided, and part of it is of an older sign-in: nobody's
        if (await giveBack(this, mine)) settleChanged(this.apart ? this.places.project : this.places.workspace, this);
      }
    } finally { if (mine()) holder.delete(this.profile); }
  }
  // Whether it is, and what waited is written down.
  decided() { try { return !(this.there() && this.base && (this.book() || this.undecided)); } catch (e) { console.error("[logins] writing down what waited:", e?.code || "failed"); return false; } }
  // It began on the line of the workspace, and what it has is the project's. Clearing what is due there is left to the next browser, unless all that is due are websites of the project's own whose sign-in in here is the project's.
  async moveLine() {
    const { workspaceId, projectId } = this, theirs = this.places.project;
    await lineOf({ workspaceId, projectId });
    const own = [...this.sites].filter(([, state]) => state === "own").map(([site]) => site), due = choresAfter(theirs, 0);
    const line = await moveOver(this, due.every((c) => c.kind === "clear" && originIsUnder(c.origin, own)) ? due.at(-1)?.id ?? 0 : 0, () => this.holds);
    // Signed in at in another browser of the project: this one had the workspace's there. Whoever has the right one in its Local Storage gives it back under the new number.
    const copies = copiesOf(theirs);
    for (const c of line ? changedAfter(theirs, 0) : []) if (copies.has(c.site) && this.noted.get(c.site) !== c.id) {
      const id = noteChanged(theirs, [c.site]).get(c.site);
      for (const b of holder.values()) if (b.noted.get(c.site) === c.id) b.noted.set(c.site, id);
    }
    return line;
  }
}
function makeRoom() {
  let n = [...ended].reduce((sum, b) => sum + b.waits, 0);
  for (const b of ended) {
    if (n <= WAITING_MAX) return;
    n -= b.waits;
    ended.delete(b);
    if (b.carries && b.holds) dropProfile(b.profile);
    console.warn(`[logins] ${b.waits} changes of a browser that has ended are lost: too many wait for the state of the gateway`);
  }
}
