import CommonCrypto
import CryptoKit
import Foundation

// What a password becomes on this device (server/gateway/vault-contract.js, "Derivation"; the bytes are pinned by vault-vectors.json):
//
//   master = PBKDF2-HMAC-SHA256(UTF-8(NFKC(password)), salt, iterations, 32 bytes)
//   proof  = HKDF-SHA256(master, salt "", "cbase/v1/sign-in", 32)      sent in place of the password
//   kek    = HKDF-SHA256(master, salt "", "cbase/v1/vault-wrap", 32)   never leaves the device
//
// Foundation, CryptoKit and CommonCrypto only: this file, VaultCrypto.swift, PasswordRule.swift and VaultMemory.swift are COMPILED and run
// against the vectors by web/test/ios-vault-crypto.test.mjs.

enum SignInContract {
    /// `scheme` of an account: 1 = the server gets the password in readable form, 2 = only the proof.
    static let legacy = 1
    static let scheme = 2
    static let saltBytes = 16
    static let proofBytes = 32
    static let keyBytes = 32
    static let iterations = 600_000
    static let minIterations = 600_000
    static let maxIterations = 5_000_000
    static let signInInfo = "cbase/v1/sign-in"
    static let vaultWrapInfo = "cbase/v1/vault-wrap"
}

/// base64url without padding, in its one spelling.
enum Base64URL {
    static func text(_ raw: Data) -> String {
        raw.base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }

    /// `nil` for anything else: padding, foreign letters, a second spelling of the same bytes, another length than `count`.
    static func bytes(_ text: String, count: Int? = nil) -> Data? {
        guard !text.isEmpty, text.utf8.allSatisfy({ $0 != 0x2B && $0 != 0x2F && $0 != 0x3D }) else { return nil }
        var plain = text.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        plain += String(repeating: "=", count: (4 - plain.utf8.count % 4) % 4)
        guard let raw = Data(base64Encoded: plain), self.text(raw) == text, count == nil || raw.count == count else { return nil }
        return raw
    }
}

enum VaultRandom {
    static func bytes(_ count: Int) -> Data {
        SymmetricKey(size: SymmetricKeySize(bitCount: count * 8)).withUnsafeBytes { Data($0) }
    }

    /// Every id a client makes: a UUID in lower case (`uuidString` is upper case, and the bound data would differ).
    static func id() -> String { UUID().uuidString.lowercased() }
}

func vaultHKDF(_ key: SymmetricKey, _ info: String, salt: Data = Data()) -> SymmetricKey {
    HKDF<SHA256>.deriveKey(inputKeyMaterial: key, salt: salt, info: Data(info.utf8), outputByteCount: SignInContract.keyBytes)
}

extension SymmetricKey {
    var base64URL: String { withUnsafeBytes { Base64URL.text(Data($0)) } }
}

/// Salt and rounds as a server names them. A hostile one could ask for a single round and get a proof that is cheap to guess: outside of the
/// agreed limits there are no parameters, hence nothing is derived and nothing is sent.
struct SignInParameters: Equatable, Sendable {
    let salt: String
    let iterations: Int
    fileprivate let saltBytes: Data

    init?(salt: String?, iterations: Double?) {
        guard let salt, let iterations, iterations == iterations.rounded(), iterations >= Double(SignInContract.minIterations),
              iterations <= Double(SignInContract.maxIterations), let raw = Base64URL.bytes(salt, count: SignInContract.saltBytes) else { return nil }
        self.salt = salt
        self.iterations = Int(iterations)
        saltBytes = raw
    }

    /// For a new password.
    static func fresh() -> SignInParameters {
        SignInParameters(salt: Base64URL.text(VaultRandom.bytes(SignInContract.saltBytes)), iterations: Double(SignInContract.iterations))!
    }
}

/// Everything a password gives. The master value lives in `init` alone; the keys go with this value (CryptoKit wipes them).
struct PasswordKeys: Sendable {
    let parameters: SignInParameters
    /// Signs in like the password would: never logged, never in an address.
    let proof: String
    /// Opens the password wrap of the vault. Never leaves the device.
    let kek: SymmetricKey

    /// Takes as long as the server asked for (a second or so on an old phone): never on the main actor, see `derive`.
    init(password: String, parameters: SignInParameters) {
        let master = Self.master(password: password, parameters: parameters)
        self.parameters = parameters
        proof = vaultHKDF(master, SignInContract.signInInfo).base64URL
        kek = vaultHKDF(master, SignInContract.vaultWrapInfo)
    }

    static func derive(_ password: String, _ parameters: SignInParameters = .fresh()) async -> PasswordKeys {
        await Task.detached(priority: .userInitiated) { PasswordKeys(password: password, parameters: parameters) }.value
    }

    static func master(password: String, parameters: SignInParameters) -> SymmetricKey {
        var typed = Data(password.precomposedStringWithCompatibilityMapping.utf8)
        var out = Data(count: SignInContract.keyBytes)
        defer {
            typed.resetBytes(in: typed.indices)
            out.resetBytes(in: out.indices)
        }
        let status = out.withUnsafeMutableBytes { target in
            typed.withUnsafeBytes { key in
                parameters.saltBytes.withUnsafeBytes { salt in
                    CCKeyDerivationPBKDF(
                        CCPBKDFAlgorithm(kCCPBKDF2), key.bindMemory(to: CChar.self).baseAddress, key.count,
                        salt.bindMemory(to: UInt8.self).baseAddress, salt.count, CCPseudoRandomAlgorithm(kCCPRFHmacAlgSHA256),
                        UInt32(parameters.iterations), target.bindMemory(to: UInt8.self).baseAddress, target.count
                    )
                }
            }
        }
        // Only an empty password (which no form lets through) or a broken system ends here. Zero bytes as a key would be a known one.
        precondition(status == kCCSuccess, "PBKDF2 failed")
        return SymmetricKey(data: out)
    }
}

/// The same password, however it was typed: the server cannot see that a "new" one is the old one.
func samePassword(_ a: String, _ b: String) -> Bool {
    Array(a.precomposedStringWithCompatibilityMapping.utf8) == Array(b.precomposedStringWithCompatibilityMapping.utf8)
}

enum SignInName {
    /// White space as JavaScript's `trim` cuts it off: the server does the same, and `CharacterSet.whitespaces` is another set.
    private static let space: Set<UInt32> = Set([0x09, 0x0A, 0x0B, 0x0C, 0x0D, 0x20, 0xA0, 0x1680, 0x2028, 0x2029, 0x202F, 0x205F, 0x3000, 0xFEFF] + Array(0x2000...0x200A))

    /// The name an account is remembered by: every spelling is the same account for the server.
    static func canonical(_ typed: String) -> String {
        let all = Array(typed.unicodeScalars)
        guard let first = all.firstIndex(where: { !space.contains($0.value) }), let last = all.lastIndex(where: { !space.contains($0.value) }) else { return "" }
        var name = String.UnicodeScalarView()
        name.append(contentsOf: all[first...last])
        return String(name).lowercased()
    }
}
