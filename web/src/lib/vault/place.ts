// The logins of the vault as a workspace or a project sees them: which sections there are, what stands in them, what can be added, and what a switch
// makes of the places of a login. Pure. The reference, with what each word means, is the gateway's `vault-place-cases.mjs`; web/test/vault-place.test.mjs
// holds this file to the cases it writes, as iOS and the desktop app are held.
import { SCOPE_KINDS, type ScopeKind } from "./contract.js";
import type { Entry, Refused, Scope } from "./requests.js";

/** `workspaceId`: of the project; null while it is not known. */
export type Place = { kind: "project"; id: string; workspaceId: string | null } | { kind: "workspace"; id: string };
export type PlaceRow = {
  id: string; wider: ScopeKind[]; last: boolean;
  /** Its websites for which the login of a narrower section counts, and the narrowest section that has one. */
  displaced: string[]; by: ScopeKind | null;
  standing: boolean; refused: Refused | null;
};
/** `switches`: only in the narrowest; what comes from further out is changed at the login itself. */
export type PlaceSection = { kind: ScopeKind; switches: boolean; rows: PlaceRow[] };
/** What of an entry this file looks at. */
export type Placed = Pick<Entry, "id" | "sites" | "hasPassword" | "hasTotp" | "scopes" | "standing" | "rejectedAt" | "rejectedPurpose"> & { domains?: string[] };

const answers = (e: Placed): string[] => [...(e.hasPassword ? ["password"] : []), ...(e.hasTotp ? ["code"] : [])];
export const scopeOf = ({ kind, id }: Place): { kind: Place["kind"]; id: string } => ({ kind, id });

export function loginsAt(entries: Placed[], place: Place): PlaceSection[] {
  const ids: Record<ScopeKind, string | null> = { project: place.kind === "project" ? place.id : null, workspace: place.kind === "project" ? place.workspaceId : place.id, all: "" };
  const kinds = SCOPE_KINDS.slice(SCOPE_KINDS.indexOf(place.kind));
  const placed = entries.map((e) => ({ e, held: kinds.filter((kind) => ids[kind] !== null && e.scopes.some((s) => s.kind === kind && s.id === ids[kind])) })).filter((x) => x.held.length > 0);
  const displaced = ({ e, held }: (typeof placed)[number]) => {
    const narrower = placed.filter((x) => kinds.indexOf(x.held[0]) < kinds.indexOf(held[0])), can = answers(e);
    const at = (site: string, what: string) => narrower.filter((x) => x.e.sites.includes(site) && answers(x.e).includes(what));
    const sites = e.sites.filter((site) => can.length > 0 && can.every((what) => at(site, what).length > 0));
    return { displaced: sites, by: kinds.find((kind) => sites.some((site) => can.some((what) => at(site, what).some((x) => x.held[0] === kind)))) ?? null };
  };
  return kinds.map((kind) => ({
    kind, switches: kind === place.kind,
    rows: placed.filter((x) => x.held[0] === kind).map((x) => ({
      id: x.e.id, wider: x.held.slice(1), last: x.e.scopes.length === 1, ...displaced(x), standing: x.e.standing, refused: x.e.rejectedAt === null ? null : x.e.rejectedPurpose ?? "login",
    })),
  }));
}

/** The logins that answer a form at `origin`, by the gateway's rule (server/gateway/vault-grants.js candidatesFor): project before workspace before everywhere; several of the nearest kind are
 *  left to the person. `code`: a one-time code is asked for. */
export function candidatesAt<E extends Placed>(entries: E[], { origin, projectId, workspaceId, code = false }: { origin: string; projectId: string | null; workspaceId: string | null; code?: boolean }): E[] {
  const fits = entries.filter((e) => e.sites.includes(origin) && (code ? e.hasTotp : e.hasPassword)), ids: Record<ScopeKind, string | null> = { project: projectId, workspace: workspaceId, all: "" };
  for (const kind of SCOPE_KINDS) {
    const level = ids[kind] === null ? [] : fits.filter((e) => e.scopes.some((s) => s.kind === kind && s.id === ids[kind]));
    if (level.length) return level;
  }
  return [];
}

