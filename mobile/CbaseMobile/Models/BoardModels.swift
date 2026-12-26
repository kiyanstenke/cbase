import Foundation

// The board of a tree of chats: tasks, rules, decisions and questions all its chats and the person share. The shapes are those of
// `server/backend/electron/server/board/README.md`, one example of each lies in `server/backend/test/fixtures/board-wire/`; the rules of the
// list, the form and the words are those of the web client.
//
// Foundation only, no `L(…)`: `web/test/board-ios.test.mjs` runs this file with `xcrun swift`. Words are the English keys; a sentence with
// names in it takes the translator as `t`. One unreadable row does not take the others along; a list the answer does not have is no
// empty one, it throws.

// ── Shapes ──────────────────────────────────────────────────────────────────

enum BoardStatus: String, Codable, CaseIterable, Sendable {
    case open
    case inProgress = "in_progress"
    case blocked, done
}

/// Who did something: the person, a chat, or the server.
struct BoardWho: Decodable, Hashable, Sendable {
    enum Kind: String, Decodable, Sendable { case human, chat, system }
    let kind: Kind
    let chatId: String?
    let title: String
    let archived: Bool
    /// No longer in the tree: `title` is then its last one, or empty.
    let gone: Bool

    /// What an unreadable one counts as: it must never look like the person.
    static let nobodyKnown = BoardWho(kind: .system)

    init(kind: Kind, chatId: String? = nil, title: String = "", archived: Bool = false, gone: Bool = false) {
        self.kind = kind; self.chatId = chatId; self.title = title; self.archived = archived; self.gone = gone
    }

    init(_ member: BoardMember) { self.init(kind: .chat, chatId: member.id, title: member.title, archived: member.archived) }

    private enum CodingKeys: String, CodingKey { case kind, chatId, title, archived, gone }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        kind = try c.decode(Kind.self, forKey: .kind)
        chatId = kind == .chat ? try c.decode(String.self, forKey: .chatId) : nil
        title = BoardText.oneLine(c.str(.title))
        archived = c.bool(.archived)
        gone = c.bool(.gone)
    }

    /// How the routes name it; "" for the server, which nobody can reach.
    var address: String {
        switch kind {
        case .human: return "human"
        case .chat: return "chat:\(chatId ?? "")"
        case .system: return ""
        }
    }
}

/// One entry as the list has it. `replies` is a number there and a list in the entry itself (`BoardEntry`).
struct BoardHead: Decodable, Identifiable, Equatable, Sendable {
    let id: String
    let title: String
    let excerpt: String
    /// Title and text are the person's own words. Anything else, also a word this app does not know, is not.
    let humanWords: Bool
    let restoredBy: BoardWho?
    let author: BoardWho
    /// `nil` = no task.
    let status: BoardStatus?
    let assignee: BoardWho?
    let after: [String]
    /// Those of `after` that are not done yet.
    let waitsFor: [String]
    let refs: [String]
    let refsBy: BoardWho?
    let tags: [String]
    let pinned: Bool
    let pinnedBy: BoardWho?
    let replies: Int
    /// It waits for the person: a question, or a task of theirs.
    let forYou: Bool
    let version: Int
    let createdAt: Double
    let changedAt: Double
    let changedBy: BoardWho
    /// Only in the trash.
    let deletedAt: Double
    let deletedBy: BoardWho?

    private enum CodingKeys: String, CodingKey {
        case id, title, excerpt, words, restoredBy, author, status, assignee, after, waitsFor, refs, refsBy, tags, pinned, pinnedBy, replies, forYou, version
        case createdAt, changedAt, changedBy, deletedAt, deletedBy
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        // It becomes a part of an address.
        guard BoardText.isKey(id) else { throw DecodingError.dataCorruptedError(forKey: .id, in: c, debugDescription: "no key of an entry") }
        title = BoardText.oneLine(c.str(.title))
        excerpt = BoardText.oneLine(c.str(.excerpt))
        humanWords = c.str(.words) == "human"
        restoredBy = c.who(.restoredBy)
        author = c.who(.author) ?? .nobodyKnown
        status = (try? c.decodeIfPresent(BoardStatus.self, forKey: .status)) ?? nil
        assignee = c.who(.assignee)
        after = c.rows(.after, String.self).filter(BoardText.isKey)
        waitsFor = c.rows(.waitsFor, String.self).filter(BoardText.isKey)
        refs = c.rows(.refs, String.self)
        refsBy = c.who(.refsBy)
        tags = c.rows(.tags, String.self)
        pinned = c.bool(.pinned)
        pinnedBy = c.who(.pinnedBy)
        replies = c.intOpt(.replies) ?? c.rows(.replies, BoardReply.self).filter { !$0.deleted }.count
        forYou = c.bool(.forYou)
        version = c.int(.version)
        createdAt = c.time(.createdAt)
        changedAt = c.time(.changedAt)
        changedBy = c.who(.changedBy) ?? .nobodyKnown
        deletedAt = c.time(.deletedAt)
        deletedBy = c.who(.deletedBy)
    }
}

