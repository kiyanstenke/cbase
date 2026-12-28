import SwiftUI
import UIKit

// ── Providers ──
//
// Exactly THREE cards in a fixed order (by contract: Claude, Codex, OpenRouter). The editor for free-form providers
// (presets, base URL, model catalog, extra fields, capability overrides) and "Add provider" are gone. OpenRouter is a fixed
// card: set or remove the key, the two privacy toggles, the default model from the whole catalog WITH SEARCH (`ModelChoice`)
// and the default effort level.
//
// The explanatory paragraph above the page sits as an (i) on the "Active" mark, and each card shows at top right what is left
// of the provider: Claude and Codex the RING with their remaining quota (same calculation as the header rings and the usage
// overview: `subscriptionQuota` in UsageSettings.swift), OpenRouter its CREDIT (`/api/usage/openrouter-credit`; unknown shows
// nothing, never "$0").
//
// Several accounts of a provider: their rows stand in the card in place of its one state (`AccountRow`, AccountRows.swift), each with what is
// left of it. A sign-in belongs to ONE account and ends when that one is connected.
struct ProviderSettingsView: View {
    @EnvironmentObject private var session: SessionStore
    @EnvironmentObject private var state: AppState
    @StateObject private var accounts = AccountsModel()
    @State private var sheet: AccountSheet?
    @State private var data: ProviderInfoResponse?
    @State private var account: AccountStatus?
    @State private var loading = true
    @State private var error = ""
    @State private var switching: String?
    @StateObject private var signing = SignInModel()
    /// Counts the keys stored here (AccountRow).
    @State private var keys = 0
    @StateObject private var login = LoginConsole()
    @State private var busy: String?
    @State private var claudeUsage: ClaudeUsage?
    @State private var codexUsage: CodexUsage?
    /// Access to OpenRouter; `nil` = not loaded (or the fetch failed). Then NO toggles are shown: a toggle at OFF from a failed
    /// fetch would go to the server as "off" with the next save (empty is not unknown).
    @State private var openrouter: OpenRouterAccess?
    @State private var openrouterError = ""
    @State private var credit: OpenRouterCredit?
    /// A freshly typed key; goes out only with "Save key", never with a toggle.
    @State private var key = ""
    /// For WHICH set of connected providers the quotas were last fetched.
    ///
    /// The numbers deliberately do NOT follow the 2.5-second sign-in poll: they change by the minute, and extra fetches every
    /// 2.5 seconds would be a poll on foreign endpoints nobody asked for. They are re-measured when the set changes, i.e. after a
    /// sign-in and after a disconnect. `nil` means "never measured" and is not the same as "nobody connected" (the empty string).
    @State private var measuredFor: String?

    private let planLabels = ["team": "Team", "pro": "Pro", "max": "Max", "enterprise": "Enterprise", "free": "Free"]

