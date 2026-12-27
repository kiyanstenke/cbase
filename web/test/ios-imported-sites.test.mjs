// "Imported websites" below the logins of a place on the phone (mobile/CbaseMobile/Models/ImportedSites.swift, Code/ImportedSitesSection.swift): what the app makes of the server's answers, COMPILED for this
// Mac with its real request code against a played container, and what the page says, read out of its source.
//   (1) website, browser and profile, Mac and time; a field the server does not say is none, a time no calendar takes is none
//   (2) unread is not empty: a refusal and an answer without a list are failures; only a 404 without a code is an older server, which shows nothing
//   (3) taking one out names the place and the website, and tells whether it stays with a working agent for now; the page asks first and advises to sign out on the website too
// Sabotages, each compiled in or put into the source and red: an answer without a list as an empty one; every 404 as an old server; `waits` left out; the question or the advice out of the page.
//
// macOS only (xcrun; latch.json `onlyMacOS`). Run:  node --test web/test/ios-imported-sites.test.mjs
import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { compileSwift, cut, read, replaced } from "./lib/swift-run.mjs";

const MODEL = read("Models", "ImportedSites.swift"), PAGE = read("Code", "ImportedSitesSection.swift");
const SOURCES = {
  "ImportedSites.swift": MODEL,
  "JSONValue.swift": read("Models", "JSONValue.swift"),
  "Scope.swift": `import Foundation\n${cut(read("Models", "VaultModels.swift"), "struct VaultScope: Codable", "/// A login as the server knows it")}`,
  // The app's own client reads bodies and errors the same way; its session and its cookies are not what this is about.
  "Shims.swift": `import Foundation
${cut(read("Models", "APIClient.swift"), "enum HTTPMethod: String", "final class APIClient")}
func L(_ s: String, _ p: [String: CustomStringConvertible] = [:]) -> String { s }
final class APIClient: @unchecked Sendable {
  let base: String
  init(_ base: String) { self.base = base }
  func ask(_ method: String, _ path: String, _ query: [URLQueryItem], _ body: Data?) async throws -> Data {
    var parts = URLComponents(string: base + path)!
    if !query.isEmpty { parts.queryItems = query }
    var request = URLRequest(url: parts.url!)
    request.httpMethod = method
    request.httpBody = body
    let (data, response) = try await URLSession.shared.data(for: request), status = (response as! HTTPURLResponse).statusCode
    guard (200..<300).contains(status) else {
      let said = try? JSONDecoder().decode([String: JSONValue].self, from: data)
      throw APIError(status: status, message: said?["error"]?.stringValue ?? "HTTP", code: said?["code"]?.stringValue)
    }
    return data
  }
  func get<T: Decodable>(_ path: String, query: [URLQueryItem] = []) async throws -> T { try JSONDecoder().decode(T.self, from: try await ask("GET", path, query, nil)) }
  func send<Body: Encodable>(_ path: String, method: HTTPMethod, body: Body) async throws -> Data { try await ask(method.rawValue, path, [], try JSONEncoder().encode(body)) }
}
`,
};
const DRIVER = `import Foundation
let client = APIClient(CommandLine.arguments[1])
var out: [Any] = []
for id in ["full", "strange", "shut", "nothing", "gone", "older"] {
  do {
    switch try await ImportedSites.load(client, VaultScope(kind: .project, id: id)) {
    case .there(let l): out.append([id, l.sites.map { [$0.site, $0.source, $0.device ?? "-", $0.at.map { String(Int($0.timeIntervalSince1970)) } ?? "-"] }, l.crowded] as [Any])
    case .none: out.append([id, "none"])
    case .failed: out.append([id, "failed"])
    case .loading: out.append([id, "loading"])
    }
  } catch let e as APIError { out.append([id, "threw \\(e.code ?? "-")"]) }
}
out.append(try await ImportedSites.remove(client, VaultScope(kind: .workspace, id: "w 1"), "example.com"))
out.append(try await ImportedSites.remove(client, VaultScope(kind: .workspace, id: "w 1"), "example.net"))
print(String(data: try JSONSerialization.data(withJSONObject: out), encoding: .utf8)!)
`;
const ANSWERS = {
  full: [200, { imports: [{ site: "example.com", browser: "chrome", profile: "Default", profileLabel: "Work", device: "Studio", cookies: 3, storage: 0, at: 1_798_113_600_000 }, { site: "example.net", browser: "other", profileLabel: "", at: 1e300 }], over: 2 }],
  strange: [200, { imports: [{ browser: "chrome" }, "x", { site: "example.org", at: "never" }], over: null }], shut: [503, { code: "STOCK", error: "closed" }], nothing: [200, { ok: true }], gone: [404, { code: "SCOPE", error: "gone" }], older: [404, { error: "not found" }],
};
const RIGHT = [["full", [["example.com", "Chrome, Work", "Studio", "1798113600"], ["example.net", "other", "-", "-"]], true], ["strange", [["example.org", "", "-", "-"]], false], ["shut", "threw STOCK"], ["nothing", "failed"], ["gone", "threw SCOPE"], ["older", "none"], true, false];

