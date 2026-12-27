// The routes of the password vault under /gw/vault. They are not written here one by one: the list is ROUTES of vault-contract.js, this
// file gives each of its ids a handler, and `handle` asks for what the list says a route needs BEFORE the handler runs. A route
// without a handler or a handler without a route ends the start of the gateway.
//
// A signed-in session alone reads the metadata and ciphertexts and nothing else: whoever has only the cookie changes nothing here
// (guard vault-routes.test.js goes through the list). The body is read first, then the session and the vault header are checked, and
// from there a handler runs without waiting — what was checked still holds when it writes.
import {
  ASIDE_KINDS, BYTE_FIELDS, CODES, FORMAT, LIMITS, REQUEST_ID_FORM, ROUTES, SCOPE_FIELDS, SCOPE_KINDS, STANDING_FIELDS, TOTP_FIELDS, VAULT_HEADER, WRAP_KINDS,
} from "./vault-contract.js";
import { exactKeys } from "./resources.js";
import { isOldClient, validDevice } from "./sign-in.js";
import * as store from "./vault-store.js";
import { fromBase64url, validProof, validTotp } from "./vault-crypto.js";
import { mayStand } from "./vault-grants.js";
import { authHash, authMatches, validAuth, validId, validWrapCipher, wrapFault } from "./vault-wraps.js";

const requestId = new RegExp(REQUEST_ID_FORM);
/** After these another project may have a login of its own, or one less. */
const CHANGES_OWNED = new Set(["putEntry", "deleteEntry", "importEntries", "scopes", "domains", "deleteAll"]);

// ── The form of what comes in ────────────────────────────────────────────────────────────────────────────────────────────────
const line = (v, max, min = 0) => typeof v === "string" && v.length >= min && v.length <= max && v.isWellFormed() && !/\p{Cc}/u.test(v);
const count = (v, min = 0) => Number.isInteger(v) && v >= min && v <= Number.MAX_SAFE_INTEGER;
/** An exact origin the way a browser writes it: lower case, punycode, no path, no default port. */
export function validSite(site) {
  if (!line(site, LIMITS.site, 1)) return false;
  try { const u = new URL(site); return (u.protocol === "https:" || u.protocol === "http:") && u.origin === site; } catch { return false; }
}
export const validDomain = (d) => line(d, 253, 1) && /^(?=.*[a-z])[a-z0-9-]+(\.[a-z0-9-]+)*$/.test(d);
const list = (v, max, min, ok) => Array.isArray(v) && v.length >= min && v.length <= max && v.every(ok) && new Set(v.map((x) => JSON.stringify(x))).size === v.length;
const validScope = (s) => exactKeys(s, SCOPE_FIELDS) === null && SCOPE_KINDS.includes(s.kind) && (s.kind === "all" ? s.id === "" : line(s.id, LIMITS.id, 1));
/** A ciphertext over the limit has a refusal of its own: "not in the agreed form" would send the person looking in the wrong place. */
const tooLong = (e) => typeof e?.cipher === "string" && e.cipher.length > LIMITS.cipher;
const validAside = (c) => validCipher(c) && c.length <= LIMITS.sealed;
const validCipher = (c) => typeof c === "string" && c.startsWith(FORMAT.prefix)
  && (fromBase64url(c.slice(FORMAT.prefix.length))?.length ?? 0) >= FORMAT.nonceBytes + FORMAT.padTo + FORMAT.tagBytes;
const standingFault = (s) => exactKeys(s, STANDING_FIELDS)
  || (line(s.password, LIMITS.password, 1) ? null : "password: text")
  || (s.totp === null || (exactKeys(s.totp, TOTP_FIELDS) === null && validTotp(s.totp)) ? null : "totp: null or secret, algorithm, digits, period");
