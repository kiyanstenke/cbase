import Combine
import Foundation

// The board of the open chat's tree (`/api/chats/:id/board…`, Models/BoardModels.swift): reading it, every change of the person, and what they
// typed and did not send. No UIKit and no view: `web/test/board-ios.test.mjs` runs this file against the UI tests' fixture server.
//
// These routes stand for the PERSON. A change carries the version it was made on; if the entry was changed since, the server refuses it with
// the entry as it stands now, and the person decides (`BoardSaved.conflict`).

enum BoardProblem: LocalizedError, Equatable {
    /// The answer to a change got lost and the state does not say that it arrived.
    case unclear
    /// The answer is about another entry than the one asked for.
    case otherEntry
    /// The chat has moved to another tree since this was begun: the same key names another entry there.
    case otherBoard

    var errorDescription: String? {
        switch self {
        case .unclear: L("No answer came, so it is not clear whether this was saved. Look at the board before you send it again.")
        case .otherEntry: L("The server's answer about this entry makes no sense.")
        case .otherBoard: L("This chat has moved to another tree, which has its own board. What you typed is kept with the old one.")
        }
    }
}

enum BoardSaved {
    case saved(BoardWritten)
    /// Nothing differs from what the entry says.
    case unchanged
    /// The entry as it stands now, and the server's sentence: it knows who was faster, the entry only who touched it last.
    case conflict(BoardEntry, said: String)
}

/// What is typed and not sent, per tree and place: it survives closing the sheet, changing the chat and the app. Sent or discarded it is gone.
@MainActor
struct BoardDrafts {
    enum Place: Equatable {
        case new, change(String), reply(String), changeReply(String, Int)
        fileprivate var key: String {
            switch self {
            case .new: "new"
            case .change(let id): id
            case .reply(let id): "\(id)/reply"
            case .changeReply(let id, let n): "\(id)/\(n)"
            }
        }
    }
    private static let prefix = "cbase.mobile.board-draft:"
    let shelf: UserDefaults

    private func key(_ rootId: String, _ place: Place) -> String { "\(Self.prefix)\(rootId)|\(place.key)" }
    func read<D: Decodable>(_ rootId: String, _ place: Place) -> D? { shelf.data(forKey: key(rootId, place)).flatMap { try? JSONDecoder().decode(D.self, from: $0) } }
    /// `nil` removes it.
    func keep(_ draft: (some Encodable)?, _ rootId: String, _ place: Place) {
        if let data = draft.flatMap({ try? JSONEncoder().encode($0) }) { shelf.set(data, forKey: key(rootId, place)) } else { shelf.removeObject(forKey: key(rootId, place)) }
    }
    /// These chats are deleted: what was typed for their boards goes with them.
    static func forget(_ rootIds: [String], shelf: UserDefaults = .standard) {
        for key in shelf.dictionaryRepresentation().keys where rootIds.contains(where: { key.hasPrefix("\(prefix)\($0)|") }) { shelf.removeObject(forKey: key) }
    }
}

@MainActor
final class BoardStore: ObservableObject {
    /// Why there is no board to show, and trying again changes nothing.
    enum Absent: Equatable {
        /// The server is older and does not know the route.
        case olderServer
        case chatGone
        /// The server says why.
        case refused(String)
    }
    /// One entry as it was read. `first`: not read is not "gone".
    struct Page: Equatable {
        var entry: BoardEntry?
        var first = FirstLoad()
        /// Why the last reading failed, with an earlier state still standing.
        var stale = ""
        /// On no board of this chat any more, not even in the trash.
        var gone = false
    }

    /// How long several changes of others are gathered to one reading.
    static var pause: () async -> Void = { try? await Task.sleep(for: .milliseconds(300)) }

    let chatId: String
    let drafts: BoardDrafts
    @Published private(set) var board: Board?
    @Published private(set) var first = FirstLoad()
    @Published private(set) var stale = ""
    @Published private(set) var absent: Absent?
    @Published private(set) var pages: [String: Page] = [:]
    /// What the last change came to, for the page of that entry: who was woken, when a changed rule arrives.
    @Published private(set) var note: (id: String, text: String)?

