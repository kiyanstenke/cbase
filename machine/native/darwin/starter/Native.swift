// What Node cannot ask macOS itself: `cbase-machine native <verb> [arguments]`, text or bytes on stdin, one line of JSON on stdout, an
// error as text on stderr with exit code 1. The other side is machine/platform/darwin/starter.js, the dummy for tests
// machine/test/fake-starter.mjs.
//
// THE KEY is made inside the Secure Enclave and never leaves it. What lies in the file is a handle only this very chip can use, so a copy
// of the folder on another computer signs nothing. It needs no keychain entry and asks nobody: it stands for the machine, not for a person.
import CryptoKit
import Foundation
import LocalAuthentication
import Security
import UserNotifications

struct Failure: Error { let text: String; init(_ text: String) { self.text = text } }

let bundleId = "dev.cbase.machine"
let takeBack = "take-back"

enum Native {
    static func answer(_ verb: String, _ arguments: [String], _ input: Data) throws -> [String: Any] {
        func argument(_ i: Int) throws -> String { guard arguments.count > i else { throw Failure("\(verb) needs more arguments") }; return arguments[i] }
        switch verb {
        case "can": return ["confirm": canConfirm(), "notify": canNotify(), "hardwareKey": SecureEnclave.isAvailable]
        case "key-create": return ["publicKey": try createKey(URL(fileURLWithPath: argument(0)))]
        case "key-sign": return ["signature": try sign(input, with: URL(fileURLWithPath: argument(0)))]
        case "confirm": return ["answer": confirm(String(decoding: input, as: UTF8.self))]
        case "notify": return ["shown": try notify(input)]
        case "trash": try FileManager.default.trashItem(at: URL(fileURLWithPath: argument(0)), resultingItemURL: nil); return ["moved": true]
        case "no-backup": return ["done": try leaveOutOfBackups(URL(fileURLWithPath: argument(0)))]
        case "verify": return ["same": try signedByUs(URL(fileURLWithPath: argument(0)))]
        case "autostart": return ["done": try autostart(argument(0) == "on", label: argument(1), file: argument(2))]
        default: throw Failure("unknown: \(verb)")
        }
    }

    // MARK: The key

    static func createKey(_ file: URL) throws -> String {
        if let blob = try? Data(contentsOf: file) { return try key(blob).publicKey.x963Representation.base64EncodedString() }
        guard SecureEnclave.isAvailable else { throw Failure("this Mac has no Secure Enclave, and no other place for the key is built yet") }
        var error: Unmanaged<CFError>?
        guard let access = SecAccessControlCreateWithFlags(nil, kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly, .privateKeyUsage, &error) else {
            throw Failure("no key: \(error!.takeRetainedValue())")
        }
        let made = try SecureEnclave.P256.Signing.PrivateKey(accessControl: access)
        guard FileManager.default.createFile(atPath: file.path, contents: made.dataRepresentation, attributes: [.posixPermissions: 0o600]) else { throw Failure("cannot be written: \(file.path)") }
        return made.publicKey.x963Representation.base64EncodedString()
    }
    static func key(_ blob: Data) throws -> SecureEnclave.P256.Signing.PrivateKey {
        do { return try SecureEnclave.P256.Signing.PrivateKey(dataRepresentation: blob) } catch { throw Failure("the key of this machine does not belong to this Mac: \(error.localizedDescription)") }
    }
    static func sign(_ bytes: Data, with file: URL) throws -> String {
        guard let blob = try? Data(contentsOf: file) else { throw Failure("this machine has no key") }
        return try key(blob).signature(for: bytes).derRepresentation.base64EncodedString()
    }

    // MARK: The person

    static func canConfirm() -> Bool { LAContext().canEvaluatePolicy(.deviceOwnerAuthentication, error: nil) }
    /// Touch ID, the Apple Watch or the password of the Mac. "none": there is nobody this Mac could ask.
    static func confirm(_ text: String) -> String {
        guard canConfirm() else { return "none" }
        let done = DispatchSemaphore(value: 0)
        var yes = false
        LAContext().evaluatePolicy(.deviceOwnerAuthentication, localizedReason: text) { ok, _ in yes = ok; done.signal() }
        done.wait()
        return yes ? "yes" : "no"
    }