const FORM = {
  rev: (v) => count(v), keyGen: (v) => count(v, 1), sites: (v) => list(v, LIMITS.sites, 1, validSite), username: (v) => line(v, LIMITS.username),
  hasPassword: (v) => typeof v === "boolean", hasTotp: (v) => typeof v === "boolean", hasNote: (v) => typeof v === "boolean", cipher: validCipher,
  scopes: (v) => list(v, LIMITS.scopes, 1, validScope), domains: (v) => list(v, LIMITS.domains, 0, validDomain),
};
const formFault = (body, fields) => { const f = fields.find((k) => !FORM[k](body[k])); return f ? `${f}: not in the agreed form` : null; };
const entryRoute = ROUTES.find((r) => r.id === "putEntry");
/** `nowhere`: the entry has no place now (its workspace was deleted), so it may stay without one. */
const entryFault = (e, nowhere = false) => (nowhere && Array.isArray(e.scopes) && !e.scopes.length ? formFault(e, entryRoute.body.filter((f) => f !== "scopes")) : formFault(e, entryRoute.body)) || ((e.rev > 0) !== Object.hasOwn(e, "accessRev") ? "accessRev: with rev above 0, and only then" : e.rev > 0 && !count(e.accessRev, 1) ? "accessRev: not in the agreed form" : null) || (e.standing === undefined ? null : standingFault(e.standing) || (e.hasPassword && (e.hasTotp || e.standing.totp === null) ? null : "standing: the entry has no such value"));

