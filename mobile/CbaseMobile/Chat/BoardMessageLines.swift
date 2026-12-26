import SwiftUI

/// What the board says to this chat, in its card in the history (`Chat/AgentMessageCard.swift`): one row per entry with the reason, the
/// title as the way to the entry, and what was said; the words of the person stand behind a line of their own. The reading:
/// `InboundAgentMessage.boardLines`; counterpart: `BoardRow` in `web/src/components/chat/AgentMessageCard.tsx`.
struct BoardMessageLines<Report: View>: View {
    let lines: [InboundAgentMessage.BoardLine]
    /// `nil` opens the list.
    let open: (String?) -> Void
    @ViewBuilder let report: (InboundAgentMessage.ReportLine) -> Report

    var body: some View {
        ForEach(Array(lines.enumerated()), id: \.offset) { i, line in
            if i > 0 { Divider() }
            switch line {
            case .entry(let entry): BoardMessageEntry(line: entry) { open(entry.entry) }
            case .report(let r): report(r)
            case .text(let text):
                Text(text).chatFont(.subheadline).foregroundStyle(CbColor.text).frame(maxWidth: .infinity, alignment: .leading)
            case .more(let n):
                Button { open(nil) } label: { Text(L("{n} more on the board", ["n": n])).chatFont(.subheadline) }
                    .buttonStyle(.borderless)
                    .accessibilityIdentifier("board-line-more")
            }
        }
    }
}

private struct BoardMessageEntry: View {
    typealias Named = InboundAgentMessage.BoardNamed
    let line: InboundAgentMessage.BoardEntryLine
    let open: () -> Void

    private static func who(_ w: Named) -> BoardWho { BoardWho(kind: BoardWho.Kind(rawValue: w.kind.rawValue) ?? .system, chatId: w.chatId, title: w.title) }
    private static func by(_ w: Named, _ you: String, _ other: String) -> String { BoardWords.by(who(w), you, other, boardL) }

    private var reason: String {
        var parts: [String] = []
        if let by = line.by {
            switch line.reason {
            case .answer: parts = [L("Your answer")]
            case .assigned: parts = [Self.by(by, "Assigned by you", "Assigned by {name}")]
            case .mentioned: parts = [Self.by(by, "Mentioned by you", "Mentioned by {name}")]
            case .free: parts = [L("Can begin now"), Self.by(by, "by you", "by {name}")]
            case .followed:
                parts = [line.changes == 1 ? L("Followed, 1 change") : L("Followed, {n} changes", ["n": line.changes]),
                         line.others ? Self.by(by, "by you and others", "by {name} and others") : Self.by(by, "by you", "by {name}")]
            case nil: break
            }
        }
        if let w = line.textOf { parts.append(Self.by(w, "text by you", "text by {name}")) }
        if let w = line.titleOf { parts.append(Self.by(w, "title by you", "title by {name}")) }
        return parts.joined(separator: " · ")
    }

    /// What an answer was given to, where the title does not say it already.
    private var asked: [String] {
        line.asked.compactMap { q in
            let text = BoardText.plain(q.text)
            guard let name = q.name else { return q.text.isEmpty ? nil : L("To the question “{text}”", ["text": text]) }
            return q.text.isEmpty ? L("For {name}, who is in the archive", ["name": name]) : L("For {name}, who is in the archive: “{text}”", ["name": name, "text": text])
        } + (line.alsoAsked.isEmpty ? [] : [L(line.others ? "Also asked there: {names} and others" : "Also asked there: {names}", ["names": line.alsoAsked.joined(separator: ", ")])])
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            if line.reason != nil {
                HStack(alignment: .firstTextBaseline, spacing: 10) {
                    Text(reason).chatFont(.fixed(12)).frame(maxWidth: .infinity, alignment: .leading)
                        .accessibilityIdentifier("board-line-reason-\(line.entry)")
                    Text(line.entry).chatFont(.fixed(11)).monospacedDigit()
                }
                .foregroundStyle(CbColor.textMuted)
            }
            Button(action: open) {
                Text(!line.title.isEmpty ? line.title : line.reason == nil ? line.entry : L("Untitled"))
                    .chatFont(.subheadline, weight: .medium)
                    .foregroundStyle(CbColor.text)
                    .multilineTextAlignment(.leading)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.borderless)
            .accessibilityHint(L("Open on the board"))
            .accessibilityIdentifier("board-line-\(line.entry)")
            ForEach(Array(asked.enumerated()), id: \.offset) { _, sentence in
                Text(sentence).chatFont(.fixed(12)).foregroundStyle(CbColor.textMuted).frame(maxWidth: .infinity, alignment: .leading)
            }
            if !line.text.isEmpty {
                Text(line.reason == nil ? line.text : BoardText.plain(line.text))
                    .chatFont(.subheadline)
                    .foregroundStyle(CbColor.textSecondary)
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            if let said = line.said {
                // The same pairing of sizes as in the card's own text.
                MarkdownView(source: said)
                    .chatFont(.subheadline)
                    .environment(\.chatMarkdownBaseSize, 15)
                    .padding(.leading, 11)
                    .overlay(alignment: .leading) { Capsule().fill(CbColor.edge).frame(width: 2) }
                    .padding(.top, 2)
                    .accessibilityElement(children: .contain)
                    .accessibilityIdentifier("board-line-said-\(line.entry)")
            }
        }
    }
}
