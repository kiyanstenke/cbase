import Foundation

// The answers and bodies of the password vault and of the sign-in with a proof, one to one with the sheet of the server
// (server/gateway/vault-contract.js; bound in web/test/ios-vault-binding.test.mjs). Unlike the other models these decode STRICTLY: an answer
// without its keys is a failed load, never an empty vault.

struct VaultScope: Codable, Hashable, Sendable {
    enum Kind: String, Codable, Sendable { case project, workspace, all }
    var kind: Kind
    var id: String
    static let everywhere = VaultScope(kind: .all, id: "")
}

enum VaultTime {
    /// Milliseconds a calendar can take; beyond them the formatters of a time end the app.
    static func fits(_ times: [Double?]) -> Bool { times.allSatisfy { $0.map((0...8.64e15).contains) ?? true } }
}

/// A login as the server knows it: `cipher` is what it cannot read.
struct VaultEntry: Decodable, Identifiable, Equatable, Sendable {
    let id: String
    let rev: Int
    /// Moves on with every change of `scopes` and of the standing permission, for which `rev` stays.
    let accessRev: Int
    let keyGen: Int
    let sites: [String]
    let username: String
    let hasPassword: Bool
    let hasTotp: Bool
    let hasNote: Bool
    let cipher: String
    let scopes: [VaultScope]
    let domains: [String]
    let standing: Bool
    let standingTotp: Bool
    let rejectedAt: Double?
    /// What the website refused: `login` or `code`; a server from before does not say.
    let rejectedPurpose: String?
    let createdAt: Double
    let updatedAt: Double

    /// What stands in lists: the host of the first website, with a port that is not the usual one.
    var host: String { sites.first.map(VaultSite.shown) ?? "" }

    /// What the website said the last time, if it was a no.
    var refused: String? { rejectedAt == nil ? nil : vaultRefused(rejectedPurpose) }

    /// As a client writes it. Anything else is not drawn: the server is not believed that a website is one.
    var wellFormed: Bool {
        typealias Limits = VaultContract.Limits
        return (1...Limits.sites).contains(sites.count) && sites.allSatisfy(VaultSite.isOrigin) && username.utf16.count <= Limits.username
            && cipher.utf8.count <= Limits.cipher && scopes.count <= Limits.scopes && rev > 0 && accessRev > 0
            && (!standingTotp || (standing && hasTotp)) && VaultTime.fits([createdAt, updatedAt, rejectedAt])
    }

    func binding(in vault: OpenVault) -> VaultEntryBinding {
        VaultEntryBinding(userId: vault.userId, entryId: id, keyGen: keyGen, rev: rev, sites: sites, username: username)
    }
}

/// An entry of a list, or what is left of a deleted one.
enum VaultChange: Decodable, Sendable {
    case entry(VaultEntry)
    case deleted(id: String, rev: Int)

    private enum Keys: String, CodingKey { case id, rev, deleted }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        if try c.decodeIfPresent(Bool.self, forKey: .deleted) == true {
            self = .deleted(id: try c.decode(String.self, forKey: .id), rev: try c.decode(Int.self, forKey: .rev))
        } else {
            let entry = try VaultEntry(from: decoder)
            guard entry.wellFormed else { throw DecodingError.dataCorruptedError(forKey: .id, in: c, debugDescription: "no login as agreed") }
            self = .entry(entry)
        }
    }

    var id: String {
        switch self {
        case .entry(let entry): entry.id
        case .deleted(let id, _): id
        }
    }
}

struct VaultWrap: Decodable, Identifiable, Equatable, Sendable {
    let id: String
    /// `device` or `passkey`.
    let kind: String
    let keyGen: Int
    let cipher: String
    let label: String
    let createdAt: Double
    let lastUsedAt: Double?
    let deviceId: String?
    let rpId: String?
}

/// A password beside the logins (VaultAside.swift).
struct VaultAside: Decodable, Identifiable, Equatable, Sendable {
    let id: String
    let kind: VaultAsideBinding.Kind
    let entryId: String?
    let origin: String
    let username: String
    let keyGen: Int
    let cipher: String
    let createdAt: Double
    let until: Double

