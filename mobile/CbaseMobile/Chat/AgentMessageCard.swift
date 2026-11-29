import SwiftUI

/// A message between agents as a card in the timeline — neither a user bubble nor an agent reply, hence a full-width surface.
/// Two directions:
///   - inbound (role `.message`): heading "Message from <from>" (outer loop: "Outer Loop <from>"), below it the text; a reply
///     address `chat:<id>` offers the jump to the sending chat.
///   - outgoing (role `.messageOut`): this chat's agent wrote to another chat — "Message to <name>", the text and the jump to
///     the target chat.
/// The readings live in `InboundAgentMessage.swift` (without SwiftUI, so the binding can run them alone); web counterpart:
/// `web/src/components/chat/AgentMessageCard.tsx`.
struct AgentMessageCardView: View {
    @EnvironmentObject private var state: AppState
    var message: InboundAgentMessage? = nil
    var outgoing: OutgoingAgentMessage? = nil

    private var header: String { outgoing?.header ?? message?.header ?? "" }
    private var text: String { outgoing?.text ?? message?.text ?? "" }
    private var target: String? {
        if let outgoing { return outgoing.toChatId.isEmpty ? nil : outgoing.toChatId }
        return message?.senderChatId
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                // Card shape of the timeline (Chat/StatusForm.swift): symbol muted instead of accent.
                Image(systemName: outgoing != nil ? "paperplane" : "text.bubble")
                    .chatFont(.fixed(11), weight: .medium)
                    .foregroundStyle(CbColor.textMuted)
                Text(header)
                    .chatFont(.fixed(12.5), weight: .medium)
                    .foregroundStyle(CbColor.text)
                    .lineLimit(1)
                    .accessibilityIdentifier(outgoing != nil ? "chat-agent-message-out" : "chat-agent-message")
                Spacer(minLength: 4)
                if let target {
                    Button {
                        Task { await state.openOtherChat(target) }
                    } label: {
                        Text(L("Open chat"))
                            .chatFont(.fixed(11.5), weight: .medium)
                    }
                    .buttonStyle(.borderless)
                    .accessibilityIdentifier(outgoing != nil ? "chat-agent-message-out-open" : "chat-agent-message-open")
                } else if let address = message?.address, !address.isEmpty {
                    Text(address)
                        .chatFont(.fixed(11))
                        .foregroundStyle(CbColor.textMuted)
                        .lineLimit(1)
                        .truncationMode(.middle)
                }
            }
            // TWO specs with the same size, and that is mandatory — the same pairing as for the info row in the timeline
            // (`ChatComponents.swift`, where the full rationale is): the first picks the card's font, the second reaches the
            // paragraph drawn as UIKit text.
            MarkdownView(source: text)
                .chatFont(.subheadline)
                .environment(\.chatMarkdownBaseSize, 15)
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(CbColor.elevated, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
    }
}

extension AppState {
    /// Open another coding chat by id, in its own workspace and project (otherwise the chat list would not find it) — the jump of
    /// the agent message card. Without an answer from the server the chat opens in the current scope.
    func openOtherChat(_ chatId: String) async {
        guard !chatId.isEmpty else { return }
        guard let client, let chat: Chat = try? await client.get("/api/chats/\(chatId)") else {
            openChat(chatId)
            return
        }
        await openCodingChat(chatId, workspaceId: chat.workspaceId, projectId: chat.projectId ?? "")
    }
}
