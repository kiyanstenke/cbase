// The requests to `/gw/vault` and the forms of their answers (sheet: server/gateway/vault-contract.js, ROUTES and VIEWS). Numbers a
// decision hangs on (key generation, revision, epoch) are never guessed: an answer without them is no answer.
import { api } from "./ask.js";
import {
  FILL_FIELDS, GATEWAY_OUTCOMES, KEY_STATES, LIMITS, OUTCOMES, PASSWORD_WRAP_STATES, PURPOSES, SCOPE_KINDS, type FillField, type KeyState, type Purpose, type PasswordState, type ScopeKind,
} from "./contract.js";

export type Scope = { kind: ScopeKind; id: string };
export type Entry = {
  id: string; rev: number; /** Counts the changes of `scopes` and the standing permission, which leave `rev` alone. */ accessRev: number; keyGen: number; sites: string[]; username: string; hasPassword: boolean; hasTotp: boolean; hasNote: boolean; cipher: string;
  scopes: Scope[]; domains: string[]; standing: boolean; standingTotp: boolean; rejectedAt: number | null; /** What the website refused then: the password or the one-time code. */ rejectedPurpose: Refused | null; createdAt: number | null; updatedAt: number | null;
};
export type Refused = "login" | "code";
export type Tombstone = { id: string; rev: number; deleted: true };
/** A device or a passkey that opens the vault. */
export type WayIn = {
  id: string; kind: "device" | "passkey"; keyGen: number; cipher: string; label: string; createdAt: number | null; lastUsedAt: number | null;
  platform: string; credentialId: string; prfSalt: string; rpId: string;
};
export type PasswordWay = { state: PasswordState; id: string | null; keyGen: number | null; salt: string | null; iterations: number | null };
export type OldClient = { client: string | null; lastSeen: number | null };
type Base = { userId: string; needsNewPassword: boolean; key: KeyState | null; oldClients: OldClient[] };
export type VaultAnswer = Base & ({ exists: false } | {
  exists: true; epoch: string; keyGen: number; revision: number; password: PasswordWay; waysIn: WayIn[]; full: boolean; entries: (Entry | Tombstone)[];
});
export type LogRow = {
  id: number; at: number | null; kind: string; entryId: string | null; site: string | null; username: string | null; chatId: string | null; agentId: string | null; device: string | null;
  purpose: string | null; standing: boolean; outcome: string | null; count: number | null;
};

// Every answer is checked where it comes in: a string is a string of a sensible length, a website an origin, a kind one we know. What does not
// fit is an error and is never drawn: a server that lies must not choose what stands here.
class Unfit extends Error { constructor(what: string) { super(`Not an answer of the vault: ${what}`); this.name = "Unfit"; } }
const bad = (what: string): never => { throw new Unfit(what); };
const obj = (x: unknown): Record<string, unknown> => (x && typeof x === "object" && !Array.isArray(x) ? (x as Record<string, unknown>) : {});
const list = (x: unknown, what: string, max = 20_000): unknown[] => (x === undefined || x === null ? [] : Array.isArray(x) && x.length <= max ? x : bad(what));
const str = (x: unknown, what: string, max: number = LIMITS.site): string => (x === undefined || x === null ? "" : typeof x === "string" && x.length <= max ? x : bad(what));
const strOr = (x: unknown, what: string, max?: number): string | null => (x === undefined || x === null ? null : str(x, what, max));
const count = (x: unknown, what: string): number | null => (x === undefined || x === null ? null : typeof x === "number" && Number.isFinite(x) && x >= 0 ? x : bad(what));
/** A moment, as far as a date can go: beyond it every formatter throws or writes nonsense. */
const time = (x: unknown, what: string): number | null => { const n = count(x, what); return n === null || n <= 8.64e15 ? n : bad(what); };
/** Each id once: the second of two would be drawn, chosen or replaced in place of the first. */
const once = <T>(all: T[], id: (x: T) => string, what: string): T[] => (new Set(all.map(id)).size === all.length ? all : bad(what));
const flag = (x: unknown, what: string): boolean => (x === undefined || x === null ? false : typeof x === "boolean" ? x : bad(what));
const one = <T extends string>(all: readonly T[], x: unknown, what: string): T => (all.includes(x as T) ? (x as T) : bad(what));
const must = (x: string, what: string): string => x || bad(what);
const whole = (x: unknown, what: string): number => (Number.isSafeInteger(x) && (x as number) >= 0 ? (x as number) : bad(what));
const originIn = (x: unknown, what: string): string => {
  try { const u = new URL(str(x, what)); if ((u.protocol === "https:" || u.protocol === "http:") && u.origin === x) return u.origin; } catch { /* below */ }
  return bad(what);
};