    private let client: APIClient
    /// The entries on the screen: they are read with the board.
    private var shown: [String: Int] = [:]
    private var reading: Task<Void, Never>?
    private var again = false
    /// Changes of one's own that were answered. What was asked for before one shows an older state.
    private var changes = 0
    /// Readings of single entries, counted: of two on their way at once the one asked for last holds.
    private var lookups = 0
    private var shownLookup: [String: Int] = [:]

    init(chatId: String, client: APIClient, shelf: UserDefaults = .standard) {
        self.chatId = chatId
        self.client = client
        drafts = BoardDrafts(shelf: shelf)
    }

    private var path: String { "/api/chats/\(chatId)/board" }
    var writable: Bool { board?.writable == true }
    /// The entry lies in the trash: it can be read, but the list, read no earlier, does not have it.
    func isInTrash(_ id: String) -> Bool {
        guard let board, let entry = pages[id]?.entry else { return false }
        return !board.has(id) && board.version >= entry.head.version
    }

    // MARK: Reading

    /// Several causes at once are one reading; one that comes meanwhile is made up for. `gathered`: somebody else changed something.
    func read(gathered: Bool = false) async {
        again = true
        if let reading { return await reading.value }
        let task = Task {
            if gathered { await Self.pause() }
            while again {
                again = false
                await readBoard()
                for id in shown.keys.sorted() { await readEntry(id) }
            }
            reading = nil
        }
        reading = task
        await task.value
    }

    /// The page of an entry stands on the screen (`leave`: no longer).
    func enter(_ id: String) async {
        shown[id, default: 0] += 1
        await readEntry(id)
    }
    func leave(_ id: String) {
        shown[id, default: 1] -= 1
        if shown[id] == 0 { shown[id] = nil }
        if note?.id == id { note = nil }
    }

    private func readBoard() async {
        first.begin()
        let before = changes
        do {
            let fresh: Board = try await client.get(path)
            guard before == changes else { again = true; return }
            // In another tree the same keys name other entries.
            if let old = board, old.rootId != fresh.rootId { pages = [:]; note = nil }
            board = fresh
            absent = nil
        } catch let e as APIError where e.status == 404 || e.code == "NO_BOARD" {
            do { absent = try await whyNot(e) } catch { stale = first.failed(error) ?? stale; return }
            board = nil
        } catch {
            stale = first.failed(error) ?? stale
            return
        }
        first.read()
        stale = ""
    }

    /// An older server knows the chat, but not its board.
    private func whyNot(_ e: APIError) async throws -> Absent {
        struct Known: Decodable {}
        if e.code != nil { return .refused(e.message) }
        do { let _: Known = try await client.get("/api/chats/\(chatId)") } catch let e as APIError where e.status == 404 { return .chatGone }
        return .olderServer
    }

    func readEntry(_ id: String) async {
        var page = pages[id] ?? Page()
        page.first.begin()
        pages[id] = page
        while true {
            lookups += 1
            let before = changes, mine = lookups
            let result: Result<BoardEntry, Error>
            do { result = .success(try await fetch(id)) } catch { result = .failure(error) }
            guard before == changes else { continue }
            guard mine > shownLookup[id] ?? 0 else { return }
            shownLookup[id] = mine
            page = pages[id] ?? Page()
            switch result {
            case .success(let entry): page.entry = entry; page.gone = false; page.stale = ""; page.first.read()
            case .failure(let e as APIError) where e.code == "UNKNOWN_ENTRY": page.entry = nil; page.gone = true; page.stale = ""; page.first.read()
            case .failure(let e): page.stale = page.first.failed(e) ?? page.stale
            }
            pages[id] = page
            return
        }
    }

    private func fetch(_ id: String) async throws -> BoardEntry {
        let answer: BoardEntryAnswer = try await client.get("\(path)/\(id)")
        guard answer.entry.id == id else { throw BoardProblem.otherEntry }
        return answer.entry
    }

    func trash() async throws -> [BoardHead] {
        let answer: BoardTrash = try await client.get("\(path)/trash")
        return answer.entries
    }
    func history(of id: String) async throws -> BoardHistory { try await client.get("\(path)/\(id)/versions") }

    // MARK: Changing

