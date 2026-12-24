import XCTest

/// No place of their own: answers of the server that come late, fail or refuse, wherever the app waits for them. The fixture plays them
/// (`POST /fixture/answer`, answers.mjs).
final class LateAnswersUITests: CbaseUITestBase {
    private func push(_ workspace: String, _ chat: String) -> [String: String] { ["workspaceId": workspace, "projectId": "", "chatId": chat] }
    private var fixturePush: [String: String] {
        ["CBASE_OPENED_PUSH": #"{"workspaceId":"\#(Self.fixtureWorkspaceId)","projectId":"","chatId":"\#(Self.fixtureChatId)"}"#]
    }
    private func answer(_ server: String, _ body: [String: Any]) { _ = fixturePost(server + "/fixture/answer", body: body) }
    private func held(_ server: String) -> Int { fixtureJSON(server + "/fixture/answer")?["held"] as? Int ?? 0 }
    private func cookie(_ server: String, _ route: String) -> String? { (fixtureJSON(server + "/fixture/answer")?["cookies"] as? [String: String])?[route] }
    private func chatIsOpen(_ app: XCUIApplication) -> Bool {
        let composer = app.descendants(matching: .any)["chat-composer"].firstMatch
        return composer.exists && composer.isHittable && app.staticTexts["Queue-Test"].firstMatch.isHittable
    }
    private func failure(_ app: XCUIApplication, _ text: String) -> XCUIElement {
        app.descendants(matching: .any).matching(NSPredicate(format: "identifier == 'change-failed' AND label CONTAINS %@", text)).firstMatch
    }

    // ── Opening a chat from outside ────────────────────────────────────────

    // ── Signing out ────────────────────────────────────────────────────────

    // ── Refused changes ────────────────────────────────────────────────────

    /// A service that could not be stopped names the reason, and the list read again right after it and every few seconds leaves it there.
    /// A refused start command stays in its field. Counter-tests: with `error` instead of `told` in `stop` the reason is gone with the next
    /// reading (red); with `dismiss()` before the answer the sheet closes over the refused command (red).
    func testRefusedServiceChangesStayReadable() throws {
        let server = try requireFixture()
        let base = "/api/projects/\(Self.fixtureProjectId)/services"
        let app = launchApp(server: server, preparation: {
            self.answer(server, ["path": base, "json": ["services": [["id": 7, "name": "Shop", "kind": "frontend", "port": 3000, "tech": "Next.js",
                "dir": "shop", "startCommand": "npm run dev", "description": "", "status": ["running": true]]]]])
            self.answer(server, ["method": "POST", "path": base + "/7/stop", "json": ["stopped": false, "error": "Port 3000 belongs to another process."]])
            self.answer(server, ["method": "PATCH", "path": "/api/project-services/7", "status": 500, "json": ["error": "The file is read-only."]])
        })
        normalizeToChatsOverview(app)
        openCategory(app, "projects")
        let project = app.buttons["project-\(Self.fixtureProjectId)"]
        XCTAssertTrue(project.waitForExistence(timeout: 15))
        project.tap()
        let segment = app.buttons["project-services"]
        if segment.waitForExistence(timeout: 10) { segment.tap() }
        let manage = app.buttons.matching(NSPredicate(format: "label CONTAINS 'Manage services'")).firstMatch
        XCTAssertTrue(manage.waitForExistence(timeout: 10))
        XCTAssertTrue(scrollUntilHittable(app, manage))
        manage.tap()
        let stop = app.buttons["service-stop-7"]
        XCTAssertTrue(stop.waitForExistence(timeout: 15))
        stop.tap()
        let reason = failure(app, "Port 3000 belongs to another process.")
        XCTAssertTrue(reason.waitForExistence(timeout: 10), "The reason of the failed stop is missing")
        let readings = fixtureSeen(server, "GET " + base)
        XCTAssertTrue(waitForFixture(timeout: 30) { self.fixtureSeen(server, "GET " + base) >= readings + 2 }, "The list is not read again: this proves nothing")
        XCTAssertTrue(reason.exists, "The next reading of the list took the reason away")
        attach(app, "A service that could not be stopped")

        app.buttons["service-7"].firstMatch.tap()
        let command = app.buttons["service-command-7"]
        XCTAssertTrue(roleInSheet(app, command, attempts: 8), "The start command cannot be edited")
        command.tap()
        let save = app.buttons["Save"].firstMatch
        XCTAssertTrue(save.waitForExistence(timeout: 8))
        let field = app.textFields.matching(NSPredicate(format: "placeholderValue BEGINSWITH 'e.g. task up'")).firstMatch
        XCTAssertTrue(waitUntilHittable(field, timeout: 5), "The field does not show the command")
        clearAndType(field, "npm start")
        save.tap()
        XCTAssertTrue(failure(app, "The file is read-only.").waitForExistence(timeout: 10), "The refused command is not said")
        XCTAssertEqual(field.value as? String, "npm start", "The refused command is gone")
        attach(app, "A refused start command")
    }

    /// Notifications: what could not be cleared stays in the list with the reason, and a list that could not be read is not "empty".
    /// Counter-tests: `events = []` without the guard in `clearAll` (red); `error.isEmpty` missing at "No notifications." (red).
    func testNotificationsThatCouldNotBeClearedOrReadSaySo() throws {
        let server = try requireFixture()
        let app = launchApp(server: server, preparation: {
            _ = self.fixturePost(server + "/fixture/notice", body: ["clear": true])
            _ = self.fixturePost(server + "/fixture/notice", body: ["title": "Build finished"])
            self.answer(server, ["method": "DELETE", "path": "/api/services/events", "status": 503, "json": ["error": "The server is starting"]])
        })
        XCTAssertTrue(app.buttons["overview-new-chat"].waitForExistence(timeout: 25))
        openNotifications(app)
        let clear = app.buttons["Clear all"].firstMatch
        XCTAssertTrue(clear.waitForExistence(timeout: 10))
        clear.tap()
        XCTAssertTrue(failure(app, "The server is starting").waitForExistence(timeout: 10), "The refused clearing is not said")
        XCTAssertTrue(clear.exists, "The list is empty although nothing was cleared")
        attach(app, "Notifications that could not be cleared")

        app.buttons["Done"].firstMatch.tap()
        answer(server, ["path": "/api/services/events", "status": 503, "json": ["error": "The server is starting"]])
        openNotifications(app)
        XCTAssertTrue(app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS 'The server is starting'")).firstMatch.waitForExistence(timeout: 10),
                      "The list that could not be read does not say so")
        XCTAssertFalse(app.staticTexts["No notifications."].exists, "An unread list is shown as empty")
        attach(app, "Notifications that could not be read")
        _ = fixturePost(server + "/fixture/notice", body: ["clear": true])
    }
    private func openNotifications(_ app: XCUIApplication) {
        let bell = app.buttons["drawer-bell"]
        if !bell.exists || !bell.isHittable { swipeLeftAcrossScreen(app) }
        XCTAssertTrue(waitUntilHittable(bell, timeout: 10), "The bell is missing")
        bell.tap()
    }

    // ── Files ──────────────────────────────────────────────────────────────

    private func openArtifacts(_ app: XCUIApplication) throws {
        try openFirstChat(app)
        XCTAssertTrue(app.descendants(matching: .any)["chat-composer"].waitForExistence(timeout: 25))
        app.buttons["chat-menu"].tap()
        XCTAssertTrue(app.buttons["Artifacts"].waitForExistence(timeout: 8))
        app.buttons["Artifacts"].tap()
    }

    /// The preview stands, the download fails: the reason is said above it, and the button is the next try.
    /// Counter-test: without the line in `FileDownload` nothing happens on the tap (red).
    func testAFailedDownloadSaysSoBesideThePreview() throws {
        let server = try requireFixture()
        let download = "/api/chats/\(Self.fixtureChatId)/artifacts/download"
        let app = launchApp(server: server, preparation: {
            self.answer(server, ["path": download, "json": ["text": "fetched"]])
            self.answer(server, ["path": download, "status": 503, "times": 1, "json": ["error": "The server is starting"]])
        })
        try openArtifacts(app)
        XCTAssertTrue(app.buttons["artifact-dir-issues"].waitForExistence(timeout: 20))
        app.buttons["artifact-dir-issues"].tap()
        XCTAssertTrue(app.buttons["artifact-file-01-login.md"].waitForExistence(timeout: 10))
        app.buttons["artifact-file-01-login.md"].tap()
        XCTAssertTrue(app.buttons["artifact-save"].waitForExistence(timeout: 20))
        app.buttons["file-download"].tap()
        let reason = failure(app, "Download failed: The server is starting")
        XCTAssertTrue(reason.waitForExistence(timeout: 10), "The failed download is not said")
        XCTAssertFalse(app.buttons["file-retry"].exists, "\"Try again\" belongs to the preview")
        attach(app, "A failed download beside the preview")
        app.buttons["file-download"].tap()
        XCTAssertTrue(app.buttons["file-share"].waitForExistence(timeout: 10), "The second try does not fetch the file")
        XCTAssertFalse(reason.exists)
    }

    /// An output fetched for sharing, then written by the agent while its page stands open: "Download" again instead of the old file.
    /// Counter-test: without `feed.follow` in `OutputFileView` the page keeps the state it was opened with (red).
    func testAnOutputIsNotSharedInAnOldState() throws {
        let server = try requireFixture()
        let app = launchApp(server: server)
        try openArtifacts(app)
        let entry = app.buttons["outputs-entry-point"]
        XCTAssertTrue(entry.waitForExistence(timeout: 20))
        entry.tap()
        let file = app.buttons["outputs-file-review-31.md"].firstMatch
        XCTAssertTrue(file.waitForExistence(timeout: 15))
        file.tap()
        XCTAssertTrue(app.navigationBars["review-31.md"].waitForExistence(timeout: 15))
        app.buttons["file-download"].tap()
        XCTAssertTrue(app.buttons["file-share"].waitForExistence(timeout: 10))
        attach(app, "An output fetched for sharing")
        answer(server, ["path": "/api/chats/\(Self.fixtureChatId)/outputs", "json": [
            "roots": ["/srv/cbase/outputs/fixture"], "total": 1, "clipped": false, "max": 2000,
            "entries": [["path": "review-31.md", "size": 99_999, "changed": 1_795_900_000_000, "internal": false]],
        ]])
        XCTAssertTrue(app.buttons["file-download"].waitForExistence(timeout: 30), "The old state is still offered for sharing")
        XCTAssertFalse(app.buttons["file-share"].exists)
    }

    // ── The browser ────────────────────────────────────────────────────────

    /// Nobody looks at an app in the background: its stream is closed, and back in front it is there again.
    /// Counter-test: without `scenePhase` in `BrowserPane.onScreen` the server goes on counting a viewer (red).
    func testABrowserInTheBackgroundHasNoViewer() throws {
        let server = try requireFixture()
        let app = launchApp(server: server)
        let viewers = { self.fixtureJSON(server + "/fixture/browser")?["viewers"] as? Int }
        normalizeToChatsOverview(app)
        openCategory(app, "browser")
        XCTAssertTrue(waitForFixture(timeout: 15) { viewers() == 1 })
        XCUIDevice.shared.press(.home)
        XCTAssertTrue(waitForFixture(timeout: 10) { viewers() == 0 }, "The stream goes on in the background")
        app.activate()
        XCTAssertTrue(waitForFixture(timeout: 15) { viewers() == 1 }, "Back in front there is no stream")
    }
}
