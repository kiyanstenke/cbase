import SwiftUI

// The code map on iOS: a lean READ version of the web's code map (web/src/components/codemap/), as a sheet from the chat header
// (button `chat-codemap`, Chat/ChatView.swift) — no canvas, but
//   - a search over the functions and files of the chat's project in the chat's instance (the web's ranking, Code/CodemapCore.swift),
//   - a function page: name, file:line, callers and callees (tap = that function's page), the entry points whose chain reaches it,
//     and the function's code read through the editor's file route (the web's `codemapSource`),
//   - a file page: its functions,
//   - questions about the code (Code/CodemapQuestions.swift): "Ask about it" on a function's page (that function as the context
//     chip, the grey count of its threads), the threads of the project from the toolbar, references in an answer open a page here,
//     "Take into the chat" hands a draft to the chat's composer (`toChat`),
//   - notes on functions (Code/CodemapNotes.swift, NO4): a function's page lists its notes and adds one, every function row
//     carries the grey note mark with the count, the toolbar opens the notes whose function is gone (orphans),
//   - the index status line (indexing / up to date / why not available).
//
// Data: the web's routes, for the chat's target (`apiBase` = `/api/projects/<id>`, `instance=<project>/copy-<name>` for a copy —
// web/src/lib/chat-tabs.ts `chatTarget`):
//   POST <apiBase>/lsp/codemap/status {} or { wait: {state, reason, version, done, total} } (long-poll while the sheet is open),
//   POST <apiBase>/lsp/codemap/graph  { tests: false }   (each time the status names a new version),
//   GET  <apiBase>/files/read?path=…                     (the code of a function; per path and graph version once).
// Asking `status` keeps the index wanted; closing the sheet cancels the open question (the task ends with the view).
@MainActor
final class CodemapModel: ObservableObject {
    @Published private(set) var status: Codemap.Status?
    @Published private(set) var error: String?
    @Published private(set) var graph: Codemap.Graph?
    @Published var query = ""

    let client: APIClient
    let apiBase: String
    /// `<project>/copy-<name>`, nil for the main.
    let instance: String?
    private var loadedVersion: Int?
    private var sources: [String: String] = [:]

    init(client: APIClient, apiBase: String, instance: String?) {
        self.client = client
        self.apiBase = apiBase
        self.instance = instance
    }

    private var instanceQuery: [URLQueryItem] { CodeInstance.query(instance) }

    /// One question; `wait` makes it a long-poll on the last status seen. Loads the graph when the status names a new version.
    func ask(wait: Bool) async {
        var body: [String: JSONValue] = [:]
        if wait, let s = status {
            let n: (Int?) -> JSONValue = { $0.map { .number(Double($0)) } ?? .null }
            body["wait"] = .object(["state": .string(s.state), "reason": s.reason.map(JSONValue.string) ?? .null,
                                    "version": n(s.version), "done": n(s.done), "total": n(s.total)])
        }
        do {
            let raw: JSONValue = try await client.post("\(apiBase)/lsp/codemap/status", query: instanceQuery, body: JSONValue.object(body), timeout: 40)
            let s = Codemap.status(raw)
            status = s
            error = nil
            if let v = s.version, v != loadedVersion {
                let g: JSONValue = try await client.post("\(apiBase)/lsp/codemap/graph", query: instanceQuery, body: JSONValue.object(["tests": .bool(false)]))
                graph = Codemap.withoutTests(Codemap.graph(g))
                loadedVersion = graph?.version ?? v
                sources = [:]
            }
        } catch is CancellationError {
            return
        } catch {
            if Task.isCancelled { return }
            self.error = error.localizedDescription
            status = nil
        }
    }

    /// While the sheet is open: ask, then long-poll; a quick answer waits at least a second, a failure three.
    func watch() async {
        await ask(wait: false)
        while !Task.isCancelled {
            let began = Date()
            let failed = error != nil
            await ask(wait: !failed)
            let gap: TimeInterval = failed ? 3 : 1
            let left = gap - Date().timeIntervalSince(began)
            if left > 0 { try? await Task.sleep(nanoseconds: UInt64(left * 1_000_000_000)) }
        }
    }

