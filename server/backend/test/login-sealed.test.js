// The key of ONE opening (electron/server/vault/sealed.js) against the gateway's contract and its fixed vectors: the backend's copy of
// the bytes must not drift from what the gateway and the devices seal.
//
// Sabotages, each seen red: another `info`, another order of the bound lines ⇒ (1); setAAD dropped ⇒ (2); a throw instead of null ⇒ (2);
// a FORM number changed ⇒ (1); the kind left out of the info string, `username` out of the lines of `save`, no padding ⇒ (3).
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { BOUND, BYTE_FIELDS, FORMAT, INFO } from "../../gateway/vault-contract.js";
import { fillReceiver } from "../../gateway/vault-device.mjs";
import { boundData, sealFill } from "../../gateway/vault-crypto.js";
import { FORM, fromBase64url, newReceiver, sealTo } from "../electron/server/vault/sealed.js";

const V = JSON.parse(fs.readFileSync(new URL("../../gateway/vault-vectors.json", import.meta.url), "utf8"));

test("(1) the same bytes as the contract: numbers, vectors, a fresh key", () => {
  assert.deepEqual([FORM.prefix, FORM.nonceBytes, FORM.tagBytes, FORM.keyBytes, FORM.publicKeyBytes, FORM.openingNonceBytes, FORM.padTo],
    [FORMAT.prefix, FORMAT.nonceBytes, FORMAT.tagBytes, FORMAT.keyBytes, FORMAT.publicKeyBytes, BYTE_FIELDS.nonce, FORMAT.padTo]);
  for (const [kind, names] of Object.entries(FORM.kinds)) assert.deepEqual([`cbase/v1/${kind}`, [kind, ...names]], [INFO[kind], [...BOUND[kind]]]);
  const fixed = newReceiver(Buffer.from(V.fill.recipientScalar, "base64url"));
  assert.equal(fixed.publicKey, V.fill.publicKey);
  assert.equal(V.fill.values.length, 3);
  for (const v of V.fill.values) assert.deepEqual(fixed.open(v.sealed, v), v.value);
  const a = newReceiver(), b = newReceiver();
  assert.notEqual(a.publicKey, b.publicKey);
  const v = V.fill.values[0], sealed = sealFill(v.value, a.publicKey, boundData("fill", v));
  assert.deepEqual(a.open(sealed, v), v.value);
  assert.equal(b.open(sealed, v), null, "the key of another opening");
});

test("(2) for another grant, opening, website or entry, changed or malformed: null, never a throw", () => {
  const r = newReceiver(Buffer.from(V.fill.recipientScalar, "base64url")), v = V.fill.values[0];
  for (const [k, other] of [["grantId", "00000000-0000-4000-8000-0000000000f2"], ["nonce", "x"], ["origin", "https://example.com"], ["entryId", "-"]]) assert.equal(r.open(v.sealed, { ...v, [k]: other }), null, k);
  const raw = Buffer.from(v.sealed.slice(3), "base64url");
  for (const at of [70, 80, raw.length - 1]) { const c = Buffer.from(raw); c[at] ^= 1; assert.equal(r.open(`v1.${c.toString("base64url")}`, v), null, `byte ${at}`); }
  for (const key of V.refused.publicKeys) {
    const k = Buffer.from(key, "base64url");
    assert.equal(r.open(`v1.${Buffer.concat([k, raw.subarray(65)]).toString("base64url")}`, v), null, `point ${key.slice(0, 8)}`);
  }
  for (const bad of [null, undefined, 7, "", "v1.", "v2.AAAA", v.sealed.slice(3), `${v.sealed}=`, "v1.AAAA"]) assert.equal(r.open(bad, v), null, String(bad).slice(0, 8));
  assert.equal(r.open(sealFill("text", r.publicKey, boundData("fill", v)), v), "text", "what it is, the caller checks (requests.js fits)");
  assert.deepEqual([fromBase64url("AAAA", 3)?.length, fromBase64url("AAAB=", 3), fromBase64url("AAAA", 4)], [3, null, null]);
});

test("(3) the parts of an import are opened, and what a person typed is sealed for their device: each kind with its own key", () => {
  const scalar = Buffer.from(V.fill.recipientScalar, "base64url"), fixed = (v) => ({ ephemeralKey: Buffer.from(V.fill.ephemeralScalar, "base64url"), nonce: Buffer.from(v.gcmNonce, "base64url") });
  const parts = newReceiver(scalar, "import");
  for (const v of V.import.values) {
    assert.deepEqual(parts.open(v.sealed, v), v.value);
    for (const [k, other] of [["importId", "x"], ["n", v.n + 1], ["site", "example.org"]]) assert.equal(parts.open(v.sealed, { ...v, [k]: other }), null, k);
    assert.equal(newReceiver(scalar).open(v.sealed, v), null, "a part of an import passed for a value for a form");
  }
  for (const v of V.save.values) {
    assert.equal(sealTo(V.fill.publicKey, v.value, v, "save", fixed(v)), v.sealed);
    const device = fillReceiver(null, "save"), sealed = sealTo(device.publicKey, v.value, v);
    assert.deepEqual(device.open(sealed, v), v.value);
    assert.equal(device.open(sealed, { ...v, username: `${v.username}x` }), null);
  }
  for (const key of [...V.refused.publicKeys, "", null, "AAAA"]) assert.equal(sealTo(key, { password: "x" }, V.save.values[0]), null, String(key).slice(0, 12));
  assert.throws(() => sealTo(V.fill.publicKey, { password: "x" }, { offerId: "o", origin: "https://a.example\nb", username: "" }), /line break/);
});
