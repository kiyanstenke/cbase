// The cryptography, the password rule and the forms of the vault window (client/vault/*) against the contract of the gateway. The app is
// packed without server/, so it carries copies: here they are held against the source.
//
// The promises and what breaks them (each seen red):
//  (1) client/vault/sheet.js is the contract by name and value. Sabotage: KDF.minIterations 600_000 → 100_000 ⇒ red.
//  (2) every vector of server/gateway/vault-vectors.json comes out of the app's OWN functions, in both directions; nothing opens under other
//      bound data. Sabotages: the sort of the websites out of boundData; the recipient's key out of the salt in sealFill;
//      `.normalize("NFKC")` out of masterKey; the filter, or `replace`, out of fillValue ⇒ red.
//      One kind of a sealed value for another, `kind` out of BOUND.aside, the check of the point out of saveReceiver (it throws then) ⇒ red.
//  (2) also: the fingerprint of the vault key is the same on every device. Its input is fixed here, the values were computed a second time with
//      another HKDF. Sabotage: another info string in knownKey ⇒ red.
//  (3) what the vectors list as refused is refused. Sabotage: `raw[0] !== 4` out of validPublicKey AND the curve check ⇒ red;
//      the upper bound out of kdfAllowed ⇒ red.
//  (4) the password rule with every case; a list with other bytes is not used. Sabotage: `run >= item.length` → `>` ⇒ red.
//  (5) what a person types: websites, one-time codes, and the file of the export. Sabotage: the quotes out of `cell` ⇒ red.
//      Where a standing permission is used. Sabotage: `/^https:/` for `standingForm` ⇒ red.
//  (6) this Mac's memory: what counts as a setback, and a file nobody else may read. Sabotages: `answer.keyGen < known.keyGen` out of
//      setback; mode 0o600 → 0o644; an unreadable file taken for an empty one ⇒ red.
//  (7) every outcome, refusal, kind of the log and reason of the password rule has its text in the window, and the window names none that the
//      server or the app itself no longer has. The outcomes that end in the browser, and why nothing was filled in, say what the web says, in both languages.
//      Sabotages: `too_long` out of sheet.js, out of V.outcomeText, out of V.notFilled; `ambiguous` out of V.notFilled; DOWNGRADE out of errorText; a made-up code in it; one
//      German word changed ⇒ red. The counter-test does the same to the text it reads. The person who began the sign-in at a field themselves has sentences of their own, held
//      to the web's in the same way. Sabotages: `captcha` out of that table of V.outcome, `no_form` out of that one of V.notFilled, `r.human` out of errorText ⇒ red.
//
// Run:  node --test client/test/vault-crypto.test.mjs
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import * as WIRE from "../../server/backend/electron/server/vault/wire.js";
import { API_LEVEL as SERVED } from "../../server/backend/electron/server/api-level.js";
import { ACCOUNT_DELETE_CODES } from "../../server/gateway/administration-contract.js";
import * as C from "../../server/gateway/vault-contract.js";
import { FRONT_CODES } from "../../web/test/lib/gateway-codes.mjs";
import * as own from "../vault/crypto.js";
import { csvOf, fillValue, isOrigin, isReadableOnTheWay, isSiteReadable, mayStand, parseTotp, siteOf } from "../vault/entry.js";
import { deviceMemory, setback, signInName, writePrivate } from "../vault/memory.js";
import { collapsed, hostParts, passwordFault, suggestion } from "../vault/password.js";
import * as sheet from "../vault/sheet.js";
import { DE } from "../vault/i18n-de.js";
import { API_LEVEL } from "../vault/vault.js";

const GATEWAY = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "server", "gateway");
const V = JSON.parse(fs.readFileSync(path.join(GATEWAY, "vault-vectors.json"), "utf8"));
const PROJECT = ["app", "cbase"].join("."); // the address of a project inside the container
const raw = (t) => Buffer.from(t, "base64url");

