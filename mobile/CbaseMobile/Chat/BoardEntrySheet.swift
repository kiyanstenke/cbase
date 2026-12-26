import SwiftUI

// One entry of the board (Chat/BoardSheet.swift): its text, its fields, the replies and the field for an answer; and its versions.
//
// Said here and nowhere else: whose words a text is (only what the person wrote counts as theirs), who hears an answer BEFORE it is sent, and
// that a reply was given to an earlier wording. A field is changed on the state that is shown; if somebody was faster, the page shows the
// new state and the server's reason stands above it.

struct BoardEntryPage: View {
    let id: String
    @ObservedObject var store: BoardStore
    let actions: BoardActions
    @StateObject private var told = Told()
    @State private var busy = false

    private var page: BoardStore.Page { store.pages[id] ?? BoardStore.Page() }

    var body: some View {
        let inTrash = store.isInTrash(id), writable = store.writable && !inTrash
        Group {
            if let entry = page.entry {
                list(entry, inTrash: inTrash, writable: writable)
                    .toolbar { if writable { ToolbarItem(placement: .primaryAction) { menu(entry) } } }
                    .safeAreaInset(edge: .bottom, spacing: 0) {
                        if writable, let board = store.board { BoardReplyBar(store: store, board: board, entry: entry).id(board.rootId) }
                    }
            } else if page.gone {
                CbEmpty(symbol: "note.text", text: L("This entry does not exist any more."), identifier: "board-entry-gone").padding(.horizontal, 20).frame(maxHeight: .infinity)
            } else {
                CbUnread(reason: page.first.unread ?? "") { await store.readEntry(id) }.padding().frame(maxHeight: .infinity)
            }
        }
        .toldAbove(told)
        .navigationTitle(id)
        .navigationBarTitleDisplayMode(.inline)
        .task { await store.enter(id) }
        .onDisappear { store.leave(id) }
    }

    private func change(_ work: @escaping () async throws -> Void) {
        busy = true
        Task {
            await told.send(work)
            busy = false
        }
    }

    private func menu(_ entry: BoardEntry) -> some View {
        Menu {
            Button(L("Edit"), systemImage: "pencil") { actions.form(.change(entry)) }
                .accessibilityIdentifier("board-entry-edit")
            Button(entry.head.pinned ? L("Unpin") : L("Pin"), systemImage: entry.head.pinned ? "pin.slash" : "pin") {
                change { try await store.change(entry, BoardChange(pinned: !entry.head.pinned)) }
            }
            Button(L("Versions"), systemImage: "clock.arrow.circlepath") { actions.versions(id) }
                .accessibilityIdentifier("board-entry-versions")
            Divider()
            Button(L("Move to the trash"), systemImage: "trash", role: .destructive) { change { try await store.delete(entry) } }
                .accessibilityIdentifier("board-entry-delete")
        } label: {
            Image(systemName: "ellipsis")
        }
        .disabled(busy)
        .accessibilityLabel(L("More"))
        .accessibilityIdentifier("board-entry-menu")
    }

    // MARK: The entry

