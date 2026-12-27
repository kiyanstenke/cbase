import SwiftUI

// "Your machines": which ones are connected, and how to connect one. Twin of web/src/components/settings/MachinesSettings.tsx and
// components/machines/MachineConnect.tsx, with the same words. One of them opens by push (MachinePage.swift).
//
// `start`: the machine another place sent here for (`AppState.openSettings("machines:<id>")`).
//
// Identifiers: `machine-row-<id>`, `machine-new-<id>`, `machines-none`, `machine-connect-code`, `machine-install`; the sheet `machine-code`,
// `machine-code-look`, `machine-pairing`, `machine-code-yes`, `machine-code-done`.

struct MachinesSettingsView: View {
    @EnvironmentObject private var state: AppState
    var start: String? = nil
    var body: some View { MachinesList(store: state.machines, open: start) }
}

private struct MachinesList: View {
    @EnvironmentObject private var state: AppState
    @ObservedObject var store: MachinesStore
    @State var open: String?
    @State private var connecting = false
    /// What was new when the page opened stays marked while it is open.
    @State private var before: Double?

    var body: some View {
        CbList {
            if let own = store.own {
                CbSettingGroup(title: L("Your machines")) {
                    if own.isEmpty {
                        Text("\(L("No machine is connected.")) \(L("Chats can work on one of yours instead of on the server."))")
                            .font(.subheadline).foregroundStyle(CbColor.textMuted).fixedSize(horizontal: false, vertical: true)
                            .accessibilityIdentifier("machines-none")
                    }
                    ForEach(own) { m in row(m) }
                }
                if !store.reason.isEmpty { Section { MachinesUnread(store: store) } }
                CbSettingGroup(title: L("Connect a machine")) {
                    CbSettingRow(title: L("Another machine"), hint: store.packages.isEmpty ? L("This server has no package for machines yet.") : L("Run this on it, then enter the code it shows."), withInfo: false)
                    if !store.packages.isEmpty, let client = store.client {
                        MachineCommand(text: MachineRules.installLine(Self.origin(client.baseURL)), identifier: "machine-install")
                    }
                    Button { connecting = true } label: { CbSettingRow(title: L("Connect with a code"), symbol: "number", withInfo: false) }
                        .foregroundStyle(CbColor.text)
                        .accessibilityIdentifier("machine-connect-code")
                }
            } else {
                Section { MachinesUnread(store: store) }.listRowBackground(Color.clear)
            }
        }
        .navigationTitle(L("Your machines"))
        .navigationBarTitleDisplayMode(.inline)
        .cbRefreshable { await store.readAgain() }
        .navigationDestination(item: $open) { id in
            MachinePage(store: store, id: id) { open = nil }.environmentObject(state)
        }
        .sheet(isPresented: $connecting) { MachineConnectSheet(store: store).cbSheet(.half) }
        .task {
            if before == nil { before = store.looked }
            await store.readAgain()
            seen()
        }
        .onChange(of: open) { seen() }
        .onChange(of: store.own) { seen() }
    }

    /// Seen is what stands in the list: somebody sent to one machine has not looked at the others.
    private func seen() { if open == nil, before != nil { store.sawAll() } }

