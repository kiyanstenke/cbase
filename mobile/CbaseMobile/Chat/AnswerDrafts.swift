import SwiftUI

/// What is chosen and typed in a card of the chat and not sent yet: the answers to an agent's question, the text for a waiting workflow. The history
/// builds its rows anew when they scroll back in, and the agent sheet goes with a pull; there is nobody to ask then, so it is kept. In memory only, per
/// question, and it goes with the answer and with the account (AppState `detach`).
@MainActor
enum AnswerDrafts {
    struct Draft: Equatable {
        /// Per question the chosen labels.
        var picked: [[String]] = []
        var free: [String] = []
        var writing: [Bool] = []
        var page = 0
        var isEmpty: Bool { picked.allSatisfy(\.isEmpty) && free.allSatisfy(\.isEmpty) && page == 0 }
    }
    private static var kept: [String: Draft] = [:]
    /// nil: nothing typed there, or it was for other questions.
    static func draft(_ question: String, questions: Int) -> Draft? {
        kept[question].flatMap { $0.free.count == questions && $0.picked.count == questions ? $0 : nil }
    }
    static func typed(_ question: String) -> Draft? { kept[question] }
    static func keep(_ draft: Draft, _ question: String) { kept[question] = draft.isEmpty ? nil : draft }
    static func forget() { kept = [:] }
}
