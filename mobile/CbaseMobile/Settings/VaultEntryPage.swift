import SwiftUI

// One login: its values once the vault is open, where agents may use it, and the standing permission. The values stand in `VaultStore.shown` and go
// with it: in the background, after two minutes, with the last page.
struct VaultEntryPage: View {
    let id: String
    @ObservedObject var places: VaultPlaces
    @EnvironmentObject private var vault: VaultStore
    @Environment(\.dismiss) private var dismiss
    @State private var copied = ""
    @State private var error = ""
    @State private var running = false
    @State private var editing: Draft?
    @State private var asking: StandingAsk?
    @State private var askDelete = false
    @StateObject private var before = VaultAsideShown()

    private var entry: VaultEntry? { vault.entries.first { $0.id == id } }
    private var secret: VaultSecret? { vault.shown.flatMap { $0.id == id ? $0.secret : nil } }

    var body: some View {
        CbList {
            if let entry {
                if entry.rejectedAt != nil {
                    VaultNoticeSection(text: entry.rejectedPurpose == "code" ? L("The website refused the code the last time. Agents don't use it without asking until you have changed or confirmed it.")
                        : L("The website refused this password the last time. Agents don't use it without asking until you have changed or confirmed it."), identifier: "vault-rejected")
                }
                values(entry)
                former(entry)
                VaultErrorSection(text: error)
                allowed(entry)
                Section {
                    Button(L("Delete login…"), role: .destructive) { askDelete = true }
                        .accessibilityIdentifier("vault-entry-delete")
                }
            } else {
                Section { Text(L("This login was deleted.")).font(.subheadline).foregroundStyle(.secondary) }
            }
        }
        .navigationTitle(entry?.host ?? L("Login"))
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            if let entry {
                ToolbarItem(placement: .topBarTrailing) {
                    Button(L("Edit")) { run { try await edit(entry) } }
                        .disabled(running)
                        .accessibilityIdentifier("vault-entry-edit")
                }
            }
        }
        .onChange(of: vault.isOpen) { _, open in if !open { before.values = [:] } }
        .sheet(item: $editing) { item in
            VaultEntryEditor(places: places, base: item.entry, draft: item.draft)
                .environmentObject(vault)
                .cbSheet(.whole)
        }
        .confirmationDialog(L("Delete this login?"), isPresented: $askDelete, titleVisibility: .visible) {
            Button(L("Delete"), role: .destructive) {
                run {
                    guard let entry else { return }
                    try await vault.delete(entry)
                    dismiss()
                }
            }
            Button(L("Cancel"), role: .cancel) {}
        } message: {
            Text(L("It is gone on all your devices. This cannot be undone."))
        }
        .alert(asking?.title ?? "", isPresented: Binding(get: { asking != nil }, set: { if !$0 { asking = nil } }), presenting: asking) { ask in
            // What the text names is what is sent, for the login as it stood there.
            Button(ask.onlyLess ? L("Send the password") : L("Allow")) { run { try await vault.setStanding(ask.entry, to: ask.wanted, agreed: ask.wanted) } }
            if ask.onlyLess { Button(L("Switch it all off")) { run { try await vault.endStanding(ask.entry) } } }
            Button(L("Cancel"), role: .cancel) {}
        } message: { ask in
            Text(ask.text)
        }
        .vaultPage()
    }

    private struct Draft: Identifiable {
        let entry: VaultEntry
        let draft: VaultDraft
        let id = "draft"
    }

    /// Something readable is to go to the server that was not agreed to on this device.
    private struct StandingAsk {
        let entry: VaultEntry
        let wanted: VaultReadable
        /// The person takes the code out of a permission this device does not know from them.
        var onlyLess: Bool { entry.permission == .passwordAndCode && wanted == .password }
        var title: String { onlyLess ? L("Keep it for the password?") : wanted == .password ? L("Allow without asking?") : L("Allow the one-time code, too?") }
        var text: String {
            if onlyLess { return L("This standing permission was not given on this device. To keep it for the password alone, the password goes to the server in readable form. If you switch it all off, nothing is sent.") }
            if wanted == .password { return L("cbase then signs in on this website without asking you, and tells you each time.") + " " + L("The server can then read this password. Any of your agents that runs commands on this server could get at it, not only those in the chosen places.") }
            return L("The server can then read the password and the key for the one-time codes. Any of your agents that runs commands on this server could get at both, not only those in the chosen places.")
        }
    }

    /// The store says whether this has to be asked: then nothing was sent yet.
    private func allow(_ entry: VaultEntry, _ wanted: VaultReadable) {
        run {
            do { try await vault.setStanding(entry, to: wanted) } catch VaultProblem.notAgreed { asking = StandingAsk(entry: entry, wanted: wanted) }
        }
    }

    // ── Values ──

    @ViewBuilder private func values(_ entry: VaultEntry) -> some View {
        Section {
            ForEach(entry.sites, id: \.self) { site in
                VaultValueRow(title: L("Website"), value: VaultSite.shown(site), identifier: "vault-value-site")
            }
            if !entry.username.isEmpty {
                VaultValueRow(title: L("User name"), value: entry.username, identifier: "vault-value-username", copied: copied == "username") { copy(entry.username, "username") }
            }
            if entry.hasPassword {
                VaultValueRow(title: L("Password"), value: secret?.password ?? "••••••••", mono: secret != nil, identifier: "vault-value-password", copied: copied == "password") {
                    run { copy(try await vault.reveal(entry).password, "password") }
                }
            }
            if entry.hasTotp { code(entry) }
            if entry.hasNote, let note = secret?.note {
                VStack(alignment: .leading, spacing: 3) {
                    Text(L("Note")).font(.caption).foregroundStyle(CbColor.textMuted)
                    Text(verbatim: note).font(.subheadline).fixedSize(horizontal: false, vertical: true)
                }
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("vault-value-note")
            }
            if secret == nil {
                Button(entry.hasNote ? L("Show password and note") : L("Show password")) { run { try await vault.reveal(entry) } }
                    .font(.subheadline.weight(.medium))
                    .disabled(running)
                    .accessibilityIdentifier("vault-entry-show")
            }
        } footer: {
            if !copied.isEmpty { Text(L("Copied. It is deleted from the clipboard after a minute.")).accessibilityIdentifier("vault-copied") }
        }
    }

    @ViewBuilder private func code(_ entry: VaultEntry) -> some View {
        if let totp = secret?.totp {
            TimelineView(.periodic(from: .now, by: 1)) { moment in
                let now = moment.date.timeIntervalSince1970
                let text = totp.code(at: now) ?? "—"
                VaultValueRow(title: L("One-time code") + " · " + L("{n} s", ["n": totp.secondsLeft(at: now)]), value: Self.grouped(text), mono: true, identifier: "vault-value-code", copied: copied == "code") { copy(text, "code") }
            }
        } else {
            VaultValueRow(title: L("One-time code"), value: "••• •••", identifier: "vault-value-code", copied: copied == "code") {
                run {
                    guard let text = try await vault.reveal(entry).totp?.code(at: Date().timeIntervalSince1970) else { return }
                    copy(text, "code")
                }
            }
        }
    }

    private static func grouped(_ code: String) -> String {
        let half = (code.count + 1) / 2
        return "\(code.prefix(half)) \(code.dropFirst(half))"
    }

    private func copy(_ text: String, _ what: String) {
        VaultClipboard.copy(text)
        copied = what
    }

    private func edit(_ entry: VaultEntry) async throws {
        let secret = try await vault.reveal(entry)
        editing = Draft(entry: entry, draft: VaultDraft(entry, secret))
    }

    /// What the login had before a website took another one. Taking it back is done in the form of the login.
    @ViewBuilder private func former(_ entry: VaultEntry) -> some View {
        let rows = vault.former(of: entry)
        if !rows.isEmpty {
            Section {
                ForEach(rows) { one in VaultAsideRow(aside: one, title: L("Former password, kept until {date}", ["date": locShortDate(locDate(fromServer: one.until))]), shown: before) }
            }
            .disabled(before.running)
            VaultErrorSection(text: before.error, identifier: "vault-former-error")
        }
    }

    // ── Where agents may use it ──

    @ViewBuilder private func allowed(_ entry: VaultEntry) -> some View {
        Section {
            NavigationLink { VaultScopePage(entry: entry, places: places) } label: {
                CbSettingRow(title: L("Allowed in"), hint: places.words(entry.scopes), withInfo: false)
            }
            .accessibilityIdentifier("vault-entry-scopes")
            if entry.hasPassword {
                Toggle(L("Standing permission"), isOn: Binding(get: { entry.standing }, set: { on in
                    if on { allow(entry, .password) } else { run { try await vault.endStanding(entry) } }
                }))
                .font(.subheadline.weight(.medium))
                .disabled(running || (!entry.standing && (vault.status?.keepsStanding != true || !entry.sites.contains(where: VaultSite.takesStanding))))
                .accessibilityIdentifier("vault-entry-standing")
                if entry.standing, entry.hasTotp {
                    Toggle(L("One-time code, too"), isOn: Binding(get: { entry.standingTotp }, set: { on in allow(entry, on ? .passwordAndCode : .password) }))
                        .font(.subheadline)
                        .disabled(running)
                        .accessibilityIdentifier("vault-entry-standing-code")
                }
            }
        } header: {
            Text(L("Agents")).textCase(nil)
        } footer: {
            if entry.hasPassword { Text(standingSentence(entry)).accessibilityIdentifier("vault-standing-sentence") }
        }
    }

    private func standingSentence(_ entry: VaultEntry) -> String {
        if vault.status?.keepsStanding != true { return L("A standing permission is not possible right now: the server's key file for the vault is missing.") }
        let asks = entry.sites.filter { !VaultSite.takesStanding($0) }
        if !entry.standing, asks.count == entry.sites.count { return L("Only for websites over https.") + " " + L("Without a standing permission you confirm every sign-in.") }
        let rest = asks.isEmpty ? "" : " " + L("Agents keep asking you for: {sites}.", ["sites": asks.joined(separator: ", ")])
        return granted(entry) + rest
    }

    private func granted(_ entry: VaultEntry) -> String {
        if !entry.standing { return L("Without a standing permission you confirm every sign-in.") }
        if entry.standingTotp { return L("The server can read the password and the key for the one-time codes. Any of your agents that runs commands on this server could get at both, not only those in the chosen places. If you switch this off, also change the password on the website to be safe.") }
        return L("The server can read this password. Any of your agents that runs commands on this server could get at it, not only those in the chosen places. If you switch this off, also change the password on the website to be safe.")
    }

    private func run(_ work: @escaping () async throws -> Void) {
        guard !running else { return }
        running = true
        error = ""
        Task {
            do { try await work() } catch is CancellationError {} catch { self.error = vaultErrorText(error) }
            running = false
        }
    }
}

