import SwiftUI

// The section "Child chats" of the agenda sheet, counterpart of `web/src/components/chat/ChatTreePanel.tsx`: the whole tree of the open
// chat, the same in every chat of it. One row per member, indented like the chat list (`ChatTree`): title, state as one word, below it
// what it reported last (two lines, the whole text and its references behind "Show more"). A tap opens the chat. Below the rows the role
// of the OPEN chat, the only thing here a person changes: it stands in that chat's instructions.

extension StateWord {
    var color: Color {
        switch tone {
        case .quiet: return CbColor.textMuted
        case .accent: return .accentColor
        case .warning: return .orange
        case .error: return .red
        }
    }
}

/// The sign of a child chat's reported state on its row in the chat lists: its shape says it without the colour. VoiceOver reads word and
/// text; the whole text stands in the section "Child chats".
struct ReportSign: View {
    let report: ChatReport

    private static let nameMax = 200

    private var symbol: String {
        switch report.state {
        case .blocked: return "minus.circle"
        case .question: return "questionmark.circle"
        case .error: return "exclamationmark.circle"
        default: return "checkmark"
        }
    }

    var body: some View {
        let state = ReportWords.word(report.state)
        let text = report.text.count > Self.nameMax ? report.text.prefix(Self.nameMax) + " …" : report.text
        Image(systemName: symbol)
            .font(.symbol(11, weight: .semibold))
            .foregroundStyle(state.color)
            .accessibilityLabel(text.isEmpty ? L(state.word) : "\(L(state.word)): \(text)")
    }
}

/// Reads the tree while the sheet is open: at the start, with every load of the chat list, and when a member starts or ends a run.
/// Draws nothing.
struct ChatFamilyReader: View {
    @EnvironmentObject private var state: AppState
    @ObservedObject var list: WorkspaceChatsViewModel
    let family: ChatFamily
    let chat: Chat

    private struct Cause: Equatable { let family: Bool, loads: Int }

    var body: some View {
        let has = ChatFamily.has(chat, in: list.chats)
        Color.clear
            .task(id: Cause(family: has, loads: list.loads)) { await family.read(chat.id, family: has, client: list.client) }
            .onChange(of: state.runningChats) { before, now in
                guard family.members.contains(where: { before.symmetricDifference(now).contains($0.id) }) else { return }
                Task { await family.read(chat.id, family: has, client: list.client) }
            }
    }
}

struct ChatTreeSection: View {
    @ObservedObject var family: ChatFamily
    let chatId: String
    /// An archived chat is read-only: its role is shown, not changed.
    let locked: Bool
    let again: () async -> Void
    let onOpen: (String) -> Void
    let onRole: () -> Void

    private var role: String { family.members.first { $0.id == chatId }?.role ?? "" }

    var body: some View {
        Section(L("Child chats")) {
            if let reason = family.first.unread {
                CbUnread(reason: reason, again: again)
            } else {
                if !family.stale.isEmpty { CbUnread(reason: family.stale, again: again) }
                ForEach(ChatTree.rows(family.members)) { row in
                    let member = ChatTreeMemberRow(member: row.chat, here: row.id == chatId) { onOpen(row.id) }
                        .padding(.leading, CGFloat(row.depth) * ChatTree.indent)
                    // `nil` would not mean "none" but take the list's own ground away.
                    if row.id == chatId { member.listRowBackground(CbGlass.selected) } else { member }
                }
            }
        }
        if family.first.unread == nil, !(locked && role.isEmpty) {
            Section {
                if !role.isEmpty {
                    Text(role)
                        .font(.subheadline)
                        .textSelection(.enabled)
                        .accessibilityIdentifier("chat-role-text")
                }
                if !locked {
                    Button(role.isEmpty ? L("Add role") : L("Edit"), action: onRole)
                        .font(.subheadline)
                        .accessibilityIdentifier("chat-role-edit")
                }
            } header: {
                Text(L("Role of this chat"))
            }
        }
    }
}

private struct ChatTreeMemberRow: View {
    let member: ChatTreeMember
    /// The open chat.
    let here: Bool
    let open: () -> Void

    @State private var whole = false
    /// Heights of the two lines shown and of the whole text: "Show more" stands only where something is hidden.
    @State private var visible: CGFloat = 0
    @State private var full: CGFloat = 0

