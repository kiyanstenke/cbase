import SwiftUI

// A chat changes its place: to a machine, back to the server, and what came back into the project. Twin of web/src/components/machines/
// {MoveChat,FolderChoice}.tsx, with the same words. Whatever ends or stays behind is said before the yes; a refusal of the server is a sentence and
// stands here. Work that cannot move is named by the server, and ends with the next yes.
//
// Identifiers: `machine-way-copy|folder`, `machine-extra`, `machine-extra-<path>`, `machine-extra-unread`, `machine-secrets`, `machine-mode`, `machine-mode-text`, `machine-thinks-here`,
// `machine-open-work`, `machine-move`, `machine-move-now`; `machine-back`, `machine-turn-ends`, `machine-services-end`, `machine-into`; `machine-bring-commit|open|agent|later`, `machine-came-<n>`,
// `machine-brought-<n>`; `machine-folder-path`, `machine-folder-up`, `machine-folder-<name>`, `machine-folder-asks`; `machine-no-project`.

/// The yes of both sheets: one button for a chat at rest, two where a turn runs.
private struct MoveButtons: View {
    let turn: Bool
    let yes: String
    var may = true
    @Binding var open: [OpenWork]?
    let error: String
    let running: Bool
    let move: (String) async -> Void

    var body: some View {
        if let open {
            Section { MachineSentence(text: "\(L("This cannot move along and ends:")) \(open.map(\.name).joined(separator: ", "))", warns: true).accessibilityIdentifier("machine-open-work") }
        }
        VaultErrorSection(text: error, identifier: "machine-error")
        MachineGo(title: turn ? L("After this turn") : open != nil ? L("End it and continue") : yes, running: running, disabled: !may, identifier: "machine-move") { await move("afterTurn") }
        if turn {
            Section {
                Button(L("Stop and move now")) { Task { await move("now") } }
                    .frame(maxWidth: .infinity)
                    .disabled(running || !may)
                    .accessibilityIdentifier("machine-move-now")
            }
        }
    }
}
struct OpenWork: Hashable { let name: String }

/// One attempt of a move, for both sheets.
@MainActor
private final class Move: ObservableObject {
    @Published var open: [OpenWork]?
    @Published var error = ""
    @Published var running = false

    func go(_ store: MachinesStore, _ work: () async throws -> (String, PlaceWish)) async -> PlaceAnswer? {
        guard !running else { return nil }
        running = true
        error = ""
        defer { running = false }
        do {
            var (chatId, wish) = try await work()
            if open != nil { wish.endWork = true }
            return try await store.move(chatId, wish)
        } catch let no as APIError where no.code == "OPEN_WORK" {
            let names = no.body?["open"]?.arrayValue?.compactMap { $0["name"]?.stringValue } ?? []
            if names.isEmpty { error = no.message } else { open = names.map(OpenWork.init) }
        } catch is CancellationError {} catch { self.error = error.localizedDescription }
        return nil
    }
}

struct ChatMoveSheet: View {
    @EnvironmentObject private var state: AppState
    @ObservedObject var model: ChatViewModel
    @ObservedObject var store: MachinesStore
    let machineId: String
    @Environment(\.dismiss) private var dismiss
    @StateObject private var moving = Move()
    @State private var inFolder = false
    @State private var folder = ""
    @State private var extra: ExtraFiles?
    /// Why the files outside of Git could not be read; nil: they are being read.
    @State private var unread: String?
    @State private var chosen: Set<String> = []
    @State private var openFiles = false
    @StateObject private var signIn = MachineSigning()

    /// nil: a chat without a project has nothing to copy, it works in a folder.
    private var project: Project? { model.projects(in: state).first { $0.id == model.chat.projectId } }
    private var byFolder: Bool { inFolder || project == nil }
    private var name: String { store.name(machineId) }

