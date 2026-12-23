import Foundation

// Saving a workflow from the open editor (WorkflowCanvasEditor.swift) — the same rules as web/src/lib/workflow-save.ts, both EXECUTED on
// the same cases in web/test/editor-drafts-ios.test.mjs (Foundation only, no L(…)).
//
// - The save names the state it started from: `base` = `updatedAt` of the workflow as loaded or last saved. Was it saved elsewhere since,
//   the server answers 409 `CHANGED` with the stored workflow and writes nothing; the editor then offers it or its own.
// - The answer describes what was SENT: a part changed while it was on its way keeps the editor's state and stays unsaved.
// - What is typed in the step sheet reaches the graph as it is typed (`handedOver`), so it does not depend on how the sheet closes.
enum WorkflowSaving {
    /// The part after the answer: the saved one if the editor still shows what was sent, else the editor's.
    static func after<T: Equatable>(sent: T, now: T, saved: T) -> T { now == sent ? saved : now }

    /// The stored workflow from the body of a 409 `CHANGED` — nil otherwise.
    static func savedElsewhere(code: String?, body: [String: JSONValue]?) -> WorkflowDetail? {
        guard code == "CHANGED", let current = body?["current"], let data = try? JSONEncoder().encode(current) else { return nil }
        return try? JSONDecoder().decode(WorkflowDetail.self, from: data)
    }

    /// Which steps differ between the state the editor started from and the stored one, by title: changed and new ones in the stored
    /// order, then removed ones. Where a step stands on the canvas is no difference.
    static func stepsChanged(before: WorkflowGraph, theirs: WorkflowGraph) -> [String] {
        func content(_ n: WorkflowNode) -> WorkflowNode { var n = n; n.x = 0; n.y = 0; return n }
        let old = Dictionary(before.nodes.map { ($0.id, content($0)) }, uniquingKeysWith: { a, _ in a })
        let there = Set(theirs.nodes.map(\.id))
        return (theirs.nodes.filter { old[$0.id] != content($0) } + before.nodes.filter { !there.contains($0.id) }).map { $0.title.isEmpty ? $0.id : $0.title }
    }

    /// The step as the sheet hands it over: the fixed list from its text field (one item per line), the command without the space the
    /// picker puts behind it.
    static func handedOver(_ node: WorkflowNode, itemsText: String) -> WorkflowNode {
        var n = node
        n.items = itemsText.split(separator: "\n").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
        n.command = n.command.trimmingCharacters(in: .whitespaces)
        return n
    }
}