struct BoardReply: Decodable, Identifiable, Equatable, Sendable {
    /// The wording a reply was given to, if the entry reads differently today.
    struct Wording: Decodable, Equatable, Sendable { let title: String, text: String }
    /// How reply `n` read when the person answered below it, if a chat has reworded or deleted it since.
    struct Then: Decodable, Equatable, Sendable { let n: Int, text: String }

    let n: Int
    let author: BoardWho
    let humanWords: Bool
    let text: String
    /// What a child reported with it; the word comes from `ReportWords.word(raw:)`.
    let state: String?
    let refs: [String]
    let mentions: [BoardWho]
    let earlier: Wording?
    let earlierReplies: [Then]
    let version: Int
    let at: Double
    let changed: Bool
    /// It keeps its place, without a text.
    let deleted: Bool
    var id: Int { n }

    private enum CodingKeys: String, CodingKey { case n, author, words, text, state, refs, mentions, earlier, earlierReplies, version, at, changedAt, deleted }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        n = try c.decode(Int.self, forKey: .n)
        author = c.who(.author) ?? .nobodyKnown
        humanWords = c.str(.words) == "human"
        text = c.str(.text)
        state = c.strOpt(.state)
        refs = c.rows(.refs, String.self)
        mentions = c.rows(.mentions, BoardWho.self)
        earlier = (try? c.decodeIfPresent(Wording.self, forKey: .earlier)) ?? nil
        earlierReplies = c.rows(.earlierReplies, Then.self)
        version = c.int(.version)
        at = c.time(.at)
        changed = c.time(.changedAt) > 0
        deleted = c.bool(.deleted)
    }
}

/// One entry in full.
struct BoardEntry: Decodable, Identifiable, Equatable, Sendable {
    /// An open question to the person, and the version of the entry it raised.
    struct Ask: Decodable, Equatable, Sendable { let who: BoardWho, version: Int }

    let head: BoardHead
    let text: String
    let assignedBy: BoardWho?
    /// Who hears an answer of the person before anybody is mentioned, and who of them is in the archive.
    let answerGoesTo: [BoardWho]
    let unreachable: [BoardWho]
    /// Chats that hear of every change here, an answer too.
    let followers: [BoardWho]
    /// The oldest first.
    let asks: [Ask]
    let replies: [BoardReply]
    var id: String { head.id }

    /// What was asked after `version`, the oldest first. `text`: the newest reply of who asked that calls on the person; empty if they asked
    /// with the entry itself.
    func questions(after version: Int) -> [(who: BoardWho, text: String)] {
        asks.filter { $0.version > version }.map { ask in
            (ask.who, replies.last { !$0.deleted && $0.author.address == ask.who.address && $0.mentions.contains { $0.kind == .human } }?.text ?? "")
        }
    }

    private enum CodingKeys: String, CodingKey { case text, assignedBy, answerGoesTo, unreachable, followers, asks, replies }
    init(from decoder: Decoder) throws {
        head = try BoardHead(from: decoder)
        let c = try decoder.container(keyedBy: CodingKeys.self)
        text = c.str(.text)
        assignedBy = c.who(.assignedBy)
        answerGoesTo = c.rows(.answerGoesTo, BoardWho.self)
        unreachable = c.rows(.unreachable, BoardWho.self)
        followers = c.rows(.followers, BoardWho.self)
        asks = c.rows(.asks, Ask.self)
        replies = try c.rowsNeeded(.replies, BoardReply.self)
    }
}

struct BoardMember: Decodable, Identifiable, Equatable, Sendable {
    let id: String
    let title: String
    let role: String
    let state: TreeMemberState?
    let archived: Bool

    private enum CodingKeys: String, CodingKey { case id, title, role, state, archived }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        title = BoardText.oneLine(c.str(.title))
        role = BoardText.oneLine(c.str(.role))
        state = (try? c.decodeIfPresent(TreeMemberState.self, forKey: .state)) ?? nil
        archived = c.bool(.archived)
    }
    var address: String { "chat:\(id)" }
}

/// The limits the form checks before it sends. The server names its own (`BOARD_CAP`); these stand in for one it does not name.
struct BoardLimits: Decodable, Equatable, Sendable {
    var title = 200, text = 8000, reply = 4000, after = 20, refs = 10, ref = 500, mentions = 10, tags = 10, tag = 40

    init() {}
    private enum CodingKeys: String, CodingKey { case title, text, reply, after, refs, ref, mentions, tags, tag }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        func take(_ key: CodingKeys, _ field: WritableKeyPath<BoardLimits, Int>) { let n = c.int(key); if n > 0 { self[keyPath: field] = n } }
        take(.title, \.title); take(.text, \.text); take(.reply, \.reply); take(.after, \.after); take(.refs, \.refs)
        take(.ref, \.ref); take(.mentions, \.mentions); take(.tags, \.tags); take(.tag, \.tag)
    }
}

