import Foundation

extension ChatTreeMember: ChatTreeNode {}

/// The tree of the open chat for the section "Child chats" of the agenda sheet, the iOS side of `web/src/components/chat/chatFamily.ts`.
///
/// Only a chat with a family is asked for: its own row names a parent, or a chat of the list names it as one. For every other chat there
/// is no request and no section. The answer still decides: a tree of one is no family, and an older server (404) has none.
/// Read again with the chat list (`ChatFamilyReader`). Driven by `web/test/chat-children-ios.test.mjs` without the views.
@MainActor
final class ChatFamily: ObservableObject {
    @Published private(set) var members: [ChatTreeMember] = []
    /// Not read is not "no child chats": the reason stands in the rows' place.
    @Published private(set) var first = FirstLoad()
    /// Why the last reading failed, with the rows of an earlier one still standing.
    @Published private(set) var stale = ""
    @Published private(set) var asked = false

    private var inFlight: Task<Void, Never>?
    private var again = false

    static func has(_ chat: Chat, in chats: [Chat]) -> Bool {
        // The child chat of a graph workflow names a parent, too, and stands in no tree.
        let own = chats.first { $0.id == chat.id } ?? chat
        return (own.parentChatId ?? "") != "" && !own.instancePinned || chats.contains { $0.parentChatId == chat.id }
    }

    /// Whether the sheet has the section: a tree of more than one, or one that is not read (yet).
    var shown: Bool { asked && (first.unread != nil || members.count > 1) }

    /// `family`: whether the chat has one. Several causes at once are one reading; one that comes meanwhile is made up for.
    func read(_ chatId: String, family: Bool, client: APIClient) async {
        asked = family
        guard family else { return }
        again = true
        if let inFlight { return await inFlight.value }
        let task = Task {
            while again {
                again = false
                await fetch(chatId, client: client)
            }
            inFlight = nil
        }
        inFlight = task
        await task.value
    }

    private func fetch(_ chatId: String, client: APIClient) async {
        first.begin()
        do {
            let answer: ChatTreeAnswer = try await client.get("/api/chats/\(chatId)/tree")
            members = answer.members
        } catch let e as APIError where e.status == 404 {
            members = []
        } catch {
            stale = first.failed(error) ?? ""
            return
        }
        first.read()
        stale = ""
    }

    /// The role as it was stored, before the next reading brings it.
    func tookRole(_ role: String, of chatId: String) {
        guard let i = members.firstIndex(where: { $0.id == chatId }) else { return }
        members[i].role = role
    }
}
