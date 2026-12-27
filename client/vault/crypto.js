// The cryptography of the sign-in and of the vault, as this device computes it, in Electron's main process with Node's crypto alone. Pure:
// no Electron, no network, no file. The bytes are pinned by server/gateway/vault-vectors.json, which client/test/vault-crypto.test.mjs
// reproduces with exactly these functions. Every opener answers `null` for a wrong key, wrong bound data or a changed bit.
import crypto from "node:crypto";
import { BOUND, FORMAT, INFO, KDF, TOTP_ALGORITHMS, TOTP_SECRET_FORM } from "./sheet.js";

export const b64 = (raw) => Buffer.from(raw).toString("base64url");
/** base64url in its one spelling and of this length, else `null`. */
export function unb64(text, bytes = null) {
  if (typeof text !== "string" || !text) return null;
  const raw = Buffer.from(text, "base64url");
  return raw.toString("base64url") === text && (bytes === null || raw.length === bytes) ? raw : null;
}
export const hkdf = (key, info, salt = Buffer.alloc(0)) => Buffer.from(crypto.hkdfSync("sha256", key, salt, Buffer.from(info), FORMAT.keyBytes));

// ── From the password ────────────────────────────────────────────────────────────────────────────────────────────────────────
/** What a server names as salt and rounds. Anything else is refused: with one round its operator would get a proof that is cheap to guess. */
export const kdfAllowed = ({ salt, iterations } = {}) =>
  unb64(salt, KDF.saltBytes) !== null && Number.isInteger(iterations) && iterations >= KDF.minIterations && iterations <= KDF.maxIterations;
export const newSalt = () => b64(crypto.randomBytes(KDF.saltBytes));
export const masterKey = (password, salt, iterations) => new Promise((resolve, reject) => {
  const plain = Buffer.from(password.normalize("NFKC"), "utf8");
  crypto.pbkdf2(plain, Buffer.from(salt, "base64url"), iterations, FORMAT.keyBytes, "sha256", (e, key) => { plain.fill(0); if (e) reject(e); else resolve(key); });
});
/** `{ salt, iterations, proof, kek }`. The caller drops `kek` with `fill(0)`. */
export async function passwordKeys(password, { salt = newSalt(), iterations = KDF.iterations } = {}) {
  if (!kdfAllowed({ salt, iterations })) throw new Error("salt or rounds outside the agreed limits");
  const master = await masterKey(password, salt, iterations);
  const keys = { salt, iterations, proof: b64(hkdf(master, INFO.signIn)), kek: hkdf(master, INFO.vaultWrap) };
  master.fill(0);
  return keys;
}

// ── Ciphertexts ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
/** The lines a ciphertext is bound to. A line break inside a value could pass one line off as two, so it throws. */
export function boundData(kind, values) {
  const lines = BOUND[kind].map((name, i) => {
    if (i === 0) return name.replace("<kind>", values.kind);
    const value = name === "sites" ? [...values.sites].sort().join(" ") : String(values[name]);
    if (/[\r\n]/.test(value)) throw new Error(`${name} contains a line break`);
    return value;
  });
  return Buffer.from([FORMAT.bound, ...lines].join("\n"), "utf8");
}
/** JSON filled up with spaces, so that the length of a password does not show. */
export function padded(value) {
  const raw = Buffer.from(JSON.stringify(value), "utf8");
  const out = Buffer.alloc(Math.ceil(raw.length / FORMAT.padTo) * FORMAT.padTo, 0x20);
  raw.copy(out);
  raw.fill(0);
  return out;
}
function encrypt(key, plain, bound, nonce = crypto.randomBytes(FORMAT.nonceBytes)) {
  const c = crypto.createCipheriv("aes-256-gcm", key, nonce, { authTagLength: FORMAT.tagBytes });
  c.setAAD(bound);
  return Buffer.concat([nonce, c.update(plain), c.final(), c.getAuthTag()]);
}
function decrypt(key, raw, bound) {
  if (raw.length < FORMAT.nonceBytes + FORMAT.tagBytes) return null;
  const d = crypto.createDecipheriv("aes-256-gcm", key, raw.subarray(0, FORMAT.nonceBytes), { authTagLength: FORMAT.tagBytes });
  d.setAAD(bound);
  d.setAuthTag(raw.subarray(raw.length - FORMAT.tagBytes));
  try { return Buffer.concat([d.update(raw.subarray(FORMAT.nonceBytes, raw.length - FORMAT.tagBytes)), d.final()]); } catch { return null; }
}
const written = (raw) => `${FORMAT.prefix}${b64(raw)}`;
const read = (cipher) => (typeof cipher === "string" && cipher.startsWith(FORMAT.prefix) ? unb64(cipher.slice(FORMAT.prefix.length)) : null);

