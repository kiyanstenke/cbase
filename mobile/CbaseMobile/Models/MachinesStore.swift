import Combine
import Foundation

// The connected machines for everything that shows them, read ONCE per session: what the gateway knows (wishes, phones, stop, log), what the
// person's server knows (what was measured there, places in use), and the folders chats work in, which give a chat's place its name. Twin of
// web/src/lib/machines-store.ts. `AppState` owns it, hands it the events of the stream and empties it at every sign-out.
//
// A list that was not read is nil, never empty; what was read once stays when a later read fails. Whoever is about to end something asks anew
// (`copiesNow`): an old list or none is no answer to who works there.

/// Why the gateway said no, in the language of the person. `machine`: what it is now, where somebody else was faster.
struct MachineRefused: LocalizedError {
    let code: String?
    let text: String
    var machine: OwnMachine?
    var errorDescription: String? { text }
}

/// One question at a time; what is asked for meanwhile is asked once more behind it, so an older answer never stands last.
@MainActor
private final class OneAtATime {
    private var running: Task<Void, Never>?
    private var again = false

    func ask(_ read: @escaping @MainActor () async -> Void) async {
        if let running {
            again = true
            return await running.value
        }
        let task = Task {
            repeat {
                again = false
                await read()
            } while again
            running = nil
        }
        running = task
        await task.value
    }
}

/// Of a refusal PORT_OCCUPIED: the service of cbase that has the port, in another copy.
struct MachinePortHolder: Hashable, Sendable {
    let instance: String
    let serviceId: Int

    init?(_ error: Error) {
        guard let by = (error as? APIError)?.body?["by"], let instance = by["instance"]?.stringValue, let id = by["serviceId"]?.doubleValue else { return nil }
        self.instance = instance
        serviceId = Int(id)
    }
}

@MainActor
final class MachinesStore: ObservableObject {
    @Published private(set) var own: [OwnMachine]?
    /// The systems this server has a package for.
    @Published private(set) var packages: [String] = []
    @Published private(set) var here: [PlaceMachine]?
    @Published private(set) var copies: [MachineCopy]?
    /// Why the last read of the first two failed; "" after it went well. `copiesReason`: the same for the folders.
    @Published private(set) var reason = ""
    @Published private(set) var copiesReason = ""
    /// The server answers and does not know connected machines at all: asking again changes nothing.
    @Published private(set) var older = false
    /// What was said of the turns on a machine that cannot be reached, per chat.
    @Published private(set) var runs: [String: MachineRules.Run] = [:]
    /// What is on its way for a copy right now.
    @Published private(set) var steps: [String: CopyStep] = [:]
    /// Folders that were asked for and are in no list: gone.
    @Published private(set) var lookedFor: Set<String> = []
    /// Counts what may have changed the question about data (`machine_data`, a machine came or went), per chat; "" for all of them.
    @Published private(set) var dataTicks: [String: Int] = [:]
    /// What the chats that were opened do when their machine is away.
    @Published private(set) var aways: [String: ChatAway] = [:]
    /// The moment of the newest machine this person has seen on the page.
    @Published private(set) var looked = 0.0

    /// The keys of this iPhone, per machine; read again when the shelf could not be opened.
    @Published private(set) var entries: [MachineKeyShelf.Entry] = []
    /// The phones whose key here did not sign, or whose signature was not taken: this iPhone may be added again. Only as long as the app runs, so an
    /// error that was none costs nothing.
    @Published private var dead: Set<String> = []

    private(set) var client: APIClient?
    private(set) var account = ""
    let keys: MachineKeys
    private let keyShelf: MachineKeyShelf
    private var reading = OneAtATime()
    private var readingCopies = OneAtATime()
    /// Counts the sessions: an answer belongs to the one it was asked in.
    private var session = 0
    private var inits = 0
    private let shelf: UserDefaults

    init(shelf: UserDefaults = .standard, keys: MachineKeys = chosenMachineKeys(), keyShelf: MachineKeyShelf = MachineKeyShelf()) {
        self.shelf = shelf
        self.keys = keys
        self.keyShelf = keyShelf
    }

