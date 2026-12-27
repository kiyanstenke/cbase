// What the web client needs of the sheet `server/gateway/vault-contract.js` (sign-in with a proof, password vault). The sheet lies in
// the gateway and is not imported here; web/test/vault-contract.test.mjs holds every export of it against this file — mirrored with the
// same value, or named there with the reason why the web does without it. No imports.

export const ID_FORM = "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$";
export const BYTE_FIELDS = { salt: 16, proof: 32, currentProof: 32, vaultAuth: 32, prfSalt: 32, nonce: 32, publicKey: 65 } as const;
export const TOTP_SECRET_FORM = "^[A-Z2-7]{2,512}$";

export const KDF = { legacy: 1, scheme: 2, saltBytes: 16, proofBytes: 32, iterations: 600_000, minIterations: 600_000, maxIterations: 5_000_000 } as const;
export const INFO = {
  signIn: "cbase/v1/sign-in",
  vaultWrap: "cbase/v1/vault-wrap",
  deviceWrap: "cbase/v1/device-wrap",
  passkeyWrap: "cbase/v1/passkey-wrap",
  entries: "cbase/v1/entries",
  vaultAuth: "cbase/v1/vault-auth",
  fill: "cbase/v1/fill",
  save: "cbase/v1/save",
  import: "cbase/v1/import",
} as const;
export const FORMAT = { prefix: "v1.", bound: "cbase/vault/v1", nonceBytes: 12, tagBytes: 16, padTo: 256, keyBytes: 32, publicKeyBytes: 65 } as const;
export const BOUND = {
  entry: ["entry", "userId", "entryId", "keyGen", "rev", "sites", "username"],
  wrap: ["wrap-<kind>", "userId", "wrapId", "keyGen"],
  fill: ["fill", "grantId", "nonce", "origin", "entryId"],
  save: ["save", "offerId", "origin", "username"],
  import: ["import", "importId", "n", "site"],
  aside: ["aside", "userId", "id", "keyGen", "kind", "origin", "entryId"],
} as const;
export const VAULT_HEADER = "x-cbase-vault";

export const WRAP_KINDS = ["password", "device", "passkey"] as const;
export type WrapKind = (typeof WRAP_KINDS)[number];
export const PASSWORD_WRAP_STATES = ["none", "current", "former", "locked"] as const;
export type PasswordState = (typeof PASSWORD_WRAP_STATES)[number];
export const SCOPE_KINDS = ["project", "workspace", "all"] as const;
export type ScopeKind = (typeof SCOPE_KINDS)[number];
export const KEY_STATES = ["none", "ready", "lost", "missing", "foreign", "refused"] as const;
export type KeyState = (typeof KEY_STATES)[number];

export const ENTRY_FIELDS = ["rev", "keyGen", "sites", "username", "hasPassword", "hasTotp", "hasNote", "cipher", "scopes"] as const;
/** A password set aside, beside the entries: suggested for a website that has not taken it yet, or what an entry had before. */
export const ASIDE_KINDS = ["new", "former"] as const;
export type AsideKind = (typeof ASIDE_KINDS)[number];
export const ASIDE_FIELDS = ["kind", "entryId", "origin", "username", "keyGen", "cipher"] as const;
export const STANDING_FIELDS = ["password", "totp"] as const;
export const TOTP_FIELDS = ["secret", "algorithm", "digits", "period"] as const;
export const TOTP_ALGORITHMS = ["SHA1", "SHA256", "SHA512"] as const;
export type TotpAlgorithm = (typeof TOTP_ALGORITHMS)[number];
export const SCOPE_FIELDS = ["kind", "id"] as const;
export const WRAP_FIELDS = ["id", "cipher"] as const;
export const UPGRADE_FIELDS = ["salt", "iterations", "proof"] as const;
export const NEW_PROOF_FIELDS = ["proof", "salt", "iterations"] as const;
export const DELETE_PROOF_FIELDS = ["proof"] as const;
/** How a server from before 0.16 answers the start of a sign-in: either of these, and only such a server does. */
export const OLD_SERVER_START: readonly { status: number; gateway?: true }[] = [{ status: 401, gateway: true }, { status: 404 }];

