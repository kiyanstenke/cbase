import Foundation

// ── Entries of the board named in a text ───────────────────────────────────────────────────────────────────────────────
//
// A report of a child chat names entries of the board as `board:b3`; the server's own sentence about what a silent child left names them
// bare ("Unfinished on the board: b3, b4."). Both are links here: they open the entry on the board of the chat the text stands in. The SAME
// rule as `entriesNamed` in web/src/lib/agents-message.ts, bound in web/test/agents-message-binding.test.mjs: Foundation only.
//
// A text ON the board names them bare, and chats as `chat:<id>`: `named(_:onBoard:)`, the rule of `namedIn` in web/src/lib/board.ts, bound in
// web/test/board-ios-around.test.mjs.

enum BoardLinks {
    struct Part: Equatable {
        let text: String
        /// `nil` = plain text.
        var entry: String? = nil
        var chat: String? = nil
    }

    // The classes of JavaScript written out: its `\w` and `\d` know ASCII only.
    private static let reference = try! NSRegularExpression(pattern: "(?<![A-Za-z0-9_:/.-])board:(b[1-9][0-9]*)(?![A-Za-z0-9_-])")
    /// The one sentence in which a bare `b3` is an entry; the server writes it in the language of its interface.
    private static let unfinished = try! NSRegularExpression(pattern: "(?:Unfinished on the board|Unfertig auf dem Board|It waits on the board for|Er wartet auf dem Board auf): (b[1-9][0-9]*(?:, b[1-9][0-9]*)*)\\.")
    private static let key = try! NSRegularExpression(pattern: "b[1-9][0-9]*")

    /// `text` in pieces, those that name an entry with its id; `nil` = it names none.
    static func named(_ text: String) -> [Part]? {
        guard text.contains("board:b") || text.contains(": b") else { return nil }
        let whole = text as NSString, all = NSRange(location: 0, length: whole.length)
        var hits = reference.matches(in: text, range: all).map { (at: $0.range, id: whole.substring(with: $0.range(at: 1))) }
        for sentence in unfinished.matches(in: text, range: all) {
            hits += key.matches(in: text, range: sentence.range(at: 1)).map { ($0.range, whole.substring(with: $0.range)) }
        }
        guard !hits.isEmpty else { return nil }
        var parts: [Part] = [], end = 0
        for hit in hits.sorted(by: { $0.at.location < $1.at.location }) {
            if hit.at.location > end { parts.append(Part(text: whole.substring(with: NSRange(location: end, length: hit.at.location - end)))) }
            parts.append(Part(text: whole.substring(with: hit.at), entry: hit.id))
            end = NSMaxRange(hit.at)
        }
        if end < whole.length { parts.append(Part(text: whole.substring(from: end))) }
        return parts
    }

    private static let onBoard = try! NSRegularExpression(pattern: "(?<![\\p{L}\\p{N}_:/.#@-])(?:b[1-9][0-9]{0,14}|chat:([A-Za-z0-9_-]+))(?![\\p{L}\\p{N}_-]|\\.[\\p{L}\\p{N}])")

    /// A text of the board in pieces: only a key in `entries`, those that stand on it, is an entry. `nil` = it names nothing.
    static func named(_ text: String, onBoard entries: Set<String>) -> [Part]? {
        let whole = text as NSString
        var parts: [Part] = [], end = 0
        for hit in onBoard.matches(in: text, range: NSRange(location: 0, length: whole.length)) {
            let said = whole.substring(with: hit.range), chat = hit.range(at: 1).location == NSNotFound ? nil : whole.substring(with: hit.range(at: 1))
            guard chat != nil || entries.contains(said) else { continue }
            if hit.range.location > end { parts.append(Part(text: whole.substring(with: NSRange(location: end, length: hit.range.location - end)))) }
            parts.append(Part(text: said, entry: chat == nil ? said : nil, chat: chat))
            end = NSMaxRange(hit.range)
        }
        guard !parts.isEmpty else { return nil }
        if end < whole.length { parts.append(Part(text: whole.substring(from: end))) }
        return parts
    }

    // MARK: Link

    private static let scheme = "cbase-board"

    static func url(_ entry: String) -> URL? { URL(string: "\(scheme)://entry/\(entry)") }

    static func url(chat id: String) -> URL? { URL(string: "\(scheme)://chat/\(id)") }

    /// The entry of a link made here, `nil` for every other URL.
    static func entry(of url: URL) -> String? { named(by: url, "entry") }
    static func chat(of url: URL) -> String? { named(by: url, "chat") }
    private static func named(by url: URL, _ kind: String) -> String? {
        guard url.scheme == scheme, url.host() == kind else { return nil }
        return url.lastPathComponent
    }

    /// Parsed inline Markdown with the entries it names as links; a written link keeps its target.
    static func linked(_ source: AttributedString) -> AttributedString { linked(source) { named($0) } }
    /// The same with what a text of the board names.
    static func linked(_ source: AttributedString, onBoard entries: Set<String>) -> AttributedString { linked(source) { named($0, onBoard: entries) } }

    private static func linked(_ source: AttributedString, _ named: (String) -> [Part]?) -> AttributedString {
        var out = AttributedString()
        for run in source.runs {
            let piece = AttributedString(source[run.range])
            guard run.link == nil, let parts = named(String(piece.characters)) else { out += piece; continue }
            for part in parts {
                var attributes = run.attributes
                attributes.link = part.entry.flatMap { url($0) } ?? part.chat.flatMap { url(chat: $0) }
                out += AttributedString(part.text, attributes: attributes)
            }
        }
        return out
    }
}
