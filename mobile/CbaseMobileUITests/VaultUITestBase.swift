import XCTest

/// What the tests around the password vault share: a REAL gateway in a throwaway folder that the fixture starts (`/fixture/vault-gateway`, vault-gateway.mjs), the app with an
/// injected lock in front of it, and pictures of every state (see VaultUITests for their language and text size).
class VaultUITestBase: CbaseUITestBase {
    var fixture = "", gateway = ""
    var own = "", reset = ""

    override func tearDown() {
        if testRun?.hasSucceeded == false { attach(XCUIApplication(), "failed") }
        if !fixture.isEmpty { _ = control(["do": "stop"]) }
        super.tearDown()
    }

    // ── Helpers ──

    /// Starting a gateway takes longer than the other switches of the fixture.
    @discardableResult
    func control(_ body: [String: Any]?) -> [String: Any]? {
        var request = URLRequest(url: URL(string: fixture + "/fixture/vault-gateway")!, timeoutInterval: 60)
        if let body {
            request.httpMethod = "POST"
            request.httpBody = try? JSONSerialization.data(withJSONObject: body)
        }
        let done = expectation(description: "vault gateway")
        nonisolated(unsafe) var out: [String: Any]?
        URLSession.shared.dataTask(with: request) { data, response, _ in
            if (response as? HTTPURLResponse)?.statusCode == 200, let data { out = try? JSONSerialization.jsonObject(with: data) as? [String: Any] }
            done.fulfill()
        }.resume()
        wait(for: [done], timeout: 60)
        return out
    }
    func holds(_ key: String) -> Int { control(nil)?[key] as? Int ?? -1 }

    func start(_ what: [String: Any] = [:]) throws {
        fixture = try requireFixture()
        let made = try XCTUnwrap(control(what.merging(["do": "start"]) { a, _ in a }), "The gateway did not start")
        gateway = try XCTUnwrap(made["server"] as? String)
        let passwords = try XCTUnwrap(made["passwords"] as? [String: String])
        own = passwords["own"]!
        reset = passwords["reset"]!
    }

    /// `launched`: the app as it is after a start that has nobody signed in, or somebody already.
    /// `text`: for what shows only with a certain size, whatever size the run is for.
    func app(lock: String = "success", text: String? = nil) -> XCUIApplication {
        let runner = ProcessInfo.processInfo.environment
        var arguments = ["-cbase.mobile.lang", runner["CBASE_VAULT_LANG"] ?? "en"]
        if let size = text ?? runner["CBASE_VAULT_TEXT"] { arguments += ["-UIPreferredContentSizeCategoryName", size] }
        return launchApp(server: gateway, environment: ["CBASE_VAULT_LOCK": lock, "CBASE_VAULT_OPEN_FOR": "900"], launchArguments: arguments, preparation: nil)
    }

    func shot(_ app: XCUIApplication, _ name: String) {
        Thread.sleep(forTimeInterval: 0.6)
        attach(app, "vault \(name)")
    }

    func any(_ app: XCUIApplication, _ id: String) -> XCUIElement { app.descendants(matching: .any).matching(identifier: id).firstMatch }

    func type(_ app: XCUIApplication, _ id: String, _ text: String) {
        _ = any(app, id).waitForExistence(timeout: 8)
        // A list builds its lower rows only when it gets there.
        XCTAssertTrue(roleInSheet(app, any(app, id)), "\(id) is not reachable")
        let field = app.secureTextFields[id].exists ? app.secureTextFields[id] : textEntry(app, id)
        comeToRest(app, field)
        field.tap()
        closePasswordSuggestion(app)
        field.typeText(text)
    }

    func tap(_ app: XCUIApplication, _ id: String) {
        let element = any(app, id)
        XCTAssertTrue(element.waitForExistence(timeout: 15) || roleInSheet(app, element), "\(id) is missing")
        XCTAssertTrue(roleInSheet(app, element) || scrollUp(app, element), "\(id) is not reachable")
        comeToRest(app, element)
        element.tap()
    }

    /// With large text a row can count as hittable while only its upper edge has come into view, and while the list still moves: a tap then lands beside it.
    func comeToRest(_ app: XCUIApplication, _ element: XCUIElement) {
        let bottom = { min(app.frame.maxY - 40, app.keyboards.firstMatch.exists ? app.keyboards.firstMatch.frame.minY : .infinity) }
        for _ in 0..<4 where element.frame.midY > bottom() - 12 {
            app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.45)).press(forDuration: 0.02, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.33)), withVelocity: .default, thenHoldForDuration: 0.05)
        }
        var before = CGRect.null
        _ = waitUntil(timeout: 5) {
            defer { before = element.frame }
            return element.frame == before
        }
    }

    func signIn(_ app: XCUIApplication, _ password: String) {
        XCTAssertTrue(app.textFields["login-username"].waitForExistence(timeout: 25), "No sign-in page")
        clearAndType(app.textFields["login-username"], "ada")
        app.secureTextFields["login-password"].tap()
        app.secureTextFields["login-password"].typeText(password)
        app.buttons["login-submit"].tap()
        declinePasswordSaving(app)
    }

    func openLogins(_ app: XCUIApplication) {
        XCTAssertTrue(app.otherElements["top-bar"].waitForExistence(timeout: 25), "The shell did not open")
        swipeLeftAcrossScreen(app)
        XCTAssertTrue(app.buttons["drawer-settings"].waitForExistence(timeout: 8))
        comeToRest(app, app.buttons["drawer-settings"])
        app.buttons["drawer-settings"].tap()
        tap(app, "settings-key")
    }

    /// Signed in, with the list of logins on screen.
    func logins(lock: String = "success", vault: Bool = true, text: String? = nil) throws -> XCUIApplication {
        try start(["vault": vault])
        let app = app(lock: lock, text: text)
        signIn(app, own)
        openLogins(app)
        return app
    }
    func value(_ app: XCUIApplication, _ id: String) -> String { app.staticTexts[id].firstMatch.label }
}
