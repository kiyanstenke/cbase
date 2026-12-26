import Foundation

// ── Project files named in an answer ───────────────────────────────────────────────────────────────────────────────────────
//
// `src/app.ts:42` in an answer, or a Markdown link to a file, opens the file at its line (Chat/AnswerFiles.swift) — if it is there: only
// listed files become links. Which text is such a mention, and which file of the chat's project it can be, is the web's calculation
// (`lib/answer-paths` there, `relativeToRoot` in web/src/lib/chat-tabs.ts) — a twin: Foundation only, run in
// web/test/answer-paths-ios.test.mjs.
//
// In text and inline code only `path:line` counts — a bare name is too often just a word. A link counts with and without a line, also as
// `#L42`. A relative path is meant from the project's root or from the runs' working directory (the workspace), the root first.

struct AnswerPaths: Equatable {
    struct Mention: Equatable {
        let path: String
        let row: Int?
    }

    struct Part: Equatable {
        let text: String
        /// `nil` = plain text.
        var file: Mention?
    }

    /// The project's folder on the server and the runs' working directory, both absolute.
    let root: String
    let cwd: String
    /// The files that are there, relative to the root — as far as they were asked for.
    var files: Set<String>

    /// One string for "the same links in the same text" (key of the drawn text, `ChatHighlightableText`).
    var key: String { files.sorted().joined(separator: "\n") }

    // MARK: Find

    private static let character = "[\\p{L}\\p{N}_@+~$.\\-]"
    /// A name's characters, plus a whole `[id]` or `(group)` (route folders); a bracket around the mention does not belong to it.
    private static let name = "(?:\(character)|\\[\(character)+\\]|\\(\(character)+\\))+"
    // Looked for in two steps, a run of names and then the line behind it: as one expression, a long run without a line would be read
    // again from every bracket in it.
    private static let path = regex("(?<![\\p{L}\\p{N}_@+~$./:%#?=&\\-])/?\(name)(?:/\(name))*")
    private static let line = regex(":(\\d{1,7})(?:[:\\-]\\d{1,7})?(?![\\p{L}\\p{N}_/:\\-]|\\.\\d)")
    private static let hasLine = regex(":\\d")
    private static let letter = regex("\\p{L}")
    private static let link = regex("\\]\\(([^()\\s]+)\\)")
    private static let fenced = regex("^ {0,3}(```|~~~)[\\s\\S]*?(?:^ {0,3}\\1|\\z)", [.anchorsMatchLines])
    private static let scheme = regex("^[a-z][a-z0-9+.\\-]*:", [.caseInsensitive])
    private static let target = regex("^([^#]*?)(?::(\\d{1,7})(?:[:\\-]\\d{1,7})?)?(?:#(?:L(\\d{1,7}))?.*)?$")
    /// The addresses of cbase itself: a link to one of them is one. Every other `/…` in an answer is a path on the machine.
    private static let ownAddress = regex("^/(?:$|[?#]|(?:api|gw|s|workspaces|apps|browser|skills|todos|__cbase_port)(?:[/?#]|$))")

    private static func regex(_ pattern: String, _ options: NSRegularExpression.Options = []) -> NSRegularExpression {
        try! NSRegularExpression(pattern: pattern, options: options)
    }

    private static func hits(_ regex: NSRegularExpression, _ text: String) -> Bool {
        regex.firstMatch(in: text, range: NSRange(location: 0, length: (text as NSString).length)) != nil
    }

    private static func row(_ digits: String?) -> Int? { digits.flatMap { Int($0) }.map { max(1, $0) } }

    private static func group(_ m: NSTextCheckingResult, _ i: Int, _ text: NSString) -> String? {
        m.range(at: i).location == NSNotFound ? nil : text.substring(with: m.range(at: i))
    }

