import Foundation

// The sign-in an agent waits for: the card in the chat, its words, and the gateway's answers on the way from the card to the vault. The sheet is
// server/backend/electron/server/vault/wire.js (cards) and server/gateway/README.md, "A sign-in in the container"; web/test/ios-login-card.test.mjs runs
// this file over every case and story of server/backend/test/fixtures/login-wire/cases.json.

struct LoginCard: Hashable, Identifiable, Sendable {
    /// The history role and the subtype of the stream event.
    static let role = "login"

    enum State: String, Sendable { case waiting, needsCode = "needs_code", signingIn = "signing_in", result, declined, takenOver = "taken_over", withdrawn }
    enum Status: String, Sendable, CaseIterable {
        case signedIn = "signed_in", rejected, codeNeeded = "code_needed", captcha, unknown, pageChanged = "page_changed", foreignFrame = "foreign_frame"
        case ambiguous, unsupported, noForm = "no_form", timeout, otherSite = "other_site"
        case secondStep = "second_step", tooLong = "too_long", certificateWarning = "certificate_warning", nameMissing = "name_missing", filled
    }
    /// `anew` stands in place of `done` while the browser is kept locked for a one-time code.
    enum Action: String, Sendable { case confirm, decline, done, anew }

    let id: String
    /// What the gateway opens. Another one within the same card for the one-time code, none when it is over.
    let requestId: String?
    let state: State
    let status: Status?
    let purpose: String
    let fields: [String]
    /// Of the frame with the form, and of the page around it.
    let origin: String
    let topOrigin: String
    let site: String
    /// The AGENT'S words, shown as a quotation, both of them.
    let reason: String
    let account: String?
    /// What belongs to `status`: how many characters the field takes (`tooLong`), the host of a certificate warning. `nil`: none, or nothing of that form.
    let detail: String?
    let chatId: String
    let agentId: String?
    let agentName: String?
    let open: Bool
    let actions: [Action]
    let createdAt: Double
    let updatedAt: Double
    /// A person began it themselves at the streamed browser: it stands in no chat, and nobody waits for it.
    let own: Bool

    /// `nil` for anything that is no card this app can show.
    init?(json: JSONValue?) {
        guard let json, let id = json["id"]?.stringValue, !id.isEmpty, let state = State(rawValue: json["state"]?.stringValue ?? "") else { return nil }
        let text = { (key: String) -> String? in json[key]?.stringValue.flatMap { $0.isEmpty ? nil : $0 } }
        self.id = id
        self.state = state
        requestId = text("requestId")
        // One this app does not know is as good as "nobody can tell".
        status = text("status").map { Status(rawValue: $0) ?? .unknown }
        purpose = text("purpose") ?? "login"
        fields = json["fields"]?.arrayValue?.compactMap(\.stringValue) ?? []
        origin = text("origin") ?? ""
        topOrigin = text("topOrigin") ?? ""
        // The container's word for it (`site`) is not taken: what stands large is what the form's address says.
        guard VaultSite.isOrigin(origin), VaultSite.isOrigin(topOrigin), VaultTime.fits([json["createdAt"]?.doubleValue, json["updatedAt"]?.doubleValue]) else { return nil }
        site = VaultSite.shown(origin)
        reason = Self.words(text("reason"), 500) ?? ""
        account = Self.words(text("account"), 120)
        detail = Self.detail(status, json["detail"])
        chatId = text("chatId") ?? ""
        agentId = text("agentId")
        agentName = Self.words(text("agentName"), 40)
        open = json["open"]?.boolValue ?? false
        actions = json["actions"]?.arrayValue?.compactMap { Action(rawValue: $0.stringValue ?? "") } ?? []
        createdAt = json["createdAt"]?.doubleValue ?? 0
        updatedAt = json["updatedAt"]?.doubleValue ?? 0
        own = false
    }

    /// A number, or a host as a browser writes it; anything else could be drawn as something it is not.
    private static func detail(_ status: Status?, _ value: JSONValue?) -> String? {
        guard case .string(let text) = value else { return nil }
        switch status {
        case .tooLong: return text != "1" && text.range(of: "\\A[1-9][0-9]{0,5}\\z", options: .regularExpression) != nil ? text : nil
        case .certificateWarning: return text.utf16.count <= 260 && VaultSite.isOrigin("https://" + text) ? text : nil
        default: return nil
        }
    }

    /// The name for a line that also holds words of cbase: its first three words, and not much of them, as in the web card. Any longer, it could go on like a
    /// sentence of cbase.
    var agentShort: String? {
        agentName.map { name in
            var few = name.split(separator: " ").prefix(3).joined(separator: " ").unicodeScalars.prefix(24)
            if few.count == name.unicodeScalars.count { return "“\(name)”" }
            while few.last == " " { few.removeLast() }
            return "“\(String(String.UnicodeScalarView(few)))…”"
        }
    }

