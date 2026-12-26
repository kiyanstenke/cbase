import SwiftUI

// Writing on the board: a new entry, the change of one, the change of a reply. Only what differs from the state the form was begun on is
// sent, but whoever says that title and text count as their words sends both as they stand here. If somebody changed the entry meanwhile, or
// asked something that "done" would end unread, that stands above the form and the person decides: "Load new version" or "Save
// mine", which puts only their own changes on top of the new state. What was typed is kept until it is sent or discarded: closing the sheet
// loses nothing.

enum BoardFormRequest: Identifiable {
    case new, change(BoardEntry), changeReply(BoardEntry, BoardReply)
    var id: String {
        switch self {
        case .new: "new"
        case .change(let entry): entry.id
        case .changeReply(let entry, let reply): "\(entry.id)/\(reply.n)"
        }
    }
}

struct BoardFormSheet: View {
    @ObservedObject var store: BoardStore
    /// `nil` = a new one.
    let entry: BoardEntry?
    let saved: (String) -> Void
    @Environment(\.dismiss) private var dismiss
    /// The tree this was begun in.
    private let rootId: String?
    @State private var draft: BoardDraft
    /// The entry as it stands now, while the person has not decided yet; `said`: the server's sentence, empty if it was not asked.
    @State private var conflict: (now: BoardEntry, said: String)?
    @State private var error = ""
    @State private var busy = false
    @State private var discarding = false

    init(store: BoardStore, entry: BoardEntry?, saved: @escaping (String) -> Void) {
        self.store = store
        self.entry = entry
        self.saved = saved
        rootId = store.board?.rootId
        let fresh = entry.map(BoardDraft.init) ?? BoardDraft()
        var draft: BoardDraft = store.board.flatMap { store.drafts.read($0.rootId, Self.place(entry)) } ?? fresh
        // Typed on an earlier state: the question comes now and not only when it is sent.
        if let entry, draft.version != entry.head.version {
            if draft.needsDecision(on: entry) { _conflict = State(initialValue: (entry, "")) } else { draft = draft.rebased(on: entry) }
        }
        _draft = State(initialValue: draft)
    }

    private static func place(_ entry: BoardEntry?) -> BoardDrafts.Place { entry.map { .change($0.id) } ?? .new }
    private var limits: BoardLimits { store.board?.limits ?? BoardLimits() }
    private var members: [BoardMember] { store.board?.members ?? [] }

