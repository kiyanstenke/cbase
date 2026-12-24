import XCTest

/// "No … yet" needs the server's answer: a list whose first load failed says why and offers "Try again" in its place, and only the answer
/// makes it empty (Kit/FirstLoad.swift). Counter-test for all: with `unread` always `nil` in `FirstLoad` the empty sentence stands there (red).
final class UnreadListsUITests: CbaseUITestBase {
    private func answer(_ server: String, _ path: String, _ json: Any, status: Int = 200) {
        _ = fixturePost(server + "/fixture/answer", body: ["path": path, "status": status, "json": json])
    }
    private func fails(_ server: String, _ paths: String...) { for path in paths { answer(server, path, ["error": "The server is starting"], status: 503) } }

    /// The reason instead of `empty`, then the answer `json` after "Try again".
    private func check(_ app: XCUIApplication, _ server: String, path: String, json: Any, empty: String, _ name: String,
                       file: StaticString = #filePath, line: UInt = #line) {
        let reason = app.descendants(matching: .any).matching(NSPredicate(format: "identifier == 'unread-reason' AND label CONTAINS 'The server is starting'")).firstMatch
        let sentence = app.staticTexts[empty].firstMatch
        XCTAssertTrue(reason.waitForExistence(timeout: 12), "Nothing says why the list is missing", file: file, line: line)
        XCTAssertFalse(sentence.exists, "The unread list is called empty", file: file, line: line)
        attach(app, "Unread: \(name)")
        answer(server, path, json)
        let again = app.buttons["unread-again"].firstMatch
        XCTAssertTrue(waitUntilHittable(again, timeout: 5), file: file, line: line)
        again.tap()
        XCTAssertTrue(sentence.waitForExistence(timeout: 12), "The answer does not show", file: file, line: line)
        XCTAssertFalse(reason.exists, "The reason stays after the answer", file: file, line: line)
    }

    func testArtifactsOfAChat() throws {
        let server = try requireFixture(), path = "/api/chats/\(Self.fixtureChatId)/artifacts"
        let app = launchApp(server: server, preparation: { self.fails(server, path) })
        try openFirstChat(app)
        XCTAssertTrue(app.descendants(matching: .any)["chat-composer"].waitForExistence(timeout: 25))
        app.buttons["chat-menu"].tap()
        XCTAssertTrue(app.buttons["Artifacts"].waitForExistence(timeout: 8))
        app.buttons["Artifacts"].tap()
        check(app, server, path: path, json: [Any](), empty: "No artifacts yet", "artifacts")
    }

    func testStashesOfARepository() throws {
        let server = try requireFixture()
        let paths = ["/api/workspaces/\(Self.fixtureWorkspaceId)/git/stashes", "/api/projects/\(Self.fixtureProjectId)/git/stashes"]
        let app = launchApp(server: server, preparation: { for p in paths { self.fails(server, p) } })
        try openFirstChat(app)
        let git = app.descendants(matching: .any)["chat-git"]
        XCTAssertTrue(git.waitForExistence(timeout: 25))
        git.tap()
        let menu = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH 'git-repo-menu-'")).firstMatch
        XCTAssertTrue(waitUntilHittable(menu, timeout: 15))
        menu.tap()
        XCTAssertTrue(app.buttons["Stashes …"].waitForExistence(timeout: 5))
        app.buttons["Stashes …"].tap()
        answer(server, paths[0], ["stashes": [Any]()])
        check(app, server, path: paths[1], json: ["stashes": [Any]()], empty: "No stashes", "stashes")
    }

    func testSubagentsOfAWorkspace() throws {
        let server = try requireFixture(), path = "/api/workspaces/\(Self.fixtureWorkspaceId)/agents"
        let app = launchApp(server: server, launchArguments: ["-cbase.mobile.agentenart:\(Self.fixtureWorkspaceId)", "subagents"], preparation: { self.fails(server, path) })
        normalizeToChatsOverview(app)
        openCategory(app, "agents")
        check(app, server, path: path, json: [Any](), empty: "No subagents yet.", "subagents")
    }

    func testGitlabAccounts() throws {
        let server = try requireFixture(), path = "/api/gitlab/accounts"
        let app = launchApp(server: server, preparation: { self.fails(server, path) })
        XCTAssertTrue(app.buttons["overview-new-chat"].waitForExistence(timeout: 25))
        openSettings(app, page: "Integrations")
        let row = app.buttons["integration-gitlab"]
        XCTAssertTrue(waitUntilHittable(row, timeout: 10))
        XCTAssertTrue(waitUntil(timeout: 10) { row.label.contains("The server is starting") }, "The row says \"Loading…\" for ever: \(row.label)")
        row.tap()
        check(app, server, path: path, json: ["accounts": [Any]()], empty: "No GitLab account connected yet.", "GitLab accounts")
    }

    /// Without the folders the chats stand there loose; that is said, and "Try again" brings the folders.
    func testChatFolders() throws {
        let server = try requireFixture(), path = "/api/chat-folders"
        let app = launchApp(server: server, preparation: { self.fails(server, path) })
        normalizeToChatsOverview(app)
        let again = app.buttons["overview-retry"]
        XCTAssertTrue(scrollUntilHittable(app, again, attempts: 12), "Nothing says that the folders are missing")
        XCTAssertTrue(app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS 'The server is starting'")).firstMatch.exists)
        answer(server, path, [["id": "f1", "name": "Quarter", "workspaceId": Self.fixtureWorkspaceId, "position": 0]])
        again.tap()
        XCTAssertTrue(app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS 'Quarter'")).firstMatch.waitForExistence(timeout: 12))
        XCTAssertTrue(waitUntilGone(again, timeout: 5), "The reason stays")
    }
}