    var body: some View {
        CbList {
            if loading && data == nil {
                Section { CbLoading(label: L("Loading providers…")) }
            }
            ForEach(subscriptionProvider) { provider in
                Section {
                    let several = accounts.several(provider.id)
                    providerHeader(provider, several)
                    if several.isEmpty { stateRow(provider) }
                    rows(several)
                    addAccount(provider.id, several)
                    if connecting?.provider == provider.id {
                        AuthLoginConsoleView(login: login, title: provider.id == "claude" ? L("Claude sign-in") : L("Codex sign-in"))
                        if let open = connecting, provider.id == "codex", ProviderAccount.further(open.account) != nil, !open.code {
                            PillButton(title: L("Use a code instead")) { signing.withCode() }
                                .accessibilityHint(L("For a browser or phone without the desktop app"))
                                .accessibilityIdentifier("provider-sign-in-code")
                        }
                        PillButton(title: L("Cancel")) { Task { await cancelSignIn() } }
                            .accessibilityIdentifier("provider-sign-in-cancel")
                    }
                    capsRow(provider)
                    defaultModel(provider)
                }
            }

            openRouterCard

            if !signing.refused.isEmpty {
                Section { Label(signing.refused, systemImage: "exclamationmark.circle").foregroundStyle(.red).accessibilityIdentifier("sign-in-refused") }
            }
            if !error.isEmpty {
                Section { Label(error, systemImage: "exclamationmark.circle").foregroundStyle(.red) }
            }
        }
        .navigationTitle(L("Providers"))
        .navigationBarTitleDisplayMode(.inline)
        .task { await load() }
        .task(id: state.accountsTick) { await accounts.read(session.client) }
        .sheet(item: $sheet) { sheet in
            AccountSheetView(sheet: sheet, signOut: { try await signOut($0.provider, $0.further) }, firstKey: { try await saveFirstKey($0) }) {
                if sheet.deed == .key { keys += 1 }
                Task { await reread() }
            }
            .environmentObject(session)
            .environmentObject(state)
            .cbSheet(sheet.deed == .signOut || sheet.deed == .remove ? .half : .whole)
        }
        .onAppear { signing.arrive() }
        .onDisappear { signing.leave(session.client) }
        // While logging in, check regularly whether the connection is up. The task ends with the sign-in, with "Cancel" and with the
        // page: every round starts a process on the server.
        .task(id: connecting) {
            guard let open = connecting, let client = session.client else { return }
            let round = login.start(open.provider == "claude" ? "/api/account/connect" : "/api/account/codex/connect", account: ProviderAccount.further(open.account), code: open.code, client: client)
            defer { login.end(round) }
            while connecting == open {
                do { try await Task.sleep(nanoseconds: 2_500_000_000) } catch { return }
                await load()
                let now = try? await client.loadSignIns(), all = now?.accounts
                if Task.isCancelled { return }
                if signing.ended(by: now) { return await accounts.read(client) }
                // THIS account: that the provider is connected says nothing about a second one. Without a list (an older server) there is only the first.
                let mine = all?.first { $0.id == open.account }
                let first = ProviderAccount.further(open.account) == nil && data?.providers.first(where: { $0.id == open.provider })?.connected == true
                guard mine?.connected ?? first else { continue }
                signing.gotThrough()
                await accounts.read(client)
            }
        }
    }

    /// Claude and Codex, in the order of the contract. Anything else the server reports is not shown; there is no fourth provider.
    /// An older server may still report free-form ones.
    private var subscriptionProvider: [ProviderInfo] {
        UsageContract.subscriptionProvider.compactMap { id in data?.providers.first(where: { $0.id == id }) }
    }

    /// The state of a provider with one account: signed in as whom, and the way in or out.
    private func stateRow(_ provider: ProviderInfo) -> some View {
        HStack(spacing: 8) {
            Circle()
                .fill(provider.connected ? Color.green : Color.secondary.opacity(0.35))
                .frame(width: 8, height: 8)
            VStack(alignment: .leading, spacing: 1) {
                Text(statusLine(provider))
                    .font(.subheadline)
                if provider.id == "claude", provider.connected, let email = account?.email {
                    Text(email).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                }
            }
            Spacer()
            if provider.connected {
                PillButton(title: busy == provider.id ? "…" : L("Disconnect"), destructive: true) {
                    Task { await logout(provider.id) }
                }
            } else if connecting?.provider != provider.id {
                PillButton(
                    title: provider.id == "claude" ? L("Connect with Claude") : L("Connect with ChatGPT"),
                    prominent: true
                ) {
                    signIn(provider.id, provider.id)
                }
                .accessibilityIdentifier("provider-connect-\(provider.id)")
            }
        }
    }

    // ── The accounts of a provider ──

    private func rows(_ several: [ProviderAccount]) -> some View {
        ForEach(several) { a in
            AccountRow(account: a, reads: accounts.reads, keys: keys, locked: connecting != nil, signIn: { signIn(a.provider, a.id) }) { sheet = AccountSheet(deed: $0, account: a) }
        }
    }

    /// Once one is connected; before that its own sign-in is what the card offers.
    @ViewBuilder private func addAccount(_ provider: String, _ several: [ProviderAccount]) -> some View {
        if !several.isEmpty || accounts.all?.first(where: { $0.provider == provider })?.connected == true {
            AddAccountButton(provider: provider, locked: connecting != nil || busy == provider) { Task { await add(to: provider) } }
        }
    }

