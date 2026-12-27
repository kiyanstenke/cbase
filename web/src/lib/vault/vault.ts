// The vault as this page has it: the list the server keeps (websites, user names, ciphertexts) and, while it is open, the vault key.
// One object per page (`vault`), read by React through `useVault` (use-vault.ts).
//
// The key lives in `key` and nowhere else. It is overwritten by `lock()`: when the page of the logins closes, after IDLE_MS (by the clock)
// without a hand on it, when the vault got another key or was set up anew elsewhere, and after a sign-out. Whatever computes with it takes a copy for
// that one step and overwrites it afterwards, so a lock in the middle never encrypts anything with an overwritten key.
//
// Requests run one after the other: an older list never lands on a newer change. What this browser remembers of the vault (memory.ts)
// decides whether it opens at all. Guards: web/test/vault-flows.test.mjs (against the real gateway), vault-client.test.mjs.
import { api } from "./ask.js";
import { newId, randomBytes, wipe, type Bytes } from "./bytes.js";
import { FORMAT, LIMITS, VAULT_HEADER } from "./contract.js";
import { newKdf, openAside, openEntry, openWrap, passwordForm, passwordKeys, printOf, sealAside, sealEntry, sealWrap, vaultAuthOf, wayKey, type PasswordKeys, type Secret } from "./crypto.js";
import { codeOf, statusOf, unanswered, VaultFault } from "./fault.js";
import { switched } from "./place.js";
import { standingSite } from "./sites.js";
import { memory, type Judgement, type Memory } from "./memory.js";
import { askPasskey, hostHere, makePasskey } from "./passkey.js";
import {
  answeredBatch, answeredEntry, putNever, readVault, type Aside, type Entry, type OldClient, type PasswordWay, type Scope, type Tombstone, type VaultAnswer, type WayIn,
} from "./requests.js";
import { signIn, startAgain, startSignIn } from "./sign-in.js";
import type { KeyState } from "./contract.js";

export const IDLE_MS = 2 * 60_000;

type Known = { userId: string; needsNewPassword: boolean; key: KeyState | null; oldClients: OldClient[] };
/** `old`: a server from before 0.16, it has no vault. `none.gone`: this browser knew a vault here. `judgement`: see memory.ts. */
export type VaultState =
  | { is: "old" }
  | ({ is: "none"; gone: boolean } & Known)
  | ({ is: "there"; epoch: string; keyGen: number; revision: number; password: PasswordWay; waysIn: WayIn[]; entries: Entry[]; never: string[] | null; placesByState: boolean; aside: Aside[] | null; judgement: Judgement } & Known);
export type There = Extract<VaultState, { is: "there" }>;
export type VaultView = { state: VaultState | null; /** Why the last read failed, null after one that went well (texts.ts has the sentence). */ failure: unknown; open: boolean };

/** What a form holds. `rev` 0 = new, otherwise it and `accessRev` are those of the login the form stands on: another one on the server refuses
 *  the change. `id` stays the same over every try, so a lost answer never makes a second entry. `standing`: null =
 *  no standing permission, otherwise whether it takes the code along. */
export type Draft = { id: string; rev: number; accessRev?: number; sites: string[]; username: string; secret: Secret; scopes: Scope[]; standing: { totp: boolean } | null };
/** `id`: made once per row of a file, so that a row whose answer was lost is recognised when the import goes on. */
export type ImportRow = { id: string; sites: string[]; username: string; secret: Secret };
/** What a login holds, to compare a file with. */
export type HeldLogin = { id: string; sites: string[]; username: string; secret: Secret };
/** What of a standing permission a change has ended: all of it, the one-time code in it, nothing. */
export type Ends = "all" | "code" | null;
/** `standingFailed`: standing permission is on, but the server could not keep its copy (its key file is missing). `ended`: the server had one,
 *  or one with the code, and the change did not bring it along. The person is told, unless it was their wish. */
export type Written = { standingFailed: boolean; ended: Ends };
/** What of a file could not be added because the login holds something else there by now, and what of its standing permission ended. */
export type Completed = { left: ("password" | "site" | "code" | "note")[]; ended: Ends };

/** Refusals that say: what this page shows is not what the server has. The new state is read before the refusal is told. */
const OUTDATED = new Set(["VAULT_LOCKED", "KEY_GEN", "NO_VAULT", "NOT_FOUND", "REV", "VAULT_EXISTS", "ENTRY"]);
/** Sites as they are stored and bound: sorted, none twice. */
const sorted = (sites: string[]): string[] => [...new Set(sites)].sort();

export class Vault {
  private view: VaultView = { state: null, failure: null, open: false };
  private key: Bytes | null = null;
  private keyOf = { epoch: "", keyGen: 0 };
  private readonly listeners = new Set<() => void>();
  private queue: Promise<unknown> = Promise.resolve();
  private busy = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  /** The last hand on the page, by the clock: a timer stands still while the machine sleeps. */
  private touchedAt = 0;
  /** Counted up by every `lock()`: a key that was asked for before and arrives after it is not taken (`adoptUnlessLocked`). */
  private locks = 0;
  /** Whose vault this page shows. It belongs to one account for as long as it stands; another one starts with a page of its own. */
  private owner: string | null = null;
  /** The name they are signed in with (`signedInAs`). */
  private name: string | null = null;
  /** The newest state of every login this page has seen, and of the ones deleted here. */
  private newest = new Map<string, { rev: number; accessRev: number; /** The revision of the list or of the own change it was seen in. */ at: number; gone?: true }>();
  private newestOf = ""; // the epoch
  /** A vault that calls itself the known one and opens with another key: until the person has said yes to it. */
  private strange: { epoch: string; keyGen: number } | null = null;
  /** The count of `lock()` a copy of the key was taken at. */
  private readonly takenAt = new WeakMap<Bytes, number>();
  /** Per login the last try nobody answered: found again on the server it is no change of somebody else. `before`: the login it was made from. */
  private readonly lost = new Map<string, { cipher: string; before: Entry | undefined; scopes: Scope[]; standing: { totp: boolean } | null }>();
  constructor(private readonly known: Memory = memory) {}

