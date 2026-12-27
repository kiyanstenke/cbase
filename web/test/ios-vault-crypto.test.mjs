// The cryptography of the iOS app for the sign-in and the password vault (mobile/CbaseMobile/Models/{SignInCrypto,VaultCrypto,PasswordRule,
// VaultMemory}.swift), COMPILED and run against the contract's vectors (server/gateway/vault-vectors.json): what the phone writes, the web
// client, the desktop app and the gateway can read, and the other way round.
//   (1) derivation, vault key, wraps, entries, passwords set aside, sealed values, offers to save, codes, pasted secrets, names, host names, the password rule: the same bytes
//   (2) what a device refuses: salts and rounds outside the agreed limits, keys that are no point of the curve, foreign bound data
//   (3) the names, numbers and info strings are the sheet's; the two lists in the app are the files the vectors name, byte for byte
//   (4) what a device remembers: the verdicts, one memory per server and account, "forget" for one server only
//   (5) a secret pasted as an address (otpauth), and the suggestion: drawn from the whole list only
//
// Sabotages: each line of `EDITS` is applied to the source, and the run then has to say something else.
//
// macOS only (xcrun; latch.json `onlyMacOS`). Run:  node --test web/test/ios-vault-crypto.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as C from "../../server/gateway/vault-contract.js";
import { collapsed, listOf } from "../../server/gateway/vault-device.mjs";
import { read, replaced, runSwift } from "./lib/swift-run.mjs";

const gateway = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "server", "gateway");
const models = path.resolve(gateway, "..", "..", "mobile", "CbaseMobile", "Models");
const V = JSON.parse(fs.readFileSync(path.join(gateway, "vault-vectors.json"), "utf8"));
const FILES = ["SignInCrypto.swift", "VaultCrypto.swift", "PasswordRule.swift", "VaultMemory.swift"];
const SOURCES = Object.fromEntries(FILES.map((f) => [f, read("Models", f)]));

