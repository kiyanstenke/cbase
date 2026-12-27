import SwiftUI
import UIKit

// Questions about the code map on iOS (spec "Fragen zur Codekarte", FK15): a sheet over the code map sheet (Code/CodemapSheet.swift),
// opened from a function's page ("Ask about it", that function as the context chip) or from the map's toolbar (all threads). The
// same threads as the web, from the same routes (web/src/lib/api/questions.ts):
//
//   GET    /api/projects/:pid/questions?archived=0|1&q=&fn=   -> { threads }
//   GET    /api/projects/:pid/questions/marks                 -> { counts }  (the grey count on the function page, FK13)
//   POST   /api/projects/:pid/questions  { text, context, instance, provider?, model?, effort? } -> 201 { thread }
//   POST   /api/questions/:id/ask        { text, context }    -> { ok }
//   PATCH  /api/questions/:id            { title?, pinned?, archived?, provider?, model?, effort? } -> { thread }
//   DELETE /api/questions/:id            -> 204 (only from the archive)
//   GET    /api/questions/:id/turns      -> { turns }  (read again every 0.8 s while the last one runs)
//   POST   /api/questions/:id/stop
//   GET|PUT /api/questions/prefs         -> { provider, model, effort }  (FK8, per user, for new threads)
//
// The pure rules (chips, references, suggestions, the hand-over) live in Code/CodemapQuestionsCore.swift. Quiet on purpose: grey
// type for everything secondary; the accent only on the send button and the references in an answer.
@MainActor
final class CodemapQuestionsModel: ObservableObject {
    @Published var showing = false
    @Published private(set) var prefs = CodemapQuestions.Prefs.standard
    @Published private(set) var providers: [ProviderInfo] = []
    @Published private(set) var effortCatalog: [Provider] = []
    @Published private(set) var activeProvider = ""
    @Published private(set) var marks: [String: Int] = [:]
    @Published private(set) var threads: [CodemapQuestions.Thread] = []
    @Published private(set) var listLoad = FirstLoad()
    @Published var archived = false
    @Published var search = ""
    /// The function filter (from "Ask about it" on a function that has threads); nil = all threads.
    @Published var fn: String?
    /// The open thread (the navigation stack of the sheet: at most one id).
    @Published var path: [String] = [] {
        didSet { if path.last != oldValue.last { openChanged() } }
    }
    @Published private(set) var opened: CodemapQuestions.Thread?
    @Published private(set) var turns: [CodemapQuestions.Turn] = []
    @Published var error: String?
    @Published var draft = ""
    @Published var chips: [CodemapQuestions.Chip] = []

    let client: APIClient
    let workspaceId: String
    let projectId: String
    /// The instance the map shows (`<project>/copy-<name>`, nil = the main) — a new thread binds to it (FK9).
    let instance: String?
    private var pollTask: Task<Void, Never>?
    private var listTask: Task<Void, Never>?
    /// Prefs and models, once per sheet; after a failure the next try reads them.
    @Published private(set) var metaLoad = FirstLoad()

    init(client: APIClient, workspaceId: String, projectId: String, instance: String?) {
        self.client = client
        self.workspaceId = workspaceId
        self.projectId = projectId
        self.instance = instance
    }

    private var base: String { "/api/projects/\(projectId)/questions" }
    var openId: String? { path.last }
    var running: Bool { turns.last?.status == "running" }
    /// What the head shows and changes: the open thread's choice, else the one for new threads.
    var current: CodemapQuestions.Prefs {
        opened.map { CodemapQuestions.Prefs(provider: $0.provider, model: $0.model, effort: $0.effort) } ?? prefs
    }

    /// From a function's page: that function as the chip, the threads that touch it (when there are any), no thread open.
    func begin(chip: CodemapQuestions.Chip?, filter: String?) {
        chips = chip.map { [$0] } ?? []
        fn = filter
        archived = false
        search = ""
        path = []
        showing = true
    }

    func loadMarks() async {
        do {
            let raw: JSONValue = try await client.get("\(base)/marks")
            marks = CodemapQuestions.marks(raw)
        } catch {
            // no marks is no error to show
        }
    }

