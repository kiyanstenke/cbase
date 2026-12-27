import SwiftUI

// One connected machine: its state, its name and places, what may work on it, what is there, the folders of the chats, the phones, the log, and
// the two ways to end it. Twin of web/src/components/machines/MachineDetail.tsx, with the same words. What restricts goes from here at once. What
// extends is only wished for here; the page then says where it is confirmed, and never calls it allowed before the machine has.
//
// Identifiers: `machine-stopped`, `machine-start`, `machine-name`, `machine-places`, `machine-key-copyable`, `machine-grant-<kind>:<ref>` with its switch
// `machine-allow-<kind>:<ref>`, `machine-confirm`, `machine-cli-<id>`, `machine-signin-<id>`, `machine-setup-<what>`, `machine-check`, `machine-copy-<id>`, `machine-copy-remove-<id>`,
// `machine-approver-<id>`, `machine-phone-add`, `machine-phone-other`, `machine-log`, `machine-stop`, `machine-remove`.

struct MachinePage: View {
    @EnvironmentObject private var state: AppState
    @ObservedObject var store: MachinesStore
    let id: String
    let back: () -> Void

    private enum Sheet: Identifiable {
        case allow(GrantWish), take(GrantWish, [MachineCopy.Worker]?, String), confirm([MachineApproval.Item], [MachineRules.Place]), start(String), stop, remove, thisPhone, otherPhone
        var id: String {
            switch self {
            case .allow: "allow"
            case .take: "take"
            case .confirm: "confirm"
            case .start: "start"
            case .stop: "stop"
            case .remove: "remove"
            case .thisPhone: "thisPhone"
            case .otherPhone: "otherPhone"
            }
        }
    }
    @State private var sheet: Sheet?
    @State private var name = ""
    @FocusState private var naming: Bool
    @StateObject private var told = Told()
    @StateObject private var login = LoginConsole()
    @State private var round = 0
    @State private var signing: String?
    @State private var measuring = false
    @State private var removing: (copy: MachineCopy, force: String?)?
    /// Asked who works under a permission, before it goes.
    @State private var asking = ""

    var body: some View {
        if let machine = store.machine(id) {
            page(machine)
        } else {
            CbList { Section { if store.own == nil { MachinesUnread(store: store) } else { Text(L("This machine is not connected to your account any more.")).font(.subheadline).foregroundStyle(CbColor.textMuted) } } }
                .navigationTitle(L("Machine"))
                .navigationBarTitleDisplayMode(.inline)
        }
    }

    private func page(_ m: OwnMachine) -> some View {
        let here = store.place(id), phone = store.phone(m)
        return CbList {
            if m.stopped { stopped(m, phone) }
            about(m, here)
            grants(m, phone)
            if let here { checks(m, here) }
            folders(m)
            phones(m, phone)
            log(m)
            ends(m)
        }
        .toldAbove(told)
        .navigationTitle(m.name)
        .navigationBarTitleDisplayMode(.inline)
        .cbRefreshable { await store.readAgain() }
        .task {
            store.readKeys()
            await store.readAgain()
        }
        .onAppear { name = m.name }
        .onChange(of: m.name) { _, new in if !naming { name = new } }
        .onDisappear { login.end(round) }
        .sheet(item: $sheet) { which in
            Group {
                switch which {
                case .allow(let wish): MachineAllowSheet(store: store, machine: m, wishes: [wish])
                case .take(let wish, let chats, let reason): MachineTakeSheet(store: store, machine: m, wish: wish, chats: chats, reason: reason)
                case .confirm(let items, let places): MachineConfirmSheet(store: store, machine: m, items: items, places: places)
                case .start(let stopId): MachineStartSheet(store: store, machine: m, stopId: stopId)
                case .stop: MachineStopSheet(store: store, machine: m)
                case .remove: MachineRemoveSheet(store: store, machine: m, gone: back)
                case .thisPhone: MachineAddPhoneSheet(store: store, machineId: m.id)
                case .otherPhone: MachineOtherPhoneSheet(name: m.name)
                }
            }
            .cbSheet(.whole)
        }
    }

