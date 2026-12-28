import XCTest

/// Several accounts per provider: with one nothing of it is on the page but "Add account"; a second one signs in, is renamed, refused its removal
/// and chosen for the workspace; at a limit one tap goes on with another; the ring drops the value of the account before. The fixture answers
/// like the backend (routes-accounts.mjs, held to the contract by web/test/accounts-binding.test.mjs).
///
/// Sabotage: show the accounts of a workspace always (`several` with `count > 0`) => testWithOneAccountNothingIsNew red; the ring keeps
/// `claude` in `UsageStore.work` => testTheRingFollowsTheWorkspace red; the sign-in asks for `connected` of the provider =>
/// testASecondAccount red. `ProviderSettingsView` without `reread` after a key or a sign-out => testTheOnlyAccount red; without `leave` =>
/// testLeavingDuringASignIn red; `AccountRow.read` keeps `left` => testAnotherKey red; `MobileChatView` without `rereadProviders` =>
/// testTheOpenChatFollows red.
///
/// Every state is attached as a picture. The look (`LookUITestBase`): `TEST_RUNNER_CBASE_ACCOUNTS_LANG`, `…_THEME`, `…_SIZE`.
final class AccountsUITests: LookUITestBase {
    override var family: String { "ACCOUNTS" }
    private let work = "claude-1a2b3c4d"

    private func says(_ server: String, _ body: [String: Any]) { XCTAssertNotNil(fixturePost(server + "/fixture/accounts", body: body)) }
    private func calls(_ server: String, _ method: String) -> [[String: Any]] {
        (fixtureJSON(server + "/fixture/accounts")?["calls"] as? [[String: Any]] ?? []).filter { $0["method"] as? String == method }
    }
    private func launch(_ server: String, _ body: [String: Any] = [:]) -> XCUIApplication {
        let app = launchApp(server: server, launchArguments: chosenLook, preparation: { self.says(server, body) })
        XCTAssertTrue(app.buttons["overview-new-chat"].waitForExistence(timeout: 25))
        return app
    }
    private func openDrawer(_ app: XCUIApplication) {
        swipeLeftAcrossScreen(app)
        XCTAssertTrue(waitUntilHittable(app.buttons["drawer-settings"], timeout: 10), "The right drawer did not open")
    }
    private func openPage(_ app: XCUIApplication, _ page: String) {
        openDrawer(app)
        app.buttons["drawer-settings"].tap()
        XCTAssertTrue(app.navigationBars[said("Settings")].waitForExistence(timeout: 12))
        settingsRow(app, said(page)).tap()
        XCTAssertTrue(app.navigationBars[said(page)].waitForExistence(timeout: 20))
    }
    private func reach(_ app: XCUIApplication, _ element: XCUIElement, _ name: String) {
        XCTAssertTrue(element.waitForExistence(timeout: 10) || scrollUntilHittable(app, element), "\(name) is missing")
        XCTAssertTrue(scrollUntilHittable(app, element, attempts: 12), "\(name) cannot be reached")
    }
    private func deed(_ app: XCUIApplication, _ account: String, _ label: String) {
        let menu = app.buttons["account-menu-\(account)"]
        reach(app, menu, "The menu of \(account)")
        // Under the glass of the header it counts as hittable, and the bar takes the tap.
        if menu.frame.minY < app.navigationBars.firstMatch.frame.maxY { app.collectionViews.firstMatch.swipeDown(velocity: .slow) }
        menu.tap()
        let entry = app.buttons[said(label)].firstMatch
        XCTAssertTrue(waitUntilHittable(entry, timeout: 5), "No “\(label)” in the menu")
        entry.tap()
    }
    private func openWorkspace(_ app: XCUIApplication) {
        openDrawer(app)
        app.buttons["drawer-workspace-settings"].tap()
        XCTAssertTrue(waitUntil(timeout: 10) { self.element(app, "workspace-contents").exists }, "The settings of the workspace did not open")
    }

    func testWithOneAccountNothingIsNew() throws {
        let server = try requireFixture()
        let app = launch(server)
        openWorkspace(app)
        XCTAssertFalse(element(app, "workspace-account-claude").waitForExistence(timeout: 3), "There is nothing to choose")
        attach(app, "workspace with one account")
        app.buttons["workspace-settings-close"].tap()
        closeDrawers(app)
        openPage(app, "Providers")
        reach(app, app.buttons["account-add-claude"], "“Add account”")
        XCTAssertFalse(element(app, "account-claude").exists, "One account is no list")
        attach(app, "providers with one account")
        XCTAssertFalse(app.buttons["account-add-openrouter"].exists, "A second key before the first")
    }

