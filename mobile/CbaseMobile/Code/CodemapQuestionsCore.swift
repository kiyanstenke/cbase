import Foundation

// Questions about the code map on iOS (spec "Fragen zur Codekarte", FK15: a sheet at the function page, the same threads as the web).
// The pure part, the counterpart of web/src/lib/codemap-questions.ts and the normalisers of web/src/lib/api/questions.ts:
//
//   - the context chip of a function (FK7): name, file, 1-based line, signature, callers and callees (ids, capped) — the web's
//     `functionChip`; a file's chip (`fileChip`); the identity of a chip (`chipKey`) and the functions a list touches (`chipFns`);
//   - references in an answer (FK12): `resolveRef`, `splitRefs`, `refParts` like the web, plus `linkify`, which turns them into
//     Markdown links of the scheme `cbase-codemap:` (the view opens the function's or file's page on a tap, `route(_:)`);
//   - suggestions while typing (FK5): `suggestThreads`, the web's word rule;
//   - the hand-over into the chat (FK2): `keyStatement`, `handoverDraft`, `appendDraft` (the web's `toComposer`);
//   - the thread's instance in words (FK9): `instanceName`;
//   - the normalisers of the server's answers (a thread without an id drops out, an unknown status is "failed", a chip without its
//     identity drops) and the chips as the JSON the server takes.
//
// Pure: Foundation, `JSONValue` and `Codemap` (CodemapCore.swift) only, no view, no `L(…)` — web/test/codemap-questions-ios.test.mjs
// runs this file with `xcrun swift` against the web's functions on the same fixture.
enum CodemapQuestions {
    /// How many ids a chip carries per list (the web's CHIP_LIST_CAP).
    static let chipListCap = 24
    /// How many chips one question carries (the web's CHIPS_CAP).
    static let chipsCap = 8
    /// While a turn runs, its answer is read again this often (the web's QUESTION_POLL_MS).
    static let pollSeconds = 0.8
    /// How often the list is read again while a thread other than the open one still answers (the web's QUESTION_LIST_POLL_MS).
    static let listPollSeconds = 2.5
    /// The link scheme of a reference in a rendered answer.
    static let scheme = "cbase-codemap"

    // ── Contract ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────
    enum Chip: Hashable, Sendable {
        case function(id: String, label: String, file: String, line: Int, detail: String?, callers: [String], callees: [String])
        case file(file: String, label: String, functions: [String])
        case flow(label: String, entry: String?, ids: [String])

        var label: String {
            switch self {
            case .function(_, let label, _, _, _, _, _), .file(_, let label, _), .flow(let label, _, _): return label
            }
        }
    }

    struct Thread: Identifiable, Hashable, Sendable {
        let id: String
        var title: String
        var pinned: Bool
        var archived: Bool
        var updatedAt: String
        var createdAt: String
        var provider: String
        var model: String
        var effort: String
        var instance: String?
        /// The functions the thread's answers rest on (the box mark and the filter).
        var fns: [String]
        /// A function the answers rest on changed since (FK3).
        var stale: Bool
        var running: Bool
        /// The first question, at most 160 characters.
        var preview: String
    }

    static let turnStates = ["running", "done", "failed", "stopped"]

    struct Turn: Hashable, Sendable {
        var question: String
        var context: [Chip]
        var answer: String
        var at: String
        var status: String
        /// The server's words, else "": why a failed answer failed; for a running one that waits at a limit, for what and until when.
        var note = ""
    }

    struct Prefs: Hashable, Sendable {
        var provider: String
        var model: String
        var effort: String
        /// The server's default when nothing is stored (FK8): its fast model ("" = the provider's default), low effort.
        static let standard = Prefs(provider: "claude", model: "", effort: "low")
    }

    // ── Chips (FK7) ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
    /// The identity of a chip (no two chips with the same key in one question).
    static func chipKey(_ c: Chip) -> String {
        switch c {
        case .function(let id, _, _, _, _, _, _): return "f:\(id)"
        case .file(let file, _, _): return "d:\(file)"
        case .flow(_, let entry, let ids): return "c:\(entry ?? ids.joined(separator: ">"))"
        }
    }

