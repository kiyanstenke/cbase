// A device in Node, for the tests of the gateway: it computes what the web client, the iOS app and the window of the desktop app
// compute (derivation, wraps, entries, sealed values, the password rule) and talks to the gateway over HTTP. Not a .test.js and not
// used by the gateway. `node server/gateway/vault-device.mjs` prints the vectors anew from the fixed inputs below; vault-vectors.json
// is that output, checked by vault-vectors.test.js against a SECOND implementation (WebCrypto).
import crypto from "node:crypto";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { CODES, FORMAT, INFO, KDF, PASSWORD_RULE, REFUSAL_MORE, ROUTES, SIGN_IN_ROUTES, STANDING_SITE, TOTP_SECRET_FORM, VAULT_HEADER, VIEWS } from "./vault-contract.js";
import { boundData, decrypt, encrypt, fillKey, hkdf, masterKey, padded, sealFill, totpCode } from "./vault-crypto.js";

const b64 = (raw) => Buffer.from(raw).toString("base64url");
const text = (raw) => `${FORMAT.prefix}${b64(raw)}`;
const bytes = (cipher) => Buffer.from(cipher.slice(FORMAT.prefix.length), "base64url");

export const newSalt = () => b64(crypto.randomBytes(KDF.saltBytes));
/** Everything a password gives: `{ salt, iterations, proof, kek }`. */
export async function passwordKeys(password, salt = newSalt(), iterations = KDF.iterations) {
  const master = await masterKey(password, salt, iterations);
  return { salt, iterations, proof: b64(hkdf(master, INFO.signIn)), kek: hkdf(master, INFO.vaultWrap) };
}
export const vaultAuthOf = (vaultKey) => b64(hkdf(vaultKey, INFO.vaultAuth));
/** The fingerprint a device keeps of the vault key it opened with (README, "What a device remembers"). Never sent, so it is no part of the contract with the server. */
export const knownKey = (vaultKey) => b64(hkdf(vaultKey, "cbase/vault/known/v1"));
export const sealWrap = (wayKey, vaultKey, { kind, userId, wrapId, keyGen }, nonce) =>
  text(encrypt(wayKey, vaultKey, boundData("wrap", { userId, wrapId, keyGen }, { wrapKind: kind }), nonce));
export const openWrap = (wayKey, cipher, { kind, userId, wrapId, keyGen }) =>
  decrypt(wayKey, bytes(cipher), boundData("wrap", { userId, wrapId, keyGen }, { wrapKind: kind }));
export const sealEntry = (vaultKey, secret, bound, nonce) => text(encrypt(hkdf(vaultKey, INFO.entries), padded(secret), boundData("entry", bound), nonce));
export function openEntry(vaultKey, cipher, bound) {
  const plain = decrypt(hkdf(vaultKey, INFO.entries), bytes(cipher), boundData("entry", bound));
  return plain && JSON.parse(plain.toString("utf8"));
}

/** A password set aside: the key of the entries, bound data of its own. `entryId` null = none. */
const asideBound = (b) => boundData("aside", { ...b, entryId: b.entryId ?? "-" });
export const sealAside = (vaultKey, password, bound, nonce) => text(encrypt(hkdf(vaultKey, INFO.entries), padded({ password }), asideBound(bound), nonce));
export function openAside(vaultKey, cipher, bound) {
  const plain = decrypt(hkdf(vaultKey, INFO.entries), bytes(cipher), asideBound(bound));
  return plain && JSON.parse(plain.toString("utf8")).password;
}

/** The end a value is sealed for: the backend's of a fill or an import, the device's of an offer to save. A fresh key pair each time. */
export function fillReceiver(privateKey = null, kind = "fill") {
  const pair = crypto.createECDH("prime256v1");
  if (privateKey) pair.setPrivateKey(privateKey); else pair.generateKeys();
  return {
    publicKey: b64(pair.getPublicKey()),
    /** The value, `null` when it was sealed for another grant, origin, entry or key. */
    open(sealed, bound) {
      const raw = bytes(sealed);
      const ephemeral = raw.subarray(0, FORMAT.publicKeyBytes);
      const plain = decrypt(fillKey(pair.computeSecret(ephemeral), ephemeral, pair.getPublicKey(), kind), raw.subarray(FORMAT.publicKeyBytes), boundData(kind, bound));
      return plain && JSON.parse(plain.toString("utf8"));
    },
  };
}

