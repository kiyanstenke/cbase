import SwiftUI

// Credentials → "Logins" of a workspace or a project: which logins of the vault count here, and where they come from. The same source as "Allowed in" at a
// login (its `scopes`), read the other way round (Models/PlaceLogins.swift); nothing is stored for this page.
//
// The list needs no open vault, a switch does. What comes from the workspace or from everywhere has no switch here, the row leads to the login. One switched
// off here stays in its place with its switch off until the page is left: a wrong tap is undone where it was made. Identifiers: `place-login-<host>-<name>`
// on the row, `place-switch-…` on the switch, `place-add`, `place-setup`.
struct PlaceLoginsPane: View {
    let client: APIClient
    let place: LoginPlace
    /// Of the project or the workspace, as the app knows it.
    let name: String
    @EnvironmentObject private var state: AppState
    @EnvironmentObject private var session: SessionStore
    @EnvironmentObject private var vault: VaultStore
    @StateObject private var places = VaultPlaces()
    @State private var search = ""
    /// Switched off while this page stands: they keep their row.
    @State private var off: Set<String> = []
    @State private var running: String?
    @State private var error = ""
    /// Pulled down that often: the imported websites are read again as well.
    @State private var again = 0
    @State private var sheet: Page?
    /// What opens once the sheet is gone: a view cannot show two at once.
    @State private var after: Page?
    /// It is allowed nowhere else.
    @State private var last: String?

    private enum Page: Identifiable {
        case entry(String), add, new, setup, settings
        var id: String { switch self { case .entry(let id): id; case .add: "add"; case .new: "new"; case .setup: "setup"; case .settings: "settings" } }
    }

    var body: some View {
        PaneScaffold(title: L("Credentials"), trailing: AnyView(addButton)) {
            VStack(spacing: 0) {
                VarsKindBar()
                ScrollView {
                    VStack(alignment: .leading, spacing: 0) {
                        InlineError(message: error)
                            .padding(.horizontal, 8)
                            .padding(.bottom, error.isEmpty ? 0 : 8)
                        content
                        // It needs no vault. Drawn anew for another place: what one had never stands under another.
                        ImportedSitesSection(client: client, place: place.scope, again: again).id(place.scope)
                    }
                    .padding(.horizontal, 8)
                    .padding(.bottom, 24)
                }
                .cbRefreshable { again += 1; await vault.load() }
                .cbFadeIn(at: state.varsKind, atAppear: true)
            }
        }
        .task {
            await vault.load()
            await places.load(client, state.workspaces)
        }
        .sheet(item: $sheet, onDismiss: { sheet = after; after = nil }) { page in
            self.page(page)
                .environmentObject(vault)
                .environmentObject(session)
                .environmentObject(state)
                .cbSheet(.whole)
        }
        .alert(L("Allowed nowhere else"), isPresented: Binding(get: { last != nil }, set: { if !$0 { last = nil } }), presenting: last) { id in
            Button(L("Open login")) { sheet = .entry(id) }.accessibilityIdentifier("place-last-open")
            Button(L("Cancel"), role: .cancel) {}.accessibilityIdentifier("place-last-cancel")
        } message: { _ in
            Text(L("This login is allowed nowhere else. Open it to choose another place, or delete it."))
        }
        .vaultPage()
    }

    private var addButton: some View {
        PillButton(title: L("Add"), systemImage: "plus", prominent: true) { sheet = PlaceLogins.rest(vault.entries, place).isEmpty ? .new : .add }
            .disabled(!vault.usable)
            .opacity(vault.usable ? 1 : 0.4)
            .accessibilityIdentifier("place-add")
    }

    @ViewBuilder private func page(_ page: Page) -> some View {
        switch page {
        case .entry(let id):
            NavigationStack { VaultEntryPage(id: id, places: places).toolbar { SheetClose(identifier: "place-entry-close") { sheet = nil } } }
        case .add:
            PlaceLoginAdd(place: place, name: name) { after = .new; sheet = nil }
        case .new:
            VaultEntryEditor(places: places, base: nil, draft: VaultDraft(scopes: [place.scope]))
        case .setup:
            NavigationStack { VaultSetupView().toolbar { SheetClose(identifier: "place-setup-close") { sheet = nil } } }
        case .settings:
            NavigationStack { VaultSettingsView().toolbar { SheetClose(identifier: "place-settings-close") { sheet = nil } } }
        }
    }

    // ── What the server says ──

