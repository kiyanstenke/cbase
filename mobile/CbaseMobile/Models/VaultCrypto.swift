import CryptoKit
import Foundation

// The ciphertexts of the password vault (server/gateway/vault-contract.js, "Ciphertexts"): wraps, entries, sealed values, one-time codes.
//
//   text form   "v1." + base64url(nonce[12] ‖ ciphertext ‖ tag[16]), AES-256-GCM
//   sealed      "v1." + base64url(ephemeral public key[65] ‖ nonce[12] ‖ ciphertext ‖ tag[16])
//   plaintext   JSON, filled up with spaces to a multiple of 256 bytes (a wrap holds the 32 raw bytes)
//   bound data  its lines joined with "\n", first line "cbase/vault/v1"
//
// User name and websites are bound EXACTLY as they are stored, code point for code point. Swift compares strings by what a reader sees
// ("é" equals "e" + accent): whatever decides about bytes here compares `utf8` or `utf16`. Executed against the vectors like SignInCrypto.swift.

enum VaultContract {
    static let prefix = "v1."
    static let bound = "cbase/vault/v1"
    static let padTo = 256
    static let publicKeyBytes = 65
    static let vaultHeader = "X-Cbase-Vault"

    enum Info {
        static let deviceWrap = "cbase/v1/device-wrap"
        static let passkeyWrap = "cbase/v1/passkey-wrap"
        static let entries = "cbase/v1/entries"
        static let vaultAuth = "cbase/v1/vault-auth"
        static let fill = "cbase/v1/fill"
        static let save = "cbase/v1/save"
        /// No part of what the server stores: how a device recognizes the key (server/gateway/README.md, "What a device remembers").
        static let known = "cbase/vault/known/v1"
    }

    /// Characters are UTF-16 units (`utf16.count`), as the server counts them.
    enum Limits {
        static let entries = 2_000
        static let sites = 10
        static let scopes = 50
        static let site = 300
        static let username = 320
        static let password = 1_024
        static let note = 10_000
        static let label = 80
        static let totpSecret = 512
        static let cipher = 48 * 1024
        static let sealed = 8 * 1024
        static let never = 500
        static let aside = 100
    }
}

enum VaultCryptoError: Error, Equatable {
    /// The key, the bound data or a single bit is wrong.
    case unreadable
    /// A value that must not be sealed: a line break in the bound data, a public key that is none.
    case form
}

enum VaultCrypto {
    static func boundData(_ lines: [String]) throws -> Data {
        guard lines.allSatisfy({ !$0.utf8.contains(0x0A) && !$0.utf8.contains(0x0D) }) else { throw VaultCryptoError.form }
        return Data(([VaultContract.bound] + lines).joined(separator: "\n").utf8)
    }

    /// `nonce` is fixed by the vectors alone.
    static func seal(_ plain: Data, _ key: SymmetricKey, bound: Data, nonce: Data? = nil, before: Data = Data()) throws -> String {
        let box = try AES.GCM.seal(plain, using: key, nonce: try nonce.map { try AES.GCM.Nonce(data: $0) } ?? AES.GCM.Nonce(), authenticating: bound)
        guard let combined = box.combined else { throw VaultCryptoError.form }
        return VaultContract.prefix + Base64URL.text(before + combined)
    }

    static func open(_ cipher: String, _ key: SymmetricKey, bound: Data) throws -> Data {
        guard cipher.hasPrefix(VaultContract.prefix), let raw = Base64URL.bytes(String(cipher.dropFirst(VaultContract.prefix.count))),
              let box = try? AES.GCM.SealedBox(combined: raw), let plain = try? AES.GCM.open(box, using: key, authenticating: bound) else { throw VaultCryptoError.unreadable }
        return plain
    }

    /// The length of a password does not show in the length of its ciphertext.
    static func padded(_ json: String) -> Data {
        var raw = Data(json.utf8)
        raw.append(contentsOf: repeatElement(0x20, count: (VaultContract.padTo - raw.count % VaultContract.padTo) % VaultContract.padTo))
        return raw
    }

