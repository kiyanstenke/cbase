// The iOS app's half of the sign-in and vault contract beside the bytes: the bodies it sends, the answers it reads, the words it has for codes and
// log rows, and what it makes of a typed website. COMPILED out of the app and held against the sheet (server/gateway/vault-contract.js).
//   (1) every body has exactly the keys of its route, for a server with and one without the proof
//   (2) an answer with exactly the keys of the sheet is read; the app names no key the sheet does not have
//   (3) every refusal has a sentence of its own, also those the gateway sends in front of the sheet's routes
//   (4) every kind of the log and every outcome has a word; every state of the password wrap is known
//   (5) a typed website becomes the origin a browser names (`new URL(…).origin`), anything else is refused
//   (6) the export: quotes, commas and line breaks survive
//
// Sabotages at the end (`EDITS`), each compiled in.
//
// macOS only (xcrun; latch.json `onlyMacOS`). Run:  node --test web/test/ios-vault-binding.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import * as C from "../../server/gateway/vault-contract.js";
import * as A from "../../server/gateway/administration-contract.js";
import { FRONT_CODES } from "./lib/gateway-codes.mjs";
import { cut, read, replaced, runSwift } from "./lib/swift-run.mjs";

const VECTORS = JSON.parse(fs.readFileSync(new URL("../../server/gateway/vault-vectors.json", import.meta.url), "utf8"));
const routeOf = (id) => C.ROUTES.find((r) => r.id === id);
const all = (r) => [...r.body, ...r.optional];
const ASIDE = read("Models", "VaultAside.swift");
const MANAGEMENT = read("Settings", "VaultManagement.swift"), STORE = read("Models", "VaultStore.swift"), CLIENT = read("Models", "APIClient.swift");
/** Pieces of the app; the edits change one of them. */
const SOURCES = {
  "SignInCrypto.swift": read("Models", "SignInCrypto.swift"),
  "VaultCrypto.swift": read("Models", "VaultCrypto.swift"),
  "VaultMemory.swift": read("Models", "VaultMemory.swift"),
  "VaultModels.swift": read("Models", "VaultModels.swift"),
  "JSONValue.swift": read("Models", "JSONValue.swift"),
  "APIError.swift": `import Foundation\n${cut(CLIENT, "struct APIError: LocalizedError", "final class APIClient")}`,
  "Bodies.swift": `import Foundation\n${read("Models", "SignIn.swift").slice(read("Models", "SignIn.swift").indexOf("/// What the server stores for a new password."))}\n`
    + cut(read("Models", "AdministrationModels.swift"), "struct AdministrationCreateBody", "/// The refusal of the account deletion")
    + cut(read("Models", "AdministrationModels.swift"), "struct AccountDeleteBody", "// ── An action without a response"),
  "Store.swift": `import Foundation\n${["ProofBody", "CreateBody", "DeviceBody"].map((n) => STORE.slice(STORE.indexOf(`    private struct ${n}`)).split(n === "DeviceBody" ? "\n    }\n" : "\n")[0].replace("private ", "") + (n === "DeviceBody" ? "\n    }" : "")).join("\n")}`,
  "Words.swift": `import Foundation\nenum VaultLogView {\n${cut(MANAGEMENT, "    /// A word for every kind of the sheet", "\n}\n")}\n}\n`,
  "Shims.swift": "import Foundation\nfunc L(_ s: String, _ p: [String: CustomStringConvertible] = [:]) -> String { \"t:\" + s }\n",
};
const TYPED = ["shop.example.com", "HTTPS://Shop.Example.com/login?x=1#top", "https://shop.example.com:443", "https://shop.example.com:8443/a", "http://localhost:3000/", "http://nas.local:80", "b\u00fccher.example", "https://[::1]:8443/x", "https://a_b.example", "192.168.1.20:8080", " shop.example.com "];
const NO_SITE = ["", "   ", "ftp://example.com", "https://", "mailto:ada@example.com", "https://ada:secret@example.com", "two words", "javascript:alert(1)", "https://exa mple.com"];
const value = (key) => ({ rev: 1, accessRev: 1, keyGen: 1, sites: ["https://shop.example.com"], scopes: [{ kind: "all", id: "" }], domains: [], never: [], aside: [], hasPassword: true, hasTotp: false, hasNote: false, standing: false, standingTotp: false, full: true,
  createdAt: 1, updatedAt: 1, at: 1, count: 1, revision: 1, exists: true, needsNewPassword: false, entries: [], wraps: [], oldClients: [], iterations: 600000, rejectedAt: null, rejectedPurpose: null, lastUsedAt: null, lastSeen: null }[key] ?? (key in { rejectedAt: 1, lastUsedAt: 1, lastSeen: 1 } ? null : "x"));
