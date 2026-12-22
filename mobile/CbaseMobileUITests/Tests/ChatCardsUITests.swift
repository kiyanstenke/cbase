// Chat-card UI tests: the approval card (marker menu, approve, reject) and the agent message cards.
// A class of its own so that `ChatRowsUITests` stays under the 2,000-line guard.
import XCTest

final class ChatCardsUITests: CbaseUITestBase {
    // ── Marker menu on the approval card ──
    // Against the fixture: the card's text value carries the text marker, and its menu offers exactly Reply and Copy — the
    // former third entry "Adjust" is gone. Counter-test: an "Adjust" button back in `ChatSelectionMenuOverlay` => red.
    func testMarkerMenuOnTheApprovalCardOffersReplyAndCopy() throws {
        let server = try requireFixture()
        XCTAssertNotNil(fixturePost(server + "/fixture/approval", body: [:]), "The fixture did not seed an approval")
        defer { _ = fixturePost(server + "/fixture/approval", body: ["off": true]) }

        let app = launchApp(server: server)
        try openFirstChat(app)
        XCTAssertTrue(app.staticTexts["chat-approval-card"].waitForExistence(timeout: 20), "The approval card is missing in the coding chat")
        let value = app.staticTexts["Testsystem steht — bitte morgen abnehmen."]
        XCTAssertTrue(value.waitForExistence(timeout: 10), "The card's text value is missing")

        value.coordinate(withNormalizedOffset: CGVector(dx: 0.05, dy: 0.5)).press(forDuration: 1.0)
        XCTAssertTrue(app.buttons["chat-selection-copy"].waitForExistence(timeout: 5), "The marker menu did not appear")
        XCTAssertTrue(app.buttons["chat-selection-ask"].exists, "The marker menu does not offer 'Reply'")
        XCTAssertFalse(app.buttons["chat-selection-adjust"].exists, "The marker menu still offers 'Adjust'")
        attach(app, "Marker menu on the approval card")
    }

    // ── Decision on the approval card ──
    // A tool with an approval marker waits: "Approve" sends `behavior: allow` to `/permission-decision`, afterwards the card
    // shows the result and no buttons. What arrived is read by `GET /fixture/approval`.
    func testApprovalCardApprove() throws {
        let server = try requireFixture()
        let app = try openApprovalCard(server)
        let approve = app.buttons["chat-approval-approve"]
        XCTAssertTrue(scrollUntilHittable(app, approve), "'Approve' is not reachable on the card")
        attach(app, "Approval card in the coding chat")
        approve.tap()
        XCTAssertTrue(
            waitForFixture(timeout: 10) { approvalDecision(server)?["behavior"] as? String == "allow" },
            "The decision did not reach the server: \(String(describing: approvalDecision(server)))"
        )
        let result = app.descendants(matching: .any)["chat-approval-result"].firstMatch
        XCTAssertTrue(result.waitForExistence(timeout: 10), "The card does not show the decision")
        XCTAssertTrue(["Approved", "Approved"].contains(where: { result.label.contains($0) }), "The result does not say 'Approved': \(result.label)")
        XCTAssertFalse(app.buttons["chat-approval-approve"].exists, "'Approve' is still there after the decision")
        XCTAssertFalse(app.buttons["chat-approval-reject"].exists, "'Reject' is still there after the decision")
        attach(app, "Approval card after approving")
    }