    // ── Session ────────────────────────────────────────────────────────────────────────────────────────────────────────────

    func attach(client: APIClient, account: String) {
        detach()
        self.client = client
        self.account = "\(client.baseURL.absoluteString) \(account)"
        looked = shelf.double(forKey: lookedKey)
        readKeys()
        Task { await read() }
    }
    func detach() {
        session += 1
        client = nil
        account = ""
        inits = 0
        aRunChanged()
        reading = OneAtATime()
        readingCopies = OneAtATime()
        own = nil; packages = []; here = nil; copies = nil; reason = ""; copiesReason = ""; runs = [:]; steps = [:]; lookedFor = []; dataTicks = [:]; looked = 0; entries = []; older = false; dead = []
    }

    // ── Reading ────────────────────────────────────────────────────────────────────────────────────────────────────────────

    func read() async {
        await reading.ask { [weak self] in
            guard let self, let client = self.client else { return }
            let mine = self.session
            async let first = Self.answer { try await client.get("/gw/machines") as OwnMachines }
            async let second = Self.answer { try await client.get("/api/machines") as PlaceMachines }
            let (gateway, server) = await (first, second)
            guard mine == self.session else { return }
            if case .success(let list) = gateway { self.own = list.machines; self.packages = list.packages }
            if case .success(let list) = server { self.here = list.machines }
            self.reason = Self.why(gateway) ?? Self.why(server) ?? ""
            self.older = Self.tooOld(gateway) || Self.tooOld(server)
        }
    }
    /// Reads the folders; a failure leaves the names out until the next chat or event asks again.
    func readCopies() async {
        await readingCopies.ask { [weak self] in
            guard let self, let client = self.client else { return }
            let mine = self.session, answer = await Self.answer { try await client.get("/api/machines/copies") as MachineCopies }
            guard mine == self.session else { return }
            if case .success(let list) = answer { self.copies = list.copies }
            self.copiesReason = Self.why(answer) ?? ""
        }
    }
    /// After a change of one's own, and by hand.
    func readAgain() async {
        async let folders: Void = readCopies()
        await read()
        await folders
    }
    /// The folders of this machine as they are now, read for this question; nil: nobody knows, `copiesReason` says why.
    func copiesNow(_ machineId: String) async -> [MachineCopy]? {
        await readCopies()
        return copiesReason.isEmpty ? copies?.filter { $0.machineId == machineId } : nil
    }
    private static func answer<T: Sendable>(_ ask: @Sendable () async throws -> T) async -> Result<T, Error> {
        do { return .success(try await ask()) } catch { return .failure(error) }
    }
    /// A route nobody knows there: what is unknown for another reason comes with a code.
    private static func tooOld<T>(_ result: Result<T, Error>) -> Bool {
        guard case .failure(let error as APIError) = result else { return false }
        return error.status == 404 && error.code == nil
    }
    private static func why<T>(_ result: Result<T, Error>) -> String? {
        guard case .failure(let error) = result, !(error is CancellationError) else { return nil }
        if tooOld(result) { return L("This server is older than the app and does not know connected machines yet. Ask its administrator to update it.") }
        return error.localizedDescription.isEmpty ? "?" : error.localizedDescription
    }

    // ── What is said ───────────────────────────────────────────────────────────────────────────────────────────────────────

