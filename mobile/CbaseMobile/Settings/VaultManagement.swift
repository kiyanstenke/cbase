import SwiftUI

// The vault as a whole: the devices that open it, a new key, the log, the export, and its deletion.

/// What the rows of `VaultManagementGroup` ask for. It belongs to the page, not to the group: a sheet on a section of a list hangs on each of its rows.
struct VaultManagementAsk: Equatable {
    var export = false
    var delete = false
}

struct VaultManagementGroup: View {
    @Binding var ask: VaultManagementAsk
    let exporting: Bool
    @EnvironmentObject private var vault: VaultStore

    var body: some View {
        CbSettingGroup(title: L("Vault")) {
            NavigationLink { VaultDevicesView() } label: { CbSettingRow(title: L("Devices"), withInfo: false) }
                .accessibilityIdentifier("vault-devices")
            NavigationLink { VaultLogView() } label: { CbSettingRow(title: L("Log"), withInfo: false) }
                .accessibilityIdentifier("vault-log")
            if vault.vault?.never?.isEmpty == false {
                NavigationLink { VaultNeverView() } label: { CbSettingRow(title: L("Never ask to save"), withInfo: false) }
                    .accessibilityIdentifier("vault-never")
            }
            if !vault.suggested.isEmpty {
                NavigationLink { VaultSuggestedView() } label: { CbSettingRow(title: L("Suggested, not confirmed"), withInfo: false) }
                    .accessibilityIdentifier("vault-suggested")
            }
            if !vault.entries.isEmpty {
                Button { ask.export = true } label: { VaultRowLabel(title: L("Export…"), running: exporting) }
                    .foregroundStyle(CbColor.text)
                    .disabled(exporting)
                    .accessibilityIdentifier("vault-export")
            }
            Button(role: .destructive) { ask.delete = true } label: { CbSettingRow(title: L("Delete vault…"), withInfo: false) }
                .foregroundStyle(.red)
                .accessibilityIdentifier("vault-delete")
        }
    }
}

/// The export and the deletion, on the page that shows the group.
struct VaultManagementSheets: ViewModifier {
    @Binding var ask: VaultManagementAsk
    @Binding var exporting: Bool
    @Binding var error: String
    @EnvironmentObject private var vault: VaultStore
    @EnvironmentObject private var session: SessionStore
    @State private var exported: ExportFile?

    struct ExportFile: Identifiable { let url: URL; var id: URL { url } }

    func body(content: Content) -> some View {
        content
            .confirmationDialog(L("Export all logins?"), isPresented: $ask.export, titleVisibility: .visible) {
                Button(L("Export")) { Task { await export() } }
                Button(L("Cancel"), role: .cancel) {}
            } message: {
                Text(L("The file contains all passwords in readable form. Keep it only as long as you need it."))
            }
            .sheet(item: $exported, onDismiss: VaultExport.clear) { file in ShareSheet(items: [file.url]).cbSheet(.half) }
            .sheet(isPresented: $ask.delete) {
                VaultPasswordAction(kind: .delete).environmentObject(vault).environmentObject(session).cbSheet(.whole)
            }
    }

    private func export() async {
        guard !exporting else { return }
        exporting = true
        error = ""
        do {
            exported = ExportFile(url: try VaultExport.write(try await vault.export().text))
        } catch is CancellationError {
        } catch {
            self.error = vaultErrorText(error, changing: false)
        }
        exporting = false
    }
}

private struct VaultRowLabel: View {
    let title: String
    let running: Bool
    var body: some View { CbSettingRow(title: title, withInfo: false) { if running { ProgressView() } } }
}

/// The file for the share sheet. It is readable by anybody who gets it, so it stays no longer than the sheet, and none is left from a start before.
enum VaultExport {
    private static var folder: URL { URL.temporaryDirectory.appending(path: "vault-export", directoryHint: .isDirectory) }

