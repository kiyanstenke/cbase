import SwiftUI

// Notes on the code map's functions on iOS (spec "Notizen an Funktionen der Codekarte", NO4): short Markdown notes per function,
// kept per project on the server (all devices the same), written only by people. The same notes as the web, from the same routes
// (web/src/lib/api/notes.ts):
//
//   GET    /api/projects/:pid/notes                           -> { notes }  newest updated first
//   POST   /api/projects/:pid/notes  { fn, file, name, text } -> 201 { note }
//   PATCH  /api/notes/:id            { text }                 -> { note }
//   DELETE /api/notes/:id                                     -> 204
//
// A function's page (Code/CodemapSheet.swift) lists its notes newest first with "Add note"; the function rows carry a grey note
// mark with the count; notes whose function left the graph (orphans, NO1) open from the map's toolbar. The pure rules live in
// Code/CodemapNotesCore.swift. Quiet on purpose: grey type for the date, the mark and the menus.
@MainActor
final class CodemapNotesModel: ObservableObject {
    @Published private(set) var all: [CodemapNotes.Note] = []
    @Published private(set) var byFn: [String: [CodemapNotes.Note]] = [:]
    @Published private(set) var counts: [String: Int] = [:]
    @Published var error: String?
    /// The open editor (a new note on a function, or one to change); nil = none.
    @Published var editing: Editing?
    @Published var showingOrphans = false

    enum Editing: Identifiable, Hashable {
        case new(CodemapNotes.Target)
        case change(CodemapNotes.Note)
        var id: String {
            switch self {
            case .new(let t): return "new|\(t.fn)"
            case .change(let n): return "change|\(n.id)"
            }
        }
    }

    let client: APIClient
    let projectId: String

    init(client: APIClient, projectId: String) {
        self.client = client
        self.projectId = projectId
    }

    private var base: String { "/api/projects/\(projectId)/notes" }

    private func set(_ notes: [CodemapNotes.Note]) {
        all = CodemapNotes.newestFirst(notes)
        byFn = CodemapNotes.byFn(notes)
        counts = CodemapNotes.counts(byFn)
    }

    func load() async {
        do {
            let raw: JSONValue = try await client.get(base)
            set(CodemapNotes.notes(raw))
            error = nil
        } catch is CancellationError {
            return
        } catch {
            if !Task.isCancelled { self.error = error.localizedDescription }
        }
    }

    /// Saves the editor's text: a new note on its function, or the changed text of one. True when the server took it.
    func save(_ e: Editing, text: String) async -> Bool {
        let t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard CodemapNotes.textOk(t) else { return false }
        do {
            switch e {
            case .new(let target):
                let raw: JSONValue = try await client.post(base, body: JSONValue.object(["fn": .string(target.fn), "file": .string(target.file),
                                                                                         "name": .string(target.name), "text": .string(t)]))
                guard let note = CodemapNotes.note(raw["note"]) else { throw NoteError() }
                set(all + [note])
            case .change(let old):
                let raw: JSONValue = try await client.patch("/api/notes/\(old.id)", body: JSONValue.object(["text": .string(t)]))
                guard let note = CodemapNotes.note(raw["note"]) else { throw NoteError() }
                set(all.map { $0.id == note.id ? note : $0 })
            }
            error = nil
            return true
        } catch {
            self.error = error.localizedDescription
            return false
        }
    }

    func remove(_ id: String) async {
        do {
            _ = try await client.send("/api/notes/\(id)", method: .delete)
            set(all.filter { $0.id != id })
            error = nil
        } catch { self.error = error.localizedDescription }
    }
}

private struct NoteError: LocalizedError {
    var errorDescription: String? { L("The note could not be saved.") }
}

/// An ISO time as a short date with time (the note's date).
func codemapNoteDate(_ iso: String) -> String {
    let f = ISO8601DateFormatter()
    f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    guard let d = f.date(from: iso) ?? ISO8601DateFormatter().date(from: iso) else { return "" }
    return d.formatted(date: .abbreviated, time: .shortened)
}

/// The grey note mark with its count on a function row (next to nothing when the function has no notes).
struct CodemapNoteMark: View {
    let count: Int

    var body: some View {
        if count > 0 {
            HStack(spacing: 2) {
                Image(systemName: "note.text")
                Text("\(count)")
            }
            .cbFont(11.5)
            .foregroundStyle(CbColor.textMuted)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(L("{n} notes", ["n": count]))
            .accessibilityIdentifier("codemap-note-mark")
        }
    }
}

/// The notes of one function on its page: newest first, then "Add note".
struct CodemapNotesSection: View {
    @ObservedObject var notes: CodemapNotesModel
    let target: CodemapNotes.Target