test("(1) the copied sheet: every name of it stands in the contract with the same value", () => {
  const { LIST_SHA, LIMITS, ...same } = sheet;
  for (const [name, value] of Object.entries(same)) {
    assert.ok(name in C, `${name} is no name of the contract`);
    assert.deepEqual(typeof value === "string" ? value.toLowerCase() : value, typeof C[name] === "string" && name === "VAULT_HEADER" ? C[name].toLowerCase() : typeof value === "string" ? C[name].toLowerCase() : C[name], name);
    if (typeof value === "string" && name !== "VAULT_HEADER") assert.equal(value, C[name], name);
  }
  assert.ok(Object.keys(same).length >= 10, "the anchor reads the wrong file");
  for (const [name, value] of Object.entries(LIMITS)) assert.equal(value, C.LIMITS[name], `LIMITS.${name}`);
  assert.deepEqual(LIST_SHA, Object.fromEntries(Object.entries(V.passwordRule.lists).map(([k, l]) => [k, l.sha256])));
});

test("(2) derivation: the proof and the key of every password", async () => {
  for (const d of V.derivation) {
    assert.equal(own.b64(await own.masterKey(d.password, d.salt, d.iterations)), d.master, d.password);
    const keys = await own.passwordKeys(d.password, d);
    assert.deepEqual([keys.salt, keys.iterations, keys.proof, own.b64(keys.kek)], [d.salt, d.iterations, d.proof, d.kek], d.password);
  }
  const fresh = await own.passwordKeys("placeholder password");
  assert.ok(own.kdfAllowed(fresh) && fresh.iterations === C.KDF.iterations && fresh.salt !== (await own.passwordKeys("placeholder password")).salt);
});

test("(2) the fingerprint of the vault key: HKDF-SHA-256, no salt, its own info string", () => {
  assert.equal(own.knownKey(Buffer.from([...Array(32).keys()])), "7ZwLgIaTYWQkO2cXzZj6whfTnLkSbuIaj9tjSejy0G4"); // 000102 … 1f
  assert.equal(own.knownKey(raw(V.vaultKey)), "jX8n6TYGgN8-aHLl_xPZdihmwlQAtNUcCCpRVWQS1DM");
  assert.notEqual(own.knownKey(raw(V.vaultKey)), V.vaultAuth, "the server knows that one");
});

test("(2) wraps and entries: the same bytes, opened again, and never under other bound data", () => {
  const vaultKey = raw(V.vaultKey);
  assert.equal(own.vaultAuthOf(vaultKey), V.vaultAuth);
  for (const w of V.wraps) {
    const key = w.kind === "password" ? raw(V.derivation[0].kek) : w.kind === "device" ? own.deviceWayKey(raw(w.input)) : own.hkdf(raw(w.input), sheet.INFO.passkeyWrap);
    assert.equal(own.b64(key), w.wayKey, w.kind);
    assert.equal(own.boundData("wrap", w).toString("utf8"), w.bound);
    assert.equal(own.sealWrap(key, vaultKey, w, raw(w.nonce)), w.cipher);
    assert.deepEqual(own.openWrap(key, w.cipher, w), vaultKey);
    for (const other of [{ kind: w.kind === "device" ? "password" : "device" }, { userId: "x" }, { wrapId: "x" }, { keyGen: w.keyGen + 1 }]) assert.equal(own.openWrap(key, w.cipher, { ...w, ...other }), null, JSON.stringify(other));
  }
  for (const e of V.entries) {
    assert.equal(own.boundData("entry", e).toString("utf8"), e.bound);
    assert.equal(own.b64(own.padded(e.secret)), e.plaintext);
    assert.equal(own.sealEntry(vaultKey, e.secret, e, raw(e.nonce)), e.cipher);
    assert.deepEqual(own.openEntry(vaultKey, e.cipher, e), e.secret);
    for (const other of [{ userId: "x" }, { entryId: "x" }, { keyGen: e.keyGen + 1 }, { rev: e.rev + 1 }, { sites: [...e.sites, "https://evil.example.net"] }, { username: `${e.username}x` }]) {
      assert.equal(own.openEntry(vaultKey, e.cipher, { ...e, ...other }), null, JSON.stringify(other));
    }
    assert.equal(own.openEntry(crypto.randomBytes(32), e.cipher, e), null);
  }
  for (const wrong of ["", null, "v2.AAAA", "v1.", "v1.AAAA", `${V.entries[0].cipher}=`]) assert.equal(own.openEntry(vaultKey, wrong, V.entries[0]), null, String(wrong));
  assert.throws(() => own.boundData("entry", { ...V.entries[0], username: "a\nb" }), /line break/);
});

