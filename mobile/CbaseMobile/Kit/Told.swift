import SwiftUI

/// The ONE way to send the server a change (start, stop, save, delete …) from a place that offers it: a failure is said there, instead
/// of a tap without an answer. The reason is deliberately not the page's `error`: that one belongs to loading, and the next load clears
/// it — also the load right after the change. This one stands until a change of the same place goes through.
///
/// `web/test/silent-writes.test.mjs` finds a write whose failure nobody hears; there is the list of the justified ones, too.
@MainActor
final class Told: ObservableObject {
    @Published private(set) var reason = ""

    /// True if the change went through. A cancelled one says nothing: whoever sent it is gone. `words`: the place's own sentence.
    @discardableResult
    func send(words: (Error) -> String = { $0.localizedDescription }, _ change: () async throws -> Void) async -> Bool {
        do {
            try await change()
            say("")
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
        if self.reason != reason { self.reason = reason }
    }
}

/// The reason, where the change is offered; nothing without one.
struct ToldLine: View {
    @ObservedObject var told: Told

    var body: some View {
        if !told.reason.isEmpty {
            InlineError(message: told.reason)
                .padding(.bottom, 8)
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("change-failed")
        }
    }
}
