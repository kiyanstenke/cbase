import Foundation

// The machines a person has connected, as the two sources send them. The gateway (`/gw/machines`, contract server/gateway/machine-contract.js)
// knows who is connected, what is wished for, the stop, the phones and the log. The person's own server (`/api/machines`,
// server/backend/electron/server/machines/routes.js) knows what a chat may choose, what was measured there and the folders.
// Twin of web/src/lib/api/machines.ts. What the interface makes of it is MachineRules.swift.

// ── At the gateway ─────────────────────────────────────────────────────────────────────────────────────────────────────────

/// The system as the machine reports it: text to show, nothing to decide by.
struct MachinePlatform: Codable, Hashable, Sendable {
    var os: String?
    var arch: String?
    var name: String?
}

/// "workspace" or "project"; what the gateway may add later is shown and never offered.
struct GrantWish: Codable, Hashable, Sendable {
    let kind: String
    let ref: String
    var name: String
}

/// A wish. It holds only with `confirmed`: noted by the machine. `approved`: signed by a phone, on its way there.
struct MachineGrant: Decodable, Hashable, Sendable {
    let grant: String
    let kind: String
    let ref: String
    let name: String
    let confirmed: Bool
    let approved: Bool

    var wish: GrantWish { GrantWish(kind: kind, ref: ref, name: name) }
}

struct MachineApprover: Decodable, Hashable, Identifiable, Sendable {
    let id: String
    let name: String
    /// The machine itself has checked that this phone saw its code.
    let known: Bool
    let createdAt: Double
}

struct MachineLog: Decodable, Hashable, Sendable {
    let count: Int
    let at: Double
    let brokenAt: Double?
}

struct OwnMachine: Decodable, Hashable, Identifiable, Sendable {
    let id: String
    var name: String
    var platform: MachinePlatform
    var version: String
    var maxChats: Int
    /// "ok" or "stopped".
    var state: String
    /// Which stop it is; empty right after one until the machine has answered.
    var stopId: String?
    var connected: Bool
    var lastSeenAt: Double
    var createdAt: Double
    var rev: Int
    var grants: [MachineGrant]
    var approvers: [MachineApprover]
    var startApproved: Bool
    var log: MachineLog?

    var stopped: Bool { state == "stopped" }
    /// A phone the machine knows can say yes.
    var phone: Bool { approvers.contains { $0.known } }
}

struct OwnMachines: Decodable, Sendable {
    let machines: [OwnMachine]
    let packages: [String]
}
struct ChangedMachine: Decodable, Sendable { let machine: OwnMachine }
struct MachineChange: Encodable, Sendable {
    let rev: Int
    var name: String?
    var maxChats: Int?
}
/// Always the whole list; what is not in it is taken away.
struct GrantsBody: Encodable, Sendable {
    let rev: Int
    let grants: [GrantWish]
}
struct OpenPairing: Decodable, Hashable, Sendable {
    let name: String
    let platform: MachinePlatform
    let createdAt: Double
}
struct NewApprover: Encodable, Sendable {
    let name: String
    let publicKey: String
    let mac: String
}
struct ApproverId: Decodable, Sendable { let id: String }
struct SignedApproval: Encodable, Sendable {
    let approver: String
    /// Byte for byte what was signed.
    let body: String
    let signature: String
}

// ── At the person's server ─────────────────────────────────────────────────────────────────────────────────────────────────

struct MachineSignIn: Decodable, Hashable, Sendable {
    var version: String?
    var bytes: Double?
    /// nil: nobody could be asked.
    var signedIn: Bool?
    var account: String?
    var endsAt: Date?

    enum CodingKeys: String, CodingKey { case version, bytes, signedIn, account, endsAt }
    init(version: String? = nil, bytes: Double? = nil, signedIn: Bool? = nil, account: String? = nil, endsAt: Date? = nil) {
        self.version = version; self.bytes = bytes; self.signedIn = signedIn; self.account = account; self.endsAt = endsAt
    }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        version = c.strOpt(.version)
        bytes = c.dblOpt(.bytes)
        signedIn = try? c.decodeIfPresent(Bool.self, forKey: .signedIn)
        account = c.strOpt(.account)
        // A number of milliseconds, or a date as text.
        endsAt = c.dblOpt(.endsAt).map { Date(timeIntervalSince1970: $0 / 1000) } ?? c.strOpt(.endsAt).flatMap(MachineRules.isoDate)
    }
}

