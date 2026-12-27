import Combine
import Foundation

// The board as a Markdown file, counterpart of `web/src/components/chat/BoardSave.tsx`: written by the server (`GET …/board/export`), put
// into the project and the instance the chat works in, or into the workspace of a chat without a project, by the routes of the Code tab.
// Never over a file that is there without a question, and never over one that changed or appeared since (`base`). ONE request writes it: a
// save that fails leaves nothing behind that looks like one. Where it cannot be written (too large for the route, a copy that stands still)
// the way out is the share sheet (`Chat/BoardSaveRow.swift`).
//
// No UIKit and no view: `web/test/board-ios-around.test.mjs` runs this file against the UI tests' fixture server.

struct BoardExport: Decodable, Equatable, Sendable {
    let name: String
    let markdown: String

    private enum CodingKeys: String, CodingKey { case name, markdown }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        name = try c.decode(String.self, forKey: .name)
        markdown = try c.decode(String.self, forKey: .markdown)
        guard !name.isEmpty else { throw DecodingError.dataCorruptedError(forKey: .name, in: c, debugDescription: "a file without a name") }
    }
}

/// Where the files of a chat lie.
struct BoardPlace: Equatable, Sendable {
    let apiBase: String
    /// The copy the chat works in, `nil` = the project itself.
    let copy: String?
    /// The project or the workspace by its name.
    let name: String
    private let instance: String?

    /// `binding`: `copy-<name>`, `nil` = main (`ChatInstanceRules.binding`); `machine-<copy>`: the folder of this chat on a connected machine, whose
    /// name is then `name`.
    init(workspaceId: String, projectId: String?, binding: String?, name: String, chatId: String? = nil) {
        self.name = name
        if let chatId, let binding, binding.hasPrefix("machine-") {
            apiBase = "/api/chats/\(chatId)/code"; copy = nil; instance = binding
            return
        }
        guard let projectId, !projectId.isEmpty else {
            apiBase = "/api/workspaces/\(workspaceId)"; copy = nil; instance = nil
            return
        }
        apiBase = "/api/projects/\(projectId)"
        copy = binding.map { $0.hasPrefix("copy-") ? String($0.dropFirst(5)) : $0 }
        instance = binding.map { "\(projectId)/\($0)" }
    }

    fileprivate var query: [URLQueryItem] { instance.map { [URLQueryItem(name: "instance", value: $0)] } ?? [] }

    /// Where the file lies now: a copy's files do not show in the project itself.
    func saved(_ file: String, _ t: BoardWords.T) -> String {
        copy.map { t("Saved as {name} in {place}, copy {copy}", ["name": file, "place": name, "copy": $0]) } ?? t("Saved as {name} in {place}", ["name": file, "place": name])
    }
}

enum BoardFile {
    /// `base` for "there is no such file": it arises with this write or not at all (server files.js `NO_FILE`).
    private static let noFile = "none"

    static func export(of chatId: String, _ client: APIClient) async throws -> BoardExport { try await client.get("/api/chats/\(chatId)/board/export") }

    /// → whether it lies there now; false: the person did not want to replace what is there. Changed again between the question and the
    /// write, what stands there now is a new question.
    static func write(_ text: String, to path: String, in place: BoardPlace, _ client: APIClient, replace: () async -> Bool) async throws -> Bool {
        struct There: Decodable { let content: String?, sha: String? }
        struct Body: Encodable { let path, content: String; let base: String? }
        struct Answer: Decodable {}
        var appeared = false
        while true {
            var there: There?
            do { there = try await client.get("\(place.apiBase)/files/read", query: [URLQueryItem(name: "path", value: path)] + place.query) } catch let e as APIError where e.status == 400 && e.message.contains("ENOENT") {}
            if let there {
                if there.content == text { return true }
                guard await replace() else { return false }
            }
            do {
                let _: Answer = try await client.put("\(place.apiBase)/files/write", query: place.query, body: Body(path: path, content: text, base: there.map(\.sha) ?? noFile))
                return true
            } catch let e as APIError where e.status == 409 && e.code == "CHANGED" && (there != nil || !appeared) {
                // One that came into being meanwhile is read and asked about, too; one that can't be read is no reason to try forever.
                appeared = there == nil
            }
        }
    }

    /// Two boards of one name do not write over each other: the later one gets a number.
    static func free(_ name: String, taken: some Collection<String>) -> String {
        guard taken.contains(name) else { return name }
        let stem = name.hasSuffix(".md") ? String(name.dropLast(3)) : name, end = name.hasSuffix(".md") ? ".md" : ""
        return (2...).lazy.map { "\(stem)-\($0)\(end)" }.first { !taken.contains($0) } ?? name
    }
}

/// Saving ONE board, as its row shows it.
@MainActor
final class BoardSaving: ObservableObject {
    @Published private(set) var busy = false
    /// Where it lies.
    @Published private(set) var saved = ""
    @Published private(set) var error = ""
    /// The board as a file of this device, after it could not be written on the server.
    @Published private(set) var file: URL?
    /// The name of a file that is there: to be replaced?
    @Published private(set) var asked: String?
    private var answer: CheckedContinuation<Bool, Never>?
    /// The row is on the screen: without it nobody can answer.
    private var shown = true

    /// `name`: what the file is to be called, given the server's name.
    func run(_ chatId: String, in place: BoardPlace, _ client: APIClient, name: (String) -> String = { $0 }) async {
        guard !busy else { return }
        busy = true
        defer { busy = false }
        (saved, error, file) = ("", "", nil)
        var export: BoardExport?, path = ""
        do {
            let read = try await BoardFile.export(of: chatId, client)
            export = read
            path = name(read.name)
            if try await BoardFile.write(read.markdown, to: path, in: place, client, replace: { await self.ask(path) }) { saved = place.saved(path) { L($0, $1) } }
        } catch is CancellationError {
        } catch {
            self.error = error.localizedDescription
            file = export.flatMap { Self.local($0.markdown, path) }
        }
    }

    private func ask(_ path: String) async -> Bool {
        guard shown else { return false }
        return await withCheckedContinuation { answer = $0; asked = path }
    }
    /// Also when the question goes without an answer: false.
    func reply(_ replace: Bool) {
        asked = nil
        answer?.resume(returning: replace)
        answer = nil
    }

    func shows(_ on: Bool) {
        shown = on
        if !on { reply(false) }
    }

    private static func local(_ text: String, _ name: String) -> URL? {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent("board-\(UUID().uuidString)", isDirectory: true)
        let file = folder.appendingPathComponent(name)
        do {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            try Data(text.utf8).write(to: file)
            return file
        } catch { return nil }
    }
}
