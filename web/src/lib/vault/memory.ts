// What this browser remembers about its server, because an answer can be from before: a restored backup, or a server that lies. The
// storage belongs to the address, so "per server" is the browser's own rule. No secret is in here, and no name that never signed in:
// people type passwords into the name field.
//   · which names sign in with the proof (scheme 2): for those the readable password is never sent again, whatever the server says
//   · per user the logins whose standing permission was switched on HERE, and whether with the one-time code: only what stands here goes to
//     the server in readable form with a change
//   · the name of the last sign-in: the server names the account a page belongs to, and another name would be one this browser knows nothing about
//   · per user name whose vault it was (`userId`): the server names that one, and a new one alone must not make the browser forget the rest
//   · per user the vault's `epoch` and the highest `keyGen` and `revision` seen (server/gateway/README.md, "What a device remembers"),
//     and `print`, a one-way value of its key (crypto.ts, `printOf`): the other three are numbers the server knows and can repeat
const NAMES = "cbase-sign-in-proof", VAULTS = "cbase-vault-seen", STANDING = "cbase-vault-standing", OWNERS = "cbase-vault-of", LAST = "cbase-signed-in-as";
export type Storage = Pick<globalThis.Storage, "getItem" | "setItem" | "removeItem">;
export type Seen = { epoch: string; keyGen: number; revision: number; print?: string };
/** What a standing permission covers: the password alone, or the one-time code as well. */
export type Covers = "password" | "both";
/** `older`: take the full state and tell the person. `oldKey`: do not open, write nothing. `other`: set up anew — tell, open after a yes. */
export type Judgement = "ok" | "older" | "oldKey" | "other";

/** The name an account is known by: the server takes every spelling of it for the same account. */
export const signInName = (typed: string): string => typed.trim().toLowerCase();

const isSeen = (x: unknown): x is Seen => !!x && typeof x === "object" && typeof (x as Seen).epoch === "string" && Number.isInteger((x as Seen).keyGen) && Number.isInteger((x as Seen).revision);

export class Memory {
  /** What could not be stored (private mode, storage full) holds for as long as the page stands. */
  private readonly kept = new Map<string, Record<string, unknown>>();
  /** Names whose proof was asked for on this page: a server cannot say "scheme 2" and then, after a wrong password, "scheme 1". */
  private readonly asked = new Set<string>();
  constructor(private readonly storage: () => Storage | null = () => { try { return globalThis.localStorage ?? null; } catch { return null; } }) {}

  private read(key: string): Record<string, unknown> {
    let stored: unknown = null;
    try { stored = JSON.parse(this.storage()?.getItem(key) ?? "null"); } catch { /* unreadable counts as nothing */ }
    return { ...(stored && typeof stored === "object" ? stored : {}), ...this.kept.get(key) };
  }
  private write(key: string, value: Record<string, unknown>): void {
    try { const s = this.storage(); if (!s) throw new Error("no storage"); s.setItem(key, JSON.stringify(value)); this.kept.delete(key); } catch { this.kept.set(key, value); }
  }

  knowsProof(name: string): boolean { const n = signInName(name); return this.asked.has(n) || this.read(NAMES)[n] === 2; }
  askedForProof(name: string): void { this.asked.add(signInName(name)); }
  /** After a sign-in that went through with the proof, and after every password set here. */
  rememberProof(name: string): void { this.write(NAMES, { ...this.read(NAMES), [signInName(name)]: 2 }); }

  /** Whether this server takes proofs: then nobody who is signed in has to send a readable password any more, under whatever name. */
  takesProofs(): boolean { return this.asked.size > 0 || Object.values(this.read(NAMES)).includes(2); }

  lastName(): string | null { const n = this.read(LAST).name; return typeof n === "string" ? n : null; }
  signedInAs(name: string): void { this.write(LAST, { name: signInName(name) }); }
  /** Whether the account the server names is the one that signed in here last. The first one seen counts. */
  isLast(name: string): boolean {
    const last = this.lastName();
    if (last === null) this.signedInAs(name);
    return last === null || last === signInName(name);
  }

