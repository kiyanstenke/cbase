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

    /// The server is still starting when the app does: the list of workspaces fails once, then the notified chat opens, and without a
    /// notification the chats are listed.
    /// Counter-tests: without the loop in `AppState.attach` neither comes (red); without the restoring in `loadWorkspaces` for a later try
    /// an empty new chat stands there instead of the notified one (red).
    func testAFailedStartIsCaughtUp() throws {
        let server = try requireFixture()
        let failOnce = { self.answer(server, ["path": "/api/workspaces", "status": 503, "times": 1, "json": ["error": "The server is starting"]]) }
        let app = launchApp(server: server, environment: fixturePush, preparation: failOnce)
        XCTAssertTrue(waitUntil(timeout: 30) { self.chatIsOpen(app) }, "The notified chat is not open")
        app.terminate()

        let again = launchApp(server: server, preparation: failOnce)
        let chat = again.buttons.matching(NSPredicate(format: "identifier BEGINSWITH %@", "overview-chat-")).firstMatch
        XCTAssertTrue(chat.waitForExistence(timeout: 30), "The chats are not listed")
    }

    /// Only the place is needed to open a chat, not the numbers of the workspace: with its overview still under way the chat stands open.
    /// Counter-test: with `await reloadOverview()` in `AppState.loadWorkspaces` the chat waits for it (red).
    func testANotificationDoesNotWaitForTheOverview() throws {
        let server = try requireFixture()
        let app = launchApp(server: server, environment: fixturePush, preparation: {
            self.answer(server, ["path": "/api/workspaces/\(Self.fixtureWorkspaceId)/overview", "hold": true])
        })
        XCTAssertTrue(waitUntil(timeout: 25) { self.chatIsOpen(app) }, "The chat waits for the overview")
        XCTAssertGreaterThan(held(server), 0, "The overview is not under way: this proves nothing")
        answer(server, ["release": true])
    }

    /// Two notifications, the answer the first one waits for comes last: the chat of the second one stays open.
    /// Counter-test: without the numbers of `AppState.startOpening` the first one takes over, "Chat not found" (red).
    func testTheNewerNotificationWins() throws {
        let server = try requireFixture()
        let app = launchApp(server: server)
        XCTAssertTrue(app.buttons["overview-new-chat"].waitForExistence(timeout: 25))
        XCTAssertTrue(waitForFixture(timeout: 15) { self.fixtureSeen(server, "GET /api/events") > 0 })
        // A workspace the app does not know yet: it reads the list again, and that answer is held.
        _ = fixturePost(server + "/fixture/second-workspace", body: ["on": true])
        answer(server, ["path": "/api/workspaces", "hold": true])
        let tap = { (payload: [String: String]) in _ = self.fixturePost(server + "/fixture/global-event", body: ["type": "fixture/opened-push", "payload": payload]) }
        tap(push(Self.fixtureWorkspaceId2, "20000000-0000-4000-8000-0000000000aa"))
        XCTAssertTrue(waitForFixture(timeout: 10) { self.held(server) > 0 }, "The first notification does not wait for anything")
        tap(push(Self.fixtureWorkspaceId, Self.fixtureChatId))
        XCTAssertTrue(waitUntil(timeout: 15) { self.chatIsOpen(app) }, "The second notification does not open its chat")
        answer(server, ["release": true])
        XCTAssertFalse(app.staticTexts["Chat not found"].waitForExistence(timeout: 5), "The older notification took over")
        XCTAssertTrue(chatIsOpen(app))
        XCTAssertEqual(fixtureSeen(server, "GET /api/workspaces/\(Self.fixtureWorkspaceId2)/overview"), 0, "The older one's workspace was entered")
    }

    /// A notification belongs to the account that got it: tapped while signed out, it does not lead the next account anywhere.
    /// Counter-test: without `dropForeignNotification` the chat opens for the other account too (red).
    func testANotificationOfAnotherAccountIsDropped() throws {
        let server = try requireFixture()
        let app = launchApp(server: server, environment: fixturePush, launchArguments: ["-cbase.mobile.lastSession", "\(server)|somebody-else"])
        let list = app.buttons["overview-new-chat"]
        XCTAssertTrue(list.waitForExistence(timeout: 25))
        XCTAssertTrue(waitForFixture(timeout: 15) { self.fixtureSeen(server, "GET /api/workspaces/\(Self.fixtureWorkspaceId)/overview") > 0 })
        XCTAssertTrue(waitUntil(timeout: 5) { list.isHittable })
        XCTAssertEqual(fixtureSeen(server, "GET /api/chats/\(Self.fixtureChatId)"), 0, "The other account's chat was opened")
    }

    // ── Signing out ────────────────────────────────────────────────────────

    /// The server refuses the sign-out: the app is signed out all the same, without the session's cookie, and says that the server did not
    /// confirm.
    /// Counter-tests: without `forgetCookies` the next request still carries the session (red); without `notice` nothing is said (red).
    func testSigningOutWithoutTheServerSaysSo() throws {
        let server = try requireFixture()
        let app = launchApp(server: server, preparation: {
            self.answer(server, ["path": "/gw/info", "cookie": "fixture-session=1"])
            self.answer(server, ["method": "POST", "path": "/gw/logout", "status": 503, "json": ["error": "The server is starting"]])
            self.answer(server, ["method": "POST", "path": "/gw/login", "status": 401, "json": ["error": "Wrong password"]])
        })
        signOut(app)
        let name = app.textFields["login-username"]
        XCTAssertTrue(name.waitForExistence(timeout: 15), "Signing out does not lead to the login")
        let notice = app.descendants(matching: .any)["session-notice"].firstMatch
        XCTAssertTrue(notice.waitForExistence(timeout: 5), "Nothing says that the server did not confirm")
        XCTAssertTrue(notice.label.contains("The server is starting"), notice.label)
        attach(app, "Signed out without the server")
        XCTAssertEqual(cookie(server, "POST /gw/logout"), "fixture-session=1", "The session never had the cookie: this proves nothing")
        clearAndType(name, "mobile-fixture")
        clearAndType(app.secureTextFields["login-password"], "fixture-password")
        app.buttons["login-submit"].tap()
        XCTAssertTrue(waitForFixture(timeout: 10) { self.fixtureSeen(server, "POST /gw/login") == 1 })
        XCTAssertEqual(cookie(server, "POST /gw/login"), "", "The old session's cookie is still there")
    }

    private func signOut(_ app: XCUIApplication) {
        XCTAssertTrue(app.buttons["overview-new-chat"].waitForExistence(timeout: 25))
        selectLocation(app, "profile")
        let signOut = app.buttons["account-logout"]
        XCTAssertTrue(signOut.waitForExistence(timeout: 10))
        XCTAssertTrue(scrollUntilHittable(app, signOut))
        signOut.tap()
        let confirm = app.buttons.matching(NSPredicate(format: "label == %@ AND identifier != %@", "Sign out", "account-logout")).firstMatch
        XCTAssertTrue(confirm.waitForExistence(timeout: 8))
        confirm.tap()
    }

    /// The app's cookie store on disk once it holds the session; the system writes it some seconds after a change. (Simulator: the
    /// containers of the apps lie side by side.)
    private func sessionIsOnDisk() -> Bool {
        let apps = URL(fileURLWithPath: NSHomeDirectory()).deletingLastPathComponent()
        return ((try? FileManager.default.contentsOfDirectory(at: apps, includingPropertiesForKeys: nil)) ?? []).contains {
            (try? Data(contentsOf: $0.appendingPathComponent("Library/Cookies/dev.cbase.mobile.binarycookies")))?.range(of: Data("fixture-session".utf8)) != nil
        }
    }

    /// The server says nothing at all: the login stands there while the farewell is still under way, and an app closed during that wait is
    /// signed out at its next start. Counter-tests: with the cookies forgotten only after the farewell, or without `signedOutOf` (the system writes
    /// its cookie store to disk later), the next start still carries the session (red).
    func testSigningOutDoesNotWaitForASilentServer() throws {
        let server = try requireFixture()
        let farewell = "DELETE /gw/push/devices/current"
        let app = launchApp(server: server, preparation: {
            self.answer(server, ["path": "/gw/info", "cookie": "fixture-session=1; Max-Age=86400"])
            self.answer(server, ["method": "DELETE", "path": "/gw/push/devices/current", "hold": true])
        })
        XCTAssertTrue(waitForFixture(timeout: 60) { self.sessionIsOnDisk() }, "No session survives a start: this proves nothing")
        signOut(app)
        XCTAssertTrue(app.textFields["login-username"].waitForExistence(timeout: 5), "The login waits for the server")
        XCTAssertEqual(held(server), 1, "The farewell is not under way: this proves nothing")
        XCTAssertEqual(cookie(server, farewell), "fixture-session=1", "The farewell does not say whose session it is")
        app.terminate()
        // The fixture knows no login wall, so what counts is what the next start sends.
        _ = launchApp(server: server)
        XCTAssertTrue(waitForFixture(timeout: 20) { self.fixtureSeen(server, "GET /gw/info") > 0 })
        XCTAssertEqual(cookie(server, "GET /gw/info"), "", "The next start still carries the session")
    }

    /// What the gateway itself says when it is asked: a refusal behind `/api` alone does not end a session, the user's container could have sent it.
    private static let nobodySignedIn: [String: Any] = ["path": "/gw/info", "times": 1, "json": ["gateway": true, "setup": false, "authenticated": false]]

    /// The session has ended on the server (another device, a new password): the login with that sentence, not an app full of error lines.
    /// Counter-test: without `onSessionEnded` in `APIClient.validate` the app stays where it is (red).
    func testAnEndedSessionLeadsToTheLogin() throws {
        let server = try requireFixture()
        let app = launchApp(server: server)
        XCTAssertTrue(app.buttons["overview-new-chat"].waitForExistence(timeout: 25))
        openSettings(app, page: "Hooks")
        // The next request of all: the services' own poll, every few seconds.
        answer(server, Self.nobodySignedIn)
        answer(server, ["path": "/api/project-services", "status": 401, "json": ["error": "Not signed in", "gateway": true]])
        let notice = app.descendants(matching: .any)["session-notice"].firstMatch
        XCTAssertTrue(notice.waitForExistence(timeout: 45), "Nothing says that the session has ended")
        XCTAssertTrue(notice.label.contains("Your session has ended"), notice.label)
        XCTAssertTrue(waitUntilHittable(app.textFields["login-username"], timeout: 10), "The login is not usable")
        attach(app, "An ended session")
    }

    /// The sign-in lies over the app that stood there: the open form is there again with its text, the refusal of a request the ended session
    /// had sent does not end the next one, and the form can be saved.
    /// Counter-test: without `shellStands = true` the form is gone (red). That a late refusal ends nothing is held by `era` and by asking the gateway, each measured in
    /// web/test/ios-session.test.mjs.
    func testAFormOutlivesAnEndedSession() throws {
        let (server, app) = try formUnderAnEndedSession()
        signIn(app)
        let field = app.descendants(matching: .any)["scheduled-instructions"].firstMatch
        XCTAssertTrue(waitUntilHittable(field, timeout: 20), "The open form is gone")
        XCTAssertEqual(field.value as? String, "Test the nightly build", "The text of the form is gone")
        XCTAssertFalse(app.textFields["login-username"].exists)
        let polls = fixtureSeen(server, "GET /api/project-services")
        answer(server, ["release": true])
        XCTAssertTrue(waitForFixture(timeout: 40) { self.fixtureSeen(server, "GET /api/project-services") >= polls + 2 }, "The app asks nothing any more")
        XCTAssertFalse(app.textFields["login-username"].exists, "The refusal of an earlier session ended this one")
        attach(app, "A form after signing in again")
        app.buttons["scheduled-save"].tap()
        XCTAssertTrue(waitForFixture(timeout: 10) { (self.fixtureJSON(server + "/fixture/scheduled")?["attachments"] as? [[String: Any]])?.isEmpty == false }, "The form cannot be saved")
    }

    /// Somebody else signs in where a session ended: nothing of the one before is there.
    /// Counter-test: without the comparison of the accounts in `SessionStore.begin` the form stands there (red).
    func testAnotherAccountFindsNothingOfTheOneBefore() throws {
        let (server, app) = try formUnderAnEndedSession()
        let other: [String: Any] = ["username": "somebody-else", "role": "user"]
        answer(server, ["method": "POST", "path": "/gw/login", "json": ["user": other]])
        signIn(app, as: "somebody-else") // an answer for another name than the one typed is refused
        XCTAssertTrue(waitUntilHittable(app.buttons["overview-new-chat"], timeout: 25), "The new shell does not come")
        XCTAssertFalse(app.descendants(matching: .any)["scheduled-instructions"].exists, "The form of the one before is there")
    }

    private func signIn(_ app: XCUIApplication, as name: String = "mobile-fixture") {
        clearAndType(app.textFields["login-username"], name)
        clearAndType(app.secureTextFields["login-password"], "fixture-password")
        app.buttons["login-submit"].tap()
        declinePasswordSaving(app)
    }

    /// A new scheduled job with text in it, a request of this session under way that will be refused only at `release`, and the session over.
    private func formUnderAnEndedSession() throws -> (String, XCUIApplication) {
        let server = try requireFixture()
        let over: [String: Any] = ["error": "Not signed in", "gateway": true]
        let app = launchApp(server: server, preparation: {
            self.answer(server, ["method": "POST", "path": "/gw/login", "json": ["user": ["username": "mobile-fixture", "role": "admin"]]])
        })
        normalizeToChatsOverview(app)
        openCategory(app, "scheduled")
        app.buttons["scheduled-new"].tap()
        let field = app.descendants(matching: .any)["scheduled-instructions"].firstMatch
        XCTAssertTrue(field.waitForExistence(timeout: 8))
        field.tap()
        field.typeText("Test the nightly build")
        answer(server, ["path": "/api/workspaces", "hold": true, "times": 1, "status": 401, "json": over])
        // Every return to the app asks for the workspaces.
        XCUIDevice.shared.press(.home)
        app.activate()
        XCTAssertTrue(waitForFixture(timeout: 15) { self.held(server) == 1 }, "No request is under way: this proves nothing")
        answer(server, Self.nobodySignedIn)
        answer(server, ["path": "/api/project-services", "status": 401, "times": 1, "json": over])
        XCTAssertTrue(waitUntilHittable(app.textFields["login-username"], timeout: 45), "The ended session does not lead to the login")
        return (server, app)
    }

    /// The server writes to this app in its language and with its clock: said at the start and on every return, not only when it is changed.
    /// Counter-test: without `reportLanguage` in `AppShell` nothing is said (red).
    func testTheAppSaysItsLanguageAndZone() throws {
        let server = try requireFixture()
        let app = launchApp(server: server, launchArguments: ["-cbase.mobile.lang", "de"])
        let said = { self.fixtureSettings(server)?["uiLang"] as? [String: Any] }
        XCTAssertTrue(waitForFixture(timeout: 25) { said()?["lang"] as? String == "de" }, "The start says nothing")
        XCTAssertEqual(said()?["zone"] as? String, TimeZone.current.identifier)
        let reports = said()?["reports"] as? Int ?? 0
        XCUIDevice.shared.press(.home)
        app.activate()
        XCTAssertTrue(waitForFixture(timeout: 15) { said()?["reports"] as? Int ?? 0 > reports }, "The return says nothing")
    }

    // ── Refused changes ────────────────────────────────────────────────────

    /// The change is made far down in a long list: its reason stands above the list, in sight.
    /// Counter-test: with the line inside the list instead of `toldAbove` it is out of sight (red).
    func testAReasonIsInSightInALongList() throws {
        let server = try requireFixture()
        let base = "/api/projects/\(Self.fixtureProjectId)/services"
        let app = launchApp(server: server, preparation: {
            let services = (1...16).map { n -> [String: Any] in
                ["id": n, "name": "Service \(n)", "kind": "frontend", "port": 3000 + n, "tech": "Next.js", "dir": "shop", "startCommand": "npm run dev",
                 "description": "", "status": ["running": true]]
            }
            self.answer(server, ["path": base, "json": ["services": services]])
            self.answer(server, ["method": "POST", "path": base + "/16/stop", "json": ["stopped": false, "error": "Port 3016 belongs to another process."]])
        })
        openServices(app)
        let stop = app.buttons["service-stop-16"]
        XCTAssertTrue(scrollUntilHittable(app, stop, attempts: 12), "The last service is out of reach")
        stop.tap()
        let reason = failure(app, "Port 3016 belongs to another process.")
        XCTAssertTrue(reason.waitForExistence(timeout: 10), "The reason of the failed stop is missing")
        // By its place, not by `isHittable`: that asks for the element at its middle, and names the row that has scrolled under the line.
        XCTAssertTrue(app.frame.contains(reason.frame) && reason.frame.maxY < stop.frame.minY, "The reason stands out of sight: \(reason.frame)")
        attach(app, "A reason above a long list")
    }

    /// A long reason in the largest type leaves the page usable, can be read to its end and put away for good.
    /// Counter-tests: without the limit it covers two thirds of the page (red); without the button it stays (red).
    func testALongReasonLeavesThePageUsable() throws {
        let server = try requireFixture()
        let base = "/api/projects/\(Self.fixtureProjectId)/services"
        let words = "driver failed programming external connectivity on endpoint shop (5f2b9c): Bind for 0.0.0.0:3007 failed: port is already allocated. "
        let app = launchApp(server: server, launchArguments: ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXL"], preparation: {
            self.answer(server, ["path": base, "json": ["services": [["id": 7, "name": "Shop", "kind": "frontend", "port": 3007, "tech": "Next.js",
                "dir": "shop", "startCommand": "npm run dev", "description": "", "status": ["running": true]]]]])
            self.answer(server, ["method": "POST", "path": base + "/7/stop", "json": ["stopped": false, "error": words + words + words + "The end."]])
        })
        openServices(app)
        let stop = app.buttons["service-stop-7"]
        XCTAssertTrue(stop.waitForExistence(timeout: 15))
        XCTAssertTrue(scrollUntilHittable(app, stop))
        stop.tap()
        let reason = failure(app, "The end.")
        XCTAssertTrue(reason.waitForExistence(timeout: 10), "The reason of the failed stop is missing")
        attach(app, "A long reason in large type")
        let page = app.frame.height, close = app.buttons["change-failed-close"]
        XCTAssertGreaterThan(reason.frame.height, page / 3, "The reason fits: this proves nothing")
        let box = app.scrollViews.containing(NSPredicate(format: "identifier == 'change-failed'")).allElementsBoundByIndex.map(\.frame.height).min() ?? page
        XCTAssertLessThanOrEqual(box, page / 3 + 1, "The reason covers the page")
        let top = reason.frame.minY, middle = app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: 150, dy: top + box / 2))
        middle.press(forDuration: 0.05, thenDragTo: middle.withOffset(CGVector(dx: 0, dy: -box)))
        XCTAssertTrue(waitUntil(timeout: 5) { reason.frame.minY < top - 40 }, "The rest of the reason cannot be read")
        XCTAssertTrue(waitUntilHittable(close, timeout: 5))
        close.tap()
        XCTAssertTrue(waitUntilGone(reason, timeout: 5), "The reason cannot be put away")
        let readings = fixtureSeen(server, "GET " + base)
        XCTAssertTrue(waitForFixture(timeout: 30) { self.fixtureSeen(server, "GET " + base) >= readings + 2 })
        XCTAssertFalse(reason.exists, "The next reading of the list brings it back")
    }
    private func openServices(_ app: XCUIApplication) {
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
    }

    /// The answer to a question did not get through: the card is usable again, and the second tap arrives.
    /// Counter-test: with a `sent` of its own in `AskCardView` the options stay locked (red).
    func testAQuestionCardIsUsableAfterAFailedSend() throws {
        let server = try requireFixture()
        let route = "/api/chats/\(Self.fixtureChatId)/ask-answer"
        let app = launchApp(server: server, preparation: {
            _ = self.fixturePost(server + "/fixture/ask", body: ["open": true])
            self.answer(server, ["method": "POST", "path": route, "status": 503, "times": 1, "json": ["error": "The server is starting"]])
        })
        try openFirstChat(app)
        let composer = app.descendants(matching: .any)["chat-composer"].firstMatch
        XCTAssertTrue(composer.waitForExistence(timeout: 20))
        composer.tap()
        composer.typeText("Discuss the plan")
        app.buttons["chat-send"].tap()
        let option = app.buttons.matching(identifier: "ask-option-0-1").firstMatch
        XCTAssertTrue(option.waitForExistence(timeout: 25), "The question card is missing")
        XCTAssertTrue(scrollUntilHittable(app, option))
        option.tap()
        XCTAssertTrue(waitForFixture(timeout: 10) { self.fixtureSeen(server, "POST " + route) == 1 })
        XCTAssertTrue(waitUntil(timeout: 10) { option.isEnabled }, "The card stays dead after a failed send")
        XCTAssertTrue(scrollUntilHittable(app, option))
        option.tap()
        XCTAssertTrue(waitForFixture(timeout: 10) { self.fixtureJSON(server + "/fixture/ask")?["requestId"] as? String == "fixture-ask-1" }, "The second try does not arrive")
    }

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
        openServices(app)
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

    /// A text written as an artifact: refused twice with the same words it still stands there, with the reason above it; the sheet cannot be
    /// pulled away, and its ✕ asks. Untouched it closes at once.
    /// Counter-tests: `error.isEmpty` compared with the chat's error as before closes on the second try (red); without `.cbEditorClose` the
    /// pull closes it (red).
    func testATypedTextIsNotThrownAway() throws {
        let server = try requireFixture()
        let app = launchApp(server: server, preparation: {
            self.answer(server, ["path": "/api/chats/\(Self.fixtureChatId)/artifacts/upload", "method": "POST", "status": 503, "json": ["error": "The server is starting"]])
        })
        try openArtifacts(app)
        let new = app.buttons["Paste text as an artifact"], close = app.buttons["chat-artifact-text-close"], text = app.textViews["chat-artifact-text"]
        let name = app.textFields["chat-artifact-text-title"]
        XCTAssertTrue(waitUntilHittable(new, timeout: 20))
        new.tap()
        XCTAssertTrue(waitUntilHittable(close, timeout: 10))
        close.tap()
        XCTAssertTrue(close.waitForNonExistence(timeout: 5), "An untouched sheet does not close at once")

        new.tap()
        XCTAssertTrue(waitUntilHittable(text, timeout: 10))
        name.tap()
        name.typeText("Notes")
        text.tap()
        text.typeText("Written on the way")
        let save = app.buttons["Save"].firstMatch
        for round in 1...2 {
            XCTAssertTrue(waitUntilHittable(save, timeout: 10))
            save.tap()
            XCTAssertTrue(waitForFixture(timeout: 10) { self.fixtureSeen(server, "POST /api/chats/\(Self.fixtureChatId)/artifacts/upload") >= round })
            XCTAssertTrue(app.staticTexts.matching(NSPredicate(format: "label CONTAINS 'The server is starting'")).firstMatch.waitForExistence(timeout: 10),
                          "The refused text does not say why")
        }
        XCTAssertFalse(text.waitForNonExistence(timeout: 2), "The second refusal with the same words closed the sheet")
        attach(app, "A text that could not be stored")
        let title = app.navigationBars["Text as an artifact"]
        title.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.2)).press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.95)))
        XCTAssertFalse(text.waitForNonExistence(timeout: 2), "One pull threw the text away")
        XCTAssertEqual(text.value as? String, "Written on the way")

        close.tap()
        let discard = app.buttons["Discard changes"].firstMatch
        XCTAssertTrue(discard.waitForExistence(timeout: 5), "The ✕ does not ask")
        XCTAssertTrue(text.exists)
        attach(app, "The question before a text goes")
        discard.tap()
        XCTAssertTrue(close.waitForNonExistence(timeout: 5), "The yes does not close")
    }

    /// Two hyphens and a quote on the keyboard stay what they are where code is written: in a field with a monospaced font, in one without
    /// autocorrection, and among an MCP server's arguments. In the composer, prose, iOS still replaces them, so the keyboard does it here.
    /// Counter-test: without `PlainTyping.install` all of them get a dash and a curly quote (red).
    func testCodeIsKeptAsTyped() throws {
        let server = try requireFixture()
        let app = launchApp(server: server)
        func typed(_ field: XCUIElement) -> String {
            XCTAssertTrue(waitUntilHittable(field, timeout: 10))
            field.tap()
            XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 10))
            app.typeText("x")
            app.keyboards.keys["more"].firstMatch.tap()
            for key in ["-", "-", "\""] { app.keyboards.keys[key].firstMatch.tap() }
            return field.value as? String ?? ""
        }
        try openFirstChat(app)
        XCTAssertEqual(typed(app.textViews["chat-composer"]).prefix(2), "x—", "The keyboard replaces nothing here: this proves nothing")
        app.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 5))
        app.terminate()

        app.launch()
        try openArtifacts(app)
        let new = app.buttons["Paste text as an artifact"]
        XCTAssertTrue(waitUntilHittable(new, timeout: 20))
        new.tap()
        XCTAssertEqual(typed(app.textViews["chat-artifact-text"]), "x--\"")
        app.terminate()

        app.launch()
        XCTAssertTrue(app.buttons["overview-new-chat"].waitForExistence(timeout: 25))
        openCategory(app, "vars")
        app.buttons["vars-new"].tap()
        XCTAssertTrue(app.buttons["Save"].waitForExistence(timeout: 8))
        app.segmentedControls.firstMatch.buttons.element(boundBy: 3).tap()
        XCTAssertEqual(typed(app.textViews["var-value"]), "x--\"")
        app.terminate()

        app.launch()
        XCTAssertTrue(app.buttons["overview-new-chat"].waitForExistence(timeout: 25))
        openCategory(app, "mcp")
        app.buttons["mcp-new"].tap()
        XCTAssertEqual(typed(app.textViews["mcp-arguments"]), "x--\"")
        XCTAssertEqual(typed(app.textFields["npx"]), "npxx--\"", "A field of one line, prefilled")
        attach(app, "Arguments as typed")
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

    /// A file older than the list reaches, fetched for sharing: "Share" stays, however often the list is read.
    /// Counter-test: with the number of the reading in `OutputState.unlisted` "Download" is back after the next one (red).
    func testAnUnlistedOutputStaysReadyForSharing() throws {
        let server = try requireFixture()
        let list = "/api/chats/\(Self.fixtureChatId)/outputs"
        let app = launchApp(server: server)
        try openArtifacts(app)
        let entry = app.buttons["outputs-entry-point"]
        XCTAssertTrue(entry.waitForExistence(timeout: 20))
        entry.tap()
        let file = app.buttons["outputs-file-review-31.md"].firstMatch
        XCTAssertTrue(file.waitForExistence(timeout: 15))
        file.tap()
        XCTAssertTrue(app.navigationBars["review-31.md"].waitForExistence(timeout: 15))
        answer(server, ["path": list, "json": ["roots": ["/srv/cbase/outputs/fixture"], "total": 2500, "clipped": true, "max": 2000,
            "entries": [["path": "newer.md", "size": 9, "changed": 1_795_900_000_000, "internal": false]]]])
        let before = fixtureSeen(server, "GET " + list)
        XCTAssertTrue(waitForFixture(timeout: 30) { self.fixtureSeen(server, "GET " + list) > before }, "The list is not read again")
        XCTAssertTrue(app.buttons["file-download"].waitForExistence(timeout: 10))
        app.buttons["file-download"].tap()
        let share = app.buttons["file-share"]
        XCTAssertTrue(share.waitForExistence(timeout: 10))
        let fetched = fixtureSeen(server, "GET " + list)
        XCTAssertTrue(waitForFixture(timeout: 45) { self.fixtureSeen(server, "GET " + list) >= fetched + 2 }, "The list is not read again: this proves nothing")
        XCTAssertTrue(share.exists, "The next reading of the list took \"Share\" away")
    }

    /// `src/receipt.ts:150` in an answer opens the file at that line; a file that is not there stays text.
    /// Counter-test: without `lookForFiles` in the stage nothing is a link (red).
    func testAFileNamedInAnAnswerOpensAtItsLine() throws {
        let server = try requireFixture()
        let app = launchApp(server: server)
        try openFirstChat(app)
        XCTAssertTrue(app.descendants(matching: .any)["chat-composer"].waitForExistence(timeout: 25))
        for text in ["src/receipt.ts:150", "src/gone.ts:3"] {
            _ = fixturePost(server + "/fixture/row", body: ["role": "user", "text": "Where is it?"])
            _ = fixturePost(server + "/fixture/row", body: ["role": "assistant", "text": text])
        }
        let tree = "GET /api/projects/\(Self.fixtureProjectId)/files/tree"
        let link = app.staticTexts["src/receipt.ts:150"].firstMatch, gone = app.staticTexts["src/gone.ts:3"].firstMatch
        XCTAssertTrue(link.waitForExistence(timeout: 20))
        XCTAssertTrue(waitForFixture(timeout: 10) { self.fixtureSeen(server, tree) == 1 }, "Nobody asks whether the files are there")
        attach(app, "Files in an answer")
        // A paragraph is one element; its text begins at the left.
        let line = app.staticTexts["answer-file-line"]
        gone.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: 0.5)).withOffset(CGVector(dx: 40, dy: 0)).tap()
        XCTAssertFalse(app.buttons["answer-file-close"].waitForExistence(timeout: 2), "A file that is not there is a link")
        link.coordinate(withNormalizedOffset: CGVector(dx: 0, dy: 0.5)).withOffset(CGVector(dx: 40, dy: 0)).tap()
        XCTAssertTrue(waitUntilHittable(line, timeout: 10), "The file is no link, or its line is not in sight")
        XCTAssertEqual(line.label, "const line150 = 150;")
        XCTAssertTrue(app.staticTexts["src/receipt.ts"].exists || app.navigationBars["receipt.ts"].exists)
        attach(app, "A file at its line")
        app.buttons["answer-file-close"].tap()
        XCTAssertTrue(waitUntilHittable(link, timeout: 8))
        XCTAssertEqual(fixtureSeen(server, tree), 1, "One folder, one question")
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
