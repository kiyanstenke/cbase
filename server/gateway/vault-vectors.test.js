// The bytes of the sign-in and of the vault (vault-contract.js, vault-vectors.json): web, iOS and the desktop app reproduce the same
// file, so what holds here holds between them.
//   (1) the file is what vault-device.mjs computes today — nothing in the contract moved without the vectors, and the other way round
//   (2) a SECOND implementation (WebCrypto, written here from the contract's text alone) gets the same bytes for the derivation, the
//       wraps, the entries and the sealed values, and opens them; every line of the bound data counts
//   (3) one-time codes against RFC 6238 (appendix B) and with other periods and lengths; what a device refuses or brings into form first
//   (4) the password rule: every reason occurs, code points are counted; the two lists are the files the vectors name, and a suggestion
//       is drawn from a whole one only and practically never refused; items of the common list alone are weak, however often
//   (5) the sheet itself: every route once, codes and needs known, a change with the session alone says why
//   (6) README.md, "Password vault", names every route, code, limit, outcome and answered key of the sheet
//   (7) the file tells wrong clients from right ones: ten of them, each wrong in one thing
//   (8) every value inside the published limits fits into a ciphertext, a write, an import and a rotation
//
// Sabotages, each seen red — in (1), and in (2) as well once the file is written anew from the sabotaged code: INFO.vaultWrap
// "cbase/v1/vault-wrap" → "cbase/v2/vault-wrap"; FORMAT.padTo 256 → 128; `rev` and `keyGen` swapped in BOUND.entry; `.normalize("NFKC")` out of
// masterKey; the sort of the sites out of boundData; the recipient's key out of the salt of fillKey. Then `needs: "session"` for putEntry ⇒ (5); a code out of the README ⇒ (6);
// INFO.save or INFO.import of another kind, `kind` out of BOUND.aside ⇒ (2) after the file is written anew;
// TOTP_SECRET_FORM with lower case, no least number of rounds ⇒ (3); `cipher` 32 Ki, the body of an entry 64 KiB, of an import 4 MiB ⇒ (8). The rule, against the cases of the file ⇒ (1): a step or its order
// (repetition first, repetition until nothing changes, the tie, one unit per item, years), itemWeight, itemLength, minCollapsed, the whole-password comparison, an item missing from the file.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import * as C from "./vault-contract.js";
import { base32Bytes, fromBase64url, totpCode, validKdf, validPublicKey, validTotp } from "./vault-crypto.js";
import { collapsed, fillReceiver, fillValue, listOf, openAside, passwordFault, sealAside, sealEntry, signInName, suggestion, vectors } from "./vault-device.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const V = JSON.parse(fs.readFileSync(path.join(HERE, "vault-vectors.json"), "utf8"));
const { subtle } = globalThis.crypto;
const utf8 = (t) => new TextEncoder().encode(t);
const raw = (t) => new Uint8Array(Buffer.from(t, "base64url"));
const b64 = (b) => Buffer.from(b).toString("base64url");
const body = (cipher) => { assert.equal(cipher.slice(0, 3), "v1."); return raw(cipher.slice(3)); };

// The second implementation. The strings stand here once more on purpose: they are the contract, not a copy of the code.
const hkdf = async (key, info, salt = new Uint8Array(0)) => new Uint8Array(await subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info: utf8(info) }, await subtle.importKey("raw", key, "HKDF", false, ["deriveBits"]), 256));
const gcm = (key, use) => subtle.importKey("raw", key, "AES-GCM", false, [use]);
const encrypt = async (key, nonce, plain, bound) => new Uint8Array([...nonce, ...new Uint8Array(await subtle.encrypt({ name: "AES-GCM", iv: nonce, additionalData: utf8(bound) }, await gcm(key, "encrypt"), plain))]);
const decrypt = async (key, combined, bound) => new Uint8Array(await subtle.decrypt({ name: "AES-GCM", iv: combined.slice(0, 12), additionalData: utf8(bound) }, await gcm(key, "decrypt"), combined.slice(12)));
const padded = (value) => { const t = JSON.stringify(value); const n = utf8(t).length; return utf8(t + " ".repeat((256 - (n % 256)) % 256)); };

