import SwiftUI

// Settings → "Logins": the vault of the account. The list is readable without opening it (the server knows websites, user names, where a login may be used);
// every value and every change needs a face, a finger or the password. State and requests: Models/VaultStore.swift. One login is
// VaultEntryPage.swift, writing one VaultEntryEditor.swift, everything about the vault as a whole VaultManagement.swift.
struct VaultSettingsView: View {
    @EnvironmentObject private var session: SessionStore
    @EnvironmentObject private var state: AppState
    @EnvironmentObject private var vault: VaultStore
    @StateObject private var places = VaultPlaces()
    @State private var search = ""
    @State private var adding = false
    @State private var changingPassword = false
    @State private var askForget = false
    @State private var rewrapping = false
    @State private var ask = VaultManagementAsk()
    @State private var exporting = false
    @State private var error = ""

    var body: some View {
        CbList {
            switch vault.phase {
            case .idle, .loading:
                Section { CbLoading(label: L("Loading…"), compact: true) }
            case .oldServer:
                VaultNoticeSection(text: L("This server is older than the app and has no vault yet. Ask its administrator to update it."), identifier: "vault-old-server")
            case .failed(let text):
                VaultErrorSection(text: text, identifier: "vault-load-error")
                Section { Button(L("Try again")) { Task { await vault.load() } }.accessibilityIdentifier("vault-retry") }
            case .ready:
                switch vault.verdict {
                case .otherEpoch: VaultVerdictNotice(verdict: .otherEpoch)
                case .olderKey:
                    VaultVerdictNotice(verdict: .olderKey)
                    Section { Button(L("Forget this server…"), role: .destructive) { askForget = true }.accessibilityIdentifier("vault-forget") }
                default: if vault.vault == nil { noVault } else { logins }
                }
            }
        }
        .navigationTitle(L("Logins"))
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if vault.usable {
                ToolbarItem(placement: .topBarTrailing) {
                    Button { adding = true } label: { Image(systemName: "plus") }
                        .accessibilityLabel(L("Add login"))
                        .accessibilityIdentifier("vault-add")
                }
            }
        }
        .task {
            await vault.load()
            await places.load(session.client, state.workspaces)
        }
        .cbRefreshable { await vault.load() }
        .sheet(isPresented: $adding) {
            VaultEntryEditor(places: places, base: nil, draft: VaultDraft())
                .environmentObject(vault)
                .cbSheet(.whole)
        }
        .sheet(isPresented: $changingPassword) {
            PasswordChangeSheet().environmentObject(session).environmentObject(vault).cbSheet(.whole)
        }
        .sheet(isPresented: $rewrapping) {
            VaultPasswordAction(kind: .rewrap).environmentObject(vault).environmentObject(session).cbSheet(.whole)
        }
        .modifier(VaultManagementSheets(ask: $ask, exporting: $exporting, error: $error))
        .confirmationDialog(L("Forget this server?"), isPresented: $askForget, titleVisibility: .visible) {
            Button(L("Forget this server"), role: .destructive) { Task { await vault.forgetServer() } }
            Button(L("Cancel"), role: .cancel) {}
        } message: {
            Text(L("This device then trusts whatever the server says from now on. Do this only if you know that the server was set back on purpose."))
        }
        .vaultPage()
    }

    @ViewBuilder private var noVault: some View {
        VaultVerdictNotice(verdict: vault.verdict)
        Section {
            VStack(alignment: .leading, spacing: 8) {
                Text(L("Let agents sign in for you")).font(.headline)
                Text(L("Keep user names and passwords here. An agent that has to sign in on a website asks you, you confirm, and it never sees the password."))
                    .font(.subheadline)
                    .foregroundStyle(CbColor.textSecondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .padding(.vertical, 4)
            NavigationLink { VaultSetupView() } label: { Text(L("Set up vault")).font(.subheadline.weight(.medium)) }
                .accessibilityIdentifier("vault-setup")
        }
    }

    // ── The logins ──

    private var hits: [VaultEntry] {
        let words = search.lowercased().split(separator: " ")
        return vault.entries.filter { entry in
            let text = (entry.sites + [entry.username]).joined(separator: " ").lowercased()
            return words.allSatisfy { text.contains($0) }
        }
    }

    @ViewBuilder private var logins: some View {
        notices
        if vault.entries.isEmpty {
            Section {
                CbEmpty(symbol: "key", text: L("No logins yet"), identifier: "vault-empty", button: L("Add login"), buttonIdentifier: "vault-empty-add") { adding = true }
            }
            .listRowBackground(Color.clear)
        } else {
            Section {
                CbSearch(placeholder: L("Search logins"), text: $search, identifier: "vault-search")
                    .listRowInsets(EdgeInsets())
                    .listRowBackground(Color.clear)
            }
            Section {
                ForEach(hits) { entry in
                    NavigationLink { VaultEntryPage(id: entry.id, places: places) } label: { VaultEntryRow(entry: entry, places: places) }
                        .accessibilityIdentifier("vault-entry-\(entry.host)-\(entry.username)")
                }
                if hits.isEmpty { Text(L("Nothing found")).font(.subheadline).foregroundStyle(.secondary) }
            }
        }
        VaultErrorSection(text: error)
        VaultManagementGroup(ask: $ask, exporting: exporting)
    }

    @ViewBuilder private var notices: some View {
        if vault.verdict == .olderRevision {
            VaultNoticeSection(text: L("The server went back to an older state of your vault. What you changed last may be missing: look through your logins."), identifier: "vault-older-revision", button: L("I have seen it")) { vault.accept() }
        }
        if !vault.note.isEmpty { VaultNoticeSection(text: vault.note, identifier: "vault-note") }
        if vault.status?.needsNewPassword == true {
            VaultNoticeSection(text: L("The server or an administrator knows your password. Choose a new one that only you know."), identifier: "vault-needs-password", button: L("Change password")) { changingPassword = true }
        } else if vault.vault?.password.state == .former {
            VaultNoticeSection(text: L("Your vault still opens with your password from before, not with the current one."), identifier: "vault-former", button: L("Use the current password")) { rewrapping = true }
        }
        if vault.vault?.password.state == VaultStatus.Password.State.none, vault.status?.needsNewPassword != true {
            VaultNoticeSection(text: L("Your password does not open the vault, only your devices do. Change that: if they get lost, the logins are lost, too."), identifier: "vault-no-password", button: L("Use the current password")) { rewrapping = true }
        }
        if vault.vault?.password.state == .locked {
            VaultNoticeSection(text: L("Your password can't open the vault right now: the server's key file for it is missing. A device with Face ID or Touch ID still can."), identifier: "vault-locked")
        }
    }
}

private struct VaultEntryRow: View {
    let entry: VaultEntry
    @ObservedObject var places: VaultPlaces

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(verbatim: entry.host).font(.subheadline.weight(.medium)).lineLimit(1).truncationMode(.middle)
            if !entry.username.isEmpty { Text(verbatim: entry.username).font(.subheadline).foregroundStyle(CbColor.textSecondary).lineLimit(1) }
            Text(places.words(entry.scopes) + (entry.standing ? " · " + L("Standing permission") : "")).font(.caption).foregroundStyle(CbColor.textMuted).lineLimit(2)
            if let refused = entry.refused { Text(refused).font(.caption).foregroundStyle(.orange) }
        }
        .padding(.vertical, 2)
        .accessibilityElement(children: .combine)
    }
}

