import XCTest

/// "No … yet" needs the server's answer: a list whose first load failed says why and offers "Try again" in its place, and only the answer
/// makes it empty (Kit/FirstLoad.swift). Counter-test for all: with `unread` always `nil` in `FirstLoad` the empty sentence stands there (red).
final class UnreadListsUITests: CbaseUITestBase {
    private func answer(_ server: String, _ path: String, _ json: Any, status: Int = 200) {
        _ = fixturePost(server + "/fixture/answer", body: ["path": path, "status": status, "json": json])
    }
    private func fails(_ server: String, _ paths: String...) { for path in paths { answer(server, path, ["error": "The server is starting"], status: 503) } }

    /// The reason instead of the sentence `empty`, then the answer `json` after "Try again".
    private func check(_ app: XCUIApplication, _ server: String, path: String, json: Any, empty: String, _ name: String,
                       file: StaticString = #filePath, line: UInt = #line) {
        check(app, server, path: path, json: json, then: app.staticTexts[empty].firstMatch, name, file: file, line: line)
    }
    private func check(_ app: XCUIApplication, _ server: String, path: String, json: Any, then sentence: XCUIElement, _ name: String,
                       file: StaticString = #filePath, line: UInt = #line) {
        let reason = app.descendants(matching: .any).matching(NSPredicate(format: "identifier == 'unread-reason' AND label CONTAINS 'Could not be loaded: The server is starting'")).firstMatch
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

    /// The suggestions below the MCP servers: without them there was no sign that any exist.
    func testCatalogOfMcpServers() throws {
        let server = try requireFixture(), path = "/api/mcp-catalog"
        let app = launchApp(server: server, preparation: { self.fails(server, path) })
        normalizeToChatsOverview(app)
        openCategory(app, "mcp")
        check(app, server, path: path, json: [["key": "files", "label": "Files", "description": "Reads files.", "command": "npx"]],
              then: app.buttons["mcp-catalog-files"], "MCP catalog")
    }

    /// The numbers of a workspace are not those of the one before, and that they were not read is said.
    /// Counter-tests: without `overview = nil` in `AppState.place` the numbers of the first stand there (red); without `overviewLoad.failed`
    /// it loads for ever (red).
    func testCategoriesOfAnotherWorkspace() throws {
        let server = try requireFixture(), path = "/api/workspaces/\(Self.fixtureWorkspaceId2)/overview"
        let numbers = { (name: String) -> [String: Any] in ["contextCount": 7, "categories": [["slug": "c", "category": name, "n": 7]]] }
        let app = launchApp(server: server, preparation: {
            _ = self.fixturePost(server + "/fixture/second-workspace", body: ["on": true])
            self.fails(server, path)
            self.answer(server, "/api/workspaces/\(Self.fixtureWorkspaceId)/overview", numbers("First category"))
        })
        normalizeToChatsOverview(app)
        openCategory(app, "context")
        swipeRightAcrossScreen(app)
        XCTAssertTrue(app.staticTexts["First category"].waitForExistence(timeout: 12), "The first workspace shows no category: this proves nothing")
        swipeLeftAcrossScreen(app)
        app.buttons["scope-picker"].tap()
        let second = app.buttons["scope-workspace-\(Self.fixtureWorkspaceId2)"]
        XCTAssertTrue(second.waitForExistence(timeout: 8))
        second.tap()
        XCTAssertTrue(waitForFixture(timeout: 12) { self.fixtureSeen(server, "GET " + path) > 0 })
        openCategory(app, "context")
        swipeRightAcrossScreen(app)
        XCTAssertFalse(app.staticTexts["First category"].exists, "The category of the workspace before")
        check(app, server, path: path, json: numbers("Second category"), then: app.staticTexts["Second category"].firstMatch, "categories")
    }

    /// "0 projects" is a statement, too.
    func testProjectsAndStacks() throws {
        let server = try requireFixture(), path = "/api/projects"
        let app = launchApp(server: server, preparation: { self.fails(server, path); self.answer(server, "/api/project-services", [Any]()) })
        XCTAssertTrue(app.buttons["overview-new-chat"].waitForExistence(timeout: 25))
        selectLocation(app, "apps")
        XCTAssertTrue(app.buttons["unread-again"].waitForExistence(timeout: 15))
        XCTAssertFalse(app.staticTexts["0 projects"].exists, "Projects nobody read are counted")
        check(app, server, path: path, json: [Any](), empty: "No projects yet.", "projects")
    }

    /// The models a workflow can run with, and the global values behind "Default".
    func testModelsAndCompactionOfAWorkflow() throws {
        let server = try requireFixture()
        XCTAssertNotNil(fixturePost(server + "/fixture/workflows", body: [:]))
        let app = launchApp(server: server)
        normalizeToChatsOverview(app)
        openCategory(app, "workflows")
        let row = app.buttons["workflow-50000000-0000-4000-8000-000000000001"]
        XCTAssertTrue(waitUntilHittable(row, timeout: 12))
        row.tap()
        XCTAssertTrue(app.buttons["workflow-meta"].waitForExistence(timeout: 12))
        fails(server, "/api/providers", "/api/autocompact")
        app.buttons["workflow-meta"].tap()
        let context = app.buttons["workflow-settings-context"]
        XCTAssertTrue(waitUntilHittable(context, timeout: 8))
        context.tap()
        let share = app.descendants(matching: .any).matching(identifier: "workflow-autocompact-share").firstMatch
        XCTAssertTrue(share.waitForExistence(timeout: 8))
        XCTAssertFalse("\(share.label) \(share.value ?? "")".contains("off"), "Values nobody read are called off")
        let known = app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS '70 %' OR value CONTAINS '70 %'")).firstMatch
        check(app, server, path: "/api/autocompact", json: ["percent": 70, "maxTokens": 0], then: known, "compaction")
        app.navigationBars.buttons["Workflow"].firstMatch.tap()
        let execution = app.buttons["workflow-settings-execution"]
        XCTAssertTrue(waitUntilHittable(execution, timeout: 8))
        execution.tap()
        XCTAssertTrue(app.buttons["unread-again"].waitForExistence(timeout: 8), "Nothing says that the models are missing")
    }

    /// The chat list in the drawer beside an open chat.
    func testChatsInTheDrawer() throws {
        let server = try requireFixture(), path = "/api/chats"
        let push = #"{"workspaceId":"\#(Self.fixtureWorkspaceId)","projectId":"","chatId":"\#(Self.fixtureChatId)"}"#
        let app = launchApp(server: server, environment: ["CBASE_OPENED_PUSH": push], preparation: { self.fails(server, path) })
        XCTAssertTrue(app.descendants(matching: .any)["chat-composer"].waitForExistence(timeout: 25))
        swipeRightAcrossScreen(app)
        let again = app.buttons["sidebar-retry"]
        XCTAssertTrue(waitUntilHittable(again, timeout: 25), "Nothing says that the chats are missing")
        XCTAssertFalse(app.staticTexts["No chats yet"].exists, "The unread list is called empty")
        attach(app, "Unread: drawer")
        answer(server, path, [Any]())
        again.tap()
        XCTAssertTrue(app.staticTexts["No chats yet"].waitForExistence(timeout: 12))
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
