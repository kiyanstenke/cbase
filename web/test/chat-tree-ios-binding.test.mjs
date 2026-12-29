// Child chats on iOS against the web: ONE tree, two languages (spec "Kind-Chats" KC5, KC9).
//
// (1) EXECUTED: `mobile/CbaseMobile/Chat/ChatTree.swift` runs under `xcrun swift` (with a minimal `Chat` stub) on the same seeds
//     that run here through `web/src/lib/chat-tree.ts` compiled with tsc:
//     - `ChatTree.rows` equals `chatTree` row by row (chat, level, children, expanded) for several collapsed sets: children directly
//       below the parent, two visible levels, an orphan, a self-reference and a cycle on the top level;
//     - `ChatTree.places` equals `chatPlaces` (below whom a chat in another folder stands);
//     - `ChatTree.descendants` equals `chatDescendants` (as sets);
//     - `ChatTree.deleteRequest` equals `chatDeletePath` for the plain DELETE and both choices;
//     - `ChatTree.hasChildren` equals `hasChildrenError` (a number, an unreadable number = unknown, another code = no match);
//     - the indentation and the deepest level are the same numbers.
// (2) TEXT (anchors that throw): both iOS lists (overview and drawer) nest every chat group through `ChatTree.rows` with the
//     remembered collapsed set and indent through `ChatTreeIndent`; AppState remembers the set; ONE delete flow (`ChatDelete` in
//     ChatsOverviewPane.swift) sends the request of `ChatTree.deleteRequest`, reads 409 HAS_CHILDREN, asks through
//     `childDeleteQuestion` and settles the list; all three delete paths go through it — the overview/drawer menu (asks the
//     tree for known children), the chat screen's menu (ChatView + ChatViewModel+Actions) and the permanent delete in the
//     archive (ArchiveList), none sends a plain DELETE of its own; the archive confirmation asks about child chats that go along
//     (precheck `children`).
//
// BUILT-IN SABOTAGE: copies of `enum ChatTree` with ONE changed spot run in the same `swift` process (renamed), and copies of the
// wiring texts with one changed spot; each must break its check, and each spot must exist exactly once.
//
// macOS only (tools/check/latch.json `onlyMacOS`). Run:  node --test web/test/chat-tree-ios-binding.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(here, "..");
const repo = path.resolve(webDir, "..");
const app = path.join(repo, "mobile", "CbaseMobile");
const ios = (rel) => fs.readFileSync(path.join(app, rel), "utf8");
const SWIFT = ios("Chat/ChatTree.swift");

// ── The web side ────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-chat-tree-ios-"));
execFileSync(process.execPath, [
  path.join(webDir, "node_modules", "typescript", "bin", "tsc"), path.join(webDir, "src", "lib", "chat-tree.ts"),
  "--outDir", tmp, "--module", "es2022", "--target", "es2022", "--moduleResolution", "bundler", "--strict",
], { stdio: "pipe" });
const WEB = await import(pathToFileURL(path.join(tmp, "chat-tree.js")).href);

// ── Seeds ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const C = (id, parentChatId = null) => ({ id, parentChatId });
const SEEDS = [
  [C("c1", "p"), C("x"), C("gg", "g1"), C("c2", "p"), C("y"), C("g1", "c1"), C("o", "gone"), C("p"), C("s", "s"), C("a", "b"), C("b", "a")],
  [C("k3", "k2"), C("k2", "k1"), C("k1", "root"), C("root"), C("lone", "root"), C("z")],
];
const COLLAPSED = [[], ["p"], ["c1"], ["a", "root"], ["k1"]];
const DESC = [[0, "p"], [0, "c1"], [0, "x"], [0, "a"], [1, "root"], [1, "k2"]];
const CHOICES = [null, "delete", "detach"];
// [code, children] — `children` as the JSON body carries it (Swift reads `doubleValue`; a string has none).
const ERRORS = [["HAS_CHILDREN", 3], ["HAS_CHILDREN", 0], ["HAS_CHILDREN", null], ["HAS_CHILDREN", -1], ["HAS_CHILDREN", 2.5], ["RUNNING", 3], [null, null]];

