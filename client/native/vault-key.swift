// The part of the password vault that needs the Mac itself: a key in the Secure Enclave that only a finger enrolled right now can use.
// Electron has nothing that holds: `promptTouchID` is a question whose answer is an `if` in JavaScript, and `safeStorage` opens for this
// app without asking anyone. Built by client/tools/build-helper.mjs, packed as Contents/Helpers/cbase Vault, called by client/vault/helper.js.
//
//   probe                      { secureEnclave, biometry: "ready" · "none" · "unset" · "locked" }
//   create                     { blob, publicKey }         a new key; the blob opens on this Mac only, and only through `agree`
//   agree  { blob, publicKey, reason, interaction }  →  { secret }   after Touch ID; `interaction: false` never asks and therefore fails
//   copy   { text }            { change }                  to the clipboard of THIS Mac alone, marked so that clipboard managers leave it out
//   clear  { change }          { cleared }                 empties the clipboard if nothing else was copied since
//   browser-key { browser, lang, interaction }  →  { key }  what another browser locks its passwords and cookies with, for the import. It knows three
//                              browsers by name and no other entry of the keychain, and asks the person ITSELF each time, naming the browser: whoever
//                              answered the question of macOS with "Always Allow" allowed this program, which any other one can start. What goes back
//                              is the derived key, never the password in the keychain.
//
// One JSON object on stdin, one on stdout, bytes as base64url. Nothing comes as an argument: arguments are readable for every process.
// A refusal is { error } with exit code 1: "cancelled" · "locked" · "interaction" · "failed" · "gone" (the fingers were changed, or
// another Mac) · "absent" (no such entry in the keychain) · "input" · "unavailable". The system's own text is never passed on.
import AppKit
import CommonCrypto
import CryptoKit
import Foundation
import LocalAuthentication

func finish(_ answer: [String: Any], code: Int32 = 0) -> Never {
    let line = (try? JSONSerialization.data(withJSONObject: answer)) ?? Data("{\"error\":\"failed\"}".utf8)
    FileHandle.standardOutput.write(line)
    exit(code)
}
func refuse(_ error: String) -> Never { finish(["error": error], code: 1) }

func text(_ raw: Data) -> String {
    raw.base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
}
func bytes(_ value: Any?) -> Data {
    guard let text = value as? String, !text.isEmpty else { refuse("input") }
    let plain = text.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
    guard let raw = Data(base64Encoded: plain + String(repeating: "=", count: (4 - plain.count % 4) % 4)) else { refuse("input") }
    return raw
}
func input() -> [String: Any] {
    guard let object = try? JSONSerialization.jsonObject(with: FileHandle.standardInput.readDataToEndOfFile()) as? [String: Any] else { refuse("input") }
    return object
}

func biometry() -> String {
    var problem: NSError?
    if LAContext().canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: &problem) { return "ready" }
    switch problem.flatMap({ LAError.Code(rawValue: $0.code) }) {
    case .biometryLockout: return "locked"
    case .biometryNotEnrolled, .passcodeNotSet: return "unset"
    default: return "none"
    }
}

/// The finger enrolled right now, and nothing instead of it: no password of the Mac, no watch. Enrolling another finger ends the key.
func onlyThisFinger() -> SecAccessControl {
    guard let access = SecAccessControlCreateWithFlags(nil, kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly, [.privateKeyUsage, .biometryCurrentSet], nil) else { refuse("unavailable") }
    return access
}

/// The browsers logins are imported from: how the person knows them, and the one entry of the keychain that belongs to each.
let browserKeys = [
    "chrome": (name: "Chrome", service: "Chrome Safe Storage", account: "Chrome"),
    "edge": (name: "Edge", service: "Microsoft Edge Safe Storage", account: "Microsoft Edge"),
    "brave": (name: "Brave", service: "Brave Safe Storage", account: "Brave"),
]
/// A finger, or else the password of this Mac. The sentence is made here: a program that started this one cannot put other words into it.
func confirmed(_ name: String, german: Bool, interaction: Bool) {
    let context = LAContext()
    context.touchIDAuthenticationAllowableReuseDuration = 0
    context.interactionNotAllowed = !interaction
    var refusal: String? = "failed"
    let answered = DispatchSemaphore(value: 0)
    let reason = german ? "in cbase zu lesen, was \(name) auf diesem Mac gespeichert hat" : "read in cbase what \(name) has stored on this Mac"
    context.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: reason) { yes, problem in
        if yes { refusal = nil } else {
            switch (problem as? LAError)?.code {
            case .userCancel, .systemCancel, .appCancel, .userFallback: refusal = "cancelled"
            case .biometryLockout: refusal = "locked"
            case .notInteractive: refusal = "interaction"
            case .passcodeNotSet: refusal = "unavailable"
            default: refusal = "failed"
            }
        }
        answered.signal()
    }
    answered.wait()
    if let refusal { refuse(refusal) }
    if !interaction { refuse("interaction") } // nobody was there to say yes
}
/// PBKDF2-SHA1 over the password of the keychain, as Chromium does it on a Mac.
func derived(_ password: Data) -> Data {
    let salt = Array("saltysalt".utf8)
    var key = Data(count: kCCKeySizeAES128)
    let status = key.withUnsafeMutableBytes { out in
        password.withUnsafeBytes { given in
            CCKeyDerivationPBKDF(CCPBKDFAlgorithm(kCCPBKDF2), given.bindMemory(to: CChar.self).baseAddress, password.count, salt, salt.count, CCPseudoRandomAlgorithm(kCCPRFHmacAlgSHA1), 1003,
                                 out.bindMemory(to: UInt8.self).baseAddress, kCCKeySizeAES128)
        }
    }
    guard status == kCCSuccess else { refuse("failed") }
    return key
}