/** Beside the cases of the vectors: common passwords, years and rows in many orders, held against the reference device. */
const COMMON = listOf("common");
const MORE = [...Array.from({ length: 200 }, (_, i) => {
  const item = (n) => COMMON[(i * 7919 + n * 104729) % COMMON.length];
  return [`${item(1)}${1950 + (i % 90)}${item(1)}2001`, `${item(1)}-${item(2)}-${item(1)}!`, `Qwerty${item(3)}asdf${i}`, `${item(4)}${item(4).toUpperCase()}é${item(5)}`][i % 4];
})];
// The rounds are what makes this slow: the edits compute one derivation, the honest run all of them.
const driver = (rounds) => `
import CryptoKit
struct Vectors: Decodable {
  struct Derivation: Decodable { let password, salt: String; let iterations: Double }
  struct Wrap: Decodable { let kind, userId, wrapId, input, nonce, cipher: String; let keyGen: Int }
  struct Entry: Decodable { let secret: VaultSecret; let userId, entryId, username, nonce, cipher: String; let keyGen, rev: Int; let sites: [String] }
  struct Value: Decodable { struct V: Decodable { let username, password, code: String? }; let value: V; let grantId, nonce, origin, entryId, gcmNonce: String }
  struct Fill: Decodable { let recipientScalar, publicKey, ephemeralScalar: String; let values: [Value] }
  struct Code: Decodable { let secret, algorithm: String; let digits, period: Int; let at: Double }
  struct Pasted: Decodable { let pasted: String }
  struct Typed: Decodable { let typed: String }
  struct Kdf: Decodable { let salt: String; let iterations: Double }
  struct Refused: Decodable { let kdf: [Kdf]; let publicKeys: [String] }
  struct Rule: Decodable { struct Case: Decodable { let password: String }; struct Host: Decodable { let host: String }; let names: [String]; let cases: [Case]; let hosts: [Host] }
  struct Aside: Decodable { let password, userId, id, origin, nonce, cipher: String; let keyGen: Int; let kind: VaultAsideBinding.Kind; let entryId: String? }
  struct Offer: Decodable { let value: VaultPassword; let offerId, origin, username, sealed: String }
  struct Save: Decodable { let values: [Offer] }
  let asides: [Aside]; let save: Save
  let vaultKey: String; let derivation: [Derivation]; let wraps: [Wrap]; let entries: [Entry]; let fill: Fill; let codes: [Code]
  let totpSecrets: [Pasted]; let signInNames: [Typed]; let refused: Refused; let passwordRule: Rule
}
let v = try JSONDecoder().decode(Vectors.self, from: Data(contentsOf: URL(fileURLWithPath: ${JSON.stringify(path.join(gateway, "vault-vectors.json"))})))
func raw(_ t: String) -> Data { Base64URL.bytes(t)! }
var out: [String: Any] = [:]
func attempt<T>(_ f: () throws -> T) -> Any { (try? f()).map { $0 as Any } ?? "refused" }

let derived = v.derivation.prefix(${rounds}).map { d -> [String] in
  let p = SignInParameters(salt: d.salt, iterations: d.iterations)!, k = PasswordKeys(password: d.password, parameters: p)
  return [PasswordKeys.master(password: d.password, parameters: p).base64URL, k.proof, k.kek.base64URL]
}
out["derivation"] = derived
let vault = OpenVault(vaultKey: SymmetricKey(data: raw(v.vaultKey)), userId: v.entries[0].userId, keyGen: 1)
out["vault"] = [vault.entryKey.base64URL, vault.auth]
out["wraps"] = try v.wraps.map { w -> [String] in
  let bound = VaultWrapBinding(kind: .init(rawValue: w.kind)!, userId: w.userId, wrapId: w.wrapId, keyGen: w.keyGen)
  let way = w.kind == "password" ? PasswordKeys(password: v.derivation[0].password, parameters: SignInParameters(salt: v.derivation[0].salt, iterations: v.derivation[0].iterations)!).kek
    : vaultHKDF(SymmetricKey(data: raw(w.input)), w.kind == "device" ? VaultContract.Info.deviceWrap : VaultContract.Info.passkeyWrap)
  let other = VaultWrapBinding(kind: bound.kind, userId: w.userId, wrapId: w.wrapId, keyGen: w.keyGen + 1)
  return [way.base64URL, String(decoding: try bound.bound, as: UTF8.self), try bound.seal(vault.vaultKey, with: way, nonce: raw(w.nonce)),
    try bound.open(w.cipher, with: way).base64URL, attempt { try other.open(w.cipher, with: way).base64URL } as! String]
}
out["entries"] = try v.entries.map { e -> [String] in
  let bound = vault.binding(e.entryId, rev: e.rev, sites: e.sites, username: e.username)
  let foreign = [vault.binding(e.entryId, rev: e.rev + 1, sites: e.sites, username: e.username), vault.binding(e.entryId, rev: e.rev, sites: ["https://other.example"], username: e.username),
    vault.binding(e.entryId, rev: e.rev, sites: e.sites, username: e.username.precomposedStringWithCanonicalMapping + "x")]
  return [String(decoding: try bound.bound, as: UTF8.self), Base64URL.text(VaultCrypto.padded(e.secret.json)), try vault.seal(e.secret, as: bound, nonce: raw(e.nonce)),
    try vault.open(e.cipher, as: bound).json, foreign.map { b in attempt { try vault.open(e.cipher, as: b).json } as! String }.joined(separator: ",")]
}
out["fills"] = try v.fill.values.map { f in
  let json = f.value.code.map { VaultFill.json(code: $0) } ?? VaultFill.json(username: f.value.username, password: f.value.password)
  return try VaultFill(grantId: f.grantId, nonce: f.nonce, origin: f.origin, entryId: f.entryId)
    .seal(json, to: v.fill.publicKey, ephemeral: P256.KeyAgreement.PrivateKey(rawRepresentation: raw(v.fill.ephemeralScalar)), gcmNonce: raw(f.gcmNonce))
}
out["asides"] = try v.asides.map { a -> [String] in
  let bound = VaultAsideBinding(userId: a.userId, id: a.id, keyGen: a.keyGen, kind: a.kind, origin: a.origin, entryId: a.entryId)
  let foreign = [VaultAsideBinding(userId: a.userId, id: a.id, keyGen: a.keyGen + 1, kind: a.kind, origin: a.origin, entryId: a.entryId), VaultAsideBinding(userId: a.userId, id: a.id, keyGen: a.keyGen, kind: a.kind == .new ? .former : .new, origin: a.origin, entryId: a.entryId),
    VaultAsideBinding(userId: a.userId, id: a.id, keyGen: a.keyGen, kind: a.kind, origin: a.origin, entryId: a.id)]
  return [String(decoding: try bound.bound, as: UTF8.self), try vault.seal(VaultPassword(a.password), as: bound, nonce: raw(a.nonce)), try vault.open(a.cipher, as: bound).password,
    foreign.map { b in attempt { try vault.open(a.cipher, as: b).password } as! String }.joined(separator: ",")]
}
let offered = VaultSaveOffer(own: try P256.KeyAgreement.PrivateKey(rawRepresentation: raw(v.fill.recipientScalar)))
out["offerKey"] = offered.publicKey
out["offers"] = try v.save.values.map { o -> [String] in
  let others = [(o.offerId + "x", o.origin, o.username), (o.offerId, "https://other.example", o.username), (o.offerId, o.origin, o.username + "x")].map { b in attempt { try offered.open(o.sealed, offerId: b.0, origin: b.1, username: b.2).password } as! String }
  return [try offered.open(o.sealed, offerId: o.offerId, origin: o.origin, username: o.username).password, (others + [attempt { try VaultSaveOffer().open(o.sealed, offerId: o.offerId, origin: o.origin, username: o.username).password } as! String]).joined(separator: ",")]
}
let head = v.save.values[0], rest = raw(String(head.sealed.dropFirst(3))).dropFirst(65)
out["offersRefused"] = (v.refused.publicKeys.map { "v1." + Base64URL.text((Base64URL.bytes($0) ?? Data()) + rest) } + ["", "v1.", "v1.AAAA"]).map { s in attempt { try offered.open(s, offerId: head.offerId, origin: head.origin, username: head.username).password } as! String == "refused" }
out["codes"] = v.codes.map { VaultTotp(secret: $0.secret, algorithm: $0.algorithm, digits: $0.digits, period: $0.period).code(at: $0.at) ?? "none" }
out["totpSecrets"] = v.totpSecrets.map { VaultTotp.stored($0.pasted) ?? "none" }
out["names"] = v.signInNames.map { SignInName.canonical($0.typed) }
out["refusedKdf"] = v.refused.kdf.map { SignInParameters(salt: $0.salt, iterations: $0.iterations) == nil }
out["refusedKeys"] = v.refused.publicKeys.map { VaultFill.publicKey($0) == nil }
func list(_ name: String) throws -> String { try String(contentsOf: URL(fileURLWithPath: ${JSON.stringify(models)}).appendingPathComponent(name + ".txt"), encoding: .utf8) }
let rule = PasswordRule(words: try list(PasswordRule.wordsFile), common: try list(PasswordRule.commonFile))
out["rule"] = v.passwordRule.cases.map { [rule.collapsed($0.password), rule.fault($0.password, names: v.passwordRule.names)?.rawValue ?? "good"] }
out["more"] = try JSONDecoder().decode([String].self, from: Data(${JSON.stringify(JSON.stringify(MORE))}.utf8)).map { rule.collapsed($0) }
out["hosts"] = v.passwordRule.hosts.map { PasswordRule.hostParts(URL(string: "https://" + $0.host)!.host!) }
let suggested = (0..<50).map { _ in rule.suggestion(names: v.passwordRule.names)! }
out["suggestions"] = [Set(suggested).count, suggested.filter { $0.split(separator: " ").count == 5 && rule.fault($0, names: v.passwordRule.names) == nil }.count]
out["shortList"] = PasswordRule(words: String(repeating: "anchor\\nvelvet\\n", count: 5000), common: "").suggestion() ?? "none"

let good = "otpauth://totp/Shop:ada?secret=gezdgnbvgy3tqojq&issuer=Shop"
out["pasted"] = [good, good + "&algorithm=SHA256&digits=8&period=60", "gezd gnbv gy3t qojq", "otpauth://hotp/Shop:ada?secret=gezdgnbvgy3tqojq&counter=1", good + "&digits=5", good + "&period=5",
  good + "&secret=GEZDGNBV", "otpauth://totp/Shop", good + "&algorithm=MD5", "https://shop.example.com"].map { text -> String in
  VaultTotp.pasted(text).map { "\\($0.secret) \\($0.algorithm) \\($0.digits) \\($0.period)" } ?? "none" }
out["address"] = VaultTotp.pasted(VaultTotp(secret: "GEZDGNBVGY3TQOJQ", algorithm: "SHA512", digits: 7, period: 45).address(label: "ada & co", issuer: "shop.example.com")).map { "\\($0.secret) \\($0.algorithm) \\($0.digits) \\($0.period)" } ?? "none"
out["spelling"] = [Base64URL.bytes("EBESExQVFhcYGRobHB0eHw") != nil, Base64URL.bytes("EBESExQVFhcYGRobHB0eHx") == nil, Base64URL.bytes("") == nil]
out["same"] = [samePassword("Caf\\u{e9} \\u{fb01}", "Cafe\\u{301} fi"), samePassword("a", "a ")]

let seen = VaultSeen(epoch: "e", keyGen: 2, revision: 10)
out["verdicts"] = [(seen, nil), (seen, seen), (VaultSeen(epoch: "e", keyGen: 3, revision: 11), seen), (nil, seen), (VaultSeen(epoch: "f", keyGen: 1, revision: 1), seen), (VaultSeen(epoch: "e", keyGen: 1, revision: 99), seen),
  (VaultSeen(epoch: "e", keyGen: 2, revision: 9), seen), (nil, nil)].map { "\\(VaultVerdict.of($0.0, seen: $0.1))" }
// In the folder of this run, which goes with it.
let suite = CommandLine.arguments[0] + "-memory", shelf = UserDefaults(suiteName: suite)!
shelf.removePersistentDomain(forName: suite)
let one = VaultMemory(server: "https://One.example/", store: shelf), plain = VaultMemory(server: "http://one.example", store: shelf), two = VaultMemory(server: "https://one.example.net", store: shelf)
one.rememberProof(" Ada\\n"); two.rememberProof("ada"); one.remember(seen, "u"); two.remember(seen, "u"); one.rememberDeviceWrap("w", "u"); one.remember(seen, "gone"); one.remember(nil, "gone")
one.rememberStanding("e1", code: true, "u"); one.rememberStanding("e2", code: false, "u"); one.rememberStanding("e1", code: nil, "u"); two.rememberStanding("e1", code: true, "u")
out["standing"] = [one.standing("u") == ["e2": false], plain.standing("u") == ["e2": false], one.standing("v").isEmpty]
out["memory"] = [plain.signsInByProof("ADA"), one.signsInByProof("bob"), one.seen("u") == seen, one.seen("v") == nil, one.seen("gone") == nil, one.deviceWrap("u") == "w", two.deviceWrap("u") == nil]
// What is known of the key: kept over a list of the same key, gone with another one, taken from a memory of before without it.
let mark = OpenVault(vaultKey: SymmetricKey(data: raw(v.vaultKey)), userId: "u", keyGen: 2).mark
one.remember(VaultSeen(epoch: "e", keyGen: 2, revision: 10, key: mark), "k"); one.remember(VaultSeen(epoch: "e", keyGen: 2, revision: 11), "k")
let kept = one.seen("k")
one.remember(VaultSeen(epoch: "e", keyGen: 3, revision: 12), "k"); let newKey = one.seen("k")?.key
one.remember(kept, "k"); one.remember(VaultSeen(epoch: "f", keyGen: 2, revision: 1), "k"); let newEpoch = one.seen("k")?.key
out["mark"] = [mark, kept?.key ?? "none", String(kept?.revision ?? 0), newKey ?? "none", newEpoch ?? "none", try JSONDecoder().decode(VaultSeen.self, from: Data(#"{"epoch":"e","keyGen":2,"revision":10}"#.utf8)) == seen ? "from before" : "lost"]
one.remember(nil, "k")
out["marks"] = [Data(0..<32), raw(v.vaultKey)].map { OpenVault(vaultKey: SymmetricKey(data: $0), userId: "u", keyGen: 1).mark }
one.rememberSignIn(" Ada\\n")
out["name"] = [plain.signedInAs ?? "none", two.signedInAs ?? "none"]
out["servers"] = ["https://One.example:443/", "http://one.example:80", "http://one.example:443", "https://one.example:8443"].map(VaultMemory.server)
out["forgotten"] = one.forget()
out["after"] = [one.signsInByProof("ada"), one.seen("u") == nil, one.deviceWrap("u") == nil, two.signsInByProof("ada"), two.seen("u") == seen, one.signedInAs == nil, one.standing("u").isEmpty, two.standing("u") == ["e1": true]]
shelf.removePersistentDomain(forName: suite)
print(String(data: try JSONSerialization.data(withJSONObject: out), encoding: .utf8)!)
`;