/// Label above, value below, and what can be copied carries the button for it.
/// What of the passwords set aside is on screen; it goes with the open vault.
@MainActor
final class VaultAsideShown: ObservableObject {
    @Published var values: [String: String] = [:]
    @Published var copied = ""
    @Published private(set) var running = false
    @Published private(set) var error = ""

    func run(_ work: @escaping () async throws -> Void) {
        guard !running else { return }
        running = true
        error = ""
        Task {
            do { try await work() } catch is CancellationError {} catch { self.error = vaultErrorText(error) }
            running = false
        }
    }
}

struct VaultAsideRow: View {
    let aside: VaultAside
    let title: String
    @ObservedObject var shown: VaultAsideShown
    @EnvironmentObject private var vault: VaultStore

    var body: some View {
        let value = shown.values[aside.id], kind = aside.kind == .new ? "suggested" : "former"
        VaultValueRow(title: title, value: value ?? "••••••••", mono: value != nil, identifier: "vault-\(kind)-value", copied: shown.copied == aside.id) {
            shown.run {
                VaultClipboard.copy(try await vault.read(aside))
                shown.copied = aside.id
            }
        }
        Button(value == nil ? L("Show password") : L("Hide")) {
            if value != nil { shown.values[aside.id] = nil } else {
                shown.run {
                    let password = try await vault.read(aside)
                    // Closed between the answer and here: what was let go does not come back.
                    if vault.isOpen { shown.values[aside.id] = password }
                }
            }
        }
        .font(.subheadline.weight(.medium))
        .accessibilityIdentifier("vault-\(kind)-show")
    }
}

