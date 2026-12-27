import SwiftUI

// The two sheets of the streamed browser that no chat has: a new password for a website, and the way of a password into the vault, whether the person typed it there or cbase had suggested it. The model
// is Models/BrowserLogins.swift; the sheet that signs in is the one of the chat (Chat/LoginSheet.swift).

/// "Suggest a password": made here, kept in the vault first, and only then put into the page. The person sends the form themselves.
struct BrowserFreshSheet: View {
    let card: LoginCard
    @ObservedObject var logins: BrowserLogins
    @EnvironmentObject private var vault: VaultStore
    @Environment(\.dismiss) private var dismiss
    @State private var opening: LoginOpening?
    @State private var running = false
    @State private var error = ""
    @State private var work: Task<Void, Never>?

    private var over: Bool { !running && logins.loginCard(card.id)?.open != true }
    private var short: Bool { opening.map { !PasswordSuggestion.suggests($0.request.limits) } ?? false }

    var body: some View {
        NavigationStack {
            CbForm {
                Section {
                    LoginSite(origin: card.origin, topOrigin: opening?.request.topOrigin ?? card.topOrigin, large: 22)
                } footer: {
                    Text(L("cbase makes a password, keeps it in your vault and puts it into the form. You send the form yourself."))
                }
                if over { VaultNoticeSection(text: LoginProblem.over.localizedDescription, identifier: "browser-fresh-over") } else { VaultErrorSection(text: short ? LoginProblem.shortPasswords.localizedDescription : error, identifier: "browser-fresh-error") }
                if !over, !short {
                    Section {
                        Button { go() } label: { VaultBusyLabel(title: L("Put it into the form"), running: running) }
                            .buttonStyle(.borderedProminent)
                            .disabled(running)
                            .accessibilityIdentifier("browser-fresh-go")
                    }
                    .listRowBackground(Color.clear)
                }
            }
            .navigationTitle(L("New password"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { SheetClose(identifier: "browser-fresh-close", label: L("Cancel")) { dismiss() } }
        }
        // The bar at the field was the question already.
        .onAppear { if work == nil { go() } }
        .onDisappear { work?.cancel() }
        .vaultPage()
    }

    private func go() {
        guard !running else { return }
        running = true
        error = ""
        work = Task {
            do {
                let now = if let opening { opening } else { try await vault.logins.open(card) }
                opening = now
                // A form inside a page of another website: who that is should be read before anything is made for it.
                if now.framed, !asked { asked = true } else if !short {
                    try await logins.suggest(card, now, vault)
                    dismiss()
                }
            } catch is CancellationError {
            } catch {
                self.error = vaultErrorText(error)
                // Used up or over: the next try looks at the page once more.
                opening = nil
            }
            running = false
        }
    }
    @State private var asked = false
}

/// Where a login is allowed, or whose password it is. The vault is opened for it, and the password is there from then on only.
struct BrowserKeepSheet: View {
    @State private var what: BrowserKeep
    @EnvironmentObject private var vault: VaultStore
    @EnvironmentObject private var session: SessionStore
    @EnvironmentObject private var state: AppState
    @Environment(\.dismiss) private var dismiss
    @StateObject private var places = VaultPlaces()
    @State private var username: String
    @State private var scopes: [VaultScope]
    /// One of the logins that were asked about, or "" for a new one; `nil`: the person has not said.
    @State private var picked: String?
    /// Whether this user name is in the vault already is known only then.
    @State private var loaded = false
    @State private var running = false
    @State private var error = ""
    @State private var kept: String?
    @State private var work: Task<Void, Never>?

    init(what: BrowserKeep) {
        _what = State(initialValue: what)
        _username = State(initialValue: what.username)
        _scopes = State(initialValue: [what.place?.scopes.first ?? .everywhere])
    }

    private var among: [VaultEntry] { what.whose(vault, username: "").among }
    /// One alone is the guess.
    private var chosen: String? { picked ?? (among.count == 1 ? among[0].id : among.isEmpty ? "" : nil) }
    private var name: String { username.trimmingCharacters(in: .whitespaces) }
    private var whose: BrowserWhose {
        if let of = among.first(where: { $0.id == chosen }) { return BrowserWhose(twin: of) }
        // A name that was typed here is looked up like one the form has named.
        return name.isEmpty ? BrowserWhose() : BrowserRules.whose(vault.entries, what.origin, username: name, what.place)
    }

    var body: some View {
        NavigationStack {
            CbForm {
                if let kept {
                    VaultNoticeSection(text: kept, identifier: "browser-keep-done", button: L("Close")) { dismiss() }
                } else {
                    form
                }
            }
            .navigationTitle(loaded && whose.twin != nil ? L("Replace the password?") : L("Save login"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { SheetClose(identifier: "browser-keep-close", label: kept == nil ? L("Cancel") : L("Close")) { dismiss() } }
        }
        .onDisappear { work?.cancel() }
        .task {
            await vault.load(quietly: vault.status != nil)
            loaded = true
        }
        .task { await places.load(session.client, state.workspaces) }
        .vaultPage()
    }

    @ViewBuilder private var form: some View {
        let found = whose, among = among
        Section { LoginSite(origin: what.origin, topOrigin: what.origin, large: 22) }
        if !loaded {
            Section { CbLoading(label: L("Loading…"), compact: true) }
        } else {
            if !among.isEmpty {
                Section {
                    ForEach(among) { one in choice(one.id, one.username.isEmpty ? L("Without a user name") : one.username) }
                    choice("", L("A new login"))
                } header: {
                    Text(L("Whose password is it?")).textCase(nil)
                }
            }
            if chosen == "" {
                Section { TextField(L("User name"), text: $username).vaultField().disabled(running).accessibilityIdentifier("browser-keep-username") }
            }
            VaultErrorSection(text: error, identifier: "browser-keep-error")
            if let twin = found.twin {
                Section {
                    go(L("Replace"), "browser-keep-go") { .replace(twin, scopes: scopes) }.disabled(twin.scopes.isEmpty && scopes.isEmpty)
                } footer: {
                    Text(replaces(twin, picked: !among.isEmpty && chosen != "")).accessibilityIdentifier("browser-keep-known")
                }
                .listRowBackground(Color.clear)
                if twin.scopes.isEmpty { VaultScopeChoice(places: places, scopes: $scopes).disabled(running) }
            } else if chosen != nil {
                if let other = found.elsewhere {
                    Section {
                        go(L("Replace it"), "browser-keep-replace") { .replace(other, scopes: scopes) }.disabled(other.scopes.isEmpty && scopes.isEmpty)
                    } footer: {
                        Text(other.scopes.isEmpty ? L("The vault already has this user name for this website, allowed nowhere. Replace its password and allow it in: {places}, or keep both?", ["places": scopes.isEmpty ? "—" : places.words(scopes)])
                             : L("The vault already has this user name for this website, allowed in: {places}. Replace its password, or keep both?", ["places": places.words(other.scopes)]))
                    }
                    .listRowBackground(Color.clear)
                }
                Section {
                    go(found.elsewhere == nil ? L("Save in the vault") : L("Keep both"), "browser-keep-go") { .add(username: name, scopes: scopes) }.disabled(scopes.isEmpty)
                } footer: {
                    let costs = places.costs(vault.entries, PlaceLogins.Costing(sites: [what.origin]), chosen: scopes)
                    if !costs.isEmpty { Text(verbatim: costs) }
                }
                .listRowBackground(Color.clear)
                VaultScopeChoice(places: places, scopes: $scopes).disabled(running)
            }
        }
    }

    private func replaces(_ twin: VaultEntry, picked: Bool) -> String {
        let places = ["places": places.words(twin.scopes)]
        return [twin.scopes.isEmpty ? L("This login gets the password. It is allowed nowhere so far: its workspace or project was deleted.") : picked ? L("This login gets the password; it stays allowed in: {places}.", places) : L("The vault already has this user name for this website. Its password is replaced; it stays allowed in: {places}.", places),
                vault.keepsAside ? L("The former one is kept for 30 days.") : nil,
                twin.standing && vault.gaveStanding(twin) == nil ? L("Its standing permission ends with that. You can switch it on again under Settings, Logins.") : nil].compactMap { $0 }.joined(separator: " ")
    }

    private func choice(_ id: String, _ title: String) -> some View {
        Button { picked = id } label: {
            CbSettingRow(title: title, withInfo: false) { if chosen == id { Image(systemName: "checkmark").font(.symbol(14, weight: .semibold)).foregroundStyle(.tint) } }
        }
        .foregroundStyle(CbColor.text)
        .disabled(running)
        .accessibilityAddTraits(chosen == id ? .isSelected : [])
        .accessibilityIdentifier("browser-keep-pick-\(title)")
    }

    private func go(_ title: String, _ identifier: String, _ choice: @escaping () -> BrowserKeep.Choice) -> some View {
        Button { save(choice()) } label: { VaultBusyLabel(title: title, running: running) }
            .buttonStyle(.borderedProminent)
            .disabled(running)
            .accessibilityIdentifier(identifier)
    }

    private func save(_ choice: BrowserKeep.Choice) {
        guard !running else { return }
        running = true
        error = ""
        work = Task {
            do {
                switch try await what.save(choice, vault) {
                case nil: kept = L("The vault already has this password.")
                case .permissionEnded, .permissionLost: kept = L("Saved in the vault.") + " " + L("Its standing permission has ended. You can switch it on again under Settings, Logins.")
                default: dismiss()
                }
            } catch is CancellationError {
            } catch {
                self.error = vaultErrorText(error)
            }
            running = false
        }
    }
}