    @ViewBuilder private var content: some View {
        switch vault.phase {
        case .idle, .loading: CbRowSkeleton(rows: 4, tile: true)
        case .oldServer: CbTileEmpty(symbol: "key", text: L("This server is older than the app and has no vault yet. Ask its administrator to update it."), identifier: "place-old-server")
        case .failed(let text): CbUnread(reason: text) { await vault.load() }.padding(.horizontal, 8)
        case .ready:
            if vault.verdict != .fine {
                CbTileEmpty(symbol: "exclamationmark.triangle", text: lookFirst, identifier: "place-look", button: L("Look at it…"), buttonIdentifier: "place-look-go") { sheet = .settings }
                    .padding(.bottom, 10)
            }
            if vault.usable {
                if vault.entries.isEmpty {
                    CbTileEmpty(symbol: "key", text: L("No logins yet"), identifier: "place-empty", button: L("Add login"), buttonIdentifier: "place-empty-add") { sheet = .new }
                } else {
                    logins
                }
            } else if vault.vault == nil, vault.verdict == .fine {
                CbTileEmpty(symbol: "key", text: L("No vault yet. In it you keep logins agents sign in with, without ever seeing the password."), identifier: "place-no-vault", button: L("Set up vault"), buttonIdentifier: "place-setup") { sheet = .setup }
            }
        }
    }

    /// Something about the vault as a whole waits for a word of the person. It is said in full and answered in one place, Settings, Logins.
    private var lookFirst: String {
        switch vault.verdict {
        case .olderRevision: L("The server went back to an older state of your vault.")
        case .gone: L("The vault this device knew is no longer on the server.")
        case .otherEpoch: L("Your vault was set up anew.")
        case .olderKey: L("The server answered with a key your vault no longer uses.")
        case .fine: ""
        }
    }

    // ── The logins ──

    private static let many = 8

    @ViewBuilder private var logins: some View {
        let entries = Dictionary(uniqueKeysWithValues: vault.entries.map { ($0.id, $0) }), sections = PlaceLogins.sections(vault.entries, place)
        let inherited = sections.first { !$0.switches && !$0.rows.isEmpty }
        if entries.count > Self.many {
            CbSearch(placeholder: L("Search logins"), text: $search, identifier: "place-search").padding(.horizontal, 6).padding(.bottom, 8)
        }
        ForEach(sections) { section in
            let rows = Dictionary(uniqueKeysWithValues: section.rows.map { ($0.id, $0) })
            let all = vault.entries.filter { rows[$0.id] != nil || (section.switches && off.contains($0.id)) }, shown = all.filter { vaultFits($0, search) }
            CbTileHeader(symbol: Self.sign(section.kind), title: heading(section), margin: true)
                .accessibilityIdentifier("place-section-\(section.kind.rawValue)")
            // The first of them says it for all.
            if section.kind == inherited?.kind { CbSummary(parts: [L("You change these at the login itself.")]) }
            if shown.isEmpty { CbTileEmpty(symbol: "key", text: all.isEmpty ? L("None yet.") : L("Nothing found")) }
            ForEach(shown) { entry in row(entry, rows[entry.id], switches: section.switches) }
        }
    }

    private static func sign(_ kind: VaultScope.Kind) -> String {
        switch kind {
        case .project: OriginKind.project.symbol
        case .workspace: OriginKind.workspace.symbol
        case .all: "globe"
        }
    }

    private func heading(_ section: PlaceLogins.Section) -> String {
        switch section.kind {
        case .all: L("Everywhere")
        case .project: L("This project")
        case .workspace: section.switches ? L("This workspace") : L("From the workspace")
        }
    }

    /// `row` nil: switched off here a moment ago.
    @ViewBuilder private func row(_ entry: VaultEntry, _ row: PlaceLogins.Row?, switches: Bool) -> some View {
        let key = "\(entry.host)-\(entry.username)"
        let label = CbTileRow(
            symbol: "key", situation: row == nil || row?.displaced.count == entry.sites.count ? .off : .on, title: entry.sites.map(VaultSite.shown).joined(separator: ", "),
            state: row?.refused.map { CbState($0 == "code" ? L("Code refused") : L("Password refused"), .orange) },
            shortLine: Text(verbatim: [entry.username.isEmpty ? L("Without a user name") : entry.username, row?.standing == true ? L("Without asking") : ""].filter { !$0.isEmpty }.joined(separator: " · ")),
            text: row.flatMap { notUsed($0, entry) }, textLines: nil, active: row != nil, chevron: !switches
        ) {}
        if switches {
            CbToggleRow(isOn: row != nil, disabled: running != nil, toggleLabel: L("{site}: allowed here", ["site": entry.host]), toggleIdentifier: "place-switch-\(key)",
                        toggle: { flip(entry, row) }, tap: { sheet = .entry(entry.id) }, identifier: "place-login-\(key)") { label }
        } else {
            Button { sheet = .entry(entry.id) } label: { label }
                .cbRowPress()
                .accessibilityIdentifier("place-login-\(key)")
        }
    }

