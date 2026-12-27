import Combine
import Foundation

// Deleting a workspace: the question before it, the request, and what remains on this device. Twin of `web/src/lib/api/workspace-deletion.ts`,
// `web/src/components/WorkspaceSettings.tsx` (the same words) and `web/src/lib/workspace-gone.ts`; the server's side: workspaces/erase.js.
// The sheet is Shell/WorkspaceSettings.swift, leaving the workspace is `AppState.workspaceDeleted`.
//
// Foundation and Combine only: web/test/ios-workspace-settings.test.mjs COMPILES this file and drives it against the real backend.

/// `GET /api/workspaces/:id/deletion`: what goes, and what holds it up right now.
struct WorkspaceDeletion: Decodable, Equatable, Sendable {
    /// `chats` counts the archived ones in; nil: the server did not say, which is not 0.
    struct Counts: Decodable, Equatable, Sendable {
        let projects, chats, archivedChats, scheduledJobs, workflows, credentials, importedWebsites: Int?

        private enum Keys: String, CodingKey { case projects, chats, archivedChats, scheduledJobs, workflows, credentials, importedWebsites }
        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: Keys.self)
            projects = c.intOpt(.projects); chats = c.intOpt(.chats); archivedChats = c.intOpt(.archivedChats)
            scheduledJobs = c.intOpt(.scheduledJobs); workflows = c.intOpt(.workflows); credentials = c.intOpt(.credentials); importedWebsites = c.intOpt(.importedWebsites)
        }
    }

    /// `chatId` nil: work of a project, outside a chat.
    struct Running: Decodable, Equatable, Sendable {
        let chatId, chatTitle, projectId, projectName: String?
        let text: String

        private enum Keys: String, CodingKey { case chatId, chatTitle, projectId, projectName, text }
        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: Keys.self)
            chatId = c.strOpt(.chatId); chatTitle = c.strOpt(.chatTitle); projectId = c.strOpt(.projectId); projectName = c.strOpt(.projectName)
            text = c.str(.text)
        }

        var title: String {
            let name = chatId == nil ? projectName : chatTitle.flatMap { $0.isEmpty ? nil : $0 } ?? L("New chat")
            return name.flatMap { $0.isEmpty ? nil : $0 } ?? L("Workspace")
        }
        var leadsSomewhere: Bool { chatId != nil || projectId != nil }
        /// Why it holds the deletion up; a chat with its project in front.
        var why: String {
            guard chatId != nil, let projectName, !projectName.isEmpty else { return text }
            return "\(projectName) · \(text)"
        }
    }

    /// A copy of a stack: the deletion clears it away first and then asks for a second attempt.
    struct Copy: Decodable, Equatable, Sendable {
        let projectName, name: String

        private enum Keys: String, CodingKey { case projectName, name }
        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: Keys.self)
            projectName = c.str(.projectName); name = c.str(.name)
        }
    }

    /// Background work of a chat that the deletion ends itself.
    struct Stop: Decodable, Equatable, Sendable {
        let chatTitle, text: String

        private enum Keys: String, CodingKey { case chatTitle, text }
        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: Keys.self)
            chatTitle = c.str(.chatTitle); text = c.str(.text)
        }
    }

    /// A connected machine that has something of it. The deletion deletes nothing there; the copies go to the trash if that is wanted.
    struct Machine: Decodable, Equatable, Sendable {
        struct Folder: Decodable, Equatable, Sendable {
            /// Empty: a copy that is still being made, and nobody can say where.
            let root, projectName: String
            /// A folder of the person's own.
            let own: Bool
            /// Work in it that is not on the server; nil: nobody knows.
            let unfetched: Bool?
            /// Its databases in the Docker there, by name.
            let data: [String]

            private enum Keys: String, CodingKey { case root, projectName, kind, unfetched, data }
            init(from decoder: Decoder) throws {
                let c = try decoder.container(keyedBy: Keys.self)
                root = c.str(.root); projectName = c.str(.projectName); own = c.str(.kind) == "folder"; unfetched = c.boolOpt(.unfetched); data = c.list(.data, String.self)
            }
            var line: String {
                let name = own ? L("Your own folder") : projectName.isEmpty ? L("Workspace") : projectName
                return "\(name): \(root.isEmpty ? L("a copy that is not finished") : root)" + (unfetched == true ? " · \(L("with work that is not on the server"))" : "") + (data.isEmpty ? "" : " · \(L("with databases in Docker: {names}", ["names": data.joined(separator: ", ")]))")
            }
        }
        let name: String
        let connected: Bool
        /// Something is wished for or allowed there: that ends with the workspace.
        let allowed: Bool
        let folders: [Folder]

        private enum Keys: String, CodingKey { case name, connected, allowed, folders }
        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: Keys.self)
            name = c.str(.name); connected = c.bool(.connected); allowed = c.bool(.allowed); folders = c.list(.folders, Folder.self)
        }
        var title: String { connected ? name : "\(name) · \(L("not connected"))" }
    }

    struct Files: Decodable, Equatable, Sendable {
        struct Outside: Decodable, Equatable, Sendable { let name: String }
        let path: String
        let exists: Bool
        /// Whether the folder may go; otherwise `reason` says why not. What the server does not call deletable is not offered.
        let deletable: Bool
        let reason: String
        /// Project containers with volumes of their own.
        let containers: Bool
        /// Projects whose folder lies elsewhere: their files stay in any case.
        let outside: [Outside]

        private enum Keys: String, CodingKey { case path, exists, deletable, reason, containers, outside }
        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: Keys.self)
            path = c.str(.path); exists = c.bool(.exists, true); deletable = c.bool(.deletable); reason = c.str(.reason)
            containers = c.bool(.containers); outside = c.list(.outside, Outside.self)
        }
        /// Is there anything to say about files at all?
        var shown: Bool { exists || containers || !deletable }
        /// Beside the switch while it is off: what happens without it, or why it cannot be switched on.
        var without: String {
            if !deletable { return reason }
            return containers ? L("Otherwise the project code and the volumes of the project containers stay on the server.") : L("Otherwise the project code stays on the server.")
        }
    }

    let counts: Counts
    let running: [Running]
    let stops: [Stop]
    let terminals: Int
    let copies: [Copy]
    let machines: [Machine]
    let files: Files

    private enum Keys: String, CodingKey { case counts, running, stops, terminals, copies, machines, files }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        counts = try c.decode(Counts.self, forKey: .counts); running = try c.decode([Running].self, forKey: .running); stops = try c.decode([Stop].self, forKey: .stops)
        terminals = try c.decode(Int.self, forKey: .terminals); copies = try c.decode([Copy].self, forKey: .copies); files = try c.decode(Files.self, forKey: .files)
        machines = c.list(.machines, Machine.self)
    }

    /// The machines on which a folder of it stays.
    var holding: [Machine] { machines.filter { !$0.folders.isEmpty } }
    /// Below them: that nothing is deleted there, and where the permission ends.
    func machinesNote(trash: Bool) -> String? {
        let allowed = machines.filter(\.allowed).map(\.name).joined(separator: ", ")
        let parts = (holding.isEmpty ? [] : [trash ? L("Your own folders stay as they are. cbase can no longer open or fetch anything there afterwards.") : L("Nothing is deleted there. cbase can no longer open these folders or fetch from them afterwards.")])
            + (allowed.isEmpty ? [] : [L("The permission to work for this workspace ends on: {names}", ["names": allowed])])
        return parts.isEmpty ? nil : parts.joined(separator: " ")
    }

    /// Is there a copy cbase made? A folder of the person's own never goes.
    var hasCopies: Bool { machines.contains { $0.folders.contains { !$0.own } } }
    /// What it means that they go to the trash there, said at the switch before it is on. `warns`: something that is only there.
    var trashNotes: [(text: String, warns: Bool)] {
        let copies = machines.flatMap { m in m.folders.filter { !$0.own }.map { (on: m, folder: $0) } }
        func once(_ all: [String]) -> String { all.reduce(into: [String]()) { if !$0.contains($1) { $0.append($1) } }.joined(separator: ", ") }
        let unfetched = once(copies.filter { $0.folder.unfetched == true }.map { "\($0.folder.projectName.isEmpty ? L("Workspace") : $0.folder.projectName) (\($0.on.name))" })
        let data = once(copies.flatMap(\.folder.data)), away = once(copies.filter { !$0.on.connected }.map(\.on.name))
        return (unfetched.isEmpty ? [] : [(L("With work in them that is not on the server: {names}", ["names": unfetched]), true)])
            + (data.isEmpty ? [] : [(L("Their databases in Docker are deleted, they do not go to the trash: {names}", ["names": data]), true)])
            + (away.isEmpty ? [] : [(L("Not connected, it happens at the next contact: {names}", ["names": away]), false)])
    }

    /// What is in it, in one line.
    var contents: String { [Self.projects(counts.projects), Self.chats(counts.chats)].joined(separator: " · ") }

    /// What goes, one line each; nothing of a kind is no line, a number the server did not send is said as unknown.
    var losses: [String] {
        var chats = Self.chats(counts.chats)
        if let archived = counts.archivedChats, archived > 0 { chats = L("{chats}, {n} of them archived", ["chats": chats, "n": archived]) }
        let imported = counts.importedWebsites ?? 0 // a server that does not count them has none
        let lines: [(Int?, String)] = [
            (counts.projects, Self.projects(counts.projects)),
            (counts.chats, chats),
            (counts.scheduledJobs, counts.scheduledJobs == 1 ? L("1 scheduled job") : L("{n} scheduled jobs", ["n": Self.said(counts.scheduledJobs)])),
            (counts.workflows, counts.workflows == 1 ? L("1 workflow") : L("{n} workflows", ["n": Self.said(counts.workflows)])),
            (counts.credentials, counts.credentials == 1 ? L("1 credential") : L("{n} credentials", ["n": Self.said(counts.credentials)])),
            (imported, imported == 1 ? L("1 imported website") : L("{n} imported websites", ["n": imported])),
        ]
        return lines.filter { $0.0 != 0 }.map(\.1)
    }

    /// What the deletion ends itself, one line each.
    var stopped: [String] {
        stops.map { "\($0.chatTitle.isEmpty ? L("New chat") : $0.chatTitle) · \($0.text)" }
            + (terminals > 0 ? [terminals == 1 ? L("1 terminal") : L("{n} terminals", ["n": terminals])] : [])
    }

    var copiesFirst: String? {
        copies.isEmpty ? nil : L("Copies of the stack are cleared away first: {names}. Delete again after that.",
                                 ["names": copies.map { "\($0.projectName) · \($0.name)" }.joined(separator: ", ")])
    }

    private static func said(_ n: Int?) -> String { n.map(String.init) ?? "?" }
    private static func projects(_ n: Int?) -> String { n == 1 ? L("1 project") : L("{n} projects", ["n": said(n)]) }
    private static func chats(_ n: Int?) -> String { n == 1 ? L("1 chat") : L("{n} chats", ["n": said(n)]) }
}

