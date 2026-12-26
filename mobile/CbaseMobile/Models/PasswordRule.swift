import Foundation

// The rule for a password that opens a vault (server/gateway/README.md, "The password that opens a vault"). The server sees only a proof and
// cannot check it, so every client applies the same rule, bound by `passwordRule` of vault-vectors.json (run like SignInCrypto.swift).
// Every length counts code points: neither UTF-16 units nor what a reader takes for one letter (`count`).

enum PasswordFault: String, Sendable { case short, name, common, weak }

struct PasswordRule: Sendable {
    static let minLength = 14
    static let minCollapsed = 12
    static let nameLength = 4
    static let runLength = 3
    static let itemLength = 4
    static let itemWeight = 3
    static let suggestedWords = 5
    static let wordCount = 7_776
    /// The files beside this one, the same bytes as on the server.
    static let wordsFile = "vault-words", commonFile = "vault-common-passwords"
    /// A password without a vault: the server's PASSWORD_MIN, which it can no longer check.
    static let minWithoutVault = 8

    private typealias Text = [UInt32]
    private static let rows: [Text] = ["abcdefghijklmnopqrstuvwxyz", "01234567890", "qwertyuiop", "asdfghjkl", "zxcvbnm", "qwertzuiop", "yxcvbnm"]
        .flatMap { row -> [Text] in let r = row.unicodeScalars.map(\.value); return [r, r.reversed()] }
    /// While collapsing, each different item is one character of its own, from a plane nobody types in.
    private static let item: UInt32 = 0xF0000
    private static let hash = UInt32(UInt8(ascii: "#"))

    private let common: Set<[UInt32]>
    private let longest: Int
    private let words: [String]

    init(words: String, common: String) {
        self.words = Self.items(words)
        self.common = Set(Self.items(common).map { $0.unicodeScalars.map(\.value) })
        longest = self.common.map(\.count).max() ?? 0
    }

    /// The lists of the app. A bundle without them could neither suggest nor refuse: that is a broken build.
    static let bundled: PasswordRule = {
        func file(_ name: String) -> String {
            guard let url = Bundle.main.url(forResource: name, withExtension: "txt"), let text = try? String(contentsOf: url, encoding: .utf8) else { fatalError("\(name).txt is missing in the app") }
            return text
        }
        return PasswordRule(words: file(wordsFile), common: file(commonFile))
    }()

    private static func items(_ text: String) -> [String] { text.split(separator: "\n").map(String.init) }
    private static func plain(_ password: String) -> Text { password.precomposedStringWithCompatibilityMapping.lowercased().unicodeScalars.map(\.value) }

    private static func letterOrDigit(_ c: Unicode.Scalar) -> Bool {
        switch c.properties.generalCategory {
        case .uppercaseLetter, .lowercaseLetter, .titlecaseLetter, .modifierLetter, .otherLetter, .decimalNumber, .letterNumber, .otherNumber: return true
        default: return false
        }
    }

    /// The parts of the server's host name (without its port): everything between characters that are neither letter nor digit.
    static func hostParts(_ host: String) -> [String] {
        host.lowercased().unicodeScalars.split { !letterOrDigit($0) }.map { String(String.UnicodeScalarView($0)) }
    }

    /// `nil` = good. `names`: the user name and the parts of the server's host name.
    func fault(_ password: String, names: [String]) -> PasswordFault? {
        if password.precomposedStringWithCompatibilityMapping.unicodeScalars.count < Self.minLength { return .short }
        let plain = Self.plain(password)
        let named = names.contains { name in
            let n = name.lowercased().unicodeScalars.map(\.value)
            return name.unicodeScalars.count >= Self.nameLength && plain.count >= n.count && (0...plain.count - n.count).contains { plain[$0..<$0 + n.count].elementsEqual(n) }
        }
        if named { return .name }
        if common.contains(plain.filter { Unicode.Scalar($0).map(Self.letterOrDigit) ?? false }) { return .common }
        return collapsed(password).unicodeScalars.count < Self.minCollapsed ? .weak : nil
    }

    /// What is left of a password: repeated blocks stand once, a year or a run along the alphabet, the digits or a keyboard row is one
    /// character ("#"), an item of the common list three ("***"), and whatever repeats immediately then stands once, until nothing changes.
    func collapsed(_ password: String) -> String {
        let list = Self.withoutRepeats(Self.plain(password).map { (0xF0000...0xFFFFF).contains($0) ? Self.hash : $0 }, atLeast: Self.itemLength)
        var found: [Text] = []
        var out: Text = []
        var i = 0
        while i < list.count {
            let run = Self.run(list, i)
            var length = min(longest, list.count - i)
            while length >= Self.itemLength, !common.contains(Array(list[i..<i + length])) { length -= 1 }
            if length < Self.itemLength { length = 0 }
            if run == 0, length == 0 {
                out.append(list[i])
                i += 1
            } else if run >= length {
                out.append(Self.hash)
                i += run
            } else {
                let name = Array(list[i..<i + length])
                found.append(name)
                out.append(Self.item + UInt32(found.firstIndex(of: name)!))
                i += length
            }
        }
        var before: Text = []
        while before != out {
            before = out
            out = Self.withoutRepeats(out, atLeast: 1)
        }
        var text = String.UnicodeScalarView()
        for c in out {
            if c >= Self.item, c <= 0xFFFFF { text.append(contentsOf: String(repeating: "*", count: Self.itemWeight).unicodeScalars) } else { text.append(Unicode.Scalar(c)!) }
        }
        return String(text)
    }

    /// `(.{n,}?)\1+` ⇒ `$1` from the left: the shortest block that repeats immediately, with all its repetitions.
    private static func withoutRepeats(_ list: Text, atLeast: Int) -> Text {
        var out: Text = []
        var i = 0
        while i < list.count {
            var length = atLeast
            while i + 2 * length <= list.count, list[i..<i + length] != list[i + length..<i + 2 * length] { length += 1 }
            guard i + 2 * length <= list.count else {
                out.append(list[i])
                i += 1
                continue
            }
            let block = list[i..<i + length]
            out.append(contentsOf: block)
            i += length
            while i + length <= list.count, list[i..<i + length] == block { i += length }
        }
        return out
    }

    /// The length of the year (19xx, 20xx) or of the run along a row that begins here, 0 = none.
    private static func run(_ list: Text, _ i: Int) -> Int {
        let digits: ClosedRange<UInt32> = 0x30...0x39
        var best = 0
        if i + 4 <= list.count, [[0x31, 0x39], [0x32, 0x30]].contains([list[i], list[i + 1]]), digits.contains(list[i + 2]), digits.contains(list[i + 3]) { best = 4 }
        for row in rows {
            guard let from = row.firstIndex(of: list[i]) else { continue }
            var n = 0
            while i + n < list.count, from + n < row.count, list[i + n] == row[from + n] { n += 1 }
            if n >= runLength { best = max(best, n) }
        }
        return best
    }

    /// Five words, each drawn evenly from the whole list with the system's random generator. `nil` from a list too short to be safe.
    func suggestion(names: [String] = []) -> String? {
        guard Set(words).count >= Self.wordCount else { return nil }
        var random = SystemRandomNumberGenerator()
        while true {
            let password = (0..<Self.suggestedWords).map { _ in words[Int.random(in: 0..<words.count, using: &random)] }.joined(separator: " ")
            if fault(password, names: names) == nil { return password }
        }
    }
}