    func loadMeta() async {
        guard metaLoad.unread != nil else { return }
        metaLoad.begin()
        do {
            let raw: JSONValue = try await client.get("/api/questions/prefs")
            let r: ProviderInfoResponse = try await client.loadProviders(workspaceId: workspaceId)
            prefs = CodemapQuestions.prefs(raw)
            providers = r.providers.filter { $0.connected && !$0.models.isEmpty }
            effortCatalog = r.effortCatalog
            activeProvider = r.active
            metaLoad.read()
        } catch { metaLoad.failed(error) }
    }

    func reloadList() async {
        do {
            let raw: JSONValue = try await client.get(base, query: CodemapQuestions.listQuery(archived: archived, q: search, fn: fn))
            threads = CodemapQuestions.threads(raw)
            listLoad.read()
            if let id = openId, let t = threads.first(where: { $0.id == id }) { opened = t }
            error = nil
        } catch is CancellationError {
            return
        } catch {
            if !Task.isCancelled, let rest = listLoad.failed(error) { self.error = rest }
        }
        // A thread that answers in the background (not the open one, that one is polled): read the list again until it is done.
        listTask?.cancel()
        if threads.contains(where: { $0.running && $0.id != openId }) {
            listTask = Task { [weak self] in
                try? await Task.sleep(nanoseconds: UInt64(CodemapQuestions.listPollSeconds * 1_000_000_000))
                guard !Task.isCancelled else { return }
                await self?.reloadList()
            }
        }
    }

    private func openChanged() {
        pollTask?.cancel()
        turns = []
        error = nil
        guard let id = openId else { opened = nil; return }
        opened = threads.first { $0.id == id } ?? opened.flatMap { $0.id == id ? $0 : nil }
        poll(id)
    }

    /// The open thread's turns; while the last one runs, again after 0.8 s; a failed read tries again, more slowly.
    private func poll(_ id: String) {
        pollTask?.cancel()
        pollTask = Task { [weak self] in
            while !Task.isCancelled {
                guard let self else { return }
                var wait = CodemapQuestions.pollSeconds
                do {
                    let raw: JSONValue = try await self.client.get("/api/questions/\(id)/turns")
                    guard !Task.isCancelled, self.openId == id else { return }
                    self.turns = CodemapQuestions.turns(raw)
                    if !self.running {
                        await self.reloadList()
                        await self.loadMarks()
                        return
                    }
                    // One that waits at a limit (its note says until when) goes on in minutes or hours: asked for less often.
                    if self.turns.last?.note.isEmpty == false { wait = CodemapQuestions.listPollSeconds }
                } catch is CancellationError {
                    return
                } catch {
                    if Task.isCancelled { return }
                    self.error = error.localizedDescription
                    wait *= 4
                }
                try? await Task.sleep(nanoseconds: UInt64(wait * 1_000_000_000))
            }
        }
    }

    /// Ask: a follow-up in the open thread, else a new thread bound to the map's instance (FK9) with the user's choice (FK8).
    func ask() async {
        let text = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty, !running else { return }
        error = nil
        let context = JSONValue.array(chips.map(CodemapQuestions.json))
        let pending = CodemapQuestions.Turn(question: text, context: chips, answer: "", at: "", status: "running")
        do {
            if let id = openId {
                let _: JSONValue = try await client.post("/api/questions/\(id)/ask", body: JSONValue.object(["text": .string(text), "context": context]))
                draft = ""
                turns.append(pending)
                poll(id)
            } else {
                var body: [String: JSONValue] = ["text": .string(text), "context": context, "instance": instance.map(JSONValue.string) ?? .null]
                // Choices that were not read are not sent: the server takes the stored ones.
                if metaLoad.unread == nil {
                    body["provider"] = .string(prefs.provider)
                    body["effort"] = .string(prefs.effort)
                    if !prefs.model.isEmpty { body["model"] = .string(prefs.model) }
                }
                let raw: JSONValue = try await client.post(base, body: JSONValue.object(body))
                guard let thread = CodemapQuestions.thread(raw["thread"]) else { throw QuestionError() }
                draft = ""
                opened = thread
                threads.insert(thread, at: 0)
                path = [thread.id]
                turns = [pending]
            }
        } catch {
            self.error = error.localizedDescription
        }
    }