    /// What is typed belongs to the tree it was begun in.
    private func check(_ rootId: String?) throws {
        if let rootId, let board, board.rootId != rootId { throw BoardProblem.otherBoard }
    }

    /// A new entry, or the change of `id`. The draft stays until the server has confirmed it.
    func save(_ draft: BoardDraft, to id: String?, in rootId: String? = nil) async throws -> BoardSaved {
        try check(rootId)
        var change = draft.change
        if id != nil, change.isEmpty { return .unchanged }
        let written: BoardWritten
        do {
            if let id {
                change.version = draft.version
                written = try await write(id, { try await self.client.patch("\(self.path)/\(id)", body: change) }, arrived: {
                    let now = try await self.fetch(id)
                    return draft.arrived(in: now) ? now : nil
                })
            } else {
                let known = Set(board?.entries.map(\.id) ?? []), title = BoardText.oneLine(change.title ?? "")
                written = try await write(nil, { try await self.client.post(self.path, body: change) }, arrived: {
                    let now: Board = try await self.client.get(self.path)
                    guard let mine = now.entries.first(where: { !known.contains($0.id) && $0.author.kind == .human && $0.title == title }) else { return nil }
                    return try await self.fetch(mine.id)
                })
            }
        } catch let e as APIError where e.code == "STALE" {
            guard let id, let now = pages[id]?.entry, now.head.version > draft.version else { throw e }
            return .conflict(now, said: e.message)
        }
        // Said only where it is true: the text of a pinned entry, and nobody was reached at once.
        say(written, rule: id != nil && change.isWording && written.entry.head.pinned)
        return .saved(written)
    }

    /// One field of an entry, changed on its page: on the state that was shown there.
    func change(_ entry: BoardEntry, _ change: BoardChange) async throws {
        var change = change
        change.version = entry.head.version
        let sent = change
        say(try await write(entry.id, { try await self.client.patch("\(self.path)/\(entry.id)", body: sent) }))
    }

    private struct Words: Encodable { let text: String, version: Int, mentions: [String]? }

    /// An answer. It carries what the person had read when they began it: who asked after that is not answered. → whether such a question is
    /// left open, also one this app had not heard of.
    func answer(_ draft: BoardReplyDraft, at entry: BoardEntry) async throws -> Bool {
        let id = entry.id, body = Words(text: BoardText.trimmed(draft.text), version: draft.readAt(entry), mentions: draft.mentions)
        let last = entry.replies.map(\.n).max() ?? 0
        let written = try await write(id, { try await self.client.post("\(self.path)/\(id)/replies", body: body) }, arrived: {
            let now = try await self.fetch(id)
            return now.replies.contains { $0.n > last && $0.author.kind == .human && $0.text == body.text } ? now : nil
        })
        say(written)
        return !written.entry.asks.isEmpty
    }

    /// `false`: somebody changed that reply meanwhile; the page shows it as it stands now.
    func change(reply n: Int, to draft: BoardReplyDraft, of entry: BoardEntry, in rootId: String? = nil) async throws -> Bool {
        try check(rootId)
        let id = entry.id, body = Words(text: BoardText.trimmed(draft.text), version: draft.version, mentions: nil)
        do {
            _ = try await write(id, { try await self.client.patch("\(self.path)/\(id)/replies/\(n)", body: body) }, arrived: {
                let now = try await self.fetch(id)
                return now.replies.contains { $0.n == n && $0.version > draft.version && $0.text == body.text } ? now : nil
            })
        } catch let e as APIError where e.code == "STALE" { return false }
        return true
    }

    func delete(_ reply: BoardReply, of entry: BoardEntry) async throws {
        _ = try await write(entry.id, { try await self.client.delete("\(self.path)/\(entry.id)/replies/\(reply.n)", query: [URLQueryItem(name: "version", value: String(reply.version))]) })
    }
    /// A deleted reply comes back; with `wording` it says again what it said then.
    func restore(reply n: Int, of id: String, wording: Int? = nil) async throws {
        struct Body: Encodable { let toVersion: Int? }
        _ = try await write(id, { try await self.client.post("\(self.path)/\(id)/replies/\(n)/restore", body: Body(toVersion: wording)) })
    }
    /// Title and text of then as a new version.
    func restore(wording: Int, of entry: BoardEntry) async throws {
        struct Body: Encodable { let version: Int }
        say(try await write(entry.id, { try await self.client.post("\(self.path)/\(entry.id)/versions/\(wording)/restore", body: Body(version: entry.head.version)) }))
    }

