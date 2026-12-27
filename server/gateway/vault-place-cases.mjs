// The logins of the vault as a workspace or a project sees them: which sections there are, what stands in them, what can be switched, what can be added. A reference the clients
// reproduce (web, iOS, desktop app), each held to vault-place-cases.json by a test of its own. Pure. Writes that file:
//   node server/gateway/vault-place-cases.mjs > server/gateway/vault-place-cases.json
import { fileURLToPath } from "node:url";
import { SCOPE_KINDS } from "./vault-contract.js";

/** What an entry can answer, as candidatesFor (vault-grants.js) asks for it: the password, the one-time code. */
const answers = (e) => [e.hasPassword && "password", e.hasTotp && "code"].filter(Boolean);

/**
 * `entries` as `GET /gw/vault` has them (a deleted one is no login any more); `place`: `{ kind: "project", id, workspaceId }` or `{ kind: "workspace", id }`.
 * → the sections, the narrowest first, all of them, empty ones too: `{ kind, switches, rows }`. Only the first one has switches (`switches`): what comes from
 * further out is changed there. A login stands ONCE, in the narrowest section it is allowed for, in the order of `entries`:
 *   id           of the entry
 *   wider        the other sections it is allowed for as well: switched off here, it still comes from there
 *   last         allowed nowhere else at all: the contract wants one place, so it cannot be switched off here
 *   displaced    its websites for which a login of a narrower section answers everything it could: "not used here", as the gateway chooses
 *   by           the narrowest section with a login that answers at one of these websites ("the project has its own login"), or null
 *   standing     used without asking
 *   refused      what the website last refused, "login" or "code", or null
 */
export function loginsAt(entries, place) {
  const ids = { project: place.kind === "project" ? place.id : null, workspace: place.kind === "project" ? place.workspaceId : place.id, all: "" };
  const kinds = SCOPE_KINDS.slice(SCOPE_KINDS.indexOf(place.kind)), live = entries.filter((e) => !e.deleted);
  const heldFor = (e) => kinds.filter((kind) => ids[kind] !== null && e.scopes.some((s) => s.kind === kind && s.id === ids[kind]));
  const placed = live.map((e) => ({ e, held: heldFor(e) })).filter((x) => x.held.length);
  const displaced = ({ e, held }) => {
    const narrower = placed.filter((x) => kinds.indexOf(x.held[0]) < kinds.indexOf(held[0])), can = answers(e);
    const at = (site, what) => narrower.filter((x) => x.e.sites.includes(site) && answers(x.e).includes(what));
    const sites = e.sites.filter((site) => can.length && can.every((what) => at(site, what).length));
    return { displaced: sites, by: kinds.find((kind) => sites.some((site) => can.some((what) => at(site, what).some((x) => x.held[0] === kind)))) ?? null };
  };
  return kinds.map((kind) => ({
    kind, switches: kind === place.kind,
    rows: placed.filter((x) => x.held[0] === kind).map((x) => ({ id: x.e.id, wider: x.held.slice(1), last: x.e.scopes.length === 1, ...displaced(x), standing: x.e.standing, refused: x.e.rejectedAt === null ? null : x.e.rejectedPurpose ?? "login" })),
  }));
}

const hostOf = (site) => new URL(site).hostname;
/** A name and every name above it, the longest first. */
const upwards = (name) => name.split(".").map((_, i, all) => all.slice(i).join("."));
/** The end two hosts share when they look like one website; null for an address and a bare name. */
const endOf = (host) => { const end = host.split(".").slice(-2).join("."); return /\.(?=.*[a-z])[a-z0-9-]+$/.test(end) ? end : null; };
/** What a place has already: `known`, the registered names the vault has learned; `own`, the names of its websites; `above`, every name above one of them; `loose`, the
 *  ends of those whose registered name nobody here knows. */
