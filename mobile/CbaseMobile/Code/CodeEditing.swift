import Foundation

// The open file of the Code tab and the unsaved texts of all files — the rules behind CodePane.swift, without view and network
// (Foundation only, no L(…): web/test/editor-drafts-ios.test.mjs compiles this file and drives it with answers that come late).
//
// - A text belongs to its FILE (server, project or workspace route, instance, path), not to the view. What is unsaved stands in
//   `CodeDrafts` as it is typed: opening another file, changing project or instance and a restart of the app lose nothing, and coming
//   back to the file shows it again. `EditedFile` carries its path, and whatever arrives late (an answer, a last keystroke of the
//   editor that is going) counts only for the file it was meant for.
// - A save names the state it started from (`base`, the checksum of /files/read). Has the file changed or gone since, nothing is
//   written; `inquiry` stands and the human chooses: read the other version, take it, or keep the own text.
// - Line endings as on the web (web/src/lib/file-status.ts): "\n" in the editor, the file's own on the way out. In a file with mixed ones
//   the server gives every line nobody touched its own back (server runtime/text-bytes.js `keepLineEndings`).
// - A file that is not UTF-8 is `locked`: its text carries replacement characters and the server refuses to write it. An unsaved text
//   remembered for such a file becomes the choice.
// - Texts are compared by their bytes (Kit/FileText.swift): replacing a decomposed letter by the composed one is a change.

/// An unsaved text: what was typed, and the state of the file it was typed on.
struct CodeDraft: Codable, Equatable {
    var content: String
    var base: String
    var sha: String?

    static func == (a: Self, b: Self) -> Bool { a.sha == b.sha && a.content.sameText(as: b.content) && a.base.sameText(as: b.base) }
}

struct EditedFile: Equatable {
    /// What waits for the choice: the file has another text by now, or it is gone.
    enum Inquiry: Equatable {
        case changed(text: String, sha: String?, crlf: Bool, locked: Bool = false)
        case deleted

        static func == (a: Self, b: Self) -> Bool {
            switch (a, b) {
            case (.changed(let t1, let s1, let c1, let l1), .changed(let t2, let s2, let c2, let l2)):
                return s1 == s2 && c1 == c2 && l1 == l2 && t1.sameText(as: t2)
            case (.deleted, .deleted): return true
            default: return false
            }
        }
    }

    static func == (a: Self, b: Self) -> Bool {
        a.path == b.path && a.sha == b.sha && a.crlf == b.crlf && a.locked == b.locked && a.inquiry == b.inquiry
            && a.text.sameText(as: b.text) && a.saved.sameText(as: b.saved)
    }

    let path: String
    var text: String
    /// The file's text `text` is based on, and its checksum.
    private(set) var saved: String
    private(set) var sha: String?
    private(set) var crlf: Bool
    /// Read-only: the file is not UTF-8.
    private(set) var locked = false
    private(set) var inquiry: Inquiry?

    var dirty: Bool { !text.sameText(as: saved) }
    /// The unsaved text to remember — nil when there is none.
    var draft: CodeDraft? { dirty || inquiry != nil ? CodeDraft(content: text, base: saved, sha: sha) : nil }
    /// The text as it goes to disk.
    var outgoing: String { crlf ? Self.norm(text).replacingOccurrences(of: "\n", with: "\r\n") : text }

    static func norm(_ text: String) -> String {
        text.replacingOccurrences(of: "\r\n", with: "\n").replacingOccurrences(of: "\r", with: "\n")
    }
    /// The file's line ending is that of the majority, on a tie CRLF.
    static func hasCRLF(_ text: String) -> Bool {
        // By bytes: in Swift "\r\n" is ONE character.
        var crlf = 0, lf = 0, last: UInt8 = 0
        for byte in text.utf8 {
            if byte == 10 { if last == 13 { crlf += 1 } else { lf += 1 } }
            last = byte
        }
        return crlf > 0 && crlf >= lf
    }

