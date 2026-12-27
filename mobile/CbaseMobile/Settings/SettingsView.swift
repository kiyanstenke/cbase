import SwiftUI
import UIKit

// Settings: the same pages as the desktop client, in the SAME GROUPS and order. The source of the order is
// `SETTINGS_GROUPS` in `web/src/components/settings/SettingsModal.tsx`:
//
//   Account & connections  provider · usage · integrations · logins · machines · environment
//   Behavior               models · hooks · browser · chats · workflows (pulled out of "Usage")
//   Appearance & device    appearance · notify · language
//   Administration         administration (admins only)
//
// Ten entries in one list are a list; in three groups they are an answer to "what am I looking for right now". A guard
// binds the two lists together (set, order and count): whoever adds a page here adds it there too.
//
// TWO named exceptions (both measured in web/test/settings-form.test.mjs): "Environment" is ALWAYS in the list on mobile, on
// the web only in gateway operation; the phone has no other operation, the app always talks to a server, never to a built-in
// backend. And the fourth group "Administration" shows on BOTH devices only for an admin, the only condition in this list.
struct SettingsView: View {
    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject private var session: SessionStore
    @EnvironmentObject private var state: AppState
    @EnvironmentObject private var theme: ThemeStore
    @State private var showLogout = false
    @State private var showDeleteAccount = false
    @State private var showPassword = false
    /// The page a jump from outside leads to (`takeJump`); `nil` = the list.
    @State private var jump: SettingsJump?

    static let machinesPage = "machines"

    /// Target of a jump: page and, for "Usage" and the machines, the subpage.
    struct SettingsJump: Hashable {
        let page: String
        let subpage: String?
    }

