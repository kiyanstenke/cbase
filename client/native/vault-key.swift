// The part of the password vault that needs the Mac itself: a key in the Secure Enclave that only a finger enrolled right now can use.
// Electron has nothing that holds: `promptTouchID` is a question whose answer is an `if` in JavaScript, and `safeStorage` opens for this
// app without asking anyone. Built by client/tools/build-helper.mjs, packed as Contents/Helpers/cbase Vault, called by client/vault/helper.js.
//
//   probe                      { secureEnclave, biometry: "ready" · "none" · "unset" · "locked" }
//   create                     { blob, publicKey }         a new key; the blob opens on this Mac only, and only through `agree`
//   agree  { blob, publicKey, reason, interaction }  →  { secret }   after Touch ID; `interaction: false` never asks and therefore fails
//   copy   { text }            { change }                  to the clipboard of THIS Mac alone, marked so that clipboard managers leave it out
//   clear  { change }          { cleared }                 empties the clipboard if nothing else was copied since
//
// One JSON object on stdin, one on stdout, bytes as base64url. Nothing comes as an argument: arguments are readable for every process.
// A refusal is { error } with exit code 1: "cancelled" · "locked" · "interaction" · "failed" · "gone" (the fingers were changed, or
// another Mac) · "input" · "unavailable". The system's own text is never passed on.
import AppKit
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
