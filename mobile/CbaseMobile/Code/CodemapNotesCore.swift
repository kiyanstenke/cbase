import Foundation

// Notes on the code map's functions on iOS (spec "Notizen an Funktionen der Codekarte", NO1/NO4), the pure part — the web's rules
// (web/src/lib/codemap-notes.ts and the normaliser of web/src/lib/api/notes.ts), run against them by
// web/test/codemap-notes-ios.test.mjs:
//
//   - a note from the server's answer (`note`), the list (`notes`): one without its id or function drops;
//   - the notes per function newest first (`byFn`), the count per function (`counts`, the grey mark in a list);
//   - the orphans (NO1): notes whose function the graph no longer has — they stay and are listed apart;
//   - the first line of a note (markdown markers off, cut), what a new note is bound to, whether a text may be saved.
enum CodemapNotes {
    /// The server's cap on a note's text (after trim) — the web's `NOTE_MAX`.
    static let max = 8000

    struct Note: Identifiable, Hashable, Sendable {
        let id: String
        let fn: String
        let file: String
        let name: String
        let text: String
        let createdAt: String
        let updatedAt: String
        /// Changed after it was written (the page says "edited").
        var edited: Bool { !updatedAt.isEmpty && updatedAt != createdAt }
    }

    /// What a new note is bound to.
    struct Target: Hashable, Sendable {
        let fn: String
        let file: String
        let name: String
    }

    // ── Normalisers (the web's normCodeNote / normCodeNotes) ─────────────────────────────────────────────────────────────────────
    private static func str(_ v: JSONValue?) -> String {
        if case .string(let s)? = v { return s }
        return ""
    }

    static func note(_ raw: JSONValue?) -> Note? {
        guard let raw, raw.objectValue != nil else { return nil }
        let id = str(raw["id"]), fn = str(raw["fn"])
        guard !id.isEmpty, !fn.isEmpty else { return nil }
        let createdAt = str(raw["createdAt"]), updatedAt = str(raw["updatedAt"]), name = str(raw["name"])
        return Note(id: id, fn: fn, file: str(raw["file"]), name: name.isEmpty ? fn : name, text: str(raw["text"]),
                    createdAt: createdAt, updatedAt: updatedAt.isEmpty ? createdAt : updatedAt)
    }

    static func notes(_ raw: JSONValue?) -> [Note] {
        (raw?["notes"]?.arrayValue ?? []).compactMap(note)
    }

    // ── Order, grouping, orphans ─────────────────────────────────────────────────────────────────────────────────────────────────
    /// Newest first: by creation (an edit does not move a note), the id breaks a tie so the order is stable.
    static func newestFirst(_ notes: [Note]) -> [Note] {
        notes.sorted { a, b in a.createdAt == b.createdAt ? a.id > b.id : a.createdAt > b.createdAt }
    }

    /// The notes per function id, each list newest first.
    static func byFn(_ notes: [Note]) -> [String: [Note]] {
        var out: [String: [Note]] = [:]
        for n in newestFirst(notes) { out[n.fn, default: []].append(n) }
        return out
    }

    /// The count per function (the grey mark on a row).
    static func counts(_ byFn: [String: [Note]]) -> [String: Int] {
        byFn.compactMapValues { $0.isEmpty ? nil : $0.count }
    }

    /// NO1: the notes whose function the graph no longer has, newest first. Without a graph there are none (unknown is not gone).
    static func orphans(_ notes: [Note], functionIds: [String]?) -> [Note] {
        guard let functionIds else { return [] }
        let ids = Set(functionIds)
        return newestFirst(notes.filter { !ids.contains($0.fn) })
    }

    // ── Text ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
    private static let markerRe = try! NSRegularExpression(pattern: "^\\s*(?:#{1,6}\\s+|>\\s*|[-*+]\\s+(?:\\[[ xX]\\]\\s+)?|\\d+[.)]\\s+)*")
    private static let emphasisRe = try! NSRegularExpression(pattern: "[*_`~]+")

    /// The first line with words of a note, without its markdown markers (heading, quote, list, emphasis, code ticks), cut at
    /// `max` (UTF-16 units, as the web counts).
    static func firstLine(_ text: String, max: Int = 100) -> String {
        for raw in text.components(separatedBy: "\n") {
            var s = raw as NSString
            s = markerRe.stringByReplacingMatches(in: s as String, range: NSRange(location: 0, length: s.length), withTemplate: "") as NSString
            s = emphasisRe.stringByReplacingMatches(in: s as String, range: NSRange(location: 0, length: s.length), withTemplate: "") as NSString
            let line = (s as String).trimmingCharacters(in: .whitespacesAndNewlines) as NSString
            guard line.length > 0 else { continue }
            if line.length <= max { return line as String }
            let cut = line.substring(to: max - 1)
            return String(cut.reversed().drop(while: { $0.isWhitespace }).reversed()) + "…"
        }
        return ""
    }

    /// What a new note is bound to: the function's id, its file and its display name (`Class.method`).
    static func target(_ f: Codemap.Function) -> Target {
        Target(fn: f.id, file: f.file, name: f.container.flatMap { $0.isEmpty ? nil : "\($0).\(f.name)" } ?? f.name)
    }

    /// A text may be saved: something after trim, at most `max` characters (UTF-16 units, as the web and the server count).
    static func textOk(_ text: String) -> Bool {
        let n = text.trimmingCharacters(in: .whitespacesAndNewlines).utf16.count
        return n > 0 && n <= max
    }
}
