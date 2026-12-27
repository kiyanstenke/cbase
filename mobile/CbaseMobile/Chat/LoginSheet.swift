import SwiftUI

// Answering a sign-in: the website once more, the accounts of the vault that fit (none is chosen beforehand), or an empty form for one that is not in the
// vault. Opened by a tap on the card or on the bar at the streamed browser (Code/BrowserFieldBar.swift), never by an event but the code a sign-in begun there goes on to. What is typed stays in this sheet and in `LoginStore.typed`; the vault closes with the sheet.

enum LoginSheetRequest: Identifiable {
    case answer(LoginCard)
    case save(LoginOffer)

    var id: String {
        switch self {
        case .answer(let card): "answer-\(card.id)"
        case .save(let offer): "save-\(offer.id)"
        }
    }
}

extension ChatViewModel: LoginCards {}

struct LoginSheet<Cards: LoginCards>: View {
    /// The card as it was when it was tapped.
    let start: LoginCard
    @ObservedObject var model: Cards
    @ObservedObject var logins: LoginStore
    /// The login that was named on the bar at the streamed browser: the bar was the question already, so the vault is asked for at once.
    let atOnce: String?
    @EnvironmentObject private var vault: VaultStore
    @EnvironmentObject private var session: SessionStore
    @EnvironmentObject private var state: AppState
    @Environment(\.dismiss) private var dismiss
    @StateObject private var places = VaultPlaces()

    @State private var opening: LoginOpening?
    @State private var chosen = ""
    @State private var typing = false
    @State private var username = ""
    @State private var password = ""
    @State private var code = ""
    /// The website that was on the screen when typing began.
    @State private var typedFor = ""
    @State private var keep = true
    /// Nothing until the first answer names the project; from then on the person's choice.
    @State private var place: VaultScope?
    @State private var running = false
    @State private var error = ""
    /// Counts the attempts that ended with something to say: each one brings it into view, also when it is the same as before.
    @State private var attempts = 0
    private var top: String { "top" }
    /// What waits for the answer whether to let go of what is typed.
    @State private var leaving: Leaving?
    @State private var work: Task<Void, Never>?

    @State private var asked = false

    private enum Leaving { case close, decline }
    private var card: LoginCard { model.loginCard(start.id) ?? start }
    private var typed: Bool { !username.isEmpty || !password.isEmpty || !code.isEmpty }
    /// Something else has taken the place of what is on the screen.
    private var overtaken: Bool {
        guard !running else { return false }
        let now = card
        return !now.open || now.state == .signingIn || (opening != nil && now.requestId != opening?.request.requestId)
    }
    /// What is typed was meant for another website than the one the browser shows by now.
    private var elsewhere: Bool { typed && opening.map { !typedFor.isEmpty && !$0.request.origin.utf8.elementsEqual(typedFor.utf8) } == true }
    /// An agent waits, and its card stands in the chat; this is the browser.
    private var elsewhereCard: Bool { !(model is ChatViewModel) && !card.own }
    private var candidate: LoginCandidate? { opening?.candidates.first { $0.id == chosen } }

    private var page: some View {
        CbForm {
            Section {
                LoginSite(origin: opening?.request.origin ?? card.origin, topOrigin: opening?.request.topOrigin ?? card.topOrigin, large: 22)
                if opening?.unencrypted == true {
                    Text(L("This website is not encrypted: others in the network can read what is sent to it.")).font(.footnote).foregroundStyle(.orange).accessibilityIdentifier("login-unencrypted")
                }
                if let site = opening?.request.origin, !site.utf8.elementsEqual(card.origin.utf8) {
                    Text(L("The browser now shows another website than the card: {site}.", ["site": VaultSite.shown(site)])).font(.footnote).foregroundStyle(.orange).accessibilityIdentifier("login-other-site")
                }
                if !card.own {
                    LoginReason(reason: elsewhereCard ? opening?.reason ?? "" : card.reason, account: card.account, name: card.agentName)
                }
                if elsewhereCard { Text(L("An agent waits for this sign-in and goes on with it.")).font(.footnote).foregroundStyle(.orange).accessibilityIdentifier("login-agents") }
            }
            if overtaken { overtakenSection.id(top) } else { VaultErrorSection(text: error, identifier: "login-error").id(top) }
            if let opening {
                if elsewhere { elsewhereSection(opening) }
                if opening.candidates.isEmpty || typing { form(opening) } else { accounts(opening) }
                if !typing, !opening.candidates.isEmpty, !opening.asksForCode, card.own {
                    // Whoever wants to type a login themselves does it in the page.
                } else if !typing, !opening.candidates.isEmpty {
                    Section { Button(opening.asksForCode ? L("Type the code…") : L("Type another login…")) { typing = true }.disabled(running).accessibilityIdentifier("login-other") }
                } else if !opening.candidates.isEmpty {
                    Section { Button(L("Choose from the vault")) { typing = false }.disabled(running).accessibilityIdentifier("login-choose") }
                }
                go(opening)
            } else if error.isEmpty, !overtaken {
                Section { CbLoading(label: L("Looking at the page…"), compact: true) }
            } else if !overtaken {
                Section { Button(L("Try again")) { load() }.accessibilityIdentifier("login-retry") }
            }
            if card.open, card.actions.contains(.decline), !running {
                Section {
                    Button(L("Decline"), role: .destructive) { if typed { leaving = .decline } else { decline() } }
                        .disabled(logins.busy.contains(card.id))
                        .accessibilityIdentifier("login-decline")
                } footer: {
                    if let refused = logins.errors[card.id] { Text(verbatim: refused).foregroundStyle(.red) }
                }
            }
        }
    }