  // ── For the page ──
  /** From the gate, before anything is read. */
  readonly signedInAs = (name: string): void => { this.name = name; };
  readonly subscribe = (f: () => void): (() => void) => { this.listeners.add(f); return () => { this.listeners.delete(f); }; };
  readonly snapshot = (): VaultView => this.view;
  private show(change: Partial<VaultView>): void { this.view = { ...this.view, ...change }; for (const f of this.listeners) f(); }
  private get there(): There {
    const s = this.view.state;
    if (s?.is !== "there") throw new VaultFault("LOCKED");
    return s;
  }

  // ── The list ──
  private serial<T>(work: () => Promise<T>): Promise<T> {
    const run = this.queue.then(work, work);
    this.queue = run.catch(() => {});
    return run;
  }
  /** Reads what changed. Never throws: the failure stands in the view. */
  readonly load = async (): Promise<void> => { await this.serial(() => this.fetchState()).catch((e: unknown) => this.show({ failure: e })); };
  private async fetchState(): Promise<void> {
    const s = this.view.state;
    let a: VaultAnswer;
    try { a = await readVault(s?.is === "there" && s.judgement !== "other" ? { revision: s.revision, epoch: s.epoch } : null); } catch (e) {
      if (statusOf(e) !== 404) throw e;
      this.close();
      return this.show({ state: { is: "old" }, failure: null });
    }
    this.take(a);
  }
  /** After a step that is done: a list that cannot be read now is something to show, not a failure of the step. */
  private async refresh(): Promise<void> { await this.fetchState().catch((e: unknown) => this.show({ failure: e })); }
  private take(a: VaultAnswer): void {
    const prior = this.view.state;
    this.owner ??= a.userId;
    if (this.owner !== a.userId) {
      // Somebody else signed in at this address, in another tab: nothing of the one is shown to or stored with the other.
      this.lock(); // whatever is on its way with the former one's key is over, too
      return this.show({ state: null, failure: new VaultFault("OTHER_ACCOUNT") });
    }
    const known: Known = { userId: a.userId, needsNewPassword: a.needsNewPassword, key: a.key, oldClients: a.oldClients };
    if (!a.exists) {
      this.close();
      return this.show({ state: { is: "none", gone: this.known.seen(a.userId) !== null || this.known.isForeign(a.userId, this.name), ...known }, failure: null });
    }
    const held = !a.full && prior?.is === "there" && prior.epoch === a.epoch ? prior.entries : [], entries = merged(held, a.entries);
    let judgement = this.known.judge(a.userId, a, this.name);
    if (this.strange && this.strange.epoch === a.epoch && this.strange.keyGen === a.keyGen) judgement = "other";
    if (judgement === "ok" && this.wentBack(a, entries)) judgement = "older";
    if (judgement === "ok") { this.known.raise(a.userId, a, this.name); this.saw(a, entries); }
    if (this.key && (judgement === "other" || judgement === "oldKey" || this.keyOf.epoch !== a.epoch || this.keyOf.keyGen !== a.keyGen)) this.close();
    this.known.sawStanding(a.userId, a.entries);
    this.show({ state: { is: "there", epoch: a.epoch, keyGen: a.keyGen, revision: a.revision, password: a.password, waysIn: a.waysIn, entries, never: a.never, placesByState: a.placesByState, aside: a.aside, judgement, ...known }, failure: null });
  }
  /** An older state under a revision that says nothing of it: a login in an earlier state than this page has seen or written, one that is missing
   *  without having been deleted, or one deleted here that is back. */
  private wentBack(a: Extract<VaultAnswer, { exists: true }>, entries: Entry[]): boolean {
    if (this.newestOf !== a.epoch) return false;
    const now = new Map(entries.map((e) => [e.id, e])), ended = new Set(a.entries.filter((e) => "deleted" in e).map((e) => e.id));
    return [...this.newest].some(([id, n]) => {
      const e = now.get(id);
      return e ? e.rev < n.rev || e.accessRev < n.accessRev : !n.gone && !ended.has(id) && !(a.full && a.revision > n.at);
    });
  }
  private saw(list: { epoch: string; revision: number }, entries: Entry[]): void {
    const gone = this.newestOf === list.epoch ? [...this.newest].filter(([, n]) => n.gone) : [];
    this.newest = new Map([...gone, ...entries.map((e) => [e.id, { rev: e.rev, accessRev: e.accessRev, at: list.revision }] as const)]);
    this.newestOf = list.epoch;
  }
  /** The answer to a change of one's own. The revision moves on only if nothing else happened in between: otherwise the next read has to
   *  bring that, too. */
  private takeChange(entries: (Entry | Tombstone)[], revision: unknown): void {
    const s = this.view.state;
    if (s?.is !== "there") return;
    const next = Number.isSafeInteger(revision) ? (revision as number) : s.revision;
    this.known.raise(s.userId, { epoch: s.epoch, keyGen: s.keyGen, revision: next });
    this.known.sawStanding(s.userId, entries);
    for (const e of entries) {
      const n = this.newest.get(e.id);
      if ("deleted" in e) this.newest.set(e.id, { rev: e.rev, accessRev: 0, at: next, gone: true });
      else this.newest.set(e.id, { rev: Math.max(e.rev, n?.rev ?? 0), accessRev: Math.max(e.accessRev, n?.accessRev ?? 0), at: next });
    }
    this.show({ state: { ...s, entries: merged(s.entries, entries), revision: next === s.revision + 1 ? next : s.revision } });
  }
  /** The person has read that the server went back, or that the vault is another one, and goes on with what is there now. */
  readonly acceptState = (): void => {
    const s = this.view.state;
    if (s?.is !== "there" || (s.judgement !== "older" && s.judgement !== "other")) return;
    this.strange = null;
    this.known.replace(s.userId, { epoch: s.epoch, keyGen: s.keyGen, revision: s.revision }, this.name);
    this.saw(s, s.entries);
    this.show({ state: { ...s, judgement: "ok" } });
  };
  /** The person has read that the vault they knew is gone. What this browser knows about signing in to this server stays: otherwise a server
   *  could say "no vault" and be sent the readable password next. */
  readonly forgetVault = async (): Promise<void> => {
    const s = this.view.state;
    if (s?.is !== "none") return;
    this.lock();
    this.forgetIts(s.userId);
    await this.load();
  };
  /** What is remembered of the vault of this user, and of the one that was known under this name. */
  private forgetIts(userId: string | null, name = this.name): void {
    for (const u of [userId, this.known.vaultOf(name)]) if (u !== null) this.known.forgetVault(u);
  }
  /** The deliberate step after a backup was restored on purpose. */
  readonly forgetServer = async (): Promise<void> => { this.lock(); this.known.forgetServer(); await this.load(); };

