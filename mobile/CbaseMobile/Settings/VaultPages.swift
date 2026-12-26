import SwiftUI
import UIKit
import UniformTypeIdentifiers

// What every page of the vault shares: `vaultPage()` (the vault closes with the last of them, and the topmost one shows the question for the
// password), the question itself, the clipboard, and the cover in the app switcher. The state is Models/VaultStore.swift.

extension View {
    /// Belongs on every page and sheet that shows something of the vault or a new password.
    func vaultPage() -> some View { modifier(VaultPage()) }
    /// Belongs on every readable field of a vault page: the keyboard changes nothing and learns nothing, or it offers a recovery code in another app.
    func vaultField() -> some View { textInputAutocapitalization(.never).autocorrectionDisabled() }
    /// Belongs on what a person could change while it would not count: a save is under way, or a question stands. Nothing typed is thrown away unseen, and
    /// VoiceOver says why the field is locked.
    func vaultLocked(_ why: String?) -> some View { disabled(why != nil).accessibilityHint(why ?? "") }
}

private struct VaultPage: ViewModifier {
    @EnvironmentObject private var vault: VaultStore
    @State private var id = UUID()

    func body(content: Content) -> some View {
        content
            .onAppear { vault.entered(id) }
            .onDisappear { vault.left(id) }
            .sheet(item: Binding(get: { vault.topPage == id ? vault.asking : nil }, set: { if $0 == nil, vault.topPage == id { vault.refuse() } })) { ask in
                VaultPasswordSheet(ask: ask)
                    .environmentObject(vault)
                    .cbSheet(.whole)
            }
    }
}

/// The password, where a face or finger does not open the vault. It stays in this sheet and goes with it.
private struct VaultPasswordSheet: View {
    let ask: VaultAsk
    @EnvironmentObject private var vault: VaultStore
    @State private var password = ""
    @State private var enrol = false
    @State private var running = false
    @State private var error = ""
    @FocusState private var focused: Bool

    private var way: String { vault.biometry.name }
    private var offersDevice: Bool { vault.biometry != .none && [.notEnrolled, .changed, .removed].contains(ask.reason) }

