import SwiftUI

// The project files an answer names (Chat/AnswerPaths.swift): which of them are there, and the sheet that shows one at its line.
// Asked is only for the folders of rows being drawn, each once for all of them (`files/tree`, as in the Code tab), three at a time.
// A listing is kept; a file that is not in it is asked for again when the run that names it ends — it may just have been written.
// The web does the same in its `components/chat/answerPaths`.

@MainActor
final class AnswerFiles {
    /// Where the chat works: its project (in its copy) or the workspace.
    struct Place: Equatable {
        let apiBase: String
        let instance: String?
        let root: String
        let cwd: String

        var query: [URLQueryItem] { CodeInstance.query(instance) }
    }

    private struct Listing {
        var files: Set<String> = []
        var at = Date.distantPast
        var loading = false
        var looked: Set<String> = []
    }

    /// A file nobody has looked up yet is not missing because of a listing older than this.
    private static let old: TimeInterval = 30
    private static let atOnce = 3

    private let client: APIClient
    private let changed: (AnswerPaths) -> Void
    private var place: Place?
    private var folders: [String: Listing] = [:]
    private var waiting: [String] = []
    private var running = 0

    init(client: APIClient, changed: @escaping (AnswerPaths) -> Void) {
        self.client = client
        self.changed = changed
    }

    /// `again`: the run that wrote the message is over.
    func look(_ message: String, at place: Place, again: Bool = false) {
        if place != self.place {
            self.place = place
            folders = [:]
            waiting = []
            tell()
        }
        for path in AnswerPaths.named(in: message, root: place.root, cwd: place.cwd) {
            let folder = path.lastIndex(of: "/").map { String(path[..<$0]) } ?? ""
            var listing = folders[folder] ?? Listing()
            guard !listing.files.contains(path) else { continue }
            let first = listing.looked.insert(path).inserted
            if !listing.loading, again || (first && Date().timeIntervalSince(listing.at) > Self.old) {
                listing.loading = true
                waiting.append(folder)
            }
            folders[folder] = listing
        }
        next()
    }

    private func next() {
        guard let place else { return }
        while running < Self.atOnce, let folder = waiting.popLast() {
            running += 1
            Task {
                let files = await list(folder, at: place)
                running -= 1
                if place == self.place {
                    folders[folder]?.loading = false
                    // Unheard: the path stays text. Not asked again before somebody names a file in there anew.
                    if let files {
                        folders[folder]?.files = files
                        folders[folder]?.at = Date()
                        tell()
                    }
                }
                next()
            }
        }
    }

    private func list(_ folder: String, at place: Place) async -> Set<String>? {
        do {
            let listing: DirListing = try await client.get("\(place.apiBase)/files/tree", query: [URLQueryItem(name: "path", value: folder)] + place.query)
            return Set(listing.entries.filter { !$0.isDirectory }.map(\.path))
        } catch let e as APIError where e.status == 400 || e.status == 404 {
            return [] // no such folder
        } catch {
            return nil
        }
    }

    private func tell() {
        guard let place else { return }
        changed(AnswerPaths(root: place.root, cwd: place.cwd, files: folders.values.reduce(into: []) { $0.formUnion($1.files) }))
    }
}

/// A tapped file of the chat text, relative to the root of its place.
struct FileJump: Identifiable, Hashable {
    let id = UUID()
    let path: String
    let row: Int?
}

extension ChatViewModel {
    var answerPlace: AnswerFiles.Place? {
        // On a machine its agent names the paths of the folder there; until that is read nothing is a link.
        if let base = machineBase {
            return machines?.chatMachine(chat.instance)?.copy.map { AnswerFiles.Place(apiBase: base, instance: chat.instance, root: $0.root, cwd: $0.root) }
        }
        guard let projectId = chat.projectId else {
            return AnswerFiles.Place(apiBase: "/api/workspaces/\(workspace.id)", instance: nil, root: workspace.path, cwd: workspace.path)
        }
        guard let project = workspace.projects.first(where: { $0.id == projectId }) else { return nil }
        return AnswerFiles.Place(apiBase: "/api/projects/\(projectId)", instance: ChatInstanceRules.binding(chat.instance).map { "\(projectId)/\($0)" },
                                 root: project.path, cwd: workspace.path)
    }

