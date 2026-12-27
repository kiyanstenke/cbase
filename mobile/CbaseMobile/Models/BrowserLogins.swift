import Combine
import Foundation

// What a person at the streamed browser is offered beside the picture: a login for the field they stepped into, a password for a website that does not know one yet, "Save this login?", and what
// stands there while the browser is locked. The events of the stream (server/backend/electron/server/vault/wire.js, VIEWER_EVENTS), the rule what is offered when, and the way of a password from
// there into the vault. The same rules as in the web client (web/src/lib/vault/field.ts, offer.ts). Drawn by Code/BrowserFieldBar.swift.
//
// A sign-in that is begun here goes to the form the way of the card in a chat (LoginStore.swift): it is a `LoginCard` that stands in no chat.
//
// No UIKit: web/test/ios-browser-logins.test.mjs runs this file with the real gateway on the other end.

/// Whose browser it is: where a login is looked for first, and where a new one is allowed.
struct BrowserPlace: Equatable, Sendable {
    let workspaceId: String?
    let projectId: String?
    /// The narrowest first.
    var scopes: [VaultScope] {
        [projectId.map { VaultScope(kind: .project, id: $0) }, workspaceId.map { VaultScope(kind: .workspace, id: $0) }].compactMap { $0 } + [.everywhere]
    }
}

struct BrowserField: Equatable, Sendable {
    enum Kind: String, Sendable { case login, code, new }
    let id: String
    let kind: Kind
    let origin: String
    /// Of the page, where the form stands in a frame.
    let topOrigin: String
    let place: BrowserPlace
    /// An agent waits for this very sign-in, and taking the offer answers it.
    let requestId: String?
}

/// The website has taken what the person typed. `username` "": the form did not say.
struct BrowserOffer: Equatable, Identifiable, Sendable {
    enum Kind: String, Sendable { case login, new }
    let id: String
    let kind: Kind
    let origin: String
    let username: String
    let place: BrowserPlace
}

/// What stands beside the picture.
struct BrowserBeside: Equatable, Sendable {
    /// `code`: the website has asked for a one-time code; `asksCode`: it does right now.
    struct Login: Equatable, Sendable { let requestId: String; let asksCode: Bool; let code: Bool }
    struct Ended: Equatable, Sendable { let requestId: String; let status: String?; let code: Bool }

    var locked = false
    var field: BrowserField?
    var offer: BrowserOffer?
    var login: Login?
    var ended: Ended?
    /// An agent has begun to work here, and a password was taken out of the page.
    var cleared = false
    /// The request that has asked for a code. It outlives a connection: who looks up a code in another app comes back over a new one.
    var coded: String?

    /// A new connection says in `hello` whether the browser is locked, and sends anew what stands. Anything that is not in the agreed form offers nothing.
    mutating func heard(_ event: String, _ data: JSONValue) {
        switch event {
        case "hello":
            self = BrowserBeside(locked: data["locked"]?.boolValue == true, ended: ended, cleared: cleared, coded: coded)
        case "locked":
            locked = data["locked"]?.boolValue == true
        case "field":
            field = Self.field(data)
            // Whoever steps into the next field has read what came of the last one.
            if field != nil { (ended, cleared) = (nil, false) }
        case "offer":
            offer = Self.offer(data)
        case "login":
            guard let id = Self.id(data["requestId"]) else { return }
            let state = data["state"]?.stringValue, code = state == "code" || coded == id
            if state == "filling" || state == "code" {
                (login, ended) = (Login(requestId: id, asksCode: state == "code", code: code), nil)
                if code { coded = id }
            } else if state == "over", ended?.requestId == id {
                login = nil // said once more by a new connection
            } else if state == "over" {
                (login, ended) = (nil, Ended(requestId: id, status: data["status"]?.stringValue.flatMap { $0.utf16.count <= 40 ? $0 : nil }, code: code))
            }
        case "cleared": cleared = true
        case "gone": self = BrowserBeside()
        default: break
        }
    }