    private func add(to provider: String) async {
        guard provider != UsageContract.openrouterId else { sheet = AccountSheet(deed: .add); return }
        guard let client = session.client else { return }
        busy = provider
        defer { busy = nil }
        do {
            try await signing.add(to: provider, client)
            error = ""
        } catch { self.error = error.localizedDescription }
    }

    private var connecting: SignInModel.Open? { signing.open }

    private func signIn(_ provider: String, _ account: String) {
        guard let client = session.client else { return }
        error = ""
        Task {
            do { try await signing.begin(.init(provider: provider, account: account), client) } catch { self.error = error.localizedDescription }
            await accounts.read(client)
        }
    }

    private func cancelSignIn() async {
        guard let client = session.client else { return }
        do { try await signing.cancel(client) } catch { self.error = error.localizedDescription }
        await accounts.read(client)
    }

    /// After a change made here. With one account the server tells nobody of it: whether a second one can be added hangs on the list, too.
    private func reread(after failure: String = "") async {
        measuredFor = nil
        await load(after: failure)
        await accounts.read(session.client)
    }

    private var openRouterInfo: ProviderInfo? {
        data?.providers.first(where: { $0.id == UsageContract.openrouterId })
    }

    // ── OpenRouter: the fixed card ──

    @ViewBuilder
    private var openRouterCard: some View {
        if data != nil {
            Section {
                let several = accounts.several(UsageContract.openrouterId)
                openRouterHeader(several)
                rows(several)
                if several.isEmpty { keyState }
                if let access = openrouter {
                    if several.isEmpty { keyField(access) }
                    addAccount(UsageContract.openrouterId, several)
                    CbSettingRow(
                        title: L("Only providers without data retention")
                    ) {
                        Toggle("", isOn: Binding(
                            get: { access.onlyWithoutSaving },
                            set: { fresh in
                                var snapshot = access
                                snapshot.onlyWithoutSaving = fresh
                                openrouter = snapshot       // synchronous, otherwise the toggle snaps back
                                Task { await save(snapshot, withKey: false) }
                            }
                        ))
                        .labelsHidden()
                        .accessibilityLabel(L("Only providers without data retention"))
                        .accessibilityIdentifier("openrouter-zdr")
                    }
                    CbSettingRow(
                        title: L("No data use by providers")
                    ) {
                        Toggle("", isOn: Binding(
                            get: { access.noDataUsage },
                            set: { fresh in
                                var snapshot = access
                                snapshot.noDataUsage = fresh
                                openrouter = snapshot
                                Task { await save(snapshot, withKey: false) }
                            }
                        ))
                        .labelsHidden()
                        .accessibilityLabel(L("No data use by providers"))
                        .accessibilityIdentifier("openrouter-data-usage")
                    }
                }
                if !openrouterError.isEmpty {
                    Label(openrouterError, systemImage: "exclamationmark.circle")
                        .font(.caption)
                        .foregroundStyle(.red)
                        .accessibilityIdentifier("openrouter-error")
                }
                if let provider = openRouterInfo {
                    capsRow(provider)
                    defaultModel(provider)
                }
            }
        }
    }

    /// One key: whether it is stored, and a field for another one.
    private var keyState: some View {
        HStack(spacing: 8) {
            Circle()
                .fill(openrouter?.keySet == true ? Color.green : Color.secondary.opacity(0.35))
                .frame(width: 8, height: 8)
            Text(openrouter.map { $0.keySet ? L("Key stored") : L("No key") } ?? "—")
                .font(.subheadline)
                .accessibilityIdentifier("openrouter-status")
            Spacer()
            if openrouter?.keySet == true {
                PillButton(title: busy == UsageContract.openrouterId ? "…" : L("Remove key"), destructive: true) {
                    Task { await removeKey() }
                }
                .accessibilityIdentifier("openrouter-key-remove")
            }
        }
    }