test("(1) the file is what the device computes from the contract today", async () => {
  assert.deepEqual(V, JSON.parse(JSON.stringify(await vectors())), "write it anew with `node server/gateway/vault-device.mjs > server/gateway/vault-vectors.json` — only if the change is meant: stored vaults do not follow");
});

test("(2) derivation: PBKDF2 over the NFKC form, then one HKDF per purpose — the proof is not the key", async () => {
  for (const d of V.derivation) {
    const key = await subtle.importKey("raw", utf8(d.password.normalize("NFKC")), "PBKDF2", false, ["deriveBits"]);
    const master = new Uint8Array(await subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: raw(d.salt), iterations: d.iterations }, key, 256));
    assert.equal(b64(master), d.master, d.password);
    assert.equal(b64(await hkdf(master, "cbase/v1/sign-in")), d.proof);
    assert.equal(b64(await hkdf(master, "cbase/v1/vault-wrap")), d.kek);
    assert.ok(validKdf(d));
  }
  const [, composed, decomposed, compatibility] = V.derivation;
  assert.notEqual(composed.password, decomposed.password);
  assert.equal(composed.proof, decomposed.proof, "the same letters typed on another keyboard");
  assert.notEqual(compatibility.password.normalize("NFKC"), compatibility.password.normalize("NFC"), "a case that tells NFKC from NFC");
  assert.ok(V.derivation.filter((d) => utf8(d.password.normalize("NFKC")).length > 64).length >= 2, "passwords longer than a block of the hash");
  assert.equal(new Set(V.derivation.flatMap((d) => [d.master, d.proof, d.kek])).size, 3 * (V.derivation.length - 1), "a value stands for two purposes");
});