    /// Pull to refresh: one plain question (the graph only if the version moved).
    func refresh() async { await ask(wait: false) }

    /// The text of a file (once per path and graph version).
    func source(_ path: String) async throws -> String {
        if let text = sources[path] { return text }
        let file: FileContent = try await client.get("\(apiBase)/files/read", query: [URLQueryItem(name: "path", value: path)] + instanceQuery)
        guard let text = file.content, !file.binary, !file.tooLarge else { throw CodemapSourceError() }
        sources[path] = text
        return text
    }

    var hits: [Codemap.Hit] {
        guard let graph else { return [] }
        return Codemap.search(graph, query: query, limit: 40)
    }
}

private struct CodemapSourceError: LocalizedError {
    var errorDescription: String? { L("Could not read the file.") }
}

/// Where the sheet's stack can go.
enum CodemapRoute: Hashable {
    case function(String)
    case file(String)
}

struct CodemapSheet: View {
    @Environment(\.dismiss) private var dismiss
    @StateObject private var model: CodemapModel
    @StateObject private var questions: CodemapQuestionsModel
    @StateObject private var notes: CodemapNotesModel
    @State private var path: [CodemapRoute] = []
    let projectName: String
    /// "Take into the chat" (FK2): the chat puts the draft into its composer; nil = no hand-over (an archived chat).
    let toChat: ((String) -> Void)?

    init(client: APIClient, projectId: String, projectName: String, chatInstance: String?, toChat: ((String) -> Void)? = nil) {
        self.projectName = projectName
        self.toChat = toChat
        let instance = Codemap.instanceParam(projectId: projectId, chatInstance: chatInstance)
        _model = StateObject(wrappedValue: CodemapModel(client: client, apiBase: "/api/projects/\(projectId)", instance: instance))
        _questions = StateObject(wrappedValue: CodemapQuestionsModel(client: client, projectId: projectId, instance: instance))
        _notes = StateObject(wrappedValue: CodemapNotesModel(client: client, projectId: projectId))
    }

    var body: some View {
        NavigationStack(path: $path) {
            CodemapSearchPage(model: model, notes: notes)
                .cbSheetBase()
                .navigationTitle(projectName.isEmpty ? L("Code map") : L("Code map") + " · " + projectName)
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    SheetClose(identifier: "chat-codemap-close") { dismiss() }
                    ToolbarItem(placement: .topBarTrailing) {
                        Button {
                            questions.begin(chip: nil, filter: nil)
                        } label: {
                            Image(systemName: "bubble.left")
                        }
                        .accessibilityLabel(L("Questions"))
                        .accessibilityIdentifier("codemap-questions-open")
                    }
                    if !orphans.isEmpty {
                        ToolbarItem(placement: .topBarTrailing) {
                            Button {
                                notes.showingOrphans = true
                            } label: {
                                Image(systemName: "note.text")
                            }
                            .accessibilityLabel(L("Orphaned notes: {n}", ["n": orphans.count]))
                            .accessibilityIdentifier("codemap-orphans-open")
                        }
                    }
                }
                .navigationDestination(for: CodemapRoute.self) { route in
                    switch route {
                    case .function(let id): CodemapFunctionPage(model: model, questions: questions, notes: notes, id: id).cbSheetBase()
                    case .file(let p): CodemapFilePage(model: model, notes: notes, path: p).cbSheetBase()
                    }
                }
        }
        .accessibilityIdentifier("chat-codemap-sheet")
        .task { await model.watch() }
        .task { await questions.loadMarks() }
        .task { await notes.load() }
        .sheet(isPresented: $questions.showing) {
            CodemapQuestionsSheet(q: questions, graph: model.graph,
                                  openRoute: { route in
                                      questions.showing = false
                                      if path.last != route { path.append(route) }
                                  },
                                  toChat: toChat.map { hand in { text in questions.showing = false; hand(text) } })
                .cbSheet(.whole)
        }
        // the editor stands over the map; over the orphans' sheet that sheet presents it itself
        .sheet(item: notes.showingOrphans ? .constant(nil) : $notes.editing) { e in
            CodemapNoteEditor(notes: notes, editing: e).cbSheet(.whole)
        }
        .sheet(isPresented: $notes.showingOrphans) {
            CodemapOrphanNotesSheet(notes: notes, functionIds: model.graph?.functions.map(\.id)).cbSheet(.half)
        }
    }

    /// NO1: notes whose function the graph no longer has (none while the graph is unknown).
    private var orphans: [CodemapNotes.Note] { CodemapNotes.orphans(notes.all, functionIds: model.graph?.functions.map(\.id)) }
}