export const newVaultKey = () => crypto.randomBytes(FORMAT.keyBytes);
export const vaultAuthOf = (vaultKey) => b64(hkdf(vaultKey, INFO.vaultAuth));
/** What a device keeps to know the vault key again: epoch, key generation and revision are numbers a server knows, this one it cannot make up.
 *  Every client derives it alike; it opens nothing. */
export const knownKey = (vaultKey) => b64(hkdf(vaultKey, "cbase/vault/known/v1"));
/** `bound`: `{ kind, userId, wrapId, keyGen }`. */
export const sealWrap = (wayKey, vaultKey, bound, nonce) => written(encrypt(wayKey, vaultKey, boundData("wrap", bound), nonce));
export function openWrap(wayKey, cipher, bound) {
  const raw = read(cipher), key = raw && decrypt(wayKey, raw, boundData("wrap", bound));
  return key?.length === FORMAT.keyBytes ? key : null;
}
/** `secret`: `{ password, note, totp }`; `bound`: `{ userId, entryId, keyGen, rev, sites, username }`, `rev` being the one AFTER the write. */
export function sealEntry(vaultKey, { password, note, totp }, bound, nonce) {
  const key = hkdf(vaultKey, INFO.entries), plain = padded({ password, note, totp });
  try { return written(encrypt(key, plain, boundData("entry", bound), nonce)); } finally { key.fill(0); plain.fill(0); }
}
export function openEntry(vaultKey, cipher, bound) {
  const raw = read(cipher), key = hkdf(vaultKey, INFO.entries);
  const plain = raw && decrypt(key, raw, boundData("entry", bound));
  key.fill(0);
  if (!plain) return null;
  try {
    const { password = "", note = "", totp = null } = JSON.parse(plain.toString("utf8"));
    return typeof password === "string" && typeof note === "string" ? { password, note, totp: validTotp(totp) ? totp : null } : null;
  } catch { return null; } finally { plain.fill(0); }
}

/** A password set aside, under the key of the entries. `bound`: `{ userId, id, keyGen, kind, origin, entryId }`, `entryId` null for none. */
const asideBound = (bound) => boundData("aside", { ...bound, entryId: bound.entryId ?? "-" });
export function sealAside(vaultKey, password, bound, nonce) {
  const key = hkdf(vaultKey, INFO.entries), plain = padded({ password });
  try { return written(encrypt(key, plain, asideBound(bound), nonce)); } finally { key.fill(0); plain.fill(0); }
}
export function openAside(vaultKey, cipher, bound) {
  const raw = read(cipher), key = hkdf(vaultKey, INFO.entries), plain = raw && decrypt(key, raw, asideBound(bound));
  key.fill(0);
  return plain && passwordIn(plain);
}
/** The password of `{ password }`, `null` for anything else. */
function passwordIn(plain) {
  try { const { password } = JSON.parse(plain.toString("utf8")); return typeof password === "string" ? password : null; } catch { return null; } finally { plain.fill(0); }
}

// ── A value for one sign-in ──────────────────────────────────────────────────────────────────────────────────────────────────
/** Whether a server's `publicKey` is a point of P-256 in the long form. */
export function validPublicKey(text) {
  const raw = unb64(text, FORMAT.publicKeyBytes);
  if (!raw || raw[0] !== 4) return false;
  try { crypto.ECDH.convertKey(raw, "prime256v1", undefined, undefined, "uncompressed"); return true; } catch { return false; }
}
/** Seals `value` to the key of ONE opening, or (`kind` "import") one website of an import to the key of that import. `ephemeralKey` and `nonce`
 *  are given by the vectors alone. */
