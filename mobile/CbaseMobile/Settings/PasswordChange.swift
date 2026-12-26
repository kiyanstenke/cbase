import SwiftUI

// The own password: change it (Settings → Account, Profile → Account), and choose an own one after an administrator set it. It signs in and opens the
// vault, so a change carries the vault along (`VaultStore.changePassword`). The fields for a new password are shared with the set-up of the vault.

/// Five random words first, an own password as the other way.
struct NewPasswordFields: View {
    @Binding var password: String
    @Binding var repeated: String
    /// It opens a vault: the full rule, and a suggestion.
    let strict: Bool
    let names: [String]
    /// Why nothing can be changed here, `nil` = it can. While the new password is being set, the words on screen have to stay the ones that are.
    let locked: String?
    @State private var words = ""
    @State private var usesWords = false

    var body: some View {
        if strict {
            Section {
                VStack(alignment: .leading, spacing: 10) {
                    Text(verbatim: words)
                        .cbFont(17, weight: .medium)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityIdentifier("password-suggestion")
                    HStack(spacing: 18) {
                        Button(usesWords ? L("Words taken over") : L("Use these words")) { take() }
                            .disabled(usesWords)
                            .vaultLocked(locked)
                            .accessibilityIdentifier("password-suggestion-use")
                        Button(L("Other words")) { suggest() }
                            .vaultLocked(locked)
                            .accessibilityIdentifier("password-suggestion-other")
                    }
                    .buttonStyle(.borderless)
                    .font(.subheadline.weight(.medium))
                }
                .padding(.vertical, 4)
            } header: {
                Text(L("Suggestion")).textCase(nil)
            } footer: {
                Text(L("Five random words are easy to type and hard to guess. Write them down and keep them somewhere safe."))
            }
            .onAppear { if words.isEmpty { suggest() } }
        }
        if !usesWords {
            Section {
                SecureField(L("New password"), text: $password)
                    .textContentType(.newPassword)
                    .vaultLocked(locked)
                    .accessibilityIdentifier("password-new")
                SecureField(L("Repeat new password"), text: $repeated)
                    .textContentType(.newPassword)
                    .vaultLocked(locked)
                    .accessibilityIdentifier("password-repeat")
            } header: {
                if strict { Text(L("Or your own")).textCase(nil) }
            } footer: {
                if let text = Self.objection(password, repeated, strict: strict, names: names), !password.isEmpty {
                    Text(text).foregroundStyle(.red).accessibilityIdentifier("password-objection")
                } else {
                    Text(L("At least {n} characters.", ["n": strict ? PasswordRule.minLength : PasswordRule.minWithoutVault]))
                }
            }
        }
    }

    private func suggest() {
        words = PasswordRule.bundled.suggestion(names: names) ?? ""
        if usesWords { take() }
    }

    private func take() {
        usesWords = true
        password = words
        repeated = words
    }

    /// Why this password cannot be taken yet, `nil` = good.
    static func objection(_ password: String, _ repeated: String, strict: Bool, names: [String]) -> String? {
        if strict, let fault = PasswordRule.bundled.fault(password, names: names) { return text(fault) }
        if password.unicodeScalars.count < PasswordRule.minWithoutVault { return L("At least {n} characters.", ["n": PasswordRule.minWithoutVault]) }
        return password.utf8.elementsEqual(repeated.utf8) ? nil : repeated.isEmpty ? L("Repeat the new password.") : L("The two passwords are not the same.")
    }

    static func text(_ fault: PasswordFault) -> String {
        switch fault {
        case .short: L("At least {n} characters.", ["n": PasswordRule.minLength])
        case .name: L("Leave out your user name and the name of the server.")
        case .common: L("Many people use this password.")
        case .weak: L("Too easy to guess. Common words, repeats and rows of keys count for little.")
        }
    }
}

struct PasswordChangeSheet: View {
    /// Where it stands in a window of its own and not in a sheet (Shell/RootView.swift).
    var close: (() -> Void)?
    @EnvironmentObject private var session: SessionStore
    @EnvironmentObject private var vault: VaultStore
    @Environment(\.dismiss) private var dismiss
    @State private var current = ""
    @State private var former = ""
    @State private var password = ""
    @State private var repeated = ""
    @State private var running = false
    @State private var error = ""
    /// The one of the old passwords that was refused.
    @State private var wrong: Old?
    @FocusState private var focused: Old?
    @State private var left = false
    @State private var askDiscard = false

    private enum Old { case current, former }

    /// Where the page came by itself, it stays the same page until it closes: the change it is about ends `provisional`.
    private var provisional: Bool { close != nil || session.user?.provisional == true }
    private var isFormer: Bool { vault.vault?.password.state == .former }
    /// Without a device the vault comes along only with the password it still opens with.
    private var asksFormer: Bool { isFormer && !(vault.enrolled && vault.biometry != .none) }
    /// This device remembers a vault, whatever the server says about it, or did when the page came.
    @State private var knewVault = false
    private var strict: Bool { knewVault || vault.knowsVault }
    private var locked: String? { running ? L("Your password is being changed…") : nil }

