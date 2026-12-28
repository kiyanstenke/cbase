import SwiftUI

/// Another name for a project (long-press on its row in `ProjectsPane`), like the web's `ProjectRename.tsx`. Only the name changes: its folder, its
/// containers and what runs in them keep theirs, and the sheet says so.
struct ProjectRenameSheet: View {
    /// The server refuses more (projects/routes.js PROJECT_NAME_MAX).
    static let most = 120

    let client: APIClient
    let project: Project
    @EnvironmentObject private var state: AppState
    @Environment(\.dismiss) private var dismiss
    @StateObject private var told = Told()
    @State private var name: String
    @State private var saving = false

    init(client: APIClient, project: Project) {
        self.client = client
        self.project = project
        _name = State(initialValue: project.name)
    }

    private var next: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }
    /// Counted like the server and the web: by code points.
    private var long: Bool { next.unicodeScalars.count > Self.most }

    var body: some View {
        NavigationStack {
            CbForm {
                Section {
                    TextField(L("Project name"), text: $name)
                        .submitLabel(.done)
                        .onSubmit { Task { await save() } }
                        .accessibilityIdentifier("project-rename-field")
                    ToldLine(told: told)
                } footer: {
                    Text(long ? L("At most {n} characters.", ["n": Self.most]) : L("The folder of the project keeps its name."))
                }
            }
            .navigationTitle(L("Rename project"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                SheetClose(label: L("Cancel"), locked: saving) { dismiss() }
                ToolbarItem(placement: .confirmationAction) {
                    Button(L("Save")) { Task { await save() } }
                        .disabled(next.isEmpty || long || next == project.name || saving)
                        .accessibilityIdentifier("project-rename-save")
                }
            }
        }
    }

    private struct Wish: Encodable { let name: String }

    private func save() async {
        let wanted = next
        guard !wanted.isEmpty, !long, wanted != project.name, !saving else { return }
        saving = true
        defer { saving = false }
        guard await told.send({ try await client.send("/api/projects/\(project.id)", method: .patch, body: Wish(name: wanted)) }) else { return }
        state.projectRenamed(project.id, to: wanted)
        dismiss()
    }
}