const none = (x) => x ?? "none";
const expected = (rounds) => ({
  derivation: V.derivation.slice(0, rounds).map((d) => [d.master, d.proof, d.kek]),
  vault: [V.entryKey, V.vaultAuth],
  wraps: V.wraps.map((w) => [w.wayKey, w.bound, w.cipher, V.vaultKey, "refused"]),
  entries: V.entries.map((e) => [e.bound, e.plaintext, e.cipher, JSON.stringify(e.secret), "refused,refused,refused"]),
  fills: V.fill.values.map((f) => f.sealed),
  asides: V.asides.map((a) => [a.bound, a.cipher, a.password, "refused,refused,refused"]),
  offerKey: V.fill.publicKey,
  offers: V.save.values.map((f) => [f.value.password, "refused,refused,refused,refused"]),
  offersRefused: [...V.refused.publicKeys, 1, 2, 3].map(() => true),
  codes: V.codes.map((c) => c.code),
  totpSecrets: V.totpSecrets.map((t) => none(t.secret)),
  names: V.signInNames.map((n) => n.name),
  refusedKdf: V.refused.kdf.map(() => true),
  refusedKeys: V.refused.publicKeys.map(() => true),
  rule: V.passwordRule.cases.map((c) => [c.collapsed, c.fault ?? "good"]),
  more: MORE.map((p) => collapsed(p)),
  hosts: V.passwordRule.hosts.map((h) => h.parts),
  suggestions: [50, 50],
  shortList: "none",
  pasted: ["GEZDGNBVGY3TQOJQ SHA1 6 30", "GEZDGNBVGY3TQOJQ SHA256 8 60", "GEZDGNBVGY3TQOJQ SHA1 6 30", ...Array(7).fill("none")],
  address: "GEZDGNBVGY3TQOJQ SHA512 7 45",
  spelling: [true, true, true],
  same: [true, false],
  verdicts: ["fine", "fine", "fine", "gone", "otherEpoch", "olderKey", "olderRevision", "fine"],
  memory: [true, false, true, true, true, true, true],
  servers: ["one.example", "one.example", "one.example", "one.example"],
  standing: [true, true, true],
  forgotten: ["one.example|u"],
  after: [false, true, true, true, true, true, true, true],
  // As every client computes it (server/gateway/README.md, "What a device remembers").
  mark: [V.known, V.known, "11", "none", "none", "from before"],
  // Computed by another program, too: the bytes 00 to 1f, and the vault key of the vectors.
  marks: ["7ZwLgIaTYWQkO2cXzZj6whfTnLkSbuIaj9tjSejy0G4", "jX8n6TYGgN8-aHLl_xPZdihmwlQAtNUcCCpRVWQS1DM"],
  name: ["ada", "none"],
});

