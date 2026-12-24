import SwiftUI

// ── Not read is not empty ──────────────────────────────────────────────────────────────────────────────────────────────────
//
// "No … yet" is a statement about the server and needs its answer. A list whose first load is on its way or has failed holds a
// `FirstLoad` beside it and shows `CbUnread` in its place: the hexagon, or the reason with "Try again". Once read, a later failure takes
// nothing away; its reason belongs to the page.

struct FirstLoad: Equatable {
    /// `nil` = read; empty = on its way; otherwise why it failed.
    private(set) var unread: String? = ""
    private var before = ""

    /// Asked (again).
    mutating func begin() {
        guard let unread else { return }
        before = unread
        self.unread = ""
    }

    mutating func read() { unread = nil }

    /// Nothing was ever read: the reason stands in the list's place, and there is nothing left to say (`nil`). Otherwise what was read
    /// stays, and the page says the returned reason. A load that was only cancelled changes nothing. `says`: the page's own words for it.
    @discardableResult
    mutating func failed(_ error: Error, says: String? = nil) -> String? {
        let cancelled = error is CancellationError
        guard unread != nil else { return cancelled ? nil : says ?? error.localizedDescription }
        unread = cancelled ? before : says ?? error.localizedDescription
        return nil
    }
}

/// In place of a list that was not read (`FirstLoad.unread`).
struct CbUnread: View {
    let reason: String
    let again: () async -> Void

    var body: some View {
        if reason.isEmpty {
            CbLoading(compact: true)
        } else {
            VStack(spacing: 8) {
                InlineError(message: L("Could not be loaded: {error}", ["error": reason]))
                    .accessibilityIdentifier("unread-reason")
                PillButton(title: L("Try again"), systemImage: "arrow.clockwise") { Task { await again() } }
                    .accessibilityIdentifier("unread-again")
            }
            .frame(maxWidth: .infinity)
        }
    }
}
