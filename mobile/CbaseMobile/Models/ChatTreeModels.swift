import Foundation

// The tree of a chat and what its child chats report: twin of `web/src/lib/api/chat-tree.ts` (the shapes) and
// `web/src/lib/chat-report.ts` (the words). Foundation only, no `L(…)`: `web/test/chat-children-ios.test.mjs` runs this file with
// `xcrun swift` against the web. The words are the English keys, translated where they are shown.
//
// `report`, `role` and `wakeMode` travel on every chat object (`Chat`), the tree comes from `GET /api/chats/:id/tree`: the same answer
// for every chat of it, the topmost first, children below their parent. An older server knows none of this: no field, no route (404).

/// What a child reports: `working` to `question` by its agent, `error` and `stopped` by the server.
enum ReportState: String, Codable, CaseIterable, Sendable {
    case working, done, blocked, question, error, stopped
}

/// What a child chat last reported. A state this app does not know is no report (the decoder throws, the reader has `nil`): then
/// nothing is claimed.
struct ChatReport: Codable, Hashable, Sendable {
    let state: ReportState
    let text: String
    let refs: [String]
    let at: Double

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        state = try c.decode(ReportState.self, forKey: .state)
        text = c.str(.text)
        refs = (c.json(.refs)?.arrayValue ?? []).compactMap { if case .string(let s) = $0, !s.isEmpty { s } else { nil } }
        at = c.dbl(.at)
    }
}

/// When a child's report wakes its parent; `nil` on a chat that is no child.
enum ChatWakeMode: String, Codable, Sendable {
    case each, all, never
}

/// What the server sees a chat of the tree do right now.
enum TreeMemberState: String, Codable, Sendable {
    case running, parked, idle
    case waitingForHuman = "waiting_for_human"
}

struct ChatTreeMember: Decodable, Identifiable, Equatable, Sendable {
    let id: String
    let title: String
    let parentChatId: String?
    /// `nil` = a word this app does not know.
    let state: TreeMemberState?
    let report: ChatReport?
    var role: String
    let archived: Bool

    enum CodingKeys: String, CodingKey { case id, title, parentChatId, state, report, role, archived }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        title = c.str(.title)
        parentChatId = c.strOpt(.parentChatId).flatMap { $0.isEmpty ? nil : $0 }
        state = (try? c.decodeIfPresent(TreeMemberState.self, forKey: .state)) ?? nil
        report = (try? c.decodeIfPresent(ChatReport.self, forKey: .report)) ?? nil
        role = c.str(.role)
        archived = c.bool(.archived)
    }
}

/// `GET /api/chats/:id/tree`, the members in the server's order. An answer without them is no empty tree: it throws.
struct ChatTreeAnswer: Decodable, Sendable {
    let members: [ChatTreeMember]

    private enum CodingKeys: String, CodingKey { case members }
    /// One unreadable row does not take the others along.
    private struct Row: Decodable {
        let member: ChatTreeMember?
        init(from decoder: Decoder) throws { member = try? ChatTreeMember(from: decoder) }
    }

    init(from decoder: Decoder) throws {
        let rows = try decoder.container(keyedBy: CodingKeys.self).decode([Row].self, forKey: .members)
        members = rows.compactMap(\.member).filter { !$0.id.isEmpty }
    }
}

/// A state in one word and how loud it is.
struct StateWord: Equatable, Sendable {
    enum Tone: Sendable { case quiet, accent, warning, error }
    let word: String
    let tone: Tone
}

/// What a child reported, in words: the ONE place for the sign in the chat lists, the section "Child chats" and the message card.
enum ReportWords {
    /// The longest role the server takes, counted like there (UTF-16).
    static let roleMax = 2000

    static func word(_ state: ReportState) -> StateWord {
        switch state {
        case .working: return StateWord(word: "In progress", tone: .quiet)
        case .done: return StateWord(word: "Done", tone: .quiet)
        case .blocked: return StateWord(word: "Blocked", tone: .warning)
        case .question: return StateWord(word: "Question", tone: .accent)
        case .error: return StateWord(word: "Error", tone: .error)
        case .stopped: return StateWord(word: "Stopped", tone: .quiet)
        }
    }

    /// The word for a state that came as text (the card of a report); `nil` for none and for one this app does not know. Only there stand
    /// `silent`, a child that stopped working without a report, and `started`, a chat another child has started beside itself.
    static func word(raw: String?) -> StateWord? {
        switch raw {
        case "silent": return StateWord(word: "No report", tone: .quiet)
        case "started": return StateWord(word: "New", tone: .quiet)
        default: return raw.flatMap(ReportState.init(rawValue:)).map { word($0) }
        }
    }

    /// The report a row of the chat list shows: only a child's, never while it works (the working indicator wins), and none for the two
    /// states nobody has to act on or read (`working`, `stopped`).
    static func rowReport(parent: String?, report: ChatReport?, running: Bool) -> ChatReport? {
        guard !running, let parent, !parent.isEmpty, let report, report.state != .working, report.state != .stopped else { return nil }
        return report
    }

    /// The state of a member in one word: what it is doing now comes first, at rest what it reported last.
    static func member(_ m: ChatTreeMember) -> StateWord {
        if m.archived { return StateWord(word: "Archived", tone: .quiet) }
        if m.state ?? .idle == .idle, let report = m.report { return word(report.state) }
        return doing(m.state)
    }

    /// What a chat is doing, without its report.
    static func doing(_ state: TreeMemberState?) -> StateWord {
        switch state {
        case .running: return StateWord(word: "Running", tone: .accent)
        case .waitingForHuman: return StateWord(word: "Waiting for you", tone: .warning)
        case .parked: return StateWord(word: "At the limit", tone: .quiet)
        case .idle, nil: return StateWord(word: "Idle", tone: .quiet)
        }
    }
}

/// `GET /api/chats/:id/parent`: under which chats a chat can be put, the newest first. `refusal`: why it can be put nowhere, already translated, "" = it can.
struct ChatTeam: Decodable, Equatable, Sendable {
    struct Parent: Decodable, Equatable, Identifiable, Sendable {
        let id: String
        let title: String
        let projectId: String?
    }
    let parentId: String?
    let wake: ChatWakeMode
    let role: String
    /// A board of its own that rests while it is in a team.
    let ownBoard: Bool
    let refusal: String
    let chats: [Parent]
}

/// `PUT` of the same route. `parentId` is always sent: `null` takes the chat out, and it keeps its role then.
struct ChatTeamChange: Encodable, Equatable, Sendable {
    var parentId: String?
    var role: String?
    var wake: ChatWakeMode?

    private enum CodingKeys: String, CodingKey { case parentId, role, wake }
    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(parentId, forKey: .parentId)
        try c.encodeIfPresent(role, forKey: .role)
        try c.encodeIfPresent(wake, forKey: .wake)
    }
}
