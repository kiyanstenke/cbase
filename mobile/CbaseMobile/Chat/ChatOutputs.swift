// Outputs visible: the output location of a chat in the artifacts sheet — the "Outputs" row at the
// very top, behind it one level per folder (navigation, not sheets) — read only. Newest first (a
// folder by its most recent file), `agents/` and `workflows/` at the very bottom under "Internal"
// (the `internal` field comes from the server). Image and Markdown as preview, other text up to
// 1 MiB as source, everything else download + share. Routes as on the web: `GET /api/chats/:id/outputs`,
// `GET /api/chats/:id/outputs/file?path=…[&inline=1]` and a folder as ZIP `GET /api/chats/:id/outputs/folder?path=…`
// (server chats/outputs-routes.js). A PDF shows in PDFKit; an office document (slides, text, spreadsheet) too, as the PDF the
// server converts it to (`GET …/outputs/preview?path=…`, chats/office-preview.js).
// A path into the output location in the chat text (Chat/OutputPaths.swift) opens here too: `OutputJumpView`.
import PDFKit
import SwiftUI
import UIKit

struct OutputEntry: Codable, Hashable, Identifiable, Sendable {
    enum CodingKeys: String, CodingKey { case path, size, changed, isInternal = "internal" }
    let path: String
    let size: Int
    let changed: Double
    /// `internal` on the wire (a reserved word in Swift).
    let isInternal: Bool
    var id: String { path }
    var name: String { path.split(separator: "/").last.map(String.init) ?? path }
}

struct OutputsList: Codable, Sendable {
    let roots: [String]
    let entries: [OutputEntry]
    let total: Int
    let clipped: Bool
    let max: Int
}

/// German "Ausgaben" already stands for COSTS ("Spend") — the context suffix keeps the files meaning apart.
private var outputsName: String { L("Outputs##files") }
private let previewMax = 1 << 20

/// The kind of a file by its extension — the text kinds are the viewer's (FileViewer), plus an SVG's source.
private typealias OutputKind = (image: Bool, markdown: Bool, text: Bool, pdf: Bool, office: Bool)

/// Office documents the server shows as PDF — the office kind of server runtime/file-kinds.js (web/test/file-kinds.test.mjs).
let officeExtensions = ["pptx", "ppt", "pps", "ppsx", "odp", "key", "docx", "doc", "odt", "rtf", "xlsx", "xls", "ods"]

private func outputKind(_ name: String) -> OutputKind {
    let ext = (name as NSString).pathExtension.lowercased()
    let image = ["png", "jpg", "jpeg", "gif", "webp"].contains(ext)
    return (image, FileViewer.live(name), FileViewer.draws(name) || ext == "svg", ext == "pdf", officeExtensions.contains(ext))
}

/// The text of a file, or nil: UTF-16 by its byte order mark, otherwise a NUL byte means no text, whatever the name says (the rule of
/// server runtime/file-kinds.js `textBytes`).
private func readableText(_ data: Data) -> String? {
    if data.starts(with: [0xFF, 0xFE]) || data.starts(with: [0xFE, 0xFF]) {
        guard let text = String(data: data, encoding: .utf16), !text.contains("\0") else { return nil }
        return text
    }
    return data.contains(0) ? nil : String(decoding: data, as: UTF8.self)
}

/// A PDF document, scrolled and zoomed by PDFKit itself.
private struct PDFDocumentView: UIViewRepresentable {
    let document: PDFDocument
    func makeUIView(context: Context) -> PDFView {
        let view = PDFView()
        view.autoScales = true
        view.displayMode = .singlePageContinuous
        view.backgroundColor = .clear
        view.document = document
        return view
    }
    func updateUIView(_ view: PDFView, context: Context) {
        if view.document !== document { view.document = document }
    }
}

/// A tapped path of the chat text, relative to the output location ("" = the location itself).
struct OutputJump: Identifiable, Hashable {
    let id = UUID()
    let path: String
}