    var body: some View {
        NavigationStack {
            CbList {
                CbSettingGroup(title: L("Account & connections")) {
                    row(L("Providers"), "square.stack.3d.down.right") {
                        ProviderSettingsView()
                    }
                    row(L("Usage"), "chart.bar") {
                        UsageSettingsView()
                    }
                    row(L("Integrations"), "link.badge.plus") {
                        IntegrationsSettingsView()
                    }
                    row(L("Logins"), "key") {
                        VaultSettingsView()
                    }
                    row(L("Your machines"), "desktopcomputer", newMachine: true) {
                        MachinesSettingsView()
                    }
                    row(L("Environment"), "server.rack") {
                        EnvironmentSettingsView()
                    }
                }
                CbSettingGroup(title: L("Behavior")) {
                    row(L("Models"), "cpu") {
                        AgentModelSettingsView()
                    }
                    row(L("Hooks"), "link") {
                        HooksSettingsView()
                    }
                    row(L("Browser"), "globe") {
                        BrowserSettingsView()
                    }
                    row(L("Chats"), "archivebox") {
                        ChatSettingsView()
                    }
                    row(L("Workflows"), "point.3.connected.trianglepath.dotted") {
                        WorkflowsSettingsView()
                    }
                }
                CbSettingGroup(title: L("Appearance & device")) {
                    row(L("Appearance"), "paintpalette") {
                        AppearanceSettingsView()
                    }
                    row(L("Notifications"), "bell") {
                        NotificationSettingsView()
                    }
                    row(L("Language"), "character.bubble") {
                        LanguageSettingsView()
                    }
                }
                if session.user?.role == "admin" {
                    CbSettingGroup(title: L("Admin")) {
                        row(L("Admin"), "person.2.badge.gearshape") {
                            AdministrationSettingsView()
                        }
                    }
                }
                // Account — like About below NOT a group of the list above (those are bound one-to-one to the web's
                // `SETTINGS_GROUPS`). People, and App Review, look for "sign out" and "delete account" in the settings; the rows
                // open the SAME confirmation and the SAME sheets as Profile → Account, so there is still one way to do each.
                Section(L("Account")) {
                    CbSettingRow(title: L("Signed in as"), symbol: "person.crop.circle", withInfo: false) {
                        Text(verbatim: session.user?.username ?? "–")
                            .font(.subheadline)
                            .foregroundStyle(CbColor.textMuted)
                            .lineLimit(1)
                            .layoutPriority(1)
                    }
                    Button { showPassword = true } label: {
                        CbSettingRow(title: L("Change password…"), symbol: "lock", withInfo: false)
                    }
                    .foregroundStyle(CbColor.text)
                    .accessibilityIdentifier("settings-account-password")
                    Button { showLogout = true } label: {
                        CbSettingRow(title: L("Sign out"), symbol: "rectangle.portrait.and.arrow.right", withInfo: false)
                    }
                    .foregroundStyle(CbColor.text)
                    .accessibilityIdentifier("settings-account-logout")
                    Button(role: .destructive) { showDeleteAccount = true } label: {
                        CbSettingRow(title: L("Delete account…"), symbol: "trash", withInfo: false)
                    }
                    .foregroundStyle(.red)
                    .accessibilityIdentifier("settings-account-delete")
                }
                // About — NOT a group of the list above: those are bound one-to-one to `SETTINGS_GROUPS` on the web
                // (web/test/settings-form.test.mjs), and on the web the same two facts stand outside the groups too, in the
                // "Third-Party Notices" row at the foot of the modal (SettingsModal.tsx `HINTS`). Hence a footer section
                // without a header, the place iOS keeps licence and version in. The AGPL (section 13) asks that whoever uses
                // cbase over the network can reach its source; on the phone this is the only place that says so.
                Section {
                    aboutRow(L("License"), "doc.text", Self.licenseName, Self.licenseURL)
                    aboutRow(L("Source code"), "chevron.left.forwardslash.chevron.right", Self.sourceLabel, Self.sourceURL)
                    // The App Store asks for a reachable privacy policy inside the app; it opens in the browser like the rows above.
                    aboutRow(L("Privacy policy"), "hand.raised", Self.privacyLabel, Self.privacyURL)
                    // The support page asks users to quote the versions shown here; it is the only place the app states them.
                    // Both rows are ONE accessibility element each ("Version, App 0.2.0 (131)"), read as a whole by SettingsUITests.
                    CbSettingRow(title: L("Version"), symbol: "info.circle", withInfo: false) {
                        aboutValue(Self.versionLabel)
                    }
                    .accessibilityElement(children: .combine)
                    .accessibilityIdentifier("settings-about-version")
                    CbSettingRow(title: L("Server"), symbol: "server.rack", withInfo: false) {
                        aboutValue(Self.serverLabel(session.gatewayInfo))
                    }
                    .accessibilityElement(children: .combine)
                    .accessibilityIdentifier("settings-about-server")
                }
            }
            .navigationTitle(L("Settings"))
            .navigationBarTitleDisplayMode(.inline)
            // The server may have been updated since connecting; the About row shows what it says NOW.
            .task { await session.refreshGatewayInfo() }
            // The jump from outside (`AppState.settingsJump`, e.g. "usage:claude" from a ring in the header).
            .navigationDestination(item: $jump) { target in
                jumpTarget(target)
                    .environmentObject(session)
                    .environmentObject(state)
                    .environmentObject(theme)
            }
            .toolbar { SheetClose(label: L("Done")) { dismiss() } }
            .sheet(isPresented: $showPassword) {
                PasswordChangeSheet()
                    .cbSheet(.whole)
            }
            .sheet(isPresented: $showDeleteAccount) {
                DeleteAccountSheet()
                    .environmentObject(session)
                    .environmentObject(state)
                    .cbSheet(.whole)
            }
            .confirmationDialog(L("Sign out of cbase?"), isPresented: $showLogout, titleVisibility: .visible) {
                Button(L("Sign out"), role: .destructive) {
                    state.detach()
                    session.logout()
                }
                Button(L("Cancel"), role: .cancel) {}
            }
        }
        .environmentObject(session)
        .environmentObject(state)
        .onAppear { takeJump() }
        .onChange(of: state.settingsJump) { takeJump() }
    }

    /// A jump "<page>" or "<page>:<subpage>", read once and deleted (otherwise the settings would jump there again on the next
    /// open). Known are "usage" (contract `USAGE_PAGE`, with subpage), "workflows" and "machines" (with the id of one); an unknown jump opens the
    /// list.
    private func takeJump() {
        guard let raw = state.settingsJump else { return }
        state.settingsJump = nil
        let parts = raw.split(separator: ":", maxSplits: 1).map(String.init)
        guard let page = parts.first, [UsageContract.usagePage, UsageContract.workflowsPage, Self.machinesPage].contains(page) else { return }
        jump = SettingsJump(page: page, subpage: parts.count > 1 ? parts[1] : nil)
    }

    @ViewBuilder
    private func jumpTarget(_ target: SettingsJump) -> some View {
        if target.page == UsageContract.workflowsPage {
            WorkflowsSettingsView()
        } else if target.page == Self.machinesPage {
            MachinesSettingsView(start: target.subpage)
        } else {
            UsageSettingsView(start: target.subpage)
        }
    }

