// The iPhone as the one that says yes for a connected machine (mobile/CbaseMobile/Kit/MachineApproval.swift), COMPILED and run, and judged by the
// machine's own code (machine/approval.js) and by the gateway's (server/gateway/machines.js).
//
//   (body)   the text that is signed, byte for byte as machine/approval-vectors.json says, for names with everything a name can hold
//   (sign)   a signature over it is taken by the machine: exactly these permissions, and a start only for the stop that was shown
//   (code)   the code of the machine is read, and nothing else is taken for one; the proof made from it is the machine's
//   (scan)   of several codes in the picture the one of this machine is taken, and a code of something else is none
//   (meant)  which workspace a waiting project is in, what it is called now, and that it is gone, from the person's own list
//   (reason) why the biometry is not there: too many attempts are not a missing face
//   (name)   the name of the phone is what the gateway takes, unchanged
//   (phone)  waiting, ready, and none once it was taken off; one entry per server, account and machine
//   (key)    the real key: in the enclave, for the faces enrolled now, no device passcode in its place, asked for each signature, a fresh question
//            each time that is thrown away. Read from the source: no key is made in the enclave of the computer that runs this
//   (built)  a release build has no other keys, and the secret of the code is neither kept nor sent
//
// SABOTAGES stand in `EDITS` and `KEY_EDITS`: each is built into a copy and has to be noticed, on every run.
//
// macOS only (xcrun; latch.json `onlyMacOS`). Run:  node --test web/test/ios-machine-approval.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { approvalBody, approverFits, approverMac, judge } from "../../machine/approval.js";
import { cleanName, signatureFits, validKey } from "../../server/gateway/machines.js";
import { read, replaced, runSwift, SHIMS } from "./lib/swift-run.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const V = JSON.parse(fs.readFileSync(path.join(repo, "machine", "approval-vectors.json"), "utf8"));
const APPROVAL = read("Kit", "MachineApproval.swift");
const SOURCES = {
  "Shims.swift": `${SHIMS}struct Chat: Decodable { let id: String }\n`,
  "JSONValue.swift": read("Models", "JSONValue.swift"), "DecodeHelpers.swift": read("Models", "DecodeHelpers.swift"),
  "MachineModels.swift": read("Models", "MachineModels.swift"), "MachineRules.swift": read("Models", "MachineRules.swift"),
};
const NAMES = ["Shop \"é/\\\" 𐍈\nline", "\u0000\u0001\u001f\u007f\b\t\f\r", "\u2028\u2029 a/b </script>", "👩‍👩‍👧 \u00df Ω", ""];
const PHONES = ["  My\tiPhone \u200b of\u00a0Ada  ", "e\u0301".repeat(50), "\u202eevil", "iPhone", "x".repeat(39) + " y", "\u200d\n", "🇩🇪".repeat(30)];
const CODES = [V.macs.code.text, "", "cbase-approver:2:abcd1234:" + "A".repeat(43), "cbase-approver:1:abcd1234:" + "A".repeat(42), "cbase-approver:1:abcd1234:" + "A".repeat(44), "cbase-approver:1:abcd1234:" + "A".repeat(39), "cbase-approver:1::" + "A".repeat(43),
  "cbase-approver:1:ab cd:" + "A".repeat(43), "cbase-approver:1:abcd1234:" + "+".repeat(43), "https://example.com", ` ${V.macs.code.text}`, `${V.macs.code.text}:more`];

