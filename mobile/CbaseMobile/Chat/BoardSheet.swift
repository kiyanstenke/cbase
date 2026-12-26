import SwiftUI

// The board of the open chat's tree (⋯ → "Board"), counterpart of the web's board tab: what all its chats and the person write down
// together. The list with its filters and the trash; one entry is `Chat/BoardEntrySheet.swift`, the form `Chat/BoardFormSheet.swift`. Rules,
// shapes and words: `Models/BoardModels.swift`; reading and writing: `Chat/BoardStore.swift`.
//
// On top what is pinned, then what waits for the person, then what something happened to last; what is done stands folded at the end. A
// board that could not be read says so, it is never drawn as an empty one.

/// `L` for the sentences of `BoardWords`.
let boardL: BoardWords.T = { L($0, $1) }

enum BoardRoute: Hashable {
    case entry(String), versions(String), trash
}

/// What the pages of the sheet ask of it: its forms and jumps are presented in ONE place.
struct BoardActions {
    let open: (BoardTarget) -> Void
    /// Whether the file is one of this chat's project: another path stays text.
    let hasFile: (String) -> Bool
    let form: (BoardFormRequest) -> Void
    let versions: (String) -> Void
    /// The same board, open in the topmost chat of the tree, at an entry.
    let elsewhere: (_ rootId: String, _ entry: String?) -> Void
}