// ── Status line ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────
struct CodemapStatusLine: View {
    @ObservedObject var model: CodemapModel

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            ForEach(Array(Codemap.statusLines(model.status, error: model.error).enumerated()), id: \.offset) { _, line in
                Text(Self.text(line))
                    .cbFont(12)
                    .foregroundStyle(Self.tone(line))
                    .fixedSize(horizontal: false, vertical: true)
            }
            if model.graph?.clipped == true {
                Text(L("Only part of the project is on the map (file limit)."))
                    .cbFont(12)
                    .foregroundStyle(Color.orange)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("codemap-status")
    }

    static func tone(_ line: Codemap.Line) -> Color {
        switch line {
        case .unreachable: return .red
        case .agentPaused, .reason, .language: return .orange
        default: return CbColor.textMuted
        }
    }

    static func text(_ line: Codemap.Line) -> String {
        switch line {
        case .unreachable(let e): return L("Code map unreachable: {error}", ["error": e])
        case .loading: return L("Loading the code map…")
        case .starting: return L("Starting the index…")
        case .indexing(let done, let total): return L("Indexing {done} of {total} files", ["done": done, "total": total])
        case .indexingUnknown: return L("Indexing…")
        case .agentPaused: return L("Index paused, agent working")
        case .reason(let r): return reason(r)
        case .upToDate: return L("Up to date")
        case .language(let name, let r): return L("{language}: {reason}", ["language": name, "reason": reason(r)])
        }
    }

    /// The sentence per reason code of the server (the web's `REASON_TEXT`); an unknown code says itself.
    static func reason(_ code: String?) -> String {
        switch code {
        case nil: return L("The code map is not available here.")
        case "no_repo": return L("The project has no code repository to index.")
        case "no_project": return L("The code map needs a project.")
        case "missing": return L("The language server is not installed.")
        case "memory": return L("Not enough memory for the language server.")
        case "stopped": return L("The language server is stopped.")
        case "starting": return L("The language server is starting…")
        case "frozen": return L("The instance is frozen.")
        case "agent": return L("Index paused, agent working")
        case "error": return L("The language server failed.")
        case let other?: return L("Not available ({reason})", ["reason": other])
        }
    }
}

