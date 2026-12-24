import Foundation

/// The operation git stopped in the middle of (merge, rebase, cherry-pick, revert): `operation` of a repo in the git tree, read through an
/// allowlist, and the words the git sheet shows for it. Twin of web/src/lib/git-operation.ts, bound in web/test/git-bar-ios-binding.test.mjs over
/// the same cases — hence ONLY Foundation and `JSONValue`, and the texts as keys (the card translates them, Code/GitOperationCard.swift).
///
/// The app decides nothing about git: `actions` says which buttons there are, `state` goes back with the tap, and what would be lost is
/// the server's question (409 `OPERATION_LOSES` or `OPERATION_MARKERS`, `loss`). A field missing or a kind nobody knows here: no operation is shown.
struct GitOperation: Hashable, Sendable {
    static let kinds = ["merge", "rebase", "cherry-pick", "revert"]
    static let knownActions = ["continue", "skip", "abort", "quit"]

    struct Commit: Hashable, Sendable { let hash: String; let subject: String }
    /// A text of the translation table: the English key and its values.
    struct Words: Hashable, Sendable { let key: String; var vars: [String: String] = [:] }
    /// The server's question before work is lost or conflict markers (`markers`) are committed, and what confirms it.
    struct Loss: Hashable, Sendable {
        let title: String
        let text: String
        let confirm: String
        let markers: Bool

        /// The word on the button that says yes — a key of the translation table. "commit" is no action of an operation, but asks too.
        /// Never "Abort": in German that is the word on the button beside it that only closes the question.
        func yes(_ action: String) -> String {
            if action == "commit" { return "Commit anyway" }
            if action == "abort" { return "Discard work" }
            return action == "continue" && markers ? "Continue anyway" : GitOperation.label(action)
        }
    }

    let kind: String
    /// The fingerprint of this stop — sent back with the action.
    let state: String
    let step: Int?
    let total: Int?
    /// How many steps follow this one; nil = not said.
    let after: Int?
    let branch: String?
    let onto: String?
    let commit: Commit?
    /// The stopped commit is not committed yet; false at "edit", "break" or after a commit by hand.
    let pending: Bool
    let actions: [String]
    /// The branch checked out while the rebase was open — then the only action is "quit".
    let away: String?
    /// Files with open conflicts; nil = unknown.
    let conflicts: Int?

    private static func count(_ v: JSONValue?) -> Int? {
        guard case .number(let n)? = v, n >= 0, n == n.rounded(.down), n < 1e15 else { return nil }
        return Int(n)
    }

    private static func word(_ v: JSONValue?) -> String? {
        guard case .string(let s)? = v, !s.isEmpty else { return nil }
        return s
    }

    static func norm(_ raw: JSONValue?) -> GitOperation? {
        guard let kind = word(raw?["kind"]), kinds.contains(kind), let state = word(raw?["state"]) else { return nil }
        let c = raw?["commit"]
        let sent = (raw?["actions"]?.arrayValue ?? []).compactMap { word($0) }
        return GitOperation(
            kind: kind, state: state, step: count(raw?["step"]), total: count(raw?["total"]), after: count(raw?["after"]),
            branch: word(raw?["branch"]), onto: word(raw?["onto"]),
            commit: word(c?["hash"]).map { Commit(hash: $0, subject: word(c?["subject"]) ?? "") },
            pending: raw?["pending"] == .bool(true),
            actions: knownActions.filter(sent.contains),
            away: word(raw?["away"]),
            conflicts: count(raw?["conflicts"])
        )
    }

    /// The name of the operation in a sentence — a key of the translation table.
    var name: String { "\(kind)##git" }

    /// The word on the button of an action — a key of the translation table.
    static func label(_ action: String) -> String {
        switch action {
        case "continue": return "Continue##git"
        case "skip": return "Skip"
        case "quit": return "End rebase"
        default: return "Abort##git"
        }
    }

    var title: Words {
        if kind == "rebase", let branch, let onto { return Words(key: "Rebase of {branch} onto {onto}", vars: ["branch": branch, "onto": onto]) }
        switch kind {
        case "merge": return Words(key: "Merge in progress")
        case "rebase": return Words(key: "Rebase in progress")
        case "cherry-pick": return Words(key: "Cherry-pick in progress")
        default: return Words(key: "Revert in progress")
        }
    }

    /// How far it is: the step of a rebase, what is still to come of a sequence; nil = nothing to say.
    var progress: Words? {
        if let step, let total { return Words(key: "Step {n} of {m}", vars: ["n": String(step), "m": String(total)]) }
        guard let after, after > 0 else { return nil }
        return Words(key: "{n} more to come", vars: ["n": String(after)])
    }

    /// What has to happen now.
    var hint: Words {
        if let away { return Words(key: "The branch {branch} was checked out while the rebase was open. Ending the rebase changes no branch and no file.", vars: ["branch": away]) }
        if conflicts == 1 { return Words(key: "One file has conflicts — resolve and stage it, then continue.") }
        if let conflicts, conflicts > 0 { return Words(key: "{n} files have conflicts — resolve and stage them, then continue.", vars: ["n": String(conflicts)]) }
        if conflicts == nil { return Words(key: "The open conflicts could not be counted — “Continue” checks them first.") }
        if !pending { return Words(key: "Git stopped here — change what you need to, then continue.") }
        return Words(key: "No open conflicts — continue to finish this step.")
    }

    /// "Continue" waits until every conflict is resolved; an unknown number does not hold it (the server checks).
    var canContinue: Bool { actions.contains("continue") && (conflicts ?? 0) == 0 }

    /// The question in the body of a 409 `OPERATION_LOSES` or `OPERATION_MARKERS` — nil for any other error.
    static func loss(_ body: JSONValue?) -> Loss? {
        let markers = word(body?["code"]) == "OPERATION_MARKERS"
        guard markers || word(body?["code"]) == "OPERATION_LOSES", let confirm = word(body?["confirm"]), let all = word(body?["error"]) else { return nil }
        let lines = all.components(separatedBy: "\n")
        return Loss(title: lines[0], text: lines.dropFirst().joined(separator: "\n"), confirm: confirm, markers: markers)
    }
}