    /// The stream for everybody.
    func heard(_ event: JSONValue) {
        switch event["type"]?.stringValue {
        case "init":
            // What was missed while nobody listened nobody says again.
            dataTicks["", default: 0] &+= 1
            aRunChanged()
            inits += 1
            guard inits > 1 else { return }
            runs = [:]; steps = [:]
            Task { await readAgain() }
        case "machine":
            Task { await read() }
            if copies != nil { Task { await readCopies() } }
            dataTicks["", default: 0] &+= 1
            guard event["connected"]?.boolValue == true, !runs.isEmpty else { return }
            let there = Set((copies ?? []).filter { $0.machineId == event["id"]?.stringValue }.flatMap { $0.chats.map(\.id) })
            runs = runs.filter { !there.contains($0.key) }
        case "machine_copy":
            guard let id = event["id"]?.stringValue else { return }
            let step = CopyStep(step: event["step"]?.stringValue, done: event["done"]?.doubleValue, total: event["total"]?.doubleValue, waits: event["waits"]?.boolValue)
            let going = step.step != nil || step.waits == true, row = copies?.first { $0.id == id }
            steps[id] = going ? step : nil
            // A percent more changes no row; the list is only read again when the row did.
            if !going || row?.state != event["state"]?.stringValue { Task { await readCopies() } }
        case "run": aRunChanged()
        case "machine_data", "machine_services":
            if let chat = event["chatId"]?.stringValue { dataTicks[chat, default: 0] &+= 1 }
        case "machine_away":
            for chat in event["chats"]?.arrayValue ?? [] { if let id = chat.stringValue { dataTicks[id, default: 0] &+= 1 } }
        default: break
        }
    }
    /// What the stream of a CHAT says of the turn it has on a machine: only that stream carries it, nobody else is told.
    func heardAtChat(_ event: JSONValue) {
        guard let said = MachineRules.run(from: event), runs[said.chatId] != said.run else { return }
        runs[said.chatId] = said.run
    }
    func dataTick(_ chatId: String) -> Int { dataTicks["", default: 0] &+ dataTicks[chatId, default: 0] }

    // ── A chat on a machine ────────────────────────────────────────────────────────────────────────────────────────────────

    struct ChatMachine: Equatable {
        let copyId: String
        let copy: MachineCopy?
        let machine: PlaceMachine?
        let own: OwnMachine?
        /// Both lists are read: nil then means that it is gone.
        let known: Bool
        var name: String { machine?.name ?? own?.name ?? "" }
    }
    /// The machine a chat works on; nil for a chat on the server.
    func chatMachine(_ instance: String?) -> ChatMachine? {
        guard let id = MachineRules.copyId(instance) else { return nil }
        let copy = copies?.first { $0.id == id }
        return ChatMachine(copyId: id, copy: copy, machine: copy.flatMap { c in here?.first { $0.id == c.machineId } }, own: copy.flatMap { c in own?.first { $0.id == c.machineId } },
                           known: copies != nil && here != nil && (copy != nil || lookedFor.contains(id)))
    }
    /// For a sheet that was opened while the chat was on `opened`: the machine as it is now, and once the chat has left, what stood there last.
    func now(_ opened: ChatMachine, _ instance: String?) -> ChatMachine {
        guard let now = chatMachine(instance), now.copyId == opened.copyId else { return opened }
        return now
    }
    /// A folder nobody has heard of is asked for once: a chat that has just moved stands in a list that was read before.
    func lookFor(_ instances: [String?]) async {
        let missing = Set(instances.compactMap(MachineRules.copyId)).subtracting(lookedFor).filter { id in copies?.contains { $0.id == id } != true }
        guard !missing.isEmpty else { return }
        let mine = session
        await readCopies()
        if mine == session, copiesReason.isEmpty, copies != nil { lookedFor.formUnion(missing) }
    }
    func machine(_ id: String) -> OwnMachine? { own?.first { $0.id == id } }
    func place(_ id: String) -> PlaceMachine? { here?.first { $0.id == id } }
    func name(_ id: String) -> String { place(id)?.name ?? machine(id)?.name ?? "" }

    // ── New machines ───────────────────────────────────────────────────────────────────────────────────────────────────────

    private var lookedKey: String { "cbase.mobile.machines.looked:\(account)" }
    /// Connected since this person looked at the page last: one somebody else connected with a code is noticed.
    var new: [OwnMachine] { MachineRules.new(own ?? [], since: looked) }
    func sawAll() {
        let newest = (own ?? []).map(\.createdAt).max() ?? 0
        guard newest > looked else { return }
        looked = newest
        shelf.set(newest, forKey: lookedKey)
    }