test("(2) wraps, entries and sealed values: the same bytes from a second implementation, and nothing opens under other bound data", async () => {
  assert.equal(b64(await hkdf(raw(V.vaultKey), "cbase/v1/entries")), V.entryKey);
  assert.equal(b64(await hkdf(raw(V.vaultKey), "cbase/v1/vault-auth")), V.vaultAuth);
  for (const w of V.wraps) {
    const key = w.kind === "password" ? raw(V.derivation[0].kek) : await hkdf(raw(w.input), `cbase/v1/${w.kind}-wrap`);
    assert.equal(b64(key), w.wayKey);
    assert.equal(w.bound, `cbase/vault/v1\nwrap-${w.kind}\n${w.userId}\n${w.wrapId}\n${w.keyGen}`);
    assert.equal(`v1.${b64(await encrypt(key, raw(w.nonce), raw(V.vaultKey), w.bound))}`, w.cipher);
  }
  const refused = (key, cipher, bound) => assert.rejects(decrypt(key, cipher, bound), "opened under other bound data");
  for (const e of V.entries) {
    assert.equal(e.bound, `cbase/vault/v1\nentry\n${e.userId}\n${e.entryId}\n${e.keyGen}\n${e.rev}\n${[...e.sites].sort().join(" ")}\n${e.username}`);
    assert.equal(b64(padded(e.secret)), e.plaintext);
    assert.equal(raw(e.plaintext).length % 256, 0);
    assert.equal(`v1.${b64(await encrypt(raw(V.entryKey), raw(e.nonce), padded(e.secret), e.bound))}`, e.cipher);
    assert.deepEqual(JSON.parse(new TextDecoder().decode(await decrypt(raw(V.entryKey), body(e.cipher), e.bound))), e.secret);
    const lines = e.bound.split("\n");
    for (let i = 0; i < lines.length; i++) await refused(raw(V.entryKey), body(e.cipher), lines.with(i, `${lines[i]}x`).join("\n"));
  }
  assert.equal(new Set(V.entries.map((e) => e.sites.length > 1 && [...e.sites].sort().join() !== e.sites.join())).size, 2, "a case whose websites are not in order");
  // The sealed value: opened with the recipient's scalar, sealed again with the sender's.
  const point = raw(V.fill.publicKey);
  const jwk = (d, p) => ({ kty: "EC", crv: "P-256", d, x: b64(p.slice(1, 33)), y: b64(p.slice(33)) });
  const shared = async (scalar, own, other) => new Uint8Array(await subtle.deriveBits({ name: "ECDH", public: await subtle.importKey("raw", other, { name: "ECDH", namedCurve: "P-256" }, false, []) },
    await subtle.importKey("jwk", jwk(scalar, own), { name: "ECDH", namedCurve: "P-256" }, false, ["deriveBits"]), 256));
  const BOUND = { fill: (f) => `${f.grantId}\n${f.nonce}\n${f.origin}\n${f.entryId}`, save: (f) => `${f.offerId}\n${f.origin}\n${f.username}`, import: (f) => `${f.importId}\n${f.n}\n${f.site}` };
  for (const [kind, f] of Object.keys(BOUND).flatMap((k) => V[k].values.map((v) => [k, v]))) {
    assert.equal(f.bound, `cbase/vault/v1\n${kind}\n${BOUND[kind](f)}`);
    const all = body(f.sealed), ephemeral = all.slice(0, 65);
    const key = await hkdf(await shared(V.fill.recipientScalar, point, ephemeral), `cbase/v1/${kind}`, new Uint8Array([...ephemeral, ...point]));
    assert.deepEqual(key, await hkdf(await shared(V.fill.ephemeralScalar, ephemeral, point), `cbase/v1/${kind}`, new Uint8Array([...ephemeral, ...point])));
    assert.deepEqual(JSON.parse(new TextDecoder().decode(await decrypt(key, all.slice(65), f.bound))), f.value);
    assert.equal(`v1.${b64(new Uint8Array([...ephemeral, ...await encrypt(key, raw(f.gcmNonce), padded(f.value), f.bound)]))}`, f.sealed);
    const lines = f.bound.split("\n");
    for (let i = 0; i < lines.length; i++) await refused(key, all.slice(65), lines.with(i, `${lines[i]}x`).join("\n"));
    assert.equal(fillReceiver(null, kind).open(f.sealed, f), null, "opened with another key");
    // One key pair, three uses: what was sealed for one of them opens as no other, whatever the bound data say.
    for (const other of Object.keys(BOUND)) assert.deepEqual(fillReceiver(raw(V.fill.recipientScalar), other).open(f.sealed, { ...f, bound: undefined }), other === kind ? f.value : null, `${kind} as ${other}`);
  }
  for (const a of V.asides) {
    assert.equal(a.bound, `cbase/vault/v1\naside\n${a.userId}\n${a.id}\n${a.keyGen}\n${a.kind}\n${a.origin}\n${a.entryId ?? "-"}`);
    assert.equal(`v1.${b64(await encrypt(raw(V.entryKey), raw(a.nonce), padded({ password: a.password }), a.bound))}`, a.cipher);
    assert.equal(openAside(raw(V.vaultKey), a.cipher, a), a.password);
    const lines = a.bound.split("\n");
    for (let i = 0; i < lines.length; i++) await refused(raw(V.entryKey), body(a.cipher), lines.with(i, `${lines[i]}x`).join("\n"));
  }
  assert.deepEqual(V.asides.map((a) => [a.kind, a.entryId === null]), [["new", true], ["former", false]]);
});