extension ChatViewModel {
    func loadOutputs() async throws -> OutputsList {
        let list: OutputsList = try await client.get("/api/chats/\(chat.id)/outputs")
        let paths = OutputPaths(roots: list.roots, files: list.entries.map(\.path))
        if paths != outputPaths { outputPaths = paths }
        return list
    }

    /// For the links in the chat text: on opening the chat and after a run (new folders). Without the list a path stays text —
    /// nothing to report.
    func loadOutputPaths() async {
        guard !isDraft else { return }
        _ = try? await loadOutputs()
    }

    /// A file of the outputs by its path (an image of a document, a linked file).
    func outputSiblingData(_ path: String) async throws -> Data {
        try await client.data(
            "/api/chats/\(chat.id)/outputs/file",
            query: [URLQueryItem(name: "path", value: path), URLQueryItem(name: "inline", value: "1")]
        )
    }

    func outputData(_ entry: OutputEntry) async throws -> Data {
        try await client.data(
            "/api/chats/\(chat.id)/outputs/file",
            query: [URLQueryItem(name: "path", value: entry.path), URLQueryItem(name: "inline", value: "1")]
        )
    }

    /// An office document as PDF, converted by the server on first open.
    func outputPreviewPDF(_ entry: OutputEntry) async throws -> Data {
        try await client.data(
            "/api/chats/\(chat.id)/outputs/preview",
            query: [URLQueryItem(name: "path", value: entry.path)]
        )
    }

    func loadOutputDown(_ entry: OutputEntry) async throws -> URL {
        try await client.downloadToTemporaryFile(
            "/api/chats/\(chat.id)/outputs/file",
            query: [URLQueryItem(name: "path", value: entry.path)],
            fallbackName: entry.name
        )
    }

    /// A folder as ZIP into a temporary file (for ShareLink); `path` "" = the whole output location.
    func loadOutputFolderZip(_ path: String) async throws -> URL {
        try await client.downloadToTemporaryFile(
            "/api/chats/\(chat.id)/outputs/folder",
            query: [URLQueryItem(name: "path", value: path)],
            fallbackName: "\(path.isEmpty ? "outputs" : (path.split(separator: "/").last.map(String.init) ?? "outputs")).zip"
        )
    }
}

/// One level of the tree: folders (with count and latest state) and files, newest first.
private enum OutputsNode: Identifiable {
    case folder(name: String, path: String, entries: [OutputEntry])
    case file(OutputEntry)
    case internalFiles([OutputEntry])

    var id: String {
        switch self {
        case .folder(_, let path, _): return "o:\(path)"
        case .file(let e): return "d:\(e.path)"
        case .internalFiles: return "internal"
        }
    }
    var lastChanged: Double {
        switch self {
        case .folder(_, _, let es), .internalFiles(let es): return es.map(\.changed).max() ?? 0
        case .file(let e): return e.changed
        }
    }
}

/// The nodes under `front` (path ending in `/`, "" = top). `withInternal`: at the top the internal entries under ONE node.
private func outputsLevel(_ entries: [OutputEntry], front: String, withInternal: Bool) -> [OutputsNode] {
    let visible = withInternal ? entries.filter { !$0.isInternal } : entries
    var folder: [String: [OutputEntry]] = [:]
    var node: [OutputsNode] = []
    for e in visible where e.path.hasPrefix(front) {
        let rest = String(e.path.dropFirst(front.count))
        if let i = rest.firstIndex(of: "/") {
            folder[String(rest[..<i]), default: []].append(e)
        } else {
            node.append(.file(e))
        }
    }
    for (name, es) in folder { node.append(.folder(name: name, path: front + name + "/", entries: es)) }
    node.sort { $0.lastChanged != $1.lastChanged ? $0.lastChanged > $1.lastChanged : $0.id < $1.id }
    let internalEntries = entries.filter(\.isInternal)
    if withInternal && !internalEntries.isEmpty { node.append(.internalFiles(internalEntries)) }
    return node
}

