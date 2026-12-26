import SwiftUI

// The archive on the iPhone: the list of archived coding chats, opened as a sheet from the list header (one button with the
// archive symbol, no count). The normal list shows none of it and its search does not search the archive; this one has its own.
//
// Plus the "Archive" procedure (`ArchiveProcedure`): the pre-check is loaded only AFTER the tap. Open work ⇒ the reasons as
// server text and nothing archived; if the open question is the ONLY reason, "Discard question and archive" sits beside it.
// Open shells ⇒ a confirmation. The PUT checks on its own anyway — a pre-check is a snapshot; a 409 reloads the reasons and
// shows them.

// ── The "Archive" procedure ───────────────────────────────────────────────────────
/// A job: what gets archived and HOW — the open chat goes through its model (the bar shows at once), a list row through the
/// list model (the row disappears at once).
struct ArchiveJob: Identifiable {
    let target: ArchiveTarget
    /// A chat whose tree has a board: what becomes of it is read at the tap and said.
    var board: BoardChat?
    let execute: (_ dismissQuestion: Bool) async throws -> Void
    var id: String { target.id }
    var isFolder: Bool { if case .folder = target { return true } else { return false } }
}

private enum ArchiveDialog: Identifiable {
    case locked(ArchiveJob, ArchiveHint)
    /// The confirmation: open shells end, child chats go along (either may be 0), a board can then only be read ("" = none).
    case shells(ArchiveJob, count: Int, children: Int, board: String, dismiss: Bool)
    case error(String)

    var id: String {
        switch self {
        case .locked(let a, _): return "locked:\(a.id)"
        case .shells(let a, _, _, _, _): return "shells:\(a.id)"
        case .error(let text): return "error:\(text)"
        }
    }
}

struct ArchiveProcedure: ViewModifier {
    @Binding var job: ArchiveJob?
    let client: APIClient?
    @State private var dialog: ArchiveDialog?
    /// What a button of the prompt leads to, once the prompt has gone: one put up before that goes with it, and nothing happens.
    @State private var next: (() async -> Void)?

    private func afterwards(_ work: @escaping () async -> Void) {
        if dialog == nil { Task { await work() } } else { next = work }
    }

    func body(content: Content) -> some View {
        content
            .onChange(of: job?.id) { _, id in
                guard id != nil, let a = job else { return }
                job = nil
                Task { await check(a) }
            }
            .onChange(of: dialog == nil) { _, gone in
                guard gone, let work = next else { return }
                next = nil
                // Not before "no prompt" is on screen: SwiftUI drops one that takes the place of another within the same frame.
                CATransaction.setCompletionBlock { Task { await work() } }
            }
            .alert(
                title,
                isPresented: Binding(get: { dialog != nil }, set: { if !$0 { dialog = nil } }),
                presenting: dialog
            ) { d in
                switch d {
                case .locked(let a, let h):
                    if h.onlyQuestion {
                        Button(L("Discard the question and archive"), role: .destructive) {
                            afterwards { await further(a, h, dismiss: true) }
                        }
                    }
                    Button(L("OK"), role: .cancel) {}
                case .shells(let a, _, _, _, let dismiss):
                    Button(L("Archive")) { afterwards { await run(a, dismiss: dismiss) } }
                    Button(L("Cancel"), role: .cancel) {}
                case .error:
                    Button(L("OK"), role: .cancel) {}
                }
            } message: { d in
                switch d {
                case .locked(_, let h): Text(h.rows.joined(separator: "\n"))
                case .shells(_, _, _, let board, _): if !board.isEmpty { Text(board) }
                case .error(let text): Text(text)
                }
            }
    }

    private var title: String {
        switch dialog {
        case .locked(let a, _):
            if case .folder = a.target { return L("Work is still open in this folder — nothing archived") }
            return L("Work is still open in this chat — not archived")
        case .shells(_, let n, let k, _, _):
            // As the web (`archiveProcedure` in web/src/lib/archive.ts): the shell sentence, then the child chats that go along.
            let shells = n == 0 ? "" : n == 1 ? L("Archive? 1 open shell will be ended.") : L("Archive? {n} open shells will be ended.", ["n": n])
            let children = k == 0 ? "" : k == 1 ? L("Its 1 child chat goes to the archive with it.") : L("Its {n} child chats go to the archive with it.", ["n": k])
            if shells.isEmpty { return children.isEmpty ? L("Archive?") : L("Archive?") + " " + children }
            return children.isEmpty ? shells : shells + " " + children
        case .error: return L("Archiving failed")
        case nil: return ""
        }
    }

