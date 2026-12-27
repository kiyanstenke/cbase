// The one interface of the two ways to compute: `web-way.ts` (WebCrypto) and `plain-way.ts` (JavaScript). WebCrypto exists only on a secure
// page; over plain http in a local network, a supported setup, the browser has no `crypto.subtle` and the plain way takes its place —
// for the proof of the password, a password change with a vault, and typing into a form. Both give the same bytes (vault-crypto.test.mjs).
import type { Bytes } from "./bytes.js";
import type { TotpAlgorithm } from "./contract.js";

export interface Way {
  pbkdf2(password: Bytes, salt: Bytes, iterations: number): Promise<Bytes>;
  hkdf(key: Bytes, info: string, salt?: Bytes): Promise<Bytes>;
  /** AES-256-GCM: ciphertext ‖ tag. */
  encrypt(key: Bytes, nonce: Bytes, plain: Bytes, bound: Bytes): Promise<Bytes>;
  /** `null` when the key, the bound data or a single bit is wrong. */
  decrypt(key: Bytes, nonce: Bytes, sealed: Bytes, bound: Bytes): Promise<Bytes | null>;
  hmac(algorithm: TotpAlgorithm, key: Bytes, data: Bytes): Promise<Bytes>;
  /** P-256 with a key pair for this one call: its public key and what both sides share. Throws for bytes that are no point of the curve.
   *  `pair`: fixed by the vectors alone. */
  agree(theirs: Bytes, pair?: FixedPair): Promise<{ mine: Bytes; shared: Bytes }>;
  /** A key pair that stays for a while: the page hands out the public key and hears later what was sealed to it. `shared` throws like `agree`. */
  pair(fixed?: FixedPair): Promise<OwnPair>;
}
export type FixedPair = { scalar: Bytes; publicKey: Bytes };
export type OwnPair = { publicKey: Bytes; shared(theirs: Bytes): Promise<Bytes> };