    private static func id(_ value: JSONValue?) -> String? {
        value?.stringValue.flatMap { $0.range(of: "\\A[A-Za-z0-9_-]{16,64}\\z", options: .regularExpression) == nil ? nil : $0 }
    }
    private static func origin(_ value: JSONValue?) -> String? { value?.stringValue.flatMap { VaultSite.isOrigin($0) ? $0 : nil } }
    /// Nobody, or a name; anything else is no place.
    private static func place(_ data: JSONValue) -> BrowserPlace? {
        var names: [String?] = []
        for key in ["workspaceId", "projectId"] {
            switch data[key] {
            case nil, .null: names.append(nil)
            case .string(let name) where !name.isEmpty && name.utf16.count <= 200: names.append(name)
            default: return nil
            }
        }
        return BrowserPlace(workspaceId: names[0], projectId: names[1])
    }
    private static func field(_ data: JSONValue) -> BrowserField? {
        guard let id = Self.id(data["id"]), let kind = data["kind"]?.stringValue.flatMap(BrowserField.Kind.init), let origin = Self.origin(data["origin"]), let top = Self.origin(data["topOrigin"]), let place = Self.place(data) else { return nil }
        var request: String?
        switch data["requestId"] {
        case nil, .null: break
        case let value: guard let named = Self.id(value) else { return nil }; request = named
        }
        return BrowserField(id: id, kind: kind, origin: origin, topOrigin: top, place: place, requestId: request)
    }
    private static func offer(_ data: JSONValue) -> BrowserOffer? {
        guard let id = Self.id(data["id"]), let kind = data["kind"]?.stringValue.flatMap(BrowserOffer.Kind.init), let origin = Self.origin(data["origin"]),
              let name = data["username"]?.stringValue, name.utf16.count <= VaultContract.Limits.username, let place = Self.place(data) else { return nil }
        return BrowserOffer(id: id, kind: kind, origin: origin, username: name, place: place)
    }
}

/// What stands on the bar at a field.
enum BrowserHelp: Equatable { case one(String), many, new }

/// Whose password it can be.
struct BrowserWhose: Equatable {
    /// The login with this name that is used here.
    var twin: VaultEntry?
    /// One with this name for other places.
    var elsewhere: VaultEntry?
    /// Where the form named nobody: the logins used here.
    var among: [VaultEntry] = []
}

enum BrowserRules {
    /// The logins that answer a form at `origin`, by the gateway's rule: project before workspace before everywhere; several of the nearest kind are left to the person.
    static func candidates(_ entries: [VaultEntry], _ origin: String, _ place: BrowserPlace, code: Bool = false) -> [VaultEntry] {
        let fits = entries.filter { ($0.sites.contains { $0.utf8.elementsEqual(origin.utf8) }) && (code ? $0.hasTotp : $0.hasPassword) }
        return place.scopes.lazy.map { scope in fits.filter { $0.scopes.contains(scope) } }.first { !$0.isEmpty } ?? []
    }

    /// `nil`: nothing is offered. A password is suggested only where it can be set aside before it goes in.
    static func help(_ field: BrowserField?, _ entries: [VaultEntry], opens: Bool, keepsAside: Bool) -> BrowserHelp? {
        guard let field, opens else { return nil }
        if field.kind == .new { return keepsAside ? .new : nil }
        let all = candidates(entries, field.origin, field.place, code: field.kind == .code)
        return all.count > 1 ? .many : all.first.map { .one($0.username) }
    }

    /// Not without a vault, and not for a website the person does not want to be asked about; a server that keeps no such list is asked nothing.
    static func asksToSave(_ offer: BrowserOffer?, never: [String]?, opens: Bool) -> Bool {
        guard let offer, let never, opens else { return false }
        return !never.contains { $0.utf8.elementsEqual(offer.origin.utf8) }
    }