struct BoardSheet: View {
    @ObservedObject var model: ChatViewModel
    let onOpenChat: (String) -> Void
    @ObservedObject private var store: BoardStore
    @EnvironmentObject private var state: AppState
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openURL) private var openURL
    @State private var path: [BoardRoute] = []
    @State private var filter = BoardFilter()
    @State private var showsDone = false
    @State private var form: BoardFormRequest?
    @State private var file: FileJump?

    init(model: ChatViewModel, onOpenChat: @escaping (String) -> Void) {
        self.model = model
        self.onOpenChat = onOpenChat
        store = model.board
    }

    private var actions: BoardActions {
        BoardActions(open: open, hasFile: { fileJump($0) != nil }, form: { form = $0 }, versions: { path.append(.versions($0)) }) { rootId, entry in
            state.openBoard(of: rootId, entry: entry)
            open(.chat(rootId))
        }
    }

    var body: some View {
        NavigationStack(path: $path) {
            content
                .navigationTitle(L("Board"))
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    SheetClose(identifier: "board-close") { dismiss() }
                    if store.writable {
                        ToolbarItem(placement: .primaryAction) {
                            Button { form = .new } label: { Image(systemName: "plus") }
                                .accessibilityLabel(L("New entry"))
                                .accessibilityIdentifier("board-new")
                        }
                    }
                }
                .navigationDestination(for: BoardRoute.self) { route in
                    Group {
                        switch route {
                        // A jump puts another entry in the place of an open one: without `.id` SwiftUI keeps the page, and nobody reads the new one.
                        case .entry(let id): BoardEntryPage(id: id, store: store, actions: actions).id(id)
                        case .versions(let id): BoardVersionsPage(id: id, store: store).id(id)
                        case .trash: BoardTrashPage(store: store)
                        }
                    }
                    // What a text of the board names leads there (`BoardProse`).
                    .environment(\.chatOutputPaths, ChatPaths(onBoard: store.board?.keys ?? []))
                    .environment(\.openURL, OpenURLAction { url in
                        guard let target = BoardLinks.entry(of: url).map(BoardTarget.entry) ?? BoardLinks.chat(of: url).map(BoardTarget.chat) else { return .systemAction }
                        open(target)
                        return .handled
                    })
                }
        }
        .task { await store.read() }
        .onChange(of: state.boardTicks.count(store.chatId)) { Task { await store.read(gathered: true) } }
        // From a notification or a card: the entry it names, over the list, also when the board is open already. What is typed is kept.
        .task(id: state.boardJump?.id) {
            guard let jump = state.boardJump, jump.chatId == store.chatId else { return }
            state.boardJump = nil
            form = nil
            file = nil
            path = jump.entry.map { [.entry($0)] } ?? []
        }
        .onChange(of: store.absent) { if store.absent == .olderServer { state.boardWithoutRoute = true } }
        .sheet(item: $form) { request in
            Group {
                switch request {
                case .changeReply(let entry, let reply): BoardReplyFormSheet(store: store, entry: entry, reply: reply)
                case .new: BoardFormSheet(store: store, entry: nil, saved: written)
                case .change(let entry): BoardFormSheet(store: store, entry: entry) { _ in }
                }
            }
            .cbSheet(.whole)
        }
        .sheet(item: $file) { jump in
            if let place = model.answerPlace {
                AnswerFileSheet(client: model.client, place: place, jump: jump)
                    .cbSheet(.whole)
            }
        }
    }

    /// The new entry, and behind it a list that has it: a filter or the fold of the done ones would hide it.
    private func written(_ id: String) {
        let new = store.board?.entries.first { $0.id == id }
        if new.map(filter.fits) != true { filter = BoardFilter() }
        if new?.status == .done { showsDone = true }
        path.append(.entry(id))
    }

    // MARK: Jumps

    private func open(_ target: BoardTarget) {
        switch target {
        case .entry(let id): path.append(.entry(id))
        // Another chat replaces the view under the sheet, so the sheet goes first.
        case .chat(let id): onOpenChat(id); dismiss()
        case .url(let url): openURL(url)
        case .file(let ref): file = fileJump(ref)
        }
    }

    private func fileJump(_ ref: String) -> FileJump? {
        guard let place = model.answerPlace, let named = AnswerPaths.fileOfLink(ref),
              let path = AnswerPaths.candidates(named.path, root: place.root, cwd: place.cwd).first else { return nil }
        return FileJump(path: path, row: named.row)
    }

    // MARK: The list

    @ViewBuilder
    private var content: some View {
        if let absent = store.absent {
            CbEmpty(symbol: "note.text", text: Self.words(absent), identifier: "board-absent").padding(.horizontal, 20).frame(maxHeight: .infinity)
        } else if let board = store.board {
            list(board)
        } else {
            CbUnread(reason: store.first.unread ?? "") { await store.read() }.padding().frame(maxHeight: .infinity)
        }
    }

    private static func words(_ absent: BoardStore.Absent) -> String {
        switch absent {
        case .olderServer: L("This server is older than the app and has no board yet.")
        case .chatGone: L("This chat does not exist any more.")
        case .refused(let reason): reason
        }
    }

    private func list(_ board: Board) -> some View {
        let groups = BoardGroups(board.entries, filter)
        return CbList {
            if !store.stale.isEmpty { CbUnread(reason: store.stale) { await store.read() }.listRowBackground(Color.clear) }
            if !board.writable { BoardLocked(board: board, chatId: store.chatId, entry: nil, actions: actions) }
            if board.entries.isEmpty {
                CbEmpty(symbol: "note.text", text: L("Tasks, rules, decisions and questions for all chats of this tree and for you."), identifier: "board-empty",
                        button: L("New entry"), buttonIdentifier: "board-empty-new", create: board.writable ? { form = .new } : nil)
                    .listRowBackground(Color.clear)
            } else {
                BoardFilters(board: board, filter: $filter)
                if groups.isEmpty {
                    CbEmpty(symbol: "line.3.horizontal.decrease", text: L("No entry matches this choice."), identifier: "board-no-match",
                            button: L("Show all"), buttonIdentifier: "board-show-all", create: { filter = BoardFilter() })
                        .listRowBackground(Color.clear)
                }
                section(L("Pinned"), groups.pinned)
                section(L("For you"), groups.forYou)
                section(nil, groups.rest)
                if !groups.done.isEmpty {
                    Section {
                        foldedDone(groups.done.count)
                        if showsDone { rows(groups.done) }
                    }
                }
            }
            if !board.entries.isEmpty {
                Section { BoardSaveRow(chat: BoardChat(withBoard: model.chat), label: L("Save as Markdown")) }
            }
            if board.trash > 0 {
                Section {
                    NavigationLink(value: BoardRoute.trash) {
                        Label(L("Trash ({n})", ["n": board.trash]), systemImage: "trash")
                            .font(.subheadline)
                            .foregroundStyle(CbColor.textSecondary)
                    }
                    .accessibilityIdentifier("board-trash")
                }
            }
        }
        .cbRefreshable { await store.read() }
    }

    @ViewBuilder
    private func section(_ title: String?, _ entries: [BoardHead]) -> some View {
        if !entries.isEmpty {
            Section { rows(entries) } header: { if let title { Text(title) } }
        }
    }

    private func rows(_ entries: [BoardHead]) -> some View {
        ForEach(entries) { entry in
            NavigationLink(value: BoardRoute.entry(entry.id)) { BoardRowView(entry: entry) }
                .accessibilityIdentifier("board-entry-\(entry.id)")
        }
    }

    private func foldedDone(_ n: Int) -> some View {
        Button { showsDone.toggle() } label: {
            HStack(spacing: 8) {
                Image(systemName: "chevron.right")
                    .font(.caption2.weight(.semibold))
                    .rotationEffect(.degrees(showsDone ? 90 : 0))
                    .frame(width: 14)
                    .accessibilityHidden(true)
                Text(L("{n} done", ["n": n])).monospacedDigit()
            }
            .font(.footnote)
            .foregroundStyle(CbColor.textMuted)
            .frame(maxWidth: .infinity, alignment: .leading)
            .contentShape(Rectangle())
        }
        .buttonStyle(.borderless)
        .accessibilityValue(showsDone ? L("expanded") : L("collapsed"))
        .accessibilityIdentifier("board-done")
    }
}