/// `GET /api/workspaces/:id/deletion/files`: what would be lost with the files. A number or list that could not be read is nil, never 0 or empty.
struct UnsavedWork: Decodable, Equatable, Sendable {
    struct Repo: Decodable, Equatable, Sendable {
        let path: String
        let remote: Bool?
        let commits, changes, stashes: Int?
        /// What git was told to ignore, the topmost names.
        let ignored: [String]?

        private enum Keys: String, CodingKey { case path, remote, commits, changes, stashes, ignored }
        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: Keys.self)
            path = c.str(.path); remote = c.boolOpt(.remote); commits = c.intOpt(.commits); changes = c.intOpt(.changes); stashes = c.intOpt(.stashes)
            ignored = try? c.decode([String].self, forKey: .ignored)
        }
    }

    /// One place that was looked at: its repos, the topmost names no repo knows, and the folders in its repos that cannot be opened (nil: could
    /// not be read).
    struct Place: Decodable, Equatable, Sendable {
        let unreadable: Bool
        let repos: [Repo]
        let loose, closed: [String]?

        private enum Keys: String, CodingKey { case unreadable, repos, loose, closed }
        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: Keys.self)
            // Without a list nobody has looked: that is not "no repo".
            let read = try? c.decode([Repo].self, forKey: .repos)
            repos = read ?? []
            unreadable = c.bool(.unreadable) || read == nil
            loose = try? c.decode([String].self, forKey: .loose)
            closed = try? c.decode([String].self, forKey: .closed)
        }
    }

    struct OfProject: Decodable, Equatable, Sendable {
        let name: String
        let missing: Bool
        let place: Place

        private enum Keys: String, CodingKey { case projectName, missing }
        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: Keys.self)
            name = c.str(.projectName); missing = c.bool(.missing); place = try Place(from: decoder)
        }
    }

    /// Stands for exactly this reading and is sent back with the deletion.
    let seen: String?
    let projects: [OfProject]
    /// Beside the projects, in the workspace's folder; nil: the server did not say.
    let beside: Place?

    struct Row: Equatable, Sendable { let name, text: String }
    /// What exists nowhere else, per repo, and what lies beside the repos. What could not be read is said, never left out.
    func onlyHere(_ workspace: String) -> [Row] {
        projects.filter { !$0.missing }.flatMap { p in
            p.place.repos.compactMap { Self.row($0.path.isEmpty ? p.name : "\(p.name) · \($0.path)", $0) } + Self.loose(p.name, p.place)
        }
            + (beside?.repos ?? []).compactMap { Self.row($0.path.isEmpty ? workspace : $0.path, $0) } + Self.loose(L("Beside the projects"), beside)
    }

    /// Said where nothing else is to be said: that nothing is lost only if a repo was read, and only of what git tracks (dependencies and build
    /// output it ignores are not named).
    var nothingLost: String {
        ([beside].compactMap { $0 } + projects.map(\.place)).contains { !$0.repos.isEmpty } ? L("Everything git tracks is committed and pushed.") : L("There is nothing in the folder.")
    }

    private static func row(_ name: String, _ r: Repo) -> Row? {
        var parts: [String] = []
        if let n = r.commits, n > 0 {
            parts.append(r.remote == false
                ? (n == 1 ? L("1 commit, no remote") : L("{n} commits, no remote", ["n": n]))
                : (n == 1 ? L("1 commit not pushed") : L("{n} commits not pushed", ["n": n])))
        }
        if let n = r.changes, n > 0 { parts.append(n == 1 ? L("1 changed file") : L("{n} changed files", ["n": n])) }
        if let n = r.stashes, n > 0 { parts.append(n == 1 ? L("1 stash") : L("{n} stashes", ["n": n])) }
        if let names = r.ignored, !names.isEmpty { parts.append(L("ignored by git: {names}", ["names": few(names)])) }
        if r.commits == nil || r.changes == nil || r.stashes == nil || r.ignored == nil { parts.append(L("not everything could be checked")) }
        return parts.isEmpty ? nil : Row(name: name, text: parts.joined(separator: ", "))
    }

    private static func loose(_ name: String, _ place: Place?) -> [Row] {
        guard let place, !place.unreadable else { return [Row(name: name, text: L("could not be checked"))] }
        guard let all = place.loose, let closed = place.closed else { return [Row(name: name, text: L("not everything could be checked"))] }
        let parts = (all.isEmpty ? [] : [L("{names} (not under version control)", ["names": few(all)])])
            + (closed.isEmpty ? [] : [L("could not be read: {names}", ["names": few(closed)])])
        return parts.isEmpty ? [] : [Row(name: name, text: parts.joined(separator: ", "))]
    }

    private static func few(_ all: [String]) -> String {
        let first = all.prefix(5).joined(separator: ", "), more = all.count - 5
        return more > 0 ? L("{names} and {n} more", ["names": first, "n": more]) : first
    }
}