    var body: some View {
        MachineSheetFrame(title: L("Continue on {name}", ["name": name]), locked: moving.running, close: { dismiss() }) {
            MachineMissing(store: store, signIn: signIn, machineId: machineId, provider: model.providerNow)
            if let project {
                Section {
                    MachineWay(title: L("In a copy of {project}", ["project": project.name]), hint: L("With all branches and open changes. Its work comes back to the server as branches."), on: !inFolder, identifier: "machine-way-copy") { inFolder = false }
                    MachineWay(title: L("In a folder that is there"), hint: L("Nothing is copied, and nothing comes back."), on: inFolder, identifier: "machine-way-folder") { inFolder = true }
                }
            }
            if project == nil { Section { MachineSentence(text: L("A copy needs a project. Choose one for this chat first.")).accessibilityIdentifier("machine-no-project") } }
            if byFolder { MachineFolderChoice(store: store, machineId: machineId, busy: moving.running, chatId: model.isDraft ? nil : model.chat.id, projectId: model.chat.projectId, workspaceId: model.workspace.id, path: $folder) } else { files }
            mode
            if MachineRules.worksOnServer(model.providerNow) {
                Section {
                    MachineSentence(text: L("The model of this chat works on the server. Without a connection to {name} only the running command finishes there; the next step waits until it is back.", ["name": name]))
                        .accessibilityIdentifier("machine-thinks-here")
                }
            }
            MoveButtons(turn: model.busy, yes: L("Continue there"), may: !byFolder || !folder.trimmingCharacters(in: .whitespaces).isEmpty, open: $moving.open, error: moving.error, running: moving.running) { when in
                let answer = await moving.go(store) {
                    if !byFolder, let project, extra?.offered.isEmpty == false { try await store.chooseExtraFiles(project.id, chosen.sorted()) }
                    try await model.ensureServerChat()
                    return (model.chat.id, PlaceWish(place: machineId, folder: byFolder ? folder.trimmingCharacters(in: .whitespaces) : nil, when: when))
                }
                if let answer {
                    model.moved(answer)
                    dismiss()
                }
            }
        }
        .task { await readFiles() }
        .onDisappear { signIn.end() }
    }

    private func readFiles() async {
        guard let project else { return }
        do {
            let list = try await store.extraFiles(project.id)
            extra = list
            chosen = Set(list.files.filter { $0.chosen == true }.map(\.path))
            openFiles = !list.asked
        } catch is CancellationError {} catch { unread = error.localizedDescription }
    }

    /// Without the list the server takes what it would take anyway: that is said as long as the list is missing.
    @ViewBuilder
    private var files: some View {
        if let extra {
            let offered = extra.offered, secrets = MachineRules.secretsText(extra.files, chosen: chosen)
            if !secrets.isEmpty { Section { MachineSentence(text: secrets, warns: true).accessibilityIdentifier("machine-secrets") } }
            if !offered.isEmpty {
                Section {
                    DisclosureGroup(isExpanded: $openFiles) {
                        ForEach(offered) { f in
                            let on = chosen.contains(f.path)
                            Button { if on { chosen.remove(f.path) } else { chosen.insert(f.path) } } label: {
                                HStack(spacing: 10) {
                                    Image(systemName: on ? "checkmark.square.fill" : "square").font(.symbol(16)).foregroundStyle(on ? AnyShapeStyle(.tint) : AnyShapeStyle(CbColor.textMuted))
                                    Text(verbatim: f.path).cbFont(13, design: .monospaced).foregroundStyle(CbColor.text).lineLimit(2).truncationMode(.middle)
                                    Spacer(minLength: 8)
                                    Text(verbatim: formatBytes(f.size)).font(.caption).foregroundStyle(CbColor.textMuted)
                                }
                                .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                            .accessibilityAddTraits(on ? .isSelected : [])
                            .accessibilityIdentifier("machine-extra-\(f.path)")
                        }
                        if extra.more { Text(L("There are more than are shown here; they stay behind.")).font(.caption).foregroundStyle(CbColor.textMuted) }
                    } label: {
                        // Not on the group: its rows would lose their own identifiers.
                        Text(L("Files outside of Git: {n} of {m} go along", ["n": chosen.count, "m": offered.count])).font(.subheadline).accessibilityIdentifier("machine-extra")
                    }
                }
            }
        } else {
            Section {
                VStack(alignment: .leading, spacing: 4) {
                    MachineSentence(text: unread.map { L("Which files outside of Git there are could not be read: {error}", ["error": $0]) } ?? L("Looks for files outside of Git …"))
                    MachineSentence(text: L("Without a choice .env files go along, with the secrets in them, or what was chosen for this project before; the others stay behind."))
                }
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("machine-extra-unread")
            }
        }
    }

    /// What the agent may do there without asking, with the switch of the chat: on a machine it is the person's own computer.
    private var mode: some View {
        let now = model.chat.permissionMode.isEmpty ? "bypassPermissions" : model.chat.permissionMode, free = now == "bypassPermissions"
        return Section {
            Picker(L("Permission mode"), selection: Binding(get: { now }, set: { next in Task { moving.error = await machineReason { try await model.updateSettings(permissionMode: next) } } })) {
                Text(L("Full access")).tag("bypassPermissions")
                Text(L("Auto-edit")).tag("acceptEdits")
                Text(L("Plan")).tag("plan")
                Text(L("Ask")).tag("default")
                if !["bypassPermissions", "acceptEdits", "plan", "default"].contains(now) { Text(verbatim: now).tag(now) }
            }
            .font(.subheadline)
            .accessibilityIdentifier("machine-mode")
            if free {
                MachineSentence(text: L("Runs without asking, as you: it can read and change what you can."), warns: true).accessibilityIdentifier("machine-mode-text")
            }
        }
    }
}

/// A folder on a machine: its folders one level at a time, read there. What stands in the field is what is chosen; one that is no good is refused by
/// the server, with its reason.
private struct MachineFolderChoice: View {
    @ObservedObject var store: MachinesStore
    let machineId: String
    /// Something works with the chosen folder right now.
    let busy: Bool
    let chatId: String?
    let projectId: String?
    let workspaceId: String
    @Binding var path: String
    @State private var at: MachineFolders?
    @State private var reading: String?
    @State private var error = ""
    /// The newest question counts: two quick taps into folders answer in any order.
    @State private var asked = 0