    /// The file as just read, with its remembered draft: still based on this text it is simply unsaved, else the choice stands.
    init(path: String, content: String, sha: String?, notUtf8: Bool = false, draft: CodeDraft?) {
        let disk = Self.norm(content)
        self.path = path
        crlf = Self.hasCRLF(content)
        text = draft?.content ?? disk
        saved = disk
        self.sha = sha
        if let draft, !draft.content.sameText(as: disk), !draft.base.sameText(as: disk) || notUtf8 {
            saved = draft.base
            self.sha = draft.sha
            inquiry = .changed(text: disk, sha: sha, crlf: crlf, locked: notUtf8)
        } else {
            locked = notUtf8
        }
    }

    /// The file is gone, its unsaved text is not.
    init(missing path: String, draft: CodeDraft) {
        self.path = path
        text = draft.content
        saved = draft.base
        sha = draft.sha
        crlf = false
        inquiry = .deleted
    }

    /// Saved is what was SENT; what was typed meanwhile stays unsaved.
    mutating func wrote(_ sent: String, sha: String?) {
        saved = sent
        self.sha = sha
        inquiry = nil
    }

    /// The save was refused: what stands there now. The very text typed here is no question.
    mutating func found(_ content: String, sha: String?, notUtf8: Bool = false) {
        let disk = Self.norm(content)
        if disk.sameText(as: text) { saved = disk; self.sha = sha; crlf = Self.hasCRLF(content); locked = notUtf8; inquiry = nil }
        else { inquiry = .changed(text: disk, sha: sha, crlf: Self.hasCRLF(content), locked: notUtf8) }
    }
    mutating func foundGone() { inquiry = .deleted }

    /// "Reload": the other version instead of the own text.
    mutating func takeTheirs() {
        guard case .changed(let theirs, let sha, let crlf, let locked) = inquiry else { return }
        text = theirs
        self.locked = locked
        saved = theirs
        self.sha = sha
        self.crlf = crlf
        inquiry = nil
    }

    /// "Keep mine": the own text, now ON the version just seen (a still newer one is asked about again); a deleted file is created anew.
    mutating func keepMine() {
        switch inquiry {
        case .changed(let theirs, let sha, let crlf, _):
            saved = theirs
            self.sha = sha
            self.crlf = crlf
        case .deleted:
            saved = ""
            sha = nil
        case nil:
            return
        }
        inquiry = nil
    }
}

/// The unsaved texts of all files on this device, in memory and in ONE file (`write()`: a second after typing and when the app leaves the
/// foreground, AppShell).
@MainActor
final class CodeDrafts {
    /// Where a file lives: the server and the account, the route (project or workspace) and the instance (nil = main).
    struct Scope: Equatable {
        let server: String
        let apiBase: String
        let instance: String?
        fileprivate var prefix: String { [server, apiBase, instance ?? "", ""].joined(separator: "\n") }
    }

    private var drafts: [String: CodeDraft]
    private let file: URL?
    private var unwritten = false { didSet { if unwritten { writeSoon() } } }
    private var writing: Task<Void, Never>?
    /// Routes of deleted workspaces and projects: also what an editor that is going still types is kept for none of them.
    private var gone: Set<String> = []

    /// `file` nil: memory only.
    init(file: URL?) {
        self.file = file
        drafts = file.flatMap { try? Data(contentsOf: $0) }.flatMap { try? JSONDecoder().decode([String: CodeDraft].self, from: $0) } ?? [:]
    }

    subscript(scope: Scope, path: String) -> CodeDraft? {
        get { drafts[scope.prefix + path] }
        set {
            guard drafts[scope.prefix + path] != newValue, newValue == nil || !gone.contains(scope.apiBase) else { return }
            drafts[scope.prefix + path] = newValue
            unwritten = true
        }
    }

    func paths(_ scope: Scope) -> Set<String> {
        Set(drafts.keys.filter { $0.hasPrefix(scope.prefix) }.map { String($0.dropFirst(scope.prefix.count)) })
    }

    /// `path` itself or something below it.
    nonisolated static func covers(_ path: String, _ other: String) -> Bool { other == path || other.hasPrefix(path + "/") }

    /// Files of the scope got another place: `newPath` answers it, nil = this one did not move. All at once (two can swap places).
    func move(_ scope: Scope, _ newPath: (String) -> String?) {
        var moved: [String: CodeDraft] = [:]
        for old in paths(scope) {
            guard let fresh = newPath(old), fresh != old else { continue }
            moved[scope.prefix + fresh] = drafts.removeValue(forKey: scope.prefix + old)
        }
        guard !moved.isEmpty else { return }
        drafts.merge(moved) { _, fresh in fresh }
        unwritten = true
    }