/// The deletion of one workspace as the sheet sees it.
@MainActor
final class WorkspaceDeletionModel: ObservableObject {
    enum Outcome: Equatable {
        case deleted
        /// The server said no, or the request never left: nothing goes on there.
        case refused
        /// Nobody knows: a long deletion outlasts the connection and goes on, and the list of the workspaces tells when it is done.
        case unanswered
    }

    let id: String
    @Published private(set) var value: WorkspaceDeletion?
    @Published private(set) var load = FirstLoad()
    /// Why a later reading failed; what was read before stays.
    @Published private(set) var problem = ""
    @Published var typed = ""
    @Published private(set) var ticked = false
    /// The copies on the machines go to the trash there: only what the person switched on.
    @Published var trashed = false
    @Published private(set) var unsaved: UnsavedWork?
    @Published private(set) var unsavedLoad = FirstLoad()
    @Published private(set) var busy = false
    /// The question is being read again: until the newest answer is there nothing is deleted.
    @Published private(set) var checking = false
    /// Why it was refused, or that nobody knows.
    @Published private(set) var error = ""
    /// What could not be deleted and is still on the server.
    private(set) var leftBehind: [String] = []
    /// What stays on the machines, as the answer names it.
    private(set) var onMachines: [LeftOnMachine] = []
    /// Refused because of work: once that is named by the question itself, the refusal has said its part and does not come back when it ends.
    private var held = false

