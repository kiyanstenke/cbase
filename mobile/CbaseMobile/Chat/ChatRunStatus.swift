import SwiftUI
import UIKit

/// The run display ("Tinkering…" or the wait reason) — its own ROW of the history,
/// directly above the composer.
///
/// It carries NO surface and no border: it is a row of the history like an answer,
/// not a card in it. The sign with its box sits at the EDGE of the history, where the text
/// of every answer begins — word and bracket follow 6 pt behind. The font is that of the tool
/// rows above (`.subheadline`, 15 pt).
///
/// As in Claude Code, the row on the stage of both conversations carries the running tasks:
/// [sign of work] "12s · 5k tokens" [pill "3 running tasks"] "Tinkering…". Which parts show is computed
/// by `RunningTasks.rowsParts` (bound to the web): without running work but with tasks — the wait
/// phase, a background agent after the turn — only the RESTING sign and the pill; it says what
/// is being waited for. The pill's content is in its sheet (`RunningTasksSheet`), which the
/// chat root presents (a cell presents nothing).
///
/// Without `laufende` the wait-phase form stays: there the parts do NOT all sit in one row —
/// label, detail and the hint "you can keep writing" would exceed the width and each wrap on its
/// own. The first row carries label + detail (the detail truncates), the hint sits below. The
/// sign stands centered on the FIRST row (`ChatRowSymbol`).
struct RunIndicator: View {
    let waiting: Bool
    let monitors: [String]
    let agents: [String]
    let tasks: [String]
    let wakeupAt: Date?
    let startedAt: Date?
    let inputTokens: Int
    let outputTokens: Int
    /// The running tasks (`ChatViewModel.runningTasks`) — set on the stage (`nil` is the wait-phase form).
    var runningTasks: RunningTasks.Result? = nil
    /// Is the WORK running (`HistoryState.runRowVisible`)? Without it sign and word rest, the pill stays.
    var running: Bool = true
    /// Tap on the pill (`ChatTimelineStage.onShowTasks`).
    var onPill: (() -> Void)? = nil
    @State private var now = Date()
    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: ChatRowSymbol.gap) {
            // The identifier sits on the BOX and not on what moves in it: the box is what is measured, and it stands still (like
            // `data-run-hex` on the web). At rest it carries the same ink as that of the metrics row (0.75).
            WorkMark(moves: running, share: ChatRowSymbol.markShare)
                .opacity(running ? 1 : 0.75)
                .accessibilityHidden(true)
                .chatRowSymbol(identifier: "chat-run-hex")
            if let runningTasks {
                // Wrap instead of truncate: if the row does not fit in the column (125 % text size,
                // "at least 3 running tasks" with a long time), the word moves to a second row instead of shrinking to "…".
                ViewThatFits(in: .horizontal) {
                    HStack(alignment: .firstTextBaseline, spacing: ChatRowSymbol.gap) { row(runningTasks, withWord: true) }
                    VStack(alignment: .leading, spacing: 4) {
                        HStack(alignment: .firstTextBaseline, spacing: ChatRowSymbol.gap) { row(runningTasks, withWord: false) }
                        if RunningTasks.rowsParts(running: running, time: startedAt != nil, tasks: runningTasks.item.count).contains(.word) {
                            wordText
                        }
                    }
                }
            } else {
                waitPhasesForm
            }
            Spacer(minLength: 0)
        }
        .chatFont(.subheadline)
        // The vertical padding is deliberately exactly that of the user bubble (10 pt, see
        // `UserMessageView`): so the display's text stands as far from the row
        // above as the text of a message. Without it the row stuck to the text above.
        .padding(.vertical, 10)
        // `children: .contain` is mandatory: an identifier on the container REPLACES the
        // identifiers of all children, and the search would find some text inside it instead of
        // the frame (measured: 15 pt instead of the whole row).
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("chat-run-indicator")
        .task {
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 1_000_000_000)
                now = Date()
            }
        }
    }

    /// The row as in Claude Code: time · tokens, pill, word — in the order of `RunningTasks.rowsParts`.
    @ViewBuilder
    private func row(_ t: RunningTasks.Result, withWord: Bool) -> some View {
        let parts = RunningTasks.rowsParts(running: running, time: startedAt != nil, tasks: t.item.count)
        ForEach(parts.filter { $0 != .hex && (withWord || $0 != .word) }, id: \.self) { part in
            switch part {
            case .time:
                if let startedAt {
                    Text(timeText(startedAt))
                        .foregroundStyle(.secondary)
                        .monospacedDigit()
                        .lineLimit(1)
                        .fixedSize()
                        .accessibilityIdentifier("chat-run-time")
                }
            case .pill:
                pill(t)
            case .word:
                wordText
            case .hex:
                EmptyView()
            }
        }
    }

    private var wordText: some View {
        Text(L("Tinkering") + "…")
            .fontWeight(.semibold)
            .foregroundStyle(.tint)
            .lineLimit(1)
            .fixedSize()
    }

    /// "N running tasks" — one button; the sheet is presented by the chat root. Blue background as in Claude Code's
    /// "3 running tasks".
    @ViewBuilder
    private func pill(_ t: RunningTasks.Result) -> some View {
        if let text = RunningTasks.pillsText(t) {
            let word = L(text.key, ["n": text.n])
            Button { onPill?() } label: {
                Text(word)
                    .chatFont(.footnote)
                    .fontWeight(.medium)
                    .foregroundStyle(.tint)
                    .lineLimit(1)
                    .fixedSize()
                    .padding(.horizontal, 8)
                    .padding(.vertical, 2)
                    .background(Capsule().fill(Color.accentColor.opacity(0.15)))
                    .contentShape(Capsule())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(word)
            .accessibilityHint(L("Shows what is running alongside the chat"))
            .accessibilityIdentifier("chat-tasks-pill")
        }
    }

    /// "12s · 5k tokens" — the output, as on the web (the same number as the metrics row below).
    private func timeText(_ start: Date) -> String {
        "\(ChatViewModel.formatDuration(max(0, Int(now.timeIntervalSince(start))))) · \(ChatViewModel.formatTokens(outputTokens)) \(L("tokens"))"
    }

    /// The two-line wait-phase form (without `laufende`).
    private var waitPhasesForm: some View {
            VStack(alignment: .leading, spacing: 2) {
                HStack(alignment: .firstTextBaseline, spacing: 5) {
                    // Wait phase: the main agent is responsive. Open is a monitor, a
                    // background agent, a background command — or a continuation
                    // scheduled by the agent.
                    Text(waiting ? L(waitLabel) : L("Tinkering") + "…")
                        .fontWeight(.semibold)
                        .foregroundStyle(.tint)
                        .fixedSize()
                    if let trailing {
                        Text(trailing)
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                            .truncationMode(.tail)
                    }
                }
                if waiting {
                    Text(L("you can keep typing"))
                        .foregroundStyle(.secondary)
                }
            }
    }

    /// What stands next to the label: in the wait phase, what is waited for; otherwise runtime
    /// and token counter.
    private var trailing: String? {
        if waiting { return waitDetail.map { "— \($0)" } }
        return startedAt.map(status)
    }

    /// Order by informativeness: what is RUNNING right now beats the merely scheduled wakeup.
    private var waitLabel: String {
        if !monitors.isEmpty { return "Monitor running" }
        if !agents.isEmpty { return "Background agent running" }
        if !tasks.isEmpty { return "Background command running" }
        return "Scheduled to continue"
    }

    private var waitDetail: String? {
        // Same ranking as waitLabel — otherwise the description of an agent would stand under "Monitor running".
        // The wake time appears only when nothing else is running.
        let list = !monitors.isEmpty ? monitors : !agents.isEmpty ? agents : tasks
        if !list.isEmpty { return list.first(where: { !$0.isEmpty }) }
        return wakeupAt?.formatted(date: .omitted, time: .shortened)
    }

    private func status(_ start: Date) -> String {
        var values = [ChatViewModel.formatDuration(max(0, Int(now.timeIntervalSince(start))))]
        if inputTokens > 0 { values.append("↑ \(ChatViewModel.formatTokens(inputTokens))") }
        values.append("↓ \(ChatViewModel.formatTokens(outputTokens)) \(L("tokens"))")
        return "(\(values.joined(separator: " · ")))"
    }
}

