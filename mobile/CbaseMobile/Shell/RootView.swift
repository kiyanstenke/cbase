import SwiftUI
import UIKit

extension Notification.Name {
    /// The session that ended goes on, over the shell that stood (`SessionStore.shellStands`).
    static let cbaseSignedInAgain = Notification.Name("cbase.signed-in-again")
}

struct RootView: View {
    @EnvironmentObject private var session: SessionStore
    @EnvironmentObject private var theme: ThemeStore
    @EnvironmentObject private var vault: VaultStore
    @State private var cover = SignInCover()
    /// "Choose your password", after an administrator set it. Over a shell that stands (with an open sheet, perhaps) in a window of its own like the
    /// sign-in, otherwise in its place: iOS then still gets to ask whether to save the password that was just typed.
    @State private var passwordCover = SignInCover()
    /// Put off until the next sign-in or start.
    @State private var passwordLater = false
    /// The page stands until it closes itself: once the password is changed nothing is due any more, but what became of the vault has to be read first.
    @State private var passwordStands = false
    @State private var shellSeen = false
    /// Boot splash as in the desktop client — runs once per cold start over everything,
    /// while `bootstrap()` sets up the connection in the background.
    @State private var showBootSplash = BootSplashView.isEnabled
    /// The soft notice for an older server (Shell/ServerCompatibility.swift), decided on entering `.ready`.
    @State private var showOlderServerNotice = false

    private var passwordDue: Bool { session.phase == .ready && (passwordStands || (session.user?.provisional == true && !passwordLater)) }
    private var passwordPage: PasswordChangeSheet {
        PasswordChangeSheet {
            passwordStands = false
            passwordLater = true
        }
    }

    var body: some View {
        ZStack {
            Group {
                if passwordDue && !shellSeen {
                    passwordPage
                } else if session.phase == .ready || session.shellStands {
                    AppShell()
                        .overlay(alignment: .top) {
                            VStack(spacing: 8) {
                                if showOlderServerNotice {
                                    OlderServerNotice {
                                        session.dismissOlderServerNotice()
                                        withAnimation(.easeInOut(duration: 0.2)) { showOlderServerNotice = false }
                                    }
                                    .transition(.move(edge: .top).combined(with: .opacity))
                                }
                                WorkspaceNoticeBanner()
                            }
                            .padding(.horizontal, 16)
                            .padding(.top, 52)
                        }
                        .onAppear { shellSeen = true }
                        .onDisappear { shellSeen = false }
                } else {
                    SessionPage()
                }
            }
            .animation(.easeInOut(duration: 0.2), value: session.phase)
            .task(id: session.phase) {
                showOlderServerNotice = session.phase == .ready && session.olderServerNoticeDue()
            }

            if showBootSplash {
                BootSplashView { showBootSplash = false }
                    .zIndex(10)
            }
        }
        .task { await session.bootstrap() }
        .onChange(of: session.shellStands && session.phase != .ready, initial: true) { _, covered in
            if covered {
                cover.show(SessionPage().environmentObject(session).environmentObject(theme)
                    .cbAccentRoot().preferredColorScheme(theme.preference.colorScheme).background(WindowLevel()).background(WindowFont()))
            } else {
                cover.hide()
            }
        }
        .onChange(of: session.phase) { _, phase in
            if case .needsLogin = phase {
                passwordLater = false
                passwordStands = false
            }
        }
        .onChange(of: passwordDue, initial: true) { _, due in if due { passwordStands = true } }
        .onChange(of: passwordDue && shellSeen, initial: true) { _, covered in
            if covered {
                passwordCover.show(passwordPage.environmentObject(session).environmentObject(vault).environmentObject(theme)
                    .cbAccentRoot().preferredColorScheme(theme.preference.colorScheme).background(WindowLevel()).background(WindowFont()))
            } else {
                passwordCover.hide()
            }
        }
    }
}

/// Every page of the session store that is not the shell.
private struct SessionPage: View {
    @EnvironmentObject private var session: SessionStore

    var body: some View {
        switch session.phase {
        case .connecting:
            LoadingScreen(title: L("Connecting to cbase…"))
        case .startingEnvironment:
            LoadingScreen(title: L("Starting your server environment…"))
        case .needsLogin(let setup):
            LoginView(setup: setup)
        case .connectionFailed(let message):
            ConnectionView(error: message)
        case .needsNewerApp:
            NeedsNewerAppView()
        case .ready:
            Color.clear
        }
    }
}

/// A page over a standing shell — the sign-in (`SessionStore.shellStands`), a password to choose — in a window of its own: a page inside the shell's window would lie below
/// its open sheets, and taking the shell away would take their unsaved text along.
@MainActor
private final class SignInCover {
    private var window: UIWindow?
    private weak var below: UIWindow?