  // ── The key ──
  private adopt(key: Bytes, epoch: string, keyGen: number): void {
    wipe(this.key);
    this.key = key;
    this.keyOf = { epoch, keyGen };
    this.show({ open: true });
    this.stay();
  }
  /** The person left, closed it, or its time is over. */
  readonly lock = (): void => { this.locks++; this.close(); };
  /** Without the count: what the server says makes THIS key worthless, not one that is on its way. */
  private close(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    wipe(this.key);
    this.key = null;
    if (this.view.open) this.show({ open: false });
  }
  private stay(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.touchedAt = Date.now();
    this.timer = this.key ? setTimeout(() => (this.busy ? this.stay() : this.lock()), IDLE_MS) : null;
  }
  /** A hand on the page: the vault stays open for another IDLE_MS, unless they were over before it came. */
  readonly touch = (): void => { if (!this.wake()) this.stay(); };
  /** Closes the vault if its time ran out while no timer did (the machine slept). → whether it did. */
  readonly wake = (): boolean => {
    if (!this.key || this.busy || Math.abs(Date.now() - this.touchedAt) <= IDLE_MS) return false;
    this.lock();
    return true;
  };
  /** Runs with a copy of the key that is overwritten afterwards. */
  private async withKey<T>(work: (key: Bytes) => Promise<T>): Promise<T> {
    if (this.wake() || !this.key) throw new VaultFault("LOCKED");
    const own = this.key.slice();
    this.takenAt.set(own, this.locks);
    this.busy++;
    try { return await work(own); } finally { wipe(own); this.busy--; if (this.key) this.stay(); }
  }
  /** For a step that has waited for an answer and goes on with another request: `key` is its copy. What the person sent off before they left still
   *  goes out, but nothing follows it behind their back. */
  private stillOpen(key: Bytes): void { if (this.takenAt.get(key) !== this.locks) throw new VaultFault("LOCKED"); }
  private readonly header = async (key: Bytes) => ({ [VAULT_HEADER]: await vaultAuthOf(key) });
  /** A request that needs the open vault. After a refusal that says "yours is an old picture", and after a lost answer, the state is read
   *  before the failure is told: the caller sees there whether it is done after all. `read` checks the answer: one that does not fit what was
   *  asked says as little as none. */
  private async send<T = Record<string, unknown>>(method: string, path: string, body: unknown, key: Bytes, read: (a: Record<string, unknown>) => T = (a) => a as T): Promise<T> {
    try { return read(await api(`/gw/vault${path}`, { method, body: JSON.stringify(body ?? {}), headers: await this.header(key) })); } catch (e) {
      const code = codeOf(e);
      if (code === "VAULT_LOCKED") this.close();
      if (unanswered(e) || (code && OUTDATED.has(code))) await this.fetchState().catch(() => { /* the refusal is told */ });
      throw e;
    }
  }
  /** Nobody opens a vault this browser has doubts about. */
  private mayOpen(): There {
    const s = this.there;
    if (s.judgement === "oldKey") throw new VaultFault("OLD_KEY");
    if (s.judgement === "other") throw new VaultFault("OTHER_VAULT");
    return s;
  }
  private bound = (s: There, e: Pick<Entry, "id" | "rev" | "keyGen" | "sites" | "username">) => ({ userId: s.userId, entryId: e.id, keyGen: e.keyGen, rev: e.rev, sites: e.sites, username: e.username });

  // ── Ways in ──
  /** The passkeys that belong to this address. */
  readonly passkeysHere = (): WayIn[] => { const s = this.view.state; return s?.is === "there" ? s.waysIn.filter((w) => w.kind === "passkey" && w.rpId === hostHere()) : []; };
  readonly openWithPasskey = async (): Promise<void> => {
    const at = this.locks, s = this.mayOpen(), here = this.passkeysHere();
    const { credentialId, secret } = await askPasskey(here);
    const way = here.find((w) => w.credentialId === credentialId);
    const by = await wayKey("passkey", secret);
    wipe(secret);
    const key = way ? await openWrap(by, way.cipher, { kind: "passkey", userId: s.userId, wrapId: way.id, keyGen: way.keyGen }) : null;
    wipe(by);
    if (!key || !way || way.keyGen !== s.keyGen) { wipe(key); throw new VaultFault("WRAP"); }
    await this.recognise(key, s);
    this.adoptUnlessLocked(at, key, s);
    // Says when this passkey was last used — and is the first request with the key: a refusal means that it is not the vault's.
    await this.withKey((k) => this.serial(() => this.send("POST", `/wraps/${way.id}/used`, {}, k))).catch((e: unknown) => { if (!unanswered(e)) throw e; });
    await this.load();
  };
  /** Epoch, generation and revision are the server's to repeat, the key is not: a vault it made itself, around a password it has learned, opens
   *  with another one. Nothing is opened with that, and nothing written. */
  private async recognise(key: Bytes, s: There): Promise<void> {
    if (this.known.knowsKey(s.userId, s, await printOf(key))) return;
    wipe(key);
    this.strange = { epoch: s.epoch, keyGen: s.keyGen };
    const now = this.view.state;
    if (now?.is === "there") this.show({ state: { ...now, judgement: "other" } });
    throw new VaultFault("OTHER_VAULT");
  }
  /** The page may have been left, or the vault closed, while the person was asked: then the answer opens nothing any more. */
  private adoptUnlessLocked(at: number, key: Bytes, s: Pick<There, "epoch" | "keyGen">): void {
    if (this.locks !== at) { wipe(key); throw new VaultFault("LOCKED"); }
    const now = this.view.state;
    if (now?.is !== "there" || now.epoch !== s.epoch || now.keyGen !== s.keyGen) { wipe(key); throw refusal("KEY_GEN"); } // another key meanwhile
    this.adopt(key, s.epoch, s.keyGen);
  }
  /** The vault key behind the password wrap; `password` is the one the wrap was made with (`password.state` "former": the one from before
   *  the admin's reset). The caller overwrites the key. */
  private async keyByPassword(password: string): Promise<{ key: Bytes; s: There }> {
    const s = this.mayOpen(), p = s.password;
    if (p.state === "locked") throw Object.assign(new Error("VAULT_KEY"), { code: "VAULT_KEY" });
    if (p.state === "none" || !p.salt || !p.iterations) throw new VaultFault("PASSKEY_NONE");
    const keys = await passwordKeys(password, { salt: p.salt, iterations: p.iterations });
    try {
      const w = await this.serial(() => api<{ id: string; keyGen: number; cipher: string }>("/gw/vault/password-wrap", { method: "POST", body: JSON.stringify({ proof: keys.proof }) }));
      const key = w.keyGen === s.keyGen ? await openWrap(keys.kek, String(w.cipher), { kind: "password", userId: s.userId, wrapId: String(w.id), keyGen: w.keyGen }) : null;
      if (!key) throw new VaultFault("WRAP");
      await this.recognise(key, s);
      return { key, s };
    } finally { wipe(keys.kek); }
  }
  /** Hands a sealed value of an entry to the sign-in that waits for it (login-flow.ts). `confirmed`: whether the browser took it. */
  readonly approve = (grantId: string, entryId: string, sealed: string): Promise<{ confirmed: boolean }> =>
    this.withKey(async (key) => ({ confirmed: (await this.send("POST", `/grants/${grantId}/approve`, { entryId, sealed }, key)).confirmed === true }));
  /** Only on the way to a passkey, at set-up, and before an export where there is no passkey: this page is delivered by the server, so it asks for the password as rarely as it can. */
  readonly openWithPassword = async (password: string): Promise<void> => { const at = this.locks, { key, s } = await this.keyByPassword(password); this.adoptUnlessLocked(at, key, s); };
  readonly addPasskey = (label: string, username: string): Promise<void> => this.withKey(async (key) => {
    const s = this.mayOpen();
    const made = await makePasskey({ userId: s.userId, username, existing: this.passkeysHere() });
    const by = await wayKey("passkey", made.secret), id = newId();
    try {
      const cipher = await sealWrap(by, key, { kind: "passkey", userId: s.userId, wrapId: id, keyGen: s.keyGen });
      await this.serial(() => this.send("POST", "/wraps", { id, kind: "passkey", keyGen: s.keyGen, cipher, label, credentialId: made.credentialId, prfSalt: made.prfSalt, rpId: made.rpId }, key))
        .catch((e: unknown) => { if (!unanswered(e) || !this.hasWay(id)) throw e; });
    } finally { wipe(made.secret, by); }
    await this.load();
  });
  readonly removeWay = (id: string): Promise<void> => this.withKey(async (key) => {
    await this.serial(() => this.send("DELETE", `/wraps/${id}`, {}, key)).catch((e: unknown) => { if (!unanswered(e) || this.view.failure || this.hasWay(id)) throw e; });
    await this.load();
  });
  private hasWay(id: string): boolean { const s = this.view.state; return s?.is === "there" && s.waysIn.some((w) => w.id === id); }