    func stop() async {
        guard let id = openId else { return }
        do {
            try await client.send("/api/questions/\(id)/stop")
            poll(id)
        } catch { self.error = error.localizedDescription }
    }

    func patch(_ id: String, _ fields: [String: JSONValue]) async {
        do {
            let raw: JSONValue = try await client.patch("/api/questions/\(id)", body: JSONValue.object(fields))
            if let t = CodemapQuestions.thread(raw["thread"]), id == openId { opened = t }
            if fields["archived"] != nil, id == openId { path = [] }
            await reloadList()
            await loadMarks()
        } catch { self.error = error.localizedDescription }
    }

    func remove(_ id: String) async {
        do {
            try await client.send("/api/questions/\(id)", method: .delete)
            if id == openId { path = [] }
            await reloadList()
        } catch { self.error = error.localizedDescription }
    }

    /// FK8: in an open thread the choice changes that thread only; otherwise it is the user's choice for new threads.
    func choose(_ p: CodemapQuestions.Prefs) async {
        if let id = openId {
            await patch(id, ["provider": .string(p.provider), "model": .string(p.model), "effort": .string(p.effort)])
            return
        }
        prefs = p
        do {
            let raw: JSONValue = try await client.put("/api/questions/prefs",
                                                      body: JSONValue.object(["provider": .string(p.provider), "model": .string(p.model), "effort": .string(p.effort)]))
            prefs = CodemapQuestions.prefs(raw)
        } catch { self.error = error.localizedDescription }
    }

    func removeChip(_ key: String) { chips.removeAll { CodemapQuestions.chipKey($0) == key } }
}

private struct QuestionError: LocalizedError {
    var errorDescription: String? { L("The answer failed.") }
}

/// The sheet: the threads, an open thread, the field with its chips.
struct CodemapQuestionsSheet: View {
    @ObservedObject var q: CodemapQuestionsModel
    let graph: Codemap.Graph?
    /// A tapped reference: the code map shows that function's (or file's) page.
    let openRoute: (CodemapRoute) -> Void
    /// "Take into the chat" (FK2): the draft for the chat's composer; nil = the chat takes none (archived).
    let toChat: ((String) -> Void)?
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack(path: $q.path) {
            CodemapThreadList(q: q)
                .cbSheetBase()
                .navigationTitle(L("Questions"))
                .navigationBarTitleDisplayMode(.inline)
                .toolbar { SheetClose(identifier: "codemap-questions-close") { dismiss() } }
                .safeAreaInset(edge: .bottom) { CodemapQuestionComposer(q: q) }
                .navigationDestination(for: String.self) { _ in
                    CodemapThreadPage(q: q, graph: graph, openRoute: openRoute, toChat: toChat)
                        .cbSheetBase()
                        .safeAreaInset(edge: .bottom) { CodemapQuestionComposer(q: q) }
                }
        }
        .accessibilityIdentifier("codemap-questions-sheet")
        .task { await q.loadMeta() }
    }
}

// ── The thread list (FK4) ────────────────────────────────────────────────────────────────────────────────────────────────────────
private struct CodemapThreadList: View {
    @ObservedObject var q: CodemapQuestionsModel
    @State private var renaming: CodemapQuestions.Thread?
    @State private var newTitle = ""
    @State private var deleting: CodemapQuestions.Thread?

