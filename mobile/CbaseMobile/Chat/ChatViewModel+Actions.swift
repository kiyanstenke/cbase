// Chat actions of ChatViewModel: rename, pin, move, fork, delete, settings, goal, @-mentions.
import Foundation

extension ChatViewModel {

    func rename(_ title: String) async throws {
        struct Body: Encodable { let title: String }
        let updated: Chat = try await client.patch("/api/chats/\(chat.id)", body: Body(title: title))
        chat = updated
        onChanged()
    }

    func togglePin() async throws {
        struct Body: Encodable { let pinned: Bool }
        let updated: Chat = try await client.patch("/api/chats/\(chat.id)", body: Body(pinned: !chat.pinned))
        chat = updated
        onChanged()
    }

    func move(to projectId: String?) async throws {
        // The workspace is an explicit null: the generated version leaves the key out, and the server would change nothing.
        struct Body: Encodable {
            let projectId: String?
            enum CodingKeys: String, CodingKey { case projectId }
            func encode(to encoder: Encoder) throws {
                var container = encoder.container(keyedBy: CodingKeys.self)
                try container.encode(projectId, forKey: .projectId)
            }
        }
        let updated: Chat = try await client.patch("/api/chats/\(chat.id)", body: Body(projectId: projectId))
        chat = updated
        onChanged()
    }

    func fork() async throws -> Chat {
        let child: Chat = try await client.post("/api/chats/\(chat.id)/fork")
        onChanged()
        return child
    }

    /// The shared delete flow (`ChatDelete`): a chat with child chats answers `.askChildren`, the screen asks and retries with
    /// a choice.
    func delete(children: ChildrenChoice? = nil) async throws -> ChatDelete.Outcome {
        let outcome = try await ChatDelete.send(client, chat: chat.id, children: children)
        if case .deleted = outcome { onChanged() }
        return outcome
    }

    /// Writes what the person changed, and only that: `nil` = left out of the PATCH. The rest of `chat` may be older than the server's
    /// row (another client changed it, no event says so) and would undo that change, so no caller hands it along. Provider and model
    /// belong together: a model without its provider is another one's.
    func updateSettings(
        provider: String? = nil,
        model: String? = nil,
        permissionMode: String? = nil,
        effort: String? = nil,
        /// Ultracode: `true` = on, `false` = off. Independent of the effort level: the level next to it is sent as is, and the switch
        /// never touches it.
        ultracode: Bool? = nil,
        /// The EXPLICIT choice of the level (`/effort <level>`, `/effort ultracode`, the effort picker of the chat sheet).
        /// Goes out with `effortChoice: true` as on the web (`effortChoiceBody`).
        effortChoice: Bool = false
    ) async throws {
        await waitForCreation()
        if isDraft {
            // The draft sends every value in the `POST` (`createChatNow`); until then it only lives here.
            if let provider { chat.provider = provider }
            if let model { chat.model = model }
            if let permissionMode { chat.permissionMode = permissionMode }
            if let effort { chat.effort = effort }
            if let ultracode { chat.ultracode = ultracode }
            return
        }
        // Another provider: ONE server operation as on the web — it summarizes the conversation and sets summary, provider and
        // model together; if it throws, nothing has changed. While it is still running (`pending`), the PATCH below leaves
        // provider and model out: they come with the summary (`compacted` on the stream).
        var switching = false
        if let provider, let model, provider != chat.provider { switching = try await switchProvider(to: provider, model: model) }
        struct Body: Encodable {
            let provider: String?
            let model: String?
            let permissionMode: String?
            /// `nil` is omitted (synthesized `Encodable`): an empty level is a 400 on the server, so a chat on a model without
            /// levels (Haiku) sends none and keeps the current one.
            let effort: String?
            let ultracode: Bool?
            /// `true` only on the explicit path and only next to `effort` or `ultracode` (alone it is a 400 on the server);
            /// otherwise omitted — then only a NEW value counts as an explicit choice on the server.
            let effortChoice: Bool?
        }
        // An empty level is never sent (400). Next to Ultracode it goes out as is (two independent axes).
        let level: String? = effort?.isEmpty == true ? nil : effort
        if permissionMode == nil, level == nil, ultracode == nil, switching || (provider == nil && model == nil) {
            onChanged()
            return
        }
        let updated: Chat = try await client.patch("/api/chats/\(chat.id)", body: Body(
            provider: switching ? nil : provider,
            model: switching ? nil : model,
            permissionMode: permissionMode,
            effort: level,
            ultracode: ultracode,
            effortChoice: effortChoice && (level != nil || ultracode != nil) ? true : nil
        ))
        chat = updated
        contextTokens = updated.contextTokens
        onChanged()
    }

