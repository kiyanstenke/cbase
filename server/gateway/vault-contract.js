// The contract of the sign-in without a readable password and of the password vault, between gateway, backend, web, iOS and the
// window of the desktop app — as ONE sheet without imports. The gateway serves exactly the routes listed here (vault-routes.js
// dispatches from ROUTES, so a route that is not on the sheet does not exist), and every client is built against it. The bytes
// (derivation, wraps, entries, sealed values, codes, the password rule) are pinned by vault-vectors.json: an implementation in
// another language is right when it reproduces that file. What the fields mean: README.md, "Password vault".
//
// "Characters" are UTF-16 units in LIMITS (`length` in JavaScript, `utf16.count` in Swift) and code points in PASSWORD_RULE and for
// `reason`. Text is well-formed (no half of a surrogate pair) and, in a note, holds no control characters but tab and line break.

// ── Forms ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
/** Every id a client makes (entries, wraps) and every grant: a UUID in LOWER case. The same spelling stands in the path, in the body
 *  and in the bound data; Swift's `uuidString` is upper case and has to be lowered first. Another form is a 400 BODY. */
export const ID_FORM = "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$";
/** The id of a request, made by the backend. */
export const REQUEST_ID_FORM = "^[A-Za-z0-9_-]{16,64}$";
/** The header that names the gateway's own hosts to the container on the way to everything under LOGINS_PATH: exactly those of the request and of GW_PUBLIC_ORIGIN, joined with a
 *  comma. Whatever a client puts there is taken out. An import never touches the cookies of these hosts, and without the header there is none. */
export const PUBLIC_HOST_HEADER = "x-cbase-public-host";
export const LOGINS_PATH = "/api/logins";
/** The id an installation gives itself, kept for as long as it is installed: the same at the sign-in and in its wrap. */
export const DEVICE_ID_FORM = "^[\\x21-\\x7e]{1,128}$";
/** base64url without padding, in its one spelling: how many BYTES each field holds. `credentialId` has no fixed length (LIMITS). A wrap
 *  (`cipher` of a wrap) is FORMAT.prefix and 12 + 32 + 16 bytes. */
export const BYTE_FIELDS = Object.freeze({ salt: 16, proof: 32, currentProof: 32, vaultAuth: 32, prfSalt: 32, nonce: 32, publicKey: 65 });
/** A one-time code's secret as it is stored: base32 in upper case, without spaces, dashes and `=`. The DEVICE brings what a person pastes
 *  into this form before it encrypts; nobody after it does. */
export const TOTP_SECRET_FORM = "^[A-Z2-7]{2,512}$";

// ── Derivation ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
//   master = PBKDF2-HMAC-SHA256(UTF-8(NFKC(password)), salt, iterations, 32 bytes)
//   proof  = HKDF-SHA256(master, salt "", INFO.signIn, 32)      sent, base64url
//   kek    = HKDF-SHA256(master, salt "", INFO.vaultWrap, 32)   never leaves the device
export const KDF = Object.freeze({
  /** `scheme` of an account: 1 = the server gets the password in readable form, 2 = the server gets only the proof. */
  legacy: 1,
  scheme: 2,
  saltBytes: 16,
  proofBytes: 32,
  iterations: 600_000,
  /** A client refuses anything outside: a hostile server could otherwise ask for one round and get a proof that is cheap to guess. */
  minIterations: 600_000,
  maxIterations: 5_000_000,
});

/** The info strings of every HKDF. Changing one makes every stored vault unreadable. */
export const INFO = Object.freeze({
  signIn: "cbase/v1/sign-in",
  vaultWrap: "cbase/v1/vault-wrap",
  deviceWrap: "cbase/v1/device-wrap",
  passkeyWrap: "cbase/v1/passkey-wrap",
  entries: "cbase/v1/entries",
  vaultAuth: "cbase/v1/vault-auth",
  fill: "cbase/v1/fill",
  save: "cbase/v1/save",
  import: "cbase/v1/import",
});