    @ViewBuilder
    private func row<Destination: View>(
        _ title: String,
        _ symbol: String,
        newMachine: Bool = false,
        @ViewBuilder destination: () -> Destination
    ) -> some View {
        NavigationLink {
            destination()
                .environmentObject(session)
                .environmentObject(state)
                // The color scheme needs the appearance page; without this line a pushed view crashes on `@EnvironmentObject var theme`.
                .environmentObject(theme)
        } label: {
            CbSettingRow(title: title, symbol: symbol, withInfo: false) { if newMachine { NewMachineMark(store: state.machines) } }
        }
        .accessibilityIdentifier("settings-\(symbol)")
    }

    // ── About ──

    /// cbase's own licence and where its source is — the same values as `PROJECT` in `web/src/lib/thirdParty.ts`. They are
    /// facts about the program, not UI text, so they stay untranslated (`Text(verbatim:)` in the row).
    static let licenseName = "GNU AGPL-3.0-only"
    static let licenseURL = "https://www.gnu.org/licenses/agpl-3.0.html"
    static let sourceURL = "https://github.com/kiyanstenke/cbase"
    /// The address shortened to owner and name, for the row. Derived, not written out a second time: the address belongs in
    /// exactly one place here, and the cleanliness guard counts a bare “owner/name” outside a repository URL as private.
    static var sourceLabel: String { sourceURL.split(separator: "/").suffix(2).joined(separator: "/") }
    /// The privacy policy of the app (published with the project's pages). Its label is the path, derived like `sourceLabel`,
    /// so the host with the owner's name is written out in this one constant only.
    static let privacyURL = "https://kiyanstenke.github.io/cbase/privacy/"
    static var privacyLabel: String { privacyURL.split(separator: "/").suffix(2).joined(separator: "/") }
    /// "0.1.0 (2)": marketing version and build number from the bundle, the pair App Store Connect and TestFlight show.
    static var versionLabel: String {
        "App \(ApiContract.appVersion) (\(ApiContract.appBuild))"
    }

    /// "0.2.0+3.gabc1234 · API 1": the server's build id, or its version when it has no build record ("unknown"), and its API
    /// level. A server from before the version contract (no `api`) is "unknown" — its `version` field alone says nothing reliable.
    static func serverLabel(_ info: GatewayInfo?) -> String {
        guard let info, let api = info.api else { return L("unknown") }
        let build = info.build.flatMap { $0.isEmpty || $0 == "unknown" ? nil : $0 }
        let name = build ?? info.version ?? L("unknown")
        return "\(name) · API \(api.level ?? 1)"
    }

    private func aboutValue(_ text: String) -> some View {
        Text(verbatim: text)
            .font(.subheadline)
            .foregroundStyle(CbColor.textMuted)
            .lineLimit(1)
            .truncationMode(.middle)
            .textSelection(.enabled)
            .layoutPriority(1)
    }

    /// A row of the About section: it leads out of the app, so it is a `Link`, not a `NavigationLink` — and like the rows
    /// above it carries no (i) (`withInfo: false`): in the label of a link the whole cell is the button.
    ///
    /// `.foregroundStyle(CbColor.text)` on the link: a `Link` paints its whole label in the accent, which would make these
    /// titles the only colored ones in the list. The symbol keeps the accent of the rows above it — it reads `.tint` inside
    /// `CbSettingRow` and that is untouched. `layoutPriority` goes to the value: without it the title takes the width first and
    /// the address ends up as "github....e/cbase", which is exactly the thing the row is here to say.
    @ViewBuilder
    private func aboutRow(_ title: String, _ symbol: String, _ value: String, _ address: String) -> some View {
        if let url = URL(string: address) {
            Link(destination: url) {
                CbSettingRow(title: title, symbol: symbol, withInfo: false) {
                    HStack(spacing: 5) {
                        Text(verbatim: value)
                            .font(.subheadline)
                            .foregroundStyle(CbColor.textMuted)
                            .lineLimit(1)
                        Image(systemName: "arrow.up.right")
                            .font(.symbol(12))
                            .foregroundStyle(CbColor.textMuted)
                    }
                    .layoutPriority(1)
                }
                .foregroundStyle(CbColor.text)
            }
            .accessibilityIdentifier("settings-about-\(symbol)")
        }
    }
}
