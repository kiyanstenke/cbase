import Combine
import Foundation

// The way from the card in the chat (LoginModels.swift) to the form in the agent's browser: open the request at the gateway, let the person choose, seal
// the value to the key of this ONE opening, approve, and follow what became of it. Values go to the gateway sealed and nowhere else, never under
// /api/chats.
//
// What is secret here: a login that was typed is kept in `typed` until its outcome is known, because it may be saved only then. It goes with the answer to
// the question whether to save it, with any outcome that does not call for that question, after ten minutes, and with the session (`forget`). It may stay
// while the app is in the background: whoever fetches the one-time code from another app comes back to the question. A login of the vault is
// never kept here, it lives in `approve` alone.
//
// No UIKit: web/test/ios-login-gateway.test.mjs runs this file with the real gateway on the other end.

enum LoginProblem: LocalizedError, Equatable {
    /// The login does not belong to the website that asks.
    case otherSite
    /// Nothing in it for what the form asks.
    case nothingToSend
    /// The server shows another user name than the one in the login.
    case otherName
    /// Another request has taken the place of the one on the screen.
    case replaced
    /// The answer is not one the contract knows.
    case notAsAgreed
    /// The page can't be answered right now, and the sentence of the card why.
    case noForm(String)
    /// Nobody waits for it but the person, and it is over.
    case over
    /// The field takes no password that would be worth suggesting.
    case shortPasswords
    /// The login to replace is not the one from the screen any more, or there is one by now.
    case savedElsewhere

    var errorDescription: String? {
        switch self {
        case .noForm(let why): why
        case .otherSite: L("This login belongs to another website. Nothing was sent.")
        case .nothingToSend: L("This login has nothing the form asks for. Nothing was sent.")
        case .otherName: L("The server showed another user name than the one in this login. Nothing was sent.")
        case .over: L("This sign-in is over: the page went on, or it took too long.")
        case .shortPasswords: L("This website takes only short passwords. cbase suggests none that is shorter than 12 characters.")
        case .replaced: L("The agent asks for something else by now. Nothing was sent. Look at the new request first.")
        case .savedElsewhere: L("Your vault has changed meanwhile. Look at it again, then save.")
        case .notAsAgreed: L("The server's answer about this sign-in makes no sense. Nothing was sent.")
        }
    }
}

/// A login that was typed and worked: whether it goes into the vault is still the person's word.
struct LoginOffer: Equatable, Identifiable {
    /// The card.
    let id: String
    let site: String
    let username: String
    let scope: VaultScope
    /// The website let the person in. Otherwise nobody knows whether the password is right.
    let sure: Bool
}

@MainActor
final class LoginStore: ObservableObject {
    /// Where an approval from this device stands, until the card itself says more.
    enum Sent: Equatable {
        /// The container took the value.
        case taken
        /// Nobody knows whether it arrived: it must not be sent a second time.
        case unclear
        /// It surely did not arrive.
        case failed
    }

    /// Whose outcome it is: only that of a typed login, and of its code, says something about what was typed.
    private enum What { case vault, typed, code }
    private struct Approval {
        let grantId: String
        let what: What
        /// The card as it was. A later one says more than anything here.
        let card: LoginCard
        let expiresAt: Double
        var state: Sent
    }
    private struct Typed {
        let username: String
        let password: String
        /// Of the form it was typed for: the one website it is saved for.
        let origin: String
        let scope: VaultScope
        /// Where the agent that asked may use a login from.
        let places: [VaultScope]
        let until: Date
        /// It was taken, and the same sign-in now asks for the one-time code: from here on the card says how that ends.
        var needsCode = false
        /// What it came to stands on the card, and that was no code: one from now on belongs to another login.
        var over = false
    }

    static let keepTyped: TimeInterval = 600
    /// Between two questions what became of a grant.
    static var pause: Duration = .seconds(3)

