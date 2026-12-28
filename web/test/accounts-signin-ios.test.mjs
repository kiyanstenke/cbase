// What the iOS app does around several accounts, COMPILED out of its sources (lib/swift-run.mjs) and run against the UI tests' fixture server.
//   (a) an account created for a sign-in goes when that is cancelled, when another one takes its place and when the page goes, also when the server
//       answers only afterwards; one that got through stays. One the server has refused ends with its sentence, until the next one begins
//   (b) the terminal of a sign-in: a further Codex account can ask for a code; letting go of an earlier one leaves the next alone; one the app does not
//       show is ended, and one the server started is shown also where the answer does not say `available`
//   (c) the label is not said twice; every list read and nothing else counts as one
//   (d) the rings name the account only where the provider has several
//   (e) usage begins with the account of the open workspace, which stands first; what somebody picked goes before
//   (f) an open chat takes the providers of the other account and keeps its choice, also when it has none; only the last answer counts; a
//       draft without a choice gets one
//   (g) the page and the chat use them (their text: SwiftUI does not run here; on the screen `AccountsUITests`)
// Web: accounts-ui.test.mjs (10) to (14). Counter-tests: each sabotage at the end, on a copy. macOS only (xcrun; latch.json `onlyMacOS`).
//
// Run:  node --test web/test/accounts-signin-ios.test.mjs
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import http from "node:http";
import { promisify } from "node:util";
import { resetAccounts, routesAccounts } from "../../mobile/test-fixtures/chat-gateway/routes-accounts.mjs";
import { routesChat } from "../../mobile/test-fixtures/chat-gateway/routes-chat.mjs";
import { NEXT, body, json, workspaceId } from "../../mobile/test-fixtures/chat-gateway/state.mjs";
import { compileSwift, cut, read, replaced } from "./lib/swift-run.mjs";