    /// Why a login does not count here: one that is allowed closer by answers for its website.
    private func notUsed(_ row: PlaceLogins.Row, _ entry: VaultEntry) -> String? {
        guard !row.displaced.isEmpty else { return nil }
        let sites = row.displaced.map(VaultSite.shown).joined(separator: ", ")
        switch (row.by == .project, row.displaced.count == entry.sites.count) {
        case (true, true): return L("Not used here: the project has its own login.")
        case (false, true): return L("Not used here: the workspace has its own login.")
        case (true, false): return L("Not used here for {sites}: the project has its own login.", ["sites": sites])
        case (false, false): return L("Not used here for {sites}: the workspace has its own login.", ["sites": sites])
        }
    }

    private func flip(_ entry: VaultEntry, _ row: PlaceLogins.Row?) {
        guard running == nil else { return }
        running = entry.id
        error = ""
        Task {
            do {
                try await vault.allow(entry.id, at: place.scope, on: row == nil)
                if row != nil { off.insert(entry.id) }
            } catch is CancellationError {
            } catch VaultProblem.lastPlace {
                last = entry.id
            } catch {
                self.error = vaultErrorText(error)
            }
            running = nil
        }
    }
}

private func vaultFits(_ entry: VaultEntry, _ search: String) -> Bool {
    let text = (entry.sites + [entry.username]).joined(separator: " ").lowercased()
    return search.lowercased().split(separator: " ").allSatisfy { text.contains($0) }
}

/// "Allow a login here": the logins of the vault that do not count here yet. Nothing is chosen beforehand.
private struct PlaceLoginAdd: View {
    let place: LoginPlace
    let name: String
    let new: () -> Void
    @EnvironmentObject private var vault: VaultStore
    @Environment(\.dismiss) private var dismiss
    @State private var search = ""
    @State private var chosen: String?
    @State private var running = false
    @State private var error = ""

    var body: some View {
        let rest = PlaceLogins.rest(vault.entries, place), cost = rest.first { $0.id == chosen }?.cost ?? .init()
        let all = vault.entries.filter { entry in rest.contains { $0.id == entry.id } }, shown = all.filter { vaultFits($0, search) }
        NavigationStack {
            CbList {
                VaultErrorSection(text: error)
                if all.count > 8 {
                    Section { CbSearch(placeholder: L("Search logins"), text: $search, identifier: "place-add-search").listRowInsets(EdgeInsets()).listRowBackground(Color.clear) }
                }
                Section {
                    ForEach(shown) { entry in
                        Button { chosen = entry.id } label: {
                            CbSettingRow(title: entry.sites.map(VaultSite.shown).joined(separator: ", "), hint: [entry.username.isEmpty ? L("Without a user name") : entry.username, entry.standing ? L("Without asking") : ""].filter { !$0.isEmpty }.joined(separator: " · "), withInfo: false) {
                                if chosen == entry.id { Image(systemName: "checkmark").font(.symbol(14, weight: .semibold)).foregroundStyle(.tint) }
                            }
                        }
                        .foregroundStyle(CbColor.text)
                        .accessibilityAddTraits(chosen == entry.id ? .isSelected : [])
                        .accessibilityIdentifier("place-choose-\(entry.host)-\(entry.username)")
                    }
                    if shown.isEmpty { Text(all.isEmpty ? L("Every login already counts here.") : L("Nothing found")).font(.subheadline).foregroundStyle(.secondary) }
                } footer: {
                    Text(meaning(standing: rest.contains { $0.id == chosen } && all.first { $0.id == chosen }?.standing == true) + (place.kind == .project ? " " + vaultOwnRule() : "")).accessibilityIdentifier("place-add-means")
                }
                if !cost.none { VaultNoticeSection(text: vaultCostText(place.kind, name, cost), identifier: "place-again") }
                Section { Button(L("New login…"), action: new).disabled(running).accessibilityIdentifier("place-new") }
            }
            .navigationTitle(L("Allow a login here"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                SheetClose(identifier: "place-add-close", label: L("Cancel"), locked: running) { dismiss() }
                ToolbarItem(placement: .confirmationAction) {
                    Button(running ? L("Saving…") : L("Allow")) { Task { await allow() } }
                        .disabled(running || !rest.contains { $0.id == chosen })
                        .accessibilityIdentifier("place-allow")
                }
            }
            .interactiveDismissDisabled(running)
        }
        .vaultPage()
    }

    /// What it means to allow the chosen login here: one with a standing permission is used without a question from then on.
    private func meaning(standing: Bool) -> String {
        switch (place.kind == .project, standing) {
        case (true, false): L("Agents of {project} may then ask for it.", ["project": name])
        case (true, true): L("Agents of {project} may then use it without asking you.", ["project": name])
        case (false, false): L("Agents of {workspace} and all its projects may then ask for it.", ["workspace": name])
        case (false, true): L("Agents of {workspace} and all its projects may then use it without asking you.", ["workspace": name])
        }
    }

    private func allow() async {
        guard let chosen, !running else { return }
        running = true
        error = ""
        do {
            try await vault.allow(chosen, at: place.scope, on: true)
            dismiss()
        } catch is CancellationError {
        } catch {
            self.error = vaultErrorText(error)
        }
        running = false
    }
}