    /// Into the trash.
    func delete(_ entry: BoardEntry) async throws {
        try await answered(entry.id) { try await self.client.send("\(self.path)/\(entry.id)", method: .delete, query: [URLQueryItem(name: "version", value: String(entry.head.version))]) }
        board?.drop(entry.id)
        readSoon()
    }
    func restore(_ id: String) async throws {
        _ = try await write(id, { try await self.client.post("\(self.path)/\(id)/restore", body: EmptyBody()) })
    }
    /// For good: only out of the trash, and only the person can.
    func erase(_ id: String) async throws {
        try await answered(id) { try await self.client.send("\(self.path)/\(id)", method: .delete, query: [URLQueryItem(name: "final", value: "1")]) }
        readSoon()
    }
    func emptyTrash() async throws {
        try await answered(nil) { try await self.client.send("\(self.path)/trash", method: .delete) }
        readSoon()
    }

    /// Reads after a change without holding up who made it.
    private func readSoon() { Task { await read() } }

    /// Sends a change that answers with the entry. `arrived`: looks, after an answer that got lost, whether the state already says it.
    private func write(_ id: String?, _ send: () async throws -> BoardWritten, arrived: (() async throws -> BoardEntry?)? = nil) async throws -> BoardWritten {
        note = nil
        let rootId = board?.rootId
        var written: BoardWritten?
        do {
            try await answered(id) { written = try await send() }
        } catch BoardProblem.unclear {
            // What was looked up is no answer to the change: nobody knows who was woken.
            guard let entry = try? await arrived?() else { throw BoardProblem.unclear }
            written = BoardWritten(entry: entry, woken: [])
        }
        guard let written, id == nil || written.entry.id == id else { throw BoardProblem.otherEntry }
        changes += 1
        // The answer to a change can come late: over a board that was read after it, or over that of another tree. Then only the reading counts.
        if let board, (rootId != nil && board.rootId != rootId) || (written.version > 0 && board.version > written.version) {
            readSoon()
            return written
        }
        board?.take(written.entry, at: written.version)
        var page = pages[written.entry.id] ?? Page()
        page.entry = written.entry
        page.gone = false
        page.first.read()
        pages[written.entry.id] = page
        readSoon()
        return written
    }

    /// Sends a change. Refused: the state it was refused for is shown, and the reason goes to who sent it. Without a clear answer it is
    /// `unclear`: a gateway's error page says nothing about what the server behind it did.
    private func answered(_ id: String?, _ send: () async throws -> Void) async throws {
        do {
            try await send()
            changes += 1
        } catch let e as APIError where (400..<500).contains(e.status) || e.code != nil {
            if e.code == "STALE", let id, let now = Self.entry(in: e), now.id == id, now.head.version >= pages[id]?.entry?.head.version ?? 0 {
                changes += 1
                board?.take(now)
                pages[id, default: Page()].entry = now
            }
            readSoon()
            throw e
        } catch let e as URLError where [.notConnectedToInternet, .cannotFindHost, .cannotConnectToHost, .dnsLookupFailed].contains(e.code) {
            throw e // it never left
        } catch is CancellationError {
            throw CancellationError()
        } catch {
            readSoon()
            throw BoardProblem.unclear
        }
    }
    private static func entry(in e: APIError) -> BoardEntry? {
        guard let json = e.body?["entry"], let data = try? JSONEncoder().encode(json) else { return nil }
        return try? JSONDecoder().decode(BoardEntry.self, from: data)
    }

    private func say(_ written: BoardWritten, rule: Bool = false) {
        var said: [String] = []
        if !written.woken.isEmpty { said.append(L("Woken: {names}", ["names": BoardWords.names(written.woken) { L($0, $1) }])) }
        if rule { said.append(L("Running chats get this with their next turn. Mention them to reach them sooner.")) }
        note = said.isEmpty ? nil : (written.entry.id, said.joined(separator: "\n"))
    }
}
