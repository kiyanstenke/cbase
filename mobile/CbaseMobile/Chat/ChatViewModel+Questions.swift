import Foundation

extension ChatViewModel {

    // ── Questions with a choice card (cbase_ask) ──────────────────────────────
    // An open card is only tappable as long as the user has not written anything else
    // — the server computes the same rule from the history (openAskOf). Otherwise skipped
    // cards would stay tappable forever and the server would reject the answer later.
    func closeOpenAsks() { // internal, for extensions
        for index in timeline.indices where timeline[index].role == .ask {
            if timeline[index].ask?.answerable == true { timeline[index].ask?.answerable = false }
        }
    }

    /// Does a running workflow hold the step at an open card? Then an interjection by the user does NOT
    /// invalidate it (server side: openAskOf) — it must stay tappable,
    /// or the run waits for an answer nobody can give any more.
    private var askHeldByRun: Bool {
        workflowRun?.status == "running" || workflowRun?.status == "waiting"
    }

    func closeOpenAsksOnUserText() { // internal, for extensions
        if askHeldByRun { return }
        closeOpenAsks()
    }

    /// Which card is still open says the server with every `connected` (`openAsk`): the loaded rows do not tell whether a workflow runs
    /// whose start lies before them. One being answered here stays as it is. The same rule as the web (`withOpenAsk`, chatBubbles.ts).
    func takeOverOpenAsk(_ open: String) { // internal, for extensions
        for index in timeline.indices {
            guard let ask = timeline[index].ask, ask.answers == nil, !ask.resolved, ask.answerable != (ask.requestId == open) else { continue }
            timeline[index].ask?.answerable = ask.requestId == open
        }
    }

    func pushAsk(requestId: String, questions: [AskQuestion]) { // internal, for extensions
        // A still-running assistant block is closed: following text starts a
        // new bubble instead of mutating into the card.
        if let last = timeline.indices.last, timeline[last].role == .assistant, timeline[last].streaming {
            if timeline[last].blocks.isEmpty { timeline.remove(at: last) }
            else { timeline[last].streaming = false }
        }
        streamOpen = false
        streamingText = false
        guard !timeline.contains(where: { $0.ask?.requestId == requestId }) else { return }
        closeOpenAsks()
        timeline.append(TimelineItem(role: .ask, ask: AskCardState(requestId: requestId, questions: questions, answers: nil, answerable: true)))
    }

    /// Append a capture card — same mechanics as pushAsk: the running assistant bubble
    /// is closed, following text starts a new one (live order = persisted order).
    func pushCapture(_ capture: CaptureState) { // internal, for extensions
        guard !capture.captureId.isEmpty else { return }
        if let last = timeline.indices.last, timeline[last].role == .assistant, timeline[last].streaming {
            if timeline[last].blocks.isEmpty { timeline.remove(at: last) }
            else { timeline[last].streaming = false }
        }
        streamOpen = false
        streamingText = false
        guard !timeline.contains(where: { $0.capture?.captureId == capture.captureId }) else { return }
        timeline.append(TimelineItem(role: .capture, capture: capture))
    }

    /// Append an approval card — same mechanics as pushAsk: the running assistant bubble is
    /// closed, following text starts a new one. Open question cards stay as they are:
    /// an approval is not a user message.
    func pushApproval(_ card: ApprovalCardState) { // internal, for extensions
        guard !card.requestId.isEmpty else { return }
        if let last = timeline.indices.last, timeline[last].role == .assistant, timeline[last].streaming {
            if timeline[last].blocks.isEmpty { timeline.remove(at: last) }
            else { timeline[last].streaming = false }
        }
        streamOpen = false
        streamingText = false
        guard !timeline.contains(where: { $0.approval?.requestId == card.requestId }) else { return }
        timeline.append(TimelineItem(role: .approval, approval: card))
    }

    func markApprovalDecided(requestId: String, ruling: ApprovalRuling?) { // internal, for extensions
        for index in timeline.indices where timeline[index].approval?.requestId == requestId {
            timeline[index].approval?.open = false
            if let ruling { timeline[index].approval?.ruling = ruling }
        }
    }

