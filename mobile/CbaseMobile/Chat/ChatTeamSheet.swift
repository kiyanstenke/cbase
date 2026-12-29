import SwiftUI

/// "Add to a team…" in the menu of a chat, the iOS side of `web/src/components/chat/TeamSheet.tsx`: the person puts the chat under another one, with a role and with
/// when its reports wake that chat. The server says which chats are possible and why none is; a chat that is in a team already can go to another one, or only change the two settings.
struct ChatTeamSheet: View {
    @Environment(\.dismiss) private var dismiss
    let chat: Chat
    let projects: [Project]
    let client: APIClient
    let saved: () -> Void

    struct Draft: Equatable { var parentId: String?, role = "", wake = ChatWakeMode.each }
    @State private var team: ChatTeam?
    @State private var older = false
    @State private var unread = ""
    @State private var draft = Draft()
    @State private var query = ""
    @State private var busy = false
    @State private var error = ""

    private var role: String { draft.role.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var unchanged: Bool { draft.parentId == team?.parentId && role == team?.role && draft.wake == team?.wake }
    private var stop: String { older ? L("This server is too old for this. It has to be updated first.") : team?.refusal ?? "" }
    private var editable: Bool { team != nil && stop.isEmpty }
    private var shown: [ChatTeam.Parent] {
        let wanted = query.trimmingCharacters(in: .whitespaces)
        return (team?.chats ?? []).filter { wanted.isEmpty || $0.title.localizedCaseInsensitiveContains(wanted) || name($0.projectId).localizedCaseInsensitiveContains(wanted) }
    }
    private func name(_ projectId: String?) -> String { projects.first { $0.id == projectId }?.name ?? "" }

    var body: some View {
        NavigationStack {
            CbForm {
                if !unread.isEmpty {
                    Section {
                        plain(L("Could not be loaded: {error}", ["error": unread])).foregroundStyle(.red)
                        Button(L("Try again")) { Task { await load() } }
                    }
                } else if !stop.isEmpty {
                    plain(stop).foregroundStyle(CbColor.textSecondary).accessibilityIdentifier("chat-team-refusal")
                } else if editable {
                    form
                } else {
                    ProgressView().frame(maxWidth: .infinity)
                }
            }
            .navigationTitle(chat.wakeMode == nil ? L("Add to a team") : L("Change the team"))
            .navigationBarTitleDisplayMode(.inline)
            .cbEditorClose(draft, ready: editable, identifier: "chat-team-close", locked: busy)
            .toolbar {
                if editable {
                    ToolbarItem(placement: .confirmationAction) {
                        Button(busy ? L("Saving…") : team?.parentId == nil ? L("Add") : L("Save")) { Task { await save() } }
                            .disabled(busy || draft.parentId == nil || unchanged || role.utf16.count > ReportWords.roleMax)
                            .accessibilityIdentifier("chat-team-save")
                    }
                }
            }
        }
        .task { await load() }
    }

    @ViewBuilder
    private var form: some View {
        if !error.isEmpty { plain(error).foregroundStyle(.red).accessibilityIdentifier("chat-team-error") }
        Section {
            CbSearch(placeholder: L("Search chats…"), text: $query, identifier: "chat-team-search")
            ForEach(shown) { row($0) }
            if shown.isEmpty {
                Text(query.isEmpty ? L("There is no other chat it could go under.") : L("No matches")).foregroundStyle(CbColor.textMuted)
            }
        } header: {
            Text(L("Parent chat"))
        } footer: {
            Text(L("The chat goes under another one and reports to it. It keeps its history, model, permissions and project, and brings its child chats."))
        }
        settings
    }

    private func row(_ parent: ChatTeam.Parent) -> some View {
        let chosen = draft.parentId == parent.id
        let project = name(parent.projectId)
        return Button { draft.parentId = parent.id } label: {
            HStack(spacing: 10) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(parent.title.isEmpty ? L("New chat") : parent.title).foregroundStyle(CbColor.text).lineLimit(2)
                    if !project.isEmpty { Text(project).font(.caption).foregroundStyle(CbColor.textMuted) }
                }
                Spacer(minLength: 0)
                if chosen { Image(systemName: "checkmark").foregroundStyle(CbColor.textSecondary) }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(chosen ? .isSelected : [])
        .accessibilityIdentifier("chat-team-parent-\(parent.id)")
    }

    @ViewBuilder
    private var settings: some View {
        Section(L("Role (optional)")) {
            TextField(L("For example: You only review, you change no code."), text: $draft.role, axis: .vertical)
                .lineLimit(3...10)
                .accessibilityIdentifier("chat-team-role")
        }
        Section {
            Picker(L("Its reports wake the parent chat"), selection: $draft.wake) {
                Text(L("After each result")).tag(ChatWakeMode.each)
                Text(L("When all are done")).tag(ChatWakeMode.all)
                Text(L("Never")).tag(ChatWakeMode.never)
            }
            .pickerStyle(.inline)
            .labelsHidden()
        } header: {
            Text(L("Its reports wake the parent chat"))
        } footer: {
            if team?.ownBoard == true { Text(L("Its own board rests while it is in a team and is there again afterwards.")) }
        }
    }

    private func plain(_ text: String) -> some View { Text(text).font(.callout).fixedSize(horizontal: false, vertical: true) }

    private func load() async {
        unread = ""
        do {
            let read: ChatTeam = try await client.get("/api/chats/\(chat.id)/parent")
            draft = Draft(parentId: read.parentId, role: read.role, wake: read.wake)
            team = read
        } catch let e as APIError where e.status == 404 {
            older = true
        } catch {
            unread = error.localizedDescription
        }
    }

    private func save() async {
        busy = true
        error = ""
        do {
            try await Self.send(ChatTeamChange(parentId: draft.parentId, role: role, wake: draft.wake), chat.id, client)
            saved()
            dismiss()
        } catch {
            self.error = error.localizedDescription
        }
        busy = false
    }

    private struct Answer: Decodable { let chat: Chat }
    static func send(_ change: ChatTeamChange, _ chatId: String, _ client: APIClient) async throws {
        let _: Answer = try await client.put("/api/chats/\(chatId)/parent", body: change)
    }
}
