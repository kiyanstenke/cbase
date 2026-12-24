import XCTest

/// Chats an agent started below another one: what they reported, on their row in the chat list, in the section "Child chats" of the agenda
/// sheet and on the cards in the history; the role of the open chat; the notice when chats keep waking each other. The rules without the
/// views (which report shows a sign, the words, when the tree is read): `web/test/chat-children-ios.test.mjs`.
///
/// Counter-tests (shown red, reverted): `openAfterSheet` not set in `ChatView` (the tap closes the sheet and stays in the chat); the
/// `unread` branch of `ChatTreeSection` left out (no reason, no "Try again"); `ChatRoleSheet` closing after a refusal (the text is gone).
final class ChildChatsUITests: CbaseUITestBase {
    private let notes = "20000000-0000-4000-8000-000000000002"
    private let payment = "20000000-0000-4000-8000-000000000003"

    private func element(_ app: XCUIApplication, _ id: String) -> XCUIElement { app.descendants(matching: .any)[id].firstMatch }
    private func answer(_ server: String, _ method: String, _ path: String, _ words: String, times: Int) {
        XCTAssertNotNil(fixturePost(server + "/fixture/answer", body: ["method": method, "path": path, "status": 503, "json": ["error": words], "times": times]))
    }
    private func seen(_ server: String, _ request: String) -> Int {
        (fixtureJSON(server + "/fixture/answer")?["seen"] as? [String: Any])?[request] as? Int ?? 0
    }
    private func openAgenda(_ app: XCUIApplication) {
        XCTAssertTrue(app.buttons["chat-agenda"].waitForExistence(timeout: 20), "The header button \"Agenda\" is missing")
        app.buttons["chat-agenda"].tap()
        XCTAssertTrue(app.navigationBars["Agenda"].waitForExistence(timeout: 10), "The sheet did not open")
    }