  // ── Entries ──
  /** The values of one entry. UNREADABLE when they do not belong to what the list shows (website, user name, revision). */
  readonly read = (e: Entry): Promise<Secret> => this.withKey(async (key) => {
    const secret = await openEntry(key, e.cipher, this.bound(this.there, e));
    if (!secret) throw new VaultFault("UNREADABLE");
    return secret;
  });
  private async fields(key: Bytes, s: There, d: Pick<Draft, "id" | "rev" | "sites" | "username" | "secret" | "scopes">) {
    const sites = sorted(d.sites);
    const cipher = await sealEntry(key, d.secret, { userId: s.userId, entryId: d.id, keyGen: s.keyGen, rev: d.rev + 1, sites, username: d.username });
    if (cipher.length > LIMITS.cipher) throw Object.assign(new Error("TOO_LARGE"), { code: "TOO_LARGE" });
    return {
      rev: d.rev, keyGen: s.keyGen, sites, username: d.username, hasPassword: d.secret.password !== "", hasTotp: d.secret.totp !== null, hasNote: d.secret.note !== "", cipher, scopes: d.scopes,
    };
  }
  /** Writes an entry. The standing permission goes along: the server's copy is of ONE revision, without a new one it would end. After a refusal
   *  with code REV the list has the entry as it is now. */
  readonly save = (d: Draft): Promise<Written> => this.withKey((key) => this.serial(() => this.write(key, d)));
  private async write(key: Bytes, d: Draft): Promise<Written> {
    const standing = d.standing && d.secret.password && d.sites.some(standingSite) ? { password: d.secret.password, totp: d.standing.totp ? d.secret.totp : null } : null;
    let cipher = "", before: Entry | undefined, after: Entry, failed: boolean;
    try {
      // A readable password leaves this browser only for the state it was meant for: the server refuses another one, but would have seen it.
      if (standing && d.rev) { await this.fetchState(); this.stillOpen(key); this.standsOn(d); }
      const s = this.mayOpen();
      if (s.keyGen !== this.keyOf.keyGen || s.epoch !== this.keyOf.epoch) throw refusal("KEY_GEN");
      const body = { ...(await this.fields(key, s, d)), ...(d.rev ? { accessRev: d.accessRev } : {}), ...(standing ? { standing } : {}) };
      [before, cipher] = [this.entry(d.id), body.cipher];
      const a = await this.send("PUT", `/entries/${d.id}`, body, key, (x) => ({ entry: answeredEntry(x.entry, d, body.cipher), revision: x.revision, standing: x.standing }));
      after = a.entry;
      this.takeChange([after], a.revision);
      failed = a.standing === "VAULT_KEY";
    } catch (e) {
      const now = this.entry(d.id), lost = this.lost.get(d.id);
      // Written by an earlier try whose answer was lost, and nobody has touched it since: not somebody else's change. This one goes on top of it.
      if (codeOf(e) === "REV" && lost && now && now.rev > d.rev && now.cipher === lost.cipher && sameScopes(now.scopes, lost.scopes) && now.standing === !!lost.standing && now.standingTotp === !!lost.standing?.totp) return this.write(key, { ...d, rev: now.rev, accessRev: now.accessRev });
      if (!cipher || !unanswered(e)) throw e;
      // Lost answer: the ciphertext is ours and of this very try, so the list tells whether it was written.
      if (now?.cipher !== cipher) {
        this.lost.set(d.id, { cipher, before: this.replaced(d.id, before), scopes: d.scopes, standing: standing && { totp: !!standing.totp } });
        throw e;
      }
      after = now;
      failed = !!standing && !now.standing;
    }
    // What ended with this change, or with an earlier try of it that arrived without anybody here knowing.
    const old = this.replaced(d.id, before);
    this.lost.delete(d.id);
    this.known.switched(this.there.userId, d.id, standing && !failed ? (standing.totp ? "both" : "password") : null);
    return { standingFailed: failed, ended: old?.standing && !after.standing ? "all" : old?.standingTotp && !after.standingTotp ? "code" : null };
  }
  /** What a change really replaced: `e`, or what stood there before an earlier try of ours that turned out to have arrived as `e`. */
  private replaced(id: string, e: Entry | undefined): Entry | undefined {
    const lost = this.lost.get(id);
    return lost && lost.cipher === e?.cipher ? lost.before : e;
  }
  /** After a fresh read: whether the login is still the one a change was made from. */
  private standsOn(d: Pick<Draft, "id" | "rev" | "accessRev">): void {
    if (this.view.state?.is === "none") throw refusal("NO_VAULT");
    if (codeOf(this.view.failure) === "OTHER_ACCOUNT") throw this.view.failure;
    const now = this.entry(d.id);
    if (!now) throw refusal("NOT_FOUND");
    if (now.rev !== d.rev || now.accessRev !== d.accessRev) throw refusal("REV");
  }
  /** What another device has made of `b`, after a refusal that says so: null = the list shows nothing newer. An older state is never put together with
   *  what was typed: what the person had replaced long ago would be written once more, as the newest. */
  readonly newerThan = (b: Pick<Entry, "id" | "rev" | "accessRev" | "keyGen">): Entry | null => {
    const now = this.entry(b.id);
    if (!now || (now.rev === b.rev && now.accessRev === b.accessRev && now.keyGen === b.keyGen)) return null;
    if (now.rev < b.rev || now.accessRev < b.accessRev || now.keyGen < b.keyGen) throw new VaultFault("OLDER_ENTRY");
    return now;
  };
  readonly entry = (id: string): Entry | undefined => { const s = this.view.state; return s?.is === "there" ? s.entries.find((e) => e.id === id) : undefined; };
  /** Standing permission as far as THIS browser knows it from the person: only then a readable copy goes along with a change, and the secret
   *  of the code only if it was switched on for that, too. The server saying "it is on" is no reason to send it one. */
  readonly standingByHand = (e: Entry): { totp: boolean } | null => {
    const s = this.view.state, covers = e.standing && s?.is === "there" ? this.known.switchedOn(s.userId, e.id) : null;
    return covers && { totp: covers === "both" && e.standingTotp };
  };
  /** `done`: whether the login of the list shows the change. Asked after an answer that was lost. */
  private readonly beside = (method: string, e: Entry, what: "scopes" | "standing", body: (key: Bytes) => Promise<unknown>, done: (now: Entry) => boolean) => this.withKey((key) => this.serial(async () => {
    this.mayOpen();
    try {
      const a = await this.send(method, `/entries/${e.id}/${what}`, await body(key), key, (x) => ({ entry: answeredEntry(x.entry, e), revision: x.revision }));
      this.takeChange([a.entry], a.revision);
    } catch (x) { const now = unanswered(x) ? this.entry(e.id) : undefined; if (!now || !done(now)) throw x; }
  }));
  /** Bound to the state `e` was read in: places another device has taken away meanwhile do not come back with it (REV). */
  readonly setScopes = (e: Entry, scopes: Scope[]): Promise<void> => this.beside("PUT", e, "scopes", async () => ({ scopes, ...(this.there.placesByState ? { accessRev: e.accessRev } : {}) }), (now) => sameScopes(now.scopes, scopes));
  /** The switch of one place in a list. The login is read anew first, so every other place is kept as it is now, not as it stood on the screen. */
  readonly allowAt = async (id: string, place: Pick<Scope, "kind" | "id">, on: boolean): Promise<void> => {
    await this.withKey(async (key) => {
      await this.serial(() => this.fetchState());
      this.stillOpen(key);
    });
    const e = this.entry(id);
    if (!e) throw refusal("NOT_FOUND");
    const scopes = switched(e.scopes, place, on);
    if (scopes === e.scopes) return;
    if (!scopes.length) throw new VaultFault("LAST_PLACE");
    if (scopes.length > LIMITS.scopes) throw new VaultFault("MANY_PLACES");
    await this.setScopes(e, scopes);
  };
  /** Offers logins typed at `origin` for saving again (`on` false), or never. */
  readonly setNever = (origin: string, on: boolean): Promise<void> => this.serial(async () => {
    try { await putNever(origin, on); } catch (e) {
      if (!unanswered(e)) throw e;
      await this.fetchState();
      if (this.there.never?.includes(origin) !== on) throw e;
      return;
    }
    await this.refresh();
  });

