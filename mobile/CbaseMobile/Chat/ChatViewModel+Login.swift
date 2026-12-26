import Foundation

// The sign-ins agents of this chat wait for. The card is a row of the history and an event of the stream with the same content (Models/LoginModels.swift);
// here both come together, and the open ones whose rows lie before the loaded window are fetched on their own (`GET …/logins`). Everything that has
// to do with a value is in Models/LoginStore.swift, nothing of it comes through this model.

extension ChatViewModel {
    /// A card from the stream, from a list, or in the answer to "Done".
    func show(_ card: LoginCard) {
        logins?.saw(card)
        if timeline.contains(where: { $0.login?.id == card.id }) {
            // In place: the answer that is being written goes on in its bubble.
            timeline.put(card)
        } else if let index = loginsBeforeWindow.firstIndex(where: { $0.id == card.id }) {
            if card.follows(loginsBeforeWindow[index]) { loginsBeforeWindow[index] = card }
        } else if card.open {
            closeOpenBubble()
            timeline.put(card)
        }
    }

    /// The latest state of a card, wherever it stands.
    func loginCard(_ id: String) -> LoginCard? {
        timeline.last { $0.login?.id == id }?.login ?? loginsBeforeWindow.first { $0.id == id }
    }

    /// A row of an older page as it is by now: what came in since stands in no row of that page.
    func current(_ row: TimelineItem) -> TimelineItem {
        guard let card = row.login, let latest = logins?.latest[card.id], latest.follows(card) else { return row }
        var row = row
        row.login = latest
        return row
    }

    var newestOpenLogin: LoginCard? {
        (timeline.compactMap(\.login) + loginsBeforeWindow).filter(\.open).max { $0.updatedAt < $1.updatedAt }
    }

    /// The open cards that are in no loaded row stand at the end of the chat, where somebody sees them, until their page is loaded.
    var loginsOutside: [TimelineItem] {
        loginsBeforeWindow.filter { card in !timeline.contains { $0.login?.id == card.id } }.map { TimelineItem(id: "login-\($0.id)", role: .login, login: $0, at: $0.createdAt) }
    }

    /// After the history is there: what it says about each card, and the open ones it does not have.
    func loadLogins() async {
        for item in timeline { if let card = item.login { logins?.saw(card) } }
        guard !isDraft else { return }
        struct Cards: Decodable { let cards: [JSONValue] }
        // Unheard on purpose: a server from before the card has no such route, and every new connection asks again.
        guard let answer: Cards = try? await client.get("/api/chats/\(chat.id)/logins", timeout: 20) else { return }
        let open = answer.cards.compactMap { LoginCard(json: $0) }
        // Over since, and its last row lies before the window, too.
        loginsBeforeWindow.removeAll { card in !open.contains { $0.id == card.id } }
        for card in open {
            if loginCard(card.id) == nil { loginsBeforeWindow.append(card) }
            show(card)
        }
    }

    func declineLogin(_ card: LoginCard) { Task { await logins?.decline(card) } }

    func finishLogin(_ card: LoginCard) {
        Task { if let now = await logins?.done(card) { show(now) } }
    }

    /// `then`: the browser can be used now.
    func startLoginAnew(_ card: LoginCard, then: @escaping (LoginCard) -> Void) {
        Task {
            guard let now = await logins?.anew(card) else { return }
            show(now)
            if now.open { then(now) }
        }
    }
}