    /// `place` `nil`: unknown, as for a suggested password out of the list; then one that is the only one counts as the same.
    static func whose(_ entries: [VaultEntry], _ origin: String, username: String, _ place: BrowserPlace?) -> BrowserWhose {
        let of = entries.filter { $0.hasPassword && $0.sites.contains { $0.utf8.elementsEqual(origin.utf8) } }
        if username.isEmpty { return BrowserWhose(among: place.map { candidates(entries, origin, $0) } ?? of) }
        let all = of.filter { $0.username.utf8.elementsEqual(username.utf8) }
        let here = place.map { place in all.first { $0.scopes.contains(where: place.scopes.contains) } } ?? (all.count == 1 ? all.first : nil)
        return here.map { BrowserWhose(twin: $0) } ?? BrowserWhose(elsewhere: all.first)
    }
}

extension LoginCard {
    /// A sign-in that was begun at a field of the streamed browser (BrowserLogins.swift), in the form of a card, so that it takes the same way to the form. Nobody but that model shows it. `turn` counts
    /// its states. `own` false: an agent waits for this very sign-in, and its card stands in the chat besides.
    init(at field: BrowserField, requestId: String, own: Bool, state: State, status: Status?, code: Bool, turn: Int) {
        id = "field-\(requestId)"
        self.requestId = requestId
        self.state = state
        self.status = status
        self.own = own
        purpose = own ? "human" : code ? "code" : "login"
        fields = code ? ["code"] : field.kind == .new ? ["new-password"] : []
        origin = field.origin
        topOrigin = field.topOrigin
        site = VaultSite.shown(field.origin)
        reason = ""
        (account, detail, agentId, agentName) = (nil, nil, nil, nil)
        chatId = ""
        open = state != .result
        actions = []
        createdAt = 0
        updatedAt = Double(turn)
    }
}

/// The two that hold cards of sign-ins: a chat, and the streamed browser. The sheet that answers one (Chat/LoginSheet.swift) reads the card as it is now from there.
@MainActor
protocol LoginCards: ObservableObject {
    func loginCard(_ id: String) -> LoginCard?
    /// Looks how the cards stand by now.
    func loadLogins() async
}

@MainActor
final class BrowserLogins: ObservableObject, LoginCards {
    /// `atOnce`: the login that was named on the bar; the bar was the question already. Never for an agent: that it goes on signed in does not stand on the bar.
    struct Begun: Equatable { let requestId: String; let field: BrowserField; let own: Bool; let atOnce: String? }
    enum Sheet: Identifiable, Equatable {
        case answer(LoginCard), fresh(LoginCard), keep(BrowserOffer)
        var id: String {
            switch self {
            case .answer(let card): "answer-\(card.id)"
            case .fresh(let card): "fresh-\(card.id)"
            case .keep(let offer): "keep-\(offer.id)"
            }
        }
    }
    enum Purpose { case login, code, new }

    @Published private(set) var beside = BrowserBeside()
    @Published private(set) var begun: Begun?
    @Published var sheet: Sheet?
    @Published private(set) var busy = false
    @Published private(set) var error = ""
    /// The field whose offer the person took or closed.
    @Published private var closed = ""
    /// What they closed the note of: how this request ended, and that an agent came. The next time is another one.
    @Published private var readEnd: String?
    @Published private var readCleared = false
    private(set) var browserId = ""
    private var turn = 0
    /// The one of the app, given by the pane that is on screen.
    private weak var vault: VaultStore?
    private let client: APIClient

    init(client: APIClient) { self.client = client }

    // ── What the stream says ──

    /// Another browser is shown: nothing of the last one counts here.
    func shows(_ id: String) {
        guard id != browserId else { return }
        browserId = id
        (beside, begun, sheet, error, closed, readEnd, readCleared) = (BrowserBeside(), nil, nil, "", "", nil, false)
    }

    func use(_ vault: VaultStore) {
        guard self.vault !== vault else { return }
        self.vault = vault
        if beside.field != nil || beside.offer != nil { look() }
    }
    /// What the vault has is read when something could be offered, and again for the next field: a login may have come in between.
    private func look() { Task { [vault] in await vault?.load(quietly: vault?.status != nil) } }