// ── Ciphertexts ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
//   text form   FORMAT.prefix + base64url(nonce[12] ‖ ciphertext ‖ tag[16]), AES-256-GCM
//   sealed      FORMAT.prefix + base64url(ephemeral public key[65] ‖ nonce[12] ‖ ciphertext ‖ tag[16]), the info string and bound data of its kind:
//               `fill`   a device to the backend: a value for one form
//               `save`   the backend to a device: `{ password }`, what a person typed in the streamed browser and may want to keep
//               `import` the desktop app to the backend: what one website kept in a browser of the person's
//   plaintext   JSON, filled up with spaces to a multiple of FORMAT.padTo bytes (a wrap holds the 32 raw bytes, without padding)
//   bound data  the lines of BOUND joined with "\n", first line FORMAT.bound
export const FORMAT = Object.freeze({ prefix: "v1.", bound: "cbase/vault/v1", nonceBytes: 12, tagBytes: 16, padTo: 256, keyBytes: 32, publicKeyBytes: 65 });
export const BOUND = Object.freeze({
  /** `username` and `sites` exactly as they are stored — no normalisation: "e" with a combining accent stays two code points.
   *  `sites` sorted by code unit and joined with a space; `rev` is the revision the entry has AFTER the write. */
  entry: Object.freeze(["entry", "userId", "entryId", "keyGen", "rev", "sites", "username"]),
  wrap: Object.freeze(["wrap-<kind>", "userId", "wrapId", "keyGen"]),
  /** `entryId` is "-" for a form without an entry; `nonce` is the one of the grant, base64url. */
  fill: Object.freeze(["fill", "grantId", "nonce", "origin", "entryId"]),
  /** `username` as the offer names it, "" for none. */
  save: Object.freeze(["save", "offerId", "origin", "username"]),
  /** `n` numbers the parts of one import, one per website; `site` is its registered name. */
  import: Object.freeze(["import", "importId", "n", "site"]),
  /** A password set aside, `{ password }` under the key of the entries. `entryId` is "-" where there is none. */
  aside: Object.freeze(["aside", "userId", "id", "keyGen", "kind", "origin", "entryId"]),
});

/** The header that proves an open vault: base64url(HKDF(vault key, "", INFO.vaultAuth, 32)). The server stores its SHA-256. */
export const VAULT_HEADER = "x-cbase-vault";

export const WRAP_KINDS = Object.freeze(["password", "device", "passkey"]);
/** `password.state` of GET /gw/vault. `former`: after an admin's reset the wrap still opens with the password from before it.
 *  `locked`: the server's key file is missing, so the wrap cannot be handed out. */
export const PASSWORD_WRAP_STATES = Object.freeze(["none", "current", "former", "locked"]);
/** From the narrowest to the widest: the first level with a hit wins, the others are not looked at. */
export const SCOPE_KINDS = Object.freeze(["project", "workspace", "all"]);
/** `standing.key` of GET /gw/vault: whether the server can keep standing copies. `lost`: the key file went away or changed while the
 *  gateway runs — what is stored goes on working until it restarts, nothing new is sealed. The other states but `ready` and `none`
 *  mean off. */
export const KEY_STATES = Object.freeze(["none", "ready", "lost", "missing", "foreign", "refused"]);

/** What a password is set aside as, beside the entries: `new` was suggested for a website that has not taken it yet, `former` was replaced and is kept for a while. */
export const ASIDE_KINDS = Object.freeze(["new", "former"]);