/// `GET /api/chats/:id/board`: the same answer for every chat of the tree.
struct Board: Decodable, Equatable, Sendable {
    let rootId: String
    /// 0 = nothing was ever written on it.
    private(set) var version: Int
    /// Neither the open chat nor the topmost one is in the archive.
    let writable: Bool
    /// In the order to show: pinned ones as they were written, then what something happened to last.
    private(set) var entries: [BoardHead]
    let members: [BoardMember]
    let tags: [String]
    let trash: Int
    let limits: BoardLimits

    private enum CodingKeys: String, CodingKey { case rootId, version, writable, entries, members, tags, trash, limits }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        rootId = try c.decode(String.self, forKey: .rootId)
        version = c.int(.version)
        writable = c.bool(.writable)
        entries = try c.rowsNeeded(.entries, BoardHead.self)
        members = try c.rowsNeeded(.members, BoardMember.self)
        tags = c.rows(.tags, String.self)
        trash = c.int(.trash)
        limits = (try? c.decodeIfPresent(BoardLimits.self, forKey: .limits)) ?? BoardLimits()
    }

    /// Shows a change of one's own before the board is read again: the entry in its place, a new one first behind the pinned ones.
    /// `version`: of the board after that change, 0 = not known.
    mutating func take(_ entry: BoardEntry, at version: Int = 0) {
        self.version = max(self.version, version)
        if let i = entries.firstIndex(where: { $0.id == entry.id }) { entries[i] = entry.head } else {
            entries.insert(entry.head, at: entries.firstIndex { !$0.pinned } ?? entries.count)
        }
    }
    mutating func drop(_ id: String) { entries.removeAll { $0.id == id } }
    func has(_ id: String) -> Bool { entries.contains { $0.id == id } }
}

struct BoardEntryAnswer: Decodable, Sendable { let entry: BoardEntry }
/// What every writing route answers with.
struct BoardWritten: Decodable, Sendable {
    let entry: BoardEntry
    /// Of the BOARD after the change; 0 = not known.
    let version: Int
    let woken: [BoardWho]
    init(entry: BoardEntry, woken: [BoardWho]) { self.entry = entry; version = 0; self.woken = woken }
    private enum CodingKeys: String, CodingKey { case entry, version, woken }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        entry = try c.decode(BoardEntry.self, forKey: .entry)
        version = c.int(.version)
        woken = c.rows(.woken, BoardWho.self)
    }
}
struct BoardTrash: Decodable, Sendable {
    let entries: [BoardHead]
    private enum CodingKeys: String, CodingKey { case entries }
    init(from decoder: Decoder) throws { entries = try decoder.container(keyedBy: CodingKeys.self).rowsNeeded(.entries, BoardHead.self) }
}

/// `GET …/versions`: the wordings, and what else happened.
struct BoardHistory: Decodable, Equatable, Sendable {
    struct Version: Decodable, Equatable, Sendable {
        let version: Int
        let at: Double
        let by: BoardWho
        let humanWords: Bool
        let title: String?
        let text: String
        /// Set = the wording of that reply.
        let replyN: Int?

        private enum CodingKeys: String, CodingKey { case version, at, by, words, title, text, replyN }
        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            version = try c.decode(Int.self, forKey: .version)
            at = c.time(.at)
            by = c.who(.by) ?? .nobodyKnown
            humanWords = c.str(.words) == "human"
            title = c.strOpt(.title).map(BoardText.oneLine)
            text = c.str(.text)
            replyN = c.intOpt(.replyN)
        }
    }
    struct Event: Decodable, Equatable, Sendable {
        let at: Double
        let by: BoardWho
        let kind: String
        let detail: Detail

        private enum CodingKeys: String, CodingKey { case at, by, kind, detail }
        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            at = c.time(.at)
            by = c.who(.by) ?? .nobodyKnown
            kind = c.str(.kind)
            detail = (try? c.decodeIfPresent(Detail.self, forKey: .detail)) ?? Detail()
        }
    }
    /// What of `detail` is said: a status or a Who in `from` and `to`, the changed `fields`, the number of a `reply`.
    struct Detail: Decodable, Equatable, Sendable {
        var from: BoardStatus?, to: BoardStatus?, fromWho: BoardWho?, toWho: BoardWho?, fields: [String] = [], reply: Int?
        init() {}
        private enum CodingKeys: String, CodingKey { case from, to, fields, reply }
        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            from = (try? c.decodeIfPresent(BoardStatus.self, forKey: .from)) ?? nil
            to = (try? c.decodeIfPresent(BoardStatus.self, forKey: .to)) ?? nil
            fromWho = c.who(.from)
            toWho = c.who(.to)
            fields = c.rows(.fields, String.self)
            reply = c.intOpt(.reply)
        }
    }

    let versions: [Version]
    let events: [Event]

    private enum CodingKeys: String, CodingKey { case versions, events }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        versions = try c.rowsNeeded(.versions, Version.self)
        events = try c.rowsNeeded(.events, Event.self)
    }

    enum Row: Equatable, Sendable {
        /// `now`: the wording that applies today, there is nothing to bring back.
        case wording(Version, now: Bool)
        case event(Event)
        var at: Double { switch self { case .wording(let v, _): v.at; case .event(let e): e.at } }
    }
    /// One list out of both, the newest first.
    var rows: [Row] {
        var current: Set<Int> = []
        let wordings = versions.sorted { $0.version > $1.version }.map { Row.wording($0, now: current.insert($0.replyN ?? 0).inserted) }
        // Sorted by hand to a stable order: of the same moment the wording stands first, as they came.
        return (wordings + events.map(Row.event)).enumerated().sorted { ($1.element.at, $0.offset) < ($0.element.at, $1.offset) }.map(\.element)
    }
}