    private func row(_ m: OwnMachine) -> some View {
        let fresh = before.map { m.createdAt > $0 } ?? false
        let hint = [MachineRules.platformText(m.platform), m.connected ? "" : L("last seen {time}", ["time": machineMoment(m.lastSeenAt)])].filter { !$0.isEmpty }.joined(separator: " · ")
        return Button { open = m.id } label: {
            HStack(spacing: 11) {
                Image(systemName: "desktopcomputer").font(.symbol(15)).foregroundStyle(.tint).frame(width: 24)
                VStack(alignment: .leading, spacing: 1) {
                    HStack(spacing: 6) {
                        Text(verbatim: m.name).font(.subheadline.weight(.medium)).foregroundStyle(CbColor.text)
                        if fresh { Text(L("new##machine")).font(.caption.weight(.medium)).foregroundStyle(.tint).accessibilityIdentifier("machine-new-\(m.id)") }
                    }
                    Text(verbatim: hint).font(.caption).foregroundStyle(CbColor.textMuted).fixedSize(horizontal: false, vertical: true)
                    // Below the name: with large type both do not fit beside each other.
                    MachineStateWord(machine: m).padding(.top, 2)
                }
                Spacer(minLength: 0)
                Image(systemName: "chevron.right").font(.symbol(12, weight: .semibold)).foregroundStyle(CbColor.textMuted)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
        .accessibilityIdentifier("machine-row-\(m.id)")
    }

    /// As a person types it: without a slash at the end.
    private static func origin(_ url: URL) -> String { url.absoluteString.hasSuffix("/") ? String(url.absoluteString.dropLast()) : url.absoluteString }
}

// ── Parts the pages of the machines share ──────────────────────────────────────────────────────────────────────────────────

/// Why the machines could not be read, with another try where one can help.
struct MachinesUnread: View {
    @ObservedObject var store: MachinesStore

    var body: some View {
        if store.older {
            MachineSentence(text: store.reason).accessibilityIdentifier("machines-old-server")
        } else {
            CbUnread(reason: store.reason) { await store.readAgain() }
        }
    }
}
/// "stopped", "connected" or "not connected", as dot and word.
struct MachineStateWord: View {
    let machine: OwnMachine

    var body: some View {
        HStack(spacing: 5) {
            Circle().fill(machine.stopped ? Color.orange : machine.connected ? .green : .clear)
                .overlay { if !machine.stopped, !machine.connected { Circle().strokeBorder(CbColor.textMuted, lineWidth: 1) } }
                .frame(width: 7, height: 7)
                .accessibilityHidden(true)
            Text(machine.stopped ? L("stopped##machine") : machine.connected ? L("connected") : L("not connected"))
                .font(.caption).foregroundStyle(CbColor.textMuted)
        }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("machine-state")
    }
}

/// A command that is typed exactly like this.
struct MachineCommand: View {
    let text: String
    let identifier: String
    @State private var copied = 0

    var body: some View {
        HStack(spacing: 10) {
            Text(verbatim: text).cbFont(12, design: .monospaced).foregroundStyle(CbColor.text).textSelection(.enabled)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier(identifier)
            Spacer(minLength: 0)
            Button {
                UIPasteboard.general.string = text
                copied += 1
            } label: {
                Image(systemName: copied > 0 ? "checkmark" : "doc.on.doc").font(.symbol(14, weight: .medium)).foregroundStyle(CbColor.textSecondary)
                    .frame(width: 34, height: 34).contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(copied > 0 ? L("Copied") : L("Copy"))
            .accessibilityIdentifier("\(identifier)-copy")
        }
    }
}

/// What did not go along, or did not come; nothing where there is nothing to say.
struct MachineStayed: View {
    let title: String
    let notes: [CopyNote]?
    let name: String

    var body: some View {
        let (lines, more) = MachineRules.noteLines(notes, name: name)
        if !lines.isEmpty {
            DisclosureGroup {
                VStack(alignment: .leading, spacing: 6) {
                    ForEach(lines) { line in
                        VStack(alignment: .leading, spacing: 1) {
                            Text(verbatim: line.text).font(.caption).foregroundStyle(CbColor.textSecondary)
                            if !line.names.isEmpty {
                                Text(verbatim: line.names.prefix(20).joined(separator: ", ") + (line.names.count > 20 ? " …" : ""))
                                    .cbFont(11.5, design: .monospaced).foregroundStyle(CbColor.textMuted)
                            }
                        }
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityElement(children: .combine)
                        .accessibilityIdentifier("machine-note-\(line.key)")
                    }
                    if more { Text(L("There is more than is named here.")).font(.caption).foregroundStyle(CbColor.textMuted) }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.top, 4)
            } label: {
                Text(verbatim: title).font(.caption.weight(.medium)).foregroundStyle(CbColor.textMuted)
            }
            .tint(CbColor.textMuted)
            .accessibilityIdentifier("machine-stayed")
        }
    }
}

func machineMoment(_ ms: Double) -> String { MachineRules.momentText(ms, now: .now, locale: Loc.locale) }

/// The frame of the small sheets of the machines: a short title, ✕, what is said and asked, and why it was refused.
struct MachineSheetFrame<Content: View>: View {
    let title: String
    var locked = false
    let close: () -> Void
    @ViewBuilder let content: () -> Content

    var body: some View {
        NavigationStack {
            CbForm { content() }
                .navigationTitle(title)
                .navigationBarTitleDisplayMode(.inline)
                .toolbar { SheetClose(identifier: "machine-sheet-close", locked: locked, action: close) }
        }
        .interactiveDismissDisabled(locked)
    }
}
/// The question of a sheet, with what it means below.
struct MachineQuestion: View {
    let title: String
    var hint: String? = nil

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(verbatim: title).cbFont(17, weight: .semibold).foregroundStyle(CbColor.text)
            if let hint { Text(verbatim: hint).cbFont(14).foregroundStyle(CbColor.textSecondary) }
        }
        .fixedSize(horizontal: false, vertical: true)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("machine-question")
    }
}
struct MachineSentence: View {
    let text: String
    var warns = false