    func heard(_ event: String, _ data: JSONValue) {
        let before = beside
        beside.heard(event, data)
        if event == "cleared" { readCleared = false }
        guard beside != before else { return }
        if beside.field != nil || beside.offer != before.offer { error = "" }
        if beside.login != before.login || beside.ended != before.ended { tell() }
        // The website asks for the code of a sign-in that was begun here.
        if let mine = beside.login, mine.asksCode, before.login?.asksCode != true, mine.requestId == begun?.requestId { answerCode() }
        if (beside.field != nil && beside.field?.id != before.field?.id) || (beside.offer != nil && beside.offer != before.offer) { look() }
    }

    /// The card of the sign-in that was begun here, as it is by now.
    var card: LoginCard? {
        guard let begun else { return nil }
        let state: LoginCard.State, over = beside.ended.flatMap { $0.requestId == begun.requestId ? $0 : nil }, now = beside.login.flatMap { $0.requestId == begun.requestId ? $0 : nil }
        if over != nil { state = .result } else if let now { state = now.asksCode ? .needsCode : .signingIn } else { state = .waiting }
        return LoginCard(at: begun.field, requestId: begun.requestId, own: begun.own, state: state, status: over.map { $0.status.flatMap(LoginCard.Status.init) ?? .unknown },
                         code: begun.field.kind == .code || beside.coded == begun.requestId, turn: turn)
    }
    private func tell() {
        turn += 1
        if let card { vault?.logins.saw(card) }
    }
    func loginCard(_ id: String) -> LoginCard? { card.flatMap { $0.id == id ? $0 : nil } }
    /// The stream says it by itself.
    func loadLogins() async {}

    // ── What is offered ──

    func help(_ vault: VaultStore) -> BrowserHelp? {
        guard !beside.locked, sheet == nil, let field = beside.field, field.id != closed else { return nil }
        return BrowserRules.help(field, vault.entries, opens: vault.canOpen, keepsAside: vault.keepsAside)
    }
    func asksToSave(_ vault: VaultStore) -> BrowserOffer? {
        guard !beside.locked, sheet == nil, BrowserRules.asksToSave(beside.offer, never: vault.vault?.never, opens: vault.canOpen) else { return nil }
        return beside.offer
    }
    /// An agent's sign-in is answered at its card, not here.
    var wantsCode: Bool { beside.login.map { $0.asksCode && $0.requestId == begun?.requestId } ?? false }
    /// One line on what became of it, until the person closes it.
    var note: String {
        if !error.isEmpty { return error }
        if let result { return result }
        return beside.cleared && !readCleared ? L("An agent starts working here. The password was taken out of the page.") : ""
    }
    private var result: String? {
        guard let ended = beside.ended, let begun, ended.requestId == begun.requestId, ended.requestId != readEnd else { return nil }
        return Self.result(ended.status, begun.field.kind == .new ? .new : ended.code || begun.field.kind == .code ? .code : .login)
    }
    func closeNote() { if !error.isEmpty { error = "" } else if result != nil { readEnd = beside.ended?.requestId } else { readCleared = true } }
    func closeHelp() { closed = beside.field?.id ?? "" }

    // ── A sign-in ──

    private func path(_ more: String) -> String { "/api/browsers/\(browserId.addingPercentEncoding(withAllowedCharacters: .alphanumerics.union(CharacterSet(charactersIn: "-_"))) ?? "")\(more)" }
    private func doing(_ work: () async throws -> Void) async {
        guard !busy else { return }
        busy = true
        error = ""
        defer { busy = false }
        do { try await work() } catch is CancellationError {} catch { self.error = Self.text(error) }
    }

    /// The person took what stands on the bar.
    func take(_ help: BrowserHelp) async {
        guard let field = beside.field else { return }
        await doing {
            struct Field: Encodable { let field: String }
            struct Answer: Decodable { let requestId: String }
            let shown = browserId
            let answer: Answer = try await client.post(path("/login"), body: Field(field: field.id))
            guard shown == browserId else { return }
            closed = field.id
            // An agent that waits for the same sign-in is answered with it, then it is the agent's.
            let own = answer.requestId != field.requestId
            begun = Begun(requestId: answer.requestId, field: field, own: own, atOnce: { if case .one(let name) = help, own { name } else { nil } }())
            tell()
            guard let card else { return }
            sheet = field.kind == .new ? .fresh(card) : .answer(card)
        }
    }

