import SwiftUI

// Which machine an agent takes for this project when it starts or moves a chat and names none (web: components/machines/ProjectMachine.tsx). With one
// machine there is nothing to choose, so the row only appears with several that may work here. Without a choice the agent asks. Below it what a new chat
// in a copy does when its machine is away.

@MainActor
final class ProjectMachineChoice: ObservableObject {
    @Published private(set) var list: [PlaceMachine] = []
    @Published private(set) var unread = ""

    var chosen: String { list.first { $0.isDefault }?.id ?? "" }
    var offered: [PlaceMachine] { list.filter { $0.allowed != "no" || $0.isDefault } }
    /// What was chosen for new chats when their machine is away; nil: not read, or a server that does not know the choice yet.
    @Published private(set) var away: ProjectMachine?
    var several: Bool { list.filter { $0.allowed != "no" }.count > 1 || !chosen.isEmpty }
    var asksAway: Bool { away?.whenAway != nil && !offered.isEmpty }
    var shown: Bool { !unread.isEmpty || several || asksAway }

    func read(_ store: MachinesStore, _ projectId: String) async {
        // Without a machine there is nothing to ask for.
        guard store.here?.isEmpty == false else { list = []; away = nil; unread = ""; return }
        do { list = try await store.places(projectId: projectId); away = try await store.ofProject(projectId); unread = "" } catch is CancellationError {} catch { unread = error.localizedDescription }
    }
    func pick(_ store: MachinesStore, _ projectId: String, _ id: String) async throws {
        let now = try await store.setDefault(projectId, id.isEmpty ? nil : id)
        for i in list.indices { list[i].isDefault = list[i].id == now }
    }
    func set(_ store: MachinesStore, _ projectId: String, _ key: String, _ value: JSONValue) async throws { away = try await store.setProject(projectId, [key: value]) }
}

struct ProjectMachineRow: View {
    let store: MachinesStore
    @ObservedObject var choice: ProjectMachineChoice
    let projectId: String
    @StateObject private var told = Told()

    var body: some View {
        if !choice.unread.isEmpty { CbUnread(reason: choice.unread) { await choice.read(store, projectId) } } else {
            if choice.several {
                Picker(L("Machine for agents"), selection: Binding(get: { choice.chosen }, set: { id in Task { await told.send { try await choice.pick(store, projectId, id) } } })) {
                    Text(L("Agent asks")).tag("")
                    ForEach(choice.offered) { Text(verbatim: $0.name).tag($0.id) }
                }
                .cbFont(15)
                .accessibilityIdentifier("project-machine")
            }
            if choice.asksAway, let away = choice.away {
                Picker(L("When the machine of a new chat is away"), selection: Binding(get: { away.whenAway ?? "wait" }, set: { change("whenAway", .string($0)) })) {
                    Text(L("Wait")).tag("wait")
                    Text(L("Go on on the server")).tag("server")
                }
                .cbFont(15)
                .accessibilityIdentifier("project-machine-away")
                minutes(L("Goes on on the server after"), "awayMinutes", away.awayMinutes, usual: 5)
                minutes(L("Goes back when it has been there for"), "backMinutes", away.backMinutes, usual: 2)
            }
        }
        ToldLine(told: told)
    }
    private func change(_ key: String, _ value: JSONValue) { Task { await told.send { try await choice.set(store, projectId, key, value) } } }
    private func minutes(_ title: String, _ key: String, _ now: Int?, usual: Int) -> some View {
        Picker(title, selection: Binding(get: { now ?? 0 }, set: { change(key, $0 == 0 ? .null : .number(Double($0))) })) {
            Text(L("{n} minutes (usual)", ["n": usual])).tag(0)
            ForEach(Set([1, 2, 5, 10, 15, 30, 60] + (now.map { [$0] } ?? [])).sorted(), id: \.self) { n in
                Text(n == 1 ? L("1 minute") : L("{n} minutes", ["n": n])).tag(n)
            }
        }
        .cbFont(15)
        .accessibilityIdentifier("project-machine-\(key)")
    }
}
