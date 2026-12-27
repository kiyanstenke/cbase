import SwiftUI

// What is asked before something changes at a machine, each with what it does and what it leaves: allowing, taking a permission away, stopping
// everything, taking the machine off. Twin of web/src/components/machines/{AllowMachine,MachineEnds}.tsx, with the same words.
//
// Allowing is only a WISH here: it holds once somebody confirms it at the machine, or with a phone the machine knows. This iPhone may be that
// phone: then its yes is signed right away (MachinePhone.swift). What restricts goes from here at once, also for a machine that is not there.
//
// Identifiers: `machine-allow-project`, `machine-allow-workspace`, `machine-allow-yes`, `machine-allow-done`, `machine-reach`; `machine-take-yes`, `machine-halt`,
// `machine-stop-yes`, `machine-remove-yes`, `machine-unknown`, `machine-chat-<id>`, `machine-alone`, `machine-first`, `machine-looking`.

/// What a yes means there, in the two sentences that belong before it.
struct MachineReach: View {
    let name: String

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(L("Runs without asking, as you: it can read and change what you can."))
            Text(L("Once a project is allowed, any agent outside a project container on this server can reach {name}, and so can anyone who takes over the server.", ["name": name]))
        }
        .font(.footnote)
        .foregroundStyle(CbColor.textSecondary)
        .fixedSize(horizontal: false, vertical: true)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("machine-reach")
    }
}
/// A permission in words: a workspace means all of its projects.
func machineGrantText(_ kind: String, _ name: String) -> String {
    kind == "workspace" ? L("The workspace {name}, with all its projects", ["name": name]) : L("Only {project}", ["project": name])
}

struct MachineAllowSheet: View {
    @ObservedObject var store: MachinesStore
    let machine: OwnMachine
    /// What can be allowed here, the narrower first: a project, its workspace.
    let wishes: [GrantWish]
    /// Confirmed with this iPhone. `there`: the machine was connected when it was asked, so it hears of it now and not some day.
    var allowed: (_ there: Bool) -> Void = { _ in }
    @Environment(\.dismiss) private var dismiss
    @State private var kind = ""
    @State private var running = false
    @State private var error = ""
    @State private var asked: OwnMachine?
    @State private var there = false
    /// This iPhone was to sign it.
    @State private var signs = false

    /// Under the name that is kept and signed: a project may be called something with more in it.
    private var offered: [GrantWish] { wishes.map { GrantWish(kind: $0.kind, ref: $0.ref, name: MachineApproval.grantName($0.name)) } }
    private var wish: GrantWish { offered.first { $0.kind == kind } ?? offered[0] }
    private var name: String { machine.name }

    var body: some View {
        MachineSheetFrame(title: L("Permission"), locked: running, close: { dismiss() }) {
            if let asked {
                Section {
                    MachineQuestion(title: MachineRules.confirmText(name: name, phone: asked.phone, approved: false), hint: L("Until then nothing of {project} runs there.", ["project": wish.name]))
                }
                VaultErrorSection(text: error, identifier: "machine-error")
                if store.phoneNow(asked).isReady {
                    MachineGo(title: L("Confirm with this iPhone"), running: running, identifier: "machine-allow-sign") { await run { try await sign(asked) } }
                } else {
                    MachineGo(title: L("OK"), identifier: "machine-allow-done") { dismiss() }
                }
                if signs { MachinePhoneAnew(store: store, machine: asked) }
            } else {
                Section { MachineQuestion(title: wishes.count > 1 ? L("Allow on {name}?", ["name": name]) : L("Allow {project} on {name}?", ["project": wish.name, "name": name])) }
                if wishes.count > 1 {
                    Section {
                        ForEach(offered, id: \.self) { w in
                            MachineWay(title: machineGrantText(w.kind, w.name), on: w == wish, identifier: "machine-allow-\(w.kind)") { kind = w.kind }
                        }
                    }
                }
                Section { MachineReach(name: name) }
                VaultErrorSection(text: error, identifier: "machine-error")
                MachineGo(title: L("Allow"), running: running, identifier: "machine-allow-yes") {
                    await run {
                        let after = try await store.setGrant(machine, wish, on: true)
                        asked = after
                        if store.phoneNow(after).isReady { try await sign(after) }
                    }
                }
            }
        }
        .onAppear { there = machine.connected }
    }