    func answerCode() { if let card { sheet = .answer(card) } }

    /// Gives the browser back.
    func giveUp() async { await doing(leave) }
    private func leave() async throws {
        do { _ = try await client.send(path("/login"), method: .delete) } catch let refused as APIError where refused.code == "AGENT" || refused.status == 404 || refused.status == 410 {}
    }

    /// The sheet went. Closed without a yes, the browser is not kept waiting for one; after it the request goes on, and may ask for a code. An agent's stays with the agent.
    /// Returns the giving back, if there is one.
    @discardableResult
    func sheetClosed(_ gone: Sheet?) -> Task<Void, Never>? {
        guard let begun, begun.own, let card, beside.ended?.requestId != begun.requestId else { return nil }
        switch gone {
        case .answer, .fresh:
            let sent = vault?.logins.sent(card)
            if sent == nil || sent == .failed, beside.login == nil { return Task { try? await leave() } }
        default: break
        }
        return nil
    }

    // ── A new password ──

    /// Made here, kept in the vault FIRST, and only then put into the page.
    func suggest(_ card: LoginCard, _ opening: LoginOpening, _ vault: VaultStore) async throws {
        guard opening.asksForNew, opening.request.origin.utf8.elementsEqual(card.origin.utf8) else { throw LoginProblem.over }
        guard let password = PasswordSuggestion.make(opening.request.limits) else { throw LoginProblem.shortPasswords }
        let began = try vault.begin(), open = try await vault.open(began)
        let id = try await vault.setAside(.new, password, origin: card.origin, username: "", entryId: nil, began, open)
        do { try await vault.logins.approve(card, opening, fresh: password) } catch {
            // Refused: it surely did not get into the page, and nothing is left of it. A lost answer is no refusal, then it stays among the suggested ones.
            try? await vault.dropAside(id, began, open)
            throw error
        }
    }

    // ── The offer to save ──

    func discard(_ offer: BrowserOffer) async { await doing { try await turnDown(offer) } }
    func never(_ offer: BrowserOffer, _ vault: VaultStore) async {
        await doing {
            try await vault.setNever(offer.origin, on: true)
            try await turnDown(offer)
        }
    }
    private func turnDown(_ offer: BrowserOffer) async throws {
        do { _ = try await client.send(path("/offers/\(offer.id)"), method: .delete) } catch let refused as APIError where refused.status == 404 || refused.status == 410 {}
        if beside.offer == offer { beside.offer = nil }
    }

    /// The password of an offer. Once: from here on this app alone has it.
    func fetch(_ offer: BrowserOffer) async throws -> String {
        struct Key: Encodable { let publicKey: String }
        struct Taken: Decodable { let sealed: String }
        let receiver = VaultSaveOffer(), taken: Taken
        do { taken = try await client.post(path("/offers/\(offer.id)/take"), body: Key(publicKey: receiver.publicKey)) } catch let refused as APIError where refused.status == 404 || refused.status == 410 { throw BrowserProblem.typedGone }
        if beside.offer == offer { beside.offer = nil }
        guard let password = try? receiver.open(taken.sealed, offerId: offer.id, origin: offer.origin, username: offer.username) else { throw BrowserProblem.typedGone }
        return password.password
    }

    /// The refusals of the container (its vault/wire.js): "LOCKED" is a closed vault everywhere else.
    static func text(_ error: Error) -> String {
        switch (error as? APIError)?.code {
        case "LOCKED": L("cbase is signing in there right now. Try again in a moment.")
        case "GONE": L("The field is no longer there. Click into it once more.")
        case "AGENT": L("An agent is signing in there right now.")
        default: vaultErrorText(error)
        }
    }

