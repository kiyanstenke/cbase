import SwiftUI

// ── Several accounts of one provider ────────────────────────────────────────────────────────────
//
// The rows in the provider's card, the button for one more and the sheet behind a row's menu. Twin of
// web/src/components/settings/ProviderAccounts.tsx, with the same words. With one account only the button is on the page
// (ProviderSettings.swift). The sign-in itself runs there too. Which account a workspace works with is chosen in its settings
// (Shell/WorkspaceSettings.swift).
//
// Identifiers: `account-<id>`, `account-left-<id>`, `account-menu-<id>`, `account-add-<provider>`; in the sheet `account-name`, `account-key`,
// `account-do`, `account-used`, `account-refused`, `account-held-<id>`.

enum AccountDeed: String { case add, rename, key, signOut, remove }

struct AccountSheet: Identifiable {
    let deed: AccountDeed
    /// Only `add` has none: a key of OpenRouter with its name. Another provider signs in at once.
    var account: ProviderAccount?
    var id: String { "\(deed.rawValue) \(account?.id ?? "")" }
}

struct AccountRow: View {
    @EnvironmentObject private var session: SessionStore
    let account: ProviderAccount
    /// How often the list was read, and how many keys were stored here.
    let reads: Int
    let keys: Int
    /// A sign-in is open: only one at a time.
    let locked: Bool
    let signIn: () -> Void
    let open: (AccountDeed) -> Void

    /// Held here and not at the number: the two layouts below would each ask on their own.
    @State private var left: (text: String, used: Double)?
    @State private var reason = ""
    @State private var ofKeys = 0

    private struct Asked: Hashable { let connected: Bool; let reads: Int; let keys: Int }
    private var money: Bool { account.provider == UsageContract.openrouterId }

    var body: some View {
        HStack(spacing: 8) {
            // Beside each other as long as the name keeps its room; with large text what is left goes under it.
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 8) {
                    words(short: true)
                    Spacer(minLength: 8)
                    leftText
                }
                HStack(alignment: .top, spacing: 8) {
                    VStack(alignment: .leading, spacing: 2) {
                        words(short: false)
                        leftText.padding(.leading, 16)
                    }
                    Spacer(minLength: 0)
                }
            }
            Menu {
                Button(L("Rename")) { open(.rename) }
                if money {
                    Button(account.connected ? L("Replace key") : L("Enter key")) { open(.key) }
                    if account.first, account.connected { Button(L("Remove key")) { open(.signOut) } }
                } else if account.connected {
                    Button(L("Sign out")) { open(.signOut) }
                } else {
                    Button(L("Sign in"), action: signIn).disabled(locked)
                }
                if !account.first {
                    Divider()
                    Button(L("Remove"), role: .destructive) { open(.remove) }
                }
            } label: {
                Image(systemName: "ellipsis")
                    .font(.symbol(15, weight: .medium))
                    .foregroundStyle(CbColor.textMuted)
                    .frame(width: 44, height: 44)
                    .contentShape(Rectangle())
            }
            .accessibilityLabel(L("Actions for {name}", ["name": account.label]))
            .accessibilityIdentifier("account-menu-\(account.id)")
        }
        .padding(.trailing, -12)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("account-\(account.id)")
        .task(id: Asked(connected: account.connected, reads: reads, keys: keys)) { await read() }
    }

    /// What is left: nothing when the provider names no number, a dash with the reason when it could not be asked. Never a 0.
    @ViewBuilder private var leftText: some View {
        if account.connected, let shown = left?.text ?? (reason.isEmpty ? nil : "—") {
            let used = left?.used ?? 0
            Text(verbatim: shown)
                .font(.caption)
                .monospacedDigit()
                .foregroundStyle(used >= 90 ? Color.red : used >= 70 ? .orange : .secondary)
                .fixedSize()
                .accessibilityLabel(left == nil ? L("Could not be loaded: {error}", ["error": reason]) : shown)
                .accessibilityIdentifier("account-left-\(account.id)")
        }
    }

    private func read() async {
        // The number of the key before says nothing about the new one.
        if ofKeys != keys { (left, reason, ofKeys) = (nil, "", keys) }
        guard account.connected, let client = session.client else { return }
        do {
            let fresh: (text: String, used: Double)?
            switch account.provider {
            case "claude":
                let u: ClaudeUsage = try await client.ofAccount("/api/usage", account.further, timeout: 20)
                fresh = Self.of(subscriptionQuota("claude", claude: u, codex: nil))
            case "codex":
                let u: CodexUsage = try await client.ofAccount("/api/usage/codex", account.further, timeout: 20)
                fresh = Self.of(subscriptionQuota("codex", claude: nil, codex: u))
            default:
                let g = try await client.loadOpenRouterCredit(account: account.further)
                fresh = g.restUsd.map { (L("{rest} left", ["rest": usageUsdText($0)]), 0) }
            }
            if !Task.isCancelled { (left, reason) = (fresh, "") }
        } catch { if !Task.isCancelled { reason = error.localizedDescription } }
    }

    private static func of(_ quota: SubscriptionQuota?) -> (text: String, used: Double)? {
        quota.map { (L("{rem} % left", ["rem": Int(max(0, min(100, 100 - $0.utilization)).rounded())]), $0.utilization) }
    }

    private func words(short: Bool) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Circle()
                .fill(account.connected ? Color.green : Color.secondary.opacity(0.35))
                .frame(width: 8, height: 8)
            VStack(alignment: .leading, spacing: 1) {
                Text(verbatim: account.label).font(.subheadline)
                if !account.connected {
                    Text(money ? L("No key") : L("Not signed in")).font(.caption).foregroundStyle(.orange)
                } else if !account.about.isEmpty {
                    Text(verbatim: account.about).font(.caption).foregroundStyle(.secondary)
                }
            }
            .lineLimit(short ? 1 : nil)
        }
        .accessibilityElement(children: .combine)
    }
}

