// What the web computes for the sign-in and the vault (web/src/lib/vault/{crypto,web-way,plain-way,totp,bytes}.ts), EXECUTED against the
// gateway's vectors (server/gateway/vault-vectors.json) — in both ways: WebCrypto, and the plain JavaScript that takes its place on a page
// without a secure context.
//   (1) derivation, wraps, entries, sealed values, offers to save, passwords set aside, one-time codes: the bytes of the file, in both ways; nothing opens under other bound data;
//       which fields are sealed for a form, and which websites a standing permission is for
//   (2) what is refused: salt and rounds outside the sheet, public keys that are none, base64url in another spelling
//   (3) pasted secrets come into the stored form; an otpauth link is read, a counter-based one is not
//   (4) without `crypto.subtle` the plain way is chosen; the long derivation gives the page a turn in between
//   (5) ids and draws: lower-case UUIDs, every value below n and none above
//   (6) keys that are not needed any more are overwritten
// Sabotages (in memory, each red): NFKC out of the derivation · the sort of the sites · another padding · the recipient's key out of the
// salt of a fill · an offer to save opened like a fill · the kind out of the lines of a password set aside · the reduction of the plain GCM · no lowest number of rounds · the plain way without its pause.
//
// Run:  node --test web/test/vault-crypto.test.mjs
import { test, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { boundData, sealFill } from "../../server/gateway/vault-crypto.js";
import { fillReceiver } from "../../server/gateway/vault-device.mjs";
import { vaultLib, VECTORS as V } from "./fixtures/vault-lib.mjs";

const { M, drop } = await vaultLib();
after(drop);
const raw = (t) => new Uint8Array(Buffer.from(t, "base64url"));
const b64 = (b) => Buffer.from(b).toString("base64url");
const WAYS = (m) => [["WebCrypto", m.webWay], ["plain", m.plainWay]];

/** Every deviation from the vectors (empty = the same bytes). `long`: also the derivations, which take a while each. */
async function deviations(m, ways, { long = true } = {}) {
  const out = [];
  const same = (actual, desired, what) => { if (JSON.stringify(actual) !== JSON.stringify(desired)) out.push(`${what}: ${JSON.stringify(actual)}, not ${JSON.stringify(desired)}`); };
  for (const [name, way] of ways) {
    if (long) for (const d of V.derivation) {
      const k = await m.passwordKeys(d.password, d, way);
      same([k.salt, k.iterations, k.proof, b64(k.kek)], [d.salt, d.iterations, d.proof, d.kek], `${name}: derivation of ${d.password}`);
    }
    const vaultKey = raw(V.vaultKey);
    same(await m.vaultAuthOf(vaultKey, way), V.vaultAuth, `${name}: vaultAuth`);
    for (const w of V.wraps) {
      const key = w.kind === "password" ? raw(V.derivation[0].kek) : await m.wayKey(w.kind, raw(w.input), way);
      same(b64(key), w.wayKey, `${name}: key of ${w.kind}`);
      same(await m.sealWrap(key, vaultKey, w, way, raw(w.nonce)), w.cipher, `${name}: wrap ${w.kind}`);
      const opened = await m.openWrap(key, w.cipher, w, way);
      same(opened && b64(opened), V.vaultKey, `${name}: wrap ${w.kind} opened`);
      for (const other of [{ userId: V.entries[0].entryId }, { wrapId: w.userId }, { keyGen: 2 }, { kind: w.kind === "device" ? "passkey" : "device" }]) same(await m.openWrap(key, w.cipher, { ...w, ...other }, way), null, `${name}: wrap ${w.kind} opens with ${Object.keys(other)} changed`);
    }
    for (const e of V.entries) {
      same(await m.sealEntry(vaultKey, e.secret, e, way, raw(e.nonce)), e.cipher, `${name}: entry of ${e.username}`);
      same(await m.openEntry(vaultKey, e.cipher, e, way), e.secret, `${name}: entry of ${e.username} opened`);
      for (const other of [{ rev: e.rev + 1 }, { keyGen: 2 }, { username: `${e.username}x` }, { sites: ["https://evil.example"] }, { entryId: e.userId }, { userId: e.entryId }]) same(await m.openEntry(vaultKey, e.cipher, { ...e, ...other }, way), null, `${name}: entry opens with ${Object.keys(other)} changed`);
      same(await m.openEntry(vaultKey, `${e.cipher.slice(0, -3)}${e.cipher.at(-3) === "A" ? "B" : "A"}${e.cipher.slice(-2)}`, e, way), null, `${name}: a changed bit`);
    }
    for (const f of V.fill.values) {
      const fixed = { scalar: raw(V.fill.ephemeralScalar), publicKey: raw(f.sealed.slice(3)).slice(0, 65), nonce: raw(f.gcmNonce) };
      same(await m.sealFill(f.value, V.fill.publicKey, f, way, fixed), f.sealed, `${name}: sealed value`);
      const receiver = fillReceiver();
      same(receiver.open(await m.sealFill(f.value, receiver.publicKey, f, way), f), f.value, `${name}: a value with a key of its own`);
    }
    // What comes back from the container: opened by the page alone, for one offer.
    for (const f of V.save.values) {
      const end = await m.saveReceiver(way, { scalar: raw(V.fill.recipientScalar), publicKey: raw(V.fill.publicKey) });
      same([end.publicKey, await end.open(f.sealed, f)], [V.fill.publicKey, f.value], `${name}: offer to save`);
      for (const other of [{ offerId: "x" }, { origin: "https://evil.example" }, { username: `${f.username}x` }]) same(await end.open(f.sealed, { ...f, ...other }), null, `${name}: offer opens with ${Object.keys(other)} changed`);
      const own = await m.saveReceiver(way);
      same(await own.open(sealFill(f.value, own.publicKey, boundData("save", f), { kind: "save" }), f), f.value, `${name}: offer to a key of its own`);
      same(await own.open(f.sealed, f), null, `${name}: offer to another key`);
      for (const p of [...V.refused.publicKeys.map((k) => `v1.${b64(Buffer.concat([Buffer.from(k, "base64url"), raw(f.sealed.slice(3)).slice(65)]))}`), "", "v1.AAAA"]) same(await own.open(p, f), null, `${name}: offer from no key`);
    }
    for (const a of V.asides) {
      same(await m.sealAside(vaultKey, a.password, a, way, raw(a.nonce)), a.cipher, `${name}: set aside as ${a.kind}`);
      same(await m.openAside(vaultKey, a.cipher, a, way), a.password, `${name}: ${a.kind} opened`);
      for (const other of [{ id: a.userId }, { keyGen: 2 }, { kind: a.kind === "new" ? "former" : "new" }, { origin: "https://evil.example" }, { entryId: a.id }]) same(await m.openAside(vaultKey, a.cipher, { ...a, ...other }, way), null, `${name}: ${a.kind} opens with ${Object.keys(other)} changed`);
    }
    for (const f of V.fillValues) same(m.picked(f.fields, f.login), f.value, `${name}: what is sealed for ${f.fields} of ${JSON.stringify(f.login)}`);
    for (const c of V.codes) same(await m.totpCode(c, way, c.at * 1000), c.code, `${name}: ${c.algorithm} at ${c.at}`);
  }
  return out;
}

test("(1) WebCrypto and plain JavaScript: every vector, and nothing opens under other bound data", async () => {
  assert.deepEqual(await deviations(M, WAYS(M)), []);
});

/** The vector all clients share. */
const PRINTED = { key: Uint8Array.from({ length: 32 }, (_, i) => i), value: "7ZwLgIaTYWQkO2cXzZj6whfTnLkSbuIaj9tjSejy0G4" };
test("(1) what a device remembers of the vault key: one value for one key, the same on every device", async () => {
  for (const [name, way] of WAYS(M)) assert.equal(await M.printOf(PRINTED.key, way), PRINTED.value, name);
});
test("(1) both ways agree beyond the vectors: lengths around a block, random keys", async () => {
  for (const n of [0, 1, 15, 16, 17, 255, 256, 1000]) {
    const key = new Uint8Array(crypto.randomBytes(32)), nonce = new Uint8Array(crypto.randomBytes(12)), data = new Uint8Array(crypto.randomBytes(n)), bound = new Uint8Array(crypto.randomBytes(n % 40));
    const sealed = await M.webWay.encrypt(key, nonce, data, bound);
    assert.equal(b64(await M.plainWay.encrypt(key, nonce, data, bound)), b64(sealed), `AES-GCM over ${n} bytes`);
    assert.equal(b64(await M.plainWay.decrypt(key, nonce, sealed, bound)), b64(data));
    for (const algorithm of ["SHA1", "SHA256", "SHA512"]) {
      const secret = new Uint8Array(crypto.randomBytes(n + 1));
      assert.equal(b64(await M.plainWay.hmac(algorithm, secret, data)), b64(await M.webWay.hmac(algorithm, secret, data)), `${algorithm}, a key of ${n + 1} bytes`);
    }
  }
});

test("(1) which websites a standing permission is for: every case of the gateway", () => {
  assert.deepEqual(Object.fromEntries(Object.keys(V.standing_sites).map((s) => [s, M.standingSite(s)])), V.standing_sites);
});
test("(2) refused: salt and rounds outside the sheet, public keys that are none, another spelling of base64url", async () => {
  for (const [name, way] of WAYS(M)) {
    for (const k of V.refused.kdf) await assert.rejects(M.passwordKeys("placeholder", k, way), { code: "KDF" }, `${name}: ${JSON.stringify(k)}`);
    for (const p of V.refused.publicKeys) await assert.rejects(M.sealFill({ code: "123456" }, p, V.fill.values[0], way), { code: "PUBLIC_KEY" }, `${name}: ${p.slice(0, 12)}`);
  }
  for (const [text, why] of [["QUI=", "padding"], ["QUJ", "stray bits"], ["Q", "a letter alone"], ["Q+I", "the other alphabet"], ["Q I", "a space"], ["", "nothing"], [null, "no text"]]) assert.equal(M.fromBase64url(text), null, why);
  assert.equal(M.fromBase64url("QUI", 3), null, "another length");
  for (const n of [1, 2, 3, 32, 65]) { const b = new Uint8Array(crypto.randomBytes(n)); assert.equal(M.toBase64url(b), b64(b)); assert.deepEqual(M.fromBase64url(b64(b)), b); }
  assert.throws(() => M.boundData("entry", { username: "a\nb", sites: [] }), /line break/);
});

test("(3) a pasted secret comes into the stored form; links are read, and counter-based codes refused", () => {
  for (const { pasted, secret } of V.totpSecrets) assert.equal(M.totpSecret(pasted), secret, JSON.stringify(pasted));
  const secret = "GEZDGNBVGY3TQOJQ";
  assert.deepEqual(M.totpFrom(" gezd gnbv-gy3t qojq "), { secret, algorithm: "SHA1", digits: 6, period: 30 });
  assert.deepEqual(M.totpFrom(`otpauth://totp/Example:ada?secret=${secret.toLowerCase()}&issuer=Example&algorithm=SHA-256&digits=8&period=60`), { secret, algorithm: "SHA256", digits: 8, period: 60 });
  for (const t of [`otpauth://hotp/x?secret=${secret}&counter=1`, "otpauth://totp/x", `otpauth://totp/x?secret=${secret}&digits=12`, `otpauth://totp/x?secret=${secret}&period=0`, `otpauth://totp/x?secret=${secret}&algorithm=MD5`, "https://example.com", "not base32!", ""]) assert.equal(M.totpFrom(t), null, t);
  const t = { secret, algorithm: "SHA512", digits: 7, period: 45 };
  assert.deepEqual(M.totpFrom(M.totpLink(t, "shop.example.com: ada & co")), t, "an exported link is read again");
  assert.equal(M.totpLeft({ ...t, period: 30 }, 59_000), 1);
});

/** How often something else got a turn during one derivation in plain JavaScript. */
async function turnsDuring(m) {
  let turns = 0, over = false;
  const other = () => { if (!over) { turns++; setImmediate(other); } };
  setImmediate(other);
  const [d] = V.derivation, k = await m.passwordKeys(d.password, d, m.plainWay);
  over = true;
  assert.equal(k.proof, d.proof);
  return turns;
}
test("(4) without crypto.subtle the plain way is chosen, and the page gets its turns while it derives", async () => {
  assert.equal(M.chosenWay(), M.webWay);
  const whole = Object.getOwnPropertyDescriptor(globalThis, "crypto");
  Object.defineProperty(globalThis, "crypto", { configurable: true, value: { getRandomValues: (a) => crypto.getRandomValues(a) } });
  try {
    assert.equal(M.chosenWay(), M.plainWay);
    assert.ok(await turnsDuring(M) > 20, "the page stood still during the derivation");
    assert.match(M.newId(), new RegExp(M.ID_FORM), "ids need no secure page");
    const r = fillReceiver();
    assert.deepEqual(r.open(await M.sealFill({ username: "ada", password: "placeholder" }, r.publicKey, V.fill.values[0]), V.fill.values[0]), { username: "ada", password: "placeholder" });
  } finally { Object.defineProperty(globalThis, "crypto", whole); }
});

test("(5) ids are UUIDs in lower case; a draw is even, the rest above the last whole multiple is drawn again", () => {
  const ids = Array.from({ length: 200 }, () => M.newId());
  for (const id of ids) assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(new Set(ids).size, ids.length);
  const seen = new Set(Array.from({ length: 2000 }, () => M.randomBelow(7)));
  assert.deepEqual([...seen].sort(), [0, 1, 2, 3, 4, 5, 6]);
  const whole = Object.getOwnPropertyDescriptor(globalThis, "crypto"), draws = [0xffffffff, 8];
  Object.defineProperty(globalThis, "crypto", { configurable: true, value: { getRandomValues: (a) => { a[0] = draws.shift(); return a; } } });
  try { assert.equal(M.randomBelow(7), 1); assert.equal(draws.length, 0, "the draw above the last multiple was used"); } finally { Object.defineProperty(globalThis, "crypto", whole); }
});

test("(6) the main value and the keys of one step are overwritten when the step is through", async () => {
  const kept = [];
  const spy = { ...M.webWay, pbkdf2: async (...a) => { const m = await M.webWay.pbkdf2(...a); kept.push(["typed password", a[0]], ["master", m]); return m; },
    hkdf: async (...a) => { const k = await M.webWay.hkdf(...a); if (a[1] === "cbase/v1/entries") kept.push(["key of the entries", k]); return k; },
    encrypt: async (...a) => { kept.push(["plaintext", a[2]]); return M.webWay.encrypt(...a); } };
  await M.passwordKeys("placeholder", { salt: V.derivation[0].salt, iterations: 600_000 }, spy);
  await M.sealEntry(raw(V.vaultKey), V.entries[0].secret, V.entries[0], spy);
  assert.equal(kept.length, 4);
  for (const [what, bytes] of kept) assert.ok(bytes.every((x) => x === 0), `${what} is still there`);
});

test("sabotages: each wrong client is told from the right one", async () => {
  const cases = [
    ["crypto.ts", [['password.normalize("NFKC")', "password"]], { long: true }, /derivation/],
    ["crypto.ts", [["[...(values.sites ?? [])].sort()", "[...(values.sites ?? [])]"]], {}, /entry/],
    ["contract.ts", [["padTo: 256", "padTo: 128"]], {}, /entry|sealed value/],
    ["crypto.ts", [["INFO.fill, joined(mine, theirs)", "INFO.fill, mine"]], {}, /sealed value/],
    ["crypto.ts", [["INFO.save, joined(theirs, own.publicKey)", "INFO.fill, joined(theirs, own.publicKey)"]], {}, /offer to save/],
    ["contract.ts", [['["aside", "userId", "id", "keyGen", "kind", "origin", "entryId"]', '["aside", "userId", "id", "keyGen", "origin", "entryId"]']], {}, /set aside/],
    ["plain-way.ts", [["0xe1n << 120n", "0xe1n << 119n"]], {}, /plain/],
  ];
  for (const [file, changes, { long = false }, what] of cases) {
    const { M: wrong, drop: gone } = await vaultLib({ replace: { [`lib/vault/${file}`]: changes } });
    try { const found = await deviations(wrong, long ? [["WebCrypto", wrong.webWay]] : WAYS(wrong), { long }); assert.ok(found.some((f) => what.test(f)), `${file}: ${changes[0][0]} went unnoticed`); } finally { gone(); }
  }
  const { M: another, drop: over } = await vaultLib({ replace: { "lib/vault/crypto.ts": [['"cbase/vault/known/v1"', '"cbase/vault/known/v2"']] } });
  try { assert.notEqual(await another.printOf(PRINTED.key), PRINTED.value, "another label went unnoticed"); } finally { over(); }
  const { M: lax, drop: gone } = await vaultLib({ replace: { "lib/vault/crypto.ts": [["(k.iterations as number) >= KDF.minIterations", "true"]] } });
  try { assert.ok(lax.validKdf(V.refused.kdf[0]), "one round is refused by something else"); } finally { gone(); }
  const { M: frozen, drop: thawed } = await vaultLib({ replace: { "lib/vault/plain-way.ts": [["await pause();", ";"]] } });
  try { assert.ok(await turnsDuring(frozen) <= 20, "the page has its turns without the pause"); } finally { thawed(); }
});