    /// An agent's words in one line, no longer than agreed. They stand in a block of their own (Chat/LoginCard.swift), its name, too: that is what keeps them
    /// apart from the words of cbase. The marks are a help besides, no fence, for no list of them is complete: every one that can be read as a double quotation
    /// mark is a plain single one, two single ones in a row as well. And nothing the eye does not see, which could turn the text around or hide a part. The web card reads them by the same rule.
    fileprivate static func words(_ text: String?, _ most: Int) -> String? {
        var line = String.UnicodeScalarView()
        for c in (text ?? "").unicodeScalars {
            if c.properties.isWhitespace || c.properties.generalCategory == .control {
                if let last = line.last, last != " " { line.append(" ") }
            } else if c.value == 0x2800 || c.properties.isDefaultIgnorableCodePoint || [.format, .surrogate, .privateUse, .unassigned].contains(c.properties.generalCategory) {
                continue
            } else if doubled.contains(c) || (single.contains(c) && line.last.map(single.contains) == true) {
                if line.last.map(single.contains) == true { line.removeLast() }
                line.append("'")
            } else {
                line.append(c)
            }
        }
        while line.last == " " { line.removeLast() }
        if line.count > most { line = String.UnicodeScalarView(line.prefix(most - 1)) + "…".unicodeScalars }
        return line.isEmpty ? nil : String(line)
    }
    private static let doubled = CharacterSet(charactersIn: "\"\u{201C}\u{201D}\u{201E}\u{201F}\u{2033}\u{2034}\u{2036}\u{2037}\u{2057}\u{2BA}\u{2DD}\u{2EE}\u{2F5}\u{2F6}\u{5F4}\u{1CD3}\u{3003}\u{AB}\u{BB}\u{2039}\u{203A}\u{275B}\u{275C}\u{275D}\u{275E}\u{2E42}\u{301D}\u{301E}\u{301F}\u{FF02}\u{1F676}\u{1F677}\u{1F678}")
    private static let single = CharacterSet(charactersIn: "'`\u{B4}\u{2018}\u{2019}\u{201A}\u{201B}\u{2032}\u{2035}\u{2B9}\u{2BB}\u{2BC}\u{55A}\u{5F3}\u{A78B}\u{A78C}\u{FF07}")

    /// Not older than the other one: only then does it replace it. A list that was asked for before an event and answers after it is older. Within one
    /// millisecond what is over stays over.
    func follows(_ other: LoginCard) -> Bool { updatedAt > other.updatedAt || (updatedAt == other.updatedAt && (other.open || !open)) }

    /// The form belongs to another website than the page around it.
    var framed: Bool { !topOrigin.isEmpty && !origin.utf8.elementsEqual(topOrigin.utf8) }
    var asksForCode: Bool { fields == ["code"] }
    /// Only a person at the page itself can go on.
    var needsBrowser: Bool {
        guard state == .result, let status else { return false }
        return [.captcha, .unknown, .foreignFrame, .ambiguous, .unsupported, .noForm, .secondStep, .filled].contains(status)
    }
    /// The rest happens in the browser, so "Done" is the next step whether or not the way there led through this card.
    var goesOnInBrowser: Bool { state == .result && status == .secondStep }
    /// A password belongs into no field of such a browser, by nobody's hand: it is looked at to be closed.
    var unsafe: Bool { state == .result && status == .certificateWarning }

    /// Where the sign-in stands and what the person can do, in one sentence. Empty while nothing has happened yet.
    var sentence: String {
        switch state {
        // The website is another one than the person has agreed to: said before anything is sent there.
        case .waiting: status == .otherSite ? Self.said(.otherSite, detail, code: asksForCode) : ""
        case .needsCode: L("The website asks for a one-time code.")
        case .signingIn: L("Signing in…")
        case .declined: L("Declined.")
        case .takenOver: L("Signed in by hand in the browser.")
        case .withdrawn: L("The agent is no longer waiting for this sign-in.")
        case .result: Self.said(status ?? .unknown, detail, code: asksForCode)
        }
    }

    /// Why the page can't be answered right now (`NO_FORM`), in the words of the card.
    static func refusal(_ body: [String: JSONValue]?) -> String {
        let status = body?["status"]?.stringValue.flatMap(Status.init) ?? .noForm
        return said(status, detail(status, body?["detail"]), code: false)
    }