    @Published private var approvals: [String: Approval] = [:]
    /// The latest card of each sign-in: what was shown is compared with it before anything leaves.
    private(set) var latest: [String: LoginCard] = [:]
    /// Per card: the question whether to save what was typed.
    @Published private(set) var offers: [String: LoginOffer] = [:]
    /// Per card: a refusal or a "Done" on its way, and what went wrong with it.
    @Published private(set) var busy: Set<String> = []
    @Published private(set) var errors: [String: String] = [:]
    /// The person went to the browser from this card: "Done" is the next step now.
    @Published private(set) var visited: Set<String> = []

    private var typed: [String: Typed] = [:]
    private var following: [String: Task<Void, Never>] = [:]
    private unowned let vault: VaultStore

    init(vault: VaultStore) { self.vault = vault }

    /// THE place where everything typed is let go: the session ended, or another account came.
    func forget() {
        following.values.forEach { $0.cancel() }
        following = [:]
        typed = [:]
        latest = [:]
        approvals = [:]
        offers = [:]
        busy = []
        errors = [:]
        visited = []
        saving = [:]
    }

    // ── What a card shows beside itself ──

    func sent(_ card: LoginCard) -> Sent? {
        guard let mine = approvals[card.id], mine.card == card else { return nil }
        return mine.state
    }

    func went(_ card: LoginCard) {
        if !card.unsafe { visited.insert(card.id) }
        errors[card.id] = nil
    }

    func fail(_ card: LoginCard, _ text: String) { errors[card.id] = text }

    /// Every card that arrives, from wherever.
    func saw(_ card: LoginCard) {
        if let there = latest[card.id] {
            guard card != there, card.follows(there) else { return }
        }
        latest[card.id] = card
        if !card.open {
            visited.remove(card.id)
            errors[card.id] = nil
        }
        // The card says more now; what it means for a typed login the gateway knows, and it is asked at once.
        if let mine = approvals[card.id], following[card.id] != nil { follow(card.id, mine) }
        judge(card)
    }

    /// After the one-time code the outcome of the whole sign-in is that of the card, as long as it is the same sign-in on the same website.
    private func judge(_ card: LoginCard) {
        guard let mine = typed[card.id] else { return }
        guard mine.needsCode else {
            if card.state == .result, card.status != .codeNeeded { typed[card.id]?.over = true }
            return
        }
        guard card.origin.utf8.elementsEqual(mine.origin.utf8), card.purpose == "code" else { return drop(card.id) }
        switch card.state {
        case .waiting, .needsCode, .signingIn: return
        case .result where card.status == .signedIn: offer(card.id, sure: true)
        case .result where card.status == .unknown || card.status == .secondStep: offer(card.id, sure: false)
        case .result where card.open: return // the code was wrong or came too late, the sign-in goes on
        default: drop(card.id)
        }
    }

    private func offer(_ id: String, sure: Bool) {
        guard let login = typed[id], login.until > .now else { return drop(id) }
        offers[id] = LoginOffer(id: id, site: VaultSite.shown(login.origin), username: login.username, scope: login.scope, sure: sure)
    }

    /// What was typed for this card is let go.
    func drop(_ id: String) {
        typed[id] = nil
        offers[id] = nil
    }

    // ── The way to the form ──

    func open(_ card: LoginCard) async throws -> LoginOpening {
        guard let client = vault.client, let requestId = card.requestId else { throw APIError(status: 410, message: "", code: "REQUEST_GONE") }
        errors[card.id] = nil
        let opening: LoginOpening = try await said(card) { try await client.vault(.post, "/requests/\(requestId)/open") }
        guard opening.asAgreed, opening.request.requestId == requestId else { throw LoginProblem.notAsAgreed }
        return opening
    }

    /// A refusal that is about the page of the agent says what is with it.
    private func said<T>(_ card: LoginCard, _ work: () async throws -> T) async throws -> T {
        do { return try await work() } catch let refused as APIError where refused.code == "NO_FORM" {
            throw LoginProblem.noForm(card.own ? BrowserLogins.result(refused.body?["status"]?.stringValue ?? "no_form", .login) ?? L("Nothing was filled in: there is no form on the page any more.") : LoginCard.refusal(refused.body))
        } catch let refused as APIError where refused.code == "REQUEST_GONE" && card.own { throw LoginProblem.over }
    }