    var body: some View {
        NavigationStack {
            ScrollViewReader { list in
                page
                    .onChange(of: attempts) { withAnimation { list.scrollTo(top, anchor: .top) } }
            }
            .navigationTitle(card.asksForCode ? L("One-time code") : L("Sign in"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                SheetClose(identifier: "login-close", label: L("Cancel")) { if typed { leaving = .close } else { dismiss() } }
            }
            .interactiveDismissDisabled(typed)
            .confirmationDialog(L("Discard what you typed?"), isPresented: Binding(get: { leaving != nil }, set: { if !$0 { leaving = nil } }), titleVisibility: .visible, presenting: leaving) { what in
                Button(what == .decline ? L("Decline") : L("Discard changes"), role: .destructive) { if what == .decline { decline() } else { close() } }
                Button(L("Cancel"), role: .cancel) {}
            }
        }
        .onAppear { if opening == nil, work == nil { load() } }
        .onChange(of: typed) { _, some in typedFor = some ? opening?.request.origin ?? "" : "" }
        // Cancelled is cancelled: no question of the system comes up any more, and nothing is sent.
        .onDisappear { work?.cancel() }
        .task {
            // The names of the places, later than everything else: the environment they live in may be asleep.
            await places.load(session.client, state.workspaces)
        }
        .vaultPage()
    }

    // ── What has changed meanwhile ──

    private var overtakenSection: some View {
        let now = card
        let text = now.own ? LoginProblem.over.localizedDescription : !now.open ? L("Answered meanwhile. {how}", ["how": now.sentence])
            : now.state == .signingIn ? L("Somebody is answering this sign-in right now.") : L("The agent asks for something else by now. Look at the new request before you send anything.")
        return VaultNoticeSection(text: text, identifier: "login-overtaken", button: !now.own && now.open && now.state != .signingIn ? L("Look at the page again") : nil) { load() }
    }

    private func elsewhereSection(_ opening: LoginOpening) -> some View {
        Section {
            Text(L("You typed this for {site}. The browser now shows {other}.", ["site": VaultSite.shown(typedFor), "other": VaultSite.shown(opening.request.origin)])).font(.subheadline).foregroundStyle(.orange)
                .accessibilityIdentifier("login-elsewhere")
            Button(L("Use it here")) { typedFor = opening.request.origin }.accessibilityIdentifier("login-elsewhere-use")
            Button(L("Empty the fields")) { empty() }.accessibilityIdentifier("login-elsewhere-empty")
        }
    }

    // ── Accounts of the vault ──

    private func accounts(_ opening: LoginOpening) -> some View {
        Section {
            ForEach(opening.candidates) { one in
                Button { chosen = one.id } label: {
                    HStack(spacing: 10) {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(verbatim: one.username.isEmpty ? L("Without a user name") : one.username).font(.subheadline.weight(.medium)).foregroundStyle(CbColor.text)
                            if let refused = one.refused { Text(refused).font(.caption).foregroundStyle(.orange) }
                        }
                        Spacer(minLength: 0)
                        if chosen == one.id { Image(systemName: "checkmark").font(.symbol(14, weight: .semibold)).foregroundStyle(.tint) }
                    }
                    .contentShape(Rectangle())
                }
                .disabled(running)
                .accessibilityAddTraits(chosen == one.id ? .isSelected : [])
                .accessibilityIdentifier("login-account-\(one.username)")
            }
        } header: {
            Text(opening.asksForCode ? L("Whose code?") : L("Which account?")).textCase(nil)
        }
    }

    // ── Typed ──