const view = (keys, more = {}) => ({ ...Object.fromEntries(keys.map((k) => [k, value(k)])), ...more });
const password = (state) => view(C.VIEWS.password[0], { state });
const read200 = view([...routeOf("read").answer, ...routeOf("read").more], {
  standing: { key: "ready" }, oldClients: [view(C.VIEWS.oldClients[0])], password: password("current"),
  wraps: C.VIEWS.wraps.map((k, i) => view(k, { id: `w${i}` })), entries: [view(C.ENTRY_VIEW), view(C.TOMBSTONE_VIEW, { deleted: true, id: "y" })],
  aside: [view(C.VIEWS.aside[0], { id: "a1", kind: "new", entryId: null, origin: "https://shop.example.com", username: "", until: 2 }), view(C.VIEWS.aside[0], { id: "a2", kind: "former", entryId: "x", origin: "https://shop.example.com", until: 2 })],
});

const DRIVER = `import CryptoKit
func keys(_ v: some Encodable) throws -> Any { try JSONSerialization.jsonObject(with: JSONEncoder().encode(v)) }
let salt = SignInParameters(salt: "AAAAAAAAAAAAAAAAAAAAAA", iterations: 600_000)!
let proof = NewProof(PasswordKeys(password: "placeholder", parameters: salt)), wrap = VaultPasswordWrapBody(id: "i", cipher: "c")
let totp = VaultTotp.pasted("GEZDGNBVGY3TQOJQ")!
func entry(_ s: VaultStandingBody?, access: Int? = nil) -> VaultEntryBody { VaultEntryBody(rev: access == nil ? 0 : 1, accessRev: access, keyGen: 1, sites: [], username: "", hasPassword: true, hasTotp: false, hasNote: false, cipher: "", scopes: [.everywhere], standing: s) }
var out: [String: Any] = [:]
out["bodies"] = [
  "login": try keys(LoginBody(username: "ada", proof: "p", deviceId: "d")), "move": try keys(LoginBody(username: "ada", password: "p", upgrade: proof, deviceId: "d")), "before": try keys(LoginBody(username: "ada", password: "p")),
  "setup": try keys(SetupBody(username: "ada", setupToken: "t", password: .proof(proof))), "setupBefore": try keys(SetupBody(username: "ada", setupToken: "t", password: .readable("p"))),
  "create": try keys(AdministrationCreateBody(username: "ada", password: .proof(proof), role: "user")), "createBefore": try keys(AdministrationCreateBody(username: "ada", password: .readable("p"), role: "user")),
  "reset": try keys(AdministrationPasswordBody(password: .proof(proof))), "resetBefore": try keys(AdministrationPasswordBody(password: .readable("p"))),
  "delete": try keys(AccountDeleteBody(proof: "p")), "deleteBefore": try keys(AccountDeleteBody(password: "p")),
  "password": try keys(PasswordChangeBody(currentProof: "p", proof: "p", salt: "s", iterations: 1, vaultWrap: wrap, deviceId: "d")), "passwordAlone": try keys(PasswordChangeBody(currentProof: "p", proof: "p", salt: "s", iterations: 1, vaultWrap: nil, deviceId: "d")),
  "entry": try keys(entry(nil)), "entryStanding": try keys(entry(VaultStandingBody(password: "p", totp: nil), access: 1)), "standing": try keys(VaultStandingBody(rev: 1, password: "p", totp: totp)),
  "wrap": try keys(wrap), "proof": try keys(ProofBody(proof: "p")), "createVault": try keys(CreateBody(proof: "p", vaultAuth: "a", wrap: wrap)), "device": try keys(DeviceBody(id: "i", keyGen: 1, cipher: "c", label: "l", deviceId: "d")),
] as [String: Any]
func attempt<T: Decodable>(_ t: T.Type, _ json: String) -> String { do { _ = try JSONDecoder().decode(t, from: Data(json.utf8)); return "read" } catch { return "\\(error)" } }
out["read"] = attempt(VaultStatus.self, READ)
out["none"] = attempt(VaultStatus.self, NONE)
out["half"] = attempt(VaultStatus.self, HALF) == "read"
out["row"] = attempt(VaultLogRow.self, ROW)
out["states"] = STATES.map { VaultStatus.Password.State(rawValue: $0) != nil }
out["codes"] = CODES.map { vaultErrorText(APIError(status: 400, message: "SERVER", code: $0)) }
out["kinds"] = try KINDS.map { VaultLogView.title(try JSONDecoder().decode(VaultLogRow.self, from: Data(ROW.replacingOccurrences(of: "\\"kind\\":\\"x\\"", with: "\\"kind\\":\\"\\($0)\\"").utf8))) }
out["outcomes"] = OUTCOMES.map { VaultLogView.outcome($0) ?? "" }
out["standing"] = STANDING.map(VaultSite.takesStanding)
out["refused"] = try [ENTRY, REFUSED, REFUSED_CODE].map { try JSONDecoder().decode(VaultEntry.self, from: Data($0.utf8)).refused ?? "-" } + [VaultLogView.outcome("rejected", purpose: "code") ?? "-"]
out["typed"] = TYPED.map { VaultSite.origin($0) ?? "refused" }
let e = try JSONDecoder().decode(VaultEntry.self, from: Data(ENTRY.utf8))
out["csv"] = VaultCSV.text([(e, VaultSecret(password: "a,b\\"c", note: "one\\ntwo", totp: nil))])
print(String(data: try JSONSerialization.data(withJSONObject: out), encoding: .utf8)!)
`;
const swift = (v) => (Array.isArray(v) ? `[${v.map(swift).join(", ")}]` : JSON.stringify(v).replace(/\\u([0-9a-f]{4})/g, "\\u{$1}"));
const { epoch: _epoch, ...HALF } = read200;
const OUTCOMES = [...C.OUTCOMES, ...C.GATEWAY_OUTCOMES], CODES = [...Object.keys(C.CODES), ...FRONT_CODES, "SOMETHING_NEW"], SITES = [...TYPED, ...NO_SITE];
const GIVEN = Object.entries({ READ: JSON.stringify(read200), HALF: JSON.stringify(HALF), NONE: JSON.stringify(view(routeOf("read").answer, { exists: false, standing: { key: "none" } })), ROW: JSON.stringify(view(C.VIEWS.rows[0], { id: 1 })),
  ENTRY: JSON.stringify(view(C.ENTRY_VIEW)), STATES: [...C.PASSWORD_WRAP_STATES], CODES, KINDS: [...C.LOG_KINDS], STANDING: Object.keys(VECTORS.standing_sites), REFUSED: JSON.stringify(view(C.ENTRY_VIEW, { rejectedAt: 1, rejectedPurpose: "login" })), REFUSED_CODE: JSON.stringify(view(C.ENTRY_VIEW, { rejectedAt: 1, rejectedPurpose: "code" })), OUTCOMES, TYPED: SITES }).map(([k, v]) => `let ${k} = ${swift(v)}`).join("\n");
