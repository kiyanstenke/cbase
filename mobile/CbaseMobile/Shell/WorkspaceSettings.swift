import SwiftUI

// ── The settings of a workspace ─────────────────────────────────────────────────────────────────
//
// Behind the gear at the bottom of the right drawer and at every workspace in the pickers: the name, what is in it, which account of a
// provider it works with (only where there are several), and, set apart, its deletion. Twin of web/src/components/WorkspaceSettings.tsx, with the same words. What has a place of its own (instructions,
// credentials, context, git access) is not repeated here.
//
// The deletion names what goes with the server's numbers and what holds it up with the way there; the name has to be typed. The files on
// the server go only when that is switched on, and then what exists nowhere else is named first. The rules are in
// Models/WorkspaceDeletion.swift, leaving the deleted workspace is `AppState.workspaceDeleted`.
//
// Identifiers: `workspace-name`, `workspace-save`, `workspace-contents`, `workspace-delete`, `workspace-losses-<n>`, `workspace-running-<n>`, `workspace-stops-<n>`,
// `workspace-account-<provider>`, `workspace-files`, `workspace-trash`, `workspace-trash-note-<n>`, `workspace-only-here`, `workspace-confirm`, `workspace-delete-now`, `workspace-refused`; the gears
// `drawer-workspace-settings` and `workspace-settings-<id>`.

struct WorkspaceSettingsSheet: View {
    @EnvironmentObject private var state: AppState
    /// As it was when the sheet opened; `workspace` is what the list says now.
    let given: Workspace
    let client: APIClient
    @StateObject private var model: WorkspaceDeletionModel
    @StateObject private var told = Told()
    @StateObject private var accounts = AccountsModel()
    @StateObject private var choosing = Told()
    /// What was chosen stands at once and until the server says what holds.
    @State private var way: (provider: String, account: String)?
    @State private var name: String
    @State private var saving = false
    @State private var deleting = false

    init(client: APIClient, workspace: Workspace) {
        self.client = client
        given = workspace
        _model = StateObject(wrappedValue: WorkspaceDeletionModel(client: client, id: workspace.id))
        _name = State(initialValue: workspace.name)
    }

    private var workspace: Workspace { state.workspaces.first { $0.id == given.id } ?? given }
    private var typedName: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var changed: Bool { !typedName.isEmpty && typedName != workspace.name }