/** The name an account is known by: what a device remembers "scheme 2" under. */
export const signInName = (typed) => typed.trim().toLowerCase();
/** What a person pastes as the secret of a one-time code, in the form that is stored; `null` when it is none. */
export function totpSecret(pasted) {
  const secret = pasted.replace(/[\s-]/g, "").replace(/=+$/, "").toUpperCase();
  return new RegExp(TOTP_SECRET_FORM).test(secret) ? secret : null;
}

// ── The rule for a password that opens a vault ───────────────────────────────────────────────────────────────────────────────
const ROWS = PASSWORD_RULE.rows.flatMap((r) => [r, [...r].reverse().join("")]);
const ITEM = 0xf0000; // while collapsing, each different item is one character of its own, from a plane nobody types in
/** What is left of a password, in this order: (1) a block of at least `itemLength` characters that repeats immediately stands once;
 *  (2) from the left, at each place the longest of these: a year or a run along the alphabet, the digits or a keyboard row, which become
 *  one character ("#"), or an item of the common list, which becomes three ("***"); on a tie the one character; (3) whatever repeats
 *  immediately now stands once, again until nothing changes — an item is one unit there, and two different items are no repetition.
 *  `common`: the list as a Set. */
export function collapsed(password, common = commonItems()) {
  const plain = password.normalize("NFKC").toLowerCase().replace(/[\u{f0000}-\u{fffff}]/gu, "#");
  const list = [...plain.replace(new RegExp(`(.{${PASSWORD_RULE.itemLength},}?)\\1+`, "gsu"), "$1")];
  const longestItem = Math.max(0, ...[...common].map((c) => c.length));
  const found = [];
  let out = "";
  for (let i = 0; i < list.length;) {
    const rest = list.slice(i, i + longestItem).join("");
    const one = Math.max(/^(?:19|20)[0-9]{2}/.test(list.slice(i, i + 4).join("")) ? 4 : 0, ...ROWS.map((row) => {
      const from = row.indexOf(list[i]);
      let n = 0;
      if (from >= 0) while (i + n < list.length && from + n < row.length && list[i + n] === row[from + n]) n++;
      return n >= PASSWORD_RULE.runLength ? n : 0;
    }));
    let item = longestItem;
    while (item >= PASSWORD_RULE.itemLength && !(rest.length >= item && common.has(rest.slice(0, item)))) item--;
    if (item < PASSWORD_RULE.itemLength) item = 0;
    if (!one && !item) { out += list[i]; i += 1; continue; }
    if (one >= item) { out += "#"; i += one; continue; }
    const name = rest.slice(0, item);
    if (!found.includes(name)) found.push(name);
    out += String.fromCodePoint(ITEM + found.indexOf(name));
    i += [...name].length;
  }
  for (let before = ""; before !== out;) { before = out; out = out.replace(/(.+?)\1+/gsu, "$1"); }
  return out.replace(/[\u{f0000}-\u{fffff}]/gu, "*".repeat(PASSWORD_RULE.itemWeight));
}
/** The parts of the server's host name: everything between characters that are neither letter nor digit. */
export const hostParts = (host) => host.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const listFile = (name) => fs.readFileSync(new URL(PASSWORD_RULE.lists[name], import.meta.url));
export const listOf = (name) => listFile(name).toString("utf8").split("\n").slice(0, -1);
let items = null;
const commonItems = () => (items ??= new Set(listOf("common")));
/** Five words, each drawn evenly from the whole list. Throws for a list that is too short to be safe. */
export function suggestion({ list = listOf("words"), names = [] } = {}) {
  if (new Set(list).size < PASSWORD_RULE.wordCount) throw new Error(`the word list has fewer than ${PASSWORD_RULE.wordCount} words`);
  for (;;) {
    const password = Array.from({ length: PASSWORD_RULE.words }, () => list[crypto.randomInt(list.length)]).join(" ");
    if (passwordFault(password, { names }) === null) return password;
  }
}
/** `null` = good, otherwise one of PASSWORD_RULE.reasons. `names`: the user name and the parts of the server's host name. */
export function passwordFault(password, { names = [], common = commonItems() } = {}) {
  const plain = password.normalize("NFKC").toLowerCase();
  if ([...password.normalize("NFKC")].length < PASSWORD_RULE.minLength) return "short";
  if (names.some((n) => [...n].length >= PASSWORD_RULE.nameLength && plain.includes(n.toLowerCase()))) return "name";
  if (common.has(plain.replace(/[^\p{L}\p{N}]/gu, ""))) return "common";
  return [...collapsed(password, common)].length < PASSWORD_RULE.minCollapsed ? "weak" : null;
}