    /// Adding signs in for the new account alone: the first one is connected all the while.
    func testASecondAccount() throws {
        let server = try requireFixture()
        let app = launch(server)
        openPage(app, "Providers")
        reach(app, app.buttons["account-add-claude"], "“Add account”")
        app.buttons["account-add-claude"].tap()
        let cancel = app.buttons["provider-sign-in-cancel"]
        reach(app, cancel, "The sign-in")
        attach(app, "sign-in of a second account")
        let asked = { self.fixtureSeen(server, "GET /api/accounts") }
        let before = asked()
        // Two rounds of the question for its state: the first account's was no answer.
        _ = waitForFixture(timeout: 12) { asked() >= before + 2 || !cancel.exists }
        XCTAssertTrue(cancel.exists, "The sign-in closed although only the first account is connected")
        XCTAssertEqual((calls(server, "POST").last?["body"] as? [String: Any])?["account"] as? String, "claude-00000001")
        says(server, ["connected": ["claude-00000001": true]])
        XCTAssertTrue(waitUntilGone(cancel, timeout: 15), "Connected, and the sign-in is still open")
        reach(app, element(app, "account-claude-00000001"), "The new account")

        // The row grows by what is left; a tap before that would meet a row that is still moving.
        XCTAssertTrue(element(app, "account-left-claude-00000001").waitForExistence(timeout: 10), "What is left of it is missing")
        deed(app, "claude-00000001", "Rename")
        let name = app.textFields["account-name"]
        XCTAssertTrue(name.waitForExistence(timeout: 8))
        clearAndType(name, "Night")
        attach(app, "rename")
        app.buttons["account-do"].firstMatch.tap()
        XCTAssertTrue(waitUntilGone(name, timeout: 10))
        XCTAssertTrue(waitUntil(timeout: 10) { app.staticTexts.containing(NSPredicate(format: "label CONTAINS 'Night'")).firstMatch.exists }, "The new name did not arrive")
        attach(app, "providers with a second account")

        app.buttons["account-add-claude"].tap()
        reach(app, cancel, "The sign-in")
        cancel.tap()
        XCTAssertTrue(waitForFixture(timeout: 12) { self.calls(server, "DELETE").count == 1 }, "The cancelled account stayed")

        // Somebody who is connected already: the server ends it, and the page says under which name. Without the console the card is short again, and
        // the button may lie under the header.
        XCTAssertTrue(scrollUp(app, app.buttons["account-add-claude"]), "“Add account” cannot be reached")
        app.buttons["account-add-claude"].tap()
        reach(app, cancel, "The sign-in")
        says(server, ["twice": "claude-00000003"])
        XCTAssertTrue(waitUntilGone(cancel, timeout: 15), "Refused, and the sign-in is still open")
        let refused = element(app, "sign-in-refused")
        reach(app, refused, "Why it was refused")
        XCTAssertTrue(refused.label.contains("anna@example.com"), refused.label)
        attach(app, "a second sign-in with the same account")
    }

    func testAKeyIsAdded() throws {
        let server = try requireFixture()
        let app = launch(server, ["several": true])
        openPage(app, "Providers")
        reach(app, app.buttons["account-add-openrouter"], "“Add account” of OpenRouter")
        attach(app, "keys of OpenRouter")
        app.buttons["account-add-openrouter"].tap()
        let name = app.textFields["account-name"], key = app.secureTextFields["account-key"], add = app.buttons["account-do"].firstMatch
        XCTAssertTrue(name.waitForExistence(timeout: 8))
        key.tap()
        key.typeText("or-key-2")
        XCTAssertFalse(add.isEnabled, "A key without a name")
        name.tap()
        name.typeText("Lab")
        attach(app, "add a key")
        add.tap()
        XCTAssertTrue(waitUntilGone(name, timeout: 10))
        let body = calls(server, "POST").last?["body"] as? [String: Any]
        XCTAssertEqual([body?["provider"], body?["name"], body?["apiKey"]].map { $0 as? String }, ["openrouter", "Lab", "or-key-2"])
    }