    // ── Changes at the gateway ─────────────────────────────────────────────────────────────────────────────────────────────

    private func signedIn() throws -> APIClient { if let client { client } else { throw CancellationError() } }
    /// The gateway refuses in English; here it is said by its code.
    private func atGateway<T>(_ ask: (APIClient) async throws -> T) async throws -> T {
        do { return try await ask(try signedIn()) } catch let error as APIError {
            throw MachineRefused(code: error.code, text: MachineRules.refusalText(code: error.code, message: error.message), machine: error.body?["machine"].flatMap(Self.read))
        }
    }
    private static func read(_ v: JSONValue) -> OwnMachine? { (try? JSONEncoder().encode(v)).flatMap { try? JSONDecoder().decode(OwnMachine.self, from: $0) } }
    private func path(_ id: String) -> String { "/gw/machines/\(id)" }
    /// The answer to a change of one's own: it stands before the event comes.
    private func changed(_ m: OwnMachine) { own = (own ?? []).map { $0.id == m.id ? m : $0 } }

    /// Somebody else changed the machine meanwhile: once more on what holds now, the wish stays the same.
    @discardableResult
    private func change(_ m: OwnMachine, _ ask: (APIClient, OwnMachine) async throws -> ChangedMachine) async throws -> OwnMachine {
        let after: OwnMachine
        do { after = try await atGateway { try await ask($0, m) }.machine } catch let no as MachineRefused where no.code == "REV" && no.machine != nil {
            after = try await atGateway { try await ask($0, no.machine!) }.machine
        }
        changed(after)
        return after
    }
    func change(_ m: OwnMachine, name: String? = nil, maxChats: Int? = nil) async throws {
        try await change(m) { try await $0.patch(path($1.id), body: MachineChange(rev: $1.rev, name: name, maxChats: maxChats)) }
    }
    @discardableResult
    func setGrant(_ m: OwnMachine, _ wish: GrantWish, on: Bool) async throws -> OwnMachine {
        try await change(m) { try await $0.put("\(path($1.id))/grants", body: GrantsBody(rev: $1.rev, grants: MachineRules.grants($1.grants.map(\.wish), with: wish, on: on))) }
    }
    func stop(_ id: String) async throws { changed(try await atGateway { try await $0.post("\(path(id))/stop") as ChangedMachine }.machine) }
    func remove(_ id: String) async throws {
        try await atGateway { _ = try await $0.send(path(id), method: .delete) }
        own?.removeAll { $0.id == id }
        await read()
    }
    func pairing(_ code: String) async throws -> OpenPairing { try await atGateway { try await $0.get("/gw/machines/pairings/\(code)") } }
    func approvePairing(_ code: String) async throws { try await atGateway { _ = try await $0.send("/gw/machines/pairings/\(code)/approve") } }

    // ── This iPhone ────────────────────────────────────────────────────────────────────────────────────────────────────────

    func readKeys() { entries = ((try? keyShelf.entries()) ?? []).filter { $0.account == account } }
    /// What this iPhone is at this machine.
    func phone(_ m: OwnMachine) -> MachinePhone { MachinePhone(m, entries.last { $0.machine == m.id && !dead.contains($0.approver) }) }
    /// The same for a sheet that keeps the machine it was opened with: this iPhone may have been added again since.
    func phoneNow(_ m: OwnMachine) -> MachinePhone { phone(machine(m.id) ?? m) }