    /// What came of a sign-in a person began themselves, `nil` where the page says it all. Nobody waits for it, so there is no "Done".
    static func result(_ status: String?, _ purpose: Purpose) -> String? {
        switch status {
        case nil, "signed_in": nil
        case "filled": purpose == .new ? L("The new password is in the form and in your vault. Send the form yourself.") : L("It is filled in, but not sent. Go on in the browser.")
        case "rejected": purpose == .code ? L("The website did not accept the code. Enter a new one.") : L("The website did not accept this login. Try another one.")
        case "captcha": L("The website wants to see that a person is there. Go on in the browser.")
        case "second_step": L("The website asks for a second step, such as an approval on your phone. Go on in the browser.")
        case "page_changed": L("The page changed before anything was filled in. Try again.")
        case "other_site": L("The sign-in went on to another website, so nothing more was filled in.")
        case "no_form": L("Nothing was filled in: there is no form on the page any more.")
        case "timeout": L("Nothing was filled in: the page did not answer in time. Try again.")
        case "foreign_frame", "ambiguous", "unsupported": L("cbase cannot fill in this form. Type the login yourself.")
        case "too_long": L("Nothing was filled in: the field takes fewer characters.")
        case "name_missing": L("Nothing was filled in: this login has no user name, but the website asks for one. Add it to the login.")
        case "certificate_warning": L("Nothing was filled in: a certificate warning was clicked away in this browser. Close the browser and open it again, then try again.")
        default: L("It is not clear whether that worked. Look at the page.")
        }
    }
}

enum BrowserProblem: LocalizedError, Equatable {
    /// Kept for a while only, and handed out once.
    case typedGone
    var errorDescription: String? { L("The login is no longer kept. Add it under Settings, Logins.") }
}

/// A password that goes into the vault after the person's yes: what the website took, or a suggested one out of the list. It lives here from the fetching to the writing, for a second try, and goes with
/// the sheet.
@MainActor
final class BrowserKeep {
    enum Choice {
        /// It is the password of this login. `scopes`: where it is allowed from then on, if it is allowed nowhere.
        case replace(VaultEntry, scopes: [VaultScope])
        case add(username: String, scopes: [VaultScope])
    }
    let origin: String
    let username: String
    let place: BrowserPlace?
    private let bring: () async throws -> String
    private var password: String?
    /// The same one over every try, so that an answer that was lost leaves no two.
    private let id = VaultRandom.id()

    init(origin: String, username: String, place: BrowserPlace?, bring: @escaping () async throws -> String) {
        (self.origin, self.username, self.place, self.bring) = (origin, username, place, bring)
    }

    func whose(_ vault: VaultStore, username typed: String) -> BrowserWhose { BrowserRules.whose(vault.entries, origin, username: username.isEmpty ? typed : username, place) }

    /// The vault is opened first, then the password is fetched. `nil`: the vault had this very password already.
    func save(_ choice: Choice, _ vault: VaultStore) async throws -> VaultSaved? {
        let began = try vault.begin(), open = try await vault.open(began)
        let password = if let have = self.password { have } else { try await bring() }
        self.password = password
        try vault.still(began)
        var saved: VaultSaved? = .fine
        switch choice {
        case .replace(let entry, let scopes):
            guard let now = vault.entries.first(where: { $0.id == entry.id }), now.username.utf8.elementsEqual(entry.username.utf8), now.sites.contains(where: { $0.utf8.elementsEqual(origin.utf8) }) else { throw LoginProblem.savedElsewhere }
            do { saved = try await vault.replacePassword(of: now, with: password, origin: origin, places: scopes, standing: .given, began, open) } catch is VaultConflict { throw LoginProblem.savedElsewhere }
        case .add(let username, let scopes):
            // Written by a try whose answer was lost: the id is ours.
            if !vault.entries.contains(where: { $0.id == id }) {
                do { saved = try await vault.write(VaultDraft(sites: [origin], username: username, password: password, scopes: scopes), id, nil, .ends, began, open) } catch is VaultConflict { throw LoginProblem.savedElsewhere }
            }
        }
        await vault.confirmed(origin, password, began, open)
        self.password = nil
        return saved
    }
}
