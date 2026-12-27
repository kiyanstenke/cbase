import SwiftUI

// Which machine an agent takes for this project when it starts or moves a chat and names none (web: components/machines/ProjectMachine.tsx). With one
// machine there is nothing to choose, so the row only appears with several that may work here. Without a choice the agent asks.

@MainActor
final class ProjectMachineChoice: ObservableObject {
    @Published private(set) var list: [PlaceMachine] = []
    @Published private(set) var unread = ""

    var chosen: String { list.first { $0.isDefault }?.id ?? "" }
    var offered: [PlaceMachine] { list.filter { $0.allowed != "no" || $0.isDefault } }
    var shown: Bool { !unread.isEmpty || list.filter { $0.allowed != "no" }.count > 1 || !chosen.isEmpty }

    func read(_ store: MachinesStore, _ projectId: String) async {
        // Without a machine there is nothing to ask for.
        guard store.here?.isEmpty == false else { list = []; unread = ""; return }
        do { list = try await store.places(projectId: projectId); unread = "" } catch is CancellationError {} catch { unread = error.localizedDescription }
    }
    func pick(_ store: MachinesStore, _ projectId: String, _ id: String) async throws {
        let now = try await store.setDefault(projectId, id.isEmpty ? nil : id)
        for i in list.indices { list[i].isDefault = list[i].id == now }
    }
}

struct ProjectMachineRow: View {
    let store: MachinesStore
    @ObservedObject var choice: ProjectMachineChoice
    let projectId: String
    @StateObject private var told = Told()

    var body: some View {
        if !choice.unread.isEmpty { CbUnread(reason: choice.unread) { await choice.read(store, projectId) } } else {
            Picker(L("Machine for agents"), selection: Binding(get: { choice.chosen }, set: { id in Task { await told.send { try await choice.pick(store, projectId, id) } } })) {
                Text(L("Agent asks")).tag("")
                ForEach(choice.offered) { Text(verbatim: $0.name).tag($0.id) }
            }
            .cbFont(15)
            .accessibilityIdentifier("project-machine")
        }
        ToldLine(told: told)
    }
}
