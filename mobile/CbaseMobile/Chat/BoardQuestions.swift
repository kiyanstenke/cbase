import SwiftUI

// What a question says about the board before a chat is deleted, archived or moved out of its tree, counterpart of
// `web/src/components/chat/BoardFate.tsx`. Read at the moment of the tap, and only for a chat whose tree has a board (`Chat.board`): every
// other one costs no request and no sentence. The sentences: `Models/BoardFate.swift`.

/// A chat whose tree has a board, as the questions need it.
struct BoardChat: Identifiable, Equatable {
    let id: String
    let title: String
    let workspaceId: String
    var projectId: String?
    var instance: String?
    var parentChatId: String?

    init?(_ chat: Chat) {
        guard chat.board else { return nil }
        id = chat.id; title = chat.title; workspaceId = chat.workspaceId; projectId = chat.projectId; instance = chat.instance; parentChatId = chat.parentChatId
    }
    init?(_ entry: ArchiveEntry, workspaceId: String) {
        guard entry.board else { return nil }
        id = entry.id; title = entry.title; self.workspaceId = workspaceId; projectId = entry.projectId; instance = entry.instance; parentChatId = entry.parentChatId
    }
    /// The open chat, whose board was read: its row may not say so yet.
    init(withBoard chat: Chat) {
        id = chat.id; title = chat.title; workspaceId = chat.workspaceId; projectId = chat.projectId; instance = chat.instance; parentChatId = chat.parentChatId
    }
    init(_ board: FolderBoard, workspaceId: String) {
        id = board.chatId; title = board.title; self.workspaceId = workspaceId; projectId = board.projectId; instance = board.instance
    }

    /// `nil`: nothing of a board is touched. A question waits for this, so no longer than a few seconds: then it is said without a number.
    func fate(_ client: APIClient) async -> BoardFate? {
        async let tree: ChatTreeAnswer? = try? client.get("/api/chats/\(id)/tree", timeout: 8)
        let reading: BoardReading
        do { reading = .board(try await client.get("/api/chats/\(id)/board", timeout: 8)) } catch let e as APIError where e.status == 404 || e.code == "NO_BOARD" { reading = .none } catch { reading = .unread }
        return BoardFate(chatId: id, parentChatId: parentChatId, board: reading, tree: await tree?.members)
    }

    /// `machine`: the name of the connected one the chat works on.
    func place(_ workspaces: [Workspace], machine: String? = nil) -> BoardPlace {
        let workspace = workspaces.first { $0.id == workspaceId }, project = projectId.flatMap { id in workspace?.projects.first { $0.id == id } }
        return BoardPlace(workspaceId: workspaceId, projectId: projectId, binding: ChatInstanceRules.binding(instance), name: machine ?? project?.name ?? workspace?.name ?? "", chatId: id)
    }
}

// ── Deleting ────────────────────────────────────────────────────────────────

/// The question before a board is deleted, with its chat or a folder: as a sheet, because the board can be kept as a file here first.
struct BoardGoesSheet: View {
    struct Way: Identifiable {
        let id: String
        let label: String
        let act: () -> Void
    }
    let title: String
    let text: String
    let boards: [BoardChat]
    let ways: [Way]

    @Environment(\.dismiss) private var dismiss
    @State private var writing: Set<String> = []
    /// The file each board got or gets.
    @State private var names: [String: String] = [:]

    var body: some View {
        NavigationStack {
            CbForm {
                Section {
                    Text(text)
                        .font(.subheadline)
                        .accessibilityIdentifier("board-goes-text")
                }
                Section {
                    ForEach(boards) { chat in
                        BoardSaveRow(chat: chat, label: boards.count == 1 ? L("Save the board as a file first") : L("Save the board"),
                                     title: boards.count == 1 ? nil : chat.title.isEmpty ? L("Untitled") : chat.title,
                                     name: { file in
                                         let free = BoardFile.free(file, taken: names.filter { $0.key != chat.id }.values)
                                         names[chat.id] = free
                                         return free
                                     },
                                     hold: { if $0 { writing.insert(chat.id) } else { writing.remove(chat.id) } })
                    }
                }
                Section {
                    ForEach(ways) { way in
                        Button(way.label, role: .destructive) { way.act(); dismiss() }
                            .accessibilityIdentifier(way.id)
                    }
                }
                .disabled(!writing.isEmpty)
            }
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { SheetClose(identifier: "board-goes-cancel", label: L("Cancel"), locked: !writing.isEmpty) { dismiss() } }
        }
        .interactiveDismissDisabled(!writing.isEmpty)
    }
}

// ── Moving out of the tree ──────────────────────────────────────────────────

/// A chat below another one that goes to another folder or project leaves its tree, and the server asks nobody.
struct BoardMoveAsk: Identifiable {
    let id: String
    let title: String
    let sentence: String
    let go: () async -> Void

    /// Goes at once where no board is touched, else puts the question up. `stays`: it is there already.
    @MainActor
    static func move(_ chat: Chat, stays: Bool, _ client: APIClient, ask: Binding<BoardMoveAsk?>, go: @escaping () async -> Void) async {
        guard !stays, chat.parentChatId?.isEmpty == false, let fate = await BoardChat(chat)?.fate(client) else { return await go() }
        ask.wrappedValue = BoardMoveAsk(id: chat.id, title: chat.title.isEmpty ? L("Untitled") : chat.title, sentence: fate.onMove(boardL), go: go)
    }
}

extension View {
    func boardMoveQuestion(_ ask: Binding<BoardMoveAsk?>) -> some View {
        alert(L("Move “{title}”?", ["title": ask.wrappedValue?.title ?? ""]),
              isPresented: Binding(get: { ask.wrappedValue != nil }, set: { if !$0 { ask.wrappedValue = nil } }), presenting: ask.wrappedValue) { current in
            Button(L("Move##chat")) { Task { await current.go() } }
            Button(L("Cancel"), role: .cancel) {}
        } message: { Text($0.sentence) }
    }
}