    static func write(_ text: String) throws -> URL {
        clear()
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let file = folder.appending(path: "cbase-logins.csv", directoryHint: .notDirectory)
        try Data(text.utf8).write(to: file, options: .completeFileProtection)
        return file
    }

    static func clear() { try? FileManager.default.removeItem(at: folder) }
}

// ── Never ask to save ───────────────────────────────────────────────────────

/// The websites whose logins are not offered for saving, and the way back. The list only keeps a question away, so nothing is opened for it.
struct VaultNeverView: View {
    @EnvironmentObject private var vault: VaultStore
    @State private var running = false
    @State private var error = ""

    var body: some View {
        let never = (vault.vault?.never ?? []).sorted { VaultSite.shown($0) < VaultSite.shown($1) }
        CbList {
            VaultErrorSection(text: error)
            Section {
                ForEach(never, id: \.self) { site in
                    CbSettingRow(title: VaultSite.shown(site), withInfo: false) {
                        Button(L("Remove"), role: .destructive) { Task { await remove(site) } }
                            .buttonStyle(.borderless)
                            .font(.subheadline)
                            .disabled(running)
                            .accessibilityIdentifier("vault-never-remove-\(VaultSite.shown(site))")
                    }
                }
                if never.isEmpty { Text(L("None yet.")).font(.subheadline).foregroundStyle(.secondary).accessibilityIdentifier("vault-never-empty") }
            } footer: {
                Text(L("Logins you type at these websites are not offered for saving."))
            }
        }
        .navigationTitle(L("Never ask to save"))
        .navigationBarTitleDisplayMode(.inline)
        .vaultPage()
    }

    private func remove(_ site: String) async {
        running = true
        error = ""
        do { try await vault.setNever(site, on: false) } catch is CancellationError {} catch { self.error = vaultErrorText(error) }
        running = false
    }
}

// ── Suggested, not confirmed ───────────────────────────────────────────────────────────

/// The passwords cbase made for a website that has not been seen taking them. They go by themselves after a while.
struct VaultSuggestedView: View {
    @EnvironmentObject private var vault: VaultStore
    @EnvironmentObject private var session: SessionStore
    @EnvironmentObject private var state: AppState
    @StateObject private var shown = VaultAsideShown()
    @State private var using: VaultAside?

    var body: some View {
        CbList {
            VaultErrorSection(text: shown.error)
            ForEach(vault.suggested) { one in
                Section {
                    CbSettingRow(title: VaultSite.shown(one.origin), hint: L("Suggested {at}, kept until {date}", ["at": locDateTime(locDate(fromServer: one.createdAt)), "date": locShortDate(locDate(fromServer: one.until))]), withInfo: false)
                    VaultAsideRow(aside: one, title: L("Password"), shown: shown)
                    Button(L("Use")) { using = one }.accessibilityIdentifier("vault-suggested-use")
                    Button(L("Discard"), role: .destructive) { shown.run { try await vault.dropAside(one.id) } }.accessibilityIdentifier("vault-suggested-discard")
                }
                .disabled(shown.running)
            }
            Section {
                if vault.suggested.isEmpty { Text(L("None yet.")).font(.subheadline).foregroundStyle(.secondary).accessibilityIdentifier("vault-suggested-empty") }
            } footer: {
                Text(L("cbase made these passwords for a website, but has not seen that the website took them. Use one if it did."))
            }
        }
        .navigationTitle(L("Suggested, not confirmed"))
        .navigationBarTitleDisplayMode(.inline)
        .sheet(item: $using) { one in
            BrowserKeepSheet(what: BrowserKeep(origin: one.origin, username: one.username, place: nil) { try await vault.read(one) })
                .environmentObject(vault)
                .environmentObject(session)
                .environmentObject(state)
                .cbSheet(.whole)
        }
        .onChange(of: vault.isOpen) { _, open in if !open { shown.values = [:] } }
        .vaultPage()
    }
}

// ── Devices ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────