/// The workspaces and projects by name. The server that keeps the vault does not know them: they are in the user's container.
@MainActor
final class VaultPlaces: ObservableObject {
    @Published private(set) var workspaces: [Workspace] = []
    /// Not loaded is not gone.
    @Published private(set) var loaded = false

    func load(_ client: APIClient?, _ known: [Workspace]) async {
        if !loaded, !known.isEmpty { workspaces = known }
        guard let client, let fresh: [Workspace] = try? await client.get("/api/workspaces", timeout: 20) else { return }
        workspaces = fresh
        loaded = true
    }

    func name(_ scope: VaultScope) -> String? {
        switch scope.kind {
        case .all: L("Everywhere")
        case .workspace: workspaces.first { $0.id == scope.id }?.name
        case .project: workspaces.lazy.flatMap(\.projects).first { $0.id == scope.id }?.name
        }
    }

    func gone(_ scope: VaultScope) -> Bool { loaded && name(scope) == nil }

    /// Where a login may be used, in one line.
    func words(_ scopes: [VaultScope]) -> String {
        if scopes.contains(.everywhere) { return L("Everywhere") }
        let names = scopes.compactMap(name)
        if names.isEmpty { return loaded ? L("Nowhere: its workspace or project is gone") : "—" }
        return names.formatted(.list(type: .and).locale(Loc.locale))
    }

