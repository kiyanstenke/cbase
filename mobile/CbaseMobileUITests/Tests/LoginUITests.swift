import XCTest

/// The sign-in an agent waits for: the card in the chat, its sheet, and the way there from the bell. Behind it a REAL gateway; the container's half is played by the fixture
/// (chat-gateway/logins.mjs), which opens what arrives with the key of its opening. Every state is attached as a picture (VaultUITestBase).
final class LoginUITests: VaultUITestBase {
    private let shopAccount = "login-account-ada@example.com"

    /// Signed in, the main chat with a short history on screen.
    private func chat(lock: String = "success", vault: Bool = true, history: Int = 3) throws -> XCUIApplication {
        try start(["vault": vault])
        XCTAssertTrue(setFixtureHistory(fixture, count: history), "The fixture did not accept the history")
        let app = app(lock: lock)
        signIn(app, own)
        XCTAssertTrue(app.otherElements["top-bar"].waitForExistence(timeout: 25), "The shell did not open")
        try openFirstChat(app)
        XCTAssertTrue(any(app, "chat-composer").waitForExistence(timeout: 25))
        return app
    }
    override func tearDown() {
        if !fixture.isEmpty { _ = setFixtureHistory(fixture, count: 0) }
        super.tearDown()
    }
    @discardableResult
    private func agent(_ what: String, _ more: [String: Any] = [:]) -> [String: Any]? { control(more.merging(["do": what]) { a, _ in a }) }
    private func status(_ app: XCUIApplication) -> String { any(app, "chat-login-status").label }
    /// What the container got last.
    private var got: [String: String]? { (control(nil)?["got"] as? [[String: String]])?.last }
    private func onCard(_ app: XCUIApplication, _ id: String) {
        // A card that is just being laid out has no point to tap yet, and asking for one ends the test.
        _ = waitUntil(timeout: 15) { self.inView(app, id) }
        XCTAssertTrue(waitUntilHittable(any(app, id), timeout: 15), "\(id) is not on the card")
        comeToRest(app, any(app, id))
        any(app, id).tap()
    }
    /// A form builds its lower rows only when they come into sight: what is not there cannot be tapped either.
    private func mayGo(_ app: XCUIApplication) -> Bool { any(app, "login-go").exists && any(app, "login-go").isEnabled }
    /// Between the bar of the sheet and the lower edge. By its frame: the system cannot always say whether a row that a list has built ahead can be hit, and ends the test.
    private func inView(_ app: XCUIApplication, _ id: String) -> Bool {
        let element = any(app, id)
        guard element.exists else { return false }
        return element.frame.height > 0 && element.frame.midY > 110 && element.frame.maxY < app.frame.maxY - 30
    }
    private func gone(_ app: XCUIApplication, _ id: String) { XCTAssertTrue(any(app, id).waitForNonExistence(timeout: 15), "\(id) is still there") }

    /// The approval, with the password in between where the vault wants it: this phone has not opened it with a face yet.
    private func approve(_ app: XCUIApplication, with button: String = "login-go") {
        tap(app, button)
        if any(app, "vault-password").waitForExistence(timeout: 4) {
            type(app, "vault-password", own)
            tap(app, "vault-password-open")
        }
        gone(app, button)
    }