struct MachineChecks: Decodable, Hashable, Sendable {
    struct Disk: Decodable, Hashable, Sendable { let freeBytes: Double }
    struct Tool: Decodable, Hashable, Sendable { let name: String; let found: Bool }
    struct Docker: Decodable, Hashable, Sendable { let running: Bool }
    struct Servers: Decodable, Hashable, Sendable { let installed: Bool; let bytes: Double? }
    struct Programs: Decodable, Hashable, Sendable {
        var claude: MachineSignIn?
        var codex: MachineSignIn?
        var lsp: Servers?
        func of(_ provider: String) -> MachineSignIn? { provider == "claude" ? claude : provider == "codex" ? codex : nil }
    }
    struct Permission: Decodable, Hashable, Sendable { let id: String; let state: String }
    var disk: Disk?
    var tools: [Tool]?
    var docker: Docker?
    var cli: Programs?
    var permissions: [Permission]?
}

struct MachineSetup: Decodable, Hashable, Sendable {
    let what: String
    /// "running" | "done" | "failed"
    let state: String
    let error: String
}

struct PlaceMachine: Decodable, Hashable, Identifiable, Sendable {
    struct Slots: Decodable, Hashable, Sendable { let used: Int; let max: Int }
    let id: String
    var name: String
    var platform: MachinePlatform
    var can: [String]
    var connected: Bool
    var lastSeenAt: Double
    var stopped: Bool
    /// What is being set up there, or how the last one ended.
    var setup: MachineSetup?
    /// "yes" | "no" | "unconfirmed" for the project or chat that was asked for; nil: for nobody in particular.
    var allowed: String?
    var slots: Slots
    var checks: MachineChecks?
    var isDefault: Bool

    enum CodingKeys: String, CodingKey { case id, name, platform, can, connected, lastSeenAt, stopped, setup, allowed, slots, checks, isDefault }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        name = c.str(.name)
        platform = (try? c.decodeIfPresent(MachinePlatform.self, forKey: .platform)) ?? MachinePlatform()
        can = (try? c.decodeIfPresent([String].self, forKey: .can)) ?? []
        connected = c.bool(.connected)
        lastSeenAt = c.dbl(.lastSeenAt)
        stopped = c.bool(.stopped)
        setup = try? c.decodeIfPresent(MachineSetup.self, forKey: .setup)
        allowed = c.strOpt(.allowed)
        slots = (try? c.decode(Slots.self, forKey: .slots)) ?? Slots(used: 0, max: 0)
        // What was measured may hold something this app does not know; the machine stays in the list.
        checks = try? c.decodeIfPresent(MachineChecks.self, forKey: .checks)
        isDefault = c.bool(.isDefault)
    }
}
struct PlaceMachines: Decodable, Sendable { let machines: [PlaceMachine] }
struct MeasuredMachine: Decodable, Sendable { let checks: MachineChecks }

/// `kind`, `reason`: why something did not go along, or did not come. `file`: a new repository came as this file of the chat's outputs.
struct CopyNote: Decodable, Hashable, Sendable {
    let kind: String
    var repo: String?
    var path: String?
    var reason: String?
    var count: Int?
    var file: String?
}
/// What is on its way to or from a copy, `done` of `total` bytes. `waits`: nothing is, the machine is away.
struct CopyStep: Decodable, Hashable, Sendable {
    var step: String?
    var done: Double?
    var total: Double?
    var waits: Bool?
}
/// What stands on the server of the work of a copy. `open`: the open changes, as a branch of their own.
struct CameBranch: Decodable, Hashable, Sendable {
    let repo: String
    let branch: String
    let commits: Int
    let open: Bool