test("(3) one-time codes: RFC 6238 and what people paste; public keys and base64url in one spelling", () => {
  // Appendix B, by hand: the file alone would only say that nothing changed.
  const known = { "SHA1 59": "94287082", "SHA1 1111111109": "07081804", "SHA1 20000000000": "65353130", "SHA256 59": "46119246", "SHA256 1111111109": "68084774", "SHA256 20000000000": "77737706", "SHA512 59": "90693936", "SHA512 1111111109": "25091201", "SHA512 20000000000": "47863826" };
  for (const c of V.codes) {
    assert.equal(totpCode(c, c.at * 1000), c.code);
    assert.equal(c.code.length, c.digits);
    if (c.digits === 8 && c.period === 30) assert.equal(c.code, known[`${c.algorithm} ${c.at}`]);
    // Another period is another counter: 60 seconds are what 30 are at half the time.
    if (c.period === 60) assert.equal(c.code, totpCode({ ...c, period: 30 }, c.at * 500));
  }
  assert.equal(V.codes.filter((c) => c.digits === 8 && c.period === 30).length, Object.keys(known).length);
  assert.ok(V.codes.some((c) => c.period !== 30) && V.codes.some((c) => c.digits === 7 && c.code === known["SHA1 1111111109"].slice(1)));
  const t = V.codes.find((c) => c.digits === 6 && c.period === 30);
  // Who pastes a secret pastes anything; what is stored has one form, and the server takes no other.
  for (const { pasted, secret } of V.totpSecrets) {
    assert.equal(secret === null ? base32Bytes(pasted) : base32Bytes(secret)?.length > 0, secret === null ? null : true, pasted);
    if (secret !== pasted) assert.equal(validTotp({ ...t, secret: pasted }), false, pasted);
  }
  assert.ok(V.totpSecrets.some((s) => s.secret && s.secret !== s.pasted) && V.totpSecrets.some((s) => s.secret === null));
  // What is sealed: nothing empty, no code with white space, nothing the form did not ask for. And where a standing permission counts.
  for (const { fields, login, value } of V.fillValues) {
    assert.ok(Object.entries(value).every(([k, v]) => fields.includes(k) && v && v === (k === "code" ? login.code.replace(/\s/g, "") : login[k])), JSON.stringify(value));
    assert.deepEqual(fields.filter((f) => !Object.hasOwn(value, f)), fields.filter((f) => f !== "code" && !login[f]), JSON.stringify(login));
  }
  for (const [site, may] of Object.entries(V.standing_sites)) {
    const { protocol, hostname, origin } = new URL(site);
    assert.equal(origin, site);
    assert.equal(may, protocol === "https:" || hostname === "localhost" || hostname === "[::1]" || /^127\.[\d.]+$/.test(hostname) || /[^.]\.(localhost|cbase)$/.test(hostname), site);
  }
  for (const { typed, name } of V.signInNames) assert.match(name, /^[a-z0-9._-]+$/, typed);
  for (const k of V.refused.kdf) assert.equal(validKdf(k), false, JSON.stringify(k));
  assert.ok(V.refused.kdf.some((k) => k.iterations === C.KDF.minIterations - 1) && V.refused.kdf.some((k) => k.iterations === C.KDF.maxIterations + 1));
  for (const k of V.refused.publicKeys) assert.equal(validPublicKey(k), false, k);
  assert.equal(base32Bytes("0189"), null);
  assert.equal(validTotp(t), true);
  for (const wrong of [{ digits: 5 }, { digits: 9 }, { period: 0 }, { algorithm: "MD5" }, { secret: "" }, { secret: "not base32!" }]) assert.equal(validTotp({ ...t, ...wrong }), false, JSON.stringify(wrong));
  assert.equal(validPublicKey(V.fill.publicKey), true);
  const off = raw(V.fill.publicKey); off[64] ^= 1;
  for (const wrong of [b64(off), V.fill.publicKey.slice(0, -4), "", null, b64(new Uint8Array(65))]) assert.equal(validPublicKey(wrong), false, String(wrong));
  for (const wrong of ["AB", "AA==", "A A", "", "+/"]) assert.equal(fromBase64url(wrong), null, wrong);
  for (const wrong of [{ iterations: 1 }, { iterations: C.KDF.minIterations - 1 }, { iterations: C.KDF.maxIterations + 1 }, { iterations: 600000.5 }, { salt: "AAAA" }]) assert.equal(validKdf({ ...V.derivation[0], ...wrong }), false, JSON.stringify(wrong));
});

