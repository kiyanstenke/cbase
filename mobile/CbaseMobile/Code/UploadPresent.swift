import Foundation

// What an upload into a project folder would overwrite, asked about before anything is sent. The server writes what it is sent; which files are there
// it says in the list of a folder (`/files/tree`), and the web reads the same lists before its own question (web/src/lib/explorer-names.ts
// `existingFiles`, useExplorer.ts `performUpload`). Foundation only, no L(…): web/test/upload-present-ios.test.mjs compiles it and gives both the
// same cases.
enum UploadPresent {
    struct Entry: Sendable {
        let name: String
        let isFolder: Bool
    }
    enum Answer { case overwrite, skip, cancel }

    /// What of `rels` (paths below `dir`) is there already. Read are only folders that exist, each once; a folder where a file would go is none of
    /// them (the server refuses it). A folder that cannot be read throws: whether something would be overwritten is then unknown.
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
            var at: String? = dir
            for part in parts {
                guard let folder = at, try await entry(part, in: folder)?.isFolder == true else { at = nil; break }
                at = folder.isEmpty ? part : "\(folder)/\(part)"
            }
            if let at, let there = try await entry(name, in: at), !there.isFolder { out.append(rel) }
        }
        return out
    }

    /// What may be sent: everything where nothing is in the way, otherwise what the person says. nil: nothing at all.
    @MainActor
    static func allowed(in dir: String, _ rels: [String], entries: (String) async throws -> [Entry], ask: ([String]) async -> Answer) async throws -> Set<String>? {
        let present = try await files(in: dir, rels, entries: entries)
        guard !present.isEmpty else { return Set(rels) }
        switch await ask(present) {
        case .overwrite: return Set(rels)
        case .skip: return Set(rels).subtracting(present)
        case .cancel: return nil
        }
    }
}