    var body: some View {
        let tooMuch = draft.form.tooMuch(limits)
        NavigationStack {
            CbForm {
                Group {
                    wording(tooMuch)
                    task(tooMuch)
                    rest(tooMuch)
                }
                .disabled(busy)
                if draft.isTouched {
                    Button(L("Discard draft"), role: .destructive) { discarding = true }
                        .disabled(busy)
                        .accessibilityIdentifier("board-form-discard")
                }
            }
            .safeAreaInset(edge: .top, spacing: 0) { question }
            .navigationTitle(entry == nil ? L("New entry") : L("Edit entry"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                SheetClose(identifier: "board-form-close", locked: busy) { dismiss() }
                ToolbarItem(placement: .confirmationAction) {
                    Button(busy ? L("Saving…") : L("Save")) { Task { await save() } }
                        .disabled(busy || conflict != nil || !tooMuch.isEmpty || BoardText.trimmed(draft.form.title).isEmpty)
                        .accessibilityIdentifier("board-form-save")
                }
            }
            .confirmationDialog(L("Discard draft?"), isPresented: $discarding, titleVisibility: .visible) {
                Button(L("Discard draft"), role: .destructive) { keep(nil); dismiss() }
            }
        }
        // Closing keeps the draft; only a change on its way must not lose its form.
        .interactiveDismissDisabled(busy)
        .onChange(of: draft) { keep(draft.isTouched ? draft : nil) }
    }

    // MARK: Fields

    private func wording(_ tooMuch: [BoardForm.Field]) -> some View {
        Section {
            TextField(L("Title"), text: $draft.form.title, axis: .vertical)
                .lineLimit(1...3)
                .onChange(of: draft.form.title) { _, new in if new.contains(where: \.isNewline) { draft.form.title = new.split(whereSeparator: \.isNewline).joined(separator: " ") } }
                .accessibilityIdentifier("board-form-title")
            TextField(L("Text (Markdown)"), text: $draft.form.text, axis: .vertical)
                .lineLimit(5...14)
                .accessibilityIdentifier("board-form-text")
            // A wording of somebody else stays theirs, also after a correction.
            if let entry, !entry.head.humanWords {
                Toggle(L("This version counts as my words"), isOn: $draft.form.ownWords).accessibilityIdentifier("board-form-own")
            }
        } footer: {
            VStack(alignment: .leading, spacing: 4) {
                if tooMuch.contains(.title) { BoardCount(length: BoardText.length(draft.form.title), max: limits.title) }
                if tooMuch.contains(.text) { BoardCount(length: BoardText.length(draft.form.text), max: limits.text) }
                if let entry, !entry.head.humanWords { Text(L("Without it, chats read the text as a chat's, last changed by you.")) }
            }
        }
    }

    private func task(_ tooMuch: [BoardForm.Field]) -> some View {
        Section {
            Picker(L("Status"), selection: $draft.form.status) {
                // A status cannot be taken away again.
                if draft.base.status == nil { Text(L("No task")).tag(BoardStatus?.none) }
                ForEach(BoardStatus.allCases, id: \.self) { Text(L(BoardWords.status($0).word)).tag(Optional($0)) }
            }
            .accessibilityIdentifier("board-form-status")
            LabeledContent(L("Assignee")) {
                BoardAssigneePicker(current: entry?.head.assignee, members: members, address: draft.form.assignee) { draft.form.assign($0) }
            }
            let tasks = BoardList.prerequisites(for: entry?.id, in: store.board?.entries ?? [])
            if !tasks.isEmpty || !draft.form.after.isEmpty {
                NavigationLink {
                    BoardPrerequisites(tasks: tasks, chosen: $draft.form.after)
                } label: {
                    LabeledContent(L("Waits for")) { Text(draft.form.after.isEmpty ? L("Nothing") : draft.form.after.joined(separator: ", ")) }
                }
                .accessibilityIdentifier("board-form-after")
            }
        } footer: {
            if tooMuch.contains(.after) { Text(L("At most {n}.", ["n": limits.after])).foregroundStyle(.red) }
        }
    }

    @ViewBuilder
    private func rest(_ tooMuch: [BoardForm.Field]) -> some View {
        Section {
            Toggle(L("Pinned"), isOn: $draft.form.pinned).accessibilityIdentifier("board-form-pinned")
        } footer: {
            Text(L("Every chat of the tree gets a pinned entry in full. Rules belong there."))
        }
        Section {
            items($draft.form.tags)
            TextField(L("Add tag"), text: $draft.form.newTag)
                .textInputAutocapitalization(.never)
                .onSubmit { draft.form.addTags() }
                .accessibilityIdentifier("board-form-tag")
        } header: {
            Text(L("Tags"))
        } footer: {
            if tooMuch.contains(.tags) { Text(L("At most {n}, each with at most {max} characters.", ["n": limits.tags, "max": limits.tag])).foregroundStyle(.red) }
        }
        Section {
            items($draft.form.refs)
            TextField(L("Add path, address or entry"), text: $draft.form.newRef)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .onSubmit { draft.form.addRefs() }
                .accessibilityIdentifier("board-form-ref")
        } header: {
            Text(L("References"))
        } footer: {
            if tooMuch.contains(.refs) { Text(L("At most {n}, each with at most {max} characters.", ["n": limits.refs, "max": limits.ref])).foregroundStyle(.red) }
        }
        Section {
            BoardMentions(mentions: $draft.form.mentions, members: members)
            Menu(L("Mention a chat")) { BoardMentions.choices($draft.form.mentions, members) }
                .accessibilityIdentifier("board-form-mention")
        } footer: {
            Text(L("Whom you mention is woken when you save."))
        }
    }

    private func items(_ list: Binding<[String]>) -> some View {
        ForEach(list.wrappedValue, id: \.self) { item in
            HStack {
                Text(item).font(.subheadline).frame(maxWidth: .infinity, alignment: .leading)
                Button { list.wrappedValue.removeAll { $0 == item } } label: {
                    Image(systemName: "xmark").font(.symbol(11, weight: .semibold)).foregroundStyle(CbColor.textMuted).frame(width: 32, height: 28).contentShape(Rectangle())
                }
                .buttonStyle(.borderless)
                .accessibilityLabel(L("Remove {name}", ["name": item]))
            }
        }
    }

    // MARK: Saving

    /// Above the form and not in it: whoever has scrolled down would not see it.
    @ViewBuilder
    private var question: some View {
        if let conflict {
            BoardConflict(now: conflict.now, said: conflict.said, draft: draft, busy: busy) {
                draft = BoardDraft(conflict.now)
                self.conflict = nil
                error = ""
            } mine: {
                draft = draft.rebased(on: conflict.now)
                self.conflict = nil
                Task { await save() }
            }
        } else if !error.isEmpty {
            InlineError(message: error)
                .accessibilityIdentifier("board-form-error")
                .background(CbColor.ground, in: RoundedRectangle(cornerRadius: 11))
                .padding(.horizontal, 16)
                .padding(.bottom, 8)
        }
    }

    private func save() async {
        busy = true
        error = ""
        do {
            switch try await store.save(draft, to: entry?.id, in: rootId) {
            case .saved(let written):
                keep(nil)
                dismiss()
                saved(written.entry.id)
            case .unchanged:
                keep(nil)
                dismiss()
            case .conflict(let now, let said):
                conflict = (now, said)
            }
        } catch {
            self.error = error.localizedDescription
        }
        busy = false
    }

    private func keep(_ draft: BoardDraft?) {
        guard let rootId else { return }
        store.drafts.keep(draft, rootId, Self.place(entry))
    }
}

/// Somebody was faster. What only they changed stays in both cases; "Save mine" writes over what both changed, so that is named.
private struct BoardConflict: View {
    let now: BoardEntry
    let said: String
    let draft: BoardDraft
    let busy: Bool
    let load: () -> Void
    let mine: () -> Void