const driver = `
import CryptoKit
import LocalAuthentication
struct From: Decodable { struct Item: Decodable { let grant, kind, ref, name: String }; let machine: String; let at: Double; let what: String; let items: [Item]?; let stopId: String? }
struct Given: Decodable { let bodies: [From]; let names, phones, codes: [String] }
let given = try JSONDecoder().decode(Given.self, from: Data(base64Encoded: "${"${GIVEN}"}")!)
func body(_ f: From) -> String {
  let at = Date(timeIntervalSince1970: f.at / 1000)
  return f.what == "start" ? MachineApproval.start(machine: f.machine, stopId: f.stopId!, at: at)
    : MachineApproval.grants(machine: f.machine, items: f.items!.map { MachineApproval.Item(grant: $0.grant, kind: $0.kind, ref: $0.ref, name: $0.name) }, at: at)
}
var out: [String: Any] = [:]
out["bodies"] = given.bodies.map(body)
out["quoted"] = given.names.map(MachineApproval.quoted)
out["phones"] = given.phones.map(MachineApproval.cleanName)
out["grants"] = (given.phones + [String(repeating: "y", count: 130)]).map(MachineApproval.grantName)
out["codes"] = given.codes.map { c in MachineApproval.code(c).map { [$0.machine, $0.secret.base64EncodedString()] } ?? [] }
// An ordinary key in memory in place of the enclave.
let keys = InjectedMachineKeys(kind: "success"), key = try keys.create(), code = MachineApproval.code(given.codes[0])!
let name = MachineApproval.cleanName(given.phones[0]), publicKey = key.publicKey.base64EncodedString()
out["public"] = publicKey; out["name"] = name; out["mac"] = MachineApproval.mac(code, publicKey: publicKey, name: name)
out["signatures"] = try await { () async throws -> [String] in
  var all: [String] = []
  for f in given.bodies { all.append(try await keys.sign(Data(body(f).utf8), with: key.handle, reason: "").base64EncodedString()) }
  return all
}()
func said(_ keys: InjectedMachineKeys) async -> String { do { _ = try await keys.sign(Data(), with: key.handle, reason: ""); return "signed" } catch let e as MachineKeyError { return "\\(e)" } catch { return "other" } }
let closing = InjectedMachineKeys(kind: "cancelled")
let changed = InjectedMachineKeys(kind: "changed"), before = try changed.create(), after = try changed.create()
func signs(_ k: NewMachineKey) async -> Bool { (try? await changed.sign(Data(), with: k.handle, reason: "")) != nil }
out["asked"] = [await said(closing), await said(closing), await said(InjectedMachineKeys(kind: "changed")), "\\(await signs(before)) \\(await signs(after))"]
let mine = given.codes[0], other = "cbase-approver:1:another1:" + String(repeating: "A", count: 43)
out["picked"] = [["https://example.com", mine], [other, mine], ["https://example.com", other], ["https://example.com", ""], []].map { MachineApproval.pick($0, machine: code.machine) ?? "-" }
let places = [MachineRules.Place(id: "w1", name: "Bakery", projects: [.init(id: "p1", name: "Shop"), .init(id: "p2", name: "Till  2")]), .init(id: "w2", name: "Lab", projects: [.init(id: "p3", name: "Shop")])]
out["meant"] = [("project", "p1", "Shop"), ("project", "p3", "Shop"), ("project", "p2", "Till 2"), ("project", "p1", "Store"), ("workspace", "w2", "Lab"), ("workspace", "w2", "Old lab"), ("project", "p9", "Shop"), ("project", "w1", "Bakery")].map { kind, ref, name in
  let m = MachineApproval.meant(MachineApproval.Item(grant: "g", kind: kind, ref: ref, name: name), places); return "\\(m.workspace)|\\(m.renamed)|\\(m.gone)"
}
out["reasons"] = [LAError.biometryLockout, .biometryNotAvailable, .biometryNotEnrolled, .passcodeNotSet].map { "\\(EnclaveMachineKeys.reading(NSError(domain: LAError.errorDomain, code: $0.rawValue)))" }

let shelf = MachineKeyShelf(file: FileManager.default.temporaryDirectory.appending(path: "keys-\\(UUID().uuidString)/machine-keys.json"))
defer { try? FileManager.default.removeItem(at: shelf.file.deletingLastPathComponent()) }
func entry(_ account: String, _ machine: String, _ approver: String) -> MachineKeyShelf.Entry { .init(account: account, machine: machine, approver: approver, handle: key.handle) }
for e in [entry("a", "m1", "old"), entry("a", "m1", "p1"), entry("b", "m1", "p2"), entry("a", "m2", "p3")] { try shelf.keep(e) }
func at(_ account: String, _ machine: String) -> String { shelf.entry(account: account, machine: machine)?.approver ?? "-" }
let kept = [at("a", "m1"), at("b", "m1"), at("a", "m2"), at("c", "m1")]
try shelf.drop(account: "a", machine: "m1")
out["shelf"] = kept + [at("a", "m1"), at("b", "m1"), "\\(try shelf.entries().count)", String(try! shelf.file.resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup!)]
try Data("broken".utf8).write(to: shelf.file)
out["unreadable"] = (try? shelf.keep(entry("a", "m1", "p1"))) == nil
func machine(_ approvers: [[String: Any]]) throws -> OwnMachine {
  let m: [String: Any] = ["id": "m1", "name": "W", "platform": [:], "version": "1", "maxChats": 2, "state": "ok", "connected": true, "lastSeenAt": 1, "createdAt": 1, "rev": 1, "grants": [], "approvers": approvers, "startApproved": false]
  return try JSONDecoder().decode(OwnMachine.self, from: JSONSerialization.data(withJSONObject: m))
}
func phone(_ approvers: [[String: Any]], _ e: MachineKeyShelf.Entry?) throws -> String {
  switch MachinePhone(try machine(approvers), e) { case .none: "none"; case .waiting: "waiting"; case .ready(let a, let h): h == key.handle ? "ready \\(a)" : "wrong key" }
}
func row(_ id: String, _ known: Bool) -> [String: Any] { ["id": id, "name": "iPhone", "known": known, "createdAt": 1] }
out["phone"] = [try phone([row("p1", true)], nil), try phone([row("p0", true), row("p1", false)], entry("a", "m1", "p1")), try phone([row("p0", false), row("p1", true)], entry("a", "m1", "p1")), try phone([row("p0", true)], entry("a", "m1", "p1"))]
print(String(data: try JSONSerialization.data(withJSONObject: out), encoding: .utf8)!)
`;
const bodies = [...V.bodies.map((b) => b.from), { machine: "abcd1234", at: 1700000000999, what: "grants", items: NAMES.map((name, i) => ({ grant: `g${i}`, kind: "project", ref: `p${i}`, name })) }];
const run = (approval) => runSwift({ ...SOURCES, "MachineApproval.swift": approval.replaceAll("#if DEBUG", "#if true") }, driver.replace("${GIVEN}", () => Buffer.from(JSON.stringify({ bodies, names: NAMES, phones: PHONES, codes: CODES })).toString("base64")));

