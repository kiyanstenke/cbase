// What this device computes for the sign-in and for the vault: the proof of a password, wraps, entries, values sealed for one form. The
// formats are the gateway's sheet (contract.ts), the bytes its vectors (web/test/vault-crypto.test.mjs, in both ways of ways.ts).
//
// Secrets: `master` and every derived key of a single step are overwritten here as soon as the step is through. `kek` and the vault key
// belong to the caller, who overwrites them (vault.ts).
import { fromBase64url, joined, randomBytes, textOf, toBase64url, utf8, wipe, type Bytes } from "./bytes.js";
import { BOUND, BYTE_FIELDS, FORMAT, INFO, KDF, type AsideKind, type WrapKind } from "./contract.js";
import { VaultFault } from "./fault.js";
import { plainWay } from "./plain-way.js";
import type { Totp } from "./totp.js";
import type { FixedPair, Way } from "./ways.js";
import { webWay } from "./web-way.js";

/** WebCrypto where the page has it (https, localhost), otherwise plain JavaScript. */
export const chosenWay = (): Way => (globalThis.crypto?.subtle ? webWay : plainWay);

// ── The password ──
export type Kdf = { salt: string; iterations: number };
export type PasswordKeys = Kdf & { proof: string; kek: Bytes };
export const newKdf = (): Kdf => ({ salt: toBase64url(randomBytes(KDF.saltBytes)), iterations: KDF.iterations });
/** Whether a server's salt and rounds are ones to derive with: fewer rounds would give it a proof that is cheap to guess. */
export function validKdf(k: { salt?: unknown; iterations?: unknown }): k is Kdf {
  return fromBase64url(k.salt, KDF.saltBytes) !== null && Number.isInteger(k.iterations) && (k.iterations as number) >= KDF.minIterations && (k.iterations as number) <= KDF.maxIterations;
}
/** The form a password is compared and derived in: the same letters typed on another keyboard are the same password. */
export const passwordForm = (password: string): string => password.normalize("NFKC");

/** `proof` is sent in place of the password, `kek` stays here. Throws KDF for a salt or a number of rounds outside the sheet. */
export async function passwordKeys(password: string, kdf: Kdf, way: Way = chosenWay()): Promise<PasswordKeys> {
  if (!validKdf(kdf)) throw new VaultFault("KDF");
  const typed = utf8(passwordForm(password));
  const master = await way.pbkdf2(typed, fromBase64url(kdf.salt) as Bytes, kdf.iterations);
  try {
    return { salt: kdf.salt, iterations: kdf.iterations, proof: toBase64url(await way.hkdf(master, INFO.signIn)), kek: await way.hkdf(master, INFO.vaultWrap) };
  } finally { wipe(typed, master); }
}

// ── Ciphertexts ──
type Values = Record<string, unknown> & { sites?: readonly string[] };
/** The lines of BOUND[kind]. A value with a line break could stand for two lines, so it throws. */
export function boundData(kind: keyof typeof BOUND, values: Values, wrapKind = ""): Bytes {
  const lines = BOUND[kind].map((name, i) => {
    if (i === 0) return name.replace("<kind>", wrapKind);
    const value = name === "sites" ? [...(values.sites ?? [])].sort().join(" ") : String(values[name] ?? "");
    if (/[\r\n]/.test(value)) throw new Error(`bound data: ${name} contains a line break`);
    return value;
  });
  return utf8([FORMAT.bound, ...lines].join("\n"));
}
/** JSON filled up with spaces, so the length of a password does not show. */
export function padded(value: unknown): Bytes {
  const raw = utf8(JSON.stringify(value));
  const out = new Uint8Array(Math.ceil(raw.length / FORMAT.padTo) * FORMAT.padTo).fill(0x20);
  out.set(raw);
  wipe(raw);
  return out;
}
const sealedText = (...parts: Uint8Array[]) => FORMAT.prefix + toBase64url(joined(...parts));
async function seal(way: Way, key: Bytes, plain: Bytes, bound: Bytes, nonce: Bytes = randomBytes(FORMAT.nonceBytes)): Promise<Bytes> {
  return joined(nonce, await way.encrypt(key, nonce, plain, bound));
}
async function open(way: Way, key: Bytes, cipher: string, bound: Bytes): Promise<Bytes | null> {
  const raw = cipher.startsWith(FORMAT.prefix) ? fromBase64url(cipher.slice(FORMAT.prefix.length)) : null;
  if (!raw || raw.length < FORMAT.nonceBytes + FORMAT.tagBytes) return null;
  return way.decrypt(key, raw.slice(0, FORMAT.nonceBytes), raw.slice(FORMAT.nonceBytes), bound);
}

export type WrapBound = { kind: WrapKind; userId: string; wrapId: string; keyGen: number };
/** The key of a device or a passkey from its 32 secret bytes. */
export const wayKey = (kind: "device" | "passkey", secret: Bytes, way: Way = chosenWay()): Promise<Bytes> => way.hkdf(secret, kind === "device" ? INFO.deviceWrap : INFO.passkeyWrap);
export const sealWrap = async (key: Bytes, vaultKey: Bytes, b: WrapBound, way: Way = chosenWay(), nonce?: Bytes): Promise<string> =>
  sealedText(await seal(way, key, vaultKey, boundData("wrap", b, b.kind), nonce));