    @ViewBuilder private func form(_ opening: LoginOpening) -> some View {
        if opening.asksForCode {
            Section {
                TextField(L("One-time code"), text: $code)
                    .keyboardType(.asciiCapable)
                    .textContentType(.oneTimeCode)
                    .vaultField()
                    .disabled(running)
                    .accessibilityIdentifier("login-code")
            } footer: {
                Text(card.own ? L("From a text message, a mail or your authenticator app.") : L("From a text message, a mail or your authenticator app. The agent doesn't see it."))
            }
        } else {
            // Neither field is marked as user name or password: iOS would offer to save them, as the login of cbase itself.
            if opening.candidates.isEmpty, vault.entries.contains(where: { $0.sites.contains { $0.utf8.elementsEqual(opening.request.origin.utf8) } }) {
                Section { Text(L("Your vault has a login for this website, but it is not allowed here. You can change that under Settings, Logins.")).font(.footnote).foregroundStyle(CbColor.textMuted) }
            }
            Section {
                if opening.request.fields.contains("username") {
                    TextField(L("User name"), text: $username)
                        .vaultField()
                        .disabled(running)
                        .accessibilityIdentifier("login-form-username")
                }
                if opening.request.fields.contains("password") {
                    SecureField(L("Password"), text: $password)
                        .disabled(running)
                        .accessibilityIdentifier("login-form-password")
                }
            } footer: {
                Text(card.own ? L("What you type is put into the page for you. It goes there encrypted.") : L("What you type goes encrypted to the browser of the agent. The agent does not see it."))
            }
            // Beside the browser nobody would come back to the question.
            if opening.request.fields.contains("password"), !card.own, !elsewhereCard {
                if vault.usable {
                    Section {
                        Toggle(L("Save in the vault"), isOn: $keep).font(.subheadline).disabled(running).accessibilityIdentifier("login-keep")
                        if keep { LoginPlacePicker(choices: opening.places, places: places, place: Binding(get: { place ?? opening.places[0] }, set: { place = $0 })).disabled(running) }
                    } footer: {
                        if keep { Text(L("Once the website has accepted it, the chat asks you to save it.")) }
                    }
                } else if vault.phase == .ready, vault.vault == nil {
                    Section { Text(L("You have no vault yet, so this login is not kept. You can set one up under Settings, Logins.")).font(.footnote).foregroundStyle(CbColor.textMuted) }
                }
            }
        }
    }

    // ── Sending ──

    private func ready(_ opening: LoginOpening) -> Bool {
        if !typing, !opening.candidates.isEmpty { return candidate != nil }
        if elsewhere { return false }
        if opening.asksForCode { return !code.trimmingCharacters(in: .whitespaces).isEmpty }
        return opening.request.fields.contains("password") ? !password.isEmpty : !username.isEmpty
    }

    private func go(_ opening: LoginOpening) -> some View {
        let byDevice = !typing && !opening.candidates.isEmpty && vault.enrolled && vault.biometry != .none
        let title = opening.asksForCode ? L("Send the code") : byDevice ? L("Sign in with {way}", ["way": vault.biometry.name]) : L("Sign in")
        return Section {
            Button { send(opening) } label: { VaultBusyLabel(title: title, running: running) }
                .buttonStyle(.borderedProminent)
                .disabled(running || overtaken || !ready(opening))
                .accessibilityIdentifier("login-go")
        }
        .listRowBackground(Color.clear)
    }

    private func load() {
        work?.cancel()
        // The request from before can no longer be used from here on; what was typed stays.
        opening = nil
        chosen = ""
        error = ""
        let card = card
        work = Task {
            do {
                async let vaultLoad = vault.load()
                let fresh = try await logins.open(card)
                _ = await vaultLoad
                try Task.checkCancellation()
                if place.map(fresh.places.contains) != true { place = fresh.places[0] }
                opening = fresh
                // Not where something should be read first: a page of somebody else around it, a login the website has refused.
                if let atOnce, !asked, !fresh.framed, !fresh.unencrypted, fresh.candidates.count == 1, fresh.candidates[0].refused == nil, fresh.candidates[0].username == atOnce {
                    asked = true
                    chosen = fresh.candidates[0].id
                    // In a turn of its own: `send` takes the place of this work.
                    Task { send(fresh) }
                }
            } catch is CancellationError {
            } catch {
                let gone = (error as? APIError)?.code == "REQUEST_GONE"
                // The card behind this sheet says it, too.
                if gone || error is LoginProblem { await model.loadLogins() }
                self.error = (error as? APIError).map { $0.status == 404 && $0.code == nil } == true ? L("This server is older than the app and has no vault yet. Ask its administrator to update it.") : vaultErrorText(error, changing: false)
                attempts += 1
            }
        }
    }