const CHECKS = {
  body(o) {
    assert.deepEqual(o.bodies.slice(0, 2), V.bodies.map((b) => b.body));
    assert.deepEqual(o.bodies, bodies.map(approvalBody));
    assert.deepEqual(o.quoted, NAMES.map((n) => JSON.stringify(n)));
  },
  sign(o) {
    assert.ok(validKey(o.public), "the gateway takes the key");
    const here = { ...V.here, approvers: [{ id: "phone-1", publicKey: o.public }] };
    const said = (i) => judge({ approver: "phone-1", body: o.bodies[i], signature: o.signatures[i] }, here);
    assert.deepEqual(said(0), { grants: ["grant-1", "grant-2"], start: false, refused: null });
    assert.deepEqual(said(1), { grants: [], start: true, refused: null });
    for (const [i, body] of o.bodies.entries()) {
      assert.ok(signatureFits(o.public, body, o.signatures[i]), "the gateway takes the signature");
      assert.equal(signatureFits(o.public, body.replace("abcd1234", "abcd1235"), o.signatures[i]), false);
    }
    assert.deepEqual(o.asked, ["cancelled", "signed", "changed", "false true"]);
  },
  scan(o) {
    const other = `cbase-approver:1:another1:${"A".repeat(43)}`;
    assert.deepEqual(o.picked, [CODES[0], CODES[0], other, "-", "-"]);
  },
  meant(o) {
    assert.deepEqual(o.meant, ["Bakery||false", "Lab||false", "Bakery||false", "Bakery|Shop|false", "||false", "|Lab|false", "||true", "||true"]);
  },
  reason(o) {
    assert.deepEqual(o.reasons, ["locked", "unavailable", "unavailable", "unavailable"]);
  },
  code(o) {
    assert.deepEqual(o.codes, [[V.macs.code.machine, V.macs.secret], ...CODES.slice(1).map(() => [])]);
    const secret = Buffer.from(V.macs.secret, "base64");
    assert.equal(o.mac, approverMac(secret, { machine: "abcd1234", publicKey: o.public, name: o.name }));
    assert.ok(approverFits(secret, { machine: "abcd1234", publicKey: o.public, name: o.name, mac: o.mac }));
    assert.equal(approverFits(crypto.randomBytes(32), { machine: "abcd1234", publicKey: o.public, name: o.name, mac: o.mac }), false);
  },
  name(o) {
    assert.deepEqual(o.phones, PHONES.map(cleanName));
    assert.deepEqual(o.phones, o.phones.map(cleanName), "the gateway leaves it as it is");
    // The name of a permission is made the same way, only longer; the whole way through the gateway: ios-machines-whole.test.mjs.
    assert.deepEqual(o.grants.slice(0, -1).map((g) => [...g].slice(0, 40).join("").trim()), o.phones);
    assert.equal(o.grants.at(-1).length, 120);
  },
  phone(o) {
    assert.deepEqual(o.shelf, ["p1", "p2", "p3", "-", "-", "p2", "2", "true"]);
    assert.equal(o.unreadable, true, "what cannot be read is not written over");
    assert.deepEqual(o.phone, ["none", "waiting", "ready p1", "none"]);
  },
};
/** [check, what stands there, what stands there instead] */
const EDITS = [
  ["body", `out += "\\\\\\\\"`, `out += "\\\\"`],
  ["body", `"\\\\u%04x"`, `"\\\\u%04X"`],
  ["body", `\\"kind\\":\\(quoted($0.kind)),\\"ref\\":\\(quoted($0.ref))`, `\\"ref\\":\\(quoted($0.ref)),\\"kind\\":\\(quoted($0.kind))`],
  ["body", ".rounded(.down)) }\n    /// A text", ".rounded(.down)) / 1000 * 1000 }\n    /// A text"],
  ["sign", "return try P256.Signing.PrivateKey(rawRepresentation: handle).signature(for: bytes).derRepresentation", "return try P256.Signing.PrivateKey(rawRepresentation: handle).signature(for: bytes).rawRepresentation"],
  ["sign", "key.rawRepresentation, publicKey: key.publicKey.x963Representation", "key.rawRepresentation, publicKey: key.publicKey.rawRepresentation"],
  ["code", "parts.count == 4, ", "parts.count >= 4, "],
  ["code", `parts[1] == "1", `, ""],
  ["code", "secret.count == 32 else", "secret.count > 0 else"],
  ["code", "\\(publicKey)\\n\\(name)", "\\(name)\\n\\(publicKey)"],
  ["scan", "codes.first { code($0)?.machine == machine } ?? codes.first", "codes.first"],
  ["scan", "texts.filter { code($0) != nil }", "texts"],
  ["meant", 'whole ? "" : home.name', '""'],
  ["meant", 'grantName(known) == item.name ? "" : known', 'known == item.name ? "" : known'],
  ["meant", "else { return Meant(gone: true) }", "else { return Meant() }"],
  ["reason", "case .biometryLockout: .locked", "case .biometryLockout: .unavailable"],
  ["name", ".precomposedStringWithCanonicalMapping", ""],
  ["name", " || p.generalCategory == .format", ""],
  ["name", "out.prefix(max)", "out.prefix(max + 1)"],
  ["phone", "self = mine.known ? ", "self = true ? "],
  ["phone", "$0.account != account || $0.machine != machine", "$0.machine != machine"],
  ["phone", "values.isExcludedFromBackup = true", ""],
  ["phone", "return try JSONDecoder().decode([Entry].self, from: Data(contentsOf: file))", "return (try? JSONDecoder().decode([Entry].self, from: Data(contentsOf: file))) ?? []"],
];

