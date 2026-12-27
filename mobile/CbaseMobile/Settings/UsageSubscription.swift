import SwiftUI

// Usage → Claude or Codex. At the top the window bar `session · week · 30d`, the same windows the ring measures (start = reset
// minus window length from the server's last snapshot; without a snapshot it slides, and the label then says "Last 5 hrs" /
// "Last 7 days"). Below it, as the main number, the API equivalent with its breakdown and the hint that the subscription does
// its own accounting; then tokens (cache read and write SEPARATE: the most expensive item used to be invisible inside
// "Cache"), subagent share, per model, background tasks per role, chats (+ "N more") and the history over 30 days. Claude
// additionally: ALL limits of the last snapshot with "measured N min ago" and the credit balance (extra usage), per account
// (`UsageLimitGroup`, UsageAccounts.swift, which also holds the filter by account).
//
// Only what the server stored is read (`/api/usage/*` reads the database and snapshot, never a fetch from the provider). The
// credit balance comes from `/api/usage`, the same route as the header rings, which the app asks anyway.
//
// Identifiers: `usage-equivalent`, `usage-tokens`, `usage-subagent-share`, `usage-chat-<chatId>`, `usage-limit-<id>`,
// `usage-claude-measured`, `usage-credit`.
struct UsageSubscriptionView: View {
    @EnvironmentObject private var session: SessionStore
    @EnvironmentObject private var state: AppState
    let provider: String

    @State private var window = "session"
    /// The last answer per window; switching back shows the old state at once while the new one loads.
    @State private var consumption: [String: UsageConsumption] = [:]
    @State private var error = ""
    @State private var history: UsageHistory?
    @State private var historyLoad = FirstLoad()
    @StateObject private var accounts = AccountsModel()
    @State private var picked = ""
    /// Counts the pulls: the limits below read again.
    @State private var round = 0

    private var several: [ProviderAccount] { accounts.several(provider) }
    private var filter: AccountFilter { AccountFilter(picked: picked, ours: state.activeChoice?[provider] ?? "") }
    private var account: String? { filter.account(several, window: window) }
    /// Under which key an answer lies.
    private func place(_ window: String) -> String { "\(window) \(filter.account(several, window: window) ?? "")" }

    var body: some View {
        CbList {
            CbSettingGroup {
                UsageWindowBar(provider: provider, window: $window) { consumption[place($0)]?.windowKnown ?? true }
                AccountFilterRow(several: several, window: window, filter: filter, picked: $picked)
                if let v = consumption[place(window)] { usageSinceRow(v) }
            }

            if let v = consumption[place(window)] {
                if let s = v.sums, !s.empty {
                    UsageEquivalentGroup(sums: s)
                    UsageTokenGroup(consumption: v, sums: s)
                    UsageModelGroup(provider: provider, models: v.models)
                    UsageBackgroundGroup(provider: provider, rows: v.background)
                    UsageChatGroup(provider: provider, chats: v.chats, additional: v.chatsAdditional)
                } else {
                    Section {
                        Text(L("Nothing was recorded in this time window."))
                            .font(.caption)
                            .foregroundStyle(.secondary)
                            .accessibilityIdentifier("usage-empty")
                    }
                }
            } else {
                Section { usageLoadRow(error: error) { await loadConsumption() } }
            }

            if let history {
                UsageHistoryGroup(provider: provider, history: history)
            } else if let unread = historyLoad.unread {
                Section { CbUnread(reason: unread) { await loadRest() } }
            }

            if provider == "claude" {
                if several.isEmpty { UsageLimitGroup(account: nil, round: round) }
                ForEach(filter.inOrder(several)) { UsageLimitGroup(account: $0, round: round) }
            }
        }
        .navigationTitle(usageSubpageWord(provider))
        .navigationBarTitleDisplayMode(.inline)
        .task(id: place(window)) { await loadConsumption() }
        .task(id: filter.chosen(several)) { await loadRest() }
        .task(id: state.accountsTick) { await accounts.read(session.client) }
        .cbRefreshable {
            consumption = [:]
            await loadConsumption()
            await loadRest()
            round += 1
        }
    }

    // ── Loading ──

    private func loadConsumption() async {
        guard let client = session.client else { return }
        let selected = place(window)
        do {
            let v = try await client.loadConsumption(provider: provider, window: window, account: account)
            consumption[selected] = v
            error = ""
        } catch is CancellationError {
            return
        } catch {
            // The last shown state stays; only a window with no state at all shows the error.
            self.error = error.localizedDescription
        }
    }

    /// The history is independent of the window, its own attempt: one failure must not take the numbers above with it.
    private func loadRest() async {
        guard let client = session.client else { return }
        // The days of another account are none of this one's.
        if history?.account != filter.chosen(several) { (history, historyLoad) = (nil, FirstLoad()) }
        historyLoad.begin()
        do {
            history = try await client.loadHistory(provider: provider, account: filter.chosen(several))
            historyLoad.read()
        } catch { historyLoad.failed(error) }
    }
}
