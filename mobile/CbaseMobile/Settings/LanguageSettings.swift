import SwiftUI

// ── Language ────────────────────────────────────────────────────────────────
//
// Two rows with a checkmark, each language under its own name: whoever cannot read the interface right now still finds
// the way back. As on the web (`web/src/components/settings/LanguageSettings.tsx`).
struct LanguageSettingsView: View {
    @EnvironmentObject private var session: SessionStore
    @State private var current = Loc.lang
    @StateObject private var told = Told()

    var body: some View {
        CbList {
            CbSettingGroup {
                ForEach(AppLang.allCases, id: \.rawValue) { row($0) }
            }
            ToldLine(told: told)
        }
        .navigationTitle(L("Language"))
        .navigationBarTitleDisplayMode(.inline)
    }

    private func row(_ lang: AppLang) -> some View {
        Button {
            Task { await apply(lang) }
        } label: {
            CbSettingRow(title: lang.nativeName, withInfo: false) {
                if current == lang {
                    Image(systemName: "checkmark")
                        .font(.symbol(14, weight: .semibold))
                        .foregroundStyle(.tint)
                }
            }
            .contentShape(Rectangle())
        }
        .foregroundStyle(CbColor.text)
        .accessibilityIdentifier("language-\(lang.rawValue)")
        // The checkmark is a shape; for VoiceOver it is nothing without this trait.
        .accessibilityAddTraits(current == lang ? [.isSelected] : [])
    }

    /// The server first, it writes notifications and messages in this language: refused, everything stays in the old one instead of the
    /// app and the server speaking two.
    private func apply(_ lang: AppLang) async {
        guard lang != Loc.lang, current == Loc.lang else { return }
        current = lang
        if let client = session.client {
            struct Body: Encodable { let lang: String }
            guard await told.send({ _ = try await client.send("/api/ui-lang", method: .put, body: Body(lang: lang.rawValue), timeout: 10) }) else {
                current = Loc.lang
                return
            }
        }
        Loc.persist(lang)
        // The app root carries `.id(Loc.lang)` — this signal rebuilds the UI.
        NotificationCenter.default.post(name: .cbaseLanguageChanged, object: nil)
    }
}

extension Notification.Name {
    static let cbaseLanguageChanged = Notification.Name("cbase.language.changed")
}