    /// Anything else is not drawn, as with the logins.
    var wellFormed: Bool {
        VaultSite.isOrigin(origin) && username.utf16.count <= VaultContract.Limits.username && cipher.utf8.count <= VaultContract.Limits.sealed && (kind == .new || entryId != nil) && VaultTime.fits([createdAt, until])
    }

    func binding(in vault: OpenVault) -> VaultAsideBinding { VaultAsideBinding(userId: vault.userId, id: id, keyGen: keyGen, kind: kind, origin: origin, entryId: entryId) }
}

/// `GET /gw/vault`. The second half is there with a vault only, and then all of it.
struct VaultStatus: Decodable, Sendable {
    struct Standing: Decodable, Equatable, Sendable { let key: String }
    struct OldClient: Decodable, Hashable, Sendable { let client: String?; let lastSeen: Double? }
    struct Password: Decodable, Equatable, Sendable {
        enum State: String, Decodable, Sendable { case none, current, former, locked }
        let state: State
        let id: String?
        let keyGen: Int?
        let salt: String?
        let iterations: Double?
    }
    struct Vault: Decodable, Sendable {
        let epoch: String
        let keyGen: Int
        let revision: Int
        let createdAt: Double
        let password: Password
        let wraps: [VaultWrap]
        let full: Bool
        let entries: [VaultChange]
        /// The websites whose logins are never offered for saving, whole every time; `nil`: a server that keeps no such list.
        let never: [String]?
        /// What was set aside, whole every time. An older server sends none, and refuses `accessRev` with a change of the places.
        let aside: [VaultAside]?
        var seen: VaultSeen { VaultSeen(epoch: epoch, keyGen: keyGen, revision: revision) }
    }

    let userId: String
    let needsNewPassword: Bool
    let standing: Standing
    let oldClients: [OldClient]
    let vault: Vault?

    private enum Keys: String, CodingKey { case exists, userId, needsNewPassword, standing, oldClients }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        userId = try c.decode(String.self, forKey: .userId)
        needsNewPassword = try c.decode(Bool.self, forKey: .needsNewPassword)
        standing = try c.decode(Standing.self, forKey: .standing)
        oldClients = try c.decode([OldClient].self, forKey: .oldClients)
        vault = try c.decode(Bool.self, forKey: .exists) ? Vault(from: decoder) : nil
        let wraps = vault?.wraps ?? [], entries = vault?.entries ?? [], never = vault?.never ?? [], aside = vault?.aside ?? []
        guard aside.count <= VaultContract.Limits.aside, Set(aside.map(\.id)).count == aside.count, aside.allSatisfy(\.wellFormed), never.count <= VaultContract.Limits.never, Set(never).count == never.count, never.allSatisfy(VaultSite.isOrigin), Set(wraps.map(\.id)).count == wraps.count, Set(entries.map(\.id)).count == entries.count,
              VaultTime.fits([vault?.createdAt] + oldClients.map(\.lastSeen) + wraps.flatMap { [$0.createdAt, $0.lastUsedAt] }) else {
            throw DecodingError.dataCorruptedError(forKey: .exists, in: c, debugDescription: "no vault as agreed")
        }
    }

    /// Whether the server can keep the readable copies a standing permission needs (`none`: no key file yet, it comes with the first vault).
    var keepsStanding: Bool { ["ready", "none"].contains(standing.key) }
}

struct VaultLogRow: Decodable, Identifiable, Sendable {
    let id: Int
    let at: Double
    let kind: String
    let site: String?
    let username: String?
    let chatId: String?
    let device: String?
    let purpose: String?
    let standing: Bool
    let outcome: String?
    let count: Int?
}

// ── Bodies: exactly the keys of the sheet, any other is refused ──────────────────────────────────────────────────────────────

struct VaultPasswordWrapBody: Encodable, Sendable { let id: String; let cipher: String }

struct VaultEntryBody: Encodable, Sendable {
    let rev: Int
    /// Of the state the form stands on; `nil` = a new login, the key is left out.
    let accessRev: Int?
    let keyGen: Int
    let sites: [String]
    let username: String
    let hasPassword: Bool
    let hasTotp: Bool
    let hasNote: Bool
    let cipher: String
    let scopes: [VaultScope]
    /// The readable copy for a standing permission, `nil` = the key is left out and a permission from before ends.
    let standing: VaultStandingBody?
}

