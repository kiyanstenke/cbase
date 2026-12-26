// The way into the vault in a browser: a passkey of the password manager with the PRF extension. It gives 32 bytes that only this passkey
// can compute for this address, the same ones every time; from them comes the key of the wrap. Whether a browser and a password manager
// can do that is found out by trying, never from the browser's name. The gateway checks no WebAuthn answer: the bytes open the wrap, or
// they do not. A passkey belongs to the host name of the address (`rpId`): another address of the same server needs its own.
import { fromBase64url, randomBytes, sameBytes, toBase64url, utf8, wipe, type Bytes } from "./bytes.js";
import { FORMAT } from "./contract.js";
import { VaultFault } from "./fault.js";

type Prf = { prf?: { enabled?: boolean; results?: { first?: ArrayBuffer | ArrayBufferView } } };
type Capabilities = { getClientCapabilities?: () => Promise<Record<string, boolean>> };

export const hostHere = (): string => (typeof location === "undefined" ? "" : location.hostname);
/** Whether this page can have passkeys at all: `no-page` = not over https (or the address is a bare number), `no` = this browser says it
 *  cannot, `maybe` = only trying tells. */
export async function passkeySupport(): Promise<"no-page" | "no" | "maybe"> {
  if (!globalThis.isSecureContext || /^[\d.]+$|:/.test(hostHere())) return "no-page";
  const P = (globalThis as { PublicKeyCredential?: Capabilities }).PublicKeyCredential;
  if (!P || !navigator.credentials) return "no";
  const can = await P.getClientCapabilities?.().catch(() => null);
  return can?.["extension:prf"] === false ? "no" : "maybe";
}

const failure = (e: unknown): VaultFault => {
  if (e instanceof VaultFault) return e;
  const name = (e as { name?: string } | null)?.name;
  return new VaultFault(name === "InvalidStateError" ? "PASSKEY_KNOWN" : name === "NotAllowedError" || name === "AbortError" ? "PASSKEY_CANCELLED" : "PASSKEY_UNFIT");
};
const prfOf = (c: PublicKeyCredential): Bytes | null => {
  const first = (c.getClientExtensionResults() as Prf).prf?.results?.first;
  if (!first) return null;
  const view = ArrayBuffer.isView(first) ? new Uint8Array(first.buffer, first.byteOffset, first.byteLength) : new Uint8Array(first);
  return view.length === FORMAT.keyBytes ? new Uint8Array(view) : null;
};

export type KnownPasskey = { credentialId: string; prfSalt: string };
/** Asks for one of these passkeys and gives its secret bytes. The caller overwrites them. */
export async function askPasskey(known: KnownPasskey[]): Promise<{ credentialId: string; secret: Bytes }> {
  const usable = known.flatMap((k) => { const id = fromBase64url(k.credentialId), salt = fromBase64url(k.prfSalt, 32); return id && salt ? [{ ...k, id, salt }] : []; });
  if (!usable.length) throw new VaultFault("PASSKEY_NONE");
  // One passkey: `eval`, which every browser with the extension knows; several: one salt per passkey.
  const prf = usable.length === 1 ? { eval: { first: usable[0].salt } } : { evalByCredential: Object.fromEntries(usable.map((k) => [k.credentialId, { first: k.salt }])) };
  try {
    const c = (await navigator.credentials.get({
      publicKey: {
        challenge: randomBytes(32), userVerification: "required", timeout: 120_000,
        allowCredentials: usable.map((k) => ({ type: "public-key" as const, id: k.id })), extensions: { prf } as AuthenticationExtensionsClientInputs,
      },
    })) as PublicKeyCredential | null;
    const secret = c && prfOf(c);
    if (!secret) throw new VaultFault("PASSKEY_UNFIT");
    return { credentialId: toBase64url(new Uint8Array(c.rawId)), secret };
  } catch (e) { throw failure(e); }
}

/** Makes a passkey for this vault and asks it twice: only one that gives the same bytes both times opens anything later. Some browsers
 *  give no result while creating, so that one is not used. `existing`: the ones this address has already — a password manager keeps one
 *  per vault and would replace it. */
export async function makePasskey({ userId, username, existing }: { userId: string; username: string; existing: KnownPasskey[] }): Promise<KnownPasskey & { secret: Bytes; rpId: string }> {
  const salt = randomBytes(32), prfSalt = toBase64url(salt);
  let credentialId: string;
  try {
    const c = (await navigator.credentials.create({
      publicKey: {
        rp: { name: "cbase" }, user: { id: utf8(userId), name: username, displayName: username }, challenge: randomBytes(32), timeout: 120_000, attestation: "none",
        pubKeyCredParams: [{ type: "public-key", alg: -7 }, { type: "public-key", alg: -257 }],
        authenticatorSelection: { residentKey: "required", userVerification: "required" },
        excludeCredentials: existing.flatMap((k) => { const id = fromBase64url(k.credentialId); return id ? [{ type: "public-key" as const, id }] : []; }),
        extensions: { prf: { eval: { first: salt } } } as AuthenticationExtensionsClientInputs,
      },
    })) as PublicKeyCredential | null;
    if (!c || (c.getClientExtensionResults() as Prf).prf?.enabled === false) throw new VaultFault("PASSKEY_UNFIT");
    credentialId = toBase64url(new Uint8Array(c.rawId));
  } catch (e) { throw failure(e); }
  const once = await askPasskey([{ credentialId, prfSalt }]);
  try {
    const again = await askPasskey([{ credentialId, prfSalt }]);
    const same = sameBytes(once.secret, again.secret);
    wipe(again.secret);
    if (!same || once.secret.every((x) => x === 0)) throw new VaultFault("PASSKEY_UNFIT");
  } catch (e) { wipe(once.secret); throw e; }
  return { credentialId, prfSalt, secret: once.secret, rpId: hostHere() };
}
