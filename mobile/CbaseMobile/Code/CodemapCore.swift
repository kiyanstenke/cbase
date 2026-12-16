import Foundation

// The code map's data on iOS — the lean read version of the web's code map (web/src/lib/api/codemap.ts, web/src/lib/codemap.ts,
// web/src/lib/codemap-sync.ts). Pure: Foundation and `JSONValue` only, no view, no `L(…)` (web/test/codemap-ios-binding.test.mjs
// runs this file with `xcrun swift` against the web's functions on the same fixture).
//
//   - `status(_:)` / `graph(_:)`: the normalisers of the web, field by field — a missing number is nil (never 0), an entry without its
//     identity drops out, an edge to an unknown function drops out, an unknown state is "unavailable" with the server's word as reason.
//   - `search(_:query:limit:)`: the ranking of the web's `searchMap` (exact name 0, prefix 1, contains 2, path 3; files half a step
//     behind; ties by label length, then label).
//   - `neighbours(_:of:)`: callers and callees like the web's flow panel (calls, callbacks, bridges).
//   - implicit calls (spec 2026-12-16): a generated constructor (`synthetic`, `via`, its fields in `detail`) and the reason of an
//     edge (`via`); `reasons(_:of:)`, `fieldCount` and `generatedCalls(_:_:)` like the web's lib/codemap.ts. The
//     server's older `classes`/`constructs` are not read: the generated constructor is reached by an ordinary edge.
//   - `entriesReaching(_:_:)`: the entry points whose chain reaches a function — the backward half of the web's `chain(key)`.
//   - `endpoints(_:of:)`: the endpoints a function serves, the web's `endpointsOf`.
//   - `statusLines(_:error:)`: the status line's sentences as cases (the view words them with `L`).
enum Codemap {
    struct Pos: Hashable, Sendable {
        var line: Int
        var character: Int
    }

    struct Function: Identifiable, Hashable, Sendable {
        let id: String
        let file: String
        let name: String
        let container: String?
        let kind: String
        let exported: Bool
        let start: Pos
        let end: Pos
        /// Where the name stands (the web's `selection`; the start when the server names none) — a backticked name in an answer
        /// points here (Code/CodemapQuestionsCore.swift `resolveRef`).
        let selection: Pos
        let lines: Int
        let detail: String?
        let change: String?
        /// A constructor the index generated for a class without one (its range is the class, `detail` its fields).
        var synthetic: Bool = false
        /// For a generated constructor: what writes it ("dataclass", "pydantic", a library base's name …).
        var via: String? = nil
        /// `container.name` or the name (the web's `fnLabel`).
        var label: String { container.map { "\($0).\(name)" } ?? name }
        /// The number of fields a generated constructor takes, from `detail` "(a, b, c)" (the web's `fieldCount`); nil otherwise.
        var fieldCount: Int? {
            guard synthetic, let detail else { return nil }
            var inner = Substring(detail.trimmingCharacters(in: .whitespaces))
            if inner.hasPrefix("(") { inner = inner.dropFirst() }
            if inner.hasSuffix(")") { inner = inner.dropLast() }
            return inner.split(separator: ",", omittingEmptySubsequences: false).filter { !$0.trimmingCharacters(in: .whitespaces).isEmpty }.count
        }
    }

    struct File: Hashable, Sendable {
        let path: String
        let language: String?
        let test: Bool
        var functions: [String]
    }

    struct Edge: Hashable, Sendable {
        let from: String
        let to: String
        let kind: String
        /// Why the runtime makes this call (one of `vias`), nil for a call written in the code.
        var via: String? = nil
    }

    struct Entry: Hashable, Sendable {
        let key: String
        let kind: String
        let label: String
        let file: String
        let line: Int
        let targets: [String]
    }

    struct Graph: Sendable {
        var version: Int?
        var root: String
        var files: [File]
        var functions: [Function]
        var edges: [Edge]
        /// Bridges (an HTTP call reaching its route), as edges of kind "bridge".
        var bridges: [Edge]
        var entries: [Entry]
        var clipped: Bool

        static let empty = Graph(version: nil, root: "", files: [], functions: [], edges: [], bridges: [], entries: [], clipped: false)

        func function(_ id: String) -> Function? { functions.first { $0.id == id } }
    }

    struct LanguageStatus: Hashable, Sendable {
        let ok: Bool
        let reason: String?
    }

    struct Status: Hashable, Sendable {
        var state: String
        var done: Int?
        var total: Int?
        var version: Int?
        var reason: String?
        var languages: [String: LanguageStatus]
        var clipped: Bool
    }

