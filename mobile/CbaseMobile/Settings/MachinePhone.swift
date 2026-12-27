import AVFoundation
import SwiftUI

// This iPhone as the one that says yes for a machine: adding it by scanning the code the machine shows, and confirming, with Face ID, exactly what
// stands on the sheet. The keys and what is signed: Kit/MachineApproval.swift.
//
// Identifiers: `machine-phone-command`, `machine-phone-name`, `machine-phone-scan`, `machine-camera-strange`, `machine-phone-again`, `machine-phone-done`,
// `machine-camera-settings`; `machine-sign-<kind>:<ref>`, `machine-sign-yes`, `machine-start-yes`; below a refusal `machine-phone-anew`.

// ── Adding this iPhone ─────────────────────────────────────────────────────────────────────────────────────────────────────

struct MachineAddPhoneSheet: View {
    @ObservedObject var store: MachinesStore
    let machineId: String
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var phase
    @State private var name = UIDevice.current.name
    @State private var scanning = false
    /// The camera has seen a code, and it was none of a machine.
    @State private var strange = false
    /// Another code in place of one the machine did not take.
    @State private var anew = false
    @State private var running = false
    @State private var error = ""

    private var cleaned: String { MachineApproval.cleanName(name) }
    /// Read again whenever the app comes back: too many attempts are over once the iPhone was unlocked with its code.
    private func hindrance(_: ScenePhase) -> MachineKeyError? { store.keys.hindrance }

    var body: some View {
        if let machine = store.machine(machineId) {
            let phone = store.phone(machine)
            MachineSheetFrame(title: L("This iPhone"), locked: running, close: { dismiss() }) {
                if scanning {
                    Section {
                        MachineScanner(machine: machine.id, strange: { strange = true }) { text in
                            scanning = false
                            Task { await add(machine, text) }
                        }
                    }
                    .listRowInsets(EdgeInsets())
                    .listRowBackground(Color.clear)
                    Section {
                        MachineSentence(text: L("Point the camera at the code {name} shows.", ["name": machine.name]))
                        if strange { MachineSentence(text: L("This is not the code of a machine."), warns: true).accessibilityIdentifier("machine-camera-strange") }
                    }
                } else if let no = hindrance(phase) {
                    Section { MachineQuestion(title: L("This iPhone cannot confirm yet"), hint: no.localizedDescription) }
                } else if phone.isReady || phone == .waiting && !anew {
                    // A code that had run out is refused by nobody: only the machine knows, and it passes over it in silence.
                    // One that is stopped has no connection, but goes on asking for the phones.
                    let heard = machine.connected || machine.stopped
                    Section {
                        MachineQuestion(title: phone.isReady ? L("This iPhone can confirm for {name}", ["name": machine.name]) : L("{name} still has to take this iPhone up", ["name": machine.name]),
                                        hint: phone.isReady ? L("It asks you each time with Face ID or Touch ID, and signs only what it shows you.")
                                            : heard ? L("That takes a moment. If it stays like this, the code had run out, or a newer one was shown.") : L("That takes a moment, or until it is connected again."))
                    }
                    MachineGo(title: L("OK"), identifier: "machine-phone-done") { dismiss() }
                    if !phone.isReady { Section { Button(L("Scan a new code")) { anew = true }.accessibilityIdentifier("machine-phone-again") } }
                } else {
                    Section {
                        MachineQuestion(title: L("Let this iPhone confirm for {name}?", ["name": machine.name]), hint: L("It asks you each time with Face ID or Touch ID, and signs only what it shows you."))
                    }
                    Section {
                        MachineCommand(text: "cbase-machine phone", identifier: "machine-phone-command")
                    } header: {
                        Text(L("Run this on {name}", ["name": machine.name])).textCase(nil)
                    } footer: {
                        Text(L("Then scan the code it shows. The code never goes through the server."))
                    }
                    Section {
                        TextField(L("Name"), text: $name)
                            .autocorrectionDisabled()
                            .submitLabel(.done)
                            .accessibilityIdentifier("machine-phone-name")
                    } header: {
                        Text(L("Name of this iPhone there")).textCase(nil)
                    }
                    VaultErrorSection(text: error, identifier: "machine-error")
                    MachineGo(title: L("Scan the code"), running: running, disabled: cleaned.isEmpty, identifier: "machine-phone-scan") {
                        hideKeyboard()
                        error = ""
                        strange = false
                        scanning = true
                    }
                }
            }
            .task { store.readKeys() }
        }
    }

    private func add(_ machine: OwnMachine, _ text: String) async {
        guard !running else { return }
        guard let code = MachineApproval.code(text) else { return }
        running = true
        error = await machineReason { try await store.addPhone(machine, code: code, name: cleaned); anew = false }
        running = false
    }
}

/// Below a refusal: the key of this iPhone no longer counts there. The way to a new one stands here, and afterwards the same question can be signed.
struct MachinePhoneAnew: View {
    @ObservedObject var store: MachinesStore
    let machine: OwnMachine
    @State private var adding = false