function groundOf(entries, place) {
  const live = entries.filter((e) => !e.deleted), known = new Set(live.flatMap((e) => e.domains ?? [])), own = new Set(), above = new Set(), loose = new Set();
  const here = live.filter((e) => e.scopes.some((s) => (s.kind === place.kind && s.id === place.id) || (place.kind === "workspace" && s.kind === "all")));
  for (const host of here.flatMap((e) => [...e.sites.map(hostOf), ...(e.domains ?? [])])) {
    const name = upwards(host).find((n) => known.has(n));
    own.add(name ?? host);
    upwards(name ?? host).forEach((n) => above.add(n));
    if (!name && endOf(host)) loose.add(endOf(host));
  }
  return { known, own, above, loose };
}
/** Where agents have to sign in once more when a login is allowed at a place, by the names of the websites: `again`, and `maybe` where nobody here can tell.
 *  `login`: `sites` and `domains` as they will stand, `scopes` where it is allowed so far (a new one: nowhere).
 *    project    its cookies for a website become its own with the first login that is allowed for it alone. What such a login covers already costs nothing.
 *    workspace  the cookies of a website that belongs to a project stay with that project: a login that was allowed in a project so far starts signed out in the
 *               workspace. A website of a login that counts there costs nothing, and any other login takes nothing away.
 *  A website is a registered name: `shop.example.com` belongs to `example.com`. `domains` holds those names, as the backend writes them after a sign-in, for every address
 *  it led through; only the backend has the list of endings. So a host belongs to the name that any login has learned for it, and two hosts nobody has learned
 *  anything about, which only end alike, are `maybe` one website: they can be strangers under an ending like "co.uk". What the backend then makes of it for a project:
 *  server/backend/test/login-owned-cost.test.js. */
export const costOf = (entries, login, place) => costAt(groundOf(entries, place), login, place);
function costAt({ known, own, above, loose }, { sites, domains = [], scopes = [] }, place) {
  const again = [], maybe = [], hosts = [...new Set(sites.map(hostOf))];
  if (place.kind === "workspace" && (!scopes.some((s) => s.kind === "project") || scopes.some((s) => s.kind === "workspace" && s.id === place.id))) return { again, maybe };
  // A name that stands there as one of its websites already is not said twice.
  for (const host of [...hosts, ...new Set(domains.filter((d) => !hosts.some((h) => upwards(h).includes(d))))]) {
    const name = upwards(host).find((n) => known.has(n) || domains.includes(n));
    if (above.has(name ?? host) || upwards(name ?? host).some((n) => own.has(n))) continue;
    (!name && loose.has(endOf(host)) ? maybe : again).push(host);
  }
  return { again, maybe };
}

/** The logins that do not count here, in the order of `entries`, each with its cost: what "Allow a login here" offers. */
export function restAt(entries, place) {
  const here = new Set(loginsAt(entries, place).flatMap((s) => s.rows.map((r) => r.id))), ground = groundOf(entries, place);
  return entries.filter((e) => !e.deleted && !here.has(e.id)).map((e) => ({ id: e.id, ...costAt(ground, e, place) }));
}

/** `scopes` after the switch of a place: every other place stays, in its order; `[]` = it was the last one, which the contract does not take. */
export function switched(scopes, { kind, id }, on) {
  const others = scopes.filter((s) => s.kind !== kind || s.id !== id);
  return !on ? others : others.length < scopes.length ? scopes : [...scopes, { kind, id }];
}