  // ── Set aside ──
  // Passwords beside the logins, under the key of the vault: a suggested one before it goes into a page, and what a login had before an offer replaced it. An older
  // server keeps none (`aside` null): nothing is suggested there, and a replaced password is gone, as before.
  private asideBound = (s: There, a: Pick<Aside, "id" | "keyGen" | "kind" | "origin" | "entryId">) => ({ userId: s.userId, id: a.id, keyGen: a.keyGen, kind: a.kind, origin: a.origin, entryId: a.entryId });
  private readonly asideNow = (): Aside[] => { const s = this.view.state; return (s?.is === "there" && s.aside) || []; };
  readonly keepsAside = (): boolean => { const s = this.view.state; return s?.is === "there" && s.aside !== null; };
  /** Before anything else happens with it. A try whose answer was lost for good may leave a second one behind; it stands in the list like any other. → its id. */
  readonly setAside = (a: Pick<Aside, "kind" | "entryId" | "origin" | "username">, password: string): Promise<string> => this.withKey((key) => this.serial(async () => {
    const s = this.mayOpen(), id = newId(), body = { kind: a.kind, entryId: a.entryId, origin: a.origin, username: a.username, keyGen: s.keyGen };
    if (s.aside === null) throw new VaultFault("OLD_SERVER");
    const cipher = await sealAside(key, password, this.asideBound(s, { id, ...body }));
    try { await this.send("PUT", `/aside/${id}`, { ...body, cipher }, key); } catch (e) {
      if (codeOf(e) === "FULL") throw new VaultFault("ASIDE_FULL");
      if (!unanswered(e)) throw e;
      await this.fetchState();
      if (!this.asideNow().some((x) => x.id === id && x.cipher === cipher)) throw e;
      return id;
    }
    await this.refresh();
    return id;
  }));
  readonly readAside = (a: Aside): Promise<string> => this.withKey(async (key) => {
    const password = await openAside(key, a.cipher, this.asideBound(this.there, a));
    if (password === null) throw new VaultFault("UNREADABLE");
    return password;
  });
  /** Gone is gone, whoever took it away. */
  readonly dropAside = (id: string): Promise<void> => this.withKey((key) => this.serial(async () => {
    try { await this.send("DELETE", `/aside/${id}`, {}, key); } catch (e) {
      if (!unanswered(e) && codeOf(e) !== "NOT_FOUND") throw e;
      await this.fetchState();
      if (this.asideNow().some((a) => a.id === id)) throw e;
      return;
    }
    await this.refresh();
  }));
  /** Those set aside that are this very password. */
  private readonly asideWith = (password: string, of: (a: Aside) => boolean): Promise<Aside[]> => this.withKey(async (key) => {
    const s = this.there, out: Aside[] = [];
    for (const a of this.asideNow().filter(of)) if (await openAside(key, a.cipher, this.asideBound(s, a)) === password) out.push(a);
    return out;
  });
  /** The website has taken it and it is in a login: it is suggested no longer. What stays by a failure is told among the suggested ones. */
  readonly confirmed = async (origin: string, password: string): Promise<void> => {
    for (const a of await this.asideWith(password, (x) => x.kind === "new" && x.origin === origin)) await this.dropAside(a.id);
  };
  /** An offer to save goes over the login `e`, after the person's yes. What it had is set aside first, for a while. null: it was this password already, and nothing is written.
   *  `places`: where a login is allowed from now on that is allowed nowhere (its workspace was deleted); every other one keeps its own. */
  readonly replacePassword = async (e: Entry, password: string, origin: string, places: Scope[] = []): Promise<Written | null> => {
    const secret = await this.read(e), had = secret.password;
    const scopes = e.scopes.length ? e.scopes : places;
    if (had === password && scopes.length === e.scopes.length) return null;
    // One of an earlier try serves as well.
    const held = had && had !== password && this.keepsAside() && !(await this.asideWith(had, (a) => a.kind === "former" && a.entryId === e.id)).length;
    const former = held ? await this.setAside({ kind: "former", entryId: e.id, origin, username: e.username }, had) : null;
    try {
      return await this.save({ id: e.id, rev: e.rev, accessRev: e.accessRev, sites: e.sites, username: e.username, secret: { ...secret, password }, scopes, standing: this.standingByHand(e) });
    } catch (x) {
      if (former && !unanswered(x)) await this.dropAside(former).catch(() => { /* it goes by itself */ });
      throw x;
    }
  };