    // "Reject" first opens the field for the reason; submitting sends `behavior: deny` with the reason (it goes to the
    // model); the card names it in the result.
    func testApprovalCardReject() throws {
        let server = try requireFixture()
        let app = try openApprovalCard(server)
        let reject = app.buttons["chat-approval-reject"]
        XCTAssertTrue(scrollUntilHittable(app, reject), "'Reject' is not reachable on the card")
        reject.tap()
        let reason = app.textFields["chat-approval-reason"]
        XCTAssertTrue(reason.waitForExistence(timeout: 5), "'Reject' did not open a field for the reason")
        XCTAssertNil(approvalDecision(server), "The first tap on 'Reject' already sent a decision")
        reason.tap()
        reason.typeText("Only after acceptance\n")
        XCTAssertTrue(
            waitForFixture(timeout: 10) {
                let e = approvalDecision(server)
                return e?["behavior"] as? String == "deny" && e?["reason"] as? String == "Only after acceptance"
            },
            "The rejection did not reach the server this way: \(String(describing: approvalDecision(server)))"
        )
        let result = app.descendants(matching: .any)["chat-approval-result"].firstMatch
        XCTAssertTrue(result.waitForExistence(timeout: 10), "The card does not show the decision")
        XCTAssertTrue(result.label.contains("Only after acceptance"), "The result does not name the reason: \(result.label)")
        XCTAssertFalse(app.buttons["chat-approval-approve"].exists, "'Approve' is still there after the rejection")
        attach(app, "Approval card after rejecting")
    }

    /// Seeds the approval, starts the app in the main chat and waits for the open card with its parameters. Cleaned up
    /// via `addTeardownBlock` (unlike `defer`, it also runs after a failure with `continueAfterFailure = false`).
    private func openApprovalCard(_ server: String) throws -> XCUIApplication {
        XCTAssertNotNil(fixturePost(server + "/fixture/approval", body: [:]), "The fixture did not seed an approval")
        addTeardownBlock { [self] in _ = fixturePost(server + "/fixture/approval", body: ["off": true]) }
        let app = launchApp(server: server)
        try openFirstChat(app)
        XCTAssertTrue(app.staticTexts["chat-approval-card"].waitForExistence(timeout: 20), "The approval card is missing in the coding chat")
        XCTAssertTrue(app.staticTexts["Test Contact A"].waitForExistence(timeout: 5), "The call's parameters are not on the card")
        return app
    }

    private func approvalDecision(_ server: String) -> [String: Any]? {
        fixtureJSON(server + "/fixture/approval")?["decision"] as? [String: Any]
    }

    /// Agent messages between two coding chats: the inbound card ("Message from …") and the SENDER's card (`message_out`,
    /// "Message to …") stand in the history as cards, and the sender's card jumps to the target chat.
    func testAgentMessageCardsShowBothDirectionsAndJump() throws {
        let server = try requireFixture()
        XCTAssertNotNil(fixturePost(server + "/fixture/message-out", body: [:]))
        defer { _ = fixturePost(server + "/fixture/message-out", body: ["off": true]) }

        let app = launchApp(server: server)
        try openFirstChat(app)
        XCTAssertTrue(app.descendants(matching: .any)["chat-composer"].waitForExistence(timeout: 25))
        let outgoing = app.descendants(matching: .any)["chat-agent-message-out"].firstMatch
        XCTAssertTrue(outgoing.waitForExistence(timeout: 20), "The sender's card is missing in the coding chat's history")
        XCTAssertTrue(["Message to Zahlungs-Bug im Checkout", "Nachricht an Zahlungs-Bug im Checkout"].contains(outgoing.label),
                      "The sender's card does not name the target chat: \(outgoing.label)")
        XCTAssertTrue(
            app.staticTexts["Zahlungsfluss geprüft: zwei Stellen offen, Plan liegt bei."].waitForExistence(timeout: 5),
            "The sender's card does not show the text"
        )
        XCTAssertTrue(app.descendants(matching: .any)["chat-agent-message"].firstMatch.waitForExistence(timeout: 10),
                      "The inbound card is missing in the coding chat's history")
        attach(app, "Agent message cards: inbound and sent")

        // Both cards offer the jump to the other coding chat (the inbound one by its reply address `chat:<id>`); the sender's
        // card is tapped.
        XCTAssertTrue(app.buttons["chat-agent-message-open"].firstMatch.waitForExistence(timeout: 5), "The inbound card offers no jump")
        let jump = app.buttons["chat-agent-message-out-open"].firstMatch
        XCTAssertTrue(jump.waitForExistence(timeout: 5), "The sender's card offers no jump")
        XCTAssertTrue(scrollUntilHittable(app, jump), "'Open chat' is not reachable")
        jump.tap()
        XCTAssertTrue(
            waitUntil(timeout: 20) { app.staticTexts["chat-title"].exists && app.staticTexts["chat-title"].label == "Zahlungs-Bug im Checkout" },
            "The jump did not land in the chat 'Zahlungs-Bug im Checkout', header: \(app.staticTexts["chat-title"].exists ? app.staticTexts["chat-title"].label : "—")"
        )
        attach(app, "After the jump: the other coding chat")
    }

