import Foundation

// The connected machines, as the app computes them: what a row says, what may be chosen, what a permission still waits for, what stands at a
// chat that works on one. Twin of web/src/lib/machines.ts, with the same words; web/test/ios-machines.test.mjs runs both on the same cases.
// No view, no request, no operating system: a machine has a name, a reported system as text and capabilities.
//
// A PERMISSION IS A WISH until the machine has noted it (`confirmed`). Nothing here calls a wish allowed.
enum MachineRules {
    // ── A chat on a machine ────────────────────────────────────────────────────────────────────────────────────────────────

    private static let prefix = "machine-"
    /// "machine-<id>" → "<id>": the folder a chat works in; nil everywhere else.
    static func copyId(_ instance: String?) -> String? {
        let v = (instance ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        return v.hasPrefix(prefix) && v.count > prefix.count ? String(v.dropFirst(prefix.count)) : nil
    }
    /// The code view of such a chat. The chat says where, nothing else does.
    static func base(_ chatId: String) -> String { "/api/chats/\(chatId)/code" }

    // ── What may be chosen ─────────────────────────────────────────────────────────────────────────────────────────────────

    struct Scope: Hashable, Sendable {
        let workspaceId: String
        let projectId: String?
    }
    /// What the wishes say for a chat, "yes", "no" or "unconfirmed": one for a workspace holds for its projects and for its chats without one.
    static func allowed(by grants: [MachineGrant], _ scope: Scope) -> String {
        let fitting = grants.filter { $0.kind == "workspace" ? $0.ref == scope.workspaceId : scope.projectId != nil && $0.ref == scope.projectId }
        return fitting.contains { $0.confirmed } ? "yes" : fitting.isEmpty ? "no" : "unconfirmed"
    }

    enum Situation: String, Sendable { case ready, stopped, forbidden, unconfirmed, away }
    struct PlaceRow: Hashable, Identifiable, Sendable {
        let id: String
        let name: String
        let situation: Situation
        /// A phone has said yes already: the machine only has to hear of it.
        let approved: Bool
        /// A phone the machine knows can say yes.
        let phone: Bool
        let isDefault: Bool
    }
    /// `own`: the machine as the gateway knows it, nil where it has not been read: then nothing is claimed about the permission, and the server
    /// says no if it has to. What stops a person first comes first: a stop, a missing permission, one nobody has confirmed, and only then that
    /// the machine is not there.
    static func placeRow(_ m: PlaceMachine, _ own: OwnMachine?, _ scope: Scope) -> PlaceRow {
        let may = m.allowed ?? own.map { allowed(by: $0.grants, scope) } ?? "yes"
        let situation: Situation = m.stopped || own?.stopped == true ? .stopped
            : may == "no" ? .forbidden : may == "unconfirmed" ? .unconfirmed : m.connected ? .ready : .away
        let waiting = (own?.grants ?? []).filter { allowed(by: [$0], scope) == "unconfirmed" }
        return PlaceRow(id: m.id, name: m.name, situation: situation,
                        approved: situation == .unconfirmed ? waiting.contains { $0.approved } : situation == .stopped && own?.startApproved == true,
                        phone: own?.phone ?? false, isDefault: m.isDefault)
    }
    /// Who can confirm: only what is possible is named.
    static func confirmText(name: String, phone: Bool, approved: Bool) -> String {
        approved ? L("Approved. Takes effect when {name} connects.", ["name": name])
            : phone ? L("Confirm on {name} or your iPhone", ["name": name]) : L("Confirm on {name}", ["name": name])
    }
    static func startAgainText(name: String, phone: Bool) -> String {
        phone ? L("Start again only on {name} or with your iPhone", ["name": name]) : L("Start again only on {name}", ["name": name])
    }
    /// Why a machine cannot be chosen now; "" when it can.
    static func situationText(_ r: PlaceRow, projectId: String?) -> String {
        switch r.situation {
        case .ready: ""
        case .stopped: r.approved ? confirmText(name: r.name, phone: r.phone, approved: true) : L("stopped##machine")
        case .forbidden: projectId != nil ? L("Not allowed for this project") : L("Not allowed for this workspace")
        case .unconfirmed: confirmText(name: r.name, phone: r.phone, approved: r.approved)
        case .away: L("not connected")
        }
    }

    // ── Permissions ────────────────────────────────────────────────────────────────────────────────────────────────────────

    /// `wished`: nobody has confirmed it; `approved`: a phone has, the machine does not know yet; `on`: it holds.
    enum GrantState: String, Sendable { case off, wished, approved, on }
    struct GrantNode: Hashable, Identifiable, Sendable {
        let wish: GrantWish
        let state: GrantState
        /// Through its workspace.
        var covered = false
        var id: String { "\(wish.kind):\(wish.ref)" }
    }
    struct GrantWorkspace: Hashable, Identifiable, Sendable {
        let node: GrantNode
        let projects: [GrantNode]
        var id: String { node.id }
    }
    struct Place: Sendable {
        let id: String
        let name: String
        var projects: [Place] = []
    }
    private static func state(_ g: MachineGrant?) -> GrantState {
        guard let g else { return .off }
        return g.confirmed ? .on : g.approved ? .approved : .wished
    }
    /// The permissions as a tree; a workspace covers its projects. `rest`: what is wished for something that is no longer there; it can only be
    /// taken away.
    static func grantTree(_ workspaces: [Place], _ grants: [MachineGrant]) -> (tree: [GrantWorkspace], rest: [GrantNode]) {
        func of(_ kind: String, _ ref: String) -> MachineGrant? { grants.first { $0.kind == kind && $0.ref == ref } }
        let tree = workspaces.map { w -> GrantWorkspace in
            let whole = state(of("workspace", w.id))
            return GrantWorkspace(node: GrantNode(wish: GrantWish(kind: "workspace", ref: w.id, name: w.name), state: whole), projects: w.projects.map { p in
                let mine = state(of("project", p.id)), covered = whole != .off && mine != .on
                return GrantNode(wish: GrantWish(kind: "project", ref: p.id, name: p.name), state: covered ? whole : mine, covered: covered)
            })
        }
        let there = Set(tree.flatMap { [$0.node.id] + $0.projects.map(\.id) })
        return (tree, grants.filter { !there.contains("\($0.kind):\($0.ref)") }.map { GrantNode(wish: $0.wish, state: state($0)) })
    }
    /// The whole list after one switch: the gateway takes it as it is, and what is missing in it is taken away on the machine.
    static func grants(_ grants: [GrantWish], with wish: GrantWish, on: Bool) -> [GrantWish] {
        let others = grants.filter { !($0.kind == wish.kind && $0.ref == wish.ref) }
        return on ? others + [GrantWish(kind: wish.kind, ref: wish.ref, name: String(wish.name.prefix(120)))] : others
    }
    /// The chats on this machine that lose their permission when only `left` stays of `now`: one that had none before loses nothing, and what is
    /// only wished for covers nobody.
    static func chatsWithout(_ copies: [MachineCopy], machineId: String, now: [MachineGrant], left: [GrantWish]) -> [MachineCopy.Worker] {
        let stays = now.filter { g in left.contains { $0.kind == g.kind && $0.ref == g.ref } }
        func covered(_ c: MachineCopy, _ list: [MachineGrant]) -> Bool { allowed(by: list, Scope(workspaceId: c.workspaceId, projectId: c.projectId)) == "yes" }
        return copies.filter { $0.machineId == machineId && covered($0, now) && !covered($0, stays) }.flatMap(\.chats)
    }
    /// Work that is not on the server. A server that does not say (`dirty`) is asked by its last fetch.
    static func holdsWork(_ c: MachineCopy) -> Bool { c.kind == "copy" && c.state == "ready" && (c.dirty ?? (c.fetchedAt == nil)) }

    // ── The line at a chat ─────────────────────────────────────────────────────────────────────────────────────────────────

    /// What the server said last of the turn of a chat there (event `machine_run`). `waits`: the turn stands until the machine is back.
    struct Run: Hashable, Sendable {
        let waits: Bool
        let since: Double
    }
    /// The chat and what holds for it now; `run` nil: nothing stands in the way. nil: not such an event.
    static func run(from event: JSONValue) -> (chatId: String, run: Run?)? {
        guard event["type"]?.stringValue == "machine_run", case .string(let chatId)? = event["chatId"] else { return nil }
        guard event["reachable"]?.boolValue == false else { return (chatId, nil) }
        return (chatId, Run(waits: event["waits"]?.boolValue == true, since: event["since"]?.doubleValue ?? 0))
    }
    struct Notice: Hashable, Sendable {
        enum Kind: String, Sendable { case stopped, gone, forbidden, unconfirmed, running, waiting, away }
        let kind: Kind
        var name = ""
        var since = 0.0
        var phone = false
        var approved = false
        var ofProject = false
    }
    /// `machine`: nil once the list is read and does not carry it. `onServer`: the model of this chat works on the server and only its tools there.
    static func notice(machine: PlaceMachine?, own: OwnMachine?, run: Run?, busy: Bool, onServer: Bool, scope: Scope) -> Notice? {
        guard let machine else { return Notice(kind: .gone) }
        let row = placeRow(machine, own, scope)
        let since = run.map(\.since).flatMap { $0 > 0 ? $0 : nil } ?? machine.lastSeenAt
        func say(_ kind: Notice.Kind) -> Notice { Notice(kind: kind, name: machine.name, since: since, phone: row.phone, approved: row.approved, ofProject: scope.projectId != nil) }
        switch row.situation {
        case .stopped: return say(.stopped)
        case .forbidden: return say(.forbidden)
        case .unconfirmed: return say(.unconfirmed)
        case .ready, .away: break
        }
        if machine.connected && run == nil { return nil }
        if busy || run != nil { return say(run.map(\.waits) ?? onServer ? .waiting : .running) }
        return say(.away)
    }
    static func noticeText(_ n: Notice, when: String) -> String {
        let name = ["name": n.name]
        func confirm() -> String { confirmText(name: n.name, phone: n.phone, approved: n.approved) }
        switch n.kind {
        case .gone: return L("cbase does not know the machine of this chat any more.")
        case .stopped: return "\(L("Everything on {name} is stopped.", name)) \(n.approved ? confirm() : "\(startAgainText(name: n.name, phone: n.phone)).")"
        case .forbidden: return "\(n.ofProject ? L("This project is no longer allowed on {name}.", name) : L("This workspace is no longer allowed on {name}.", name)) \(L("Nothing new of this chat starts there."))"
        case .unconfirmed: return "\(n.approved ? confirm() : "\(confirm()).") \(L("Until then nothing new of this chat starts there."))"
        case .running: return L("{name} is not reachable since {time}. The agent goes on working there; the history follows.", ["name": n.name, "time": when])
        case .waiting: return L("{name} is not reachable since {time}. The running command finishes there; the next step waits, because this model works on the server.", ["name": n.name, "time": when])
        case .away: return L("{name} is not connected. Wake it, or continue on the server.", name)
        }
    }
    struct Awaited: Sendable {
        let name: String
        var connected = true
        var slots: PlaceMachine.Slots?
    }
    /// Why a chat of a machine works on the server just now.
    static func awayText(_ a: ChatAway, when: String) -> String {
        if !a.machine.connected { return L("On the server since {time}, {name} is away", ["time": when, "name": a.machine.name]) }
        return a.goingBack == true ? L("Going back to {name}", ["name": a.machine.name]) : L("On the server since {time}, {name} is connected again", ["time": when, "name": a.machine.name])
    }
    /// Why a parked turn waits for its machine: `evidence` of the wait row, "places", "update" or "copy" (the one it begins in is still being made);
    /// anything else: it is not back yet, and `goesAt` says when the chat goes on on the server instead ("": it does not). `m` nil: which machine is not known here (yet), and still nobody waits for a limit.
    static func waitText(_ evidence: String, _ m: Awaited?, goesAt: String = "") -> String {
        guard let m else { return L("Waits for its machine.") }
        if evidence == "copy", m.connected { return L("Begins as soon as the copy on {name} stands.", ["name": m.name]) }
        if evidence == "places", let slots = m.slots { return L("Waits for a free place on {name} ({used} of {max})", ["name": m.name, "used": slots.used, "max": slots.max]) }
        if evidence == "update" { return L("{name} takes a new version of cbase first.", ["name": m.name]) }
        return !goesAt.isEmpty && evidence != "copy" ? L("Waits for {name}. If it is still away at {time}, the chat goes on on the server.", ["name": m.name, "time": goesAt]) : L("Waits until {name} is connected again.", ["name": m.name])
    }
    /// A moment, as short as it can be said: the time today, else the day with it.
    static func momentText(_ ms: Double, now: Date, locale: Locale) -> String {
        guard ms > 0 else { return "?" }
        let date = Date(timeIntervalSince1970: ms / 1000), calendar = Calendar.current
        let formatter = DateFormatter()
        formatter.locale = locale
        let day = calendar.isDate(date, inSameDayAs: now) ? "" : calendar.component(.year, from: date) == calendar.component(.year, from: now) ? "dMMM" : "dMMMyyyy"
        formatter.setLocalizedDateFormatFromTemplate(day + "jjmm")
        return formatter.string(from: date)
    }

    /// The newest copy made for this chat, as long as the chat is not in it: being made, or failed. One that was given up is no failure.
    static func moving(_ copies: [MachineCopy], chatId: String) -> MachineCopy? {
        let last = copies.filter { c in c.kind == "copy" && c.chatId == chatId && !c.chats.contains { $0.id == chatId } }.max { $0.createdAt < $1.createdAt }
        return last.flatMap { ["building", "error"].contains($0.state) ? $0 : nil }
    }
    /// Work of this chat that stands on the server and was not merged by anybody here: only once the chat works on the server again.
    static func cameBack(_ copies: [MachineCopy], chatId: String, instance: String?) -> MachineCopy? {
        guard copyId(instance) == nil else { return nil }
        return copies.filter { c in c.kind == "copy" && c.chatId == chatId && c.state == "ready" && (c.branches ?? []).contains { $0.hasWork } }.max { $0.createdAt < $1.createdAt }
    }
    /// How far a copy is, in a word or in percent. `connected` false: it waits for its machine, whatever was said last.
    static func stepText(_ step: CopyStep?, connected: Bool) -> String {
        if !connected || step?.waits == true { return L("waits until it is connected again") }
        if let total = step?.total, total > 0, let done = step?.done { return "\(min(100, Int((done / total * 100).rounded(.down)))) %" }
        switch step?.step {
        case "send": return L("sends the code")
        case "files": return L("sends files")
        case "build": return L("checks it out")
        case "fetch": return L("fetches the work")
        default: return L("prepares")
        }
    }

    /// `kind` or `kind reason` of a note → what it means; {name}: the machine. Without `reason` a kind stands for all of its reasons.
    static func noteText(_ key: String, name: String) -> String? {
        switch key {
        case "left-out secret": L("Looks like a secret")
        case "left-out large": L("Too large")
        case "left-out unreadable": L("Could not be read")
        case "left-out": L("No ordinary file")
        case "extra gone": L("Chosen, but no longer there")
        case "extra large": L("Files outside of Git that are too large to be offered by themselves")
        case "extra": L("Files outside of Git that were not chosen")
        case "worktree broken": L("A working folder that cannot be read")
        case "worktree": L("Another working folder of a repository")
        case "pointer": L("Large files (Git LFS) whose content is missing")
        case "stash": L("Stashes")
        case "unfinished": L("A merge or rebase was under way; it did not move along")
        case "broken": L("A repository that cannot be read")
        case "missing": L("A repository {name} does not have any more", ["name": name])
        case "gone": L("A repository that is no longer in the project here")
        case "new-repo file": L("A new repository; it lies as a file in the outputs of the chat")
        case "new-repo": L("A new repository; it is only on {name}", ["name": name])
        case "refused": L("Could not be taken over")
        default: nil
        }
    }
    struct NoteLine: Hashable, Identifiable, Sendable {
        let key: String
        let text: String
        var names: [String]
        var id: String { key }
    }
    /// One line per reason, in the order they were told; `more`: the server names only the first of them.
    static func noteLines(_ notes: [CopyNote]?, name: String) -> (lines: [NoteLine], more: Bool) {
        var lines: [NoteLine] = []
        for n in notes ?? [] where n.kind != "more" {
            let own = "\(n.kind) \(n.file != nil ? "file" : n.reason ?? "")", key = noteText(own, name: name) != nil ? own : n.kind
            let place = [n.repo, n.path].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: "/")
            let where_ = !place.isEmpty ? place : ["stash", "unfinished"].contains(n.kind) ? "" : "."
            let more = n.kind == "stash" ? n.count.map(String.init) ?? "" : (n.kind == "refused" ? n.reason : n.file) ?? ""
            let text = [where_, more].filter { !$0.isEmpty }.joined(separator: ": ")
            if !lines.contains(where: { $0.key == key }) { lines.append(NoteLine(key: key, text: noteText(key, name: name) ?? key, names: [])) }
            if !text.isEmpty, let i = lines.firstIndex(where: { $0.key == key }) { lines[i].names.append(text) }
        }
        return (lines, notes?.contains { $0.kind == "more" } ?? false)
    }