/// One row of a list that may be unreadable.
private struct BoardRow<T: Decodable>: Decodable {
    let value: T?
    init(from decoder: Decoder) throws { value = try? T(from: decoder) }
}
private extension KeyedDecodingContainer {
    func who(_ key: Key) -> BoardWho? { (try? decodeIfPresent(BoardWho.self, forKey: key)) ?? nil }
    func rowsNeeded<T: Decodable>(_ key: Key, _ type: T.Type) throws -> [T] { try decode([BoardRow<T>].self, forKey: key).compactMap(\.value) }
    func rows<T: Decodable>(_ key: Key, _ type: T.Type) -> [T] { (try? rowsNeeded(key, type)) ?? [] }
    /// Milliseconds; 0 for none and for one no calendar shows (a formatter would crash on it).
    func time(_ key: Key) -> Double { let t = dbl(key); return t > 0 && t < 1e13 ? t : 0 }
}

/// What the tasks sheet and the dot on its button say of a board: how many tasks are unfinished (not "open", that is one status of them),
/// and what waits for the person. On a board that can only be read nothing waits.
struct BoardSummary: Equatable, Sendable {
    let entries: Int
    let unfinished: Int
    let forYou: Int

    init(_ board: Board) {
        entries = board.entries.count
        unfinished = board.entries.filter { $0.status != nil && $0.status != .done }.count
        forYou = board.writable ? board.entries.filter(\.forYou).count : 0
    }
    /// The first part of the line; "" where what waits for the person says it all.
    func count(_ t: BoardWords.T) -> String {
        if unfinished > 0 { return t("{n} unfinished", ["n": unfinished]) }
        if forYou > 0 { return "" }
        return entries == 1 ? t("1 entry", [:]) : t("{n} entries", ["n": entries])
    }
}

// ── Text ────────────────────────────────────────────────────────────────────

enum BoardText {
    static func isKey(_ s: String) -> Bool {
        s.utf8.first == UInt8(ascii: "b") && (2...16).contains(s.utf8.count) && s.utf8.dropFirst().allSatisfy { (48...57).contains($0) } && s.utf8.dropFirst().first != 48
    }

    /// A name or title others wrote, as ONE line that stands in a row or a sentence of the app: no line breaks and nothing invisible that
    /// could turn the direction of what stands around it.
    static func oneLine(_ s: String) -> String {
        var out = String.UnicodeScalarView()
        for u in s.unicodeScalars {
            switch u.properties.generalCategory {
            case .control, .lineSeparator, .paragraphSeparator: out.append(" ")
            case .format where u.value != 0x200D && u.value != 0x200C: continue
            default: out.append(u)
            }
        }
        return String(out).split(separator: " ").joined(separator: " ")
    }

    /// An excerpt without the marks of its Markdown: a row shows words, no links.
    static func plain(_ markdown: String) -> String {
        guard let read = try? AttributedString(markdown: markdown, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace)) else { return markdown }
        return String(read.characters)
    }

    /// Two spellings of one tag have the same key, as on the server (board/rules.js `tagKey`).
    static func tagKey(_ tag: String) -> String { trimmed(tag.precomposedStringWithCanonicalMapping).lowercased() }
    static func trimmed(_ s: String) -> String { s.trimmingCharacters(in: .whitespacesAndNewlines) }
    /// Counted like on the server: characters as Unicode counts them, not as one sees them.
    static func length(_ s: String) -> Int { trimmed(s).unicodeScalars.count }
}

/// What a reference leads to: a path, an address, `chat:<id>` or `b<n>` (`board:b<n>` is how the server marks a report).
enum BoardTarget: Equatable {
    case entry(String), chat(String), url(URL), file(String)

    init(_ ref: String) {
        let key = ref.hasPrefix("board:") ? String(ref.dropFirst(6)) : ref
        if BoardText.isKey(key) { self = .entry(key); return }
        let id = ref.hasPrefix("chat:") ? ref.dropFirst(5) : ""
        if !id.isEmpty, id.utf8.allSatisfy({ (48...57).contains($0) || (65...90).contains($0) || (97...122).contains($0) || $0 == 45 || $0 == 95 }) {
            self = .chat(String(id)); return
        }
        if let url = URL(string: ref), ["http", "https"].contains(url.scheme?.lowercased()), url.host() != nil { self = .url(url); return }
        self = .file(ref)
    }
}