    var body: some View {
        // It stays as long as its own sheet is open, which would close with it.
        if adding || !store.phoneNow(machine).isReady {
            Section { Button(L("Add this iPhone …")) { adding = true }.accessibilityIdentifier("machine-phone-anew") }
                .sheet(isPresented: $adding) { MachineAddPhoneSheet(store: store, machineId: machine.id).cbSheet(.whole) }
        }
    }
}

/// The camera, until it has read the code of a machine. `strange`: it has seen another code, and goes on looking.
private struct MachineScanner: View {
    let machine: String
    let strange: () -> Void
    let read: (String) -> Void
    @State private var state: AVAuthorizationStatus?
    @Environment(\.openURL) private var openURL

    var body: some View {
        Group {
            #if DEBUG
            // A UI test has no camera: what it would have seen at once, one in a line. Not in a release build.
            if let text = ProcessInfo.processInfo.environment["CBASE_MACHINE_CODE"] {
                Button { if let code = MachineApproval.pick(text.components(separatedBy: "\n"), machine: machine) { read(code) } else { strange() } } label: { RoundedRectangle(cornerRadius: 18, style: .continuous).fill(CbColor.elevated).overlay { Image(systemName: "qrcode").font(.symbol(64)).foregroundStyle(CbColor.textMuted) } }
                    .buttonStyle(.plain)
                    .accessibilityLabel(L("Code##pairing"))
                    .accessibilityIdentifier("machine-camera")
            } else { camera }
            #else
            camera
            #endif
        }
        .frame(maxWidth: .infinity)
        .frame(height: 300)
    }

    @ViewBuilder
    private var camera: some View {
        switch state {
        case .authorized:
            if AVCaptureDevice.default(for: .video) == nil {
                words(L("This iPhone has no camera that could be used."))
            } else {
                MachineCamera(machine: machine, strange: strange, read: read).clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous)).accessibilityIdentifier("machine-camera")
            }
        case .denied, .restricted:
            VStack(spacing: 12) {
                words(L("cbase may not use the camera. Allow it in the settings of this iPhone."))
                PillButton(title: L("Open settings")) { if let url = URL(string: UIApplication.openSettingsURLString) { openURL(url) } }.accessibilityIdentifier("machine-camera-settings")
            }
        default:
            CbLoading(compact: true).task {
                let known = AVCaptureDevice.authorizationStatus(for: .video)
                if known == .notDetermined { _ = await AVCaptureDevice.requestAccess(for: .video) }
                state = AVCaptureDevice.authorizationStatus(for: .video)
            }
        }
    }
    private func words(_ text: String) -> some View {
        Text(verbatim: text).font(.subheadline).foregroundStyle(CbColor.textSecondary).multilineTextAlignment(.center).padding(.horizontal, 24)
    }
}

/// Reads QR codes until one of them is the code of a machine: another one in the picture ends nothing.
private struct MachineCamera: UIViewRepresentable {
    let machine: String
    let strange: () -> Void
    let read: (String) -> Void

    final class Preview: UIView {
        override class var layerClass: AnyClass { AVCaptureVideoPreviewLayer.self }
        var preview: AVCaptureVideoPreviewLayer { layer as! AVCaptureVideoPreviewLayer }
        override func layoutSubviews() {
            super.layoutSubviews()
            // The phone may lie on its side: the picture follows it.
            let angle: CGFloat = switch window?.windowScene?.interfaceOrientation { case .landscapeLeft: 180; case .landscapeRight: 0; case .portraitUpsideDown: 270; default: 90 }
            if let c = preview.connection, c.isVideoRotationAngleSupported(angle) { c.videoRotationAngle = angle }
        }
    }
    final class Reader: NSObject, AVCaptureMetadataOutputObjectsDelegate {
        let session = AVCaptureSession()
        private let queue = DispatchQueue(label: "dev.cbase.mobile.machine-camera")
        private let machine: String
        private let strange: () -> Void
        private var read: ((String) -> Void)?
        init(machine: String, strange: @escaping () -> Void, read: @escaping (String) -> Void) {
            self.machine = machine
            self.strange = strange
            self.read = read
        }

        func start() {
            guard let camera = AVCaptureDevice.default(for: .video), let input = try? AVCaptureDeviceInput(device: camera), session.canAddInput(input) else { return }
            session.addInput(input)
            let output = AVCaptureMetadataOutput()
            guard session.canAddOutput(output) else { return }
            session.addOutput(output)
            output.setMetadataObjectsDelegate(self, queue: .main)
            if output.availableMetadataObjectTypes.contains(.qr) { output.metadataObjectTypes = [.qr] }
            // Starting blocks until the camera runs.
            queue.async { [session] in session.startRunning() }
        }
        func stop() {
            read = nil
            queue.async { [session] in session.stopRunning() }
        }
        func metadataOutput(_ output: AVCaptureMetadataOutput, didOutput objects: [AVMetadataObject], from connection: AVCaptureConnection) {
            let texts = objects.compactMap { ($0 as? AVMetadataMachineReadableCodeObject)?.stringValue }
            guard let read, !texts.isEmpty else { return }
            guard let text = MachineApproval.pick(texts, machine: machine) else { return strange() }
            stop()
            read(text)
        }
    }