    /// With one account the server tells nobody of a change made here: whether a second one can be added follows all the same.
    func testTheOnlyAccount() throws {
        let server = try requireFixture()
        let app = launch(server)
        openPage(app, "Providers")
        reach(app, app.buttons["account-add-claude"], "“Add account” of Claude")
        app.buttons[said("Disconnect")].firstMatch.tap()
        XCTAssertTrue(waitUntil(timeout: 12) { app.buttons["provider-connect-claude"].exists || app.buttons["provider-connect-codex"].exists }, "Nothing was signed out")
        let out = app.buttons["provider-connect-claude"].exists ? "claude" : "codex"
        XCTAssertTrue(waitUntilGone(app.buttons["account-add-\(out)"], timeout: 10), "A second account before the first")
        attach(app, "the only account signed out")

        let key = app.secureTextFields["openrouter-key"], add = app.buttons["account-add-openrouter"]
        reach(app, key, "The field for the key")
        XCTAssertFalse(add.exists)
        key.tap()
        key.typeText("or-key-1")
        app.buttons["openrouter-key-save"].tap()
        XCTAssertTrue(add.waitForExistence(timeout: 12), "The first key is stored, and no second one can be added")
        attach(app, "the first key stored")
        let remove = app.buttons["openrouter-key-remove"]
        reach(app, remove, "“Remove key”")
        remove.tap()
        XCTAssertTrue(waitUntilGone(add, timeout: 12), "Without a key a second one is offered")
    }

    /// The new key's number cannot be had: then there is none, not that of the key before.
    func testAnotherKey() throws {
        let server = try requireFixture()
        let app = launch(server, ["several": true]), lab = "openrouter-0a1b2c3d"
        openPage(app, "Providers")
        let left = element(app, "account-left-\(lab)")
        reach(app, left, "The credit of the key")
        XCTAssertTrue(left.label.contains("41"), left.label)
        deed(app, lab, "Replace key")
        let key = app.secureTextFields["account-key"]
        XCTAssertTrue(key.waitForExistence(timeout: 8))
        says(server, ["usage": [lab: NSNull()]])
        key.tap()
        key.typeText("or-key-9")
        app.buttons["account-do"].firstMatch.tap()
        XCTAssertTrue(waitUntilGone(key, timeout: 10))
        XCTAssertTrue(waitUntil(timeout: 10) { left.exists && !left.label.contains("41") }, "The number of the key before: \(left.label)")
        attach(app, "another key")
    }

    /// An account created for a sign-in goes with the page. A further one of Codex can ask for a code: no browser comes back to a phone.
    func testLeavingDuringASignIn() throws {
        let server = try requireFixture()
        let app = launch(server)
        openPage(app, "Providers")
        reach(app, app.buttons["account-add-codex"], "“Add account” of Codex")
        app.buttons["account-add-codex"].tap()
        let code = app.buttons["provider-sign-in-code"]
        reach(app, code, "“Use a code instead”")
        attach(app, "sign-in of a second Codex account")
        code.tap()
        XCTAssertTrue(waitForFixture(timeout: 12) { (self.calls(server, "POST").last?["body"] as? [String: Any])?["device"] as? Bool == true }, "No code was asked for")
        XCTAssertTrue(waitUntilGone(code, timeout: 5))
        XCTAssertTrue(app.buttons["provider-sign-in-cancel"].exists)
        app.navigationBars.buttons.element(boundBy: 0).tap()
        XCTAssertTrue(waitForFixture(timeout: 12) { self.calls(server, "DELETE").count == 1 }, "The account stayed without a sign-in")
        XCTAssertEqual(calls(server, "DELETE").last?["path"] as? String, "/api/accounts/codex-00000001")
    }