test("(2) a value for one sign-in: the same bytes; a second one never has the same key", () => {
  for (const f of V.fill.values) {
    assert.equal(own.boundData("fill", f).toString("utf8"), f.bound);
    assert.equal(own.sealFill(f.value, V.fill.publicKey, f, { ephemeralKey: raw(V.fill.ephemeralScalar), nonce: raw(f.gcmNonce) }), f.sealed);
  }
  for (const f of V.import.values) {
    assert.equal(own.boundData("import", f).toString("utf8"), f.bound);
    assert.equal(own.sealFill(f.value, V.fill.publicKey, f, { ephemeralKey: raw(V.fill.ephemeralScalar), nonce: raw(f.gcmNonce), kind: "import" }), f.sealed);
  }
  const f = V.fill.values[0], heads = new Set(Array.from({ length: 3 }, () => own.sealFill(f.value, V.fill.publicKey, f).slice(0, 80)));
  assert.equal(heads.size, 3);
});

test("(2) a password set aside, and one that was typed in the streamed browser: opened here, and never under other bound data", () => {
  const vaultKey = raw(V.vaultKey), end = own.saveReceiver(raw(V.fill.recipientScalar));
  for (const a of V.asides) {
    assert.equal(own.sealAside(vaultKey, a.password, a, raw(a.nonce)), a.cipher);
    assert.equal(own.openAside(vaultKey, a.cipher, a), a.password);
    for (const other of [{ userId: "x" }, { id: "x" }, { keyGen: 2 }, { kind: a.kind === "new" ? "former" : "new" }, { origin: "https://evil.example.net" }, { entryId: "x" }]) assert.equal(own.openAside(vaultKey, a.cipher, { ...a, ...other }), null, JSON.stringify(other));
  }
  assert.equal(own.openAside(vaultKey, V.entries[0].cipher, V.asides[0]), null, "an entry passed for a password set aside");
  assert.equal(end.publicKey, V.fill.publicKey);
  for (const f of V.save.values) {
    assert.equal(end.open(f.sealed, f), f.value.password);
    for (const other of [{ offerId: "x" }, { origin: "https://evil.example.net" }, { username: `${f.username}x` }]) assert.equal(end.open(f.sealed, { ...f, ...other }), null, JSON.stringify(other));
    assert.equal(own.saveReceiver().open(f.sealed, f), null, "opened with another key");
  }
  for (const wrong of [V.fill.values[0].sealed, "", null, "v1.AAAA", ...V.refused.publicKeys.map((k) => `v1.${own.b64(Buffer.concat([raw(k), raw(V.save.values[0].sealed.slice(3)).subarray(65)]))}`)]) assert.equal(end.open(wrong, V.save.values[0]), null, String(wrong).slice(0, 20));
});

test("(2) the way of this Mac: the other half of the agreement ends with the call, both sides come to the same secret", () => {
  const enclave = crypto.createECDH("prime256v1");
  const mine = own.agreeOnce(own.b64(enclave.generateKeys()));
  assert.deepEqual(Object.keys(mine).sort(), ["publicKey", "secret"]);
  assert.deepEqual(enclave.computeSecret(raw(mine.publicKey)), mine.secret);
  assert.throws(() => own.agreeOnce(V.refused.publicKeys[0]), /not a public key/);
});

test("(2) one-time codes, names and pasted secrets", () => {
  for (const c of V.codes) assert.equal(own.totpCode(c, c.at * 1000), c.code, JSON.stringify(c));
  for (const { pasted, secret } of V.totpSecrets) assert.equal(own.totpSecret(pasted), secret, pasted);
  for (const { typed, name } of V.signInNames) assert.equal(signInName(typed), name, typed);
});

test("(2) what is sealed for a form: nothing empty, no code with white space, nothing the form did not ask for", () => {
  assert.ok(V.fillValues.length >= 9);
  for (const { fields, login, value } of V.fillValues) assert.deepEqual(fillValue(fields, login), value, JSON.stringify([fields, login]));
});

test("(3) refused: salts and rounds outside the limits, points off the curve", async () => {
  for (const k of V.refused.kdf) {
    assert.equal(own.kdfAllowed(k), false, JSON.stringify(k));
    await assert.rejects(own.passwordKeys("placeholder", k), /outside/);
  }
  for (const k of V.refused.publicKeys) {
    assert.equal(own.validPublicKey(k), false, k);
    assert.throws(() => own.sealFill({ code: "1" }, k, V.fill.values[0]), /not a public key/);
  }
  assert.equal(own.validPublicKey(V.fill.publicKey), true);
});