    /// The `path:line` places of a text: free text in between, `nil` if there is none.
    static func mentions(_ text: String) -> [Part]? {
        guard hits(hasLine, text) else { return nil }
        let whole = text as NSString
        var parts: [Part] = []
        var until = 0
        for m in path.matches(in: text, range: NSRange(location: 0, length: whole.length)) {
            let end = NSMaxRange(m.range)
            let name = whole.substring(with: m.range)
            // `localhost:3000`, `10.0.0.1:80`, `12:30` are none.
            guard let l = line.firstMatch(in: text, options: .anchored, range: NSRange(location: end, length: whole.length - end)),
                  name.contains("/") || name.contains("."), hits(letter, name) else { continue }
            if m.range.location > until { parts.append(Part(text: whole.substring(with: NSRange(location: until, length: m.range.location - until)))) }
            until = NSMaxRange(l.range)
            parts.append(Part(text: whole.substring(with: NSRange(location: m.range.location, length: until - m.range.location)),
                              file: Mention(path: name, row: row(group(l, 1, whole)))))
        }
        guard until > 0 else { return nil }
        if until < whole.length { parts.append(Part(text: whole.substring(from: until))) }
        return parts
    }

    /// The file a link's target means; `nil` for an address (another scheme, a host, an anchor, a page of cbase).
    static func fileOfLink(_ href: String) -> Mention? {
        let whole = href as NSString
        guard let m = target.firstMatch(in: href, range: NSRange(location: 0, length: whole.length)),
              let raw = group(m, 1, whole), !raw.isEmpty, !raw.hasPrefix("//"), !hits(scheme, raw), !hits(ownAddress, raw) else { return nil }
        return Mention(path: raw.removingPercentEncoding ?? raw, row: row(group(m, 2, whole) ?? group(m, 3, whole)))
    }

    /// What the path can be, relative to the root; empty if it lies outside.
    static func candidates(_ path: String, root: String, cwd: String) -> [String] {
        var out: [String] = []
        for p in path.hasPrefix("/") ? [path] : ["\(root)/\(path)", "\(cwd)/\(path)"] {
            if let r = relative(p, to: root), !out.contains(r) { out.append(r) }
        }
        return out
    }

    private static func relative(_ path: String, to root: String) -> String? {
        guard path.hasPrefix("/"), root.hasPrefix("/"), !path.contains("\0"), !path.contains("\\") else { return nil }
        func steps(_ p: String) -> [Substring]? {
            var out: [Substring] = []
            for s in p.split(separator: "/") where s != "." {
                if s != ".." { out.append(s) } else if out.popLast() == nil { return nil }
            }
            return out
        }
        guard let a = steps(path), let w = steps(root), a.count > w.count, a.starts(with: w) else { return nil }
        return a.dropFirst(w.count).joined(separator: "/")
    }

    /// Every file a message can mean, for asking whether they exist. Code blocks do not count: their text is never a link, and a log
    /// would name hundreds. Of a message that names more than `max`, the rest stays text.
    static func filesNamed(_ message: String, root: String, cwd: String, max: Int = 200) -> [String] {
        let links = message.contains("](")
        guard links || hits(hasLine, message) else { return [] }
        let text = fenced.stringByReplacingMatches(in: message, range: NSRange(location: 0, length: (message as NSString).length), withTemplate: "\n")
        let whole = text as NSString
        var out: [String] = []
        var known: Set<String> = []
        func add(_ f: Mention?) {
            guard let f, out.count < max else { return }
            for c in candidates(f.path, root: root, cwd: cwd) where known.insert(c).inserted { out.append(c) }
        }
        if links {
            for m in link.matches(in: text, range: NSRange(location: 0, length: whole.length)) { add(group(m, 1, whole).flatMap(fileOfLink)) }
        }
        for part in mentions(text) ?? [] { add(part.file) }
        return out
    }

    private final class Names {
        let files: [String]
        init(_ files: [String]) { self.files = files }
    }
    private static let remembered: NSCache<NSString, Names> = {
        let cache = NSCache<NSString, Names>()
        cache.countLimit = 1_000
        return cache
    }()