    /// The file or folder was deleted by hand.
    func remove(_ scope: Scope, under path: String) {
        for p in paths(scope) where Self.covers(path, p) { self[scope, p] = nil }
    }

    /// These workspaces and projects are deleted, on whatever instance.
    func forget(_ apiBases: [String]) {
        gone.formUnion(apiBases)
        let old = drafts.keys.filter { key in
            let parts = key.split(separator: "\n", omittingEmptySubsequences: false)
            return parts.contains { gone.contains(String($0)) }
        }
        guard !old.isEmpty else { return }
        for key in old { drafts[key] = nil }
        unwritten = true
    }

    /// A save arrived for a file that is no longer open: its draft is done, or what was typed after it is based on it.
    func wrote(_ scope: Scope, _ path: String, sent: String, sha: String?) {
        guard let d = self[scope, path] else { return }
        self[scope, path] = d.content.sameText(as: sent) ? nil : CodeDraft(content: d.content, base: sent, sha: sha)
    }

    private func writeSoon() {
        writing?.cancel()
        writing = Task { [weak self] in
            try? await Task.sleep(for: .seconds(1))
            if !Task.isCancelled { self?.write() }
        }
    }

    func write() {
        guard unwritten, let file, let data = try? JSONEncoder().encode(drafts) else { return }
        try? FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        #if os(iOS)
        let options: Data.WritingOptions = [.atomic, .completeFileProtectionUntilFirstUserAuthentication]
        #else
        let options: Data.WritingOptions = [.atomic]
        #endif
        if (try? data.write(to: file, options: options)) != nil { unwritten = false }
    }
}

/// The ONE open file: loading, typing, saving. The network comes in as `read` and `write` (CodeBrowserModel).
@MainActor
final class CodeEditing {
    enum LoadState: Equatable {
        case none
        case loading
        case text
        case tooLarge
        case binary
        case image(bytes: Int)
    }

    /// What /files/read says.
    enum Reading {
        case text(String, sha: String?, notUtf8: Bool = false)
        case tooLarge
        case binary
        case image(bytes: Int)
        case missing
    }

    /// /files/read of a file that does not exist: 400 with the text of `stat` — the same rule as `isMissing` in web lib/file-status.ts.
    nonisolated static func isMissing(status: Int, message: String) -> Bool { status == 400 && message.contains("ENOENT") }

    /// The file is no longer the one the save started from (409 `CHANGED`).
    struct Changed: Error {}
    /// There is no such file, and nothing unsaved of it.
    struct Missing: Error {}

    struct Status: Equatable {
        var path: String?
        var state: LoadState = .none
        var file: EditedFile?
        var saving = false
        /// A taken-over layout deleted the open file — the text stays visible, saving is blocked (otherwise `files/write` would
        /// silently recreate the old location).
        var deleted = false
        /// The files of the scope with unsaved text.
        var unsaved: Set<String>
    }

    private(set) var status: Status { willSet { if newValue != status { willChange() } } }
    var willChange: () -> Void = {}
    private let scope: CodeDrafts.Scope
    private let drafts: CodeDrafts
    private let read: (String) async throws -> Reading
    private let write: (_ path: String, _ content: String, _ base: String?) async throws -> String?
    /// Counts the openings: an answer counts only for the last one.
    private var opening = 0

    init(scope: CodeDrafts.Scope, drafts: CodeDrafts, read: @escaping (String) async throws -> Reading,
         write: @escaping (_ path: String, _ content: String, _ base: String?) async throws -> String?) {
        self.scope = scope
        self.drafts = drafts
        self.read = read
        self.write = write
        status = Status(unsaved: drafts.paths(scope))
    }

    private func remember() {
        if let f = status.file { drafts[scope, f.path] = f.draft }
        status.unsaved = drafts.paths(scope)
    }

