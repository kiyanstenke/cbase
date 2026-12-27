// machine/approval.js against approval-vectors.json, the values the iOS app is held against too.
//
// SABOTAGE (each seen red): the order of two fields in `approvalBody` → "bodies"; the name left out of the MAC, base64 instead of base64url in the code → "macs"; `used` not asked,
// `ref` not compared, `stopId` compared without asking whether something is stopped, the age not checked → "verdicts".
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { approvalBody, approverFits, judge, requestText, signatureFits } from "../approval.js";
import { phoneCode } from "../permissions.js";

const V = JSON.parse(fs.readFileSync(new URL("../approval-vectors.json", import.meta.url), "utf8"));

test("bodies are the same text, byte for byte", () => {
  assert.ok(V.bodies.length > 1);
  for (const { from, body } of V.bodies) assert.equal(approvalBody(from), body);
});

test("requests of the machine: the text and its signature", () => {
  assert.ok(V.requests.length > 1);
  for (const r of V.requests) {
    assert.equal(requestText(r.purpose, r), r.text);
    assert.equal(signatureFits(r.publicKey, r.text, r.signature), true);
    assert.equal(signatureFits(r.publicKey, r.text.replace(r.purpose, "other"), r.signature), false);
  }
});

test("macs: only who scanned the code can introduce a phone", () => {
  const secret = Buffer.from(V.macs.secret, "base64");
  assert.equal(phoneCode(V.macs.code.machine, secret), V.macs.code.text);
  assert.ok(V.macs.cases.some((c) => c.fits) && V.macs.cases.some((c) => !c.fits));
  for (const c of V.macs.cases) assert.equal(approverFits(secret, { machine: c.machine, publicKey: c.publicKey, name: c.phone, mac: c.mac }), c.fits, c.case);
});

test("verdicts", async (t) => {
  const reasons = new Set(V.cases.map((c) => c.verdict.refused));
  for (const r of [null, "approver", "signature", "body", "machine", "time", "stop", "grant"]) assert.ok(reasons.has(r), `no case is refused for: ${r}`);
  for (const c of V.cases) await t.test(c.name, () => assert.deepEqual(judge(c.approval, { ...V.here, ...c.here }), c.verdict));
});
