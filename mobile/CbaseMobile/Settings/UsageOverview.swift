import SwiftUI

// Usage → Overview: per subscription provider the ring (window + reset, the same calculation as header and provider card,
// `subscriptionQuota`) and the equivalent value of the last 30 days; OpenRouter with the cost of the last 30 days and the credit;
// the number of waiting items with the way to "At limit". Every row leads to its subpage.
//
// Every number loads on its own (`try?` per route): one route failing must not take the other rows with it, and a number that
// did not arrive shows as "—", never as 0.
//
// Identifiers: `usage-overview-<subpage>`, with several accounts of a provider `usage-overview-<account>`, one row for each.
struct UsageOverviewView: View {
    @EnvironmentObject private var session: SessionStore
    @EnvironmentObject private var state: AppState

    @StateObject private var accounts = AccountsModel()
    /// Per account; the first one's id is that of its provider.
    @State private var claudeUsage: [String: ClaudeUsage] = [:]
    @State private var codexUsage: [String: CodexUsage] = [:]
    @State private var credit: [String: OpenRouterCredit] = [:]
    /// Per provider, and per account under "of <id>".
    @State private var thirty: [String: UsageConsumption] = [:]
    @State private var waiting: Int?
    @State private var loaded = false

    var body: some View {
        CbList {
            CbSettingGroup(title: L("Plan quotas")) {
                ForEach(UsageContract.subscriptionProvider, id: \.self) { id in
                    let several = accounts.several(id)
                    if several.isEmpty { link(id) { subscriptionRow(id, nil) } }
                    ForEach(several) { a in link(id, a) { subscriptionRow(id, a) } }
                }
            }
            CbSettingGroup(title: "OpenRouter") {
                let several = accounts.several(UsageContract.openrouterId)
                if several.isEmpty { link(UsageContract.openrouterId) { openRouterRow(nil) } }
                ForEach(several) { a in link(UsageContract.openrouterId, a) { openRouterRow(a) } }
            }
            CbSettingGroup(title: L("At the limit")) {
                link("limit") { limitRow }
            }
        }
        .navigationTitle(L("Overview"))
        .navigationBarTitleDisplayMode(.inline)
        .task { await load() }
        .task(id: state.accountsTick) { await loadAccounts() }
        .cbRefreshable {
            await load()
            await loadAccounts()
        }
    }

    private func link<Content: View>(_ page: String, _ account: ProviderAccount? = nil, @ViewBuilder content: () -> Content) -> some View {
        NavigationLink {
            UsageSubpage(page: page)
                .environmentObject(session)
                .environmentObject(state)
        } label: {
            content()
        }
        .accessibilityIdentifier("usage-overview-\(account?.id ?? page)")
    }

    /// `account`: one of several; `nil` = the only one there is.
    private func subscriptionRow(_ id: String, _ account: ProviderAccount?) -> some View {
        let equivalent = thirty[account.map { "of \($0.id)" } ?? id]?.sums?.equivalentUsd, place = account?.id ?? id
        return HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 4) {
                HStack(spacing: 6) {
                    usageMarker(id)
                    Text(verbatim: account?.label ?? usageSubpageWord(id)).font(.subheadline.weight(.medium))
                }
                Text(loaded ? L("{amount} API value in 30 days", ["amount": usageUsdText(equivalent)]) : L("Loading…"))
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .monospacedDigit()
            }
            Spacer(minLength: 8)
            if let k = subscriptionQuota(id, claude: claudeUsage[place], codex: codexUsage[place]) {
                subscriptionRing(k, size: 40)
            } else if loaded {
                Text(account?.connected == false ? L("Not signed in") : id == "codex" && codexUsage[place]?.connected == false ? L("Not connected.") : "—")
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
        }
        .padding(.vertical, 2)
    }

    private func openRouterRow(_ account: ProviderAccount?) -> some View {
        let cost = thirty[account.map { "of \($0.id)" } ?? UsageContract.openrouterId]?.sums?.costUsd
        let credit = credit[account?.id ?? UsageContract.openrouterId]
        return HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 4) {
                HStack(spacing: 6) {
                    usageMarker(UsageContract.openrouterId)
                    Text(verbatim: account?.label ?? "OpenRouter").font(.subheadline.weight(.medium))
                }
                Text(loaded ? L("{amount} costs in 30 days", ["amount": usageUsdText(cost)]) : L("Loading…"))
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .monospacedDigit()
            }
            Spacer(minLength: 8)
            VStack(alignment: .trailing, spacing: 2) {
                CbOverline(L("Credits"))
                Text(credit?.known == true ? usageUsdText(credit?.restUsd) : "—")
                    .cbFont(14, weight: .semibold)
                    .monospacedDigit()
            }
        }
        .padding(.vertical, 2)
    }

    private var limitRow: some View {
        HStack(spacing: 12) {
            usageMarker("limit")
            Text(limitText)
                .font(.subheadline)
            Spacer(minLength: 0)
        }
        .padding(.vertical, 2)
    }

    private var limitText: String {
        guard let waiting else { return loaded ? "—" : L("Loading…") }
        if waiting == 0 { return L("Nothing is waiting for a reset") }
        return waiting == 1 ? L("1 run is waiting for a reset") : L("{n} runs are waiting for a reset", ["n": waiting])
    }

    private func load() async {
        guard let client = session.client else { return }
        async let claude: ClaudeUsage? = try? client.get("/api/usage")
        async let codex: CodexUsage? = try? client.get("/api/usage/codex")
        async let c30 = try? client.loadConsumption(provider: "claude", window: "30d")
        async let x30 = try? client.loadConsumption(provider: "codex", window: "30d")
        async let o30 = try? client.loadConsumption(provider: UsageContract.openrouterId, window: "30d")
        async let g = try? client.loadOpenRouterCredit()
        async let wait: AutoContinueDoc? = try? client.get("/api/auto-continue")
        let (cu, xu, cv, xv, ov, gu, wd) = await (claude, codex, c30, x30, o30, g, wait)
        if let cu { claudeUsage["claude"] = cu }
        if let xu { codexUsage["codex"] = xu }
        var fresh = thirty
        if let cv { fresh["claude"] = cv }
        if let xv { fresh["codex"] = xv }
        if let ov { fresh[UsageContract.openrouterId] = ov }
        thirty = fresh
        if let gu { credit[UsageContract.openrouterId] = gu }
        if let wd { waiting = wd.waiting.count }
        loaded = true
    }

    /// Where a provider has several: the numbers of each, one failing on its own.
    private func loadAccounts() async {
        guard let client = session.client else { return }
        await accounts.read(client)
        for provider in UsageContract.provider {
            for a in accounts.several(provider) {
                if let v = try? await client.loadConsumption(provider: provider, window: "30d", account: a.id) { thirty["of \(a.id)"] = v }
                guard a.connected, let further = a.further else { continue }
                switch provider {
                case "claude": if let u: ClaudeUsage = try? await client.ofAccount("/api/usage", further) { claudeUsage[a.id] = u }
                case "codex": if let u: CodexUsage = try? await client.ofAccount("/api/usage/codex", further) { codexUsage[a.id] = u }
                default: if let g = try? await client.loadOpenRouterCredit(account: further) { credit[a.id] = g }
                }
            }
        }
    }
}