/** When the website last refused a login, and what of it. */
const refusal = (r: Record<string, unknown>, at: string): { rejectedAt: number | null; rejectedPurpose: Refused | null } => {
  const rejectedAt = time(r.rejectedAt, `${at}rejectedAt`);
  return { rejectedAt, rejectedPurpose: rejectedAt === null ? null : one(["login", "code"] as const, r.rejectedPurpose ?? "login", `${at}rejectedPurpose`) };
};

export function normEntry(raw: unknown): Entry {
  const r = obj(raw), hasPassword = flag(r.hasPassword, "hasPassword"), hasTotp = flag(r.hasTotp, "hasTotp"), standing = flag(r.standing, "standing"), standingTotp = flag(r.standingTotp, "standingTotp");
  // A permission for something that is not there, or for the code alone, is no permission a person ever gave.
  if ((standing && !hasPassword) || (standingTotp && (!standing || !hasTotp))) return bad("standing");
  return {
    id: must(str(r.id, "id"), "id"), rev: whole(r.rev, "rev"), accessRev: whole(r.accessRev, "accessRev"), keyGen: whole(r.keyGen, "keyGen"), sites: list(r.sites, "sites", LIMITS.sites).map((x) => originIn(x, "sites")), username: str(r.username, "username", 2 * LIMITS.username),
    hasPassword, hasTotp, hasNote: flag(r.hasNote, "hasNote"), cipher: str(r.cipher, "cipher", LIMITS.cipher),
    scopes: list(r.scopes, "scopes", LIMITS.scopes).map(obj).map((x) => ({ kind: one(SCOPE_KINDS, x.kind, "scopes.kind"), id: str(x.id, "scopes.id") })),
    domains: list(r.domains, "domains", 100).map((x) => str(x, "domains")), standing, standingTotp,
    ...refusal(r, ""), createdAt: time(r.createdAt, "createdAt"), updatedAt: time(r.updatedAt, "updatedAt"),
  };
}
/** The login in an answer to a change: the one that was asked for, in a state that can follow the one it was made from. Anything else is no
 *  answer, and it is looked up what the server really did. `cipher`: what was written with it, one revision on. */
export function answeredEntry(raw: unknown, asked: { id: string; rev: number; accessRev?: number }, cipher: string | null = null): Entry {
  const e = normEntry(raw), rev = cipher === null ? e.rev >= asked.rev : e.rev === asked.rev + 1 && e.cipher === cipher;
  return e.id === asked.id && rev && e.accessRev >= (asked.accessRev ?? 0) ? e : bad("entry");
}
/** The logins of a batch, each once and new. */
export function answeredBatch(raw: unknown, ids: string[]): Entry[] {
  const all = once(list(raw, "entries").map(normEntry), (e) => e.id, "entries.id");
  return all.length === ids.length && all.every((e) => ids.includes(e.id) && e.rev === 1) ? all : bad("entries");
}
export const normEntryOrTombstone = (raw: unknown): Entry | Tombstone => {
  const r = obj(raw);
  return r.deleted === true ? { id: must(str(r.id, "id"), "id"), rev: whole(r.rev, "rev"), deleted: true } : normEntry(raw);
};
export function normVault(raw: unknown): VaultAnswer {
  const r = obj(raw), standing = obj(r.standing), p = obj(r.password);
  const base: Base = {
    userId: must(str(r.userId, "userId"), "userId"), needsNewPassword: flag(r.needsNewPassword, "needsNewPassword"), key: standing.key === undefined || standing.key === null ? null : one(KEY_STATES, standing.key, "standing.key"),
    oldClients: list(r.oldClients, "oldClients", 200).map(obj).map((c) => ({ client: strOr(c.client, "oldClients.client"), lastSeen: time(c.lastSeen, "oldClients.lastSeen") })),
  };
  if (r.exists === false) return { ...base, exists: false };
  if (r.exists !== true) return bad("exists");
  return {
    ...base, exists: true, epoch: must(str(r.epoch, "epoch"), "epoch"), keyGen: whole(r.keyGen, "keyGen"), revision: whole(r.revision, "revision"),
    password: { state: one(PASSWORD_WRAP_STATES, p.state, "password.state"), id: strOr(p.id, "password.id"), keyGen: count(p.keyGen, "password.keyGen"), salt: strOr(p.salt, "password.salt"), iterations: count(p.iterations, "password.iterations") },
    waysIn: once(list(r.wraps, "wraps", 200).map(obj).map((w) => ({
      id: str(w.id, "wraps.id"), kind: one(["device", "passkey"] as const, w.kind, "wraps.kind"), keyGen: whole(w.keyGen, "wraps.keyGen"), cipher: str(w.cipher, "wraps.cipher", LIMITS.cipher), label: str(w.label, "wraps.label"),
      createdAt: time(w.createdAt, "wraps.createdAt"), lastUsedAt: time(w.lastUsedAt, "wraps.lastUsedAt"),
      platform: str(w.platform, "wraps.platform"), credentialId: str(w.credentialId, "wraps.credentialId", 4096), prfSalt: str(w.prfSalt, "wraps.prfSalt"), rpId: str(w.rpId, "wraps.rpId"),
    })), (w) => w.id, "wraps.id"),
    // Without the field nobody said that it is only a part: then it is the whole.
    full: r.full !== false, entries: once(list(r.entries, "entries").map(normEntryOrTombstone), (e) => e.id, "entries.id"),
  };
}

