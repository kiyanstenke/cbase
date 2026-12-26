import XCTest

/// What the tests of the board share: the tree of `mobile/test-fixtures/chat-gateway/routes-board.mjs` (the open chat is the root, both extra chats are
/// its children), the way to the chat and to the sheet, and the app's texts in the language of the run.
///
/// `TEST_RUNNER_CBASE_BOARD_LANG=de`, `TEST_RUNNER_CBASE_BOARD_THEME=dark` and `TEST_RUNNER_CBASE_BOARD_SIZE=<content size category>` run the
/// same cases, with their pictures, in German, in the dark and with large text.
class BoardUITestBase: CbaseUITestBase {
    func setting(_ name: String) -> String? { ProcessInfo.processInfo.environment["CBASE_BOARD_\(name)"].flatMap { $0.isEmpty ? nil : $0 } }
    /// A text of the app in the language of this run, German out of the app's own tables.
    func said(_ key: String, _ values: [String: String] = [:]) -> String {
        var text = String(key.prefix(upTo: key.range(of: "##")?.lowerBound ?? key.endIndex))
        if setting("LANG") == "de" {
            let row = Self.tables.range(of: "\"\(key)\": \"").map { Self.tables[$0.upperBound...].prefix { $0 != "\"" } }
            XCTAssertNotNil(row, "No German for \(key)")
            text = String(row ?? "")
        }
        return values.reduce(text) { $0.replacingOccurrences(of: "{\($1.key)}", with: $1.value) }
    }
    static let tables: String = {
        let kit = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appending(path: "../CbaseMobile/Kit").standardizedFileURL
        let files = (try? FileManager.default.contentsOfDirectory(at: kit, includingPropertiesForKeys: nil)) ?? []
        return files.filter { $0.lastPathComponent.hasPrefix("LocDE") }.compactMap { try? String(contentsOf: $0, encoding: .utf8) }.joined()
    }()

    override func tearDown() {
        if (testRun?.failureCount ?? 0) > 0 { attach(XCUIApplication(), "failed") }
        super.tearDown()
    }

    let notes = "20000000-0000-4000-8000-000000000002", payment = "20000000-0000-4000-8000-000000000003"

    func element(_ app: XCUIApplication, _ id: String) -> XCUIElement { app.descendants(matching: .any)[id].firstMatch }
    func board(_ server: String, _ body: [String: Any]) { XCTAssertNotNil(fixturePost(server + "/fixture/board", body: body), "The fixture refused \(body)") }
    func sent(_ server: String) -> [[String: Any]] { fixtureJSON(server + "/fixture/board")?["sent"] as? [[String: Any]] ?? [] }

    /// `open`: with the root chat on the screen. `more`: what else the fixture needs before the start.
    /// `keepDraft`: a draft of a test before is let through (a value from the launch arguments covers what is stored).
    func launch(_ server: String, _ setup: [String: Any]?, arguments: [String] = [], keepDraft: Bool = false, open: Bool = true, more: @escaping () -> Void = {}) -> XCUIApplication {
        let pins = keepDraft ? [] : ["new", "b1", "b2", "b4", "b4/reply", "b2/reply", "b5", "b7", "b7/1"].flatMap { ["-cbase.mobile.board-draft:\(Self.fixtureChatId)|\($0)", "none"] }
        var chosen: [String] = []
        if let lang = setting("LANG") { chosen += ["-cbase.mobile.lang", lang] }
        if let theme = setting("THEME") { chosen += ["-cbase.mobile.theme", theme] }
        if let size = setting("SIZE") { chosen += ["-UIPreferredContentSizeCategoryName", size] }
        let app = launchApp(server: server, launchArguments: chosen + arguments + pins, preparation: {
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
