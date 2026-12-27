// The seam "accounts" of the iOS app: Models/ProviderAccounts.swift and what hangs on it, COMPILED out of the app's sources (lib/swift-run.mjs)
// and asked against the UI tests' fixture server, which answers with the names of the server's contract (account/accounts-contract.js).
//   (a) every list, code and event of the contract stands in the app with its value; a new one without a line here is red
//   (b) an account, a choice, the `others` of a wait and a refused removal arrive with every field of the contract and its value; from a server
//       that says nothing about them the first accounts hold
//   (c) the requests: the first account is never named, a further one always; providers are asked for the workspace
//   (d) the rings (`UsageStore`): nothing is asked before the choice is known; with another account the old value is gone before the new one is
//       asked, also when that fails, and an answer that comes late counts no more
//   (e) the words are those of the web, in English and German
// Web: accounts-binding.test.mjs. In the app: `AccountsUITests`. Counter-tests: a field renamed in the server => (b); each sabotage below (on a
// copy) is caught by its check. macOS only (xcrun; latch.json `onlyMacOS`).
//
// Run:  node --test web/test/accounts-binding-ios.test.mjs
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import { promisify } from "node:util";
import * as V from "../../server/backend/electron/server/account/accounts-contract.js";
import { resetAccounts, routesAccounts } from "../../mobile/test-fixtures/chat-gateway/routes-accounts.mjs";
import { routesChat } from "../../mobile/test-fixtures/chat-gateway/routes-chat.mjs";
import { NEXT, json, workspaceId } from "../../mobile/test-fixtures/chat-gateway/state.mjs";
import { compileSwift, cut, read, replaced } from "./lib/swift-run.mjs";

