import SwiftUI

// Loading a program on a connected machine and signing in to it there: one piece, for the machine's own page (`MachinePage`) and for the sheet of a chat that
// is to go there and could not begin a turn yet (`MachineMissing`). Twin of web/src/components/machines/MachineProgram.tsx, with the same words.
//
// Identifiers: `machine-setup-<what>`, `machine-setup-running-<what>`, `machine-setup-cancel`, `machine-setup-failed`, `machine-signin-cancel`; in the sheet `machine-missing`, `machine-signin-<provider>`.

/// A sign-in there, held by the page or the sheet that shows it: a list lets go of rows that leave the screen, and it runs on.
@MainActor
final class MachineSigning: ObservableObject {
    @Published private(set) var provider: String?
    @Published private(set) var measuring = false
    let login = LoginConsole()
    private var round = 0

    /// The program there signs in, in a terminal like any other. Nobody sits at the machine: Codex then shows a code to enter anywhere.
    func begin(_ provider: String, on machineId: String, _ store: MachinesStore) {
        guard let client = store.client else { return }
        struct Body: Encodable { let provider: String; let remote: Bool }
        struct Answer: Decodable { let terminal: TerminalSessionResponse }
        self.provider = provider
        round = login.start(client: client) { try await (client.post("/api/machines/\(machineId)/signin", body: Body(provider: provider, remote: true)) as Answer).terminal }
    }
    func end() {
        provider = nil
        login.end(round)
    }
    /// What the machine says about itself after something changed there.
    func measure(_ machineId: String, _ store: MachinesStore, _ told: Told) async {
        measuring = true
        await told.send { try await store.measure(machineId) }
        measuring = false
    }
}

/// `label`: what the button says in place of the word, before the size.
struct MachineSetupButton: View {
    @ObservedObject var store: MachinesStore
    let told: Told
    let here: PlaceMachine
    let what: String
    let bytes: Double?
    let may: Bool
    var label: String? = nil

    var body: some View {
        let running = here.setup?.state == "running", size = (bytes ?? 0) > 0 ? formatBytes(bytes) : nil
        if running, here.setup?.what == what {
            HStack(spacing: 6) {
                ProgressView().controlSize(.small)
                Text(L("Being loaded …")).font(.caption).foregroundStyle(CbColor.textMuted).accessibilityIdentifier("machine-setup-running-\(what)")
                PillButton(title: L("Cancel")) { send { try await store.cancelSetUp(here.id) } }.accessibilityIdentifier("machine-setup-cancel")
            }
        } else {
            PillButton(title: label.map { l in size.map { "\(l) (\($0))" } ?? l } ?? size.map { L("Load ({size})", ["size": $0]) } ?? L("Load##setup"), disabled: !may || running) { send { try await store.setUp(here.id, what) } }
                .accessibilityIdentifier("machine-setup-\(what)")
        }
    }
    private func send(_ work: @escaping () async throws -> Void) { Task { await told.send(work) } }
}

/// Why the last one could not be loaded. `only`: only this one.
struct MachineSetupFailed: View {
    let here: PlaceMachine
    var only: String? = nil

    var body: some View {
        if let setup = here.setup, setup.state == "failed", only == nil || only == setup.what {
            MachineSentence(text: L("{what} could not be loaded: {error}", ["what": MachineRules.programName(setup.what) ?? L("Language servers"), "error": setup.error]), warns: true).accessibilityIdentifier("machine-setup-failed")
        }
    }
}

/// The rows of a sign-in that runs there; when its program ends, the machine is asked again.
struct MachineSignInRows: View {
    @ObservedObject var signIn: MachineSigning
    @ObservedObject var login: LoginConsole
    let over: () async -> Void

    var body: some View {
        if let provider = signIn.provider {
            AuthLoginConsoleView(login: login, title: provider == "claude" ? L("Claude sign-in") : L("Codex sign-in"))
            if let terminal = login.terminal { MachineSignInEnd(terminal: terminal) { signIn.end(); Task { await over() } } }
            PillButton(title: L("Cancel")) { signIn.end() }.accessibilityIdentifier("machine-signin-cancel")
        }
    }
}
/// Hears that the sign-in there is over.
private struct MachineSignInEnd: View {
    @ObservedObject var terminal: TerminalSession
    let over: () -> Void
    var body: some View { Color.clear.frame(height: 0).onChange(of: terminal.status) { _, now in if now == .exited { over() } } }
}

/// What a turn of this provider still needs there, and the way to it on the spot; nothing once it is there. The console stays until its person or its
/// program ends it, whatever is measured meanwhile.
struct MachineMissing: View {
    @ObservedObject var store: MachinesStore
    @ObservedObject var signIn: MachineSigning
    @StateObject private var told = Told()
    let machineId: String
    let provider: String

    var body: some View {
        if let here = store.place(machineId) {
            let missing = MachineRules.missing(here.checks, provider: provider), may = here.connected && !here.stopped
            let loading = here.setup?.state == "running" ? here.setup?.what : nil
            if missing != nil || signIn.provider != nil || !told.reason.isEmpty {
                Section {
                    if let missing, signIn.provider == nil {
                        MachineSentence(text: missing.text).accessibilityIdentifier("machine-missing")
                        if missing.what == .load {
                            MachineSetupButton(store: store, told: told, here: here, what: provider, bytes: here.checks?.cli?.of(provider)?.bytes, may: may, label: missing.way(here.name))
                            MachineSetupFailed(here: here, only: provider)
                        } else {
                            PillButton(title: signIn.measuring ? "…" : missing.way(here.name), disabled: !may || signIn.measuring) { signIn.begin(provider, on: machineId, store) }.accessibilityIdentifier("machine-signin-\(provider)")
                        }
                    }
                    if !here.connected {
                        MachineSentence(text: L("{name} is not connected", ["name": here.name]) + ".").accessibilityIdentifier("machine-program-away")
                    } else if missing?.what == .load, let loading, loading != provider {
                        MachineSentence(text: L("{what} is being loaded there first.", ["what": MachineRules.programName(loading) ?? L("Language servers")])).accessibilityIdentifier("machine-program-busy")
                    }
                    ToldLine(told: told)
                    MachineSignInRows(signIn: signIn, login: signIn.login) { await signIn.measure(machineId, store, told) }
                }
                // What could not be done is over with the state it was said in: the program came, or the machine is back.
                .onChange(of: "\(missing.map { "\($0.what)" } ?? "") \(here.connected)") { if here.connected { told.say("") } }
            }
        }
    }
}
