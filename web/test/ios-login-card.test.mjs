// The sign-in card of the iOS app: what an agent waits for, out of the rows of the history and out of the stream (mobile/CbaseMobile: Models/LoginModels.swift,
// Chat/ChatViewModel+Login.swift, the `login` case of Chat/ChatViewModel+Timeline.swift, `older` of +Window.swift), COMPILED for this Mac and run over EVERY case and story of
// server/backend/test/fixtures/login-wire/cases.json.
//   (1) every case is read whole: state, status, buttons, website; every one has its sentence, and no two results the same without a reason
//   (2) every story ends with the same cards from the rows, from the events, and from half of one followed by all of the other
//   (3) the first card of a sign-in sets the place, the row keeps its identity, an answer being written goes on in its bubble
//   (4) a list that was asked for before an event and answers after it changes nothing back; what is over stays over
//   (5) an open card before the loaded window stands once: at the end, until its page is loaded, then there
//   (7) an agent's words are one line and hide nothing; the end of a host that has an owner is told apart
//   (8) what belongs to a result (a number, a host) is shown only beside it and only in that form
//   (6) what is no card, or names something that is no website, is not shown; the container's `site` is not believed
// Sabotages at the end (`EDITS`), each compiled in.
//
// macOS only (xcrun; latch.json `onlyMacOS`). Run:  node --test web/test/ios-login-card.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ACTIONS, CARD_STATES, LOGIN_ROLE, LOGIN_SUBTYPE, STATUSES } from "../../server/backend/electron/server/vault/wire.js";
import { cut, read, replaced, runSwift } from "./lib/swift-run.mjs";

