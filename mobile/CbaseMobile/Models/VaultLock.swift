import CryptoKit
import Foundation
import LocalAuthentication
import Security

// This device's own way into the vault: 32 random bytes in the keychain that only Face ID or Touch ID gives out.
//
//   · `.biometryCurrentSet`: gone as soon as a face or finger is added or the biometry is set up anew. No device passcode in its place: a passcode
//     that somebody watched must not open the vault.
//   · `WhenPasscodeSetThisDeviceOnly`: in no backup, not synchronised, gone when the passcode is switched off.
//   · Every reading asks anew (reuse 0, a fresh LAContext each time).
//   · Whether a keychain item survives the deletion of the app is promised by nobody. So the key of the way in needs a second half that lies in the
//     app's own folder and goes with it (`InstallSecret`): what is left in the keychain opens nothing.
//
// Held by web/test/ios-vault-device.test.mjs; UI tests put `InjectedVaultLock` in its place (debug builds only).

enum VaultLockError: Error, Equatable {
    /// The person closed the question.
    case cancelled
    /// The person wants to type the password, or the biometry is locked after too many attempts.
    case password
    /// The item is gone: the biometry was set up anew, or the passcode was off meanwhile.
    case changed
    /// No biometry on this device, none set up, or the app may not use it.
    case unavailable
    case failed(String)
}

enum VaultBiometry: Equatable, Sendable { case none, faceID, touchID, opticID

    /// The names are Apple's and stay as they are in every language.
    var name: String {
        switch self {
        case .none: ""
        case .faceID: "Face ID"
        case .touchID: "Touch ID"
        case .opticID: "Optic ID"
        }
    }
}

protocol VaultLock: Sendable {
    /// What can be used right now. `none` ⇒ the password is asked each time.
    var biometry: VaultBiometry { get }
    /// New bytes under `name`, in place of those from before.
    func create(_ name: String) throws -> Data
    /// Asks the person. `reason` stands in the system's question.
    func read(_ name: String, reason: String) async throws -> Data
    func remove(_ name: String)
}

extension VaultLock {
    /// The key this device wraps the vault key with. `secret`: what `create` or `read` gave.
    func wayKey(_ secret: Data) throws -> SymmetricKey {
        // 32 bytes out of both halves, as the contract derives every way in from 32 secret bytes.
        let both = SymmetricKey(data: SHA256.hash(data: secret + (try InstallSecret.bytes())))
        return vaultHKDF(both, VaultContract.Info.deviceWrap)
    }
}

/// 32 random bytes beside the app's other files, in no backup.
enum InstallSecret {
    private static var file: URL {
        URL.applicationSupportDirectory.appending(path: "vault-install", directoryHint: .notDirectory)
    }

    static func bytes() throws -> Data {
        // A file that is there and cannot be read right now (a locked device) is an error, not a reason for a new one.
        if FileManager.default.fileExists(atPath: file.path) {
            let there = try Data(contentsOf: file)
            if there.count == SignInContract.keyBytes { return there }
        }
        let fresh = VaultRandom.bytes(SignInContract.keyBytes)
        try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        try fresh.write(to: file, options: [.atomic, .completeFileProtection])
        var target = file
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try target.setResourceValues(values)
        return fresh
    }
}

struct BiometricVaultLock: VaultLock {
    private static let service = "dev.cbase.mobile.vault"

