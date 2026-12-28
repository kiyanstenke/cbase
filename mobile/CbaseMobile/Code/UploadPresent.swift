import Foundation

// What an upload into a project folder would overwrite, asked about before anything is sent. The server says which files are there (`POST
// /files/present`, server/backend/electron/server/files.js `filesPresent`); the web asks the same. A server that is older than this route only has
// the list of a folder (`/files/tree`), and that hides `.git`: there everything of a `.git` in a folder that exists counts as present, so that
// "Skip" never overwrites what the question could not know. Foundation only, no L(…): web/test/upload-present-ios.test.mjs compiles it.
enum UploadPresent {
    struct Entry: Sendable {
        let name: String
        let isFolder: Bool
    }
    enum Answer { case overwrite, skip, cancel }
    /// So many paths at once: the body of a request has a limit.
    static let asked = 5000

    /// Where a file below a chosen folder lies in it, "/" between the parts; nil: not below it. iOS names one place as /var/… and as /private/var/…,
    /// so both are resolved the same way and compared part by part.
    static func relative(_ child: URL, below folder: URL) -> String? {
        let top = folder.resolvingSymlinksInPath().pathComponents, all = child.resolvingSymlinksInPath().pathComponents
        guard all.count > top.count, Array(all.prefix(top.count)) == top else { return nil }
        return all.dropFirst(top.count).joined(separator: "/")
    }

    /// What of `rels` (paths below `dir`) is there already, from an older server's lists. Read are only folders that exist, each once; a folder where
    /// a file would go is none of them (the server refuses it). A folder that cannot be read throws: whether something would be overwritten is then
    /// unknown.
    @MainActor
    static func files(in dir: String, _ rels: [String], entries: (String) async throws -> [Entry]) async throws -> [String] {
        var read: [String: [Entry]] = [:]
        func entry(_ name: String, in folder: String) async throws -> Entry? {
            if read[folder] == nil { read[folder] = try await entries(folder) }
            return read[folder]?.first { $0.name == name }
        }
        var out: [String] = []
        for rel in rels {
            var parts = rel.components(separatedBy: "/")
            let name = parts.removeLast()
            var at: String? = dir, hidden = false
            for part in parts {
                if part == ".git" { hidden = true; break }
                guard let folder = at, try await entry(part, in: folder)?.isFolder == true else { at = nil; break }
                at = folder.isEmpty ? part : "\(folder)/\(part)"
            }
            guard let at else { continue }
            if hidden || name == ".git" { out.append(rel) } else if let there = try await entry(name, in: at), !there.isFolder { out.append(rel) }
        }
        return out
    }

    /// What may be sent: everything where nothing is in the way, otherwise what the person says. nil: nothing at all. `present`: the server's
    /// answer, nil from one that does not know the question.
    @MainActor
    static func allowed(in dir: String, _ rels: [String], present: ([String]) async throws -> [String]?, entries: (String) async throws -> [Entry],
                        ask: ([String]) async -> Answer) async throws -> Set<String>? {
        var there: [String] = []
        for start in stride(from: 0, to: rels.count, by: asked) {
            guard let some = try await present(Array(rels[start..<min(start + asked, rels.count)])) else {
                there = try await files(in: dir, rels, entries: entries)
                break
            }
            there += some
        }
        guard !there.isEmpty else { return Set(rels) }
        switch await ask(there) {
        case .overwrite: return Set(rels)
        case .skip: return Set(rels).subtracting(there)
        case .cancel: return nil
        }
    }
}