    private func hint(_ a: ArchiveJob) async throws -> ArchiveHint? {
        guard let client else { return nil }
        switch a.target {
        case .chat(let id, _): return ArchiveHint(chat: try await client.archivePrecheck(chat: id))
        case .folder(let id, _):
            let read = try await client.archivePrecheck(folder: id)
            var h = ArchiveHint(folder: read)
            h.board = BoardFate.onArchive(folder: read.boards, boardL)
            return h
        }
    }

    private func check(_ a: ArchiveJob) async {
        async let board = boardSentence(a)
        // Without a pre-check (network, older server) the way stays open — the PUT checks on its own. A folder's boards stand in it.
        let read = try? await hint(a)
        var h = read ?? ArchiveHint(unread: a.isFolder ? BoardFate.onArchive(folder: nil, boardL) : "")
        let sentence = await board
        if !sentence.isEmpty { h.board = sentence }
        if h.locked { dialog = .locked(a, h); return }
        await further(a, h, dismiss: false)
    }

    private func boardSentence(_ a: ArchiveJob) async -> String {
        guard let client, let fate = await a.board?.fate(client) else { return "" }
        return fate.onArchive(boardL)
    }

    private func further(_ a: ArchiveJob, _ h: ArchiveHint, dismiss: Bool) async {
        if h.terminals > 0 || h.children > 0 || !h.board.isEmpty { dialog = .shells(a, count: h.terminals, children: h.children, board: h.board, dismiss: dismiss); return }
        await run(a, dismiss: dismiss)
    }

    private func run(_ a: ArchiveJob, dismiss: Bool) async {
        do {
            try await a.execute(dismiss)
        } catch {
            // 409: work arrived between pre-check and PUT. `APIError` carries only the sentence — a fresh pre-check fetches the
            // reasons.
            if (error as? APIError)?.status == 409, let h = try? await hint(a), h.locked {
                dialog = .locked(a, h)
                return
            }
            let text = error.localizedDescription
            dialog = .error(text.isEmpty ? L("Archiving failed") : text)
        }
    }
}

extension View {
    func archiveProcedure(_ job: Binding<ArchiveJob?>, client: APIClient?) -> some View {
        modifier(ArchiveProcedure(job: job, client: client))
    }
}

// ── The archive list ────────────────────────────────────────────────────────────
/// Archived folders come first, expanded with their chats; below them loosely archived chats, each with the name of its
/// (still active) folder. Every row carries ⋯ with "Restore" and "Delete permanently"; the confirmation names what is lost
/// (for a folder the numbers FROM THE SERVER, `questionFolder`). A tap opens the chat — read-only, with the archive bar.
struct ArchiveList: View {
    @EnvironmentObject private var state: AppState
    @Environment(\.dismiss) private var dismiss
    let client: APIClient
    let workspaceId: String
    /// Entered project (coding): only its chats and folders — like the normal list.
    var projectId: String?
    /// Open by id — the coding chat via `openChat` (`SelectedChatHost` fetches it by id).
    let open: (String) -> Void
    /// After restore/delete: reload the normal list.
    let changed: () async -> Void

    @State private var inventory: ArchiveInventory?
    @State private var error = ""
    @State private var search = ""
    @State private var closed: Set<String> = []
    @State private var chatToDelete: ArchiveEntry?
    @State private var folderDelete: FolderQuestion?
    /// Chosen in the sheet; done once that is gone.
    @State private var folderChosen: ChatFolder?
    /// Deleting a chat with child chats: the shared question (`childDeleteQuestion`).
    @State private var childDelete: ChildDeleteAsk?

    private struct FolderQuestion: Identifiable {
        let folder: ChatFolder
        let text: String
        /// They go with the folder and can be saved first: then the question is a sheet.
        var boards: [BoardChat] = []
        var id: String { folder.id }
    }