extension Board {
    var keys: Set<String> { Set(entries.map(\.id)) }

    /// How a reference is shown: a chat by its name, an entry with its title. What is not on this board, and a whole address, stand as written.
    func label(of ref: String, _ t: BoardWords.T) -> String {
        switch BoardTarget(ref) {
        case .chat(let id):
            let title = members.first { $0.id == id }?.title ?? ""
            return title.isEmpty ? t("Open chat", [:]) : title
        case .entry(let id): return entries.first { $0.id == id }.map { "\(id) · \($0.title)" } ?? ref
        case .url, .file: return ref
        }
    }

    /// Where only `chatId` is in the archive, the board goes on in the topmost chat: that one, otherwise `nil`.
    func elsewhere(than chatId: String) -> BoardMember? {
        rootId == chatId ? nil : members.first { $0.id == rootId && !$0.archived }
    }
}

// ── The list ────────────────────────────────────────────────────────────────

struct BoardFilter: Equatable {
    /// `nil` = all.
    var status: BoardStatus?
    /// "" = anybody, `nobody`, or an address.
    var assignee = ""
    var tag = ""
    static let nobody = "-"

    var isOn: Bool { self != BoardFilter() }

    func fits(_ e: BoardHead) -> Bool {
        (status == nil || e.status == status)
            && (assignee.isEmpty || (assignee == Self.nobody ? e.status != nil && e.assignee == nil : e.assignee?.address == assignee))
            && (tag.isEmpty || e.tags.contains { BoardText.tagKey($0) == BoardText.tagKey(tag) })
    }
}

/// The list in its groups, each in the order of the server: what is pinned, what waits for the person, the rest, and what is done. Who asks
/// for the done ones finds them in `rest`: then nothing is folded away.
struct BoardGroups: Equatable {
    var pinned: [BoardHead] = [], forYou: [BoardHead] = [], rest: [BoardHead] = [], done: [BoardHead] = []
    var isEmpty: Bool { pinned.isEmpty && forYou.isEmpty && rest.isEmpty && done.isEmpty }

    init(_ entries: [BoardHead], _ filter: BoardFilter) {
        for e in entries where filter.fits(e) {
            if e.pinned { pinned.append(e) } else if e.forYou { forYou.append(e) } else if e.status == .done, filter.status != .done { done.append(e) } else { rest.append(e) }
        }
    }
}

enum BoardList {
    /// Who has a task here, each once, the person first; also who is in the archive or gone, for their tasks stand here under their name.
    /// `chosen`, the address the list is filtered by, stays among them when their last task is gone.
    static func assignees(_ entries: [BoardHead], chosen: String = "", members: [BoardMember] = []) -> [BoardWho] {
        var seen: Set<String> = [], all = entries.compactMap(\.assignee)
        if chosen == "human" { all.append(BoardWho(kind: .human)) } else if chosen.hasPrefix("chat:") {
            all.append(members.first { $0.address == chosen }.map(BoardWho.init) ?? BoardWho(kind: .chat, chatId: String(chosen.dropFirst(5)), gone: true))
        }
        return all.filter { seen.insert($0.address).inserted }
            .sorted { ($0.kind == .human ? 0 : 1, $0.title, $0.address) < ($1.kind == .human ? 0 : 1, $1.title, $1.address) }
    }

    /// The tasks an entry can wait for: every other one, but none that waits for it on whatever way: the server refuses a circle.
    static func prerequisites(for id: String?, in entries: [BoardHead]) -> [BoardHead] {
        var waits: Set<String> = id.map { [$0] } ?? []
        var before = -1
        while before != waits.count {
            before = waits.count
            for e in entries where e.after.contains(where: waits.contains) { waits.insert(e.id) }
        }
        return entries.filter { $0.status != nil && !waits.contains($0.id) }
    }
}

/// A chat to choose, under a label no other one has: of several called the same the second is "Name (2)", and `which` says what each is for
/// or what it is doing. So no menu has two rows alike.
struct BoardChoice: Identifiable, Equatable {
    let address: String
    let label: String
    /// Empty where the name is enough.
    let which: String
    let archived: Bool
    var id: String { address }
    var row: String { which.isEmpty ? label : "\(label) · \(which)" }

    static func all(_ members: [BoardMember], _ t: BoardWords.T) -> [BoardChoice] {
        let names = members.map { BoardWords.name(BoardWho($0), t) }
        var taken = Set(names), seen: Set<String> = []
        return zip(members, names).map { member, name in
            var label = name, n = 2
            while seen.contains(name), taken.contains(label) { label = "\(name) (\(n))"; n += 1 }
            seen.insert(name)
            taken.insert(label)
            let alone = names.filter { $0 == name }.count == 1
            let role = member.role.count > 40 ? member.role.prefix(39) + "…" : member.role
            let state = member.archived ? "Archived" : ReportWords.doing(member.state).word
            return BoardChoice(address: member.address, label: label, which: alone ? "" : role.isEmpty ? t(state, [:]) : role, archived: member.archived)
        }
    }
    /// The label of somebody, wherever they are named beside others.
    static func label(_ w: BoardWho, _ all: [BoardChoice], _ t: BoardWords.T) -> String { all.first { $0.address == w.address }?.label ?? BoardWords.name(w, t) }
    static func labels(_ list: [BoardWho], _ all: [BoardChoice], _ t: BoardWords.T) -> String { list.map { label($0, all, t) }.joined(separator: ", ") }
}