// ── What a client remembers ──────────────────────────────────────────────────────────────────────────────────────────────────
// An answer can be from before: a restored backup, or a server that wants the old key back. The ciphertexts cannot show it (an old state
// is consistent in itself), so the device does. It keeps per server, `userId` and `epoch` the highest `keyGen` and `revision` it has seen:
//   · a lower `keyGen` ⇒ it does not open the vault and writes nothing: whoever was locked out by the rotation may hold that key
//   · a lower `revision` ⇒ it takes the full state it gets and TELLS the person that the server's state is an older one
//   · another `epoch` ⇒ the vault was set up anew. It tells the person, drops everything it holds of the former one, and opens the
//     new one only after they confirmed it: a server that lies can make up an epoch, too
// `epoch` goes along with `since`; without the right one the answer is the full state.
//
// Per server and SIGN-IN NAME it keeps that the account is at scheme 2 and then never sends the readable password there, whatever
// `start` answers. The name it keeps is the canonical one: white space around it cut off, lower case (`signInNames` in the vectors) —
// the server treats every spelling as the same account. Where such an account comes back with scheme 1 (a server set back to a backup), the
// device says so; the way out is a new password from an admin, or "forget this server" as a deliberate step of the person.

// ── A request for a sign-in (the browser half) ───────────────────────────────────────────────────────────────────────────────
/** `login`: an agent waits for a sign-in. `code`: the same sign-in asks for a one-time code, as a request of its own. `human`: the
 *  person clicked into a field — never answered by a standing permission. */
export const PURPOSES = Object.freeze(["login", "code", "human"]);
/** What is sealed for a form: a field it asks for whose stored value is EMPTY is left out, never sent as "" — only the user name can be
 *  empty, so for a form that asks for it alone the value is `{}`. A name the page has filled in itself is kept then; where it has none,
 *  nothing is typed and the outcome is `name_missing`. A one-time code goes without any white space. `fillValues` of the vectors.
 *  `new-password`: the fields for a password the website does not know yet. It stands alone and only with purpose "human", no entry answers it (`candidates` is
 *  empty, `entryId` null), and nothing is submitted: the outcome is `filled`. An app from before does not know the field and refuses the request. */
export const FILL_FIELDS = Object.freeze(["username", "password", "code", "new-password"]);
/** `limits` of a request: how many characters the website lets a new password have, whole numbers with 1 <= min <= max <= LIMITS.password; null where it says nothing,
 *  and with every other field. */
export const LIMITS_FIELDS = Object.freeze(["min", "max"]);
/** The events the backend writes on /api/events. They carry an id and nothing else; the gateway fetches the rest. */
export const EVENTS = Object.freeze({ request: "login-request", outcome: "login-outcome" });
/** What a filled form came to, as the backend reports it. `rejected` blocks the standing permission of the entry until a person acts: a refused
 *  code (`rejectedPurpose` "code") the one for the code, a refused password ("login") both. */
export const OUTCOMES = Object.freeze([
  "signed_in", "rejected", "code_needed", "captcha", "unknown", "page_changed", "foreign_frame", "ambiguous", "unsupported", "no_form", "timeout", "other_site",
  "second_step", "too_long", "certificate_warning", "name_missing", "filled",
]);
/** After these a sign-in may still end well, by a code that is given for itself. Then the backend reports the password again, as `signed_in` with
 *  all the domains, and only that change is booked: so its entry learns them. */
export const OUTCOMES_OPEN = Object.freeze(["code_needed", "second_step", "captcha", "unknown"]);
/** What an opening finds instead of a form that can be filled in: the `status` of a refusal with NO_FORM, and the one the card gets. */
export const NO_FORM_STATUSES = Object.freeze(["no_form", "timeout", "certificate_warning", "ambiguous", "unsupported", "foreign_frame", "page_changed"]);
/** What only the gateway writes: under way, never arrived at the backend, declined by the person. */
export const GATEWAY_OUTCOMES = Object.freeze(["sent", "failed", "declined"]);

/** The backend's side. Reachable for the gateway alone: it refuses this path on the way through (LOGIN_GATE). Two refusals of `open` and
 *  `decline` go on to the client as they are: 409 `{ code: "NO_FORM", status, detail? }` and 409 `{ code: "BUSY" }`. One of `deliver`: 410
 *  `{ code: "NONCE" }`, the opening is gone and the request still waits, becomes GRANT_GONE. `standing` of a delivery: true
 *  when nobody was asked — the backend then puts a notice into the user's list. `origin` and `chatId` of `decline` stand in the log. */
