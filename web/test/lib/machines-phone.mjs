// The iPhone's side of the connected machines without the views: Models/MachinesStore.swift with everything it stands on, COMPILED out of the app's
// sources (swift-run.mjs) and driven line by line. Its keys are ordinary ones in memory (`InjectedMachineKeys`), its files lie in a folder of the test.
//
//   phone({ base, cookie, keys }, async (say) => …)   say(what, more) → { is, no, state }: what the order answered, why not, and what the app holds now
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { compileSwift, read } from "./swift-run.mjs";

const debug = (text) => text.replaceAll("#if DEBUG", "#if true");
export const SOURCES = {
  ...Object.fromEntries(["APIClient.swift", "SSERows.swift", "JSONValue.swift", "DecodeHelpers.swift", "ApiContract.swift", "MachineModels.swift", "MachineRules.swift", "MachinesStore.swift", "MachineRemoval.swift"].map((f) => [f, read("Models", f)])),
  "MachineApproval.swift": debug(read("Kit", "MachineApproval.swift")),
  "Shims.swift": `import Foundation
func L(_ s: String, _ p: [String: CustomStringConvertible] = [:]) -> String { p.reduce(s) { $0.replacingOccurrences(of: "{\\($1.key)}", with: $1.value.description) } }
struct Attachment: Decodable {}
struct ChatArtifact: Decodable {}
struct Chat: Decodable { let id: String; var instance: String? }
/// What the app remembers, in memory: nothing of a test is written to the preferences of whoever runs it.
final class Shelf: UserDefaults, @unchecked Sendable {
  private var held: [String: Double] = [:]
  override func double(forKey key: String) -> Double { held[key] ?? 0 }
  override func set(_ value: Double, forKey key: String) { held[key] = value }
}
`,
};
const DRIVER = `import Combine
setvbuf(stdout, nil, _IOLBF, 0)
struct Order: Decodable { let what: String; var id, chat, name, text, kind, ref, folder, place, way: String?; var on, yes: Bool?; var n: Int?; var list: [String]?; var event: JSONValue? }
let given = CommandLine.arguments
let client = APIClient(baseURL: URL(string: given[1])!, cookies: given[2].isEmpty ? [] : [HTTPCookie(properties: [.name: String(given[2].split(separator: "=")[0]), .value: String(given[2].split(separator: "=", maxSplits: 1)[1]), .domain: "127.0.0.1", .path: "/"])!])
let folder = URL(fileURLWithPath: given[3])
let store = MachinesStore(shelf: Shelf(), keys: InjectedMachineKeys(kind: given[4]), keyShelf: MachineKeyShelf(file: folder.appending(path: "machine-keys.json")))
var removal: MachineRemoval?
var opened: MachinesStore.ChatMachine?
var later: [Task<Void, Never>] = []
struct Nothing: LocalizedError { let errorDescription: String? }
func strings(_ list: [MachineCopy]?) -> Any { list.map { $0.map { "\\($0.id) \\($0.state) \\($0.chats.map(\\.id).joined(separator: ","))" } } ?? "unread" }
@MainActor func state() -> [String: Any] {
  func phoneAt(_ m: OwnMachine) -> String { switch store.phone(m) { case .none: "none"; case .waiting: "waiting"; case .ready: "ready" } }
  return ["own": store.own.map { $0.map { ["id": $0.id, "name": $0.name, "max": $0.maxChats, "state": $0.state, "stopId": $0.stopId ?? "", "connected": $0.connected, "phone": phoneAt($0), "phones": $0.approvers.map(\\.name), "grants": $0.grants.map { "\\($0.kind) \\($0.name) \\($0.confirmed ? "on" : $0.approved ? "approved" : "wished")" }] } } ?? "unread" as Any,
    "here": store.here.map { $0.map(\\.id) } ?? "unread" as Any, "copies": strings(store.copies), "reason": store.reason, "copiesReason": store.copiesReason, "older": store.older, "runs": store.runs.mapValues { "\\($0.waits)" }, "steps": store.steps.mapValues { $0.step ?? "waits" },
    "ticks": store.dataTicks, "new": store.new.map(\\.id), "looked": store.lookedFor.sorted(), "keys": store.entries.map { "\\($0.machine) \\($0.approver)" }]
}
@MainActor func m(_ o: Order) throws -> OwnMachine { if let m = store.machine(o.id!) { return m }; throw Nothing(errorDescription: "no such machine") }
@MainActor func perform(_ o: Order) async throws -> Any? {
  switch o.what {
  case "attach": store.attach(client: client, account: o.name ?? "ada")
  case "detach": store.detach()
  case "read": await store.read()
  case "readLater": later.append(Task { await store.read() })
  case "readAgain": await store.readAgain()
  case "join": for t in later { await t.value }; later = []
  case "tell": store.heard(o.event!); await Task.yield()
  case "tellChat": store.heardAtChat(o.event!)
  case "look": await store.lookFor([o.text])
  case "on": return store.chatMachine(o.text).map { "\\($0.name) \\($0.known) \\($0.copy?.root ?? "-")" } ?? "server"
  // A sheet that was opened for a chat there, asked again; o.chat: where the chat works now, "" on the server.
  case "opens": opened = store.chatMachine(o.text)
  case "still": let now = store.now(opened!, o.chat); return "\\(now.name) \\(now.machine?.connected == true) \\(now.copyId)"
  case "saw": store.sawAll()
  case "pairing": let p = try await store.pairing(o.text!); return "\\(p.name) \\(MachineRules.platformText(p.platform))"
  case "approve": try await store.approvePairing(o.text!)
  case "change": try await store.change(m(o), name: o.name, maxChats: o.n)
  case "grant": try await store.setGrant(m(o), GrantWish(kind: o.kind!, ref: o.ref!, name: o.name!), on: o.on!)
  case "addPhone": guard let code = MachineApproval.code(o.text!) else { return "no code" }; try await store.addPhone(m(o), code: code, name: MachineApproval.cleanName(o.name!))
  case "removePhone": try await store.removePhone(o.id!, store.entries.last { $0.machine == o.id! }!.approver)
  case "confirm": let at = try m(o); try await store.confirm(at, at.grants.filter { !$0.confirmed && !$0.approved && (o.list?.contains($0.name) ?? true) }.map(MachineApproval.Item.init))
  case "start": try await store.start(m(o), stopId: o.text ?? m(o).stopId ?? "")
  case "stop": try await store.stop(o.id!)
  case "remove": try await store.remove(o.id!)
  case "move": let a = try await store.move(o.chat!, PlaceWish(place: o.place!, folder: o.folder, when: o.way)); return ["state": a.state, "instance": a.chat.instance ?? "", "came": (a.fetched?.branches ?? []).filter(\\.hasWork).map(\\.title)] as [String: Any]
  case "bring": return try await store.bring(o.id!, as: o.way!).map { "\\($0.repo) \\($0.state)" }
  case "folders": return try await store.folders(o.id!, path: o.folder!, chatId: o.chat, projectId: o.ref, workspaceId: o.text ?? "w1").folders.map(\\.name)
  case "data": return try await store.data(o.chat!).map { "\\($0.waits) \\($0.services.map(\\.name).joined(separator: ","))" } ?? "nothing"
  case "services": return try await store.services(o.chat!).map { s in ["instance": s.instance ?? "", "shown": s.shown.map { "\\($0.id) \\($0.title): \\($0.state(on: "Workbench")) \\($0.exposed.map(\\.port))" }] } ?? "nothing"
  case "startService": try await store.startService(o.n!, in: o.place!)
  case "stopService": try await store.stopService(o.n!, in: o.place!)
  case "serviceLog": return try await store.serviceLog(o.n!, in: o.place!)
  case "removeCopy": try await store.removeCopy(o.id!, force: o.yes ?? false)
  case "stopAndWaitLater": later.append(Task { try? await store.stopAndWait(o.list!) })
  case "asks": let r = MachineRemoval(store: store, machine: try m(o)); removal = r; await r.look(); return removing()
  case "removes": let gone = await removal!.remove(); return removing().merging(["gone": gone]) { $1 }
  case "removesLater": later.append(Task { _ = await removal!.remove() })
  case "turned": await removal!.turned(); return removing()
  case "closes": removal!.close()
  default: throw Nothing(errorDescription: "no order \\(o.what)")
  }
  return nil
}
@MainActor func removing() -> [String: Any] {
  let r = removal!, t = r.there
  return ["unknown": t?.unknown ?? true, "chats": t?.chats.map(\\.id) ?? [], "runs": t?.runs.map(\\.id) ?? [], "alone": t?.alone.map(\\.id) ?? [], "anyway": r.anyway, "error": r.error]
}
while let line = await Task.detached(operation: { readLine() }).value {
  let o = try JSONDecoder().decode(Order.self, from: Data(line.utf8))
  var out: [String: Any] = [:]
  do { out["is"] = try await perform(o) ?? NSNull() } catch { out["no"] = ["text": error.localizedDescription, "code": (error as? MachineRefused)?.code ?? (error as? APIError)?.code ?? "", "kind": "\\((error as? MachineKeyError).map { "\\($0)" } ?? "")"].merging(MachinePortHolder(error).map { ["by": "\\($0.serviceId) \\($0.instance)"] } ?? [:]) { $1 } }
  out["state"] = state()
  print(String(data: try JSONSerialization.data(withJSONObject: out), encoding: .utf8)!)
}
`;
const programs = new Map();
export async function phone({ base, cookie = "", keys = "success", sources = SOURCES }, run) {
  if (!programs.has(sources)) programs.set(sources, compileSwift(sources, DRIVER));
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-phone-"));
  const child = spawn(programs.get(sources), [base, cookie, folder, keys], { stdio: ["pipe", "pipe", "inherit"] });
  const lines = readline.createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  try {
    return await run(async (what, more = {}) => {
      child.stdin.write(`${JSON.stringify({ what, ...more })}\n`);
      const { value, done } = await lines.next();
      assert.ok(!done, `the program ended at ${what}`);
      return JSON.parse(value);
    });
  } finally {
    child.kill("SIGKILL");
    fs.rmSync(folder, { recursive: true, force: true });
  }
}