    var body: some View {
        NavigationStack {
            CbForm {
                Section {
                    SecureField(ask.former ? L("Password from before the reset") : L("Password"), text: $password)
                        .textContentType(.password)
                        .focused($focused)
                        .submitLabel(.go)
                        .onSubmit { Task { await open() } }
                        .accessibilityIdentifier("vault-password")
                    if offersDevice {
                        Toggle(L("Open with {way} from now on", ["way": way]), isOn: $enrol)
                            .font(.subheadline)
                            .accessibilityIdentifier("vault-password-enrol")
                    }
                } header: {
                    if !reason.isEmpty {
                        Text(reason).font(.footnote).foregroundStyle(CbColor.textMuted).textCase(nil).padding(.bottom, 4)
                            .accessibilityIdentifier("vault-password-reason")
                    }
                } footer: {
                    Text(ask.former ? L("An administrator set a new password. Your vault still opens with the one you had before.") : L("The password you sign in to cbase with."))
                }
                VaultErrorSection(text: error)
                Section {
                    Button { Task { await open() } } label: { VaultBusyLabel(title: L("Open"), running: running) }
                        .buttonStyle(.borderedProminent)
                        .disabled(running || password.isEmpty)
                        .accessibilityIdentifier("vault-password-open")
                }
                .listRowBackground(Color.clear)
            }
            .navigationTitle(L("Open vault"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { SheetClose(identifier: "vault-password-close", label: L("Cancel")) { vault.refuse() } }
            .onAppear {
                enrol = offersDevice && ask.reason != .removed
                focused = true
            }
        }
    }

    private var reason: String {
        switch ask.reason {
        case .notEnrolled, .chosen: ""
        case .noBiometry: L("Face ID or Touch ID can't be used on this device, so the password is needed each time.")
        case .changed: L("{way} was set up anew on this device. Enter your password once.", ["way": way.isEmpty ? "Face ID" : way])
        case .removed: L("This device was taken off the vault. Your password opens it.")
        case .failed(let text): text
        }
    }

    private func open() async {
        guard !running, !password.isEmpty else { return }
        running = true
        error = ""
        do {
            try await vault.answer(ask, password, enrol: offersDevice && enrol)
            password = ""
        } catch is CancellationError {
        } catch {
            self.error = vaultErrorText(error, changing: false)
        }
        running = false
    }
}

struct VaultErrorSection: View {
    let text: String
    var identifier = "vault-error"

    var body: some View {
        if !text.isEmpty {
            Section {
                Label(text, systemImage: "exclamationmark.circle")
                    .foregroundStyle(.red)
                    .font(.footnote)
                    .accessibilityElement(children: .combine)
                    .accessibilityIdentifier(identifier)
            }
        }
    }
}

/// The one big button of a form, busy or not.
struct VaultBusyLabel: View {
    let title: String
    let running: Bool

    var body: some View {
        HStack(spacing: 8) {
            if running { ProgressView() }
            Text(title)
        }
        .frame(maxWidth: .infinity)
    }
}

/// What the server says does not fit what this device remembers of the vault. Nobody goes past it without having read it.
struct VaultVerdictNotice: View {
    let verdict: VaultVerdict
    @EnvironmentObject private var vault: VaultStore

    var body: some View {
        switch verdict {
        case .gone:
            VaultNoticeSection(text: L("The vault this device knew is no longer on the server. Did you delete it on another device?"), identifier: "vault-gone", button: L("Yes, I did")) { vault.accept() }
        case .otherEpoch:
            VaultNoticeSection(
                text: L("Your vault was set up anew. The logins from before are gone. If that was you, on another device, go on. If not, somebody else may have done it: talk to the administrator before you type your password."),
                identifier: "vault-new-epoch", button: L("That was me, go on")
            ) { vault.accept() }
        case .olderKey:
            VaultNoticeSection(
                text: L("The server answered with a key your vault no longer uses. Somebody who was locked out may still have it, so this device doesn't open the vault. The server may have been set back to a backup: ask its administrator."),
                identifier: "vault-older-key", button: L("Try again")
            ) { Task { await vault.load() } }
        case .fine, .olderRevision: EmptyView()
        }
    }
}

/// Something the person has to know, with at most one way on.
struct VaultNoticeSection: View {
    let text: String
    let identifier: String
    var button: String?
    var action: () -> Void = {}

    var body: some View {
        Section {
            Text(text)
                .font(.subheadline)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier(identifier)
            if let button {
                Button(button, action: action)
                    .font(.subheadline.weight(.medium))
                    .accessibilityIdentifier("\(identifier)-go")
            }
        }
    }
}

enum VaultClipboard {
    /// Not to the person's other devices, and gone after a minute.
    static let lasts: TimeInterval = 60

    static func copy(_ secret: String) {
        UIPasteboard.general.setItems([[UTType.utf8PlainText.identifier: secret]], options: [.localOnly: true, .expirationDate: Date().addingTimeInterval(lasts)])
    }
}

/// A page of the vault is not seen in the app switcher: a window of its own over everything (sheets, too) while the app is not in front. In the
/// background the vault closes.
@MainActor
final class VaultCover {
    static let shared = VaultCover()
    private weak var store: VaultStore?
    var vaultOnScreen: Bool { store?.onScreen == true }
    private var window: UIWindow?
    private var tokens: [NSObjectProtocol] = []

    func start(_ store: VaultStore) {
        guard tokens.isEmpty else { return }
        self.store = store
        VaultStore.deviceLabel = UIDevice.current.name
        VaultStore.untilInFront = { await VaultCover.shared.untilInFront() }
        // `shared` lives as long as the app.
        let on = { (name: Notification.Name, does: @escaping @MainActor (VaultCover) -> Void) in
            NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { _ in
                MainActor.assumeIsolated { does(VaultCover.shared) }
            }
        }
        tokens = [
            on(UIApplication.willResignActiveNotification) { if $0.store?.prompting == false { $0.show() } },
            on(UIApplication.didEnterBackgroundNotification) {
                $0.show()
                $0.store?.wentAway()
            },
            on(UIApplication.didBecomeActiveNotification) {
                $0.store?.cameBack()
                $0.hide()
                let waiting = $0.waiting
                $0.waiting = []
                waiting.forEach { $0.resume() }
            },
        ]
    }

    private var waiting: [CheckedContinuation<Void, Never>] = []
    private func untilInFront() async {
        guard UIApplication.shared.applicationState != .active else { return }
        await withCheckedContinuation { waiting.append($0) }
    }

    private func show() {
        guard window == nil, vaultOnScreen,
              let scene = UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }).first else { return }
        let window = UIWindow(windowScene: scene)
        window.windowLevel = .alert + 1
        window.rootViewController = UIHostingController(rootView: ZStack {
            CbColor.ground.ignoresSafeArea()
            CbaseLogo(size: 56)
        })
        window.isHidden = false
        self.window = window
    }

    private func hide() {
        window?.isHidden = true
        window = nil
    }
}