  /** The one place where the server is meant to see a password. */
  readonly standingOn = async (e: Entry, withCode: boolean): Promise<void> => {
    if (!e.sites.some(standingSite)) throw new VaultFault("STANDING_HTTP"); // the password would be readable at the server for nothing
    await this.beside("PUT", e, "standing", async (key) => {
      await this.fetchState(); this.stillOpen(key); this.standsOn(e); // as in `write`: nothing readable for a login that is another one by now
      const secret = await openEntry(key, e.cipher, this.bound(this.there, e));
      if (!secret) throw new VaultFault("UNREADABLE");
      return { rev: e.rev, password: secret.password, totp: withCode ? secret.totp : null };
    }, (now) => now.standing && now.standingTotp === (withCode && e.hasTotp));
    this.known.switched(this.there.userId, e.id, withCode && e.hasTotp ? "both" : "password");
  };
  readonly standingOff = async (e: Entry): Promise<void> => {
    this.known.switched(this.there.userId, e.id, null);
    await this.beside("DELETE", e, "standing", async () => ({}), (now) => !now.standing);
  };
  readonly remove = (e: Pick<Entry, "id" | "rev">): Promise<void> => this.withKey((key) => this.serial(async () => {
    const { userId } = this.there;
    try {
      const a = await this.send("DELETE", `/entries/${e.id}`, { rev: e.rev }, key);
      this.takeChange([{ id: e.id, rev: e.rev + 1, deleted: true }], a.revision);
    } catch (x) { if (!unanswered(x) || this.view.failure || this.view.state?.is !== "there" || this.entry(e.id)) throw x; }
    this.known.switched(userId, e.id, null);
  }));
  /** What a file knows and a login of the vault lacks: websites, its one-time code, its note. Nothing that is there is replaced; what does not
   *  get in for that reason is said. With another password than the file's by now it is not the login that was meant, and stays as it is. */
  readonly complete = async (id: string, extra: Partial<Secret> & { sites?: string[] }, again = 0): Promise<Completed> => {
    const e = this.entry(id);
    if (!e) throw refusal("NOT_FOUND");
    const secret = await this.read(e);
    if (extra.password !== undefined && extra.password !== secret.password) return { left: ["password"], ended: null };
    const next = { ...secret, note: secret.note || extra.note || "", totp: secret.totp ?? extra.totp ?? null };
    const wanted = sorted([...e.sites, ...(extra.sites ?? [])]), sites = wanted.length > LIMITS.sites ? e.sites : wanted;
    const left: Completed["left"] = [...(sites.length < wanted.length ? ["site" as const] : []), ...(extra.totp && !sameTotp(next.totp, extra.totp) ? ["code" as const] : []), ...(extra.note && next.note !== extra.note ? ["note" as const] : [])];
    if (next.note === secret.note && next.totp === secret.totp && sites.length === e.sites.length) return { left, ended: null };
    try {
      const { ended } = await this.save({ id, rev: e.rev, accessRev: e.accessRev, sites, username: e.username, secret: next, scopes: e.scopes, standing: this.standingByHand(e) });
      return { left, ended };
    } catch (x) {
      // Changed on another device since the list was read: what the login lacks is seen again on the one that is there now.
      if (codeOf(x) !== "REV" || again > 2 || !this.newerThan(e)) throw x;
      return this.complete(id, extra, again + 1);
    }
  };
  /** In batches, each all or nothing. → the rows that are in the vault now, from the first on, and why it stopped before the end. With the
   *  rest of the rows it goes on later. */
  readonly importRows = (rows: ImportRow[], scopes: Scope[], progress: (done: number) => void): Promise<{ done: number; stopped: unknown }> => this.withKey(async (key) => {
    let done = 0;
    // A batch whose answer was lost for good may be there: the ids are ours, so the list tells, now or when the import goes on.
    const there = async (batch: ImportRow[]) => { await this.load(); return !this.view.failure && batch.every((r) => this.entry(r.id)); };
    for (let at = 0; at < rows.length; at += LIMITS.importBatch) {
      const batch = rows.slice(at, at + LIMITS.importBatch);
      try {
        if (at === 0 && await there(batch)) { done += batch.length; progress(done); continue; }
        if (this.view.failure) return { done, stopped: this.view.failure };
        await this.serial(async () => {
          this.stillOpen(key);
          const s = this.mayOpen(), entries: unknown[] = [];
          for (const r of batch) entries.push({ id: r.id, ...(await this.fields(key, s, { rev: 0, ...r, scopes })) });
          const a = await this.send("POST", "/import", { entries }, key, (x) => ({ entries: answeredBatch(x.entries, batch.map((r) => r.id)), revision: x.revision }));
          this.takeChange(a.entries, a.revision);
        });
      } catch (e) {
        if (unanswered(e) && await there(batch)) { done += batch.length; progress(done); continue; }
        return { done, stopped: e };
      }
      done += batch.length;
      progress(done);
    }
    return { done, stopped: null };
  });
  /** Everything that can be read, to compare a file with: as it is on the server now, not as it was when the page was opened. The caller drops
   *  it at once. */
  readonly held = (): Promise<HeldLogin[]> => this.withKey(async (key) => {
    await this.load();
    if (this.view.failure) throw this.view.failure;
    if (!this.key) throw new VaultFault("LOCKED");
    const s = this.there, out: HeldLogin[] = [];
    for (const e of s.entries) {
      const secret = await openEntry(key, e.cipher, this.bound(s, e));
      if (secret) out.push({ id: e.id, sites: e.sites, username: e.username, secret });
    }
    return out;
  });
  /** Every login with its values, for a file. The server is told first: the note in the log stands even if the file is lost. */
  readonly readAll = (): Promise<{ entry: Entry; secret: Secret }[]> => this.withKey(async (key) => {
    await this.load();
    this.stillOpen(key);
    const s = this.mayOpen(), out: { entry: Entry; secret: Secret }[] = [];
    for (const entry of s.entries) {
      const secret = await openEntry(key, entry.cipher, this.bound(s, entry));
      if (!secret) throw new VaultFault("UNREADABLE");
      out.push({ entry, secret });
    }
    await this.serial(() => this.send("POST", "/exported", { count: out.length }, key));
    return out;
  });

