import SwiftUI

// Where a chat works, for everything at the chat: the connected machine it is on, the ones it could go to, and the ways there and back. Twin of
// web/src/components/machines/{chatPlace,MachineNotice}.tsx, with the same words; the rules are those of Models/MachineRules.swift.
//
// Choosing never moves a chat by itself: a sheet says what moves, what ends and what stays, then its yes does it (Chat/ChatMachineSheets.swift). The
// sheet hangs on the model of its chat, so it can never move another one; a draft becomes a chat only with the yes.
//
// Identifiers: `chat-machine-notice` with its buttons `machine-to-server`, `machine-give-up`, `machine-again`, `machine-signin-way`,
// `machine-stay-here`. The entries of the
// menu are found by their words: SwiftUI hands no identifier down to them.

enum ChatPlaceSheet: Identifiable {
    case to(String), allow(String), back(MachinesStore.ChatMachine, String?), bring(MachineCopy)
    var id: String {
        switch self {
        case .to(let id): "to \(id)"
        case .allow(let id): "allow \(id)"
        case .back(let on, _): "back \(on.copyId)"
        case .bring(let copy): "bring \(copy.id)"
        }
    }
}

/// Where the open chat works and could work, computed from what the store holds now.
@MainActor
struct ChatPlace {
    /// `gone`: that machine was removed. `begins`: the chat has not begun and is to begin there.
    struct Moving { let copy: MachineCopy; let name: String; let step: CopyStep?; let connected: Bool; let gone: Bool; var begins: Bool { copy.begins == true } }
    /// The machine the chat works on; nil: on the server.
    let on: MachinesStore.ChatMachine?
    let rows: [MachineRules.PlaceRow]
    let scope: MachineRules.Scope
    /// A copy this chat waits for, or that could not be made.
    let moving: Moving?
    /// Fetched work that nobody has brought in yet.
    let came: MachineCopy?
    /// What it does when the machine of its copy is away; nil: it has none.
    let away: ChatAway?

    init(_ store: MachinesStore, _ model: ChatViewModel) {
        let chat = model.chat, id = model.isDraft ? nil : chat.id
        let scope = MachineRules.Scope(workspaceId: chat.workspaceId, projectId: chat.projectId)
        self.scope = scope
        on = store.chatMachine(chat.instance)
        rows = chat.instancePinned || model.archived ? [] : (store.here ?? []).map { MachineRules.placeRow($0, store.machine($0.id), scope) }
        moving = id.flatMap { MachineRules.moving(store.copies ?? [], chatId: $0) }.map { copy in
            let name = [store.name(copy.machineId), copy.machineName ?? "", L("Machine")].first { !$0.isEmpty } ?? ""
            return Moving(copy: copy, name: name, step: store.steps[copy.id] ?? copy.step, connected: store.place(copy.machineId)?.connected != false, gone: store.here != nil && store.place(copy.machineId) == nil)
        }
        away = chat.instancePinned || model.archived ? nil : id.flatMap { store.aways[$0] }
        came = id.flatMap { MachineRules.cameBack(store.copies ?? [], chatId: $0, instance: chat.instance) }
    }
    /// Only a list that was read can say that it is gone.
    var name: String { on.map { $0.name.isEmpty ? ($0.known ? L("Unknown machine") : L("Machine")) : $0.name } ?? "" }
}

extension ChatViewModel {
    /// Where the files and the repository of this chat lie, when it works on a machine: the chat says it, no project does.
    var machineBase: String? { isDraft || MachineRules.copyId(chat.instance) == nil ? nil : MachineRules.base(chat.id) }
    var providerNow: String { EffortLevels.effectiveProvider(chat.provider, active: activeProvider) }

    /// The answer to a move: the chat works there now, or it does so later.
    func moved(_ answer: PlaceAnswer) {
        if chat.instance != answer.chat.instance {
            chat.instance = answer.chat.instance
            onChanged()
            historyAfterInstanceSwitch()
        }
        if answer.state == "afterTurn" { pushInfo(title: "Note", body: L("The running turn ends where it began. The next one begins at the new place.")) }
    }
    func giveUpMove(_ copy: MachineCopy) async {
        guard let machines else { return }
        do {
            // One that failed is only a row any more; one that is being made ends when the chat is said to stay, and so does one it was to begin in.
            if copy.state == "error", copy.begins != true { try await machines.removeCopy(copy.id, force: true) } else { _ = try await machines.move(chat.id, PlaceWish(place: "server")) }
            await machines.readCopies()
        } catch is CancellationError {} catch { self.error = error.localizedDescription }
    }
    func chooseAway(_ word: String) async {
        do { try await machines?.setAway(chat.id, word) } catch is CancellationError {} catch { self.error = error.localizedDescription }
    }
    /// A message of the person that is no draft of theirs: the field and what stands in it stay as they are.
    func tellAgent(_ text: String) async throws {
        struct Body: Encodable { let text: String; let sendId: String }
        let response: APIMessageResponse = try await client.post("/api/chats/\(chat.id)/message", body: Body(text: text, sendId: UUID().uuidString))
        if let queue = response.queue { queued = queue }
    }
}