    var body: some View {
        let state = ReportWords.member(member)
        VStack(alignment: .leading, spacing: 4) {
            Button(action: open) {
                VStack(alignment: .leading, spacing: 2) {
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        Text(member.title.isEmpty ? L("Untitled") : member.title)
                            .font(.subheadline.weight(here ? .semibold : .regular))
                            .foregroundStyle(CbColor.text)
                            .lineLimit(1)
                            .frame(maxWidth: .infinity, alignment: .leading)
                        Text(L(state.word))
                            .font(.caption)
                            .foregroundStyle(state.color)
                            .fixedSize()
                    }
                    if !whole, let report = member.report, !report.text.isEmpty {
                        words(report.text)
                            .lineLimit(2)
                            .onGeometryChange(for: CGFloat.self, of: { $0.size.height }) { visible = $0 }
                            .background(alignment: .top) {
                                words(report.text)
                                    .fixedSize(horizontal: false, vertical: true)
                                    .hidden()
                                    .accessibilityHidden(true)
                                    .onGeometryChange(for: CGFloat.self, of: { $0.size.height }) { full = $0 }
                            }
                    }
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.borderless)
            .accessibilityAddTraits(here ? .isSelected : [])
            .accessibilityIdentifier("chat-tree-member-\(member.id)")
            if let report = member.report {
                // Open it is there to be read and selected: a tap in it does not open the chat.
                if whole {
                    if !report.text.isEmpty {
                        words(BoardLinks.linked(AttributedString(report.text)))
                            .textSelection(.enabled)
                            .accessibilityIdentifier("chat-tree-report-\(member.id)")
                    }
                    if !report.refs.isEmpty {
                        Text(BoardLinks.linked(AttributedString(report.refs.joined(separator: "\n"))))
                            .font(.caption.monospaced())
                            .foregroundStyle(CbColor.textMuted)
                            .textSelection(.enabled)
                            .accessibilityIdentifier("chat-tree-refs-\(member.id)")
                    }
                }
                if whole || full > visible + 1 || !report.refs.isEmpty {
                    Button { whole.toggle() } label: {
                        Text(whole ? L("Show less") : L("Show more"))
                            .font(.caption)
                            .frame(minHeight: 28)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.borderless)
                    .accessibilityIdentifier("chat-tree-more-\(member.id)")
                }
            }
        }
    }

    private func words(_ text: String) -> some View { words(AttributedString(text)) }
    private func words(_ text: AttributedString) -> some View {
        Text(text)
            .font(.caption)
            .foregroundStyle(CbColor.textSecondary)
            .multilineTextAlignment(.leading)
            .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// The role of the open chat as a form. What was typed stays in the field until it is stored; a refusal says its reason below.
struct ChatRoleSheet: View {
    @Environment(\.dismiss) private var dismiss
    let role: String
    let save: (String) async throws -> Void

    @State private var draft: String
    @State private var busy = false
    @State private var error = ""

    init(role: String, save: @escaping (String) async throws -> Void) {
        self.role = role
        self.save = save
        _draft = State(initialValue: role)
    }

    private var text: String { draft.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var tooLong: Bool { text.utf16.count > ReportWords.roleMax }

    var body: some View {
        NavigationStack {
            CbForm {
                Section {
                    TextField(L("For example: You only review, you change no code."), text: $draft, axis: .vertical)
                        .lineLimit(6...16)
                        .disabled(busy)
                        .accessibilityIdentifier("chat-role-field")
                } footer: {
                    Text(L("{n} of {max} characters", ["n": text.utf16.count.formatted(), "max": ReportWords.roleMax.formatted()]))
                        .foregroundStyle(tooLong ? Color.red : CbColor.textMuted)
                }
                if !error.isEmpty {
                    let reason = L("The role was not saved: {error}", ["error": error])
                    Label(reason, systemImage: "exclamationmark.circle")
                        .foregroundStyle(.red)
                        .accessibilityRepresentation { Text(reason) } // without the sign, as InlineError
                        .accessibilityIdentifier("chat-role-error")
                }
            }
            .navigationTitle(L("Role of this chat"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                SheetClose(identifier: "chat-role-close", label: L("Cancel")) { dismiss() }
                ToolbarItem(placement: .confirmationAction) {
                    Button(busy ? L("Saving…") : L("Save")) { Task { await persist() } }
                        .disabled(busy || tooLong)
                        .accessibilityIdentifier("chat-role-save")
                }
            }
        }
        // Typed text does not go with a swipe, only with the ✕.
        .interactiveDismissDisabled(busy || draft != role)
    }

    private func persist() async {
        guard text != role else { return dismiss() }
        busy = true
        error = ""
        do {
            try await save(text)
            dismiss()
        } catch {
            self.error = error.localizedDescription
        }
        busy = false
    }
}