export const readVault = async (since: { revision: number; epoch: string } | null): Promise<VaultAnswer> =>
  normVault(await api("/gw/vault" + (since ? `?since=${since.revision}&epoch=${encodeURIComponent(since.epoch)}` : ""), { cache: "no-store" }));

/** The log, newest first; `before`: the row to go on from. */
export async function readLog(before: number | null, limit: number): Promise<LogRow[]> {
  const r = obj(await api(`/gw/vault/log?limit=${limit}${before === null ? "" : `&before=${before}`}`, { cache: "no-store" }));
  return list(r.rows, "rows").map(obj).map((x) => ({
    id: whole(x.id, "rows.id"), at: time(x.at, "rows.at"), kind: str(x.kind, "rows.kind"), entryId: strOr(x.entryId, "rows.entryId"), site: x.site === null || x.site === undefined ? null : originIn(x.site, "rows.site"),
    username: strOr(x.username, "rows.username", 2 * LIMITS.username), chatId: strOr(x.chatId, "rows.chatId"), agentId: strOr(x.agentId, "rows.agentId"), device: strOr(x.device, "rows.device"),
    purpose: strOr(x.purpose, "rows.purpose"), standing: flag(x.standing, "rows.standing"), outcome: strOr(x.outcome, "rows.outcome"), count: count(x.count, "rows.count"),
  }));
}

/** An account the gateway found for a waiting sign-in. What is shown and sealed comes from this browser's own list, by `entryId`. */
export type Candidate = { entryId: string; rejectedAt: number | null; rejectedPurpose: Refused | null };
/** A waiting sign-in, opened: what the browser of the agent shows NOW, and the approval for one value. */
export type Opened = {
  grant: { id: string; nonce: string };
  request: { requestId: string; purpose: Purpose; origin: string; topOrigin: string; workspaceId: string | null; projectId: string | null; fields: FillField[]; publicKey: string };
  candidates: Candidate[];
};
/** The contract's rule for what may be asked, checked again: a code stands alone, `code` asks for nothing else, `login` never for one, and
 *  nothing twice. Otherwise a password could be sent under the heading of a code. */
function fieldsOf(raw: unknown, purpose: Purpose): FillField[] {
  const asked = list(raw, "fields", FILL_FIELDS.length), fields = FILL_FIELDS.filter((f) => asked.includes(f)), code = fields.includes("code");
  if (!fields.length || fields.length !== asked.length || (code && fields.length > 1) || (purpose === "code" && !code) || (purpose === "login" && code)) return bad("fields");
  return fields;
}
export function normOpened(raw: unknown, requestId: string): Opened {
  const r = obj(raw), g = obj(r.grant), q = obj(r.request), purpose = one(PURPOSES, q.purpose, "purpose");
  if (q.requestId !== requestId) return bad("requestId");
  return {
    grant: { id: must(str(g.id, "grant.id"), "grant.id"), nonce: must(str(g.nonce, "grant.nonce"), "grant.nonce") },
    request: {
      requestId, purpose, origin: originIn(q.origin, "origin"), topOrigin: originIn(q.topOrigin, "topOrigin"),
      workspaceId: strOr(q.workspaceId, "workspaceId"), projectId: strOr(q.projectId, "projectId"), fields: fieldsOf(q.fields, purpose), publicKey: must(str(q.publicKey, "publicKey"), "publicKey"),
    },
    candidates: once(list(r.candidates, "candidates", LIMITS.entries).map(obj).map((c) => ({ entryId: must(str(c.entryId, "candidates.entryId"), "candidates.entryId"), ...refusal(c, "candidates.") })), (c) => c.entryId, "candidates.entryId"),
  };
}
export const openRequest = async (requestId: string): Promise<Opened> => normOpened(await api(`/gw/vault/requests/${encodeURIComponent(requestId)}/open`, { method: "POST", body: "{}" }), requestId);
export const declineRequest = async (requestId: string): Promise<void> => { await api(`/gw/vault/requests/${encodeURIComponent(requestId)}/decline`, { method: "POST", body: "{}" }); };
/** What became of an approval; null = it was never used. */
export async function readOutcome(grantId: string): Promise<string | null> {
  const { outcome } = obj(await api(`/gw/vault/grants/${encodeURIComponent(grantId)}`, { cache: "no-store" }));
  return outcome === null ? null : one([...OUTCOMES, ...GATEWAY_OUTCOMES], outcome, "outcome");
}