/// What every view of a chat needs of the machines: the folders, read with every chat that is opened, and the sheets of its place.
struct ChatMachines: ViewModifier {
    @EnvironmentObject private var state: AppState
    @ObservedObject var model: ChatViewModel
    @ObservedObject var store: MachinesStore
    /// "Allow" leads on to the move: signed here, it still has to reach the machine, which then says that it holds. Until this machine can be chosen
    /// the wish stands in `onward`, from the moment its sheet is gone and only as long as the person opens no other one.
    @State private var allowed: String?
    @State private var onward: String?
    private var leadsOn: Bool { onward.map { id in ChatPlace(store, model).rows.contains { $0.id == id && $0.situation == .ready } } ?? false }

    func body(content: Content) -> some View {
        content
            // Also without a machine: the one a chat was to begin on may have been removed, and then only its row says where the chat stands.
            .task(id: "\(model.chat.id) \(store.here != nil) \(model.chat.instance ?? "")") {
                model.machines = store
                guard store.here != nil, !model.isDraft else { return }
                await store.readCopies()
                await store.lookFor([model.chat.instance])
            }
            .task(id: "\(model.chat.id) \(store.here != nil) \(model.chat.instance ?? "") \(store.dataTick(model.chat.id))") {
                if store.here != nil, !model.isDraft { await store.readAway(model.chat.id) }
            }
            .sheet(item: $model.placeSheet, onDismiss: { onward = allowed; allowed = nil }) { which in
                sheet(which).cbSheet(.whole)
            }
            .onChange(of: model.placeSheet?.id) { _, open in if open != nil { onward = nil } }
            .onChange(of: leadsOn) { _, yes in if yes, let id = onward { model.placeSheet = .to(id) } }
    }

    @ViewBuilder
    private func sheet(_ which: ChatPlaceSheet) -> some View {
        switch which {
        case .to(let id): ChatMoveSheet(model: model, store: store, machineId: id)
        case .allow(let id):
            if let machine = store.machine(id) {
                MachineAllowSheet(store: store, machine: machine, wishes: wishes) { there in if there { allowed = id } }
            }
        case .back(let on, let to): ChatBackSheet(model: model, store: store, opened: on, to: to)
        case .bring(let copy): ChatBringSheet(model: model, store: store, copy: copy)
        }
    }
    private var wishes: [GrantWish] {
        let project = model.projects(in: state).first { $0.id == model.chat.projectId }
        return (project.map { [GrantWish(kind: "project", ref: $0.id, name: $0.name)] } ?? []) + [GrantWish(kind: "workspace", ref: model.workspace.id, name: model.workspace.name)]
    }
}

// ── In the menu of the place ───────────────────────────────────────────────────────────────────────────────────────────────

/// The connected machines below the instances of the project. One that cannot be chosen now stays in the list, with why, and with the way to change
/// that where there is one here.
struct ChatMachineEntries: View {
    @EnvironmentObject private var state: AppState
    @ObservedObject var model: ChatViewModel
    let place: ChatPlace

    var body: some View {
        if !place.rows.isEmpty {
            Section(L("Your machines")) {
                ForEach(place.rows) { r in
                    let chosen = place.on?.machine?.id == r.id, why = MachineRules.situationText(r, projectId: place.scope.projectId)
                    Button { model.placeSheet = .to(r.id) } label: {
                        if chosen { Label(r.name, systemImage: "checkmark") } else { Text(verbatim: r.name) }
                        if !why.isEmpty { Text(verbatim: why) }
                    }
                    .disabled(chosen || r.situation != .ready)
                    if r.situation == .forbidden {
                        Button(L("Allow on {name} …", ["name": r.name])) { model.placeSheet = .allow(r.id) }
                    }
                    if r.situation == .stopped {
                        Button(L("Start again …")) { state.openSettings("machines:\(r.id)") }
                    }
                }
            }
        }
        if let away = place.away {
            Section(L("When {name} is away", ["name": away.machine.name])) {
                choice(L("Wait"), "wait", away)
                choice(L("Go on on the server"), "server", away, L("After {n} minutes, if there is something to do. It goes back by itself.", ["n": away.awayMinutes]))
            }
        }
        if let came = place.came {
            Section { Button(L("Bring in what came back …")) { model.placeSheet = .bring(came) } }
        }
    }
    private func choice(_ title: String, _ word: String, _ away: ChatAway, _ hint: String = "") -> some View {
        let chosen = away.whenAway == word
        return Button { if !chosen { Task { await model.chooseAway(word) } } } label: {
            if chosen { Label(title, systemImage: "checkmark") } else { Text(verbatim: title) }
            if chosen, !hint.isEmpty { Text(verbatim: hint) }
        }
    }
}

/// The name of the machine a chat works on, for the lists; asked for where nobody has heard of its folder yet.
struct ChatMachineName<Content: View>: View {
    @ObservedObject var store: MachinesStore
    let instance: String?
    @ViewBuilder let content: (String) -> Content

    var body: some View {
        content(store.chatMachine(instance)?.machine?.name ?? L("Machine")).task(id: instance) { await store.lookFor([instance]) }
    }
}