struct VaultDevicesView: View {
    @EnvironmentObject private var vault: VaultStore
    @EnvironmentObject private var session: SessionStore
    @State private var asked: VaultWrap?
    @State private var offersKey = false
    @State private var rotating = false
    @State private var running = false
    @State private var error = ""

    var body: some View {
        CbList {
            if !vault.note.isEmpty { VaultNoticeSection(text: vault.note, identifier: "vault-note") }
            VaultErrorSection(text: error)
            Section {
                ForEach(vault.vault?.wraps ?? []) { wrap in
                    CbSettingRow(title: wrap.label, hint: line(wrap)) {
                        Button(L("Remove"), role: .destructive) { asked = wrap }
                            .buttonStyle(.borderless)
                            .font(.subheadline)
                            .disabled(running)
                            .accessibilityIdentifier("vault-device-remove")
                    }
                }
                if vault.vault?.wraps.isEmpty != false { Text(L("No device opens the vault by itself.")).font(.subheadline).foregroundStyle(.secondary).accessibilityIdentifier("vault-no-device") }
                if !vault.enrolled, vault.biometry != .none {
                    Button(L("Open with {way} on this device", ["way": vault.biometry.name])) { run { try await vault.enrolThisDevice() } }
                        .font(.subheadline.weight(.medium))
                        .disabled(running)
                        .accessibilityIdentifier("vault-device-enrol")
                }
            } footer: {
                Text(vault.vault?.password.state == .current ? L("These open the vault without your password. Your password always opens it, too.") : L("These open the vault without your password."))
            }
            Section {
                Button(L("Give the vault a new key…")) { rotating = true }
                    .font(.subheadline.weight(.medium))
                    .accessibilityIdentifier("vault-rotate")
            } footer: {
                Text(L("Do this if a device got lost or somebody else used it. All other devices then need your password once."))
            }
        }
        .navigationTitle(L("Devices"))
        .navigationBarTitleDisplayMode(.inline)
        .task { await vault.load() }
        .confirmationDialog(L("Take “{name}” off the vault?", ["name": asked?.label ?? ""]), isPresented: Binding(get: { asked != nil }, set: { if !$0 { asked = nil } }), titleVisibility: .visible, presenting: asked) { wrap in
            Button(L("Remove"), role: .destructive) {
                let own = wrap.deviceId == vault.ownDeviceId
                run {
                    try await vault.remove(wrap)
                    offersKey = !own
                }
            }
            Button(L("Cancel"), role: .cancel) {}
        } message: { wrap in
            Text(wrap.deviceId == vault.ownDeviceId ? L("You then open the vault with your password here.") : L("It no longer opens the vault, and it is signed out."))
        }
        .alert(L("Did somebody else have it?"), isPresented: $offersKey) {
            Button(L("Give the vault a new key…")) { rotating = true }
            Button(L("Not now"), role: .cancel) {}
        } message: {
            Text(L("A device that had the vault open may still know its key. A new key locks it out for good."))
        }
        .sheet(isPresented: $rotating) {
            VaultPasswordAction(kind: .rotate).environmentObject(vault).environmentObject(session).cbSheet(.whole)
        }
        .vaultPage()
    }

    private func line(_ wrap: VaultWrap) -> String {
        [wrap.deviceId == vault.ownDeviceId ? L("This device") : wrap.kind == "passkey" ? L("Passkey in a browser") : nil, wrap.rpId,
         wrap.lastUsedAt.map { L("last used {when}", ["when": locRelative($0)]) }].compactMap { $0 }.joined(separator: " · ")
    }

    private func run(_ work: @escaping () async throws -> Void) {
        running = true
        error = ""
        vault.note = ""
        Task {
            do { try await work() } catch is CancellationError {} catch { self.error = vaultErrorText(error) }
            running = false
        }
    }
}

// ── Steps that need the current password ─────────────────────────────────────────────────────────────────────────────────────