    /// The sign on both rows, the tree with order, states and the whole text, and the way to a chat. In the dark, so both schemes are seen.
    func testChildChatsShowWhatTheyReportedAndLeadToTheirChat() throws {
        let server = try requireFixture()
        let app = launchApp(server: server, launchArguments: ["-cbase.mobile.theme", "dark"], preparation: {
            XCTAssertNotNil(self.fixturePost(server + "/fixture/family", body: ["on": true]))
        })
        normalizeToChatsOverview(app)
        let row = app.buttons["overview-chat-\(payment)"].firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: 25), "The child chat is missing in the list")
        XCTAssertTrue(row.label.contains("Blocked: The key for the payment provider is missing."), "The row does not say what the chat reported: \(row.label)")
        XCTAssertTrue(app.buttons["overview-chat-\(notes)"].firstMatch.label.contains("Done: The notes are complete"))
        attach(app, "Child chats: signs in the list")

        app.buttons["overview-chat-\(Self.fixtureChatId)"].firstMatch.tap()
        openAgenda(app)
        let first = app.buttons["chat-tree-member-\(notes)"], second = app.buttons["chat-tree-member-\(payment)"]
        XCTAssertTrue(first.waitForExistence(timeout: 10), "The section is missing")
        XCTAssertTrue(app.buttons["chat-tree-member-\(Self.fixtureChatId)"].isSelected, "The open chat is not marked")
        XCTAssertFalse(first.isSelected)
        XCTAssertTrue(first.label.contains("Done"), first.label)
        XCTAssertTrue(second.label.contains("Blocked"), second.label)
        XCTAssertGreaterThan(first.frame.minX, app.buttons["chat-tree-member-\(Self.fixtureChatId)"].frame.minX, "A child is not indented")
        XCTAssertFalse(app.buttons["chat-tree-more-\(payment)"].exists, "A short text offers \"Show more\"")
        attach(app, "Child chats: the section")

        let more = app.buttons["chat-tree-more-\(notes)"]
        pullUp(app)
        XCTAssertTrue(roleInSheet(app, more), "\"Show more\" is not reachable")
        more.tap()
        let text = element(app, "chat-tree-report-\(notes)")
        XCTAssertTrue(text.waitForExistence(timeout: 5), "The whole text did not come")
        XCTAssertTrue(text.label.hasSuffix("everything was read again."), text.label)
        XCTAssertEqual(element(app, "chat-tree-refs-\(notes)").label, "docs/notes.md")
        attach(app, "Child chats: the whole report")

        XCTAssertTrue(roleInSheet(app, second), "The second child chat is not reachable")
        second.tap()
        XCTAssertTrue(waitUntil(timeout: 20) { !app.navigationBars["Agenda"].exists && app.staticTexts["chat-title"].label == "Zahlungs-Bug im Checkout" },
                      "The tap did not open the chat")
    }

    /// A tree that could not be read says so; the role keeps what was typed when the server refuses it.
    func testTreeAndRoleSayWhatFailed() throws {
        let server = try requireFixture()
        let chat = "/api/chats/\(Self.fixtureChatId)"
        let app = launchApp(server: server, preparation: {
            XCTAssertNotNil(self.fixturePost(server + "/fixture/family", body: ["on": true]))
            self.answer(server, "GET", chat + "/tree", "The server is starting", times: 1000)
        })
        normalizeToChatsOverview(app)
        XCTAssertTrue(app.buttons["overview-chat-\(Self.fixtureChatId)"].firstMatch.waitForExistence(timeout: 25))
        app.buttons["overview-chat-\(Self.fixtureChatId)"].firstMatch.tap()
        openAgenda(app)
        let reason = element(app, "unread-reason")
        XCTAssertTrue(reason.waitForExistence(timeout: 10), "Nothing says why the chats are missing")
        XCTAssertTrue(reason.label.contains("The server is starting"), reason.label)
        attach(app, "Child chats: not read")
        XCTAssertNotNil(fixturePost(server + "/fixture/answer", body: ["path": chat + "/tree", "status": 200, "json": tree(role: "")]))
        XCTAssertTrue(roleInSheet(app, app.buttons["unread-again"].firstMatch))
        app.buttons["unread-again"].firstMatch.tap()
        XCTAssertTrue(app.buttons["chat-tree-member-\(notes)"].waitForExistence(timeout: 10), "\"Try again\" brought no rows")

        pullUp(app)
        let add = app.buttons["chat-role-edit"]
        XCTAssertTrue(roleInSheet(app, add), "\"Add role\" is missing")
        XCTAssertEqual(add.label, "Add role")
        add.tap()
        let field = element(app, "chat-role-field")
        XCTAssertTrue(field.waitForExistence(timeout: 10), "The form did not open")
        attach(app, "Role: empty form")
        field.tap()
        field.typeText("You only review.")
        answer(server, "PATCH", chat, "The container is restarting", times: 1)
        app.buttons["chat-role-save"].tap()
        let refused = element(app, "chat-role-error")
        XCTAssertTrue(refused.waitForExistence(timeout: 10), "Nothing says that the role was not saved")
        XCTAssertTrue(refused.label.contains("The role was not saved: The container is restarting"), refused.label)
        XCTAssertEqual(field.value as? String, "You only review.", "What was typed is gone")
        attach(app, "Role: refused")

        XCTAssertNotNil(fixturePost(server + "/fixture/answer", body: ["path": chat + "/tree", "status": 200, "json": tree(role: "You only review.")]))
        app.buttons["chat-role-save"].tap()
        let stored = element(app, "chat-role-text")
        XCTAssertTrue(stored.waitForExistence(timeout: 10), "The stored role is not shown")
        XCTAssertEqual(stored.label, "You only review.")
        XCTAssertEqual((fixtureJSON(server + "/fixture/state")?["lastChatPatch"] as? [String: Any])?["role"] as? String, "You only review.")
        attach(app, "Role: stored")
    }
    /// At half height the search field floats over the lower rows and takes their taps, although they count as hittable.
    private func pullUp(_ app: XCUIApplication) {
        app.navigationBars["Agenda"].coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).press(
            forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.1)))
        XCTAssertTrue(waitUntil(timeout: 5) { app.navigationBars["Agenda"].frame.minY < app.frame.height / 4 }, "The sheet did not come up")
    }
    private func tree(role: String) -> [String: Any] {
        let member = { (id: String, title: String, parent: Any, role: String) -> [String: Any] in
            ["id": id, "title": title, "parentChatId": parent, "state": "idle", "report": NSNull(), "role": role, "archived": false]
        }
        return ["rootId": Self.fixtureChatId, "members": [
            member(Self.fixtureChatId, "Queue-Test", NSNull(), role), member(notes, "Architektur-Notizen", Self.fixtureChatId, ""),
        ]]
    }

    /// The two forms of a delivered report; and a chat without a family is not even asked for its tree.
    func testReportCardsAndAChatWithoutAFamily() throws {
        let server = try requireFixture()
        let app = launchApp(server: server, preparation: {
            XCTAssertNotNil(self.fixturePost(server + "/fixture/message-out", body: ["reports": true]))
        })
        defer { _ = fixturePost(server + "/fixture/message-out", body: ["off": true]) }
        try openFirstChat(app)
        let line = app.buttons["chat-agent-message-line-\(notes)"].firstMatch
        XCTAssertTrue(line.waitForExistence(timeout: 25), "The report of several child chats is not taken apart")
        XCTAssertEqual(element(app, "chat-agent-message-state").label, "Blocked")
        XCTAssertTrue(app.staticTexts["\"Architektur-Notizen\" — Done: The notes are complete. · References: docs/notes.md"].exists, "The line of a child lost its text or its state")
        XCTAssertTrue(app.staticTexts["\"Zahlungs-Bug im Checkout\" — No report: It has stopped working. It gave no final answer."].exists, "A child that stopped without a report is not named so")
        attach(app, "Report cards")
        openAgenda(app)
        XCTAssertTrue(element(app, "chat-agenda-empty").waitForExistence(timeout: 10))
        XCTAssertFalse(app.staticTexts["Child chats"].exists, "A chat without a family has the section")
        XCTAssertEqual(seen(server, "GET /api/chats/\(Self.fixtureChatId)/tree"), 0, "Asked for the tree of a chat without a family")
        app.buttons["chat-agenda-close"].tap()
        XCTAssertTrue(waitUntilHittable(line, timeout: 10))
        line.tap()
        XCTAssertTrue(waitUntil(timeout: 20) { app.staticTexts["chat-title"].label == "Architektur-Notizen" }, "The line does not lead to its chat")
    }

    /// The setting: a number from 0 to 500, a refused one goes back to what the server holds.
    func testWakeNoticeIsSetAndARefusedNumberGoesBack() throws {
        let server = try requireFixture()
        let stored = { self.fixtureJSON(server + "/api/tree-wake-notice")?["treeWakeNotice"] as? Int }
        let app = launchApp(server: server)
        XCTAssertTrue(app.buttons["overview-new-chat"].waitForExistence(timeout: 25))
        openSettings(app, page: "Chats")
        let field = app.textFields["tree-wake-notice"]
        XCTAssertTrue(field.waitForExistence(timeout: 10), "The number is missing")
        XCTAssertEqual(field.value as? String, "30")
        attach(app, "Settings: chats")
        let enter = { (text: String) in
            // At the right edge: the cursor stands behind the last digit.
            field.coordinate(withNormalizedOffset: CGVector(dx: 0.97, dy: 0.5)).tap()
            field.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 3) + text)
            XCTAssertEqual(field.value as? String, text)
            XCTAssertEqual(app.toolbars.buttons.matching(NSPredicate(format: "label == 'Done'")).count, 1, "One \"Done\" over the keyboard for the whole page")
            app.toolbars.buttons["Done"].firstMatch.tap()
        }
        enter("501")
        XCTAssertTrue(element(app, "tree-wake-notice-refused").waitForExistence(timeout: 5), "A number out of range is taken")
        XCTAssertEqual(stored(), 30)
        enter("0")
        XCTAssertTrue(waitUntil(timeout: 10) { stored() == 0 }, "0 = off is a value")
        XCTAssertFalse(element(app, "tree-wake-notice-refused").exists)
        answer(server, "PUT", "/api/tree-wake-notice", "The container is restarting", times: 1)
        enter("12")
        XCTAssertTrue(waitUntil(timeout: 10) { self.element(app, "tree-wake-notice-refused").exists && field.value as? String == "0" }, "A refused number stays")
        attach(app, "Settings: refused number")
    }
}
