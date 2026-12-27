import CryptoKit
import Foundation
import LocalAuthentication
import Security

// This iPhone as the one that says yes for a connected machine. Contract and forms: machine/approval.js, held byte for byte by
// machine/approval-vectors.json (web/test/ios-machine-approval.test.mjs signs here and lets the machine's own check judge).
//
//   · ONE KEY PER MACHINE, made in the Secure Enclave when its code is scanned and never leaving it. `.biometryCurrentSet`: gone as soon as a face
//     or finger is added. No device passcode in its place: one that somebody watched must not open a computer.
//   · EVERY SIGNATURE ASKS: a fresh LAContext each time, thrown away afterwards.
//   · WHAT IS SIGNED IS WHAT IS SHOWN: the sheet and `grants(…)` take the same value, and the body travels as the bytes that were signed.
//   · THE CODE GOES AROUND THE SERVER. Its secret makes the `mac` by which the machine knows that this very phone saw its screen; it is neither
//     sent nor kept.
//
// UI tests put `InjectedMachineKeys` in place of the enclave (debug builds only).

enum MachineApproval {
    // ── What is signed ─────────────────────────────────────────────────────────────────────────────────────────────────────

    struct Item: Hashable, Identifiable, Sendable {
        let grant: String
        let kind: String
        let ref: String
        let name: String
        var id: String { grant }

        init(_ g: MachineGrant) { self.init(grant: g.grant, kind: g.kind, ref: g.ref, name: g.name) }
        init(grant: String, kind: String, ref: String, name: String) { self.grant = grant; self.kind = kind; self.ref = ref; self.name = name }
    }
    static func grants(machine: String, items: [Item], at: Date) -> String {
        let list = items.map { "{\"grant\":\(quoted($0.grant)),\"kind\":\(quoted($0.kind)),\"ref\":\(quoted($0.ref)),\"name\":\(quoted($0.name))}" }
        return "{\"v\":1,\"machine\":\(quoted(machine)),\"at\":\(millis(at)),\"what\":\"grants\",\"items\":[\(list.joined(separator: ","))]}"
    }
    static func start(machine: String, stopId: String, at: Date) -> String {
        "{\"v\":1,\"machine\":\(quoted(machine)),\"at\":\(millis(at)),\"what\":\"start\",\"stopId\":\(quoted(stopId))}"
    }
    private static func millis(_ at: Date) -> Int { Int((at.timeIntervalSince1970 * 1000).rounded(.down)) }
    /// A text as `JSON.stringify` writes it. The machine compares bytes, and Apple's encoders escape the slash and sort nothing by themselves.
    static func quoted(_ text: String) -> String {
        var out = "\""
        for c in text.unicodeScalars {
            switch c {
            case "\"": out += "\\\""
            case "\\": out += "\\\\"
            case "\u{08}": out += "\\b"
            case "\u{09}": out += "\\t"
            case "\u{0A}": out += "\\n"
            case "\u{0C}": out += "\\f"
            case "\u{0D}": out += "\\r"
            case _ where c.value < 0x20: out += String(format: "\\u%04x", c.value)
            default: out.unicodeScalars.append(c)
            }
        }
        return out + "\""
    }

    /// What a waiting permission means to its person now: two projects may be called the same, one may have been renamed since, or be gone.
    struct Meant: Hashable, Sendable {
        /// The workspace of a project.
        var workspace = ""
        /// What it is called now, where that is not the name that is signed.
        var renamed = ""
        var gone = false
    }
    static func meant(_ item: Item, _ workspaces: [MachineRules.Place]) -> Meant {
        let whole = item.kind == "workspace"
        guard let home = workspaces.first(where: { w in whole ? w.id == item.ref : w.projects.contains { $0.id == item.ref } }),
              let known = whole ? home.name : home.projects.first(where: { $0.id == item.ref })?.name else { return Meant(gone: true) }
        return Meant(workspace: whole ? "" : home.name, renamed: grantName(known) == item.name ? "" : known)
    }

    // ── Adding this iPhone ─────────────────────────────────────────────────────────────────────────────────────────────────