    private let client: APIClient
    /// Count the questions: only the answer to the last one counts.
    private var asked = 0
    private var askedUnsaved = 0
    private var lookAgain = false

    init(client: APIClient, id: String) {
        self.client = client
        self.id = id
    }

    /// The copies go to the trash of their machines.
    var trash: Bool { trashed && value?.hasCopies == true }
    /// The files go too.
    var files: Bool { ticked && value?.files.deletable == true }
    /// What would be lost with the files is still being read. (That it could not be read is said, and does not lock.)
    var looking: Bool { files && unsaved == nil && unsavedLoad.unread == "" }

    func ready(_ name: String) -> Bool {
        guard let value else { return false }
        return value.running.isEmpty && !looking && !checking && Self.sameName(typed, name) && !busy
    }

    /// Compared as it reads on the screen, like the server does: whatever the letters are composed of (`==` of Swift), several blanks as one.
    static func sameName(_ a: String, _ b: String) -> Bool { reads(a) == reads(b) }
    private static func reads(_ name: String) -> String { name.split(whereSeparator: \.isWhitespace).joined(separator: " ") }

    /// Work begins and ends while the question stands, and commits come with it: all of it once more. What happens while it is being read
    /// counts for one more reading, however much it is.
    func look() async {
        guard !busy else { return }
        lookAgain = true
        guard !checking else { return }
        checking = true
        while lookAgain {
            lookAgain = false
            await read()
            if files { await readUnsaved() }
        }
        checking = false
    }