const ACCOUNTS = "ProviderAccounts.swift", STORE = "UsageStore.swift", WAIT = "Wait.swift";
const SOURCES = {
  ...Object.fromEntries(["APIClient.swift", "SSERows.swift", "JSONValue.swift", "DecodeHelpers.swift", "ApiContract.swift", "AccountModels.swift", "UsageModels.swift", ACCOUNTS].map((f) => [f, read("Models", f)])),
  "FirstLoad.swift": `import Foundation\n${cut(read("Kit", "FirstLoad.swift"), "struct FirstLoad", "/// In place of a list")}`,
  [STORE]: cut(read("Models", STORE), "import Foundation", "/// Neutral provider marks").replace("import SwiftUI", "import Combine"),
  [WAIT]: `import Foundation\n${cut(read("Models", "WorkflowModels.swift"), "struct LimitWaitState:", "struct SkillDetail")}\n${cut(read("Models", "Models.swift"), "struct Workspace: Codable", "struct Chat: Codable")}\n${cut(read("Models", "Models.swift"), "struct ProviderModel:", "struct ProvidersResponse:")}`,
  "Shims.swift": `import Foundation
func L(_ s: String, _ p: [String: Any] = [:]) -> String { s }
struct Attachment: Decodable {}
struct ChatArtifact: Decodable {}
enum Loc { static let locale = Locale(identifier: "en"); static var lang = "en" }
func locDate(fromServer ms: Double) -> Date { Date(timeIntervalSince1970: ms / 1000) }
struct Project: Codable, Hashable, Sendable { let id: String }
`,
};
// Each answer as [[field, value]] in the order of the type, so a missing one and a mixed-up one both show.
const DRIVER = `
func fields(_ x: Any) -> [[String]] { Mirror(reflecting: x).children.map { [$0.label ?? "", "\\($0.value)"] } }
func decoded<T: Decodable>(_ type: T.Type, _ text: String) -> T { try! JSONDecoder().decode(type, from: Data(text.utf8)) }
let a = CommandLine.arguments, ws = a[2]
let client = APIClient(baseURL: URL(string: a[1])!)
struct Give: Encodable { var usage: [String: Int?]? = nil }
@MainActor func rings(_ s: UsageStore) -> [String] { s.rings.map { "\\($0.id) \\(Int($0.percent))" } }
@MainActor func run() async throws -> [String: Any] {
  var out: [String: Any] = [:]
  out["contract"] = ["codes": AccountContract.codes, "nameMax": AccountContract.nameMax, "choice": AccountContract.choiceEvent, "accounts": AccountContract.accountsEvent]
  out["account"] = fields(decoded(ProviderAccount.self, a[3]))
  out["choice"] = [fields(decoded(AccountChoice.self, a[4])), fields(decoded(AccountChoice.self, "{}")), fields(AccountChoice(event: decoded(JSONValue.self, a[4])))]
  out["others"] = [decoded(LimitWaitState.self, "{\\"others\\":[\\(a[5])]}").others.map(fields), decoded(LimitWaitState.self, "{}").others.map(fields)]
  out["refused"] = [decoded(APIClient.AccountList.self, "{\\"accounts\\":[],\\"refused\\":[\\(a[6]),{}]}").refused.map(fields), decoded(APIClient.AccountList.self, "{\\"accounts\\":[]}").refused.map(fields)]
  out["workspace"] = [decoded(Workspace.self, "{\\"id\\":\\"w\\",\\"accounts\\":\\(a[4])}").accounts.claude, decoded(Workspace.self, "{\\"id\\":\\"w\\"}").accounts.claude]
  _ = try await client.send("/fixture/accounts", body: ["several": true])
  let all = try await client.loadAccounts()
  out["several"] = ["claude", "codex", "openrouter"].map { all.several($0).map(\\.label) }
  out["one"] = Array(all.prefix(1)).several("claude").count
  out["further"] = all.map { $0.further ?? "-" }
  let choice = try await client.chooseAccount(workspaceId: ws, provider: "claude", account: "claude-1a2b3c4d")
  out["chosen"] = [choice.claude, choice.codex]
  do { try await client.removeAccount("claude-1a2b3c4d"); out["held"] = "removed" } catch { out["held"] = AccountInUse(error).map { [$0.workspaces.map(\\.id), $0.workspaces.map(\\.name), $0.running.map(\\.id)] } ?? "\\(error)" }
  _ = try await client.send("/fixture/accounts", body: ["running": ["openrouter-0a1b2c3d": [["title": "In the background"]]]])
  do { try await client.removeAccount("openrouter-0a1b2c3d") } catch { out["background"] = AccountInUse(error)?.running.map { [$0.id, $0.name] } }
  _ = try await client.addAccount(.init(provider: "claude"))
  try await client.changeAccount("codex", .init(name: "Mine"))

  _ = try await client.send("/fixture/accounts", body: ["usage": ["claude": 37, "claude-1a2b3c4d": 21]])
  let store = UsageStore(client: client)
  await store.refresh()
  var said = [rings(store)]
  store.work(in: ws, with: AccountChoice())
  await store.refresh()
  said.append(rings(store))
  _ = try await client.send("/fixture/accounts", body: Give(usage: ["claude-1a2b3c4d": nil]))
  store.work(in: ws, with: choice)
  said.append(rings(store))
  await store.refresh()
  said.append(rings(store))
  _ = try await client.send("/fixture/accounts", body: ["usage": ["claude-1a2b3c4d": 21]])
  await store.refresh()
  said.append(rings(store))
  // Asked for this account, answered after the next choice.
  _ = try await client.send("/fixture/hold", body: ["on": true])
  let late = Task { await store.refresh() }
  _ = try await client.send("/fixture/held")
  store.work(in: ws, with: AccountChoice())
  _ = try await client.send("/fixture/hold", body: ["on": false])
  await late.value
  said.append(rings(store))
  out["rings"] = said
  return out
}
do { print(String(data: try JSONSerialization.data(withJSONObject: await run()), encoding: .utf8)!) } catch { print("{\\"failed\\":\\"\\(error)\\"}") }
`;