/// Everybody an answer of the person at an entry wakes, said BEFORE it is sent.
struct BoardAnswerWay: Equatable {
    let to: [BoardWho]
    let unreachable: [BoardWho]
    /// Mentioned, but in the archive or in another tree meanwhile: the server refuses the whole answer for one of them.
    let blocked: [BoardWho]
    /// Who asked after the answer was begun (`readAt`, the version of the entry then): it does not answer them.
    let later: [BoardWho]
    /// Who has the task and would not hear it.
    let assignee: BoardWho?

    init(_ entry: BoardEntry, mentions: [String], members: [BoardMember], readAt: Int) {
        later = entry.asks.filter { $0.version > readAt }.map(\.who)
        // Who gave the person the task hears of it in any case, and so does who follows the entry.
        let gave = entry.head.assignee?.kind == .human ? entry.assignedBy?.address : nil
        let unasked = Set(later.map(\.address)).subtracting([gave].compactMap { $0 })
        var to: [BoardWho] = []
        for who in entry.answerGoesTo.filter({ !unasked.contains($0.address) }) + entry.followers where !to.contains(where: { $0.address == who.address }) { to.append(who) }
        var blocked: [BoardWho] = []
        for m in mentions where m.hasPrefix("chat:") {
            let member = members.first { $0.address == m }
            if member?.archived != false { blocked.append(member.map(BoardWho.init) ?? BoardWho(kind: .chat, chatId: String(m.dropFirst(5)), gone: true)) }
            else if let member, !to.contains(where: { $0.address == m }) { to.append(BoardWho(member)) }
        }
        self.to = to
        self.blocked = blocked
        unreachable = entry.unreachable
        assignee = entry.head.assignee.flatMap { a in a.kind == .chat && !a.archived && !a.gone && !to.contains { $0.address == a.address } ? a : nil }
    }
}

// ── The form ────────────────────────────────────────────────────────────────

/// What a person writes: a field that is missing stays as it is, on a new entry it is empty. `assignee` and `mentions` are addresses.
struct BoardChange: Encodable, Equatable, Sendable {
    var version: Int?
    var title: String?
    var text: String?
    var status: BoardStatus?
    var assignee: String?
    var after: [String]?
    var refs: [String]?
    var tags: [String]?
    var pinned: Bool?
    var mentions: [String]?
    /// This wording counts as the person's own.
    var ownWords: Bool?
    /// An open question is settled without an answer.
    var answered: Bool?

    var isEmpty: Bool { self == BoardChange(version: version) }
    var isWording: Bool { title != nil || text != nil || ownWords != nil }
}

struct BoardForm: Codable, Equatable, Sendable {
    /// The fields two sides can have changed, with the words the person reads them under.
    enum Field: String, CaseIterable, Sendable {
        case title = "Title", text = "Text", status = "Status", assignee = "Assignee", after = "Waits for", refs = "References", tags = "Tags", pinned = "Pinned"
    }

    var title = "", text = ""
    var status: BoardStatus?
    /// "" = nobody.
    var assignee = ""
    var after: [String] = [], refs: [String] = [], tags: [String] = []
    var pinned = false
    var ownWords = false
    var mentions: [String] = []
    /// Typed into the field of a list and not added yet: saving adds it, nothing typed is dropped.
    var newRef = "", newTag = ""

    init() {}
    init(_ e: BoardEntry) {
        title = e.head.title; text = e.text; status = e.head.status; assignee = e.head.assignee?.address ?? ""
        after = e.head.after; refs = e.head.refs; tags = e.head.tags; pinned = e.head.pinned
    }

    /// Whoever is given something has a task: without a status it becomes an open one, as on the server, and the form shows it at once.
    mutating func assign(_ address: String) {
        assignee = address
        if !address.isEmpty, status == nil { status = .open }
    }
    mutating func addRefs() {
        for r in newRef.split(whereSeparator: \.isNewline).map({ BoardText.trimmed(String($0)) }) where !r.isEmpty && !refs.contains(r) { refs.append(r) }
        newRef = ""
    }
    mutating func addTags() {
        for t in newTag.split(whereSeparator: { $0.isNewline || $0 == "," }).map({ BoardText.trimmed(String($0)) })
        where !t.isEmpty && !tags.contains(where: { BoardText.tagKey($0) == BoardText.tagKey(t) }) { tags.append(t) }
        newTag = ""
    }
    var complete: BoardForm { var f = self; f.addRefs(); f.addTags(); return f }