/** What is sealed for a form: FILL_FIELDS of the sheet. */
export function fillValue(fields, login) {
  const value = { ...login, ...(login.code ? { code: login.code.replace(/\s/g, "") } : {}) };
  return Object.fromEntries(fields.filter((f) => value[f]).map((f) => [f, value[f]]));
}

// ── Answers against the sheet ────────────────────────────────────────────────────────────────────────────────────────────────
const SHEET = [...ROUTES, ...Object.entries(SIGN_IN_ROUTES).map(([id, r]) => ({ more: [], ...r, id }))].map((r) => ({ ...r, pattern: new RegExp(`^${r.path.replace(":id", "[^/]+")}$`) }));
const REFUSAL = ["error", "code", "id", "gateway"];
const same = (a, b) => a.length === b.length && a.every((k) => b.includes(k));
/** Every object of the answer that stands under a name of VIEWS has exactly the keys of one of its lists. */
function viewFault(json, at = "") {
  if (Array.isArray(json)) return json.map((x) => viewFault(x, at)).find(Boolean) ?? null;
  if (!json || typeof json !== "object") return null;
  const lists = VIEWS[at];
  if (at && !lists) return `${at}: an object the sheet does not name`;
  if (lists && !lists.some((l) => same(l, Object.keys(json)))) return `${at}: ${Object.keys(json).join(", ")}`;
  return Object.entries(json).map(([k, v]) => viewFault(v, k)).find(Boolean) ?? null;
}
/** What of an answer the sheet does not say, null = it fits (or the route is not on it). `seen` collects the ids of the routes that answered 200. */
export function answerFault(method, path, status, json, seen = null) {
  const r = SHEET.find((x) => x.method === method && x.pattern.test(path.split("?")[0]));
  if (!r || status === 405 || !json) return null;
  if (status !== 200) {
    if (Object.keys(json).some((k) => !REFUSAL.includes(k) && !(REFUSAL_MORE[json.code] ?? []).includes(k)) || typeof json.error !== "string") return `${r.id}: a refusal with ${Object.keys(json).join(", ")}`;
    if (json.code !== undefined && CODES[json.code] !== status) return `${r.id}: ${json.code} with ${status}`;
    return viewFault({ ...json });
  }
  seen?.add(r.id);
  const keys = Object.keys(json), missing = r.answer.filter((k) => !keys.includes(k)), foreign = keys.filter((k) => !r.answer.includes(k) && !r.more.includes(k));
  if (missing.length || foreign.length) return `${r.id}: missing ${missing.join(", ") || "-"}, not on the sheet ${foreign.join(", ") || "-"}`;
  if (r.id === "read" && json.exists !== r.more.every((k) => keys.includes(k))) return "read: `more` belongs to a vault, all of it";
  return viewFault(json);
}

