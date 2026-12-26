import SwiftUI

// The board outside its sheet, counterpart of `web/src/components/chat/BoardSummary.tsx`: one line in the tasks sheet and the dot on the
// button that opens it. From the first entry on; before that nothing here speaks of a board. What it counts: `BoardSummary`.

extension AppState {
    /// Whether the tree of the open chat has a board to read: its row says so, or something was just written on it.
    func hasBoard(_ chat: Chat) -> Bool {
        !chat.instancePinned && ((chatList?.chats.first { $0.id == chat.id } ?? chat).board || boardTicks.hasHeard(chat.id))
    }
}

/// Reads the board while the chat is open: at the start, when its first entry comes, with every change on it, and when the chat is in another
/// tree than before: what was read is the board of others then, and no event of it names this chat. Draws nothing.
struct BoardReader: View {
    @EnvironmentObject private var state: AppState
    @ObservedObject var list: WorkspaceChatsViewModel
    let store: BoardStore
    let chat: Chat

    private struct Cause: Equatable { let chatId: String, has: Bool, top: String, ticks: Int }

    var body: some View {
        let has = state.hasBoard(chat)
        Color.clear
            .task(id: Cause(chatId: chat.id, has: has, top: ChatTree.top(list.chats, of: chat.id), ticks: state.boardTicks.count(chat.id))) {
                if has || store.board != nil { await store.read(gathered: store.board != nil) }
            }
    }
}

/// The tasks button in the header of the chat: its dot says that a step is in work, or that something on the board waits for the person.
struct AgendaButton: View {
    @ObservedObject var store: BoardStore
    let inWork: Bool
    let action: () -> Void

    var body: some View {
        let waits = store.board.map { BoardSummary($0).forYou > 0 } ?? false
        HeaderButton(systemImage: "list.bullet.clipboard", label: waits ? "\(L("Agenda")), \(L("Board: for you"))" : L("Agenda"), identifier: "chat-agenda",
                     point: inWork || waits, action: action)
    }
}

/// "Board   3 unfinished · 1 for you": the way to the board. One that should be there and could not be read says so: a question may wait on it.
struct BoardSummaryRow: View {
    @ObservedObject var store: BoardStore
    let open: () -> Void

    /// `has`: the chat's row says that its tree has a board.
    static func shown(_ store: BoardStore, has: Bool) -> Bool {
        if let board = store.board { return !board.entries.isEmpty }
        return has && store.absent == nil && !(store.first.unread ?? "").isEmpty
    }

    var body: some View {
        Button(action: open) {
            HStack(spacing: 10) {
                Image(systemName: "note.text").foregroundStyle(CbColor.textMuted).accessibilityHidden(true)
                Text(L("Board")).foregroundStyle(CbColor.text)
                Spacer(minLength: 8)
                facts.multilineTextAlignment(.trailing).monospacedDigit()
                Image(systemName: "chevron.right").font(.caption.weight(.semibold)).foregroundStyle(CbColor.textMuted).accessibilityHidden(true)
            }
            .font(.subheadline)
            .contentShape(Rectangle())
        }
        .buttonStyle(.borderless)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("chat-agenda-board")
    }

    private var facts: Text {
        guard let board = store.board else { return Text(L("could not be loaded")).foregroundStyle(.red) }
        let summary = BoardSummary(board), count = summary.count(boardL)
        let quiet = Text(count).foregroundStyle(CbColor.textMuted)
        guard summary.forYou > 0 else { return quiet }
        let waits = Text(L("{n} for you", ["n": summary.forYou])).foregroundStyle(Color.accentColor)
        return count.isEmpty ? waits : quiet + Text(" · ").foregroundStyle(CbColor.textMuted) + waits
    }
}