    var body: some View {
        List {
            Section {
                VStack(alignment: .leading, spacing: 8) {
                    CbSearch(placeholder: L("Search questions and answers"), text: $q.search, identifier: "codemap-questions-search")
                    Picker(L("Threads"), selection: $q.archived) {
                        Text(L("Threads")).tag(false)
                        Text(L("Archive")).tag(true)
                    }
                    .pickerStyle(.segmented)
                    .accessibilityIdentifier("codemap-questions-archive")
                    if let fn = q.fn {
                        Button {
                            q.fn = nil
                        } label: {
                            HStack(spacing: 4) {
                                Text(fn.split(separator: "#", maxSplits: 1).last.map(String.init) ?? fn)
                                    .cbFont(12, design: .monospaced)
                                    .lineLimit(1)
                                Image(systemName: "xmark").font(.caption2.weight(.semibold))
                            }
                            .foregroundStyle(CbColor.textSecondary)
                            .padding(.horizontal, 8)
                            .padding(.vertical, 3)
                            .background(CbColor.selection, in: Capsule())
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel(L("Show all threads"))
                        .accessibilityIdentifier("codemap-questions-filter")
                    }
                    if let e = q.error { InlineError(message: e) }
                }
                .listRowSeparator(.hidden)
                .listRowBackground(Color.clear)
            }
            Section {
                if let unread = q.listLoad.unread {
                    CbUnread(reason: unread) { await q.reloadList() }
                        .listRowBackground(Color.clear)
                } else if q.threads.isEmpty {
                    Text(q.archived ? L("Nothing archived.") : (!q.search.isEmpty || q.fn != nil) ? L("No matches") : L("No questions yet."))
                        .cbFont(13)
                        .foregroundStyle(CbColor.textMuted)
                        .listRowBackground(Color.clear)
                        .accessibilityIdentifier("codemap-questions-empty")
                }
                ForEach(q.threads) { t in
                    NavigationLink(value: t.id) { CodemapThreadRow(t: t) }
                        .listRowBackground(Color.clear)
                        .accessibilityIdentifier("codemap-thread-\(t.id)")
                        .swipeActions(edge: .leading) {
                            if !t.archived {
                                Button(t.pinned ? L("Unpin") : L("Pin"), systemImage: t.pinned ? "pin.slash" : "pin") {
                                    Task { await q.patch(t.id, ["pinned": .bool(!t.pinned)]) }
                                }
                                .tint(.gray)
                            }
                        }
                        .swipeActions(edge: .trailing) {
                            if t.archived {
                                Button(L("Delete for good"), systemImage: "trash", role: .destructive) { deleting = t }
                                Button(L("Restore"), systemImage: "arrow.uturn.backward") {
                                    Task { await q.patch(t.id, ["archived": .bool(false)]) }
                                }
                                .tint(.gray)
                            } else {
                                Button(L("Archive"), systemImage: "archivebox") {
                                    Task { await q.patch(t.id, ["archived": .bool(true)]) }
                                }
                                .tint(.gray)
                                Button(L("Rename"), systemImage: "pencil") {
                                    newTitle = t.title
                                    renaming = t
                                }
                                .tint(Color(white: 0.55))
                            }
                        }
                }
            }
        }
        .listStyle(.plain)
        .scrollContentBackground(.hidden)
        .scrollDismissesKeyboard(.interactively)
        .task(id: "\(q.archived)|\(q.fn ?? "")|\(q.search)") {
            // a search waits until the typing pauses (the web's QUESTION_SEARCH_PAUSE_MS)
            if !q.search.isEmpty { try? await Task.sleep(nanoseconds: 250_000_000) }
            guard !Task.isCancelled else { return }
            await q.reloadList()
        }
        .alert(L("Rename"), isPresented: Binding(get: { renaming != nil }, set: { if !$0 { renaming = nil } })) {
            TextField(L("Name"), text: $newTitle)
            Button(L("Cancel"), role: .cancel) { renaming = nil }
            Button(L("Rename")) {
                if let t = renaming {
                    let title = newTitle.trimmingCharacters(in: .whitespacesAndNewlines)
                    if !title.isEmpty, title != t.title { Task { await q.patch(t.id, ["title": .string(title)]) } }
                }
                renaming = nil
            }
        }
        .confirmationDialog(L("Delete this thread for good? This cannot be undone."),
                            isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }), titleVisibility: .visible) {
            Button(L("Delete for good"), role: .destructive) {
                if let t = deleting { Task { await q.remove(t.id) } }
                deleting = nil
            }
            Button(L("Cancel"), role: .cancel) { deleting = nil }
        }
    }
}