    /// Decision on an approval card: allow (optionally with changed parameters) or reject
    /// with a reason. Closed optimistically; if the call fails, the card reopens.
    func decideApproval(requestId: String, allow: Bool, reason: String = "", updatedInput: JSONValue? = nil) async {
        struct Body: Encodable {
            let requestId: String
            let behavior: String
            let message: String?
            let updatedInput: JSONValue?
        }
        guard let index = timeline.firstIndex(where: { $0.approval?.requestId == requestId }) else { return }
        let prior = timeline[index].approval
        var optimistic = ApprovalRuling(json: .object([:]))
        optimistic.behavior = allow ? "allow" : "deny"
        optimistic.reason = reason
        optimistic.origin = "user"
        optimistic.updatedInput = allow ? (updatedInput ?? prior?.input) : nil
        optimistic.at = Date().timeIntervalSince1970 * 1000
        markApprovalDecided(requestId: requestId, ruling: optimistic)
        do {
            let _: OKResponse = try await client.post(
                "/api/chats/\(chat.id)/permission-decision",
                body: Body(
                    requestId: requestId,
                    behavior: allow ? "allow" : "deny",
                    message: reason.isEmpty ? nil : reason,
                    updatedInput: allow ? updatedInput : nil
                )
            )
        } catch {
            // Another ruling than the one put there above is the server's: it stays.
            for i in timeline.indices where timeline[i].approval?.requestId == requestId && timeline[i].approval?.ruling == optimistic {
                timeline[i].approval = prior
            }
            addError(error.localizedDescription)
        }
    }

    /// `resolved`: the server says so.
    func markAskAnswered(requestId: String, answers: [AskAnswer], resolved: Bool = false) { // internal, for extensions
        for index in timeline.indices where timeline[index].ask?.requestId == requestId {
            if resolved { timeline[index].ask?.resolved = true }
            timeline[index].ask?.answers = answers
            timeline[index].ask?.answerable = false
        }
    }

    /// Submit the selection. The card is answered at once, before the call and not inside its task: a second tap before the next drawing
    /// finds it answered. Only here, the card itself remembers nothing: if the call fails, it is usable again with the choice kept, unless
    /// the server has the answer all the same (`ask_resolved` came, or 409: the question is no longer open).
    /// The server delivers it as an ordinary user message: if a
    /// turn is still running it is queued/injected, otherwise it starts a new run.
    func answerAsk(requestId: String, answers: [AskAnswer]) {
        struct AnswerBody: Encodable {
            let selected: [String]
            let text: String
        }
        struct Body: Encodable {
            let requestId: String
            let answers: [AnswerBody]
        }
        guard timeline.contains(where: { $0.ask?.requestId == requestId && $0.ask?.answerable == true }) else { return }
        markAskAnswered(requestId: requestId, answers: answers)
        Task {
            do {
                let _: APIMessageResponse = try await client.post(
                    "/api/chats/\(chat.id)/ask-answer",
                    body: Body(requestId: requestId, answers: answers.map { AnswerBody(selected: $0.selected, text: $0.text) })
                )
            } catch {
                if (error as? APIError)?.status != 409 {
                    for index in timeline.indices where timeline[index].ask?.requestId == requestId && timeline[index].ask?.resolved != true {
                        timeline[index].ask?.answers = nil
                        timeline[index].ask?.answerable = true
                    }
                }
                addError(error.localizedDescription)
            }
        }
    }

    /// On a rejection `reason` goes to the MODEL (otherwise "rejected" cannot be told apart
    /// from "broken"), `remember` stores the approval permanently — both as on the desktop.
    func decidePermission(_ request: PermissionRequest, allow: Bool, reason: String = "", remember: String = "") async {
        struct Body: Encodable {
            let requestId: String
            let behavior: String
            let message: String?
            let remember: String?
        }
        decidingRequests.insert(request.requestId)
        defer { decidingRequests.remove(request.requestId) }
        do {
            let response: OKResponse = try await client.post(
                "/api/chats/\(chat.id)/permission-decision",
                body: Body(
                    requestId: request.requestId,
                    behavior: allow ? "allow" : "deny",
                    message: reason.isEmpty ? nil : reason,
                    remember: remember.isEmpty ? nil : remember
                )
            )
            permissionRequests.removeAll { $0.requestId == request.requestId }
            // `ok: false`: the request was no longer open, this decision reached nobody. What was decided instead stands in the rows.
            if response.ok == false { historyAfterInstanceSwitch() }
        } catch {
            // Not said whether it arrived. If the server still holds the request, the card is back with its buttons.
            addError(error.localizedDescription)
        }
    }

    /// The whole input of an approval that `connected` brought shortened: its card allows nothing before that.
    func showPermission(_ request: PermissionRequest) async {
        do {
            let json: JSONValue = try await client.get("/api/chats/\(chat.id)/permission-request/\(request.requestId)")
            guard let whole = PermissionRequest(json: json) else { return }
            permissionRequests = permissionRequests.map { $0.requestId == whole.requestId ? whole : $0 }
        } catch {
            addError(error.localizedDescription)
        }
    }
}