    /// Only what stood in the question is signed: under another name it is another question, and the machine's page asks that one.
    private func sign(_ m: OwnMachine) async throws {
        signs = true
        guard let g = m.grants.first(where: { $0.kind == wish.kind && $0.ref == wish.ref }), Data(g.name.utf8) == Data(wish.name.utf8) else {
            throw MachineRefused(code: "GRANT_OTHER", text: MachineRules.refusalText(code: "GRANT_OTHER", message: ""))
        }
        if !g.confirmed { try await store.confirm(m, [MachineApproval.Item(g)]) }
        dismiss()
        allowed(there)
    }
    private func run(_ work: () async throws -> Void) async {
        guard !running else { return }
        running = true
        error = ""
        error = await machineReason(work)
        running = false
    }
}

/// Why it did not go through; "" also where the person closed the question of the system.
@MainActor
func machineReason(_ work: () async throws -> Void) async -> String {
    do { try await work(); return "" } catch is CancellationError { return "" } catch MachineKeyError.cancelled { return "" } catch { return error.localizedDescription }
}

/// One of a few ways, with a sentence of its own.
struct MachineWay: View {
    let title: String
    var hint: String? = nil
    let on: Bool
    let identifier: String
    let pick: () -> Void

    var body: some View {
        Button(action: pick) {
            HStack(alignment: .firstTextBaseline, spacing: 11) {
                Image(systemName: on ? "largecircle.fill.circle" : "circle").font(.symbol(16)).foregroundStyle(on ? AnyShapeStyle(.tint) : AnyShapeStyle(CbColor.textMuted))
                VStack(alignment: .leading, spacing: 2) {
                    Text(verbatim: title).font(.subheadline.weight(.medium)).foregroundStyle(CbColor.text)
                    if let hint { Text(verbatim: hint).font(.caption).foregroundStyle(CbColor.textMuted) }
                }
                .fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 0)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(on ? [.isButton, .isSelected] : .isButton)
        .accessibilityIdentifier(identifier)
    }
}

private struct MachineChatNames: View {
    let chats: [MachineCopy.Worker]
    var runs: Set<String> = []

    var body: some View {
        ForEach(chats) { c in
            HStack(spacing: 10) {
                Text(verbatim: c.title.isEmpty ? L("New chat") : c.title).font(.subheadline).foregroundStyle(CbColor.text).lineLimit(2)
                Spacer(minLength: 0)
                if runs.contains(c.id) { Text(L("a turn runs##chat")).font(.caption).foregroundStyle(CbColor.textMuted) }
            }
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("machine-chat-\(c.id)")
        }
    }
}

/// A permission goes while chats work under it. The turns that run there may be ended with it; nothing new starts there either way. `chats` nil:
/// which ones do could not be read (`reason`).
struct MachineTakeSheet: View {
    @ObservedObject var store: MachinesStore
    let machine: OwnMachine
    let wish: GrantWish
    let chats: [MachineCopy.Worker]?
    let reason: String
    @Environment(\.dismiss) private var dismiss
    @State private var halt = true
    @State private var running = false
    @State private var error = ""

    var body: some View {
        MachineSheetFrame(title: L("Permission"), locked: running, close: { dismiss() }) {
            Section {
                MachineQuestion(title: L("No longer allow {project} on {name}?", ["project": wish.name, "name": machine.name]), hint: chats == nil ? nil : L("These chats work there. Nothing new of them starts there after this."))
            }
            if let chats {
                Section { MachineChatNames(chats: chats) }
                Section { Toggle(L("Stop what is running there now"), isOn: $halt).font(.subheadline).accessibilityIdentifier("machine-halt") }
            } else {
                Section {
                    MachineSentence(text: "\(L("Which chats work there could not be read: {error}", ["error": reason]))\n\(L("Nothing new starts there after this, but what runs there now goes on. “Stop everything” ends that too."))", warns: true)
                        .accessibilityIdentifier("machine-unknown")
                }
            }
            VaultErrorSection(text: error, identifier: "machine-error")
            MachineGo(title: chats == nil ? L("Take it away anyway") : L("No longer allow"), running: running, destructive: true, identifier: "machine-take-yes") {
                running = true
                error = await machineReason {
                    try await store.setGrant(machine, wish, on: false)
                    if halt, let chats {
                        let now = try await store.turnsNow()
                        try await store.stop(chats.map(\.id).filter(now.contains))
                    }
                    dismiss()
                }
                running = false
            }
        }
    }
}

struct MachineStopSheet: View {
    @ObservedObject var store: MachinesStore
    let machine: OwnMachine
    @Environment(\.dismiss) private var dismiss
    @State private var running = false
    @State private var error = ""