    private var groups: ArchiveGroups? {
        guard var b = inventory else { return nil }
        if let projectId {
            b.chats = b.chats.filter { $0.projectId == projectId }
            b.folder = b.folder.filter { $0.projectId == projectId }
        }
        return ArchiveGroups(b).filtered(search)
    }

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                CbSearch(placeholder: L("Search the archive…"), text: $search, identifier: "archive-search")
                    .padding(.horizontal, 16)
                    .padding(.vertical, 10)
                // Rows instead of cards — the same language as "Recent chats", where one comes from: the list 6 pt from the
                // edge, each row pads 10 pt, surface only under the pressed row (`ChatRowStyle`).
                ScrollView {
                    LazyVStack(spacing: 2) {
                        InlineError(message: error)
                        content
                    }
                    .padding(.horizontal, 6)
                    .padding(.bottom, 22)
                }
                .cbRefreshable { await load() }
                .scrollDismissesKeyboard(.immediately)
            }
            .cbSheetBase()
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("archive-list")
            .navigationTitle(L("Archive##noun"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { SheetClose(identifier: "archive-finished", label: L("Done")) { dismiss() } }
        }
        .task { await load() }
        // Another client, a folder, a run that restores: the event `chat_archive`.
        .onChange(of: state.archiveChanged) { Task { await load() } }
        .confirmationDialog(
            L("Delete chat \"{title}\" permanently? History, artifacts and attachments will be lost.",
              ["title": chatToDelete.map { $0.title.isEmpty ? L("Untitled") : $0.title } ?? ""]),
            isPresented: Binding(get: { chatToDelete != nil }, set: { if !$0 { chatToDelete = nil } }),
            titleVisibility: .visible
        ) {
            Button(L("Delete permanently"), role: .destructive) {
                guard let c = chatToDelete else { return }
                chatToDelete = nil
                Task { await deleteChat(c.id, title: c.title) }
            }
            Button(L("Cancel"), role: .cancel) { chatToDelete = nil }
        }
        .childDeleteQuestion($childDelete) { ask, choice in
            Task { await deleteChat(ask.id, title: ask.title, children: choice, asked: ask) }
        }
        .confirmationDialog(
            folderDelete?.text ?? "",
            isPresented: Binding(get: { folderDelete?.boards.isEmpty == true }, set: { if !$0 { folderDelete = nil } }),
            titleVisibility: .visible
        ) {
            Button(L("Delete permanently"), role: .destructive) {
                guard let f = folderDelete else { return }
                folderDelete = nil
                Task { await deleteFolder(f.folder) }
            }
            Button(L("Cancel"), role: .cancel) { folderDelete = nil }
        }
        .sheet(item: Binding(get: { folderDelete?.boards.isEmpty == false ? folderDelete : nil }, set: { if $0 == nil { folderDelete = nil } }), onDismiss: {
            guard let folder = folderChosen else { return }
            folderChosen = nil
            Task { await deleteFolder(folder) }
        }) { question in
            BoardGoesSheet(title: L("Delete folder?"), text: question.text, boards: question.boards,
                           ways: [BoardGoesSheet.Way(id: "folder-delete-permanently", label: L("Delete permanently")) { folderChosen = question.folder }])
                .cbSheet(.half)
        }
    }

    /// A chat whose tree has a board says what becomes of it; any other asks plainly.
    private func askDelete(_ c: ArchiveEntry) {
        guard let board = BoardChat(c, workspaceId: workspaceId) else { chatToDelete = c; return }
        Task {
            if let ask = await ChildDeleteAsk.about(board, children: false, client) { childDelete = ask } else { chatToDelete = c }
        }
    }

    @ViewBuilder
    private var content: some View {
        if let g = groups {
            // Quiet section headers instead of a divider, as in the chat lists (`ChatListSection`).
            if !g.folder.isEmpty {
                ChatListSection(title: L("Folders"))
            }
            ForEach(g.folder) { group in
                let open = !closed.contains(group.id)
                VStack(spacing: 2) {
                    folderRow(group, open: open)
                    if open {
                        ChatFolderChildren(compact: true) {
                            if group.chats.isEmpty {
                                Text(L("Folder is empty"))
                                    .cbFont(13)
                                    .foregroundStyle(CbColor.textMuted)
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                    .padding(.horizontal, 10)
                                    .padding(.vertical, 8)
                            }
                            ForEach(group.chats) { c in row(c, label: "") }
                        }
                    }
                }
            }
            if !g.folder.isEmpty && !g.loose.isEmpty {
                ChatListSection(title: L("Chats"))
            }
            ForEach(g.loose) { l in row(l.chat, label: l.label) }
            if g.empty {
                EmptyPaneState(
                    title: search.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                        ? L("Nothing archived.") : L("Nothing in the archive matches the search."),
                    systemImage: "archivebox"
                )
                .accessibilityIdentifier("archive-empty")
            }
        } else if error.isEmpty {
            ChatRowSkeleton(rows: 3)
        }
    }

    /// The folder header in the form of `ChatFolderRow`: no surface, arrow and folder muted, the name in primary text.
    private func folderRow(_ group: ArchiveGroups.Folder, open: Bool) -> some View {
        HStack(spacing: 0) {
            Button {
                if closed.contains(group.id) { closed.remove(group.id) } else { closed.insert(group.id) }
            } label: {
                HStack(spacing: 8) {
                    Image(systemName: "chevron.right")
                        .font(.symbol(10, weight: .semibold))
                        .foregroundStyle(CbColor.textMuted)
                        .rotationEffect(.degrees(open ? 90 : 0))
                        .frame(width: 12)
                    Image(systemName: "folder.fill")
                        .font(.symbol(14))
                        .foregroundStyle(CbColor.textMuted)
                        .frame(width: 18)
                    Text(group.folder.name)
                        .cbFont(15.5, weight: .medium)
                        .foregroundStyle(CbColor.text)
                        .lineLimit(1)
                    Spacer(minLength: 6)
                    Text("\(group.chats.count)")
                        .cbFont(11.5, digitsEqual: true)
                        .foregroundStyle(CbColor.textMuted)
                }
                .padding(.leading, 10)
                .padding(.vertical, 9)
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(Rectangle())
            }
            .buttonStyle(ChatRowStyle())
            .accessibilityIdentifier("archive-folder-\(group.id)")
            .accessibilityValue(open ? "open" : "closed")
            rowMenu(id: group.id) {
                Task { await fetchBack(folder: group.id) }
            } erase: {
                Task { await questionFolder(group) }
            }
        }
        .padding(.trailing, 2)
        .contentShape(.contextMenuPreview, ChatRowStyle.form)
        .contextMenu {
            menuEntries {
                Task { await fetchBack(folder: group.id) }
            } erase: {
                Task { await questionFolder(group) }
            }
        }
    }

    /// An archived row without a card: on the sheet's ground, pressed in `CbColor.marked` (`ChatRowStyle`); title in primary
    /// text, label and date muted — like the rows of the chat lists.
    private func row(_ c: ArchiveEntry, label: String) -> some View {
        HStack(spacing: 0) {
            Button {
                dismiss()
                open(c.id)
            } label: {
                HStack(spacing: 10) {
                    Image(systemName: "archivebox")
                        .font(.symbol(13))
                        .foregroundStyle(CbColor.textMuted)
                        .frame(width: 18)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(c.title.isEmpty ? L("Untitled") : c.title)
                            .cbFont(15)
                            .foregroundStyle(CbColor.text)
                            .lineLimit(1)
                        if !label.isEmpty {
                            Text(label)
                                .cbFont(12.5)
                                .foregroundStyle(CbColor.textMuted)
                                .lineLimit(1)
                        }
                        // The timer archived it, not the human — otherwise one looks for a gesture that never existed. Muted like the
                        // folder label above; computation and order stay.
                        if c.automatic {
                            Text(L("archived automatically"))
                                .cbFont(12.5)
                                .foregroundStyle(CbColor.textMuted)
                                .lineLimit(1)
                                .accessibilityIdentifier("archive-auto-\(c.id)")
                        }
                    }
                    Spacer(minLength: 6)
                    if c.archivedAt > 0 {
                        Text(locShortDate(locDate(fromServer: c.archivedAt)))
                            .cbFont(11.5, digitsEqual: true)
                            .foregroundStyle(CbColor.textMuted)
                            .fixedSize()
                    }
                }
                .padding(.leading, 10)
                .padding(.vertical, 8)
                .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
                .contentShape(Rectangle())
            }
            .buttonStyle(ChatRowStyle())
            .accessibilityIdentifier("archive-row-\(c.id)")
            rowMenu(id: c.id) {
                Task { await fetchBack(chat: c.id) }
            } erase: {
                askDelete(c)
            }
        }
        .padding(.trailing, 2)
        .contentShape(.contextMenuPreview, ChatRowStyle.form)
        .contextMenu {
            menuEntries {
                Task { await fetchBack(chat: c.id) }
            } erase: {
                askDelete(c)
            }
        }
    }

    /// ⋯ on every row — more reliable than the long press, and the same content as the context menu.
    private func rowMenu(id: String, restore: @escaping () -> Void, erase: @escaping () -> Void) -> some View {
        Menu {
            menuEntries(restore: restore, erase: erase)
        } label: {
            Image(systemName: "ellipsis")
                .font(.symbol(13, weight: .semibold))
                .foregroundStyle(CbColor.textMuted)
                .frame(width: 38, height: 34)
                .contentShape(Rectangle())
        }
        .accessibilityLabel(L("More"))
        .accessibilityIdentifier("archive-menu-\(id)")
    }

    @ViewBuilder
    private func menuEntries(restore: @escaping () -> Void, erase: @escaping () -> Void) -> some View {
        Button(action: restore) {
            Label(L("Restore"), systemImage: "arrow.uturn.backward")
        }
        Divider()
        Button(role: .destructive, action: erase) {
            Label(L("Delete permanently"), systemImage: "trash")
        }
    }

    // ── Loading and acting ──
    private func load() async {
        do {
            inventory = try await client.loadArchive(workspaceId: workspaceId)
            error = ""
        } catch {
            if Task.isCancelled { return }
            self.error = error.localizedDescription
        }
    }

    private func after() async {
        await load()
        await changed()
    }

    private func fetchBack(chat id: String) async {
        do { try await client.setArchive(chat: id, false) } catch {
            self.error = error.localizedDescription.isEmpty ? L("Restoring failed") : error.localizedDescription
            return
        }
        // If the chat is open, it loses its bar — without waiting for the event.
        state.reportArchive([id])
        await after()
    }

    private func fetchBack(folder id: String) async {
        let response: ArchiveFolderResponse
        do { response = try await client.setArchive(folder: id, false) } catch {
            self.error = error.localizedDescription.isEmpty ? L("Restoring failed") : error.localizedDescription
            return
        }
        state.reportArchive(response.chatIds)
        await after()
    }

    /// The shared delete flow (`ChatDelete`): a 409 HAS_CHILDREN asks with the server's number and retries with the choice;
    /// afterwards the archive and the normal list reload (detached children moved up, deleted ones are gone).
    private func deleteChat(_ id: String, title: String, children: ChildrenChoice? = nil, asked: ChildDeleteAsk? = nil) async {
        let below = state.chatList.map { ChatTree.descendants($0.chats, of: id) } ?? []
        do {
            if case .askChildren(let n) = try await ChatDelete.send(client, chat: id, children: children) {
                childDelete = ChildDeleteAsk(id: id, title: title.isEmpty ? L("Untitled") : title, count: n, after: asked)
                return
            }
        } catch {
            self.error = error.localizedDescription
            return
        }
        closeDeleted(children == .delete ? [id] + below : [id])
        await after()
    }

    /// The confirmation names the number of chats AND context files that are lost — both from the SERVER (the pre-check on the
    /// archived folder counts exactly what `?permanently=1` deletes). NOT from `groups`: that is cut by search and project filter,
    /// while the server deletes the whole folder (search "bug", confirmation "1 chat", three deleted). Without an answer no
    /// confirmation and no delete: a guessed number before an irreversible step would be worse than an error.
    private func questionFolder(_ group: ArchiveGroups.Folder) async {
        let counts: ArchiveFolderPrecheck
        do { counts = try await client.archivePrecheck(folder: group.id) } catch {
            if Task.isCancelled { return }
            self.error = error.localizedDescription
            return
        }
        guard let text = ArchiveQuestion.folderDelete(name: group.folder.name,
                                                    chats: counts.chats, contextFiles: counts.contextFiles) else {
            // The answer came but named no chat count: same situation as without an answer (web: ArchiveView).
            error = L("The numbers for the confirmation could not be loaded — nothing was deleted. Please try again.")
            return
        }
        let boards = BoardFate.onDelete(folder: counts.boards, boardL)
        folderDelete = FolderQuestion(folder: group.folder, text: boards.isEmpty ? text : "\(text) \(boards)", boards: counts.boards.map { BoardChat($0, workspaceId: workspaceId) })
    }

    private func deleteFolder(_ folder: ChatFolder) async {
        let doomed = inventory?.chats.filter { $0.folderId == folder.id }.map(\.id) ?? []
        do { try await client.deleteFolderPermanently(folder.id) } catch {
            self.error = error.localizedDescription
            return
        }
        closeDeleted(doomed)
        await after()
    }

    /// If a just-deleted chat was open, back to the list — otherwise one would stand in a chat that does not exist.
    private func closeDeleted(_ ids: [String]) {
        ChatViewModel.forget(ids)
        if let open = state.selectedChatId, ids.contains(open) { state.showChatOverview() }
    }
}