    /// Makes this iPhone one that confirms for `m`: a key of its own, and the proof that it saw the code on the screen there. It takes the place of
    /// what this iPhone was there before: one whose key no longer signs, or whose code the machine did not take.
    func addPhone(_ m: OwnMachine, code: MachineApproval.Code, name: String) async throws {
        guard code.machine == m.id else { throw MachineRefused(code: nil, text: L("This code belongs to another machine.")) }
        let key = try keys.create(), publicKey = key.publicKey.base64EncodedString()
        let asked = NewApprover(name: name, publicKey: publicKey, mac: MachineApproval.mac(code, publicKey: publicKey, name: name))
        if let old = entries.last(where: { $0.machine == m.id })?.approver, (machine(m.id) ?? m).approvers.contains(where: { $0.id == old }) {
            do { try await removePhone(m.id, old) } catch let no as MachineRefused where no.code == "APPROVER_UNKNOWN" {}
        }
        let id: String
        do { id = try await atGateway { try await $0.post("\(path(m.id))/approvers", body: asked) as ApproverId }.id } catch let no as MachineRefused where no.code == "FULL" {
            throw MachineRefused(code: no.code, text: L("At most 5 iPhones can confirm for a machine. Remove one first."))
        }
        do { try keyShelf.keep(MachineKeyShelf.Entry(account: account, machine: m.id, approver: id, handle: key.handle)) } catch {
            // Without its key it would be a phone nobody can confirm with.
            try? await removePhone(m.id, id)
            throw error
        }
        readKeys()
        await read()
    }
    func removePhone(_ machineId: String, _ approver: String) async throws {
        try await atGateway { _ = try await $0.send("\(path(machineId))/approvers/\(approver)", method: .delete) }
        if entries.contains(where: { $0.machine == machineId && $0.approver == approver }) {
            try? keyShelf.drop(account: account, machine: machineId)
            readKeys()
        }
        await read()
    }
    /// Signs exactly these permissions, as they were shown, after the person was asked.
    func confirm(_ m: OwnMachine, _ items: [MachineApproval.Item]) async throws {
        try await sign(m, L("Confirm for {name}", ["name": m.name])) { MachineApproval.grants(machine: m.id, items: items, at: .now) }
    }
    /// Lifts exactly this stop.
    func start(_ m: OwnMachine, stopId: String) async throws {
        try await sign(m, L("Start {name} again", ["name": m.name])) { MachineApproval.start(machine: m.id, stopId: stopId, at: .now) }
    }
    private func sign(_ m: OwnMachine, _ reason: String, _ text: () -> String) async throws {
        guard case .ready(let approver, let handle) = phoneNow(m) else { throw MachineRefused(code: "APPROVER_UNKNOWN", text: MachineRules.refusalText(code: "APPROVER_UNKNOWN", message: "")) }
        do {
            let body = text(), signature = try await keys.sign(Data(body.utf8), with: handle, reason: reason).base64EncodedString()
            try await atGateway { _ = try await $0.send("\(path(m.id))/approvals", body: SignedApproval(approver: approver, body: body, signature: signature)) }
        } catch {
            let code = (error as? MachineRefused)?.code
            if error as? MachineKeyError == .changed || code == "SIGNATURE" { dead.insert(approver) }
            // It was taken off meanwhile.
            if code == "APPROVER_UNKNOWN" { await read() }
            throw error
        }
        await read()
    }

    // ── At the person's server: it refuses in the person's language ────────────────────────────────────────────────────────