test("(1)(2)(4)(5) the phone computes the vectors, refuses what a device has to refuse, and remembers per server", () => {
  const got = runSwift(SOURCES, driver(V.derivation.length)), want = expected(V.derivation.length);
  for (const key of Object.keys(want)) assert.deepEqual(got[key], want[key], key);
  assert.deepEqual(Object.keys(got).sort(), Object.keys(want).sort());
});

test("(3) the sheet's names, numbers and lists", () => {
  const all = Object.values(SOURCES).join("\n").replace(/^\s*\/\/.*$/gm, "");
  // An import is the desktop app's: a phone reads no browser and has no use for its key.
  assert.ok(!all.includes(C.INFO.import));
  for (const info of Object.entries(C.INFO).flatMap(([kind, info]) => (kind === "import" ? [] : [info]))) assert.equal(all.split(`"${info}"`).length, 2, `${info} stands exactly once`);
  const number = (name) => {
    const m = new RegExp(`static let ${name} = ([0-9_ *]+)`).exec(all);
    assert.ok(m, `${name} is gone`);
    return m[1].replaceAll("_", "").split("*").reduce((a, b) => a * Number(b), 1);
  };
  const { KDF, FORMAT, PASSWORD_RULE: R, LIMITS } = C;
  for (const [name, value] of Object.entries({ legacy: KDF.legacy, scheme: KDF.scheme, saltBytes: KDF.saltBytes, proofBytes: KDF.proofBytes, iterations: KDF.iterations, minIterations: KDF.minIterations, maxIterations: KDF.maxIterations,
    keyBytes: FORMAT.keyBytes, padTo: FORMAT.padTo, publicKeyBytes: FORMAT.publicKeyBytes, minLength: R.minLength, minCollapsed: R.minCollapsed, nameLength: R.nameLength, runLength: R.runLength, itemLength: R.itemLength,
    itemWeight: R.itemWeight, suggestedWords: R.words, wordCount: R.wordCount })) assert.equal(number(name), value, name);
  const limits = /enum Limits \{([\s\S]*?)\n    \}/.exec(SOURCES["VaultCrypto.swift"])[1];
  const inApp = [...limits.matchAll(/static let (\w+) = ([0-9_ *]+)/g)].map(([, name, n]) => [name, n.replaceAll("_", "").split("*").reduce((a, b) => a * Number(b), 1)]);
  assert.ok(inApp.length >= 9);
  for (const [name, n] of inApp) assert.equal(n, LIMITS[name], `limit ${name}`);
  assert.match(all, new RegExp(`vaultHeader = "${C.VAULT_HEADER}"`, "i"));
  for (const [name, { file, sha256 }] of Object.entries(V.passwordRule.lists)) {
    assert.equal(crypto.createHash("sha256").update(fs.readFileSync(path.join(models, file))).digest("hex"), sha256, `${name}: copy server/gateway/${file} into mobile/CbaseMobile/Models/`);
  }
  assert.ok(fs.readFileSync(path.join(models, "vault-lists-NOTICE.txt"), "utf8").includes("Daniel Miessler"), "a client that ships the lists ships their notice");
});