    /// `filesNamed`, read once per message: every listing that arrives and every drawing asks again for each answer of the chat.
    static func named(in message: String, root: String, cwd: String) -> [String] {
        let key = "\(root)\n\(cwd)\n\(message)" as NSString
        if let known = remembered.object(forKey: key) { return known.files }
        let files = filesNamed(message, root: root, cwd: cwd)
        remembered.setObject(Names(files), forKey: key)
        return files
    }

    /// Only what this message can link; `nil` if it names no file. So another message's file does not draw this one again.
    func narrowed(to message: String) -> AnswerPaths? {
        let named = Self.named(in: message, root: root, cwd: cwd)
        guard !named.isEmpty || message.contains("](/") else { return nil }
        return AnswerPaths(root: root, cwd: cwd, files: files.intersection(named))
    }

    private func there(_ f: Mention) -> Mention? {
        Self.candidates(f.path, root: root, cwd: cwd).first(where: files.contains).map { Mention(path: $0, row: f.row) }
    }

    // MARK: Link

    private static let ownScheme = "cbase-file"

    static func url(_ file: Mention) -> URL? {
        var c = URLComponents()
        c.scheme = ownScheme
        c.host = "open"
        c.queryItems = [URLQueryItem(name: "path", value: file.path)] + (file.row.map { [URLQueryItem(name: "row", value: String($0))] } ?? [])
        return c.url
    }

    /// The file of a link made here (relative to the root), `nil` for every other URL.
    static func file(of url: URL) -> Mention? {
        guard url.scheme == ownScheme, let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems,
              let path = items.first(where: { $0.name == "path" })?.value else { return nil }
        return Mention(path: path, row: row(items.first { $0.name == "row" }?.value))
    }

    /// Parsed inline Markdown with its files as links — running text, inline code and written links alike. A written link to a path on
    /// the machine that is no file here loses its link, not its label: it would lead nowhere.
    func linked(_ source: AttributedString) -> AttributedString {
        var out = AttributedString()
        for run in source.runs {
            var piece = AttributedString(source[run.range])
            if let link = run.link {
                if let f = Self.fileOfLink(link.absoluteString) {
                    if let file = there(f) { piece.link = Self.url(file) } else if f.path.hasPrefix("/") { piece.link = nil }
                }
                out += piece
                continue
            }
            guard let parts = Self.mentions(String(piece.characters)) else { out += piece; continue }
            for part in parts {
                var attributes = run.attributes
                attributes.link = part.file.flatMap(there).flatMap(Self.url)
                out += AttributedString(part.text, attributes: attributes)
            }
        }
        return out
    }
}

/// Everything that turns a path of the chat text into a link: the chat's output location first, then the project's files.
struct ChatPaths: Equatable {
    var outputs: OutputPaths?
    var files: AnswerPaths?
    /// The entries of the board a report names (Chat/BoardLinks.swift).
    var entries = false
    /// For a text on the board itself: the keys of the entries that stand on it.
    var onBoard: Set<String>?

    var key: String {
        (outputs?.key ?? "") + "\n" + (files?.key ?? "") + (entries ? "\nboard" : "") + (onBoard.map { "\non " + $0.sorted().joined(separator: " ") } ?? "")
    }

    /// What of it this message can link, `nil` if nothing.
    func narrowed(to message: String) -> ChatPaths? {
        let own = ChatPaths(outputs: outputs.flatMap { $0.named(in: message) ? $0 : nil }, files: files?.narrowed(to: message))
        return own.outputs == nil && own.files == nil ? nil : own
    }

    func linked(_ source: AttributedString) -> AttributedString {
        let named = onBoard.map { BoardLinks.linked(source, onBoard: $0) } ?? (entries ? BoardLinks.linked(source) : source)
        let out = outputs?.linked(named) ?? named
        return files?.linked(out) ?? out
    }
}
