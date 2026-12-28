// What somebody wrote in the iPhone app and has not sent or saved, where no sheet can ask (the sheets: ios-sheets.test.mjs 6 and 7; the texts of the
// code editor: editor-drafts-ios.test.mjs).
//   (1) COMPILED (lib/swift-run.mjs): the answer typed into a card is kept per question until it is sent; a note not filed yet per place
//   (2) the views, held to it by source: the question card and the form of a waiting workflow start with what was kept and keep every change; the
//       notes live outside their page; both go with the account; the hooks page is not left unasked with something unsaved in any of its blocks;
//       the code editor asks before it throws a text away
// Counter-tests: each sabotage (on a copy) is caught by its check. macOS only (xcrun; latch.json `onlyMacOS`).
//
// Run:  node --test web/test/ios-unsaved.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { caught, cut, read, replaced, runSwift } from "./lib/swift-run.mjs";

// ── (1) What is kept ──
const DRAFTS = read("Chat", "AnswerDrafts.swift");
const DROPS = `import Foundation\nimport Combine\n${cut(read("Code", "ContextPanes.swift"), "@MainActor\nfinal class ContextDrops", "\nstruct WorkspaceContextPane")}`;
const KEPT = { typed: "no,", picked: "a|b", others: "nil", another: "nil", emptied: "nil", pageOnly: "2", forgotten: "nil", drop: "note|here", otherPlace: "|", dropSent: "|here", dropsGone: "|" };
const run = (drafts, drops) => runSwift({ "AnswerDrafts.swift": drafts, "ContextDrops.swift": drops }, `
@MainActor func scene() -> [String: String] {
    var out: [String: String] = [:]
    func say(_ d: AnswerDrafts.Draft?, _ f: (AnswerDrafts.Draft) -> String) -> String { d.map(f) ?? "nil" }
    AnswerDrafts.keep(.init(picked: [["a", "b"], []], free: ["", "no,"], writing: [false, true], page: 1), "q1")
    out["typed"] = say(AnswerDrafts.draft("q1", questions: 2)) { $0.free[1] }
    out["picked"] = say(AnswerDrafts.draft("q1", questions: 2)) { $0.picked[0].joined(separator: "|") }
    out["others"] = say(AnswerDrafts.draft("q1", questions: 3)) { _ in "kept" }
    out["another"] = say(AnswerDrafts.draft("q2", questions: 2)) { _ in "kept" }
    AnswerDrafts.keep(.init(picked: [[], []], free: ["", ""], writing: [false, true]), "q1")
    out["emptied"] = say(AnswerDrafts.typed("q1")) { _ in "kept" }
    AnswerDrafts.keep(.init(picked: [[]], free: [""], writing: [false], page: 2), "q3")
    out["pageOnly"] = say(AnswerDrafts.typed("q3")) { String($0.page) }
    AnswerDrafts.forget()
    out["forgotten"] = say(AnswerDrafts.typed("q3")) { _ in "kept" }
    let drops = ContextDrops()
    func drop(_ place: String) -> String { drops[place].text + "|" + drops[place].source }
    drops["w1"].text = "note"
    drops["w1"].source = "here"
    out["drop"] = drop("w1")
    out["otherPlace"] = drop("p1")
    drops["w1"].text = ""
    out["dropSent"] = drop("w1")
    drops.forget()
    out["dropsGone"] = drop("w1")
    return out
}
print(String(data: try JSONEncoder().encode(await scene()), encoding: .utf8)!)
`);
test("(1) what is typed is kept per question and per place, until it is sent", () => assert.deepEqual(run(DRAFTS, DROPS), KEPT));
test("(1) counter-tests: each sabotage is caught", () => {
  caught(DRAFTS, KEPT, (s) => run(s, DROPS), [
    ["$0.free.count == questions && $0.picked.count == questions ? $0 : nil", "$0"],
    ["kept[question] = draft.isEmpty ? nil : draft", "kept[question] = draft"],
    ["kept[question] = draft.isEmpty ? nil : draft", "kept[\"\"] = draft"],
    [" && page == 0", ""],
    ["static func forget() { kept = [:] }", "static func forget() {}"],
  ]);
  caught(DROPS, KEPT, (s) => run(DRAFTS, s), [
    ["drops[place] = newValue == Drop() ? nil : newValue", "drops = [\"\": newValue]"],
    ["func forget() { drops = [:] }", "func forget() {}"],
  ]);
});