export const LOGIN_GATE = "/api/login-gate";
export const BACKEND_ROUTES = Object.freeze({
  /** The ids that wait for an answer right now, the newest first. The gateway asks after every (re)connection of its event stream. */
  waiting: Object.freeze({ method: "GET", path: LOGIN_GATE, body: null, answer: Object.freeze(["requestIds"]) }),
  open: Object.freeze({ method: "POST", path: `${LOGIN_GATE}/:requestId/open`, body: Object.freeze(["nonce"]),
    answer: Object.freeze(["requestId", "purpose", "origin", "topOrigin", "workspaceId", "projectId", "chatId", "agentId", "reason", "fields", "limits", "publicKey"]) }),
  deliver: Object.freeze({ method: "POST", path: `${LOGIN_GATE}/:requestId/deliver`, body: Object.freeze(["grantId", "nonce", "origin", "entryId", "sealed", "standing"]),
    answer: Object.freeze(["accepted"]) }),
  decline: Object.freeze({ method: "POST", path: `${LOGIN_GATE}/:requestId/decline`, body: Object.freeze([]), answer: Object.freeze(["origin", "chatId"]) }),
  outcomes: Object.freeze({ method: "GET", path: `${LOGIN_GATE}/:requestId/outcomes`, body: null, answer: Object.freeze(["outcomes"]) }),
  /** The websites a project keeps to itself, because a login is allowed for it by name (also beside its workspace or another project): the WHOLE state, an empty list included, after every connection and every change. Hosts as they stand in
   *  `sites` and `domains` of the entries that are allowed for that project; the backend brings them to the registered name, it has the list for it.
   *  Of a project all of them, as many as `entries`, `sites` and `domains` of LIMITS allow; one project more than `ownedProjects` says that there are more than were sent. */
  owned: Object.freeze({ method: "PUT", path: `${LOGIN_GATE}/owned`, body: Object.freeze(["projects"]), answer: Object.freeze(["ok"]) }),
});
/** One of `projects`. */
export const OWNED_FIELDS = Object.freeze(["projectId", "names"]);
export const OUTCOME_FIELDS = Object.freeze(["grantId", "status", "domains"]);
/** What may stand beside them: `detail`, a text that belongs to the status. `too_long`: how many characters the field takes, a whole number from 2
 *  to 999999. `certificate_warning`: the host, as a browser writes it, at most LIMITS.detail characters. Under any other status, or in another
 *  form, the gateway leaves it out and books the outcome all the same. */
export const OUTCOME_MORE = Object.freeze(["detail"]);

// ── The gateway's routes ─────────────────────────────────────────────────────────────────────────────────────────────────────
// `needs` is what a request has to show besides the session, checked in ONE place before the handler runs:
//   session          nothing more
//   proof            `proof` in the body: the sign-in proof, checked through the brake of the sign-in
//   vault            the header VAULT_HEADER
//   vault+proof      both
//   vault|proof      one of the two (whoever lost every key must be able to start again)
//   vault|no-entry   the header, unless `entryId` is null (a person types into a form no entry exists for)
// `noVault: true`: answers a user without a vault, too; every other route says NO_VAULT then.
// `changes: true` with `needs: "session"` is an exception and says why. `body` lists the required keys, `optional` the others; any
// other key is a 400. `answer` lists the keys of the 200, `more` those that are there only sometimes; what stands under a key is in
// VIEWS. A refusal is `{ error, code }`, with more where REFUSAL_MORE says so, and `id` where one of several entries is meant.
const route = (id, method, path, needs, { changes = method !== "GET", body = [], optional = [], why = "", bodyLimit = 0, answer = ["ok"], more = [], noVault = false } = {}) =>
  Object.freeze({ id, method, path, needs, changes, body: Object.freeze(body), optional: Object.freeze(optional), why, bodyLimit, answer: Object.freeze(answer), more: Object.freeze(more), noVault });
/** `rev`: the revision that is replaced, 0 = a new entry. With `rev` > 0 a write also carries `accessRev` as the client has it from the entry it
 *  changes; with 0 it must not. Either of them outdated is REV. */