test("iPhone approval: what is signed, what is read from the code, what is kept", async (t) => {
  const said = run(APPROVAL);
  for (const [name, check] of Object.entries(CHECKS)) await t.test(name, () => check(said));
});

test("iPhone approval: every sabotage is noticed by its check", () => {
  for (const [name, old, fresh] of EDITS) {
    let said = null;
    const edited = replaced(APPROVAL, [old, fresh]);
    try { said = run(edited); } catch (e) { if (/does not compile/.test(e.message)) throw e; }
    if (said) assert.throws(() => CHECKS[name](said), undefined, `unnoticed (${name}): ${old}`);
  }
});

// ── The real key, read from the source ───────────────────────────────────────────────────────────────────────────────────────
const code = (text) => text.replace(/^\s*\/\/.*$/gm, "");
const KEY = {
  "in the enclave, never a key of its own": (s) => /SecureEnclave\.P256\.Signing\.PrivateKey\(accessControl: Self\.access\(\)\)/.test(s) && !/[^.]P256\.Signing\.PrivateKey\(/.test(s),
  "for the faces enrolled now, and nothing in their place": (s) => /\[\.privateKeyUsage, \.biometryCurrentSet\]/.test(s) && !/devicePasscode|userPresence|biometryAny|\.deviceOwnerAuthentication\b/.test(s) && /localizedFallbackTitle = ""/.test(s),
  "only on this device, only with a passcode set": (s) => /kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly/.test(s),
  "why there is no biometry is read, not guessed": (s) => /canEvaluatePolicy\(\.deviceOwnerAuthenticationWithBiometrics, error: &error\) \{ return nil \}\n\s*return error\.map\(Self\.reading\)/.test(s) && /func create\([^\n]*\{\n\s*if let hindrance \{ throw hindrance \}/.test(s),
  "asked before each signature": (s) => /func sign\([^\n]*\{\n\s*let context = LAContext\(\)\n[\s\S]*touchIDAuthenticationAllowableReuseDuration = 0[\s\S]*defer \{ context\.invalidate\(\) \}\n\s*do \{ try await context\.evaluateAccessControl\(Self\.access\(\), operation: \.useKeySign, localizedReason: reason\) \}/.test(s),
};
const KEY_EDITS = [
  ["why there is no biometry is read, not guessed", "return error.map(Self.reading) ?? .unavailable", "return .unavailable"],
  ["why there is no biometry is read, not guessed", "if let hindrance { throw hindrance }", "if hindrance != nil { throw MachineKeyError.unavailable }"],
  ["in the enclave, never a key of its own", "try SecureEnclave.P256.Signing.PrivateKey(accessControl: Self.access())", "try P256.Signing.PrivateKey()"],
  ["for the faces enrolled now, and nothing in their place", ".biometryCurrentSet]", ".biometryAny]"],
  ["for the faces enrolled now, and nothing in their place", ".biometryCurrentSet]", ".biometryCurrentSet, .or, .devicePasscode]"],
  ["for the faces enrolled now, and nothing in their place", 'context.localizedFallbackTitle = ""', ""],
  ["only on this device, only with a passcode set", "kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly", "kSecAttrAccessibleAfterFirstUnlock"],
  ["asked before each signature", "touchIDAuthenticationAllowableReuseDuration = 0", "touchIDAuthenticationAllowableReuseDuration = 300"],
  ["asked before each signature", "defer { context.invalidate() }", ""],
];
const enclave = code(APPROVAL.slice(APPROVAL.indexOf("struct EnclaveMachineKeys"), APPROVAL.indexOf("// ── What this iPhone keeps")));

test("iPhone approval: the real key", () => {
  for (const [name, holds] of Object.entries(KEY)) assert.ok(holds(enclave), name);
  for (const [name, old, fresh] of KEY_EDITS) assert.equal(KEY[name](replaced(enclave, [old, fresh])), false, `unnoticed (${name}): ${old}`);
});

test("iPhone approval: no other keys in a release build, and the secret stays in the code", () => {
  const debug = [...APPROVAL.matchAll(/#if DEBUG\n([\s\S]*?)#endif/g)].map((m) => m[1]).join("\n");
  assert.equal(APPROVAL.split("InjectedMachineKeys").length, debug.split("InjectedMachineKeys").length + 1, "only the head of the file names them outside");
  assert.doesNotMatch(APPROVAL.slice(APPROVAL.indexOf("struct MachineKeyShelf"), APPROVAL.indexOf("enum MachinePhone")), /secret/i);
  assert.doesNotMatch(read("Models", "MachineModels.swift"), /secret\s*:(?!\s*Bool\b)/); // that a file holds secrets may be said
});