const shape = (rows) => rows.map((r) => `${r.chat.id}:${r.depth}:${r.children}:${r.expanded ? "+" : "-"}`).join(" ");
function webLines() {
  const out = [];
  SEEDS.forEach((seed, si) => COLLAPSED.forEach((set, ci) => out.push(`R\t${si}.${ci}\t${shape(WEB.chatTree(seed, new Set(set)))}`)));
  SEEDS.forEach((seed, si) => out.push(`W\t${si}\t${seed.map((c) => `${c.id}:${WEB.chatPlaces(seed).get(c.id).id}`).join(" ")}`));
  for (const [si, id] of DESC) out.push(`D\t${si}.${id}\t${WEB.chatDescendants(SEEDS[si], id).sort().join(",")}`);
  for (const ch of CHOICES) out.push(`P\t${ch ?? "plain"}\t${WEB.chatDeletePath("c-1", ch)}`);
  ERRORS.forEach(([code, n], i) => {
    const r = WEB.hasChildrenError({ code: code ?? undefined, children: n ?? undefined });
    out.push(`H\t${i}\t${r === undefined ? "none" : r === null ? "unknown" : r}`);
  });
  out.push(`K\tindent\t${WEB.CHAT_TREE_INDENT}`, `K\tdepth\t${WEB.CHAT_TREE_MAX_DEPTH}`);
  return out;
}

// ── The Swift side: the file cut in two, the enum renamed per variant, all variants in ONE run ─────────────────────────────────────
const enumAt = SWIFT.indexOf("\nenum ChatTree {\n");
assert.ok(enumAt >= 0, "ChatTree.swift lost `enum ChatTree {` at column 0; moved or renamed? Then adjust this test.");
const enumEnd = SWIFT.indexOf("\n}\n", enumAt + 1);
assert.ok(enumEnd > enumAt, "the closing brace of `enum ChatTree` is not in column 0");
const PRELUDE = SWIFT.slice(0, enumAt);
const ENUM = SWIFT.slice(enumAt, enumEnd + 3);

const lit = (s) => (s == null ? "nil" : `"${String(s).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`);
function swiftMain(name) {
  const seeds = SEEDS.map((seed) => `[${seed.map((c) => `Chat(id: ${lit(c.id)}, parentChatId: ${lit(c.parentChatId)})`).join(", ")}]`).join(",\n    ");
  return `
do {
    let seeds: [[Chat]] = [
    ${seeds}
    ]
    let collapsed: [Set<String>] = [${COLLAPSED.map((s) => `[${s.map(lit).join(", ")}]`).join(", ")}]
    for (si, seed) in seeds.enumerated() {
        for (ci, set) in collapsed.enumerated() {
            let rows = ${name}.rows(seed, collapsed: set).map { "\\($0.chat.id):\\($0.depth):\\($0.children):\\($0.expanded ? "+" : "-")" }
            out("${name}", "R\\t\\(si).\\(ci)\\t" + rows.joined(separator: " "))
        }
    }
    for (si, seed) in seeds.enumerated() {
        let places = ${name}.places(seed)
        out("${name}", "W\\t\\(si)\\t" + seed.map { "\\($0.id):\\(places[$0.id]?.id ?? "nil")" }.joined(separator: " "))
    }
    for (si, id) in [${DESC.map(([si, id]) => `(${si}, ${lit(id)})`).join(", ")}] {
        out("${name}", "D\\t\\(si).\\(id)\\t" + ${name}.descendants(seeds[si], of: id).sorted().joined(separator: ","))
    }
    for (label, choice) in [("plain", nil), ("delete", ChildrenChoice.delete), ("detach", ChildrenChoice.detach)] as [(String, ChildrenChoice?)] {
        let r = ${name}.deleteRequest("c-1", choice)
        let q = r.query.map { "\\($0.name)=\\($0.value ?? "")" }.joined(separator: "&")
        out("${name}", "P\\t\\(label)\\t" + r.path + (q.isEmpty ? "" : "?" + q))
    }
    for (i, e) in ([${ERRORS.map(([code, n]) => `(${lit(code)}, ${n == null ? "nil" : `Double(${n})`})`).join(", ")}] as [(String?, Double?)]).enumerated() {
        let r = ${name}.hasChildren(code: e.0, children: e.1)
        let text: String
        switch r { case .none: text = "none"; case .some(.none): text = "unknown"; case .some(.some(let n)): text = "\\(n)" }
        out("${name}", "H\\t\\(i)\\t" + text)
    }
    out("${name}", "K\\tindent\\t\\(Int(${name}.indent))")
    out("${name}", "K\\tdepth\\t\\(${name}.maxDepth)")
}
`;
}