    /// A JSON string as JavaScript writes it: the vectors compare bytes, and `JSONEncoder` escapes the slash.
    static func json(_ text: String) -> String {
        var out = String.UnicodeScalarView()
        out.append("\"")
        for c in text.unicodeScalars {
            switch c.value {
            case 0x22: out.append(contentsOf: "\\\"".unicodeScalars)
            case 0x5C: out.append(contentsOf: "\\\\".unicodeScalars)
            case 0x08: out.append(contentsOf: "\\b".unicodeScalars)
            case 0x09: out.append(contentsOf: "\\t".unicodeScalars)
            case 0x0A: out.append(contentsOf: "\\n".unicodeScalars)
            case 0x0C: out.append(contentsOf: "\\f".unicodeScalars)
            case 0x0D: out.append(contentsOf: "\\r".unicodeScalars)
            case 0..<0x20: out.append(contentsOf: String(format: "\\u%04x", c.value).unicodeScalars)
            default: out.append(c)
            }
        }
        out.append("\"")
        return String(out)
    }
}

// ── Wraps ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

/// The vault key, encrypted with the key of one way in.
struct VaultWrapBinding: Sendable {
    enum Kind: String, Sendable { case password, device, passkey }
    let kind: Kind
    let userId: String
    let wrapId: String
    let keyGen: Int

    var bound: Data { get throws { try VaultCrypto.boundData(["wrap-\(kind.rawValue)", userId, wrapId, String(keyGen)]) } }

    func seal(_ vaultKey: SymmetricKey, with wayKey: SymmetricKey, nonce: Data? = nil) throws -> String {
        var raw = vaultKey.withUnsafeBytes { Data($0) }
        defer { raw.resetBytes(in: raw.indices) }
        return try VaultCrypto.seal(raw, wayKey, bound: bound, nonce: nonce)
    }

    func open(_ cipher: String, with wayKey: SymmetricKey) throws -> SymmetricKey {
        var raw = try VaultCrypto.open(cipher, wayKey, bound: bound)
        defer { raw.resetBytes(in: raw.indices) }
        guard raw.count == SignInContract.keyBytes else { throw VaultCryptoError.unreadable }
        return SymmetricKey(data: raw)
    }
}

// ── Entries ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────

struct VaultTotp: Codable, Equatable, Sendable {
    var secret: String
    var algorithm: String
    var digits: Int
    var period: Int
}

/// What only the devices of the person can read. It lives in the page that shows or edits it and goes with that page.
struct VaultSecret: Codable, Equatable, Sendable {
    var password: String
    var note: String
    var totp: VaultTotp?

    /// The keys in the order of the contract: the bytes are pinned.
    var json: String {
        let code = totp.map { "{\"secret\":\(VaultCrypto.json($0.secret)),\"algorithm\":\(VaultCrypto.json($0.algorithm)),\"digits\":\($0.digits),\"period\":\($0.period)}" } ?? "null"
        return "{\"password\":\(VaultCrypto.json(password)),\"note\":\(VaultCrypto.json(note)),\"totp\":\(code)}"
    }
}

struct VaultEntryBinding: Sendable {
    let userId: String
    let entryId: String
    let keyGen: Int
    /// The revision the entry has AFTER the write.
    let rev: Int
    let sites: [String]
    let username: String

    var bound: Data {
        get throws {
            let sorted = sites.sorted { $0.utf16.lexicographicallyPrecedes($1.utf16) }.joined(separator: " ")
            return try VaultCrypto.boundData(["entry", userId, entryId, String(keyGen), String(rev), sorted, username])
        }
    }
}

/// A password set aside, beside the entries: suggested for a website that has not taken it yet, or what an entry had before.
struct VaultAsideBinding: Sendable {
    enum Kind: String, Codable, Sendable { case new, former }
    let userId: String
    let id: String
    let keyGen: Int
    let kind: Kind
    let origin: String
    /// `nil`: it belongs to no entry.
    let entryId: String?