/// Quiet: no pill, no symbol.
struct AddAccountButton: View {
    let provider: String
    let locked: Bool
    let action: () -> Void

    var body: some View {
        Button(L("Add account"), action: action)
            .font(.subheadline)
            .foregroundStyle(CbColor.textSecondary)
            .buttonStyle(.plain)
            .disabled(locked)
            .opacity(locked ? 0.4 : 1)
            .accessibilityIdentifier("account-add-\(provider)")
    }
}

// ── The sheet ───────────────────────────────────────────────────────────────

struct AccountSheetView: View {
    @EnvironmentObject private var session: SessionStore
    @EnvironmentObject private var state: AppState
    @Environment(\.dismiss) private var dismiss
    let sheet: AccountSheet
    /// The first account has routes of its own.
    let signOut: (ProviderAccount) async throws -> Void
    let firstKey: (String) async throws -> Void
    let done: () -> Void

    @State private var name = ""
    @State private var key = ""
    @State private var prefilled = false
    @State private var busy = false
    @State private var error = ""
    @State private var held: AccountInUse?
    @FocusState private var typing: Bool

    private var account: ProviderAccount? { sheet.account }
    private var asksName: Bool { sheet.deed == .add || sheet.deed == .rename }
    private var asksKey: Bool { sheet.deed == .add || sheet.deed == .key }
    /// An account that signs in falls back to its address; a key has none.
    private var nameNeeded: Bool { sheet.deed == .add || (sheet.deed == .rename && money && account?.first == false) }
    private var money: Bool { (account?.provider ?? UsageContract.openrouterId) == UsageContract.openrouterId }
    private var ends: Bool { sheet.deed == .signOut || sheet.deed == .remove }
    private var typedName: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var typedKey: String { key.trimmingCharacters(in: .whitespacesAndNewlines) }
    private var ready: Bool { !busy && (!asksKey || !typedKey.isEmpty) && (!nameNeeded || !typedName.isEmpty) }