    var body: some View {
        Text(verbatim: text).font(.subheadline).foregroundStyle(warns ? AnyShapeStyle(.orange) : AnyShapeStyle(CbColor.textSecondary)).fixedSize(horizontal: false, vertical: true)
    }
}
/// The one big button of a sheet.
struct MachineGo: View {
    let title: String
    var running = false
    var disabled = false
    var destructive = false
    let identifier: String
    let action: () async -> Void

    var body: some View {
        Section {
            Button(role: destructive ? .destructive : nil) { Task { await action() } } label: { VaultBusyLabel(title: title, running: running) }
                .buttonStyle(.borderedProminent)
                .tint(destructive ? .red : nil)
                .disabled(running || disabled)
                .accessibilityIdentifier(identifier)
        }
        .listRowBackground(Color.clear)
    }
}

/// A machine was connected since this person looked at the list last: a point at the gear and at the entry of the settings, so that one somebody else
/// connected with a code is noticed. It goes away with the look at the list, not with a tap on it.
struct NewMachineMark: View {
    @ObservedObject var store: MachinesStore

    var body: some View {
        let new = store.new
        if !new.isEmpty {
            Circle().fill(Color.accentColor).frame(width: 7, height: 7)
                .accessibilityElement()
                .accessibilityLabel(L("New machine connected: {names}", ["names": new.map(\.name).joined(separator: ", ")]))
                .accessibilityIdentifier("machine-new-mark")
        }
    }
}

// ── Connecting with a code ─────────────────────────────────────────────────────────────────────────────────────────────────

/// The machine shows a code, and here it is confirmed: with the name and the system the machine gave, and only then. Connecting allows nothing yet.
struct MachineConnectSheet: View {
    @ObservedObject var store: MachinesStore
    @Environment(\.dismiss) private var dismiss
    @State private var text = ""
    @State private var found: (code: String, pairing: OpenPairing)?
    @State private var done = false
    @State private var running = false
    @State private var error = ""
    @FocusState private var typing: Bool

    var body: some View {
        MachineSheetFrame(title: L("Connect with a code"), locked: running, close: { dismiss() }) {
            if done, let found {
                Section {
                    MachineQuestion(title: L("Now go on at {name}", ["name": found.pairing.name]), hint: L("It asks there once more, then it stands here. Nothing is allowed on it yet."))
                }
                MachineGo(title: L("OK"), identifier: "machine-code-done") { dismiss() }
            } else if let found {
                Section {
                    MachineQuestion(title: L("Connect {name}?", ["name": found.pairing.name]), hint: L("Only confirm a code you see on your own machine right now."))
                    CbSettingRow(title: L("System"), withInfo: false) { value(MachineRules.platformText(found.pairing.platform)) }
                    CbSettingRow(title: L("Code##pairing"), withInfo: false) { value("\(found.code.prefix(4)) \(found.code.dropFirst(4))", mono: true) }
                        .accessibilityElement(children: .combine)
                        .accessibilityIdentifier("machine-pairing")
                }
                VaultErrorSection(text: error, identifier: "machine-error")
                MachineGo(title: L("Connect"), running: running, identifier: "machine-code-yes") {
                    await run {
                        try await store.approvePairing(found.code)
                        done = true
                        Task { await store.readAgain() }
                    }
                }
            } else {
                Section {
                    TextField("ABCD EFGH", text: $text)
                        .cbFont(22, weight: .medium, design: .monospaced)
                        .multilineTextAlignment(.center)
                        .textInputAutocapitalization(.characters)
                        .autocorrectionDisabled()
                        .submitLabel(.continue)
                        .focused($typing)
                        .onSubmit { Task { await look() } }
                        .accessibilityLabel(L("Code##pairing"))
                        .accessibilityIdentifier("machine-code")
                } header: {
                    Text(L("Which code does the machine show?")).textCase(nil)
                }
                VaultErrorSection(text: error, identifier: "machine-error")
                MachineGo(title: L("Continue"), running: running, disabled: MachineRules.typedCode(text) == nil, identifier: "machine-code-look") { await look() }
                    .onAppear { typing = true }
            }
        }
    }

    private func value(_ text: String, mono: Bool = false) -> some View {
        Text(verbatim: text).cbFont(15, design: mono ? .monospaced : .default).foregroundStyle(CbColor.textSecondary).multilineTextAlignment(.trailing)
    }
    private func look() async {
        guard let code = MachineRules.typedCode(text) else { return }
        await run { found = (code, try await store.pairing(code)) }
    }
    private func run(_ work: () async throws -> Void) async {
        guard !running else { return }
        running = true
        error = ""
        do { try await work() } catch is CancellationError {} catch {
            self.error = error.localizedDescription
            // It has run out: the machine shows a new one.
            if (error as? MachineRefused)?.code == "CODE_UNKNOWN" { found = nil }
        }
        running = false
    }
}