    // ── State, name, places ────────────────────────────────────────────────────────────────────────────────────────────────

    private func stopped(_ m: OwnMachine, _ phone: MachinePhone) -> some View {
        Section {
            VStack(alignment: .leading, spacing: 10) {
                MachineSentence(text: "\(L("Everything on {name} is stopped.", ["name": m.name])) " + (m.stopId == nil ? L("{name} has not heard of it yet.", ["name": m.name])
                    : m.startApproved ? MachineRules.confirmText(name: m.name, phone: m.phone, approved: true) : "\(MachineRules.startAgainText(name: m.name, phone: m.phone))."), warns: true)
                    .accessibilityIdentifier("machine-stopped")
                if let stop = m.stopId, !m.startApproved, phone.isReady {
                    PillButton(title: L("Start again …"), prominent: true) { sheet = .start(stop) }.accessibilityIdentifier("machine-start")
                }
            }
        }
    }

    private func about(_ m: OwnMachine, _ here: PlaceMachine?) -> some View {
        CbSettingGroup {
            CbSettingRow(title: L("State"), withInfo: false) { MachineStateWord(machine: m) }
            CbSettingRow(title: L("Name"), withInfo: false) {
                TextField(L("Name"), text: $name)
                    .multilineTextAlignment(.trailing)
                    .font(.subheadline)
                    .autocorrectionDisabled()
                    .submitLabel(.done)
                    .focused($naming)
                    .onChange(of: naming) { _, on in if !on { rename(m) } }
                    .accessibilityIdentifier("machine-name")
            }
            CbSettingRow(title: L("Chats at the same time"), hint: here.map { L("{used} of {max} in use", ["used": $0.slots.used, "max": m.maxChats]) }, withInfo: false) {
                Picker(L("Chats at the same time"), selection: Binding(get: { m.maxChats }, set: { n in change { try await store.change(m, maxChats: n) } })) {
                    ForEach(1...MachineRules.maxChats, id: \.self) { Text(verbatim: "\($0)").tag($0) }
                }
                .labelsHidden()
                .pickerStyle(.menu)
                .accessibilityIdentifier("machine-places")
            }
            CbSettingRow(title: L("System"), hint: [MachineRules.platformText(m.platform), m.version.isEmpty ? "" : L("Service {version}", ["version": m.version])].filter { !$0.isEmpty }.joined(separator: " · "), withInfo: false)
            if let here, !here.can.isEmpty, !here.can.contains("hardware-key") {
                CbSettingRow(title: L("Its key"), info: L("Lies in a file on {name}. Whoever copies the folder of the service can appear as this machine.", ["name": m.name])) {
                    Text(L("can be copied")).font(.caption).foregroundStyle(.orange).accessibilityIdentifier("machine-key-copyable")
                }
            }
            if !m.connected { CbSettingRow(title: L("Last seen"), withInfo: false) { value(machineMoment(m.lastSeenAt)) } }
        }
    }
    private func value(_ text: String) -> some View { Text(verbatim: text).font(.subheadline).foregroundStyle(CbColor.textMuted) }
    /// A change at the gateway: its refusal stands above the page.
    private func change(_ work: @escaping () async throws -> Void) { Task { await told.send(work) } }
    private func rename(_ m: OwnMachine) {
        let next = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !next.isEmpty, next != m.name else { name = m.name; return }
        Task { if !(await told.send { try await store.change(m, name: next) }) { name = store.machine(id)?.name ?? m.name } }
    }

    // ── Permissions ────────────────────────────────────────────────────────────────────────────────────────────────────────