const ACCOUNTS = "ProviderAccounts.swift", STORE = "UsageStore.swift", FILTER = "Filter.swift", CONSOLE = "Console.swift", CHAT = "Chat.swift";
const PAGE = read("Settings", "ProviderSettings.swift"), ROWS = read("Settings", "AccountRows.swift");
const SOURCES = {
  ...Object.fromEntries(["APIClient.swift", "SSERows.swift", "JSONValue.swift", "DecodeHelpers.swift", "ApiContract.swift", "AccountModels.swift", "UsageModels.swift", ACCOUNTS].map((f) => [f, read("Models", f)])),
  "FirstLoad.swift": `import Foundation\n${cut(read("Kit", "FirstLoad.swift"), "struct FirstLoad", "/// In place of a list")}`,
  [STORE]: cut(read("Models", STORE), "import Foundation", "/// Neutral provider marks").replace("import SwiftUI", "import Combine"),
  [FILTER]: `import Foundation\n${cut(read("Settings", "UsageAccounts.swift"), "struct AccountFilter:", "struct AccountFilterRow")}`,
  [CONSOLE]: `import Foundation\nimport Combine\n${cut(PAGE, "@MainActor\nfinal class LoginConsole", "/// Login console for")}`,
  "Models.swift": `import Foundation\n${cut(read("Models", "Models.swift"), "struct ProviderModel:", "struct ProvidersResponse:")}\n${cut(read("Models", "AppModels.swift"), "struct TerminalSessionResponse", "\n}\n")}\n}`,
  [CHAT]: `import Foundation
struct ProvidersResponse: Decodable { let active: String; let providers: [Provider] }
struct ChatChoice { var provider = "", model = ""; let workspaceId: String }
@MainActor final class ChatViewModel {
  let client: APIClient, isDraft: Bool
  var chat: ChatChoice, providers: [Provider] = [], activeProvider = "", error = "", providersAsked = 0
  init(_ client: APIClient, _ chat: ChatChoice, draft: Bool) { (self.client, self.chat, isDraft) = (client, chat, draft) }
}
extension ChatViewModel {
${cut(read("Chat", "ChatViewModel+Server.swift"), "func loadDraftOptions()", "func ensureServerChat()")}
}
`,
  "Shims.swift": `import Foundation
func L(_ s: String, _ p: [String: Any] = [:]) -> String { s }
struct Attachment: Decodable {}
struct ChatArtifact: Decodable {}
enum Loc { static let locale = Locale(identifier: "en"); static var lang = "en" }
func locDate(fromServer ms: Double) -> Date { Date(timeIntervalSince1970: ms / 1000) }
@MainActor final class TerminalSession {
  static var killed: [String] = []
  let termId: String
  init(id: String, title: String, termId: String, client: APIClient, apiBase: String) { self.termId = termId }
  func start() async {}
  func kill() async throws { Self.killed.append(termId) }
}
`,
};
const DRIVER = `
func decoded<T: Decodable>(_ type: T.Type, _ text: String) -> T { try! JSONDecoder().decode(type, from: Data(text.utf8)) }
let ws = CommandLine.arguments[2], work = "claude-1a2b3c4d"
let client = APIClient(baseURL: URL(string: CommandLine.arguments[1])!)
struct Say: Encodable { var several: Bool? = nil; var connected: [String: Bool]? = nil; var usage: [String: Int]? = nil; var twice: String? = nil }
func say(_ s: Say) async throws { _ = try await client.send("/fixture/accounts", body: s) }
func hold(_ path: String, _ on: Bool) async throws { _ = try await client.send("/fixture/hold", body: ["path": on ? path : ""]) }
func held() async throws { _ = try await client.send("/fixture/held") }
@MainActor func ids() async throws -> [String] { try await client.loadAccounts().map(\\.id) }
@MainActor func run() async throws -> [String: Any] {
  var out: [String: Any] = [:]
  let page = SignInModel()
  page.arrive()
  try await page.add(to: "claude", client)
  let first = page.open
  try await page.cancel(client)
  out["cancelled"] = ["\\(first?.account ?? "-") \\(first?.fresh == true)", page.open?.account ?? "-"] + (try await ids())
  try await page.add(to: "claude", client)
  try await page.begin(.init(provider: "codex", account: "codex"), client)
  out["replaced"] = [page.open?.account ?? "-"] + (try await ids())
  try await page.add(to: "claude", client)
  page.withCode()
  out["code"] = "\\(page.open?.account ?? "-") \\(page.open?.code == true)"
  await page.leave(client).value
  out["left"] = [page.open?.account ?? "-"] + (try await ids())
  page.arrive()
  try await hold("/api/accounts", true)
  let late = Task { try await page.add(to: "codex", client) }
  try await held()
  await page.leave(client).value
  try await hold("", false)
  try await late.value
  out["late"] = [page.open?.account ?? "-"] + (try await ids())
  page.arrive()
  try await page.add(to: "claude", client)
  try await say(Say(connected: [page.open!.account: true]))
  await page.leave(client).value
  out["through"] = try await ids()

  page.arrive()
  try await page.add(to: "codex", client)
  let mine = page.open!.account
  var refusal = ["\\(page.ended(by: try await client.loadSignIns()))"]
  try await say(Say(twice: mine))
  refusal += ["\\(page.ended(by: try await client.loadSignIns()))", page.open?.account ?? "-", page.refused.replacingOccurrences(of: mine, with: "?")]
  try await page.begin(.init(provider: "codex", account: "codex"), client)
  refusal += [page.refused, "\\(page.ended(by: try await client.loadSignIns()))"]
  page.gotThrough()
  out["refusal"] = refusal

  let console = LoginConsole()
  func shown() async { while console.terminal == nil, TerminalSession.killed.count < 2 { await Task.yield(); try? await Task.sleep(nanoseconds: 1_000_000) } }
  let one = console.start("/api/account/codex/connect", account: "codex-00000004", code: false, client: client)
  await shown()
  let two = console.start("/api/account/codex/connect", account: "codex-00000004", code: true, client: client)
  console.end(one)
  await shown()
  let before = TerminalSession.killed.count
  console.end(two)
  out["console"] = ["\\(before)", console.terminal == nil ? "ended" : "open"]
  let there = console.start(client: client) { decoded(TerminalSessionResponse.self, "{\\"id\\":\\"there\\",\\"shell\\":\\"codex\\"}") }
  while console.terminal == nil, console.error.isEmpty { await Task.yield() }
  let shownThere = console.terminal?.termId ?? "-"
  console.end(there)
  _ = console.start(client: client) { decoded(TerminalSessionResponse.self, "{\\"id\\":\\"unseen\\",\\"available\\":false,\\"error\\":\\"no\\"}") }
  while console.error.isEmpty, console.terminal == nil { await Task.yield() }
  for _ in 0..<1000 where !TerminalSession.killed.contains("unseen") { await Task.yield() }
  out["unseen"] = [shownThere, console.error, "\\(TerminalSession.killed.contains("unseen"))"]

  func about(_ label: String) -> String { decoded(ProviderAccount.self, "{\\"id\\":\\"claude\\",\\"provider\\":\\"claude\\",\\"label\\":\\"\\(label)\\",\\"address\\":\\"a@example.com\\",\\"plan\\":\\"max\\"}").about }
  out["about"] = [about("Work"), about("a@example.com"), about("a@example.com · Max")]
  let list = AccountsModel()
  await list.read(client)
  await list.read(client)
  await list.read(APIClient(baseURL: URL(string: "http://127.0.0.1:1")!))
  out["reads"] = list.reads

  let store = UsageStore(client: client)
  store.work(in: ws, with: AccountChoice())
  await store.refresh()
  var named = [store.rings.map(\\.name)]
  try await say(Say(several: true, usage: ["claude": 37, work: 21, "codex-9f8e7d6c": 12]))
  let choice = try await client.chooseAccount(workspaceId: ws, provider: "claude", account: work)
  store.work(in: ws, with: decoded(AccountChoice.self, "{\\"claude\\":\\"\\(work)\\",\\"codex\\":\\"codex-9f8e7d6c\\"}"))
  await store.refresh()
  named.append(store.rings.map(\\.name))
  out["rings"] = named

  let several = try await client.loadAccounts().several("claude").filter { !$0.id.hasSuffix("00000005") }
  func shows(_ f: AccountFilter) -> [String] { [f.account(several, window: "session") ?? "-", f.account(several, window: "30d") ?? "-"] + f.inOrder(several).map(\\.id) }
  out["filter"] = [shows(AccountFilter()), shows(AccountFilter(ours: choice.claude)), shows(AccountFilter(picked: "claude", ours: choice.claude)), shows(AccountFilter(ours: "claude-gone"))]

  let chat = ChatViewModel(client, ChatChoice(provider: "claude", model: "its-own", workspaceId: ws), draft: false)
  await chat.rereadProviders()
  var seen = [chat.providers.isEmpty ? "none" : "read", chat.chat.provider, chat.chat.model]
  let plain = ChatViewModel(client, ChatChoice(workspaceId: ws), draft: false)
  await plain.rereadProviders()
  seen.append("\\(plain.chat.provider)-\\(plain.chat.model)")
  let draft = ChatViewModel(client, ChatChoice(workspaceId: ws), draft: true)
  await draft.rereadProviders()
  seen += [draft.chat.provider, draft.chat.model]
  try await hold("/api/providers", true)
  let old = Task { await chat.rereadProviders() }
  try await held()
  await chat.rereadProviders()
  chat.providers = []
  try await hold("", false)
  await old.value
  seen.append(chat.providers.isEmpty ? "the last one" : "the late one")
  out["chat"] = seen
  return out
}
do { print(String(data: try JSONSerialization.data(withJSONObject: await run()), encoding: .utf8)!) } catch { print("{\\"failed\\":\\"\\(error)\\"}") }
`;

