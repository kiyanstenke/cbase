// The session of the iOS app (Models/SessionStore.swift), compiled and driven with a server that answers by hand: what a late answer of an
// earlier session may not do, what stands under the sign-in when a session ends, and what the farewell of the one before holds back.
// The way through the real client and the real screens is measured in LateAnswersUITests.
// Counter-tests: each guard taken away is caught. macOS only (xcrun; latch.json `onlyMacOS`).
//
// Run:  node --test web/test/ios-session.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { caught, cut, read, runSwift, SHIMS } from "./lib/swift-run.mjs";

const MODELS = read("Models", "Models.swift");
// The app's own settings are not written from here.
const STORE = read("Models", "SessionStore.swift").replaceAll("UserDefaults.standard", "Shelf.standard");
const FAKES = `import Foundation
import Combine
final class Shelf: @unchecked Sendable { static let standard = Shelf(); var all: [String: Any] = ["cbase.mobile.server": "http://127.0.0.1:1"]
  func string(forKey k: String) -> String? { all[k] as? String }
  func stringArray(forKey k: String) -> [String]? { all[k] as? [String] }
  func dictionary(forKey k: String) -> [String: Any]? { all[k] as? [String: Any] }
  func set(_ v: Any?, forKey k: String) { all[k] = v } }
enum VaultStore { enum lock { static func remove(_ name: String) {} } }
struct AccountDeleteBody: Encodable { var proof: String?; var password: String? }
enum AppLang: String { case en }
enum Loc { static let lang = AppLang.en }
@MainActor enum PushNotifications { static let installationID = "i", environment = "sandbox"; static var pendingPayload: [AnyHashable: Any]? }
struct PushDeviceRegistration: Encodable { let installationId, token, environment, locale: String }
struct PushDeviceRemoval: Encodable { let installationId: String }
struct OKResponse: Codable { let ok: Bool? }
struct APIError: LocalizedError { let status: Int; var message = ""; var code: String?; var body: [String: JSONValue]?; var errorDescription: String? { message }; var isUnauthorized: Bool { status == 401 } }
enum HTTPMethod: String { case get = "GET", post = "POST", put = "PUT", delete = "DELETE" }

/// Every request waits here until the case answers it.
@MainActor enum Server {
  static var asked: [String] = []
  private static var waiting: [(route: String, go: CheckedContinuation<Data, Error>)] = []
  static func ask(_ route: String) async throws -> Data { asked.append(route); return try await withCheckedThrowingContinuation { waiting.append((route, $0)) } }
  static func answer(_ route: String, _ json: String = "{}") async { await end(route, .success(Data(json.utf8))) }
  static func refuse(_ route: String, _ status: Int) async { await end(route, .failure(APIError(status: status, message: "HTTP \\(status)"))) }
  private static func end(_ route: String, _ r: Result<Data, Error>) async {
    guard let i = waiting.firstIndex(where: { $0.route == route }) else { fatalError("nobody asked \\(route): \\(asked)") }
    waiting.remove(at: i).go.resume(with: r); await settle()
  }
}
final class APIClient: @unchecked Sendable {
  let baseURL: URL
  var onSessionEnded: (@Sendable (Int, _ byGateway: Bool) -> Void)?
  private(set) var era = 0
  func nextEra() { era += 1 }
  init(baseURL: URL) { self.baseURL = baseURL }
  func farewell() -> APIClient { APIClient(baseURL: baseURL) }
  private func ask<T: Decodable>(_ m: HTTPMethod, _ p: String) async throws -> T { try JSONDecoder().decode(T.self, from: try await Server.ask("\\(m.rawValue) \\(p)")) }
  func get<T: Decodable>(_ p: String) async throws -> T { try await ask(.get, p) }
  func getWithAddress<T: Decodable>(_ p: String) async throws -> (value: T, answeredAt: URL?) { (try await ask(.get, p), nil) }
  func post<T: Decodable, B: Encodable>(_ p: String, body: B) async throws -> T { try await ask(.post, p) }
  func post<T: Decodable>(_ p: String, timeout: TimeInterval? = nil) async throws -> T { try await ask(.post, p) }
  func put<T: Decodable, B: Encodable>(_ p: String, body: B) async throws -> T { try await ask(.put, p) }
  func send<B: Encodable>(_ p: String, method: HTTPMethod, body: B, headers: [String: String] = [:], timeout: TimeInterval?) async throws -> Data { try await Server.ask("\\(method.rawValue) \\(p)") }
  func deleteOwnAccount(_ body: AccountDeleteBody) async throws {}
}
`;
const EXPECTED = {
  ready: "ready|ann|alone", signedOutLate: "ready|bob|alone", ended: "login|ann|stands", endedSays: "Your session has ended. Please sign in again.",
  starting: "starting|ann|stands", back: "ready|ann|alone", sameClient: "true", endedLate: "ready|ann|alone", quiet: "",
  other: "starting|bob|alone", otherClient: "true", down: "failed|ann|stands", downClient: "true", there: "starting|ann|stands|true", elsewhere: "starting|ann|alone",
  waits: "false", registers: "true",
  asks: "ready|ann|alone", claimed: "ready|ann|alone", unheard: "ready|ann|alone", confirmed: "login|ann|stands",
};
const run = (store) => runSwift({ "Shims.swift": SHIMS, "Fakes.swift": FAKES, "Contract.swift": read("Models", "ApiContract.swift"),
  "Models.swift": `import Foundation\n${cut(MODELS, "struct GatewayUser", "struct Project: Codable")}`, "Store.swift": store,
  // The sign-in itself is measured in ios-vault-gateway.test.mjs; here the server is one from before 0.16, which knows no `start`.
  ...Object.fromEntries(["JSONValue.swift", "SignIn.swift", "SignInCrypto.swift", "VaultCrypto.swift", "PasswordRule.swift", "VaultMemory.swift", "VaultModels.swift"].map((f) => [f, read("Models", f).replaceAll("UserDefaults", "Shelf")])) }, `import Foundation
var out: [String: String] = [:]
let ANN = #"{"username":"ann","role":"user"}"#, BOB = #"{"username":"bob","role":"user"}"#
@MainActor func show(_ s: SessionStore) -> String {
  let phase = switch s.phase { case .ready: "ready"; case .needsLogin: "login"; case .startingEnvironment: "starting"; case .connectionFailed: "failed"; default: "?" }
  return "\\(phase)|\\(s.user?.username ?? "-")|\\(s.shellStands ? "stands" : "alone")"
}
func info(_ user: String?) -> String { #"{"gateway":true,"setup":false,"authenticated":\\#(user != nil),"user":\\#(user ?? "null")}"# }
/// The app in use, signed in as ann, on a device that remembers nobody else.
@MainActor func inUse() async -> SessionStore {
  Shelf.standard.set(nil, forKey: "cbase.mobile.signedInAs")
  let s = SessionStore(); Task { await s.connect() }; await settle()
  await Server.answer("GET /gw/info", info(ANN)); await Server.answer("POST /gw/env/ensure")
  return s
}
@MainActor func signIn(_ s: SessionStore, _ user: String) async {
  Task { try await s.login(username: user == ANN ? "ann" : "bob", password: "x", setup: false) }; await settle()
  await Server.refuse("POST /gw/login/start", 404)
  await Server.answer("POST /gw/login", #"{"user":\\#(user)}"#); await Server.answer("GET /gw/info", info(user))
}
@MainActor func refused(_ c: APIClient, era: Int) async { c.onSessionEnded?(era, true); await settle() }

@MainActor func go() async throws {
  // Signed out, somebody else signed in; then the refusal of a request the first one had sent.
  var s = await inUse(); out["ready"] = show(s)
  let first = s.client!
  s.logout(); await settle()
  await signIn(s, BOB); await Server.answer("POST /gw/env/ensure")
  await refused(first, era: first.era); out["signedOutLate"] = show(s)
  // The farewell of the one before is still under way: this device registers only after it, and what it says belongs to nobody any more.
  s.receivePushToken("t"); await settle()
  out["waits"] = String(Server.asked.contains("PUT /gw/push/devices/current"))
  await Server.refuse("DELETE /gw/push/devices/current", 503); await Server.refuse("POST /gw/logout", 503)
  out["registers"] = String(Server.asked.contains("PUT /gw/push/devices/current")); out["quiet"] = s.notice

  // The session ends under the app in use, and the same account signs in again.
  s = await inUse()
  let client = s.client!, era = client.era
  await refused(client, era: era); out["ended"] = show(s); out["endedSays"] = s.notice
  await signIn(s, ANN); out["starting"] = show(s)
  await Server.answer("POST /gw/env/ensure"); out["back"] = show(s); out["sameClient"] = String(s.client === client)
  await refused(client, era: era); out["endedLate"] = show(s)

  // Refused on a way through the user's container: only the gateway's own answer ends the session.
  s = await inUse(); let through = s.client!
  through.onSessionEnded?(through.era, false); await settle(); out["asks"] = show(s)
  await Server.answer("GET /gw/info", info(ANN)); out["claimed"] = show(s)
  through.onSessionEnded?(through.era, false); await settle(); await Server.refuse("GET /gw/info", 503); out["unheard"] = show(s)
  through.onSessionEnded?(through.era, false); await settle(); await Server.answer("GET /gw/info", info(nil)); out["confirmed"] = show(s)

  // Another account.
  s = await inUse(); let anns = s.client!
  await refused(anns, era: anns.era); await signIn(s, BOB); out["other"] = show(s); out["otherClient"] = String(s.client !== anns)
  await Server.answer("POST /gw/env/ensure")

  // The server is away while the sign-in stands there; then another server.
  s = await inUse(); let kept = s.client!
  await refused(kept, era: kept.era); Task { await s.connect() }; await settle()
  await Server.refuse("GET /gw/info", 503); out["down"] = show(s); out["downClient"] = String(s.client === kept)
  Task { await s.connect() }; await settle()
  await Server.answer("GET /gw/info", info(ANN)); out["there"] = "\\(show(s))|\\(s.client === kept)"; await Server.refuse("POST /gw/env/ensure", 503)
  s.serverAddress = "http://127.0.0.1:2"; Task { await s.connect() }; await settle()
  await Server.answer("GET /gw/info", info(ANN)); out["elsewhere"] = show(s)
}
try await go()
print(String(data: try JSONEncoder().encode(out), encoding: .utf8)!)
`);
test("a session is ended only by its own refusals, and its shell stands until somebody else comes", () => assert.deepEqual(run(STORE), EXPECTED));
test("counter-tests: each guard taken away is caught", () => caught(STORE, EXPECTED, run, [
  ["client === ended, ", ""],
  ["if !byGateway, (try? await fresh.get(\"/gw/info\") as GatewayInfo)?.authenticated != false { return }", ""],
  ["era == ended.era, ", ""],
  ["        await goodbyes?.value\n", ""],
  ["            guard mine == departure else { return }\n", ""],
  ["        shellStands = true\n", ""],
  ["if shellStands, account?.username != user?.username {", "if false {"],
  ["if shellStands, let client, client.baseURL == url { return client }", ""],
  ["            if nextClient !== client { shellStands = false }\n", ""],
]));