    private func grants(_ m: OwnMachine, _ phone: MachinePhone) -> some View {
        let read = !state.workspaces.isEmpty || !state.loadingWorkspaces && state.workspaceError.isEmpty
        let places = state.workspaces.map { w in MachineRules.Place(id: w.id, name: w.name, projects: w.projects.map { .init(id: $0.id, name: $0.name) }) }
        let (tree, rest) = MachineRules.grantTree(places, m.grants)
        let waiting = m.stopped ? [] : m.grants.filter { !$0.confirmed && !$0.approved }.map(MachineApproval.Item.init)
        return CbSettingGroup(title: L("What may work there")) {
            // A row of its own: the hint of a group is cut to two lines, and with large text what is at stake would be cut off.
            MachineSentence(text: L("Runs without asking, as you: it can read and change what you can.")).accessibilityIdentifier("machine-grants-mean")
            if !read {
                CbUnread(reason: state.loadingWorkspaces ? "" : state.workspaceError) { await state.loadWorkspaces() }
            } else {
                ForEach(tree) { w in
                    grant(m, w.node)
                    ForEach(w.projects) { grant(m, $0, below: true) }
                }
                ForEach(rest) { n in grant(m, n, name: L("{name} (no longer there)", ["name": n.wish.name])) }
                if phone.isReady, !waiting.isEmpty {
                    Button { sheet = .confirm(waiting, places) } label: { CbSettingRow(title: L("Confirm with this iPhone …"), symbol: "checkmark.shield", withInfo: false) }
                        .foregroundStyle(CbColor.text)
                        .accessibilityIdentifier("machine-confirm")
                }
            }
        }
    }
    private func grant(_ m: OwnMachine, _ n: MachineRules.GrantNode, below: Bool = false, name: String? = nil) -> some View {
        let says = n.covered || n.state == .off ? "" : n.state == .on ? L("confirmed") : MachineRules.confirmText(name: m.name, phone: m.phone, approved: n.state == .approved)
        return HStack(spacing: 11) {
            VStack(alignment: .leading, spacing: 1) {
                Text(verbatim: name ?? n.wish.name).font(.subheadline.weight(below ? .regular : .medium)).foregroundStyle(CbColor.text)
                if !says.isEmpty { Text(verbatim: says).font(.caption).foregroundStyle(n.state == .on ? AnyShapeStyle(CbColor.textMuted) : AnyShapeStyle(.orange)) }
            }
            .fixedSize(horizontal: false, vertical: true)
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("machine-grant-\(n.id)")
            Spacer(minLength: 8)
            if n.covered {
                Text(L("with its workspace")).font(.caption).foregroundStyle(CbColor.textMuted)
            } else {
                CbToggle(isOn: n.state != .off, disabled: asking == n.id) { flip(m, n) }
                    .accessibilityLabel(n.state == .off ? L("Allow {project} on {name}", ["project": n.wish.name, "name": m.name]) : L("No longer allow {project} on {name}", ["project": n.wish.name, "name": m.name]))
                    .accessibilityIdentifier("machine-allow-\(n.id)")
            }
        }
        .padding(.leading, below ? 18 : 0)
        .padding(.vertical, 1)
    }
    private func flip(_ m: OwnMachine, _ n: MachineRules.GrantNode) {
        if n.state == .off { sheet = .allow(n.wish); return }
        asking = n.id
        Task {
            defer { asking = "" }
            // Only what the machine has confirmed can cover a chat; who works there is asked for this question.
            if n.state == .on {
                let copies = await store.copiesNow(m.id)
                let chats = copies.map { MachineRules.chatsWithout($0, machineId: m.id, now: m.grants, left: MachineRules.grants(m.grants.map(\.wish), with: n.wish, on: false)) }
                if chats?.isEmpty != true { sheet = .take(n.wish, chats, store.copiesReason); return }
            }
            await told.send { try await store.setGrant(m, n.wish, on: false) }
        }
    }

    // ── What is there ──────────────────────────────────────────────────────────────────────────────────────────────────────