    /// The name with its repository in front, where the project has several.
    var title: String { repo.isEmpty ? branch : "\(repo): \(branch)" }
    var hasWork: Bool { open || commits > 0 }
}
struct MachineCopy: Decodable, Hashable, Identifiable, Sendable {
    struct Worker: Decodable, Hashable, Identifiable, Sendable { let id: String; let title: String }
    let id: String
    let machineId: String
    /// "copy" or "folder": one of the person, which is never removed from here.
    let kind: String
    var projectId: String?
    var workspaceId: String
    var root: String
    /// "building": it is being made, its chat moves when it stands; "ready"; "error": `error` says why.
    var state: String
    var error: String?
    /// The chat it was made for, also after that went back. `chats`: who works in it now.
    var chatId: String?
    var chats: [Worker]
    var fetchedAt: Double?
    var createdAt: Double
    var size: Double?
    /// It holds work that has not been fetched.
    var dirty: Bool?
    var step: CopyStep?
    var branches: [CameBranch]?
    var notes: [CopyNote]?
    var missed: [CopyNote]?
    /// Its databases and volumes in the Docker of the machine, by name.
    var data: [String]?
    /// Its chat has not begun yet and is to begin in it: only another place takes it away, removing it is refused.
    var begins: Bool?
    /// Also of a machine that was removed: then `machineId` is "".
    var machineName: String?
    /// The branch of the folder of its own its chat works in on the server since it came back; nil: none.
    var home: String?
}
struct MachineCopies: Decodable, Sendable { let copies: [MachineCopy] }

struct MachineFolders: Decodable, Hashable, Sendable {
    struct Folder: Decodable, Hashable, Identifiable, Sendable {
        let name: String
        let path: String
        var id: String { path }
    }
    let path: String
    let parent: String?
    let folders: [Folder]
    let more: Bool
}
/// A file of the project outside of Git. `chosen`: goes along, as somebody chose it or, as long as nobody has, as the server would.
struct ExtraFile: Decodable, Hashable, Identifiable, Sendable {
    let path: String
    let size: Double
    var secret: Bool?
    var chosen: Bool?
    var id: String { path }
}
struct ExtraFiles: Decodable, Hashable, Sendable {
    let files: [ExtraFile]
    let more: Bool
    /// Too large to be offered by itself; it goes along when somebody chooses it.
    var large: [ExtraFile]?
    let asked: Bool

    /// Everything that can be chosen, the large ones behind.
    var offered: [ExtraFile] { files + (large ?? []).filter { f in !files.contains { $0.path == f.path } } }
}
struct ProjectExtraFiles: Encodable, Sendable { let extraFiles: [String] }
/// `whenAway`: what a new copy of the project begins with ("wait", "server"); nil: a server that does not know the choice yet. The minutes nil: as the server is set.
struct ProjectMachine: Decodable, Hashable, Sendable {
    let defaultMachine: String?
    var whenAway: String?
    var awayMinutes: Int?
    var backMinutes: Int?
}

/// What a chat in a copy does when its machine is away. `onServerSince`: it works on the server for that reason, and goes back by itself; nil: it does not.
/// `goesAt`: a turn waits, and at this moment the chat goes on on the server if the machine is still away.
struct ChatAway: Decodable, Hashable, Sendable {
    struct Machine: Decodable, Hashable, Sendable { let id: String; let name: String; let connected: Bool }
    let copyId: String
    let machine: Machine
    let whenAway: String
    let awayMinutes: Int
    var onServerSince: Double?
    var goingBack: Bool?
    var goesAt: Double?
}
struct ChatAwayAnswer: Decodable, Sendable { let away: ChatAway? }

/// `place`: "server" or a machine. `folder`: one that is there; without it a copy of the project. `when`: a running turn ends first, or is
/// stopped. `endWork`: background work that cannot move ends. `lastState`: back without the machine, with what was fetched last. `instance`: back
/// into this one there instead of where the chat came from.
struct PlaceWish: Encodable, Hashable, Sendable {
    var place: String
    var folder: String?
    var when: String?
    var endWork: Bool?
    var lastState: Bool?
    var instance: String?
}
/// `state` "afterTurn": the turn that runs ends where it began. "building": the copy is being made, the chat works on here until it stands.
struct PlaceAnswer: Decodable, Sendable {
    struct Fetched: Decodable, Sendable { var branches: [CameBranch]?; var notes: [CopyNote]? }
    let chat: Chat
    let place: String
    let state: String
    var fetched: Fetched?
}
struct Brought: Decodable, Hashable, Sendable {
    struct Link: Decodable, Hashable, Sendable { let path: String; let commit: String }
    let repo: String
    /// "done" | "nothing" | "conflict" | "blocked"
    let state: String
    let paths: [String]
    var text: String?
    /// Other commits of repositories inside this one are meant; nobody wrote that.
    var links: [Link]?
}
struct BroughtIn: Decodable, Sendable { let repos: [Brought] }