    private func list(_ entry: BoardEntry, inTrash: Bool, writable: Bool) -> some View {
        CbList {
            if !page.stale.isEmpty { CbUnread(reason: page.stale) { await store.readEntry(id) }.listRowBackground(Color.clear) }
            if inTrash {
                Section {
                    Text(L("This entry is in the trash.")).font(.subheadline).accessibilityIdentifier("board-entry-trashed")
                    if store.writable {
                        Button(L("Restore")) { change { try await store.restore(id) } }
                            .disabled(busy)
                            .accessibilityIdentifier("board-entry-restore")
                    }
                }
            } else if let board = store.board, !board.writable {
                BoardLocked(board: board, chatId: store.chatId, entry: id, actions: actions)
            }
            if let note = store.note, note.id == id {
                Text(note.text)
                    .font(.footnote)
                    .foregroundStyle(CbColor.textSecondary)
                    .accessibilityIdentifier("board-note")
            }
            wording(entry)
            fields(entry, writable: writable)
            if writable, !entry.asks.isEmpty {
                Section {
                    Button(L("Settled without an answer")) { change { try await store.change(entry, BoardChange(answered: true)) } }
                        .disabled(busy)
                        .accessibilityIdentifier("board-answered")
                } footer: {
                    Text(L("The question is closed. Nobody is woken."))
                }
            }
            if !entry.replies.isEmpty {
                Section(L("Replies")) {
                    ForEach(entry.replies) { reply in
                        BoardReplyRow(reply: reply, board: store.board, actions: actions, writable: writable, busy: busy,
                                      edit: { actions.form(.changeReply(entry, reply)) },
                                      delete: { change { try await store.delete(reply, of: entry) } },
                                      restore: { change { try await store.restore(reply: reply.n, of: id) } })
                    }
                }
            }
        }
        .scrollDismissesKeyboard(.interactively)
        .cbRefreshable { await store.read() }
    }

    private func wording(_ entry: BoardEntry) -> some View {
        let head = entry.head
        return Section {
            VStack(alignment: .leading, spacing: 8) {
                Text(head.title.isEmpty ? L("Untitled") : head.title)
                    .font(.headline)
                    .foregroundStyle(CbColor.text)
                    .textSelection(.enabled)
                    .accessibilityAddTraits(.isHeader)
                    .accessibilityIdentifier("board-entry-title")
                BoardByline(who: head.author, at: head.createdAt)
                if let said = whose(head) {
                    Text(said).font(.caption).foregroundStyle(CbColor.textMuted).accessibilityIdentifier("board-entry-words")
                }
                if !entry.text.isEmpty { BoardProse(text: entry.text).padding(.top, 2) }
                if head.changedAt > head.createdAt {
                    Text(BoardWords.by(head.changedBy, "Changed by you · {when}", "Changed by {name} · {when}", boardL, ["when": locRelative(head.changedAt)]))
                        .font(.caption)
                        .foregroundStyle(CbColor.textMuted)
                }
            }
            .padding(.vertical, 4)
        }
    }

    /// Only where the author alone would say something wrong.
    private func whose(_ head: BoardHead) -> String? {
        if let by = head.restoredBy, by.kind == .chat { return L("Brought back from the trash by {name}", ["name": BoardWords.name(by, boardL)]) }
        if head.author.kind == .human, !head.humanWords { return L("A chat has changed this text, it no longer counts as your words.") }
        if head.author.kind != .human, head.humanWords { return L("This text counts as your words.") }
        return nil
    }

    @ViewBuilder
    private func fields(_ entry: BoardEntry, writable: Bool) -> some View {
        let head = entry.head
        Section {
            if let status = head.status {
                field(L("Status")) {
                    if writable {
                        Picker(L("Status"), selection: Binding(get: { status }, set: { new in if new != status { change { try await store.change(entry, BoardChange(status: new)) } } })) {
                            ForEach(BoardStatus.allCases, id: \.self) { Text(L(BoardWords.status($0).word)).tag($0) }
                        }
                        .labelsHidden()
                        .disabled(busy)
                        .accessibilityIdentifier("board-status")
                    } else {
                        Text(L(BoardWords.status(status).word))
                    }
                }
            }
            if head.status != nil || head.assignee != nil {
                field(L("Assignee")) {
                    if writable {
                        BoardAssigneePicker(current: head.assignee, members: store.board?.members ?? [], address: head.assignee?.address ?? "") { address in
                            change { try await store.change(entry, BoardChange(assignee: address)) }
                        }
                        .disabled(busy)
                    } else {
                        Text(head.assignee.map { BoardWords.name($0, boardL) } ?? L("Nobody"))
                    }
                }
                if head.assignee?.archived == true {
                    Text(L("This chat is in the archive and does not work on it.")).font(.caption).foregroundStyle(CbColor.textMuted)
                }
            }
            ForEach(head.after, id: \.self) { key in
                Button { actions.open(.entry(key)) } label: {
                    LabeledContent(head.waitsFor.contains(key) ? L("Waits for") : L("Waited for")) { Text(name(of: key)).lineLimit(2) }
                }
                .foregroundStyle(CbColor.text)
                .accessibilityIdentifier("board-after-\(key)")
            }
            if !head.tags.isEmpty { field(L("Tags")) { Text(head.tags.joined(separator: ", ")) } }
            if head.pinned {
                field(L("Pinned")) { Text(head.pinnedBy.map { BoardWords.by($0, "by you", "by {name}", boardL) } ?? L("yes")) }
            }
        }
        if !head.refs.isEmpty {
            Section(L("References")) { BoardRefs(refs: head.refs, board: store.board, actions: actions) }
        }
    }