export const ENTRY_FIELDS = Object.freeze(["rev", "keyGen", "sites", "username", "hasPassword", "hasTotp", "hasNote", "cipher", "scopes"]);
/** `entryId`: the entry it belongs to, or null; a `former` has one. */
export const ASIDE_FIELDS = Object.freeze(["kind", "entryId", "origin", "username", "keyGen", "cipher"]);
// How a client of today knows a server of today: `aside` in the answer to `read`. Where it is missing, a client sends neither `aside` (rotate) nor `accessRev`
// (scopes), and none of the three routes for what stands beside the entries: a server from before refuses a key it does not know.
export const ROUTES = Object.freeze([
  route("read", "GET", "/gw/vault", "session", { noVault: true, answer: ["exists", "userId", "needsNewPassword", "standing", "oldClients"],
    more: ["epoch", "keyGen", "revision", "createdAt", "password", "wraps", "full", "entries", "never", "aside"] }), // `more`: with a vault, all of them
  route("log", "GET", "/gw/vault/log", "session", { answer: ["rows"] }),
  route("create", "POST", "/gw/vault", "proof", { noVault: true, body: ["proof", "vaultAuth", "wrap"], answer: ["ok", "epoch", "revision"] }),
  route("deleteAll", "DELETE", "/gw/vault", "vault|proof", { optional: ["proof"] }),
  route("passwordWrap", "POST", "/gw/vault/password-wrap", "proof", { changes: false, body: ["proof"], answer: ["id", "keyGen", "cipher"] }),
  route("rewrap", "PUT", "/gw/vault/password-wrap", "vault+proof", { body: ["proof", "wrap"] }),
  route("rotate", "POST", "/gw/vault/rotate", "vault+proof", { body: ["proof", "keyGen", "vaultAuth", "wrap", "entries"], optional: ["aside"], bodyLimit: 12 * 1024 * 1024, answer: ["ok", "revision"] }),
  route("addWrap", "POST", "/gw/vault/wraps", "vault", { body: ["id", "kind", "keyGen", "cipher", "label"], optional: ["deviceId", "platform", "credentialId", "prfSalt", "rpId"] }),
  route("usedWrap", "POST", "/gw/vault/wraps/:id/used", "vault"),
  route("removeWrap", "DELETE", "/gw/vault/wraps/:id", "vault", { answer: ["ok", "sessions"] }),
  route("putEntry", "PUT", "/gw/vault/entries/:id", "vault", { body: ENTRY_FIELDS, optional: ["accessRev", "standing"], bodyLimit: 128 * 1024, answer: ["ok", "revision", "entry"], more: ["standing"] }),
  route("deleteEntry", "DELETE", "/gw/vault/entries/:id", "vault", { body: ["rev"], answer: ["ok", "revision"] }),
  route("importEntries", "POST", "/gw/vault/import", "vault", { body: ["entries"], bodyLimit: 8 * 1024 * 1024, answer: ["ok", "revision", "entries"] }),
  route("scopes", "PUT", "/gw/vault/entries/:id/scopes", "vault", { body: ["scopes"], optional: ["accessRev"], answer: ["ok", "revision", "entry"] }),
  route("domains", "PUT", "/gw/vault/entries/:id/domains", "vault", { body: ["domains"], answer: ["ok", "revision", "entry"] }),
  route("standingOn", "PUT", "/gw/vault/entries/:id/standing", "vault", { body: ["rev", "password", "totp"], answer: ["ok", "revision", "entry"] }),
  route("standingOff", "DELETE", "/gw/vault/entries/:id/standing", "vault", { answer: ["ok", "revision", "entry"] }),
  route("exported", "POST", "/gw/vault/exported", "vault", { body: ["count"] }),
  route("never", "PUT", "/gw/vault/never", "session", { body: ["origin", "on"], why: "it only keeps a question away, and shows nothing" }),
  route("putAside", "PUT", "/gw/vault/aside/:id", "vault", { body: ASIDE_FIELDS }),
  route("dropAside", "DELETE", "/gw/vault/aside/:id", "vault"),
  route("openRequest", "POST", "/gw/vault/requests/:id/open", "session", { changes: false, noVault: true, answer: ["grant", "request", "candidates"] }),
  route("declineRequest", "POST", "/gw/vault/requests/:id/decline", "session", { noVault: true, why: "saying no gives nothing away, and a person without an open vault must be able to" }),
  route("approve", "POST", "/gw/vault/grants/:id/approve", "vault|no-entry", { noVault: true, body: ["entryId", "sealed"], answer: ["ok", "confirmed"] }),
  route("grant", "GET", "/gw/vault/grants/:id", "session", { noVault: true, answer: ["id", "requestId", "outcome"], more: ["detail"] }),
]);