const run = (sources) => runSwift({ ...sources, "Given.swift": `${GIVEN}\n` }, DRIVER);
let honest = null;
const got = () => (honest ??= run(SOURCES));
const sorted = (xs) => [...xs].sort();

/** What each body has to look like. */
const BODIES = {
  login: [...C.SIGN_IN_ROUTES.login.body, "deviceId"], move: [...C.SIGN_IN_ROUTES.login.legacy, "upgrade", "deviceId"], before: C.SIGN_IN_ROUTES.login.legacy,
  setup: ["username", "setupToken", ...C.NEW_PROOF_FIELDS], setupBefore: ["username", "setupToken", "password"],
  create: [...A.CREATE_FIELDS.filter((f) => f !== "password"), ...C.NEW_PROOF_FIELDS], createBefore: A.CREATE_FIELDS,
  reset: C.NEW_PROOF_FIELDS, resetBefore: A.PASSWORD_FIELDS, delete: C.DELETE_PROOF_FIELDS, deleteBefore: A.ACCOUNT_DELETE_FIELDS,
  password: all(C.SIGN_IN_ROUTES.password), passwordAlone: [...C.SIGN_IN_ROUTES.password.body, "deviceId"],
  entry: routeOf("putEntry").body, entryStanding: all(routeOf("putEntry")), standing: routeOf("standingOn").body,
  wrap: C.WRAP_FIELDS, proof: routeOf("passwordWrap").body, createVault: routeOf("create").body, device: [...routeOf("addWrap").body, "deviceId", "platform"],
};
test("(1) every body has exactly the keys of its route", () => {
  const { bodies } = got();
  assert.deepEqual(Object.fromEntries(Object.entries(bodies).map(([k, b]) => [k, sorted(Object.keys(b))])), Object.fromEntries(Object.entries(BODIES).map(([k, f]) => [k, sorted(f)])));
  assert.deepEqual(sorted(Object.keys(bodies.move.upgrade)), sorted(C.UPGRADE_FIELDS));
  assert.deepEqual(sorted(Object.keys(bodies.entryStanding.standing)), sorted(C.STANDING_FIELDS));
  assert.equal(bodies.entryStanding.standing.totp, null, "the code stays with the person: null, not left out");
  assert.deepEqual(sorted(Object.keys(bodies.standing.totp)), sorted(C.TOTP_FIELDS));
  assert.deepEqual(sorted(Object.keys(bodies.entry.scopes[0])), sorted(C.SCOPE_FIELDS));
  assert.deepEqual([bodies.device.kind, bodies.device.platform], ["device", "ios"]);
  // The bodies written inside the functions of the store.
  for (const [struct, id] of [["Rotation", "rotate"], ["Rewrap", "rewrap"], ["Count", "exported"], ["Rev", "deleteEntry"], ["Scopes", "scopes"]]) {
    const line = new RegExp(`struct ${struct}: Encodable \\{([^\\n]*)\\}`).exec(STORE);
    assert.ok(line, struct);
    assert.deepEqual(sorted([...line[1].matchAll(/let (\w+):/g)].map((m) => m[1])), sorted(["Scopes", "Rotation"].includes(struct) ? all(routeOf(id)) : routeOf(id).body), struct);
  }
  // A password that is set aside says which keys it writes, and writes each of them.
  const named = /private enum Keys: String, CodingKey \{ case ([^}]*)\}/.exec(ASIDE)[1].split(",").map((k) => k.trim());
  assert.deepEqual(sorted(named), sorted(routeOf("putAside").body));
  assert.deepEqual(sorted([...ASIDE.matchAll(/c\.encode\((\w+), forKey: \.\1\)/g)].map((m) => m[1])), sorted(named));
  assert.deepEqual([...cut(ASIDE, "struct VaultAsideAgain", "}").matchAll(/let (\w+):/g)].map((m) => m[1]), C.VIEWS.aside[0].filter((k) => ["id", "cipher"].includes(k)));
});