    func read() async {
        asked += 1
        let mine = asked
        load.begin()
        do {
            let fresh: WorkspaceDeletion = try await client.get("/api/workspaces/\(id)/deletion")
            guard mine == asked else { return }
            value = fresh
            if held, !fresh.running.isEmpty { error = ""; held = false }
            problem = ""
            load.read()
        } catch {
            guard mine == asked else { return }
            problem = load.failed(error) ?? ""
        }
    }

    /// Switching it on asks for `readUnsaved` next; until that has answered the button is locked (`looking`).
    func tick(_ on: Bool) {
        ticked = on
        unsaved = nil
        unsavedLoad = FirstLoad()
        askedUnsaved += 1
    }

    /// The server looks into every repo: it may take its time.
    func readUnsaved() async {
        askedUnsaved += 1
        let mine = askedUnsaved
        unsavedLoad.begin()
        do {
            let fresh: UnsavedWork = try await client.get("/api/workspaces/\(id)/deletion/files", timeout: 300)
            guard mine == askedUnsaved else { return }
            unsaved = fresh
            unsavedLoad.read()
        } catch {
            guard mine == askedUnsaved else { return }
            unsavedLoad.failed(error)
        }
    }

    private struct Body: Encodable {
        let name: String
        let files, machineCopies: Bool
        /// What was shown before the files go; null: it could not be read.
        let seen: String?

        private enum Keys: String, CodingKey { case name, files, machineCopies, seen }
        func encode(to encoder: Encoder) throws {
            var c = encoder.container(keyedBy: Keys.self)
            try c.encode(name, forKey: .name)
            try c.encode(files, forKey: .files)
            try c.encode(machineCopies, forKey: .machineCopies)
            if files { try c.encode(seen, forKey: .seen) }
        }
    }

    func delete() async -> Outcome {
        guard !busy else { return .refused }
        busy = true
        error = ""
        held = false
        let outcome: Outcome
        do {
            let answer = try await client.send("/api/workspaces/\(id)", method: .delete, body: Body(name: typed, files: files, machineCopies: trash, seen: unsaved?.seen), timeout: 600)
            let said = try? JSONDecoder().decode(JSONValue.self, from: answer)
            leftBehind = said?["leftBehind"]?.arrayValue?.compactMap(\.stringValue) ?? []
            onMachines = LeftOnMachine.all(said?["onMachines"])
            // Still busy: nothing is left to press.
            return .deleted
        } catch let no as APIError where no.status <= 500 {
            held = no.body?["open"]?.arrayValue?.isEmpty == false
            self.error = no.message
            // Something else than was shown: the refusal brings what it is now.
            if let now = no.body?["unsaved"], let data = try? JSONEncoder().encode(now), let fresh = try? JSONDecoder().decode(UnsavedWork.self, from: data) { unsaved = fresh }
            outcome = .refused
        } catch {
            self.error = L("The server has not answered yet. If the deletion is still running, this window closes when it is done.")
            outcome = .unanswered
        }
        busy = false
        await look()
        return outcome
    }
}

/// A folder on a machine that stayed after the deletion.
struct LeftOnMachine: Equatable, Sendable {
    let machine, root: String
    let unfetched: Bool
    var data: [String] = []
    /// Of a copy that was to go to the trash there: "later" at its next contact, "left" it could not get there, "data" it is there and its databases stay in Docker.
    var trash = ""