    static func canNotify() -> Bool {
        let done = DispatchSemaphore(value: 0)
        var can = false
        UNUserNotificationCenter.current().getNotificationSettings { can = $0.authorizationStatus != .denied; done.signal() }
        done.wait()
        return can
    }
    /// `{ title, text, grant? }`; with a grant the notice has a button that takes it back (`Answers` below).
    static func notify(_ input: Data) throws -> Bool {
        guard let o = try JSONSerialization.jsonObject(with: input) as? [String: Any], let title = o["title"] as? String, let text = o["text"] as? String else { throw Failure("no notice") }
        let center = UNUserNotificationCenter.current()
        let content = UNMutableNotificationContent()
        content.title = title
        content.body = text
        if let grant = o["grant"] as? String { content.categoryIdentifier = takeBack; content.userInfo = ["grant": grant] }
        let done = DispatchSemaphore(value: 0)
        var shown = false
        center.requestAuthorization(options: [.alert, .sound]) { ok, _ in
            guard ok else { done.signal(); return }
            center.add(UNNotificationRequest(identifier: UUID().uuidString, content: content, trigger: nil)) { shown = $0 == nil; done.signal() }
        }
        done.wait()
        return shown
    }

    /// The folder of the service holds the sign-ins of the CLIs: they stay on this Mac. The mark lies on the folder itself, no setting changes.
    static func leaveOutOfBackups(_ folder: URL) throws -> Bool {
        var folder = folder
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try folder.setResourceValues(values)
        return true
    }

    // MARK: The package

    /// Signed by the team that signed this very program, with the same name, whole down to the last nested part, and checked by Apple; its ticket is
    /// stapled to it, so nobody has to be reached (platform/darwin/signature.js has the same rule). Without a team of its own — built by hand, not
    /// signed — nothing counts as the same.
    static func signedByUs(_ app: URL) throws -> Bool {
        guard let team = ownTeam(), team.range(of: "^[A-Z0-9]{10}$", options: .regularExpression) != nil else { return false }
        var requirement: SecRequirement?
        let text = "identifier \"\(bundleId)\" and anchor apple generic and certificate leaf[subject.OU] = \"\(team)\" and notarized"
        guard SecRequirementCreateWithString(text as CFString, [], &requirement) == errSecSuccess else { return false }
        var code: SecStaticCode?
        guard SecStaticCodeCreateWithPath(app as CFURL, [], &code) == errSecSuccess, let code else { return false }
        let flags = SecCSFlags(rawValue: kSecCSCheckAllArchitectures | kSecCSCheckNestedCode | kSecCSStrictValidate | kSecCSRestrictSymlinks)
        return SecStaticCodeCheckValidity(code, flags, requirement) == errSecSuccess
    }
    static func ownTeam() -> String? {
        var me: SecCode?
        var onDisk: SecStaticCode?
        var info: CFDictionary?
        guard SecCodeCopySelf([], &me) == errSecSuccess, let me, SecCodeCopyStaticCode(me, [], &onDisk) == errSecSuccess, let onDisk,
              SecCodeCopySigningInformation(onDisk, SecCSFlags(rawValue: kSecCSSigningInformation), &info) == errSecSuccess else { return nil }
        return (info as? [String: Any])?[kSecCodeInfoTeamIdentifier as String] as? String
    }

    // MARK: The autostart

    static func autostart(_ on: Bool, label: String, file: String) throws -> Bool {
        func launchctl(_ arguments: [String]) throws -> Bool {
            let p = Process()
            p.executableURL = URL(fileURLWithPath: "/bin/launchctl")
            p.arguments = arguments
            try p.run()
            p.waitUntilExit()
            return p.terminationStatus == 0
        }
        let domain = "gui/\(getuid())"
        let wasThere = try launchctl(["bootout", "\(domain)/\(label)"])
        return on ? try launchctl(["bootstrap", domain, file]) : wasThere
    }
}

/// The button on a notice comes back to the program that runs all the time, the starter above the service.
final class Answers: NSObject, UNUserNotificationCenterDelegate {
    let takenBack: (String) -> Void
    init(takenBack: @escaping (String) -> Void) {
        self.takenBack = takenBack
        super.init()
        let button = UNNotificationAction(identifier: takeBack, title: "Take back", options: [.destructive])
        let center = UNUserNotificationCenter.current()
        center.setNotificationCategories([UNNotificationCategory(identifier: takeBack, actions: [button], intentIdentifiers: [])])
        center.delegate = self
    }
    func userNotificationCenter(_: UNUserNotificationCenter, didReceive response: UNNotificationResponse, withCompletionHandler done: @escaping () -> Void) {
        if response.actionIdentifier == takeBack, let grant = response.notification.request.content.userInfo["grant"] as? String { takenBack(grant) }
        done()
    }
}
