import SwiftUI

// Settings → Chats: after how many automatic wake-ups without progress in one tree of chats the person is told. ONE number, 0 = off.
// Nothing is stopped by it: the person gets a notification, the agents a sentence. Counterpart on the web: `WakeNoticeGroup` in
// web/src/components/settings/ChatSettings.tsx, same wording, same route. An older server does not have it (404): then there is no row.

/// `GET`/`PUT /api/tree-wake-notice`. The field is required: an answer without it is a load error, not a number nobody chose.
struct TreeWakeNoticeDoc: Codable, Equatable, Sendable {
    let treeWakeNotice: Int

    static let route = "/api/tree-wake-notice"
    static let range = 0...500
}

struct TreeWakeNoticeSection: View {
    @EnvironmentObject private var session: SessionStore

    /// What the server last confirmed; `nil` = not read yet.
    @State private var saved: Int?
    /// This server does not have the setting.
    @State private var absent = false
    @State private var loading = false
    /// Why it could not be read, or why a change was not taken.
    @State private var unread = ""
    @State private var error = ""
    /// Own text, so half an input ("3" on the way to "30") is not saved; it is taken over when the field is left.
    @State private var text = ""
    @FocusState private var focus: Bool
    /// Number of the latest change: only its answer is shown.
    @State private var round = 0
    /// The save under way. The next one waits for it, so the last change is also the last to arrive.
    @State private var inFlight: Task<Void, Never>?

    private var title: String { L("Notice when chats keep waking each other") }

    var body: some View {
        if !absent {
            CbSettingGroup {
                CbSettingRow(
                    title: title,
                    hint: L("Automatic wake-ups without progress; 0 turns it off."),
                    info: L("You get a notification and the agents a reminder to come to an end. Nothing is stopped. The count starts again when you write or a child chat finishes.")
                ) {
                    if saved != nil {
                        TextField("", text: $text)
                            .keyboardType(.numberPad)
                            .multilineTextAlignment(.trailing)
                            .monospacedDigit()
                            .frame(width: 52)
                            .focused($focus)
                            .accessibilityLabel(title)
                            .accessibilityIdentifier("tree-wake-notice")
                    } else {
                        CbUnknownValue(title: title, identifier: "tree-wake-notice-unknown")
                    }
                }
                .task { if saved == nil { await load() } }
                .onChange(of: focus) { _, focus in if !focus { takeOver() } }

                blockStateRows(identifier: "tree-wake-notice", loading: loading, error: unread) { Task { await load() } }
                if !error.isEmpty {
                    Label(error, systemImage: "exclamationmark.circle")
                        .font(.footnote)
                        .foregroundStyle(.red)
                        .accessibilityIdentifier("tree-wake-notice-refused")
                }
            }
        }
    }

    private func load() async {
        guard let client = session.client, !loading else { return }
        loading = true
        defer { loading = false }
        unread = ""
        do {
            let doc: TreeWakeNoticeDoc = try await client.get(TreeWakeNoticeDoc.route)
            saved = doc.treeWakeNotice
            text = String(doc.treeWakeNotice)
        } catch let e as APIError where e.status == 404 {
            absent = true
        } catch {
            unread = error.localizedDescription
        }
    }

    /// On leaving the field: only a whole number from 0 to 500. Anything else stays unsaved, with a sentence, like the days above.
    private func takeOver() {
        guard let n = Int(text.trimmingCharacters(in: .whitespacesAndNewlines)), TreeWakeNoticeDoc.range.contains(n) else {
            error = L("Please enter a whole number from 0 to 500.")
            return
        }
        text = String(n)
        error = ""
        round += 1
        let my = round, prior = inFlight
        inFlight = Task {
            await prior?.value
            guard my == round, n != saved else { return }
            await save(n, round: my)
        }
    }

    private func save(_ n: Int, round my: Int) async {
        do {
            guard let client = session.client else { throw APIError(status: 0, message: L("No connection to the server — the setting was not saved.")) }
            let doc: TreeWakeNoticeDoc = try await client.put(TreeWakeNoticeDoc.route, body: TreeWakeNoticeDoc(treeWakeNotice: n))
            saved = doc.treeWakeNotice
            guard my == round else { return }
        } catch {
            guard my == round else { return }
            self.error = error.localizedDescription
        }
        // A refused number goes back to the stored one. What is being typed again stays.
        if !focus, let saved { text = String(saved) }
    }
}