    func differs(from base: BoardForm, in field: Field) -> Bool {
        switch field {
        case .title: return BoardText.trimmed(title) != BoardText.trimmed(base.title)
        case .text: return BoardText.trimmed(text) != BoardText.trimmed(base.text)
        case .status: return status != base.status
        case .assignee: return assignee != base.assignee
        case .after: return after != base.after
        case .refs: return refs != base.refs
        case .tags: return tags != base.tags
        case .pinned: return pinned != base.pinned
        }
    }
    mutating func take(_ field: Field, from other: BoardForm) {
        switch field {
        case .title: title = other.title
        case .text: text = other.text
        case .status: status = other.status
        case .assignee: assignee = other.assignee
        case .after: after = other.after
        case .refs: refs = other.refs
        case .tags: tags = other.tags
        case .pinned: pinned = other.pinned
        }
    }

    /// The person stands for it: they changed it, or say of title and text as they stand here that these are their words.
    func holds(_ field: Field, against base: BoardForm) -> Bool { differs(from: base, in: field) || (ownWords && (field == .title || field == .text)) }

    /// What is sent: only what differs from `base`. So a change of the status by a chat meanwhile and a new text do not take each other back.
    /// With `ownWords` title and text go along as the form shows them: what counts as the person's word is what they had before them, never
    /// what a chat has written there since.
    func change(from base: BoardForm) -> BoardChange {
        let f = complete
        var out = BoardChange()
        let differs = { (field: Field) in f.holds(field, against: base) }
        if differs(.title) { out.title = BoardText.trimmed(f.title) }
        if differs(.text) { out.text = BoardText.trimmed(f.text) }
        if differs(.status) { out.status = f.status }
        if differs(.assignee) { out.assignee = f.assignee }
        if differs(.after) { out.after = f.after }
        if differs(.refs) { out.refs = f.refs }
        if differs(.tags) { out.tags = f.tags }
        if differs(.pinned) { out.pinned = f.pinned }
        if f.ownWords { out.ownWords = true }
        if !f.mentions.isEmpty { out.mentions = f.mentions }
        return out
    }

    /// What the server would refuse: too long or too many. An empty title is no mistake yet, it only keeps the button off.
    func tooMuch(_ limits: BoardLimits) -> [Field] {
        let f = complete
        var out: [Field] = []
        if BoardText.length(f.title) > limits.title { out.append(.title) }
        if BoardText.length(f.text) > limits.text { out.append(.text) }
        if f.after.count > limits.after { out.append(.after) }
        if f.refs.count > limits.refs || f.refs.contains(where: { BoardText.length($0) > limits.ref }) { out.append(.refs) }
        if f.tags.count > limits.tags || f.tags.contains(where: { BoardText.length($0) > limits.tag }) { out.append(.tags) }
        return out
    }
}

/// A form with the state it was begun on. Kept until it is sent or discarded (`BoardDrafts`).
struct BoardDraft: Codable, Equatable, Sendable {
    var form: BoardForm
    var base: BoardForm
    /// 0 = a new entry.
    var version: Int

    init() { form = BoardForm(); base = BoardForm(); version = 0 }
    init(_ e: BoardEntry) { form = BoardForm(e); base = form; version = e.head.version }

    /// Typed on an earlier state, which the person has to look at before this can be saved: somebody changed the entry since, or asked
    /// something that saving it as done would end unread.
    func needsDecision(on now: BoardEntry) -> Bool {
        !changedMeanwhile(now).theirs.isEmpty || (form.status == .done && base.status != .done && !now.questions(after: version).isEmpty)
    }

    var change: BoardChange { form.change(from: base) }
    /// Anything in it that would be lost.
    var isTouched: Bool { form != base }

    /// What somebody else changed since, and which of it the person changed, too. Empty = the entry reads as it did.
    func changedMeanwhile(_ now: BoardEntry) -> (theirs: [BoardForm.Field], both: [BoardForm.Field]) {
        let fresh = BoardForm(now), theirs = BoardForm.Field.allCases.filter { fresh.differs(from: base, in: $0) }
        return (theirs, theirs.filter { form.complete.holds($0, against: base) && form.complete.differs(from: fresh, in: $0) })
    }
    /// The person's own changes on top of the entry as it stands now: a field only the others touched takes their value.
    func rebased(on now: BoardEntry) -> BoardDraft {
        var out = self
        out.base = BoardForm(now)
        out.version = now.head.version
        for field in BoardForm.Field.allCases where !form.holds(field, against: base) { out.form.take(field, from: out.base) }
        return out
    }
    /// Whether the entry already says all of it: a change whose answer got lost has arrived.
    func arrived(in now: BoardEntry) -> Bool {
        let mine = change
        guard now.head.version > version, mine != BoardChange(mentions: mine.mentions) else { return false }
        let fresh = BoardForm(now)
        return BoardForm.Field.allCases.allSatisfy { !form.complete.holds($0, against: base) || !form.complete.differs(from: fresh, in: $0) }
            && (!form.ownWords || now.head.humanWords)
    }
}