test("(2) the answers of the sheet are read whole, half of one is an error, and no key is made up", () => {
  const { read: whole, none, half, row, states } = got();
  assert.deepEqual([whole, none, half, row], ["read", "read", false, "read"]);
  assert.ok(states.every(Boolean));
  const models = read("Models", "VaultModels.swift");
  const fields = (name) => {
    const block = new RegExp(`struct ${name}: [^{]*\\{([\\s\\S]*?)\\n\\s*(?:\\}|/// What stands|var )`).exec(models);
    assert.ok(block, name);
    return [...block[1].matchAll(/^\s*let (\w+):/gm)].map((m) => m[1]);
  };
  assert.deepEqual(sorted(fields("VaultEntry")), sorted(C.ENTRY_VIEW));
  for (const [name, views] of [["VaultWrap", C.VIEWS.wraps], ["VaultLogRow", C.VIEWS.rows], ["VaultAside", C.VIEWS.aside]]) for (const f of fields(name)) assert.ok(views.flat().includes(f), `${name}.${f} is not on the sheet`);
});

test("(3) every refusal has a sentence of its own", () => {
  const said = Object.fromEntries(CODES.map((c, i) => [c, got().codes[i]]));
  assert.equal(said.SOMETHING_NEW, "SERVER");
  assert.deepEqual(Object.keys(said).filter((c) => said[c] === "SERVER"), ["SOMETHING_NEW"]);
});

