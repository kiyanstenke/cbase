import SwiftUI

/// A message between agents as a card in the timeline — neither a user bubble nor an agent reply, hence a full-width surface.
/// Two directions:
///   - inbound (role `.message`): heading "Message from <from>" (outer loop: "Outer Loop <from>"), below it the text; a reply
///     address `chat:<id>` offers the jump to the sending chat. A delivered report (`kind="report"`): from one child chat the same card
///     with its state as a word in the header; from several one line per child with its state and the jump to its chat. In any other
///     form it is the plain card, an unknown state stays as it came. What the board of the tree has to say (`kind="board"`): "From the
///     board", one row per entry (`BoardMessageLines`). An entry a report names opens on the board of the chat the card stands in.
///   - outgoing (role `.messageOut`): this chat's agent wrote to another chat — "Message to <name>", the text and the jump to
///     the target chat.
/// The readings live in `InboundAgentMessage.swift` (without SwiftUI, so the binding can run them alone); web counterpart:
/// `web/src/components/chat/AgentMessageCard.tsx`.
struct AgentMessageCardView: View {
    @EnvironmentObject private var state: AppState
    var message: InboundAgentMessage? = nil
    var outgoing: OutgoingAgentMessage? = nil
    /// The chat the card stands in: its tree's board is the one a message speaks of.
    var chatId = ""
    @Environment(\.openURL) private var openURL

    private var board: [InboundAgentMessage.BoardLine]? { message?.boardLines }
    private var header: String { outgoing?.header ?? (board == nil ? message?.header : message?.boardHeader) ?? "" }
    private var text: String { outgoing?.text ?? message?.text ?? "" }
    private var target: String? {
        if let outgoing { return outgoing.toChatId.isEmpty ? nil : outgoing.toChatId }
        return message?.senderChatId
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                // Card shape of the timeline (Chat/StatusForm.swift): symbol muted instead of accent.
                Image(systemName: outgoing != nil ? "paperplane" : board != nil ? "note.text" : "text.bubble")
                    .chatFont(.fixed(11), weight: .medium)
                    .foregroundStyle(CbColor.textMuted)
                Text(header)
                    .chatFont(.fixed(12.5), weight: .medium)
                    .foregroundStyle(CbColor.text)
                    .lineLimit(1)
                    .accessibilityIdentifier(outgoing != nil ? "chat-agent-message-out" : "chat-agent-message")
                if let word = ReportWords.word(raw: message?.state) {
                    Text(L(word.word))
                        .chatFont(.fixed(12.5))
                        .foregroundStyle(word.color)
                        .fixedSize()
                        .accessibilityIdentifier("chat-agent-message-state")
                }
                Spacer(minLength: 4)
                if let target {
                    open(target, identifier: outgoing != nil ? "chat-agent-message-out-open" : "chat-agent-message-open")
                } else if let address = message?.address, !address.isEmpty {
                    Text(address)
                        .chatFont(.fixed(11))
                        .foregroundStyle(CbColor.textMuted)
                        .lineLimit(1)
                        .truncationMode(.middle)
                }
            }
            if let board {
                BoardMessageLines(lines: board, open: { state.openBoard(of: chatId, entry: $0) }, report: report)
            } else if let lines = message?.reportLines {
                ForEach(Array(lines.enumerated()), id: \.offset) { i, line in
                    if i > 0 { Divider() }
                    report(line)
                }
            } else {
                content
            }
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(CbColor.elevated, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        .environment(\.openURL, OpenURLAction { url in
            if let entry = BoardLinks.entry(of: url) { state.openBoard(of: chatId, entry: entry) } else { openURL(url) }
            return .handled
        })
    }

    private func report(_ line: InboundAgentMessage.ReportLine) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            Text(words(line))
                .chatFont(.subheadline)
                .foregroundStyle(CbColor.text)
                .frame(maxWidth: .infinity, alignment: .leading)
            if let id = line.chatId { open(id, identifier: "chat-agent-message-line-\(id)") }
        }
    }

    /// A line of a report with its state word in the language of the app; a word it does not know stays as it came.
    private func words(_ line: InboundAgentMessage.ReportLine) -> AttributedString {
        let known = ReportWords.word(raw: line.state)
        var state = AttributedString(known.map { L($0.word) } ?? line.state)
        state.foregroundColor = known?.color
        return AttributedString(line.before) + state + BoardLinks.linked(AttributedString(line.text))
    }

    private func open(_ chatId: String, identifier: String) -> some View {
        Button {
            Task { await state.openOtherChat(chatId) }
        } label: {
            Text(L("Open chat"))
                .chatFont(.fixed(11.5), weight: .medium)
        }
        .buttonStyle(.borderless)
        .accessibilityIdentifier(identifier)
    }

    private var content: some View {
        // TWO specs with the same size, and that is mandatory — the same pairing as for the info row in the timeline
        // (`ChatComponents.swift`, where the full rationale is): the first picks the card's font, the second reaches the
        // paragraph drawn as UIKit text.
        MarkdownView(source: text)
            .chatFont(.subheadline)
            .environment(\.chatMarkdownBaseSize, 15)
            .environment(\.chatOutputPaths, message?.kind == InboundAgentMessage.reportKind ? ChatPaths(entries: true) : nil)
    }
}

extension AppState {
    /// Open another coding chat by id, in its own workspace and project (otherwise the chat list would not find it) — the jump of
    /// the agent message card and of the notification center. Without an answer from the server the chat opens in the current scope.
    func openOtherChat(_ chatId: String) async {
        guard !chatId.isEmpty else { return }
        guard let client, let chat: Chat = try? await client.get("/api/chats/\(chatId)") else {
            openChat(chatId)
            return
        }
        await openCodingChat(chatId, workspaceId: chat.workspaceId, projectId: chat.projectId ?? "")
    }
}