    /// The sheet behind the pill shows a running workflow in full — the card of the agents sheet with phases, agents and
    /// stop —, not a short row with "Open". A tap on an agent opens its page in the same sheet, a step the page of its
    /// call; on the way back the card still stands as it was left (a phase unfolded by hand stays open).
    func testRunningTasksShowTheWorkflowCard() throws {
        let server = try requireFixture()
        _ = fixturePost(server + "/fixture/history", body: ["count": 0])
        let app = launchApp(server: server, preparation: {
            XCTAssertNotNil(self.fixturePost(server + "/fixture/dyn-tree", body: ["seed": "running"]), "The fixture did not accept the tree switch")
        })
        try openFirstChat(app)
        let pill = app.buttons["chat-tasks-pill"]
        XCTAssertTrue(pill.waitForExistence(timeout: 20), "The pill of the running workflow is missing")
        pill.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        XCTAssertTrue(app.buttons["chat-tasks-close"].waitForExistence(timeout: 5), "A tap on the pill does not open its sheet")

        let header = app.buttons["chat-dynwf-header-wf_tree0001"]
        XCTAssertTrue(header.waitForExistence(timeout: 10), "The sheet does not carry the workflow's card")
        XCTAssertEqual(header.value as? String, "1/5")
        XCTAssertFalse(app.buttons["chat-task-open"].exists, "The short row with \"Open\" is back")
        XCTAssertFalse(app.buttons["chat-dynwf-header-wf_tree0002"].exists, "A finished run is no running task")
        XCTAssertTrue(app.buttons["chat-dynwf-stop-wf_tree0001"].exists, "The card's stop is missing")
        attach(app, "Running tasks with the workflow card")

        let read = app.descendants(matching: .any).matching(identifier: "chat-dynwf-band").element(boundBy: 0)
        let row = app.buttons["chat-dynwf-agent-wf_tree0001-1"]
        XCTAssertFalse(row.exists, "the finished phase stands closed")
        XCTAssertTrue(scrollUntilHittable(app, read), "the finished phase is not tappable")
        read.tap()
        XCTAssertTrue(row.waitForExistence(timeout: 5), "a tap does not unfold the finished phase")
        XCTAssertTrue(scrollUntilHittable(app, row), "Agent row 1 is not tappable")
        row.tap()
        XCTAssertTrue(app.staticTexts["chat-dynwf-agent-title"].waitForExistence(timeout: 10), "the page of the workflow agent is missing")
        let steps = app.buttons.matching(identifier: "chat-detail-entry")
        XCTAssertTrue(waitUntil(timeout: 10) { steps.count == 3 }, "thinking, tool and text as steps: \(steps.count)")
        XCTAssertTrue(scrollUntilHittable(app, steps.element(boundBy: 1)), "the tool step is not tappable")
        attach(app, "Workflow agent in the running tasks sheet")
        steps.element(boundBy: 1).tap()
        let back = app.buttons["chat-detail-back"]
        XCTAssertTrue(back.waitForExistence(timeout: 10), "the step does not open the page of its call")
        XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "src/app.ts")).firstMatch.exists, "the call page does not show the file")
        back.tap()
        XCTAssertTrue(app.staticTexts["chat-dynwf-agent-title"].waitForExistence(timeout: 10), "back does not lead to the agent")
        app.navigationBars.buttons.element(boundBy: 0).tap()
        XCTAssertTrue(waitUntilHittable(app.buttons["chat-tasks-close"], timeout: 10), "back does not lead to the running tasks")
        XCTAssertTrue(row.exists, "the phase unfolded by hand is closed again")
    }
}