    var body: some View {
        NavigationStack {
            CbForm {
                Section {
                    TextField(L("Name"), text: $name)
                        .autocorrectionDisabled()
                        .submitLabel(.done)
                        .onSubmit { Task { await save() } }
                        .accessibilityIdentifier("workspace-name")
                } header: {
                    Text(L("Name"))
                } footer: {
                    VStack(alignment: .leading, spacing: 8) {
                        if let value = model.value {
                            Text(verbatim: value.contents).accessibilityIdentifier("workspace-contents")
                        } else if let reason = model.load.unread {
                            CbUnread(reason: reason) { await model.read() }
                        }
                        ToldLine(told: told)
                    }
                }
                accountSection
                Section {
                    Button(role: .destructive) {
                        deleting = true
                        Task { await model.read() }
                    } label: {
                        HStack {
                            Text(L("Delete workspace")).cbFont(16, weight: .medium)
                            Spacer()
                            Image(systemName: "chevron.right").font(.symbol(12, weight: .semibold)).foregroundStyle(CbColor.textMuted)
                        }
                        .contentShape(Rectangle())
                    }
                    .accessibilityIdentifier("workspace-delete")
                }
            }
            // Between the two buttons the whole "Workspace settings" is cut off in German.
            .navigationTitle(L("Workspace"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                SheetClose(identifier: "workspace-settings-close") { close() }
                ToolbarItem(placement: .confirmationAction) {
                    Button(saving ? "…" : L("Save")) { Task { await save() } }
                        .disabled(!changed || saving)
                        .accessibilityIdentifier("workspace-save")
                }
            }
            .navigationDestination(isPresented: $deleting) {
                WorkspaceDeletePage(workspace: workspace, model: model, close: close, submit: delete)
                    .environmentObject(state)
            }
        }
        .interactiveDismissDisabled(model.busy)
        .task { await model.read() }
        .task(id: state.accountsTick) { await accounts.read(client) }
        // Renamed elsewhere while nothing was typed here: the field follows.
        .onChange(of: workspace.name) { old, new in if name == old { name = new } }
        // Deleted elsewhere, or by a request whose answer was lost.
        .onChange(of: state.deletedWorkspaces.contains(given.id)) { _, gone in if gone, !model.busy { close() } }
        // Work begins and ends while the question stands: what is said here is what holds now.
        .onChange(of: state.runningChats) { Task { await model.look() } }
        .onChange(of: state.workflowChats) { Task { await model.look() } }
        .onChange(of: state.instanceEvents) { Task { await model.look() } }
    }

    private func close() { state.workspaceSettings = nil }

    /// One line per provider with several accounts; without one there is nothing to say.
    @ViewBuilder private var accountSection: some View {
        let providers = UsageContract.provider.filter { !accounts.several($0).isEmpty }
        if !providers.isEmpty {
            Section {
                ForEach(providers, id: \.self) { provider in accountLine(provider, accounts.several(provider)) }
            } header: {
                Text(L("Accounts"))
            } footer: {
                ToldLine(told: choosing)
            }
        } else if let reason = accounts.load.unread, !reason.isEmpty {
            Section { CbUnread(reason: reason) { await accounts.read(client) } }
        }
    }

    private func accountLine(_ provider: String, _ all: [ProviderAccount]) -> some View {
        let chosen = way?.provider == provider ? way?.account ?? "" : workspace.accounts[provider]
        let current = all.first { $0.id == chosen }
        // The whole row is the menu, like a system picker's.
        return Menu {
            ForEach(all) { a in
                Button { Task { await choose(a) } } label: {
                    if a.id == chosen { Label(a.label, systemImage: "checkmark") } else { Text(verbatim: a.label) }
                    if !a.connected { Text(L("signed out")) }
                }
                .disabled(!a.connected || way != nil)
                .accessibilityIdentifier("workspace-account-option-\(a.id)")
            }
        } label: {
            LabeledContent {
                HStack(spacing: 6) {
                    VStack(alignment: .trailing, spacing: 1) {
                        Text(verbatim: current?.label ?? L("unknown")).multilineTextAlignment(.trailing)
                        if current?.connected == false { Text(L("signed out")).font(.caption).foregroundStyle(.orange) }
                    }
                    Image(systemName: "chevron.up.chevron.down").font(.symbol(11, weight: .medium)).foregroundStyle(CbColor.textMuted)
                }
                .foregroundStyle(CbColor.textSecondary)
            } label: {
                Text(verbatim: usageSubpageWord(provider)).foregroundStyle(Color.primary)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .contentShape(Rectangle())
        }
        .accessibilityLabel(L("{provider} account: {name}", ["provider": usageSubpageWord(provider), "name": current?.label ?? L("unknown")]))
        .accessibilityIdentifier("workspace-account-\(provider)")
    }

    private func choose(_ account: ProviderAccount) async {
        guard way == nil, account.id != workspace.accounts[account.provider] else { return }
        way = (account.provider, account.id)
        defer { way = nil }
        await choosing.send { state.workspaceWorks(given.id, with: try await client.chooseAccount(workspaceId: given.id, provider: account.provider, account: account.id)) }
    }

    private struct Rename: Encodable { let name: String }

    private func save() async {
        guard changed, !saving else { return }
        let next = typedName
        saving = true
        defer { saving = false }
        guard await told.send({ try await client.send("/api/workspaces/\(given.id)", method: .patch, body: Rename(name: next)) }) else { return }
        state.workspaceRenamed(given.id, to: next)
        close()
    }

    private func delete() async {
        let last = workspace
        state.deletesHere(last.id, true)
        switch await model.delete() {
        case .deleted:
            // The event that names what stayed may be missed while the stream reconnects: the answer names it too.
            state.workspaceDeleted(state.gone(last, leftBehind: model.leftBehind, onMachines: model.onMachines))
            state.closeDrawersAfterChoice()
            close()
        case .refused:
            state.deletesHere(last.id, false)
            if state.deletedWorkspaces.contains(last.id) { close() }
        case .unanswered:
            if state.deletedWorkspaces.contains(last.id) { close() }
        }
    }
}

private struct WorkspaceDeletePage: View {
    @EnvironmentObject private var state: AppState
    let workspace: Workspace
    @ObservedObject var model: WorkspaceDeletionModel
    @FocusState private var typing: Bool
    let close: () -> Void
    let submit: () async -> Void

    var body: some View {
        CbForm {
            Section {
                VStack(alignment: .leading, spacing: 4) {
                    Text(L("Delete “{name}”?", ["name": workspace.name])).cbFont(17, weight: .semibold).foregroundStyle(CbColor.text)
                    Text(L("This cannot be undone.")).cbFont(14).foregroundStyle(CbColor.textSecondary)
                }
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityElement(children: .combine)
            }
            if let value = model.value {
                question(value)
            } else if let reason = model.load.unread {
                Section { CbUnread(reason: reason) { await model.read() } }
            }
        }
        .navigationTitle(L("Delete workspace"))
        .navigationBarTitleDisplayMode(.inline)
        .navigationBarBackButtonHidden(model.busy)
    }

    @ViewBuilder
    private func question(_ value: WorkspaceDeletion) -> some View {
        let losses = value.losses
        Section {
            if losses.isEmpty { Text(L("There is nothing in it yet.")).cbFont(15).foregroundStyle(CbColor.textMuted) }
            ForEach(Array(losses.enumerated()), id: \.offset) { n, line in
                Text(verbatim: line).cbFont(15).foregroundStyle(CbColor.text).accessibilityIdentifier("workspace-losses-\(n)")
            }
        } header: {
            if !losses.isEmpty { Text(L("Deleted for good")) }
        }

        if !value.running.isEmpty { running(value.running) }
        let stopped = value.stopped
        if !stopped.isEmpty {
            Section {
                ForEach(Array(stopped.enumerated()), id: \.offset) { n, line in
                    Text(verbatim: line).cbFont(15).foregroundStyle(CbColor.text).fixedSize(horizontal: false, vertical: true).accessibilityIdentifier("workspace-stops-\(n)")
                }
            } header: {
                Text(L("Stopped with it"))
            }
        }
        if let copies = value.copiesFirst {
            Section { Text(verbatim: copies).cbFont(14).foregroundStyle(.orange).fixedSize(horizontal: false, vertical: true) }
        }
        if !value.machines.isEmpty { machines(value) }
        if value.files.shown { files(value.files) }

        Section {
            VStack(alignment: .leading, spacing: 8) {
                // No header: capitals would show another name than the one to type.
                Text(L("Type “{name}” to confirm", ["name": workspace.name]))
                    .cbFont(14).foregroundStyle(CbColor.textSecondary).fixedSize(horizontal: false, vertical: true)
                TextField(L("Name"), text: $model.typed)
                    .focused($typing)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .disabled(model.busy)
                    .accessibilityLabel(L("Type “{name}” to confirm", ["name": workspace.name]))
                    .accessibilityIdentifier("workspace-confirm")
            }
            // The whole card is the field, not only its lower line.
            .contentShape(Rectangle())
            .onTapGesture { typing = true }
        }
        if !model.error.isEmpty {
            Section {
                InlineError(message: model.error)
                    .accessibilityIdentifier("workspace-refused")
                    .listRowInsets(EdgeInsets())
                    .listRowBackground(Color.clear)
            }
        }
        Section {
            Button(role: .destructive) { Task { await submit() } } label: {
                HStack {
                    Text(model.busy ? L("Deleting…") : model.checking && model.files ? L("Checking…") : model.files ? L("Delete with files") : L("Delete workspace")).cbFont(16, weight: .medium)
                    Spacer()
                    if model.busy { ProgressView().controlSize(.small) }
                }
                .contentShape(Rectangle())
            }
            .disabled(!model.ready(workspace.name))
            .accessibilityIdentifier("workspace-delete-now")
        }
    }

    private func running(_ rows: [WorkspaceDeletion.Running]) -> some View {
        Section {
            ForEach(Array(rows.enumerated()), id: \.offset) { n, row in
                Button { show(row) } label: {
                    HStack(spacing: 8) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(verbatim: row.title).cbFont(15, weight: .medium).foregroundStyle(CbColor.text).lineLimit(1)
                            Text(verbatim: row.why).cbFont(13).foregroundStyle(CbColor.textMuted).fixedSize(horizontal: false, vertical: true)
                        }
                        Spacer(minLength: 0)
                        if row.leadsSomewhere { Image(systemName: "chevron.right").font(.symbol(12, weight: .semibold)).foregroundStyle(CbColor.textMuted) }
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .disabled(!row.leadsSomewhere)
                .accessibilityIdentifier("workspace-running-\(n)")
            }
            Button(L("Check again")) { Task { await model.look() } }.accessibilityIdentifier("workspace-check-again")
        } header: {
            Text(L("This has to end first")).foregroundStyle(.orange)
        }
    }

    /// What lies on the connected machines. It stays there; the copies cbase made go to the trash there if that is switched on, and what that means is said
    /// before it is.
    private func machines(_ value: WorkspaceDeletion) -> some View {
        Section {
            ForEach(Array(value.holding.enumerated()), id: \.offset) { n, machine in
                VStack(alignment: .leading, spacing: 4) {
                    Text(verbatim: machine.title).cbFont(15).foregroundStyle(CbColor.text)
                    ForEach(Array(machine.folders.enumerated()), id: \.offset) { _, folder in
                        Text(verbatim: folder.line).cbFont(13).foregroundStyle(folder.unfetched == true ? .orange : CbColor.textMuted).textSelection(.enabled)
                    }
                }
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("workspace-machines-\(n)")
            }
            if value.hasCopies {
                Toggle(L("Move the copies on your machines to the trash there"), isOn: Binding(get: { model.trash }, set: { model.trashed = $0 }))
                    .cbFont(15)
                    .disabled(model.busy)
                    .accessibilityIdentifier("workspace-trash")
                ForEach(Array(value.trashNotes.enumerated()), id: \.offset) { n, note in
                    Text(verbatim: note.text).cbFont(13).foregroundStyle(note.warns ? .orange : CbColor.textMuted).fixedSize(horizontal: false, vertical: true)
                        .accessibilityIdentifier("workspace-trash-note-\(n)")
                }
            }
        } header: {
            if !value.holding.isEmpty { Text(model.trash ? L("On your machines") : L("Stays on your machines")) }
        } footer: {
            if let note = value.machinesNote(trash: model.trash) { Text(verbatim: note).accessibilityIdentifier("workspace-machines-note") }
        }
    }

    private func files(_ files: WorkspaceDeletion.Files) -> some View {
        Section {
            Toggle(L("Also delete the files on the server"), isOn: Binding(get: { model.files }, set: { on in
                model.tick(on)
                if on { Task { await model.readUnsaved() } }
            }))
                .cbFont(15)
                .disabled(!files.deletable || model.busy)
                .accessibilityIdentifier("workspace-files")
            if model.files, let work = model.unsaved { onlyHere(work) }
        } footer: {
            VStack(alignment: .leading, spacing: 6) {
                if !model.files {
                    Text(verbatim: files.without).accessibilityIdentifier("workspace-files-stay")
                    if files.exists, !files.path.isEmpty { Text(verbatim: files.path).cbFont(12, design: .monospaced).textSelection(.enabled) }
                } else {
                    if model.looking { Text(L("Looking for commits and changes that exist only here…")) }
                    if let reason = model.unsavedLoad.unread, !reason.isEmpty { CbUnread(reason: reason) { await model.readUnsaved() } }
                    if !files.outside.isEmpty {
                        Text(L("These projects lie elsewhere, their files stay: {names}", ["names": files.outside.map(\.name).joined(separator: ", ")]))
                    }
                }
            }
        }
    }

    @ViewBuilder
    private func onlyHere(_ work: UnsavedWork) -> some View {
        let rows = work.onlyHere(workspace.name)
        if rows.isEmpty {
            Text(verbatim: work.nothingLost).cbFont(14).foregroundStyle(CbColor.textMuted).accessibilityIdentifier("workspace-only-here")
        } else {
            VStack(alignment: .leading, spacing: 5) {
                Text(L("Only here, lost with the files:")).cbFont(14, weight: .semibold)
                ForEach(Array(rows.enumerated()), id: \.offset) { _, row in
                    Text("\(Text(verbatim: row.name).fontWeight(.medium)): \(row.text)").cbFont(14).fixedSize(horizontal: false, vertical: true)
                }
            }
            .foregroundStyle(.red)
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("workspace-only-here")
        }
    }

    /// The way to what holds it up. Into the project itself, not the list: that would show it in a sheet, which does not come while this one goes.
    private func show(_ row: WorkspaceDeletion.Running) {
        close()
        Task {
            await state.openCodingChat(row.chatId ?? "", workspaceId: workspace.id, projectId: row.projectId ?? "")
            guard row.chatId == nil, let project = row.projectId, state.enteredProject?.id == project else { return }
            state.instancesShow(projectId: project)
            state.closeDrawersAfterChoice()
        }
    }
}

// ── The gear at a workspace ─────────────────────────────────────────────────────────────────────

/// At a workspace in a list. `open`: the list may have to close first.
struct WorkspaceGear: View {
    let workspace: Workspace
    let open: () -> Void

    var body: some View {
        Button(action: open) {
            Image(systemName: "gearshape")
                .font(.symbol(14))
                .foregroundStyle(CbColor.textMuted)
                .frame(minWidth: 44, minHeight: 44)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("\(L("Workspace settings")), \(workspace.name)")
        .accessibilityIdentifier("workspace-settings-\(workspace.id)")
    }
}

// ── What is said about a workspace that is gone ─────────────────────────────────────────────────

/// Over the shell. It stays until it is closed, for on another device nobody may be looking; only where the workspace was deleted from it
/// goes by itself.
struct WorkspaceNoticeBanner: View {
    @EnvironmentObject private var state: AppState

    var body: some View {
        Group {
            if let notice = state.workspaceNotice { banner(notice) }
        }
        .animation(.easeInOut(duration: 0.2), value: state.workspaceNotice)
    }

    private func banner(_ notice: WorkspaceNotice) -> some View {
        ShellBanner(symbol: notice.left ? "exclamationmark.triangle" : "info.circle", identifier: "workspace-notice") {
            state.workspaceNotice = nil
        } text: {
            VStack(alignment: .leading, spacing: 2) {
                Text(verbatim: notice.title).cbFont(14, weight: notice.text.isEmpty ? .regular : .semibold).lineLimit(2)
                if !notice.text.isEmpty { Text(verbatim: notice.text).cbFont(14) }
            }
            .accessibilityElement(children: .combine)
        }
        .transition(.opacity)
        .task(id: notice.id) {
            AccessibilityNotification.Announcement([notice.title, notice.text].filter { !$0.isEmpty }.joined(separator: ". ")).post()
            guard notice.passing else { return }
            do { try await Task.sleep(for: .seconds(9)) } catch { return }
            if state.workspaceNotice?.id == notice.id { state.workspaceNotice = nil }
        }
    }
}