// ── Search ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
private struct CodemapSearchPage: View {
    @ObservedObject var model: CodemapModel
    @ObservedObject var notes: CodemapNotesModel

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 10) {
                CbSearch(placeholder: L("Find function or file"), text: $model.query, identifier: "codemap-search")
                CodemapStatusLine(model: model)
                    .padding(.horizontal, 4)
                if let graph = model.graph {
                    if model.query.trimmingCharacters(in: .whitespaces).isEmpty {
                        Text(L("{files} files · {functions} functions", ["files": graph.files.count, "functions": graph.functions.count]))
                            .cbFont(12.5)
                            .foregroundStyle(CbColor.textMuted)
                            .padding(.horizontal, 4)
                    } else if model.hits.isEmpty {
                        CbEmpty(symbol: "magnifyingglass", text: L("No matches"), identifier: "codemap-no-hits")
                    } else {
                        LazyVStack(spacing: 0) {
                            ForEach(model.hits, id: \.self) { hit in
                                NavigationLink(value: hit.kind == "file" ? CodemapRoute.file(hit.key) : CodemapRoute.function(hit.key)) {
                                    CbListRow(character: CbSign(symbol: hit.kind == "file" ? "doc.text" : "function",
                                                                tone: hit.kind == "file" ? CbColor.textSecondary : .accentColor),
                                              title: hit.label, titleMono: true, shortLine: Text(hit.detail).monospaced()) {
                                        CodemapNoteMark(count: hit.kind == "file" ? 0 : notes.counts[hit.key] ?? 0)
                                    }
                                }
                                .cbRowPress()
                                .accessibilityIdentifier("codemap-hit-\(hit.key)")
                            }
                        }
                    }
                }
            }
            .padding(.horizontal, 14)
            .padding(.top, 8)
            .padding(.bottom, 24)
        }
        .scrollDismissesKeyboard(.interactively)
        .cbRefreshable { await model.refresh() }
    }
}