    /// From the card with an account of the vault to the one-time code and the end.
    /// Counter-tests: a preselected account ⇒ `login-go` is enabled at once (red). That a card stands once is measured in web/test/ios-login-card.test.mjs.
    func testSignInWithAnAccountOfTheVault() throws {
        let app = try chat()
        agent("login", ["account": "the shop account of the office"])
        XCTAssertTrue(any(app, "chat-login-confirm").waitForExistence(timeout: 15), "No card")
        XCTAssertEqual(any(app, "chat-login-site").label, "shop.example.com")
        // One block each, which VoiceOver reads with whose words they are.
        XCTAssertTrue(any(app, "chat-login-reason").label.contains("last month"))
        XCTAssertTrue(any(app, "chat-login-account").label.contains("the shop account of the office"))
        shot(app, "card waiting")
        onCard(app, "chat-login-confirm")
        XCTAssertTrue(any(app, shopAccount).waitForExistence(timeout: 15), "The account is not offered")
        XCTAssertFalse(mayGo(app), "An account is chosen beforehand")
        shot(app, "sign-in accounts")
        tap(app, shopAccount)
        approve(app)
        XCTAssertTrue(waitUntil(timeout: 15) { self.holds("logged") == 1 })
        XCTAssertEqual(got, ["username": "ada@example.com", "password": "placeholder/one"])
        shot(app, "card signing in")
        agent("outcome", ["status": "code_needed"])
        XCTAssertTrue(waitUntilHittable(any(app, "chat-login-confirm"), timeout: 15))
        shot(app, "card needs code")
        onCard(app, "chat-login-confirm")
        tap(app, "login-other")
        type(app, "login-code", "123456")
        shot(app, "sign-in code")
        approve(app)
        XCTAssertEqual(got, ["code": "123456"])
        agent("outcome", ["status": "signed_in"])
        gone(app, "chat-login-decline")
        XCTAssertEqual(app.descendants(matching: .any).matching(identifier: "chat-login-site").count, 1, "The card stands twice")
        shot(app, "card signed in")
    }