    func measure(_ id: String) async throws {
        let _: MeasuredMachine = try await signedIn().post("/api/machines/\(id)/checks", timeout: 120)
        await read()
    }
    func setUp(_ id: String, _ what: String) async throws {
        // Read after a refusal, too: it may say that somebody else has begun it meanwhile.
        do { try await signedIn().send("/api/machines/\(id)/setup", body: ["what": what]) } catch { await read(); throw error }
        await read()
    }
    /// Ends what is being set up there; nothing of it stays.
    func cancelSetUp(_ id: String) async throws {
        do { try await signedIn().send("/api/machines/\(id)/setup", method: .delete) } catch { await read(); throw error }
        await read()
    }
    func removeCopy(_ id: String, force: Bool) async throws {
        try await signedIn().send("/api/machines/copies/\(id)", method: .delete, body: ["force": force])
        await readAgain()
    }
    /// Fetches what this copy holds, whoever works in it or nobody. It may be much.
    func fetch(_ copyId: String) async throws { try await signedIn().send("/api/machines/copies/\(copyId)/fetch", timeout: 600) }
    func bring(_ copyId: String, as way: String) async throws -> [Brought] {
        try await understood { try await ($0.post("/api/machines/copies/\(copyId)/bring", body: ["as": way], timeout: 300) as BroughtIn).repos }
    }
    func folders(_ id: String, path: String, chatId: String?, projectId: String?, workspaceId: String) async throws -> MachineFolders {
        try await understood(or: L("The folders cannot be listed here. Type the path.")) {
            try await $0.get("/api/machines/\(id)/folders", query: Self.scope(chatId, projectId, workspaceId) + (path.isEmpty ? [] : [URLQueryItem(name: "path", value: path)]))
        }
    }
    /// For whom is asked: the chat, else the project, else the workspace of a chat that is not made yet and has no project.
    private static func scope(_ chatId: String?, _ projectId: String?, _ workspaceId: String? = nil) -> [URLQueryItem] {
        if let chatId { return [URLQueryItem(name: "chatId", value: chatId)] }
        if let projectId, !projectId.isEmpty { return [URLQueryItem(name: "projectId", value: projectId)] }
        return workspaceId.map { [URLQueryItem(name: "workspaceId", value: $0)] } ?? []
    }
    /// The person's own server refuses in their language, but for what it does not know or misses, being older or newer than this app: that is a
    /// sentence about fields, and `or` stands in its place.
    private func understood<T>(or instead: String? = nil, _ ask: (APIClient) async throws -> T) async throws -> T {
        do { return try await ask(try signedIn()) } catch let no as APIError where ["BODY", "PLACE_INVALID"].contains(no.code) {
            throw MachineRefused(code: no.code, text: instead ?? L("The app and the server do not understand each other here: one of them is older. Bring both to the same version."))
        }
    }
    func extraFiles(_ projectId: String) async throws -> ExtraFiles { try await understood { try await $0.get("/api/projects/\(projectId)/machine-files") } }
    func chooseExtraFiles(_ projectId: String, _ files: [String]) async throws {
        try await understood { try await $0.send("/api/projects/\(projectId)/machine", method: .put, body: ProjectExtraFiles(extraFiles: files)) }
    }
    /// Which of them an agent takes for this project when it names none, and the machines that may work for it.
    func places(projectId: String) async throws -> [PlaceMachine] {
        try await (signedIn().get("/api/machines", query: Self.scope(nil, projectId)) as PlaceMachines).machines
    }
    func setDefault(_ projectId: String, _ machine: String?) async throws -> String? {
        try await setProject(projectId, ["defaultMachine": machine.map(JSONValue.string) ?? .null]).defaultMachine
    }
    func ofProject(_ projectId: String) async throws -> ProjectMachine { try await signedIn().get("/api/projects/\(projectId)/machine") }
    func setProject(_ projectId: String, _ what: [String: JSONValue]) async throws -> ProjectMachine {
        try await signedIn().put("/api/projects/\(projectId)/machine", body: JSONValue.object(what))
    }
    /// A turn is waited for, a copy is made behind the answer; fetching before the way back takes as long as the work is large.
    func move(_ chatId: String, _ wish: PlaceWish) async throws -> PlaceAnswer {
        let answer: PlaceAnswer = try await understood { try await $0.post("/api/chats/\(chatId)/place", body: wish, timeout: 600) }
        Task { await readCopies() }
        return answer
    }
    /// What it does when its machine is away; none for a chat in no copy, and on a server that does not know the question yet. A read that failed claims
    /// nothing; the next word of the server asks again.
    func readAway(_ chatId: String) async {
        do { aways[chatId] = try await (signedIn().get("/api/chats/\(chatId)/machine/away") as ChatAwayAnswer).away } catch let no as APIError where no.status == 404 { aways[chatId] = nil } catch {}
    }
    func setAway(_ chatId: String, _ word: String) async throws {
        aways[chatId] = try await (signedIn().put("/api/chats/\(chatId)/machine/away", body: ["whenAway": word]) as ChatAwayAnswer).away
    }

