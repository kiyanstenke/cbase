// Signing in, and every other place where a password goes to the gateway: first account, users of the administration, deleting the
// account. The readable password leaves this browser in two cases only — to a server from before 0.16, and once per account that still
// signs in with it (scheme 1, together with the proof that replaces it) — and in neither for an account this browser knows to be at the
// proof (memory.ts). Guards: web/test/vault-client.test.mjs, against the real gateway web/test/vault-flows.test.mjs.
import { api } from "./ask.js";
import { KDF, OLD_SERVER_START } from "./contract.js";
import { newKdf, passwordKeys, validKdf, type Kdf } from "./crypto.js";
import { statusOf, VaultFault } from "./fault.js";
import { memory, signInName, type Memory } from "./memory.js";
import { wipe } from "./bytes.js";

const post = <T>(path: string, body: unknown) => api<T>(path, { method: "POST", body: JSON.stringify(body) });

/** How this account signs in: `old` = the server is from before 0.16, `readable` = scheme 1, otherwise what to derive the proof with. */
export type Start = { by: "old" } | { by: "readable" } | ({ by: "proof" } & Kdf);
async function askStart(username: string): Promise<{ by: "old" } | { by: "said"; scheme?: unknown; salt?: unknown; iterations?: unknown }> {
  try { return { ...(await post<object>("/gw/login/start", { username })), by: "said" }; } catch (e) {
    const gateway = (e as { gateway?: unknown }).gateway === true;
    if (OLD_SERVER_START.some((o) => o.status === statusOf(e) && (!o.gateway || gateway))) return { by: "old" };
    throw e;
  }
}
/** Throws SCHEME_DOWN before anything else is sent when the server wants the readable password of an account known to be at the proof. */
export async function startSignIn(username: string, known: Memory = memory): Promise<Start> {
  const a = await askStart(username);
  if (a.by === "old" || a.scheme === KDF.legacy) {
    if (known.knowsProof(username)) throw new VaultFault("SCHEME_DOWN");
    return { by: a.by === "old" ? "old" : "readable" };
  }
  if (a.scheme !== KDF.scheme || !validKdf(a)) throw new VaultFault("KDF");
  known.askedForProof(username);
  return { by: "proof", salt: a.salt, iterations: a.iterations };
}

/** `kek` is not needed for a proof alone. */
export async function proofOf(password: string, kdf: Kdf): Promise<string> {
  const { proof, kek } = await passwordKeys(password, kdf);
  wipe(kek);
  return proof;
}
/** What a password is stored as from now on: `{ proof, salt, iterations }` with a new salt. */
export async function newProof(password: string): Promise<{ proof: string } & Kdf> {
  const kdf = newKdf();
  return { proof: await proofOf(password, kdf), ...kdf };
}

export type SignedIn = { username: string; role: "admin" | "user"; provisional: boolean };
type UserAnswer = { user: { username: string; role: "admin" | "user"; provisional?: boolean }; upgraded?: boolean };
/** An answer for another account is none: everything this browser remembers is looked up under the name. */
const userOf = (a: UserAnswer, typed: string): SignedIn => {
  if (typeof a?.user?.username !== "string" || signInName(a.user.username) !== signInName(typed)) throw new VaultFault("OTHER_NAME");
  return namedUser(a);
};
const namedUser = (a: UserAnswer): SignedIn => ({ username: a.user.username, role: a.user.role, provisional: a.user.provisional === true });

/** For somebody who is signed in already: their account has been moved to the proof, unless this server has never taken one. */
export async function startAgain(username: string, known: Memory = memory): Promise<Start> {
  const start = await startSignIn(username, known);
  if (start.by !== "proof" && known.takesProofs()) throw new VaultFault("SCHEME_DOWN");
  return start;
}
/** `again`: over a page whose session has ended. */
export async function signIn(username: string, password: string, known: Memory = memory, again = false): Promise<SignedIn> {
  const start = await (again ? startAgain : startSignIn)(username, known);
  if (start.by === "old") return userOf(await post<UserAnswer>("/gw/login", { username, password }), username);
  if (start.by === "readable") {
    // The move to the proof: the server checks the password as before, derives the proof itself and stores it if this one is the same.
    const a = await post<UserAnswer>("/gw/login", { username, password, upgrade: await newProof(password) });
    const u = userOf(a, username);
    if (a.upgraded) known.rememberProof(username);
    return u;
  }
  const a = await post<UserAnswer>("/gw/login", { username, proof: await proofOf(password, start) }), u = userOf(a, username);
  known.rememberProof(username);
  return u;
}

/** The keys of a body that sets a password: always the proof — except for a server from before 0.16, which takes the password alone. What
 *  the account signs in with today does not matter: it is stored as a proof from now on. */
export async function secretFields(username: string, password: string, known: Memory = memory): Promise<({ proof: string } & Kdf) | { password: string }> {
  if ((await askStart(username)).by !== "old") return newProof(password);
  if (known.takesProofs()) throw new VaultFault("SCHEME_DOWN");
  return { password };
}
/** The first account of a server. */
export async function setUpServer(username: string, password: string, setupToken: string, known: Memory = memory): Promise<SignedIn> {
  const secret = await secretFields(username, password, known);
  const u = userOf(await post<UserAnswer>("/gw/setup", { username, ...secret, setupToken }), username);
  if ("proof" in secret) known.rememberProof(username);
  return u;
}
/** What re-authenticates the signed-in account where a proof or the readable password is taken (deleting it). */
export async function ownSecret(username: string, password: string, known: Memory = memory): Promise<{ proof: string } | { password: string }> {
  const start = await startAgain(username, known);
  return start.by === "proof" ? { proof: await proofOf(password, start) } : { password };
}