/// A reply, or the change of one.
struct BoardReplyDraft: Codable, Equatable, Sendable {
    var text = ""
    var mentions: [String] = []
    /// Of the reply being changed: what it said when that was begun. Empty for a new one.
    var base = ""
    /// What the person had read when they began to write: the version of the reply being changed, for a new one that of the entry. Kept with
    /// the draft: nothing goes over a wording they have not seen, and no question asked since counts as answered.
    var version = 0

    init() {}
    init(_ r: BoardReply) { text = r.text; base = r.text; version = r.version }
    var isTouched: Bool { text != base || !mentions.isEmpty }
    private var isBlank: Bool { BoardText.trimmed(text).isEmpty }

    /// Typing at a new answer; it begins with the first character, on what the person has before them then.
    mutating func type(_ new: String, at entry: BoardEntry) {
        if isBlank { version = entry.head.version }
        text = new
    }
    /// Which state of the entry this answers.
    func readAt(_ entry: BoardEntry) -> Int { isBlank || version == 0 ? entry.head.version : min(version, entry.head.version) }
    /// Somebody changed or deleted the reply since its change was begun, and it says something else than what is typed here.
    func isOvertaken(by now: BoardReply) -> Bool { now.version > version && (now.deleted || now.text != BoardText.trimmed(text)) }
}

// ── Words ───────────────────────────────────────────────────────────────────

enum BoardWords {
    /// Translates a key and puts the names in; the views hand over `L`.
    typealias T = (_ key: String, _ params: [String: CustomStringConvertible]) -> String

    static func status(_ s: BoardStatus) -> StateWord {
        switch s {
        case .open: return StateWord(word: "Open##state", tone: .quiet)
        case .inProgress: return StateWord(word: "In progress", tone: .accent)
        case .blocked: return StateWord(word: "Blocked", tone: .warning)
        case .done: return StateWord(word: "Done", tone: .quiet)
        }
    }

    static func name(_ w: BoardWho, _ t: T) -> String {
        switch w.kind {
        case .human: return t("You", [:])
        case .system: return "cbase"
        case .chat: return w.title.isEmpty ? (w.gone ? t("A chat that left the tree", [:]) : t("Untitled", [:])) : w.title
        }
    }
    /// A sentence about somebody. The person has their own: "by You" is no sentence, and in German the word changes with it.
    static func by(_ w: BoardWho, _ you: String, _ other: String, _ t: T, _ params: [String: CustomStringConvertible] = [:]) -> String {
        w.kind == .human ? t(you, params) : t(other, params.merging(["name": name(w, t)]) { a, _ in a })
    }
    static func names(_ all: [BoardWho], _ t: T) -> String { all.map { name($0, t) }.joined(separator: ", ") }

    static let fields = ["after": "what it waits for", "refs": "references", "tags": "tags"]

    /// What happened, in words.
    static func event(_ e: BoardHistory.Event, _ t: T) -> String {
        let d = e.detail
        func word(_ s: BoardStatus?) -> String { t(s.map { status($0).word } ?? "No task", [:]) }
        switch e.kind {
        case "status": return "\(word(d.from)) → \(word(d.to))"
        case "assign": return d.toWho.map { by($0, "assigned to you", "assigned to {name}", t) } ?? t("nobody has the task any more", [:])
        case "freed": return d.fromWho.flatMap { $0.title.isEmpty ? nil : $0 }.map { t("free again, {name} left the tree", ["name": name($0, t)]) } ?? t("free again, its chat left the tree", [:])
        case "links": return t("changed: {what}", ["what": d.fields.map { t(fields[$0] ?? $0, [:]) }.joined(separator: ", ")])
        case "delete": return d.reply == nil ? t("moved to the trash", [:]) : t("deleted a reply", [:])
        case "restore": return d.reply == nil ? t("brought back from the trash", [:]) : t("brought back a reply", [:])
        case "pin": return t("pinned##board", [:])
        case "unpin": return t("no longer pinned", [:])
        default: return t("changed", [:])
        }
    }
}

// ── Where the board is offered, and when it is read again ───────────────────

enum BoardOffer {
    /// "Board" stands in the menu from the start, without an entry, too: the person can set rules before the first child chat starts. Not for
    /// the child chat of a graph workflow, which has none, and not on a server that answered 404 (`noRoute`).
    static func shown(graphChild: Bool, noRoute: Bool) -> Bool { !graphChild && !noRoute }
}

/// Counts what the global stream says about boards, per chat; an open board reads again when its number goes up.
struct BoardTicks: Equatable, Sendable {
    private var chats: [String: Int] = [:]
    /// Every (re)connection of the stream: a change may have fallen into the gap.
    private var connections = 0

    mutating func connected() { connections += 1 }
    /// `{ type: "board", rootId, version, chatIds }`
    mutating func heard(_ chatIds: [String]) { for id in chatIds { chats[id, default: 0] += 1 } }
    func count(_ chatId: String) -> Int { connections + (chats[chatId] ?? 0) }
    /// Something was written on the board of this chat's tree while the app was looking: there is one, whatever its row says.
    func hasHeard(_ chatId: String) -> Bool { (chats[chatId] ?? 0) > 0 }
}
