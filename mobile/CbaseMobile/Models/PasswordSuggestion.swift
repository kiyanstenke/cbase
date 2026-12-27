import Foundation

// A new password for a website: random, to be kept in the vault and not in anybody's head. The five words of PasswordRule.swift are for the vault itself. The same rule stands in the web client
// (web/src/lib/vault/suggest.ts) and in the desktop app (client/vault/suggest.js); web/test/browser-field.test.mjs binds the three.

enum PasswordSuggestion {
    static let length = 20, least = 12, longest = 128
    /// Without l, I, O, 0 and 1: some people have to read it off.
    static let kinds = ["abcdefghijkmnopqrstuvwxyz", "ABCDEFGHJKLMNPQRSTUVWXYZ", "23456789"]

    /// How many characters a field takes.
    struct Limits: Decodable, Equatable, Sendable { let min: Int; let max: Int }

    /// Whether one can be made for it; `nil`: the field says nothing. Below `least` nothing is suggested.
    static func suggests(_ limits: Limits?) -> Bool { limits.map { $0.max >= least && $0.min <= longest && $0.min <= $0.max } ?? true }

    /// 20 characters as far as the field allows, in groups with hyphens between them: with a small letter, a capital, a digit and a hyphen in each.
    static func make(_ limits: Limits?) -> String? {
        guard suggests(limits) else { return nil }
        let length = Swift.min(limits?.max ?? .max, Swift.max(limits?.min ?? 0, length)), signs = Array(kinds.joined())
        var random = SystemRandomNumberGenerator()
        while true {
            let text = String((0..<length).map { $0 % 7 == 6 && $0 < length - 1 ? "-" : signs[Int.random(in: signs.indices, using: &random)] })
            if kinds.allSatisfy({ kind in text.contains(where: kind.contains) }) { return text }
        }
    }
}