    func show(_ page: some View) {
        // Without a key window (the session ended in the background) the app's own one: the shell must not stand uncovered.
        let windows = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }.flatMap(\.windows)
        guard window == nil, let below = windows.first(where: \.isKeyWindow) ?? windows.first, let scene = below.windowScene else { return }
        below.endEditing(true)
        // VoiceOver reads only what is seen.
        below.accessibilityElementsHidden = true
        self.below = below
        let window = UIWindow(windowScene: scene)
        window.windowLevel = .normal + 1
        window.rootViewController = UIHostingController(rootView: page)
        window.makeKeyAndVisible()
        self.window = window
    }

    func hide() {
        guard let window else { return }
        window.endEditing(true)
        window.isHidden = true
        self.window = nil
        below?.accessibilityElementsHidden = false
        below?.makeKey()
    }
}

// Boot splash at app start, identical to the desktop app (web/src/components/BootSplash.tsx):
// the lens and "cbase" beside it, centered, nothing else. It is deliberately SHORT (under a
// second) — it only masks the connection setup that RootView does in the background meanwhile,
// and is no show.
struct BootSplashView: View {
    /// UI tests switch the splash off with a launch argument: `-cbase.mobile.boot-splash 0`.
    static var isEnabled: Bool {
        UserDefaults.standard.object(forKey: "cbase.mobile.boot-splash") == nil
            || UserDefaults.standard.bool(forKey: "cbase.mobile.boot-splash")
    }

    let onFinished: () -> Void

    @State private var entered = false
    @State private var fading = false

    /// The same values as on the web (BootSplash.tsx): fade in, hold, fade out.
    private static let fadeInS: Double = 0.30
    private static let holdNs: UInt64 = 700_000_000
    private static let hideS: Double = 0.30

    var body: some View {
        ZStack {
            Color("LaunchBackground").ignoresSafeArea()

            lockup
                .opacity(entered ? 1 : 0)
                .scaleEffect(entered ? 1 : 0.95)
                .offset(y: entered ? 0 : 6)
                .animation(.easeOut(duration: Self.fadeInS), value: entered)
        }
        .opacity(fading ? 0 : 1)
        .allowsHitTesting(!fading)
        .accessibilityHidden(true)
        .task {
            // Leave one frame (like requestAnimationFrame on the web), then fade in.
            try? await Task.sleep(nanoseconds: 40_000_000)
            guard !Task.isCancelled else { return }
            entered = true
            try? await Task.sleep(nanoseconds: Self.holdNs)
            guard !Task.isCancelled else { return }
            withAnimation(.easeInOut(duration: Self.hideS)) { fading = true }
            try? await Task.sleep(nanoseconds: UInt64(Self.hideS * 1_000_000_000))
            guard !Task.isCancelled else { return }
            onFinished()
        }
    }

    private var lockup: some View {
        HStack(spacing: 14) {
            CbaseLogo(size: 62)
            Text("cbase")
                .cbFont(42, weight: .bold)
                .foregroundStyle(.primary)
        }
    }
}

/// The mark INSIDE the app is always the lens — never the app-icon tile: its dark ground
/// belongs on the home screen, not in a light view. `HexagonMark` remains alongside,
/// but is something else: an ink-colored symbol for run states.
struct CbaseLogo: View {
    var size: CGFloat = 32

    var body: some View {
        Image("CbaseLens")
            .resizable()
            .scaledToFit()
            .frame(width: size, height: size)
            .accessibilityHidden(true)
    }
}

private struct LoadingScreen: View {
    let title: String

    var body: some View {
        VStack(spacing: 18) {
            HexagonMark()
                .frame(width: 42, height: 42)
                .foregroundStyle(.tint)
                .symbolEffect(.rotate, options: .repeat(.continuous))
            Text(title)
                .font(.subheadline)
                .foregroundStyle(.secondary)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(CbColor.ground)
    }
}

struct HexagonMark: View {
    var body: some View {
        Image(systemName: "hexagon")
            .resizable()
            .scaledToFit()
    }
}

/// How the last session ended (`SessionStore.notice`), on the page the app went to.
private struct SessionNotice: View {
    @EnvironmentObject private var session: SessionStore

    var body: some View {
        if !session.notice.isEmpty {
            Section {
                Label(session.notice, systemImage: "exclamationmark.triangle")
                    .foregroundStyle(.orange)
                    .accessibilityElement(children: .combine)
                    .accessibilityIdentifier("session-notice")
            }
        }
    }
}

struct ConnectionView: View {
    @EnvironmentObject private var session: SessionStore
    let error: String?
    @State private var address = ""