// ── (2) The views ──
const VIEWS = {
  cards: read("Chat", "ChatCards.swift"), graph: read("Chat", "GraphRunCard.swift"), state: read("Models", "AppState.swift"), context: read("Code", "ContextPanes.swift"),
  kit: read("Kit", "EditorClose.swift"), hooks: read("Settings", "AgentHooksSettings.swift"), blocks: read("Settings", "HooksExtras.swift"), code: read("Code", "CodePane.swift"),
};
const count = (text, part) => text.split(part).length - 1;
const CHECKS = {
  questionCard: (v) => /let kept = AnswerDrafts\.draft\(ask\.requestId, questions: ask\.questions\.count\)/.test(v.cards) && ["picked", "free", "writing", "index"].every((f) => new RegExp(`_${f} = State\\(initialValue: kept\\?\\.`).test(v.cards))
    && /\.onChange\(of: draft\) \{ _, now in AnswerDrafts\.keep\(now, ask\.requestId\) \}/.test(v.cards) && /draft: AnswerDrafts\.Draft \{ live \? /.test(v.cards),
  workflowForm: (v) => /guard typed\.isEmpty, let kept = AnswerDrafts\.typed\(waits\) else \{ return \}/.test(v.graph) && /\.onChange\(of: typed\) \{ _, now in AnswerDrafts\.keep\(now, waits\) \}/.test(v.graph),
  notes: (v) => count(v.context, "text: $drops[workspaceId].text,") === 1 && count(v.context, "text: $drops[projectId].text,") === 1 && count(v.context, "@ObservedObject var drops: ContextDrops") === 2,
  withTheAccount: (v) => /func detach\(\) \{(?:(?!\n    \}\n)[\s\S])*contextDrops\.forget\(\)\n\s+AnswerDrafts\.forget\(\)/.test(v.state),
  pageAsks: (v) => /\.interactiveDismissDisabled\(unsaved\)\n\s+\.navigationBarBackButtonHidden\(unsaved\)/.test(v.kit) && /Button \{ asks = true \} label: \{ Image\(systemName: "chevron\.backward"\)/.test(v.kit),
  hooksAsk: (v) => /\.cbPageBack\(unsaved: hooks != saved \|\| !unsaved\.isEmpty, identifier: "hooks-back"\)/.test(v.hooks) && count(v.hooks, "unsaved: $unsaved)") === 3
    && ["permrules", "websearch", "tts"].every((part) => count(v.blocks, `"${part}", in: $unsaved)`) === 1),
  codeAsks: (v) => count(v.code, "model.editing.revert()") === 2 && /role: \.destructive\) \{ if model\.openPath == path \{ model\.editing\.revert\(\) \} \}/.test(v.code)
    && /PillButton\(title: L\("Dismiss"\)\) \{ asksRevert = model\.openPath \}/.test(v.code),
};
const failing = (v) => Object.entries(CHECKS).filter(([, ok]) => !ok(v)).map(([name]) => name);
test("(2) the views keep it, or ask", () => assert.deepEqual(failing(VIEWS), []));
test("(2) counter-tests: each sabotage is caught", () => {
  for (const [name, view, ...edit] of [
    ["questionCard", "cards", "_free = State(initialValue: kept?.free ?? ", "_free = State(initialValue: "],
    ["workflowForm", "graph", "AnswerDrafts.keep(now, waits)", "_ = now"],
    ["notes", "context", "text: $drops[projectId].text,", "text: $dumpText,"],
    ["withTheAccount", "state", "        AnswerDrafts.forget()\n", ""],
    ["pageAsks", "kit", "            .navigationBarBackButtonHidden(unsaved)\n", ""],
    ["hooksAsk", "hooks", "hooks != saved || !unsaved.isEmpty", "hooks != saved"],
    ["hooksAsk", "blocks", ".cbUnsaved(loaded && changed, \"tts\", in: $unsaved)", ""],
    ["codeAsks", "code", "{ asksRevert = model.openPath }", "{ model.editing.revert() }"],
  ]) assert.deepEqual(failing({ ...VIEWS, [view]: replaced(VIEWS[view], edit) }), [name], `${name}: not caught`);
});
