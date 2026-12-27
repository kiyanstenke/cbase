// The cryptography of the sign-in and of the vault as far as the gateway computes it itself: the proof of a password (only on the
// ways an older app takes), the sealed value of a standing permission, one-time codes. Pure, Node's crypto alone. The names, sizes
// and bound data come from vault-contract.js, the bytes are pinned by vault-vectors.json (guard vault-vectors.test.js). What a
// DEVICE computes (wraps, entries) is not here: the gateway has no key for it; the tests play the device in vault-device.mjs.
import crypto from "node:crypto";
import { promisify } from "node:util";
import { BOUND, FORMAT, INFO, KDF, TOTP_ALGORITHMS, TOTP_SECRET_FORM } from "./vault-contract.js";

const pbkdf2 = promisify(crypto.pbkdf2);

/** base64url in its one spelling, `null` for anything else (padding, foreign letters, another length than `bytes`). */
export function fromBase64url(text, bytes = null) {
  if (typeof text !== "string" || !text) return null;
  const raw = Buffer.from(text, "base64url");
  if (raw.toString("base64url") !== text) return null;
  return bytes === null || raw.length === bytes ? raw : null;
}

/** Equal in constant time; the hash takes the length out of the comparison. */
export function sameSecret(a, b) {
  const h = (x) => crypto.createHash("sha256").update(x).digest();
  return crypto.timingSafeEqual(h(a), h(b));
}

export const hkdf = (key, info, salt = Buffer.alloc(0)) => Buffer.from(crypto.hkdfSync("sha256", key, salt, Buffer.from(info), FORMAT.keyBytes));

/** Salt and rounds of an account as a client may name them. */
export function validKdf({ salt, iterations }) {
  return fromBase64url(salt, KDF.saltBytes) !== null && Number.isInteger(iterations) && iterations >= KDF.minIterations && iterations <= KDF.maxIterations;
}
export const validProof = (proof) => fromBase64url(proof, KDF.proofBytes) !== null;

export async function masterKey(password, salt, iterations) {
  return pbkdf2(Buffer.from(String(password).normalize("NFKC"), "utf8"), Buffer.from(salt, "base64url"), iterations, FORMAT.keyBytes, "sha256");
}
const proofFrom = (master) => hkdf(master, INFO.signIn).toString("base64url");
/** The proof of a readable password — what a new client computes itself and sends in its place. */
export async function proofOf(password, salt, iterations) {
  return proofFrom(await masterKey(password, salt, iterations));
}
/** The same in one step, holding up the event loop for as long as it takes (createUser without a credential). */
export const proofOfAtOnce = (password, salt, iterations) =>
  proofFrom(crypto.pbkdf2Sync(Buffer.from(String(password).normalize("NFKC"), "utf8"), Buffer.from(salt, "base64url"), iterations, FORMAT.keyBytes, "sha256"));

/** The bound data of a ciphertext: the lines of BOUND[kind]. A value with a line break could stand for two lines, so it throws. */
export function boundData(kind, values, { wrapKind = "" } = {}) {
  const lines = BOUND[kind].map((name, i) => {
    if (i === 0) return name.replace("<kind>", wrapKind);
    const value = name === "sites" ? [...values.sites].sort().join(" ") : String(values[name] ?? "");
    if (/[\r\n]/.test(value)) throw new Error(`bound data: ${name} contains a line break`);
    return value;
  });
  return Buffer.from([FORMAT.bound, ...lines].join("\n"), "utf8");
}

/** JSON filled up with spaces to a multiple of FORMAT.padTo, so the length of a password does not show (JSON.parse skips them). */
export function padded(value) {
  const raw = Buffer.from(JSON.stringify(value), "utf8");
  return Buffer.concat([raw, Buffer.alloc((FORMAT.padTo - (raw.length % FORMAT.padTo)) % FORMAT.padTo, 0x20)]);
}

