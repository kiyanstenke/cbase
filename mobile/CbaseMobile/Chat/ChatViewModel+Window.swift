// The history in a WINDOW — the iOS part of the contract in server/backend/electron/server/chats/log-window.js (window
// size, bubble boundary, truncation and the parameters live there; the names here are bound by the guard server/backend/test/log-window.test.js).
// The full history used to be loaded, decoded and built entirely at every open (tens of MB in thousands of rows). Now:
//   - `loadWindow` fetches the end (`?window=1`), an older page (`before`) or everything from a row (`start`, reloading the same
//     range). A server without the window answers with the full list — then it counts as a complete window.
//   - `loadOlder` prepends the next older page to the timeline — called by the stage when the reader
//     scrolls to the start (`ChatTimelineStage.Coordinator.scrollViewDidScroll`). The list is mirrored: older rows grow on the side
//     that is not visible, and the stage holds the anchor (`visibleAnchor`/`restore`) — the scroll position stays.
//   - `resolveTruncation` fetches a row truncated in the window in full (`GET …/log/row/<id>`) and inserts the result at the block
//     (button "Load in full" on the tool page, `ChatDetailSheet.swift`).
// Reconciliation against `connected` computes `logRows.count + logBeforeWindow` against `total` (`ChatViewModel+Reconcile.swift`).
import Foundation

/// Answer of `GET /api/chats/:id/log?window=1` — the rows, whether older ones exist, and the server state (as with the delta).
struct LogWindow: Decodable, Sendable {
    let total: Int
    let lastId: Int
    let older: Bool
    let rows: [LogEntry]

    init(total: Int, lastId: Int, older: Bool, rows: [LogEntry]) {
        self.total = total
        self.lastId = lastId
        self.older = older
        self.rows = rows
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        total = c.int(.total)
        lastId = c.int(.lastId)
        older = (try? c.decodeIfPresent(Bool.self, forKey: .older)) ?? false
        rows = c.list(.rows, LogEntry.self)
    }

    enum CodingKeys: String, CodingKey { case total, lastId, older, rows }

    /// How many server rows lie BEFORE these (only for a window that reaches to the end).
    var beforeWindow: Int { max(0, total - rows.count) }
}

/// A history state for reconciliation: the rows, how many server rows lie before them, and whether they exist.
struct HistoryStatus: Sendable {
    let rows: [LogEntry]
    let beforeWindow: Int
    let older: Bool
}

extension ChatViewModel {
    /// The parameter names — the same as `WINDOW_PARAM` on the server.
    enum WindowParam {
        static let window = "window"
        static let before = "before"
        static let from = "from"
        static let truncate = "truncate"
    }

    /// The history window; `before`: only rows before (older page), `start`: everything from the boundary at or before this row.
    func loadWindow(before: Int? = nil, start: Int? = nil) async throws -> LogWindow { // internal, for extensions
        var query = [URLQueryItem(name: WindowParam.window, value: "1")]
        if let before, before > 0 { query.append(URLQueryItem(name: WindowParam.before, value: String(before))) }
        if let start, start > 0 { query.append(URLQueryItem(name: WindowParam.from, value: String(start))) }
        let path = "/api/chats/\(chat.id)/log"
        do {
            return try await client.get(path, query: query)
        } catch is DecodingError {
            // A server without the window does not know the parameter and returns the full list.
            let full: [LogEntry] = try await client.get(path)
            return LogWindow(total: full.count, lastId: full.last?.id ?? 0, older: false, rows: full)
        }
    }

    /// Append the next older page at the front. Not while a reply is open (its rebuild belongs to the run end) and never
    /// twice at once.
    func loadOlder() {
        guard logLoaded, logOlder, !loadingOlder, openBubble == nil, let first = logRows.first?.id else { return }
        loadingOlder = true
        let id = chat.id
        Task { [weak self] in
            guard let self else { return }
            defer { self.loadingOlder = false }
            guard let page = try? await self.loadWindow(before: first),
                  self.chat.id == id, self.logRows.first?.id == first else { return }
            self.logRows = page.rows + self.logRows
            self.logBeforeWindow = max(0, self.logBeforeWindow - page.rows.count)
            self.logOlder = page.older
            // The older page is put BEFORE the timeline: a rebuild from `logRows` would lose what came in live (`row` events, the open
            // reply). It is built from everything, because a result, an answer or a /clear further down changes its rows, and cut
            // to its own part. `buildTimeline` sets `lastClearAt`; an older page must not take it back.
            let remembered = self.lastClearAt
            let all = self.buildTimeline(self.logRows), own = self.buildTimeline(page.rows)
            self.lastClearAt = max(remembered, self.lastClearAt)
            self.timeline = TimelineItem.older(all.prefix(own.count).map(self.current), own: own.last?.blocks.count ?? 0, before: self.timeline)
        }
    }

    /// Fetch a row truncated in the window in full and insert its result at the tool block.
    func resolveTruncation(row: Int) async {
        guard let full: LogEntry = try? await client.get("/api/chats/\(chat.id)/log/row/\(row)") else { return }
        if let i = logRows.firstIndex(where: { $0.id == row }) { logRows[i] = full }
        guard let object = parseJSON(full.text), let toolId = object["id"]?.stringValue else { return }
        for index in timeline.indices.reversed() where timeline[index].role == .assistant {
            let hit = Self.updateTool(id: toolId, in: &timeline[index].blocks) { tool in
                tool.result = object["result"]?.stringValue ?? ""
                tool.truncated = nil
            }
            if hit { break }
        }
    }
}

extension TimelineItem {
    /// An older page before the history. After a /clear in the history the whole page counts as cleared: dimmed, its questions closed —
    /// a /clear sent from here is only in the timeline, not yet in the rows the page is built from. If the page ends inside a reply (it has more blocks than the page's `own`), that reply is
    /// joined with its continuation. The same rule as the web (`olderBefore`, `web/src/lib/history-reconcile.ts`).
    static func older(_ page: [TimelineItem], own: Int, before timeline: [TimelineItem]) -> [TimelineItem] {
        var page = page
        if timeline.contains(where: { $0.role == .clear }) {
            for index in page.indices {
                page[index].dimmed = true
                page[index].ask?.answerable = false
            }
        }
        // A sign-in whose later rows stand here already: it stands once, where it began, with what is known last.
        var timeline = timeline
        for index in page.indices {
            guard let later = timeline.firstIndex(where: { $0.login != nil && $0.login?.id == page[index].login?.id }) else { continue }
            page[index].login = timeline[later].login
            timeline.remove(at: later)
        }
        guard var last = page.last, last.blocks.count > own, let first = timeline.first, first.role == .assistant else { return page + timeline }
        last.blocks = Array(last.blocks.prefix(own)) + first.blocks
        last.streaming = first.streaming
        last.liveFrom = first.liveFrom + own
        last.summary = first.summary
        return page.dropLast() + [last] + timeline.dropFirst()
    }
}