/** `code` of a refusal → HTTP status; texts.ts has a sentence for each. */
export const CODES = {
  BODY: 400, STANDING_HTTP: 400, PROOF: 403, VAULT_LOCKED: 403, NO_VAULT: 404, NOT_FOUND: 404, VAULT_EXISTS: 409, NEW_PASSWORD: 409, VAULT_REWRAP: 409, SIGN_IN_AGAIN: 409, REV: 409,
  KEY_GEN: 409, ENTRY: 409, FULL: 409, NO_FORM: 409, BUSY: 409, GRANT_GONE: 410, REQUEST_GONE: 410, TOO_LARGE: 413, BRAKE: 429, VAULT_KEY: 503, BACKEND: 502,
} as const;
export type Code = keyof typeof CODES;
export const LOG_KINDS = [
  "fill", "declined", "created", "rotated", "rewrapped", "entry-added", "entry-changed", "entry-deleted", "imported", "scopes", "domains",
  "standing-on", "standing-off", "wrap-added", "wrap-removed", "exported", "password-reset", "never",
] as const;
export type LogKind = (typeof LOG_KINDS)[number];
export const OUTCOMES = [
  "signed_in", "rejected", "code_needed", "captcha", "unknown", "page_changed", "foreign_frame", "ambiguous", "unsupported", "no_form", "timeout", "other_site",
  "second_step", "too_long", "certificate_warning", "name_missing", "filled",
] as const;
/** What an opening finds instead of a form that can be filled in: `status` of a refusal with NO_FORM. */
export const NO_FORM_STATUSES = ["no_form", "timeout", "certificate_warning", "ambiguous", "unsupported", "foreign_frame", "page_changed"] as const;
/** The websites a standing permission is used for: over https, or on this machine. Anywhere else the others on the way could read the password. */
export const STANDING_SITE = "^(https://.+|http://(localhost|127(\\.[0-9]{1,3}){3}|\\[::1\\]|[^/:]+\\.(localhost|cbase))(:[0-9]+)?)$";
/** What a waiting sign-in asks for, and what is sealed for it. */
export const PURPOSES = ["login", "code", "human"] as const;
export type Purpose = (typeof PURPOSES)[number];
/** `new-password` stands alone, only with purpose `human`; `limits` says how many characters the website lets it have. */
export const FILL_FIELDS = ["username", "password", "code", "new-password"] as const;
export type FillField = (typeof FILL_FIELDS)[number];
export const LIMITS_FIELDS = ["min", "max"] as const;
export const GATEWAY_OUTCOMES = ["sent", "failed", "declined"] as const;
export type Outcome = (typeof OUTCOMES)[number] | (typeof GATEWAY_OUTCOMES)[number];

/** The limits the web checks before it sends; the gateway holds the others alone. */
export const LIMITS = { entries: 2_000, sites: 10, scopes: 50, wraps: 20, site: 300, username: 320, reason: 500, password: 1_024, note: 10_000, label: 80, cipher: 48 * 1024, importBatch: 100, grantMs: 90_000, never: 500, aside: 100, sealed: 8 * 1024 } as const;

export const PASSWORD_RULE = {
  minLength: 14,
  minCollapsed: 12,
  nameLength: 4,
  runLength: 3,
  itemLength: 4,
  itemWeight: 3,
  rows: ["abcdefghijklmnopqrstuvwxyz", "01234567890", "qwertyuiop", "asdfghjkl", "zxcvbnm", "qwertzuiop", "yxcvbnm"],
  reasons: ["short", "name", "common", "weak"],
  words: 5,
  wordCount: 7_776,
  lists: { words: "vault-words.txt", common: "vault-common-passwords.txt" },
} as const;
export type PasswordFault = (typeof PASSWORD_RULE.reasons)[number];
/** A sign-in password that opens no vault: the gateway's PASSWORD_MIN (users.js). It cannot check a proof, so the client does. */
export const SIGN_IN_PASSWORD_MIN = 8;
