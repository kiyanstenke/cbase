// The iOS app's sign-in, vault and logins COMPILED for this Mac and driven line by line against the REAL gateway (server/gateway/gateway-harness.mjs), with a proxy in between that
// writes every request down and can play another server. Used by the tests of the vault and of the sign-ins (web/test/ios-vault-*.test.mjs, ios-login-*.test.mjs) and their sabotages. Only the lock (Face ID), the app's folder
// and its preferences are stand-ins; nothing here has a promise of its own.
import { after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { DatabaseSync } from "node:sqlite";
import { asReleased, prepareSetup } from "../../../server/gateway/gateway-harness.mjs";
import { newDevice, openWrap } from "../../../server/gateway/vault-device.mjs";
import { APP, compileSwift, cut, read, replaced } from "./swift-run.mjs";

export const NEW = "anchor velvet cactus orbit tulip", OTHER = "harbor lantern maple quartz river", THIRD = "copper meadow saddle violin walnut";
const folder = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-ios-vault-"));
after(() => fs.rmSync(folder, { recursive: true, force: true }));

const MODELS = read("Models", "Models.swift");
const own = (name) => read("Models", name).replaceAll("UserDefaults.standard", "Shelf.standard").replaceAll("= .standard", "= Shelf.standard").replaceAll("HTTPCookieStorage.shared", "Shelf.jar");
/** Every program built here has the same name, and the system keeps ONE cookie store for it: a phone of another test file that signs in on 127.0.0.1 ends the session of this one,
 *  seconds later. So each has a jar in its own memory, and nothing is left in the person's library. */
const ownJar = (text) => replaced(replaced(text, ["cookies == nil ? .shared : nil", "cookies == nil ? Shelf.jar : nil"]), ["URLSessionConfiguration.default", "URLSessionConfiguration.ephemeral"]);
const SOURCES = {
  ...Object.fromEntries(["APIClient.swift", "SSERows.swift", "JSONValue.swift", "DecodeHelpers.swift", "ApiContract.swift", "SessionStore.swift", "SignIn.swift", "SignInCrypto.swift", "VaultCrypto.swift",
    "VaultMemory.swift", "VaultModels.swift", "PlaceLogins.swift", "LoginModels.swift", "PasswordSuggestion.swift", "VaultAside.swift", "BrowserLogins.swift"].map((f) => [f, own(f)])),
  "APIClient.swift": ownJar(own("APIClient.swift")),
  // How long until it asks again belongs to the test, and it may see when nothing is asked any more.
  "LoginStore.swift": replaced(replaced(own("LoginStore.swift"), ["pause: Duration = .seconds(3)", "pause: Duration = .milliseconds(20)"]), ["private var following", "var following"]),
  // There is no bundle here: the same two files from where they lie.
  "PasswordRule.swift": replaced(own("PasswordRule.swift"), ["Bundle.main.url(forResource: name, withExtension: \"txt\")", `Optional(URL(fileURLWithPath: ${JSON.stringify(path.join(APP, "Models"))} + "/\\(name).txt"))`]),
  "VaultLock.swift": replaced(own("VaultLock.swift"), ["URL.applicationSupportDirectory", "Shelf.folder"]).replaceAll(", .completeFileProtection", ""),
  "VaultStore.swift": own("VaultStore.swift").replace(/#if DEBUG\n[\s\S]*?#endif/, "nonisolated(unsafe) static var lock: VaultLock = TestLock(); static let openFor: Duration = .seconds(120)"),
  "Models.swift": `import Foundation\n${cut(MODELS, "struct GatewayUser", "struct Project: Codable")}`,
  "Shims.swift": `import Foundation
enum Shelf { /* one per phone, in its own folder: several run at the same time */ static let suite = CommandLine.arguments[1] + "/defaults"; nonisolated(unsafe) static var standard = UserDefaults(suiteName: suite)!; nonisolated(unsafe) static var folder = URL(fileURLWithPath: CommandLine.arguments[1]); nonisolated(unsafe) static let jar = URLSessionConfiguration.ephemeral.httpCookieStorage! }
func L(_ s: String, _ p: [String: CustomStringConvertible] = [:]) -> String { p.reduce(s) { $0.replacingOccurrences(of: "{\\($1.key)}", with: $1.value.description) } }
enum AppLang: String { case en }
/// For a sabotage that asks without an end and leaves no turn to anything else: it ends by its rounds, not by a clock.
enum Spin { nonisolated(unsafe) static var rounds = 0; static func again() { rounds += 1; if rounds > 10_000 { exit(3) } } }
enum Loc { static let lang = AppLang.en }
enum PushNotifications { static let installationID = "00000000-0000-4000-8000-0000000000d1", environment = "sandbox"; nonisolated(unsafe) static var pendingPayload: [AnyHashable: Any]? }
struct PushDeviceRegistration: Encodable { let installationId, token, environment, locale: String }
struct PushDeviceRemoval: Encodable { let installationId: String }
enum TimelineRole { case login }
struct TimelineItem { let id: String; var role: TimelineRole; var login: LoginCard? }
struct Attachment: Decodable {}
struct ChatArtifact: Decodable {}
struct AccountDeleteBody: Encodable { var proof: String?; var password: String? }
extension APIClient { func deleteOwnAccount(_ b: AccountDeleteBody) async throws { try await send("/gw/account/delete", body: b) } }
/// What Face ID says next.
final class TestLock: VaultLock, @unchecked Sendable {
  static let shared = TestLock()
  nonisolated(unsafe) static var says = "success", kept: [String: Data] = [:], reads = 0
  var biometry: VaultBiometry { Self.says == "none" ? .none : .faceID }
  func create(_ name: String) throws -> Data { let s = VaultRandom.bytes(32); Self.kept[name] = s; return s }
  func read(_ name: String, reason: String) async throws -> Data {
    Self.reads += 1
    // The person leaves while the system's question stands, and the face is recognised all the same.
    if Self.says == "slow" { while !Task.isCancelled { await Task.yield() } }
    switch Self.says { case "cancelled": throw VaultLockError.cancelled; case "password": throw VaultLockError.password; case "none": throw VaultLockError.unavailable; default: break }
    guard let s = Self.kept[name] else { throw VaultLockError.changed }
    return s
  }
  func remove(_ name: String) { Self.kept[name] = nil }
}
`,
};
const DRIVER = `import Combine
setvbuf(stdout, nil, _IOLBF, 0)
Shelf.standard.removePersistentDomain(forName: Shelf.suite)
let session = SessionStore(), vault = VaultStore(session: session)
var typed: String?, wantsDevice = false, asked: [String] = [], said = "", hold = false
/// Orders that go on while others are given, by name; what they came to.
var pending: [String: Task<String, Never>] = [:]
func text(_ e: Error) -> String { e is CancellationError ? "cancelled" : e is VaultConflict ? "conflict" : (e as? APIError)?.code ?? (e as? VaultProblem).map { "\\($0)" } ?? (e as? SignInRefused).map { "\\($0)" } ?? e.localizedDescription }
let asking = vault.$asking.sink { ask in
  guard let ask else { return }
  asked.append("\\(ask.reason)\\(ask.former ? " former" : "")")
  if hold { return }
  Task { @MainActor in
    guard let password = typed else { return vault.refuse() }
    do { try await vault.answer(ask, password, enrol: wantsDevice) } catch { said = text(error); vault.refuse() }
  }
}
struct Order: Decodable { let what: String; var a, b, c, d: String?; var sites: [String]?; var on, code: Bool? }
@MainActor func entry(_ name: String?) -> VaultEntry { vault.entries.first { $0.username == name }! }
/// As the form does it: without a question where the permission was given here, otherwise with the answer to it.
@MainActor func word(_ old: VaultEntry, _ on: Bool?) -> VaultWord { on == true ? .agreed(old.permission ?? .password) : vault.gaveStanding(old) != nil ? .given : .ends }
@MainActor func saved(_ work: () async throws -> VaultSaved) async throws -> Any {
  do { return "\\(try await work())" } catch let c as VaultConflict {
    found = c
    return ["theirs": c.secret?.password ?? "deleted", "both": c.both.map(\\.word), "password": c.mine.password, "note": c.mine.note, "asks": c.asksPermission] as [String: Any]
  }
}
@MainActor func state() -> [String: Any] {
  let phase = switch session.phase { case .ready: "ready"; case .needsLogin(let setup): setup ? "setup" : "login"; case .startingEnvironment: "starting"; case .connectionFailed(let m): "failed \\(m)"; default: "?" }
  return ["phase": phase, "user": session.user?.username ?? "-", "provisional": session.user?.provisional ?? false, "vault": "\\(vault.phase)", "exists": vault.vault != nil, "verdict": "\\(vault.verdict)", "open": vault.isOpen, "enrolled": vault.enrolled,
    "needsNew": vault.status?.needsNewPassword ?? false, "password": vault.vault?.password.state.rawValue ?? "-", "keyGen": vault.vault?.keyGen ?? 0, "names": vault.entries.map(\\.username), "asked": asked, "said": said, "note": vault.note, "notice": session.notice, "signedInAs": session.memory.signedInAs ?? "-",
    "sent": card.flatMap { vault.logins.sent($0) }.map { "\\($0)" } ?? "-", "offer": card.flatMap { vault.logins.offers[$0.id] }.map { "\\($0.site) \\($0.username) \\($0.scope.kind.rawValue) \\($0.sure)" } ?? "-",
    "cardError": card.flatMap { vault.logins.errors[$0.id] } ?? "",
    "asks": vault.asking != nil, "visited": card.map { vault.logins.visited.contains($0.id) } ?? false, "keys": TestLock.kept.count,
    "remembered": ["vaultSeen", "vaultDevice", "vaultStanding", "vaultAccount"].map { (Shelf.standard.dictionary(forKey: "cbase.mobile.\\($0)") ?? [:]).count } + [(Shelf.standard.stringArray(forKey: "cbase.mobile.signInByProof") ?? []).count],
    "cookies": [Shelf.jar, HTTPCookieStorage.shared].map { jar in (jar.cookies ?? []).filter { c in (Shelf.jar.cookies ?? []).contains { $0.value == c.value } }.count }, "reads": TestLock.reads, "shown": vault.shown?.secret.password ?? "-", "wraps": vault.vault?.wraps.count ?? 0]
}
/// The streamed browser: what stands beside its picture, as the pane shows it.
var browser: BrowserLogins!, keep: BrowserKeep?
@MainActor func beside() -> [String: Any] {
  let help = switch browser.help(vault) { case nil: "-"; case .one(let name): "one \\(name)"; case .many: "many"; case .new: "new" }
  let sheet = switch browser.sheet { case nil: "-"; case .answer: "answer"; case .fresh: "fresh"; case .keep: "keep" }
  return ["help": help, "asks": browser.asksToSave(vault).map { "\\($0.kind.rawValue) \\($0.origin) \\($0.username)" } ?? "-", "note": browser.note, "locked": browser.beside.locked, "wantsCode": browser.wantsCode, "sheet": sheet,
    "atOnce": browser.begun?.atOnce ?? "-", "own": browser.begun?.own ?? false, "card": browser.card.map { "\\($0.state.rawValue) \\($0.fields.joined())" } ?? "-"]
}
@MainActor func whose(_ found: BrowserWhose) -> [String: Any] { ["twin": found.twin?.username ?? "-", "elsewhere": found.elsewhere?.username ?? "-", "among": found.among.map(\\.username).sorted()] }
/// The sign-in an agent waits for: the card as it is known here, and what the person sees.
var card: LoginCard?, opening: LoginOpening?, work: Task<Void, Error>?
var draft = VaultDraft(), fresh = VaultRandom.id()
@MainActor func perform(_ o: Order) async throws -> Any? {
  switch o.what {
  case "server": session.serverAddress = o.a!; await session.connect()
  case "login": try await session.login(username: o.a!, password: o.b!, setup: false); if o.c == nil { await vault.load() }
  case "open": _ = try await vault.open(vault.begin())
  case "setup": try await session.login(username: o.a!, password: o.b!, setup: true, setupToken: o.c!)
  case "logout": session.logout()
  // The app after its update: the cookie of the session before is in the jar, and iOS has given it a token for notifications.
  case "updated": Shelf.jar.setCookie(HTTPCookie(properties: [.name: "cbase_gw", .value: o.b!, .domain: "127.0.0.1", .path: "/"])!); session.receivePushToken(o.c!); session.serverAddress = o.a!; await session.connect(); await vault.load()
  case "knows": session.memory.rememberProof(o.a!)
  case "faceID": TestLock.says = o.a!
  case "newFace": TestLock.kept = [:]
  case "reinstalled": try FileManager.default.removeItem(at: Shelf.folder.appending(path: "vault-install"))
  case "types": typed = o.a; wantsDevice = o.on ?? false
  case "load": await vault.load()
  case "accept": vault.accept()
  case "forget": await vault.forgetServer()
  case "create": try await vault.create(password: o.a!, wantsDevice: o.on!)
  case "write":
    draft = VaultDraft(sites: o.sites ?? ["https://shop.example.com"], username: o.a!, password: o.b!, note: o.c ?? "", totp: o.d.flatMap(VaultTotp.pasted)); fresh = VaultRandom.id()
    return "\\(try await vault.save(draft, id: fresh, replacing: nil))"
  case "writeAgain": return "\\(try await vault.save(draft, id: fresh, replacing: nil))"
  case "edit":
    let old = entry(o.a), secret = try await vault.reveal(old)
    draft = VaultDraft(sites: o.sites ?? old.sites, username: o.c ?? old.username, password: o.b!, note: secret.note, totp: secret.totp, scopes: old.scopes)
    if o.d == "stale" { return stale = old }
    return try await saved { try await vault.save(merging: draft, id: old.id, replacing: old, standing: word(old, o.on)) }
  case "stored": return try await vault.stored(stale!).password
  case "note": draft.note = o.a!
  case "places": draft.scopes = [VaultScope(kind: .project, id: o.a!)]
  case "saveStale": return try await saved { try await vault.save(merging: draft, id: stale!.id, replacing: stale!, standing: word(stale!, o.on)) }
  // The person has read what is different and saves their own; the form stands on the login as it is there now.
  case "keepMine": return try await saved { try await vault.save(merging: found!.mine, id: stale!.id, replacing: found!.entry, had: stale!.permission != nil) }
  // What an app from before this version knew: neither the name of the last sign-in nor what the key looks like.
  case "fromBefore": session.memory.rememberSignIn(nil); for id in o.sites ?? [] { var seen = session.memory.seen(id)!; session.memory.remember(nil, id); seen.key = nil; session.memory.remember(seen, id) }
  case "userId": return vault.status!.userId
  case "scopes": return entry(o.a).scopes.map(\\.id).sorted()
  case "reveal": return try await vault.reveal(entry(o.a)).json
  case "delete": try await vault.delete(entry(o.a))
  case "allow":
    var all = PlaceChoice(entry(o.a))
    all.scopes = o.b.map { [VaultScope(kind: .project, id: $0)] } ?? [VaultScope(kind: .project, id: "p1"), VaultScope(kind: .workspace, id: "w1")]
    _ = try await vault.allow(all)
  // The page "Allowed in": opened on the login as it stands in the list, a project ticked (b) and one unticked (c); saving gives what the page then shows, or that it is done.
  case "choose": choice = PlaceChoice(entry(o.a)); choice!.scopes = choice!.scopes.filter { $0.id != o.c } + (o.b.map { [VaultScope(kind: .project, id: $0)] } ?? [])
  case "saveChoice":
    guard let now = try await vault.allow(choice!) else { return "done" }
    choice = now
    return ["places": now.scopes.map(\\.id).sorted(), "changed": now.changed] as [String: Any]
  // A switch on the page of a workspace or a project.
  case "place": try await vault.allow(o.d ?? entry(o.a).id, at: VaultScope(kind: .init(rawValue: o.b!)!, id: o.c ?? ""), on: o.on!)
  case "never": try await vault.setNever(o.a!, on: o.on!)
  case "nevers": return vault.vault?.never ?? ["no list"]
  case "standing":
    // As the page does it: asked first, and without a question ("unasked") only if the store lets it through.
    let wanted: VaultReadable = o.code == true ? .passwordAndCode : .password
    if o.on! { try await vault.setStanding(entry(o.a), to: wanted, agreed: o.b == "unasked" ? nil : wanted) } else { try await vault.endStanding(entry(o.a)) }
  case "hold": hold = o.on!
  case "answer": try await vault.answer(vault.asking!, o.a!, enrol: o.on ?? false)
  case "refuse": vault.refuse()
  case "later":
    let order = try JSONDecoder().decode(Order.self, from: Data(o.a!.utf8))
    pending[order.what] = Task { @MainActor in do { let r = try await perform(order); return r.map { "\\($0)" } ?? "done" } catch { return text(error) } }
  case "laterDone": return await pending[o.a!]!.value
  case "went": vault.logins.went(card!)
  case "enrol": try await vault.enrolThisDevice()
  case "removeWrap": return try await vault.remove(vault.vault!.wraps.first { $0.label == o.a }!)
  case "rotate": try await vault.rotate(password: o.a!)
  case "deleteAll": try await vault.deleteAll(password: o.a!)
  case "export": let e = try await vault.export(); return e.text
  case "log": return try await vault.log().map(\\.kind)
  case "password": return try await vault.changePassword(from: o.a!, to: o.b!, former: o.c ?? "")
  case "rewrap": try await vault.openWithCurrentPassword(o.a!)
  case "page": vault.entered(page)
  case "leave": vault.left(page)
  // From the system's question straight to the app switcher, and away.
  case "switcher": VaultStore.untilInFront = { VaultStore.untilInFront = {}; vault.wentAway(); vault.cameBack() }
  case "background": vault.wentAway(); vault.cameBack()
  case "card": let c = LoginCard(json: try JSONDecoder().decode(JSONValue.self, from: Data(o.a!.utf8)))!; vault.logins.saw(c); card = c
  case "openLogin":
    let o = try await vault.logins.open(card!); opening = o
    return ["fields": o.request.fields, "names": o.candidates.map(\\.username), "places": o.places.map(\\.kind.rawValue), "code": o.asksForCode]
  case "useLogin": try await vault.logins.approve(card!, opening!, with: opening!.candidates.first { $0.username == o.a }!)
  case "reason": return opening!.reason
  // The person leaves while the system still asks for the face (or before it does).
  case "useLoginAndLeave":
    let before = TestLock.reads
    let task = Task { try await vault.logins.approve(card!, opening!, with: opening!.candidates.first { $0.username == o.a }!) }
    if o.on == true { while TestLock.reads == before { try await Task.sleep(for: .milliseconds(1)) } }
    task.cancel(); try await task.value
  case "typeLogin": try await vault.logins.approve(card!, opening!, username: o.a!, password: o.b!, keep: o.on == true ? opening!.places[0] : nil)
  case "typeLoginAndLeave":
    let task = Task { try await vault.logins.approve(card!, opening!, username: o.a!, password: o.b!, keep: nil) }
    task.cancel(); try await task.value
  case "typeCode": try await vault.logins.approve(card!, opening!, code: o.a!)
  case "declineLogin": return await vault.logins.decline(card!)
  case "anewLogin": let now = await vault.logins.anew(card!); return now.map { "\\($0.state.rawValue) \\($0.actions.map(\\.rawValue).joined(separator: ","))" } ?? vault.logins.errors[card!.id] ?? "-"
  case "doneLogin": let now = await vault.logins.done(card!); return now?.state.rawValue ?? vault.logins.errors[card!.id] ?? "-"
  case "saveOffer":
    // As the sheet does it: the vault is loaded, and what is replaced was named.
    if o.a != "again" { await vault.load() }
    let offer = vault.logins.offers[card!.id]!, known = vault.logins.known(offer)
    if o.a == "blind" { try await vault.logins.save(offer, scope: offer.scope, replacing: nil) } else { try await vault.logins.save(offer, scope: offer.scope, replacing: known) }
    return known?.username ?? "new"
  case "answered": while vault.logins.following[card!.id] != nil { try await Task.sleep(for: .milliseconds(5)) }
  case "browser": browser = BrowserLogins(client: session.client!); browser.shows("b1"); browser.use(vault)
  case "streamed": struct Said: Decodable { let event: String; let data: JSONValue }; for one in try JSONDecoder().decode([Said].self, from: Data(o.a!.utf8)) { browser.heard(one.event, one.data) }; return beside()
  case "beside": return beside()
  case "take": await browser.take(browser.help(vault)!); card = browser.card; return beside()
  case "cardNow": card = browser.card; return beside()
  case "sheetGoes": let was = browser.sheet; browser.sheet = nil; await browser.sheetClosed(was)?.value
  case "giveUp": await browser.giveUp(); return beside()
  case "closeNote": browser.closeNote(); return beside()
  case "suggest": let o = try await vault.logins.open(card!); try await browser.suggest(card!, o, vault)
  case "makes": struct Of: Decodable { let limits: PasswordSuggestion.Limits? }; return PasswordSuggestion.make(try JSONDecoder().decode(Of.self, from: Data(o.a!.utf8)).limits) ?? "none"
  case "later-offer": await browser.discard(browser.asksToSave(vault)!); return beside()
  case "never-offer": await browser.never(browser.asksToSave(vault)!, vault); return beside()
  case "keep":
    let offer = browser.asksToSave(vault)!
    keep = BrowserKeep(origin: offer.origin, username: offer.username, place: offer.place) { try await browser.fetch(offer) }
    return whose(keep!.whose(vault, username: ""))
  case "keepSuggested": let one = vault.suggested[0]; keep = BrowserKeep(origin: one.origin, username: one.username, place: nil) { try await vault.read(one) }; return whose(keep!.whose(vault, username: ""))
  case "keepAs": return try await keep!.save(o.b == nil ? .replace(entry(o.a), scopes: [VaultScope(kind: .workspace, id: "w1")]) : .add(username: o.a!, scopes: [VaultScope(kind: .workspace, id: o.b!)]), vault).map { "\\($0)" } ?? "same"
  case "suggested": return try await vault.suggested.asyncMap { "\\($0.origin) \\(try await vault.read($0))" }
  case "former": return try await vault.former(of: entry(o.a)).asyncMap { try await vault.read($0) }
  case "dropSuggested": try await vault.dropAside(vault.suggested[0].id)
  case "deleteAccount": try await session.deleteAccount(password: o.a!)
  default: fatalError(o.what)
  }
  return nil
}
extension Array { @MainActor func asyncMap<T>(_ work: (Element) async throws -> T) async throws -> [T] { var out: [T] = []; for one in self { out.append(try await work(one)) }; return out } }
var stale: VaultEntry?, found: VaultConflict?, choice: PlaceChoice?
let page = UUID()
while let line = await Task.detached(operation: { readLine() }).value {
  let order = try JSONDecoder().decode(Order.self, from: Data(line.utf8))
  var out: [String: Any] = [:]
  asked = []; said = ""
  do { if let r = try await perform(order), !(r is Void) { out["is"] = r } } catch { out["error"] = text(error) }
  out["state"] = state()
  print(String(data: try JSONSerialization.data(withJSONObject: out), encoding: .utf8)!)
}
Shelf.standard.removePersistentDomain(forName: Shelf.suite)
`;

/** Every request on its way to the gateway: written down, and answered by `lies` where a test plays another server. */
export async function recorder(gw) {
  const seen = [];
  const p = { seen, lies: null, sent: (route) => seen.filter((s) => s.route === route), text: () => seen.map((s) => `${s.url} ${s.body}`).join("\n") };
  const srv = http.createServer((req, res) => {
    const parts = [];
    req.on("data", (d) => parts.push(d));
    req.on("end", async () => {
      const body = Buffer.concat(parts), s = { route: `${req.method} ${req.url.split("?")[0]}`, url: req.url, body: body.toString("utf8"), headers: req.headers };
      seen.push(s);
      const lie = p.lies?.(s);
      await lie?.before;
      if (lie?.dead) return req.socket.destroy();
      if (lie?.status) { res.writeHead(lie.status, { "content-type": "application/json" }); return res.end(JSON.stringify(lie.json)); }
      const up = http.request({ host: "127.0.0.1", port: gw.port, method: req.method, path: lie?.whole ? req.url.split("?")[0] : req.url, headers: { ...req.headers, "content-length": body.length } }, (r) => {
        const answer = [];
        r.on("data", (d) => answer.push(d));
        r.on("end", async () => {
          await lie?.after?.();
          s.answered = true;
          let raw = Buffer.concat(answer);
          if (lie?.lost) return req.socket.destroy();
          if (lie?.edit) raw = Buffer.from(JSON.stringify(lie.edit(JSON.parse(raw.toString("utf8")))));
          const headers = { ...r.headers, "content-length": raw.length };
          delete headers["transfer-encoding"];
          res.writeHead(r.statusCode, headers);
          res.end(raw);
        });
      });
      up.on("error", () => req.socket.destroy());
      up.end(body);
    });
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  p.base = `http://127.0.0.1:${srv.address().port}`;
  p.close = () => { srv.closeAllConnections(); srv.close(); };
  return p;
}

const built = new Map();
function phoneProgram(edit = null) {
  const key = JSON.stringify(edit);
  if (!built.has(key)) built.set(key, compileSwift(edit ? { ...SOURCES, [edit[0]]: replaced(SOURCES[edit[0]], edit[1]) } : SOURCES, DRIVER));
  return built.get(key);
}
/** The phone: `await phone("login", { a, b })` → `{ is, error, state }`. */
export function startPhone(edit) {
  const home = fs.mkdtempSync(path.join(folder, "phone-"));
  const child = spawn(phoneProgram(edit), [home], { stdio: ["pipe", "pipe", "pipe"] });
  const lines = readline.createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let err = "";
  child.stderr.on("data", (d) => { err += d; });
  const phone = async (what, more = {}) => {
    // An order that never ends leaves no turn to anything else in the app: then the phone ends, and the test with it.
    const deadline = setTimeout(() => child.kill("SIGKILL"), 90_000);
    child.stdin.write(`${JSON.stringify({ what, ...more })}\n`);
    const { value, done } = await lines.next();
    clearTimeout(deadline);
    if (done) throw new Error(`the phone ended at ${what}: ${err.slice(-600)}`);
    return JSON.parse(value);
  };
  phone.ok = async (what, more) => { const r = await phone(what, more); assert.equal(r.error, undefined, `${what}: ${r.error}`); return r; };
  phone.later = (what, more = {}) => phone.ok("later", { a: JSON.stringify({ what, ...more }) });
  phone.done = async (what) => (await phone.ok("laterDone", { a: what })).is;
  phone.end = () => new Promise((r) => { child.on("close", r); child.stdin.end(); setTimeout(() => child.kill("SIGKILL"), 5000).unref(); });
  return phone;
}

/** A gateway with an administrator and "ada", both as given; `released`: both as v0.15.1 left them (RELEASED); `edit`: a sabotage of the phone; `backend`: the port of a real backend in the place of the container. */
export async function world(run, { password = NEW, legacy = false, released = false, edit = null, backend = null } = {}) {
  const gw = await prepareSetup(released ? { before: asReleased } : {});
  let proxy, phone;
  try {
    if (!released) gw.users.createUser({ username: "root", password: "root-placeholder-pw", role: "admin" });
    const ada = released ? gw.users.listUsers().find((u) => u.username === "ada") : gw.users.createUser({ username: "ada", password, role: "user" });
    if (legacy) await toLegacy(gw, ada.id, password);
    if (backend) fs.writeFileSync(path.join(gw.state, "port"), String(backend));
    await gw.start();
    proxy = await recorder(gw);
    phone = startPhone(edit);
    const admin = newDevice(gw.base);
    await phone("server", { a: proxy.base });
    await run({ gw, proxy, phone, ada, admin, device: () => newDevice(gw.base) });
  } finally {
    await phone?.end();
    proxy?.close();
    await gw.end();
  }
}
/** A second device of ada, with the vault open: the reference device of the gateway. */
export async function secondDevice(device, password = OTHER) {
  const other = device(), { keys } = await other.signIn("ada", password);
  const { json } = await other.ask("GET", "/gw/vault"), { json: w } = await other.ask("POST", "/gw/vault/password-wrap", { proof: keys.proof });
  Object.assign(other, { userId: json.userId, keyGen: w.keyGen, vaultKey: openWrap(keys.kek, w.cipher, { kind: "password", userId: json.userId, wrapId: w.id, keyGen: w.keyGen }) });
  other.entry = async (username) => (await other.ask("GET", "/gw/vault")).json.entries.find((e) => e.username === username);
  /** Writes the login as it stands there now, with `more` changed. */
  other.write = async (username, more = {}) => {
    const e = await other.entry(username);
    const r = await other.vault("PUT", `/gw/vault/entries/${e.id}`, other.entryBody(e.id, { rev: e.rev, accessRev: e.accessRev, sites: e.sites, username, scopes: e.scopes, ...more }));
    assert.equal(r.status, 200, JSON.stringify(r.json));
  };
  return other;
}
/** Holds what waits for `held` until `release()`. */
export const gate = () => { let release; const held = new Promise((r) => { release = r; }); return { held, release }; };
export const until = async (check) => { while (!check()) await new Promise((r) => setImmediate(r)); };
/** The account as a gateway before 0.16 left it: scheme 1, the hash of the readable password. */
async function toLegacy(gw, id, password) {
  const { hash, salt } = await gw.users.newPassword(password);
  const db = new DatabaseSync(path.join(gw.data, "gateway.db"), { timeout: 5_000 });
  db.prepare("UPDATE users SET kdf_scheme = 1, kdf_salt = NULL, kdf_iterations = NULL, kdf_hash = NULL, raw_seen_at = NULL, provisional = 0, pass_hash = ?, salt = ? WHERE id = ?").run(hash, salt, id);
  db.close();
}

/** ada, whose first password the harness set in readable form, with a vault of her own. */
export async function withVault(phone, { on = true } = {}) {
  assert.equal((await phone.ok("login", { a: "ada", b: NEW })).state.needsNew, true);
  assert.equal((await phone("create", { a: NEW, on })).error, "NEW_PASSWORD");
  assert.equal((await phone.ok("password", { a: NEW, b: OTHER })).is, true);
  return phone.ok("create", { a: OTHER, on });
}
