// WebCrypto. Keys go in as bytes and never come out of the browser's own objects again, except where the contract needs the bytes.
import { toBase64url, utf8, type Bytes } from "./bytes.js";
import type { Way } from "./ways.js";

const HASH = { SHA1: "SHA-1", SHA256: "SHA-256", SHA512: "SHA-512" } as const;
const CURVE = { name: "ECDH", namedCurve: "P-256" } as const;
const bytes = (b: ArrayBuffer): Bytes => new Uint8Array(b);

export const webWay: Way = {
  async pbkdf2(password, salt, iterations) {
    const key = await crypto.subtle.importKey("raw", password, "PBKDF2", false, ["deriveBits"]);
    return bytes(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, key, 256));
  },
  async hkdf(raw, info, salt = new Uint8Array(0)) {
    const key = await crypto.subtle.importKey("raw", raw, "HKDF", false, ["deriveBits"]);
    return bytes(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info: utf8(info) }, key, 256));
  },
  async encrypt(raw, iv, plain, bound) {
    const key = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt"]);
    return bytes(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: bound }, key, plain));
  },
  async decrypt(raw, iv, sealed, bound) {
    const key = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["decrypt"]);
    try { return bytes(await crypto.subtle.decrypt({ name: "AES-GCM", iv, additionalData: bound }, key, sealed)); } catch { return null; }
  },
  async hmac(algorithm, raw, data) {
    const key = await crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: HASH[algorithm] }, false, ["sign"]);
    return bytes(await crypto.subtle.sign("HMAC", key, data));
  },
  async agree(theirs, pair) {
    const own = await webWay.pair(pair);
    return { mine: own.publicKey, shared: await own.shared(theirs) };
  },
  async pair(fixed) {
    let own: CryptoKey, publicKey: Bytes;
    if (fixed) {
      publicKey = fixed.publicKey;
      const jwk = { kty: "EC", crv: "P-256", d: toBase64url(fixed.scalar), x: toBase64url(publicKey.slice(1, 33)), y: toBase64url(publicKey.slice(33)) };
      own = await crypto.subtle.importKey("jwk", jwk, CURVE, false, ["deriveBits"]);
    } else {
      const made = await crypto.subtle.generateKey(CURVE, false, ["deriveBits"]);
      own = made.privateKey;
      publicKey = bytes(await crypto.subtle.exportKey("raw", made.publicKey));
    }
    return {
      publicKey,
      async shared(theirs) {
        // `raw` takes the compressed form of a point as well: the contract has 65 bytes, beginning with 4.
        if (theirs.length !== 65 || theirs[0] !== 4) throw new Error("not a public key");
        const other = await crypto.subtle.importKey("raw", theirs, CURVE, false, []);
        return bytes(await crypto.subtle.deriveBits({ name: "ECDH", public: other }, own, 256));
      },
    };
  },
};