// ── The server: the fixture's own routes, and one answer that waits ──
let server, base, asked = [], hold = null, reached = null;
before(async () => {
  server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://x"), ctx = { req, res, url, path: url.pathname, method: req.method };
    if (url.pathname === "/fixture/hold") {
      let body = ""; for await (const c of req) body += c;
      if (JSON.parse(body).on) { let give, came; hold = { wait: new Promise((r) => { give = r; }) }; hold.give = give; reached = { wait: new Promise((r) => { came = r; }) }; reached.give = came; } else { hold?.give(); hold = null; }
      return json(res, 200, {});
    }
    if (url.pathname === "/fixture/held") { await reached.wait; return json(res, 200, {}); }
    if (!url.pathname.startsWith("/fixture/")) asked.push(`${req.method} ${url.pathname}${url.search}`);
    if (hold && url.pathname === "/api/usage") { reached.give(); await hold.wait; }
    for (const route of [routesAccounts, routesChat]) if ((await route(ctx)) !== NEXT) return;
    json(res, 404, { error: "not found" });
  });
  await new Promise((r) => { server.listen(0, "127.0.0.1", r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { server.closeAllConnections(); await new Promise((r) => { server.close(r); }); });

const EXAMPLE = { id: "claude-1a2b3c4d", provider: "claude", first: true, name: "Work", label: "Work!", address: "team@example.com", plan: "team", connected: true, workspaces: ["w1"], running: 2 };
const swift = (v) => (Array.isArray(v) ? `[${v.map((x) => `"${x}"`).join(", ")}]` : String(v));
const choiceOf = (C) => Object.fromEntries(C.CHOICE_FIELDS.map((p) => [p, `${p}-1`]));
async function run(edits = {}, C = V) {
  const sources = { ...SOURCES };
  for (const [file, edit] of Object.entries(edits)) sources[file] = replaced(sources[file], edit);
  resetAccounts();
  asked = [];
  const program = compileSwift(sources, DRIVER);
  const { stdout } = await promisify(execFile)(program, [base, workspaceId, JSON.stringify(Object.fromEntries(C.ACCOUNT_FIELDS.map((f) => [f, EXAMPLE[f] ?? "?"]))), JSON.stringify(choiceOf(C)),
    JSON.stringify(Object.fromEntries(C.OTHER_FIELDS.map((f) => [f, `the ${f}`]))), JSON.stringify(Object.fromEntries(C.REFUSED_FIELDS.map((f) => [f, `the ${f}`])))]);
  return { ...JSON.parse(stdout), asked };
}
const pairs = (o) => Object.entries(o).map(([k, v]) => [k, swift(v)]);
const W = "claude-1a2b3c4d";
function check(got, C = V) {
  assert.equal(got.failed, undefined, got.failed);
  assert.deepEqual(got.contract, { codes: { ...C.ACCOUNT_CODES }, nameMax: C.ACCOUNT_NAME_MAX, choice: C.CHOICE_EVENT, accounts: C.ACCOUNTS_EVENT });
  assert.deepEqual(got.account, C.ACCOUNT_FIELDS.map((f) => [f, swift(EXAMPLE[f])]));
  assert.deepEqual(got.choice, [pairs(choiceOf(C)), C.CHOICE_FIELDS.map((p) => [p, p]), pairs(choiceOf(C))]);
  assert.deepEqual(got.others, [[C.OTHER_FIELDS.map((f) => [f, `the ${f}`])], []]);
  assert.deepEqual(got.refused, [[C.REFUSED_FIELDS.map((f) => [f, `the ${f}`])], []]);
  assert.deepEqual(got.workspace, ["claude-1", "claude"]);
  assert.deepEqual([got.several, got.one, got.further], [[["anna@example.com", "Work"], ["anna@example.com", "build@example.com"], ["OpenRouter 1", "Research"]], 0, ["-", W, "-", "codex-9f8e7d6c", "-", "openrouter-0a1b2c3d"]]);
  assert.deepEqual([got.chosen, got.held], [[W, "codex"], [[workspaceId], ["Mobile Fixture"], []]]);
  assert.deepEqual(got.background, [["", "In the background"]], "work without a chat");
  const seen = (re) => [...new Set(got.asked.filter((a) => re.test(a)))].sort();
  assert.deepEqual(seen(/^(POST|PUT|PATCH|DELETE)/), [`DELETE /api/accounts/${W}`, "DELETE /api/accounts/openrouter-0a1b2c3d", "PATCH /api/accounts/codex", "POST /api/accounts", `PUT /api/workspaces/${workspaceId}/accounts`]);
  assert.deepEqual(seen(/usage|providers/), [`GET /api/providers?workspace=${workspaceId}`, "GET /api/usage", "GET /api/usage/codex", `GET /api/usage?account=${W}`]);
  const claude = got.rings.map((r) => r.filter((x) => x.startsWith("claude")));
  assert.deepEqual(claude, [[], ["claude 37"], [], [], ["claude 21"], []]);
  assert.equal(got.rings[2].some((r) => r.startsWith("codex")), true, "the other provider's value went too");
}

test("(a) (b) (c) (d) the app against the contract", async () => {
  assert.deepEqual(Object.keys(V).sort(), ["ACCOUNTS_EVENT", "ACCOUNT_CODES", "ACCOUNT_FIELDS", "ACCOUNT_IN_BODY", "ACCOUNT_IN_QUERY", "ACCOUNT_NAME_MAX", "CHOICE_EVENT", "CHOICE_EVENT_FIELDS", "CHOICE_FIELDS", "IN_USE_FIELDS", "OTHER_FIELDS", "REFUSED_FIELDS"], "a new export needs a check");
  check(await run());
});
test("(c) every route that takes an account is asked with it", () => {
  const app = fs.readdirSync(new URL("../../mobile/CbaseMobile/", import.meta.url), { recursive: true }).filter((f) => f.endsWith(".swift")).map((f) => fs.readFileSync(new URL(`../../mobile/CbaseMobile/${f}`, import.meta.url), "utf8").replace(/\/\/.*$/gm, "")).join("\n");
  for (const route of V.ACCOUNT_IN_QUERY) {
    const at = [...app.matchAll(new RegExp(`(\\w+)\\("${route}"(?:, (query: \\[[^\\]]*\\] \\+ Self\\.accountItem\\(account\\)))?`, "g"))];
    assert.ok(at.some((m) => m[1] === "ofAccount" || m[2]), `${route} is asked for no account`);
  }
  for (const route of V.ACCOUNT_IN_BODY) assert.match(app, new RegExp(`"${route}"`));
  assert.deepEqual([...app.matchAll(/get\("\/api\/providers"[^\n]*/g)].map((m) => m[0]).length, 4, "the model pickers ask for their workspace (`loadProviders`); without one only that function itself and the settings of the app do");
});
test("(e) the words of the web", () => {
  const entries = (text) => new Map([...text.matchAll(/^\s*"((?:[^"\\]|\\.)*)":\s*"((?:[^"\\]|\\.)*)",/gm)].map((m) => [m[1], m[2]]));
  const app = entries(read("Kit", "LocDEAccounts.swift")), web = entries(fs.readFileSync(new URL("../src/lib/i18n-de.ts", import.meta.url), "utf8"));
  assert.ok(app.size > 15);
  assert.deepEqual([...app], [...app].map(([k]) => [k, web.get(k)]));
});

const red = (edits, C) => assert.rejects(async () => check(await run(edits), C), (e) => (e.code === "ERR_ASSERTION" && !/anchor/.test(e.message)) || assert.fail(e));
for (const [name, list] of [["ACCOUNT_FIELDS", "running"], ["OTHER_FIELDS", "label"], ["CHOICE_FIELDS", "codex"]]) {
  test(`counter-test: the server calls "${list}" otherwise`, async () => {
    const C = { ...V, [name]: V[name].map((f) => (f === list ? `${f}2` : f)) };
    await assert.rejects(async () => check(await run({}, C), C), (e) => e.code === "ERR_ASSERTION");
  });
}
for (const [what, file, edit] of [
  ["one account is several", ACCOUNTS, ["mine.count > 1", "mine.count > 0"]],
  ["the first account is named", ACCOUNTS, ["$0.isEmpty || UsageContract.provider.contains($0) ? nil", "$0.isEmpty ? nil"]],
  ["the providers are asked without the workspace", ACCOUNTS, ['[URLQueryItem(name: "workspace", value: workspaceId)]', "[]"]],
  ["the ring keeps the last value", STORE, ["if before?.claude != choice?.claude { claude = nil }", ""]],
  ["a late answer counts", STORE, ["choice == self.choice && place == workspaceId && !Task.isCancelled", "!Task.isCancelled"]],
  ["asked before the choice is known", STORE, ["guard let choice else { return }", "let choice = choice ?? AccountChoice()"]],
]) test(`counter-test: ${what}`, () => red({ [file]: edit }));