    var biometry: VaultBiometry {
        let context = LAContext()
        guard context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil) else { return .none }
        switch context.biometryType {
        case .faceID: return .faceID
        case .touchID: return .touchID
        case .opticID: return .opticID
        default: return .none
        }
    }

    private static func query(_ name: String) -> [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: name]
    }

    private static func access() throws -> SecAccessControl {
        guard let access = SecAccessControlCreateWithFlags(nil, kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly, .biometryCurrentSet, nil) else { throw VaultLockError.unavailable }
        return access
    }

    func create(_ name: String) throws -> Data {
        guard biometry != .none else { throw VaultLockError.unavailable }
        remove(name)
        let secret = VaultRandom.bytes(SignInContract.keyBytes)
        var item = Self.query(name)
        item[kSecAttrAccessControl as String] = try Self.access()
        item[kSecValueData as String] = secret
        let status = SecItemAdd(item as CFDictionary, nil)
        guard status == errSecSuccess else { throw VaultLockError.failed(SecCopyErrorMessageString(status, nil) as String? ?? "\(status)") }
        return secret
    }

    func read(_ name: String, reason: String) async throws -> Data {
        guard biometry != .none else { throw Self.lockedOut() ? VaultLockError.password : .unavailable }
        guard Self.exists(name) else { throw VaultLockError.changed }
        let context = LAContext()
        context.touchIDAuthenticationAllowableReuseDuration = 0
        context.localizedFallbackTitle = L("Enter password")
        // Whatever comes: this answer opens nothing a second time.
        defer { context.invalidate() }
        do {
            try await context.evaluateAccessControl(try Self.access(), operation: .useItem, localizedReason: reason)
        } catch {
            throw Self.reading(error)
        }
        return try await Self.data(name, context)
    }

    func remove(_ name: String) { SecItemDelete(Self.query(name) as CFDictionary) }

    /// Whether the item is there, without asking the person.
    private static func exists(_ name: String) -> Bool {
        let quiet = LAContext()
        quiet.interactionNotAllowed = true
        var item = query(name)
        item[kSecUseAuthenticationContext as String] = quiet
        let status = SecItemCopyMatching(item as CFDictionary, nil)
        return status == errSecSuccess || status == errSecInteractionNotAllowed
    }

    /// The keychain waits for the person's answer, so never on the main actor.
    private static func data(_ name: String, _ context: LAContext) async throws -> Data {
        var item = query(name)
        item[kSecReturnData as String] = true
        item[kSecUseAuthenticationContext as String] = context
        let question = item as CFDictionary
        return try await Task.detached {
            var found: CFTypeRef?
            let status = SecItemCopyMatching(question, &found)
            switch status {
            case errSecSuccess:
                guard let data = found as? Data, data.count == SignInContract.keyBytes else { throw VaultLockError.changed }
                return data
            case errSecItemNotFound: throw VaultLockError.changed
            case errSecUserCanceled: throw VaultLockError.cancelled
            default: throw VaultLockError.failed(SecCopyErrorMessageString(status, nil) as String? ?? "\(status)")
            }
        }.value
    }

    private static func lockedOut() -> Bool {
        var error: NSError?
        _ = LAContext().canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: &error)
        return error.map { $0.code == LAError.biometryLockout.rawValue } ?? false
    }

    private static func reading(_ error: Error) -> VaultLockError {
        switch (error as? LAError)?.code {
        case .userCancel, .systemCancel, .appCancel: .cancelled
        case .userFallback, .biometryLockout, .authenticationFailed: .password
        case .biometryNotAvailable, .biometryNotEnrolled, .passcodeNotSet: .unavailable
        default: .failed(error.localizedDescription)
        }
    }
}

#if DEBUG
/// The lock of a UI test (`CBASE_VAULT_LOCK`): `success`, `cancelled`, `password` (the person chose to type it), `none` (no biometry), and
/// `changed`: what was enrolled before this start is gone, what is enrolled from then on works. Not in a release build.
struct InjectedVaultLock: VaultLock {
    let kind: String
    private static let key = "cbase.test.vaultLock"

    static var chosen: InjectedVaultLock? {
        guard let kind = ProcessInfo.processInfo.environment["CBASE_VAULT_LOCK"] else { return nil }
        if kind == "changed" { UserDefaults.standard.removeObject(forKey: key) }
        return InjectedVaultLock(kind: kind)
    }

    var biometry: VaultBiometry { kind == "none" ? .none : .faceID }

    func create(_ name: String) throws -> Data {
        let secret = VaultRandom.bytes(SignInContract.keyBytes)
        UserDefaults.standard.set([name: secret], forKey: Self.key)
        return secret
    }

    func read(_ name: String, reason: String) async throws -> Data {
        switch kind {
        case "cancelled": throw VaultLockError.cancelled
        case "password": throw VaultLockError.password
        case "none": throw VaultLockError.unavailable
        default:
            guard let secret = UserDefaults.standard.dictionary(forKey: Self.key)?[name] as? Data else { throw VaultLockError.changed }
            return secret
        }
    }

    func remove(_ name: String) { UserDefaults.standard.removeObject(forKey: Self.key) }
}
#endif
