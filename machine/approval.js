// What a machine signs and what it accepts from an iPhone it knows: texts, bytes and the verdict, pure. The values both sides must
// reach — this file and the iOS app — are in approval-vectors.json (guard: machine/test/approval-vectors.test.mjs).
//
// FORMS. A public key is the uncompressed P-256 point (65 bytes: 04, x, y) in base64, a signature ECDSA with SHA-256 in DER, base64.
// What is signed is the body exactly as it travels, byte for byte (UTF-8): nobody writes it anew before checking.
//
// THE VERDICT falls on the machine alone. A server that was taken over can pass on, hold back or repeat an approval, but not make one:
// it has no key a machine knows, and cannot introduce its own, because the MAC takes the secret from the code the person scanned.
import crypto from "node:crypto";

export const APPROVAL_AGE_MS = 7 * 24 * 60 * 60 * 1000;
/** A phone whose clock is ahead: this much is no reason to refuse. */
export const CLOCK_AHEAD_MS = 60 * 60 * 1000;

/** What the machine signs with its own key for a request: purpose "session" | "start" | "disconnect". */
export const requestText = (purpose, { id, at, nonce }) => `cbase-machine:1:${purpose}:${id}:${at}:${nonce}`;

/** The body of an approval, in the one order of fields and without spaces. */
export function approvalBody({ machine, at, what, items, stopId }) {
  if (what === "grants") return JSON.stringify({ v: 1, machine, at, what, items: items.map(({ grant, kind, ref, name }) => ({ grant, kind, ref, name })) });
  if (what === "start") return JSON.stringify({ v: 1, machine, at, what, stopId });
  throw new TypeError(`unknown approval: ${what}`);
}

/** The proof of an iPhone that it scanned the code of this machine. `secret`: 32 bytes. */
export const approverMac = (secret, { machine, publicKey, name }) => crypto.createHmac("sha256", secret).update(`cbase-approver:1\n${machine}\n${publicKey}\n${name}`).digest("base64");
export function approverFits(secret, approver) {
  const expected = Buffer.from(approverMac(secret, approver), "base64");
  const given = Buffer.from(String(approver.mac), "base64");
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}

export function signatureFits(publicKey, text, signature) {
  const point = Buffer.from(String(publicKey), "base64");
  if (point.length !== 65 || point[0] !== 4) return false;
  try {
    const key = crypto.createPublicKey({ key: { kty: "EC", crv: "P-256", x: point.toString("base64url", 1, 33), y: point.toString("base64url", 33) }, format: "jwk" });
    return crypto.verify("sha256", Buffer.from(text, "utf8"), key, Buffer.from(String(signature), "base64"));
  } catch { return false; } // not a point of the curve
}

/**
 * @param {{ approver: string, body: string, signature: string }} approval
 * @param {object} here  what this machine knows: { machine, now, approvers:[{ id, publicKey }], wishes:[{ grant, kind, ref }] (from the answer
 *                       of `session`), used:[grant] (every one ever taken or taken back), stopId|null }
 * @returns {{ grants: string[], start: boolean, refused: string|null }}  `refused`: approver · signature · body · machine · time · stop ·
 *          grant (at least one of several; the others count)
 */
export function judge({ approver, body, signature }, { machine, now, approvers, wishes = [], used = [], stopId = null }) {
  const no = (refused) => ({ grants: [], start: false, refused });
  const known = approvers.find((a) => a.id === approver);
  if (!known) return no("approver");
  if (typeof body !== "string" || !signatureFits(known.publicKey, body, signature)) return no("signature");
  let b;
  try { b = JSON.parse(body); } catch { return no("body"); }
  if (b?.v !== 1) return no("body");
  if (b.machine !== machine) return no("machine");
  if (!Number.isSafeInteger(b.at) || now - b.at > APPROVAL_AGE_MS || b.at - now > CLOCK_AHEAD_MS) return no("time");
  if (b.what === "start") return typeof stopId === "string" && b.stopId === stopId ? { grants: [], start: true, refused: null } : no("stop");
  if (b.what !== "grants" || !Array.isArray(b.items) || !b.items.length) return no("body");
  const fits = (i) => typeof i?.grant === "string" && !used.includes(i.grant) && wishes.some((w) => w.grant === i.grant && w.kind === i.kind && w.ref === i.ref);
  const grants = [...new Set(b.items.filter(fits).map((i) => i.grant))];
  return { grants, start: false, refused: b.items.every(fits) ? null : "grant" };
}