// ── A function ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────
private struct CodemapFunctionPage: View {
    @ObservedObject var model: CodemapModel
    @ObservedObject var questions: CodemapQuestionsModel
    @ObservedObject var notes: CodemapNotesModel
    let id: String
    @State private var code: [String]?
    @State private var codeError = ""

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                if let graph = model.graph, let fn = graph.function(id) {
                    content(graph, fn)
                } else if model.graph != nil {
                    CbEmpty(symbol: "questionmark", text: L("This function is no longer in the index."))
                } else {
                    CodemapStatusLine(model: model)
                }
            }
            .padding(.horizontal, 14)
            .padding(.top, 8)
            .padding(.bottom, 24)
        }
        .navigationTitle(model.graph?.function(id)?.label ?? L("Code map"))
        .navigationBarTitleDisplayMode(.inline)
        .task(id: "\(id)|\(model.graph?.version ?? -1)") { await loadCode() }
    }

    @ViewBuilder
    private func content(_ graph: Codemap.Graph, _ fn: Codemap.Function) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(fn.label)
                .cbFont(17, weight: .semibold, design: .monospaced)
                .textSelection(.enabled)
            Text("\(fn.file):\(fn.start.line + 1)")
                .cbFont(12.5, design: .monospaced)
                .foregroundStyle(CbColor.textMuted)
                .textSelection(.enabled)
                .accessibilityIdentifier("codemap-function-place")
            // the endpoints it serves: what its callers over HTTP reach (the web's endpoint label on the block)
            ForEach(Codemap.endpoints(graph, of: fn.id), id: \.self) { ep in
                Label(ep, systemImage: "globe")
                    .cbFont(12.5, weight: .medium, design: .monospaced)
                    .foregroundStyle(Color.accentColor)
                    .textSelection(.enabled)
                    .accessibilityIdentifier("codemap-endpoint")
            }
            if fn.synthetic {
                // a constructor the index generated for a class without one (spec 2026-12-16): its code below is the class
                Text(Self.generatedWords(fn))
                    .cbFont(12.5)
                    .foregroundStyle(CbColor.textMuted)
                    .accessibilityIdentifier("codemap-generated")
            }
            if let detail = fn.detail {
                Text(detail)
                    .cbFont(12, design: .monospaced)
                    .foregroundStyle(CbColor.textSecondary)
                    .lineLimit(3)
            }
        }
        askRow(graph, fn)
        CodemapNotesSection(notes: notes, target: CodemapNotes.target(fn))
        let n = Codemap.neighbours(graph, of: fn.id)
        let why = Codemap.reasons(graph, of: fn.id)
        neighbourSection(L("Callers"), n.callers, graph, identifier: "codemap-callers", reasons: why.callers)
        // a callee reached over an HTTP bridge names the endpoint the call goes to; a generated constructor's callees are what it
        // runs, in the order Python runs them
        neighbourSection(L("Callees"), fn.synthetic ? Codemap.generatedCalls(graph, fn.id).map(\.to) : n.callees, graph, identifier: "codemap-callees",
                         overHTTP: Set(graph.bridges.filter { $0.from == fn.id }.map(\.to)), reasons: why.callees)
        let entries = Codemap.entriesReaching(graph, fn.id)
        if !entries.isEmpty {
            VStack(alignment: .leading, spacing: 0) {
                CbSectionHeader(title: L("Entry points"), count: entries.count)
                ForEach(entries, id: \.key) { e in
                    CbListRow(character: CbSign(symbol: Self.entrySymbol(e.kind)), title: e.label, titleMono: true,
                              shortLine: Text("\(e.file):\(e.line + 1)").monospaced())
                }
            }
            .accessibilityIdentifier("codemap-entries")
        }
        VStack(alignment: .leading, spacing: 6) {
            CbSectionHeader(title: L("Code"))
            if let code {
                CodemapCodeView(lines: code, first: fn.start.line)
            } else if !codeError.isEmpty {
                InlineError(message: codeError)
            } else {
                CbRowSkeleton(rows: 3)
            }
        }
    }

    @ViewBuilder
    private func neighbourSection(_ title: String, _ ids: [String], _ graph: Codemap.Graph, identifier: String, overHTTP: Set<String> = [],
                                  reasons: [String: String] = [:]) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            CbSectionHeader(title: title, count: ids.count)
            if ids.isEmpty {
                Text(L("None"))
                    .cbFont(13)
                    .foregroundStyle(CbColor.textMuted)
                    .padding(.horizontal, 8)
            }
            ForEach(ids, id: \.self) { other in
                if let f = graph.function(other) {
                    let ep = overHTTP.contains(other) ? Codemap.endpoints(graph, of: other).first : nil
                    // the place, then why the runtime makes the call ("via @property") or what a generated constructor is
                    let place = ep.map { "\($0) · \(f.file):\(f.start.line + 1)" } ?? "\(f.file):\(f.start.line + 1)"
                    let why = reasons[other].map { Self.reasonWords($0) } ?? (f.synthetic ? Self.generatedWords(f) : nil)
                    NavigationLink(value: CodemapRoute.function(other)) {
                        CbListRow(character: CbSign(symbol: f.synthetic ? "cube" : ep == nil ? "function" : "globe", tone: .accentColor), title: f.label, titleMono: true,
                                  shortLine: Text("\(Text(place).monospaced())\(why.map { " · \($0)" } ?? "")")) {
                            CodemapNoteMark(count: notes.counts[other] ?? 0)
                        }
                    }
                    .cbRowPress()
                    .accessibilityIdentifier("codemap-link-\(other)")
                }
            }
        }
        .accessibilityIdentifier(identifier)
    }

    /// "generated · dataclass · 3 fields" (the web's `generatedWords`).
    static func generatedWords(_ f: Codemap.Function) -> String {
        let n = f.fieldCount
        return [L("generated"), f.via, n.map { $0 == 1 ? L("1 field") : L("{n} fields", ["n": $0]) }].compactMap { $0 }.joined(separator: " · ")
    }

    /// The words of a reason (the web's VIA_TEXT; "constructed" is the web's hover card only).
    static func reasonWords(_ r: String) -> String {
        switch r {
        case "post_init": return L("after __init__ (__post_init__)")
        case "validator": return L("via validator")
        case "default_factory": return L("via default_factory")
        case "property": return L("via @property")
        case "setter": return L("via setter")
        default: return r
        }
    }

    /// "Ask about it" (FK15): the questions sheet with this function as the chip; the grey count of its threads (FK13) — with
    /// threads the sheet lists those first (filtered on the function).
    private func askRow(_ graph: Codemap.Graph, _ fn: Codemap.Function) -> some View {
        let count = questions.marks[fn.id] ?? 0
        return Button {
            questions.begin(chip: CodemapQuestions.functionChip(graph, fn.id), filter: count > 0 ? fn.id : nil)
        } label: {
            HStack(spacing: 8) {
                Image(systemName: "bubble.left")
                    .foregroundStyle(CbColor.textSecondary)
                Text(L("Ask about it"))
                    .cbFont(14, weight: .medium)
                    .foregroundStyle(CbColor.text)
                Spacer(minLength: 6)
                if count > 0 {
                    Text(L("{n} questions about it", ["n": count]))
                        .cbFont(12)
                        .foregroundStyle(CbColor.textMuted)
                        .accessibilityIdentifier("codemap-question-count")
                }
                Image(systemName: "chevron.right")
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(CbColor.textMuted)
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 10)
            .background(.cbSurface, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("codemap-ask")
    }

    static func entrySymbol(_ kind: String) -> String {
        switch kind {
        case "http": return "globe"
        case "page": return "doc.richtext"
        case "main": return "play"
        case "hook": return "link"
        case "tool": return "wrench.and.screwdriver"
        case "scheduled": return "clock"
        default: return "arrow.right.circle"
        }
    }

    private func loadCode() async {
        guard let fn = model.graph?.function(id) else { return }
        do {
            let text = try await model.source(fn.file)
            code = Codemap.codeLines(text, fn)
            codeError = ""
        } catch is CancellationError {
        } catch {
            if !Task.isCancelled { codeError = error.localizedDescription }
        }
    }
}

/// The function's lines with their numbers, monospaced, scrolling sideways inside the box (the app has no syntax colouring).
private struct CodemapCodeView: View {
    let lines: [String]
    let first: Int

    var body: some View {
        let width = String(first + lines.count).count
        ScrollView(.horizontal) {
            VStack(alignment: .leading, spacing: 1) {
                ForEach(Array(lines.enumerated()), id: \.offset) { i, line in
                    HStack(alignment: .firstTextBaseline, spacing: 10) {
                        Text(String(first + i + 1).leftPadded(width))
                            .foregroundStyle(CbColor.textMuted)
                        Text(line.isEmpty ? " " : line)
                            .foregroundStyle(CbColor.text)
                    }
                    .cbFont(11.5, design: .monospaced)
                    .fixedSize()
                }
            }
            .padding(10)
        }
        .background(.cbSurface, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(CbColor.edge))
        .textSelection(.enabled)
        .accessibilityIdentifier("codemap-code")
    }
}

private extension String {
    func leftPadded(_ width: Int) -> String { count >= width ? self : String(repeating: " ", count: width - count) + self }
}

// ── A file ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
private struct CodemapFilePage: View {
    @ObservedObject var model: CodemapModel
    @ObservedObject var notes: CodemapNotesModel
    let path: String

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                Text(path)
                    .cbFont(12.5, design: .monospaced)
                    .foregroundStyle(CbColor.textMuted)
                    .textSelection(.enabled)
                    .padding(.horizontal, 8)
                    .padding(.bottom, 10)
                let fns = (model.graph?.files.first { $0.path == path }?.functions ?? []).compactMap { model.graph?.function($0) }
                    .sorted { $0.start.line < $1.start.line }
                if fns.isEmpty {
                    CbEmpty(symbol: "doc.text", text: L("No functions in this file."))
                }
                ForEach(fns) { f in
                    NavigationLink(value: CodemapRoute.function(f.id)) {
                        CbListRow(character: CbSign(symbol: f.synthetic ? "cube" : "function", tone: .accentColor), title: f.label, titleMono: true,
                                  shortLine: Text(f.synthetic ? CodemapFunctionPage.generatedWords(f) : L("Line {line}", ["line": f.start.line + 1]))) {
                            CodemapNoteMark(count: notes.counts[f.id] ?? 0)
                        }
                    }
                    .cbRowPress()
                    .accessibilityIdentifier("codemap-link-\(f.id)")
                }
            }
            .padding(.horizontal, 14)
            .padding(.top, 8)
            .padding(.bottom, 24)
        }
        .navigationTitle(Codemap.baseName(path))
        .navigationBarTitleDisplayMode(.inline)
    }
}