    /// Open a file. true: this opening still counts (its state is shown); false: meanwhile another file was opened.
    @discardableResult
    func open(_ path: String) async throws -> Bool {
        opening += 1
        let mine = opening
        status.path = path
        status.state = .loading
        status.file = nil
        status.deleted = false
        do {
            let reading = try await read(path)
            guard mine == opening else { return false }
            switch reading {
            case .text(let content, let sha, let notUtf8):
                status.file = EditedFile(path: path, content: content, sha: sha, notUtf8: notUtf8, draft: drafts[scope, path])
                status.state = .text
                remember()
            case .tooLarge: status.state = .tooLarge
            case .binary: status.state = .binary
            case .image(let bytes): status.state = .image(bytes: bytes)
            case .missing:
                guard let draft = drafts[scope, path] else { throw Missing() }
                status.file = EditedFile(missing: path, draft: draft)
                status.state = .text
            }
            return true
        } catch {
            guard mine == opening else { return false }
            status.state = .none
            throw error
        }
    }

    func close() {
        opening += 1
        status.path = nil
        status.state = .none
        status.file = nil
        status.deleted = false
    }

    /// The image did not decode: the binary display.
    func asBinary(_ path: String) { if status.path == path, case .image = status.state { status.state = .binary } }

    /// The editor of `path` says its text. The last word of an editor that is going does not reach the next file.
    func type(_ text: String, in path: String) {
        guard let f = status.file, f.path == path, !f.locked, !f.text.sameText(as: text) else { return }
        status.file?.text = text
        remember()
    }

    /// Save on the state it started from. An error is thrown on; "changed elsewhere" becomes the choice.
    func save() async throws {
        guard let f = status.file, f.dirty, f.inquiry == nil, !status.saving, !status.deleted else { return }
        status.saving = true
        defer { status.saving = false }
        do {
            let sha = try await write(f.path, f.outgoing, f.sha)
            if status.file?.path == f.path {
                status.file?.wrote(f.text, sha: sha)
                remember()
            } else {
                drafts.wrote(scope, f.path, sent: f.text, sha: sha)
                status.unsaved = drafts.paths(scope)
            }
        } catch is Changed {
            let now = try await read(f.path)
            guard status.file?.path == f.path else { return }
            switch now {
            case .text(let content, let sha, let notUtf8): status.file?.found(content, sha: sha, notUtf8: notUtf8)
            case .missing: status.file?.foundGone()
            default: throw Changed()
            }
            remember()
        }
    }

    func keepMine() {
        status.file?.keepMine()
        remember()
    }

    /// Discard the own text: back to the file — the other version if one stands, nothing if it is gone.
    func revert() {
        guard let f = status.file else { return }
        switch f.inquiry {
        case .changed: status.file?.takeTheirs()
        case .deleted:
            drafts[scope, f.path] = nil
            close()
        case nil: status.file?.text = f.saved
        }
        remember()
    }

    // ── The tree did something to files ──

    /// Renamed or moved by hand: the unsaved texts go along. The answer is the open file's new place, to be opened there.
    func renamed(from: String, to: String) -> String? {
        drafts.move(scope) { p in CodeDrafts.covers(from, p) ? to + p.dropFirst(from.count) : nil }
        status.unsaved = drafts.paths(scope)
        guard let open = status.path, CodeDrafts.covers(from, open) else { return nil }
        return to + open.dropFirst(from.count)
    }

    /// Deleted by hand (after a question): the unsaved texts below it go too.
    func removed(_ path: String) {
        drafts.remove(scope, under: path)
        if let open = status.path, CodeDrafts.covers(path, open) { close() }
        status.unsaved = drafts.paths(scope)
    }

    /// A taken-over layout: every text follows its file; the open one keeps its editor. nil = the file is gone.
    func moved(_ newPath: (String) -> String?) {
        drafts.move(scope, newPath)
        if let open = status.path {
            if let fresh = newPath(open) {
                status.path = fresh
                if let f = status.file { status.file = f.at(fresh) }
            } else {
                status.deleted = true
            }
        }
        status.unsaved = drafts.paths(scope)
    }
}

extension EditedFile {
    /// The same state under another path.
    func at(_ path: String) -> EditedFile {
        var f = EditedFile(path: path, content: saved, sha: sha, draft: nil)
        f.text = text
        f.crlf = crlf
        f.locked = locked
        f.inquiry = inquiry
        return f
    }
}