    /// Returns whether the switch is still running on the server.
    private func switchProvider(to provider: String, model: String) async throws -> Bool {
        let response: ProviderSwitchResponse = try await client.post(
            "/api/chats/\(chat.id)/provider-switch", body: ["provider": provider, "model": model], timeout: Self.summaryTimeout
        )
        if response.pending == true {
            compacting = true
            compactPending = true
            return true
        }
        if let switched = response.chat { chat = switched }
        return false
    }

    func setGoal(_ goal: String) async throws {
        await waitForCreation()
        if isDraft {
            // A new or cleared goal is never paused — same rule as on the server (`goal` without `goalPaused` lifts the
            // pause), applied locally because the draft has no server yet.
            chat.goal = goal
            chat.goalPaused = false
            return
        }
        // Take goal AND pause from the response: lifting the pause locally before the PATCH would leave "pursuing goal"
        // on screen if the PATCH failed while the server kept the goal paused.
        struct Body: Encodable { let goal: String }
        let updated: Chat = try await client.patch("/api/chats/\(chat.id)", body: Body(goal: goal))
        chat = updated
        onChanged()
    }

    /// The role in this chat's instructions ("" = none), only a person changes it (`ChatRoleSheet`).
    func setRole(_ role: String) async throws {
        struct Body: Encodable { let role: String }
        let updated: Chat = try await client.patch("/api/chats/\(chat.id)", body: Body(role: role))
        chat = updated
        onChanged()
    }

    /// Trash button of the goal row: like `/goal clear`, but a failure shows in the timeline instead of being swallowed
    /// by a `try?`. Same error line as for the pause.
    func deleteTarget() async {
        do { try await setGoal("") } catch { self.error = error.localizedDescription }
    }

    /// Pause or resume the goal (pause button of the goal row in the composer): `PATCH /api/chats/:id {goalPaused}`.
    /// Optimistic — the row flips at once; if the call fails the old state returns and the error shows in the timeline.
    /// A draft remembers the choice locally and sends it after creation (`createDraftAn`).
    ///
    /// Exception: a 400 on `true` almost always means the goal is gone meanwhile ("achieved" beat the tap; the server
    /// answers that there is nothing to pause). Then no error line — silently reload the chat; the row disappears with
    /// the goal. Detected by the outcome (goal is empty), not by the message text, which is localized. If the goal is
    /// still there it was another 400 and is shown.
    func setGoalPaused(_ paused: Bool) async {
        let prior = chat.goalPaused
        chat.goalPaused = paused
        await waitForCreation()
        if isDraft { return }
        struct Body: Encodable { let goalPaused: Bool }
        do {
            let updated: Chat = try await client.patch("/api/chats/\(chat.id)", body: Body(goalPaused: paused))
            chat = updated
            onChanged()
        } catch let error as APIError where error.status == 400 && paused {
            if let fresh: Chat = try? await client.get("/api/chats/\(chat.id)"),
               fresh.goal.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                chat = fresh
                onChanged()
                return
            }
            chat.goalPaused = prior
            self.error = error.localizedDescription
        } catch {
            chat.goalPaused = prior
            self.error = error.localizedDescription
        }
    }

    func updateMention(for text: String) {
        mentionTask?.cancel()
        guard let query = mentionQuery(in: text) else {
            mentionResults = []
            return
        }
        mentionTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 160_000_000)
            guard let self, !Task.isCancelled else { return }
            do {
                // The chat goes along: one that works in a folder of a connected machine means the files there.
                let chat = self.isDraft ? [] : [URLQueryItem(name: "chat", value: self.chat.id)]
                let response: FileSearchResponse = try await self.client.get(
                    "/api/workspaces/\(self.workspace.id)/file-search",
                    query: [URLQueryItem(name: "q", value: query)] + chat
                )
                guard !Task.isCancelled else { return }
                self.mentionResults = response.results
            } catch {
                self.mentionResults = []
            }
        }
    }

    func insertMention(_ path: String) {
        guard let range = mentionRange(in: input) else { return }
        input.replaceSubrange(range, with: "@\(path) ")
        mentionResults = []
    }
}