    /// nil: nothing to choose, also on a server that does not know the question yet.
    func data(_ chatId: String) async throws -> MachineData? {
        do { return try await signedIn().get("/api/chats/\(chatId)/machine/data") } catch let no as APIError where no.status == 404 { return nil }
    }
    func chooseData(_ chatId: String, _ body: MachineDataBody) async throws { try await signedIn().send("/api/chats/\(chatId)/machine/data", body: body) }

    /// The same question once more about the data a service has there already.
    func askData(_ chatId: String, _ serviceId: Int) async throws { try await signedIn().send("/api/chats/\(chatId)/machine/data", body: ["ask": String(serviceId)]) }

    // ── Services in the folder of a chat ───────────────────────────────────────────────────────────────────────────────────

    /// nil: a server that does not know them yet.
    func services(_ chatId: String) async throws -> MachineServices? {
        do { return try await signedIn().get("/api/chats/\(chatId)/machine/services") } catch let no as APIError where no.status == 404 { return nil }
    }
    /// `instance` names the project before the slash: another copy may be one of another project.
    private func service(_ id: Int, _ what: String, _ instance: String) -> (String, [URLQueryItem]) {
        ("/api/projects/\(instance.split(separator: "/").first ?? "")/services/\(id)/\(what)", [URLQueryItem(name: "instance", value: instance)])
    }
    func startService(_ id: Int, in instance: String) async throws {
        let (path, query) = service(id, "start", instance)
        try await signedIn().send(path, query: query, body: ["mode": "simple"], timeout: 120)
    }
    /// The server says why one has not ended, for instance that the machine is away and it ends at the next contact.
    func stopService(_ id: Int, in instance: String) async throws {
        struct Stopped: Decodable { let stopped: Bool?; let error: String? }
        let (path, query) = service(id, "stop", instance)
        let said: Stopped = try await signedIn().post(path, query: query, body: [String: String](), timeout: 120)
        if said.stopped != true { throw MachineRefused(code: nil, text: said.error ?? L("It did not end.")) }
    }
    func serviceLog(_ id: Int, in instance: String) async throws -> String {
        struct Log: Decodable { let log: String? }
        let (path, query) = service(id, "log", instance)
        return (try await signedIn().get(path, query: query) as Log).log ?? ""
    }

    // ── Turns ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

    private struct Active: Decodable { struct Item: Decodable { let kind: String?; let chatId: String?; let phase: String? }; let items: [Item] }
    /// The chats that work now, also between two steps of a workflow. One that waits for an answer or at a limit does not.
    func turnsNow() async throws -> Set<String> {
        let active: Active = try await signedIn().get("/api/active-runs")
        return Set(active.items.compactMap { $0.kind == "chat" || ($0.kind == "workflow" && $0.phase == "running") ? $0.chatId : nil })
    }
    /// All of them: one that cannot be stopped does not keep the others running, and is told at the end.
    func stop(_ chats: [String]) async throws {
        var failed: Error?
        for id in chats { do { try await signedIn().send("/api/chats/\(id)/stop") } catch { failed = failed ?? error } }
        if let failed { throw failed }
    }
    private var runTick = 0
    private var waitingForRun: [CheckedContinuation<Void, Never>] = []
    private func aRunChanged() {
        runTick += 1
        let waiting = waitingForRun
        waitingForRun = []
        for one in waiting { one.resume() }
    }
    /// Stops them and waits until none of them runs any more; the event `run` tells when to look again.
    func stopAndWait(_ chats: [String]) async throws {
        guard !chats.isEmpty else { return }
        try await stop(chats)
        while true {
            let tick = runTick
            if try await turnsNow().isDisjoint(with: chats) { return }
            if tick == runTick { await withCheckedContinuation { waitingForRun.append($0) } }
        }
    }
}
