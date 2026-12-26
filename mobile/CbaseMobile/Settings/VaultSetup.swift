import SwiftUI

// Setting the vault up: what it is and what it costs, in plain sentences, then the password. Where the server or an administrator ever knew the
// password, a new one is chosen first (`needsNewPassword`); it signs in and opens the vault from then on.
struct VaultSetupView: View {
    @EnvironmentObject private var vault: VaultStore
    @Environment(\.dismiss) private var dismiss
    @State private var current = ""
    @State private var password = ""
    @State private var repeated = ""
    @State private var enrol = true
    /// The current password is known to nobody else, but too weak for a vault.
    @State private var tooWeak = false
    @State private var running = false
    @State private var error = ""

    private var needsNew: Bool { vault.status?.needsNewPassword == true || tooWeak }
    private var good: Bool { !current.isEmpty && (!needsNew || NewPasswordFields.objection(password, repeated, strict: true, names: vault.forbiddenNames) == nil) }

    private var locked: String? { running ? L("Your vault is being set up…") : nil }

    var body: some View {
        CbForm {
            Section {
                sentence(L("Only your devices can read the logins, the server can't."))
                sentence(L("The vault opens with your password for cbase. If you forget it and no device opens the vault any more, the logins are lost."))
                sentence(L("Apps before version 0.16 can no longer sign in then."))
            }
            if let clients = vault.status?.oldClients, !clients.isEmpty {
                Section {
                    ForEach(clients, id: \.self) { old in
                        CbSettingRow(title: old.client ?? L("A web page from before")) {
                            if let seen = old.lastSeen { Text(locRelative(seen)).font(.caption).foregroundStyle(.secondary) }
                        }
                    }
                } header: {
                    Text(L("Update these first")).textCase(nil)
                }
                .accessibilityIdentifier("vault-setup-old")
            }
            Section {
                SecureField(L("Current password"), text: $current)
                    .textContentType(.password)
                    .vaultLocked(locked)
                    .accessibilityIdentifier("vault-setup-current")
            } footer: {
                if needsNew {
                    Text([tooWeak ? L("Your current password is too easy to guess for a vault. Choose a new one.") : L("The server or an administrator has seen this password. Choose a new one that only you know."),
                          L("From then on you also sign in to cbase with it. Your other devices are signed out and need it, too.")].joined(separator: " "))
                        .accessibilityIdentifier("vault-setup-new-password")
                }
            }
            if needsNew { NewPasswordFields(password: $password, repeated: $repeated, strict: true, names: vault.forbiddenNames, locked: locked) }
            if vault.biometry != .none {
                Section {
                    Toggle(L("Open with {way} on this device", ["way": vault.biometry.name]), isOn: $enrol)
                        .font(.subheadline)
                        .vaultLocked(locked)
                        .accessibilityIdentifier("vault-setup-enrol")
                }
            }
            VaultErrorSection(text: error)
            Section {
                Button { Task { await create() } } label: { VaultBusyLabel(title: L("Set up vault"), running: running) }
                    .buttonStyle(.borderedProminent)
                    .disabled(running || !good)
                    .accessibilityIdentifier("vault-setup-go")
            }
            .listRowBackground(Color.clear)
        }
        .navigationTitle(L("Set up vault"))
        .navigationBarTitleDisplayMode(.inline)
        .navigationBarBackButtonHidden(running)
        .vaultPage()
    }

    private func sentence(_ text: String) -> some View {
        Text(text).font(.subheadline).fixedSize(horizontal: false, vertical: true)
    }

    private func create() async {
        guard !running else { return }
        if !needsNew, PasswordRule.bundled.fault(current, names: vault.forbiddenNames) != nil {
            tooWeak = true
            return
        }
        guard !needsNew || !samePassword(current, password) else { return error = L("This is your current password. Choose another one.") }
        running = true
        error = ""
        // Taken once, before anything is waited for: every step goes by the same password.
        let fresh = needsNew ? password : current, wantsDevice = enrol && vault.biometry != .none
        do {
            if needsNew {
                _ = try await vault.changePassword(from: current, to: fresh)
                // From here on it is the current one: if the next step fails, only that one is left to do.
                current = fresh
                password = ""
                repeated = ""
                tooWeak = false
            }
            try await vault.create(password: fresh, wantsDevice: wantsDevice)
            current = ""
            dismiss()
        } catch is CancellationError {
        } catch {
            self.error = vaultErrorText(error)
        }
        running = false
    }
}