const hostOf = (site: string): string => new URL(site).hostname;
/** A name and every name above it, the longest first. */
const upwards = (name: string): string[] => name.split(".").map((_, i, all) => all.slice(i).join("."));
/** The end two hosts share when they look like one website; null for an address and a bare name. */
const endOf = (host: string): string | null => { const end = host.split(".").slice(-2).join("."); return /\.(?=.*[a-z])[a-z0-9-]+$/.test(end) ? end : null; };
/** Where agents have to sign in once more, by the names of the websites; `maybe`: nobody here can tell. */
export type Cost = { again: string[]; maybe: string[] };
/** A login as it will stand; `scopes`: where it is allowed so far. */
type Costing = Pick<Placed, "sites" | "scopes" | "domains">;

/** What a place has already: the names the vault has learned, those of its own websites, every name above one of them, and the ends of its hosts whose name nobody knows. */
function groundOf(entries: Placed[], place: Pick<Scope, "kind" | "id">) {
  const known = new Set(entries.flatMap((e) => e.domains ?? [])), own = new Set<string>(), above = new Set<string>(), loose = new Set<string | null>();
  const here = entries.filter((e) => e.scopes.some((s) => (s.kind === place.kind && s.id === place.id) || (place.kind === "workspace" && s.kind === "all")));
  for (const host of here.flatMap((e) => [...e.sites.map(hostOf), ...(e.domains ?? [])])) {
    const name = upwards(host).find((n) => known.has(n));
    own.add(name ?? host);
    for (const n of upwards(name ?? host)) above.add(n);
    if (!name && endOf(host)) loose.add(endOf(host));
  }
  return { known, own, above, loose };
}
function costAt({ known, own, above, loose }: ReturnType<typeof groundOf>, { sites, domains = [], scopes }: Costing, place: Pick<Scope, "kind" | "id">): Cost {
  const cost: Cost = { again: [], maybe: [] }, hosts = [...new Set(sites.map(hostOf))];
  if (place.kind === "workspace" && (!scopes.some((s) => s.kind === "project") || scopes.some((s) => s.kind === "workspace" && s.id === place.id))) return cost;
  for (const host of [...hosts, ...new Set(domains.filter((d) => !hosts.some((h) => upwards(h).includes(d))))]) {
    const name = upwards(host).find((n) => known.has(n) || domains.includes(n));
    if (above.has(name ?? host) || upwards(name ?? host).some((n) => own.has(n))) continue;
    (!name && loose.has(endOf(host)) ? cost.maybe : cost.again).push(host);
  }
  return cost;
}
/** What it costs to allow `login` at a place. In a project the cookies of its websites become the project's own; in a workspace a login that was a project's
 *  so far starts signed out. */
export const costOf = (entries: Placed[], login: Costing, place: Pick<Scope, "kind" | "id">): Cost => costAt(groundOf(entries, place), login, place);

/** The logins that do not count here, each with its cost. */
export function restAt(entries: Placed[], place: Place): ({ id: string } & Cost)[] {
  const here = new Set(loginsAt(entries, place).flatMap((s) => s.rows.map((r) => r.id))), ground = groundOf(entries, place);
  return entries.filter((e) => !here.has(e.id)).map((e) => ({ id: e.id, ...costAt(ground, e, place) }));
}

/** `scopes` after the switch of a place: every other place stays. The same list where nothing changes, `[]` where it was the last one. */
export function switched(scopes: Scope[], { kind, id }: Pick<Scope, "kind" | "id">, on: boolean): Scope[] {
  const others = scopes.filter((s) => s.kind !== kind || s.id !== id);
  if (on) return others.length < scopes.length ? scopes : [...scopes, { kind, id }];
  return others.length < scopes.length ? others : scopes;
}