// Sabotages of the Swift tree: [name, old, fresh]; each must change at least one line against the web.
const SWIFT_SABOTAGES = [
  ["child not below its parent", "if let p = c.parentChatId, p != c.id, present.contains(p) {", "if false, let p = c.parentChatId {"],
  ["depth not capped", "depth: min(level, maxDepth)", "depth: level"],
  ["a placed chat counted as a child", ".filter { !placed.contains($0.id) }", ""],
  ["collapse ignored", "let expanded = !collapsed.contains(c.id)", "let expanded = true"],
  ["cycle vanishes", "for c in chats where !placed.contains(c.id) { walk(c, 0) }", ""],
  ["a child stands in its own folder", "                up = one.parentChatId.flatMap { byId[$0] }\n", "                up = nil\n"],
  ["in a cycle another chat says where it stands", "else { at = c; break }", "else { break }"],
  ["collapsed descendants lifted to the top", "                for k in below { hide(k) }\n", ""],
  ["grandchildren not counted", "stack.append(contentsOf: kids[k] ?? [])", "_ = k"],
  ["wrong query name", "URLQueryItem(name: \"children\", value: $0.rawValue)", "URLQueryItem(name: \"child\", value: $0.rawValue)"],
  ["negative number passes", "guard let n = children, n >= 0,", "guard let n = children,"],
  ["other indentation", "static let indent: Double = 14", "static let indent: Double = 12"],
];

