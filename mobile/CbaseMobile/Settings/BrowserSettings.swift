import SwiftUI

// ── Browser ─────────────────────────────────────────────────────────────────
//
// The one thing about the browser tab that can be set: when a browser nobody looks at is paused — the same setting and
// route as on the web (`web/src/components/settings/BrowserSettings.tsx`). What decides itself is not here (the session
// profile per area, the agents' always-headless browser), and the port forwardings exist only in the cbase client.

/// `GET /api/browser-background`: minutes without a viewer or agent until the pages are paused; `nil` = never.
private struct BrowserBackgroundDoc: Decodable, Sendable {
    let minutes: Int?
    let choices: [Int]
}

struct BrowserSettingsView: View {
    @EnvironmentObject private var session: SessionStore
    /// `nil` = not loaded yet: claim no value the server does not hold.
    @State private var snapshot: BrowserBackgroundDoc?
    @State private var error = ""

    var body: some View {
        CbList {
            CbSettingGroup {
                CbSettingRow(
                    title: L("Into the background when unwatched"),
                    info: L("Pages nobody looks at are paused after this time and continue as soon as you or an agent look again.")
                ) {
                    if let s = snapshot {
                        Picker(L("Into the background when unwatched"), selection: Binding(
                            get: { s.minutes },
                            set: { fresh in Task { await save(fresh) } }
                        )) {
                            Text(L("Never")).tag(Int?.none)
                            ForEach(s.choices, id: \.self) { m in
                                Text(Self.label(m)).tag(Int?.some(m))
                            }
                        }
                        .pickerStyle(.menu)
                        .labelsHidden()
                        .accessibilityIdentifier("browser-background")
                    } else {
                        Text("—").foregroundStyle(.secondary)
                    }
                }
                .task {
                    guard snapshot == nil else { return }
                    await load()
                }
                if !error.isEmpty {
                    Label(error, systemImage: "exclamationmark.circle").foregroundStyle(.red).font(.footnote)
                }
            }
        }
        .navigationTitle(L("Browser"))
        .navigationBarTitleDisplayMode(.inline)
    }

    private static func label(_ minutes: Int) -> String {
        minutes >= 60 && minutes % 60 == 0 ? L("{n} h", ["n": minutes / 60]) : L("{n} min", ["n": minutes])
    }

    private func load() async {
        guard let client = session.client else { return }
        do {
            snapshot = try await client.get("/api/browser-background")
            error = ""
        } catch { self.error = error.localizedDescription }
    }

    private func save(_ minutes: Int?) async {
        guard let client = session.client, let old = snapshot, old.minutes != minutes else { return }
        // `null` is a value here ("never"): a synthesized Encodable would leave the key out, and the server refuses that.
        struct Body: Encodable {
            let minutes: Int?
            enum CodingKeys: String, CodingKey { case minutes }
            func encode(to encoder: Encoder) throws {
                var c = encoder.container(keyedBy: CodingKeys.self)
                try c.encode(minutes, forKey: .minutes)
            }
        }
        struct Answer: Decodable { let minutes: Int? }
        snapshot = BrowserBackgroundDoc(minutes: minutes, choices: old.choices) // at once; a refusal puts the old value back
        do {
            let answer: Answer = try await client.put("/api/browser-background", body: Body(minutes: minutes))
            snapshot = BrowserBackgroundDoc(minutes: answer.minutes, choices: old.choices)
            error = ""
        } catch {
            snapshot = old
            self.error = error.localizedDescription
        }
    }
}