    private func send(_ opening: LoginOpening) {
        guard !running else { return }
        running = true
        error = ""
        let card = card
        work = Task {
            do {
                if !typing, let candidate {
                    try await logins.approve(card, opening, with: candidate)
                } else if opening.asksForCode {
                    try await logins.approve(card, opening, code: code)
                } else {
                    try await logins.approve(card, opening, username: username, password: password, keep: keep && vault.usable && !card.own && !elsewhereCard ? place : nil)
                }
                running = false
                close()
                return
            } catch is CancellationError {
            } catch {
                let code = (error as? APIError)?.code ?? ""
                // The approval is used up or over: a new look at the website, with the fields as they are.
                if ["GRANT_GONE", "REQUEST_GONE", "ENTRY", "BACKEND"].contains(code) || error as? LoginProblem == .replaced { load() }
                self.error = vaultErrorText(error)
                attempts += 1
            }
            running = false
        }
    }

    private func decline() {
        let card = card
        Task { if await logins.decline(card) { close() } }
    }

    /// The fields are empty before they go: what was typed is let go here, and iOS has nothing to offer for saving.
    private func close() {
        empty()
        dismiss()
    }

    private func empty() {
        username = ""
        password = ""
        code = ""
    }
}

/// "Allowed in" for a login that is typed for one agent: its project, its workspace, or everywhere.
private struct LoginPlacePicker: View {
    let choices: [VaultScope]
    @ObservedObject var places: VaultPlaces
    @Binding var place: VaultScope

    var body: some View {
        Picker(L("Allowed in"), selection: $place) {
            ForEach(choices, id: \.self) { scope in Text(verbatim: name(scope)).tag(scope) }
        }
        .font(.subheadline)
        .accessibilityIdentifier("login-place")
    }

    private func name(_ scope: VaultScope) -> String {
        switch scope.kind {
        case .all: L("Everywhere")
        case .project: places.name(scope).map { L("Project {name}", ["name": $0]) } ?? L("This project")
        case .workspace: places.name(scope).map { L("Workspace {name}", ["name": $0]) } ?? L("This workspace")
        }
    }
}

/// The person's yes to a login that worked, with the open vault.
struct LoginSaveSheet: View {
    let offer: LoginOffer
    @ObservedObject var logins: LoginStore
    @EnvironmentObject private var vault: VaultStore
    @EnvironmentObject private var session: SessionStore
    @EnvironmentObject private var state: AppState
    @Environment(\.dismiss) private var dismiss
    @StateObject private var places = VaultPlaces()
    @State private var place: VaultScope
    /// Whether this user name is in the vault already is known only then.
    @State private var loaded = false
    @State private var running = false
    @State private var error = ""
    @State private var work: Task<Void, Never>?

    init(offer: LoginOffer, logins: LoginStore) {
        self.offer = offer
        self.logins = logins
        _place = State(initialValue: offer.scope)
    }

    var body: some View {
        NavigationStack {
            CbForm {
                Section {
                    CbSettingRow(title: L("Website"), hint: offer.site, withInfo: false)
                    if !offer.username.isEmpty { CbSettingRow(title: L("User name"), hint: offer.username, withInfo: false) }
                    if known == nil { LoginPlacePicker(choices: offer.scope == .everywhere ? [.everywhere] : [offer.scope, .everywhere], places: places, place: $place).disabled(running) }
                } footer: {
                    if let known {
                        Text([L("The vault already has this user name for this website. Its password is replaced; it stays allowed in: {places}.", ["places": places.words(known.scopes)]),
                              known.standing ? L("Its standing permission ends with that. You can switch it on again under Settings, Logins.") : nil].compactMap { $0 }.joined(separator: " "))
                            .accessibilityIdentifier("login-save-known")
                    }
                }
                VaultErrorSection(text: error, identifier: "login-save-error")
                Section {
                    Button { save() } label: { VaultBusyLabel(title: L("Save in the vault"), running: running) }
                        .buttonStyle(.borderedProminent)
                        .disabled(running || !loaded)
                        .accessibilityIdentifier("login-save-go")
                }
                .listRowBackground(Color.clear)
            }
            .navigationTitle(L("Save login"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { SheetClose(identifier: "login-save-close", label: L("Cancel")) { dismiss() } }
        }
        .onDisappear { work?.cancel() }
        .task {
            await vault.load()
            loaded = true
        }
        .task { await places.load(session.client, state.workspaces) }
        .vaultPage()
    }

    /// Named on the screen, and what is replaced.
    private var known: VaultEntry? { logins.known(offer) }

    private func save() {
        guard !running else { return }
        running = true
        error = ""
        let known = known
        work = Task {
            do {
                try await logins.save(offer, scope: place, replacing: known)
                dismiss()
            } catch is CancellationError {
            } catch {
                self.error = vaultErrorText(error)
            }
            running = false
        }
    }
}
