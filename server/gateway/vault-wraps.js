// The way into a vault by password. The vault key is wrapped on the device with a key from the password; the gateway puts a second
// seal around that wrap with its own key file (vault-key.js), so gateway.db alone is no material for guessing passwords. It opens the
// second seal only for someone who proves the password the wrap belongs to — a stolen session gets nothing to guess on.
// Device and passkey wraps need neither: their keys are 32 random bytes.
import { BYTE_FIELDS, FORMAT, ID_FORM, LIMITS, WRAP_FIELDS } from "./vault-contract.js";
import { fromBase64url, sameSecret } from "./vault-crypto.js";
import { exactKeys } from "./resources.js";
import * as store from "./vault-store.js";
import crypto from "node:crypto";

const idForm = new RegExp(ID_FORM);
export const validId = (id) => typeof id === "string" && idForm.test(id);
/** A wrap holds exactly one key: any other length is something else. */
export const validWrapCipher = (c) => typeof c === "string" && c.startsWith(FORMAT.prefix)
  && fromBase64url(c.slice(FORMAT.prefix.length), FORMAT.nonceBytes + FORMAT.keyBytes + FORMAT.tagBytes) !== null;
export function wrapFault(wrap) {
  return exactKeys(wrap, WRAP_FIELDS) || (!validId(wrap.id) ? "id: a UUID in lower case" : validWrapCipher(wrap.cipher) ? null : "cipher: not in the agreed form");
}

export const authHash = (vaultAuth) => crypto.createHash("sha256").update(String(vaultAuth)).digest("hex");
export const validAuth = (v) => fromBase64url(v, BYTE_FIELDS.vaultAuth) !== null;
/** Whether the header of a request proves this vault open. */
export function authMatches(vaultRow, header) {
  return typeof header === "string" && header.length <= LIMITS.label && !!vaultRow && sameSecret(authHash(header), vaultRow.auth_hash);
}

export function passwordWraps({ key }) {
  const bound = (userId, wrapId, keyGen) => ["password-wrap", userId, wrapId, keyGen];
  /** The row for vault-store.js rewrapPassword (without the proof's hash), null while the key file is not usable. */
  function sealed(userId, { id, cipher }, keyGen) {
    const s = key.seal(Buffer.from(cipher), bound(userId, id, keyGen));
    return s && { id, keyGen, wrap: s.sealed, keyId: s.keyId };
  }
  const readable = (row, userId) => (row ? key.open(row.wrap, bound(userId, row.id, row.key_gen)) : null);
  return {
    sealed,
    /** One of PASSWORD_WRAP_STATES. */
    state(userId) {
      const row = store.passwordWrap(userId);
      return !row ? "none" : readable(row, userId) ? row.state : "locked";
    },
    /** What the device made — for the caller who has proved the wrap's password. */
    open(userId) { return readable(store.passwordWrap(userId), userId)?.toString("utf8") ?? null; },
    /** What a password change does with the vault: `{ wrap }` (null = it stays with the former password) or a refusal. */
    forNewPassword(userId, given, header) {
      const vault = store.vaultOf(userId);
      if (!given) {
        // Without the new wrap the new password would not open the vault. Not asked for where nobody could open the old one either.
        if (this.state(userId) === "current") return { status: 409, code: "VAULT_REWRAP", error: "The change has to carry the vault key wrapped with the new password." };
        return { wrap: null };
      }
      const fault = wrapFault(given);
      if (fault) return { status: 400, code: "BODY", error: `vaultWrap: ${fault}` };
      if (!vault) return { status: 404, code: "NO_VAULT", error: "No vault" };
      if (!authMatches(vault, header)) return { status: 403, code: "VAULT_LOCKED", error: "Open the vault first" };
      return { wrap: sealed(userId, given, vault.key_gen) };
    },
  };
}