    private func field(_ label: String, @ViewBuilder _ value: () -> some View) -> some View {
        LabeledContent(label) { value().multilineTextAlignment(.trailing) }
    }
    private func name(of key: String) -> String {
        store.board?.entries.first { $0.id == key }.map { "\(key) · \($0.title)" } ?? key
    }
}

// ── Pieces ──────────────────────────────────────────────────────────────────

/// Who and when. The person has a sign of their own: a chat may be called "You".
struct BoardByline: View {
    let who: BoardWho
    let at: Double

    private var symbol: String {
        switch who.kind {
        case .human: "person.fill"
        case .chat: "bubble.left"
        case .system: "gearshape"
        }
    }

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 5) {
            Image(systemName: symbol)
                .font(.caption2)
                .foregroundStyle(who.kind == .human ? Color.accentColor : CbColor.textMuted)
                .accessibilityLabel(who.kind == .chat ? L("Chat") : "")
                .accessibilityHidden(who.kind != .chat)
            Text([BoardWords.name(who, boardL), at > 0 ? locRelative(at) : nil].compactMap { $0 }.joined(separator: " · "))
                .font(.caption)
                .foregroundStyle(CbColor.textMuted)
                .lineLimit(2)
        }
        .accessibilityElement(children: .combine)
    }
}

/// A text others wrote, as Markdown. Both sizes belong together (Chat/AgentMessageCard.swift). The entries and chats it names are links, which
/// `BoardSheet` opens.
struct BoardProse: View {
    let text: String
    var body: some View {
        MarkdownView(source: text)
            .chatFont(.subheadline)
            .environment(\.chatMarkdownBaseSize, 15)
    }
}

/// References as rows, by name (`Board.label`): what leads somewhere is a button; a path outside this chat's project and an entry that is not
/// on this board stay text.
struct BoardRefs: View {
    let refs: [String]
    let board: Board?
    let actions: BoardActions

    var body: some View {
        ForEach(Array(refs.enumerated()), id: \.offset) { _, ref in
            let target = BoardTarget(ref)
            if !leads(target, ref) {
                label(ref, target).foregroundStyle(CbColor.textSecondary).textSelection(.enabled)
            } else {
                Button { actions.open(target) } label: { label(ref, target) }
                    .buttonStyle(.borderless)
                    .accessibilityIdentifier("board-ref-\(ref)")
            }
        }
    }

    private func leads(_ target: BoardTarget, _ ref: String) -> Bool {
        switch target {
        case .file: actions.hasFile(ref)
        case .entry(let id): board?.has(id) == true
        case .chat, .url: true
        }
    }
    private func label(_ ref: String, _ target: BoardTarget) -> some View {
        Label {
            // Whole: at an address the host must be readable before one follows it.
            Text(board?.label(of: ref, boardL) ?? ref).font(.footnote).multilineTextAlignment(.leading)
        } icon: {
            Image(systemName: symbol(target)).font(.footnote)
        }
    }
    private func symbol(_ target: BoardTarget) -> String {
        switch target {
        case .entry: "note.text"
        case .chat: "bubble.left"
        case .url: "link"
        case .file: "doc"
        }
    }
}