    /// A provider that is signed in while a chat is open can be chosen there at once.
    func testTheOpenChatFollows() throws {
        let server = try requireFixture()
        let app = launch(server, ["several": true, "connected": ["claude": false]])
        try openFirstChat(app)
        XCTAssertTrue(element(app, "chat-composer").waitForExistence(timeout: 25))
        let offered = { (open: Bool) -> Bool in
            app.buttons["chat-menu"].firstMatch.tap()
            let entry = app.buttons[self.said("Chat settings")].firstMatch
            XCTAssertTrue(self.waitUntilHittable(entry, timeout: 6), "No “Chat settings” in the menu")
            entry.tap()
            let picker = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", self.said("Providers"))).firstMatch
            XCTAssertTrue(self.waitUntilHittable(picker, timeout: 8), "The sheet has no provider")
            picker.tap()
            let claude = app.buttons["Claude Code"].firstMatch, there = claude.waitForExistence(timeout: open ? 8 : 2)
            self.attach(app, open ? "chat, both providers" : "chat, one provider")
            app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.95)).tap()
            app.buttons["chat-settings-close"].tap()
            return there
        }
        XCTAssertFalse(offered(false), "A provider that is signed out is offered")
        says(server, ["connected": ["claude": true]])
        XCTAssertTrue(offered(true), "The chat does not know of the sign-in")
    }

    /// What still works with it is named, and the way there leads to the settings of that workspace, where another one is chosen.
    func testRemovingLeadsToTheWorkspace() throws {
        let server = try requireFixture()
        let app = launch(server, ["several": true, "usage": [work: 93]])
        XCTAssertNotNil(fixturePut(server + "/api/workspaces/\(CbaseUITestBase.fixtureWorkspaceId)/accounts", body: ["provider": "claude", "account": work]))
        openPage(app, "Providers")
        reach(app, app.buttons["account-menu-\(work)"], "The second account")
        attach(app, "providers with several accounts")
        deed(app, work, "Sign out")
        XCTAssertTrue(element(app, "account-used").waitForExistence(timeout: 8))
        XCTAssertTrue(element(app, "account-used").label.contains("Mobile Fixture"), "Who works with it is not named")
        attach(app, "sign out")
        app.buttons["account-close"].tap()
        XCTAssertTrue(waitUntilGone(element(app, "account-used"), timeout: 8))

        deed(app, work, "Remove")
        let go = app.buttons["account-do"].firstMatch
        XCTAssertTrue(waitUntilHittable(go, timeout: 8))
        go.tap()
        let way = app.buttons["account-held-\(CbaseUITestBase.fixtureWorkspaceId)"]
        XCTAssertTrue(way.waitForExistence(timeout: 8), "The workspace is no way")
        attach(app, "removal refused")
        reach(app, way, "The workspace")
        way.tap()
        let claude = app.buttons["workspace-account-claude"]
        XCTAssertTrue(waitUntilHittable(claude, timeout: 15), "The settings of the workspace did not open")
        XCTAssertTrue(claude.label.contains("Work"), claude.label)
        attach(app, "workspace with several accounts")

        says(server, ["connected": ["codex-9f8e7d6c": false]])
        app.buttons["workspace-account-codex"].tap()
        let out = app.buttons["workspace-account-option-codex-9f8e7d6c"]
        XCTAssertTrue(out.waitForExistence(timeout: 8))
        XCTAssertTrue(waitUntil(timeout: 8) { !out.isEnabled }, "An account that is signed out can be chosen")
        attach(app, "an account that is signed out")
        app.buttons["workspace-account-option-codex"].tap()
        XCTAssertTrue(waitUntilHittable(claude, timeout: 8))
        XCTAssertTrue(waitUntilGone(out, timeout: 8))
        let first = app.buttons["workspace-account-option-claude"]
        claude.tap()
        XCTAssertTrue(waitUntilHittable(first, timeout: 8))
        first.tap()
        XCTAssertTrue(waitForFixture(timeout: 10) { (self.calls(server, "PUT").last?["body"] as? [String: Any])?["account"] as? String == "claude" }, "The choice did not reach the server")
        XCTAssertTrue(waitUntil(timeout: 8) { claude.label.contains("anna@example.com") }, claude.label)
    }

    /// Without another account the strip is as it was; one is one tap, several are a menu that says what the choice counts for.
    func testAtTheLimit() throws {
        let server = try requireFixture()
        let app = launch(server, ["several": true])
        try openFirstChat(app)
        XCTAssertTrue(element(app, "chat-composer").waitForExistence(timeout: 25))
        let wait = { (others: [[String: String]]) in
            XCTAssertNotNil(self.fixturePost(server + "/fixture/limit-wait", body: ["limitText": "5-hour limit", "others": others]))
        }
        wait([])
        XCTAssertTrue(app.buttons["chat-limit-retry"].waitForExistence(timeout: 12))
        XCTAssertFalse(app.buttons["chat-limit-account"].exists || app.buttons["chat-limit-accounts"].exists, "No other account, and a button for one")
        attach(app, "limit without another account")
        wait([["id": work, "label": "Work"], ["id": "claude-2", "label": "Lab"]])
        let several = app.buttons["chat-limit-accounts"]
        XCTAssertTrue(waitUntilHittable(several, timeout: 10))
        attach(app, "limit with several accounts")
        several.tap()
        XCTAssertTrue(app.buttons["chat-limit-account-\(work)"].waitForExistence(timeout: 6) || app.buttons["Work"].exists)
        XCTAssertTrue(app.staticTexts[said("For all chats of this workspace")].waitForExistence(timeout: 4), "What the choice counts for is not said")
        attach(app, "limit, the menu")
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.6)).tap()
        wait([["id": work, "label": "Work"]])
        let one = app.buttons["chat-limit-account"]
        XCTAssertTrue(waitUntilHittable(one, timeout: 10))
        XCTAssertEqual(one.label, said("Continue with {name}", ["name": "Work"]))
        attach(app, "limit with one other account")
        XCTAssertTrue(app.frame.contains(one.frame) && app.buttons["chat-limit-cancel"].isHittable && one.frame.width > 60, "The strip does not fit: \(one.frame)")
        one.tap()
        XCTAssertTrue(waitUntilGone(element(app, "chat-limit-strip"), timeout: 12), "The chat still waits")
        let body = calls(server, "PUT").last?["body"] as? [String: Any]
        XCTAssertEqual([body?["provider"], body?["account"]].map { $0 as? String }, ["claude", work])
        XCTAssertTrue(app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", said("Account changed"))).firstMatch.waitForExistence(timeout: 8))
        attach(app, "continued with another account")
    }

    /// The other account's question fails: then there is no ring, not the number of the account before.
    func testTheRingFollowsTheWorkspace() throws {
        let server = try requireFixture()
        let app = launch(server, ["several": true, "usage": ["claude": 97, work: NSNull()]])
        let ring = app.buttons["usage-ring-claude"], put = server + "/api/workspaces/\(CbaseUITestBase.fixtureWorkspaceId)/accounts"
        XCTAssertTrue(ring.waitForExistence(timeout: 20))
        XCTAssertTrue(ring.label.contains("97"), ring.label)
        attach(app, "ring of the first account")
        XCTAssertNotNil(fixturePut(put, body: ["provider": "claude", "account": work]))
        XCTAssertTrue(waitUntilGone(ring, timeout: 12), "The ring keeps the value of the account before")
        says(server, ["usage": [work: 21]])
        XCTAssertNotNil(fixturePut(put, body: ["provider": "claude", "account": "claude"]))
        XCTAssertTrue(waitUntil(timeout: 15) { ring.exists && ring.label.contains("97") }, "The first account's value did not come back")
        XCTAssertNotNil(fixturePut(put, body: ["provider": "claude", "account": work]))
        XCTAssertTrue(waitUntil(timeout: 15) { ring.exists && ring.label.contains("21") }, "The other account's value did not come")
        XCTAssertTrue(ring.label.contains("Claude (Work)"), "Whose ring it is: \(ring.label)")
    }

    func testUsagePerAccount() throws {
        let server = try requireFixture()
        let app = launch(server, ["several": true, "usage": [work: 41]])
        openPage(app, "Usage")
        settingsRow(app, said("Overview")).tap()
        XCTAssertTrue(app.buttons["usage-overview-\(work)"].waitForExistence(timeout: 15), "No row for the second account")
        attach(app, "usage, overview")
        app.buttons["usage-overview-\(work)"].tap()
        let filter = element(app, "usage-account")
        XCTAssertTrue(filter.waitForExistence(timeout: 15), "No filter by account")
        XCTAssertTrue(waitUntil(timeout: 8) { self.rowsText(filter).contains("anna@example.com") || filter.label.contains("anna@example.com") }, "A window that resets with one account names one")
        attach(app, "usage of Claude")
        app.buttons["usage-window-30d"].firstMatch.tap()
        XCTAssertTrue(waitUntil(timeout: 8) { self.rowsText(filter).contains(self.said("All accounts")) || filter.label.contains(self.said("All accounts")) }, "The 30 days begin with one account")
        attach(app, "usage of Claude, 30 days")
    }

    /// The ring stands for the account of the open workspace, and so does the page it leads to.
    func testUsageBeginsWithTheWorkspace() throws {
        let server = try requireFixture()
        let app = launch(server, ["several": true, "usage": [work: 41]])
        XCTAssertNotNil(fixturePut(server + "/api/workspaces/\(CbaseUITestBase.fixtureWorkspaceId)/accounts", body: ["provider": "claude", "account": work]))
        let ring = app.buttons["usage-ring-claude"]
        XCTAssertTrue(waitUntil(timeout: 20) { ring.exists && ring.label.contains("41") }, "The ring of the workspace's account")
        ring.tap()
        let filter = element(app, "usage-account")
        XCTAssertTrue(filter.waitForExistence(timeout: 15), "No filter by account")
        XCTAssertTrue(waitUntil(timeout: 8) { self.rowsText(filter).contains("Work") || filter.label.contains("Work") }, "Usage shows another account than the ring")
        attach(app, "usage of the workspace's account")
    }
}