  seen(userId: string): Seen | null { const s = this.read(VAULTS)[userId]; return isSeen(s) ? s : null; }
  /** The user whose vault was seen under this name, null = none that is remembered. */
  vaultOf(name: string | null): string | null {
    const u = name === null ? null : this.read(OWNERS)[signInName(name)];
    return typeof u === "string" && this.seen(u) ? u : null;
  }
  /** Another user than the one whose vault is known under this name: made anew, like another epoch. */
  isForeign(userId: string, name: string | null): boolean { const u = this.vaultOf(name); return u !== null && u !== userId; }
  judge(userId: string, now: Seen, name: string | null = null): Judgement {
    if (this.isForeign(userId, name)) return "other";
    const s = this.seen(userId);
    if (!s) return "ok";
    if (s.epoch !== now.epoch) return "other";
    return now.keyGen < s.keyGen ? "oldKey" : now.revision < s.revision ? "older" : "ok";
  }
  /** Only ever upwards; another tab may have seen more. */
  raise(userId: string, now: Seen, name: string | null = null): void {
    const s = this.seen(userId);
    if (s && s.epoch !== now.epoch) return;
    this.belongs(userId, name);
    const next: Seen = { epoch: now.epoch, keyGen: Math.max(now.keyGen, s?.keyGen ?? 0), revision: Math.max(now.revision, s?.revision ?? 0) };
    if (s?.print && next.keyGen === s.keyGen) next.print = s.print;
    if (!s || next.keyGen !== s.keyGen || next.revision !== s.revision) this.replace(userId, next);
  }
  /** The person has said yes to what the server has now, or this browser made it itself. */
  replace(userId: string, now: Seen, name: string | null = null): void {
    if (this.isForeign(userId, name)) this.forgetVault(this.vaultOf(name)!);
    this.belongs(userId, name);
    this.write(VAULTS, { ...this.read(VAULTS), [userId]: { epoch: now.epoch, keyGen: now.keyGen, revision: now.revision, ...(now.print ? { print: now.print } : {}) } });
  }
  /** Whether the key that opens this vault is the one this browser knows. One it has none of yet is remembered from now on. */
  knowsKey(userId: string, now: Pick<Seen, "epoch" | "keyGen">, print: string): boolean {
    const s = this.seen(userId);
    if (!s || s.epoch !== now.epoch || s.keyGen !== now.keyGen) return true;
    if (!s.print) this.replace(userId, { ...s, print });
    return !s.print || s.print === print;
  }
  private belongs(userId: string, name: string | null): void {
    const all = this.read(OWNERS), n = name === null ? "" : signInName(name);
    if (n && all[n] !== userId) this.write(OWNERS, { ...all, [n]: userId });
  }
  forgetVault(userId: string): void {
    for (const key of [VAULTS, STANDING]) { const { [userId]: _gone, ...rest } = this.read(key); this.write(key, rest); }
    this.write(OWNERS, Object.fromEntries(Object.entries(this.read(OWNERS)).filter(([, u]) => u !== userId)));
  }
  private standing(userId: string): Record<string, Covers> {
    const s = this.read(STANDING)[userId];
    return s && typeof s === "object" ? Object.fromEntries(Object.entries(s).filter((x): x is [string, Covers] => x[1] === "password" || x[1] === "both")) : {};
  }
  /** What the person switched the standing permission of this login on for, in this browser. What the server says about it does not count. */
  switchedOn(userId: string, entryId: string): Covers | null { return this.standing(userId)[entryId] ?? null; }
  switched(userId: string, entryId: string, on: Covers | null): void {
    const { [entryId]: _gone, ...rest } = this.standing(userId);
    this.write(STANDING, { ...this.read(STANDING), [userId]: on ? { ...rest, [entryId]: on } : rest });
  }
  /** The logins as the server has them now. A permission that is off there was switched off by the person, on whatever device: what this browser
   *  knew is over, and the next one is asked for again. */
  sawStanding(userId: string, entries: { id: string; standing?: boolean; standingTotp?: boolean }[]): void {
    const known = this.standing(userId);
    for (const e of entries) {
      if (known[e.id] && !e.standing) this.switched(userId, e.id, null);
      else if (known[e.id] === "both" && !e.standingTotp) this.switched(userId, e.id, "password");
    }
  }
  /** "Forget this server": a deliberate step of the person, for a server that was set back on purpose. */
  forgetServer(): void {
    this.asked.clear();
    this.kept.clear();
    for (const key of [NAMES, VAULTS, STANDING, OWNERS, LAST]) { try { this.storage()?.removeItem(key); } catch { /* nothing was stored */ } }
  }
}
export const memory = new Memory();