    private func words(_ fields: [BoardForm.Field]) -> String { fields.map { L($0.rawValue) }.joined(separator: ", ") }

    var body: some View {
        let (theirs, both) = draft.changedMeanwhile(now)
        VStack(alignment: .leading, spacing: 8) {
            VStack(alignment: .leading, spacing: 4) {
                Text(said.isEmpty ? L("This entry was changed meanwhile.") : said).font(.subheadline.weight(.medium))
                ForEach(Array(now.questions(after: draft.version).enumerated()), id: \.offset) { _, question in
                    Text(L("Question from {name}: {text}", ["name": BoardWords.name(question.who, boardL), "text": question.text.isEmpty ? now.head.title : question.text]))
                        .font(.footnote)
                        .lineLimit(4)
                }
                if !theirs.isEmpty { Text(L("Changed: {what}", ["what": words(theirs)])).font(.footnote) }
                if !both.isEmpty { Text(L("Saving yours writes over this: {what}", ["what": words(both)])).font(.footnote) }
                // Before it is written over, one has read it.
                if both.contains(.title) { Text(L("Now: {text}", ["text": now.head.title])).font(.footnote).lineLimit(2) }
                if both.contains(.text), !now.text.isEmpty { Text(L("Now: {text}", ["text": now.text])).font(.footnote).lineLimit(4) }
            }
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("board-conflict")
            BoardConflictButtons(busy: busy, load: load, mine: mine)
        }
        .modifier(BoardConflictCard())
    }
}

private struct BoardConflictButtons: View {
    let busy: Bool
    let load: () -> Void
    let mine: () -> Void

    var body: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 8) { buttons }
            VStack(alignment: .leading, spacing: 8) { buttons }
        }
        .disabled(busy)
    }
    @ViewBuilder private var buttons: some View {
        PillButton(title: L("Load new version##board"), action: load).accessibilityIdentifier("board-conflict-load")
        PillButton(title: L("Save mine"), prominent: true, action: mine).accessibilityIdentifier("board-conflict-mine")
    }
}

private struct BoardConflictCard: ViewModifier {
    func body(content: Content) -> some View {
        content
            .foregroundStyle(CbColor.text)
            // Whole, however large the text is: what "Save mine" writes over must not end in "…". The keyboard makes room for it.
            .fixedSize(horizontal: false, vertical: true)
            .dynamicTypeSize(...DynamicTypeSize.accessibility2)
            .onAppear(perform: hideKeyboard)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(12)
            .background(Color.orange.opacity(0.12), in: RoundedRectangle(cornerRadius: 11))
            // The form scrolls through under it.
            .background(CbColor.ground, in: RoundedRectangle(cornerRadius: 11))
            .padding(.horizontal, 16)
            .padding(.bottom, 8)
    }
}

/// The tasks an entry waits for, several at once.
private struct BoardPrerequisites: View {
    let tasks: [BoardHead]
    @Binding var chosen: [String]