    static let states = ["idle", "indexing", "paused", "ready", "unavailable"]
    static let languages = ["typescript", "javascript", "python"]
    static let kinds = ["function", "method", "route", "module"]
    static let entryKinds = ["http", "page", "main", "hook", "tool", "scheduled"]
    /// The reasons of implicit calls (the web's CODEMAP_VIAS).
    static let vias = ["post_init", "validator", "default_factory", "property", "setter"]

    /// The `instance` parameter of a chat's target (the web's `chatTarget`): `<project>/<chat.instance>`, nil for the main
    /// (`chat.instance` nil, empty or "main").
    static func instanceParam(projectId: String, chatInstance: String?) -> String? {
        let name = (chatInstance ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        return name.isEmpty || name == "main" ? nil : "\(projectId)/\(name)"
    }

    // ── Normalisers ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
    private static func num(_ x: JSONValue?) -> Int? {
        guard let d = x?.doubleValue, d.isFinite else { return nil }
        return Int(d)
    }

    private static func str(_ x: JSONValue?) -> String? {
        guard case .string(let s)? = x, !s.isEmpty else { return nil }
        return s
    }

    private static func oneOf(_ list: [String], _ x: JSONValue?) -> String? {
        guard case .string(let s)? = x, list.contains(s) else { return nil }
        return s
    }

    private static func arr(_ x: JSONValue?) -> [JSONValue] { x?.arrayValue ?? [] }

    private static func clippedOf(_ x: JSONValue?) -> Bool {
        if x?.boolValue == true { return true }
        guard let o = x?.objectValue else { return false }
        return o.values.contains { $0.boolValue == true || ($0.doubleValue ?? 0) > 0 }
    }

    private static func pos(_ x: JSONValue?) -> Pos? {
        guard let o = x, o.objectValue != nil, let line = num(o["line"]), line >= 0 else { return nil }
        let c = num(o["character"]) ?? 0
        return Pos(line: line, character: c >= 0 ? c : 0)
    }

    static func status(_ raw: JSONValue?) -> Status {
        let o = raw?.objectValue != nil ? raw! : .object([:])
        let state = oneOf(states, o["state"])
        var langs: [String: LanguageStatus] = [:]
        for (k, v) in o["languages"]?.objectValue ?? [:] {
            guard v.objectValue != nil else { continue }
            var ok = false
            if case .string("ok")? = v["state"] { ok = true }
            var reason = str(v["reason"])
            if reason == nil, !ok, case .string(let s)? = v["state"] { reason = s }
            langs[k] = LanguageStatus(ok: ok, reason: reason)
        }
        var reason = str(o["reason"])
        if reason == nil, state == nil, case .string(let s)? = o["state"] { reason = s }
        return Status(state: state ?? "unavailable", done: num(o["done"]), total: num(o["total"]), version: num(o["version"]), reason: reason,
                      languages: langs, clipped: clippedOf(o["clipped"]))
    }

    private static func function(_ x: JSONValue) -> Function? {
        guard x.objectValue != nil, let id = str(x["id"]), let file = str(x["file"]), let name = str(x["name"]), let start = pos(x["start"])
        else { return nil }
        let end = pos(x["end"]) ?? start
        return Function(id: id, file: file, name: name, container: str(x["container"]), kind: oneOf(kinds, x["kind"]) ?? "function",
                        exported: x["exported"]?.boolValue == true, start: start, end: end, selection: pos(x["selection"]) ?? start,
                        lines: num(x["lines"]) ?? end.line - start.line + 1, detail: str(x["detail"]), change: oneOf(["new", "changed"], x["change"]),
                        synthetic: x["synthetic"]?.boolValue == true, via: str(x["via"]))
    }

    static func graph(_ raw: JSONValue?) -> Graph {
        let o = raw?.objectValue != nil ? raw! : .object([:])
        var functions: [Function] = []
        var ids = Set<String>()
        for f in arr(o["functions"]).compactMap(function) where !ids.contains(f.id) {
            ids.insert(f.id)
            functions.append(f)
        }
        var files: [File] = []
        var seen = Set<String>()
        for x in arr(o["files"]) {
            guard x.objectValue != nil, let path = str(x["path"]), !seen.contains(path) else { continue }
            seen.insert(path)
            let fns = arr(x["functions"]).compactMap { v -> String? in
                guard case .string(let s) = v, ids.contains(s) else { return nil }
                return s
            }
            files.append(File(path: path, language: oneOf(languages, x["language"]), test: x["test"]?.boolValue == true, functions: fns))
        }
        // A function whose file is missing from `files` still belongs to a file (derived, not dropped).
        for f in functions where !seen.contains(f.file) {
            seen.insert(f.file)
            files.append(File(path: f.file, language: nil, test: false, functions: []))
        }
        var index: [String: Int] = [:]
        for (i, d) in files.enumerated() { index[d.path] = i }
        for f in functions {
            let i = index[f.file]!
            if !files[i].functions.contains(f.id) { files[i].functions.append(f.id) }
        }
        func pairs(_ list: JSONValue?, kind: (JSONValue) -> String) -> [Edge] {
            arr(list).compactMap { x in
                guard x.objectValue != nil, let from = str(x["from"]), let to = str(x["to"]), ids.contains(from), ids.contains(to) else { return nil }
                return Edge(from: from, to: to, kind: kind(x), via: oneOf(vias, x["via"]))
            }
        }
        let edges = pairs(o["edges"]) { oneOf(["call", "callback"], $0["kind"]) ?? "call" }
        let bridges = pairs(o["bridges"]) { _ in "bridge" }
        var entries: [Entry] = []
        var keys = Set<String>()
        for x in arr(o["entries"]) {
            guard x.objectValue != nil, let key = str(x["key"]), let kind = oneOf(entryKinds, x["kind"]), let label = str(x["label"]),
                  let file = str(x["file"]), !keys.contains(key) else { continue }
            keys.insert(key)
            let targets = arr(x["targets"]).compactMap { v -> String? in
                guard case .string(let s) = v, ids.contains(s) else { return nil }
                return s
            }
            entries.append(Entry(key: key, kind: kind, label: label, file: file, line: max(0, num(x["line"]) ?? 0), targets: targets))
        }
        var root = ""
        if case .string(let r)? = o["root"] { root = r }
        return Graph(version: num(o["version"]), root: root,
                     files: files, functions: functions, edges: edges, bridges: bridges, entries: entries, clipped: clippedOf(o["clipped"]))
    }

    // ── Search (the web's `searchMap`) ──────────────────────────────────────────────────────────────────────────────────────────
    struct Hit: Hashable, Sendable {
        /// "function" or "file".
        let kind: String
        /// The function id or the file path.
        let key: String
        let label: String
        let detail: String
    }

    /// The last part of a path (the web's `baseOf`).
    static func baseName(_ p: String) -> String {
        guard let slash = p.lastIndex(of: "/") else { return p }
        let tail = String(p[p.index(after: slash)...])
        return tail.isEmpty ? p : tail
    }

    /// Without test files — the web's default filter (`DEFAULT_FILTERS.tests == false`) the map searches in.
    static func withoutTests(_ g: Graph) -> Graph {
        let files = g.files.filter { !$0.test }
        let paths = Set(files.map(\.path))
        let keep = Set(g.functions.filter { paths.contains($0.file) }.map(\.id))
        var out = g
        out.files = files
        out.functions = g.functions.filter { keep.contains($0.id) }
        out.edges = g.edges.filter { keep.contains($0.from) && keep.contains($0.to) }
        out.bridges = g.bridges.filter { keep.contains($0.from) && keep.contains($0.to) }
        return out
    }

    static func search(_ g: Graph, query: String, limit: Int = 20) -> [Hit] {
        let q = query.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !q.isEmpty else { return [] }
        func score(_ name: String, _ path: String) -> Double {
            let n = name.lowercased()
            if n == q { return 0 }
            if n.hasPrefix(q) { return 1 }
            if n.contains(q) { return 2 }
            return path.lowercased().contains(q) ? 3 : -1
        }
        var hits: [(hit: Hit, s: Double, i: Int)] = []
        for f in g.functions {
            let s = ([score(f.name, ""), score(f.label, f.file)].filter { $0 >= 0 } + [9]).min()!
            if s == 9 { continue }
            hits.append((Hit(kind: "function", key: f.id, label: f.label, detail: "\(f.file):\(f.start.line + 1)"), s, hits.count))
        }
        for d in g.files {
            let s = score(baseName(d.path), d.path)
            if s < 0 { continue }
            hits.append((Hit(kind: "file", key: d.path, label: baseName(d.path), detail: d.path), s + 0.5, hits.count))
        }
        hits.sort { a, b in
            if a.s != b.s { return a.s < b.s }
            let la = a.hit.label.utf16.count, lb = b.hit.label.utf16.count
            if la != lb { return la < lb }
            let c = a.hit.label.localizedCompare(b.hit.label)
            if c != .orderedSame { return c == .orderedAscending }
            return a.i < b.i // stable like the web's sort
        }
        return hits.prefix(limit).map(\.hit)
    }

    // ── A function's neighbourhood ──────────────────────────────────────────────────────────────────────────────────────────────
    /// Callers and callees in first-seen order (the web's flow panel: calls, callbacks and bridges; a constructed class is a callee
    /// through its generated constructor).
    static func neighbours(_ g: Graph, of id: String) -> (callers: [String], callees: [String]) {
        var callers: [String] = [], callees: [String] = []
        for e in g.edges + g.bridges where e.from != e.to {
            if e.to == id, !callers.contains(e.from) { callers.append(e.from) }
            if e.from == id, !callees.contains(e.to) { callees.append(e.to) }
        }
        return (callers, callees)
    }

    // ── Implicit calls (spec 2026-12-16) ───────────────────────────────────────────────────────────────────────────────────────
    /// The reasons beside a function's caller and callee rows (the web's flow chips, `reasonOf` without "constructed": a
    /// construction shows as the generated constructor's own row): per neighbour the first `via`.
    static func reasons(_ g: Graph, of id: String) -> (callers: [String: String], callees: [String: String]) {
        var callers: [String: String] = [:], callees: [String: String] = [:]
        for e in g.edges where e.from != e.to && (e.from == id || e.to == id) {
            guard let r = e.via else { continue }
            if e.to == id, callers[e.from] == nil { callers[e.from] = r }
            if e.from == id, callees[e.to] == nil { callees[e.to] = r }
        }
        return (callers, callees)
    }

    /// What a generated constructor runs (the web's `generatedCalls`): default factories, validators, then `__post_init__`.
    static func generatedCalls(_ g: Graph, _ id: String) -> [(to: String, reason: String?)] {
        guard g.function(id)?.synthetic == true else { return [] }
        func rank(_ r: String?) -> Int { r == "default_factory" ? 0 : r == "validator" ? 1 : r == "post_init" ? 3 : 2 }
        var seen = Set<String>()
        var out: [(to: String, reason: String?, i: Int)] = []
        for e in g.edges where e.from == id && e.to != id && !seen.contains(e.to) {
            seen.insert(e.to)
            out.append((e.to, e.via, out.count))
        }
        return out.sorted { rank($0.reason) != rank($1.reason) ? rank($0.reason) < rank($1.reason) : $0.i < $1.i }.map { ($0.to, $0.reason) }
    }

    /// The entry points whose chain reaches `id`: everything that reaches it backwards over calls, callbacks and bridges, then every
    /// entry that starts one of those (graph order).
    static func entriesReaching(_ g: Graph, _ id: String) -> [Entry] {
        var back: [String: [String]] = [:]
        for e in g.edges + g.bridges where e.from != e.to { back[e.to, default: []].append(e.from) }
        var seen: Set<String> = [id]
        var queue = [id]
        var i = 0
        while i < queue.count {
            for p in back[queue[i]] ?? [] where !seen.contains(p) {
                seen.insert(p)
                queue.append(p)
            }
            i += 1
        }
        return g.entries.filter { $0.targets.contains(where: seen.contains) }
    }

    /// The endpoints `id` serves ("POST /indexes/{id}/fragen"): the labels of the HTTP entries that start it, in graph order — the
    /// web's `endpointsOf`. The endpoint is no page of its own; it labels its handler (and a caller's callee row).
    static func endpoints(_ g: Graph, of id: String) -> [String] {
        var out: [String] = []
        for e in g.entries where e.kind == "http" && e.targets.contains(id) && !out.contains(e.label) { out.append(e.label) }
        return out
    }

    /// The lines of the function in its file's text (0-based start line, inclusive end; clamped to the text).
    static func codeLines(_ text: String, _ f: Function) -> [String] {
        let lines = text.components(separatedBy: "\n").map { $0.hasSuffix("\r") ? String($0.dropLast()) : $0 }
        guard f.start.line < lines.count else { return [] }
        return Array(lines[f.start.line...min(max(f.end.line, f.start.line), lines.count - 1)])
    }

    // ── Status line (the web's `statusLines`) ───────────────────────────────────────────────────────────────────────────────────
    enum Line: Hashable, Sendable {
        case unreachable(String)
        case loading
        case starting
        case indexing(done: Int, total: Int)
        case indexingUnknown
        case agentPaused
        /// A reason code of the server (nil: none given).
        case reason(String?)
        case upToDate
        /// A language that does not work, with its reason code.
        case language(String, String?)
    }

    static let languageNames = ["ts": "TypeScript", "typescript": "TypeScript", "javascript": "JavaScript", "python": "Python"]

    static func statusLines(_ s: Status?, error: String?) -> [Line] {
        if let error { return [.unreachable(error)] }
        guard let s else { return [.loading] }
        var out: [Line] = []
        switch s.state {
        case "idle": out.append(.starting)
        case "indexing":
            if let d = s.done, let t = s.total { out.append(.indexing(done: d, total: t)) } else { out.append(.indexingUnknown) }
        case "paused": out.append(s.reason != nil && s.reason != "agent" ? .reason(s.reason) : .agentPaused)
        case "unavailable": out.append(.reason(s.reason))
        default: out.append(.upToDate)
        }
        for (lang, l) in s.languages.sorted(by: { $0.key < $1.key }) where !l.ok {
            out.append(.language(languageNames[lang] ?? lang, l.reason))
        }
        return out
    }
}