/** The keys of what an answer carries, by the name it stands under. More than one list: it has the keys of one of them. */
const WRAP_VIEW = ["id", "kind", "keyGen", "cipher", "label", "createdAt", "lastUsedAt"];
/** `accessRev`: from 1, one more with every change of `scopes`, `standing` or `standingTotp`, whoever makes it. `rev` does not count the changes
 *  that leave the ciphertext alone. */
export const ENTRY_VIEW = Object.freeze(["id", "rev", "accessRev", "keyGen", "sites", "username", "hasPassword", "hasTotp", "hasNote", "cipher", "scopes", "domains", "standing", "standingTotp", "rejectedAt", "rejectedPurpose", "createdAt", "updatedAt"]);
/** What is left of a deleted entry (`deleted: true`). */
export const TOMBSTONE_VIEW = Object.freeze(["id", "rev", "deleted"]);
export const REFUSAL_MORE = Object.freeze({
  REV: Object.freeze(["current"]), // the entry now, or its tombstone
  NO_FORM: Object.freeze(["status", "detail"]), // `status` of NO_FORM_STATUSES; `detail` as OUTCOME_MORE, only where there is one
});
export const VIEWS = Object.freeze({
  entry: [ENTRY_VIEW], current: [ENTRY_VIEW, TOMBSTONE_VIEW], entries: [ENTRY_VIEW, TOMBSTONE_VIEW],
  wraps: [[...WRAP_VIEW, "deviceId", "platform"], [...WRAP_VIEW, "credentialId", "prfSalt", "rpId"]],
  password: [["state", "id", "keyGen", "salt", "iterations"]], // `state` "none": the others are null
  standing: [["key"]], // in GET /gw/vault; in an entry it is true or false, in the answer to a write "VAULT_KEY" = the permission could not be kept
  oldClients: [["client", "lastSeen"]], // `client` null: it does not name itself (a web page from before)
  rows: [["id", "at", "kind", "entryId", "site", "username", "chatId", "agentId", "device", "purpose", "standing", "requestId", "grantId", "outcome", "count"]],
  grant: [["id", "nonce", "expiresAt"]],
  request: [["requestId", "purpose", "origin", "topOrigin", "workspaceId", "projectId", "chatId", "agentId", "reason", "fields", "limits", "publicKey"]],
  limits: [LIMITS_FIELDS],
  candidates: [["entryId", "sites", "username", "hasTotp", "scope", "standing", "rejectedAt", "rejectedPurpose"]],
  scopes: [["kind", "id"]], scope: [["kind", "id"]],
  /** All of them in every answer to `read`, whatever `since` says. `until`: when it goes by itself. */
  aside: [["id", ...ASIDE_FIELDS, "createdAt", "until"]],
  user: [["username", "role", "provisional"]],
});
/** One entry of `standing` in a write, and the body of `standingOn` without `rev`: the values in readable form. `totp` null = the
 *  code stays with the person. */
export const STANDING_FIELDS = Object.freeze(["password", "totp"]);
/** Which websites (origins as they are stored) a standing permission is used for: over https, or on this machine — anywhere else someone in
 *  between could read the password. With none among those of an entry it cannot be switched on (STANDING_HTTP); with some, the others go on asking.
 *  Cases: `standing_sites` of the vectors. */
