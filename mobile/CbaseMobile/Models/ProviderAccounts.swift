import Foundation

// Accounts of the providers: several per provider, one chosen per workspace. The lists of the server's contract
// (server/backend/electron/server/account/accounts-contract.js) stand here a second time; web/test/accounts-binding-ios.test.mjs pins them to
// it. Twin of web/src/lib/api/accounts.ts. The first account of a provider has the provider's own id, a further one its own.
//
// Empty is not unknown: an answer without `accounts` comes from a server that knows only the first ones. No request names the first one,
// so such a server goes on answering.

enum AccountContract {
    static let codes = ["known": "KEY_KNOWN", "first": "FIRST_ACCOUNT", "inUse": "ACCOUNT_IN_USE", "unknown": "UNKNOWN_ACCOUNT", "signedOut": "SIGNED_OUT"]
    static let nameMax = 80
    /// On /api/events: a choice was stored · an account was added, renamed, signed in or out, removed.
    static let choiceEvent = "workspace_accounts"
    static let accountsEvent = "accounts_changed"
}

struct ProviderAccount: Decodable, Identifiable, Hashable, Sendable {
    let id: String
    let provider: String
    /// Cannot be removed, only signed out.
    let first: Bool
    /// What the person typed; `label` is what every screen shows.
    let name: String
    let label: String
    let address: String
    let plan: String
    let connected: Bool
    /// The workspaces that work with it, and how much runs with it now.
    let workspaces: [String]
    let running: Int

    enum CodingKeys: String, CodingKey { case id, provider, first, name, label, address, plan, connected, workspaces, running }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = c.str(.id)
        provider = c.str(.provider)
        first = c.bool(.first)
        name = c.str(.name)
        label = c.str(.label, id)
        address = c.str(.address)
        plan = c.str(.plan)
        connected = c.bool(.connected)
        workspaces = (try? c.decodeIfPresent([String].self, forKey: .workspaces)) ?? []
        running = c.int(.running)
    }

    /// Named in a request; `nil` for the first one, which every route means when nothing is said.
    var further: String? { Self.further(id) }
    static func further(_ id: String?) -> String? { id.flatMap { $0.isEmpty || UsageContract.provider.contains($0) ? nil : $0 } }

    private static let planWords = ["team": "Team", "pro": "Pro", "max": "Max", "plus": "Plus", "business": "Business", "enterprise": "Enterprise", "free": "Free"]
    /// "Team · team@example.com" under the label; what the label says already is not said twice.
    var about: String { [Self.planWords[plan] ?? plan, address].filter { !$0.isEmpty && !label.components(separatedBy: " · ").contains($0) }.joined(separator: " · ") }
}

/// One account per provider: what the work of a workspace uses. A provider the server says nothing about works with its first one.
struct AccountChoice: Codable, Hashable, Sendable {
    var claude = "claude"
    var codex = "codex"
    var openrouter = "openrouter"

    enum CodingKeys: String, CodingKey { case claude, codex, openrouter }

    init() {}
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        claude = c.str(.claude, "claude")
        codex = c.str(.codex, "codex")
        openrouter = c.str(.openrouter, "openrouter")
    }
    init(event: JSONValue?) {
        claude = event?["claude"]?.stringValue ?? "claude"
        codex = event?["codex"]?.stringValue ?? "codex"
        openrouter = event?["openrouter"]?.stringValue ?? "openrouter"
    }

    subscript(provider: String) -> String {
        switch provider {
        case "claude": return claude
        case "codex": return codex
        case "openrouter": return openrouter
        default: return provider
        }
    }
}

/// A sign-in the server has ended, because that account is connected already: whose, and the sentence with the name it is connected under.
struct RefusedSignIn: Decodable, Equatable, Sendable {
    let account: String
    let error: String

    enum CodingKeys: String, CodingKey { case account, error }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        account = c.str(.account)
        error = c.str(.error)
    }
}

/// Why an account is not removed yet (409 ACCOUNT_IN_USE).
struct AccountInUse: Equatable, Sendable {
    struct Place: Identifiable, Equatable, Sendable { let id: String; let name: String }
    let workspaces: [Place]
    /// Chats, each under its title; work without a chat has only the title.
    let running: [Place]

    init?(_ error: Error) {
        guard let e = error as? APIError, e.code == AccountContract.codes["inUse"] else { return nil }
        func places(_ key: String, _ id: String, _ name: String) -> [Place] {
            (e.body?[key]?.arrayValue ?? []).compactMap { row in
                let place = Place(id: row[id]?.stringValue ?? "", name: row[name]?.stringValue ?? "")
                return place.id.isEmpty && place.name.isEmpty ? nil : place
            }
        }
        workspaces = places("workspaces", "id", "name")
        running = places("running", "chatId", "title")
    }
}

extension Array where Element == ProviderAccount {
    /// The accounts of a provider if there is something to choose, otherwise none.
    func several(_ provider: String) -> [ProviderAccount] {
        let mine = filter { $0.provider == provider }
        return mine.count > 1 ? mine : []
    }
}

// ── Routes ──────────────────────────────────────────────────────────────────

extension APIClient {
    /// The accounts and the sign-ins that were refused; none from an older server.
    struct AccountList: Decodable {
        var accounts: [ProviderAccount] = []
        var refused: [RefusedSignIn] = []

