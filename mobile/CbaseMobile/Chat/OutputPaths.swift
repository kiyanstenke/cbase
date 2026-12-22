import Foundation

// ── Paths into the chat's output location, in the chat text ─────────────────────────────────────────────────────────────────
//
// An agent names the file it wrote by its full path on the server. Such a path is a link here: a tap opens the file in the
// artifacts sheet (Chat/ChatOutputs.swift `OutputJumpView`). Which text is such a path, and what it points at, is the web's
// calculation (web/src/lib/outputs.ts `pathContext`, `outputPathParts`, `targetOf`) — a bound twin: Foundation only, run on the
// same cases by web/test/output-paths-ios.test.mjs.

/// The output location of ONE message: its roots (absolute, from the server) and top-level folders. Relative paths count only in a
/// message that names a root — `screens/a.png` alone could be anything.
struct OutputPaths: Equatable {
    let roots: [String]
    /// Top-level folders in which files lie.
    let folders: [String]

    struct Part: Equatable {
        let text: String
        /// Relative to the root ("" = the root itself), `nil` = plain text.
        let path: String?
    }

    enum Target: Equatable {
        case file(String)
        case folder(String, pattern: String?)
    }

    init(roots: [String], files: [String]) {
        self.roots = roots.sorted { $0.count > $1.count }
        folders = Set(files.filter { $0.contains("/") }.compactMap { $0.split(separator: "/").first.map(String.init) }).sorted()
    }

    /// One string for "the same links in the same text" (key of the drawn text, `ChatHighlightableText`).
    var key: String { (roots + ["|"] + folders).joined(separator: " ") }

    /// Does this message name the output location at all? Without a root nothing in it is a link.
    func named(in message: String) -> Bool {
        roots.contains { !$0.isEmpty && message.contains($0) }
    }

    // MARK: Find

    /// What belongs to a path: everything up to whitespace, quote, bracket, backtick.
    private static let character = "[^\\s`'\"<>()\\[\\]\\{\\}]"
    /// Behind the root comes `/`, punctuation or the end: `…/outputs/<id>x` is a DIFFERENT name, not a root.
    private static let rootEnd = "(?![^\\s/`'\"<>()\\[\\]\\{\\}.,;:!?])"
    private static let punctuation = CharacterSet(charactersIn: ".,;:!?")

    /// `text` split into plain text and paths, `nil` if it holds none.
    func parts(_ text: String) -> [Part]? {
        guard named(in: text) || folders.contains(where: { text.contains($0 + "/") }) else { return nil }
        let any = { (names: [String]) in names.map(NSRegularExpression.escapedPattern(for:)).joined(separator: "|") }
        var branches = ["(\(any(roots)))\(Self.rootEnd)(?:/\(Self.character)*)?"]
        if !folders.isEmpty { branches.append("(?<![A-Za-z0-9_/.~-])(?:\(any(folders)))/\(Self.character)*") }
        guard let regex = try? NSRegularExpression(pattern: branches.joined(separator: "|")) else { return nil }
        let whole = text as NSString
        var out: [Part] = []
        var until = 0
        for m in regex.matches(in: text, range: NSRange(location: 0, length: whole.length)) {
            var raw = whole.substring(with: m.range)
            // The "." behind a path ends the sentence, not the name.
            while let last = raw.unicodeScalars.last, Self.punctuation.contains(last) { raw.unicodeScalars.removeLast() }
            let root = m.range(at: 1)
            var path = root.location == NSNotFound ? raw : String(raw.dropFirst(whole.substring(with: root).count))
            if root.location != NSNotFound, path.hasPrefix("/") { path.removeFirst() }
            if m.range.location > until {
                out.append(Part(text: whole.substring(with: NSRange(location: until, length: m.range.location - until)), path: nil))
            }
            out.append(Part(text: raw, path: path))
            until = m.range.location + (raw as NSString).length
        }
        guard !out.isEmpty else { return nil }
        if until < whole.length { out.append(Part(text: whole.substring(from: until), path: nil)) }
        return out
    }

    /// What a path points at, given the files there are: a file, a folder, or a folder with a pattern (`screens/qa31-*`).
    static func target(_ path: String, files: Set<String>) -> Target {
        let steps = path.split(separator: "/").map(String.init)
        if let glob = steps.firstIndex(where: { $0.contains("*") || $0.contains("?") }) {
            return .folder(steps[..<glob].joined(separator: "/"), pattern: steps[glob...].joined(separator: "/"))
        }
        let clean = steps.joined(separator: "/")
        if clean.isEmpty || path.hasSuffix("/") { return .folder(clean, pattern: nil) }
        if !files.contains(clean), files.contains(where: { $0.hasPrefix(clean + "/") }) { return .folder(clean, pattern: nil) }
        return .file(clean)
    }

    // MARK: Link

    private static let scheme = "cbase-output"

    static func url(_ path: String) -> URL? {
        var c = URLComponents()
        c.scheme = scheme
        c.host = "open"
        c.queryItems = [URLQueryItem(name: "path", value: path)]
        return c.url
    }

    /// The path of a link made here, `nil` for every other URL.
    static func path(of url: URL) -> String? {
        guard url.scheme == scheme else { return nil }
        return URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first { $0.name == "path" }?.value ?? ""
    }

    /// Parsed inline Markdown with its paths as links — running text and inline code alike; a written link keeps its target.
    func linked(_ source: AttributedString) -> AttributedString {
        var out = AttributedString()
        for run in source.runs {
            let piece = AttributedString(source[run.range])
            guard run.link == nil, let parts = parts(String(piece.characters)) else { out += piece; continue }
            for part in parts {
                var attributes = run.attributes
                attributes.link = part.path.flatMap(Self.url)
                out += AttributedString(part.text, attributes: attributes)
            }
        }
        return out
    }
}
