import SwiftUI

/// The file views (artifact, folder file, output) without anything to show: the file's kind has no preview, or reading it failed —
/// then with the reason and another try, as on the web. Only the preview: a failed download has its own line (`FileDownload`).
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

/// The download of the file views and of an outputs folder: "Download" in the bar, then "Share" for as long as the shown state is the
/// fetched one. A failed one says so above the content, whether there is a preview or not; the button is the next try.
struct FileDownload<Version: Equatable>: ViewModifier {
    let state: Version
    var label = L("Download")
    /// Prefix of the identifiers (`<id>-download`, `<id>-share`).
    var id = "file"
    let fetch: () async throws -> URL
    @State private var fetched: FetchedFile<Version>?
    @State private var loading = false
    @StateObject private var told = Told()

    func body(content: Content) -> some View {
        content
            .safeAreaInset(edge: .top, spacing: 0) {
                ToldLine(told: told).padding(.horizontal, 16)
            }
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    if let url = fetched?.url(for: state) {
                        ShareLink(item: url) { Label(L("Share"), systemImage: "square.and.arrow.up") }
                            .accessibilityIdentifier("\(id)-share")
                    } else if loading {
                        ProgressView()
                    } else {
                        Button { Task { await load() } } label: { Label(label, systemImage: "arrow.down.circle") }
                            .accessibilityIdentifier("\(id)-download")
                    }
                }
            }
    }

    private func load() async {
        // The state before the fetch: a file that changes meanwhile is fetched once more rather than shared old.
        let mine = state
        loading = true
        defer { loading = false }
        await told.send(words: { L("Download failed: {msg}", ["msg": $0.localizedDescription]) }) {
            fetched = FetchedFile(state: mine, url: try await fetch())
        }
    }
}