/// The board can only be read.
struct BoardLocked: View {
    let board: Board
    let chatId: String
    let entry: String?
    let actions: BoardActions

    var body: some View {
        Label(L("Read only: this chat or the topmost chat of its tree is in the archive."), systemImage: "archivebox")
            .font(.footnote)
            .foregroundStyle(CbColor.textMuted)
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("board-locked")
        if let root = board.elsewhere(than: chatId) {
            Button(L("Open it in {name}", ["name": BoardWords.name(BoardWho(root), boardL)])) { actions.elsewhere(root.id, entry) }
                .font(.footnote)
                .buttonStyle(.borderless)
                .accessibilityIdentifier("board-elsewhere")
        }
    }
}

// ── Filters ─────────────────────────────────────────────────────────────────

private struct BoardFilters: View {
    let board: Board
    @Binding var filter: BoardFilter

    var body: some View {
        let people = BoardList.assignees(board.entries, chosen: filter.assignee, members: board.members), hasTasks = board.entries.contains { $0.status != nil }
        let choices = BoardChoice.all(board.members, boardL)
        if hasTasks || !board.tags.isEmpty {
            // A header and not a row: a row is cut to the round corners of the card it has no use for.
            Section {} header: {
                VStack(alignment: .leading, spacing: 10) {
                    if hasTasks {
                        CbSegments(options: [CbSegment(value: BoardStatus?.none, label: L("All"), id: "board-status-all")]
                            + BoardStatus.allCases.map { CbSegment(value: Optional($0), label: L(BoardWords.status($0).word), id: "board-status-\($0.rawValue)") },
                            selection: $filter.status, fills: false)
                    }
                    ChipFlow(spacing: 8, lineSpacing: 8) {
                        if hasTasks {
                            Menu {
                                Picker(L("Assignee"), selection: $filter.assignee) {
                                    Text(L("Anybody")).tag("")
                                    ForEach(people, id: \.address) { who in Text(choices.first { $0.address == who.address }?.row ?? BoardWords.name(who, boardL)).tag(who.address) }
                                    Text(L("Nobody")).tag(BoardFilter.nobody)
                                }
                            } label: { CbMenuLabel(title: assignee(people, choices), systemImage: "person", active: !filter.assignee.isEmpty) }
                                .accessibilityIdentifier("board-filter-assignee")
                        }
                        if !board.tags.isEmpty {
                            Menu {
                                Picker(L("Tag"), selection: $filter.tag) {
                                    Text(L("All tags")).tag("")
                                    ForEach(board.tags, id: \.self) { Text($0).tag($0) }
                                }
                            } label: { CbMenuLabel(title: filter.tag.isEmpty ? L("All tags") : filter.tag, systemImage: "tag", active: !filter.tag.isEmpty) }
                                .accessibilityIdentifier("board-filter-tag")
                        }
                    }
                }
                .textCase(nil)
                .listRowInsets(EdgeInsets())
            }
        }
    }