    func makeCoordinator() -> Reader { Reader(machine: machine, strange: strange, read: read) }
    func makeUIView(context: Context) -> Preview {
        let view = Preview()
        view.preview.videoGravity = .resizeAspectFill
        view.preview.session = context.coordinator.session
        context.coordinator.start()
        return view
    }
    func updateUIView(_ view: Preview, context: Context) {}
    static func dismantleUIView(_ view: Preview, coordinator: Reader) { coordinator.stop() }
}

// ── Confirming ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

/// Several permissions that wait, with one look: exactly the ones that are chosen here are signed, as they were when the sheet opened. Which workspace
/// a project is in comes from the person's own list, and what is no longer there is only signed when somebody chooses it.
struct MachineConfirmSheet: View {
    @ObservedObject var store: MachinesStore
    let machine: OwnMachine
    let items: [MachineApproval.Item]
    let places: [MachineRules.Place]
    @Environment(\.dismiss) private var dismiss
    @State private var left: Set<String>
    @State private var running = false
    @State private var error = ""

    init(store: MachinesStore, machine: OwnMachine, items: [MachineApproval.Item], places: [MachineRules.Place]) {
        self.store = store
        self.machine = machine
        self.items = items
        self.places = places
        _left = State(initialValue: Set(items.filter { MachineApproval.meant($0, places).gone }.map(\.id)))
    }
    private var chosen: [MachineApproval.Item] { items.filter { !left.contains($0.id) } }

    var body: some View {
        MachineSheetFrame(title: L("Confirm"), locked: running, close: { dismiss() }) {
            Section {
                MachineQuestion(title: L("Allow on {name}?", ["name": machine.name]))
                ForEach(items) { row($0) }
            }
            Section { MachineReach(name: machine.name) }
            VaultErrorSection(text: error, identifier: "machine-error")
            MachineGo(title: L("Confirm with this iPhone"), running: running, disabled: chosen.isEmpty || !store.phoneNow(machine).isReady, identifier: "machine-sign-yes") {
                running = true
                error = await machineReason { try await store.confirm(machine, chosen); dismiss() }
                running = false
            }
            MachinePhoneAnew(store: store, machine: machine)
        }
    }

    private func row(_ item: MachineApproval.Item) -> some View {
        let on = !left.contains(item.id), means = MachineApproval.meant(item, places)
        let about = [means.workspace.isEmpty ? "" : L("in the workspace {name}", ["name": means.workspace]), means.renamed.isEmpty ? "" : L("now called {name}", ["name": means.renamed])].filter { !$0.isEmpty }.joined(separator: " · ")
        return Button { if on { left.insert(item.id) } else { left.remove(item.id) } } label: {
            HStack(alignment: .firstTextBaseline, spacing: 11) {
                Image(systemName: on ? "checkmark.square.fill" : "square").font(.symbol(16)).foregroundStyle(on ? AnyShapeStyle(.tint) : AnyShapeStyle(CbColor.textMuted))
                VStack(alignment: .leading, spacing: 2) {
                    Text(verbatim: machineGrantText(item.kind, means.gone ? L("{name} (no longer there)", ["name": item.name]) : item.name)).font(.subheadline.weight(.medium)).foregroundStyle(CbColor.text)
                    if !about.isEmpty { Text(verbatim: about).font(.caption).foregroundStyle(means.renamed.isEmpty ? AnyShapeStyle(CbColor.textMuted) : AnyShapeStyle(.orange)) }
                }
                .fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 0)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        // What is being signed is what is chosen.
        .disabled(running)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(on ? [.isButton, .isSelected] : .isButton)
        .accessibilityIdentifier("machine-sign-\(item.kind):\(item.ref)")
    }
}

struct MachineStartSheet: View {
    @ObservedObject var store: MachinesStore
    let machine: OwnMachine
    let stopId: String
    @Environment(\.dismiss) private var dismiss
    @State private var running = false
    @State private var error = ""

    var body: some View {
        MachineSheetFrame(title: L("Start again"), locked: running, close: { dismiss() }) {
            Section {
                MachineQuestion(title: L("Start {name} again?", ["name": machine.name]), hint: L("Whatever is allowed there may run again. What the stop ended stays ended."))
            }
            VaultErrorSection(text: error, identifier: "machine-error")
            MachineGo(title: L("Confirm with this iPhone"), running: running, disabled: !store.phoneNow(machine).isReady, identifier: "machine-start-yes") {
                running = true
                error = await machineReason { try await store.start(machine, stopId: stopId); dismiss() }
                running = false
            }
            MachinePhoneAnew(store: store, machine: machine)
        }
    }
}