    private func checks(_ m: OwnMachine, _ here: PlaceMachine) -> some View {
        let c = here.checks, may = m.connected && !m.stopped
        return CbSettingGroup(title: L("What is there")) {
            if let setup = here.setup, setup.state == "failed" {
                MachineSentence(text: L("{what} could not be loaded: {error}", ["what": MachineRules.programName(setup.what) ?? L("Language servers"), "error": setup.error]), warns: true).accessibilityIdentifier("machine-setup-failed")
            }
            ForEach(["claude", "codex"], id: \.self) { provider in
                if let s = c?.cli?.of(provider) { program(m, here, provider, s, may) }
            }
            if let servers = c?.cli?.lsp {
                CbSettingRow(title: L("Language servers"), hint: servers.installed ? L("for the editor") : L("not loaded yet"), withInfo: false) {
                    if !servers.installed { setup(m, here, "lsp", servers.bytes, may) }
                }
            }
            if c != nil {
                CbSettingRow(title: "Docker", hint: c?.docker.map { $0.running ? L("runs##docker") : L("installed, but not running") } ?? L("not found. Services in containers cannot run there."))
            }
            let missing = (c?.tools ?? []).filter { !$0.found }.map(\.name)
            if !missing.isEmpty { CbSettingRow(title: L("Not found"), hint: missing.joined(separator: ", ")) }
            ForEach((c?.permissions ?? []).filter { $0.state != "ok" }, id: \.id) { p in
                CbSettingRow(title: MachineRules.permissionText(p.id), hint: p.state == "denied" ? L("The system refuses it to cbase.") : L("The system has not been asked yet."))
            }
            CbSettingRow(title: c?.disk.map { L("{size} free", ["size": formatBytes($0.freeBytes)]) } ?? L("Not measured yet."), withInfo: false) {
                PillButton(title: measuring ? "…" : L("Check again"), disabled: !may || measuring) { Task { await measure() } }.accessibilityIdentifier("machine-check")
            }
        }
    }
    private func measure() async {
        measuring = true
        await told.send { try await store.measure(id) }
        measuring = false
    }
    @ViewBuilder
    private func program(_ m: OwnMachine, _ here: PlaceMachine, _ provider: String, _ s: MachineSignIn, _ may: Bool) -> some View {
        let loaded = !(s.version ?? "").isEmpty, soon = loaded && MachineRules.signInEnds(s, now: .now), ends = s.endsAt.map { L("until {date}", ["date": $0.formatted(.dateTime.day().month(.wide).year().locale(Loc.locale))]) }
        let word = !loaded ? L("not loaded yet") : s.signedIn == true ? [s.account.flatMap { $0.isEmpty ? nil : $0 } ?? L("signed in"), ends].compactMap { $0 }.joined(separator: " · ") : s.signedIn == false ? L("not signed in there") : L("nobody could be asked")
        HStack(spacing: 11) {
            VStack(alignment: .leading, spacing: 1) {
                Text(verbatim: MachineRules.programName(provider) ?? provider).font(.subheadline.weight(.medium)).foregroundStyle(CbColor.text)
                Text(verbatim: soon ? "\(word). \(L("Sign in again before that, or no turn begins there any more."))" : word).font(.caption).foregroundStyle(soon ? AnyShapeStyle(.orange) : AnyShapeStyle(CbColor.textMuted))
            }
            .fixedSize(horizontal: false, vertical: true)
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("machine-cli-\(provider)")
            Spacer(minLength: 8)
            if !loaded { setup(m, here, provider, s.bytes, may) } else if s.signedIn != true || soon {
                PillButton(title: L("Sign in"), disabled: !may || signing != nil) { signIn(provider) }.accessibilityIdentifier("machine-signin-\(provider)")
            }
        }
        if signing == provider {
            AuthLoginConsoleView(login: login, title: provider == "claude" ? L("Claude sign-in") : L("Codex sign-in"))
            if let terminal = login.terminal { MachineSignInEnd(terminal: terminal) { signing = nil; login.end(round); Task { await measure() } } }
            PillButton(title: L("Cancel")) { signing = nil; login.end(round) }.accessibilityIdentifier("machine-signin-cancel")
        }
    }
    /// The program there signs in, in a terminal like any other. Nobody sits at the machine: Codex then shows a code to enter anywhere.
    private func signIn(_ provider: String) {
        guard let client = store.client else { return }
        struct Body: Encodable { let provider: String; let remote: Bool }
        struct Answer: Decodable { let terminal: TerminalSessionResponse }
        signing = provider
        round = login.start(client: client) { try await (client.post("/api/machines/\(id)/signin", body: Body(provider: provider, remote: true)) as Answer).terminal }
    }
    @ViewBuilder
    private func setup(_ m: OwnMachine, _ here: PlaceMachine, _ what: String, _ bytes: Double?, _ may: Bool) -> some View {
        let running = here.setup?.state == "running"
        if running, here.setup?.what == what {
            HStack(spacing: 6) { ProgressView().controlSize(.small); Text(L("Being loaded …")).font(.caption).foregroundStyle(CbColor.textMuted) }.accessibilityIdentifier("machine-setup-running-\(what)")
        } else {
            PillButton(title: (bytes ?? 0) > 0 ? L("Load ({size})", ["size": formatBytes(bytes)]) : L("Load##setup"), disabled: !may || running) { change { try await store.setUp(m.id, what) } }
                .accessibilityIdentifier("machine-setup-\(what)")
        }
    }