// ── A signed-in device against a running gateway ─────────────────────────────────────────────────────────────────────────────
export const newDevice = (base, headers = {}) => {
  let cookie = "";
  const d = {
    get cookie() { return cookie; },
    set cookie(value) { cookie = value; },
    vaultKey: null, keyGen: 0, userId: "",
    /** The ids of the routes of the sheet that answered 200; every answer is held against it. */
    answered: new Set(),
    async ask(method, path, body, extra = {}) {
      const r = await fetch(`${base}${path}`, {
        method, body: body === undefined ? undefined : JSON.stringify(body),
        headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}), ...headers, ...extra },
      });
      const set = r.headers.get("set-cookie");
      if (set) cookie = set.split(";")[0];
      const raw = await r.text();
      let json = null;
      try { json = JSON.parse(raw); } catch { /* not JSON */ }
      const fault = answerFault(method, path, r.status, json, d.answered);
      if (fault) throw new Error(`an answer the sheet does not know — ${fault}`);
      return { status: r.status, json, text: raw, code: json?.code ?? null };
    },
    /** With the vault open. */
    vault: (method, path, body) => d.ask(method, path, body, d.vaultKey ? { [VAULT_HEADER]: vaultAuthOf(d.vaultKey) } : {}),
    async signIn(username, password) {
      const { json } = await d.ask("POST", "/gw/login/start", { username });
      const keys = await passwordKeys(password, json.salt, json.iterations);
      return { ...(await d.ask("POST", "/gw/login", { username, proof: keys.proof })), keys };
    },
    /** Sets a vault up with the password behind `keys` (passwordKeys). */
    async createVault(keys) {
      d.userId = (await d.ask("GET", "/gw/vault")).json.userId;
      d.vaultKey = crypto.randomBytes(FORMAT.keyBytes);
      d.keyGen = 1;
      const id = crypto.randomUUID();
      return d.ask("POST", "/gw/vault", {
        proof: keys.proof, vaultAuth: vaultAuthOf(d.vaultKey),
        wrap: { id, cipher: sealWrap(keys.kek, d.vaultKey, { kind: "password", userId: d.userId, wrapId: id, keyGen: 1 }) },
      });
    },
    /** The body of a write; `rev` is the revision being replaced (0 = new). `accessRev`: 1 with an entry whose places and permission nobody has
     *  touched, otherwise the caller says it. */
    entryBody(id, { rev = 0, sites = ["https://shop.example.com"], username = "ada", password = "placeholder-secret", note = "", totp = null, scopes = [{ kind: "all", id: "" }], ...more } = {}) {
      return {
        rev, ...(rev > 0 ? { accessRev: 1 } : {}), keyGen: d.keyGen, sites, username, hasPassword: !!password, hasTotp: !!totp, hasNote: !!note, scopes,
        cipher: sealEntry(d.vaultKey, { password, note, totp }, { userId: d.userId, entryId: id, keyGen: d.keyGen, rev: rev + 1, sites, username }), ...more,
      };
    },
    /** Sets a password aside; `over`: fields of the body that differ from what was sealed. */
    async setAside({ id = crypto.randomUUID(), kind = "new", entryId = null, origin = "https://shop.example.com", username = "ada", password = "placeholder-suggested", ...over } = {}) {
      const cipher = sealAside(d.vaultKey, password, { userId: d.userId, id, keyGen: d.keyGen, kind, origin, entryId });
      return { id, ...(await d.vault("PUT", `/gw/vault/aside/${id}`, { kind, entryId, origin, username, keyGen: d.keyGen, cipher, ...over })) };
    },
    async add(fields = {}) {
      const id = fields.id ?? crypto.randomUUID();
      const { id: _drop, ...rest } = fields;
      const r = await d.vault("PUT", `/gw/vault/entries/${id}`, d.entryBody(id, rest));
      return { id, ...r };
    },
  };
  return d;
};