/// The "Outputs" row in the artifacts sheet.
struct OutputsEntryPoint: View {
    @ObservedObject var model: ChatViewModel

    var body: some View {
        NavigationLink {
            OutputsRoot(model: model)
        } label: {
            HStack(spacing: 9) {
                Image(systemName: "tray.and.arrow.down.fill")
                    .font(.symbol(13, weight: .semibold))
                    .foregroundStyle(.tint)
                    .frame(width: 22)
                VStack(alignment: .leading, spacing: 2) {
                    Text(outputsName).cbFont(15, weight: .semibold)
                    Text(L("What this chat's agents left for you — reports, screenshots, files. Read only."))
                        .font(.caption2)
                        .foregroundStyle(.secondary)
                        .lineLimit(2)
                }
            }
        }
        .disabled(model.isDraft)
        .accessibilityIdentifier("outputs-entry-point")
    }
}

/// The list of the outputs while a page of them is on screen: every page follows it itself, because the page below a pushed one stands
/// still. An open file or folder is thus the current one, not the one of the moment it was opened.
@MainActor
final class OutputsFeed: ObservableObject {
    @Published private(set) var list: OutputsList?
    @Published private(set) var error = ""
    /// Counts the answers: the state of a file the list does not carry.
    @Published private(set) var round = 0

    func load(_ model: ChatViewModel) async {
        do {
            list = try await model.loadOutputs()
            error = ""
            round += 1
        } catch {
            if Task.isCancelled { return }
            self.error = error.localizedDescription
        }
    }

    /// On opening the page and every 10 s while it stands (the task ends with it).
    func follow(_ model: ChatViewModel) async {
        while !Task.isCancelled {
            await load(model)
            try? await Task.sleep(nanoseconds: 10_000_000_000)
        }
    }

    func entry(_ path: String) -> OutputEntry? { list?.entries.first { $0.path == path } }
}

/// The state of an output file: as listed, or, for one the list does not carry (older than it reaches), only of this answer.
private enum OutputState: Equatable {
    case listed(OutputEntry)
    case unlisted(round: Int)
}

/// The top level (pulling reloads).
private struct OutputsRoot: View {
    @ObservedObject var model: ChatViewModel
    @StateObject private var feed = OutputsFeed()

    var body: some View {
        Group {
            if feed.list != nil {
                OutputsLevelView(model: model, feed: feed, title: outputsName, level: .top, zipPath: "")
                    .cbRefreshable { await feed.load(model) }
            } else if !feed.error.isEmpty {
                ContentUnavailableView(outputsName, systemImage: "exclamationmark.triangle",
                                       description: Text(L("Outputs could not be loaded: {error}", ["error": feed.error])))
            } else {
                ProgressView()
            }
        }
        .navigationTitle(outputsName)
        .navigationBarTitleDisplayMode(.inline)
        .task { if feed.list == nil { await feed.load(model) } }
    }
}

/// Where a path of the chat text leads: the file, or the level of its folder. The list is read fresh — the file may be newer than
/// the one the links were made from.
struct OutputJumpView: View {
    @ObservedObject var model: ChatViewModel
    let path: String
    @StateObject private var feed = OutputsFeed()

    var body: some View {
        Group {
            if let list = feed.list {
                switch OutputPaths.target(path, files: Set(list.entries.map(\.path))) {
                case .file(let file):
                    // Not listed but the list is clipped: older than it reaches, the file itself can still be read.
                    if feed.entry(file) != nil || list.clipped {
                        OutputFileView(model: model, feed: feed, path: file)
                    } else {
                        ContentUnavailableView(L("Could not open the file"), systemImage: "doc", description: Text(L("This file is no longer in the outputs.")))
                    }
                case .folder(let folder, _):
                    OutputsLevelView(model: model, feed: feed, title: folder.split(separator: "/").last.map(String.init) ?? outputsName,
                                     level: folder.isEmpty ? .top : .folder(folder + "/"), zipPath: folder)
                }
            } else if !feed.error.isEmpty {
                ContentUnavailableView(outputsName, systemImage: "exclamationmark.triangle",
                                       description: Text(L("Outputs could not be loaded: {error}", ["error": feed.error])))
            } else {
                ProgressView()
            }
        }
        .task { if feed.list == nil { await feed.load(model) } }
    }
}

