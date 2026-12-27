// What a browser's cookies mean for what is kept (stock.js). Pure: cookies in, decisions out; session.js asks and writes.
//
// ONE WEBSITE, ONE SOURCE. A project with a sign-in of its own (apart.js) starts with the workspace's sign-ins and its own, and a website comes whole from one of the two (`theirsOf`):
//   the project's own (a login or an import of the project)   from the project, always, also when nothing is there
//   one its browsers have changed (a copy, stock.js)          from the project
//   every other one                                           from the workspace
//
// WHAT HAS CHANGED is told by comparing with what the browser had at the last reading (`differences`). A cookie that did not change says nothing: so a chat does
// not write back what another one has signed out of. One that is gone was signed out of, except where Chromium itself let it go:
//   its time was over;
//   the browser was full. Measured (Chromium 151 and 156): above 3,300 cookies it keeps 3,000, above 180 of one website 150, and 10 KB per website and
//     partition. The one it lets go is anybody's. So near these numbers (FULL) nothing counts as a sign-out, and the filling stays well below (FILL_MAX);
//   most of it went at once: somebody cleared the browser, or its file was broken.
import { registeredName } from "../vault/site.js";
import { cookieIsUnder, cookieKey, hostOf, partitionOf, plainCookie } from "./stock.js";

/** At most so many are put into a browser (`share`): room for some hundred new ones before it is full. */
export const FILL_MAX = 2_500;
export const FULL = Object.freeze({ browser: 2_900, website: 145, partitionBytes: 6_000 });
/** More than so many gone at once, and more than half of all: nobody signed out of that many. */
export const CLEARED_MIN = 50;

/** The website a host belongs to: the registered name; without one (an address, `localhost`) the host itself. */
export function websiteOfHost(host) {
  let site = websites.get(host);
  if (site === undefined) { if (websites.size >= 10_000) websites.clear(); websites.set(host, site = registeredName(host) ?? host); }
  return site;
}
const websites = new Map(); // asked for every cookie of a place
/** One that outlives the browser. */
const lasting = (c) => c.expires > 0;
const text = (c) => JSON.stringify(c);

/** In the form `Storage.setCookies` takes. A cookie of one host alone with an address: that is the documented way, and holds whatever a version makes of a `domain` without a dot. */
export function toSet({ domain, ...rest }) {
  if (domain.startsWith(".")) return { domain, ...rest };
  return { url: `${rest.secure || rest.sourceScheme === "Secure" ? "https" : "http"}://${domain}/`, ...rest };
}

/** The website a cookie belongs to: the project's own one it lies under, itself or the page around it; else that of the page around it, else that of its host. */
export function homeOf(c, owned = []) {
  const own = owned.find((site) => cookieIsUnder(c, site));
  if (own) return own;
  const p = partitionOf(c);
  try { return websiteOfHost(p ? new URL(p.topLevelSite).hostname : hostOf(c.domain)); } catch { return websiteOfHost(hostOf(c.domain)); }
}
/** `(cookie) → does the project have its website?` `owned`: its own ones; `copies`: `copiesOf` of its place. */
export const theirsOf = ({ owned = [], copies = new Map() }) => (c) => { const home = homeOf(c, owned); return owned.includes(home) || copies.has(home); };

// What a browser of a place should have, the most important first. For one that shares with its workspace: `workspace` alone.
function wanted({ workspace, project = [], owned = [], copies = new Map() }) {
  if (!owned.length && !copies.size) return workspace;
  const theirs = theirsOf({ owned, copies });
  return [...project.filter((r) => theirs(r.cookie)), ...workspace.filter((r) => !theirs(r.cookie))];
}
/** What a browser gets at its start, the most important one last. `workspace`, `project`: rows of `cookiesOf`, the last changed first. */
export const fillOf = (places) => share(wanted(places)).reverse().map((r) => r.cookie);
/** How many of them no browser gets. */
export const overOf = (places) => Math.max(0, wanted(places).length - FILL_MAX);
// Too many: the room is divided by website, or those imported first would be missing altogether, and their sign-ins with them. Who has few keeps them all; the others have the same number each, first those no script of
// the page can read (a sign-in nearly always is one, what counts visitors is not), then the last changed.
function share(rows) {
  if (rows.length <= FILL_MAX) return rows;
  const websites = [...Map.groupBy(rows, (r) => siteOf(r.cookie)).values()].map((all) => [...all.filter((r) => r.cookie.httpOnly), ...all.filter((r) => !r.cookie.httpOnly)]), stays = new Set();
  for (let nth = 0; stays.size < FILL_MAX; nth++) for (const all of websites) if (all[nth] && stays.size < FILL_MAX) stays.add(all[nth]);
  return rows.filter((r) => stays.has(r));
}

// How full a browser is, as Chromium counts: also the cookies of a session.
const siteOf = (c) => websiteOfHost(hostOf(c.domain));
const partOf = (c) => { const p = partitionOf(c); return p ? `${p.topLevelSite} ${!!p.hasCrossSiteAncestor} ${siteOf(c)}` : null; };
function crowdOf(cookies) {
  const crowd = { all: cookies.length, websites: new Map(), parts: new Map() };
  for (const c of cookies) {
    const part = partOf(c);
    if (part) crowd.parts.set(part, (crowd.parts.get(part) ?? 0) + c.name.length + c.value.length);
    else crowd.websites.set(siteOf(c), (crowd.websites.get(siteOf(c)) ?? 0) + 1);
  }
  return crowd;
}
const fullFor = (c, crowd) => crowd.all >= FULL.browser
  || (partOf(c) ? (crowd.parts.get(partOf(c)) ?? 0) >= FULL.partitionBytes : (crowd.websites.get(siteOf(c)) ?? 0) >= FULL.website);

/** What a browser has, to compare with: `{ cookies: key → cookie, crowd }`. `list`: the answer of `Storage.getCookies`. */
export const stateOf = (list) => ({ cookies: new Map(list.filter(lasting).map((c) => [cookieKey(c), plainCookie(c)])), crowd: crowdOf(list) });

/** → `{ put: [{ key, cookie }] (new or changed), gone: [{ key, cookie }] (signed out), lapsed: [key] (gone, and it means nothing), cleared }`; `cleared`: how many went at once. */
export function differences(before, after, now = Date.now()) {
  const put = [...after.cookies].filter(([key, c]) => !before.cookies.has(key) || text(before.cookies.get(key)) !== text(c)).map(([key, cookie]) => ({ key, cookie }));
  const gone = [], lapsed = [];
  for (const [key, cookie] of before.cookies) {
    if (after.cookies.has(key)) continue;
    if (cookie.expires <= now / 1000 || fullFor(cookie, before.crowd) || fullFor(cookie, after.crowd)) lapsed.push(key); else gone.push({ key, cookie });
  }
  const cleared = gone.length > CLEARED_MIN && gone.length > before.cookies.size / 2 ? gone.length : 0;
  return cleared ? { put, gone: [], lapsed: [...lapsed, ...gone.map((g) => g.key)], cleared } : { put, gone, lapsed, cleared };
}