test("(4) the password rule: every case, the parts of a host, and a suggestion that passes", () => {
  const { cases, names, hosts } = V.passwordRule;
  for (const c of cases) assert.deepEqual([collapsed(c.password), passwordFault(c.password, names)], [c.collapsed, c.fault], c.password);
  for (const { host, parts } of hosts) assert.deepEqual(hostParts(new URL(`https://${host}`).hostname), parts, host);
  const words = suggestion(names);
  assert.equal(words.split(" ").length, C.PASSWORD_RULE.words);
  assert.equal(passwordFault(words, names), null);
  assert.notEqual(words, suggestion(names));
});

test("(4) a list with other bytes is not used", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-vault-lists-"));
  try {
    for (const f of ["password.js", "sheet.js"]) fs.copyFileSync(new URL(`../vault/${f}`, import.meta.url), path.join(dir, f));
    fs.writeFileSync(path.join(dir, "package.json"), '{"type":"module"}');
    for (const f of Object.values(C.PASSWORD_RULE.lists)) fs.copyFileSync(path.join(GATEWAY, f), path.join(dir, f));
    fs.appendFileSync(path.join(dir, C.PASSWORD_RULE.lists.words), "zzzz\n");
    const packed = await import(path.join(dir, "password.js"));
    assert.equal(packed.passwordFault("anchor velvet cactus orbit tulip"), null, "the list beside the file is not read");
    assert.throws(() => packed.suggestion(), /not the agreed list/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("(5) websites: from what a person types to the origin a browser writes", () => {
  for (const [typed, site] of [
    ["shop.example.com", "https://shop.example.com"], ["https://Shop.Example.com/login?x=1#y", "https://shop.example.com"], ["shop.example.com:8443/a", "https://shop.example.com:8443"],
    ["http://nas.example.com", "http://nas.example.com"], ["localhost:3000", "http://localhost:3000"], [`${PROJECT}:8080`, `http://${PROJECT}:8080`], ["https://nas", "https://nas"],
    ["shop example", null], ["shop", null], ["", null], ["ftp://x.example.com", null], ["javascript://x.example.com/%0aalert(1)", null], ["https://", null], [`https://${"a.".repeat(200)}example.com`, null],
  ]) assert.equal(siteOf(typed), site, typed);
  assert.deepEqual(["https://a.example.com", "https://a.example.com/", "HTTPS://a.example.com", "file:///x", "null"].map(isOrigin), [true, false, false, false, false]);
  assert.deepEqual(["http://a.example.com", "https://a.example.com", "http://127.0.0.1:1", `http://${PROJECT}`].map(isReadableOnTheWay), [true, false, false, true]);
  assert.deepEqual(["http://a.example.com", `http://${PROJECT}`, "http://notcbase"].map(isSiteReadable), [true, false, true]);
});

test("(5) where a standing permission is used: over https and on this machine, by the cases of the contract", () => {
  const cases = Object.entries(V.standing_sites);
  assert.ok(cases.length >= 15);
  for (const [site, may] of cases) assert.deepEqual([mayStand(site), isSiteReadable(site)], [may, !may], site);
});

test("(5) one-time codes as websites show them", () => {
  const secret = "GEZDGNBVGY3TQOJQ";
  assert.deepEqual(parseTotp(" gezd gnbv gy3t qojq "), { secret, algorithm: "SHA1", digits: 6, period: 30 });
  assert.deepEqual(parseTotp(`otpauth://totp/Shop:ada?secret=${secret}&algorithm=SHA-256&digits=8&period=60&issuer=Shop`), { secret, algorithm: "SHA256", digits: 8, period: 60 });
  for (const wrong of ["", "0189", `otpauth://hotp/x?secret=${secret}&counter=1`, "otpauth://totp/x", `otpauth://totp/x?secret=${secret}&digits=4`, `otpauth://totp/x?secret=${secret}&algorithm=MD5`]) assert.equal(parseTotp(wrong), null, wrong);
});

test("(5) the exported file: one row per website, quotes, commas and line breaks kept, the code read back", () => {
  const totp = { secret: "GEZDGNBVGY3TQOJQ", algorithm: "SHA1", digits: 6, period: 30 };
  const text = csvOf([{ sites: ["https://a.example.com", "https://b.example.com"], username: "ada", password: 'pla"ce,holder ', note: "one\ntwo", totp }, { sites: ["https://c.example.com"], username: "", password: "x", note: "", totp: null }]);
  const rows = [...text.matchAll(/(?:"((?:[^"]|"")*)"|([^",\r\n]*))(,|\r\n)/g)].reduce((all, [, quoted, bare, end]) => { all.at(-1).push(quoted?.replaceAll('""', '"') ?? bare); if (end !== ",") all.push([]); return all; }, [[]]).slice(0, -1);
  assert.deepEqual(rows.map((r) => r.slice(0, 4)), [["url", "username", "password", "note"], ["https://a.example.com", "ada", 'pla"ce,holder ', "one\ntwo"], ["https://b.example.com", "ada", 'pla"ce,holder ', "one\ntwo"], ["https://c.example.com", "", "x", ""]]);
  assert.deepEqual(parseTotp(rows[1][4]), totp);
  assert.equal(rows[3][4], "");
});

