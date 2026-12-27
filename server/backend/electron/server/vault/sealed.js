// The backend's end of a sealed value. It receives a value for ONE opening (`fill`) and the parts of ONE import (`import`): a key pair that never leaves
// this process, and what was sealed to it. And it seals one: a password a person typed in the streamed browser, to the key of their device (`save`). The bytes are the
// contract's (server/gateway/vault-contract.js, "Ciphertexts"); the backend cannot import the gateway (it is not in the container),
// so this is its own copy, held to the contract and to vault-vectors.json by server/backend/test/login-sealed.test.js.
import crypto from "node:crypto";

export const FORM = Object.freeze({ prefix: "v1.", bound: "cbase/vault/v1", curve: "prime256v1", nonceBytes: 12, tagBytes: 16, keyBytes: 32, publicKeyBytes: 65, padTo: 256, openingNonceBytes: 32,
  /** Per kind: what stands in the info string and, in this order, in the bound data. */
  kinds: Object.freeze({ fill: Object.freeze(["grantId", "nonce", "origin", "entryId"]), save: Object.freeze(["offerId", "origin", "username"]), import: Object.freeze(["importId", "n", "site"]) }) });

/** The bytes of base64url in its one spelling, `null` for anything else. */
export function fromBase64url(text, bytes = null) {
  if (typeof text !== "string" || !text) return null;
  const raw = Buffer.from(text, "base64url");
  return raw.toString("base64url") === text && (bytes === null || raw.length === bytes) ? raw : null;
}

const keyOf = (kind, shared, ephemeral, recipient) => Buffer.from(crypto.hkdfSync("sha256", shared, Buffer.concat([ephemeral, recipient]), Buffer.from(`cbase/v1/${kind}`), FORM.keyBytes));
/** A value with a line break would be two lines and could stand for another one. */
const boundOf = (kind, values) => {
  const lines = FORM.kinds[kind].map((k) => String(values[k] ?? ""));
  if (lines.some((l) => /[\r\n]/.test(l))) throw new Error("bound data with a line break");
  return Buffer.from([FORM.bound, kind, ...lines].join("\n"), "utf8");
};

/**
 * → `{ publicKey, open(sealed, bound) }`; `bound` as FORM.kinds says for this `kind`. `open` returns the value or `null` (another key, another grant,
 * another website, a changed bit, not JSON). The private key lives in this closure and goes with the last reference to it.
 */
export function newReceiver(privateKey = null, kind = "fill") {
  const pair = crypto.createECDH(FORM.curve);
  if (privateKey) pair.setPrivateKey(privateKey); else pair.generateKeys();
  const mine = pair.getPublicKey();
  return {
    publicKey: mine.toString("base64url"),
    open(sealed, bound) {
      const raw = typeof sealed === "string" && sealed.startsWith(FORM.prefix) ? fromBase64url(sealed.slice(FORM.prefix.length)) : null;
      const head = FORM.publicKeyBytes + FORM.nonceBytes;
      if (!raw || raw.length <= head + FORM.tagBytes) return null;
      const theirs = raw.subarray(0, FORM.publicKeyBytes);
      let shared = null, key = null, plain = null;
      try {
        shared = pair.computeSecret(theirs); // throws for bytes that are no point of the curve
        key = keyOf(kind, shared, theirs, mine);
        const d = crypto.createDecipheriv("aes-256-gcm", key, raw.subarray(FORM.publicKeyBytes, head), { authTagLength: FORM.tagBytes });
        d.setAAD(boundOf(kind, bound));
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

/** Seals `value` to a public key of a device, which `null` says is none. `fixed` (`{ ephemeralKey, nonce }`) is the vectors' alone. */
export function sealTo(publicKey, value, bound, kind = "save", fixed = {}) {
  const theirs = fromBase64url(publicKey, FORM.publicKeyBytes);
  if (!theirs) return null;
  const pair = crypto.createECDH(FORM.curve);
  let shared = null, key = null, plain = null;
  try {
    if (fixed.ephemeralKey) pair.setPrivateKey(fixed.ephemeralKey); else pair.generateKeys();
    const mine = pair.getPublicKey(), nonce = fixed.nonce ?? crypto.randomBytes(FORM.nonceBytes);
    try { shared = pair.computeSecret(theirs); } catch { return null; } // no point of the curve
    key = keyOf(kind, shared, mine, theirs);
    plain = Buffer.from(JSON.stringify(value), "utf8");
    // Filled up with spaces, so that the length says nothing about the password.
    const whole = Buffer.concat([plain, Buffer.alloc((FORM.padTo - (plain.length % FORM.padTo)) % FORM.padTo, 0x20)]);
    const c = crypto.createCipheriv("aes-256-gcm", key, nonce, { authTagLength: FORM.tagBytes });
    c.setAAD(boundOf(kind, bound));
    const body = Buffer.concat([c.update(whole), c.final()]);
    whole.fill(0);
    return `${FORM.prefix}${Buffer.concat([mine, nonce, body, c.getAuthTag()]).toString("base64url")}`;
  } finally { for (const b of [shared, key, plain]) b?.fill(0); }
}