private struct OutputsLevelView: View {
    enum Level: Hashable { case top, internalFiles, folder(String) }

    @ObservedObject var model: ChatViewModel
    @ObservedObject var feed: OutputsFeed
    let title: String
    let level: Level
    /// The folder this level shows, for the ZIP download ("" = the whole location); `nil` for the virtual "Internal" level.
    var zipPath: String?

    private var entries: [OutputEntry] {
        let all = feed.list?.entries ?? []
        return switch level {
        case .top: all
        case .internalFiles: all.filter(\.isInternal)
        case .folder(let front): all.filter { $0.path.hasPrefix(front) }
        }
    }

    var body: some View {
        if let zipPath, !entries.isEmpty {
            page.modifier(FileDownload(state: entries, label: L("Download as ZIP"), id: "outputs-zip") { try await model.loadOutputFolderZip(zipPath) })
        } else {
            page
        }
    }

    private var page: some View {
        let front: String = if case .folder(let path) = level { path } else { "" }
        let node = outputsLevel(entries, front: front, withInternal: level == .top)
        return listing(node)
            .listStyle(.plain)
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .task { await feed.follow(model) }
    }

    private func listing(_ node: [OutputsNode]) -> some View {
        CbList {
            if node.isEmpty {
                Text(L("Nothing here yet.")).foregroundStyle(.secondary)
            }
            ForEach(node) { k in
                switch k {
                case .folder(let name, let path, let es):
                    NavigationLink {
                        OutputsLevelView(model: model, feed: feed, title: name, level: .folder(path), zipPath: String(path.dropLast()))
                    } label: { folderRow(name: name, count: es.count, isInternal: false) }
                    .accessibilityIdentifier("outputs-folder-\(name)")
                case .internalFiles(let es):
                    NavigationLink {
                        OutputsLevelView(model: model, feed: feed, title: L("Internal"), level: .internalFiles)
                    } label: { folderRow(name: L("Internal"), count: es.count, isInternal: true) }
                    .accessibilityIdentifier("outputs-internal")
                case .file(let e):
                    NavigationLink {
                        OutputFileView(model: model, feed: feed, path: e.path)
                    } label: {
                        HStack(spacing: 9) {
                            Image(systemName: outputKind(e.name).image ? "photo" : "doc.text")
                                .foregroundStyle(.secondary)
                                .frame(width: 22)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(e.name)
                                    .font(.system(.subheadline, design: .monospaced, weight: .medium))
                                    .lineLimit(1)
                                Text(ByteCountFormatter.string(fromByteCount: Int64(e.size), countStyle: .file) + " · "
                                     + Date(timeIntervalSince1970: e.changed / 1000).formatted(.dateTime.locale(Loc.locale)))
                                    .font(.caption2)
                                    .foregroundStyle(.secondary)
                            }
                        }
                    }
                    .accessibilityIdentifier("outputs-file-\(e.name)")
                }
            }
            if level == .top, let list = feed.list, list.clipped {
                Text(L("Newest {n} of {total} files — older ones are not listed.", ["n": list.entries.count, "total": list.total]))
                    .font(.caption)
                    .foregroundStyle(.secondary)
            }
        }
    }

    private func folderRow(name: String, count: Int, isInternal: Bool) -> some View {
        HStack(spacing: 9) {
            Image(systemName: "folder.fill")
                .font(.symbol(13, weight: .semibold))
                .foregroundStyle(isInternal ? AnyShapeStyle(.secondary) : AnyShapeStyle(.tint))
                .frame(width: 22)
            Text(name)
                .cbFont(15, weight: isInternal ? .regular : .semibold)
                .foregroundStyle(isInternal ? .secondary : .primary)
                .lineLimit(1)
            Spacer(minLength: 6)
            Text("\(count)")
                .cbFont(11, weight: .medium)
                .monospacedDigit()
                .foregroundStyle(.secondary)
        }
    }
}

