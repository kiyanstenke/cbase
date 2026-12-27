// What this app needs of the sheet of the sign-in and the password vault, server/gateway/vault-contract.js (that file is not in the
// bundle). Copied by name and value; client/test/vault-crypto.test.mjs holds every one against the source. Change it there, never here.
export const ID_FORM = "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$";
export const REQUEST_ID_FORM = "^[A-Za-z0-9_-]{16,64}$";
export const TOTP_SECRET_FORM = "^[A-Z2-7]{2,512}$";
export const KDF = Object.freeze({ legacy: 1, scheme: 2, saltBytes: 16, proofBytes: 32, iterations: 600_000, minIterations: 600_000, maxIterations: 5_000_000 });
export const INFO = Object.freeze({
  signIn: "cbase/v1/sign-in", vaultWrap: "cbase/v1/vault-wrap", deviceWrap: "cbase/v1/device-wrap", passkeyWrap: "cbase/v1/passkey-wrap",
  entries: "cbase/v1/entries", vaultAuth: "cbase/v1/vault-auth", fill: "cbase/v1/fill", save: "cbase/v1/save", import: "cbase/v1/import",
});
export const FORMAT = Object.freeze({ prefix: "v1.", bound: "cbase/vault/v1", nonceBytes: 12, tagBytes: 16, padTo: 256, keyBytes: 32, publicKeyBytes: 65 });
export const BOUND = Object.freeze({
  entry: Object.freeze(["entry", "userId", "entryId", "keyGen", "rev", "sites", "username"]),
  wrap: Object.freeze(["wrap-<kind>", "userId", "wrapId", "keyGen"]),
  fill: Object.freeze(["fill", "grantId", "nonce", "origin", "entryId"]),
  save: Object.freeze(["save", "offerId", "origin", "username"]),
  import: Object.freeze(["import", "importId", "n", "site"]),
  aside: Object.freeze(["aside", "userId", "id", "keyGen", "kind", "origin", "entryId"]),
});
/** The websites a standing permission is used for: over https, or on this machine. Anywhere else others on the way could read the password. */
export const STANDING_SITE = "^(https://.+|http://(localhost|127(\\.[0-9]{1,3}){3}|\\[::1\\]|[^/:]+\\.(localhost|cbase))(:[0-9]+)?)$";
export const VAULT_HEADER = "x-cbase-vault";
export const TOTP_ALGORITHMS = Object.freeze(["SHA1", "SHA256", "SHA512"]);
export const WRAP_KINDS = Object.freeze(["password", "device", "passkey"]);
export const PASSWORD_WRAP_STATES = Object.freeze(["none", "current", "former", "locked"]);
export const SCOPE_KINDS = Object.freeze(["project", "workspace", "all"]);
export const KEY_STATES = Object.freeze(["none", "ready", "lost", "missing", "foreign", "refused"]);
/** A password set aside, beside the entries: suggested for a website that has not taken it yet, or what an entry had before. */
export const ASIDE_KINDS = Object.freeze(["new", "former"]);
export const PURPOSES = Object.freeze(["login", "code", "human"]);
export const OUTCOMES = Object.freeze([
  "signed_in", "rejected", "code_needed", "captcha", "unknown", "page_changed", "foreign_frame", "ambiguous", "unsupported", "no_form", "timeout", "other_site",
  "second_step", "too_long", "certificate_warning", "name_missing", "filled",
]);
export const GATEWAY_OUTCOMES = Object.freeze(["sent", "failed", "declined"]);
/** What an opening finds instead of a form that can be filled in: `status` of a refusal with NO_FORM. */
export const NO_FORM_STATUSES = Object.freeze(["no_form", "timeout", "certificate_warning", "ambiguous", "unsupported", "foreign_frame", "page_changed"]);
/** `new-password` stands alone, only with purpose "human". */
export const FILL_FIELDS = Object.freeze(["username", "password", "code", "new-password"]);
/** Of LIMITS only what this app checks, before it sends or when an answer comes in. */
export const LIMITS = Object.freeze({
  entries: 2_000, sites: 10, scopes: 50, wraps: 20, site: 300, username: 320, password: 1_024, note: 10_000, label: 80, id: 128, reason: 500, cipher: 49_152, sealed: 8_192, standingPerEntryHour: 3, never: 500, aside: 100, domains: 30,
});
export const PASSWORD_RULE = Object.freeze({
  minLength: 14, minCollapsed: 12, nameLength: 4, runLength: 3, itemLength: 4, itemWeight: 3,
  rows: Object.freeze(["abcdefghijklmnopqrstuvwxyz", "01234567890", "qwertyuiop", "asdfghjkl", "zxcvbnm", "qwertzuiop", "yxcvbnm"]),
  reasons: Object.freeze(["short", "name", "common", "weak"]),
  words: 5, wordCount: 7_776,
  lists: Object.freeze({ words: "vault-words.txt", common: "vault-common-passwords.txt" }),
});
/** SHA-256 of the two lists (`passwordRule.lists` of vault-vectors.json): other bytes are not used. */
export const LIST_SHA = Object.freeze({
  words: "b5e3d0ad7d95e45e01f3fccd04783e5a61b038d701ccad47fcab1c5f880ddf54",
  common: "1396fb45cb951f7ae8197e84b766d5d1f78567398fbda860aa5f61e94c24c2f9",
});
