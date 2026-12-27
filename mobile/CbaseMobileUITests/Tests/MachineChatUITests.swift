import XCTest

/// Where a chat works, at the chat: the menu of its place, the ways to a machine and back with everything they ask, the lines under the header, the
/// question about data, the machine at an approval. The fixture answers like the servers (routes-machines.mjs).
final class MachineChatUITests: MachinesUITestBase {
    private var bench: [String: Any] { machine("m1", "Workbench", ["grants": [forProject]]) }
    private let signedIn: [String: Any] = ["at": 1, "tools": [Any](), "docker": ["running": true], "disk": ["freeBytes": 2.5e11], "cli": ["claude": ["version": "1", "signedIn": true, "account": "ada@example.com"], "codex": ["version": "1", "signedIn": true, "account": "ChatGPT"]]]
    private func say(_ server: String, _ event: [String: Any], atChat: Bool = false) { machines(server, ["say": event, "atChat": atChat]) }
    private func changed(_ server: String, _ id: String = "m1") { say(server, ["type": "machine", "id": id, "connected": false]) }
    private func places(_ server: String) -> [[String: Any]] { told(server)["places"] as? [[String: Any]] ?? [] }
    private func there(_ more: [String: Any] = [:]) -> [String: Any] { ["own": [bench], "copies": [copy("c1", "m1", ["chats": [queueTest], "chatId": Self.fixtureChatId])], "instance": "machine-c1", "checks": ["m1": signedIn]].merging(more) { $1 } }
    private func openPlaces(_ app: XCUIApplication) {
        let menu = app.buttons["chat-instance"]
        XCTAssertTrue(waitUntilHittable(menu, timeout: 15), "The chat does not offer its place")
        XCTAssertTrue(waitUntil(timeout: 15) { menu.label != self.said("Instance") }, "The machines are not in it")
        menu.tap()
        XCTAssertTrue(entry(app, "Workbench").waitForExistence(timeout: 10), "The menu does not open")
    }
    /// An entry of the menu, by its words: SwiftUI hands no identifier down to it.
    private func entry(_ app: XCUIApplication, _ name: String) -> XCUIElement { app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@ AND identifier != %@", name, "chat-instance")).firstMatch }

    /// One that can be chosen and three that cannot, each with why; the sheet says what goes along; an unfinished piece of work ends with the next yes.
    func testToAMachine() throws {
        let server = try requireFixture()
        let app = start(server, [
            "own": [bench, machine("m2", "Garage", ["connected": false, "grants": [forProject]]), machine("m3", "Attic"), machine("m4", "Cellar", ["state": "stopped", "stopId": "s", "grants": [forProject]])],
            "files": [["path": ".env", "size": 412, "secret": true, "chosen": true], ["path": "notes/plan.md", "size": 5120, "chosen": false]], "large": [["path": "data/sample.bin", "size": 48_000_000]],
            "refuse": ["end": "/place", "json": ["code": "OPEN_WORK", "error": "Something is still open", "open": [["kind": "command", "name": "npm run dev"]]]],
        ])
        try openFirstChat(app)
        openPlaces(app)
        attach(app, "chat place menu")
        for (id, why) in [("Garage", said("not connected")), ("Attic", said("Not allowed for this project")), ("Cellar", said("stopped##machine"))] {
            let row = entry(app, id)
            XCTAssertFalse(row.isEnabled, "\(id) can be chosen")
            // iOS 26 draws the second line of an entry, but names it nowhere: there the picture has to do.
            if #available(iOS 27, *) { XCTAssertTrue(row.label.contains(why), row.label) }
        }
        entry(app, "Workbench").tap()
        XCTAssertTrue(app.buttons["machine-way-copy"].waitForExistence(timeout: 10))
        reach(app, "machine-mode-text")
        says(app, "machine-mode-text", said("Runs without asking, as you: it can read and change what you can."))
        attach(app, "chat move sheet")
        reach(app, "machine-secrets")
        says(app, "machine-secrets", said("These files go along, with the secrets in them: {names}", ["names": ".env"]))
        press(app, "machine-extra-notes/plan.md")
        attach(app, "chat move files")
        go(app, "machine-move")
        says(app, "machine-open-work", "npm run dev")
        attach(app, "chat move open work")
        machines(server, ["refuse": NSNull()])
        go(app, "machine-move")
        XCTAssertTrue(waitUntilGone(app.buttons["machine-move"], timeout: 10))
        let place = places(server).last
        XCTAssertEqual(place?["place"] as? String, "m1")
        XCTAssertEqual(place?["endWork"] as? Bool, true)
        let files = requests(server, "PUT", "/machine").last?["body"] as? [String: Any]
        XCTAssertEqual(files?["extraFiles"] as? [String], [".env", "notes/plan.md"])
        XCTAssertTrue(waitUntil(timeout: 10) { app.buttons["chat-instance"].label.contains("Workbench") }, app.buttons["chat-instance"].label)
        attach(app, "chat on a machine")
        XCTAssertFalse(app.buttons["chat-codemap"].exists, "There is no code map of a machine")
    }

    /// "Allow" at the chat, signed with this iPhone, leads on to the move as soon as the machine says that it holds.
    func testAllowingLeadsOnToTheMove() throws {
        let server = try requireFixture()
        let app = start(server, ["own": [machine()]], code: Self.code("m1"))
        openMachine(app)
        press(app, "machine-phone-add")
        go(app, "machine-phone-scan")
        app.buttons["machine-camera"].tap()
        go(app, "machine-phone-done")
        // Back to the settings, and out of them.
        for title in [said("Your machines"), said("Settings")] {
            app.navigationBars.buttons.element(boundBy: 0).tap()
            XCTAssertTrue(app.navigationBars[title].waitForExistence(timeout: 10))
        }
        app.navigationBars[said("Settings")].buttons.element(boundBy: 0).tap()
        XCTAssertTrue(waitUntilGone(app.navigationBars[said("Settings")], timeout: 10))
        try openFirstChat(app)
        openPlaces(app)
        entry(app, said("Allow on {name} …", ["name": "Workbench"])).tap()
        go(app, "machine-allow-yes")
        XCTAssertTrue(app.buttons["machine-way-copy"].waitForExistence(timeout: 15), "Allowed, and nothing leads on")
        attach(app, "chat allowed, move sheet")
        go(app, "machine-move")
        XCTAssertTrue(waitUntil(timeout: 10) { self.places(server).last?["place"] as? String == "m1" })
    }

    /// Into a folder that is there, chosen level by level.
    func testIntoAFolder() throws {
        let server = try requireFixture()
        let app = start(server, ["own": [bench]])
        try openFirstChat(app)
        openPlaces(app)
        entry(app, "Workbench").tap()
        press(app, "machine-way-folder")
        press(app, "machine-folder-shop")
        XCTAssertTrue(waitUntil(timeout: 10) { (app.textFields["machine-folder-path"].value as? String) == "/Users/ada/code" }, "What was read is what is chosen")
        attach(app, "chat move into a folder")
        go(app, "machine-move")
        XCTAssertTrue(waitUntil(timeout: 10) { self.places(server).last?["folder"] as? String == "/Users/ada/code" })
    }

    /// Back with work: the chat goes on in a folder of its own, one yes brings the work in, and what did not come is named.
    func testBackAndBringIn() throws {
        let server = try requireFixture()
        let app = start(server, there([
            "copies": [copy("c1", "m1", ["chats": [queueTest], "chatId": Self.fixtureChatId, "home": "machine/w/7"])],
            "came": [["repo": "", "branch": "cbase/Workbench/main", "commits": 3, "open": false], ["repo": "api", "branch": "cbase/Workbench/open", "commits": 0, "open": true]],
            "missed": [["kind": "new-repo", "repo": "scratch"]], "brought": [["repo": "", "state": "done", "paths": [String]()], ["repo": "api", "state": "conflict", "paths": ["src/till.js"], "text": "The same lines were changed here."]],
        ]))
        try openFirstChat(app)
        openPlaces(app)
        app.buttons[said("Server")].firstMatch.tap()
        says(app, "machine-back", said("Its work is fetched from {name} first. The chat then goes on in a folder of its own, on a branch of its own; the project folder stays as it is.", ["name": "Workbench"]))
        attach(app, "chat back sheet")
        go(app, "machine-move")
        says(app, "machine-came-0", said("{n} commits", ["n": "3"]))
        says(app, "machine-came-1", said("open changes"))
        says(app, "machine-home", said("The chat goes on in a folder of its own, on the branch {branch}. The project folder is as it was.", ["branch": "machine/w/7"]))
        XCTAssertTrue(app.buttons["machine-bring-agent"].exists, "The agent cannot be told to bring it in")
        attach(app, "chat work is here")
        go(app, "machine-bring-commit")
        says(app, "machine-brought-1", "The same lines were changed here.")
        attach(app, "chat work brought in")
        go(app, "machine-bring-done")
        XCTAssertTrue(waitUntilGone(app.buttons["machine-bring-done"], timeout: 10))
        XCTAssertFalse(app.buttons["chat-instance"].label.contains("Workbench"), app.buttons["chat-instance"].label)
    }

    /// It goes away while the way back is asked about: the question names the last state instead, and the yes says so to the server.
    func testAwayWhileTheWayBackIsAsked() throws {
        let server = try requireFixture()
        let app = start(server, there())
        try openFirstChat(app)
        openPlaces(app)
        app.buttons[said("Server")].firstMatch.tap()
        says(app, "machine-back", said("Its work is fetched from {name} first. The chat then goes on in a folder of its own, on a branch of its own; the project folder stays as it is.", ["name": "Workbench"]))
        machines(server, ["own": [bench.merging(["connected": false]) { $1 }]])
        changed(server)
        let last = said("The server has the state of {time}. The agent on {name} may still be working until it reconnects.", ["name": "Workbench", "time": "|"]).components(separatedBy: "|").last ?? ""
        says(app, "machine-back", last)
        attach(app, "chat back, away meanwhile")
        go(app, "machine-move")
        XCTAssertTrue(waitUntil(timeout: 10) { self.places(server).last?["lastState"] as? Bool == true })
    }

    /// The machine goes away: the chat says it, also in the middle of a turn, and the way back names the last state the server has.
    func testTheMachineIsAway() throws {
        let server = try requireFixture()
        let app = start(server, there())
        try openFirstChat(app)
        XCTAssertTrue(waitUntil(timeout: 15) { app.buttons["chat-instance"].label.contains("Workbench") })
        XCTAssertFalse(element(app, "chat-machine-notice").exists)
        machines(server, ["own": [bench.merging(["connected": false, "lastSeenAt": Self.ms - 3_600_000]) { $1 }]])
        changed(server)
        let notice = element(app, "chat-machine-notice")
        XCTAssertTrue(notice.waitForExistence(timeout: 10), "Nothing says that the machine is away")
        XCTAssertTrue(app.staticTexts[said("{name} is not connected. Wake it, or continue on the server.", ["name": "Workbench"])].exists)
        attach(app, "chat machine away")
        say(server, ["type": "machine_run", "chatId": Self.fixtureChatId, "reachable": false, "waits": false, "since": Self.ms - 60_000], atChat: true)
        let goesOn = app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", said("{name} is not reachable since {time}. The agent goes on working there; the history follows.", ["name": "Workbench", "time": "|"]).components(separatedBy: "|").last ?? "")).firstMatch
        XCTAssertTrue(goesOn.waitForExistence(timeout: 10))
        attach(app, "chat machine away in a turn")
        app.buttons["machine-to-server"].tap()
        XCTAssertTrue(element(app, "machine-turn-ends").waitForExistence(timeout: 10), "Nothing says that the turn ends")
        attach(app, "chat back without the machine")
        go(app, "machine-move")
        XCTAssertTrue(waitUntil(timeout: 10) { self.places(server).last?["lastState"] as? Bool == true })
        XCTAssertEqual(places(server).last?["when"] as? String, "now")
    }

    /// The copy is made, fails and is given up; a stopped machine, one that is no longer allowed and one without a sign-in say so.
    func testTheLinesAtAChat() throws {
        let server = try requireFixture()
        let making = copy("c9", "m1", ["state": "building", "chatId": Self.fixtureChatId, "fetchedAt": NSNull(), "step": ["step": "send", "done": 3.0e6, "total": 12.0e6]])
        let app = start(server, ["own": [bench], "copies": [making]])
        try openFirstChat(app)
        XCTAssertTrue(app.buttons["machine-give-up"].waitForExistence(timeout: 15))
        attach(app, "chat copy being made")
        machines(server, ["copies": [making.merging(["state": "error", "error": "There is not enough space on Workbench."]) { $1 }]])
        say(server, ["type": "machine_copy", "id": "c9", "state": "error"])
        XCTAssertTrue(app.buttons["machine-again"].waitForExistence(timeout: 10))
        attach(app, "chat copy failed")
        app.buttons["machine-give-up"].tap()
        XCTAssertTrue(waitUntilGone(app.buttons["machine-again"], timeout: 10))
        XCTAssertEqual((requests(server, "DELETE", "/copies/c9").last?["body"] as? [String: Any])?["force"] as? Bool, true)
        // One it is to begin in goes only because the chat gets another place.
        machines(server, ["copies": [making.merging(["begins": true]) { $1 }]])
        say(server, ["type": "machine_copy", "id": "c9", "state": "building"])
        XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", said("Begins on {name}", ["name": "Workbench"]))).firstMatch.waitForExistence(timeout: 10))
        attach(app, "chat begins on a machine")
        app.buttons["machine-give-up"].tap()
        XCTAssertTrue(waitUntil(timeout: 10) { self.places(server).last?["place"] as? String == "server" })
        machines(server, there(["own": [machine("m1", "Workbench", ["state": "stopped", "stopId": "s", "grants": [forProject]])]]))
        say(server, ["type": "harness", "subtype": "chat_settings", "instance": "machine-c1"], atChat: true)
        changed(server)
        let stopped = app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", said("Everything on {name} is stopped.", ["name": "Workbench"]))).firstMatch
        XCTAssertTrue(stopped.waitForExistence(timeout: 10))
        attach(app, "chat machine stopped")
        machines(server, ["own": [machine()]])
        changed(server)
        XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", said("This project is no longer allowed on {name}.", ["name": "Workbench"]))).firstMatch.waitForExistence(timeout: 10))
        attach(app, "chat project not allowed")
        machines(server, ["own": [bench], "checks": ["m1": ["cli": ["codex": ["version": "1", "signedIn": false]]]]])
        changed(server)
        XCTAssertTrue(app.buttons["machine-signin-way"].waitForExistence(timeout: 10), "Codex is not signed in there, and nothing says so")
        attach(app, "chat not signed in there")
        app.buttons["machine-signin-way"].tap()
        XCTAssertTrue(element(app, "machine-state").waitForExistence(timeout: 10), "It does not lead to the machine")
    }

    /// The data of the services: one new database is a choice of two, one that is there stays until it is replaced, and that is asked twice.
    func testTheDataOfTheServices() throws {
        let server = try requireFixture()
        func service(_ id: String, _ copies: String, _ bytes: Any, _ there: Bool) -> [String: Any] { ["id": id, "name": id, "copies": copies, "bytes": bytes, "there": there] }
        let app = start(server, there(["data": ["waits": true, "running": false, "error": "", "services": [service("postgres", "dump", 48_000_000, false).merging(["roles": ["till", "reader"]]) { $1 }, service("redis", "none", NSNull(), false)]]]))
        try openFirstChat(app)
        XCTAssertTrue(app.buttons["machine-data-copy"].waitForExistence(timeout: 15))
        XCTAssertTrue(app.staticTexts[said("{db} is not copied and starts empty.", ["db": "redis"])].exists, "What is not copied is not named")
        attach(app, "chat data question")
        says(app, "machine-data-users", "till, reader")
        app.buttons["machine-data-copy"].tap()
        XCTAssertTrue(element(app, "machine-data-running").waitForExistence(timeout: 10))
        XCTAssertTrue(app.buttons["machine-data-cancel"].exists, "What is being copied cannot be ended")
        attach(app, "chat data is copied")
        let sent = (requests(server, "POST", "/machine/data").last?["body"] as? [String: Any])?["services"] as? [[String: Any]]
        XCTAssertEqual(sent?.first { $0["id"] as? String == "postgres" }?["way"] as? String, "copy")
        machines(server, ["data": ["waits": true, "running": false, "error": "", "services": [service("postgres", "dump", 48_000_000, true), service("events", "dump", 2_000_000, false)]], "say": ["type": "machine_data", "chatId": Self.fixtureChatId]])
        let way = app.buttons["machine-data-way-postgres"]
        XCTAssertTrue(way.waitForExistence(timeout: 10))
        XCTAssertFalse(element(app, "machine-data-lost").exists, "What is there stays by itself")
        way.tap()
        app.buttons[said("Replace it with an empty one")].tap()
        XCTAssertTrue(element(app, "machine-data-lost").waitForExistence(timeout: 5))
        attach(app, "chat data replaced")
        app.buttons["machine-data-start"].tap()
        XCTAssertTrue(app.buttons[said("Delete and start empty")].waitForExistence(timeout: 5))
        attach(app, "chat data asked again")
        XCTAssertEqual(requests(server, "POST", "/machine/data").count, 1, "Sent without the second yes")
        app.buttons[said("Delete and start empty")].tap()
        XCTAssertTrue(waitUntil(timeout: 10) { self.requests(server, "POST", "/machine/data").count == 2 })
    }

    /// The services in the folder there: one line, opened by hand; a port another copy holds is given back by one button; the way back names what ends.
    func testTheServicesThere() throws {
        let server = try requireFixture()
        func service(_ id: Int, _ name: String, _ more: [String: Any] = [:]) -> [String: Any] {
            ["id": id, "name": name, "kind": "web", "port": NSNull(), "startCommand": true, "running": false, "since": NSNull(), "hasLog": false, "away": false, "address": NSNull(), "exposed": [Any](), "waits": NSNull(), "data": false].merging(more) { $1 }
        }
        let other = "\(Self.fixtureProjectId)/machine-c2"
        let app = start(server, there(["services": [service(7, "web", ["port": 3000]), service(8, "worker", ["running": true, "hasLog": true, "data": true, "exposed": [["port": 9229, "program": "node"]]]), service(9, "notes", ["startCommand": false])],
                                       "refuse": ["end": "/7/start", "json": ["code": "PORT_OCCUPIED", "error": "Port 3000 on Workbench is taken by \"web\" of another chat.", "by": ["instance": other, "projectId": Self.fixtureProjectId, "serviceId": 7, "service": "web", "chatId": "x", "chat": "Till"]]]]))
        try openFirstChat(app)
        let line = app.buttons["machine-services"]
        XCTAssertTrue(line.waitForExistence(timeout: 15))
        XCTAssertTrue(line.label.contains("\(said("Services on {name}", ["name": "Workbench"])) · worker"), line.label)
        attach(app, "chat services closed")
        line.tap()
        XCTAssertFalse(app.buttons["machine-service-start-9"].exists, "One without a start command is offered")
        XCTAssertFalse(app.buttons["machine-service-data-7"].exists, "One without data asks about it")
        press(app, "machine-service-data-8")
        XCTAssertTrue(waitUntil(timeout: 10) { (self.requests(server, "POST", "/machine/data").last?["body"] as? [String: Any])?["ask"] as? String == "8" })
        press(app, "machine-service-start-7")
        XCTAssertTrue(app.buttons["machine-service-stop-there-7"].waitForExistence(timeout: 10))
        attach(app, "chat services port taken")
        machines(server, ["refuse": NSNull()])
        app.buttons["machine-service-stop-there-7"].tap()
        XCTAssertTrue(waitUntil(timeout: 10) { line.label.contains("web localhost:3000") }, line.label)
        let orders = (told(server)["seen"] as? [[String: Any]] ?? []).filter { ($0["path"] as? String ?? "").contains("/services/7/") }.suffix(2)
        XCTAssertEqual(orders.map { ($0["body"] as? [String: Any])?["instance"] as? String }, [other, "\(Self.fixtureProjectId)/machine-c1"])
        press(app, "machine-service-log-8")
        XCTAssertTrue(element(app, "machine-service-output-8").waitForExistence(timeout: 10))
        attach(app, "chat services running")
        line.tap()
        openPlaces(app)
        entry(app, said("Server")).tap()
        says(app, "machine-services-end", "web, worker")
        attach(app, "chat back ends services")
    }

    /// A new job of a project may begin on a machine; one that cannot says why, and what follows from the choice stands below it.
    func testAJobOnAMachine() throws {
        let server = try requireFixture()
        let app = start(server, ["own": [bench, machine("m2", "Garage", ["connected": false, "grants": [forProject]])]])
        normalizeToChatsOverview(app)
        openCategory(app, "scheduled")
        XCTAssertTrue(app.buttons["scheduled-new"].waitForExistence(timeout: 12))
        app.buttons["scheduled-new"].tap()
        let field = app.descendants(matching: .any)["scheduled-instructions"]
        XCTAssertTrue(field.waitForExistence(timeout: 8))
        let project = app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", said("Project"))).firstMatch
        XCTAssertTrue(roleInSheet(app, project))
        project.tap()
        app.buttons["Fixture-Projekt"].firstMatch.tap()
        let place = reach(app, "scheduled-machine")
        place.tap()
        XCTAssertFalse(entry(app, "Garage").isEnabled, "One that is not connected can be chosen")
        attach(app, "job places")
        entry(app, "Workbench").tap()
        reach(app, "scheduled-machine-mode")
        XCTAssertTrue(element(app, "scheduled-machine-note").exists)
        attach(app, "job on a machine")
        reach(app, "scheduled-instructions", up: true).tap()
        app.typeText("Test the nightly build")
        let save = app.buttons["scheduled-save"]
        XCTAssertTrue(waitUntilHittable(save, timeout: 8) && getsOperable(save))
        save.tap()
        let sent = { ((self.fixtureJSON(server + "/fixture/scheduled")?["attachments"] as? [[String: Any]])?.last) }
        XCTAssertTrue(waitForFixture(timeout: 8) { sent() != nil }, "The creation did not reach the server")
        XCTAssertEqual(sent()?["machine"] as? String, "m1")
    }

    /// The list names the machine; a machine somebody connected meanwhile is marked at the gear and at the entry until it was looked at.
    func testTheListAndTheMark() throws {
        let server = try requireFixture()
        let app = start(server, there(["own": [bench.merging(["createdAt": Self.ms]) { $1 }]]))
        let meta = app.staticTexts["chat-metadata-\(Self.fixtureChatId)"].firstMatch
        XCTAssertTrue(meta.waitForExistence(timeout: 25))
        XCTAssertTrue(waitUntil(timeout: 10) { meta.label.contains("Workbench") }, meta.label)
        attach(app, "chat list names the machine")
        swipeLeftAcrossScreen(app)
        XCTAssertTrue(waitUntilHittable(app.buttons["drawer-settings"], timeout: 10))
        XCTAssertTrue(app.buttons["drawer-settings"].label.contains("Workbench"), "The gear says nothing of the new machine: \(app.buttons["drawer-settings"].label)")
        attach(app, "drawer new machine")
        app.buttons["drawer-settings"].tap()
        reach(app, "settings-desktopcomputer")
        attach(app, "settings new machine")
        press(app, "settings-desktopcomputer")
        XCTAssertTrue(app.buttons["machine-row-m1"].waitForExistence(timeout: 10))
    }
}