export const STANDING_SITE = "^(https://.+|http://(localhost|127(\\.[0-9]{1,3}){3}|\\[::1\\]|[^/:]+\\.(localhost|cbase))(:[0-9]+)?)$";
export const TOTP_FIELDS = Object.freeze(["secret", "algorithm", "digits", "period"]);
export const TOTP_ALGORITHMS = Object.freeze(["SHA1", "SHA256", "SHA512"]);
export const SCOPE_FIELDS = Object.freeze(["kind", "id"]);
export const WRAP_FIELDS = Object.freeze(["id", "cipher"]);

// Sign-in and account (sign-in.js). The administration's own key sets stay in administration-contract.js; these stand beside them, a
// body carries one set or the other, never a mix.
export const SIGN_IN_ROUTES = Object.freeze({
  start: Object.freeze({ method: "POST", path: "/gw/login/start", body: Object.freeze(["username"]), answer: Object.freeze(["scheme", "salt", "iterations"]) }),
  login: Object.freeze({ method: "POST", path: "/gw/login", body: Object.freeze(["username", "proof"]), legacy: Object.freeze(["username", "password"]), optional: Object.freeze(["upgrade", "deviceId"]),
    answer: Object.freeze(["user"]), more: Object.freeze(["upgraded"]) }),
  password: Object.freeze({ method: "POST", path: "/gw/account/password", body: Object.freeze(["currentProof", "proof", "salt", "iterations"]), optional: Object.freeze(["vaultWrap", "deviceId"]), answer: Object.freeze(["ok", "vaultPassword"]) }),
});
/** How a server from before 0.16 answers SIGN_IN_ROUTES.start: either of these, and only such a server does. The client then signs in
 *  with the readable password — unless it remembers scheme 2 for this account. */
export const OLD_SERVER_START = Object.freeze([Object.freeze({ status: 401, gateway: true }), Object.freeze({ status: 404 })]);
/** `upgrade` of a sign-in with the readable password: what the server stores from then on. */
export const UPGRADE_FIELDS = Object.freeze(["salt", "iterations", "proof"]);
/** Where a password is set (setup, admin create, admin reset), a new client sends these instead of `password`. */
export const NEW_PROOF_FIELDS = Object.freeze(["proof", "salt", "iterations"]);
/** POST /gw/account/delete: `{ password }` as before, or this. A wrong proof is 403 with code PASSWORD; a refused readable password is a 403
 *  without a code, whatever the reason, because the apps from before show the server's sentence only then. */
export const DELETE_PROOF_FIELDS = Object.freeze(["proof"]);

// ── Codes ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
/** `code` of a refusal → HTTP status. The clients show their own (translated) sentence per code and the server's `error` only for a
 *  code they do not know. */
export const CODES = Object.freeze({
  BODY: 400, // a key is missing, unknown or has the wrong form; also an id in the path
  STANDING_HTTP: 400, // no website of the entry can use a standing permission (STANDING_SITE); nothing was written
  PROOF: 403, // the proof of the password is missing or wrong
  VAULT_LOCKED: 403, // the vault header is missing or wrong: open the vault first
  NO_VAULT: 404, // the user has no vault
  NOT_FOUND: 404, // no such entry, wrap, request or grant of this user
  VAULT_EXISTS: 409,
  NEW_PASSWORD: 409, // the server or an admin knows this password: choose an own one first (set-up, a new password wrap, a rotation)
  VAULT_REWRAP: 409, // a password change has to carry the vault key wrapped anew
  SIGN_IN_AGAIN: 409, // the account still signs in with the readable password: sign in once more, then change it
  REV: 409, // the entry changed meanwhile; `current` carries it
  KEY_GEN: 409, // the vault got a new key meanwhile: open it again
  ENTRY: 409, // the entry is not one of the grant's candidates (any more)
  FULL: 409, // a limit of LIMITS is reached
  NO_FORM: 409, // the agent's browser shows nothing that can be filled in now; `status` says what
  BUSY: 409, // somebody else is answering this request right now
  GRANT_GONE: 410, // the grant was used or its time is over: open the request again
  REQUEST_GONE: 410, // the backend no longer has this request
  TOO_LARGE: 413, // the body, or one ciphertext in it
  BRAKE: 429, // too many attempts
  VAULT_KEY: 503, // the server's key file is missing or not the right one
  BACKEND: 502, // the user's container did not answer as agreed
});
/** The kinds of a row of the log. */
export const LOG_KINDS = Object.freeze([
  "fill", "declined", "created", "rotated", "rewrapped", "entry-added", "entry-changed", "entry-deleted", "imported", "scopes", "domains",
  "standing-on", "standing-off", "wrap-added", "wrap-removed", "exported", "password-reset", "never",
]);