    var body: some View {
        Section {
            TextField(at?.path ?? L("Folder"), text: $path)
                .cbFont(14, design: .monospaced)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .submitLabel(.go)
                .onSubmit { Task { await read(path) } }
                .accessibilityLabel(L("Folder"))
                .accessibilityIdentifier("machine-folder-path")
            if !error.isEmpty { MachineSentence(text: error, warns: true).accessibilityIdentifier("machine-folder-error") }
            if let parent = at?.parent { row(L("Up one folder"), "arrow.turn.left.up", "machine-folder-up") { await read(parent) } }
            ForEach(at?.folders ?? []) { f in row(f.name, "folder", "machine-folder-\(f.name)") { await read(f.path) } }
            if at == nil, reading != nil { CbLoading(compact: true) }
            if at?.folders.isEmpty == true { Text(L("No folders in here.")).font(.caption).foregroundStyle(CbColor.textMuted) }
            if at?.more == true { Text(L("There are more. Type the path.")).font(.caption).foregroundStyle(CbColor.textMuted) }
            // One that was read has its answer; what waits for it otherwise only looks slow.
            if MachineRules.mayBeAsked(store.place(machineId)?.checks, awaited), reading != nil || busy || at?.path != path {
                Text(L("{name} may ask now whether cbase may read this folder. The question has to be answered there.", ["name": store.name(machineId)]))
                    .font(.caption).foregroundStyle(CbColor.textMuted).fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("machine-folder-asks")
            }
        }
        .task { if at == nil { await read(path) } }
    }
    private var awaited: String { reading.flatMap { $0.isEmpty ? nil : $0 } ?? path }
    private func row(_ title: String, _ symbol: String, _ id: String, _ act: @escaping () async -> Void) -> some View {
        Button { Task { await act() } } label: {
            HStack(spacing: 10) {
                Image(systemName: symbol).font(.symbol(14)).foregroundStyle(CbColor.textMuted).frame(width: 20)
                Text(verbatim: title).font(.subheadline).foregroundStyle(CbColor.text).lineLimit(1)
                Spacer(minLength: 0)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(id)
    }
    private func read(_ to: String) async {
        asked += 1
        let mine = asked
        reading = to
        error = ""
        do {
            let list = try await store.folders(machineId, path: to, chatId: chatId, projectId: projectId, workspaceId: workspaceId)
            guard mine == asked else { return }
            at = list
            if !to.isEmpty { path = list.path }
        } catch is CancellationError {} catch { if mine == asked { self.error = error.localizedDescription } }
        if mine == asked { reading = nil }
    }
}

struct ChatBackSheet: View {
    @ObservedObject var model: ChatViewModel
    @ObservedObject var store: MachinesStore
    let opened: MachinesStore.ChatMachine
    /// The instance that was chosen for it; nil: where the chat came from.
    let to: String?
    @Environment(\.dismiss) private var dismiss
    @StateObject private var moving = Move()
    @State private var came: MachineCopy?
    /// With the last chat of a folder its services end.
    @State private var ends: [String] = []
    /// It may go away or come back while this stands here, and with it what comes along and what the yes has to say.
    private var on: MachinesStore.ChatMachine { store.now(opened, model.chat.instance) }
    private var there: Bool { on.machine.map { $0.connected && !$0.stopped } ?? false }

    var body: some View {
        Group {
            if let came { ChatBringSheet(model: model, store: store, copy: came) } else { question }
        }
        // A refusal belongs to the question that stood here then.
        .onChange(of: there) { moving.error = "" }
        .task { if let copy = on.copy, copy.chats.count < 2 { ends = (try? await store.services(model.chat.id))?.services.filter(\.running).map(\.name) ?? [] } }
    }

    private var question: some View {
        let there = self.there, copy = on.copy
        // One that cannot be reached cannot be waited for either.
        let turn = model.busy || store.runs[model.chat.id] != nil
        return MachineSheetFrame(title: L("Continue on the server"), locked: moving.running, close: { dismiss() }) {
            Section {
                Group {
                    if let copy, !on.name.isEmpty {
                        if copy.kind == "folder" {
                            VStack(alignment: .leading, spacing: 4) {
                                MachineSentence(text: L("The folder stays on {name} as it is; nothing of it comes along.", ["name": on.name]))
                                Text(verbatim: copy.root).cbFont(12.5, design: .monospaced).foregroundStyle(CbColor.textSecondary)
                            }
                        } else if there {
                            MachineSentence(text: L("Its work is fetched from {name} first. The chat then goes on in a folder of its own, on a branch of its own; the project folder stays as it is.", ["name": on.name]))
                        } else {
                            MachineSentence(text: copy.fetchedAt.map { L("The server has the state of {time}. The agent on {name} may still be working until it reconnects.", ["time": machineMoment($0), "name": on.name]) }
                                ?? L("The server has not fetched any work of this chat yet. The agent on {name} may still be working until it reconnects.", ["name": on.name]), warns: true)
                        }
                    } else {
                        MachineSentence(text: L("cbase does not know the machine of this chat any more."))
                    }
                }
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("machine-back")
                if turn, !there {
                    MachineSentence(text: L("The running turn ends here.") + (copy?.kind == "folder" && !on.name.isEmpty ? " \(L("The agent on {name} may go on changing files in this folder until it reconnects.", ["name": on.name]))" : ""), warns: true)
                        .accessibilityIdentifier("machine-turn-ends")
                }
                if !ends.isEmpty { MachineSentence(text: L("Ends on {name}: {services}", ["name": on.name, "services": ends.joined(separator: ", ")])).accessibilityIdentifier("machine-services-end") }
                if let to {
                    MachineSentence(text: L("It then works in: {instance}", ["instance": ProjectInstancesPage.title(to)])).accessibilityIdentifier("machine-into")
                }
            }
            MoveButtons(turn: turn && there, yes: L("Continue on the server"), open: $moving.open, error: moving.error, running: moving.running) { when in
                let answer = await moving.go(store) {
                    (model.chat.id, PlaceWish(place: "server", when: turn && !there ? "now" : when, lastState: copy?.kind == "copy" && !there ? true : nil, instance: to))
                }
                guard let answer else { return }
                model.moved(answer)
                let branches = (answer.fetched?.branches ?? []).filter(\.hasWork)
                guard var copy, !branches.isEmpty else { return dismiss() }
                copy.branches = branches
                copy.missed = answer.fetched?.notes
                came = copy
            }
        }
    }
}

/// What was fetched stands on branches of its own, and the chat goes on in a folder of its own; into the project folder it goes only by hand, or because
/// the agent is told to: that knows its work and can solve a conflict.
struct ChatBringSheet: View {
    @ObservedObject var model: ChatViewModel
    @ObservedObject var store: MachinesStore
    let copy: MachineCopy
    @Environment(\.dismiss) private var dismiss
    @State private var running = false
    @State private var error = ""
    @State private var done: [Brought]?

    var body: some View {
        let name = store.name(copy.machineId).isEmpty ? L("Machine") : store.name(copy.machineId)
        let home = store.copies?.first { $0.id == copy.id }?.home
        MachineSheetFrame(title: L("The work is here"), locked: running, close: { dismiss() }) {
            if let done {
                Section { ForEach(Array(done.enumerated()), id: \.offset) { n, r in brought(r).accessibilityIdentifier("machine-brought-\(n)") } }
                MachineGo(title: L("OK"), identifier: "machine-bring-done") { dismiss() }
            } else {
                Section {
                    ForEach(Array((copy.branches ?? []).filter(\.hasWork).enumerated()), id: \.offset) { n, b in
                        HStack(alignment: .firstTextBaseline, spacing: 12) {
                            Text(verbatim: b.title).cbFont(13, design: .monospaced).foregroundStyle(CbColor.text)
                            Spacer(minLength: 0)
                            Text(b.open ? L("open changes") : b.commits == 1 ? L("1 commit") : L("{n} commits", ["n": b.commits])).font(.caption).foregroundStyle(CbColor.textMuted)
                        }
                        .accessibilityElement(children: .combine)
                        .accessibilityIdentifier("machine-came-\(n)")
                    }
                } footer: {
                    Text(home.map { L("The chat goes on in a folder of its own, on the branch {branch}. The project folder is as it was.", ["branch": $0]) } ?? L("It stands on branches of its own. The project folder is as it was."))
                        .accessibilityIdentifier("machine-home")
                }
                if copy.missed?.isEmpty == false { Section { MachineStayed(title: L("Did not come back"), notes: copy.missed, name: name) } }
                VaultErrorSection(text: error, identifier: "machine-error")
                MachineGo(title: L("As a commit"), running: running, identifier: "machine-bring-commit") { await bring("commit") }
                Section {
                    if let home { Button(L("Have the agent do it")) { Task { await told(home) } }.disabled(running).accessibilityIdentifier("machine-bring-agent") }
                    Button(L("As open changes")) { Task { await bring("open") } }.disabled(running).accessibilityIdentifier("machine-bring-open")
                    Button(L("Leave it there")) { dismiss() }.disabled(running).accessibilityIdentifier("machine-bring-later")
                }
            }
        }
        .onDisappear { Task { await store.readCopies() } }
    }

    private func told(_ branch: String) async {
        running = true
        error = await machineReason { try await model.tellAgent(L("Bring your work into the project folder: commit what is open on your branch {branch}, merge it there and solve what conflicts.", ["branch": branch])) }
        running = false
        if error.isEmpty { dismiss() }
    }
    private func bring(_ way: String) async {
        running = true
        error = await machineReason { done = try await store.bring(copy.id, as: way) }
        running = false
    }
    private func brought(_ r: Brought) -> some View {
        let fine = r.state == "done" || r.state == "nothing"
        let word = r.state == "done" ? L("brought in") : r.state == "nothing" ? L("nothing new") : r.text.flatMap { $0.isEmpty ? nil : $0 } ?? L("not brought in")
        return VStack(alignment: .leading, spacing: 3) {
            Text(verbatim: r.repo.isEmpty ? word : "\(r.repo): \(word)").font(.subheadline).foregroundStyle(fine ? AnyShapeStyle(CbColor.text) : AnyShapeStyle(.orange))
            if !r.paths.isEmpty, r.state != "done" {
                Text(verbatim: r.paths.prefix(12).joined(separator: ", ") + (r.paths.count > 12 ? " …" : "")).cbFont(12, design: .monospaced).foregroundStyle(CbColor.textMuted)
            }
            if let links = r.links, !links.isEmpty {
                Text(L("Another state of these repositories inside it is meant; check it out there:")).font(.caption).foregroundStyle(CbColor.textMuted)
                Text(verbatim: links.map { "\($0.path) (\($0.commit.prefix(8)))" }.joined(separator: ", ")).cbFont(12, design: .monospaced).foregroundStyle(CbColor.textMuted)
            }
        }
        .fixedSize(horizontal: false, vertical: true)
        .accessibilityElement(children: .combine)
    }
}