    /// What the machine shows: `cbase-approver:1:<machine>:<secret, 32 bytes in base64url>`.
    struct Code: Hashable, Sendable {
        let machine: String
        let secret: Data
    }
    static func code(_ text: String) -> Code? {
        let parts = text.split(separator: ":", omittingEmptySubsequences: false).map(String.init)
        guard parts.count == 4, parts[0] == "cbase-approver", parts[1] == "1", !parts[2].isEmpty, parts[2].count <= 64,
              parts[2].utf8.allSatisfy(isIdByte), parts[3].utf8.allSatisfy(isIdByte),
              let secret = Data(base64Encoded: parts[3].replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/") + "="), secret.count == 32 else { return nil }
        return Code(machine: parts[2], secret: secret)
    }
    /// Of everything the camera sees at once: the code of this machine, else that of another one. nil: none of them is a code of a machine.
    static func pick(_ texts: [String], machine: String) -> String? {
        let codes = texts.filter { code($0) != nil }
        return codes.first { code($0)?.machine == machine } ?? codes.first
    }
    private static func isIdByte(_ b: UInt8) -> Bool { (48...57).contains(b) || (65...90).contains(b) || (97...122).contains(b) || b == 45 || b == 95 }
    static func mac(_ code: Code, publicKey: String, name: String) -> String {
        let text = "cbase-approver:1\n\(code.machine)\n\(publicKey)\n\(name)"
        return Data(HMAC<SHA256>.authenticationCode(for: Data(text.utf8), using: SymmetricKey(data: code.secret))).base64EncodedString()
    }
    /// A name on one line, at most 40 characters, without anything invisible: the gateway takes no other, and the `mac` is made over it.
    static func cleanName(_ text: String) -> String { oneLine(text, 40) }
    /// The name of a permission as the gateway keeps it, and so as it is signed: this is what a question has to show.
    static func grantName(_ text: String) -> String { oneLine(text, 120) }
    private static func oneLine(_ text: String, _ max: Int) -> String {
        var out: [Unicode.Scalar] = []
        for c in text.precomposedStringWithCanonicalMapping.unicodeScalars {
            let p = c.properties
            if p.isWhitespace || p.generalCategory == .control || p.generalCategory == .format {
                if let last = out.last, last != " " { out.append(" ") }
            } else { out.append(c) }
        }
        var view = String.UnicodeScalarView()
        view.append(contentsOf: out.prefix(max))
        return String(view).trimmingCharacters(in: .whitespaces)
    }
}

// ── The keys ───────────────────────────────────────────────────────────────────────────────────────────────────────────────

enum MachineKeyError: LocalizedError, Equatable {
    /// The person closed the question: nothing to say, everything stays as it was.
    case cancelled
    /// The key can no longer be used: the biometry was set up anew, or the passcode was off meanwhile.
    case changed
    /// Too many attempts. Unlocking the iPhone once lifts it.
    case locked
    /// No biometry on this device, none set up, or the app may not use it.
    case unavailable
    case failed(String)

    var errorDescription: String? {
        switch self {
        case .cancelled: nil
        case .changed: L("The key on this iPhone can no longer be used, for example because a face was added. Add this iPhone once more.")
        case .locked: L("Too many attempts. Lock this iPhone, unlock it with its code, and try again.")
        case .unavailable: L("Without Face ID or Touch ID this iPhone cannot confirm anything.")
        case .failed(let reason): reason
        }
    }
}

/// A new key: what is kept of it here, and its public part as the machine takes it (the uncompressed point).
struct NewMachineKey: Sendable {
    let handle: Data
    let publicKey: Data
}
protocol MachineKeys: Sendable {
    /// Why this iPhone could not make a key or sign now; nil: nothing stands against it.
    var hindrance: MachineKeyError? { get }
    func create() throws -> NewMachineKey
    /// Asks the person, then signs the bytes once. ECDSA with SHA-256, in DER. `reason` stands in the system's question.
    func sign(_ bytes: Data, with handle: Data, reason: String) async throws -> Data
}

struct EnclaveMachineKeys: MachineKeys {
    var hindrance: MachineKeyError? {
        guard SecureEnclave.isAvailable else { return .unavailable }
        var error: NSError?
        // It also says no to a face that was not recognised too often, and that is no missing face.
        if LAContext().canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: &error) { return nil }
        return error.map(Self.reading) ?? .unavailable
    }

    private static func access() throws -> SecAccessControl {
        guard let access = SecAccessControlCreateWithFlags(nil, kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly, [.privateKeyUsage, .biometryCurrentSet], nil) else { throw MachineKeyError.unavailable }
        return access
    }

    func create() throws -> NewMachineKey {
        if let hindrance { throw hindrance }
        do {
            let key = try SecureEnclave.P256.Signing.PrivateKey(accessControl: Self.access())
            return NewMachineKey(handle: key.dataRepresentation, publicKey: key.publicKey.x963Representation)
        } catch let error as MachineKeyError { throw error } catch { throw MachineKeyError.failed(error.localizedDescription) }
    }

    func sign(_ bytes: Data, with handle: Data, reason: String) async throws -> Data {
        let context = LAContext()
        context.touchIDAuthenticationAllowableReuseDuration = 0
        // No other way in than the biometry: the button for one is not shown.
        context.localizedFallbackTitle = ""
        // Whatever comes: this answer signs nothing a second time.
        defer { context.invalidate() }
        do { try await context.evaluateAccessControl(Self.access(), operation: .useKeySign, localizedReason: reason) } catch { throw Self.reading(error) }
        // The enclave takes a moment, so never on the main actor.
        return try await Task.detached {
            do { return try SecureEnclave.P256.Signing.PrivateKey(dataRepresentation: handle, authenticationContext: context).signature(for: bytes).derRepresentation } catch {
                if (error as? LAError)?.code == .userCancel { throw MachineKeyError.cancelled }
                // The person was recognised, and still this key does not sign: it belongs to the faces from before.
                throw MachineKeyError.changed
            }
        }.value
    }

