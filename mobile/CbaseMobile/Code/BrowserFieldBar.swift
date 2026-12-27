import SwiftUI

// The logins at the streamed browser, over its picture (Code/BrowserPane.swift): the bar at the lower edge, which is right above the keyboard while that is up, the offer to save, what became of a sign-in,
// and what stands there while the browser is locked. A bar and no button at the field, as on the web: under a finger there is no room beside a field. What is offered when: Models/BrowserLogins.swift;
// the sheets behind it: Chat/LoginSheet.swift and Code/BrowserLoginSheets.swift.
struct BrowserLoginLayer<Button: View>: View {
    @ObservedObject var logins: BrowserLogins
    let active: Bool
    /// The keyboard goes: a sheet comes up, or nothing can be typed there right now.
    let rest: () -> Void
    /// The one of the pane, at the end of the bar.
    @ViewBuilder let button: Button
    @EnvironmentObject private var vault: VaultStore
    @EnvironmentObject private var session: SessionStore
    @EnvironmentObject private var state: AppState
    /// SwiftUI says that a sheet went, not which one.
    @State private var last: BrowserLogins.Sheet?

    var body: some View {
        ZStack {
            VStack(spacing: 8) {
                if !logins.note.isEmpty { note }
                if active, let offer = logins.asksToSave(vault) { BrowserOfferCard(offer: offer, logins: logins) }
                Spacer(minLength: 0)
                if !logins.beside.locked {
                    HStack(alignment: .bottom, spacing: 8) {
                        if active, let help = logins.help(vault) { bar(help) }
                        Spacer(minLength: 0)
                        button
                    }
                }
            }
            .padding(10)
            if logins.beside.locked { locked }
        }
        .animation(.snappy(duration: 0.2), value: logins.beside)
        .onAppear { logins.use(vault) }
        .onChange(of: logins.beside.locked) { _, on in if on { rest() } }
        .onChange(of: logins.sheet) { _, sheet in
            guard let sheet else { return }
            last = sheet
            rest()
        }
        .sheet(item: $logins.sheet, onDismiss: { logins.sheetClosed(last) }) { sheet in
            Group {
                switch sheet {
                case .answer(let card): LoginSheet(start: card, model: logins, logins: vault.logins, atOnce: logins.begun?.requestId == card.requestId && !card.asksForCode ? logins.begun?.atOnce : nil)
                case .fresh(let card): BrowserFreshSheet(card: card, logins: logins)
                case .keep(let offer): BrowserKeepSheet(what: BrowserKeep(origin: offer.origin, username: offer.username, place: offer.place) { try await logins.fetch(offer) })
                }
            }
            .environmentObject(vault)
            .environmentObject(session)
            .environmentObject(state)
            .cbSheet(.whole)
        }
    }

    private func bar(_ help: BrowserHelp) -> some View {
        HStack(spacing: 0) {
            SwiftUI.Button { Task { await logins.take(help) } } label: {
                HStack(spacing: 7) {
                    if logins.busy { ProgressView().controlSize(.small) } else { Image(systemName: "key").font(.symbol(13, weight: .medium)).foregroundStyle(.tint) }
                    Text(verbatim: Self.words(help)).cbFont(14, weight: .medium).foregroundStyle(CbColor.text).lineLimit(1).truncationMode(.middle)
                }
                .padding(.leading, 14)
                .frame(minHeight: 44)
                .contentShape(Rectangle())
            }
            .disabled(logins.busy)
            .accessibilityIdentifier("browser-login-take")
            SwiftUI.Button { logins.closeHelp() } label: {
                Image(systemName: "xmark").font(.symbol(11, weight: .semibold)).foregroundStyle(CbColor.textMuted).frame(width: 40, height: 44).contentShape(Rectangle())
            }
            .accessibilityLabel(L("Close"))
            .accessibilityIdentifier("browser-login-close")
        }
        .buttonStyle(.plain)
        .background(CbColor.surface, in: Capsule())
        .overlay { Capsule().stroke(Color.secondary.opacity(0.18)) }
        .shadow(color: .black.opacity(0.12), radius: 10, y: 3)
        .transition(.move(edge: .bottom).combined(with: .opacity))
    }

    private static func words(_ help: BrowserHelp) -> String {
        switch help {
        case .one(let name): L("Sign in as {name}", ["name": name.isEmpty ? L("Without a user name") : name])
        case .many: L("Choose a login")
        case .new: L("Suggest a password")
        }
    }