export function vaultRoutes({ users, key, wraps, prove, send, readBody, sessionOf, sessionTokenOf, closeStreams, grants }) {
  const refuse = (res, code, error, more = {}) => send(res, CODES[code], { error, code, ...more });
  const TEXT = {
    REV: "The entry was changed on another device meanwhile", KEY_GEN: "The vault has a new key — open it again", FULL: "The vault is full", NOT_FOUND: "Not found",
    NEW_PASSWORD: "This password was known to the server or to an admin — choose an own one first.", TOO_LARGE: "The entry is too large: shorten its note",
    STANDING_HTTP: "Only for websites over https: no website of this login can be filled in without asking",
    VAULT_EXISTS: "There is a vault already", VAULT_KEY: "The server cannot keep this right now: its vault key is missing", NO_VAULT: "No vault",
  };
  /** The answer of the store: a refusal by its code, otherwise 200. */
  const answer = (res, result, more = {}) => {
    const { code, ...rest } = result;
    return code ? refuse(res, code, TEXT[code], rest) : send(res, 200, { ok: true, ...rest, ...more });
  };
  /** Values in readable form become the server's sealed copy — of exactly this entry, revision and websites. */
  const sealedStanding = (uid, id, rev, sites, { password, totp }) => {
    const plain = Buffer.from(JSON.stringify({ password, totp }));
    const s = key.seal(plain, grants.standingBound(uid, id, rev, sites));
    plain.fill(0);
    return s && { ...s, withTotp: totp !== null };
  };
  /** A refusal of vault-grants.js with everything that belongs to it, or its answer. */
  const passed = (res, { code, error, ...rest }) => (code ? refuse(res, code, error, rest) : send(res, 200, rest));
  /** A standing copy that no website of the entry could ever use is not kept at all. */
  const useless = (sites) => !sites.some(mayStand);
  // An entry of a write or an import, ready for the store.
  const prepared = (uid, id, e) => ({ ...e, id, sites: [...e.sites].sort(), standing: e.standing ? sealedStanding(uid, id, e.rev + 1, e.sites, e.standing) : null });

  const HANDLERS = {
    read({ res, url, uid, vault }) {
      const state = users.passwordState(uid);
      const base = { exists: !!vault, userId: uid, needsNewPassword: state.needsNew, standing: { key: key.state() }, oldClients: users.sessionClients(uid).filter((c) => c.readable || isOldClient(c.client)).map(({ client, lastSeen }) => ({ client, lastSeen })) };
      if (!vault) return send(res, 200, base);
      const password = store.passwordWrap(uid);
      return send(res, 200, {
        ...base, epoch: vault.epoch, keyGen: vault.key_gen, revision: vault.revision, createdAt: vault.created_at,
        password: { state: wraps.state(uid), id: password?.id ?? null, keyGen: password?.key_gen ?? null, salt: password?.kdf_salt ?? null, iterations: password?.kdf_iterations ?? null },
        wraps: store.listWraps(uid), ...store.changesSince(uid, Number(url.searchParams.get("since")) || 0, url.searchParams.get("epoch")),
        never: store.neverAsked(uid), aside: store.asideOf(uid),
      });
    },
    log({ res, url, uid }) {
      const number = (name, preset) => { const n = Number(url.searchParams.get(name)); return Number.isSafeInteger(n) && n > 0 ? n : preset; };
      return send(res, 200, { rows: store.readLog(uid, { before: number("before", undefined), limit: Math.min(number("limit", 100), 500) }) });
    },
    create({ res, body, uid }) {
      if (!validAuth(body.vaultAuth)) return refuse(res, "BODY", "vaultAuth: 32 bytes, base64url");
      const fault = wrapFault(body.wrap);
      if (fault) return refuse(res, "BODY", `wrap: ${fault}`);
      const state = users.passwordState(uid);
      if (state.needsNew) return refuse(res, "NEW_PASSWORD", TEXT.NEW_PASSWORD);
      if (store.hasVault(uid)) return refuse(res, "VAULT_EXISTS", TEXT.VAULT_EXISTS);
      const wrap = wraps.sealed(uid, body.wrap, 1);
      if (!wrap) return refuse(res, "VAULT_KEY", TEXT.VAULT_KEY);
      return answer(res, store.createVault(uid, { authHash: authHash(body.vaultAuth), wrap, proof: state.wrapProof }));
    },
    deleteAll({ res, uid }) { grants.forget(uid); return answer(res, store.removeVault(uid)); },
    passwordWrap({ res, uid }) {
      const row = store.passwordWrap(uid), cipher = wraps.open(uid);
      return cipher ? send(res, 200, { id: row.id, keyGen: row.key_gen, cipher }) : refuse(res, "VAULT_KEY", TEXT.VAULT_KEY);
    },
    rewrap({ res, body, uid, vault }) {
      const fault = wrapFault(body.wrap);
      if (fault) return refuse(res, "BODY", `wrap: ${fault}`);
      // Whoever knows this password could fetch the wrap and open the vault. The way on: POST /gw/account/password with `vaultWrap`.
      const state = users.passwordState(uid);
      if (state.needsNew) return refuse(res, "NEW_PASSWORD", TEXT.NEW_PASSWORD);
      const wrap = wraps.sealed(uid, body.wrap, vault.key_gen);
      return wrap ? answer(res, store.rewrap(uid, { wrap, proof: state.wrapProof })) : refuse(res, "VAULT_KEY", TEXT.VAULT_KEY);
    },
    rotate({ res, body, uid, vault }) {
      if (Array.isArray(body.entries) && body.entries.some(tooLong)) return refuse(res, "TOO_LARGE", TEXT.TOO_LARGE);
      const fault = wrapFault(body.wrap) || (validAuth(body.vaultAuth) ? null : "vaultAuth: 32 bytes, base64url") || formFault(body, ["keyGen"])
        || (list(body.entries, LIMITS.entries, 0, (e) => exactKeys(e, ["id", "rev", "cipher"]) === null && validId(e.id) && count(e.rev, 1) && validCipher(e.cipher)) ? null : "entries: id, rev, cipher")
        || (body.aside === undefined || (list(body.aside, LIMITS.aside, 0, (a) => exactKeys(a, ["id", "cipher"]) === null && validId(a.id) && validAside(a.cipher)) && new Set(body.aside.map((a) => a.id)).size === body.aside.length) ? null : "aside: id, cipher");
      if (fault) return refuse(res, "BODY", fault);
      if (authMatches(vault, body.vaultAuth)) return refuse(res, "BODY", "vaultAuth: this is the old key");
      const state = users.passwordState(uid);
      if (state.needsNew) return refuse(res, "NEW_PASSWORD", TEXT.NEW_PASSWORD);
      const wrap = wraps.sealed(uid, body.wrap, body.keyGen);
      return wrap ? answer(res, store.rotate(uid, { keyGen: body.keyGen, authHash: authHash(body.vaultAuth), wrap, proof: state.wrapProof, entries: body.entries, aside: body.aside ?? null }))
        : refuse(res, "VAULT_KEY", TEXT.VAULT_KEY);
    },
    addWrap({ req, res, body, uid }) {
      const device = body.kind === "device";
      const own = device ? ["deviceId", "platform"] : ["credentialId", "prfSalt", "rpId"];
      const fault = !WRAP_KINDS.includes(body.kind) || body.kind === "password" ? "kind: device or passkey"
        : ["deviceId", "platform", "credentialId", "prfSalt", "rpId"].find((k) => own.includes(k) !== Object.hasOwn(body, k)) ? `${body.kind}: exactly ${own.join(", ")}`
          : !validId(body.id) || !validWrapCipher(body.cipher) || !FORM.keyGen(body.keyGen) || !line(body.label, LIMITS.label, 1) ? "id, keyGen, cipher, label: not in the agreed form"
            : (device ? body.deviceId && validDevice(body.deviceId) && line(body.platform, LIMITS.label, 1)
              : line(body.credentialId, LIMITS.credentialId, 1) && fromBase64url(body.credentialId) && fromBase64url(body.prfSalt, BYTE_FIELDS.prfSalt) && line(body.rpId, LIMITS.site, 1)) ? null : `${own.join(", ")}: not in the agreed form`;
      if (fault) return refuse(res, "BODY", fault);
      const r = store.addWrap(uid, body);
      if (!r.code && device) users.bindSession(sessionTokenOf(req), body.deviceId);
      return answer(res, r);
    },
    usedWrap({ req, res, id, uid }) {
      const row = store.wrapOf(uid, id);
      if (!row) return refuse(res, "NOT_FOUND", TEXT.NOT_FOUND);
      if (row.device_id) users.bindSession(sessionTokenOf(req), row.device_id);
      return answer(res, store.usedWrap(uid, id));
    },
    removeWrap({ req, res, id, uid }) {
      const r = store.removeWrap(uid, id);
      let sessions = 0;
      if (r.deviceId) sessions = users.deleteDeviceSessions(uid, r.deviceId, sessionTokenOf(req));
      // What that device still had open goes too; the others come back by themselves.
      if (sessions) closeStreams(uid);
      return r.code ? answer(res, r) : send(res, 200, { ok: true, sessions });
    },
    putEntry({ res, body, id, uid }) {
      if (tooLong(body)) return refuse(res, "TOO_LARGE", TEXT.TOO_LARGE);
      const fault = entryFault(body, body.rev > 0 && store.entryOf(uid, id)?.scopes.length === 0);
      if (fault) return refuse(res, "BODY", fault);
      if (body.standing && useless(body.sites)) return refuse(res, "STANDING_HTTP", TEXT.STANDING_HTTP);
      const entry = prepared(uid, id, body);
      const r = store.putEntries(uid, [entry], "entry");
      return r.code ? answer(res, r) : send(res, 200, { ok: true, revision: r.revision, entry: r.entries[0], ...(body.standing && !entry.standing ? { standing: "VAULT_KEY" } : {}) });
    },
    deleteEntry({ res, body, id, uid }) {
      return FORM.rev(body.rev) ? answer(res, store.deleteEntry(uid, id, body.rev)) : refuse(res, "BODY", "rev: a number");
    },
    importEntries({ res, body, uid }) {
      if (!Array.isArray(body.entries) || !body.entries.length || body.entries.length > LIMITS.importBatch) return refuse(res, "BODY", `entries: 1 to ${LIMITS.importBatch}`);
      const long = body.entries.find(tooLong);
      if (long) return refuse(res, "TOO_LARGE", TEXT.TOO_LARGE, { id: validId(long.id) ? long.id : null });
      for (const [i, e] of body.entries.entries()) {
        const fault = exactKeys(e, ["id", ...entryRoute.body]) || (!validId(e.id) ? "id: a UUID in lower case" : e.rev === 0 ? null : "rev: 0, a new entry") || entryFault(e);
        if (fault) return refuse(res, "BODY", `entries[${i}]: ${fault}`);
      }
      return answer(res, store.putEntries(uid, body.entries.map((e) => prepared(uid, e.id, e)), "imported"));
    },
    scopes({ res, body, id, uid }) {
      const fault = formFault(body, ["scopes"]) || (body.accessRev === undefined || count(body.accessRev, 1) ? null : "accessRev: not in the agreed form");
      return fault ? refuse(res, "BODY", fault) : answer(res, store.setScopes(uid, id, body.scopes, body.accessRev ?? null));
    },
    domains({ res, body, id, uid }) {
      const fault = formFault(body, ["domains"]);
      return fault ? refuse(res, "BODY", fault) : answer(res, store.setDomains(uid, id, body.domains));
    },
    standingOn({ res, body, id, uid }) {
      const { rev, ...values } = body;
      const entry = store.entryOf(uid, id);
      if (!entry) return refuse(res, "NOT_FOUND", TEXT.NOT_FOUND);
      const fault = (FORM.rev(rev) ? null : "rev: a number") || standingFault(values) || (entry.hasPassword && (entry.hasTotp || values.totp === null) ? null : "the entry has no such value");
      if (fault) return refuse(res, "BODY", fault);
      if (useless(entry.sites)) return refuse(res, "STANDING_HTTP", TEXT.STANDING_HTTP);
      const sealed = sealedStanding(uid, id, rev, entry.sites, values);
      return sealed ? answer(res, store.setStanding(uid, id, rev, sealed)) : refuse(res, "VAULT_KEY", TEXT.VAULT_KEY);
    },
    standingOff({ res, id, uid }) { return answer(res, store.setStanding(uid, id, 0, null)); },
    exported({ res, body, uid, sess }) {
      return count(body.count) ? answer(res, store.logExport(uid, body.count, store.deviceLabel(uid, sess.deviceId))) : refuse(res, "BODY", "count: a number");
    },
    never({ res, body, uid }) {
      return validSite(body.origin) && typeof body.on === "boolean" ? answer(res, store.setNever(uid, body.origin, body.on)) : refuse(res, "BODY", "origin: a website; on: true or false");
    },
    putAside({ res, body, id, uid }) {
      const fault = !ASIDE_KINDS.includes(body.kind) ? `kind: ${ASIDE_KINDS.join(" or ")}`
        : !(body.entryId === null ? body.kind !== "former" : validId(body.entryId)) ? "entryId: of an entry, or null; a former password belongs to one"
          : validSite(body.origin) && FORM.username(body.username) && FORM.keyGen(body.keyGen) && validAside(body.cipher) ? null : "origin, username, keyGen, cipher: not in the agreed form";
      return fault ? refuse(res, "BODY", fault) : answer(res, store.putAside(uid, { ...body, id }));
    },
    dropAside: ({ res, id, uid }) => answer(res, store.dropAside(uid, id)),
    openRequest: ({ req, res, id, uid }) => grants.openFor(uid, sessionTokenOf(req), id).then((r) => passed(res, r)),
    declineRequest: ({ res, id, uid, sess }) => grants.decline(uid, id, store.deviceLabel(uid, sess.deviceId)).then((r) => passed(res, r)),
    grant: ({ res, id, uid }) => passed(res, grants.outcomeOf(uid, id)),
    approve: ({ req, res, body, id, uid, sess }) => grants.approve(uid, sessionTokenOf(req), id, body, store.deviceLabel(uid, sess.deviceId)).then((r) => passed(res, r)),
  };
  const table = ROUTES.map((r) => {
    if (typeof HANDLERS[r.id] !== "function") throw new Error(`vault-routes.js: no handler for ${r.id}`);
    return { ...r, run: HANDLERS[r.id], pattern: new RegExp(`^${r.path.replace(":id", "([^/]+)")}$`) };
  });
  const without = Object.keys(HANDLERS).filter((id) => !ROUTES.some((r) => r.id === id));
  if (without.length) throw new Error(`vault-routes.js: not in the contract: ${without.join(", ")}`);

  /** true = answered. `sess`: the session index.js has found. */
  return async function handle(req, res, url, sess) {
    const hits = table.filter((r) => r.pattern.test(url.pathname));
    if (!hits.length) return false;
    const r = hits.find((h) => h.method === req.method);
    if (!r) { send(res, 405, { error: "method not allowed" }); return true; }
    const id = r.pattern.exec(url.pathname)[1] ?? null;
    if (Number(req.headers["content-length"]) > (r.bodyLimit || 64 * 1024)) {
      res.setHeader("connection", "close");
      refuse(res, "TOO_LARGE", "The body is too large");
      return true;
    }
    const body = r.method === "GET" ? {} : await readBody(req, r.bodyLimit || undefined);
    const fault = r.method === "GET" ? null : exactKeys(body, r.body, r.optional);
    if (fault) { refuse(res, "BODY", fault); return true; }
    // Requests are named by the container, every other id by a client.
    if (id !== null && !(r.path.includes("/requests/") ? requestId.test(id) : validId(id))) {
      refuse(res, "BODY", r.path.includes("/requests/") ? "id: 16 to 64 letters, digits, - and _" : "id: a UUID in lower case");
      return true;
    }

    const uid = sess.user.id;
    const signedIn = () => sessionOf(req)?.user.id === uid || (send(res, 401, { error: "not signed in (the session ended during the request)", gateway: true }), false);
    if (!signedIn()) return true;
    const header = req.headers[VAULT_HEADER];
    const open = () => authMatches(store.vaultOf(uid), header);
    const locked = () => { refuse(res, "VAULT_LOCKED", "Open the vault first"); return true; };
    if (!r.noVault && !store.hasVault(uid)) { refuse(res, "NO_VAULT", TEXT.NO_VAULT); return true; }

    const wantsProof = r.needs.includes("proof") && !(r.needs === "vault|proof" && open());
    if (r.needs === "vault" || r.needs === "vault+proof") { if (!open()) return locked(); }
    if (r.needs === "vault|no-entry" && body.entryId !== null && !open()) return locked();
    if (wantsProof) {
      if (!validProof(body.proof)) { refuse(res, "PROOF", "Wrong password"); return true; }
      // The wrap answers to the password it was made with, everything else to the one that signs in.
      const former = r.id === "passwordWrap" ? store.passwordWrap(uid) : null;
      if (r.id === "passwordWrap" && !former) { refuse(res, "NOT_FOUND", TEXT.NOT_FOUND); return true; }
      const checked = users.passwordState(uid)?.checked;
      const right = await prove(req, res, sess.user.username, async () => (former
        ? users.passwordMatches(body.proof, former.proof_hash, former.proof_salt)
        : (await users.verifyLogin(sess.user.username, { proof: body.proof }))?.id === uid));
      if (!right) return true;
      // The check waited: everything found before it is asked again, and the password has to be the one that was checked.
      if (!signedIn()) return true;
      if (users.passwordState(uid)?.checked !== checked || (former && store.passwordWrap(uid)?.id !== former.id)) { refuse(res, "PROOF", "Wrong password"); return true; }
      if (r.needs === "vault+proof" && !open()) return locked();
    }
    const vault = store.vaultOf(uid);
    if (!vault && !r.noVault) { refuse(res, "NO_VAULT", TEXT.NO_VAULT); return true; }
    try { await r.run({ req, res, url, body, id, uid, sess, vault }); } finally { if (CHANGES_OWNED.has(r.id)) void grants.ownedChanged(uid); }
    return true;
  };
}
