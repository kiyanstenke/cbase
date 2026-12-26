import SwiftUI

// The card of a sign-in an agent waits for: the website, why, where it stands, and what the person can do. Values are never typed here, that is the sheet
// (LoginSheet.swift). The last line keeps its height from "Sign in…" over "Signing in…" to "Signed in.", so nothing in the chat moves while
// the form is being filled in.

/// What the card needs from the chat around it; the stage makes it per row.
struct LoginRowActions {
    let logins: LoginStore
    let answer: (LoginCard) -> Void
    let openBrowser: (LoginCard) -> Void
    /// The browser is locked for the code: give that up first, then go there.
    let anew: (LoginCard) -> Void
    let done: (LoginCard) -> Void
    let decline: (LoginCard) -> Void
    let save: (LoginOffer) -> Void
}

struct LoginCardView: View {
    let card: LoginCard
    let actions: LoginRowActions?

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            CardsHeader(symbol: "key", title: card.open ? L("Sign-in needed") : L("Sign-in"), identifier: "chat-login-card") {
                // In one line with cbase's own words there is no room for more than a name; all of it stands in the sheet, in a block of its own.
                if let name = card.agentShort {
                    Text(verbatim: "· \(name)").lineLimit(1).accessibilityIdentifier("chat-login-agent")
                }
            }
            LoginSite(origin: card.origin, topOrigin: card.topOrigin)
            LoginReason(reason: card.reason, account: card.account)
            if let actions { LoginCardFoot(card: card, actions: actions, logins: actions.logins) } else { LoginCardLine(text: card.sentence) }
        }
        .cbCard()
    }
}

/// The website, as large as it matters. A form of another website inside the page is said in words.
struct LoginSite: View {
    let origin: String
    let topOrigin: String
    var large: CGFloat = 17

    /// Whole, over as many lines as it takes; the end that has an owner stands out.
    private var site: Text {
        let (front, end) = VaultSite.parted(origin)
        return Text("\(Text(verbatim: front).foregroundStyle(CbColor.textMuted))\(Text(verbatim: end))")
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            site
                .chatFont(.fixed(large), weight: .semibold)
                .foregroundStyle(CbColor.text)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityLabel(VaultSite.shown(origin))
                .accessibilityIdentifier("chat-login-site")
            if !topOrigin.utf8.elementsEqual(origin.utf8) {
                Text(L("This form belongs to {site} and stands inside a page of {page}.", ["page": VaultSite.shown(topOrigin), "site": VaultSite.shown(origin)]))
                    .chatFont(.fixed(12.5))
                    .foregroundStyle(CbColor.textSecondary)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("chat-login-frame")
            }
        }
    }
}

/// The agent's own words, its name among them: no statement of cbase. Each stands in a block of its own beside a line, so no mark inside can look like its end.
struct LoginReason: View {
    let reason: String
    let account: String?
    var name: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if let name { quote(L("Name, in the agent’s words"), name, "chat-login-name") }
            if !reason.isEmpty { quote(L("In the agent’s words"), reason, "chat-login-reason") }
            if let account { quote(L("Account, in the agent’s words"), account, "chat-login-account") }
        }
    }

    private func quote(_ title: String, _ text: String, _ identifier: String) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(title).chatFont(.fixed(12)).foregroundStyle(CbColor.textMuted)
            Text(verbatim: text)
                .chatFont(.fixed(13))
                .foregroundStyle(CbColor.textSecondary)
                .fixedSize(horizontal: false, vertical: true)
                .padding(.leading, 10)
                .overlay(alignment: .leading) { Rectangle().fill(CbColor.textMuted).frame(width: 2) }
        }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier(identifier)
    }
}

private struct LoginCardLine: View {
    let text: String
    var body: some View {
        if !text.isEmpty {
            Text(verbatim: text)
                .chatFont(.fixed(13))
                .foregroundStyle(CbColor.text)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("chat-login-status")
        }
    }
}

private struct LoginCardFoot: View {
    let card: LoginCard
    let actions: LoginRowActions
    @ObservedObject var logins: LoginStore
    /// As tall as the buttons were: with large text they stand below each other, and the end of the sign-in takes their place without moving the chat.
    @State private var tall: CGFloat = 30

    private var sent: LoginStore.Sent? { logins.sent(card) }
    private var underWay: Bool { card.state == .signingIn || sent == .taken }
    private var visited: Bool { logins.visited.contains(card.id) }