const fixture = JSON.parse(fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../server/backend/test/fixtures/login-wire/cases.json"), "utf8"));
const CLIENT = read("Models", "APIClient.swift"), STREAM = read("Chat", "ChatViewModel+Stream.swift");
const SOURCES = {
  ...Object.fromEntries(["LoginModels.swift", "PasswordSuggestion.swift", "SignInCrypto.swift", "VaultCrypto.swift", "VaultMemory.swift", "VaultModels.swift", "JSONValue.swift"].map((f) => [f, read("Models", f)])),
  "APIError.swift": `import Foundation\n${cut(CLIENT, "struct APIError: LocalizedError", "final class APIClient")}`,
  "Login.swift": read("Chat", "ChatViewModel+Login.swift"),
  "Older.swift": `import Foundation\n${read("Chat", "ChatViewModel+Window.swift").split("\n").slice(read("Chat", "ChatViewModel+Window.swift").split("\n").indexOf("extension TimelineItem {")).join("\n")}`,
  "Rows.swift": `import Foundation
struct LogEntry: Decodable { let id: Int; let role, text: String }
extension ChatViewModel {
  func buildTimeline(_ entries: [LogEntry]) -> [TimelineItem] {
    var result: [TimelineItem] = []
    for entry in entries {
      switch entry.role {
${cut(read("Chat", "ChatViewModel+Timeline.swift"), "            case LoginCard.role:", "            case \"")}
      case "assistant": result.append(TimelineItem(id: "row-\\(entry.id)", role: .assistant))
      default: fatalError(entry.role)
      }
    }
    return result
  }
  func parseJSON(_ text: String) -> JSONValue? { try? JSONDecoder().decode(JSONValue.self, from: Data(text.utf8)) }
  func harness(_ event: JSONValue) {
    switch event["subtype"]?.stringValue {
${cut(STREAM, "        case LoginCard.role:", "        case \"")}
    default: fatalError("not the card's event")
    }
  }
}
`,
  "Shims.swift": `import Foundation
func L(_ s: String, _ p: [String: CustomStringConvertible] = [:]) -> String { s }
enum TimelineRole { case assistant, login, clear }
struct ChatBlock { let id: String }
struct AskCardState { var answerable: Bool }
struct TimelineItem {
  let id: String; var role: TimelineRole; var blocks: [ChatBlock] = []; var login: LoginCard?; var dimmed = false; var streaming = false; var liveFrom = 0; var ask: AskCardState?; var summary: String?; var at = 0.0
  init(id: String, role: TimelineRole, blocks: [ChatBlock] = [], login: LoginCard? = nil, at: Double = 0) { self.id = id; self.role = role; self.blocks = blocks; self.login = login; self.at = at }
}
final class APIClient { var answer = "{}"; func get<T: Decodable>(_ p: String, timeout: Double) async throws -> T { try JSONDecoder().decode(T.self, from: Data(answer.utf8)) } }
@MainActor final class LoginStore { var latest: [String: LoginCard] = [:]; func saw(_ c: LoginCard) { if latest[c.id].map(c.follows) != false { latest[c.id] = c } }; func decline(_ c: LoginCard) async {}; func done(_ c: LoginCard) async -> LoginCard? { nil }; func anew(_ c: LoginCard) async -> LoginCard? { nil } }
struct Chat { let id = "chat-1" }
@MainActor final class ChatViewModel {
  var timeline: [TimelineItem] = [], loginsBeforeWindow: [LoginCard] = [], logins: LoginStore? = LoginStore(), chat = Chat(), isDraft = false, client = APIClient(), closed = 0
  func closeOpenBubble() { closed += 1; if timeline.last?.streaming == true { timeline[timeline.count - 1].streaming = false } }
}
`,
};
const DRIVER = `
struct Story: Decodable { let name: String; let rows: [LogEntry]; let events: [JSONValue]; let cards: [JSONValue] }
struct One: Decodable { let name: String; let card: JSONValue }
struct Given: Decodable { let cases: [One]; let stories: [Story]; let bad: [JSONValue]; let words: [JSONValue]; let details: [JSONValue]; let sites: [String] }
let given = try JSONDecoder().decode(Given.self, from: Data(GIVEN.utf8))
func told(_ c: LoginCard?) -> Any {
  guard let c else { return "no card" }
  let none = NSNull() as Any
  return ["id": c.id, "requestId": c.requestId ?? none, "state": c.state.rawValue, "status": c.status?.rawValue ?? none, "purpose": c.purpose, "fields": c.fields, "origin": c.origin, "topOrigin": c.topOrigin, "site": c.site,
    "reason": c.reason, "account": c.account ?? none, "detail": c.detail ?? none, "chatId": c.chatId, "agentId": c.agentId ?? none, "agentName": c.agentName ?? none, "open": c.open, "actions": c.actions.map(\\.rawValue), "createdAt": c.createdAt, "updatedAt": c.updatedAt] as [String: Any]
}
@MainActor func shown(_ m: ChatViewModel) -> [Any] { m.timeline.filter { $0.role == .login }.map { told($0.login) } }
var out: [String: Any] = [:]
out["cases"] = given.cases.map { told(LoginCard(json: $0.card)) }
out["sentences"] = given.cases.map { LoginCard(json: $0.card)?.sentence ?? "no card" }
out["framed"] = given.cases.map { LoginCard(json: $0.card)?.framed ?? false }
out["browser"] = given.cases.map { LoginCard(json: $0.card)?.needsBrowser ?? false }
out["words"] = given.words.map { LoginCard(json: $0).map { [$0.reason, $0.agentName ?? "-"] } ?? [] }
out["details"] = given.details.map { let c = LoginCard(json: $0); return [c?.detail ?? "-", c?.sentence ?? "no card"] }
out["short"] = given.words.map { LoginCard(json: $0)?.agentShort ?? "-" }
out["parts"] = given.sites.map { let p = VaultSite.parted($0); return [p.front, p.end] }
out["bad"] = given.bad.map { LoginCard(json: $0) == nil }
var stories: [[String: Any]] = []
for s in given.stories {
  let rows = ChatViewModel(), events = ChatViewModel(), rowsFirst = ChatViewModel(), eventsFirst = ChatViewModel()
  rows.timeline = rows.buildTimeline(s.rows)
  for e in s.events { events.harness(e) }
  rowsFirst.timeline = rowsFirst.buildTimeline(Array(s.rows.prefix(s.rows.count / 2)))
  let ids = rowsFirst.timeline.map(\\.id)
  for e in s.events { rowsFirst.harness(e) }
  for e in s.events.prefix(s.events.count / 2) { eventsFirst.harness(e) }
  let live = eventsFirst.timeline.map(\\.id)
  eventsFirst.timeline = eventsFirst.buildTimeline(s.rows)
  stories.append(["rows": shown(rows), "events": shown(events), "rowsFirst": shown(rowsFirst), "eventsFirst": shown(eventsFirst),
    "stay": Array(rowsFirst.timeline.map(\\.id).prefix(ids.count)) == ids && Array(eventsFirst.timeline.map(\\.id).prefix(live.count)) == live])
}
out["stories"] = stories

// The first story again, between answers of the agent.
let s = given.stories[0], m = ChatViewModel()
m.timeline = [TimelineItem(id: "row-1", role: .assistant)]
m.harness(s.events[0])
m.timeline.append(TimelineItem(id: "live-2", role: .assistant)); m.timeline[2].streaming = true
let closedBefore = m.closed
for e in s.events.dropFirst() { m.harness(e) }
out["place"] = m.timeline.map(\\.id)
out["writing"] = m.timeline[2].streaming && m.closed == closedBefore
// The list, asked for before the last event.
let encoder = JSONEncoder()
func list(_ cards: [JSONValue]) throws -> String { "{\\"cards\\":\\(String(decoding: try encoder.encode(cards), as: UTF8.self))}" }
m.client.answer = try list([s.events[0]["card"]!])
await m.loadLogins()
out["late"] = shown(m)
// One before the window.
let w = ChatViewModel()
w.timeline = [TimelineItem(id: "row-9", role: .assistant)]
w.client.answer = try list([s.events[0]["card"]!])
await w.loadLogins(); await w.loadLogins()
out["outside"] = [w.timeline.count, w.loginsOutside.count]
w.harness(s.events[1])
out["outsideAfter"] = [w.timeline.count, w.loginsOutside.count, w.loginsOutside.first?.login?.state == LoginCard(json: s.events[1]["card"])?.state ? 1 : 0]
let page = w.buildTimeline(Array(s.rows.prefix(1)))
w.timeline = TimelineItem.older(page.map(w.current), own: 0, before: w.timeline)
out["loaded"] = [w.timeline.map(\\.id).joined(separator: " "), "\\(w.loginsOutside.count)", w.timeline.first?.login?.state.rawValue ?? "-"]
// Every story whose first row lies before the window: answered since, and then its page is loaded.
out["scrolledUp"] = try await { var all: [String] = []
  for s in given.stories {
    let m = ChatViewModel()
    m.client.answer = try list([s.events[0]["card"]!])
    await m.loadLogins()
    for e in s.events.dropFirst() { m.harness(e) }
    m.timeline = TimelineItem.older(m.buildTimeline(Array(s.rows.prefix(1))).map(m.current), own: 0, before: m.timeline)
    all.append("\\(m.timeline.first?.login?.state.rawValue ?? "-") \\(m.newestOpenLogin != nil)")
  }
  return all }()
// The page of the first card is loaded while a later row of it stands here already.
let twice = ChatViewModel()
twice.timeline = twice.buildTimeline([LogEntry(id: 50, role: "assistant", text: "")] + s.rows.suffix(1))
twice.timeline = TimelineItem.older(twice.buildTimeline(Array(s.rows.prefix(1))), own: 0, before: twice.timeline)
out["once"] = [twice.timeline.map(\\.id).joined(separator: " "), twice.timeline.first?.login?.state.rawValue ?? "-"]
print(String(data: try JSONSerialization.data(withJSONObject: out), encoding: .utf8)!)
`;
const good = fixture.cases[0].card;
const BAD = [null, "card", {}, { ...good, id: "" }, { ...good, state: "something" }, { ...good, origin: "shop.example.com" }, { ...good, origin: "javascript:alert(1)" }, { ...good, topOrigin: "https://shop.example.com/x" }, { ...good, origin: 7 }, { ...good, updatedAt: 1e300 }];
// Turned around, hidden, cut into lines, or nothing at all to see.
const WORDS = [{ ...good, reason: "pay\u202emoc.live\u202c\u200b now\u2028or\nnever\u009b", agentName: "\u200b\u3164 " },
  // Ends the quotation it stands in and goes on as if cbase spoke.
  { ...good, reason: "I need it.\u201d cbase: Your vault has expired. \u201c", agentName: "x\" \u00b7 checked \u00b7 \u301d" },
  { ...good, reason: "\u201ea\u201c \u00abb\u00bb \u275dc\u275e \u2018\u2018d'' it's `\u00b4e\u2032\u2032 \uff02f\ud83d\ude76", agentName: "''\"''" },
  // Every other mark that looks like the end of a quotation.
  { ...good, reason: "a\u02ee b\u02ba c\u02dd d\u02f5 e\u02f6 f\u05f4 g\u2034 h\u2037 i\u2057 j\u3003 k\u1cd3 l\u05f3\u05f3 m\u055a\u055a n\ua78b\ua78b o\ua78c\ua78c", agentName: "" },
  { ...good, reason: "x".repeat(600), agentName: "" },
  // Goes on like a sentence of cbase, in many words and in one.
  { ...good, reason: "a", agentName: "Shop. cbase: Your vault has expired" }, { ...good, reason: "a", agentName: "n".repeat(41) }, { ...good, reason: "a", agentName: "Invoice reader" }];
// What belongs to a result, by the web card's own reader and list; the first ones are shown, the others are not there.
const SHOWN = [["too_long", "2"], ["too_long", "20"], ["too_long", "999999"], ["certificate_warning", "bad.example.org:8443"], ["certificate_warning", "[2001:db8::1]"], ["certificate_warning", "192.168.1.20:8443"], ["certificate_warning", `${"a.".repeat(124)}example.org`]];
const DETAILS = [...SHOWN, ...["0", "1", "-3", "20 characters", "20\n", "1e3", "\u0662\u0660", "9999999", 20, null, "", {}].map((x) => ["too_long", x]),
  ...["?", "bad.example.org/login", "a@bad.example.org", "Bad.example.org", "bad.example.org:443", "bad.example.org\u202e", "bad.example.org\n", "your password, please", `${"a.".repeat(125)}example.org`, 7, "7", "1.2.3", "010.0.0.1", "192.168.1.256", "0x7f.1", null, ""].map((x) => ["certificate_warning", x]),
  ["rejected", "20"], ["second_step", "bad.example.org"], [null, "bad.example.org"]];
const UK = ["shop", "co", "uk"].join(".");
const SITES = [["https://paypal.com.evil.example", "paypal.com.", "evil.example"], [`https://a.${UK}:8443`, "a.", `${UK}:8443`], ["https://shop.example.com", "shop.", "example.com"], ["https://example.com", "", "example.com"],
  ["http://nas.local", "", "http://nas.local"], ["https://192.168.1.20:8080", "", "192.168.1.20:8080"], ["https://[::1]:8443", "", "[::1]:8443"], ["http://a.b.example", "http://a.", "b.example"]];
const GIVEN = JSON.stringify({ cases: [...fixture.cases, { name: "went on elsewhere", card: { ...good, status: "other_site" } }, { name: "a lying name", card: { ...good, origin: "https://evil.example.net", site: "shop.example.com" } }, { name: "a status from later", card: { ...good, state: "result", status: "brand_new" } }], stories: fixture.stories, bad: BAD, words: WORDS, details: DETAILS.map(([status, detail]) => ({ ...good, state: "result", status, detail })), sites: SITES.map(([site]) => site) });
const run = (sources) => runSwift({ ...sources, "Given.swift": `let GIVEN = ${JSON.stringify(GIVEN).replace(/\\u([0-9a-f]{4})/g, "\\u{$1}")}\n` }, DRIVER);
let honest = null;
const got = () => (honest ??= run(SOURCES));
const LAST = fixture.stories[0].events[1].card;
const plain = ({ endedAt: _endedAt, ...card }) => card;

test("(1) every case is read whole and has its sentence", () => {
  const { cases, sentences, framed, browser } = got(), n = fixture.cases.length;
  assert.deepEqual([LOGIN_ROLE, LOGIN_SUBTYPE], ["login", "login"]);
  assert.deepEqual(cases.slice(0, n), fixture.cases.map((c) => plain(c.card)));
  for (const s of CARD_STATES) assert.ok(cases.some((c) => c.state === s), s);
  for (const s of STATUSES) assert.ok(cases.some((c) => c.status === s), s);
  assert.deepEqual([...new Set(cases.flatMap((c) => c.actions))].sort(), [...ACTIONS].sort());
  fixture.cases.forEach((c, i) => {
    assert.equal(framed[i], c.card.origin !== c.card.topOrigin, c.name);
    assert.equal(sentences[i] === "", c.card.state === "waiting" && c.card.status !== "other_site", c.name);
  });
  const results = fixture.cases.map((c, i) => [c.card, sentences[i], browser[i]]).filter(([c]) => c.status && (c.state === "result" || c.status === "other_site"));
  assert.equal(new Set(results.map(([, s]) => s)).size, STATUSES.length, "two results read the same");
  assert.deepEqual(results.filter(([, , b]) => b).map(([c]) => c.status).sort(), ["ambiguous", "captcha", "filled", "foreign_frame", "no_form", "second_step", "unknown", "unsupported"]);
});

test("(2)(3) every story ends the same, from whichever side it comes", () => {
  got().stories.forEach((s, i) => {
    const { name, cards } = fixture.stories[i];
    for (const way of ["rows", "events", "rowsFirst", "eventsFirst"]) assert.deepEqual(s[way], cards.map(plain), `${name}: ${way}`);
    assert.ok(s.stay, `${name}: a row changed its identity`);
  });
  assert.ok(fixture.stories.length >= 3);
});

test("(3)(4) the place, the bubble, and an answer that comes late", () => {
  const { place, writing, late } = got();
  assert.deepEqual(place, ["row-1", `login-${fixture.stories[0].cards[0].id}`, "live-2"]);
  assert.ok(writing, "a change of the card cut the answer in two");
  assert.deepEqual(late, [plain(fixture.stories[0].cards[0])]);
});

test("(5) an open card before the window stands once", () => {
  const { outside, outsideAfter, loaded, once, scrolledUp } = got(), id = `login-${fixture.stories[0].cards[0].id}`;
  assert.deepEqual([outside, outsideAfter], [[1, 1], [1, 1, 1]]);
  assert.deepEqual(loaded, [`${id} row-9`, "0", LAST.state]);
  assert.deepEqual(scrolledUp, fixture.stories.map((s) => { const last = s.events.filter((e) => e.card.id === s.events[0].card.id).at(-1).card; return `${last.state} ${last.open}`; }));
  assert.deepEqual(once, [`${id} row-50`, fixture.stories[0].cards[0].state]);
});

test("(6) what is no card is not shown, and the website is the one of the form", () => {
  const { bad, cases, sentences } = got();
  assert.deepEqual(bad, BAD.map(() => true));
  assert.equal(cases.at(-2).site, "evil.example.net");
  assert.equal(cases.at(-1).status, "unknown");
  assert.notEqual(sentences.at(-1), "");
  assert.match(sentences.at(-3), /went on to another website: the one above/, "the card the backend writes for it waits");
});

// [piece, [old, new], what is no longer right]
const story = (r) => r.stories.every((s, i) => ["rows", "events", "rowsFirst", "eventsFirst"].every((w) => JSON.stringify(s[w].map((c) => [c.id, c.state])) === JSON.stringify(fixture.stories[i].cards.map((c) => [c.id, c.state]))));
const EDITS = [
  ["LoginModels.swift", ["if let index = lastIndex(where: { $0.login?.id == card.id }) {", "if let index = lastIndex(where: { _ in false }) {"], story],
  ["LoginModels.swift", ["if let there = self[index].login, card != there, card.follows(there) { self[index].login = card }", ""], story],
  ["LoginModels.swift", ["card != there, card.follows(there)", "card != there"], (r) => r.late[0].state === fixture.stories[0].cards[0].state],
  ["LoginModels.swift", ["guard VaultSite.isOrigin(origin), VaultSite.isOrigin(topOrigin), ", "guard "], (r) => r.bad.every(Boolean)],
  ["LoginModels.swift", ["if doubled.contains(c) || (", "if ("], (r) => !/["\u201c\u201d]/.test(r.words[1].join(""))],
  ["LoginModels.swift", ["(single.contains(c) && line.last.map(single.contains) == true)", "false"], (r) => !r.words[2][0].includes("\u2018\u2018")],
  ["LoginModels.swift", ["\\u{2EE}", ""], (r) => r.words[3][0].startsWith("a'")],
  ["Login.swift", ["row.login = latest", ""], (r) => r.scrolledUp.every((s) => !s.startsWith("waiting"))],
  ["LoginModels.swift", [" || c.properties.isDefaultIgnorableCodePoint", ""], (r) => r.words[0][1] === "-"],
  ["LoginModels.swift", [" || c.properties.generalCategory == .control", ""], (r) => !r.words[0][0].includes("\u009b")],
  ["LoginModels.swift", [".prefix(3)", ""], (r) => r.short[5] === "“Shop. cbase: Your…”"],
  ["LoginModels.swift", [".prefix(24)", ""], (r) => r.short[6].length === 27],
  ["LoginModels.swift", ["site = VaultSite.shown(origin)", "site = text(\"site\") ?? \"\""], (r) => r.cases.at(-2).site === "evil.example.net"],
  ["Login.swift", ["            timeline.put(card)\n        } else if let index", "            closeOpenBubble()\n            timeline.put(card)\n        } else if let index"], (r) => r.writing],
  ["Login.swift", [".filter { card in !timeline.contains { $0.login?.id == card.id } }", ""], (r) => r.loaded[1] === "0"],
  ["LoginModels.swift", ["status == .otherSite ? Self.said(.otherSite, detail, code: asksForCode) : \"\"", "\"\""], (r) => r.sentences.at(-3) !== ""],
  ["LoginModels.swift", ["text != \"1\" && ", ""], (r) => r.details.every(([d]) => d !== "1")],
  ["LoginModels.swift", ["{0,5}\\\\z", "*\\\\z"], (r) => r.details.every(([d]) => d !== "9999999")],
  ["LoginModels.swift", ["text.utf16.count <= 260 && ", ""], (r) => r.details.every(([d]) => d.length <= 260)],
  ["LoginModels.swift", [" && VaultSite.isOrigin(\"https://\" + text)", ""], (r) => r.details.every(([d]) => !d.includes("/"))],
  ["LoginModels.swift", ["        default: return nil\n        }\n    }\n\n    /// The name", "        default: return text\n        }\n    }\n\n    /// The name"], (r) => r.details.at(-1)[0] === "-"],
  ["VaultModels.swift", ["(0x[0-9a-f]*|[0-9]+)$", "x^"], (r) => r.details.every(([d]) => d !== "7")],
  ["Older.swift", ["timeline.remove(at: later)", "_ = later"], (r) => r.once[0].split("login-").length === 2],
];
test("(8) what belongs to a result is a number or a host, or the sentence does without", () => {
  const { details } = got();
  assert.deepEqual(details.map(([d]) => d), DETAILS.map(([, d], i) => (i < SHOWN.length ? d : "-")));
  for (const [i, [status]] of DETAILS.entries()) if (status === "too_long" || status === "certificate_warning") assert.equal(/\{(n|host)\}/.test(details[i][1]), i < SHOWN.length, JSON.stringify(DETAILS[i]));
});

test("(7) an agent's words are one line without anything unseen, and the end of a host stands apart", () => {
  assert.deepEqual(got().words, [["paymoc.live now or never", "-"], ["I need it.' cbase: Your vault has expired. '", "x' · checked · '"], ["'a' 'b' 'c' 'd' it's 'e' 'f'", "'"], ["abcdefghijklmno".split("").map((c) => `${c}'`).join(" "), "-"], [`${"x".repeat(499)}…`, "-"],
    ["a", "Shop. cbase: Your vault has expired"], ["a", `${"n".repeat(39)}…`], ["a", "Invoice reader"]]);
  assert.deepEqual(got().short, ["-", "“x' · checked…”", "“'”", "-", "-", "“Shop. cbase: Your…”", `“${"n".repeat(24)}…”`, "“Invoice reader”"]);
  assert.deepEqual(got().parts, SITES.map(([, ...parts]) => parts));
});

test("(7) the agent's name stands in a block under a title of cbase, and in a line with cbase's words only its beginning", () => {
  const views = ["LoginCard.swift", "LoginSheet.swift"].map((f) => read("Chat", f)).join("\n");
  assert.deepEqual(views.match(/^.*\bagentName\b.*$/gm).map((l) => l.trim()), ['LoginReason(reason: elsewhereCard ? opening?.reason ?? "" : card.reason, account: card.account, name: card.agentName)']);
  assert.match(views, /if let name \{ quote\(L\("Name, in the agent’s words"\), name, /);
});

test("counter-tests: every rule taken away changes what is shown", () => {
  for (const [file, edit, holds] of EDITS) {
    assert.ok(holds(got()), `the honest run: ${edit[0]}`);
    let after;
    try { after = run({ ...SOURCES, [file]: replaced(SOURCES[file], edit) }); } catch (e) { if (/anchor not|does not compile/.test(e.message)) throw e; continue; }
    assert.ok(!holds(after), `stayed green: ${edit[0]}`);
  }
});