private struct CodemapThreadRow: View {
    let t: CodemapQuestions.Thread

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            HStack(spacing: 5) {
                if t.pinned {
                    Image(systemName: "pin.fill").font(.caption2).foregroundStyle(CbColor.textMuted)
                }
                Text(t.title.isEmpty ? t.preview : t.title)
                    .cbFont(14.5, weight: .medium)
                    .foregroundStyle(CbColor.text)
                    .lineLimit(1)
            }
            HStack(spacing: 6) {
                Text(codemapAgo(t.updatedAt))
                if t.running { Text(L("Answering…")) }
                if t.stale {
                    Text(L("changed")).accessibilityIdentifier("codemap-thread-stale")
                }
            }
            .cbFont(12)
            .foregroundStyle(CbColor.textMuted)
        }
        .padding(.vertical, 2)
    }
}

/// An ISO time as "5 min. ago" (the system's words).
func codemapAgo(_ iso: String) -> String {
    let f = ISO8601DateFormatter()
    f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    guard let d = f.date(from: iso) ?? ISO8601DateFormatter().date(from: iso) else { return "" }
    return d.formatted(.relative(presentation: .named))
}

// ── An open thread ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
private struct CodemapThreadPage: View {
    @ObservedObject var q: CodemapQuestionsModel
    let graph: Codemap.Graph?
    let openRoute: (CodemapRoute) -> Void
    let toChat: ((String) -> Void)?

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    if q.opened?.stale == true {
                        Text(L("Code changed since"))
                            .cbFont(11.5)
                            .foregroundStyle(CbColor.textSecondary)
                            .padding(.horizontal, 8)
                            .padding(.vertical, 3)
                            .background(CbColor.selection, in: Capsule())
                            .accessibilityHint(L("A function this answer rests on changed since."))
                            .accessibilityIdentifier("codemap-stale")
                    }
                    ForEach(Array(q.turns.enumerated()), id: \.offset) { _, turn in turnView(turn) }
                    if let e = q.error { InlineError(message: e) }
                    Color.clear.frame(height: 1).id("end")
                }
                .padding(.horizontal, 16)
                .padding(.top, 8)
                .padding(.bottom, 16)
            }
            .scrollDismissesKeyboard(.interactively)
            .onChange(of: q.turns.last?.answer.count ?? 0) { proxy.scrollTo("end", anchor: .bottom) }
            .onChange(of: q.turns.count) { proxy.scrollTo("end", anchor: .bottom) }
        }
        .navigationTitle(q.opened.map { $0.title.isEmpty ? $0.preview : $0.title } ?? L("Questions"))
        .navigationBarTitleDisplayMode(.inline)
        .environment(\.openURL, OpenURLAction { url in
            guard let r = CodemapQuestions.route(url) else { return .systemAction }
            if let id = r.function { openRoute(.function(id)) } else if let p = r.file { openRoute(.file(p)) }
            return .handled
        })
    }

    @ViewBuilder
    private func turnView(_ turn: CodemapQuestions.Turn) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            // The question as the chat's user bubble (Chat/ChatTimelineRow.swift `ChatUserBubble`), smaller: right, at most ~85 %
            // of the width, the chips as a dimmed mono line inside. The answer stays plain text on the left below it.
            HStack {
                // ~15 % of a phone's width stays free on the left: the bubble takes at most ~85 %, a short one hugs its text
                Spacer(minLength: 54)
                VStack(alignment: .leading, spacing: 3) {
                    Text(turn.question)
                        .cbFont(12.5)
                        .foregroundStyle(CbColor.text)
                        .textSelection(.enabled)
                        .fixedSize(horizontal: false, vertical: true)
                    if !turn.context.isEmpty {
                        Text(turn.context.map(\.label).joined(separator: " · "))
                            .cbFont(10.5, design: .monospaced)
                            .foregroundStyle(CbColor.textMuted)
                            .lineLimit(1)
                    }
                }
                .padding(.horizontal, 10)
                .padding(.vertical, 7)
                .modifier(ChatUserBubble(radius: 16))
                .accessibilityIdentifier("codemap-question-bubble")
            }
            if !turn.answer.isEmpty {
                MarkdownView(source: graph.map { CodemapQuestions.linkify($0, turn.answer) } ?? turn.answer, spacing: 6)
                    .accessibilityIdentifier("codemap-answer")
            }
            if turn.status == "running", turn.answer.isEmpty || !turn.note.isEmpty {
                Text(turn.note.isEmpty ? L("Answering…") : turn.note).cbFont(13).foregroundStyle(CbColor.textMuted)
            }
            if turn.status == "failed" {
                Text(turn.note.isEmpty ? L("The answer failed.") : "\(L("The answer failed.")) \(turn.note)").cbFont(12.5).foregroundStyle(Color.red)
            } else if turn.status == "stopped" {
                Text(L("Stopped.")).cbFont(12.5).foregroundStyle(CbColor.textMuted)
            }
            if turn.status == "done", !turn.answer.isEmpty, let toChat {
                Button {
                    toChat(CodemapQuestions.handoverDraft(question: turn.question, answer: turn.answer, context: turn.context,
                                                         answerLabel: L("From the code map:"), contextLabel: L("Context:")))
                } label: {
                    Label(L("Take into the chat"), systemImage: "arrow.down.message")
                        .cbFont(12.5)
                        .foregroundStyle(CbColor.textSecondary)
                }
                .buttonStyle(.plain)
                .accessibilityHint(L("Put the question, the answer's key point and the context into this chat's field as a draft"))
                .accessibilityIdentifier("codemap-handover")
            }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("codemap-turn-\(turn.status)")
    }
}