// ── The vectors ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
const seq = (from, n) => Buffer.from(Array.from({ length: n }, (_, i) => (from + i) & 255));
export async function vectors() {
  const salt = b64(seq(0x10, KDF.saltBytes));
  const derivation = [];
  for (const [password, iterations] of [["correct horse battery staple", KDF.iterations], ["Caf\u00e9 \u00c5ngstr\u00f8m", KDF.iterations], ["Cafe\u0301 A\u030angstr\u00f8m", KDF.iterations],
    ["\ufb01le \u2460 \uff21\uff22\uff23", KDF.iterations], [" leading and trailing ", KDF.iterations], ["\u5bc6\u7801\ud83d\udd11 placeholder", KDF.iterations + 1],
    // over the 64 bytes of a SHA-256 block: HMAC takes the hash of such a key. Once in one-byte letters, once only because of UTF-8
    ["anchor velvet cactus orbit tulip anchor velvet cactus orbit tulip placeholder", KDF.iterations], ["\u5bc6\u7801\u5b57\u6bcd\u82b1\u6735\u6d77\u6d0b\u5c71\u8109\u6cb3\u6d41\u661f\u7a7a\u68ee\u6797\u96ea\u5c71\u8349\u539f\u6e56\u6cca", KDF.iterations]]) {
    const k = await passwordKeys(password, salt, iterations);
    derivation.push({ password, salt, iterations, master: b64(await masterKey(password, salt, iterations)), proof: k.proof, kek: b64(k.kek) });
  }
  const vaultKey = seq(0x40, 32), nonce = seq(0xa0, 12);
  const userId = "00000000-0000-4000-8000-000000000001", wrapId = "00000000-0000-4000-8000-0000000000a1", entryId = "00000000-0000-4000-8000-0000000000e1";
  const wayInput = seq(0x70, 32);
  const ways = { password: Buffer.from(derivation[0].kek, "base64url"), device: hkdf(wayInput, INFO.deviceWrap), passkey: hkdf(wayInput, INFO.passkeyWrap) };
  const wraps = Object.entries(ways).map(([kind, key]) => {
    const bound = { kind, userId, wrapId, keyGen: 1 };
    return { ...bound, input: kind === "password" ? "derivation[0].kek" : b64(wayInput), wayKey: b64(key), nonce: b64(nonce), bound: boundData("wrap", bound, { wrapKind: kind }).toString("utf8"), cipher: sealWrap(key, vaultKey, bound, nonce) };
  });
  const totp = { secret: "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ", algorithm: "SHA1", digits: 6, period: 30 };
  const entries = [
    [{ password: "placeholder-secret", note: "", totp: null }, { rev: 1, sites: ["https://shop.example.com"], username: "ada" }],
    [{ password: "pl\u00e5ceholder \"quoted\"", note: "two\nlines", totp }, { rev: 7, sites: ["https://www.example.com", "https://example.com:8443", "https://xn--bcher-kva.example"], username: "ada@example.com" }],
    // bound as stored: the accent stays a code point of its own, and there is a letter outside the first plane
    [{ password: "placeholder", note: "\u5bc6\u7801 \ud83d\udd11\tone\r\ntwo", totp: null }, { rev: 2, sites: ["https://example.com"], username: "jose\u0301 \ud83d\udd11" }],
  ].map(([secret, part]) => {
    const bound = { userId, entryId, keyGen: 1, ...part };
    return { secret, ...bound, nonce: b64(nonce), bound: boundData("entry", bound).toString("utf8"), plaintext: b64(padded(secret)), cipher: sealEntry(vaultKey, secret, bound, nonce) };
  });
  const recipientKey = seq(1, 32), ephemeralKey = seq(0x21, 32);
  const receiver = fillReceiver(recipientKey);
  const fills = [
    [{ username: "ada", password: "placeholder-secret" }, entryId], [{ code: "287082" }, entryId], [{ username: "new", password: "placeholder-typed" }, "-"],
  ].map(([value, id]) => {
    const bound = { grantId: "00000000-0000-4000-8000-0000000000f1", nonce: b64(seq(0xc0, 32)), origin: "https://shop.example.com", entryId: id };
    return { value, ...bound, bound: boundData("fill", bound).toString("utf8"), gcmNonce: b64(nonce), sealed: sealFill(value, receiver.publicKey, boundData("fill", bound), { ephemeralKey, nonce }) };
  });
  // The other two kinds of a sealed value, to and from the same two keys.
  const sealedAs = (kind, list) => list.map(([value, bound]) => ({ value, ...bound, bound: boundData(kind, bound).toString("utf8"), gcmNonce: b64(nonce), sealed: sealFill(value, receiver.publicKey, boundData(kind, bound), { ephemeralKey, nonce, kind }) }));
  const offerId = "00000000-0000-4000-8000-0000000000c1", importId = "00000000-0000-4000-8000-0000000000d1";
  const saves = sealedAs("save", [
    [{ password: "placeholder-typed" }, { offerId, origin: "https://shop.example.com", username: "ada" }],
    [{ password: " two  words \u5bc6" }, { offerId, origin: "https://example.com:8443", username: "jose\u0301 \ud83d\udd11" }],
    [{ password: "placeholder" }, { offerId, origin: "http://localhost:3000", username: "" }],
  ]);
  const imports = sealedAs("import", [
    [{ source: { browser: "chrome", profile: "Default", profileLabel: "Ada \"home\"", device: "Mac of Ada" }, cookies: [{ name: "sid", value: "placeholder-cookie", domain: ".example.com", path: "/", secure: true, httpOnly: true, sameSite: "Lax" }],
      storage: [{ origin: "https://www.example.com", items: [["token", "placeholder \u5bc6\n\u0001"]] }] }, { importId, n: 0, site: "example.com" }],
    [{ source: { browser: "brave", profile: "Profile 2", profileLabel: "", device: "" }, cookies: [], storage: [] }, { importId, n: 12, site: "example.co.uk" }],
  ]);
  const asides = [["new", null, "https://shop.example.com", "placeholder-suggested"], ["former", entryId, "https://example.com:8443", "pl\u00e5ceholder \"quoted\" \u5bc6"]].map(([kind, entry, origin, password]) => {
    const bound = { userId, id: "00000000-0000-4000-8000-0000000000b1", keyGen: 1, kind, origin, entryId: entry };
    return { password, ...bound, bound: asideBound(bound).toString("utf8"), nonce: b64(nonce), cipher: sealAside(vaultKey, password, bound, nonce) };
  });
  // RFC 6238, appendix B (eight digits), and what most sites use (six)
  const seeds = { SHA1: "12345678901234567890", SHA256: "12345678901234567890123456789012", SHA512: "1234567890123456789012345678901234567890123456789012345678901234" };
  const codes = Object.entries(seeds).flatMap(([algorithm, seed]) => [59, 1111111109, 20000000000].map((at) => {
    const t = { secret: base32(Buffer.from(seed)), algorithm, digits: 8, period: 30 };
    return { ...t, at, code: totpCode(t, at * 1000) };
  }));
  for (const [over, at] of [[{}, 59], [{ period: 60 }, 59], [{ period: 60 }, 1111111109], [{ digits: 7 }, 1111111109], [{ digits: 8, period: 15, algorithm: "SHA256" }, 20000000000]]) {
    const t = { ...totp, ...over };
    codes.push({ ...t, at, code: totpCode(t, at * 1000) });
  }
  const totpSecrets = ["gezd gnbv-GY3T QOJQ gezdgnbvgy3tqojq====", " GEZD\tGNBV\u00a0GY3TQOJQ\n", "GEZDGNBVGY3TQOJQ", "gezdgnbvgy3tqojq", "1089", "not base32!", "", "===="].map((pasted) => ({ pasted, secret: totpSecret(pasted) }));
  const signInNames = ["ada", "Ada", " ada ", "ADA\n", "\u00a0Ada.B_c-1\t"].map((typed) => ({ typed, name: signInName(typed) }));
  const fillValues = [
    [["username", "password"], { username: "ada", password: "placeholder-secret" }], [["password"], { username: "ada", password: "placeholder-secret" }], [["username"], { username: "ada", password: "placeholder-secret" }],
    // a login without a user name: never "", and a form that asks for the name alone gets an empty object
    [["username", "password"], { username: "", password: "placeholder-secret" }], [["username"], { username: "", password: "placeholder-secret" }],
    [["code"], { code: "287082" }], [["code"], { code: "287 082" }], [["code"], { code: " 28\u00a070\t82\n" }], [["password"], { username: "", password: " two  words " }],
    // a field for a password the website does not know yet never gets the one it knows
    [["new-password"], { "new-password": "placeholder-suggested" }], [["new-password"], { username: "ada", password: "placeholder-secret" }],
  ].map(([fields, login]) => ({ fields, login, value: fillValue(fields, login) }));
  const standingSites = ["https://shop.example.com", "https://example.com:8443", "https://[2001:db8::1]", "http://wiki.example.com", "http://192.168.0.7", "http://localhost", "http://localhost:3000", "http://app.localhost:3000",
    "http://127.0.0.1:8080", "http://127.1.2.3", "http://[::1]:3000", "http://shop.cbase", "http://cbase", "http://mycbase", "http://localhost.example.com", "http://127.0.0.1.example.com", "http://shop.cbase.example.com", "http://0.0.0.0:3000"];
  const standing_sites = Object.fromEntries(standingSites.map((site) => [site, new RegExp(STANDING_SITE).test(site)]));
  // What a device must not go on with, whatever the server says.
  const offCurve = Buffer.from(receiver.publicKey, "base64url");
  offCurve[64] ^= 1;
  const refused = {
    kdf: [{ salt, iterations: 1 }, { salt, iterations: KDF.minIterations - 1 }, { salt, iterations: KDF.maxIterations + 1 }, { salt, iterations: KDF.iterations + 0.5 }, { salt: b64(seq(0x10, KDF.saltBytes - 1)), iterations: KDF.iterations },
      { salt: b64(seq(0x10, KDF.saltBytes + 1)), iterations: KDF.iterations }, { salt: `${salt}==`, iterations: KDF.iterations }, { salt: "", iterations: KDF.iterations }],
    publicKeys: [b64(offCurve), b64(Buffer.from(receiver.publicKey, "base64url").subarray(0, 64)), b64(Buffer.concat([Buffer.from(receiver.publicKey, "base64url"), Buffer.alloc(1)])),
      b64(Buffer.concat([Buffer.from([2 + (offCurve[64] ^ 1) % 2]), offCurve.subarray(1, 33)])), b64(Buffer.concat([Buffer.from([5]), offCurve.subarray(1)])), b64(Buffer.alloc(65)), ""],
  };
  const names = ["maintainer", "cbase", "example", "com"];
  const rule = ["short one 123", "anchor velvet cactus orbit tulip", "correct horse battery staple", "Maintainer likes tulips", "my cbase vault orbit", "aaaaaaaaaaaaaaaaaaaaaa",
    "abcabcabcabcabcabc", "qwertyuiopasdfghjkl", "1234567890987654321", "summer2024winter2025", "xK7#mQ2$vL9@pR4", "tulip-tulip-tulip-tulip",
    // Items of the common list inside: two and some digits are weak, four are not, with something between them or without
    "Football-dragon-12", "password123456!!", "football dragon monkey master", "FootballDragonMonkeyMaster", "football dragon monkey", "This is my password",
    // the longest item from the left, inside a word too; an item cut by another character is none; three characters of the list are none
    "xfootballx superman9", "foot.ball drag.on 7", "ace.ace?bob.sam!",
    // a tie of an item and a run is a run; a longer item beats a year and a run; a longer run beats an item
    "123456 tulipwolf 9", "qwerty12 tulipwolf", "2000 tulip-wolf 1987", "123456789 tulip-wolf",
    // repetition: of an item, of two, over double letters, of a block that lies across items, until nothing changes
    "monkey monkey monkey monkey", "dragonmonkeydragonmonkey", "ttjjttjjttjjttjj", "33!33!33!33!33!33!33!", "senatorsenatorsenator", "master!!master!!dragon",
    // the whole of it on the list once letters and digits stand alone
    "p-a-s-s-w-o-r-d", "l i v e r p o o l", "\uff50\uff41\uff53\uff53\uff57\uff4f\uff52\uff44 and wolf 9", "tulip \u{f0000}\u{f0001} wolf 9q",
    // exactly eleven and exactly twelve are left
    "football-tulp-q9", "football-tulp-q9z", "\u5bc6\u7801\u5b57\u6bcd\u82b1\u6735\u6d77\u6d0b\u5c71\u8109\u6cb3\u6d41\u661f\u7a7a", "common wool harbor nine",
    // Code points are counted: 13 with 14 UTF-16 units is short, 14 in 13 graphemes is not (nothing composes q and a tilde into one)
    "zorvik umel9\ud83d\udd11", "zorvik umel9q\u0303", "zorvik umel\ud83d\udc69\u200d\ud83d\ude80"]
    .map((password) => ({ password, collapsed: collapsed(password), fault: passwordFault(password, { names }) }));
  return {
    hint: "Fixed inputs and their bytes, written by `node server/gateway/vault-device.mjs`. Every implementation reproduces them; none is edited by hand. Made-up values only.",
    vaultKey: b64(vaultKey), entryKey: b64(hkdf(vaultKey, INFO.entries)), vaultAuth: vaultAuthOf(vaultKey), known: knownKey(vaultKey),
    derivation, wraps, entries,
    fill: { recipientScalar: b64(recipientKey), publicKey: receiver.publicKey, ephemeralScalar: b64(ephemeralKey), values: fills },
    save: { values: saves }, import: { values: imports }, asides,
    fillValues, standing_sites, codes, totpSecrets, signInNames, refused,
    passwordRule: {
      names, cases: rule,
      hosts: ["cbase.example.com", "my-server.example.com:8443", "192.168.0.7", "[2001:db8::1]", "xn--bcher-kva.example"].map((host) => ({ host, parts: hostParts(new URL(`https://${host}`).hostname) })),
      lists: Object.fromEntries(Object.keys(PASSWORD_RULE.lists).map((name) => [name, { file: PASSWORD_RULE.lists[name], sha256: crypto.createHash("sha256").update(listFile(name)).digest("hex"), count: listOf(name).length }])),
    },
  };
}
function base32(raw) {
  let bits = "";
  for (const b of raw) bits += b.toString(2).padStart(8, "0");
  return (bits.match(/.{1,5}/g) ?? []).map((x) => "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"[parseInt(x.padEnd(5, "0"), 2)]).join("");
}
if (process.argv[1] === fileURLToPath(import.meta.url)) process.stdout.write(`${JSON.stringify(await vectors(), null, 1)}\n`);