/** nonce ‖ ciphertext ‖ tag */
export function encrypt(key, plain, bound, nonce = crypto.randomBytes(FORMAT.nonceBytes)) {
  const c = crypto.createCipheriv("aes-256-gcm", key, nonce, { authTagLength: FORMAT.tagBytes });
  c.setAAD(bound);
  return Buffer.concat([nonce, c.update(plain), c.final(), c.getAuthTag()]);
}
/** The plaintext, `null` when the key, the bound data or a single bit is wrong. */
export function decrypt(key, combined, bound) {
  if (combined.length < FORMAT.nonceBytes + FORMAT.tagBytes) return null;
  const d = crypto.createDecipheriv("aes-256-gcm", key, combined.subarray(0, FORMAT.nonceBytes), { authTagLength: FORMAT.tagBytes });
  d.setAAD(bound);
  d.setAuthTag(combined.subarray(combined.length - FORMAT.tagBytes));
  try { return Buffer.concat([d.update(combined.subarray(FORMAT.nonceBytes, combined.length - FORMAT.tagBytes)), d.final()]); } catch { return null; }
}

/** Whether these 65 bytes are a point of P-256 (a foreign answer could name anything). */
export function validPublicKey(text) {
  const raw = fromBase64url(text, FORMAT.publicKeyBytes);
  if (!raw || raw[0] !== 4) return false;
  try { crypto.ECDH.convertKey(raw, "prime256v1", undefined, undefined, "uncompressed"); return true; } catch { return false; }
}

/** The key both sides of a sealed value agree on: both public keys go into the salt, so it belongs to exactly this pair, and the info string to one `kind`
 *  (`fill`, `save`, `import`). */
export const fillKey = (shared, ephemeral, recipient, kind = "fill") => hkdf(shared, INFO[kind], Buffer.concat([ephemeral, recipient]));

/** Seals `value` (`{ username, password }` or `{ code }`) to the key of ONE opening — here only for a standing permission; a person's
 *  value is sealed on their device in the same form. `ephemeral` and `nonce` are fixed by the vectors alone, the other kinds are the tests' (vault-device.mjs). */
export function sealFill(value, publicKey, bound, { ephemeralKey = null, nonce = undefined, kind = "fill" } = {}) {
  const pair = crypto.createECDH("prime256v1");
  if (ephemeralKey) pair.setPrivateKey(ephemeralKey); else pair.generateKeys();
  const mine = pair.getPublicKey();
  const theirs = Buffer.from(publicKey, "base64url");
  const plain = padded(value);
  const sealed = encrypt(fillKey(pair.computeSecret(theirs), mine, theirs, kind), plain, bound, nonce);
  plain.fill(0);
  return `${FORMAT.prefix}${Buffer.concat([mine, sealed]).toString("base64url")}`;
}

// ── One-time codes (RFC 6238) ────────────────────────────────────────────────────────────────────────────────────────────────
const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const secretForm = new RegExp(TOTP_SECRET_FORM);
/** The bytes of a secret in the stored form (the device has brought a pasted one into it), `null` for anything else. */
export function base32Bytes(text) {
  if (typeof text !== "string" || !secretForm.test(text)) return null;
  const out = [];
  let bits = 0, value = 0;
  for (const letter of text) {
    value = ((value << 5) | BASE32.indexOf(letter)) & 0xfff;
    bits += 5;
    if (bits >= 8) { bits -= 8; out.push((value >> bits) & 255); }
  }
  return out.length ? Buffer.from(out) : null;
}
export function validTotp(totp) {
  return !!totp && typeof totp === "object" && base32Bytes(totp.secret) !== null
    && TOTP_ALGORITHMS.includes(totp.algorithm) && Number.isInteger(totp.digits) && totp.digits >= 6 && totp.digits <= 8
    && Number.isInteger(totp.period) && totp.period >= 10 && totp.period <= 300;
}
export function totpCode({ secret, algorithm, digits, period }, now = Date.now()) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(now / 1000 / period)));
  const mac = crypto.createHmac(algorithm.toLowerCase(), base32Bytes(secret)).update(counter).digest();
  const at = mac[mac.length - 1] & 15;
  return String((mac.readUInt32BE(at) & 0x7fffffff) % 10 ** digits).padStart(digits, "0");
}