    var body: some View {
        let name = machine.name
        MachineSheetFrame(title: L("Stop everything"), locked: running, close: { dismiss() }) {
            Section {
                MachineQuestion(title: L("Stop everything on {name}?", ["name": name]),
                                hint: "\(L("Turns, commands and services cbase started there end, and nothing starts any more.")) \(MachineRules.startAgainText(name: name, phone: machine.phone)).")
                if !machine.connected {
                    MachineSentence(text: L("{name} is not connected: it stops as soon as it hears of this. To stop it now, run there: cbase-machine stop", ["name": name]), warns: true)
                }
            }
            VaultErrorSection(text: error, identifier: "machine-error")
            MachineGo(title: L("Stop everything"), running: running, destructive: true, identifier: "machine-stop-yes") {
                running = true
                error = await machineReason { try await store.stop(machine.id); dismiss() }
                running = false
            }
        }
    }
}

struct MachineRemoveSheet: View {
    /// Whether it is connected may change while this stands here, and with it what a yes does.
    @ObservedObject var store: MachinesStore
    @StateObject private var model: MachineRemoval
    let gone: () -> Void
    @Environment(\.dismiss) private var dismiss

    init(store: MachinesStore, machine: OwnMachine, gone: @escaping () -> Void) {
        self.store = store
        _model = StateObject(wrappedValue: MachineRemoval(store: store, machine: machine))
        self.gone = gone
    }

    var body: some View {
        let name = model.machine.name, there = model.there
        // Never locked: while the turns end somebody may think better of it.
        MachineSheetFrame(title: L("Remove"), close: { dismiss() }) {
            Section {
                MachineQuestion(title: L("Remove {name}?", ["name": name]),
                                hint: L("What cbase started there ends. Folders, sign-ins, .env files and data stay on {name}; to delete them, run there: cbase-machine uninstall", ["name": name]))
                if there == nil {
                    HStack(spacing: 8) { ProgressView().controlSize(.small); MachineSentence(text: L("Looks which chats work there …")) }.accessibilityIdentifier("machine-looking")
                }
                if let there, there.unknown {
                    MachineSentence(text: "\(L("Which chats work there could not be read: {error}", ["error": there.reason]))\n\(L("Nothing is fetched then, and what was not fetched stays only in its folders on {name}.", ["name": name]))", warns: true)
                        .accessibilityIdentifier("machine-unknown")
                }
            }
            if let there, !there.chats.isEmpty {
                Section { MachineChatNames(chats: there.chats, runs: there.running ?? []) } header: { Text(L("These chats go on on the server:")).textCase(nil) }
            }
            if let there, !there.alone.isEmpty {
                Section {
                    ForEach(there.alone) { c in Text(verbatim: c.root).cbFont(12.5, design: .monospaced).foregroundStyle(CbColor.text) }
                } header: {
                    Text(L("Folders with work that is not on the server, and no chat in them:")).textCase(nil).accessibilityIdentifier("machine-alone")
                }
            }
            if let there, let next = next(there) { Section { next } }
            VaultErrorSection(text: model.error, identifier: "machine-error")
            MachineGo(title: model.anyway || there?.unknown == true ? L("Remove anyway") : L("Remove"), running: model.busy, disabled: there == nil, destructive: true, identifier: "machine-remove-yes") {
                if await model.remove() {
                    dismiss()
                    gone()
                }
            }
        }
        .task { await model.look() }
        .onChange(of: model.machine.connected) { Task { await model.turned() } }
        .onDisappear { model.close() }
    }

    private func next(_ there: MachineRemoval.There) -> MachineSentence? {
        let name = model.machine.name
        if !model.machine.connected {
            let last = there.states.min().map { $0 > 0 ? L("The server has the work of these chats as of {time}.", ["time": machineMoment($0)]) : L("The server has never fetched their work.") }
            return MachineSentence(text: [L("{name} is not connected: it hears of this when it connects again, and what runs there goes on until then.", ["name": name]), last].compactMap { $0 }.joined(separator: " "), warns: true)
        }
        guard !there.unknown, !model.anyway, !there.runs.isEmpty || !there.states.isEmpty else { return nil }
        return MachineSentence(text: model.ending ? L("Waits until the turns there have ended …") : there.runs.isEmpty ? L("The work is fetched first.") : L("The turns that run there end first, then the work is fetched."))
    }
}
