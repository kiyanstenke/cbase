import SwiftUI

/// The ONE way to send the server a change (start, stop, save, delete …) from a place that offers it: a failure is said there, instead
/// of a tap without an answer. The reason is deliberately not the page's `error`: that one belongs to loading, and the next load clears
/// it — also the load right after the change. This one stands until a change of the same place goes through.
///
/// `web/test/silent-writes.test.mjs` finds a write whose failure nobody hears; there is the list of the justified ones, too.
@MainActor
final class Told: ObservableObject {
    @Published private(set) var reason = ""
    /// Counts what was said.
    private var said = 0

    /// True if the change went through. A cancelled one says nothing: whoever sent it is gone. `words`: the place's own sentence.
    @discardableResult
    func send(words: (Error) -> String = { $0.localizedDescription }, _ change: () async throws -> Void) async -> Bool {
        let before = said
        do {
            try await change()
            // Only what was read before this change was sent: a reason that came meanwhile belongs to another one.
            if said == before { say("") }
            return true
        } catch is CancellationError {
            return false
        } catch let error as URLError where error.code == .cancelled {
            return false
        } catch {
            say(words(error))
            return false
        }
    }

    /// Also for an answer that carries its reason itself (200 with `ok: false`).
    func say(_ reason: String) {
        said += 1
        if self.reason != reason { self.reason = reason }
    }
}

extension View {
    /// The reason fixed above a page that scrolls: inside its content it would stand out of sight of a change made further down.
    func toldAbove(_ told: Told) -> some View {
        safeAreaInset(edge: .top, spacing: 0) {
            ToldLine(told: told).padding(.horizontal, 16)
        }
    }
}

/// The reason, where the change is offered; nothing without one. It goes with the place: coming back, nobody finds an old one there.
struct ToldLine: View {
    @ObservedObject var told: Told

    var body: some View {
        if !told.reason.isEmpty {
            InlineError(message: told.reason)
                // Under the fixed line the page scrolls through.
                .background(CbColor.ground, in: RoundedRectangle(cornerRadius: 11))
                .padding(.bottom, 8)
                .onDisappear { told.say("") }
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("change-failed")
        }
    }
}
