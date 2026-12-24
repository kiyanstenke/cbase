import SwiftUI

/// The file views (artifact, folder file, output) without anything to show: the file's kind has no preview, or reading it failed —
/// then with the reason and another try, as on the web.
struct NoPreview: View {
    let symbol: String
    let error: String
    let again: () -> Void

    var body: some View {
        ContentUnavailableView {
            Label(L("No preview"), systemImage: symbol)
        } description: {
            Text(error.isEmpty ? L("This file can be downloaded and shared.") : error)
        } actions: {
            if !error.isEmpty {
                PillButton(title: L("Try again"), systemImage: "arrow.clockwise", action: again)
                    .accessibilityIdentifier("file-retry")
            }
        }
    }
}

/// A file fetched for sharing, together with the state it was fetched in: once the shown file has another one, it is downloaded
/// anew instead of sharing the old text.
struct FetchedFile<Version: Equatable>: Equatable {
    let state: Version
    let url: URL

    func url(for current: Version) -> URL? { state == current ? url : nil }
}
