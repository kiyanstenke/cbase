import XCTest

/// What the tests of the board share: the tree of `mobile/test-fixtures/chat-gateway/routes-board.mjs` (the open chat is the root, both extra chats are
/// its children), the way to the chat and to the sheet.
/// Its look (`LookUITestBase`): `TEST_RUNNER_CBASE_BOARD_LANG`, `…_THEME`, `…_SIZE`.
class BoardUITestBase: LookUITestBase {
    override var family: String { "BOARD" }
    let notes = "20000000-0000-4000-8000-000000000002", payment = "20000000-0000-4000-8000-000000000003"

    func board(_ server: String, _ body: [String: Any]) { XCTAssertNotNil(fixturePost(server + "/fixture/board", body: body), "The fixture refused \(body)") }
    func sent(_ server: String) -> [[String: Any]] { fixtureJSON(server + "/fixture/board")?["sent"] as? [[String: Any]] ?? [] }

    /// `open`: with the root chat on the screen. `more`: what else the fixture needs before the start.
    /// `keepDraft`: a draft of a test before is let through (a value from the launch arguments covers what is stored).
    func launch(_ server: String, _ setup: [String: Any]?, arguments: [String] = [], keepDraft: Bool = false, open: Bool = true, more: @escaping () -> Void = {}) -> XCUIApplication {
        let pins = keepDraft ? [] : ["new", "b1", "b2", "b4", "b4/reply", "b2/reply", "b5", "b7", "b7/1"].flatMap { ["-cbase.mobile.board-draft:\(Self.fixtureChatId)|\($0)", "none"] }
        let app = launchApp(server: server, launchArguments: chosenLook + arguments + pins, preparation: {
            self.board(server, (setup ?? [:]).merging(["language": self.setting("LANG") ?? "en"]) { a, _ in a })
            more()
        })
        if open { openChat(app) }
        return app
    }
    func openChat(_ app: XCUIApplication) {
        normalizeToChatsOverview(app)
        let row = app.buttons["overview-chat-\(Self.fixtureChatId)"].firstMatch
        XCTAssertTrue(row.waitForExistence(timeout: 25), "The chat is missing in the list")
        row.tap()
    }
    /// `whole`: drawn up; half the screen is little for scrolling and typing at once.
    func openBoard(_ app: XCUIApplication, whole: Bool = true) {
        XCTAssertTrue(app.buttons["chat-menu"].waitForExistence(timeout: 20))
        app.buttons["chat-menu"].tap()
        let item = app.buttons["chat-board"]
        XCTAssertTrue(item.waitForExistence(timeout: 10), "The menu has no board")
        item.tap()
        XCTAssertTrue(app.navigationBars["Board"].waitForExistence(timeout: 10), "The sheet did not open")
        if whole { drawUp(app, "Board") }
    }
    /// The sheet with this title, to its whole height.
    func drawUp(_ app: XCUIApplication, _ title: String) {
        let bar = app.navigationBars[title]
        // A swipe while the sheet still comes up is lost.
        for _ in 0..<4 where bar.frame.minY > 250 {
            // By its grabber: with large text a finger on the bar itself shows the enlarged title instead.
            bar.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0)).press(forDuration: 0.02, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.05)), withVelocity: .fast, thenHoldForDuration: 0)
        }
        XCTAssertTrue(waitUntil(timeout: 5) { bar.frame.minY < 250 }, "The sheet cannot be drawn up")
    }
}