    var bound: Data { get throws { try VaultCrypto.boundData(["aside", userId, id, String(keyGen), kind.rawValue, origin, entryId ?? "-"]) } }
}

/// The one thing a password alone is stored or sent as.
struct VaultPassword: Codable, Equatable, Sendable {
    let password: String
    var json: String { "{\"password\":\(VaultCrypto.json(password))}" }

    /// Takes the plaintext and leaves nothing of it.
    init(taking plain: inout Data) throws {
        defer { plain.resetBytes(in: plain.indices) }
        guard let read = try? JSONDecoder().decode(VaultPassword.self, from: plain) else { throw VaultCryptoError.unreadable }
        self = read
    }
    init(_ password: String) { self.password = password }
}

/// The vault key while the vault is open, and what follows from it. CryptoKit wipes the keys when the last reference goes: `VaultStore.drop`.
struct OpenVault: Sendable {
    let vaultKey: SymmetricKey
    let userId: String
    let keyGen: Int
    let entryKey: SymmetricKey
    /// The header that proves the vault open.
    let auth: String

    init(vaultKey: SymmetricKey, userId: String, keyGen: Int) {
        self.vaultKey = vaultKey
        self.userId = userId
        self.keyGen = keyGen
        entryKey = vaultHKDF(vaultKey, VaultContract.Info.entries)
        auth = vaultHKDF(vaultKey, VaultContract.Info.vaultAuth).base64URL
    }

    /// What this device remembers of the key: enough to recognize it, of no use for opening anything.
    var mark: String { vaultHKDF(vaultKey, VaultContract.Info.known).base64URL }

    static func fresh(userId: String, keyGen: Int) -> OpenVault { OpenVault(vaultKey: SymmetricKey(size: .bits256), userId: userId, keyGen: keyGen) }

    func binding(_ entryId: String, rev: Int, sites: [String], username: String) -> VaultEntryBinding {
        VaultEntryBinding(userId: userId, entryId: entryId, keyGen: keyGen, rev: rev, sites: sites, username: username)
    }

    func seal(_ secret: VaultSecret, as entry: VaultEntryBinding, nonce: Data? = nil) throws -> String {
        var plain = VaultCrypto.padded(secret.json)
        defer { plain.resetBytes(in: plain.indices) }
        return try VaultCrypto.seal(plain, entryKey, bound: entry.bound, nonce: nonce)
    }

    func open(_ cipher: String, as entry: VaultEntryBinding) throws -> VaultSecret {
        var plain = try VaultCrypto.open(cipher, entryKey, bound: entry.bound)
        defer { plain.resetBytes(in: plain.indices) }
        guard let secret = try? JSONDecoder().decode(VaultSecret.self, from: plain) else { throw VaultCryptoError.unreadable }
        return secret
    }

    func seal(_ password: VaultPassword, as aside: VaultAsideBinding, nonce: Data? = nil) throws -> String {
        var plain = VaultCrypto.padded(password.json)
        defer { plain.resetBytes(in: plain.indices) }
        return try VaultCrypto.seal(plain, entryKey, bound: aside.bound, nonce: nonce)
    }

    func open(_ cipher: String, as aside: VaultAsideBinding) throws -> VaultPassword {
        var plain = try VaultCrypto.open(cipher, entryKey, bound: aside.bound)
        return try VaultPassword(taking: &plain)
    }
}

// ── A value for one form in the container ────────────────────────────────────────────────────────────────────────────────────

/// Seals what a form asks for, and nothing else, to the key of ONE opening.
struct VaultFill: Sendable {
    let grantId: String
    /// The one of the grant, base64url.
    let nonce: String
    let origin: String
    /// "-" for a form without an entry.
    let entryId: String

    var bound: Data { get throws { try VaultCrypto.boundData(["fill", grantId, nonce, origin, entryId]) } }