    private static func said(_ status: Status, _ detail: String?, code: Bool) -> String {
        switch status {
        case .signedIn: L("Signed in.")
        case .rejected: code ? L("The website did not accept the code. Enter a new one.") : L("The website did not accept this login. Try another one.")
        case .codeNeeded: L("The website asks for a one-time code.")
        case .captcha: L("The website wants to see that a person is there. Do that in the browser, then tap “Done”.")
        case .unknown: L("It is not clear whether that worked. Look in the browser: if you are signed in there, tap “Done”.")
        case .pageChanged: L("The page changed before anything was filled in. Try again.")
        case .foreignFrame: L("The form belongs to a website that does not fit the page, so nothing was filled in. You can finish it in the browser.")
        case .ambiguous: L("There is more than one form on the page, so nothing was filled in. You can finish it in the browser.")
        case .unsupported: L("cbase cannot fill in this form. You can finish it in the browser.")
        case .noForm: L("There is no sign-in form on the page any more. Look in the browser: if you are signed in there, tap “Done”.")
        case .timeout: L("The page did not answer in time. Try again, or finish it in the browser.")
        case .otherSite: L("The sign-in went on to another website: the one above. Confirm it only if you know it.")
        case .secondStep: L("The website asks for a second step, such as an approval on your phone. Do that in the browser and press “Done”.")
        case .tooLong:
            if let detail { L("Nothing was filled in: the field takes only {n} characters. Try again with something shorter, or finish it in the browser.", ["n": detail]) }
            else { L("Nothing was filled in: the field takes fewer characters. Try again with something shorter, or finish it in the browser.") }
        case .certificateWarning:
            if let detail { L("Nothing was filled in: a certificate warning for {host} was clicked away in the agent’s browser. Close that browser and open it again, then try again.", ["host": detail]) }
            else { L("Nothing was filled in: a certificate warning was clicked away in the agent’s browser. Close that browser and open it again, then try again.") }
        case .nameMissing: L("Nothing was filled in: this login has no user name, but the website asks for one. Add it to the login, or finish it in the browser.")
        case .filled: L("It is filled in, but not sent. Go on in the browser.")
        }
    }
}

extension [TimelineItem] {
    /// A card stands once: the first one with its id sets the place, every later one replaces what it says. Its row keeps the same identity whether it
    /// came from the stream or from the history, so nothing moves and nothing flickers. Returns whether it is a new row.
    @discardableResult
    mutating func put(_ card: LoginCard) -> Bool {
        if let index = lastIndex(where: { $0.login?.id == card.id }) {
            if let there = self[index].login, card != there, card.follows(there) { self[index].login = card }
            return false
        }
        append(TimelineItem(id: "login-\(card.id)", role: .login, login: card))
        return true
    }
}

// ── The gateway's answers ────────────────────────────────────────────────────────────────────────────────────────────────────

/// `POST /gw/vault/requests/:id/open`: what is asked for right now, the key for ONE value, and the logins that fit.
struct LoginOpening: Decodable, Sendable {
    struct Grant: Decodable, Sendable { let id: String; let nonce: String; let expiresAt: Double }
    struct Request: Decodable, Sendable {
        let requestId: String
        let purpose: String
        let origin: String
        let topOrigin: String
        let workspaceId: String?
        let projectId: String?
        let reason: String?
        let fields: [String]
        /// How many characters a new password may have; only there, and only where the field says it.
        let limits: PasswordSuggestion.Limits?
        let publicKey: String
    }
    let grant: Grant
    let request: Request
    let candidates: [LoginCandidate]

    /// What this app can answer of what the contract allows a form to ask for; anything else is not answered.
    var asAgreed: Bool {
        let fields = request.fields
        guard VaultSite.isOrigin(request.origin), VaultSite.isOrigin(request.topOrigin), VaultFill.publicKey(request.publicKey) != nil, Set(fields).count == fields.count,
              Set(candidates.map(\.entryId)).count == candidates.count, VaultTime.fits([grant.expiresAt] + candidates.map(\.rejectedAt)), request.limits == nil || asksForNew else { return false }
        switch request.purpose {
        case "code": return fields == ["code"]
        case "login": return !fields.isEmpty && fields.allSatisfy(["username", "password"].contains)
        case "human": return fields == ["code"] || asksForNew || (!fields.isEmpty && fields.allSatisfy(["username", "password"].contains))
        default: return false
        }
    }
    var asksForCode: Bool { request.fields == ["code"] }
    /// The agent's own words, where no card says them.
    var reason: String { LoginCard.words(request.reason, 500) ?? "" }
    /// A password for a website that does not know one yet. Nothing of the vault goes there, it is made for it.
    var asksForNew: Bool { request.fields == ["new-password"] }
    var framed: Bool { !request.topOrigin.isEmpty && !request.origin.utf8.elementsEqual(request.topOrigin.utf8) }
    /// What is typed goes over the network in readable form.
    var unencrypted: Bool {
        guard let url = URL(string: request.origin), url.scheme != "https" else { return false }
        return !["localhost", "127.0.0.1", "[::1]", "::1"].contains(url.host ?? "")
    }
    /// The narrowest place first: that is the one to suggest for a login that is typed here.
    var places: [VaultScope] {
        [request.projectId.map { VaultScope(kind: .project, id: $0) }, request.workspaceId.map { VaultScope(kind: .workspace, id: $0) }].compactMap { $0 }.filter { !$0.id.isEmpty } + [.everywhere]
    }
}

struct LoginCandidate: Decodable, Identifiable, Hashable, Sendable {
    let entryId: String
    let sites: [String]
    let username: String
    let hasTotp: Bool
    let scope: VaultScope
    let standing: Bool
    let rejectedAt: Double?
    let rejectedPurpose: String?
    var id: String { entryId }
    var refused: String? { rejectedAt == nil ? nil : vaultRefused(rejectedPurpose) }
}
