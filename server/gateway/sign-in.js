// Signing in, and the user's own password. A new client derives a proof from the password and sends only that (vault-contract.js KDF);
// the readable password is taken from apps before 0.16, and once per account when it moves to the proof. Every check of a password in
// the gateway — sign-in, change, account deletion, the vault — goes through `prove`: one brake, two slots, one answer for "wrong".
// Wired in index.js. Guard: sign-in.test.js.
import { DEVICE_ID_FORM, KDF, NEW_PROOF_FIELDS, SIGN_IN_ROUTES, UPGRADE_FIELDS, VAULT_HEADER } from "./vault-contract.js";
import { exactKeys } from "./resources.js";
import { validKdf, validProof } from "./vault-crypto.js";

/** The text for a refused readable password — the same for every reason: a wrong password, an unknown name, an account whose vault no
 *  longer takes one. The old app shows it as it is. */
export const LEGACY_REFUSAL = "Login failed. If your app is older than 0.16, update it first.";

const plain = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const deviceForm = new RegExp(DEVICE_ID_FORM);
export const validDevice = (id) => id === undefined || id === null || (typeof id === "string" && deviceForm.test(id));

/** `X-Cbase-Client`, as far as it is worth keeping. */
export function clientOf(req) {
  const text = String(req?.headers?.["x-cbase-client"] ?? "").trim();
  return text && /^[\x20-\x7e]{1,80}$/.test(text) ? text : null;
}
/** Whether this client says that it sends the readable password: an API level below the one that brought the proof. What it DID at the
 *  sign-in counts more (users.js sessionClients, `readable`). */
export const isOldClient = (client) => { const m = /\bapi=(\d+)/.exec(client ?? ""); return !!m && Number(m[1]) < 3; };

/** A proof as it is stored from now on: `{ proof, salt, iterations }` in the right form. */
export const validNewProof = (b) => validProof(b.proof) && validKdf(b);

export function signIn({ users, passwordWraps, brake, checks, send, readBody, clientAddress, sessionOf, sessionTokenOf, setSessionCookie, closeStreams }) {
  const badBody = (res, error) => send(res, 400, { error, code: "BODY" });

  /** One check of a password. `check` answers with what it found or null; `refusal` is what a wrong one gets. null = answered. */
  async function prove(req, res, name, check, refusal = { status: 403, error: "Wrong password", code: "PROOF" }) {
    const address = clientAddress(req);
    if (brake.locked(address, name)) { send(res, 429, { error: "too many attempts — wait a moment", code: "BRAKE" }); return null; }
    if (!checks.proofs()) { send(res, 429, { error: "too many logins at once right now — wait a moment", code: "BRAKE" }); return null; }
    let found;
    try { found = await check(); } finally { checks.gib(); }
    if (!found) {
      brake.failure(address, name);
      const { status, ...body } = refusal;
      send(res, status, body);
      return null;
    }
    brake.success(address, name);
    return found;
  }

  async function start(req, res) {
    const b = await readBody(req);
    if (!plain(b) || typeof b.username !== "string") return badBody(res, "username: text");
    return send(res, 200, users.signInStart(b.username.slice(0, 200)));
  }

  async function login(req, res) {
    const b = await readBody(req);
    if (!plain(b)) return badBody(res, "Body must be a JSON object");
    if (!validDevice(b.deviceId)) return badBody(res, "deviceId: text");
    const byProof = b.proof !== undefined;
    if (byProof && (b.password !== undefined || b.upgrade !== undefined)) return badBody(res, "proof or password, not both");
    if (byProof && !validProof(b.proof)) return badBody(res, `proof: ${KDF.proofBytes} bytes, base64url`);
    if (b.upgrade !== undefined) {
      const wrong = exactKeys(b.upgrade, UPGRADE_FIELDS) || (validNewProof(b.upgrade) ? null : "salt, iterations, proof: not in the agreed form");
      if (wrong) return badBody(res, `upgrade: ${wrong}`);
    }
    // One slot for the whole way: the move to the proof costs one derivation more.
    let upgraded = false;
    const u = await prove(req, res, b.username, async () => {
      const check = () => users.verifyLogin(b.username, byProof ? { proof: b.proof } : { password: b.password });
      const found = await check();
      if (!found || !b.upgrade) return found;
      upgraded = await users.upgradeSignIn(found, b.password, b.upgrade);
      // The move waited too. If it stored nothing because the password is another one by now — moved by the user's other device, or reset by
      // an admin — what stands there now decides.
      return upgraded || users.passwordState(found.id)?.checked === found.checked ? found : check();
    }, { status: 401, error: byProof ? "Login failed" : LEGACY_REFUSAL });
    if (!u) return undefined;
    // The move above waited: locked or deleted meanwhile means no session.
    if (!users.isActive(u.id)) return send(res, 401, { error: byProof ? "Login failed" : LEGACY_REFUSAL });
    setSessionCookie(res, users.createSession(u.id, { client: clientOf(req), deviceId: b.deviceId ?? null, readable: !byProof && !b.upgrade }));
    return send(res, 200, { user: { username: u.username, role: u.role, provisional: u.provisional }, ...(b.upgrade ? { upgraded } : {}) });
  }

  /** POST /gw/account/password. With a vault the change carries the vault key wrapped anew, otherwise the new password would not open it. */
  async function changePassword(req, res, sess) {
    const b = await readBody(req);
    const { body, optional } = SIGN_IN_ROUTES.password;
    const wrong = exactKeys(b, body, optional);
    if (wrong) return badBody(res, wrong);
    if (!validProof(b.currentProof) || !validNewProof(b)) return badBody(res, `currentProof, ${NEW_PROOF_FIELDS.join(", ")}: not in the agreed form`);
    if (b.currentProof === b.proof) return badBody(res, "the new password is the old one");
    if (!validDevice(b.deviceId)) return badBody(res, "deviceId: text");
    const { id: uid, username } = sess.user;
    if (users.signInStart(username).scheme === KDF.legacy) return send(res, 409, { error: "Sign in once more first, then change the password.", code: "SIGN_IN_AGAIN" });
    let credential;
    const u = await prove(req, res, username, async () => {
      const found = await users.verifyLogin(username, { proof: b.currentProof });
      if (found?.id !== uid) return null;
      credential = await users.newCredential(b);
      return found;
    });
    if (!u) return undefined;
    // No await from here to the end of the change.
    const now = sessionOf(req);
    if (now?.user.id !== uid) return send(res, 401, { error: "not signed in (the session ended during the request)", gateway: true });
    const plan = passwordWraps.forNewPassword(uid, b.vaultWrap ?? null, req.headers[VAULT_HEADER]);
    if (plan.error) return send(res, plan.status, { error: plan.error, code: plan.code });
    const token = users.changePassword(u, credential, { wrap: plan.wrap, client: clientOf(req), deviceId: b.deviceId ?? now.deviceId, session: sessionTokenOf(req) });
    if (!token) return send(res, 403, { error: "Wrong password", code: "PROOF" });
    closeStreams(uid); // every session is gone — whatever they had open goes with them, the caller comes back with the new cookie
    setSessionCookie(res, token);
    return send(res, 200, { ok: true, vaultPassword: passwordWraps.state(uid) });
  }

  return {
    prove, changePassword,
    /** The routes without a session. true = answered. */
    async handlePublic(req, res, p, m) {
      if (p === SIGN_IN_ROUTES.start.path && m === "POST") { await start(req, res); return true; }
      if (p === SIGN_IN_ROUTES.login.path && m === "POST") { await login(req, res); return true; }
      return false;
    },
  };
}