    var body: some View {
        NavigationStack {
            CbForm {
                if ends { question }
                if asksName {
                    Section(L("Name")) {
                        TextField(account.map { $0.address.isEmpty ? L("Name") : $0.address } ?? L("Name"), text: $name)
                            .autocorrectionDisabled()
                            .focused($typing)
                            .submitLabel(asksKey ? .next : .done)
                            .onSubmit { if !asksKey { Task { await submit() } } }
                            .accessibilityIdentifier("account-name")
                    }
                }
                if asksKey {
                    Section(L("API key")) {
                        SecureField(text: $key, prompt: Text(verbatim: "sk-or-…")) { Text(L("API key")) }
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                            .onSubmit { Task { await submit() } }
                            .accessibilityIdentifier("account-key")
                    }
                }
                if !error.isEmpty { refusal }
                if ends {
                    Section {
                        Button(role: .destructive) { Task { await submit() } } label: {
                            Text(verbatim: busy ? "…" : action).cbFont(16, weight: .medium).frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle())
                        }
                        .disabled(!ready)
                        .accessibilityIdentifier("account-do")
                    }
                }
            }
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .cbEditorClose([name, key], ready: prefilled, identifier: "account-close", label: L("Close"), locked: busy)
            .toolbar {
                if !ends {
                    ToolbarItem(placement: .confirmationAction) {
                        Button(busy ? "…" : action) { Task { await submit() } }
                            .disabled(!ready)
                            .accessibilityIdentifier("account-do")
                    }
                }
            }
        }
        .onAppear {
            name = account?.name ?? ""
            prefilled = true
            typing = asksName
        }
    }

    private var title: String {
        switch sheet.deed {
        case .add: return L("Add account")
        case .rename: return L("Rename")
        case .key: return account?.connected == true ? L("Replace key") : L("Enter key")
        case .signOut: return money ? L("Remove key") : L("Sign out")
        case .remove: return L("Remove")
        }
    }
    private var action: String {
        switch sheet.deed {
        case .add: return L("Add")
        case .rename, .key: return L("Save")
        case .signOut, .remove: return title
        }
    }

    /// What it is about, who works with it and what runs with it now.
    private var question: some View {
        let label = account?.label ?? "", names = state.workspaces.filter { account?.workspaces.contains($0.id) == true }.map(\.name)
        let used = sheet.deed == .remove ? [] : [
            names.isEmpty ? nil : L("Workspaces that use it: {names}", ["names": names.count > 5
                ? L("{names} and {n} more", ["names": names.prefix(5).joined(separator: ", "), "n": names.count - 5]) : names.joined(separator: ", ")]),
            (account?.running ?? 0) > 0 ? L("Running with it now: {n}", ["n": account?.running ?? 0]) : nil,
        ].compactMap { $0 }
        return Section {
            VStack(alignment: .leading, spacing: 4) {
                Text(sheet.deed == .remove ? L("Remove “{name}”?", ["name": label])
                    : money ? L("Remove the key of “{name}”?", ["name": label]) : L("Sign out “{name}”?", ["name": label]))
                    .cbFont(17, weight: .semibold).foregroundStyle(CbColor.text)
                if sheet.deed == .remove {
                    Text(money ? L("Its key is deleted.") : L("Its sign-in is deleted.")).cbFont(14).foregroundStyle(CbColor.textSecondary)
                }
                if !used.isEmpty {
                    Text(verbatim: used.joined(separator: "\n")).cbFont(14).foregroundStyle(CbColor.textSecondary).accessibilityIdentifier("account-used")
                }
            }
            .fixedSize(horizontal: false, vertical: true)
        }
    }

    /// The server's sentence; what still holds the account is the way there.
    private var refusal: some View {
        Section {
            InlineError(message: error).accessibilityIdentifier("account-refused")
            ForEach(held?.workspaces ?? []) { place in
                way(place.id, place.name.isEmpty ? L("Workspace") : place.name) {
                    guard let workspace = state.workspaces.first(where: { $0.id == place.id }) else { return }
                    dismiss()
                    state.leaveSettings(for: workspace)
                }
            }
            ForEach(held?.running ?? []) { chat in
                if chat.id.isEmpty { Text(verbatim: chat.name).cbFont(15).foregroundStyle(CbColor.text) } else {
                    way(chat.id, chat.name.isEmpty ? L("New chat") : chat.name) { Task { await show(chat.id) } }
                }
            }
        }
    }

    private func way(_ id: String, _ text: String, _ go: @escaping () -> Void) -> some View {
        Button(action: go) {
            HStack {
                Text(verbatim: text).cbFont(15).foregroundStyle(CbColor.text)
                Spacer(minLength: 8)
                Image(systemName: "chevron.right").font(.symbol(12, weight: .semibold)).foregroundStyle(CbColor.textMuted)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("account-held-\(id)")
    }

    private func show(_ chatId: String) async {
        guard let client = session.client else { return }
        do {
            let chat: Chat = try await client.get("/api/chats/\(chatId)")
            dismiss()
            state.showSettings = false
            await state.openCodingChat(chat.id, workspaceId: chat.workspaceId, projectId: chat.projectId ?? "")
        } catch { self.error = error.localizedDescription }
    }

    private func submit() async {
        guard ready, let client = session.client else { return }
        busy = true
        error = ""
        held = nil
        defer { busy = false }
        do {
            switch (sheet.deed, account) {
            case (.add, _): _ = try await client.addAccount(.init(provider: UsageContract.openrouterId, name: typedName, apiKey: typedKey))
            case (.rename, let a?): try await client.changeAccount(a.id, .init(name: typedName))
            case (.key, let a?):
                if a.first { try await firstKey(typedKey) } else { try await client.changeAccount(a.id, .init(apiKey: typedKey)) }
            case (.signOut, let a?): try await signOut(a)
            case (.remove, let a?): try await client.removeAccount(a.id)
            default: return
            }
            done()
            dismiss()
        } catch {
            self.error = error.localizedDescription
            held = AccountInUse(error)
        }
    }
}