/// The one place where a password goes to the server in readable form. `totp` null = the code stays with the person.
struct VaultStandingBody: Encodable, Sendable {
    var rev: Int?
    let password: String
    let totp: VaultTotp?

    private enum Keys: String, CodingKey { case rev, password, totp }
    func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Keys.self)
        try c.encodeIfPresent(rev, forKey: .rev)
        try c.encode(password, forKey: .password)
        try c.encode(totp, forKey: .totp)
    }
}

// ── Websites ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────

enum VaultSite {
    /// What a person types ("shop.example.com", "https://shop.example.com/login") as the exact origin a browser names: lower case, punycode, without
    /// path and default port. `nil` = no website.
    static func origin(_ typed: String) -> String? {
        let text = typed.trimmingCharacters(in: .whitespacesAndNewlines)
        let full = text.range(of: "^[A-Za-z][A-Za-z0-9+.-]*://", options: .regularExpression) == nil ? "https://" + text : text
        guard let url = URL(string: full, encodingInvalidCharacters: true), let parts = URLComponents(url: url, resolvingAgainstBaseURL: false), let scheme = parts.scheme?.lowercased(), ["https", "http"].contains(scheme),
              parts.user == nil, let host = parts.encodedHost?.lowercased(), !host.isEmpty, !host.contains("%"),
              host.range(of: "^(\\[[0-9a-f:.]+\\]|[a-z0-9_-]+(\\.[a-z0-9_-]+)*)$", options: .regularExpression) != nil else { return nil }
        let port = parts.port.flatMap { $0 == (scheme == "https" ? 443 : 80) ? nil : ":\($0)" } ?? ""
        let origin = "\(scheme)://\(host)\(port)"
        return origin.utf16.count <= VaultContract.Limits.site ? origin : nil
    }

    /// Spelled exactly as a browser names it.
    static func isOrigin(_ text: String) -> Bool {
        guard let origin = origin(text), origin.utf8.elementsEqual(text.utf8), let host = URL(string: origin)?.host() else { return false }
        // A name that ends in a number is an address to a browser, which it writes with four numbers.
        guard host.range(of: "(^|\\.)(0x[0-9a-f]*|[0-9]+)$", options: .regularExpression) != nil else { return true }
        return host.range(of: "^((25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9]?[0-9])(\\.(?!$)|$)){4}$", options: .regularExpression) != nil
    }

    /// Whether a standing permission is ever used there: over https or on this machine, for anywhere else somebody in between could read the password. The rule of the
    /// sheet, letter by letter (STANDING_SITE).
    static func takesStanding(_ origin: String) -> Bool {
        origin.range(of: #"^(https://.+|http://(localhost|127(\.[0-9]{1,3}){3}|\[::1\]|[^/:]+\.(localhost|cbase))(:[0-9]+)?)$"#, options: .regularExpression) != nil
    }

    /// Without the scheme a person takes for granted; "http://" is worth seeing.
    static func shown(_ origin: String) -> String { origin.hasPrefix("https://") ? String(origin.dropFirst("https://".count)) : origin }

    /// The website in two parts: what anybody can put in front of a name, and the end that has an owner ("paypal.com." + "evil.example"). Only to set the end
    /// apart for the eye: the list of all public endings is with the server, here a country with "co", "com" and the like before it counts as one.
    static func parted(_ origin: String) -> (front: String, end: String) {
        let text = shown(origin)
        guard let url = URL(string: origin), let host = url.host(), !host.contains(":"), let at = text.range(of: host) else { return ("", text) }
        let labels = host.split(separator: ".", omittingEmptySubsequences: false)
        guard labels.count > 2, Int(labels[labels.count - 1]) == nil else { return ("", text) }
        let country = labels[labels.count - 1].count == 2 && ["ac", "co", "com", "edu", "gov", "go", "gob", "ne", "net", "or", "org"].contains(String(labels[labels.count - 2]))
        let end = labels.suffix(country ? 3 : 2).joined(separator: ".")
        let cut = text.index(at.upperBound, offsetBy: -end.count)
        return (String(text[..<cut]), String(text[cut...]))
    }
}

// ── Export ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────

enum VaultCSV {
    static let header = "url,username,password,note,otpauth"