struct VaultPasswordAction: View {
    enum Kind { case rotate, rewrap, delete }
    let kind: Kind
    @EnvironmentObject private var vault: VaultStore
    @EnvironmentObject private var session: SessionStore
    @Environment(\.dismiss) private var dismiss
    @State private var password = ""
    @State private var name = ""
    @State private var running = false
    @State private var error = ""
    @State private var changing = false
    /// The current password would not last as the one of a vault.
    @State private var tooWeak = false

    private var needsNew: Bool { kind != .delete && vault.status?.needsNewPassword == true }
    private var named: Bool { kind != .delete || SignInName.canonical(name) == SignInName.canonical(session.user?.username ?? "") }

    var body: some View {
        NavigationStack {
            CbForm {
                Section { Text(explanation).font(.subheadline).fixedSize(horizontal: false, vertical: true) }
                if tooWeak {
                    VaultNoticeSection(text: L("Your current password is too easy to guess for a vault. Choose a new one."), identifier: "vault-action-weak", button: L("Change password")) { changing = true }
                } else if needsNew {
                    VaultNoticeSection(text: L("The server or an administrator knows your password. Choose a new one that only you know."), identifier: "vault-action-needs-password", button: L("Change password")) { changing = true }
                } else {
                    Section {
                        if kind == .delete {
                            TextField(L("Your user name"), text: $name)
                                .vaultField()
                                .disabled(running)
                                .accessibilityIdentifier("vault-action-name")
                        }
                        SecureField(L("Current password"), text: $password)
                            .textContentType(.password)
                            .disabled(running)
                            .accessibilityIdentifier("vault-action-password")
                    }
                    VaultErrorSection(text: error)
                    Section {
                        Button(role: kind == .delete ? .destructive : nil) { Task { await go() } } label: { VaultBusyLabel(title: button, running: running) }
                            .buttonStyle(.borderedProminent)
                            .tint(kind == .delete ? .red : nil)
                            .disabled(running || password.isEmpty || !named)
                            .accessibilityIdentifier("vault-action-go")
                    }
                    .listRowBackground(Color.clear)
                }
            }
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { SheetClose(identifier: "vault-action-close", label: L("Cancel"), locked: running) { dismiss() } }
            .interactiveDismissDisabled(running)
            .sheet(isPresented: $changing, onDismiss: { tooWeak = false }) {
                PasswordChangeSheet().environmentObject(session).environmentObject(vault).cbSheet(.whole)
            }
        }
        .vaultPage()
    }

    private var title: String {
        switch kind {
        case .rotate: L("New key")
        case .rewrap: L("Use the current password")
        case .delete: L("Delete vault")
        }
    }
    private var button: String {
        switch kind {
        case .rotate: L("Give the vault a new key")
        case .rewrap: L("Use the current password")
        case .delete: L("Delete vault")
        }
    }
    private var explanation: String {
        switch kind {
        case .rotate: L("All logins are encrypted anew. Your other devices and browsers open the vault only after you have entered your password there once.")
        case .rewrap: L("From now on the password you sign in with opens the vault. You may be asked for the one from before once more.")
        case .delete: L("All logins, standing permissions and the log are deleted on all your devices. This cannot be undone. Your password for cbase stays the same.")
        }
    }

    private func go() async {
        guard !running else { return }
        running = true
        error = ""
        do {
            switch kind {
            case .rotate: try await vault.rotate(password: password)
            case .rewrap: try await vault.openWithCurrentPassword(password)
            case .delete: try await vault.deleteAll(password: password)
            }
            password = ""
            dismiss()
        } catch is CancellationError {
        } catch VaultProblem.weakPassword {
            password = ""
            tooWeak = true
        } catch {
            self.error = vaultErrorText(error)
        }
        running = false
    }
}

// ── Log ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

struct VaultLogView: View {
    @EnvironmentObject private var vault: VaultStore
    @State private var rows: [VaultLogRow] = []
    @State private var loaded = false
    @State private var more = false
    @State private var error = ""
    /// How many rows the server gives at once when nobody asks for another number.
    private static let page = 100