    private func keyField(_ access: OpenRouterAccess) -> some View {
        HStack(spacing: 8) {
            SecureField(access.keySet ? L("Enter a new key") : L("API key (sk-or-…)"), text: $key)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .cbFont(13, design: .monospaced)
                .accessibilityIdentifier("openrouter-key")
            PillButton(title: busy == "openrouter-save" ? "…" : L("Save"), prominent: true) {
                Task { await save(access, withKey: true) }
            }
            .disabled(key.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            .accessibilityIdentifier("openrouter-key-save")
        }
    }

    private func openRouterHeader(_ several: [ProviderAccount]) -> some View {
        HStack(alignment: .top, spacing: 9) {
            marker(UsageContract.openrouterId)
                .padding(.top, 2)
            VStack(alignment: .leading, spacing: 5) {
                HStack(spacing: 6) {
                    Text(openRouterInfo?.label ?? "OpenRouter").font(.headline)
                    if data?.active == UsageContract.openrouterId { activeMarker }
                }
                if data?.active != UsageContract.openrouterId, openRouterInfo?.connected == true || several.contains(where: \.connected) {
                    PillButton(title: switching == UsageContract.openrouterId ? L("Switching…") : L("Activate")) {
                        Task { await setActive(UsageContract.openrouterId) }
                    }
                    .accessibilityIdentifier("provider-activate-\(UsageContract.openrouterId)")
                }
            }
            Spacer(minLength: 8)
            // The credit instead of a ring: OpenRouter has no quota with a reset, but a pot. Unknown shows nothing.
            if several.isEmpty, let g = credit, g.known {
                VStack(alignment: .trailing, spacing: 2) {
                    CbOverline(L("Credits"))
                    Text(usageUsdText(g.restUsd))
                        .cbFont(14, weight: .semibold)
                        .monospacedDigit()
                }
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("openrouter-credit")
            }
        }
        .padding(.vertical, 2)
    }

    @ViewBuilder
    private func providerHeader(_ provider: ProviderInfo, _ several: [ProviderAccount]) -> some View {
        HStack(alignment: .top, spacing: 9) {
            marker(provider.id)
                .padding(.top, 2)
            VStack(alignment: .leading, spacing: 5) {
                HStack(spacing: 6) {
                    Text(provider.label).font(.headline)
                    if data?.active == provider.id { activeMarker }
                }
                // Whatever one of them can do the provider can: the first may be signed out while a further one works.
                if data?.active != provider.id && (provider.connected || several.contains(where: \.connected)) {
                    PillButton(title: switching == provider.id ? L("Switching…") : L("Activate")) {
                        Task { await setActive(provider.id) }
                    }
                    .accessibilityIdentifier("provider-activate-\(provider.id)")
                }
            }
            Spacer(minLength: 8)
            if several.isEmpty, provider.connected, let k = subscriptionQuota(provider.id, claude: claudeUsage, codex: codexUsage) {
                subscriptionRing(k)
            }
        }
        .padding(.vertical, 2)
    }

    /// The provider's mark. `ProviderMark` knows exactly two marks and draws the Claude mark for EVERYTHING that is not Codex,
    /// which would give OpenRouter the wrong mark. Hence its own symbol there.
    @ViewBuilder
    private func marker(_ id: String) -> some View {
        if id == "claude" || id == "codex" {
            ProviderMark(providerId: id, size: 18)
                .frame(width: 20, height: 20)
        } else {
            Image(systemName: "point.3.connected.trianglepath.dotted")
                .font(.symbol(15))
                .foregroundStyle(.secondary)
                .frame(width: 20, height: 20)
        }
    }

    /// The "Active" mark: this provider handles new chats and the side tasks.
    private var activeMarker: some View {
        Text(L("Active"))
            .cbFont(12, weight: .medium)
            .foregroundStyle(.tint)
    }

    /// The default model, only when there is anything to choose. For OpenRouter the whole catalog: the row opens the searchable
    /// sheet (`ModelChoice`, Kit/ModelSelection.swift) instead of a menu with hundreds of rows.
    @ViewBuilder
    private func defaultModel(_ provider: ProviderInfo) -> some View {
        if !provider.models.isEmpty {
            let binding = Binding(
                get: { provider.defaultModel },
                set: { model in Task { await setDefaultModel(provider.id, model) } }
            )
            CbSettingRow(title: L("Default model")) {
                ModelChoice(title: L("Default model"), groups: [ModelGroup(provider)], selection: binding) {
                    Picker(L("Default model"), selection: binding) {
                        ForEach(provider.models) { model in
                            Text(model.label).tag(model.id)
                        }
                    }
                    .pickerStyle(.menu)
                }
                .labelsHidden()
                // Capped: a menu picker's label grows as wide as its longest model name and would push the title out of the row.
                .frame(maxWidth: 170, alignment: .trailing)
                .accessibilityIdentifier("default-model-\(provider.id)")
            }
            defaultLevel(provider)
        }
    }

    /// The default effort level next to the default model: the effort level of every chat of this provider without its own,
    /// clamped to that model at run time. The levels of the default model come from the SAME building block as every effort
    /// picker, without an empty entry (the default IS a level). No row if the provider has no effort level, the default model
    /// has no levels, or the server sends no default.
    @ViewBuilder
    private func defaultLevel(_ provider: ProviderInfo) -> some View {
        let catalog = data?.effortCatalog ?? []
        if let level = provider.defaultEffort, !level.isEmpty,
           EffortSelection.shows(catalog, provider: provider.id, model: provider.defaultModel) {
            CbSettingRow(title: L("Default effort")) {
                Picker(L("Default effort"), selection: Binding(
                    get: { level },
                    set: { fresh in Task { await setDefaultEffort(provider.id, fresh) } }
                )) {
                    ForEach(EffortSelection.entries(catalog, provider: provider.id, model: provider.defaultModel, current: level, empty: "").filter { !$0.id.isEmpty }) {
                        Text($0.label).tag($0.id)
                    }
                }
                .pickerStyle(.menu)
                .labelsHidden()
                .frame(maxWidth: 170, alignment: .trailing)
                .accessibilityIdentifier("default-level-\(provider.id)")
            }
        }
    }

    @ViewBuilder
    private func capsRow(_ provider: ProviderInfo) -> some View {
        if let caps = provider.caps {
            // The same capabilities in the same order as `CAPS` on the web client.
            let entries: [(String, Bool)] = [
                (L("Permission prompts"), caps.permissionPrompt),
                (L("Plan mode"), caps.plan),
                (L("Reasoning effort"), caps.effort),
                (L("Images"), caps.vision)
            ]
            // Only what is missing, as one quiet line; nothing when the provider can do everything.
            let missing = entries.filter { !$0.1 }.map(\.0)
            if !missing.isEmpty {
                Text(L("Without: {list}", ["list": missing.joined(separator: ", ")]))
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
        }
    }

    /// "Connected · Max": the state and, for Claude, the plan.
    private func statusLine(_ provider: ProviderInfo) -> String {
        guard provider.connected else { return L("Not connected") }
        guard provider.id == "claude", let plan = account?.subscriptionType else { return L("Connected") }
        return "\(L("Connected")) · \(planLabels[plan] ?? plan)"
    }

    // ── Loading and saving ──

    /// `failure`: why the change before this reload did not succeed. The page then shows the server's state again, and the reason stays.
    private func load(after failure: String = "") async {
        guard let client = session.client else { return }
        loading = true
        defer { loading = false }
        do {
            data = try await client.get("/api/providers")
            account = try? await client.get("/api/account")
            error = failure
        } catch is CancellationError {
            return
        } catch {
            self.error = error.localizedDescription
        }
        await loadOpenRouter()
        await loadQuotas()
    }

    /// Access to OpenRouter. A failure leaves the last state in place (or `nil`, then no toggles) and announces itself. `failure` as in `load`.
    private func loadOpenRouter(after failure: String = "") async {
        guard let client = session.client else { return }
        do {
            openrouter = try await client.loadOpenRouterAccess()
            openrouterError = failure
        } catch is CancellationError {
            return
        } catch {
            openrouterError = error.localizedDescription
        }
    }

    /// The usage routes, but only when the set of connected providers has changed since last time (see `measuredFor`).
    /// A failure deletes nothing: the last measured value stays, as with the header rings.
    private func loadQuotas() async {
        guard let client = session.client else { return }
        let connected = (data?.providers ?? []).filter(\.connected).map(\.id).sorted().joined(separator: ",")
        guard measuredFor != connected else { return }
        measuredFor = connected
        if let usage: ClaudeUsage = try? await client.get("/api/usage") { claudeUsage = usage }
        if let usage: CodexUsage = try? await client.get("/api/usage/codex") { codexUsage = usage }
        if openRouterInfo?.connected == true || openrouter?.keySet == true {
            if let g = try? await client.loadOpenRouterCredit() { credit = g }
        } else {
            credit = nil
        }
        // Cut short (the sign-in ended meanwhile): not measured, the next load asks again.
        if Task.isCancelled { measuredFor = nil }
    }

    /// Saves the access: BOTH toggles always (required by the contract), the key only on "Save". Afterwards the route re-reads
    /// the state, so the toggles show what the server holds, not what was typed.
    private func save(_ snapshot: OpenRouterAccess, withKey: Bool) async {
        guard let client = session.client else { return }
        busy = withKey ? "openrouter-save" : nil
        defer { busy = nil }
        let body = OpenRouterAccessBody(
            onlyWithoutSaving: snapshot.onlyWithoutSaving,
            noDataUsage: snapshot.noDataUsage,
            apiKey: withKey ? key : nil
        )
        do {
            openrouter = try await client.setOpenRouterAccess(body)
            openrouterError = ""
            guard withKey else { measuredFor = nil; return await load() }
            key = ""
            credit = nil // of the key before
            await reread()
        } catch {
            await loadOpenRouter(after: error.localizedDescription)
        }
    }

    private func removeKey() async {
        guard let client = session.client else { return }
        busy = UsageContract.openrouterId
        defer { busy = nil }
        do {
            openrouter = try await client.removeOpenRouterKey()
            openrouterError = ""
            await reread()
        } catch {
            openrouterError = error.localizedDescription
        }
    }

    private func setActive(_ id: String) async {
        guard let client = session.client else { return }
        struct Body: Encodable { let provider: String }
        switching = id
        defer { switching = nil }
        await change { _ = try await client.send("/api/provider", body: Body(provider: id)) }
    }

    private func setDefaultModel(_ provider: String, _ model: String) async {
        guard let client = session.client else { return }
        struct Body: Encodable { let provider: String; let model: String }
        await change { _ = try await client.send("/api/default-model", method: .put, body: Body(provider: provider, model: model)) }
    }

    private func setDefaultEffort(_ provider: String, _ effort: String) async {
        guard let client = session.client else { return }
        struct Body: Encodable { let provider: String; let effort: String }
        await change { _ = try await client.send("/api/default-effort", method: .put, body: Body(provider: provider, effort: effort)) }
    }

    private func logout(_ id: String) async {
        busy = id
        defer { busy = nil }
        var failure = ""
        do { try await signOut(id, nil) } catch { failure = error.localizedDescription }
        await reread(after: failure)
    }

    /// `account`: a further one; `nil` = the first.
    private func signOut(_ provider: String, _ account: String?) async throws {
        guard let client = session.client else { return }
        if provider == UsageContract.openrouterId {
            openrouter = try await client.removeOpenRouterKey()
            return
        }
        // 200 also when the CLI failed: then `ok` is false and `output` carries its text.
        struct Outcome: Decodable { let ok: Bool?; let output: String? }
        struct Body: Encodable { let account: String? }
        let r: Outcome = try await client.post(provider == "claude" ? "/api/account/logout" : "/api/account/codex/logout", body: Body(account: account))
        if r.ok == false {
            throw APIError(status: 200, message: r.output.flatMap { $0.isEmpty ? nil : $0 } ?? L("Signing out failed."))
        }
    }

    /// The key of the first account goes the way it always went: with both toggles as the server holds them.
    private func saveFirstKey(_ fresh: String) async throws {
        guard let client = session.client else { return }
        let access = try await client.loadOpenRouterAccess()
        openrouter = try await client.setOpenRouterAccess(OpenRouterAccessBody(onlyWithoutSaving: access.onlyWithoutSaving, noDataUsage: access.noDataUsage, apiKey: fresh))
    }

    /// Send a change, then show what the server holds, and why the change did not succeed.
    private func change(_ request: () async throws -> Void) async {
        var failure = ""
        do { try await request() } catch { failure = error.localizedDescription }
        await load(after: failure)
    }
}

/// The terminal of a running sign-in. It belongs to the page, not to its row: a list lets go of a row that is scrolled out of sight, and
/// the sign-in would end with it.
@MainActor
final class LoginConsole: ObservableObject {
    @Published private(set) var terminal: TerminalSession?
    @Published private(set) var error = ""
    private var round = 0

    /// `account`: a further one signs in, in its own place; `nil` = the first. `code`: a code to enter on the provider's page. The answer is
    /// what ends this one, and only this one: the page may have begun the next before it lets go of it.
    func start(_ path: String, account: String?, code: Bool, client: APIClient) -> Int {
        struct Body: Encodable { let account: String?; let device: Bool? }
        return start(client: client) { try await client.post(path, body: Body(account: account, device: code ? true : nil)) }
    }

    /// `ask`: starts the sign-in, wherever it runs, and says which terminal it has.
    func start(client: APIClient, ask: @escaping () async throws -> TerminalSessionResponse) -> Int {
        end(round)
        let mine = round
        // Not cancelled by `end`: what the server starts meanwhile has to be ended, too.
        Task {
            do {
                let response = try await ask()
                let created = TerminalSession(id: UUID().uuidString, title: "", termId: response.id, client: client, apiBase: "")
                guard response.available, !response.id.isEmpty else {
                    // Nobody will see it here, so what runs does not go on behind it.
                    if !response.id.isEmpty { leave(created) }
                    if mine == round { error = response.error ?? L("Login not available") }
                    return
                }
                guard mine == round else { return leave(created) }
                terminal = created
                await created.start()
            } catch {
                if mine == round { self.error = error.localizedDescription }
            }
        }
        return mine
    }

    func end(_ mine: Int) {
        guard mine == round else { return }
        round += 1
        error = ""
        if let terminal { leave(terminal) }
        terminal = nil
    }

    /// Unheard on purpose: the sign-in is over, or the page that could say it is leaving.
    private func leave(_ terminal: TerminalSession) { Task { try? await terminal.kill() } }
}

/// Login console for `claude auth login` / `codex login`, the same PTY bridge as on the desktop.
struct AuthLoginConsoleView: View {
    @ObservedObject var login: LoginConsole
    let title: String

    private var terminal: TerminalSession? { login.terminal }
    @State private var input = ""
    @State private var scrollPosition = ScrollPosition(edge: .bottom)

    var body: some View {
        VStack(alignment: .leading, spacing: 7) {
            HStack {
                Text(title.uppercased())
                    .cbFont(10, weight: .semibold)
                    .foregroundStyle(.secondary)
                Spacer()
                Button(L("Paste")) {
                    if let text = UIPasteboard.general.string { terminal?.send(text) }
                }
                .font(.caption)
            }
            if !login.error.isEmpty {
                Text(login.error).font(.caption).foregroundStyle(.red)
            }
            if let terminal {
                AuthConsoleOutput(session: terminal, scrollPosition: $scrollPosition)
                ToldLine(told: terminal.told)
                HStack(spacing: 7) {
                    TextField(L("Input"), text: $input)
                        .cbFont(12, design: .monospaced)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .submitLabel(.send)
                        .onSubmit { submit() }
                    Button(L("Send")) { submit() }
                        .font(.caption)
                }
            } else if login.error.isEmpty {
                CbLoading(compact: true)
            }
        }
    }

    private func submit() {
        let text = input
        input = ""
        terminal?.send(text + "\r")
    }
}

private struct AuthConsoleOutput: View {
    @ObservedObject var session: TerminalSession
    @Binding var scrollPosition: ScrollPosition

    var body: some View {
        ScrollView([.vertical, .horizontal]) {
            Text(session.output.isEmpty ? " " : session.output)
                .cbFont(10.5, design: .monospaced)
                .textSelection(.enabled)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(8)
        }
        .frame(height: 220)
        .scrollPosition($scrollPosition)
        .background(.cbElevated, in: RoundedRectangle(cornerRadius: 10))
        .onChange(of: session.output) { scrollPosition.scrollTo(edge: .bottom) }
        .accessibilityIdentifier("auth-console")
    }
}