    /// What the person sees is still what the agent waits for. Asked right before anything leaves, and after every question in between.
    private func check(_ card: LoginCard, _ opening: LoginOpening) throws {
        try Task.checkCancellation()
        let now = latest[card.id] ?? card
        guard now.open, now.requestId == opening.request.requestId, now.state != .signingIn else { throw card.own ? LoginProblem.over : LoginProblem.replaced }
    }

    /// A login of the vault, after a face, a finger or the password, asked anew every time.
    func approve(_ card: LoginCard, _ opening: LoginOpening, with candidate: LoginCandidate) async throws {
        try check(card, opening)
        let began = try vault.begin(), open = try await vault.open(began, again: true)
        if !vault.entries.contains(where: { $0.id == candidate.entryId }) { try await vault.look(began) }
        guard let entry = vault.entries.first(where: { $0.id == candidate.entryId }) else { throw APIError(status: 409, message: "", code: "ENTRY") }
        // Opens only with exactly these websites and this user name, so from here on they are the ones the person wrote.
        let secret = try vault.secret(of: entry, open)
        guard entry.username.utf8.elementsEqual(candidate.username.utf8) else { throw LoginProblem.otherName }
        guard entry.sites.contains(where: { $0.utf8.elementsEqual(opening.request.origin.utf8) }) else { throw LoginProblem.otherSite }
        let value: String
        if opening.asksForCode {
            guard let code = secret.totp?.code(at: Date().timeIntervalSince1970) else { throw LoginProblem.nothingToSend }
            value = VaultFill.json(code: code)
        } else {
            // Without a user name the field is left out; if the page has none either, it says so.
            value = plain(opening, entry.username, secret.password) ?? VaultFill.json(username: nil, password: nil)
        }
        try await send(card, opening, value, entryId: entry.id, open: open)
    }

    /// What a person typed. `keep`: where the login may be used once it is saved, `nil` = it is not to be saved.
    func approve(_ card: LoginCard, _ opening: LoginOpening, username: String, password: String, keep: VaultScope?) async throws {
        guard let value = plain(opening, username, password) else { throw LoginProblem.nothingToSend }
        drop(card.id)
        if let keep, !password.isEmpty {
            typed[card.id] = Typed(username: username, password: password, origin: opening.request.origin, scope: keep, places: opening.places, until: Date().addingTimeInterval(Self.keepTyped))
            letGoLater(card.id)
        }
        do { try await send(card, opening, value, entryId: nil, open: nil) } catch {
            drop(card.id)
            throw error
        }
    }

    /// Shown and copied in groups, but no website means the gaps.
    func approve(_ card: LoginCard, _ opening: LoginOpening, code: String) async throws {
        let code = String(String.UnicodeScalarView(code.unicodeScalars.filter { !$0.properties.isWhitespace }))
        guard !code.isEmpty else { throw LoginProblem.nothingToSend }
        try await send(card, opening, VaultFill.json(code: code), entryId: nil, open: nil)
    }

    /// A password that was made for the website and stands in the vault already (BrowserLogins.swift).
    func approve(_ card: LoginCard, _ opening: LoginOpening, fresh: String) async throws {
        guard opening.asksForNew else { throw LoginProblem.notAsAgreed }
        try await send(card, opening, VaultFill.json(fresh: fresh), entryId: nil, open: nil)
    }

    /// Only what the form asks for, and nothing empty. `nil`: nothing is left.
    private func plain(_ opening: LoginOpening, _ username: String, _ password: String) -> String? {
        let asks = { (field: String, value: String) in opening.request.fields.contains(field) && !value.isEmpty ? value : nil }
        let name = asks("username", username), word = asks("password", password)
        return name == nil && word == nil ? nil : VaultFill.json(username: name, password: word)
    }

