import Foundation

// What happens to the board of a tree when one of its chats is deleted, archived or moved out: the sentences the questions before it say.
// The same rules and sentences as `web/src/lib/board-fate.ts`, run against it in `web/test/board-ios-around.test.mjs` (Foundation only, no
// `L(…)`; who reads and asks is `Chat/BoardQuestions.swift`):
//   - the board belongs to the TOPMOST chat. With it it is deleted, also when the child chats are kept, and with it it is archived: then it
//     can only be read;
//   - an unfinished task of a chat that leaves the tree (deleted, moved to another folder or project) becomes free; what it wrote stays;
//   - an unfinished task of a chat in the archive stays its own, and any other chat may take it over.
// What was not read is said without a number, never as "none".

/// `GET …/board` as the questions need it.
enum BoardReading {
    case board(Board)
    /// The server says that this chat has none.
    case none
    case unread
}

struct BoardFate: Equatable, Sendable {
    /// The board belongs to this chat.
    let root: Bool
    /// `nil` = not read, here and below.
    let entries: Int?
    /// Unfinished tasks of this chat, and those of the chats below it.
    let own: Int?
    let below: Int?
    /// There are chats below it.
    let children: Bool?

    /// `nil`: nothing of a board is touched.
    init?(chatId: String, parentChatId: String?, board reading: BoardReading, tree: [ChatTreeMember]?) {
        var board: Board?
        switch reading {
        case .none: return nil
        case .board(let b): if b.entries.isEmpty { return nil } else { board = b }
        case .unread: break
        }
        let under = tree.flatMap { t in t.contains { $0.id == chatId } ? Set(ChatTree.descendants(t, of: chatId)) : nil }
        func tasks(_ mine: (String) -> Bool) -> Int? {
            board.map { $0.entries.filter { e in e.status != nil && e.status != .done && e.assignee?.kind == .chat && mine(e.assignee?.chatId ?? "") }.count }
        }
        root = board.map { $0.rootId == chatId } ?? (parentChatId ?? "").isEmpty
        entries = board?.entries.count
        own = tasks { $0 == chatId }
        below = under.flatMap { ids in tasks { ids.contains($0) } }
        children = under.map { !$0.isEmpty }
    }

    private static func join(_ parts: String...) -> String { parts.filter { !$0.isEmpty }.joined(separator: " ") }
    private var all: Int? { own.flatMap { a in below.map { a + $0 } } }
    /// "" for 0; `other` for a number that is not known.
    private static func counted(_ n: Int?, _ unread: String, _ one: String, _ many: String, _ t: BoardWords.T) -> String {
        guard let n else { return t(unread, [:]) }
        return n == 0 ? "" : n == 1 ? t(one, [:]) : t(many, ["n": n])
    }
    private static func freed(_ n: Int?, _ t: BoardWords.T) -> String {
        counted(n, "Its unfinished tasks on the board become free.", "1 unfinished task on the board becomes free.", "{n} unfinished tasks on the board become free.", t)
    }

    func onDelete(_ t: BoardWords.T) -> String {
        if root {
            return Self.join(
                Self.counted(entries, "Its board is deleted with it.", "Its board with 1 entry is deleted with it.", "Its board with {n} entries is deleted with it.", t),
                children == false ? "" : t("That also happens if you keep the child chats.", [:]))
        }
        return Self.join(
            t("The board stays, with what this chat wrote on it.", [:]), Self.freed(own, t),
            children == false ? "" : Self.counted(below, "If its child chats are deleted too, so do theirs.", "If its child chats are deleted too, 1 task of theirs becomes free as well.",
                                                  "If its child chats are deleted too, {n} tasks of theirs become free as well.", t))
    }
    /// "" = nothing to say.
    func onArchive(_ t: BoardWords.T) -> String {
        if root { return t("Its board can then only be read.", [:]) }
        return Self.counted(all, "Its unfinished tasks on the board stay with it; other chats can take them over.",
                            "1 unfinished task on the board stays with it; another chat can take it over.", "{n} unfinished tasks on the board stay with it; other chats can take them over.", t)
    }
    /// Only for a chat below another one: the topmost takes its board along.
    func onMove(_ t: BoardWords.T) -> String {
        Self.join(t("It then leaves the tree it was started in, and with it the board.", [:]), children == true ? t("Its child chats go with it.", [:]) : "", Self.freed(all, t))
    }

    /// Deleting an archived folder.
    static func onDelete(folder boards: [FolderBoard], _ t: BoardWords.T) -> String {
        counted(boards.count, "", "1 board is deleted with the folder.", "{n} boards are deleted with the folder.", t)
    }
    /// `nil` = the server's count failed.
    static func onArchive(folder boards: [FolderBoard]?, _ t: BoardWords.T) -> String {
        counted(boards?.count, "Boards in it, if any, can then only be read.", "1 board in it can then only be read.", "{n} boards in it can then only be read.", t)
    }
}

/// A topmost chat in a folder with a board (`boards` of `GET /api/chat-folders/:id/archive`): what is needed to save its board as a file.
struct FolderBoard: Decodable, Hashable, Identifiable, Sendable {
    let chatId: String
    let title: String
    let projectId: String?
    let instance: String?
    var id: String { chatId }

    init(chatId: String, title: String, projectId: String?, instance: String?) {
        self.chatId = chatId; self.title = title; self.projectId = projectId; self.instance = instance
    }

    private enum CodingKeys: String, CodingKey { case chatId, title, projectId, instance }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        chatId = try c.decode(String.self, forKey: .chatId)
        title = BoardText.oneLine(c.str(.title))
        projectId = c.strOpt(.projectId).flatMap { $0.isEmpty ? nil : $0 }
        instance = c.strOpt(.instance)
    }
}