test("(4) the password rule: every reason occurs, five words pass, the names are the ones handed in", () => {
  const { cases, names } = V.passwordRule;
  assert.deepEqual([...new Set(cases.map((c) => c.fault).filter(Boolean))].sort(), [...C.PASSWORD_RULE.reasons].sort());
  assert.ok(cases.some((c) => c.fault === null && c.password.split(" ").length === C.PASSWORD_RULE.words));
  assert.equal(passwordFault("Maintainer likes tulips", { names: [] }), null, "a name nobody handed in");
  // Neither UTF-16 units nor what a reader takes for one letter.
  const units = cases.filter((c) => c.password.length >= C.PASSWORD_RULE.minLength && [...c.password].length < C.PASSWORD_RULE.minLength);
  const letters = cases.filter((c) => [...c.password].length >= C.PASSWORD_RULE.minLength && [...new Intl.Segmenter("en").segment(c.password)].length < C.PASSWORD_RULE.minLength);
  assert.ok(units.length && units.every((c) => c.fault === "short") && letters.length && letters.every((c) => c.fault === null));
  for (const [name, { file, sha256, count }] of Object.entries(V.passwordRule.lists)) {
    const bytes = fs.readFileSync(path.join(HERE, file)), list = listOf(name);
    assert.deepEqual([file, sha256, count], [C.PASSWORD_RULE.lists[name], crypto.createHash("sha256").update(bytes).digest("hex"), list.length]);
    assert.deepEqual([list, bytes.toString("utf8")], [[...new Set(list)].sort(), `${list.join("\n")}\n`], `${file}: sorted, none twice, a line feed after every line`);
    const form = name === "words" ? /^[a-z]{3,9}$/ : /^[\p{L}\p{N}]+$/u;
    assert.deepEqual(list.filter((w) => !form.test(w) || w !== w.normalize("NFKC").toLowerCase()), [], file);
  }
  // A suggestion is refused only where a word comes twice or is one of the names: the four spaces and what the least word leaves are enough.
  const words = listOf("words"), { words: count, wordCount, minCollapsed } = C.PASSWORD_RULE;
  assert.equal(words.length, wordCount);
  assert.ok(count - 1 + count * Math.min(...words.map((w) => [...collapsed(w)].length)) >= minCollapsed);
  assert.throws(() => suggestion({ list: words.slice(1) }), /fewer than/);
  assert.equal(passwordFault(suggestion({ names }), { names }), null);
  // And where an item of the common list, however often, is all there is, it is weak — with a second one and two digits as well.
  const common = listOf("common");
  for (const [i, item] of common.entries()) {
    for (const by of ["", "-"]) for (const p of [Array(8).fill(item).join(by), `${item}-${common[(i * 7) % common.length]}-12`]) assert.ok([...collapsed(p)].length < minCollapsed, `${p}: ${collapsed(p)}`);
  }
  assert.deepEqual(V.passwordRule.hosts.find((h) => h.host.startsWith("my-server")).parts, ["my", "server", "example", "com"]);
  assert.ok(names.some((n) => n.length < C.PASSWORD_RULE.nameLength && cases.some((c) => !c.fault && c.password.includes(n))), "a short part of the host name does not count");
});