        enum CodingKeys: String, CodingKey { case accounts, refused }
        init() {}
        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            accounts = try c.decode([ProviderAccount].self, forKey: .accounts)
            refused = c.list(.refused, RefusedSignIn.self).filter { !$0.account.isEmpty && !$0.error.isEmpty }
        }
    }
    private struct AccountAnswer: Decodable { let account: ProviderAccount }
    private struct ChoiceAnswer: Decodable { let accounts: AccountChoice }

    /// An older server has no list: then there is nothing to choose.
    func loadSignIns() async throws -> AccountList {
        do { return try await get("/api/accounts", timeout: 30) } catch let error as APIError where error.status == 404 { return AccountList() }
    }
    func loadAccounts() async throws -> [ProviderAccount] { try await loadSignIns().accounts }

    /// The body says only what is meant: a field left out is not sent.
    struct AccountFields: Encodable {
        var provider: String?
        var name: String?
        var apiKey: String?
    }

    func addAccount(_ fields: AccountFields) async throws -> ProviderAccount {
        let answer: AccountAnswer = try await post("/api/accounts", body: fields)
        return answer.account
    }

    func changeAccount(_ id: String, _ fields: AccountFields) async throws { try await send("/api/accounts/\(id)", method: .patch, body: fields) }

    func removeAccount(_ id: String) async throws { try await send("/api/accounts/\(id)", method: .delete) }

    func chooseAccount(workspaceId: String, provider: String, account: String) async throws -> AccountChoice {
        struct Body: Encodable { let provider: String; let account: String }
        let answer: ChoiceAnswer = try await put("/api/workspaces/\(workspaceId)/accounts", body: Body(provider: provider, account: account))
        return answer.accounts
    }

    /// `/api/providers` as the accounts of the workspace see it: connected, models, default. Without a workspace, or with one that is
    /// gone, as the first ones do.
    func loadProviders<T: Decodable>(workspaceId: String?, timeout: TimeInterval? = nil) async throws -> T {
        if let workspaceId, !workspaceId.isEmpty {
            do { return try await get("/api/providers", query: [URLQueryItem(name: "workspace", value: workspaceId)], timeout: timeout) }
            catch let error as APIError where error.status == 404 {}
        }
        return try await get("/api/providers", timeout: timeout)
    }

    /// What is left and what was used, of one account; `nil` = the first one.
    func ofAccount<T: Decodable>(_ path: String, _ account: String?, timeout: TimeInterval? = nil) async throws -> T {
        try await get(path, query: Self.accountItem(account), timeout: timeout)
    }
    static func accountItem(_ account: String?) -> [URLQueryItem] { account.map { [URLQueryItem(name: "account", value: $0)] } ?? [] }
}

// ── The list as a page holds it ─────────────────────────────────────────────

/// Every account with its state. Reads each login on the server: for settings and sign-in, nothing polls it. `AppState.accountsTick` says
/// when something about them changed.
@MainActor
final class AccountsModel: ObservableObject {
    /// `nil` = not read.
    @Published private(set) var all: [ProviderAccount]?
    @Published private(set) var load = FirstLoad()
    /// Counts the lists read: what a row measured of its account is measured again with each.
    @Published private(set) var reads = 0
    private var turn = 0

    /// Only the answer to the last question counts.
    func read(_ client: APIClient?) async {
        guard let client else { return }
        turn += 1
        let mine = turn
        load.begin()
        do {
            let list = try await client.loadAccounts()
            guard mine == turn else { return }
            all = list
            reads += 1
            load.read()
        } catch { if mine == turn { load.failed(error) } }
    }

    func several(_ provider: String) -> [ProviderAccount] { (all ?? []).several(provider) }
}

/// The sign-in that is open on a page. An account created for it goes with it — with "Cancel", with the page, with another sign-in in its
/// place —, unless the sign-in got through in the same moment. If that cannot be told it stays, and its row offers the removal.
@MainActor
final class SignInModel: ObservableObject {
    /// `account`: whose sign-in it is; `fresh`: it was created for it; `code`: Codex shows a code instead of waiting for the browser to come
    /// back to this device.
    struct Open: Hashable { let provider: String; let account: String; var fresh = false; var code = false }
    @Published private(set) var open: Open?
    /// Why the server has ended a sign-in; stands until the next one, whatever is read meanwhile.
    @Published private(set) var refused = ""
    private var here = true

    /// Stands at once; what it throws concerns the one before.
    func begin(_ next: Open, _ client: APIClient) async throws {
        let before = open
        open = next
        refused = ""
        if before?.account != next.account { try await letGo(before, client) }
    }

    func add(to provider: String, _ client: APIClient) async throws {
        let fresh = Open(provider: provider, account: try await client.addAccount(.init(provider: provider)).id, fresh: true)
        guard here else { return try await letGo(fresh, client) } // the page went meanwhile
        try await begin(fresh, client)
    }

    func cancel(_ client: APIClient) async throws {
        let mine = open
        open = nil
        try await letGo(mine, client)
    }

    func gotThrough() { open = nil }
    /// Connected already under another name? Then the server has ended the sign-in and cleared away what was made for it.
    func ended(by now: APIClient.AccountList?) -> Bool {
        guard let mine = open, let no = now?.refused.first(where: { $0.account == mine.account }) else { return false }
        (open, refused) = (nil, no.error)
        return true
    }
    func withCode() { open?.code = true }

    func arrive() { here = true }
    /// The page goes: nobody is left to hear of a failure.
    @discardableResult func leave(_ client: APIClient?) -> Task<Void, Never> {
        here = false
        let mine = open
        open = nil
        return Task { if let client { try? await letGo(mine, client) } }
    }

    private func letGo(_ open: Open?, _ client: APIClient) async throws {
        guard let open, open.fresh else { return }
        let mine = try await client.loadAccounts().first { $0.id == open.account }
        if let mine, !mine.connected { try await client.removeAccount(mine.id) }
    }
}
