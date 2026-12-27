import XCTest

/// Machines without a machine: what the fixture answers about them (mobile/test-fixtures/chat-gateway/routes-machines.mjs), in the forms of the servers.
///
/// Every state is attached as a picture. The look (`LookUITestBase`): `TEST_RUNNER_CBASE_MACHINES_LANG`, `…_THEME`, `…_SIZE`.
class MachinesUITestBase: LookUITestBase {
    override var family: String { "MACHINES" }
    static var ms: Double { (Date().timeIntervalSince1970 * 1000).rounded() }
    /// What stands on the screen of a machine after `cbase-machine phone`.
    static func code(_ machine: String) -> String {
        let secret = Data("fixture-secret-of-exactly-32-byt".utf8).base64EncodedString().replacingOccurrences(of: "=", with: "").replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_")
        return "cbase-approver:1:\(machine):\(secret)"
    }

    func machine(_ id: String = "m1", _ name: String = "Workbench", _ more: [String: Any] = [:]) -> [String: Any] {
        ["id": id, "name": name, "platform": ["os": "darwin", "arch": "arm64", "name": "macOS 27.0"], "version": "0.19.0", "maxChats": 2, "state": "ok", "stopId": NSNull(), "connected": true, "lastSeenAt": Self.ms - 60_000,
         "createdAt": 1000, "rev": 1, "grants": [Any](), "approvers": [Any](), "startApproved": false, "log": ["count": 1284, "at": Self.ms - 60_000, "brokenAt": NSNull()]].merging(more) { $1 }
    }
    func grant(_ kind: String, _ ref: String, _ name: String, confirmed: Bool = true, approved: Bool = false) -> [String: Any] {
        ["grant": "\(kind)-\(ref)", "kind": kind, "ref": ref, "name": name, "confirmed": confirmed, "approved": approved]
    }
    var forProject: [String: Any] { grant("project", Self.fixtureProjectId, "Fixture-Projekt") }
    func copy(_ id: String, _ machine: String = "m1", _ more: [String: Any] = [:]) -> [String: Any] {
        ["id": id, "machineId": machine, "kind": "copy", "projectId": Self.fixtureProjectId, "workspaceId": Self.fixtureWorkspaceId, "root": "/Users/ada/cbase/fixture/project", "state": "ready", "fetchedAt": Self.ms - 600_000, "createdAt": 2000,
         "size": 1.2e9, "chatId": NSNull(), "dirty": false, "step": NSNull(), "branches": [Any](), "notes": [Any](), "missed": [Any](), "error": "", "chats": [Any]()].merging(more) { $1 }
    }
    var queueTest: [String: Any] { ["id": Self.fixtureChatId, "title": "Queue-Test"] }

    func machines(_ server: String, _ body: [String: Any]) { XCTAssertNotNil(fixturePost(server + "/fixture/machines", body: body)) }
    func told(_ server: String) -> [String: Any] { fixtureJSON(server + "/fixture/machines") ?? [:] }
    func requests(_ server: String, _ method: String, _ end: String) -> [[String: Any]] {
        (told(server)["seen"] as? [[String: Any]] ?? []).filter { $0["method"] as? String == method && ($0["path"] as? String ?? "").hasSuffix(end) }
    }
    func start(_ server: String, _ world: [String: Any], keys: String = "success", code: String? = nil) -> XCUIApplication {
        launchApp(server: server, environment: ["CBASE_MACHINE_KEYS": keys].merging(code.map { ["CBASE_MACHINE_CODE": $0] } ?? [:]) { $1 }, launchArguments: chosenLook, preparation: { self.machines(server, world) })
    }

    /// Something in a list, wherever it stands: it has to be reachable, not only to exist.
    @discardableResult
    func reach(_ app: XCUIApplication, _ id: String, up: Bool = false) -> XCUIElement {
        let e = element(app, id)
        // Asked only for what lies on the screen: `isHittable` of a row outside of it fails the test ("Activation point invalid"). And a row that has
        // scrolled below the title or past it is called hittable, but the tap is the title's.
        let reachable = {
            guard e.exists, e.frame.height > 1 else { return false }
            let before = e.frame, middle = CGPoint(x: before.midX, y: before.midY)
            // Below a sheet that is still closing, or in a list that is still rolling, it is somewhere else when the tap comes.
            Thread.sleep(forTimeInterval: 0.25)
            guard e.exists, e.frame == before else { return false }
            return app.frame.contains(middle) && app.navigationBars.allElementsBoundByIndex.allSatisfy { middle.y > $0.frame.maxY + 16 } && e.isHittable
        }
        if e.waitForExistence(timeout: 4), reachable() { return e }
        // Down to the end of the list, then up again: after a sheet the list stands where it was.
        for down in [!up, up] {
            for _ in 0..<20 {
                if reachable() { return e }
                // Above the keyboard: a drag that begins on it moves nothing.
                let low: CGFloat = app.keyboards.firstMatch.exists ? 0.5 : 0.75, from: CGFloat = down ? low : 0.35, to: CGFloat = down ? 0.35 - (0.75 - low) / 2 : low
                app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: from)).press(forDuration: 0.02, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: to)), withVelocity: .default, thenHoldForDuration: 0.05)
            }
        }
        XCTAssertTrue(reachable(), "\(id) cannot be reached")
        return e
    }
    /// A name in a field whose text stands at the right: a tap in the middle would set the cursor before it.
    func rename(_ field: XCUIElement, _ text: String) {
        XCTAssertTrue(field.waitForExistence(timeout: 10))
        field.coordinate(withNormalizedOffset: CGVector(dx: 0.99, dy: 0.5)).tap()
        field.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: ((field.value as? String) ?? "").count) + text)
    }
    /// `up`: it stands above what was tapped last, so the way there does not lead to the end of the list first.
    func press(_ app: XCUIApplication, _ id: String, up: Bool = false) { reach(app, id, up: up).tap() }
    /// The big button of a sheet: it has to come into view above the bottom edge.
    func go(_ app: XCUIApplication, _ id: String) {
        let b = app.buttons[id].firstMatch
        if !b.waitForExistence(timeout: 10) || !b.isHittable { reach(app, id) }
        XCTAssertTrue(waitUntil(timeout: 10) { b.isEnabled }, "\(id) stays locked")
        b.tap()
    }
    func says(_ app: XCUIApplication, _ id: String, _ text: String, _ message: String = "") {
        let e = element(app, id)
        XCTAssertTrue(waitUntil(timeout: 10) { e.exists && e.label.contains(text) }, "\(message) \(id): \(e.exists ? e.label : "missing")")
    }
    func openMachines(_ app: XCUIApplication) {
        XCTAssertTrue(app.buttons["overview-new-chat"].waitForExistence(timeout: 25))
        swipeLeftAcrossScreen(app)
        XCTAssertTrue(waitUntilHittable(app.buttons["drawer-settings"], timeout: 10))
        app.buttons["drawer-settings"].tap()
        press(app, "settings-desktopcomputer")
    }
    func openMachine(_ app: XCUIApplication, _ id: String = "m1") {
        openMachines(app)
        press(app, "machine-row-\(id)")
        XCTAssertTrue(element(app, "machine-state").waitForExistence(timeout: 10))
    }
}
