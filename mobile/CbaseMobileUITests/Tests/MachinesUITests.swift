import XCTest

/// "Your machines" in the settings: the list, connecting with a code, one machine with everything that stands and happens there, and this iPhone as
/// the one that confirms. The rules are held without a simulator (web/test/ios-machines.test.mjs, ios-machine-approval.test.mjs). Here a signature is
/// judged by the machine's own code, too.
final class MachinesUITests: MachinesUITestBase {
    private let phone: [String: Any] = ["id": "p9", "name": "Ada's iPhone", "known": true, "createdAt": 1]
    private func workbench(_ more: [String: Any] = [:]) -> [String: Any] { machine("m1", "Workbench", more) }

    /// Nobody has one yet; a code is typed, looked at and confirmed; and what connects meanwhile is marked until it was looked at.
    func testConnectingWithACode() throws {
        let server = try requireFixture()
        let app = start(server, [:])
        openMachines(app)
        says(app, "machines-none", said("No machine is connected."))
        XCTAssertTrue(element(app, "machine-install").label.contains("/gw/machine/install"), element(app, "machine-install").label)
        attach(app, "machines none")
        press(app, "machine-connect-code")
        let field = app.textFields["machine-code"], look = app.buttons["machine-code-look"]
        XCTAssertTrue(field.waitForExistence(timeout: 10))
        XCTAssertFalse(look.isEnabled, "There is no code yet")
        field.typeText("abcd 2345")
        attach(app, "machines code typed")
        go(app, "machine-code-look")
        says(app, "machine-error", said("This code is unknown or has run out. The machine shows a new one when you start there again."))
        attach(app, "machines code unknown")
        machines(server, ["open": ["ABCD2345": ["name": "Workbench", "platform": ["name": "Ubuntu 26.04"], "createdAt": Self.ms]]])
        go(app, "machine-code-look")
        says(app, "machine-pairing", "ABCD 2345")
        attach(app, "machines code found")
        XCTAssertTrue(requests(server, "POST", "/approve").isEmpty, "Nothing is confirmed by looking")
        go(app, "machine-code-yes")
        says(app, "machine-question", said("Now go on at {name}", ["name": "Workbench"]))
        attach(app, "machines code confirmed")
        XCTAssertEqual(requests(server, "POST", "/pairings/ABCD2345/approve").count, 1)
        machines(server, ["own": [workbench(["createdAt": Self.ms])]])
        machines(server, ["say": ["type": "machine", "id": "m1", "connected": true, "stopped": false, "can": [Any]()]])
        go(app, "machine-code-done")
        XCTAssertTrue(app.buttons["machine-row-m1"].waitForExistence(timeout: 10))
        XCTAssertTrue(app.buttons["machine-row-m1"].label.contains(said("new##machine")), app.buttons["machine-row-m1"].label)
        attach(app, "machines one new")
    }