// The fixture's own routes; one answer can be held back.
let server, base, bodies = [], hold = null;
const gate = () => { let open; const wait = new Promise((r) => { open = r; }); return { wait, open }; };
before(async () => {
  server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://x"), ctx = { req, res, url, path: url.pathname, method: req.method };
    if (url.pathname === "/fixture/hold") {
      const { path } = await body(req);
      if (path) hold = { path, came: gate(), go: gate() }; else { hold?.go.open(); }
      return json(res, 200, {});
    }
    if (url.pathname === "/fixture/held") { await hold.came.wait; return json(res, 200, {}); }
    if (hold?.path === url.pathname) { const h = hold; hold = { ...h, path: null }; h.came.open(); await h.go.wait; }
    if (/connect$/.test(url.pathname)) { const said = await body(req); bodies.push(said); return json(res, 201, { id: `t${bodies.length}`, available: true }); }
    for (const route of [routesAccounts, routesChat]) if ((await route(ctx)) !== NEXT) return;
    json(res, 404, { error: "not found" });
  });
  await new Promise((r) => { server.listen(0, "127.0.0.1", r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { server.closeAllConnections(); await new Promise((r) => { server.close(r); }); });

async function run(edits = {}) {
  const sources = { ...SOURCES };
  for (const [file, edit] of Object.entries(edits)) sources[file] = replaced(sources[file], edit);
  resetAccounts();
  [bodies, hold] = [[], null];
  const program = compileSwift(sources, DRIVER);
  const { stdout } = await promisify(execFile)(program, [base, workspaceId], { timeout: 60_000 });
  return JSON.parse(stdout);
}
const THREE = ["claude", "codex", "openrouter"], W = "claude-1a2b3c4d";
function check(got) {
  assert.equal(got.failed, undefined, got.failed);
  assert.deepEqual(got.cancelled, ["claude-00000001 true", "-", ...THREE]);
  assert.deepEqual([got.replaced, got.code, got.left], [["codex", ...THREE], "claude-00000003 true", ["-", ...THREE]]);
  assert.deepEqual([got.late, got.through], [["-", ...THREE], ["claude", "claude-00000005", "codex", "openrouter"]]);
  assert.deepEqual([got.refusal.slice(0, 3), got.refusal[3].includes("anna@example.com"), got.refusal.slice(4)], [["false", "true", "-"], true, ["", "false"]]);
  assert.deepEqual([bodies, got.console], [[{ account: "codex-00000004" }, { account: "codex-00000004", device: true }], ["1", "ended"]]);
  assert.deepEqual(got.unseen, ["there", "no", "true"]);
  assert.deepEqual([got.about, got.reads], [["Max · a@example.com", "Max", ""], 2]);
  assert.deepEqual(got.rings.map((r) => [...r].sort()), [["Claude (anna@example.com)", "Codex"], ["Claude (Work)", "Codex (build@example.com)"]]);
  assert.deepEqual(got.filter, [["claude", "-", "claude", W], [W, "-", W, "claude"], ["claude", "claude", W, "claude"], ["claude", "-", "claude", W]]);
  assert.deepEqual(got.chat, ["read", "claude", "its-own", "-", "codex", "gpt-5.6-sol", "the last one"]);
}
test("(a) to (f) what the app does", async () => check(await run()));

const uses = (page = PAGE, rows = ROWS, chat = read("Chat", "ChatView.swift"), subscription = read("Settings", "UsageSubscription.swift"), money = read("Settings", "UsageOpenRouter.swift")) => {
  assert.match(page, /\.onAppear \{ signing\.arrive\(\) \}\s*\.onDisappear \{ signing\.leave\(session\.client\) \}/);
  for (const [what, name] of [["the first key", "save(_ snapshot"], ["the key goes", "removeKey()"], ["the only account signed out", "logout(_ id"]]) assert.match(cut(page, `private func ${name}`, "\n    }\n"), /await reread\(/, what);
  assert.match(cut(page, "private func reread(", "\n    }\n"), /await load\(after: failure\)\s*await accounts\.read\(session\.client\)/);
  assert.match(page, /AccountRow\(account: a, reads: accounts\.reads, keys: keys,/);
  assert.match(page, /loadSignIns\(\)[\s\S]{0,120}if signing\.ended\(by: now\) \{ return await accounts\.read\(client\) \}/);
  assert.match(page, /if !signing\.refused\.isEmpty \{\s*Section \{ Label\(signing\.refused,/);
  assert.match(page, /if sheet\.deed == \.key \{ keys \+= 1 \}/);
  assert.match(rows, /\.task\(id: Asked\(connected: account\.connected, reads: reads, keys: keys\)\)/);
  assert.match(cut(rows, "private func read() async", "guard account.connected"), /if ofKeys != keys \{ \(left, reason, ofKeys\) = \(nil, "", keys\) \}/, "the number of the old key goes first");
  assert.match(chat, /\.onChange\(of: state\.accountsTick\) \{ Task \{ await model\.rereadProviders\(\) \} \}/);
  for (const usage of [subscription, money]) {
    assert.match(usage, /AccountFilter\(picked: picked, ours: state\.activeChoice\?\[provider\] \?\? ""\)/);
    assert.match(usage, /ForEach\(filter\.inOrder\(several\)\)/);
  }
};
test("(g) the page, the rows, the chat and usage use them", () => uses());

const red = (edits) => assert.rejects(async () => check(await run(edits)), (e) => (e.code === "ERR_ASSERTION" && !/anchor/.test(e.message)) || assert.fail(e));
for (const [what, file, edit] of [
  ["(a) the cancelled account stays", ACCOUNTS, ["        try await letGo(mine, client)\n", ""]],
  ["(a) the replaced one stays", ACCOUNTS, ["if before?.account != next.account { try await letGo(before, client) }", "_ = before"]],
  ["(a) the page takes nothing along", ACCOUNTS, ["if let client { try? await letGo(mine, client) }", "_ = mine"]],
  ["(a) one made after the page went stays", ACCOUNTS, ["guard here else { return try await letGo(fresh, client) }", "if !here { return }"]],
  ["(a) one that got through goes", ACCOUNTS, ["if let mine, !mine.connected { try", "if let mine { try"]],
  ["(a) any refusal ends a sign-in", ACCOUNTS, ["first(where: { $0.account == mine.account })", "first"]],
  ["(a) the sentence of the one before stays", ACCOUNTS, ["        refused = \"\"\n", ""]],
  ["(c) the label is said twice", ACCOUNTS, ['!label.components(separatedBy: " · ").contains($0)', "$0 != label"]],
  ["(c) a list read does not count", ACCOUNTS, ["            reads += 1\n", ""]],
  ["(b) the code is not asked for", CONSOLE, ["device: code ? true : nil", "device: nil"]],
  ["(b) the one before ends the next", CONSOLE, ["guard mine == round else { return }\n        round += 1", "round += 1"]],
  ["(b) a terminal nobody sees goes on", CONSOLE, ["if !response.id.isEmpty { leave(created) }", ""]],
  ["(d) the ring does not say whose it is", STORE, ['"\\(provider) (\\($0))"', "provider"]],
  ["(e) usage begins with the first account", FILTER, ["inOrder(several).first?.id", "several.first?.id"]],
  ["(f) a chat gets a choice nobody made", CHAT, ["guard isDraft else { return }", ""]],
  ["(f) a late answer counts", CHAT, [", mine == providersAsked else", ", mine > 0 else"]],
]) test(`counter-test: ${what}`, () => red({ [file]: edit }));