struct BoardAssigneePicker: View {
    /// Who has it now: also one who cannot be chosen any more (in the archive).
    let current: BoardWho?
    let members: [BoardMember]
    let address: String
    let choose: (String) -> Void

    var body: some View {
        let choices = BoardChoice.all(members, boardL)
        Picker(L("Assignee"), selection: Binding(get: { address }, set: { if $0 != address { choose($0) } })) {
            Text(L("Nobody")).tag("")
            Text(L("You")).tag("human")
            ForEach(choices.filter { !$0.archived }) { Text($0.row).tag($0.address) }
            if let current, current.kind == .chat, !members.contains(where: { !$0.archived && $0.address == current.address }) {
                Text(BoardChoice.label(current, choices, boardL)).tag(current.address)
            }
        }
        .labelsHidden()
        .accessibilityIdentifier("board-assignee")
    }
}

private struct BoardReplyRow: View {
    let reply: BoardReply
    let board: Board?
    let actions: BoardActions
    let writable: Bool
    let busy: Bool
    let edit: () -> Void
    let delete: () -> Void
    let restore: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                BoardByline(who: reply.author, at: reply.at)
                if let state = ReportWords.word(raw: reply.state) { Text(L(state.word)).font(.caption).foregroundStyle(state.color) }
                Spacer(minLength: 0)
                if writable, !reply.deleted {
                    BoardMore(identifier: "board-reply-more-\(reply.n)") {
                        Button(L("Edit"), systemImage: "pencil", action: edit)
                        Button(L("Delete"), systemImage: "trash", role: .destructive, action: delete)
                    }
                    .disabled(busy)
                }
            }
            if reply.deleted {
                HStack {
                    Text(L("Reply deleted")).font(.footnote).foregroundStyle(CbColor.textMuted)
                    Spacer(minLength: 0)
                    if writable {
                        Button(L("Restore"), action: restore)
                            .font(.footnote)
                            .buttonStyle(.borderless)
                            .disabled(busy)
                            .accessibilityIdentifier("board-reply-restore-\(reply.n)")
                    }
                }
            } else {
                if !reply.mentions.isEmpty {
                    Text(L("To: {names}", ["names": BoardWords.names(reply.mentions, boardL)])).font(.caption).foregroundStyle(CbColor.textMuted)
                }
                BoardProse(text: reply.text)
                if reply.author.kind == .human, !reply.humanWords {
                    Text(L("A chat has changed this text, it no longer counts as your words.")).font(.caption).foregroundStyle(CbColor.textMuted)
                } else if reply.changed {
                    Text(L("edited")).font(.caption).foregroundStyle(CbColor.textMuted)
                }
                if !reply.refs.isEmpty { BoardRefs(refs: reply.refs, board: board, actions: actions) }
                if let earlier = reply.earlier {
                    BoardThen(label: L("Answers an earlier wording"), title: earlier.title, text: earlier.text, id: "\(reply.n)")
                }
                ForEach(reply.earlierReplies, id: \.n) { then in
                    BoardThen(label: L("Reply {n} read differently then", ["n": then.n]), title: "", text: then.text, id: "\(reply.n)-\(then.n)")
                }
            }
        }
        .padding(.vertical, 2)
    }
}

/// What stood there when a reply was given, folded away: today it reads differently.
private struct BoardThen: View {
    let label: String
    let title: String
    let text: String
    let id: String
    @State private var open = false

    var body: some View {
        Button { open.toggle() } label: {
            HStack(spacing: 6) {
                Image(systemName: "chevron.right")
                    .font(.caption2.weight(.semibold))
                    .rotationEffect(.degrees(open ? 90 : 0))
                    .accessibilityHidden(true)
                Text(label).font(.caption).multilineTextAlignment(.leading)
            }
            .foregroundStyle(CbColor.textMuted)
            .frame(minHeight: 28)
            .contentShape(Rectangle())
        }
        .buttonStyle(.borderless)
        .accessibilityValue(open ? L("expanded") : L("collapsed"))
        .accessibilityIdentifier("board-reply-earlier-\(id)")
        if open {
            VStack(alignment: .leading, spacing: 4) {
                if !title.isEmpty { Text(title).font(.footnote.weight(.medium)) }
                if !text.isEmpty { Text(text).font(.footnote) }
            }
            .foregroundStyle(CbColor.textSecondary)
            .textSelection(.enabled)
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("board-reply-wording-\(id)")
        }
    }
}