test("(4) every kind and outcome of the log has a word", () => {
  const { kinds, outcomes } = got();
  for (const [i, k] of C.LOG_KINDS.entries()) assert.match(kinds[i], /^t:/, k);
  for (const [i, o] of OUTCOMES.entries()) assert.match(outcomes[i], /^t:/, o);
});

test("(5) a standing permission is offered where the gateway uses one", () => assert.deepEqual(got().standing, Object.values(VECTORS.standing_sites)));

test("(4) a refused code is told from a refused password", () => {
  assert.deepEqual(got().refused, ["-", "t:The website refused this password", "t:The website refused the code", "t:The website refused the code"]);
});

test("(5) a typed website is the origin a browser names", () => {
  const { typed } = got();
  assert.deepEqual(typed.slice(0, TYPED.length), TYPED.map((t) => new URL(/^[a-z]+:\/\//i.test(t.trim()) ? t.trim() : `https://${t.trim()}`).origin));
  assert.deepEqual(typed.slice(TYPED.length), NO_SITE.map(() => "refused"));
});

test("(6) the export is one line per login, whatever stands in it", () => {
  assert.equal(got().csv, "url,username,password,note,otpauth\r\nhttps://shop.example.com,x,\"a,b\"\"c\",\"one\ntwo\",\r\n");
});

// [piece, [old, new], what changes]
const EDITS = [
  ["VaultModels.swift", ["try c.encode(totp, forKey: .totp)", "try c.encodeIfPresent(totp, forKey: .totp)"], (r) => "totp" in r.bodies.entryStanding.standing],
  ["Bodies.swift", ["try c.encode(new.salt, forKey: .salt)", ""], (r) => "salt" in r.bodies.reset],
  ["VaultModels.swift", ["vault = try c.decode(Bool.self, forKey: .exists) ? Vault(from: decoder) : nil", "vault = try? Vault(from: decoder)"], (r) => !r.half],
  ["VaultModels.swift", ["$0 == (scheme == \"https\" ? 443 : 80) ? nil", "$0 == 443 ? nil"], (r) => !r.typed.includes("http://nas.local:80")],
  ["VaultModels.swift", ["    let accessRev: Int?\n", "    var accessRev: Int? = nil; private enum CodingKeys: String, CodingKey { case rev, keyGen, sites, username, hasPassword, hasTotp, hasNote, cipher, scopes, standing }\n"], (r) => r.bodies.entryStanding.accessRev === 1],
  ["VaultModels.swift", ["parts.user == nil, ", ""], (r) => r.typed[SITES.indexOf("https://ada:secret@example.com")] === "refused"],
  ["VaultModels.swift", ["case \"GRANT_GONE\": return", "case \"GRANT\": return"], (r) => !r.codes.slice(0, -1).includes("SERVER")],
  ["VaultModels.swift", ["case \"ORIGIN\": return", "case \"ORIGINS\": return"], (r) => !r.codes.slice(0, -1).includes("SERVER")],
  ["VaultModels.swift", ["|\\[::1\\]|", "|"], (r) => r.standing.every((s, i) => s === Object.values(VECTORS.standing_sites)[i])],
  ["VaultModels.swift", ["purpose == \"code\" ?", "purpose == \"codes\" ?"], (r) => r.refused[2].endsWith("code")],
  ["Words.swift", ["purpose == \"code\" ?", "false ?"], (r) => r.refused[3].endsWith("code")],
  ["Words.swift", ["case \"captcha\":", "case \"captchas\":"], (r) => r.outcomes.every((o) => o.startsWith("t:"))],
];
test("counter-tests: a key, a refusal or a word that goes missing is caught", () => {
  for (const [file, edit, holds] of EDITS) {

    assert.ok(holds(got()), `the honest run: ${edit[0]}`);
    let after;
    try { after = run({ ...SOURCES, [file]: replaced(SOURCES[file], edit) }); } catch (e) { if (/anchor not|does not compile/.test(e.message)) throw e; continue; }
    assert.ok(!holds(after), `stayed green: ${edit[0]}`);
  }
});