    private var note: some View {
        HStack(alignment: .top, spacing: 10) {
            Text(logins.note).font(.footnote).foregroundStyle(CbColor.text).fixedSize(horizontal: false, vertical: true).frame(maxWidth: .infinity, alignment: .leading).accessibilityIdentifier("browser-login-note")
            SwiftUI.Button { logins.closeNote() } label: { Image(systemName: "xmark").font(.symbol(11, weight: .semibold)).foregroundStyle(CbColor.textMuted).frame(width: 32, height: 32).contentShape(Rectangle()) }
                .buttonStyle(.plain)
                .accessibilityLabel(L("Close"))
                .accessibilityIdentifier("browser-login-note-close")
        }
        .modifier(BrowserCard())
    }

    private var locked: some View {
        VStack(spacing: 14) {
            Text(logins.beside.login.map { $0.asksCode ? L("The website asks for a one-time code.") : L("cbase is signing in…") } ?? L("cbase is signing in here")).font(.subheadline).multilineTextAlignment(.center).accessibilityIdentifier("browser-login-locked")
            // An agent's sign-in is answered at its card, not here.
            if logins.beside.login == nil {
                Text(L("Until that is done, nobody can watch or type here. If a one-time code is needed, enter it on the card in the chat."))
                    .font(.caption).foregroundStyle(.secondary).multilineTextAlignment(.center).accessibilityIdentifier("browser-login-elsewhere")
            } else {
                HStack(spacing: 8) {
                    PillButton(title: L("Cancel"), disabled: logins.busy) { Task { await logins.giveUp() } }.accessibilityIdentifier("browser-login-cancel")
                    if logins.wantsCode { PillButton(title: L("Enter the code…"), prominent: true) { logins.answerCode() }.accessibilityIdentifier("browser-login-code") }
                }
            }
        }
        .padding(20)
        .background(CbColor.surface, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
        .shadow(color: .black.opacity(0.14), radius: 14, y: 4)
        .padding(20)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        // Over the whole picture: it is an old one, and nothing goes into the page meanwhile.
        .background(CbColor.ground.opacity(0.9))
        .contentShape(Rectangle())
    }
}

/// What lies over the picture at its upper edge.
private struct BrowserCard: ViewModifier {
    func body(content: Content) -> some View {
        content
            .padding(12)
            .background(CbColor.surface, in: RoundedRectangle(cornerRadius: 16, style: .continuous))
            .overlay { RoundedRectangle(cornerRadius: 16, style: .continuous).stroke(Color.secondary.opacity(0.18)) }
            .shadow(color: .black.opacity(0.12), radius: 10, y: 3)
            .transition(.move(edge: .top).combined(with: .opacity))
    }
}

/// "Save this login?", once the website has taken what was typed. It takes no keyboard: whoever goes on typing is not disturbed.
private struct BrowserOfferCard: View {
    let offer: BrowserOffer
    @ObservedObject var logins: BrowserLogins
    @EnvironmentObject private var vault: VaultStore

    var body: some View {
        let site = VaultSite.shown(offer.origin)
        VStack(alignment: .leading, spacing: 10) {
            VStack(alignment: .leading, spacing: 2) {
                Text(offer.kind == .new ? L("{site} took the new password. Save it?", ["site": site]) : L("Save this login for {site}?", ["site": site]))
                    .font(.subheadline.weight(.medium)).foregroundStyle(CbColor.text).fixedSize(horizontal: false, vertical: true).accessibilityIdentifier("browser-offer")
                if !offer.username.isEmpty { Text(verbatim: offer.username).font(.footnote).foregroundStyle(CbColor.textMuted) }
            }
            // Side by side where they fit, the refusal for good never beside the yes by accident.
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 8) { never; Spacer(minLength: 8); later; save }
                VStack(alignment: .trailing, spacing: 8) { HStack(spacing: 8) { Spacer(minLength: 0); later; save }; HStack { Spacer(minLength: 0); never } }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .modifier(BrowserCard())
    }

    private var save: some View { PillButton(title: L("Save"), prominent: true, disabled: logins.busy) { logins.sheet = .keep(offer) }.accessibilityIdentifier("browser-offer-save") }
    private var later: some View { PillButton(title: L("Not now"), disabled: logins.busy) { Task { await logins.discard(offer) } }.accessibilityIdentifier("browser-offer-later") }
    private var never: some View { PillButton(title: L("Never for this website"), disabled: logins.busy) { Task { await logins.never(offer, vault) } }.accessibilityIdentifier("browser-offer-never") }
}