    var body: some View {
        CbList {
            ForEach(tasks) { task in
                let on = chosen.contains(task.id)
                Button { if on { chosen.removeAll { $0 == task.id } } else { chosen.append(task.id) } } label: {
                    HStack(spacing: 10) {
                        BoardRowView(entry: task)
                        Image(systemName: "checkmark").font(.footnote.weight(.semibold)).foregroundStyle(.tint).opacity(on ? 1 : 0).accessibilityHidden(true)
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.borderless)
                .accessibilityAddTraits(on ? .isSelected : [])
                .accessibilityIdentifier("board-prerequisite-\(task.id)")
            }
        }
        .navigationTitle(L("Waits for"))
        .navigationBarTitleDisplayMode(.inline)
    }
}

// ── A reply ─────────────────────────────────────────────────────────────────

struct BoardReplyFormSheet: View {
    @ObservedObject var store: BoardStore
    let entry: BoardEntry
    let reply: BoardReply
    private let rootId: String?
    @Environment(\.dismiss) private var dismiss
    @State private var draft: BoardReplyDraft
    @State private var conflict: BoardReply?
    @State private var error = ""
    @State private var busy = false

    init(store: BoardStore, entry: BoardEntry, reply: BoardReply) {
        self.store = store
        self.entry = entry
        self.reply = reply
        rootId = store.board?.rootId
        let draft: BoardReplyDraft = store.board.flatMap { store.drafts.read($0.rootId, .changeReply(entry.id, reply.n)) } ?? BoardReplyDraft(reply)
        _draft = State(initialValue: draft)
        if draft.isOvertaken(by: reply) { _conflict = State(initialValue: reply) }
    }

    private var max: Int { store.board?.limits.reply ?? BoardLimits().reply }
    /// As the page has it: it is read again while this form is open.
    private var now: BoardReply? { store.pages[entry.id]?.entry?.replies.first { $0.n == reply.n } }

    var body: some View {
        let length = BoardText.length(draft.text)
        NavigationStack {
            CbForm {
                Section {
                    TextField(L("Reply"), text: $draft.text, axis: .vertical)
                        .lineLimit(6...16)
                        .disabled(busy)
                        .accessibilityIdentifier("board-reply-form-text")
                } footer: {
                    if length > max { BoardCount(length: length, max: max) }
                }
                if draft.isTouched {
                    Button(L("Discard draft"), role: .destructive) { keep(nil); dismiss() }
                        .disabled(busy)
                        .accessibilityIdentifier("board-reply-form-discard")
                }
            }
            .safeAreaInset(edge: .top, spacing: 0) { question }
            .navigationTitle(L("Edit reply"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                SheetClose(identifier: "board-reply-form-close", locked: busy) { dismiss() }
                ToolbarItem(placement: .confirmationAction) {
                    Button(busy ? L("Saving…") : L("Save")) { Task { await save() } }
                        .disabled(busy || conflict != nil || length == 0 || length > max)
                        .accessibilityIdentifier("board-reply-form-save")
                }
            }
        }
        .interactiveDismissDisabled(busy)
        .onChange(of: draft) { keep(draft.isTouched ? draft : nil) }
        .onChange(of: now) {
            guard !busy, let now, draft.isOvertaken(by: now) else { return }
            if draft.isTouched || now.deleted { conflict = now } else { draft = BoardReplyDraft(now) }
        }
    }

    @ViewBuilder
    private var question: some View {
        if let conflict {
            VStack(alignment: .leading, spacing: 8) {
                Text(conflict.deleted ? L("This reply was deleted meanwhile.") : L("This reply was changed meanwhile. It says now:")).font(.subheadline.weight(.medium))
                if !conflict.deleted { Text(conflict.text).font(.footnote).lineLimit(6).accessibilityIdentifier("board-reply-conflict") }
                if !conflict.deleted {
                    BoardConflictButtons(busy: busy) {
                        draft = BoardReplyDraft(conflict)
                        self.conflict = nil
                    } mine: {
                        draft.version = conflict.version
                        draft.base = conflict.text
                        self.conflict = nil
                        Task { await save() }
                    }
                }
            }
            .modifier(BoardConflictCard())
        } else if !error.isEmpty {
            InlineError(message: error)
                .accessibilityIdentifier("board-reply-form-error")
                .background(CbColor.ground, in: RoundedRectangle(cornerRadius: 11))
                .padding(.horizontal, 16)
                .padding(.bottom, 8)
        }
    }

    private func save() async {
        guard BoardText.trimmed(draft.text) != draft.base else { keep(nil); return dismiss() }
        busy = true
        error = ""
        do {
            if try await store.change(reply: reply.n, to: draft, of: entry, in: rootId) {
                keep(nil)
                dismiss()
            } else if let now {
                conflict = now
            } else {
                error = L("This reply was deleted meanwhile.")
            }
        } catch {
            self.error = error.localizedDescription
        }
        busy = false
    }

    private func keep(_ draft: BoardReplyDraft?) {
        guard let rootId else { return }
        store.drafts.keep(draft, rootId, .changeReply(entry.id, reply.n))
    }
}