    var body: some View {
        let list = notes.byFn[target.fn] ?? []
        VStack(alignment: .leading, spacing: 8) {
            CbSectionHeader(title: L("Notes"), count: list.count)
            ForEach(list) { n in CodemapNoteRow(notes: notes, note: n, place: false) }
            if let e = notes.error { InlineError(message: e) }
            Button {
                notes.editing = .new(target)
            } label: {
                HStack(spacing: 8) {
                    Image(systemName: "square.and.pencil")
                        .foregroundStyle(CbColor.textSecondary)
                    Text(L("Add note"))
                        .cbFont(14, weight: .medium)
                        .foregroundStyle(CbColor.text)
                    Spacer(minLength: 6)
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 10)
                .background(.cbSurface, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("codemap-note-add")
        }
        .accessibilityIdentifier("codemap-notes")
    }
}

/// One note: the date small and grey (and the function's name for an orphan), the text as the app's Markdown, a quiet menu to
/// change or delete it (delete asks first).
struct CodemapNoteRow: View {
    @ObservedObject var notes: CodemapNotesModel
    let note: CodemapNotes.Note
    /// Name the function and its file (the orphans' list).
    let place: Bool
    @State private var deleting = false

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 6) {
                if place {
                    Text(note.name).cbFont(12, weight: .medium, design: .monospaced).foregroundStyle(CbColor.textSecondary).lineLimit(1)
                }
                Text(codemapNoteDate(note.createdAt))
                if note.edited { Text(L("edited")) }
                Spacer(minLength: 4)
                Menu {
                    Button(L("Edit"), systemImage: "pencil") { notes.editing = .change(note) }
                    Button(L("Delete"), systemImage: "trash", role: .destructive) { deleting = true }
                } label: {
                    Image(systemName: "ellipsis")
                        .frame(width: 28, height: 20)
                        .contentShape(Rectangle())
                }
                .accessibilityLabel(L("Note actions"))
                .accessibilityIdentifier("codemap-note-menu")
            }
            .cbFont(11.5)
            .foregroundStyle(CbColor.textMuted)
            if place, !note.file.isEmpty {
                Text(note.file).cbFont(11, design: .monospaced).foregroundStyle(CbColor.textMuted).lineLimit(1)
            }
            MarkdownView(source: note.text, spacing: 6)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 9)
        .background(.cbSurface, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("codemap-note-\(note.id)")
        .confirmationDialog(L("Delete this note? This cannot be undone."), isPresented: $deleting, titleVisibility: .visible) {
            Button(L("Delete"), role: .destructive) { Task { await notes.remove(note.id) } }
            Button(L("Cancel"), role: .cancel) {}
        }
    }
}

/// The small editor (through `.cbSheet`): a new note or the text of one, Markdown, saved on "Save".
struct CodemapNoteEditor: View {
    @ObservedObject var notes: CodemapNotesModel
    let editing: CodemapNotesModel.Editing
    @State private var text: String
    @State private var saving = false
    @FocusState private var focused: Bool
    @Environment(\.dismiss) private var dismiss

    init(notes: CodemapNotesModel, editing: CodemapNotesModel.Editing) {
        self.notes = notes
        self.editing = editing
        if case .change(let n) = editing { _text = State(initialValue: n.text) } else { _text = State(initialValue: "") }
    }

    private var name: String {
        switch editing {
        case .new(let t): return t.name
        case .change(let n): return n.name
        }
    }

    var body: some View {
        NavigationStack {
            VStack(alignment: .leading, spacing: 8) {
                Text(name).cbFont(12.5, design: .monospaced).foregroundStyle(CbColor.textMuted).lineLimit(1)
                TextEditor(text: $text)
                    .cbFont(15)
                    .focused($focused)
                    .scrollContentBackground(.hidden)
                    .padding(8)
                    .background(.cbSurface, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                    .overlay(alignment: .topLeading) {
                        if text.isEmpty {
                            Text(L("Add a note… (Markdown)"))
                                .cbFont(15)
                                .foregroundStyle(CbColor.textMuted)
                                .padding(.horizontal, 13)
                                .padding(.vertical, 16)
                                .allowsHitTesting(false)
                        }
                    }
                    .accessibilityIdentifier("codemap-note-input")
                if let e = notes.error { InlineError(message: e) }
            }
            .padding(.horizontal, 14)
            .padding(.top, 8)
            .padding(.bottom, 12)
            .cbSheetBase()
            .navigationTitle({ if case .change = editing { return L("Edit note") }; return L("Add note") }())
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(L("Cancel")) { dismiss() }
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(L("Save")) {
                        saving = true
                        Task {
                            if await notes.save(editing, text: text) { dismiss() }
                            saving = false
                        }
                    }
                    .disabled(saving || !CodemapNotes.textOk(text))
                    .accessibilityIdentifier("codemap-note-save")
                }
            }
        }
        .onAppear { notes.error = nil; focused = true }
        .accessibilityIdentifier("codemap-note-editor")
    }
}

/// NO1: the notes whose function the graph no longer has — they stay until someone deletes them.
struct CodemapOrphanNotesSheet: View {
    @ObservedObject var notes: CodemapNotesModel
    let functionIds: [String]?
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        let list = CodemapNotes.orphans(notes.all, functionIds: functionIds)
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 8) {
                    Text(L("Notes whose function is no longer in the code. They stay until you delete them."))
                        .cbFont(12.5)
                        .foregroundStyle(CbColor.textMuted)
                        .fixedSize(horizontal: false, vertical: true)
                    if let e = notes.error { InlineError(message: e) }
                    ForEach(list) { n in CodemapNoteRow(notes: notes, note: n, place: true) }
                }
                .padding(.horizontal, 14)
                .padding(.top, 8)
                .padding(.bottom, 24)
            }
            .cbSheetBase()
            .navigationTitle(L("Orphaned notes"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { SheetClose(identifier: "codemap-orphans-close") { dismiss() } }
        }
        .accessibilityIdentifier("codemap-orphans-sheet")
        .sheet(item: $notes.editing) { e in
            CodemapNoteEditor(notes: notes, editing: e).cbSheet(.whole)
        }
    }
}