    var body: some View {
        NavigationStack {
            ScrollViewReader { list in
                CbForm {
                    switch vault.phase {
                    case .idle, .loading:
                        Section { CbLoading(label: L("Loading…"), compact: true) }
                    case .oldServer:
                        Section { Text(L("This server is older than the app and can't change passwords here. Ask its administrator to update it.")).font(.subheadline) }
                    case .failed(let text):
                        VaultErrorSection(text: text)
                        Section { Button(L("Try again")) { Task { await vault.load() } } }
                    case .ready:
                        if vault.usable || vault.verdict == .fine { form } else { VaultVerdictNotice(verdict: vault.verdict) }
                    }
                }
                // With large text the field stands far above the button, and what is wrong with it is said there.
                .onChange(of: wrong) { _, field in
                    guard let field else { return }
                    list.scrollTo(field, anchor: .center)
                    Task { focused = field }
                }
            }
            .navigationTitle(provisional ? L("Choose your password") : L("Change password"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { SheetClose(identifier: "password-close", label: provisional ? L("Later") : L("Cancel"), locked: running) { if password.isEmpty { done() } else { askDiscard = true } } }
            .interactiveDismissDisabled(running || !password.isEmpty)
            .confirmationDialog(L("Discard what you typed?"), isPresented: $askDiscard, titleVisibility: .visible) {
                Button(L("Discard changes"), role: .destructive) { done() }
                Button(L("Cancel"), role: .cancel) {}
            }
            .task { await vault.load() }
            .onChange(of: vault.knowsVault, initial: true) { _, knows in if knows { knewVault = true } }
            .alert(L("Password changed"), isPresented: $left) {
                Button(L("OK")) { done() }
            } message: {
                Text(vault.vault?.password.state == VaultStatus.Password.State.none ? L("It does not open your vault yet, only your devices do. You can change that under Settings, Logins.")
                    : L("Your vault still opens with the password from before. Once you have opened it, you can switch it to the new one under Settings, Logins."))
                    .accessibilityIdentifier("password-vault-left")
            }
        }
        .vaultPage()
    }

    @ViewBuilder private var form: some View {
        if provisional {
            Section {
                Text(L("An administrator set your password and knows it. Choose one that only you know."))
                    .font(.subheadline)
                    .accessibilityIdentifier("password-provisional")
            }
        }
        Section {
            SecureField(L("Current password"), text: $current)
                .textContentType(.password)
                .focused($focused, equals: .current)
                .vaultLocked(locked)
                .id(Old.current)
                .accessibilityIdentifier("password-current")
        } footer: {
            if wrong == .current { refused(L("This is not your current password.")) }
        }
        if asksFormer {
            Section {
                SecureField(L("Password from before the reset"), text: $former)
                    .textContentType(.password)
                    .focused($focused, equals: .former)
                    .vaultLocked(locked)
                    .id(Old.former)
                    .accessibilityIdentifier("password-former")
            } header: {
                Text(L("Your vault")).textCase(nil)
            } footer: {
                if wrong == .former { refused(vaultErrorText(VaultProblem.wrongFormer)) }
                else { Text(L("It still opens your vault. If you don't remember it, leave this empty: the vault stays closed until you do, or until you open it on another device.")) }
            }
        } else if isFormer {
            Section { Text(L("{way} brings your vault along.", ["way": vault.biometry.name])).font(.subheadline) } header: { Text(L("Your vault")).textCase(nil) }
        }
        NewPasswordFields(password: $password, repeated: $repeated, strict: strict, names: vault.forbiddenNames, locked: locked)
        VaultErrorSection(text: error)
        Section {
            Button { Task { await save() } } label: { VaultBusyLabel(title: L("Change password"), running: running) }
                .buttonStyle(.borderedProminent)
                .disabled(running || current.isEmpty || NewPasswordFields.objection(password, repeated, strict: strict, names: vault.forbiddenNames) != nil)
                .accessibilityIdentifier("password-save")
        } footer: {
            Text(L("Your other devices are signed out and need the new password."))
        }
        .listRowBackground(Color.clear)
    }

    private func refused(_ text: String) -> some View { Text(text).foregroundStyle(.red).accessibilityIdentifier("password-refused") }

    private func done() { if let close { close() } else { dismiss() } }

    private func save() async {
        guard !running else { return }
        guard !samePassword(current, password) else { return error = L("This is your current password. Choose another one.") }
        running = true
        error = ""
        wrong = nil
        do {
            let along = try await vault.changePassword(from: current, to: password, former: former)
            current = ""
            former = ""
            password = ""
            repeated = ""
            if along { done() } else { left = true }
        } catch is CancellationError {
        } catch VaultProblem.wrongFormer {
            wrong = .former
        } catch let error as APIError where error.code == "PROOF" {
            wrong = .current
        } catch {
            self.error = vaultErrorText(error)
        }
        running = false
    }
}