    // ── Folders of the chats ───────────────────────────────────────────────────────────────────────────────────────────────

    @ViewBuilder
    private func folders(_ m: OwnMachine) -> some View {
        if let copies = store.copies?.filter({ $0.machineId == m.id }) {
            if !copies.isEmpty {
                CbSettingGroup(title: L("Folders of chats")) { ForEach(copies) { folder(m, $0) } }
                    .confirmationDialog(removing?.force == nil ? L("Remove this copy?") : L("Remove it anyway?"), isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }), titleVisibility: .visible, presenting: removing) { asked in
                        Button(L("Remove"), role: .destructive) { drop(asked.copy, force: asked.force != nil) }
                    } message: { asked in
                        Text(asked.force.map { "\($0) \(L("Without it, that work is only in the trash on {name}.", ["name": m.name]))" } ?? L("Its folder on {name} goes to the trash there.", ["name": m.name]))
                    }
            }
        } else if !store.copiesReason.isEmpty {
            Section { CbUnread(reason: store.copiesReason) { await store.readCopies() } }
        }
    }
    private func folder(_ m: OwnMachine, _ c: MachineCopy) -> some View {
        let about = [c.chats.isEmpty ? L("no chat works there") : c.chats.map { $0.title.isEmpty ? L("New chat") : $0.title }.joined(separator: ", "),
                     (c.size ?? 0) > 0 ? formatBytes(c.size) : "",
                     c.kind == "copy" ? c.fetchedAt.map { L("fetched {time}", ["time": machineMoment($0)]) } ?? L("not fetched yet") : ""].filter { !$0.isEmpty }.joined(separator: " · ")
        return VStack(alignment: .leading, spacing: 6) {
            VStack(alignment: .leading, spacing: 2) {
                Text(verbatim: c.root).cbFont(12.5, design: .monospaced).foregroundStyle(CbColor.text)
                Text(verbatim: about).font(.caption).foregroundStyle(CbColor.textMuted)
            }
            .fixedSize(horizontal: false, vertical: true)
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("machine-copy-\(c.id)")
            MachineStayed(title: L("Did not go along"), notes: c.notes, name: m.name)
            MachineStayed(title: L("Did not come back"), notes: c.missed, name: m.name)
            if c.chats.isEmpty {
                PillButton(title: c.kind == "copy" ? L("Remove …") : L("Forget"), destructive: true) { if c.kind == "copy" { removing = (c, nil) } else { drop(c, force: false) } }
                    .accessibilityIdentifier("machine-copy-remove-\(c.id)")
            }
        }
        .padding(.vertical, 2)
    }
    /// What the server has not fetched is asked about once more, in its own words.
    private func drop(_ c: MachineCopy, force: Bool) {
        change {
            do { try await store.removeCopy(c.id, force: force) } catch let no as APIError where no.code == "NOT_FETCHED" && !force { removing = (c, no.message) }
        }
    }

    // ── Phones, log, ends ──────────────────────────────────────────────────────────────────────────────────────────────────

    private func phones(_ m: OwnMachine, _ phone: MachinePhone) -> some View {
        let mine = store.entries.last { $0.machine == m.id }?.approver
        return CbSettingGroup(title: L("iPhones that may confirm")) {
            if m.approvers.isEmpty { Text(L("None yet.")).font(.subheadline).foregroundStyle(CbColor.textMuted) }
            ForEach(m.approvers) { a in
                CbSettingRow(title: a.name, hint: [a.id == mine ? L("This iPhone") : "", a.known ? "" : L("{name} has not taken it up yet.", ["name": m.name])].filter { !$0.isEmpty }.joined(separator: " · "), withInfo: false) {
                    PillButton(title: L("Remove"), destructive: true) { change { try await store.removePhone(m.id, a.id) } }.accessibilityIdentifier("machine-approver-\(a.id)")
                }
            }
            // One that waits may wait for ever: its code had run out.
            if !phone.isReady {
                Button { sheet = .thisPhone } label: { CbSettingRow(title: phone == .none ? L("Add this iPhone …") : L("Scan a new code …"), symbol: "faceid", withInfo: false) }
                    .foregroundStyle(CbColor.text)
                    .accessibilityIdentifier("machine-phone-add")
            }
            Button { sheet = .otherPhone } label: { CbSettingRow(title: L("Another iPhone"), symbol: "iphone", withInfo: false) }
                .foregroundStyle(CbColor.text)
                .accessibilityIdentifier("machine-phone-other")
        }
    }
    private func log(_ m: OwnMachine) -> some View {
        CbSettingGroup(title: L("Log")) {
            CbSettingRow(title: m.log.map { L("{n} entries", ["n": locFormattedInt($0.count)]) } ?? L("Nothing yet"), hint: m.log.map { L("Last heard of {time}", ["time": machineMoment($0.at)]) },
                         info: L("What ran there stands in a log on {name} itself. The server only knows its length and last line, so it notices when somebody changes it: tamper-evident, not tamper-proof. Read it there with: cbase-machine log", ["name": m.name]))
                .accessibilityIdentifier("machine-log")
            if let broken = m.log?.brokenAt {
                Text(L("changed or cut, noticed {time}", ["time": machineMoment(broken)])).font(.caption).foregroundStyle(.red).accessibilityIdentifier("machine-log-broken")
            }
        }
    }
    private func ends(_ m: OwnMachine) -> some View {
        CbSettingGroup {
            ending(L("Stop everything on {name}", ["name": m.name]), MachineRules.startAgainText(name: m.name, phone: m.phone), "machine-stop") { sheet = .stop }
            ending(L("Remove {name}", ["name": m.name]), L("Its chats go on on the server."), "machine-remove") { sheet = .remove }
        }
    }
    /// Only the name is red: a hint in a faded red can hardly be read in the dark.
    private func ending(_ title: String, _ hint: String, _ id: String, _ act: @escaping () -> Void) -> some View {
        Button(role: .destructive, action: act) {
            VStack(alignment: .leading, spacing: 2) {
                Text(verbatim: title).foregroundStyle(.red)
                Text(verbatim: hint).font(.caption).foregroundStyle(CbColor.textMuted)
            }
        }
        .accessibilityIdentifier(id)
    }
}

/// Hears that the sign-in there is over.
private struct MachineSignInEnd: View {
    @ObservedObject var terminal: TerminalSession
    let over: () -> Void
    var body: some View { Color.clear.frame(height: 0).onChange(of: terminal.status) { _, now in if now == .exited { over() } } }
}

/// How another iPhone is added: there, not here.
private struct MachineOtherPhoneSheet: View {
    let name: String
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        MachineSheetFrame(title: L("Another iPhone"), close: { dismiss() }) {
            Section {
                MachineCommand(text: "cbase-machine phone", identifier: "machine-phone-command")
            } header: {
                Text(L("Run this on {name}", ["name": name])).textCase(nil)
            } footer: {
                Text(L("Then scan the code it shows with the cbase app on the iPhone. The code never goes through the server."))
            }
        }
    }
}
