import XCTest

/// The settings of a workspace: from the gear to the new name, to the question and to the deleted workspace; and what a device shows whose
/// workspace somebody else deleted. The rules behind it are held without a simulator (web/test/ios-workspace-settings.test.mjs and
/// ios-workspace-gone.test.mjs); the fixture answers like the backend (routes-deletion.mjs).
///
/// Every state is attached as a picture. The look (`LookUITestBase`): `TEST_RUNNER_CBASE_WORKSPACE_LANG`, `…_THEME`, `…_SIZE`.
final class WorkspaceUITests: LookUITestBase {
    override var family: String { "WORKSPACE" }
    private func deletion(_ server: String, _ body: [String: Any]) { XCTAssertNotNil(fixturePost(server + "/fixture/deletion", body: body)) }
    private func calls(_ server: String) -> [[String: Any]] { fixtureJSON(server + "/fixture/deletion")?["calls"] as? [[String: Any]] ?? [] }
    private func second(_ server: String) { _ = fixturePost(server + "/fixture/second-workspace", body: ["on": true]) }
    private func launch(_ server: String, second two: Bool = false, _ says: [String: Any] = [:]) -> XCUIApplication {
        launchApp(server: server, launchArguments: chosenLook, preparation: {
            if two { self.second(server) }
            self.deletion(server, ["language": self.setting("LANG") ?? "en"].merging(says) { a, _ in a })
        })
    }
    private func openDrawer(_ app: XCUIApplication) {
        XCTAssertTrue(app.buttons["overview-new-chat"].waitForExistence(timeout: 25))
        swipeLeftAcrossScreen(app)
        XCTAssertTrue(waitUntilHittable(app.buttons["drawer-workspace-settings"], timeout: 10), "No gear at the bottom of the drawer")
    }
    /// From the drawer to the question; `name` is the workspace it asks about.
    private func openQuestion(_ app: XCUIApplication, _ name: String) {
        XCTAssertTrue(waitUntilHittable(app.buttons["workspace-delete"], timeout: 10))
        app.buttons["workspace-delete"].tap()
        let question = app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", said("Delete “{name}”?", ["name": name]))).firstMatch
        XCTAssertTrue(question.waitForExistence(timeout: 10), "The question does not name the workspace")
    }
    private func reach(_ app: XCUIApplication, _ element: XCUIElement, _ name: String) {
        XCTAssertTrue(element.waitForExistence(timeout: 10) || scrollUntilHittable(app, element), "\(name) is missing")
        XCTAssertTrue(scrollUntilHittable(app, element, attempts: 12), "\(name) cannot be reached")
    }
    private func backUp(_ app: XCUIApplication, to element: XCUIElement) {
        for _ in 0..<8 where !(element.exists && element.isHittable) {
            app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.35)).press(forDuration: 0.02, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.6)), withVelocity: .default, thenHoldForDuration: 0.05)
        }
        XCTAssertTrue(element.exists && element.isHittable)
    }
    private var chats: String { said("{chats}, {n} of them archived", ["chats": said("{n} chats", ["n": "12"]), "n": "4"]) }
    private let work: [String: Any] = ["chatId": CbaseUITestBase.fixtureChatId, "chatTitle": "Queue-Test", "projectId": NSNull(), "projectName": NSNull(), "reason": "running", "text": "A run is active"]
    private func repo(_ path: String = "", remote: Bool = true, commits: Any = 0, changes: Any = 0, stashes: Any = 0, ignored: [String] = []) -> [String: Any] {
        ["path": path, "branch": "main", "remote": remote, "commits": commits, "changes": changes, "stashes": stashes, "ignored": ignored]
    }
    private func place(_ repos: [[String: Any]] = [], loose: [String] = [], closed: [String] = [], unreadable: Bool = false) -> [String: Any] {
        ["unreadable": unreadable, "repos": repos, "loose": loose, "closed": closed]
    }
    private func project(_ name: String, _ place: [String: Any]) -> [String: Any] {
        place.merging(["projectId": name, "projectName": name, "missing": false]) { a, _ in a }
    }

    /// Rename, then delete with the files: what goes is named, running work locks and is named, only the name unlocks, and afterwards the
    /// other workspace is open.
    func testFromTheGearToTheDeletedWorkspace() throws {
        let server = try requireFixture()
        let app = launch(server, second: true, ["running": [work]])
        openDrawer(app)
        attach(app, "gear in the drawer")
        app.buttons["drawer-workspace-settings"].tap()
        let name = app.textFields["workspace-name"], save = app.buttons["workspace-save"]
        XCTAssertTrue(name.waitForExistence(timeout: 10))
        XCTAssertEqual(name.value as? String, "Mobile Fixture")
        let contents = "\(said("1 project")) · \(said("{n} chats", ["n": "12"]))"
        XCTAssertTrue(waitUntil(timeout: 10) { self.element(app, "workspace-contents").label == contents }, element(app, "workspace-contents").label)
        XCTAssertFalse(save.isEnabled, "There is nothing to save yet")
        attach(app, "settings")
        clearAndType(name, "Bakery")
        XCTAssertTrue(waitUntilHittable(save, timeout: 5))
        attach(app, "settings with a new name")
        save.tap()
        XCTAssertTrue(waitUntilGone(name, timeout: 10), "Saving does not close the settings")
        XCTAssertEqual(calls(server).last?["method"] as? String, "PATCH")

        XCTAssertTrue(waitUntilHittable(app.buttons["drawer-workspace-settings"], timeout: 10))
        app.buttons["drawer-workspace-settings"].tap()
        XCTAssertTrue(name.waitForExistence(timeout: 10))
        XCTAssertEqual(name.value as? String, "Bakery", "The new name did not arrive")
        openQuestion(app, "Bakery")
        XCTAssertTrue(waitUntil(timeout: 10) { self.element(app, "workspace-losses-1").label == self.chats }, "The question does not name the chats")
        let running = app.buttons["workspace-running-0"], again = app.buttons["workspace-check-again"]
        reach(app, running, "The running work")
        XCTAssertTrue(running.label.contains("Queue-Test"), "The running work is not named")
        attach(app, "question with running work")

        let field = app.textFields["workspace-confirm"], delete = app.buttons["workspace-delete-now"]
        reach(app, field, "The field for the name")
        field.tap()
        field.typeText("Bakery\n")
        reach(app, delete, "The button")
        XCTAssertFalse(delete.isEnabled, "Running work does not lock the button")
        attach(app, "question locked by running work")
        deletion(server, ["running": [Any]()])
        backUp(app, to: again)
        again.tap()
        XCTAssertTrue(waitUntilGone(running, timeout: 10))

        XCTAssertTrue(flipToggle(app, app.switches["workspace-files"].firstMatch), "The switch of the files is not reachable")
        let only = element(app, "workspace-only-here")
        XCTAssertTrue(only.waitForExistence(timeout: 10))
        XCTAssertTrue(only.label.contains("\(said("{n} commits not pushed", ["n": "2"])), \(said("1 changed file"))"), only.label)
        reach(app, field, "The field for the name")
        clearAndType(field, "bakery")
        XCTAssertFalse(delete.isEnabled, "Another name unlocks the button")
        clearAndType(field, "Bakery\n")
        reach(app, delete, "The button")
        XCTAssertTrue(waitUntil(timeout: 5) { delete.isEnabled }, "The name does not unlock the button")
        attach(app, "question with the files, ready")
        delete.tap()

        let notice = element(app, "workspace-notice")
        XCTAssertTrue(notice.waitForExistence(timeout: 10), "Nothing says that it is deleted")
        XCTAssertTrue(waitUntilGone(field, timeout: 10), "The sheet stays")
        attach(app, "banner after the deletion")
        XCTAssertTrue(waitUntil(timeout: 10) { app.buttons["scope-picker"].label.contains("Second workspace") }, app.buttons["scope-picker"].label)
        let sent = calls(server).last
        XCTAssertEqual(sent?["method"] as? String, "DELETE")
        XCTAssertEqual(sent?["id"] as? String, Self.fixtureWorkspaceId)
        XCTAssertEqual((sent?["body"] as? [String: Any])?["files"] as? Bool, true)
        XCTAssertTrue(waitUntilGone(notice, timeout: 25), "Where it was deleted the notice does not go by itself")
    }

    /// What the deletion ends itself, what lies where, what could not be read; a refusal names what is there now and says it once; and what
    /// stayed on the server is named afterwards.
    func testTheQuestionSaysWhatHoldsNow() throws {
        let server = try requireFixture()
        let stop: [String: Any] = ["chatId": "c2", "chatTitle": "Release notes for the autumn edition", "projectName": NSNull(), "reason": "agent", "text": "A background agent is running"]
        let app = launch(server, second: true, [
            "stops": [stop], "terminals": 2, "leftBehind": ["/srv/cbase/profiles/shop"], "onMachines": [["machine": "MacBook", "root": "/Users/ada/cbase/till/autumn", "unfetched": true]],
            "machines": [["id": "m1", "name": "MacBook", "connected": false, "allowed": true, "folders": [["root": "/Users/ada/cbase/till/autumn", "kind": "copy", "projectName": "Till", "state": "ready", "chats": [String](), "unfetched": true]]]],
            "unsaved": ["projects": [project("Till", place([repo(commits: 3, changes: 1, stashes: 1), repo("api", ignored: [".env", "uploads"])], closed: ["db/pgdata"])), project("Website", place(unreadable: true))],
                        "beside": place([repo("import-scripts", remote: false, commits: 4)], loose: ["notes.md", "price-lists", "export.csv"])],
        ])
        openDrawer(app)
        app.buttons["drawer-workspace-settings"].tap()
        openQuestion(app, "Mobile Fixture")
        XCTAssertTrue(element(app, "workspace-losses-1").waitForExistence(timeout: 10))
        attach(app, "question without the files")
        let stops = element(app, "workspace-stops-0")
        reach(app, stops, "What ends with it")
        XCTAssertTrue(stops.label.hasPrefix("Release notes for the autumn edition · "), stops.label)
        XCTAssertEqual(element(app, "workspace-stops-1").label, said("{n} terminals", ["n": "2"]))

        let machine = element(app, "workspace-machines-0")
        reach(app, machine, "What stays on the machine")
        for part in ["MacBook · \(said("not connected"))", "Till: /Users/ada/cbase/till/autumn · \(said("with work that is not on the server"))"] { XCTAssertTrue(machine.label.contains(part), machine.label) }
        attach(app, "what stays on the machine")
        let trash = app.switches["workspace-trash"].firstMatch
        reach(app, element(app, "workspace-trash-note-1"), "What the way to the trash means")
        XCTAssertEqual(trash.value as? String, "0", "Nobody chose it")
        XCTAssertEqual(element(app, "workspace-trash-note-1").label, said("Not connected, it happens at the next contact: {names}", ["names": "MacBook"]))
        XCTAssertTrue(flipToggle(app, trash), "The switch of the copies is not reachable")
        attach(app, "the copies go to the trash there")

        let toggle = app.switches["workspace-files"].firstMatch, field = app.textFields["workspace-confirm"], delete = app.buttons["workspace-delete-now"]
        reach(app, element(app, "workspace-files-stay"), "What happens without the files")
        attach(app, "what ends with it, and the files that stay")
        XCTAssertTrue(flipToggle(app, toggle), "The switch of the files is not reachable")
        let only = element(app, "workspace-only-here")
        XCTAssertTrue(only.waitForExistence(timeout: 10))
        for part in ["Till: ", said("1 stash"), "Till · api: \(said("ignored by git: {names}", ["names": ".env, uploads"]))", "Till: \(said("could not be read: {names}", ["names": "db/pgdata"]))",
                     "Website: \(said("could not be checked"))", "import-scripts: \(said("{n} commits, no remote", ["n": "4"]))",
                     "\(said("Beside the projects")): \(said("{names} (not under version control)", ["names": "notes.md, price-lists, export.csv"]))"] {
            XCTAssertTrue(only.label.contains(part), "\(part) is missing in: \(only.label)")
        }
        reach(app, field, "The field for the name")
        attach(app, "what exists only here")
        field.tap()
        field.typeText("Mobile Fixture\n")
        reach(app, delete, "The button")
        XCTAssertTrue(waitUntil(timeout: 5) { delete.isEnabled })

        // Another commit since it was read: refused, and the list is the one of now.
        deletion(server, ["unsaved": ["projects": [project("Till", place([repo(commits: 5)]))]]])
        delete.tap()
        let refused = element(app, "workspace-refused")
        reach(app, refused, "The refusal")
        attach(app, "refused, the files have changed")
        backUp(app, to: only)
        XCTAssertTrue(waitUntil(timeout: 10) { only.label.contains(self.said("{n} commits not pushed", ["n": "5"])) }, only.label)

        // Work began since: refused, and named above instead of a second sentence.
        deletion(server, ["running": [work]])
        reach(app, delete, "The button")
        delete.tap()
        let running = app.buttons["workspace-running-0"]
        backUp(app, to: running)
        XCTAssertFalse(refused.exists, "The refusal is said twice")
        attach(app, "refused, work has begun")

        // Everything pushed; then an empty folder; then it goes.
        deletion(server, ["running": [Any](), "unsaved": ["projects": [project("Till", place([repo()]))], "beside": place()]])
        app.buttons["workspace-check-again"].tap()
        XCTAssertTrue(waitUntilGone(running, timeout: 10))
        // Below the screen's edge by now: the list has only the rows near it, and one that is not there has no words to ask for.
        reach(app, only, "That nothing is lost")
        XCTAssertTrue(waitUntil(timeout: 10) { only.label == self.said("Everything git tracks is committed and pushed.") }, only.label)
        attach(app, "nothing is lost")
        XCTAssertFalse(refused.exists, "Still refused because of work that is over")
        reach(app, delete, "The button")
        XCTAssertTrue(waitUntil(timeout: 5) { delete.isEnabled })
        delete.tap()
        let notice = element(app, "workspace-notice")
        XCTAssertTrue(notice.waitForExistence(timeout: 10))
        XCTAssertTrue(waitUntilGone(field, timeout: 10), "The sheet stays")
        let left = said("The workspace was deleted. Left on the server: {names}", ["names": "/srv/cbase/profiles/shop"])
        XCTAssertTrue(app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", left)).firstMatch.waitForExistence(timeout: 5), "What stayed is not named")
        let still = said("Still on {machine}: {names}", ["machine": "MacBook", "names": "/Users/ada/cbase/till/autumn (\(said("with work that is not on the server")))"])
        XCTAssertTrue(app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", still)).firstMatch.exists, "What stayed on the machine is not named")
        attach(app, "banner, something stayed on the server")
    }

    /// Somebody else deletes the only workspace while its settings are open here: the sheet closes, the app says so until that is read, and
    /// invites to create one. A workspace that comes afterwards opens by itself.
    func testTheLastOneDeletedElsewhere() throws {
        let server = try requireFixture()
        let app = launch(server)
        openDrawer(app)
        app.buttons["drawer-workspace-settings"].tap()
        XCTAssertTrue(app.textFields["workspace-name"].waitForExistence(timeout: 10))
        XCTAssertTrue(waitForFixture(timeout: 15) { self.fixtureSeen(server, "GET /api/events") > 0 })
        deletion(server, ["deleted": Self.fixtureWorkspaceId])
        XCTAssertTrue(waitUntilGone(app.textFields["workspace-name"], timeout: 10), "The settings of a workspace that is gone stay open")
        XCTAssertTrue(element(app, "workspace-notice").waitForExistence(timeout: 10), "Nothing says that it is deleted")
        XCTAssertTrue(waitUntilHittable(app.staticTexts[said("No workspaces yet")], timeout: 10), "The invitation is hidden behind the drawer")
        XCTAssertTrue(app.buttons["workspaces-create-first"].isHittable, "Nothing under the notice creates a workspace")
        attach(app, "the last one deleted elsewhere")
        app.buttons["workspace-notice-dismiss"].tap()
        XCTAssertTrue(waitUntilGone(element(app, "workspace-notice"), timeout: 5))

        second(server)
        _ = fixturePost(server + "/fixture/global-event", body: ["type": "init", "running": [Any]()])
        XCTAssertTrue(waitUntil(timeout: 10) { app.buttons["scope-picker"].label.contains("Second workspace") }, "The next workspace does not open by itself")
    }

    /// The gear at a workspace in the header's list opens the settings of that one, and a notification into a workspace that is gone opens
    /// nothing and says so.
    func testThePickerAndANotificationIntoNowhere() throws {
        let server = try requireFixture()
        let app = launch(server, second: true)
        XCTAssertTrue(app.buttons["overview-new-chat"].waitForExistence(timeout: 25))
        XCTAssertTrue(waitUntilHittable(app.buttons["scope-picker"], timeout: 10))
        app.buttons["scope-picker"].tap()
        let gear = app.buttons["workspace-settings-\(Self.fixtureWorkspaceId2)"]
        XCTAssertTrue(waitUntilHittable(gear, timeout: 8), "No gear at the workspace in the list")
        attach(app, "gears in the header's list")
        gear.tap()
        let name = app.textFields["workspace-name"]
        XCTAssertTrue(name.waitForExistence(timeout: 10), "The sheet does not come after the list closed")
        XCTAssertEqual(name.value as? String, "Second workspace")
        app.buttons["workspace-settings-close"].tap()
        XCTAssertTrue(waitUntilGone(name, timeout: 10))

        XCTAssertTrue(waitForFixture(timeout: 15) { self.fixtureSeen(server, "GET /api/events") > 0 })
        _ = fixturePost(server + "/fixture/global-event", body: ["type": "fixture/opened-push", "payload": ["workspaceId": "10000000-0000-4000-8000-0000000000ff", "projectId": "", "chatId": Self.fixtureChatId]])
        XCTAssertTrue(app.staticTexts[said("This workspace no longer exists")].waitForExistence(timeout: 10), "Nothing says why it does not open")
        attach(app, "banner, a notification into nowhere")
        XCTAssertTrue(app.buttons["scope-picker"].label.contains("Mobile Fixture"), "The place changed")
        XCTAssertEqual(fixtureSeen(server, "GET /api/chats/\(Self.fixtureChatId)"), 0, "The chat was opened in the wrong workspace")
    }
}