export function sealFill(value, publicKey, bound, { ephemeralKey = null, nonce, kind = "fill" } = {}) {
  if (!validPublicKey(publicKey)) throw new Error("not a public key");
  const pair = crypto.createECDH("prime256v1"), theirs = Buffer.from(publicKey, "base64url");
  if (ephemeralKey) pair.setPrivateKey(ephemeralKey); else pair.generateKeys();
  const mine = pair.getPublicKey(), shared = pair.computeSecret(theirs), plain = padded(value);
  const key = hkdf(shared, INFO[kind], Buffer.concat([mine, theirs]));
  try { return written(Buffer.concat([mine, encrypt(key, plain, boundData(kind, bound), nonce)])); } finally { for (const x of [shared, key, plain]) x.fill(0); }
}
/** The receiving end of ONE offer to save what a person typed in the streamed browser: `{ publicKey, open(sealed, { offerId, origin, username }) }`.
 *  `open` gives the password, `null` for another offer, website or key. */
export function saveReceiver(privateKey = null) {
  const pair = crypto.createECDH("prime256v1");
  if (privateKey) pair.setPrivateKey(privateKey); else pair.generateKeys();
  const mine = pair.getPublicKey();
  return {
    publicKey: b64(mine),
    open(sealed, bound) {
      const raw = read(sealed), theirs = raw?.subarray(0, FORMAT.publicKeyBytes);
      if (!raw || !validPublicKey(b64(theirs))) return null;
      const shared = pair.computeSecret(theirs), key = hkdf(shared, INFO.save, Buffer.concat([theirs, mine])), plain = decrypt(key, raw.subarray(FORMAT.publicKeyBytes), boundData("save", bound));
      shared.fill(0); key.fill(0);
      return plain && passwordIn(plain);
    },
  };
}

// ── The key in the Secure Enclave ────────────────────────────────────────────────────────────────────────────────────────────
/** The other half of an agreement with the Mac's key: `{ publicKey, secret }`. The private part ends with this call, so that from now on
 *  only the Secure Enclave comes to the same secret. */
export function agreeOnce(enclaveKey) {
  if (!validPublicKey(enclaveKey)) throw new Error("not a public key");
  const pair = crypto.createECDH("prime256v1");
  pair.generateKeys();
  return { publicKey: b64(pair.getPublicKey()), secret: pair.computeSecret(Buffer.from(enclaveKey, "base64url")) };
}
export const deviceWayKey = (secret) => hkdf(secret, INFO.deviceWrap);

// ── One-time codes (RFC 6238) ────────────────────────────────────────────────────────────────────────────────────────────────
const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const secretForm = new RegExp(TOTP_SECRET_FORM);
/** What a person pastes as the secret, in the stored form; `null` when it is none. */
export function totpSecret(pasted) {
  const secret = pasted.replace(/[\s-]/g, "").replace(/=+$/, "").toUpperCase();
  return secretForm.test(secret) ? secret : null;
}
function secretBytes(secret) {
  const out = [];
  let bits = 0, value = 0;
  for (const letter of secret) {
    value = ((value << 5) | BASE32.indexOf(letter)) & 0xfff;
    bits += 5;
    if (bits >= 8) { bits -= 8; out.push((value >> bits) & 255); }
  }
  return Buffer.from(out);
}
export const validTotp = (t) => !!t && typeof t === "object" && typeof t.secret === "string" && secretForm.test(t.secret) && TOTP_ALGORITHMS.includes(t.algorithm)
  && Number.isInteger(t.digits) && t.digits >= 6 && t.digits <= 8 && Number.isInteger(t.period) && t.period >= 10 && t.period <= 300;
export function totpCode({ secret, algorithm, digits, period }, now = Date.now()) {
  const counter = Buffer.alloc(8), key = secretBytes(secret);
  counter.writeBigUInt64BE(BigInt(Math.floor(now / 1000 / period)));
  const mac = crypto.createHmac(algorithm.toLowerCase(), key).update(counter).digest();
  key.fill(0);
  return String((mac.readUInt32BE(mac[mac.length - 1] & 15) & 0x7fffffff) % 10 ** digits).padStart(digits, "0");
}