/// One file: image, Markdown/plain text, other text as source (up to 1 MiB) — otherwise download + share.
/// The log file of a monitor also opens here (Chat/ChatMonitors.swift, card under Background Tasks).
struct OutputFileView: View {
    @ObservedObject var model: ChatViewModel
    @ObservedObject var feed: OutputsFeed
    let path: String
    /// As the list has it now; a file it does not carry (yet) is only its path.
    private var entry: OutputEntry { feed.entry(path) ?? OutputEntry(path: path, size: 0, changed: 0, isInternal: false) }
    private var state: OutputState { feed.entry(path).map(OutputState.listed) ?? .unlisted(round: feed.round) }
    @State private var image: UIImage?
    @State private var text: String?
    @State private var pdf: PDFDocument?
    @State private var loading = true
    @State private var error = ""

    var body: some View {
        let kind = outputKind(entry.name)
        Group {
            if loading {
                if kind.office {
                    ProgressView(L("Converting for the preview…"))
                } else {
                    ProgressView()
                }
            } else if let pdf {
                PDFDocumentView(document: pdf).ignoresSafeArea(edges: .bottom)
            } else if let image {
                ScrollView([.horizontal, .vertical]) {
                    Image(uiImage: image).resizable().scaledToFit().padding()
                }
            } else if let text, FileViewer.available, FileViewer.draws(entry.path) {
                // The web viewer (spec "Datei-Viewer" step 3): Markdown, code, tables, trees, HTML — read only.
                FileViewerScreen(path: entry.path, name: entry.name, text: text) { p in try await model.outputSiblingData(p) }
            } else if let text {
                ScrollView {
                    if kind.markdown {
                        MarkdownView(source: text).padding()
                    } else {
                        Text(text)
                            .cbFont(13, design: .monospaced)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .textSelection(.enabled)
                            .padding()
                    }
                }
            } else {
                NoPreview(symbol: "doc", error: error) { Task { await load(kind) } }
            }
        }
        .navigationTitle(entry.name)
        .navigationBarTitleDisplayMode(.inline)
        .modifier(FileDownload(state: state) { try await model.loadOutputDown(entry) })
        .task { await feed.follow(model) }
        .task(id: entry) { await load(kind) }
    }

    private func load(_ kind: OutputKind) async {
        // Shown already: the new state replaces it in place, without a spinner in between.
        loading = image == nil && text == nil && pdf == nil
        error = ""
        defer { if !Task.isCancelled { loading = false } }
        if kind.pdf || kind.office {
            do {
                let data = kind.office ? try await model.outputPreviewPDF(entry) : try await model.outputData(entry)
                pdf = PDFDocument(data: data)
                if pdf == nil { error = L("The document could not be converted.") }
                return
            } catch let refused as APIError where refused.status == 415 && entry.name.lowercased().hasSuffix(".key") && entry.size <= previewMax {
                // The server looked into it: no Keynote document but a private key — read as text below.
            } catch {
                if Task.isCancelled { return }
                self.error = error.localizedDescription
                return
            }
        }
        guard kind.image || kind.office || (kind.text && entry.size <= previewMax) else { return }
        do {
            let data = try await model.outputData(entry)
            if kind.image { image = UIImage(data: data) }
            else if let read = readableText(data) { text = read }
            else { error = L("This file holds binary data and cannot be shown as text.") }
        } catch {
            if Task.isCancelled { return }
            self.error = error.localizedDescription
        }
    }
}