    /// What a login costs the agents of the places `chosen` for it (Models/PlaceLogins.swift); empty: nothing. Places with the same cost share a sentence.
    func costs(_ entries: [VaultEntry], _ login: PlaceLogins.Costing, chosen: [VaultScope]) -> String {
        var same: [(kind: VaultScope.Kind, cost: PlaceLogins.Cost, names: [String])] = []
        for scope in chosen where scope.kind != .all && !login.sites.isEmpty {
            let cost = PlaceLogins.cost(entries, login, scope), name = name(scope) ?? L("this place")
            if cost.none { continue }
            if let i = same.firstIndex(where: { $0.kind == scope.kind && $0.cost == cost }) { if !same[i].names.contains(name) { same[i].names.append(name) } } else { same.append((scope.kind, cost, [name])) }
        }
        let alone = !login.sites.isEmpty && chosen.contains { $0.kind == .project && !login.scopes.contains($0) }
        return (same.map { vaultCostText($0.kind, $0.names.joined(separator: ", "), $0.cost) } + (alone ? [vaultOwnRule()] : [])).joined(separator: "\n")
    }
}

/// What a project with a login of its own does with every other sign-in (server/backend/electron/server/logins/README.md, "The rule").
func vaultOwnRule() -> String { L("A project with a sign-in of its own keeps every new one to itself, and a website may ask for it again, in the workspace or in the project.") }

/// `name`: of the project or the workspace.
func vaultCostText(_ kind: VaultScope.Kind, _ name: String, _ cost: PlaceLogins.Cost) -> String {
    let again = cost.again.joined(separator: ", "), maybe = cost.maybe.joined(separator: ", "), project = kind == .project
    return [
        again.isEmpty ? "" : project ? L("Agents of {project} have to sign in to {site} again.", ["project": name, "site": again]) : L("Agents of {workspace} have to sign in to {site} once.", ["workspace": name, "site": again]),
        maybe.isEmpty ? "" : project ? L("Agents of {project} may have to sign in to {site} again.", ["project": name, "site": maybe]) : L("Agents of {workspace} may have to sign in to {site} once.", ["workspace": name, "site": maybe]),
    ].filter { !$0.isEmpty }.joined(separator: "\n")
}

/// "Allowed in": everywhere, or chosen workspaces (with all their projects) and projects.
struct VaultScopeChoice: View {
    @ObservedObject var places: VaultPlaces
    @Binding var scopes: [VaultScope]

    private var everywhere: Bool { scopes.contains(.everywhere) }

    var body: some View {
        Section {
            row(.everywhere, L("Everywhere"), identifier: "vault-scope-all")
        } footer: {
            Text(L("Which agents may ask for this login.") + " " + L("If several logins fit a website, the one for the project comes first, then the one for the workspace."))
        }
        if !places.loaded { Section { CbLoading(label: L("Loading…"), compact: true) } }
        ForEach(places.workspaces) { workspace in
            let scope = VaultScope(kind: .workspace, id: workspace.id)
            Section {
                row(scope, workspace.name, hint: L("With all its projects"), identifier: "vault-scope-\(workspace.id)")
                ForEach(workspace.projects) { project in
                    row(VaultScope(kind: .project, id: project.id), project.name, implied: scopes.contains(scope), identifier: "vault-scope-\(project.id)")
                        .padding(.leading, 18)
                }
            }
        }
        let gone = scopes.filter(places.gone)
        if !gone.isEmpty {
            Section {
                Button(L("Remove places that no longer exist"), role: .destructive) { scopes.removeAll(where: places.gone) }
                    .accessibilityIdentifier("vault-scope-gone")
            }
        }
    }

    private func row(_ scope: VaultScope, _ name: String, hint: String? = nil, implied: Bool = false, identifier: String) -> some View {
        let on = scopes.contains(scope)
        return Button { toggle(scope) } label: {
            CbSettingRow(title: name, hint: hint, withInfo: false) {
                if on || implied {
                    Image(systemName: "checkmark").font(.symbol(14, weight: .semibold)).foregroundStyle(on ? AnyShapeStyle(.tint) : AnyShapeStyle(CbColor.textMuted))
                }
            }
        }
        .foregroundStyle(CbColor.text)
        .disabled(implied && !on)
        .accessibilityAddTraits(on || implied ? .isSelected : [])
        .accessibilityIdentifier(identifier)
    }

    private func toggle(_ scope: VaultScope) {
        if scope == .everywhere {
            scopes = everywhere ? [] : [.everywhere]
        } else if scopes.contains(scope) {
            scopes.removeAll { $0 == scope }
        } else {
            // A workspace has all its projects: chosen one by one they would say nothing more.
            let inside = scope.kind == .workspace ? Set(places.workspaces.first { $0.id == scope.id }?.projects.map(\.id) ?? []) : []
            scopes = scopes.filter { $0 != .everywhere && !($0.kind == .project && inside.contains($0.id)) } + [scope]
        }
    }
}
