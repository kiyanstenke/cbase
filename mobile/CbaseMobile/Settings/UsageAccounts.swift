import SwiftUI

// ── Usage per account ───────────────────────────────────────────────────────────────────────────
//
// Where a provider has several accounts, its subpage in Settings → Usage shows the limits or the credit of each under its label, and a filter for
// whose consumption is shown. With one account nothing of this is on the page. Twin of `useAccountFilter` in
// web/src/components/settings/UsageKit.tsx.
//
// Identifiers: `usage-account`, `usage-account-<id>`.

/// `session` and `week` begin at the reset of ONE account, so there one is always named: until somebody chooses that of the open workspace,
/// whose ring leads here. The longer windows and the history begin with all.
struct AccountFilter: Equatable {
    /// "" = nobody chose.
    var picked = ""
    /// What the open workspace works with; "" = not known.
    var ours = ""

    static func oneOnly(_ window: String) -> Bool { window == "session" || window == "week" }

    /// Whose consumption the window shows; `nil` = all of them, or the only one there is.
    func account(_ several: [ProviderAccount], window: String) -> String? {
        chosen(several) ?? (Self.oneOnly(window) ? inOrder(several).first?.id : nil)
    }
    /// That of the open workspace in front.
    func inOrder(_ several: [ProviderAccount]) -> [ProviderAccount] { several.filter { $0.id == ours } + several.filter { $0.id != ours } }
    func chosen(_ several: [ProviderAccount]) -> String? { several.contains { $0.id == picked } ? picked : nil }
}

struct AccountFilterRow: View {
    let several: [ProviderAccount]
    let window: String
    let filter: AccountFilter
    @Binding var picked: String

    var body: some View {
        if !several.isEmpty {
            Picker(L("Account"), selection: Binding(get: { filter.account(several, window: window) ?? "" }, set: { picked = $0 })) {
                if !AccountFilter.oneOnly(window) { Text(L("All accounts")).tag("") }
                ForEach(several) { Text(verbatim: $0.label).tag($0.id) }
            }
            .pickerStyle(.menu)
            .font(.subheadline)
            .accessibilityIdentifier("usage-account")
        }
    }
}

/// Claude: all limits of the last snapshot and the credit balance, of one account; `account: nil` = the only one there is.
struct UsageLimitGroup: View {
    @EnvironmentObject private var session: SessionStore
    let account: ProviderAccount?
    /// Counts the pulls of the page.
    let round: Int

    @State private var limits: ClaudeLimits?
    @State private var limitsLoad = FirstLoad()
    @State private var claudeUsage: ClaudeUsage?

    var body: some View {
        CbSettingGroup(title: account?.label ?? L("Limits"), hint: account?.connected == false ? nil : measuredText) {
            if account?.connected == false {
                Text(L("Not signed in")).font(.caption).foregroundStyle(.secondary)
            } else {
                if let limits {
                    if limits.window.isEmpty {
                        Text(L("No usage data available."))
                            .font(.caption)
                            .foregroundStyle(.secondary)
                    }
                    ForEach(limits.window) { f in limitRow(f) }
                } else {
                    CbUnread(reason: limitsLoad.unread ?? "") { await load() }
                }
                creditRow
            }
        }
        .task(id: round) { await load() }
    }

    /// "measured 4 min ago": the state is a snapshot, and how old it is belongs next to the number.
    private var measuredText: String? {
        guard let limits else { return nil }
        guard let measuredAt = limits.measuredAt else { return L("Never measured.") }
        let minutes = max(0, Int(Date().timeIntervalSince(measuredAt) / 60))
        return minutes < 1 ? L("measured just now") : L("measured {n} min ago", ["n": minutes])
    }

    private func limitRow(_ f: ClaudeLimitWindow) -> some View {
        VStack(alignment: .leading, spacing: 5) {
            HStack {
                Text(f.title).font(.caption).foregroundStyle(.secondary)
                Spacer()
                Text(f.percent.map { L("{p} % used", ["p": Int(max(0, min(100, $0)).rounded())]) } ?? "—")
                    .font(.caption.weight(.semibold))
                    .monospacedDigit()
            }
            if let p = f.percent { CbProgressBar(percent: p, tone: cbToneFor(p)) }
            if let reset = f.resetsAt {
                Text(L("resets {reset}", ["reset": locWeekdayTime(reset)]))
                    .cbFont(10)
                    .foregroundStyle(.secondary)
            }
        }
        .padding(.vertical, 1)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("usage-limit-\(f.id)")
    }

    /// The credit balance ("extra usage"): shown ONLY when the account has a credit pot at all (`active`); an account without a
    /// pot and one with an empty pot are two different things. No bar: credit does not run back.
    @ViewBuilder private var creditRow: some View {
        if let g = claudeUsage?.credit, g.active {
            VStack(alignment: .leading, spacing: 2) {
                HStack {
                    Text(L("Credits")).font(.caption).foregroundStyle(.secondary)
                    Spacer()
                    if let percent = g.percent {
                        Text(L("{p} % used", ["p": Int(max(0, min(100, percent)).rounded())]))
                            .font(.caption.weight(.semibold))
                            .monospacedDigit()
                    }
                }
                if let text = Self.creditText(g) {
                    Text(text)
                        .cbFont(10)
                        .foregroundStyle(.secondary)
                        .monospacedDigit()
                }
                if g.blocked, !g.reason.isEmpty {
                    Text(L("Blocked: {reason}", ["reason": g.reason]))
                        .cbFont(10)
                        .foregroundStyle(.red)
                }
            }
            .padding(.vertical, 3)
            .accessibilityIdentifier("usage-credit")
        }
    }

    /// "USD 2.40 of USD 20.00 spent", for an explicitly unlimited pot without a cap. Nothing is converted: `limit` and the amount
    /// spent arrive finished in the server's currency unit.
    private static func creditText(_ g: CreditStatus) -> String? {
        guard let consumed = g.consumed else { return nil }
        let currency = g.currency.isEmpty ? "USD" : g.currency
        let consumedText = locFormattedMoney(consumed, currency: currency)
        if g.unlimited { return L("{used} spent (no cap)", ["used": consumedText]) }
        guard let cap = g.limit else { return L("{used} spent", ["used": consumedText]) }
        return L("{used} of {limit} spent",
                 ["used": consumedText, "limit": locFormattedMoney(cap, currency: currency)])
    }

    private func load() async {
        guard let client = session.client, account?.connected != false else { return }
        limitsLoad.begin()
        do {
            limits = try await client.loadClaudeLimits(account: account?.further)
            limitsLoad.read()
        } catch { limitsLoad.failed(error) }
        if let u: ClaudeUsage = try? await client.ofAccount("/api/usage", account?.further) { claudeUsage = u }
    }
}