    /// The key an answer names, `nil` for anything that is no point of the curve in the one agreed form.
    static func publicKey(_ text: String) -> P256.KeyAgreement.PublicKey? {
        guard let raw = Base64URL.bytes(text, count: VaultContract.publicKeyBytes) else { return nil }
        return try? P256.KeyAgreement.PublicKey(x963Representation: raw)
    }

    static func json(username: String?, password: String?) -> String {
        "{" + [username.map { "\"username\":\(VaultCrypto.json($0))" }, password.map { "\"password\":\(VaultCrypto.json($0))" }].compactMap { $0 }.joined(separator: ",") + "}"
    }

    static func json(fresh: String) -> String { "{\"new-password\":\(VaultCrypto.json(fresh))}" }

    static func json(code: String) -> String { "{\"code\":\(VaultCrypto.json(code))}" }

    func seal(_ json: String, to publicKey: String, ephemeral: P256.KeyAgreement.PrivateKey = .init(), gcmNonce: Data? = nil) throws -> String {
        guard let recipient = Self.publicKey(publicKey) else { throw VaultCryptoError.form }
        let mine = ephemeral.publicKey.x963Representation
        let key = try ephemeral.sharedSecretFromKeyAgreement(with: recipient)
            .hkdfDerivedSymmetricKey(using: SHA256.self, salt: mine + recipient.x963Representation, sharedInfo: Data(VaultContract.Info.fill.utf8), outputByteCount: SignInContract.keyBytes)
        var plain = VaultCrypto.padded(json)
        defer { plain.resetBytes(in: plain.indices) }
        return try VaultCrypto.seal(plain, key, bound: bound, nonce: gcmNonce, before: mine)
    }
}

/// The receiving end of ONE offer to save what a person typed in the streamed browser. The public key goes to the backend; what it seals to it opens here alone.
struct VaultSaveOffer: Sendable {
    private let own: P256.KeyAgreement.PrivateKey
    /// `own` is fixed by the vectors alone.
    init(own: P256.KeyAgreement.PrivateKey = .init()) { self.own = own }
    var publicKey: String { Base64URL.text(own.publicKey.x963Representation) }

    /// Throws for another offer, website, user name or key. `username`: as the offer names it, "" for none.
    func open(_ sealed: String, offerId: String, origin: String, username: String) throws -> VaultPassword {
        guard sealed.hasPrefix(VaultContract.prefix), let raw = Base64URL.bytes(String(sealed.dropFirst(VaultContract.prefix.count))), raw.count > VaultContract.publicKeyBytes else { throw VaultCryptoError.unreadable }
        let theirs = Data(raw.prefix(VaultContract.publicKeyBytes))
        guard let sender = VaultFill.publicKey(Base64URL.text(theirs)), let shared = try? own.sharedSecretFromKeyAgreement(with: sender) else { throw VaultCryptoError.unreadable }
        let key = shared.hkdfDerivedSymmetricKey(using: SHA256.self, salt: theirs + own.publicKey.x963Representation, sharedInfo: Data(VaultContract.Info.save.utf8), outputByteCount: SignInContract.keyBytes)
        var plain = try VaultCrypto.open(VaultContract.prefix + Base64URL.text(Data(raw.dropFirst(VaultContract.publicKeyBytes))), key, bound: VaultCrypto.boundData(["save", offerId, origin, username]))
        return try VaultPassword(taking: &plain)
    }
}

// ── One-time codes (RFC 6238) ────────────────────────────────────────────────────────────────────────────────────────────────

extension VaultTotp {
    static let algorithms = ["SHA1", "SHA256", "SHA512"]
    private static let letters = Array("ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".utf8)

    var valid: Bool {
        Self.stored(secret) == secret && Self.key(secret) != nil && Self.algorithms.contains(algorithm) && (6...8).contains(digits) && (10...300).contains(period)
    }