const EDITS = [
  ["SignInCrypto.swift", ["Data(password.precomposedStringWithCompatibilityMapping.utf8)", "Data(password.precomposedStringWithCanonicalMapping.utf8)"], 4],
  ["SignInCrypto.swift", ["iterations >= Double(SignInContract.minIterations),", "iterations >= 1,"]],
  ["SignInCrypto.swift", ["self.text(raw) == text, ", ""]],
  ["SignInCrypto.swift", ["return String(name).lowercased()", "return String(name)"]],
  ["VaultCrypto.swift", ["$0.utf16.lexicographicallyPrecedes($1.utf16)", "$1.utf16.lexicographicallyPrecedes($0.utf16)"]],
  ["VaultCrypto.swift", ["String(keyGen), String(rev), sorted", "String(rev), String(keyGen), sorted"]],
  ["VaultCrypto.swift", ["salt: mine + recipient.x963Representation", "salt: recipient.x963Representation + mine"]],
  ["VaultCrypto.swift", ["VaultContract.Info.save.utf8", "VaultContract.Info.fill.utf8"]],
  ["VaultCrypto.swift", ["String(keyGen), kind.rawValue, origin", "String(keyGen), origin"]],
  ["VaultCrypto.swift", ["entryId ?? \"-\"", "entryId ?? \"\""]],
  ["VaultCrypto.swift", ["guard given.updateValue(item.value ?? \"\", forKey: item.name.lowercased()) == nil else { return nil }", "given[item.name.lowercased()] = item.value ?? \"\""]],
  ["PasswordRule.swift", ["run >= length", "run > length"]],
  ["PasswordRule.swift", ["while before != out {", "if before != out {"]],
  ["PasswordRule.swift", ["unicodeScalars.count < Self.minLength", "count < Self.minLength"]],
  ["PasswordRule.swift", ["found.firstIndex(of: name)!", "found.count - 1"]],
  ["PasswordRule.swift", ["guard Set(words).count >= Self.wordCount else { return nil }", "guard !words.isEmpty else { return nil }"]],
  ["VaultCrypto.swift", ["cbase/vault/known/v1", "cbase/vault/known/v2"]],
  ["VaultMemory.swift", ["{ seen?.key = known.key }", "{}"]],
  ["VaultMemory.swift", [", known.keyGen == now.keyGen {", " {"]],
  ["VaultMemory.swift", ["let known = self.seen(userId), known.epoch == now.epoch,", "let known = self.seen(userId),"]],
  ["VaultMemory.swift", ["let mine = { (key: String) in key.hasPrefix(server + \"|\") }\n        rememberSignIn(nil)", "let mine = { (key: String) in key.hasPrefix(server + \"|\") }"]],
  ["VaultMemory.swift", ["if now.keyGen < seen.keyGen { return .olderKey }", ""]],
  ["VaultMemory.swift", ["if now.epoch != seen.epoch { return .otherEpoch }", ""]],
  ["VaultMemory.swift", ["URL(string: address)?.host?.lowercased() ?? ", ""]],
  ["VaultMemory.swift", ["Self.wrapKey, Self.standingKey]", "Self.wrapKey]"]],
  ["VaultMemory.swift", ["key.hasPrefix(server + \"|\")", "key.hasPrefix(server)"]],
];
for (const [file, edit, rounds = 1] of EDITS) {
  test(`counter-test: ${edit[0].slice(0, 60)} → ${edit[1].slice(0, 40) || "(gone)"}`, () => {
    let got;
    try { got = runSwift({ ...SOURCES, [file]: replaced(SOURCES[file], edit) }, driver(rounds)); } catch (e) { if (/anchor not|does not compile/.test(e.message)) throw e; return; }
    assert.notDeepEqual(got, expected(rounds));
  });
}