    /// A login that is not in the vault: typed, sent, and offered for saving only once the website let the person in.
    func testATypedLoginIsOfferedForSavingAfterwards() throws {
        let app = try chat()
        agent("login", ["site": "https://login.example.net", "frame": "https://portal.example.org", "agent": "Invoices"])
        XCTAssertTrue(any(app, "chat-login-frame").waitForExistence(timeout: 15), "The page around the form is not named")
        shot(app, "card of another page and a subagent")
        onCard(app, "chat-login-confirm")
        XCTAssertTrue(any(app, "chat-login-name").waitForExistence(timeout: 10), "The agent's name does not stand in a block of its own")
        shot(app, "sign-in of a named agent")
        type(app, "login-form-username", "ada")
        type(app, "login-form-password", "typed-placeholder")
        shot(app, "sign-in typed")
        any(app, "login-close").tap()
        XCTAssertTrue(app.buttons["Discard changes"].waitForExistence(timeout: 5) || app.buttons["\u{c4}nderungen verwerfen"].exists, "What was typed goes without a question")
        app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.16)).tap()
        shot(app, "sign-in typed stays")
        approve(app)
        // Marked as user name and password, the fields made iOS offer to save them, as the login of cbase itself.
        XCTAssertFalse(app.buttons["Not Now"].waitForExistence(timeout: 4), "iOS wants to save the login of another website")
        XCTAssertEqual(got, ["username": "ada", "password": "typed-placeholder"])
        XCTAssertFalse(any(app, "chat-login-offer").exists, "Offered before anybody knows")
        agent("outcome", ["status": "signed_in"])
        XCTAssertTrue(any(app, "chat-login-offer").waitForExistence(timeout: 20), "Saving is not offered")
        shot(app, "card offers to save")
        let before = holds("logins")
        onCard(app, "chat-login-offer-save")
        XCTAssertTrue(any(app, "login-save-go").waitForExistence(timeout: 8))
        shot(app, "save typed login")
        approve(app, with: "login-save-go")
        gone(app, "chat-login-offer")
        XCTAssertEqual(holds("logins"), before + 1)
    }

    /// The vault has this user name already: the screen says that its password is replaced, and no second login appears.
    func testATypedLoginReplacesTheOneOfTheVault() throws {
        let app = try chat()
        agent("login")
        onCard(app, "chat-login-confirm")
        tap(app, "login-other")
        type(app, "login-form-username", "ada@example.com")
        type(app, "login-form-password", "typed-placeholder")
        approve(app)
        agent("outcome", ["status": "signed_in"])
        let before = holds("logins")
        onCard(app, "chat-login-offer-save")
        XCTAssertTrue(any(app, "login-save-known").waitForExistence(timeout: 15), "Nobody says that a password is replaced")
        shot(app, "save replaces a password")
        approve(app, with: "login-save-go")
        gone(app, "chat-login-offer")
        XCTAssertEqual(holds("logins"), before)
    }

    /// Every result: its sentence, and the button that leads on.
    func testEveryResultSaysWhatToDo() throws {
        let app = try chat()
        agent("login")
        XCTAssertTrue(any(app, "chat-login-confirm").waitForExistence(timeout: 15))
        var said: Set<String> = []
        for result in ["rejected", "captcha", "unknown", "page_changed", "foreign_frame", "ambiguous", "unsupported", "no_form", "timeout", "other_site", "second_step", "too_long", "certificate_warning", "name_missing", "filled"] {
            // On another website the agent waits anew, for that one.
            agent("card", ["card": ["state": result == "other_site" ? "waiting" : "result", "status": result]])
            XCTAssertTrue(waitUntil(timeout: 10) { self.any(app, "chat-login-status").exists && !said.contains(self.status(app)) }, "\(result) says nothing of its own")
            said.insert(status(app))
            XCTAssertTrue(any(app, "chat-login-browser").exists, result)
            shot(app, "card \(result)")
        }
        for end in ["declined", "taken_over", "withdrawn"] {
            agent("card", ["card": ["state": end]])
            XCTAssertTrue(waitUntil(timeout: 10) { !said.contains(self.status(app)) }, end)
            said.insert(status(app))
            shot(app, "card \(end)")
        }
        XCTAssertFalse(any(app, "chat-login-browser").exists)
    }

    /// A second step is done in the browser, so "Done" is there at once and first. A browser with a certificate warning that was clicked away is only shown, never offered
    /// as a place to finish. A field that is too short leaves the card as it is after any other try.
    /// Counter-tests: `finishes` without `card.goesOnInBrowser` ⇒ no "Done"; `went` without `card.unsafe` and `finishes` without it ⇒ "Done" for the unsafe browser (both red).
    func testASecondStepAShortFieldAndAWarning() throws {
        let app = try chat()
        agent("login")
        let results: [(status: String, detail: String, says: String)] = [("too_long", "20", " 20 "), ("certificate_warning", "cdn.example.org", "cdn.example.org")]
        for (status, detail, says) in results {
            agent("card", ["card": ["state": "result", "status": status, "detail": detail]])
            XCTAssertTrue(waitUntil(timeout: 10) { self.status(app).contains(says) }, "\(status) does not say \(says)")
            XCTAssertFalse(any(app, "chat-login-done").exists, status)
            XCTAssertTrue(any(app, "chat-login-confirm").isHittable && any(app, "chat-login-decline").isHittable, status)
            XCTAssertEqual(["Show the browser", "Browser zeigen"].contains(any(app, "chat-login-browser").label), status == "certificate_warning")
            shot(app, "card \(status) with its detail")
        }
        onCard(app, "chat-login-browser")
        XCTAssertTrue(waitUntil(timeout: 10) { !self.any(app, "chat-login-browser").isHittable }, "Still in the chat")
        try openFirstChat(app)
        XCTAssertTrue(waitUntilHittable(any(app, "chat-login-browser"), timeout: 15), "The browser cannot be shown again")
        XCTAssertFalse(any(app, "chat-login-done").exists, "Done for a browser nobody should sign in with")

        agent("card", ["card": ["state": "result", "status": "second_step", "detail": NSNull()]])
        XCTAssertTrue(waitUntilHittable(any(app, "chat-login-done"), timeout: 15), "Done is not there at once")
        XCTAssertTrue(any(app, "chat-login-browser").isHittable && any(app, "chat-login-confirm").isHittable, "Nothing beside it")
        XCTAssertLessThan(any(app, "chat-login-done").frame.minY, any(app, "chat-login-confirm").frame.minY, "Done is not the first")
        shot(app, "card second_step before the browser")
        onCard(app, "chat-login-done")
        gone(app, "chat-login-done")
        XCTAssertEqual((control(nil)?["card"] as? [String: Any])?["state"] as? String, "taken_over")
    }

    /// The browser went to another website while somebody was typing: what was typed for the first one is sent to the second only after a word.
    /// Counter-test: `elsewhere` always false in LoginSheet ⇒ nobody asks (red).
    func testTypedForAnotherWebsite() throws {
        let app = try chat()
        agent("login")
        onCard(app, "chat-login-confirm")
        tap(app, "login-other")
        type(app, "login-form-password", "typed-placeholder")
        agent("outcome", ["status": "page_changed", "site": "https://other.example.net"])
        XCTAssertTrue(any(app, "login-overtaken").waitForExistence(timeout: 15), "Nobody says that the agent waits for something else")
        tap(app, "login-overtaken-go")
        XCTAssertTrue(any(app, "login-elsewhere").waitForExistence(timeout: 15), "What was typed goes along to another website without a word")
        XCTAssertFalse(mayGo(app))
        shot(app, "sign-in typed for another website")
        tap(app, "login-elsewhere-empty")
        gone(app, "login-elsewhere")
        XCTAssertFalse(mayGo(app), "The field is not empty")
    }

    /// Someone else was faster while the sheet is open; what was typed is not sent any more. Then "no" from the card.
    func testAnsweredMeanwhileAndDeclined() throws {
        let app = try chat()
        agent("login")
        onCard(app, "chat-login-confirm")
        tap(app, "login-other")
        type(app, "login-form-password", "typed-placeholder")
        agent("card", ["card": ["state": "taken_over"]])
        XCTAssertTrue(any(app, "login-overtaken").waitForExistence(timeout: 15), "Nobody says that it is answered")
        XCTAssertFalse(mayGo(app))
        shot(app, "sign-in answered meanwhile")
        any(app, "login-close").tap()
        let discard = app.buttons.matching(NSPredicate(format: "label IN %@", ["Discard changes", "\u{c4}nderungen verwerfen"])).firstMatch
        XCTAssertTrue(discard.waitForExistence(timeout: 5), "What was typed goes without a question")
        discard.tap()
        XCTAssertEqual(holds("logged"), 0)
        gone(app, "login-close")
        agent("login")
        onCard(app, "chat-login-decline")
        XCTAssertTrue(waitUntil(timeout: 10) { self.holds("declined") == 1 })
        gone(app, "chat-login-decline")
    }

    /// The container took the value and its answer got lost: told as it is, and no second try is offered.
    func testAnAnswerThatGotLost() throws {
        let app = try chat()
        agent("login")
        agent("lose", ["on": true])
        onCard(app, "chat-login-confirm")
        tap(app, shopAccount)
        approve(app)
        XCTAssertTrue(waitUntil(timeout: 15) { self.holds("logged") == 1 })
        agent("outcome", ["status": "signed_in"])
        gone(app, "chat-login-decline")
    }

    /// Whoever sends from the end of a long sheet sees why it stays, the second time in a row, too. The refusal is one after which the sheet does not look at the
    /// page anew: with every other one it gets short for a moment, and the words come into view by themselves.
    /// Counter-test: `attempts` raised only while it is 0 in LoginSheet ⇒ the second refusal is said out of sight (red).
    func testEveryRefusalInTheSheetComesIntoView() throws {
        let app = try chat()
        agent("add", ["count": 14]) // so many accounts that the button and the words never stand on the screen together
        agent("noPassword")
        agent("login")
        onCard(app, "chat-login-confirm")
        tap(app, shopAccount)
        for time in ["first", "second"] {
            for _ in 0..<8 where !inView(app, "login-go") { app.swipeUp(velocity: .slow) }
            XCTAssertTrue(inView(app, "login-go") && mayGo(app), "The \(time) try is not possible")
            XCTAssertFalse(inView(app, "login-error"), "The \(time) time it stands in view already: this proves nothing")
            comeToRest(app, any(app, "login-go"))
            any(app, "login-go").tap()
            XCTAssertTrue(waitUntil(timeout: 15) { self.inView(app, "login-error") }, "The \(time) refusal is said out of sight")
        }
        XCTAssertEqual(holds("logged"), 0)
        shot(app, "sign-in refused twice")
    }

    /// The page has changed since the card came: the sheet says what is with it, not that the environment is away, and goes on when it can.
    /// Counter-test: without `NO_FORM` in LoginStore the sentence names no website (red).
    func testAPageThatCannotBeAnsweredSaysWhy() throws {
        let app = try chat()
        agent("login")
        agent("notNow", ["code": "NO_FORM", "status": "certificate_warning", "detail": "cdn.example.org"])
        onCard(app, "chat-login-confirm")
        XCTAssertTrue(waitUntil(timeout: 15) { self.any(app, "login-error").exists && self.any(app, "login-error").label.contains("cdn.example.org") }, "Nobody says why")
        shot(app, "sign-in on a page that cannot be answered")
        agent("notNow", ["code": "BUSY"])
        let before = any(app, "login-error").label
        tap(app, "login-retry")
        XCTAssertTrue(waitUntil(timeout: 15) { self.any(app, "login-error").exists && self.any(app, "login-error").label != before }, "Somebody else's answer is not named")
        shot(app, "sign-in somebody else is answering")
        agent("notNow")
        tap(app, "login-retry")
        XCTAssertTrue(any(app, shopAccount).waitForExistence(timeout: 15), "It does not go on")
    }

    /// Without Face ID the password is asked for every use, over the sheet.
    func testWithoutBiometryThePasswordIsAskedEveryTime() throws {
        let app = try chat(lock: "none")
        agent("login")
        onCard(app, "chat-login-confirm")
        tap(app, shopAccount)
        shot(app, "sign-in without Face ID")
        tap(app, "login-go")
        XCTAssertTrue(any(app, "vault-password").waitForExistence(timeout: 10), "Nobody asks for the password")
        XCTAssertEqual(holds("logged"), 0)
        type(app, "vault-password", own)
        tap(app, "vault-password-open")
        gone(app, "login-go")
        XCTAssertTrue(waitUntil(timeout: 15) { self.holds("logged") == 1 })
    }

    /// Without a vault the form still works, and nobody promises to keep the login.
    func testWithoutAVault() throws {
        let app = try chat(vault: false)
        agent("login", ["site": "http://intranet.example.com"])
        onCard(app, "chat-login-confirm")
        XCTAssertTrue(any(app, "login-unencrypted").waitForExistence(timeout: 15), "Nobody says that it is not encrypted")
        XCTAssertFalse(any(app, "login-keep").exists)
        shot(app, "sign-in without a vault")
        type(app, "login-form-username", "ada")
        type(app, "login-form-password", "typed-placeholder")
        approve(app)
        XCTAssertTrue(waitUntil(timeout: 15) { self.holds("logged") == 1 })
    }

    /// To the agent's browser and back: "Done" is the next step then.
    func testFinishItInTheBrowser() throws {
        let app = try chat()
        agent("login")
        agent("card", ["card": ["state": "result", "status": "captcha"]])
        onCard(app, "chat-login-browser")
        Thread.sleep(forTimeInterval: 2)
        shot(app, "browser of the agent")
        XCTAssertTrue(waitUntil(timeout: 10) { !self.any(app, "chat-login-browser").isHittable }, "Still in the chat")
        try openFirstChat(app)
        onCard(app, "chat-login-done")
        gone(app, "chat-login-done")
        XCTAssertEqual((control(nil)?["card"] as? [String: Any])?["state"] as? String, "taken_over")
    }

    /// The question for the browser fails, which says nothing about the browser: nobody is told to decline.
    /// Counter-test: `try?` in `AppState.openBrowser` ⇒ the card says that the browser is closed (red).
    func testAnUnreachableBrowserIsNotClosed() throws {
        let app = try chat()
        agent("login")
        agent("card", ["card": ["state": "result", "status": "captcha"]])
        agent("browsers", ["away": true])
        onCard(app, "chat-login-browser")
        let failed = any(app, "chat-login-error")
        XCTAssertTrue(failed.waitForExistence(timeout: 15), "Nobody says that it did not work")
        XCTAssertFalse(failed.label.contains("closed"), failed.label)
        shot(app, "browser not reachable")
        agent("browsers", ["away": false])
        onCard(app, "chat-login-browser")
        XCTAssertTrue(waitUntil(timeout: 10) { !self.any(app, "chat-login-browser").isHittable }, "The second try leads nowhere")
    }

    /// The card changes in place: what is read does not move, neither at the end of the chat nor further up.
    /// Counter-test: `padding(.top, card.open ? 0 : 60)` on the card ⇒ red. With large text (`CBASE_VAULT_TEXT`) also `minHeight: 30` for `tall`.
    func testTheChatStandsStillWhenTheCardChanges() throws {
        let app = try chat(history: 40)
        agent("login")
        XCTAssertTrue(waitUntilHittable(any(app, "chat-login-confirm"), timeout: 15))
        Thread.sleep(forTimeInterval: 1)
        let site = any(app, "chat-login-site")
        let there = site.frame.minY
        // The card grows from the end of the chat upwards, so what stands above it is measured, too.
        let above = app.staticTexts["Verlauf Antwort 40"].firstMatch, height = above.frame.minY
        for change in [["state": "signing_in"], ["state": "result", "status": "signed_in"]] {
            agent("card", ["card": change])
            XCTAssertTrue(waitUntil(timeout: 10) { change["state"] == "signing_in" ? !self.any(app, "chat-login-confirm").exists || !self.any(app, "chat-login-confirm").isHittable : !self.any(app, "chat-login-decline").exists })
            Thread.sleep(forTimeInterval: 0.8)
            XCTAssertEqual(site.frame.minY, there, accuracy: 2, "The card moved at \(change)")
            XCTAssertEqual(above.frame.minY, height, accuracy: 2, "What stands above the card moved at \(change)")
        }
        agent("login")
        XCTAssertTrue(waitUntilHittable(any(app, "chat-login-confirm"), timeout: 15))
        app.swipeDown(velocity: .fast)
        app.swipeDown(velocity: .fast)
        Thread.sleep(forTimeInterval: 1.5)
        let rows = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "Verlauf")).allElementsBoundByIndex.filter { $0.isHittable }
        let row = try XCTUnwrap(rows.first, "No message on screen")
        let label = row.label, before = row.frame.minY
        for change in [["state": "result", "status": "ambiguous"], ["state": "signing_in"], ["state": "declined"]] {
            agent("card", ["card": change])
            Thread.sleep(forTimeInterval: 1)
            XCTAssertEqual(app.staticTexts[label].firstMatch.frame.minY, before, accuracy: 2, "The history moved at \(change)")
        }
    }

    /// An open sign-in whose rows lie before the loaded window, from the bell: its card stands at the end, and the tap leads there.
    func testTheBellLeadsToTheCard() throws {
        let app = try chat(history: 40)
        agent("login", ["quiet": true])
        _ = fixturePost(fixture + "/fixture/notice", body: ["kind": "login", "title": "Sign-in needed: shop.example.com", "body": "An agent waits for you."])
        normalizeToChatsOverview(app)
        let bell = app.buttons["drawer-bell"]
        if !bell.exists || !bell.isHittable { swipeLeftAcrossScreen(app) }
        XCTAssertTrue(waitUntilHittable(bell, timeout: 10), "The bell is missing")
        bell.tap()
        let notice = any(app, "notification-1")
        XCTAssertTrue(notice.waitForExistence(timeout: 15), "No notice")
        shot(app, "notice")
        notice.tap()
        XCTAssertTrue(waitUntilHittable(any(app, "chat-login-confirm"), timeout: 20), "The tap does not lead to the card")
        shot(app, "card before the loaded window")
        _ = fixturePost(fixture + "/fixture/notice", body: ["clear": true])
    }
}