    private func assignee(_ people: [BoardWho], _ choices: [BoardChoice]) -> String {
        if filter.assignee.isEmpty { return L("Anybody") }
        if filter.assignee == BoardFilter.nobody { return L("Nobody") }
        return people.first { $0.address == filter.assignee }.map { BoardChoice.label($0, choices, boardL) } ?? L("Untitled")
    }
}

// ── A row ───────────────────────────────────────────────────────────────────

/// The status as a shape; its word stands beside it.
struct BoardSign: View {
    let status: BoardStatus?

    private var symbol: String {
        switch status {
        case .open: "circle"
        case .inProgress: "circle.inset.filled"
        case .blocked: "minus.circle"
        case .done: "checkmark.circle"
        case nil: "text.alignleft"
        }
    }

    var body: some View {
        Image(systemName: symbol)
            .font(.footnote)
            .foregroundStyle(status.map { BoardWords.status($0).color } ?? CbColor.textMuted)
            .accessibilityHidden(true)
    }
}

struct BoardRowView: View {
    let entry: BoardHead

    private var facts: String {
        var out: [String] = []
        if let status = entry.status { out.append(L(BoardWords.status(status).word)) }
        if let who = entry.assignee { out.append(BoardWords.name(who, boardL)) }
        if !entry.waitsFor.isEmpty { out.append(L("waits for {ids}", ["ids": entry.waitsFor.joined(separator: ", ")])) }
        if entry.status == nil { out.append(BoardWords.name(entry.author, boardL)) }
        if entry.replies > 0 { out.append(entry.replies == 1 ? L("1 reply") : L("{n} replies", ["n": entry.replies])) }
        return out.joined(separator: " · ")
    }

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            BoardSign(status: entry.status)
            VStack(alignment: .leading, spacing: 3) {
                Text(entry.title.isEmpty ? L("Untitled") : entry.title)
                    .font(.subheadline)
                    .foregroundStyle(entry.status == .done ? CbColor.textMuted : CbColor.text)
                    .lineLimit(3)
                if entry.status == nil, !entry.excerpt.isEmpty {
                    Text(BoardText.plain(entry.excerpt))
                        .font(.caption)
                        .foregroundStyle(CbColor.textSecondary)
                        .lineLimit(2)
                }
                Text(facts)
                    .font(.caption)
                    .foregroundStyle(CbColor.textMuted)
            }
            // Also inside a button, which would center a second line.
            .multilineTextAlignment(.leading)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .accessibilityElement(children: .combine)
    }
}

// ── The trash ───────────────────────────────────────────────────────────────

/// Deleted entries keep everything until the person removes them for good; only the person can.
private struct BoardTrashPage: View {
    @ObservedObject var store: BoardStore
    @StateObject private var told = Told()
    @State private var entries: [BoardHead] = []
    @State private var first = FirstLoad()
    @State private var stale = ""
    @State private var busy = false
    @State private var erasing: BoardHead?
    @State private var emptying = false