switch CommandLine.arguments.dropFirst().first {
case "probe":
    finish(["secureEnclave": SecureEnclave.isAvailable, "biometry": biometry()])

case "create":
    guard SecureEnclave.isAvailable, biometry() == "ready",
          let key = try? SecureEnclave.P256.KeyAgreement.PrivateKey(accessControl: onlyThisFinger()) else { refuse("unavailable") }
    finish(["blob": text(key.dataRepresentation), "publicKey": text(key.publicKey.x963Representation)])

case "agree":
    let given = input()
    let blob = bytes(given["blob"]), other = bytes(given["publicKey"])
    guard let peer = try? P256.KeyAgreement.PublicKey(x963Representation: other) else { refuse("input") }
    let context = LAContext()
    context.touchIDAuthenticationAllowableReuseDuration = 0
    context.localizedFallbackTitle = "" // there is no other way in here, so no button that promises one
    if let reason = given["reason"] as? String, !reason.isEmpty { context.localizedReason = reason }
    context.interactionNotAllowed = (given["interaction"] as? Bool) == false
    do {
        let key = try SecureEnclave.P256.KeyAgreement.PrivateKey(dataRepresentation: blob, authenticationContext: context)
        let shared = try key.sharedSecretFromKeyAgreement(with: peer)
        finish(["secret": text(shared.withUnsafeBytes { Data($0) })])
    } catch let problem as LAError {
        switch problem.code {
        case .userCancel, .systemCancel, .appCancel, .userFallback: refuse("cancelled")
        case .biometryLockout: refuse("locked")
        case .notInteractive: refuse("interaction")
        case .authenticationFailed: refuse("failed")
        default: refuse("unavailable")
        }
    } catch { refuse(biometry() == "ready" ? "gone" : "unavailable") }

case "browser-key":
    let given = input()
    guard let id = given["browser"] as? String, let browser = browserKeys[id] else { refuse("input") }
    confirmed(browser.name, german: given["lang"] as? String == "de", interaction: (given["interaction"] as? Bool) != false)
    let query: [CFString: Any] = [kSecClass: kSecClassGenericPassword, kSecAttrService: browser.service, kSecAttrAccount: browser.account, kSecReturnData: true, kSecMatchLimit: kSecMatchLimitOne]
    var found: CFTypeRef?
    switch SecItemCopyMatching(query as CFDictionary, &found) {
    case errSecSuccess:
        guard var password = found as? Data, !password.isEmpty else { refuse("absent") }
        let key = derived(password)
        password.resetBytes(in: 0 ..< password.count)
        finish(["key": text(key)])
    case errSecItemNotFound: refuse("absent")
    case errSecUserCanceled, errSecAuthFailed: refuse("cancelled")
    case errSecInteractionNotAllowed: refuse("locked")
    default: refuse("unavailable")
    }

case "copy":
    guard let value = input()["text"] as? String else { refuse("input") }
    let board = NSPasteboard.general
    board.prepareForNewContents(with: .currentHostOnly)
    board.setString(value, forType: .string)
    // What password managers mark a password with (nspasteboard.org).
    board.setString("", forType: NSPasteboard.PasteboardType("org.nspasteboard.ConcealedType"))
    finish(["change": board.changeCount])

case "clear":
    let board = NSPasteboard.general
    let mine = (input()["change"] as? Int) == board.changeCount
    if mine { board.clearContents() }
    finish(["cleared": mine])

default:
    refuse("input")
}