private struct VaultValueRow: View {
    let title: String
    let value: String
    var mono = false
    let identifier: String
    var copied = false
    var copy: (() -> Void)?

    var body: some View {
        HStack(spacing: 10) {
            VStack(alignment: .leading, spacing: 3) {
                Text(title).font(.caption).foregroundStyle(CbColor.textMuted).monospacedDigit()
                Text(verbatim: value)
                    .cbFont(15, design: mono ? .monospaced : nil)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier(identifier)
            }
            Spacer(minLength: 0)
            if let copy {
                Button(action: copy) {
                    Image(systemName: copied ? "checkmark" : "doc.on.doc").font(.symbol(15)).frame(width: 34, height: 34).contentShape(Rectangle())
                }
                .buttonStyle(.borderless)
                .accessibilityLabel(L("Copy {what}", ["what": title]))
                .accessibilityIdentifier("\(identifier)-copy")
            }
        }
    }
}

/// "Allowed in" of a login that exists: saved with its own step, since it needs the open vault.
/// The choice keeps the login it began with: the one on the page before follows every list that is read, and with that a change of another device would be overwritten.
private struct VaultScopePage: View {
    @ObservedObject var places: VaultPlaces
    @EnvironmentObject private var vault: VaultStore
    @Environment(\.dismiss) private var dismiss
    @State private var choice: PlaceChoice
    @State private var running = false
    @State private var error = ""

    init(entry: VaultEntry, places: VaultPlaces) {
        self.places = places
        _choice = State(initialValue: PlaceChoice(entry))
    }

    var body: some View {
        CbList {
            VaultErrorSection(text: error)
            let entry = choice.entry, cost = places.costs(vault.entries, .init(sites: entry.sites, domains: entry.domains, scopes: entry.scopes), chosen: choice.scopes)
            if !cost.isEmpty { VaultNoticeSection(text: cost, identifier: "vault-scope-cost") }
            VaultScopeChoice(places: places, scopes: $choice.scopes).vaultLocked(running ? L("Saving…") : nil)
        }
        .navigationTitle(L("Allowed in"))
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .confirmationAction) {
                Button(running ? L("Saving…") : L("Save")) { Task { await save() } }
                    .disabled(running || choice.scopes.isEmpty || !choice.changed)
                    .accessibilityIdentifier("vault-scope-save")
            }
        }
        .vaultPage()
    }

    private func save() async {
        running = true
        error = ""
        do {
            if let now = try await vault.allow(choice) {
                choice = now
                error = L("This was changed on another device meanwhile. Here are its places as they are now, together with your change.")
            } else { dismiss() }
        } catch is CancellationError {
        } catch {
            self.error = vaultErrorText(error)
        }
        running = false
    }
}