export const LIMITS = Object.freeze({
  entries: 2_000,
  sites: 10, // per entry
  scopes: 50, // per entry
  domains: 30, // per entry
  wraps: 20,
  site: 300, // characters
  username: 320,
  password: 1_024,
  note: 10_000, // checked by the client: the server sees only the length of the cipher
  label: 80,
  id: 128, // characters of a workspace, project or chat id
  reason: 500, // code points
  detail: 260, // characters of what belongs to an outcome
  totpSecret: 512,
  credentialId: 1_364, // of a passkey: 1,023 bytes
  cipher: 48 * 1024, // characters of one entry: holds password, note and secret at their limits in any script
  totalCipher: 8 * 1024 * 1024, // characters of all entries together, so that a rotation always fits its body
  sealed: 8 * 1024, // characters of a value for a form, and of a password set aside
  importBatch: 100,
  logRows: 2_000,
  logDays: 180,
  tombstoneDays: 90, // an older `since` gets everything
  grantMs: 90_000,
  grantsPerUser: 20,
  outcomeHours: 24, // how long the gateway asks for the outcome of a fill, and the backend keeps it
  waitingPerUser: 10, // announced sign-ins the gateway works through one after the other; the others wait for the person
  unattendedPerMinute: 10, // openings without a person, per user
  standingPerEntryHour: 3, // per purpose: a sign-in and the code it asks for are one use each
  standingPerUserDay: 30,
  never: 500, // websites a person is never asked to save a login for
  aside: 100, // passwords set aside; the oldest `former` makes room
  asideFormerDays: 30,
  asideNewDays: 90,
  ownedProjects: 2_000,
});

/** The rule for a password that opens a vault (the server sees only a proof and cannot check it). The steps and their order stand in
 *  README.md, the cases in vault-vectors.json (`collapsed`: what is left of each, an item written as "***"). Every length in it
 *  counts code points.
 *
 *  `lists`: two files beside this one, the same bytes in every client; `passwordRule.lists` of the vectors has their SHA-256. UTF-8, one
 *  item per line, line feed after every line, sorted by code unit, none twice, no comments.
 *    words    for the suggestion: a to z, three to nine letters. `words` of them, each drawn evenly from ALL of them with the
 *             system's random generator (no modulo of a byte), joined with a space; drawn again when the rule refuses the result.
 *             No suggestion from a file with fewer than `wordCount`
 *    common   passwords many people have, in the form the rule compares: NFKC, lower case, letters and digits alone */
export const PASSWORD_RULE = Object.freeze({
  minLength: 14,
  minCollapsed: 12,
  nameLength: 4, // shorter names (user name, parts of the host name) are not looked for
  runLength: 3,
  itemLength: 4, // items of the common list from here on count inside a password
  itemWeight: 3, // as so many characters
  rows: Object.freeze(["abcdefghijklmnopqrstuvwxyz", "01234567890", "qwertyuiop", "asdfghjkl", "zxcvbnm", "qwertzuiop", "yxcvbnm"]),
  reasons: Object.freeze(["short", "name", "common", "weak"]),
  words: 5, // of the suggestion
  wordCount: 7_776,
  lists: Object.freeze({ words: "vault-words.txt", common: "vault-common-passwords.txt" }),
});