    /// A function as a chip: name, file, 1-based line, signature, callers and callees (calls and callbacks first, then bridges;
    /// capped) — the web's `functionChip`.
    static func functionChip(_ g: Codemap.Graph, _ id: String) -> Chip? {
        guard let f = g.function(id) else { return nil }
        var callers: [String] = [], callees: [String] = []
        for e in g.edges {
            if e.to == id, e.from != id, !callers.contains(e.from) { callers.append(e.from) }
            if e.from == id, e.to != id, !callees.contains(e.to) { callees.append(e.to) }
        }
        for b in g.bridges {
            if b.to == id, !callers.contains(b.from) { callers.append(b.from) }
            if b.from == id, !callees.contains(b.to) { callees.append(b.to) }
        }
        return .function(id: id, label: f.label, file: f.file, line: f.start.line + 1, detail: f.detail,
                         callers: Array(callers.prefix(chipListCap)), callees: Array(callees.prefix(chipListCap)))
    }

    /// A file or folder as a chip with the functions in it (capped); nil if the map knows no file under the path.
    static func fileChip(_ g: Codemap.Graph, _ path: String) -> Chip? {
        let files = g.files.filter { path == "" || $0.path == path || $0.path.hasPrefix(path + "/") }
        guard !files.isEmpty, path != "" else { return nil }
        return .file(file: path, label: Codemap.baseName(path), functions: Array(files.flatMap(\.functions).prefix(chipListCap)))
    }

    /// Add a chip to a list: no duplicate, at most `chipsCap` (the oldest added goes).
    static func addChip(_ list: [Chip], _ c: Chip) -> [Chip] {
        let k = chipKey(c)
        if list.contains(where: { chipKey($0) == k }) { return list }
        return Array((list + [c]).suffix(chipsCap))
    }

    /// Every function id a list of chips touches (the suggestions compare them with a thread's).
    static func chipFns(_ list: [Chip]) -> Set<String> {
        var s = Set<String>()
        for c in list {
            switch c {
            case .function(let id, _, _, _, _, _, _): s.insert(id)
            case .file(_, _, let fns): s.formUnion(fns)
            case .flow(_, _, let ids): s.formUnion(ids)
            }
        }
        return s
    }

    /// The muted line under a chip: the place of a function, a file's path, a chain's length.
    static func chipPlace(_ c: Chip) -> String {
        switch c {
        case .function(_, _, let file, let line, _, _, _): return "\(file):\(line)"
        case .file(let file, _, _): return file
        case .flow(_, _, let ids): return ids.joined(separator: " › ")
        }
    }

    // ── References (FK12) ────────────────────────────────────────────────────────────────────────────────────────────────────────
    /// What a reference points at; lines are 0-based.
    enum Ref: Hashable, Sendable {
        case function(id: String, file: String, line: Int)
        case file(file: String, line: Int)
    }

    /// The innermost function of `file` whose range holds the 0-based `line`.
    private static func innermost(_ g: Codemap.Graph, _ file: String, _ line: Int) -> Codemap.Function? {
        var best: Codemap.Function?
        for f in g.functions {
            if f.file != file || f.kind == "module" || line < f.start.line || line > f.end.line { continue }
            if best == nil || f.end.line - f.start.line < best!.end.line - best!.start.line { best = f }
        }
        return best
    }

    /// A path of the answer to a file of the map: the same path, else the one file that ends with it.
    private static func fileOf(_ g: Codemap.Graph, _ p: String) -> String? {
        let path = p.hasPrefix("./") ? String(p.dropFirst(2)) : p
        if g.files.contains(where: { $0.path == path }) { return path }
        let tail = g.files.filter { $0.path.hasSuffix("/\(path)") }
        return tail.count == 1 ? tail[0].path : nil
    }

    private static func groups(_ pattern: String, _ text: String) -> [String?]? {
        guard let re = try? NSRegularExpression(pattern: pattern), let m = re.firstMatch(in: text, range: NSRange(text.startIndex..., in: text))
        else { return nil }
        return (0..<m.numberOfRanges).map { i in Range(m.range(at: i), in: text).map { String(text[$0]) } }
    }