    static func reading(_ error: Error) -> MachineKeyError {
        switch (error as? LAError)?.code {
        case .userCancel, .systemCancel, .appCancel, .userFallback, .authenticationFailed: .cancelled
        case .biometryLockout: .locked
        case .biometryNotAvailable, .biometryNotEnrolled, .passcodeNotSet: .unavailable
        default: .failed(error.localizedDescription)
        }
    }
}

// ── What this iPhone keeps ─────────────────────────────────────────────────────────────────────────────────────────────────

/// Which machine this iPhone may confirm for, per server and account: beside the app's other files, in no backup. Useless without this iPhone's
/// enclave and its owner's face.
struct MachineKeyShelf: Sendable {
    struct Entry: Codable, Hashable, Sendable {
        let account: String
        let machine: String
        /// The id the gateway gave this phone.
        let approver: String
        let handle: Data
    }
    var file = URL.applicationSupportDirectory.appending(path: "machine-keys.json", directoryHint: .notDirectory)

    func entries() throws -> [Entry] {
        // A file that is there and cannot be read right now (a locked device) is an error, not an empty shelf that is written over.
        guard FileManager.default.fileExists(atPath: file.path) else { return [] }
        return try JSONDecoder().decode([Entry].self, from: Data(contentsOf: file))
    }
    func entry(account: String, machine: String) -> Entry? { try? entries().last { $0.account == account && $0.machine == machine } }
    /// In place of the one from before.
    func keep(_ entry: Entry) throws { try write(others(entry.account, entry.machine) + [entry]) }
    func drop(account: String, machine: String) throws { try write(others(account, machine)) }

    private func others(_ account: String, _ machine: String) throws -> [Entry] { try entries().filter { $0.account != account || $0.machine != machine } }
    private func write(_ entries: [Entry]) throws {
        try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        #if os(iOS)
        try JSONEncoder().encode(entries).write(to: file, options: [.atomic, .completeFileProtection])
        #else
        try JSONEncoder().encode(entries).write(to: file, options: .atomic)
        #endif
        var target = file, values = URLResourceValues()
        values.isExcludedFromBackup = true
        try target.setResourceValues(values)
    }
}

/// This iPhone at one machine.
enum MachinePhone: Equatable, Sendable {
    /// It is none of its phones, or was taken off: its key signs nothing any more.
    case none
    /// Added, and the machine has not taken it up yet.
    case waiting
    case ready(approver: String, handle: Data)

    init(_ machine: OwnMachine, _ entry: MachineKeyShelf.Entry?) {
        guard let entry, let mine = machine.approvers.first(where: { $0.id == entry.approver }) else { self = .none; return }
        self = mine.known ? .ready(approver: mine.id, handle: entry.handle) : .waiting
    }
    var isReady: Bool { if case .ready = self { true } else { false } }
}

#if DEBUG
/// The keys of a UI test (`CBASE_MACHINE_KEYS`): `success`, `cancelled` (the first question is closed, the next one answered), `changed` (the
/// first key no longer signs, one made after it does), `none` (no biometry), `locked` (too many attempts). An ordinary key in the memory of the app: nothing is created in the enclave or the keychain. Not in a release build.
final class InjectedMachineKeys: MachineKeys, @unchecked Sendable {
    let kind: String
    private var closed = false
    private var first: Data?
    init(kind: String) { self.kind = kind }

    static let chosen: InjectedMachineKeys? = ProcessInfo.processInfo.environment["CBASE_MACHINE_KEYS"].map(InjectedMachineKeys.init(kind:))

    var hindrance: MachineKeyError? { kind == "none" ? .unavailable : kind == "locked" ? .locked : nil }
    func create() throws -> NewMachineKey {
        if let hindrance { throw hindrance }
        let key = P256.Signing.PrivateKey()
        first = first ?? key.rawRepresentation
        return NewMachineKey(handle: key.rawRepresentation, publicKey: key.publicKey.x963Representation)
    }
    func sign(_ bytes: Data, with handle: Data, reason: String) async throws -> Data {
        if kind == "changed", first == nil || first == handle { throw MachineKeyError.changed }
        if kind == "cancelled", !closed { closed = true; throw MachineKeyError.cancelled }
        return try P256.Signing.PrivateKey(rawRepresentation: handle).signature(for: bytes).derRepresentation
    }
}
#endif

/// The keys this app signs with.
func chosenMachineKeys() -> MachineKeys {
    #if DEBUG
    if let injected = InjectedMachineKeys.chosen { return injected }
    #endif
    return EnclaveMachineKeys()
}