// ── The line under the header ──────────────────────────────────────────────────────────────────────────────────────────────

/// Its copy is being made or could not be made, or the machine cannot be reached, was stopped, is no longer allowed or is gone, or nobody is signed
/// in there. One line at a time, the first that explains why nothing moves.
struct ChatMachineStrip: View {
    @EnvironmentObject private var state: AppState
    @ObservedObject var model: ChatViewModel
    @ObservedObject var store: MachinesStore

    var body: some View {
        if !model.isDraft {
            let place = ChatPlace(store, model)
            // The day belongs to the moment once it is another one, so the words are made anew every minute.
            TimelineView(.everyMinute) { time in line(place, time.date) }
            if let name = place.on?.machine?.name {
                ChatMachineData(store: store, chatId: model.chat.id, name: name).id("data-\(model.chat.id)")
                ChatMachineServices(store: store, chatId: model.chat.id, name: name).id("services-\(model.chat.id)")
            }
        }
    }

    @ViewBuilder
    private func line(_ place: ChatPlace, _ now: Date) -> some View {
        let notice = place.on?.known == true ? MachineRules.notice(machine: place.on?.machine, own: place.on?.own, run: store.runs[model.chat.id], busy: model.busy, onServer: MachineRules.worksOnServer(model.providerNow), scope: place.scope) : nil
        if let moving = place.moving {
            if moving.copy.state == "building" {
                row("\(moving.begins ? L("Begins on {name}", ["name": moving.name]) : L("Moves to {name}", ["name": moving.name])) · \(MachineRules.stepText(moving.step, connected: moving.connected))") {
                    giveUp(moving, L("Cancel"))
                }
            } else {
                row([moving.begins ? L("This chat cannot begin on {name}.", ["name": moving.name]) : L("Moving to {name} did not work.", ["name": moving.name]), moving.copy.error ?? ""].filter { !$0.isEmpty }.joined(separator: " "), warns: true) {
                    if !moving.gone { button(L("Try again"), "machine-again", main: true) { model.placeSheet = .to(moving.copy.machineId) } }
                    giveUp(moving, L("Dismiss"))
                }
            }
        } else if let notice {
            row(MachineRules.noticeText(notice, when: MachineRules.momentText(notice.since, now: now, locale: Loc.locale))) {
                button(L("Continue on the server"), "machine-to-server", main: true) { if let on = place.on { model.placeSheet = .back(on, nil) } }
            }
        } else if place.on == nil, let away = place.away, let since = away.onServerSince {
            row(MachineRules.awayText(away, when: MachineRules.momentText(since, now: now, locale: Loc.locale))) {
                button(L("Stay here"), "machine-stay-here", main: true) { Task { await model.chooseAway("wait") } }
            }
        } else if let machine = place.on?.machine, let missing = MachineRules.missing(machine.checks, provider: model.providerNow) {
            row(missing.text) { button(missing.way(machine.name), "machine-signin-way", main: true) { state.openSettings("machines:\(machine.id)") } }
        }
    }

    /// A chat that is to begin there begins nowhere else, unless somebody says so: that is what this button says then.
    private func giveUp(_ moving: ChatPlace.Moving, _ title: String) -> some View {
        button(moving.begins ? L("Work on the server") : title, "machine-give-up") { Task { await model.giveUpMove(moving.copy) } }
    }
    private func row<Buttons: View>(_ text: String, warns: Bool = false, @ViewBuilder _ buttons: () -> Buttons) -> some View {
        VStack(alignment: .leading, spacing: 5) {
            HStack(alignment: .top, spacing: 8) {
                CbHintSymbol(systemImage: warns ? "exclamationmark.triangle" : "desktopcomputer").padding(.top, 1)
                Text(verbatim: text).cbFont(12.5).foregroundStyle(CbColor.text).fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 0)
            }
            HStack(spacing: 16) { buttons(); Spacer(minLength: 0) }.padding(.leading, CbHintMass.symbolColumn + 8)
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 7)
        .cbHintSurface()
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("chat-machine-notice")
    }
    private func button(_ title: String, _ id: String, main: Bool = false, _ act: @escaping () -> Void) -> some View {
        Button(title, action: act)
            .cbFont(11.5, weight: main ? .semibold : .medium)
            .buttonStyle(.plain)
            .foregroundStyle(main ? CbColor.text : CbColor.textMuted)
            .fixedSize(horizontal: false, vertical: true)
            .accessibilityIdentifier(id)
    }
}

/// What a turn waits for that waits for a machine, instead of the words of a limit; nil: it waits for a limit.
@MainActor
func machineWaitText(_ wait: LimitWaitState, _ place: ChatPlace) -> String? {
    guard wait.reason == "machine" else { return nil }
    let goesAt = place.away?.goesAt.map { MachineRules.momentText($0, now: Date(), locale: Loc.locale) } ?? ""
    return MachineRules.waitText(wait.evidence, place.on?.machine.map { .init(name: $0.name, connected: $0.connected, slots: $0.slots) } ?? place.moving.map { .init(name: $0.name, connected: $0.connected) }, goesAt: goesAt)
}