    /// One reference (an inline code's text or a `path:LINE` of the free text); nil if it names nothing on the map.
    static func resolveRef(_ g: Codemap.Graph, _ text: String) -> Ref? {
        let s = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if let at = groups(#"^(.+?):(\d+)(?::\d+)?$"#, s), let p = at[1], let n = at[2] {
            guard let file = fileOf(g, p) else { return nil }
            let line = max(0, (Int(n) ?? Int.max) - 1)
            if let f = innermost(g, file, line) { return .function(id: f.id, file: file, line: line) }
            return .file(file: file, line: line)
        }
        let name = s.replacingOccurrences(of: #"\(.*\)$"#, with: "", options: .regularExpression)
        if groups(#"^[A-Za-z_$][A-Za-z0-9_$]*(?:\.[A-Za-z_$][A-Za-z0-9_$]*)*$"#, name) == nil {
            return fileOf(g, s).map { .file(file: $0, line: 0) }
        }
        // `Class.method` first, then a bare name; among several, an exported one before the others.
        let hits = g.functions.filter { $0.kind != "module" && ($0.label == name || (!name.contains(".") && $0.name == name)) }
        guard !hits.isEmpty else { return nil }
        let f = hits.first { $0.label == name && $0.exported } ?? hits.first { $0.label == name } ?? hits.first { $0.exported } ?? hits[0]
        return .function(id: f.id, file: f.file, line: f.selection.line)
    }

    struct Part: Hashable, Sendable {
        let text: String
        let ref: Ref?
    }

    private static let placeRe = try! NSRegularExpression(
        pattern: #"(^|[\s(\[{"'])((?:\./)?[A-Za-z0-9_@.-]+(?:/[A-Za-z0-9_@.-]+)*\.[A-Za-z0-9]+:\d+(?::\d+)?)"#)

    /// Free text split around its `path:LINE` places: parts with `ref` are links.
    static func splitRefs(_ g: Codemap.Graph, _ text: String) -> [Part] {
        let ns = text as NSString
        var out: [Part] = []
        var last = 0
        for m in placeRe.matches(in: text, range: NSRange(location: 0, length: ns.length)) {
            let place = m.range(at: 2)
            let word = ns.substring(with: place)
            guard let ref = resolveRef(g, word) else { continue }
            if place.location > last { out.append(Part(text: ns.substring(with: NSRange(location: last, length: place.location - last)), ref: nil)) }
            out.append(Part(text: word, ref: ref))
            last = place.location + place.length
        }
        if last < ns.length { out.append(Part(text: ns.substring(from: last), ref: nil)) }
        return out
    }

    /// Free text or a whole inline code: a single token links as a whole when it names something, else only its places.
    static func refParts(_ g: Codemap.Graph, _ text: String) -> [Part] {
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        if t.rangeOfCharacter(from: .whitespacesAndNewlines) == nil, let ref = resolveRef(g, text) { return [Part(text: text, ref: ref)] }
        return splitRefs(g, text)
    }

    /// The link of a reference: `cbase-codemap:fn/<id>` or `cbase-codemap:file/<path>` (percent-encoded, so no Markdown character
    /// is left in the URL).
    static func url(_ ref: Ref) -> String {
        let enc: (String) -> String = { $0.addingPercentEncoding(withAllowedCharacters: .alphanumerics) ?? $0 }
        switch ref {
        case .function(let id, _, _): return "\(scheme):fn/\(enc(id))"
        case .file(let file, _): return "\(scheme):file/\(enc(file))"
        }
    }

    /// Where a tapped link goes: `(function id, nil)` or `(nil, file path)`; nil for every other link.
    static func route(_ url: URL) -> (function: String?, file: String?)? {
        let s = url.absoluteString
        guard s.hasPrefix("\(scheme):") else { return nil }
        let rest = String(s.dropFirst(scheme.count + 1))
        if rest.hasPrefix("fn/"), let id = String(rest.dropFirst(3)).removingPercentEncoding, !id.isEmpty { return (id, nil) }
        if rest.hasPrefix("file/"), let p = String(rest.dropFirst(5)).removingPercentEncoding, !p.isEmpty { return (nil, p) }
        return nil
    }

    /// An inline code span, or a Markdown link that stands already (left as it is: a place in its URL is no free text).
    private static let codeSpanRe = try! NSRegularExpression(pattern: "`([^`\\n]+)`|\\[[^\\]\\n]*\\]\\([^)\\n]*\\)")

    /// An answer's Markdown with its references as links (the web hands free text and inline code to `refParts` from its Markdown
    /// renderer; the app's renderer takes Markdown, so the links go into the source): outside fenced code blocks, an inline code
    /// that names something becomes `[`code`](cbase-codemap:…)`, a `path:LINE` of the free text `[path:LINE](cbase-codemap:…)`.
    static func linkify(_ g: Codemap.Graph, _ markdown: String) -> String {
        var fence: String?
        var out: [String] = []
        for line in markdown.components(separatedBy: "\n") {
            let head = line.trimmingCharacters(in: .whitespaces)
            if let open = fence {
                if head.hasPrefix(open) { fence = nil }
                out.append(line)
                continue
            }
            if head.hasPrefix("```") || head.hasPrefix("~~~") {
                fence = String(head.prefix(3))
                out.append(line)
                continue
            }
            out.append(linkLine(g, line))
        }
        return out.joined(separator: "\n")
    }

    private static func linkLine(_ g: Codemap.Graph, _ line: String) -> String {
        let ns = line as NSString
        var out = ""
        var last = 0
        let free: (String) -> String = { text in
            splitRefs(g, text).map { p in p.ref.map { "[\(p.text)](\(url($0)))" } ?? p.text }.joined()
        }
        for m in codeSpanRe.matches(in: line, range: NSRange(location: 0, length: ns.length)) {
            out += free(ns.substring(with: NSRange(location: last, length: m.range.location - last)))
            let code = m.range(at: 1).location == NSNotFound ? "" : ns.substring(with: m.range(at: 1))
            let parts = code.isEmpty ? [] : refParts(g, code)
            if parts.count == 1, let ref = parts[0].ref {
                out += "[`\(code)`](\(url(ref)))"
            } else {
                out += ns.substring(with: m.range)
            }
            last = m.range.location + m.range.length
        }
        out += free(ns.substring(from: last))
        return out
    }

    // ── Suggestions while typing (FK5) ───────────────────────────────────────────────────────────────────────────────────────────
    /// The words of a text (the web's `words`): lower case, split at everything that is no letter, digit or underscore, at least
    /// three UTF-16 units, each once in first-seen order.
    static func words(_ s: String) -> [String] {
        var out: [String] = []
        var cur = ""
        func flush() {
            if cur.utf16.count >= 3, !out.contains(cur) { out.append(cur) }
            cur = ""
        }
        for u in s.lowercased().unicodeScalars {
            let cat = u.properties.generalCategory
            switch cat {
            case .uppercaseLetter, .lowercaseLetter, .titlecaseLetter, .modifierLetter, .otherLetter, .decimalNumber, .letterNumber, .otherNumber:
                cur.unicodeScalars.append(u)
            default:
                if u == "_" { cur.unicodeScalars.append(u) } else { flush() }
            }
        }
        flush()
        return out
    }

    /// Old threads that match what is being typed: by the words of the question (title and first question) and the chips'
    /// functions. A thread needs at least half of the words; the functions only rank. At most `limit`, the best first.
    static func suggestThreads(_ threads: [Thread], text: String, context: [Chip], limit: Int = 3) -> [Thread] {
        let ws = words(text)
        guard !ws.isEmpty else { return [] }
        let fns = chipFns(context)
        var scored: [(t: Thread, s: Double, i: Int)] = []
        for t in threads where !t.archived {
            let hay = "\(t.title)\n\(t.preview)".lowercased()
            let hits = ws.filter { hay.contains($0) }.count
            if hits == 0 || Double(hits) / Double(ws.count) < 0.5 { continue }
            let shared = t.fns.filter { fns.contains($0) }.count
            scored.append((t, Double(hits) / Double(ws.count) + Double(shared), scored.count))
        }
        scored.sort { a, b in
            if a.s != b.s { return a.s > b.s }
            if a.t.updatedAt != b.t.updatedAt { return a.t.updatedAt > b.t.updatedAt }
            return a.i < b.i
        }
        return scored.prefix(limit).map(\.t)
    }

    // ── Hand-over into the chat (FK2) ────────────────────────────────────────────────────────────────────────────────────────────
    /// The answer's key statement: its first paragraph that is not a code block, at most 600 characters.
    static func keyStatement(_ answer: String) -> String {
        let bare = answer.replacingOccurrences(of: "```[\\s\\S]*?```", with: "", options: .regularExpression)
        let paras = bare.components(separatedBy: "\n").reduce(into: [[String]]([[]])) { acc, line in
            if line.trimmingCharacters(in: .whitespaces).isEmpty { acc.append([]) } else { acc[acc.count - 1].append(line) }
        }
        .map { $0.joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines) }
        .filter { !$0.isEmpty }
        let first = paras.first ?? ""
        let ns = first as NSString
        return ns.length > 600 ? ns.substring(to: 599) + "…" : first
    }

    /// The draft for the chat's composer: the question, the answer's key statement as a quote, the context. Labels come translated.
    static func handoverDraft(question: String, answer: String, context: [Chip], answerLabel: String, contextLabel: String) -> String {
        var parts = [question.trimmingCharacters(in: .whitespacesAndNewlines)]
        let key = keyStatement(answer)
        if !key.isEmpty {
            parts.append("\(answerLabel)\n" + key.components(separatedBy: "\n").map { "> \($0)" }.joined(separator: "\n"))
        }
        if !context.isEmpty {
            let named = context.map { c -> String in
                switch c {
                case .function(_, let label, let file, let line, _, _, _): return "`\(label)` (\(file):\(line))"
                case .file(let file, _, _): return "`\(file)`"
                case .flow(let label, _, _): return label
                }
            }
            parts.append("\(contextLabel) " + named.joined(separator: ", "))
        }
        return parts.joined(separator: "\n\n")
    }

    /// The composer after a hand-over (the web's `toComposer`): the draft alone, or behind what stands there after a blank line.
    static func appendDraft(_ current: String, _ text: String) -> String {
        current.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            ? text
            : current.replacingOccurrences(of: "\\s+$", with: "", options: .regularExpression) + "\n\n" + text
    }

    /// A thread's instance in words: the copy's name (`<p>/copy-k1` → `k1`), nil = the project's main instance.
    static func instanceName(_ instance: String?) -> String? {
        guard let instance, !instance.isEmpty else { return nil }
        if let m = groups("/copy-([^/]+)$", instance), let name = m[1] { return name }
        return instance
    }

    // ── Normalisers (the web's norm*) ────────────────────────────────────────────────────────────────────────────────────────────
    private static func str(_ v: JSONValue?) -> String {
        if case .string(let s)? = v { return s }
        return ""
    }

    private static func strs(_ v: JSONValue?) -> [String] {
        (v?.arrayValue ?? []).compactMap { x in
            if case .string(let s) = x, !s.isEmpty { return s }
            return nil
        }
    }

    static func chip(_ raw: JSONValue?) -> Chip? {
        guard let raw, raw.objectValue != nil else { return nil }
        switch str(raw["kind"]) {
        case "function":
            let id = str(raw["id"]), file = str(raw["file"])
            guard !id.isEmpty, !file.isEmpty else { return nil }
            var line = 0
            if case .number(let d)? = raw["line"], d.isFinite { line = Int(d) }
            let detail = str(raw["detail"])
            return .function(id: id, label: str(raw["label"]).isEmpty ? id : str(raw["label"]), file: file, line: line,
                             detail: detail.isEmpty ? nil : detail, callers: strs(raw["callers"]), callees: strs(raw["callees"]))
        case "file":
            let file = str(raw["file"])
            guard !file.isEmpty else { return nil }
            return .file(file: file, label: str(raw["label"]).isEmpty ? file : str(raw["label"]), functions: strs(raw["functions"]))
        case "flow":
            let ids = strs(raw["ids"])
            guard !ids.isEmpty else { return nil }
            let entry = str(raw["entry"])
            return .flow(label: str(raw["label"]).isEmpty ? ids[0] : str(raw["label"]), entry: entry.isEmpty ? nil : entry, ids: ids)
        default:
            return nil
        }
    }

    /// A chip as the server takes it (`context` of a question).
    static func json(_ c: Chip) -> JSONValue {
        let list: ([String]) -> JSONValue = { .array($0.map(JSONValue.string)) }
        switch c {
        case .function(let id, let label, let file, let line, let detail, let callers, let callees):
            var o: [String: JSONValue] = ["kind": .string("function"), "id": .string(id), "label": .string(label), "file": .string(file),
                                          "line": .number(Double(line)), "callers": list(callers), "callees": list(callees)]
            if let detail { o["detail"] = .string(detail) }
            return .object(o)
        case .file(let file, let label, let fns):
            return .object(["kind": .string("file"), "file": .string(file), "label": .string(label), "functions": list(fns)])
        case .flow(let label, let entry, let ids):
            var o: [String: JSONValue] = ["kind": .string("flow"), "label": .string(label), "ids": list(ids)]
            if let entry { o["entry"] = .string(entry) }
            return .object(o)
        }
    }

    static func thread(_ raw: JSONValue?) -> Thread? {
        guard let raw, raw.objectValue != nil else { return nil }
        let id = str(raw["id"])
        guard !id.isEmpty else { return nil }
        let instance = str(raw["instance"])
        return Thread(id: id, title: str(raw["title"]), pinned: raw["pinned"]?.boolValue == true, archived: raw["archived"]?.boolValue == true,
                      updatedAt: str(raw["updatedAt"]), createdAt: str(raw["createdAt"]),
                      provider: str(raw["provider"]), model: str(raw["model"]), effort: str(raw["effort"]),
                      instance: instance.isEmpty ? nil : instance, fns: strs(raw["fns"]), stale: raw["stale"]?.boolValue == true,
                      running: raw["running"]?.boolValue == true, preview: str(raw["preview"]))
    }

    static func threads(_ raw: JSONValue?) -> [Thread] {
        (raw?["threads"]?.arrayValue ?? []).compactMap(thread)
    }

    static func turns(_ raw: JSONValue?) -> [Turn] {
        (raw?["turns"]?.arrayValue ?? []).compactMap { x -> Turn? in
            guard x.objectValue != nil else { return nil }
            let status = str(x["status"])
            // an unknown status is no answer that is still coming: it ends the polling
            return Turn(question: str(x["question"]), context: (x["context"]?.arrayValue ?? []).compactMap(chip), answer: str(x["answer"]),
                        at: str(x["at"]), status: turnStates.contains(status) ? status : "failed",
                        note: str(x["note"]))
        }
    }

    /// The count of threads per function (FK13); a count that is no positive number drops out.
    static func marks(_ raw: JSONValue?) -> [String: Int] {
        var out: [String: Int] = [:]
        for (k, v) in raw?["counts"]?.objectValue ?? [:] {
            if !k.isEmpty, case .number(let d) = v, d.isFinite, d > 0 { out[k] = Int(d.rounded(.down)) }
        }
        return out
    }

    static func prefs(_ raw: JSONValue?) -> Prefs {
        let provider = str(raw?["provider"]), effort = str(raw?["effort"])
        return Prefs(provider: provider.isEmpty ? Prefs.standard.provider : provider, model: str(raw?["model"]),
                     effort: effort.isEmpty ? Prefs.standard.effort : effort)
    }

    /// The query of the thread list (the web's `questionsListPath`): archived 0|1, the search when not blank, the function filter.
    static func listQuery(archived: Bool, q: String, fn: String?) -> [URLQueryItem] {
        var out = [URLQueryItem(name: "archived", value: archived ? "1" : "0")]
        let t = q.trimmingCharacters(in: .whitespacesAndNewlines)
        if !t.isEmpty { out.append(URLQueryItem(name: "q", value: t)) }
        if let fn, !fn.isEmpty { out.append(URLQueryItem(name: "fn", value: fn)) }
        return out
    }
}