/** The vault key, `null` when it is another key's wrap, another user's, or an older one. */
export async function openWrap(key: Bytes, cipher: string, b: WrapBound, way: Way = chosenWay()): Promise<Bytes | null> {
  const raw = await open(way, key, cipher, boundData("wrap", b, b.kind));
  return raw?.length === FORMAT.keyBytes ? raw : null;
}
/** What the header X-Cbase-Vault carries: the proof that the vault is open here. */
export async function vaultAuthOf(vaultKey: Bytes, way: Way = chosenWay()): Promise<string> { return toBase64url(await way.hkdf(vaultKey, INFO.vaultAuth)); }
/** What a device remembers of the vault key (memory.ts): enough to know it again, nothing to open with. Not a value of the sheet: it never leaves. */
export async function printOf(vaultKey: Bytes, way: Way = chosenWay()): Promise<string> { return toBase64url(await way.hkdf(vaultKey, "cbase/vault/known/v1")); }

/** What an entry keeps from the server. */
export type Secret = { password: string; note: string; totp: Totp | null };
/** `rev`: the revision the entry has AFTER the write. `username` and `sites` exactly as they are stored. */
export type EntryBound = { userId: string; entryId: string; keyGen: number; rev: number; sites: readonly string[]; username: string };
export async function sealEntry(vaultKey: Bytes, { password, note, totp }: Secret, b: EntryBound, way: Way = chosenWay(), nonce?: Bytes): Promise<string> {
  const key = await way.hkdf(vaultKey, INFO.entries), plain = padded({ password, note, totp });
  try { return sealedText(await seal(way, key, plain, boundData("entry", b), nonce)); } finally { wipe(key, plain); }
}
export async function openEntry(vaultKey: Bytes, cipher: string, b: EntryBound, way: Way = chosenWay()): Promise<Secret | null> {
  const key = await way.hkdf(vaultKey, INFO.entries);
  const plain = await open(way, key, cipher, boundData("entry", b));
  try { return plain && (JSON.parse(textOf(plain)) as Secret); } finally { wipe(key, plain); }
}

/** `entryId` null: it belongs to no entry. */
export type AsideBound = { userId: string; id: string; keyGen: number; kind: AsideKind; origin: string; entryId: string | null };
const asideBound = (b: AsideBound) => boundData("aside", { ...b, entryId: b.entryId ?? "-" });
/** A password set aside, under the key of the entries. */
export async function sealAside(vaultKey: Bytes, password: string, b: AsideBound, way: Way = chosenWay(), nonce?: Bytes): Promise<string> {
  const key = await way.hkdf(vaultKey, INFO.entries), plain = padded({ password });
  try { return sealedText(await seal(way, key, plain, asideBound(b), nonce)); } finally { wipe(key, plain); }
}
export async function openAside(vaultKey: Bytes, cipher: string, b: AsideBound, way: Way = chosenWay()): Promise<string | null> {
  const key = await way.hkdf(vaultKey, INFO.entries);
  const plain = await open(way, key, cipher, asideBound(b));
  try { return plain && (JSON.parse(textOf(plain)) as { password: string }).password; } finally { wipe(key, plain); }
}

// ── A value for one form ──
export type Fill = { username?: string; password?: string; code?: string; "new-password"?: string };
/** `entryId` "-" for a form without an entry; `nonce` is the grant's. */
export type FillBound = { grantId: string; nonce: string; origin: string; entryId: string };
/** Seals to the key of ONE opening. Throws PUBLIC_KEY when the server names something that is no point of the curve. `fixed`: the vectors'. */
export async function sealFill(value: Fill, publicKey: string, b: FillBound, way: Way = chosenWay(), fixed: (FixedPair & { nonce: Bytes }) | null = null): Promise<string> {
  const theirs = fromBase64url(publicKey, BYTE_FIELDS.publicKey);
  if (!theirs) throw new VaultFault("PUBLIC_KEY");
  const { mine, shared } = await way.agree(theirs, fixed ?? undefined).catch(() => { throw new VaultFault("PUBLIC_KEY"); });
  const key = await way.hkdf(shared, INFO.fill, joined(mine, theirs)), plain = padded(value);
  try { return sealedText(mine, await seal(way, key, plain, boundData("fill", b), fixed?.nonce)); } finally { wipe(shared, key, plain); }
}

// ── What a person typed in the streamed browser, on its way to them ──
/** `username` as the offer names it, "" for none. */
export type SaveBound = { offerId: string; origin: string; username: string };
/** The receiving end of ONE offer to save: the public key goes to the backend, what comes back opens here alone. `null` for another offer, website or key. */
export async function saveReceiver(way: Way = chosenWay(), fixed?: FixedPair): Promise<{ publicKey: string; open(sealed: string, b: SaveBound): Promise<{ password: string } | null> }> {
  const own = await way.pair(fixed);
  return {
    publicKey: toBase64url(own.publicKey),
    async open(sealed, b) {
      const raw = sealed.startsWith(FORMAT.prefix) ? fromBase64url(sealed.slice(FORMAT.prefix.length)) : null, n = FORMAT.publicKeyBytes, start = n + FORMAT.nonceBytes;
      if (!raw || raw.length < start + FORMAT.tagBytes) return null;
      const theirs = raw.slice(0, n), shared = await own.shared(theirs).catch(() => null);
      if (!shared) return null;
      const key = await way.hkdf(shared, INFO.save, joined(theirs, own.publicKey)), plain = await way.decrypt(key, raw.slice(n, start), raw.slice(start), boundData("save", b));
      try { return plain && (JSON.parse(textOf(plain)) as { password: string }); } finally { wipe(shared, key, plain); }
    },
  };
}