    var body: some View {
        NavigationStack {
            CbForm {
                SessionNotice()
                Section {
                    TextField("https://server.example", text: $address)
                        .textInputAutocapitalization(.never)
                        .keyboardType(.URL)
                        .autocorrectionDisabled()
                        .submitLabel(.go)
                        .onSubmit { Task { await apply() } }
                        .accessibilityIdentifier("server-address")
                } header: {
                    Text(L("API base"))
                } footer: {
                    Text(L("The app expects a cbase gateway with /gw/info and then uses the same account session as the desktop client."))
                }

                if let error, !error.isEmpty {
                    Section {
                        Label(error, systemImage: "exclamationmark.triangle")
                            .foregroundStyle(.red)
                    }
                }

                Section {
                    Button {
                        Task { await apply() }
                    } label: {
                        Label(L("Connect"), systemImage: "arrow.right.circle.fill")
                            .frame(maxWidth: .infinity)
                    }
                    .buttonStyle(.borderedProminent)
                    .accessibilityIdentifier("connect-button")
                }
                .listRowBackground(Color.clear)
            }
            .navigationTitle(L("Connect cbase"))
            .onAppear { address = session.serverAddress }
        }
    }

    private func apply() async {
        session.serverAddress = address
        await session.connect()
    }
}

struct LoginView: View {
    @EnvironmentObject private var session: SessionStore
    let setup: Bool
    @State private var username = ""
    @State private var password = ""
    @State private var setupToken = ""
    @State private var busy = false
    @State private var error = ""
    /// The server wants the readable password of an account that has moved to the proof: the only way on is to forget the server.
    @State private var refused = false
    @State private var askForget = false

    var body: some View {
        NavigationStack {
            CbForm {
                Section {
                    HStack(spacing: 12) {
                        CbaseLogo(size: 32)
                        VStack(alignment: .leading, spacing: 2) {
                            Text("cbase")
                                .font(.headline)
                            Text(session.serverAddress)
                                .font(.caption)
                                .foregroundStyle(.secondary)
                                .lineLimit(1)
                        }
                    }
                }

                SessionNotice()

                Section {
                    TextField(L("Username"), text: $username)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .textContentType(.username)
                        .accessibilityIdentifier("login-username")
                    SecureField(L("Password"), text: $password)
                        .textContentType(setup ? .newPassword : .password)
                        .submitLabel(.go)
                        .onSubmit { Task { await submit() } }
                        .accessibilityIdentifier("login-password")
                } header: {
                    Text(setup ? L("Create admin account") : L("Sign in with your account"))
                } footer: {
                    if setup {
                        Text(L("At least {n} characters.", ["n": PasswordRule.minWithoutVault]))
                    } else if !session.movingNote.isEmpty {
                        Text(session.movingNote).accessibilityIdentifier("login-moving")
                    }
                }

                if setup {
                    Section {
                        TextField(L("Setup token"), text: $setupToken)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                            .accessibilityIdentifier("login-setup-token")
                    } footer: {
                        Text(L("Printed in the gateway log at start and stored in <data>/setup-token on the server."))
                    }
                }

                if !error.isEmpty {
                    Section {
                        Label(error, systemImage: "exclamationmark.circle")
                            .foregroundStyle(.red)
                            .accessibilityElement(children: .combine)
                            .accessibilityIdentifier("login-error")
                        if refused {
                            Button(L("Forget this server…"), role: .destructive) { askForget = true }
                                .accessibilityIdentifier("login-forget")
                        }
                    }
                }

                Section {
                    Button {
                        Task { await submit() }
                    } label: {
                        HStack {
                            Spacer()
                            if busy { ProgressView().padding(.trailing, 4) }
                            Text(busy ? L("Signing in…") : setup ? L("Create account") : L("Sign in"))
                            Spacer()
                        }
                    }
                    .buttonStyle(.borderedProminent)
                    .disabled(busy || username.trimmingCharacters(in: .whitespaces).isEmpty || password.isEmpty
                              || (setup && setupToken.trimmingCharacters(in: .whitespaces).isEmpty))
                    .accessibilityIdentifier("login-submit")

                    Button(L("Different server address")) {
                        session.phase = .connectionFailed("")
                    }
                    .frame(maxWidth: .infinity)
                }
                .listRowBackground(Color.clear)
            }
            .navigationTitle(L("sign-in"))
            .onAppear { username = session.savedUsername }
            .confirmationDialog(L("Forget this server?"), isPresented: $askForget, titleVisibility: .visible) {
                Button(L("Forget this server"), role: .destructive) {
                    session.forgetServer()
                    error = ""
                    refused = false
                }
                Button(L("Cancel"), role: .cancel) {}
            } message: {
                Text(L("The app then sends this server your password itself the next time you sign in. Do this only if you know that the server was set back on purpose."))
            }
        }
    }

    private func submit() async {
        guard !busy else { return }
        busy = true
        error = ""
        refused = false
        do {
            try await session.login(username: username, password: password, setup: setup, setupToken: setupToken)
        } catch {
            // Only the first account is something that may have been made without an answer.
            self.error = vaultErrorText(error, changing: setup)
            refused = error as? SignInRefused == .readableAsked
        }
        busy = false
    }
}