/** What is wrong with a route list. */
function routeFaults(routes) {
  const out = [];
  const needs = ["session", "proof", "vault", "vault+proof", "vault|proof", "vault|no-entry"];
  for (const key of ["id", (r) => `${r.method} ${r.path}`]) {
    const all = routes.map((r) => (typeof key === "string" ? r[key] : key(r)));
    if (new Set(all).size !== all.length) out.push("twice in the list");
  }
  for (const r of routes) {
    if (!needs.includes(r.needs)) out.push(`${r.id}: needs ${r.needs}`);
    if (r.changes && r.needs === "session" && !r.why) out.push(`${r.id}: a change with the session alone`);
    if (r.needs.includes("proof") && ![...r.body, ...r.optional].includes("proof")) out.push(`${r.id}: no proof in the body`);
  }
  return out;
}
test("(5) the sheet: every route once, a change with the session alone says why", () => {
  assert.deepEqual(routeFaults(C.ROUTES), []);
  assert.match(routeFaults(C.ROUTES.map((r) => (r.id === "putEntry" ? { ...r, needs: "session" } : r))).join(), /putEntry: a change with the session alone/);
  assert.match(routeFaults([...C.ROUTES, C.ROUTES[0]]).join(), /twice/);
  assert.ok(Object.values(C.CODES).every((s) => s >= 400 && s < 600));
  assert.deepEqual([...Object.keys(C.REFUSAL_MORE).filter((k) => !C.CODES[k]), ...C.NO_FORM_STATUSES.filter((s) => !C.OUTCOMES.includes(s))], []);
  assert.ok(Object.values(C.BACKEND_ROUTES).every((r) => r.path === C.LOGIN_GATE || r.path.startsWith(`${C.LOGIN_GATE}/`)));
});