    /// What is said above the buttons.
    private var text: String {
        switch sent {
        case .unclear: L("It is not clear whether your login arrived. Look in the browser before you send it again.")
        case .failed: L("Your login did not arrive. Try again.")
        case .taken: ""
        case nil: underWay ? "" : card.sentence
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if card.open {
                LoginCardLine(text: text)
                if let error = logins.errors[card.id] {
                    Text(verbatim: error).chatFont(.fixed(12.5)).foregroundStyle(.red).fixedSize(horizontal: false, vertical: true)
                        .accessibilityIdentifier("chat-login-error")
                }
                // The buttons keep their place while the form is being filled in: only what is seen there changes.
                buttons
                    .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { tall = max(30, $0) }
                    .opacity(underWay ? 0 : 1)
                    .disabled(underWay || logins.busy.contains(card.id))
                    .accessibilityHidden(underWay)
                    .overlay(alignment: .leading) {
                        if underWay {
                            HStack(spacing: 7) {
                                ProgressView().controlSize(.small)
                                LoginCardLine(text: L("Signing in…"))
                            }
                        }
                    }
            } else {
                LoginCardLine(text: card.sentence).frame(minHeight: 30, alignment: .leading).frame(minHeight: tall, alignment: .topLeading)
            }
            if let offer = logins.offers[card.id] { save(offer) }
        }
    }

    // ── Buttons ──

    /// Where only a person at the page can go on, the browser is the way; everywhere else it is the second one.
    private var browserFirst: Bool { card.needsBrowser && sent == nil }
    private var confirms: Bool { card.actions.contains(.confirm) && sent != .unclear }

    @ViewBuilder private var buttons: some View {
        if browserFirst {
            VStack(alignment: .leading, spacing: 8) {
                ViewThatFits(in: .horizontal) {
                    HStack(spacing: 8) { browser }
                    VStack(alignment: .leading, spacing: 8) { browser }
                }
                HStack(spacing: 8) {
                    decline
                    if confirms { confirm(L("Try again…"), main: false) }
                }
            }
        } else {
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 8) { row }
                VStack(alignment: .leading, spacing: 8) { row }
            }
        }
    }

    @ViewBuilder private var row: some View {
        decline
        browser
        if confirms || underWay { confirm(card.asksForCode ? L("Enter the code…") : card.status == nil ? L("Sign in…") : L("Try again…"), main: true) }
    }

    @ViewBuilder private var decline: some View {
        if card.actions.contains(.decline) || underWay {
            Button(L("Decline"), role: .destructive) { actions.decline(card) }
                .buttonStyle(CardsButtonStyle())
                .accessibilityIdentifier("chat-login-decline")
        }
    }

    private var finishes: Bool { card.actions.contains(.done) && !card.unsafe && (visited || card.goesOnInBrowser) }

    /// To the agent's browser; once the person was there, "Done" stands in its place. With a second step it stands beside it from the start.
    @ViewBuilder private var browser: some View {
        if finishes {
            Button(L("Done")) { actions.done(card) }
                .buttonStyle(CardsButtonStyle(main: browserFirst))
                .accessibilityIdentifier("chat-login-done")
        }
        if card.actions.contains(.anew) {
            Button(L("Start anew in the browser")) { actions.anew(card) }
                .buttonStyle(CardsButtonStyle())
                .accessibilityIdentifier("chat-login-anew")
        } else if !finishes || card.goesOnInBrowser {
            Button(card.unsafe ? L("Show the browser") : browserFirst ? L("Finish it in the browser") : L("Browser")) { actions.openBrowser(card) }
                .buttonStyle(CardsButtonStyle(main: browserFirst && !finishes))
                .accessibilityIdentifier("chat-login-browser")
        }
    }

    private func confirm(_ title: String, main: Bool) -> some View {
        Button(title) { actions.answer(card) }
            .buttonStyle(CardsButtonStyle(main: main))
            .accessibilityIdentifier("chat-login-confirm")
    }

    // ── Saving what was typed ──

    private func save(_ offer: LoginOffer) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(!offer.sure ? L("It is not clear whether the login for {site} is right. Save it in the vault anyway?", ["site": offer.site])
                : logins.known(offer) != nil ? L("Replace the password for {site} in the vault?", ["site": offer.site]) : L("Save the login for {site} in the vault?", ["site": offer.site]))
                .chatFont(.fixed(13))
                .foregroundStyle(CbColor.text)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityIdentifier("chat-login-offer")
            HStack(spacing: 8) {
                Button(L("Do not save")) { logins.drop(offer.id) }
                    .buttonStyle(CardsButtonStyle())
                    .accessibilityIdentifier("chat-login-offer-no")
                Button(L("Save…")) { actions.save(offer) }
                    .buttonStyle(CardsButtonStyle(main: true))
                    .accessibilityIdentifier("chat-login-offer-save")
            }
        }
        .padding(.top, 2)
    }
}
