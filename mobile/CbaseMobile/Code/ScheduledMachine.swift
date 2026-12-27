import SwiftUI

// Where a new job of a project works: on the server, or on a connected machine in a copy of the project. What stands against one is said at it, and what
// follows from it (a copy, waiting, no questions, nobody signed in) below. Afterwards the place is changed in the header of the chat. Twin of the choice
// in web/src/components/scheduled/JobDialog.tsx, with the same words; the rules are Models/MachineRules.swift.
//
// Identifiers: `scheduled-machine`, `scheduled-machine-note`, `scheduled-machine-missing`, `scheduled-machine-mode`.
struct JobMachineChoice: View {
    @ObservedObject var place: JobPlace
    let projectId: String
    let provider: String
    let permissionMode: String

    var body: some View {
        let machines = place.machines, chosen = place.chosen
        Group {
            if !machines.isEmpty {
                choice
                if let machine = machines.first(where: { $0.id == chosen }) {
                    note(L("It works in a copy of the project on {name}. A run that is due while {name} is not connected waits for it; what it changes comes back as a branch.", ["name": machine.name]), "note")
                    if let missing = MachineRules.missing(machine.checks, provider: provider) { note(missing.text, "missing", warns: true) }
                    if permissionMode == "bypassPermissions" { note(L("Runs without asking, as you: it can read and change what you can."), "mode", warns: true) }
                }
            } else if !place.unread.isEmpty {
                note(place.unread, "unread", warns: true)
            }
        }
    }
    /// Why it cannot be chosen; empty: it can.
    private func why(_ m: PlaceMachine) -> String {
        MachineRules.situationText(MachineRules.placeRow(m, nil, .init(workspaceId: "", projectId: projectId)), projectId: projectId)
    }
    private var choice: some View {
        // The whole row opens it, like the pickers around it; a picker could not say at an entry why it cannot be chosen.
        Menu {
            entry(L("On the server"), on: place.chosen == nil) { place.chosen = nil }
            ForEach(place.machines) { m in
                let why = why(m)
                entry(m.name, why, on: place.chosen == m.id) { place.chosen = m.id }.disabled(!why.isEmpty)
            }
        } label: {
            HStack(spacing: 5) {
                Text(L("Where it works")).foregroundStyle(CbColor.text)
                Spacer(minLength: 8)
                Text(verbatim: place.machines.first { $0.id == place.chosen }?.name ?? L("On the server")).multilineTextAlignment(.trailing)
                Image(systemName: "chevron.up.chevron.down").imageScale(.small).accessibilityHidden(true)
            }
            .contentShape(Rectangle())
        }
        .accessibilityIdentifier("scheduled-machine")
    }
    private func entry(_ title: String, _ why: String = "", on: Bool, _ choose: @escaping () -> Void) -> some View {
        Button(action: choose) {
            if on { Label(title, systemImage: "checkmark") } else { Text(verbatim: title) }
            if !why.isEmpty { Text(verbatim: why) }
        }
    }
    private func note(_ text: String, _ what: String, warns: Bool = false) -> some View {
        MachineSentence(text: text, warns: warns).accessibilityIdentifier("scheduled-machine-\(what)")
    }
}

/// The machines for the project that is chosen, and the choice among them. The form reads it, not the row: a row that shows nothing yet never appears,
/// and what waits for its appearance never begins.
@MainActor
final class JobPlace: ObservableObject {
    @Published var chosen: String?
    @Published private(set) var machines: [PlaceMachine] = []
    @Published private(set) var unread = ""

    func read(_ store: MachinesStore, _ projectId: String) async {
        chosen = nil
        machines = []
        unread = ""
        guard !projectId.isEmpty else { return }
        do {
            let there = try await store.places(projectId: projectId)
            if !Task.isCancelled { machines = there }
        } catch let no as APIError where no.status == 404 {} catch { if !Task.isCancelled { unread = error.localizedDescription } }
    }
}