/// The logins at the streamed browser: the bar above the keyboard, the way through the sheet, what stands there while cbase signs in, a new password, and the offer to save. The rules behind them are measured in
/// web/test/ios-browser-logins.test.mjs; here it is what a person sees and taps.
final class BrowserLoginUITests: VaultUITestBase {
    private func browser(lock: String = "success") throws -> XCUIApplication {
        try start(["vault": true])
        let app = app(lock: lock)
        signIn(app, own)
        XCTAssertTrue(app.otherElements["top-bar"].waitForExistence(timeout: 25), "The shell did not open")
        openCategory(app, "browser")
        XCTAssertTrue(app.buttons["browser-keyboard-toggle"].waitForExistence(timeout: 25), "The browser is not there")
        return app
    }
    private func field(_ more: [String: Any] = [:]) { XCTAssertNotNil(control(more.merging(["do": "field"]) { a, _ in a })) }
    private var got: [String: String]? { (control(nil)?["got"] as? [[String: String]])?.last }
    private func open(_ app: XCUIApplication) {
        guard any(app, "vault-password").waitForExistence(timeout: 6) else { return }
        type(app, "vault-password", own)
        tap(app, "vault-password-open")
    }

    /// Counter-tests: the bar without `logins.help(vault)` is red at its text; the locked layer taken out of BrowserLoginLayer is red at "browser-login-locked".
    func testSignInFromTheBar() throws {
        let app = try browser()
        XCTAssertFalse(any(app, "browser-login-take").exists, "Something is offered without a field")
        field()
        XCTAssertTrue(any(app, "browser-login-take").waitForExistence(timeout: 15), "Nothing is offered")
        XCTAssertTrue(any(app, "browser-login-take").label.contains("ada@example.com"))
        shot(app, "browser bar")
        app.buttons["browser-keyboard-toggle"].tap()
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 10))
        XCTAssertLessThanOrEqual(any(app, "browser-login-take").frame.maxY, app.keyboards.firstMatch.frame.minY + 1, "The bar lies behind the keyboard")
        shot(app, "browser bar keyboard")
        any(app, "browser-login-take").tap()
        // The bar was the question: the vault is asked for at once.
        open(app)
        XCTAssertTrue(any(app, "browser-login-locked").waitForExistence(timeout: 20), "The browser is not locked")
        XCTAssertEqual(got, ["username": "ada@example.com", "password": "placeholder/one"])
        XCTAssertFalse(app.buttons["browser-keyboard-toggle"].exists, "Something can be typed into the locked browser")
        shot(app, "browser signing in")
        XCTAssertNotNil(control(["do": "formEnds", "status": "code_needed"]))
        XCTAssertTrue(any(app, "login-other").waitForExistence(timeout: 15), "The code is not asked for")
        shot(app, "browser code")
        tap(app, "login-close")
        XCTAssertTrue(any(app, "browser-login-code").waitForExistence(timeout: 10))
        shot(app, "browser code waits")
        any(app, "browser-login-code").tap()
        tap(app, "login-other")
        type(app, "login-code", "123456")
        tap(app, "login-go")
        XCTAssertTrue(any(app, "login-go").waitForNonExistence(timeout: 15))
        XCTAssertEqual(got, ["code": "123456"])
        XCTAssertNotNil(control(["do": "formEnds", "status": "rejected"]))
        XCTAssertTrue(any(app, "browser-login-note").waitForExistence(timeout: 15), "Nobody says what became of it")
        XCTAssertFalse(any(app, "browser-login-locked").exists)
        shot(app, "browser note")
        any(app, "browser-login-note-close").tap()
        XCTAssertTrue(any(app, "browser-login-note").waitForNonExistence(timeout: 5))
    }

    /// Counter-tests: `atOnce` given for an agent as well (BrowserLogins.take) is red at "vault-password"; the reason of the card in place of the opening's (LoginSheet) is red at "chat-login-reason".
    func testAnAgentWaitsForTheSameSignIn() throws {
        let app = try browser()
        field(["agent": true])
        XCTAssertTrue(any(app, "browser-login-take").waitForExistence(timeout: 15), "Nothing is offered")
        any(app, "browser-login-take").tap()
        // The bar was no yes to an agent: its words and what the yes means come first, and nobody asks for the vault.
        XCTAssertTrue(any(app, "login-account-ada@example.com").waitForExistence(timeout: 20), "The sheet does not wait for the person")
        XCTAssertTrue(any(app, "login-agents").exists)
        XCTAssertTrue(any(app, "chat-login-reason").label.contains("invoices"), "The agent's words are not there")
        XCTAssertFalse(any(app, "vault-password").waitForExistence(timeout: 3))
        XCTAssertNil(got)
        XCTAssertFalse(any(app, "login-go").isEnabled, "An account is chosen already")
        shot(app, "browser agent waits")
    }

    /// Counter-tests: `BrowserFreshSheet` without its `onAppear` is red (nothing arrives); the row in VaultManagement taken out is red at "vault-suggested".
    func testANewPasswordAndTheOfferToSaveIt() throws {
        let app = try browser()
        field(["kind": "new"])
        XCTAssertTrue(any(app, "browser-login-take").waitForExistence(timeout: 15))
        shot(app, "browser suggest")
        any(app, "browser-login-take").tap()
        open(app)
        XCTAssertTrue(any(app, "browser-login-locked").waitForExistence(timeout: 20))
        let made = try XCTUnwrap(got?["new-password"])
        XCTAssertEqual(made.count, 20)
        XCTAssertNotNil(control(["do": "formEnds", "status": "filled"]))
        XCTAssertTrue(any(app, "browser-login-note").waitForExistence(timeout: 15))
        shot(app, "browser password filled")
        any(app, "browser-login-note-close").tap()
        XCTAssertNotNil(control(["do": "typed", "password": made, "kind": "new"]))
        XCTAssertTrue(any(app, "browser-offer").waitForExistence(timeout: 15), "Nobody asks to save")
        shot(app, "browser offer new")
        any(app, "browser-offer-save").tap()
        XCTAssertTrue(any(app, "browser-keep-pick-ada@example.com").waitForExistence(timeout: 15), "It does not ask whose it is")
        shot(app, "browser whose")
        tap(app, "browser-keep-go")
        open(app)
        XCTAssertTrue(any(app, "browser-keep-go").waitForNonExistence(timeout: 20))
        XCTAssertNotNil(control(["do": "typed", "password": "typed/placeholder", "username": "eve@example.com"]))
        XCTAssertTrue(any(app, "browser-offer").waitForExistence(timeout: 15))
        shot(app, "browser offer")
        any(app, "browser-offer-save").tap()
        XCTAssertTrue(any(app, "browser-keep-go").waitForExistence(timeout: 15))
        shot(app, "browser save")
        tap(app, "browser-keep-go")
        open(app)
        XCTAssertTrue(waitUntil(timeout: 20) { self.holds("logins") == 4 }, "It was not saved")
        XCTAssertTrue(any(app, "browser-keep-go").waitForNonExistence(timeout: 20))
        // A second one stays without the word of the website; the login that got the first has its former password beside it.
        field(["kind": "new"])
        XCTAssertTrue(any(app, "browser-login-take").waitForExistence(timeout: 15))
        any(app, "browser-login-take").tap()
        open(app)
        XCTAssertTrue(any(app, "browser-login-locked").waitForExistence(timeout: 20))
        XCTAssertNotNil(control(["do": "formEnds", "status": "filled"]))
        openLogins(app)
        XCTAssertTrue(any(app, "vault-suggested").waitForExistence(timeout: 10) || roleInSheet(app, any(app, "vault-suggested")))
        tap(app, "vault-suggested")
        XCTAssertTrue(any(app, "vault-suggested-value").waitForExistence(timeout: 10))
        shot(app, "suggested")
        tap(app, "vault-suggested-show")
        open(app)
        XCTAssertTrue(waitUntil(timeout: 10) { self.value(app, "vault-suggested-value").count == 20 })
        tap(app, "vault-suggested-discard")
        XCTAssertTrue(any(app, "vault-suggested-empty").waitForExistence(timeout: 15))
    }
}