let measured = null;
function swiftRun() {
  if (measured) return measured;
  const variants = [["ChatTree", ENUM]];
  SWIFT_SABOTAGES.forEach(([name, old, fresh], i) => {
    assert.equal(ENUM.split(old).length, 2, `sabotage "${name}": the spot is not exactly once in enum ChatTree (stale sabotage)`);
    variants.push([`ChatTreeS${i}`, ENUM.replace(old, fresh).replace("\nenum ChatTree {\n", `\nenum ChatTreeS${i} {\n`)]);
  });
  const stub = `import Foundation

struct Chat: Identifiable {
    let id: String
    var parentChatId: String?
}
var lines: [String: [String]] = [:]
func out(_ variant: String, _ line: String) { lines[variant, default: []].append(line) }
`;
  const program = stub + PRELUDE + variants.map((v) => v[1]).join("\n") + variants.map((v) => swiftMain(v[0])).join("\n")
    + `\nfor (k, v) in lines { for l in v { print(k + "\\t" + l) } }\n`;
  const file = path.join(tmp, "chat-tree.swift");
  fs.writeFileSync(file, program);
  let output;
  try {
    output = execFileSync("xcrun", ["swift", file], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  } catch (e) {
    assert.fail(`the Swift source could not be run (xcrun swift): ${e.stderr || e.message}`);
  }
  const by = new Map();
  for (const z of output.split("\n").filter(Boolean)) {
    const [variant, ...rest] = z.split("\t");
    if (!by.has(variant)) by.set(variant, []);
    by.get(variant).push(rest.join("\t"));
  }
  measured = by;
  return by;
}

test("iOS ChatTree equals the web's chat-tree.ts (rows, descendants, delete request, HAS_CHILDREN, numbers)", () => {
  const web = webLines();
  const swift = swiftRun().get("ChatTree");
  assert.ok(swift && swift.length === web.length, `the Swift run printed ${swift?.length ?? 0} lines, the web ${web.length}`);
  assert.deepEqual(swift, web);
});

test("SABOTAGE: every changed spot of the Swift tree differs from the web", () => {
  const web = webLines();
  const by = swiftRun();
  SWIFT_SABOTAGES.forEach(([name], i) => {
    const lines = by.get(`ChatTreeS${i}`);
    assert.ok(lines, `sabotage "${name}" printed nothing`);
    assert.notDeepEqual(lines, web, `sabotage "${name}" stayed equal to the web`);
  });
});

// ── Wiring ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const TEXT = {
  lists: ios("Chat/ChatsOverviewPane.swift"),
  folderViews: ios("Chat/ChatFolderViews.swift"),
  state: ios("Models/AppState.swift"),
  archiveList: ios("Chat/ArchiveList.swift"),
  archiveModels: ios("Models/ArchiveModels.swift"),
  chatView: ios("Chat/ChatView.swift"),
  chatActions: ios("Chat/ChatViewModel+Actions.swift"),
};
const has = (text, needle, what) => assert.ok(text.includes(needle), `${what}: \`${needle}\` is missing`);
const count = (text, needle) => text.split(needle).length - 1;
const WIRING = {
  lists(t) {
    for (const group of ["inside", "sections.pinned", "sections.leftOver"]) {
      assert.equal(count(t.lists, `ForEach(ChatTree.rows(${group}, collapsed: state.collapsedChats)) { row in chatRow(row) }`), 1, `overview: ${group} nested`);
      assert.equal(count(t.lists, `ForEach(ChatTree.rows(${group}, collapsed: state.collapsedChats)) { row in sidebarRow(row) }`), 1, `drawer: ${group} nested`);
    }
    assert.ok(!/ForEach\((inside|sections\.pinned|sections\.leftOver)\) \{ chat in/.test(t.lists), "a flat chat group beside the tree");
    assert.equal(count(t.lists, "ChatTreeIndent(id: chat.id, depth: row.depth, children: row.children, expanded: row.expanded,"), 2, "both rows indent");
    assert.equal(count(t.lists, "onToggle: { state.toggleChildChats(chat.id) }"), 2, "both chevrons toggle");
    has(t.folderViews, ".padding(.leading, CGFloat(depth) * ChatTree.indent)", "the row indents per level");
    has(t.folderViews, "if children > 0 {", "only a parent has the chevron");
    has(t.state, "didSet { defaults.set(Array(collapsedChats), forKey: \"cbase.mobile.chats.collapsed-parents\") }", "the collapsed set is remembered");
    has(t.state, "if let saved = defaults.stringArray(forKey: \"cbase.mobile.chats.collapsed-parents\") {", "the collapsed set is read back");
  },
  delete(t) {
    has(t.lists, "if ChatTree.descendants(model.chats, of: chat.id).isEmpty {", "known children ask the child question at once");
    // The shared flow (`ChatDelete`, `childDeleteQuestion`).
    has(t.lists, "let request = ChatTree.deleteRequest(id, children)", "the request of the tree");
    has(t.lists, "_ = try await client.send(request.path, method: .delete, query: request.query)", "the request is sent as built");
    has(t.lists, "ChatTree.hasChildren(code: e.code, children: e.body?[\"children\"]?.doubleValue)", "409 HAS_CHILDREN asks again");
    has(t.lists, "return .askChildren(n)", "409 HAS_CHILDREN becomes the question");
    has(t.lists, "if children == .delete { below.forEach { list?.remove($0) } }", "deleted children leave the list");
    has(t.lists, "if children != nil { await list?.load() }", "after a choice the list reloads");
    has(t.lists, "static func all(_ ask: ChildDeleteAsk) -> [ChildDeleteWay] { ask.children ? [.with, .keep] : [.plain] }", "both ways are offered, one without child chats");
    has(t.lists, "var choice: ChildrenChoice? { self == .with ? .delete : self == .keep ? .detach : nil }", "each way sends its choice");
    assert.equal(count(t.lists, "perform(current, way.choice)"), 2, "the dialog and the sheet do what was chosen");
    // The overview and drawer menu.
    has(t.lists, "askDelete(chat)", "the menu asks through askDelete");
    has(t.lists, "if case .askChildren(let n) = try await ChatDelete.send(client, chat: id, children: children) {", "the overview deletes through the flow");
    has(t.lists, ".childDeleteQuestion($childDelete) { ask, choice in\n            Task { await delete(ask.id, children: choice, asked: ask) }", "the overview asks and retries");
    has(t.lists, "await ChatDelete.settle(id, below: below, children: children, list: model, state: state)", "the overview settles its list");
  },
  chatScreen(t) {
    has(t.chatActions, "let outcome = try await ChatDelete.send(client, chat: chat.id, children: children)", "the chat screen deletes through the flow");
    assert.ok(!/delete\("\/api\/chats\//.test(t.chatActions) && !/send\("\/api\/chats\/[^"]*", method: \.delete/.test(t.chatActions), "the chat screen sends a plain DELETE of its own");
    has(t.chatView, "if case .askChildren(let n) = try await model.delete(children: children) {", "the chat screen asks on 409 HAS_CHILDREN");
    has(t.chatView, ".childDeleteQuestion($childDelete) { ask, choice in\n            Task { await deleteChat(children: choice, asked: ask) }", "the chat screen asks and retries");
    has(t.chatView, "if let list = state.chatList, !ChatTree.descendants(list.chats, of: model.chat.id).isEmpty {", "known children ask at once");
    has(t.chatView, "await ChatDelete.settle(id, below: below, children: children, list: state.chatList, state: state)", "the chat screen settles the list");
  },
  archiveDelete(t) {
    has(t.archiveList, "if case .askChildren(let n) = try await ChatDelete.send(client, chat: id, children: children) {", "the archive deletes through the flow");
    assert.ok(!/send\("\/api\/chats\/[^"]*", method: \.delete/.test(t.archiveList), "the archive sends a plain DELETE of its own");
    has(t.archiveList, ".childDeleteQuestion($childDelete) { ask, choice in\n            Task { await deleteChat(ask.id, title: ask.title, children: choice, asked: ask) }", "the archive asks and retries");
    has(t.archiveList, "closeDeleted(children == .delete ? [id] + below : [id])\n        await after()", "the archive reloads both lists");
  },
  archive(t) {
    has(t.archiveModels, "children = c.int(.children)", "the precheck reads `children`");
    has(t.archiveList, "if h.terminals > 0 || h.children > 0 || !h.board.isEmpty {", "child chats that go along ask");
    has(t.archiveList, "L(\"Its {n} child chats go to the archive with it.\", [\"n\": k])", "the confirmation names them");
  },
};

test("both iOS lists, all three delete paths and the archive confirmation are wired to the tree", () => {
  for (const check of Object.values(WIRING)) check(TEXT);
});

const SOURCE_SABOTAGES = {
  "drawer pinned chats flat": { file: "lists", old: "ForEach(ChatTree.rows(sections.pinned, collapsed: state.collapsedChats)) { row in sidebarRow(row) }", fresh: "ForEach(sections.pinned) { chat in sidebarRow(ChatTreeRow(chat: chat, depth: 0, children: 0, expanded: true)) }", catches: "lists" },
  "overview folder ignores the collapsed set": { file: "lists", old: "ForEach(ChatTree.rows(inside, collapsed: state.collapsedChats)) { row in chatRow(row) }", fresh: "ForEach(ChatTree.rows(inside)) { row in chatRow(row) }", catches: "lists" },
  "collapsed set not remembered": { file: "state", old: "didSet { defaults.set(Array(collapsedChats), forKey: \"cbase.mobile.chats.collapsed-parents\") }", fresh: "didSet {}", catches: "lists" },
  "row without indentation": { file: "folderViews", old: ".padding(.leading, CGFloat(depth) * ChatTree.indent)", fresh: "", catches: "lists" },
  "delete without the choice": { file: "lists", old: "_ = try await client.send(request.path, method: .delete, query: request.query)", fresh: "_ = try await client.send(request.path, method: .delete)", catches: "delete" },
  "409 HAS_CHILDREN shown as an error": { file: "lists", old: "ChatTree.hasChildren(code: e.code, children: e.body?[\"children\"]?.doubleValue)", fresh: "Optional<Int?>.none", catches: "delete" },
  "deleted children stay in the list": { file: "lists", old: "if children == .delete { below.forEach { list?.remove($0) } }", fresh: "", catches: "delete" },
  "overview deletes plainly": { file: "lists", old: "if case .askChildren(let n) = try await ChatDelete.send(client, chat: id, children: children) {", fresh: "_ = try await client.send(\"/api/chats/\\(id)\", method: .delete); if case .askChildren(let n) = Optional<ChatDelete.Outcome>.none {", catches: "delete" },
  "chat screen deletes plainly": { file: "chatActions", old: "let outcome = try await ChatDelete.send(client, chat: chat.id, children: children)", fresh: "let _: OKResponse = try await client.delete(\"/api/chats/\\(chat.id)\"); let outcome = ChatDelete.Outcome.deleted", catches: "chatScreen" },
  "chat screen without the child question": { file: "chatView", old: ".childDeleteQuestion($childDelete) { ask, choice in", fresh: ".onChange(of: childDelete?.id) { ask, choice in", catches: "chatScreen" },
  "archive deletes plainly": { file: "archiveList", old: "if case .askChildren(let n) = try await ChatDelete.send(client, chat: id, children: children) {", fresh: "_ = try await client.send(\"/api/chats/\\(id)\", method: .delete); if case .askChildren(let n) = Optional<ChatDelete.Outcome>.none {", catches: "archiveDelete" },
  "archive without the child question": { file: "archiveList", old: ".childDeleteQuestion($childDelete) { ask, choice in", fresh: ".onChange(of: childDelete?.id) { ask, choice in", catches: "archiveDelete" },
  "archive silent about child chats": { file: "archiveList", old: "if h.terminals > 0 || h.children > 0 || !h.board.isEmpty {", fresh: "if h.terminals > 0 || !h.board.isEmpty {", catches: "archive" },
  "precheck without children": { file: "archiveModels", old: "children = c.int(.children)", fresh: "children = 0", catches: "archive" },
};

test("SABOTAGE: every changed spot of the wiring breaks its check", () => {
  for (const [name, s] of Object.entries(SOURCE_SABOTAGES)) {
    const text = TEXT[s.file];
    assert.equal(count(text, s.old), 1, `sabotage "${name}": the spot is not exactly once in ${s.file} (stale sabotage)`);
    let red = false;
    try { WIRING[s.catches]({ ...TEXT, [s.file]: text.replace(s.old, s.fresh) }); } catch { red = true; }
    assert.ok(red, `sabotage "${name}" stayed green in "${s.catches}"`);
  }
});