test("(6) a setback: another vault, an older key, an older state, none at all", () => {
  const known = { epoch: "a", keyGen: 3, revision: 9 }, now = { exists: true, ...known };
  assert.equal(setback(null, now), null, "the first look has nothing to compare with");
  assert.equal(setback(known, now), null);
  assert.equal(setback(known, { ...now, keyGen: 4, revision: 10 }), null);
  assert.equal(setback(known, { ...now, epoch: "b" }), "epoch");
  assert.equal(setback(known, { ...now, keyGen: 2, revision: 99 }), "key");
  assert.equal(setback(known, { ...now, revision: 8 }), "older");
  assert.equal(setback(known, { exists: false }), "gone");
});

test("(6) the memory: only this user reads it, it holds over a restart and does not take a broken file for an empty one", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-vault-memory-")), file = path.join(dir, "vault-device.json");
  try {
    const a = deviceMemory(file), id = a.deviceId();
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    a.learn("cbase.example.com", " Ada ");
    a.note("cbase.example.com", "u1", { epoch: "e", keyGen: 1, revision: 4 });
    a.note("cbase.example.com", "u1", { revision: 5 });
    const b = deviceMemory(file);
    assert.deepEqual([b.deviceId(), b.knows("cbase.example.com", "ADA"), b.knows("other.example.com", "ada"), b.account("cbase.example.com", "u1")], [id, true, false, { epoch: "e", keyGen: 1, revision: 5 }]);
    for (const name of ["__proto__", "constructor", "toString"]) assert.deepEqual([b.knows(name, "ada"), b.account(name, "x"), b.account("cbase.example.com", name)], [false, null, null], name);
    b.forget("cbase.example.com");
    assert.deepEqual([deviceMemory(file).knows("cbase.example.com", "ada"), deviceMemory(file).deviceId()], [false, id]);
    for (const broken of ["{", "[]", "{}", '{"deviceId":"x"}']) {
      fs.writeFileSync(file, broken);
      assert.throws(() => deviceMemory(file).knows("cbase.example.com", "ada"), { code: "MEMORY" }, broken);
      assert.equal(fs.readFileSync(file, "utf8"), broken, "a broken file was replaced without asking");
    }
    deviceMemory(file).forgetAll();
    assert.notEqual(deviceMemory(file).deviceId(), id);
    // A file that is already there with wider rights gives them up.
    const wide = path.join(dir, "export.csv");
    fs.writeFileSync(wide, "old", { mode: 0o644 });
    writePrivate(wide, "new");
    assert.deepEqual([fs.statSync(wide).mode & 0o777, fs.readFileSync(wide, "utf8")], [0o600, "new"]);
    assert.deepEqual(fs.readdirSync(dir).sort(), ["export.csv", "vault-device.json"], "a temporary file stayed");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

const windowSource = (file) => fs.readFileSync(new URL(`../vault/${file}`, import.meta.url), "utf8");
/** The keys of the table of texts between two marks, without what stands inside the texts and in the objects of their values. */
function textsOf(source, from, to) {
  const start = source.indexOf(from), end = source.indexOf(to, start);
  assert.ok(start >= 0 && end > start, from);
  let table = source.slice(start + from.length, end).replace(/\/\/.*$/gm, "").replace(/\bt\("(?:[^"\\]|\\.)*"/g, "t(0");
  for (let former = null; former !== table;) { former = table; table = table.replace(/\{[^{}]*\}/g, "0"); }
  return [...table.matchAll(/(?:^|,)\s*(?:"([^"]+)"|([A-Za-z_]\w*)):/gm)].map((x) => x[1] ?? x[2]);
}
const between = (mine, theirs) => ({ missing: theirs.filter((x) => !mine.includes(x)), gone: mine.filter((x) => !theirs.includes(x)) });
const SAME = { missing: [], gone: [] };
const KIT = windowSource("page-kit.js"), LOGINS = windowSource("page-logins.js"), CONFIRM = windowSource("page-confirm.js");
const outcomesOf = (source) => textsOf(source, "V.outcomeText = (outcome, purpose = null) => ({", "})[outcome]");
// Each table stands twice: for the person who began the sign-in at a field themselves, and for the one an agent waits for.
const notFilled = (source) => textsOf(source, 'Type the login yourself.") : {', "}[status])"), notFilledHuman = (source) => textsOf(source, "V.notFilled = (status, detail = null, human = false) => (human ? {", "}[status] ??");
const ERRORS = ["V.notFilled(r.status, r.detail, r.human) : ({", "})[r.code]"];

test("(7) what the server can say, the window can say, and nothing that is gone", () => {
  assert.deepEqual(between([...sheet.OUTCOMES], [...WIRE.STATUSES]), SAME, "the outcomes of the backend");
  assert.deepEqual(between([...sheet.OUTCOMES, ...sheet.GATEWAY_OUTCOMES], [...C.OUTCOMES, ...C.GATEWAY_OUTCOMES]), SAME, "the outcomes of the gateway");
  assert.deepEqual([between([...sheet.PURPOSES], [...WIRE.PURPOSES]), between([...sheet.FILL_FIELDS], [...WIRE.FIELDS])], [SAME, SAME]);
  assert.deepEqual(between(outcomesOf(LOGINS), [...C.OUTCOMES, ...C.GATEWAY_OUTCOMES]), SAME, "the log");
  assert.deepEqual(between(textsOf(LOGINS, "const KIND = (r) => ({", "})[r.kind]"), [...C.LOG_KINDS]), SAME, "the kinds of the log");
  assert.deepEqual(between(textsOf(KIT, "const RULE = (r) => ({", "})[r.fault]"), [...C.PASSWORD_RULE.reasons, "minimum", "form"]), SAME, "the password rule, and the two reasons of vault.js");
  // The long sentences after a confirmation: each of an outcome that exists, and one of its own where the person can do something.
  const long = [...textsOf(CONFIRM, "[outcome]) || {", "}[outcome])"), ...notFilled(CONFIRM)], begun = [...textsOf(CONFIRM, "const text = ((human && {", "}[outcome])"), ...notFilledHuman(CONFIRM)];
  assert.deepEqual([long.filter((x) => !C.OUTCOMES.includes(x) && !C.GATEWAY_OUTCOMES.includes(x)), ["second_step", "too_long", "certificate_warning", "name_missing", "filled"].filter((x) => !long.includes(x))], [[], []]);
  assert.deepEqual([begun.filter((x) => !C.OUTCOMES.includes(x) && !C.GATEWAY_OUTCOMES.includes(x)), ["rejected", "captcha", "unknown", "second_step", "filled", "too_long", "certificate_warning", "name_missing"].filter((x) => !begun.includes(x))], [[], []], "the same for the person's own sign-in");
  assert.deepEqual([...sheet.NO_FORM_STATUSES].filter((x) => !notFilled(CONFIRM).includes(x)), [], "a refused opening without a sentence");
  assert.deepEqual(between([.../const NOT_FILLED = \[([^\]]*)\]/.exec(CONFIRM)[1].matchAll(/"([a-z_]+)"/g)].map((x) => x[1]), notFilled(CONFIRM)), SAME, "the outcomes that are told with the sentence of a refused opening");
  // Refusals. VAULT_LOCKED never reaches the page: vault.js locks and says KEY_GEN. The app's own codes are those it really raises.
  const said = textsOf(KIT, ...ERRORS), vault = windowSource("vault.js");
  assert.match(vault, /code === "VAULT_LOCKED"\) \{ lock\("server"\); refuse\("KEY_GEN"\)/);
  assert.deepEqual(Object.keys(C.CODES).filter((x) => !said.includes(x)), ["VAULT_LOCKED", "NO_FORM"], "a refusal of the gateway without a sentence"); // NO_FORM has one per `status`, above
  assert.match(KIT, /r\.code === "NO_FORM" \? V\.notFilled\(r\.status, r\.detail, r\.human\)/);
  // What a form in the native browser answers has its codes in ../autofill.
  const forms = ["forms.js", "aside.js", "../autofill/autofill.js"].map(windowSource).join("\n");
  const [from, to] = ERRORS, rest = forms + ["vault.js", "imports.js", "signins.js", "memory.js", "page-account.js", "page-logins.js", "page-confirm.js", "page.js"].map(windowSource).join("\n") + KIT.slice(0, KIT.indexOf(from)) + KIT.slice(KIT.indexOf(to));
  // What another browser answers has its codes in import/; imports.js puts BROWSER_ in front and gives NO_DATA a sentence of its own.
  const imports = windowSource("imports.js"), folder = new URL("../import/", import.meta.url);
  const faults = [...new Set(fs.readdirSync(folder).filter((f) => f.endsWith(".js")).flatMap((f) => [...fs.readFileSync(new URL(f, folder), "utf8").matchAll(/ImportFault\(([^)]*)\)/g)].flatMap(([, x]) => [...x.matchAll(/"([A-Z_]+)"/g)].map((y) => y[1]))))].filter((x) => x !== "ENOENT").sort(); // the one of the system that is compared with
  assert.deepEqual(faults, ["BODY", "BUSY", "CANCELLED", "DENIED", "LARGE", "NOT_CONFIRMED", "NO_DATA", "NO_KEY", "UNREADABLE"]);
  const outside = faults.filter((x) => !["BODY", "LARGE", "NO_DATA"].includes(x)).map((x) => `BROWSER_${x}`); // BODY is a mistake of the page, LARGE ends in storage.js
  const signins = windowSource("signins.js");
  assert.match(imports, /refuse\(e\.code === "NO_DATA" \? nothing : `BROWSER_\$\{e\.code\}`\)/);
  assert.deepEqual([imports, signins].map((x) => /readingWith\(v, "([A-Z_]+)"\)/.exec(x)?.[1]), ["NO_LOGINS_THERE", "NO_SIGNINS_THERE"], "each kind says itself what a profile without any means");
  assert.ok(["NO_LOGINS_THERE", "NO_SIGNINS_THERE"].every((x) => said.includes(x)));
  // What the container refuses an import with: the import as a whole has a sentence here, a single website one in the result.
  const container = textsOf(fs.readFileSync(new URL("../../server/backend/electron/server/logins/routes.js", import.meta.url), "utf8"), "const REFUSED = Object.freeze({", "\n});").sort();
  const single = textsOf(windowSource("page-signins.js"), "const REFUSED = {", "};").sort();
  assert.deepEqual(container.filter((x) => !single.includes(x)), ["BODY", "HOST", "OVER", "SCOPE", "STOCK"]);
  assert.deepEqual([container.filter((x) => !single.includes(x) && !said.includes(x)), single], [[], ["EXCLUDED", "TOO_LARGE"]], "a refusal of the container without a sentence");
  assert.deepEqual(between(said.filter((x) => x.startsWith("BROWSER_")), outside), SAME, "another browser");
  assert.deepEqual([...ACCOUNT_DELETE_CODES].filter((x) => !said.includes(x)), ["PASSWORD"], "deleting the account: PASSWORD is told as PROOF");
  assert.match(vault, /e\.code === "PASSWORD"\) refuse\("PROOF"\)/);
  assert.deepEqual(said.filter((x) => !(x in C.CODES) && !FRONT_CODES.includes(x) && !ACCOUNT_DELETE_CODES.includes(x) && !outside.includes(x) && !container.includes(x) && !rest.includes(`"${x}"`)), [], "a sentence for a refusal nobody gives");
  // Answered by the page itself: RULE by its reason, STANDING by a question, NEEDS_NEW by the other form; NO_BROWSER never, a page that knows of no browser asks for none. NO_FORM has one per `status`, above. FAILED is the sentence for the rest.
  const raised = [...new Set([...(vault + imports + signins + forms).matchAll(/refuse\((?:[\w.]+ (?:\?\?|\|\|) )?"([A-Z_]+)"|code: "([A-Z_]+)"|new Refusal\("([A-Z_]+)"/g)].map((x) => x[1] ?? x[2] ?? x[3]))];
  assert.ok(raised.length > 25, "the anchor reads the wrong file");
  assert.deepEqual(raised.filter((x) => !said.includes(x)).sort(), ["FAILED", "NEEDS_NEW", "NO_BROWSER", "NO_FORM", "RULE", "STANDING"], "a refusal of this app without a sentence");
});

test("(1) the level of the API this window names is one the server serves", () => assert.ok(API_LEVEL >= SERVED.oldest && API_LEVEL <= SERVED.level));

test("(7) the outcomes that end in the browser, and why nothing was filled in: the words of the web, in both languages", () => {
  const whole = fs.readFileSync(new URL("../../web/src/lib/vault/texts.ts", import.meta.url), "utf8"), own = whole.indexOf("export function humanResultText"), web = whole.slice(0, own), german = fs.readFileSync(new URL("../../web/src/lib/i18n-de.ts", import.meta.url), "utf8");
  const sentences = [...web.matchAll(/case "(?:second_step|too_long|certificate_warning|name_missing|filled|never)":([\s\S]*?)(?=\n    (?:case|default))/g)].flatMap(([, x]) => [...x.matchAll(/t\(("(?:[^"\\]|\\.)*")/g)].map((y) => JSON.parse(y[1])));
  assert.equal(sentences.length, 13, "one of the log, five short ones, seven long ones");
  const card = web.slice(web.indexOf("function loginResultText"));
  for (const status of ["page_changed", "foreign_frame", "ambiguous", "unsupported", "no_form", "timeout"]) sentences.push(JSON.parse(new RegExp(`case "${status}": return t\\(("(?:[^"\\\\]|\\\\.)*")`).exec(card)[1]));
  // What a person hears who began the sign-in at a field themselves: nobody waits there, so no sentence speaks of an agent or of "Done".
  assert.ok(own > 0);
  const human = whole.slice(own), begun = ["captcha", "second_step", "page_changed", "no_form", "timeout", "unsupported", "too_long", "name_missing", "certificate_warning"].map((status) => JSON.parse(new RegExp(`case "${status}": return t\\(("(?:[^"\\\\]|\\\\.)*")`).exec(human)[1]));
  begun.push(JSON.parse(/default: return t\(("(?:[^"\\]|\\.)*")/.exec(human)[1]));
  for (const s of begun) assert.ok(!/agent|“Done”/i.test(s), s);
  sentences.push(...begun);
  // The lines of this window's log begin small, the web's with a capital.
  const small = (s) => s[0].toLowerCase() + s.slice(1), germanOf = (s) => JSON.parse(german.split("\n").find((l) => l.startsWith(`  ${JSON.stringify(s)}: `)).slice(JSON.stringify(s).length + 4).replace(/,$/, ""));
  for (const s of sentences) {
    const log = !/[.!?]$/.test(s), mine = log && s !== "Never offered to save for this website" ? small(s) : s, theirs = germanOf(s);
    assert.ok((log ? LOGINS : CONFIRM).includes(`t(${JSON.stringify(mine)}`), mine);
    assert.equal(DE[mine], mine !== s ? small(theirs) : theirs, `in German: ${s}`);
  }
  // What every client says of a standing permission, and of two people who answer at once.
  for (const s of ["The server can then read this password. Any of your agents that runs commands on this server could get at it, not only those in the chosen places.", "Only for websites over https.",
    "Agents keep asking you for: {sites}.", "Which agents may ask for this login.", "A standing permission needs a website over https.", "Somebody is answering this sign-in right now."]) assert.equal(DE[s], germanOf(s), s);
});

test("(7) counter-test: a missing text and one that is left over are noticed", () => {
  assert.deepEqual(between(outcomesOf(LOGINS.replace("timeout: t(", "timed_out: t(")), [...C.OUTCOMES, ...C.GATEWAY_OUTCOMES]), { missing: ["timeout"], gone: ["timed_out"] });
  const less = textsOf(KIT.replace(/^ +BACKEND: .*\n/m, ""), ...ERRORS);
  assert.deepEqual(Object.keys(C.CODES).filter((x) => !less.includes(x)), ["VAULT_LOCKED", "NO_FORM", "BACKEND"]);
  assert.ok(!notFilled(CONFIRM.replace(/^ +ambiguous: .*\n/m, "")).includes("ambiguous"));
  assert.ok(notFilledHuman(CONFIRM).includes("no_form") && !notFilledHuman(CONFIRM.replace(/^ +no_form: .*\n/m, "")).includes("no_form"));
});