    // ── Connecting ─────────────────────────────────────────────────────────────────────────────────────────────────────────

    /// Letters and length of a code: server/gateway/machine-contract.js CODE_LETTERS, CODE_LENGTH.
    static let codeLetters = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
    static let codeLength = 8
    /// The greatest number of chats at once (LIMITS of the contract).
    static let maxChats = 8
    /// What was typed, as the gateway wrote it; nil as long as it is none. Case, spaces and dashes do not count.
    static func typedCode(_ text: String) -> String? {
        let code = text.uppercased().filter { !$0.isWhitespace && $0 != "-" }
        return code.count == codeLength && code.allSatisfy(codeLetters.contains) ? code : nil
    }
    /// The one line for a machine without the app.
    static func installLine(_ origin: String) -> String { "curl -fsSL \(origin)/gw/machine/install | sh" }
    /// The system as the machine reports it.
    static func platformText(_ p: MachinePlatform) -> String {
        if let name = p.name, !name.isEmpty { return name }
        return [p.os, p.arch].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " ")
    }
    /// Connected since the page was looked at last; for somebody who never looked, every one.
    static func new(_ machines: [OwnMachine], since looked: Double) -> [OwnMachine] { machines.filter { $0.createdAt > looked } }

    // ── Data ───────────────────────────────────────────────────────────────────────────────────────────────────────────────

    enum DataWay: String, Hashable, Sendable { case keep, copy, empty }
    /// What of a project stays on the machines when it is removed, with its databases; "" for nothing.
    static func staysText(_ copies: [MachineCopy], projectId: String) -> String {
        let names = copies.filter { $0.projectId == projectId && $0.state != "error" }.map { c in
            let data = (c.data ?? []).joined(separator: ", ")
            return (c.root.isEmpty ? L("a copy that is not finished") : c.root) + (data.isEmpty ? "" : " (\(L("with databases in Docker: {names}", ["names": data])))")
        }
        return names.isEmpty ? "" : L("This stays on your machines, and cbase can no longer open or delete it: {names}", ["names": names.joined(separator: ", ")])
    }
    /// What a data card opens with: what is there stays, a database that can be copied is, everything else starts empty.
    static func dataFirst(_ services: [MachineDataService]) -> [String: DataWay] {
        Dictionary(services.map { ($0.id, $0.there ? .keep : $0.copies == "dump" ? .copy : .empty) }, uniquingKeysWith: { a, _ in a })
    }
    /// The body of the choice. What stays as it is is not named; what is there and gets something else is replaced, and says so.
    static func dataChoices(_ services: [MachineDataService], _ ways: [String: DataWay]) -> [MachineDataChoice] {
        services.compactMap { s in
            guard let way = ways[s.id], way != .keep else { return nil }
            return MachineDataChoice(id: s.id, way: way.rawValue, replace: s.there ? true : nil)
        }
    }

    // ── What is there ──────────────────────────────────────────────────────────────────────────────────────────────────────

    /// A standing permission as its list shows it: the call, and where it holds ("" on the server). The rule itself names its machine by the id; one
    /// that neither list has any more was removed, and as long as they are not read nothing is claimed about it.
    static func permissionRule(_ rule: String, own: [OwnMachine]?, here: [PlaceMachine]?) -> (call: String, place: String) {
        guard let mark = rule.range(of: " @machine:", options: .backwards) else { return (rule, "") }
        let id = rule[mark.upperBound...]
        guard !id.isEmpty, id.utf8.allSatisfy({ (48...57).contains($0) || (65...90).contains($0) || (97...122).contains($0) || $0 == 95 || $0 == 45 }) else { return (rule, "") }
        let name = own?.first { $0.id == id }?.name ?? here?.first { $0.id == id }?.name ?? ""
        return (String(rule[..<mark.lowerBound]), name.isEmpty ? (here == nil ? L("Only on a connected machine") : L("Only on a machine that was removed")) : L("Only on {name}", ["name": name]))
    }

    /// What a system asks its person for, by the id the machine reports; an id nobody knows here is shown as it is.
    static func permissionText(_ id: String) -> String {
        switch id {
        case "desktop": L("Folder Desktop")
        case "documents": L("Folder Documents")
        case "downloads": L("Folder Downloads")
        case "local-network": L("Local network")
        default: id
        }
    }
    static func isoDate(_ text: String) -> Date? {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let d = f.date(from: text) { return d }
        f.formatOptions = [.withInternetDateTime]
        return f.date(from: text)
    }
    /// A sign-in is worth a word a week before it ends: after that, turns there no longer begin.
    static func signInEnds(_ s: MachineSignIn, now: Date) -> Bool {
        guard s.signedIn == true, let at = s.endsAt else { return false }
        return at.timeIntervalSince(now) < 7 * 86_400
    }
    /// The programs that think where they run. The model of every other provider works on the server.
    static func programName(_ provider: String) -> String? { provider == "claude" ? "Claude Code" : provider == "codex" ? "Codex" : nil }
    static func worksOnServer(_ provider: String) -> Bool { programName(provider) == nil }
    struct Missing: Hashable, Sendable {
        enum What: String, Sendable { case load, signin }
        let what: What
        let name: String
        var text: String {
            what == .load ? L("{provider} is not loaded there yet, so no turn could begin.", ["provider": name]) : L("Nobody is signed in to {provider} there, so no turn could begin.", ["provider": name])
        }
        /// What the button to the way out says.
        func way(_ machine: String) -> String {
            what == .load ? L("Load {provider} on {name}", ["provider": name, "name": machine]) : L("Sign in to {provider} on {name}", ["provider": name, "name": machine])
        }
    }
    /// What stands against a turn of this provider there, as measured; nil: nothing, or nobody has asked yet.
    static func missing(_ checks: MachineChecks?, provider: String) -> Missing? {
        guard let program = programName(provider), let cli = checks?.cli?.of(provider) else { return nil }
        if (cli.version ?? "").isEmpty { return Missing(what: .load, name: program) }
        return cli.signedIn == false ? Missing(what: .signin, name: provider == "claude" ? "Claude" : "Codex") : nil
    }

    /// Reading this folder may bring up a question of the system over there, which only somebody in front of that machine can answer: it guards the folder, and
    /// the machine has never put the question itself. What the system would say nobody can ask it, so this is a "may". `~` is the home of the person there.
    static func mayBeAsked(_ checks: MachineChecks?, _ path: String) -> Bool {
        let parts = path.trimmingCharacters(in: .whitespacesAndNewlines).components(separatedBy: "/")
        let home = parts[0] == "~" ? 1 : parts.count > 3 && parts[0].isEmpty && parts[1] == "Users" && !parts[2].isEmpty ? 3 : 0
        guard home > 0, parts.count > home, ["Desktop", "Documents", "Downloads"].contains(parts[home]) else { return false }
        return (checks?.permissions ?? []).contains { $0.id == parts[home].lowercased() && $0.state == "unasked" }
    }

    /// Which of the chosen files outside of Git hold secrets, said before the copy is made; "" when none does.
    static func secretsText(_ files: [ExtraFile], chosen: Set<String>) -> String {
        let named = 4, paths = files.filter { $0.secret == true && chosen.contains($0.path) }.map(\.path)
        guard !paths.isEmpty else { return "" }
        let names = paths.prefix(named).joined(separator: ", "), more = paths.count - named
        return L("These files go along, with the secrets in them: {names}", ["names": more > 0 ? L("{names} and {n} more", ["names": names, "n": more]) : names])
    }

    // ── What the gateway refuses ───────────────────────────────────────────────────────────────────────────────────────────

    /// The refusals of server/gateway/machine-contract.js CODES this app can meet: the gateway writes them in English only, the server of the
    /// person in their language. So only for answers of the gateway.
    static func refusal(_ code: String?) -> String? {
        switch code {
        case "BODY": L("The gateway does not take this value.")
        case "NOT_FOUND", "MACHINE_UNKNOWN": L("This machine is not connected to your account any more.")
        case "CODE_UNKNOWN": L("This code is unknown or has run out. The machine shows a new one when you start there again.")
        case "APPROVER_UNKNOWN": L("This iPhone is not known for this machine any more.")
        case "REV": L("The machine was changed somewhere else meanwhile. Try again.")
        case "NAME": L("Another machine has this name already.")
        case "FULL": L("You can connect at most 10 machines. Remove one first.")
        case "TOO_MANY": L("Too many attempts. Try again later.")
        case "SIGNATURE": L("The gateway could not check the signature. Add this iPhone again.")
        case "STOP_OTHER": L("It was stopped again meanwhile. Look at it once more.")
        case "GRANT_OTHER": L("What is wished for has changed meanwhile. Look at it once more.")
        default: nil
        }
    }
    static func refusalText(code: String?, message: String) -> String { refusal(code) ?? message }
}