/// Whom a text calls on: each a chip that can be taken away. Chosen from the list of the tree, so an address is sent and never a guess from
/// the text. Not the person: nothing they do wakes themselves.
struct BoardMentions: View {
    @Binding var mentions: [String]
    let members: [BoardMember]

    var body: some View {
        if !mentions.isEmpty {
            let choices = BoardChoice.all(members, boardL)
            ChipFlow {
                ForEach(mentions, id: \.self) { address in
                    Button { mentions.removeAll { $0 == address } } label: {
                        HStack(spacing: 4) {
                            Text("@" + (choices.first { $0.address == address }?.label ?? L("A chat that left the tree"))).lineLimit(1)
                            Image(systemName: "xmark").font(.symbol(9, weight: .semibold)).foregroundStyle(CbColor.textMuted)
                        }
                        .font(.caption)
                        .padding(.horizontal, 9)
                        .padding(.vertical, 5)
                        .background(.cbElevated, in: Capsule())
                        .contentShape(Capsule())
                    }
                    .buttonStyle(.plain)
                    .accessibilityHint(L("Removes the mention"))
                    .accessibilityIdentifier("board-mention-\(address)")
                }
            }
        }
    }

    @ViewBuilder
    static func choices(_ mentions: Binding<[String]>, _ members: [BoardMember]) -> some View {
        ForEach(BoardChoice.all(members, boardL).filter { !$0.archived && !mentions.wrappedValue.contains($0.address) }) { choice in
            Button(choice.row) { mentions.wrappedValue.append(choice.address) }
        }
    }
}

// ── The answer ──────────────────────────────────────────────────────────────

/// The field for a reply. What was typed stays until the server has it, also over closing the sheet and changing the chat.
private struct BoardReplyBar: View {
    @ObservedObject var store: BoardStore
    let board: Board
    let entry: BoardEntry
    @StateObject private var told = Told()
    @State private var draft: BoardReplyDraft
    @State private var busy = false
    /// The answer just sent did not settle every question. Said here and not on top of the page, which may be out of sight.
    @State private var left = false
    @FocusState private var typing: Bool

    init(store: BoardStore, board: Board, entry: BoardEntry) {
        self.store = store
        self.board = board
        self.entry = entry
        _draft = State(initialValue: store.drafts.read(board.rootId, .reply(entry.id)) ?? BoardReplyDraft())
    }