    /// What a person pastes, in the one form that is stored: upper case, without spaces, dashes and "=". `nil` = that is no secret.
    static func stored(_ pasted: String) -> String? {
        var kept = pasted.unicodeScalars.filter { $0 != "-" && !$0.properties.isWhitespace && $0.value != 0xFEFF }.map { $0 }
        while kept.last == "=" { kept.removeLast() }
        var out = ""
        for c in kept {
            guard c.isASCII else { return nil }
            let upper = Character(c).uppercased()
            guard let byte = upper.utf8.first, letters.contains(byte) else { return nil }
            out += upper
        }
        return (2...VaultContract.Limits.totpSecret).contains(out.utf16.count) ? out : nil
    }

    private static func key(_ secret: String) -> Data? {
        var out = Data(), bits = 0, value = 0
        for letter in secret.utf8 {
            guard let five = letters.firstIndex(of: letter) else { return nil }
            value = ((value << 5) | five) & 0xFFF
            bits += 5
            if bits >= 8 {
                bits -= 8
                out.append(UInt8((value >> bits) & 255))
            }
        }
        return out.isEmpty ? nil : out
    }

    /// `at`: seconds since 1970.
    func code(at time: TimeInterval) -> String? {
        guard valid, let raw = Self.key(secret) else { return nil }
        let counter = withUnsafeBytes(of: UInt64(time / Double(period)).bigEndian) { Data($0) }
        let key = SymmetricKey(data: raw)
        let mac: [UInt8] = switch algorithm {
        case "SHA256": Array(HMAC<SHA256>.authenticationCode(for: counter, using: key))
        case "SHA512": Array(HMAC<SHA512>.authenticationCode(for: counter, using: key))
        default: Array(HMAC<Insecure.SHA1>.authenticationCode(for: counter, using: key))
        }
        let from = Int(mac[mac.count - 1] & 15)
        let number = mac[from..<from + 4].reduce(UInt32(0)) { $0 << 8 | UInt32($1) } & 0x7FFF_FFFF
        let text = String(number % (0..<digits).reduce(UInt32(1)) { n, _ in n * 10 })
        return String(repeating: "0", count: digits - text.count) + text
    }

    func secondsLeft(at time: TimeInterval) -> Int { period - Int(time) % period }

    /// A pasted secret, or the `otpauth://totp/…` address behind a website's QR code. `nil` = neither.
    static func pasted(_ text: String) -> VaultTotp? {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard trimmed.lowercased().hasPrefix("otpauth:") else {
            return stored(trimmed).map { VaultTotp(secret: $0, algorithm: "SHA1", digits: 6, period: 30) }.flatMap { $0.valid ? $0 : nil }
        }
        guard let parts = URLComponents(string: trimmed), parts.host?.lowercased() == "totp" else { return nil }
        // The last one of a name counts nowhere: an address that says something twice is refused.
        var given: [String: String] = [:]
        for item in parts.queryItems ?? [] {
            guard given.updateValue(item.value ?? "", forKey: item.name.lowercased()) == nil else { return nil }
        }
        guard let secret = given["secret"].flatMap(stored), let digits = Int(given["digits"] ?? "6"), let period = Int(given["period"] ?? "30") else { return nil }
        let code = VaultTotp(secret: secret, algorithm: (given["algorithm"] ?? "SHA1").uppercased().replacingOccurrences(of: "-", with: ""), digits: digits, period: period)
        return code.valid ? code : nil
    }

    /// The same as an address other apps read (the export).
    func address(label: String, issuer: String) -> String {
        var parts = URLComponents()
        parts.scheme = "otpauth"
        parts.host = "totp"
        parts.path = "/" + (label.isEmpty ? issuer : "\(issuer):\(label)")
        parts.queryItems = [URLQueryItem(name: "secret", value: secret), URLQueryItem(name: "issuer", value: issuer), URLQueryItem(name: "algorithm", value: algorithm),
                            URLQueryItem(name: "digits", value: String(digits)), URLQueryItem(name: "period", value: String(period))]
        return parts.string ?? ""
    }
}