    private struct Approve: Encodable {
        let entryId: String?
        let sealed: String
        private enum Keys: String, CodingKey { case entryId, sealed }
        /// The key is there also without an entry: null.
        func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: Keys.self)
            try c.encode(entryId, forKey: .entryId)
            try c.encode(sealed, forKey: .sealed)
        }
    }

    private func send(_ card: LoginCard, _ opening: LoginOpening, _ value: String, entryId: String?, open: OpenVault?) async throws {
        let began = try vault.begin()
        try check(card, opening)
        let sealed = try VaultFill(grantId: opening.grant.id, nonce: opening.grant.nonce, origin: opening.request.origin, entryId: entryId ?? "-").seal(value, to: opening.request.publicKey)
        struct Taken: Decodable { let confirmed: Bool }
        var approval = Approval(grantId: opening.grant.id, what: opening.asksForCode ? .code : entryId == nil && !opening.asksForNew ? .typed : .vault, card: latest[card.id] ?? card, expiresAt: opening.grant.expiresAt, state: .taken)
        do {
            let taken: Taken = try await began.client.vault(.post, "/grants/\(opening.grant.id)/approve", body: Approve(entryId: entryId, sealed: sealed), open: open)
            if !taken.confirmed { approval.state = .unclear }
        } catch let refused as APIError where refused.code != nil {
            throw refused // said by the gateway: nothing was used, or it says why
        } catch {
            // No answer: it may have gone through.
            approval.state = .unclear
        }
        // Another account by now: nothing of this one is kept or followed for it.
        guard vault.here(began) else { throw CancellationError() }
        approvals[card.id] = approval
        // The same sign-in goes on, whether or not the gateway has said so yet.
        if approval.what == .code, let mine = typed[card.id], !mine.over, mine.origin == opening.request.origin { typed[card.id]?.needsCode = true }
        follow(card.id, approval)
    }

    /// What became of a grant, asked until somebody knows, but no longer than a typed login is kept. The card usually says it first (`saw`).
    private func follow(_ id: String, _ approval: Approval) {
        following[id]?.cancel()
        let until = Date().addingTimeInterval(Self.keepTyped)
        following[id] = Task { [weak self] in
            struct Fate: Decodable { let outcome: String? }
            while !Task.isCancelled {
                guard let client = self?.vault.client else { return }
                do {
                    let fate: Fate = try await client.get("/gw/vault/grants/\(approval.grantId)", timeout: 20)
                    guard !Task.isCancelled else { return }
                    // Not used, and its time is over: it never arrived.
                    let never = fate.outcome == nil && Date().timeIntervalSince1970 * 1000 > approval.expiresAt
                    if fate.outcome == "failed" || never {
                        self?.following[id] = nil
                        self?.approvals[id]?.state = .failed
                        if approval.what == .typed { self?.drop(id) }
                        return
                    }
                    // Anything else but "under way" stands on the card as soon as the container has written it.
                    if let outcome = fate.outcome, outcome != "sent" {
                        self?.settled(id, outcome, approval.what)
                        return
                    }
                } catch let error as APIError where error.status == 404 {
                    self?.following[id] = nil
                    return
                } catch { /* no connection: asked again */ }
                try? await Task.sleep(for: Self.pause)
                if !Task.isCancelled, until < .now {
                    self?.following[id] = nil
                    return
                }
            }
        }
    }

    /// What the gateway knows of the ONE value this device sent. Only that decides whether a typed login is offered for saving: a later success on the
    /// same card may belong to another one.
    private func settled(_ id: String, _ outcome: String, _ what: What) {
        following[id] = nil
        guard let mine = typed[id], what == .typed || (what == .code && mine.needsCode) else { return }
        switch outcome {
        case "signed_in": offer(id, sure: true)
        // A second step: the website went on with the password, but that says nothing for certain.
        case "unknown", "second_step": offer(id, sure: false)
        case _ where what == .code: return // the card goes on asking, or says how it ended
        case "code_needed":
            typed[id]?.needsCode = true
            if let card = latest[id], card.purpose == "code" { judge(card) }
        default: drop(id)
        }
    }

    private func letGoLater(_ id: String) {
        guard let until = typed[id]?.until else { return }
        Task { [weak self] in
            try? await Task.sleep(for: .seconds(until.timeIntervalSinceNow))
            // Another login was typed for the same card meanwhile: that one has its own time.
            if self?.typed[id]?.until == until { self?.drop(id) }
        }
    }

    // ── No, and "Done" ──

    /// Returns whether it was said.
    @discardableResult
    func decline(_ card: LoginCard) async -> Bool {
        guard let requestId = card.requestId else { return false }
        return await act(card) { client in
            let _: VaultDone = try await self.said(card) { try await client.vault(.post, "/requests/\(requestId)/decline") }
        }
    }

    /// The person signed in by hand. Returns the card as it is now.
    func done(_ card: LoginCard) async -> LoginCard? { await tell(card, "done") }

    /// The person wants to sign in by hand although the browser waits, locked, for the code: that is given up. The card is still open when it was.
    func anew(_ card: LoginCard) async -> LoginCard? { await tell(card, "anew") }

    private func tell(_ card: LoginCard, _ what: String) async -> LoginCard? {
        var now: LoginCard?
        await act(card) { client in
            do {
                let answer: JSONValue = try await client.post("/api/chats/\(card.chatId)/logins/\(card.id)/\(what)", body: EmptyBody())
                now = LoginCard(json: answer["card"])
            } catch let refused as APIError where refused.status == 409 {
                // Over already, or a form is being filled in right now: the card says which.
                now = LoginCard(json: refused.body?["card"])
                if now == nil || now?.open == true { throw refused }
            }
        }
        return now
    }

    @discardableResult
    private func act(_ card: LoginCard, _ work: (APIClient) async throws -> Void) async -> Bool {
        guard let client = vault.client, busy.insert(card.id).inserted else { return false }
        defer { busy.remove(card.id) }
        errors[card.id] = nil
        do {
            try await work(client)
            return true
        } catch is CancellationError {
        } catch {
            errors[card.id] = vaultErrorText(error)
        }
        return false
    }

    // ── Saving what was typed ──

    /// The login of the vault with this user name for this website that is allowed where the agent asked; one of another project is another one. Saving replaces its password, and the screen says so.
    func known(_ offer: LoginOffer) -> VaultEntry? {
        guard let login = typed[offer.id] else { return nil }
        return vault.entries.first { $0.username.utf8.elementsEqual(login.username.utf8) && $0.sites.contains { $0.utf8.elementsEqual(login.origin.utf8) } && $0.scopes.contains(where: login.places.contains) }
    }

    /// After the person's yes. The vault is opened for it. `replacing`: the login the screen named, `nil` = it said that a new one is added.
    func save(_ offer: LoginOffer, scope: VaultScope, replacing old: VaultEntry?) async throws {
        guard let login = typed[offer.id], login.until > .now else {
            drop(offer.id)
            throw APIError(status: 0, message: L("The login you typed is no longer kept. Add it under Settings, Logins."))
        }
        let began = try vault.begin()
        if vault.entries.isEmpty {
            await vault.load()
            try vault.still(began)
        }
        let id = saving[offer.id] ?? VaultRandom.id()
        let now = known(offer)
        // One this very save has written, its answer got lost: that is no other login.
        guard now?.id == old?.id || now?.id == id, old == nil || now?.rev == old?.rev else { throw LoginProblem.savedElsewhere }
        saving[offer.id] = id // the same one when it is tried again
        do {
            if let old {
                // Its standing permission was given for the former password and ends with it; the screen says so.
                _ = try await vault.replacePassword(of: old, with: login.password, origin: login.origin, began, try await vault.open(began))
            } else {
                try await vault.save(VaultDraft(sites: [login.origin], username: login.username, password: login.password, scopes: [scope]), id: id, replacing: nil)
            }
        } catch is VaultConflict {
            await vault.load()
            throw LoginProblem.savedElsewhere
        }
        saving[offer.id] = nil
        drop(offer.id)
    }
    private var saving: [String: String] = [:]
}