/// The symbol at the front of the run display and of the metrics row after the run: a square box whose edge length
/// follows the font size of the row — by the SAME computation as `.chatFont(.subheadline)`:
/// the Dynamic Type curve of `.subheadline` (15 pt at category L), also for the app's text size. The box
/// sits at the edge of the history; the sign's side air inside it (`markShare`) is that
/// of a letter — its ink begins where that of the text begins (the box is measured anyway,
/// as on the web: it is reproducible).
///
/// Vertically the box is centered on the FIRST text row next to it: its middle lies as far
/// above the baseline as the middle between ascender and descender of the system font
/// (≈ 0.36 × font size, practically half the cap height). Over the baseline rather than over
/// `.center`, because the wait-phase form has TWO rows — `.center` would put the sign between
/// them.
struct ChatRowSymbol: ViewModifier {
    /// Gap symbol → text, like that of the other symbol rows in the history.
    static let gap: CGFloat = 6
    /// The sign of work in its box: its ink begins 0.09 of the font size inside, where that of a letter begins.
    static let markShare: CGFloat = 0.94
    /// Middle between ascender and descender above the baseline, as a share of the font size.
    static let middleOverBaseline: CGFloat = {
        let font = UIFont.systemFont(ofSize: 100)
        return (font.ascender + font.descender) / 2 / 100
    }()

    @ScaledMetric(relativeTo: .subheadline) private var dynamic: CGFloat = ChatFontStyle.subheadline.base

    /// Identifier of an unrotated element the size of the box — for a symbol that rotates
    /// (whose own frame is the hull of the rotation). `nil`: none.
    var identifier: String?

    func body(content: Content) -> some View {
        let edge = dynamic
        content
            .frame(width: edge, height: edge)
            .overlay {
                if let identifier {
                    Color.clear
                        .accessibilityElement()
                        .accessibilityIdentifier(identifier)
                }
            }
            .alignmentGuide(.firstTextBaseline) { d in
                d[VerticalAlignment.center] + edge * Self.middleOverBaseline
            }
    }
}

extension View {
    /// Box of the sign in run display and metrics row (see `ChatRowSymbol`).
    func chatRowSymbol(identifier: String? = nil) -> some View { modifier(ChatRowSymbol(identifier: identifier)) }
}
