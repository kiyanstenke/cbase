// The receiving end of ONE opening: a key pair that never leaves this process, and the value sealed to it. The bytes are the
// contract's (server/gateway/vault-contract.js, "Ciphertexts"); the backend cannot import the gateway (it is not in the container),
// so this is its own copy, held to the contract and to vault-vectors.json by server/backend/test/login-sealed.test.js.
import crypto from "node:crypto";

export const FORM = Object.freeze({ prefix: "v1.", bound: "cbase/vault/v1", kind: "fill", info: "cbase/v1/fill", curve: "prime256v1", nonceBytes: 12, tagBytes: 16, keyBytes: 32, publicKeyBytes: 65, openingNonceBytes: 32 });

/** The bytes of base64url in its one spelling, `null` for anything else. */
export function fromBase64url(text, bytes = null) {
  if (typeof text !== "string" || !text) return null;
  const raw = Buffer.from(text, "base64url");
  return raw.toString("base64url") === text && (bytes === null || raw.length === bytes) ? raw : null;
}

/**
 * → `{ publicKey, open(sealed, { grantId, nonce, origin, entryId }) }`. `open` returns the value or `null` (another key, another grant,
 * another website, a changed bit, not JSON). The private key lives in this closure and goes with the last reference to it.
 */
export function newReceiver(privateKey = null) {
  const pair = crypto.createECDH(FORM.curve);
  if (privateKey) pair.setPrivateKey(privateKey); else pair.generateKeys();
  const mine = pair.getPublicKey();
  return {
    publicKey: mine.toString("base64url"),
    open(sealed, { grantId, nonce, origin, entryId }) {
      const raw = typeof sealed === "string" && sealed.startsWith(FORM.prefix) ? fromBase64url(sealed.slice(FORM.prefix.length)) : null;
      const head = FORM.publicKeyBytes + FORM.nonceBytes;
      if (!raw || raw.length <= head + FORM.tagBytes) return null;
      const theirs = raw.subarray(0, FORM.publicKeyBytes);
      let shared = null, key = null, plain = null;
      try {
        shared = pair.computeSecret(theirs); // throws for bytes that are no point of the curve
        key = Buffer.from(crypto.hkdfSync("sha256", shared, Buffer.concat([theirs, mine]), Buffer.from(FORM.info), FORM.keyBytes));
        const d = crypto.createDecipheriv("aes-256-gcm", key, raw.subarray(FORM.publicKeyBytes, head), { authTagLength: FORM.tagBytes });
        d.setAAD(Buffer.from([FORM.bound, FORM.kind, grantId, nonce, origin, entryId].join("\n"), "utf8"));
        d.setAuthTag(raw.subarray(raw.length - FORM.tagBytes));
        const start = d.update(raw.subarray(head, raw.length - FORM.tagBytes));
        try { d.final(); } catch (e) { start.fill(0); throw e; }
        plain = start;
        return JSON.parse(plain.toString("utf8"));
      } catch { return null; } // never the reason: it could quote what was inside
      finally { for (const b of [shared, key, plain]) b?.fill(0); } // the parsed strings are dropped by whoever called
    },
  };
}