// ── The field: head (FK8, FK9), suggestions (FK5), chips (FK7), text, send or stop ──────────────────────────────────────────────
private struct CodemapQuestionComposer: View {
    @ObservedObject var q: CodemapQuestionsModel
    @FocusState private var focused: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            let hits = focused && q.openId == nil ? CodemapQuestions.suggestThreads(q.threads, text: q.draft, context: q.chips) : []
            if !hits.isEmpty {
                VStack(alignment: .leading, spacing: 2) {
                    Text(L("Asked before")).cbFont(11).foregroundStyle(CbColor.textMuted)
                    ForEach(hits) { t in
                        Button {
                            q.path = [t.id]
                        } label: {
                            HStack {
                                Text(t.title.isEmpty ? t.preview : t.title).cbFont(13.5).foregroundStyle(CbColor.text).lineLimit(1)
                                Spacer(minLength: 6)
                                if t.stale { Text(L("Code changed since")).cbFont(11).foregroundStyle(CbColor.textMuted) }
                            }
                            .padding(.vertical, 4)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityIdentifier("codemap-suggestion-\(t.id)")
                    }
                }
                .accessibilityIdentifier("codemap-suggestions")
            }
            if let reason = q.metaLoad.unread, !reason.isEmpty { CbUnread(reason: reason) { await q.loadMeta() } }
            head
            if !q.chips.isEmpty {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 6) {
                        ForEach(q.chips, id: \.self) { c in chip(c) }
                    }
                }
            }
            HStack(alignment: .bottom, spacing: 8) {
                TextField(q.openId == nil ? L("Ask about the code…") : L("Ask a follow-up…"), text: $q.draft, axis: .vertical)
                    .lineLimit(1...5)
                    .cbFont(15)
                    .focused($focused)
                    .textInputAutocapitalization(.sentences)
                    .accessibilityIdentifier("codemap-question-input")
                if q.running {
                    Button(L("Stop")) { Task { await q.stop() } }
                        .cbFont(13)
                        .foregroundStyle(CbColor.textSecondary)
                        .accessibilityIdentifier("codemap-question-stop")
                } else {
                    Button {
                        Task { await q.ask() }
                    } label: {
                        Image(systemName: "arrow.up.circle.fill")
                            .font(.symbol(26))
                            .foregroundStyle(q.draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? CbColor.textMuted : Color.accentColor)
                    }
                    .disabled(q.draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                    .accessibilityLabel(L("Ask"))
                    .accessibilityIdentifier("codemap-question-send")
                }
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 8)
            .background(.cbSurface, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 18, style: .continuous).strokeBorder(CbColor.edge))
        }
        .padding(.horizontal, 12)
        .padding(.top, 6)
        .padding(.bottom, 8)
        .background(CbColor.ground.opacity(0.001))
        .accessibilityIdentifier("codemap-question-composer")
    }

    private func chip(_ c: CodemapQuestions.Chip) -> some View {
        let key = CodemapQuestions.chipKey(c)
        return HStack(spacing: 4) {
            Image(systemName: { if case .function = c { return "function" }; if case .file = c { return "doc.text" }; return "arrow.right" }())
                .font(.caption2)
                .foregroundStyle(CbColor.textMuted)
            Text(c.label).cbFont(12, design: .monospaced).lineLimit(1)
            Button {
                q.removeChip(key)
            } label: {
                Image(systemName: "xmark").font(.caption2.weight(.semibold)).foregroundStyle(CbColor.textMuted)
            }
            .buttonStyle(.plain)
            .accessibilityLabel(L("Remove from the question"))
        }
        .foregroundStyle(CbColor.text)
        .padding(.horizontal, 8)
        .padding(.vertical, 4)
        .background(CbColor.selection, in: Capsule())
        .accessibilityElement(children: .combine)
        .accessibilityHint(CodemapQuestions.chipPlace(c))
        .accessibilityIdentifier("codemap-question-chip-\(key)")
    }

    /// FK8 and FK9: model and effort (of the open thread, else for new threads), the instance in small print.
    private var head: some View {
        let cur = q.current
        let modelBinding = Binding<String>(
            get: { "\(cur.provider)|\(cur.model)" },
            set: { v in
                let parts = v.split(separator: "|", maxSplits: 1, omittingEmptySubsequences: false).map(String.init)
                guard parts.count == 2 else { return }
                Task { await q.choose(CodemapQuestions.Prefs(provider: parts[0], model: parts[1], effort: cur.effort)) }
            })
        let effortBinding = Binding<String>(get: { cur.effort }, set: { e in Task { await q.choose(CodemapQuestions.Prefs(provider: cur.provider, model: cur.model, effort: e)) } })
        let effortModel = cur.model.isEmpty ? (q.providers.first { $0.id == cur.provider }?.defaultModel ?? "") : cur.model
        let groups = q.providers.map { ModelGroup($0) }
        let byDefault = ModelExtra(title: L("Provider's default"), value: "\(cur.provider)|")
        return HStack(spacing: 10) {
            ModelChoice(title: L("Model"), groups: groups, selection: modelBinding, value: { g, m in "\(g.id)|\(m.id)" }, front: [byDefault]) {
                Menu {
                    Picker(L("Model"), selection: modelBinding) {
                        Text(byDefault.title).tag(byDefault.value)
                        ForEach(groups) { g in
                            Section(g.title) {
                                ForEach(g.models) { m in Text(m.label).tag("\(g.id)|\(m.id)") }
                            }
                        }
                    }
                } label: {
                    HStack(spacing: 3) {
                        Text(modelTitle(cur, groups)).lineLimit(1)
                        Image(systemName: "chevron.up.chevron.down").font(.symbol(9, weight: .semibold))
                    }
                }
            }
            .labelsHidden()
            .accessibilityIdentifier("codemap-questions-model")
            EffortSelection(effort: effortBinding, empty: nil, providers: q.effortCatalog, provider: cur.provider, model: effortModel,
                            active: q.activeProvider)
                .pickerStyle(.menu)
                .labelsHidden()
                .accessibilityIdentifier("codemap-questions-effort")
            Spacer(minLength: 4)
            Text(CodemapQuestions.instanceName(q.opened?.instance ?? q.instance) ?? L("Main"))
                .lineLimit(1)
                .accessibilityHint(L("The thread reads this instance"))
                .accessibilityIdentifier("codemap-questions-instance")
        }
        .cbFont(12)
        .foregroundStyle(CbColor.textMuted)
        .tint(CbColor.textSecondary)
    }

    private func modelTitle(_ cur: CodemapQuestions.Prefs, _ groups: [ModelGroup]) -> String {
        if cur.model.isEmpty { return L("Provider's default") }
        for g in groups where g.id == cur.provider {
            if let m = g.models.first(where: { $0.id == cur.model }) { return m.label }
        }
        return cur.model
    }
}