  // ── Set-up, the password, a new key ──
  /** The password keys of this account as it signs in now. An account that still signs in with the readable password signs in once more
   *  first, which moves it to the proof. */
  private async signInKeys(username: string, password: string): Promise<PasswordKeys> {
    let start = await startAgain(username, this.known);
    if (start.by === "readable") {
      // Its 401 is a wrong password here, not a session that is over.
      await signIn(username, password, this.known).catch((e: unknown) => { throw statusOf(e) === 401 ? Object.assign(new Error("PROOF"), { code: "PROOF" }) : e; });
      start = await startSignIn(username, this.known);
    }
    if (start.by !== "proof") throw new VaultFault("OLD_SERVER");
    return passwordKeys(password, start);
  }
  /** `password`: the one that signs in, never seen by the server (otherwise NEW_PASSWORD). The vault is open afterwards. */
  readonly setUp = async (username: string, password: string): Promise<void> => {
    const at = this.locks;
    const keys = await this.signInKeys(username, password);
    try {
      await this.serial(async () => {
        const s = this.view.state;
        if (s?.is !== "none") throw Object.assign(new Error("VAULT_EXISTS"), { code: "VAULT_EXISTS" });
        const key = randomBytes(FORMAT.keyBytes), id = newId();
        const wrap = { id, cipher: await sealWrap(keys.kek, key, { kind: "password", userId: s.userId, wrapId: id, keyGen: 1 }) };
        let made: { epoch: string; revision: number };
        try { made = await api("/gw/vault", { method: "POST", body: JSON.stringify({ proof: keys.proof, vaultAuth: await vaultAuthOf(key), wrap }) }); } catch (e) {
          const there = unanswered(e) ? await readVault(null).catch(() => null) : null;
          if (!there?.exists || there.password.id !== id) { wipe(key); await this.refresh(); throw e; }
          made = there;
        }
        this.known.replace(s.userId, { epoch: made.epoch, keyGen: 1, revision: made.revision, print: await printOf(key) }, this.name);
        if (this.locks === at) this.adopt(key, made.epoch, 1); else wipe(key); // left on the way: the vault is there, and closed
        await this.refresh();
      });
    } finally { wipe(keys.kek); }
  };
  /** A new sign-in password, which opens the vault, too. `former`: the password from before an admin's reset, where the vault still opens
   *  with that one; without it and with the vault closed, the vault stays with the former password. → whether the new one opens it. */
  readonly changePassword = async ({ username, current, fresh, former = "" }: { username: string; current: string; fresh: string; former?: string }): Promise<{ opensVault: boolean }> => {
    if (passwordForm(current) === passwordForm(fresh)) throw new VaultFault("SAME_PASSWORD");
    // Up to three passwords stand in the form: the refusal says which one is meant.
    const present = (e: unknown): never => { throw codeOf(e) === "PROOF" ? new VaultFault("PRESENT_PASSWORD") : e; };
    const now = await this.signInKeys(username, current).catch(present);
    wipe(now.kek);
    await this.serial(() => this.fetchState());
    const s = this.view.state;
    if (codeOf(this.view.failure) === "OTHER_ACCOUNT") throw this.view.failure;
    let key: Bytes | null = null, headers = {};
    try {
      const body: Record<string, unknown> = { currentProof: now.proof };
      const next = await passwordKeys(fresh, newKdf());
      Object.assign(body, { proof: next.proof, salt: next.salt, iterations: next.iterations });
      try {
        if (s?.is === "there") {
          if (this.key) key = this.key.slice();
          else if (s.password.state === "current") ({ key } = await this.keyByPassword(current).catch(present));
          else if (s.password.state === "former" && former) ({ key } = await this.keyByPassword(former).catch((e: unknown) => { throw codeOf(e) === "PROOF" ? new VaultFault("FORMER_PASSWORD") : e; }));
          if (key) {
            const id = newId();
            body.vaultWrap = { id, cipher: await sealWrap(next.kek, key, { kind: "password", userId: s.userId, wrapId: id, keyGen: s.keyGen }) };
            headers = await this.header(key);
          }
        }
      } finally { wipe(next.kek); }
      const a = await this.serial(() => api<{ vaultPassword?: string }>("/gw/account/password", { method: "POST", body: JSON.stringify(body), headers })).catch(async (e: unknown) => {
        // Unanswered: the salt is ours, so the next question for a sign-in tells which password counts.
        const start = unanswered(e) ? await startSignIn(username, this.known).catch(() => { throw new VaultFault("PASSWORD_UNKNOWN"); }) : null;
        if (start?.by !== "proof" || start.salt !== body.salt) return present(e);
        return { vaultPassword: body.vaultWrap ? "current" : "former" };
      });
      this.known.rememberProof(username);
      await this.load();
      return { opensVault: s?.is !== "there" || a.vaultPassword === "current" };
    } finally { wipe(key); }
  };
  /** The sign-in password opens the vault from now on, where another one did (`password.state` "former" or "none"). */
  readonly rewrap = async (username: string, password: string): Promise<void> => {
    const keys = await this.signInKeys(username, password);
    try {
      await this.withKey((key) => this.serial(async () => {
        const s = this.mayOpen(), id = newId();
        const cipher = await sealWrap(keys.kek, key, { kind: "password", userId: s.userId, wrapId: id, keyGen: s.keyGen });
        await this.send("PUT", "/password-wrap", { proof: keys.proof, wrap: { id, cipher } }, key).catch((e: unknown) => {
          const now = this.view.state;
          if (!unanswered(e) || now?.is !== "there" || now.password.id !== id) throw e;
        });
        await this.refresh();
      }));
    } finally { wipe(keys.kek); }
  };
  /** A new vault key: every entry encrypted anew. All devices and passkeys have to be added again. */
  readonly rotate = async (username: string, password: string): Promise<void> => {
    const at = this.locks;
    const keys = await this.signInKeys(username, password);
    try {
      await this.withKey((old) => this.serial(async () => {
        await this.fetchState();
        // What nobody can open is left behind first: the server takes all that is set aside or none, and it would stand in the way for ever.
        const lost: string[] = [];
        for (const a of this.asideNow()) if (await openAside(old, a.cipher, this.asideBound(this.there, a)) === null) lost.push(a.id);
        for (const x of lost) await this.send("DELETE", `/aside/${x}`, {}, old).catch((e: unknown) => { if (codeOf(e) !== "NOT_FOUND") throw e; });
        if (lost.length) await this.fetchState();
        const s = this.mayOpen(), key = randomBytes(FORMAT.keyBytes), id = newId(), keyGen = s.keyGen + 1;
        if (!this.key) throw new VaultFault("LOCKED"); // what was just read is no longer the vault this key opens
        try {
          const entries: { id: string; rev: number; cipher: string }[] = [];
          for (const e of s.entries) {
            const secret = await openEntry(old, e.cipher, this.bound(s, e));
            if (!secret) throw new VaultFault("UNREADABLE"); // one that cannot be carried over would be lost
            entries.push({ id: e.id, rev: e.rev, cipher: await sealEntry(key, secret, { ...this.bound(s, e), keyGen }) });
          }
          const aside: { id: string; cipher: string }[] = [];
          for (const a of s.aside ?? []) {
            const password = await openAside(old, a.cipher, this.asideBound(s, a));
            if (password === null) throw new VaultFault("UNREADABLE");
            aside.push({ id: a.id, cipher: await sealAside(key, password, { ...this.asideBound(s, a), keyGen }) });
          }
          const wrap = { id, cipher: await sealWrap(keys.kek, key, { kind: "password", userId: s.userId, wrapId: id, keyGen }) };
          const body = { proof: keys.proof, keyGen, vaultAuth: await vaultAuthOf(key), wrap, entries, ...(s.aside ? { aside } : {}) };
          try { await this.send("POST", "/rotate", body, old); } catch (e) {
            const there = unanswered(e) ? await readVault(null).catch(() => null) : null;
            if (!there?.exists || there.password.id !== id) throw e;
          }
          this.known.raise(s.userId, { epoch: s.epoch, keyGen, revision: s.revision + 1 });
          this.known.knowsKey(s.userId, { epoch: s.epoch, keyGen }, await printOf(key));
          if (this.locks === at) this.adopt(key.slice(), s.epoch, keyGen);
        } finally { wipe(key); }
        await this.refresh();
      }));
    } finally { wipe(keys.kek); }
  };
  /** The account of this name is gone, and with it what this browser remembers of its vault, also where the list could not be read. How the name
   *  signs in stays known (`forgetVault`). */
  readonly forgetAccount = (username: string): void => { this.lock(); this.forgetIts(this.owner, username); };
  /** Everything of the vault. The proof alone suffices: whoever lost every key has to be able to start again. */
  readonly deleteAll = async (username: string, password: string): Promise<void> => {
    const mine = this.owner, { proof, kek } = await this.signInKeys(username, password); // whose vault: before anybody else can be signed in here
    wipe(kek);
    await this.serial(async () => {
      try { await api("/gw/vault", { method: "DELETE", body: JSON.stringify({ proof }) }); } catch (e) {
        if (unanswered(e) || codeOf(e) === "NO_VAULT") await this.fetchState().catch(() => { /* the failure is told */ });
        if (this.view.state?.is !== "none") throw e;
      }
      this.lock();
      this.forgetIts(mine, username);
      await this.refresh();
    });
  };
}

const refusal = (code: string): Error => Object.assign(new Error(code), { code });
const sameTotp = (a: Secret["totp"], b: Secret["totp"]): boolean => JSON.stringify(a) === JSON.stringify(b);
const sameScopes = (a: Scope[], b: Scope[]): boolean => a.length === b.length && a.every((x) => b.some((y) => y.kind === x.kind && y.id === x.id));
function merged(held: Entry[], fresh: (Entry | Tombstone)[]): Entry[] {
  const all = new Map(held.map((e) => [e.id, e]));
  for (const e of fresh) if ("deleted" in e) all.delete(e.id); else all.set(e.id, e);
  return [...all.values()];
}

export const vault = new Vault();
// Back in front, or awake again: the clock decides, not the timer that slept along.
if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", vault.wake);
  window.addEventListener("focus", vault.wake);
}