    private var way: BoardAnswerWay { BoardAnswerWay(entry, mentions: draft.mentions, members: board.members, readAt: draft.readAt(entry)) }
    private var length: Int { BoardText.length(draft.text) }
    private var locked: Bool { busy || length == 0 || length > board.limits.reply || !way.blocked.isEmpty }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            ToldLine(told: told)
            goesTo
            BoardMentions(mentions: $draft.mentions, members: board.members).disabled(busy)
            HStack(alignment: .bottom, spacing: 8) {
                Menu { BoardMentions.choices($draft.mentions, board.members) } label: {
                    Image(systemName: "at").font(.symbol(17)).frame(width: 34, height: 36).contentShape(Rectangle())
                }
                .foregroundStyle(CbColor.textSecondary)
                .disabled(busy)
                .accessibilityLabel(L("Mention a chat"))
                .accessibilityIdentifier("board-reply-mention")
                TextField(L("Reply"), text: Binding(get: { draft.text }, set: { draft.type($0, at: entry) }), axis: .vertical)
                    .font(.subheadline)
                    .lineLimit(1...5)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 8)
                    .background(.cbElevated, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
                    .disabled(busy)
                    .focused($typing)
                    .accessibilityIdentifier("board-reply-field")
                Button(action: send) {
                    Image(systemName: "arrow.up")
                        .font(.symbol(14, weight: .semibold))
                        .foregroundStyle(CbColor.primaryButtonText)
                        .frame(width: 34, height: 34)
                        .background(CbColor.primaryButton, in: Circle())
                }
                .buttonStyle(.plain)
                .disabled(locked)
                .opacity(locked ? 0.4 : 1)
                .accessibilityLabel(L("Send"))
                .accessibilityIdentifier("board-reply-send")
            }
            if length > board.limits.reply { BoardCount(length: length, max: board.limits.reply) }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
        .background(.bar)
        .onChange(of: draft) { store.drafts.keep(draft.isTouched ? draft : nil, board.rootId, .reply(entry.id)) }
    }

    /// Said before it is sent: who hears it.
    @ViewBuilder
    private var goesTo: some View {
        let way = way, choices = BoardChoice.all(board.members, boardL)
        VStack(alignment: .leading, spacing: 2) {
            if !way.later.isEmpty {
                open(L("While you were writing there came a question from {names}. Your answer leaves it open.", ["names": BoardChoice.labels(way.later, choices, boardL)])) {
                    draft.version = entry.head.version
                }
            } else if left, length == 0, !entry.asks.isEmpty {
                open(L("Still open is what {names} asked while you were writing.", ["names": BoardChoice.labels(entry.asks.map(\.who), choices, boardL)])) { typing = true }
            }
            Text(way.to.isEmpty ? L("Wakes nobody") : L("Goes to: {names}", ["names": BoardChoice.labels(way.to, choices, boardL)]))
                .lineLimit(3)
                .accessibilityIdentifier("board-reply-to")
            if !way.blocked.isEmpty {
                Text(L("Cannot be reached: {names}. Take the @ out to send.", ["names": BoardChoice.labels(way.blocked, choices, boardL)]))
                    .foregroundStyle(CbColor.text)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("board-reply-blocked")
            }
            if !way.unreachable.isEmpty {
                Text(L("In the archive and not reached: {names}", ["names": BoardChoice.labels(way.unreachable, choices, boardL)])).lineLimit(2).accessibilityIdentifier("board-reply-unreachable")
            }
            if let assignee = way.assignee {
                Button { draft.mentions.append(assignee.address) } label: {
                    Text(L("Also wake {name}", ["name": BoardChoice.label(assignee, choices, boardL)])).lineLimit(2).multilineTextAlignment(.leading).frame(minHeight: 30).contentShape(Rectangle())
                }
                    .buttonStyle(.borderless)
                    .foregroundStyle(.tint)
                    .disabled(busy)
                    .accessibilityIdentifier("board-reply-wake")
            }
        }
        .font(.caption)
        .foregroundStyle(CbColor.textMuted)
    }

    /// A question this answer does not settle, and the way to answer it, too: what is typed from now on, or as it stands, answers it.
    @ViewBuilder
    private func open(_ said: String, _ too: @escaping () -> Void) -> some View {
        Text(said).foregroundStyle(CbColor.text).fixedSize(horizontal: false, vertical: true).accessibilityIdentifier("board-reply-open")
        Button(action: too) { Text(L("Answer it too")).frame(minHeight: 30).contentShape(Rectangle()) }
            .buttonStyle(.borderless)
            .foregroundStyle(.tint)
            .disabled(busy)
            .accessibilityIdentifier("board-reply-too")
    }

    private func send() {
        // The answer and who was woken lie under the keyboard. Before the field is locked: a locked one does not let go of it.
        typing = false
        hideKeyboard()
        busy = true
        Task {
            let sent = draft
            left = false
            if await told.send({ left = try await store.answer(sent, at: entry) }) {
                draft = BoardReplyDraft()
                store.drafts.keep(BoardReplyDraft?.none, board.rootId, .reply(entry.id))
            }
            busy = false
        }
    }
}