    var body: some View {
        Group {
            if let reason = first.unread {
                CbUnread(reason: reason) { await load() }.padding().frame(maxHeight: .infinity)
            } else if entries.isEmpty {
                CbEmpty(symbol: "trash", text: L("The trash is empty."), identifier: "board-trash-empty").frame(maxHeight: .infinity)
            } else {
                CbList {
                    if !stale.isEmpty { CbUnread(reason: stale) { await load() }.listRowBackground(Color.clear) }
                    Section {
                        ForEach(entries) { row($0) }
                    } footer: {
                        Text(L("Entries stay here until you delete them permanently."))
                    }
                    if store.writable {
                        Button(L("Empty trash"), role: .destructive) { emptying = true }
                            .disabled(busy)
                            .accessibilityIdentifier("board-trash-clear")
                    }
                }
            }
        }
        .toldAbove(told)
        .navigationTitle(L("Trash"))
        .navigationBarTitleDisplayMode(.inline)
        // Read again whenever the board was: somebody else may have thrown something away.
        .task(id: store.board?.version) { await load() }
        .confirmationDialog(L("Delete permanently?"), isPresented: Binding(get: { erasing != nil }, set: { if !$0 { erasing = nil } }), titleVisibility: .visible, presenting: erasing) { entry in
            Button(L("Delete permanently"), role: .destructive) { change { try await store.erase(entry.id) } }
        } message: { entry in
            Text(L("“{title}” is removed with its replies and versions. This cannot be undone.", ["title": entry.title]))
        }
        .confirmationDialog(L("Empty the trash?"), isPresented: $emptying, titleVisibility: .visible) {
            Button(L("Delete permanently"), role: .destructive) { change { try await store.emptyTrash() } }
        } message: {
            Text(L("Everything in it is removed with its replies and versions. This cannot be undone."))
        }
    }

    private func row(_ entry: BoardHead) -> some View {
        HStack(spacing: 8) {
            NavigationLink(value: BoardRoute.entry(entry.id)) {
                VStack(alignment: .leading, spacing: 3) {
                    Text(entry.title.isEmpty ? L("Untitled") : entry.title)
                        .font(.subheadline)
                        .foregroundStyle(CbColor.text)
                        .lineLimit(2)
                    Text(([entry.deletedBy.map { BoardWords.by($0, "Deleted by you", "Deleted by {name}", boardL) }] + [entry.deletedAt > 0 ? locRelative(entry.deletedAt) : nil])
                        .compactMap { $0 }.joined(separator: " · "))
                        .font(.caption)
                        .foregroundStyle(CbColor.textMuted)
                }
                .accessibilityElement(children: .combine)
            }
            .accessibilityIdentifier("board-trashed-\(entry.id)")
            if store.writable {
                BoardMore(identifier: "board-trashed-more-\(entry.id)") {
                    Button(L("Restore"), systemImage: "arrow.uturn.backward") { change { try await store.restore(entry.id) } }
                    Button(L("Delete permanently"), systemImage: "trash", role: .destructive) { erasing = entry }
                }
                .disabled(busy)
            }
        }
    }

    private func change(_ work: @escaping () async throws -> Void) {
        busy = true
        Task {
            await told.send(work)
            await load()
            busy = false
        }
    }

    private func load() async {
        first.begin()
        do {
            entries = try await store.trash()
            first.read()
            stale = ""
        } catch {
            stale = first.failed(error) ?? stale
        }
    }
}

/// The ⋯ of a row.
struct BoardMore<Items: View>: View {
    let identifier: String
    @ViewBuilder let items: () -> Items

    var body: some View {
        Menu(content: items) {
            Image(systemName: "ellipsis")
                .font(.footnote)
                .foregroundStyle(CbColor.textMuted)
                .frame(minWidth: 36, minHeight: 32)
                .contentShape(Rectangle())
        }
        .buttonStyle(.borderless)
        .accessibilityLabel(L("More"))
        .accessibilityIdentifier(identifier)
    }
}