const everywhere = { kind: "all", id: "" }, ws = (id) => ({ kind: "workspace", id }), proj = (id) => ({ kind: "project", id });
const SHOP = "https://shop.example.com", MAIL = "https://mail.example.org";
const entry = (id, scopes, more = {}) => ({ id, sites: [SHOP], username: id, hasPassword: true, hasTotp: false, scopes, standing: false, rejectedAt: null, rejectedPurpose: null, ...more });
const P = { kind: "project", id: "p1", workspaceId: "w1" }, W = { kind: "workspace", id: "w1" };
const CASES = [
  ["nothing yet: every section is there, empty", [], [P, W]],
  ["one per level, each at its own website", [entry("far", [everywhere], { sites: [MAIL] }), entry("near", [proj("p1")]), entry("mid", [ws("w1")], { sites: ["https://git.example.net"] })], [P, W]],
  ["the same website on every level: the narrowest is used", [entry("far", [everywhere]), entry("mid", [ws("w1")]), entry("near", [proj("p1")])], [P, W]],
  ["two of one level: neither displaces the other", [entry("a", [proj("p1")]), entry("b", [proj("p1")])], [P]],
  ["another project, another workspace: not here", [entry("other", [proj("p2")]), entry("elsewhere", [ws("w2")])], [P, W]],
  ["an id that is the same in another kind is another place", [entry("a", [ws("p1")]), entry("b", [proj("w1")])], [P, W]],
  ["allowed on two levels: it stands once, in the narrowest, and goes on from the wider one", [entry("both", [everywhere, proj("p1")]), entry("three", [ws("w1"), everywhere, proj("p1")], { sites: [MAIL] })], [P, W]],
  ["allowed in two projects: it can be switched off in one", [entry("shared", [proj("p1"), proj("p2")])], [P]],
  ["only one of two websites has a narrower login", [entry("wide", [everywhere], { sites: [SHOP, MAIL] }), entry("near", [proj("p1")])], [P]],
  ["a website is the whole origin: another port or scheme is another one", [entry("wide", [everywhere], { sites: ["https://shop.example.com:8443", "http://shop.example.com", "https://www.shop.example.com"] }), entry("near", [proj("p1")])], [P]],
  ["the narrower login has no code: the wider one still gives it", [entry("wide", [everywhere], { hasTotp: true }), entry("near", [proj("p1")])], [P]],
  ["the narrower login is a code alone: the password still comes from the wider one", [entry("wide", [everywhere]), entry("near", [proj("p1")], { hasPassword: false, hasTotp: true })], [P]],
  ["two narrower ones together answer everything", [entry("wide", [everywhere], { hasTotp: true }), entry("password", [proj("p1")]), entry("code", [ws("w1")], { hasPassword: false, hasTotp: true })], [P, W]],
  ["a note alone answers nothing: never in the way, never displaced", [entry("wide", [everywhere]), entry("note", [proj("p1")], { hasPassword: false }), entry("other note", [everywhere], { hasPassword: false })], [P]],
  ["used without asking, and refused", [entry("standing", [proj("p1")], { standing: true }), entry("password", [proj("p1")], { rejectedAt: 1_800_000_000_000, rejectedPurpose: "login" }), entry("code", [ws("w1")], { sites: [MAIL], hasTotp: true, rejectedAt: 1_800_000_000_000, rejectedPurpose: "code" }),
    entry("from an older server", [everywhere], { sites: ["https://git.example.net"], rejectedAt: 1_800_000_000_000 })], [P]],
  ["not here yet: a website the project has already, by address or by where its sign-in leads, costs no new sign-in", [entry("own", [proj("p1")], { domains: ["example.com", "example.net"] }), entry("same host", [proj("p2")], { sites: ["http://shop.example.com:8080", SHOP] }),
    entry("behind", [ws("w2")], { sites: ["https://id.example.net"] }), entry("beside", [proj("p2")], { sites: ["https://admin.example.com"] }), entry("half", [proj("p2")], { sites: [MAIL, "https://mail.example.org:8443", SHOP] }), entry("inherited", [everywhere])], [P, W]],
  ["not here yet: its sign-in leads through another website, which becomes the project's own too", [entry("own", [proj("p1")]), entry("led", [proj("p2")], { sites: [MAIL], domains: ["example.org", "example.net"] }),
    entry("the same way", [ws("w2")], { sites: ["https://id.example.net"], domains: ["example.net", "example.com"] })], [P, W]],
  ["not here yet: neither has signed in so far, so nobody here knows whether two hosts are one website", [entry("own", [proj("p1")]), entry("beside", [proj("p2")], { sites: ["https://admin.example.com"] }), entry("above", [proj("p2")], { sites: ["https://example.com"] }),
    entry("no name", [proj("p2")], { sites: ["https://192.0.2.1"] }), entry("other", [proj("p2")], { sites: ["https://myshop.example.net"] })], [P, W]],
  ["not here yet: addresses are never one website, however alike", [entry("own", [proj("p1")], { sites: ["https://192.0.2.1", "http://localhost:3000"] }), entry("alike", [proj("p2")], { sites: ["https://127.0.2.1"] }), entry("same", [proj("p2")], { sites: ["https://192.0.2.1:8443", "http://localhost:4000"] })], [P]],
  ["not here yet: what another login has learned tells two hosts apart, or together", [entry("own", [proj("p1")]), entry("taught", [ws("w2")], { sites: ["https://www.example.com"], domains: ["example.com"] }), entry("beside", [proj("p2")], { sites: ["https://admin.example.com"] })], [P]],
  ["from a project to its workspace: it starts signed out there, unless a login that counts there has the website", [entry("shop of one", [proj("p1")]), entry("mail of one", [proj("p1")], { sites: [MAIL] }), entry("of a workspace", [ws("w2")], { sites: ["https://git.example.net"] }), entry("mid", [everywhere], { sites: [MAIL] })], [W]],
  ["a deleted one is no login", [{ id: "gone", rev: 3, deleted: true }, entry("a", [proj("p1")])], [P]],
];
const SWITCHES = [
  [[everywhere], P, true], [[proj("p2"), ws("w1")], P, true], [[ws("w1"), proj("p1"), proj("p2")], P, false], [[proj("p1")], P, false], [[proj("p1"), everywhere], P, true], [[everywhere], P, false], [[proj("w1"), ws("w1")], W, false],
];
/** A login in its form: what the places chosen for it cost. Not stored yet, or stored and changed. */
const FORMS = [
  ["a new one for a website the project does not have", [entry("own", [proj("p1")])], { sites: ["https://new.example.net"], domains: [], scopes: [] }, P],
  ["a new one for a website it has", [entry("own", [proj("p1")])], { sites: ["https://shop.example.com:8443"], domains: [], scopes: [] }, P],
  ["a new one in a workspace takes nothing away", [], { sites: [SHOP], domains: [], scopes: [] }, W],
  ["one that is allowed there already gets another website", [entry("own", [proj("p1")])], { sites: [SHOP, MAIL], domains: [], scopes: [proj("p1")] }, P],
  ["one of a project goes on to the workspace", [entry("own", [proj("p1")])], { sites: [SHOP], domains: [], scopes: [proj("p1")] }, W],
  ["one that counts in the workspace already", [entry("own", [proj("p1"), ws("w1")])], { sites: [MAIL], domains: [], scopes: [proj("p1"), ws("w1")] }, W],
];
export const placeCases = () => ({
  hint: "What a workspace or a project shows of the vault. Written by vault-place-cases.mjs beside it; every client reproduces `sections` and `rest` from `entries` and `place`, `then` from `scopes`, `place` and `on`, and `cost` from `entries`, `login` and `place`.",
  forms: FORMS.map(([name, entries, login, place]) => ({ name, entries, login, place, cost: costOf(entries, login, place) })),
  switches: SWITCHES.map(([scopes, place, on]) => ({ scopes, place, on, then: switched(scopes, place, on) })),
  cases: CASES.map(([name, entries, places]) => ({ name, entries, views: places.map((place) => ({ place, sections: loginsAt(entries, place), rest: restAt(entries, place) })) })),
});

if (process.argv[1] === fileURLToPath(import.meta.url)) console.log(JSON.stringify(placeCases(), null, 1));