/// "n of max characters", red over the limit.
struct BoardCount: View {
    let length: Int
    let max: Int
    var body: some View {
        Text(L("{n} of {max} characters", ["n": length.formatted(), "max": max.formatted()]))
            .font(.caption)
            .foregroundStyle(length > max ? Color.red : CbColor.textMuted)
    }
}

// ── Versions ────────────────────────────────────────────────────────────────

/// Every wording and what else happened, the newest first. An earlier wording comes back as a new version, so nothing is lost by it.
struct BoardVersionsPage: View {
    let id: String
    @ObservedObject var store: BoardStore
    @StateObject private var told = Told()
    @State private var history: BoardHistory?
    @State private var first = FirstLoad()
    @State private var stale = ""
    @State private var busy = false

    var body: some View {
        Group {
            if let history {
                CbList {
                    if !stale.isEmpty { CbUnread(reason: stale) { await load() }.listRowBackground(Color.clear) }
                    ForEach(Array(history.rows.enumerated()), id: \.offset) { _, row in
                        switch row {
                        case .wording(let version, let now): wording(version, now: now)
                        case .event(let event): self.event(event)
                        }
                    }
                }
            } else {
                CbUnread(reason: first.unread ?? "") { await load() }.padding().frame(maxHeight: .infinity)
            }
        }
        .toldAbove(told)
        .navigationTitle(L("Versions"))
        .navigationBarTitleDisplayMode(.inline)
        // A reply raises no version of the entry, but the one of the board.
        .task(id: store.board?.version) { await load() }
        .task { await store.enter(id) }
        .onDisappear { store.leave(id) }
    }

    private func event(_ event: BoardHistory.Event) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            BoardByline(who: event.by, at: event.at)
            Text(BoardWords.event(event, boardL)).font(.footnote).foregroundStyle(CbColor.textSecondary)
        }
    }

    private func wording(_ v: BoardHistory.Version, now: Bool) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            BoardByline(who: v.by, at: v.at)
            if let n = v.replyN { Text(L("Reply {n}", ["n": n])).font(.caption).foregroundStyle(CbColor.textMuted) }
            if let title = v.title, !title.isEmpty { Text(title).font(.subheadline.weight(.medium)) }
            if !v.text.isEmpty { BoardProse(text: v.text) }
            if let n = v.replyN, store.pages[id]?.entry?.replies.contains(where: { $0.n == n && $0.deleted }) == true {
                Text(L("Reply deleted")).font(.caption).foregroundStyle(CbColor.textMuted)
            } else if now {
                Text(L("Applies now")).font(.caption).foregroundStyle(CbColor.textMuted)
            } else if store.writable, !store.isInTrash(id), let entry = store.pages[id]?.entry, canReturn(v, entry) {
                Button(L("Restore this wording")) { bringBack(v, entry) }
                    .font(.footnote)
                    .multilineTextAlignment(.leading)
                    .buttonStyle(.borderless)
                    .disabled(busy)
                    .accessibilityIdentifier("board-version-\(v.version)")
            }
        }
        .padding(.vertical, 2)
    }

    /// A deleted reply comes back on the entry's page, with the text it had last.
    private func canReturn(_ v: BoardHistory.Version, _ entry: BoardEntry) -> Bool {
        v.replyN == nil || entry.replies.contains { $0.n == v.replyN && !$0.deleted }
    }

    private func bringBack(_ v: BoardHistory.Version, _ entry: BoardEntry) {
        busy = true
        Task {
            await told.send {
                if let n = v.replyN { try await store.restore(reply: n, of: id, wording: v.version) } else { try await store.restore(wording: v.version, of: entry) }
            }
            await load()
            busy = false
        }
    }

    private func load() async {
        first.begin()
        do {
            history = try await store.history(of: id)
            first.read()
            stale = ""
        } catch {
            stale = first.failed(error) ?? stale
        }
    }
}