    var body: some View {
        CbList {
            VaultErrorSection(text: error)
            Section {
                ForEach(rows) { row in
                    VStack(alignment: .leading, spacing: 2) {
                        Text(Self.title(row)).font(.subheadline.weight(.medium))
                        if let site = row.site { Text(verbatim: [VaultSite.shown(site), row.username ?? ""].filter { !$0.isEmpty }.joined(separator: " · ")).font(.subheadline).foregroundStyle(CbColor.textSecondary) }
                        Text([row.device, locDateTime(locDate(fromServer: row.at))].compactMap { $0 }.joined(separator: " · ")).font(.caption).foregroundStyle(CbColor.textMuted)
                    }
                    .padding(.vertical, 1)
                    .accessibilityElement(children: .combine)
                    .accessibilityIdentifier("vault-log-row")
                }
                if !loaded, error.isEmpty { CbLoading(label: L("Loading…"), compact: true) }
                if more { Button(L("Show more")) { Task { await load() } }.font(.subheadline) }
            } footer: {
                if loaded { Text(L("The last 180 days. No passwords are written down here.")) }
            }
        }
        .navigationTitle(L("Log"))
        .navigationBarTitleDisplayMode(.inline)
        .task { if rows.isEmpty { await load() } }
        .cbRefreshable {
            rows = []
            await load()
        }
        .vaultPage()
    }

    private func load() async {
        error = ""
        do {
            let next = try await vault.log(before: rows.last?.id)
            rows += next
            more = next.count >= Self.page
            loaded = true
        } catch is CancellationError {
        } catch {
            self.error = vaultErrorText(error, changing: false)
        }
    }

    /// A word for every kind of the sheet (LOG_KINDS); bound in web/test/ios-vault-binding.test.mjs.
    static func title(_ row: VaultLogRow) -> String {
        switch row.kind {
        case "fill": (row.standing ? L("Used without asking") : L("Used##login")) + (outcome(row.outcome, purpose: row.purpose).map { ": " + $0 } ?? "")
        case "declined": L("Declined")
        case "created": L("Vault set up")
        case "rotated": L("New key")
        case "rewrapped": L("Password of the vault changed")
        case "entry-added": L("Login added")
        case "entry-changed": L("Login changed")
        case "entry-deleted": L("Login deleted")
        case "imported": L("{n} logins imported", ["n": row.count ?? 0])
        case "scopes": L("“Allowed in” changed")
        case "domains": L("Websites after the sign-in changed")
        case "standing-on": L("Standing permission given")
        case "standing-off": L("Standing permission ended")
        case "wrap-added": L("Device added")
        case "wrap-removed": L("Device removed")
        case "exported": L("{n} logins exported", ["n": row.count ?? 0])
        case "password-reset": L("Password set by an administrator")
        case "never": L("Never offered to save for this website")
        default: row.kind
        }
    }

    /// OUTCOMES and GATEWAY_OUTCOMES of the sheet.
    static func outcome(_ outcome: String?, purpose: String? = nil) -> String? {
        switch outcome {
        case nil: nil
        case "signed_in": L("signed in")
        case "rejected": purpose == "code" ? L("The website refused the code") : L("password refused")
        case "name_missing": L("This login has no user name")
        case "filled": L("filled in, not sent")
        case "code_needed": L("the website asked for a code")
        case "captcha": L("the website asked for a check by a person")
        case "sent": L("on its way")
        case "failed": L("did not arrive")
        case "declined": L("declined")
        case "timeout": L("no answer from the website")
        case "no_form", "ambiguous", "unsupported", "foreign_frame": L("no form it fits")
        case "page_changed", "other_site": L("the page had changed")
        case "unknown": L("result unknown")
        case "second_step": L("The website asks for a second step")
        case "too_long": L("Longer than the field takes")
        case "certificate_warning": L("A certificate warning was clicked away in the browser")
        default: outcome
        }
    }
}