    static func all(_ v: JSONValue?) -> [LeftOnMachine] {
        (v?.arrayValue ?? []).map { LeftOnMachine(machine: $0["machine"]?.stringValue ?? "", root: $0["root"]?.stringValue ?? "", unfetched: $0["unfetched"]?.boolValue ?? false, data: ($0["data"]?.arrayValue ?? []).compactMap(\.stringValue), trash: $0["trash"]?.stringValue ?? "") }
    }
    /// One line per machine: its folders, whether work in them exists only there, and what became of the way to the trash.
    static func sentences(_ all: [LeftOnMachine]) -> [String] {
        var machines: [String] = []
        for x in all where !machines.contains(x.machine) { machines.append(x.machine) }
        return machines.map { machine in
            let names = all.filter { $0.machine == machine }.map { x in
                let names = ["names": x.data.joined(separator: ", ")]
                let holds = x.trash == "data" ? L("in the trash, its databases stay in Docker: {names}", names) : [x.trash == "later" ? L("goes to the trash at the next contact") : x.trash == "left" ? L("could not be moved to the trash") : "", x.unfetched ? L("with work that is not on the server") : "", x.data.isEmpty ? "" : L("with databases in Docker: {names}", names)].filter { !$0.isEmpty }.joined(separator: "; ")
                return (x.root.isEmpty ? L("a copy that is not finished") : x.root) + (holds.isEmpty ? "" : " (\(holds))")
            }
            return L("Still on {machine}: {names}", ["machine": machine, "names": names.joined(separator: ", ")])
        }
    }
}

/// A workspace was deleted: here, on another device or in a browser. The server tells everybody (`workspace_deleted`); who slept through it
/// finds out from the list of the workspaces.
struct WorkspaceGone: Equatable, Sendable {
    let workspaceId: String
    var name = ""
    var projectIds: [String] = []
    var chatIds: [String] = []
    var folderIds: [String] = []
    /// What could not be deleted and is still on the server.
    var leftBehind: [String] = []
    /// What stays on the connected machines.
    var onMachines: [LeftOnMachine] = []

    init(workspaceId: String, name: String = "", projectIds: [String] = [], chatIds: [String] = [], folderIds: [String] = [], leftBehind: [String] = [], onMachines: [LeftOnMachine] = []) {
        self.workspaceId = workspaceId
        self.name = name
        self.projectIds = projectIds
        self.chatIds = chatIds
        self.folderIds = folderIds
        self.leftBehind = leftBehind
        self.onMachines = onMachines
    }

    /// The event of the global stream; nil if it names no workspace.
    init?(event: JSONValue) {
        guard let id = event["workspaceId"]?.stringValue, !id.isEmpty else { return nil }
        let ids = { (key: String) in (event[key]?.arrayValue ?? []).compactMap(\.stringValue).filter { !$0.isEmpty } }
        self.init(workspaceId: id, name: event["name"]?.stringValue ?? "", projectIds: ids("projectIds"), chatIds: ids("chatIds"), folderIds: ids("folderIds"),
                  leftBehind: ids("leftBehind"), onMachines: LeftOnMachine.all(event["onMachines"]))
    }
}

/// What stands over the shell about a workspace that is gone.
struct WorkspaceNotice: Equatable, Identifiable, Sendable {
    let id = UUID()
    let title: String
    var text = ""
    /// Deleted from this device: it says so for a moment only. Everybody else has to be told in their own time, and what stayed on the server
    /// everybody.
    var passing = false
    /// Something is still on the server or on a machine.
    var left = false
}

/// What this device remembered under the ids of a deleted workspace, its projects, chats and folders: every key of the app that names one
/// (`cbase.mobile.cat:<id>`, `cbase-agenda-fold:<id>`, `cbase.mobile.terms:proj:<id>@…`).
struct RememberedPlaces {
    private var ids: Set<String> = []

    static func names(_ key: String, _ ids: Set<String>) -> Bool {
        key.hasPrefix("cbase") && key.split(whereSeparator: { ":@|/.".contains($0) }).contains { ids.contains(String($0)) }
    }

    mutating func forget(_ gone: WorkspaceGone, in shelf: UserDefaults) {
        ids.formUnion([gone.workspaceId] + gone.projectIds + gone.chatIds + gone.folderIds)
        sweep(shelf)
    }

    /// Once more: what a page wrote on leaving.
    func sweep(_ shelf: UserDefaults) {
        guard !ids.isEmpty else { return }
        for key in shelf.dictionaryRepresentation().keys where Self.names(key, ids) { shelf.removeObject(forKey: key) }
    }
}
