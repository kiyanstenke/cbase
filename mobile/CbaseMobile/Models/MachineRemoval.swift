import Foundation

// Taking a machine off, as the sheet sees it (Settings/MachineSheets.swift). Twin of RemoveMachine in web/src/components/machines/MachineEnds.tsx.
//
// What the server has not fetched would be lost to it, and no channel is left afterwards to fetch it over: where the machine is there, its turns
// end first, then the work comes, and only what is safe goes without another question. Else it is said what stays behind.
// THE MACHINE is the one of the store: one that comes back while the sheet is open has its work fetched like any other.
// WHO WORKS THERE is asked anew for each question. Where nobody could say it, that is what stands there, and only an explicit yes goes on.
@MainActor
final class MachineRemoval: ObservableObject {
    struct There: Equatable {
        /// nil: nobody knows, `reason` says why.
        var copies: [MachineCopy]?
        var running: Set<String>?
        var reason = ""
        var unknown: Bool { copies == nil || running == nil }
        /// The chats that work there.
        var chats: [MachineCopy.Worker] { (copies ?? []).flatMap(\.chats) }
        var runs: [MachineCopy.Worker] { chats.filter { running?.contains($0.id) == true } }
        /// Folders with work that is not on the server, and no chat in them.
        var alone: [MachineCopy] { (copies ?? []).filter { $0.chats.isEmpty && MachineRules.holdsWork($0) } }
        /// The moments of the last state the server has of that work; 0: never.
        var states: [Double] { ((copies ?? []).filter { !$0.chats.isEmpty && $0.kind == "copy" } + alone).map { $0.fetchedAt ?? 0 } }
    }

    private let opened: OwnMachine
    var machine: OwnMachine { store.machine(opened.id) ?? opened }
    @Published private(set) var there: There?
    /// It was tried, and something stays there: the next yes means that.
    @Published private(set) var anyway = false
    @Published private(set) var ending = false
    @Published private(set) var busy = false
    @Published private(set) var error = ""
    private var closed = false
    private let store: MachinesStore

    init(store: MachinesStore, machine: OwnMachine) {
        self.store = store
        opened = machine
    }

    /// Thought better of it, also while the turns end.
    func close() { closed = true }

    func look() async { there = await lookThere() }
    /// It went away or came back: who works there is asked anew, and one that is there again gets another try at fetching.
    func turned() async {
        guard !busy else { return }
        if machine.connected { anyway = false; error = "" }
        await look()
    }
    private func lookThere() async -> There {
        let copies = await store.copiesNow(machine.id)
        var now = There(copies: copies, running: nil, reason: copies == nil ? store.copiesReason : "")
        do { now.running = try await store.turnsNow() } catch { if now.reason.isEmpty { now.reason = error.localizedDescription } }
        return now
    }

    /// True once it is gone.
    func remove() async -> Bool {
        guard !busy, let there else { return false }
        busy = true
        error = ""
        defer { busy = false; ending = false }
        do {
            if machine.connected, !anyway, !there.unknown, !(try await fetchFirst()) { return false }
            guard !closed else { return false }
            try await store.remove(machine.id)
            return true
        } catch is CancellationError { return false } catch {
            self.error = error.localizedDescription
            return false
        }
    }

    /// False: nobody could say who works there, which the sheet now shows.
    private func fetchFirst() async throws -> Bool {
        let now = await lookThere()
        there = now
        guard let copies = now.copies, let running = now.running else { return false }
        let inside = now.chats.map(\.id).filter(running.contains)
        ending = !inside.isEmpty
        try await store.stopAndWait(inside)
        ending = false
        var failed: Error?
        for c in copies where c.kind == "copy" && c.state == "ready" && (!c.chats.isEmpty || MachineRules.holdsWork(c)) {
            do { try await store.fetch(c.id) } catch { failed = failed ?? error }
        }
        let after = await store.copiesNow(machine.id)
        if let after { there = There(copies: after, running: []) }
        guard failed == nil, let after, !after.contains(where: MachineRules.holdsWork) else {
            anyway = true
            let why = failed?.localizedDescription ?? (after == nil ? store.copiesReason : "")
            throw MachineRefused(code: nil, text: [why, L("Remove it anyway and the work that was not fetched stays only in its folders on {name}.", ["name": machine.name])].filter { !$0.isEmpty }.joined(separator: " "))
        }
        return true
    }
}