    static func text(_ logins: [(entry: VaultEntry, secret: VaultSecret)]) -> String {
        ([header] + logins.map { entry, secret in
            [entry.sites.first ?? "", entry.username, secret.password, secret.note, secret.totp?.address(label: entry.username, issuer: entry.host) ?? ""].map(field).joined(separator: ",")
        }).joined(separator: "\r\n") + "\r\n"
    }

    static func field(_ value: String) -> String {
        value.unicodeScalars.contains { [",", "\"", "\n", "\r"].contains($0) } ? "\"" + value.replacingOccurrences(of: "\"", with: "\"\"") + "\"" : value
    }
}

// ── The refusals in the reader's language ────────────────────────────────────────────────────────────────────────────────────

/// Nobody has refused anything: the connection broke, or something in between answered. What was asked for may have been done.
func unclear(_ error: Error) -> Bool {
    if let refusal = error as? APIError { return refusal.code == nil && (refusal.status == 0 || refusal.status >= 500) }
    return error is URLError
}

/// `purpose` of what was refused.
func vaultRefused(_ purpose: String?) -> String { purpose == "code" ? L("The website refused the code") : L("The website refused this password") }

/// Per code of the sheet its own sentence, the server's only for a code this app does not know. `changing`: something may have been done although no answer
/// came; after a mere reading there is nothing to look for.
func vaultErrorText(_ error: Error, changing: Bool = true) -> String {
    guard let refusal = error as? APIError else { return error.localizedDescription }
    guard let code = refusal.code else { return refusal.status == 401 && refusal.body?["gateway"]?.boolValue == true ? L("Your session has ended. Please sign in again.") : refusal.status >= 500 ? changing ? L("No clear answer came from the server. Look whether it was done before you try again.") : L("The server can't be reached right now. Try again in a moment.") : error.localizedDescription }
    switch code {
    case "PROOF", "PASSWORD": return L("Wrong password.")
    case "VAULT_LOCKED": return L("The vault is locked. Open it and try again.")
    case "NO_VAULT": return L("There is no vault any more.")
    case "NOT_FOUND": return L("This is no longer there.")
    case "BODY": return L("The server did not accept the request. Update the app or the server and try again.")
    case "VAULT_EXISTS": return L("There is already a vault. It was set up on another device meanwhile.")
    case "NEW_PASSWORD": return L("The server or an administrator knows this password. Choose a new one first.")
    case "VAULT_REWRAP": return L("Your vault has to come along with the new password. Open it and try again.")
    case "SIGN_IN_AGAIN": return L("Sign out and in once more, then change the password.")
    case "REV": return L("This was changed on another device meanwhile.")
    case "KEY_GEN": return L("The vault got a new key on another device. Open it again.")
    case "FULL": return L("The vault is full.")
    case "TOO_LARGE": return L("This login is too large. Shorten its note.")
    case "ENTRY": return L("This login does not fit the website or the place any more. Choose again.")
    case "GRANT_GONE": return L("That took too long. Look at the website once more and confirm again.")
    case "REQUEST_GONE": return L("This sign-in is no longer waiting for an answer.")
    // Which one it is says the card (`LoginProblem.noForm`).
    case "NO_FORM": return L("There is no sign-in form on the page any more. Look in the browser: if you are signed in there, tap “Done”.")
    case "BUSY": return L("Somebody is answering this sign-in right now.")
    case "STANDING_HTTP": return L("Only for websites over https.")
    case "BACKEND": return L("Your environment does not answer right now. Try again in a moment.")
    case "BRAKE": return L("Too many attempts. Wait a few minutes.")
    case "VAULT_KEY": return L("The server can't do this right now: its key file for the vault is missing.")
    case "LAST_ADMIN": return L("You are the last active admin. Make someone else an admin first, then delete your account.")
    case "SETUP_TOKEN": return L("The setup token is wrong.")
    case "ORIGIN": return L("The server does not know this address as its own. Tell the person who runs it.")
    case "HTTPS": return L("This server only works over https.")
    default: return refusal.message
    }
}