test("(1)(2)(3) the answers of the server, and what goes to it", async () => {
  const removed = [], server = http.createServer(async (req, res) => {
    const u = new URL(req.url, "http://x"), chunks = [];
    for await (const c of req) chunks.push(c);
    let [status, body] = [200, null];
    if (req.method === "DELETE") { const b = JSON.parse(Buffer.concat(chunks)); removed.push([u.pathname, b]); body = { ok: true, live: 0, waits: b.site === "example.com" ? 1 : 0 }; } else [status, body] = u.searchParams.get("scope") === "project" ? ANSWERS[u.searchParams.get("id")] : [500, {}];
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(body));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const says = async (edit) => JSON.parse((await promisify(execFile)(compileSwift(edit ? { ...SOURCES, "ImportedSites.swift": replaced(MODEL, edit) } : SOURCES, DRIVER), [`http://127.0.0.1:${server.address().port}`], { timeout: 60_000 })).stdout);
  try {
    assert.deepEqual(await says(), RIGHT);
    assert.deepEqual(removed, ["example.com", "example.net"].map((site) => ["/api/logins/imports", { scope: { kind: "workspace", id: "w 1" }, site }]));
    for (const edit of [['guard let rows = answer["imports"]?.arrayValue else { return nil }', 'let rows = answer["imports"]?.arrayValue ?? []'], [" && error.code == nil", ""], ['?["waits"]?.intValue ?? 0) > 0', '?["waits"]?.intValue ?? 0) > 9']]) assert.notDeepEqual(await says(edit), RIGHT, `stayed green: ${edit[0]}`);
  } finally { server.closeAllConnections(); server.close(); }
});

test("(3) the page asks before it takes one out, says what to do on the website, and shows a failure as one", () => {
  const holds = (page) => {
    const asks = cut(page, ".confirmationDialog(", "private var header"), row = cut(page, "private func row(", "private func load()");
    return /Button \{ asked = site\.site \}/.test(row) && !/remove\(/.test(row) && /Button\(L\("Remove"\), role: \.destructive\) \{ Task \{ await remove\(site\) \} \}/.test(asks) && /L\("To be safe, also sign out on \{site\} itself\.", \["site": site\]\)/.test(asks)
      && /case \.failed\(let text\):\n\s*header\n\s*CbUnread\(reason: text\)/.test(page) && /catch \{ reading = \.failed\(vaultErrorText\(error\)\) \}/.test(page);
  };
  assert.ok(holds(PAGE));
  for (const edit of [["Button { asked = site.site } label:", "Button { Task { await remove(site.site) } } label:"], [' \\(L("To be safe, also sign out on {site} itself.", ["site": site]))', ""], ["catch { reading = .failed(vaultErrorText(error)) }", "catch {}"]]) assert.ok(!holds(replaced(PAGE, edit)), `stayed green: ${edit[0]}`);
  assert.match(read("Code", "PlaceLoginsPane.swift"), /\n {24}ImportedSitesSection\(client: client, place: place\.scope, again: again\)\.id\(place\.scope\)\n/, "it stands on the page whatever the vault says");
});