// ── The data of a project's services ───────────────────────────────────────────────────────────────────────────────────────

/// One service with data. `copies`: "dump", or it starts empty. `there`: this copy has data of it already. `roles`: its users beside the
/// administrators; they come along by name only.
struct MachineDataService: Decodable, Hashable, Identifiable, Sendable {
    let id: String
    let name: String
    let copies: String
    let bytes: Double?
    let there: Bool
    var roles: [String]?
}
/// `waits`: a start stands still until somebody has chosen.
struct MachineData: Decodable, Hashable, Sendable {
    let waits: Bool
    let running: Bool
    let error: String
    let services: [MachineDataService]

    enum CodingKeys: String, CodingKey { case waits, running, error, services }
    init(waits: Bool, running: Bool = false, error: String = "", services: [MachineDataService]) {
        self.waits = waits; self.running = running; self.error = error; self.services = services
    }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        waits = c.bool(.waits)
        running = c.bool(.running)
        error = c.str(.error)
        services = try c.decode([MachineDataService].self, forKey: .services)
    }
}
struct MachineDataChoice: Encodable, Hashable, Sendable {
    let id: String
    /// "copy" | "empty"
    let way: String
    /// What is there goes for it.
    var replace: Bool?
}
/// `cancel`: the start that waits does not happen, or what is being copied ends and goes; whoever asked for it hears that.
struct MachineDataBody: Encodable, Sendable {
    let services: [MachineDataChoice]
    var cancel: Bool?
}

// ── The services in the folder of a chat ───────────────────────────────────────────────────────────────────────────────────

struct MachineExposed: Decodable, Hashable, Sendable { let port: Int }
/// `address`: where it listens there ("localhost:3000"). `exposed`: ports the network of the machine can reach. `waits`: a person has to say first what
/// becomes of its data. `away`: the machine cannot be reached now. `data`: it stands, and what became of its data can be decided anew.
struct MachineService: Decodable, Hashable, Identifiable, Sendable {
    let id: Int
    let name: String
    let startCommand, running, hasLog, away: Bool
    let address: String?
    let exposed: [MachineExposed]
    let waits: String?
    let data: Bool

    enum CodingKeys: String, CodingKey { case id, name, startCommand, running, hasLog, away, address, exposed, waits, data }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(Int.self, forKey: .id)
        name = c.str(.name)
        startCommand = c.bool(.startCommand)
        running = c.bool(.running)
        hasLog = c.bool(.hasLog)
        away = c.bool(.away)
        address = c.strOpt(.address)
        exposed = ((try? c.decodeIfPresent([MachineExposed].self, forKey: .exposed)) ?? nil) ?? []
        waits = c.strOpt(.waits)
        data = c.bool(.data)
    }
    /// In the line that names what runs.
    var title: String { [name, address ?? ""].filter { !$0.isEmpty }.joined(separator: " ") }
    func state(on machine: String) -> String {
        if waits != nil { return L("waits for an answer about its data") }
        if !running { return L("not running") }
        if away { return L("{name} is not connected", ["name": machine]) }
        return address.map { L("{address} on {name}", ["address": $0, "name": machine]) } ?? L("running")
    }
}
/// `instance`: "<project>/machine-<copy>", which the routes of a service take; nil: this chat works on no machine.
struct MachineServices: Decodable, Hashable, Sendable {
    let instance: String?
    let services: [MachineService]
    /// One that has no start command and does not run is nothing somebody could do anything with.
    var shown: [MachineService] { services.filter { $0.startCommand || $0.running } }
}