    /// The row is being drawn: find out which of its files are there. Not while it is still being written.
    func lookForFiles(in item: TimelineItem, again: Bool = false) {
        guard item.role == .assistant, !item.streaming, let place = answerPlace else { return }
        // Never within the drawing that asks.
        Task { answerFiles.look(item.answerText, at: place, again: again) }
    }
}

extension TimelineItem {
    var answerText: String { blocks.filter { $0.kind == .text }.map(\.text).joined(separator: "\n\n") }
}

// ── The sheet ───────────────────────────────────────────────────────────────

/// A file an answer named, read-only and at the line it named. Editing it is the Code tab's.
struct AnswerFileSheet: View {
    let client: APIClient
    let place: AnswerFiles.Place
    let jump: FileJump

    @Environment(\.dismiss) private var dismiss
    @State private var lines: [Substring]?
    @State private var error = ""
    @CbMetric(relativeTo: .footnote) private var numbersWidth: CGFloat = 36

    private var name: String { jump.path.split(separator: "/").last.map(String.init) ?? jump.path }
    private var row: Int? { jump.row.map { min($0, max(1, lines?.count ?? 1)) } }

    var body: some View {
        NavigationStack {
            Group {
                if let lines {
                    text(lines)
                } else if !error.isEmpty {
                    ContentUnavailableView {
                        Label(L("Could not open the file"), systemImage: "doc")
                    } description: {
                        Text(error)
                    } actions: {
                        Button(L("Try again")) { Task { await load() } }
                    }
                } else {
                    CbLoading(label: L("Loading…"))
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(CbColor.ground)
            .navigationTitle(name)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { SheetClose(identifier: "answer-file-close") { dismiss() } }
            .task { await load() }
        }
    }

    private func text(_ lines: [Substring]) -> some View {
        ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 0) {
                    Text(verbatim: jump.path)
                        .cbFont(12, design: .monospaced)
                        .foregroundStyle(.secondary)
                        .textSelection(.enabled)
                        .padding(.horizontal, 16)
                        .padding(.bottom, 8)
                        .accessibilityIdentifier("answer-file-path")
                    ForEach(lines.indices, id: \.self) { i in line(i + 1, lines[i]) }
                }
                .padding(.vertical, 8)
            }
            .onAppear { if let row { proxy.scrollTo(row - 1, anchor: .center) } }
        }
    }

    private func line(_ number: Int, _ text: Substring) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Text(verbatim: String(number))
                .foregroundStyle(.secondary.opacity(number == row ? 1 : 0.6))
                .frame(minWidth: numbersWidth, alignment: .trailing)
                .accessibilityHidden(true)
            // A line of a bundled file can be the whole file.
            Text(verbatim: text.isEmpty ? " " : String(text.prefix(2_000)))
                .textSelection(.enabled)
                .frame(maxWidth: .infinity, alignment: .leading)
                .cbIdentifier(number == row ? "answer-file-line" : nil)
        }
        .cbFont(12.5, design: .monospaced)
        .padding(.trailing, 12)
        .padding(.vertical, 1)
        .background(number == row ? Color.accentColor.opacity(0.18) : .clear)
    }

    private func load() async {
        error = ""
        do {
            let file: FileContent = try await client.get("\(place.apiBase)/files/read", query: [URLQueryItem(name: "path", value: jump.path)] + place.query)
            if file.binary {
                error = L("This file holds binary data and cannot be shown as text.")
            } else if let content = file.content, !file.tooLarge {
                lines = content.split(omittingEmptySubsequences: false, whereSeparator: \.isNewline)
            } else {
                error = L("File too large for the editor.")
            }
        } catch { self.error = error.localizedDescription }
    }
}