test("(6) the README explains every route, code, limit, outcome and header of the sheet", () => {
  const readme = fs.readFileSync(path.join(HERE, "README.md"), "utf8");
  const from = readme.indexOf("\n## Password vault");
  assert.ok(from > 0, "README.md lost its section \"Password vault\"");
  const text = readme.slice(from);
  const missing = [
    ...C.ROUTES.map((r) => `\`${r.method} ${r.path}\``), ...Object.values(C.SIGN_IN_ROUTES).map((r) => `\`${r.method} ${r.path}\``), ...Object.values(C.BACKEND_ROUTES).map((r) => `\`${r.method} ${r.path}\``),
    ...Object.keys(C.CODES).map((k) => `\`${k}\``), ...Object.keys(C.LIMITS).map((k) => `\`${k}\``), ...[...C.OUTCOMES, ...C.GATEWAY_OUTCOMES, ...C.PURPOSES, ...C.KEY_STATES, ...C.PASSWORD_WRAP_STATES, ...C.PASSWORD_RULE.reasons].map((k) => `\`${k}\``),
     ...Object.values(C.BACKEND_ROUTES).flatMap((r) => [...(r.body ?? []), ...r.answer]).map((k) => `\`${k}\``),
    ...Object.values(C.EVENTS).map((k) => `type: "${k}"`), "`X-Cbase-Vault`",
  ].filter((what) => !text.includes(what));
  // The keys of bodies and answers: named somewhere in code, alone or in a `{ list }`.
  const inCode = new Set([...text.matchAll(/`([^`]+)`/g)].flatMap((m) => m[1].match(/[A-Za-z]+/g) ?? []));
  const keys = [...[...C.ROUTES, ...Object.values(C.SIGN_IN_ROUTES)].flatMap((r) => [...r.body, ...(r.optional ?? []), ...r.answer, ...(r.more ?? [])]), ...Object.values(C.VIEWS).flat(2)];
  assert.deepEqual([...new Set([...missing, ...keys.filter((k) => !inCode.has(k))])], []);
});

test("(7) the file tells wrong clients from right ones", async () => {
  // Each of these reproduced the file once. `right` is the same check done rightly, so that a mutant is not red for another reason.
  const pbkdf2 = async (password, d) => b64(new Uint8Array(await subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: raw(d.salt), iterations: d.iterations }, await subtle.importKey("raw", password, "PBKDF2", false, ["deriveBits"]), 256)));
  const all = async (list, check) => { for (const x of list) if (!(await check(x))) return false; return true; };
  const opens = (name) => async (e) => decrypt(raw(V.entryKey), body(e.cipher), e.bound.replace(/[^\n]*$/, () => name(e.username))).then(() => true, () => false);
  const long = (cut) => async (d) => { const p = utf8(d.password.normalize("NFKC")); return (await pbkdf2(cut ? p.slice(0, 64) : p, d)) === d.master; };
  const code = (period) => (c) => totpCode({ ...c, period: period ?? c.period }, c.at * 1000) === c.code;
  const length = (count) => (c) => (count(c.password.normalize("NFKC")) < C.PASSWORD_RULE.minLength) === (c.fault === "short");
  const refuses = (check) => (k) => !check(k);
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  for (const [what, list, right, wrong] of [
    ["the user name normalised before it is bound", V.entries, opens((n) => n), opens((n) => n.normalize("NFC"))],
    ["a password cut at the block of the hash", V.derivation, long(false), long(true)],
    ["a client that takes any salt and any number of rounds", V.refused.kdf, refuses(validKdf), refuses(() => true)],
    ["the period of a code left at 30", V.codes, code(), code(30)],
    ["letters counted as a reader does", V.passwordRule.cases, length((p) => [...p].length), length((p) => [...new Intl.Segmenter("en").segment(p)].length)],
    ["letters counted in UTF-16 units", V.passwordRule.cases, length((p) => [...p].length), length((p) => p.length)],
    ["an empty user name sent along", V.fillValues, (c) => same(fillValue(c.fields, c.login), c.value), (c) => same(Object.fromEntries(c.fields.map((f) => [f, f === "code" ? c.login[f].replace(/\s/g, "") : c.login[f]])), c.value)],
    ["a code with its spaces", V.fillValues, (c) => same(fillValue(c.fields, c.login), c.value), (c) => same(Object.fromEntries(c.fields.filter((f) => c.login[f]).map((f) => [f, c.login[f].trim()])), c.value)],
    ["a host that only begins like this machine", Object.entries(V.standing_sites), ([s, may]) => new RegExp(C.STANDING_SITE).test(s) === may, ([s, may]) => /^(https:|http:\/\/(localhost|127\.|\[::1\]|.+\.(localhost|cbase)))/.test(s) === may],
    ["the name kept as it was typed", V.signInNames, (s) => signInName(s.typed) === s.name, (s) => s.typed === s.name],
  ]) assert.deepEqual([await all(list, right), await all(list, wrong)], [true, false], what);
});

test("(8) what the limits of the values allow, the limits of the ciphertexts and bodies hold", () => {
  const L = C.LIMITS, bound = { userId: "u", entryId: "e", keyGen: 1, rev: 1, sites: [], username: "" }, wide = "\u5bc6"; // three bytes in one UTF-16 unit is the most there is
  const cipher = sealEntry(Buffer.alloc(32), { password: wide.repeat(L.password), note: wide.repeat(L.note), totp: { secret: "A".repeat(L.totpSecret), algorithm: "SHA512", digits: 8, period: 300 } }, bound).length;
  assert.ok(cipher <= L.cipher, `${cipher} characters, the limit is ${L.cipher}`);
  const rest = 3 * (L.username + L.password) + L.totpSecret + L.sites * (L.site + 3) + L.scopes * (3 * L.id + 40) + 1024;
  const limit = (id) => C.ROUTES.find((r) => r.id === id).bodyLimit || 64 * 1024;
  assert.ok(L.cipher + rest <= limit("putEntry"));
  assert.ok(L.importBatch * (cipher + rest) <= limit("importEntries"));
  const aside = sealAside(Buffer.alloc(32), wide.repeat(L.password), { userId: "u", id: "a", keyGen: 1, kind: "new", origin: "https://a.example", entryId: null }).length;
  assert.ok(aside <= L.sealed, `${aside} characters, the limit is ${L.sealed}`);
  assert.ok(L.totalCipher + L.entries * 100 + L.aside * (L.sealed + 100) <= limit("rotate"));
  assert.ok(L.sealed + 3 * L.username + L.site + 1024 <= limit("putAside"));
});