    /// Everything one page says, and its changes: name, what may work there, folders, what did not go along, the log.
    func testOneMachine() throws {
        let server = try requireFixture()
        let notes: [[String: Any]] = [["kind": "left-out", "repo": "", "path": "config/prod.key", "reason": "secret"], ["kind": "stash", "repo": "api", "count": 2]]
        let app = start(server, [
            "own": [workbench(["grants": [forProject], "approvers": [phone]]), machine("m2", "Garage", ["connected": false, "platform": ["name": "Windows 11"], "lastSeenAt": Self.ms - 3 * 86_400_000]), machine("m3", "Attic", ["state": "stopped", "stopId": "s"])],
            "copies": [copy("c1", "m1", ["chats": [queueTest], "chatId": Self.fixtureChatId, "notes": notes]), copy("c2", "m1", ["root": "/Users/ada/cbase/fixture/old", "fetchedAt": NSNull()])],
            "can": ["m1": ["terminal", "docker"]],
        ])
        openMachines(app)
        XCTAssertTrue(app.buttons["machine-row-m2"].waitForExistence(timeout: 10))
        attach(app, "machines three")
        press(app, "machine-row-m1")
        XCTAssertTrue(element(app, "machine-key-copyable").waitForExistence(timeout: 10), "Its key can be copied, and nothing says so")
        attach(app, "machine page top")
        rename(app.textFields["machine-name"], "Studio\n")
        XCTAssertTrue(waitUntil(timeout: 10) { ((self.told(server)["own"] as? [[String: Any]])?.first?["name"] as? String) == "Studio" })
        reach(app, "machine-grant-project:\(Self.fixtureProjectId)")
        says(app, "machine-grant-project:\(Self.fixtureProjectId)", said("confirmed"))
        reach(app, "machine-cli-codex")
        says(app, "machine-cli-codex", said("not signed in there"))
        reach(app, "machine-signin-codex")
        attach(app, "machine page what is there")
        reach(app, "machine-copy-c1")
        attach(app, "machine page folders")
        press(app, "machine-copy-remove-c2")
        XCTAssertTrue(app.buttons[said("Remove")].firstMatch.waitForExistence(timeout: 5))
        attach(app, "machine page remove a copy")
        // Closed by hand: with large text a drag would begin on the question, and nothing would scroll.
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.12)).tap()
        XCTAssertTrue(waitUntilGone(app.staticTexts[said("Remove this copy?")], timeout: 5), "The question stays")
        reach(app, "machine-log")
        attach(app, "machine page log")
    }

    /// A wish is asked with what it means, and is called allowed only once the machine has it; taking it away asks where chats work under it.
    func testAllowingAndTakingAway() throws {
        let server = try requireFixture()
        let app = start(server, ["own": [workbench()], "copies": [copy("c1", "m1", ["chats": [queueTest]])]])
        openMachine(app)
        press(app, "machine-allow-project:\(Self.fixtureProjectId)")
        says(app, "machine-question", said("Allow {project} on {name}?", ["project": "Fixture-Projekt", "name": "Workbench"]))
        says(app, "machine-reach", said("Runs without asking, as you: it can read and change what you can."))
        attach(app, "machine allow")
        go(app, "machine-allow-yes")
        says(app, "machine-question", said("Confirm on {name}", ["name": "Workbench"]))
        attach(app, "machine allow asked")
        go(app, "machine-allow-done")
        says(app, "machine-grant-project:\(Self.fixtureProjectId)", said("Confirm on {name}", ["name": "Workbench"]))
        attach(app, "machine page a wish")
        machines(server, ["own": [workbench(["grants": [forProject], "rev": 5])], "say": ["type": "machine", "id": "m1", "connected": true]])
        says(app, "machine-grant-project:\(Self.fixtureProjectId)", said("confirmed"))
        press(app, "machine-allow-project:\(Self.fixtureProjectId)")
        XCTAssertTrue(element(app, "machine-chat-\(Self.fixtureChatId)").waitForExistence(timeout: 10), "The chat that works there is not named")
        attach(app, "machine take away")
        go(app, "machine-take-yes")
        XCTAssertTrue(waitUntil(timeout: 10) { ((self.requests(server, "PUT", "/m1/grants").last?["body"] as? [String: Any])?["grants"] as? [Any])?.isEmpty == true })
    }

    /// This iPhone: its machine's code makes it one that confirms. Then a closed question leaves the wish as it is, a yes with the face is judged by
    /// the machine's code, and a stop is lifted by the signature over exactly that stop.
    func testThisIPhoneConfirms() throws {
        let server = try requireFixture()
        let app = start(server, ["own": [workbench(["grants": [grant("workspace", Self.fixtureWorkspaceId, "Mobile Fixture", confirmed: false)]])]], code: Self.code("m1"))
        openMachine(app)
        press(app, "machine-phone-add")
        says(app, "machine-question", said("Let this iPhone confirm for {name}?", ["name": "Workbench"]))
        XCTAssertEqual(element(app, "machine-phone-command").label, "cbase-machine phone")
        attach(app, "phone add")
        reach(app, "machine-phone-name")
        rename(app.textFields["machine-phone-name"], "Ada's phone\n")
        go(app, "machine-phone-scan")
        XCTAssertTrue(app.buttons["machine-camera"].waitForExistence(timeout: 10))
        attach(app, "phone scan")
        app.buttons["machine-camera"].tap()
        says(app, "machine-question", said("This iPhone can confirm for {name}", ["name": "Workbench"]))
        attach(app, "phone added")
        let added = requests(server, "POST", "/m1/approvers").last?["body"] as? [String: Any]
        XCTAssertEqual(added?["name"] as? String, "Ada's phone")
        XCTAssertEqual(added.map { $0.keys.sorted() }, ["mac", "name", "publicKey"], "Something else went to the server")
        go(app, "machine-phone-done")
        press(app, "machine-confirm", up: true)
        says(app, "machine-sign-workspace:\(Self.fixtureWorkspaceId)", said("The workspace {name}, with all its projects", ["name": "Mobile Fixture"]))
        attach(app, "phone confirm")
        go(app, "machine-sign-yes")
        XCTAssertTrue(waitUntilGone(app.buttons["machine-sign-yes"], timeout: 10))
        says(app, "machine-grant-workspace:\(Self.fixtureWorkspaceId)", said("confirmed"))
        XCTAssertEqual((told(server)["verdicts"] as? [[String: Any]])?.last?["grants"] as? [String], ["workspace-\(Self.fixtureWorkspaceId)"])

        press(app, "machine-stop")
        says(app, "machine-question", said("Stop everything on {name}?", ["name": "Workbench"]))
        attach(app, "machine stop")
        go(app, "machine-stop-yes")
        XCTAssertTrue(waitUntilGone(app.buttons["machine-stop-yes"], timeout: 10))
        reach(app, "machine-start", up: true)
        attach(app, "machine page stopped")
        app.buttons["machine-start"].tap()
        says(app, "machine-question", said("Start {name} again?", ["name": "Workbench"]))
        attach(app, "phone start again")
        go(app, "machine-start-yes")
        XCTAssertTrue(waitUntilGone(element(app, "machine-stopped"), timeout: 10), "It is still called stopped")
        XCTAssertEqual((told(server)["verdicts"] as? [[String: Any]])?.last?["start"] as? Bool, true)
    }

    /// The question of the system closed: nothing is sent, nothing is said to have failed, and the sheet still asks.
    func testClosingTheFaceLeavesTheWish() throws {
        let server = try requireFixture()
        let app = start(server, ["own": [workbench()]], keys: "cancelled", code: Self.code("m1"))
        openMachine(app)
        press(app, "machine-phone-add")
        go(app, "machine-phone-scan")
        app.buttons["machine-camera"].tap()
        go(app, "machine-phone-done")
        press(app, "machine-allow-project:\(Self.fixtureProjectId)", up: true)
        go(app, "machine-allow-yes")
        XCTAssertTrue(app.buttons["machine-allow-sign"].waitForExistence(timeout: 10), "The wish cannot be confirmed any more")
        attach(app, "phone question closed")
        XCTAssertFalse(element(app, "machine-error").exists)
        XCTAssertTrue(requests(server, "POST", "/m1/approvals").isEmpty)
    }

    /// A face was added: the key signs nothing any more. The refusal offers to add this iPhone again, and then the same question can be signed.
    func testAKeyThatNoLongerSigns() throws {
        let server = try requireFixture()
        let app = start(server, ["own": [workbench()]], keys: "changed", code: Self.code("m1"))
        openMachine(app)
        press(app, "machine-phone-add")
        go(app, "machine-phone-scan")
        app.buttons["machine-camera"].tap()
        go(app, "machine-phone-done")
        press(app, "machine-allow-project:\(Self.fixtureProjectId)", up: true)
        go(app, "machine-allow-yes")
        says(app, "machine-error", said("The key on this iPhone can no longer be used, for example because a face was added. Add this iPhone once more."))
        XCTAssertTrue(requests(server, "POST", "/m1/approvals").isEmpty)
        attach(app, "phone key no longer signs")
        press(app, "machine-phone-anew")
        go(app, "machine-phone-scan")
        app.buttons["machine-camera"].tap()
        // The question of the sheet below is still there under the same name.
        let ready = NSPredicate(format: "identifier == %@ AND label CONTAINS %@", "machine-question", said("This iPhone can confirm for {name}", ["name": "Workbench"]))
        XCTAssertTrue(app.descendants(matching: .any).matching(ready).firstMatch.waitForExistence(timeout: 10), "It was not added again")
        attach(app, "phone added again")
        go(app, "machine-phone-done")
        go(app, "machine-allow-sign")
        XCTAssertTrue(waitUntilGone(app.buttons["machine-allow-sign"], timeout: 10))
        says(app, "machine-grant-project:\(Self.fixtureProjectId)", said("confirmed"))
        XCTAssertEqual(((told(server)["own"] as? [[String: Any]])?.first?["approvers"] as? [Any])?.count, 1, "The one from before is still listed")
    }

    /// The code had run out: the machine takes this iPhone never up and nobody refuses it. That is said, and another code takes its place.
    func testACodeThatHadRunOut() throws {
        let server = try requireFixture()
        let app = start(server, ["own": [workbench()], "slow": true], code: Self.code("m1"))
        openMachine(app)
        press(app, "machine-phone-add")
        go(app, "machine-phone-scan")
        app.buttons["machine-camera"].tap()
        says(app, "machine-question", said("That takes a moment. If it stays like this, the code had run out, or a newer one was shown."))
        attach(app, "phone not taken up")
        go(app, "machine-phone-done")
        machines(server, ["slow": false])
        press(app, "machine-phone-add")
        press(app, "machine-phone-again")
        go(app, "machine-phone-scan")
        app.buttons["machine-camera"].tap()
        says(app, "machine-question", said("This iPhone can confirm for {name}", ["name": "Workbench"]))
        XCTAssertEqual(((told(server)["own"] as? [[String: Any]])?.first?["approvers"] as? [Any])?.count, 1)
    }

    /// Two projects of one name, and one that is gone: each says which it is, and only the chosen ones are signed.
    func testWhichPermissionIsMeant() throws {
        let server = try requireFixture()
        let wishes = [grant("project", Self.fixtureProjectId, "Shop", confirmed: false), grant("project", "gone", "Shop", confirmed: false), grant("workspace", Self.fixtureWorkspaceId, "Mobile Fixture", confirmed: false)]
        let app = start(server, ["own": [workbench(["grants": wishes])]], code: Self.code("m1"))
        openMachine(app)
        press(app, "machine-phone-add")
        go(app, "machine-phone-scan")
        app.buttons["machine-camera"].tap()
        go(app, "machine-phone-done")
        press(app, "machine-confirm", up: true)
        let there = "machine-sign-project:\(Self.fixtureProjectId)"
        says(app, there, said("in the workspace {name}", ["name": "Mobile Fixture"]))
        says(app, there, said("now called {name}", ["name": "Fixture-Projekt"]))
        says(app, "machine-sign-project:gone", said("{name} (no longer there)", ["name": "Shop"]))
        XCTAssertFalse(element(app, "machine-sign-project:gone").isSelected)
        XCTAssertTrue(element(app, there).isSelected)
        press(app, "machine-sign-workspace:\(Self.fixtureWorkspaceId)")
        attach(app, "phone confirm some")
        go(app, "machine-sign-yes")
        XCTAssertTrue(waitUntilGone(app.buttons["machine-sign-yes"], timeout: 10))
        XCTAssertEqual((told(server)["verdicts"] as? [[String: Any]])?.last?["grants"] as? [String], ["project-\(Self.fixtureProjectId)"])
    }

    /// A server from before the machines says so, and offers no other try that could not help.
    func testAServerWithoutMachines() throws {
        let server = try requireFixture()
        let app = start(server, ["older": true])
        openMachines(app)
        says(app, "machines-old-server", said("This server is older than the app and does not know connected machines yet. Ask its administrator to update it."))
        XCTAssertFalse(app.buttons["unread-again"].exists)
        attach(app, "machines older server")
    }

    /// Something else in front of the camera, the code of another machine, and an iPhone without a face enrolled or with too many attempts.
    func testWhatThisIPhoneRefuses() throws {
        let server = try requireFixture()
        var app = start(server, ["own": [workbench()]], code: "https://example.com")
        openMachine(app)
        press(app, "machine-phone-add")
        go(app, "machine-phone-scan")
        app.buttons["machine-camera"].tap()
        says(app, "machine-camera-strange", said("This is not the code of a machine."))
        XCTAssertTrue(app.buttons["machine-camera"].exists, "It no longer looks for the right one")
        attach(app, "phone scan something else")
        app = start(server, ["own": [workbench()]], code: "https://example.com\n\(Self.code("m2"))")
        openMachine(app)
        press(app, "machine-phone-add")
        go(app, "machine-phone-scan")
        app.buttons["machine-camera"].tap()
        reach(app, "machine-error")
        says(app, "machine-error", said("This code belongs to another machine."))
        attach(app, "phone code of another machine")
        XCTAssertTrue(requests(server, "POST", "/approvers").isEmpty)
        app = start(server, ["own": [workbench()]], keys: "none")
        openMachine(app)
        press(app, "machine-phone-add")
        says(app, "machine-question", said("Without Face ID or Touch ID this iPhone cannot confirm anything."))
        attach(app, "phone without a face")
        app = start(server, ["own": [workbench()]], keys: "locked")
        openMachine(app)
        press(app, "machine-phone-add")
        says(app, "machine-question", said("Too many attempts. Lock this iPhone, unlock it with its code, and try again."))
        attach(app, "phone too many attempts")
    }

    /// Allowed away from the machine: signed here, it waits for it. Taking the machine off names what is not on the server.
    func testAwayAndTakenOff() throws {
        let server = try requireFixture()
        let app = start(server, ["own": [workbench(["connected": false, "lastSeenAt": Self.ms - 7_200_000])], "copies": [copy("c1", "m1", ["chats": [queueTest], "fetchedAt": Self.ms - 86_400_000]), copy("c2", "m1", ["dirty": true, "root": "/Users/ada/cbase/fixture/old"])]], code: Self.code("m1"))
        openMachine(app)
        press(app, "machine-phone-add")
        go(app, "machine-phone-scan")
        app.buttons["machine-camera"].tap()
        go(app, "machine-phone-done")
        press(app, "machine-allow-project:\(Self.fixtureProjectId)", up: true)
        go(app, "machine-allow-yes")
        says(app, "machine-grant-project:\(Self.fixtureProjectId)", said("Approved. Takes effect when {name} connects.", ["name": "Workbench"]))
        attach(app, "machine page approved, waits")
        press(app, "machine-remove")
        XCTAssertTrue(element(app, "machine-chat-\(Self.fixtureChatId)").waitForExistence(timeout: 10))
        XCTAssertTrue(element(app, "machine-alone").exists, "The folder nobody works in is not named")
        attach(app, "machine remove")
        go(app, "machine-remove-yes")
        XCTAssertTrue(element(app, "machines-none").waitForExistence(timeout: 10), "It does not lead back to the list")
        XCTAssertEqual(requests(server, "DELETE", "/machines/m1").count, 1)
    }

    /// It comes back while its removal is asked about: the question says so, and its work is fetched before it goes.
    func testBackWhileItIsTakenOff() throws {
        let server = try requireFixture()
        let work = copy("c1", "m1", ["chats": [queueTest], "dirty": true])
        let app = start(server, ["own": [workbench(["connected": false])], "copies": [work]])
        openMachine(app)
        press(app, "machine-remove")
        let away = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", said("{name} is not connected: it hears of this when it connects again, and what runs there goes on until then.", ["name": "Workbench"]))).firstMatch
        XCTAssertTrue(away.waitForExistence(timeout: 10))
        machines(server, ["own": [workbench()], "say": ["type": "machine", "id": "m1", "connected": true]])
        XCTAssertTrue(app.staticTexts[said("The work is fetched first.")].waitForExistence(timeout: 10), "It is still called away")
        XCTAssertFalse(away.exists)
        attach(app, "machine remove, back again")
        go(app, "machine-remove-yes")
        XCTAssertTrue(element(app, "machines-none").waitForExistence(timeout: 10))
        XCTAssertEqual(requests(server, "POST", "/copies/c1/fetch").count, 1, "Removed without its work")
    }
}
