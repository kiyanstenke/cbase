import XCTest

/// The sign-in with a proof and Settings → Logins, against a REAL gateway in a throwaway folder that the fixture starts (`/fixture/vault-gateway`,
/// vault-gateway.mjs). Face ID is played by `InjectedVaultLock` (`CBASE_VAULT_LOCK`): success, cancelled, password, changed, none. What the keychain
/// itself does behind a face is checked by hand on a phone.
///
/// Every state is attached as a picture. `TEST_RUNNER_CBASE_VAULT_LANG=de` and `TEST_RUNNER_CBASE_VAULT_TEXT=<content size category>` take the same pictures in German
/// and in another text size; elements are found by identifier, never by their words.
final class VaultUITests: VaultUITestBase {
    private let shop = "vault-entry-shop.example.com-ada@example.com"

    // ── Signing in ──

    /// An account from before moves with its first sign-in; the server then holds a proof, and the second sign-in sends nothing else.
    func testAnAccountFromBeforeMoves() throws {
        try start(["legacy": true])
        let app = app()
        XCTAssertEqual(holds("scheme"), 1)
        signIn(app, own)
        XCTAssertTrue(app.otherElements["top-bar"].waitForExistence(timeout: 25))
        XCTAssertEqual(holds("scheme"), 2)
    }

    /// An administrator set the password: the app asks for an own one before anything else, and the vault comes along with the one from before.
    /// Counter-test, with large text: without `scrollTo` in PasswordChange what is wrong is said out of sight (red).
    func testANewOwnPasswordAfterAReset() throws {
        try start(["vault": true])
        XCTAssertNotNil(control(["do": "reset"]))
        let app = app()
        signIn(app, reset)
        XCTAssertTrue(any(app, "password-provisional").waitForExistence(timeout: 20), "Nobody asks for an own password")
        shot(app, "choose own password")
        type(app, "password-current", reset)
        type(app, "password-former", "not the former one")
        app.swipeUp()
        tap(app, "password-suggestion-use")
        // Two old passwords stand here: the wrong one is named, at its field.
        tap(app, "password-save")
        XCTAssertTrue(waitUntilHittable(any(app, "password-refused"), timeout: 15), "Nobody says which of the two is wrong, or not where it can be seen")
        shot(app, "wrong password from before")
        XCTAssertTrue(roleInSheet(app, app.secureTextFields["password-former"]))
        clearAndType(app.secureTextFields["password-former"], own)
        shot(app, "choose own password filled")
        tap(app, "password-save")
        XCTAssertTrue(waitUntilGone(any(app, "password-provisional"), timeout: 20), "The page stays")
        declinePasswordSaving(app)
        XCTAssertEqual(control(nil)?["provisional"] as? Bool, false)
        openLogins(app)
        XCTAssertTrue(any(app, shop).waitForExistence(timeout: 10))
        XCTAssertFalse(any(app, "vault-former").exists, "The vault did not come along")
    }

    /// Without a device and without the password from before the vault stays behind, and the person gets to read that before the page goes.
    /// Counter-test: `passwordStands` never set in RootView ⇒ the page is gone before it says so (red).
    func testAResetThatLeavesTheVaultBehindIsRead() throws {
        try start(["vault": true])
        XCTAssertNotNil(control(["do": "reset"]))
        let app = app()
        signIn(app, reset)
        type(app, "password-current", reset)
        tap(app, "password-suggestion-use")
        tap(app, "password-save")
        let said = app.alerts.firstMatch
        XCTAssertTrue(said.waitForExistence(timeout: 20), "Nobody says that the vault still opens with the password from before")
        shot(app, "vault stays with the password from before")
        XCTAssertEqual(control(nil)?["provisional"] as? Bool, false)
        said.buttons.firstMatch.tap()
        XCTAssertTrue(waitUntilGone(any(app, "password-provisional"), timeout: 10), "The page stays")
        declinePasswordSaving(app)
        openLogins(app)
        XCTAssertTrue(any(app, "vault-former").waitForExistence(timeout: 10))
        // The wrap of the password lost on the server: said, and the way back is there.
        XCTAssertNotNil(control(["do": "noPassword"]))
        reopen(app)
        XCTAssertTrue(any(app, "vault-no-password").waitForExistence(timeout: 10), "Nobody says that the password opens nothing")
        XCTAssertTrue(any(app, "vault-no-password-go").exists)
        shot(app, "no password for the vault")
    }

    /// A permission given on another device: less of it is asked for as well, and "all off" sends nothing. In the form it does not go on by itself either.
    func testAPermissionFromAnotherDevice() throws {
        let app = try logins(lock: "none")
        XCTAssertTrue(any(app, shop).waitForExistence(timeout: 10))
        tap(app, shop)
        tap(app, "vault-entry-edit")
        type(app, "vault-password", own)
        tap(app, "vault-password-open")
        XCTAssertTrue(any(app, "vault-edit-save").waitForExistence(timeout: 20))
        XCTAssertNotNil(control(["do": "allow", "username": "ada@example.com", "code": true]))
        type(app, "vault-edit-username", "x")
        tap(app, "vault-edit-save")
        XCTAssertTrue(any(app, "vault-edit-permission").waitForExistence(timeout: 20), "A permission from another device ends without a word")
        shot(app, "permission changed elsewhere")
        XCTAssertTrue(roleInSheet(app, any(app, "vault-edit-standing")))
        shot(app, "keep the permission question")
        XCTAssertEqual(holds("standing"), 1)
        any(app, "vault-edit-close").tap()
        app.buttons.matching(NSPredicate(format: "label IN %@", ["Discard changes", "\u{c4}nderungen verwerfen"])).firstMatch.tap()

        XCTAssertTrue(flipToggle(app, app.switches["vault-entry-standing-code"].firstMatch), "The switch of the code is not reachable")
        let ask = app.alerts.firstMatch
        XCTAssertTrue(ask.waitForExistence(timeout: 5), "The password goes to the server without a question")
        XCTAssertEqual(ask.buttons.count, 3)
        shot(app, "less of a permission question")
        ask.buttons.matching(NSPredicate(format: "label IN %@", ["Switch it all off", "Ganz abschalten"])).firstMatch.tap()
        XCTAssertTrue(waitUntil(timeout: 10) { self.holds("standing") == 0 }, "The permission is still there")
        XCTAssertFalse(any(app, "vault-error").exists)
    }

    /// The same while the app is in use: the page lies over what stood there, as the sign-in did.
    /// Counter-test: without `passwordCover.show` in RootView the page never comes (red).
    func testAResetUnderTheAppInUse() throws {
        let app = try logins()
        XCTAssertTrue(any(app, shop).waitForExistence(timeout: 10))
        XCTAssertNotNil(control(["do": "reset"]))
        signIn(app, reset)
        XCTAssertTrue(waitUntilHittable(any(app, "password-provisional"), timeout: 20), "Nobody asks for an own password")
        shot(app, "choose own password over the app")
        type(app, "password-current", reset)
        type(app, "password-former", own)
        app.swipeUp()
        tap(app, "password-suggestion-use")
        tap(app, "password-save")
        XCTAssertTrue(waitUntilGone(any(app, "password-provisional"), timeout: 20), "The page stays")
        declinePasswordSaving(app)
        XCTAssertTrue(waitUntilHittable(any(app, shop), timeout: 10), "What stood there is gone")
    }

    // ── The vault from its beginning to its end ──

    func testSetUpAddUseAndDelete() throws {
        let app = try logins(vault: false)
        XCTAssertTrue(any(app, "vault-setup").waitForExistence(timeout: 10))
        shot(app, "none yet")
        tap(app, "vault-setup")
        shot(app, "set up")
        type(app, "vault-setup-current", own)
        shot(app, "set up lower half")
        tap(app, "vault-setup-go")
        XCTAssertTrue(any(app, "vault-empty").waitForExistence(timeout: 20), "The vault was not set up")
        shot(app, "empty")
        XCTAssertEqual([holds("devices"), holds("logins")], [1, 0])

        tap(app, "vault-empty-add")
        type(app, "vault-edit-site-0", "shop.example.com/login")
        type(app, "vault-edit-username", "ada@example.com")
        type(app, "vault-edit-password", "placeholder")
        type(app, "vault-edit-code", "gezd gnbv gy3t qojq")
        shot(app, "add login")
        tap(app, "vault-edit-save")
        XCTAssertTrue(any(app, shop).waitForExistence(timeout: 15), "The login is not in the list")
        shot(app, "list with one")

        tap(app, shop)
        XCTAssertNotEqual(value(app, "vault-value-password"), "placeholder", "The value shows without being asked for")
        shot(app, "login closed")
        tap(app, "vault-entry-show")
        XCTAssertTrue(waitUntil(timeout: 10) { self.value(app, "vault-value-password") == "placeholder" })
        XCTAssertTrue(waitUntil(timeout: 5) { self.value(app, "vault-value-code").filter(\.isNumber).count == 6 }, "No code")
        tap(app, "vault-value-password-copy")
        XCTAssertTrue(any(app, "vault-copied").waitForExistence(timeout: 5))
        shot(app, "login open")

        let standing = app.switches["vault-entry-standing"].firstMatch
        XCTAssertTrue(flipToggle(app, standing), "The switch of the standing permission is not reachable")
        let ask = app.alerts.firstMatch
        XCTAssertTrue(ask.waitForExistence(timeout: 5), "Nobody says what a standing permission means")
        shot(app, "standing permission question")
        ask.buttons.element(boundBy: ask.buttons.element(boundBy: 0).label == "Cancel" || ask.buttons.element(boundBy: 0).label == "Abbrechen" ? 1 : 0).tap()
        XCTAssertTrue(waitUntil(timeout: 10) { self.holds("standing") == 1 }, "The permission did not reach the server")
        shot(app, "standing permission on")

        // The background closes the vault and takes the value off the screen.
        XCUIDevice.shared.press(.home)
        app.activate()
        XCTAssertTrue(waitUntil(timeout: 10) { self.value(app, "vault-value-password") != "placeholder" }, "The value is still on screen after the background")

        tap(app, "vault-entry-delete")
        shot(app, "delete login question")
        app.buttons.matching(NSPredicate(format: "label IN %@", ["Delete", "L\u{f6}schen"])).firstMatch.tap()
        XCTAssertTrue(any(app, "vault-empty").waitForExistence(timeout: 15))

        tap(app, "vault-delete")
        type(app, "vault-action-name", "ada")
        type(app, "vault-action-password", own)
        shot(app, "delete vault")
        tap(app, "vault-action-go")
        XCTAssertTrue(any(app, "vault-setup").waitForExistence(timeout: 20), "The vault is still there")
        XCTAssertEqual(control(nil)?["vault"] as? Bool, false)
    }

    /// Over http nobody signs in without asking, so the password is not handed over for it. With a website over https beside it the permission is there, and the other one is named.
    /// Counter-test: without `takesStanding` at the switch it can be turned (red).
    func testAStandingPermissionNeedsHttps() throws {
        let app = try logins(lock: "none")
        tap(app, "vault-entry-http://printer.local-admin")
        let standing = app.switches["vault-entry-standing"].firstMatch
        XCTAssertTrue(waitUntilHittable(standing, timeout: 15), "The switch is not reachable")
        XCTAssertFalse(standing.isEnabled, "It can be switched on for nothing")
        XCTAssertTrue(any(app, "vault-standing-sentence").label.contains("https"), any(app, "vault-standing-sentence").label)
        shot(app, "no standing permission over http")
        tap(app, "vault-entry-edit")
        type(app, "vault-password", own)
        tap(app, "vault-password-open")
        tap(app, "vault-edit-site-add")
        type(app, "vault-edit-site-1", "printer.example.com")
        tap(app, "vault-edit-save")
        XCTAssertTrue(waitUntil(timeout: 20) { standing.exists && standing.isEnabled }, "The website over https does not count")
        XCTAssertTrue(any(app, "vault-standing-sentence").label.contains("http://printer.local"), "Nobody says which website goes on asking")
        shot(app, "standing permission for one of two websites")
    }

    /// Search, places, devices, log, a new key, the export.
    func testManageTheVault() throws {
        let app = try logins()
        XCTAssertTrue(any(app, shop).waitForExistence(timeout: 10))
        shot(app, "list")
        type(app, "vault-search", "printer")
        XCTAssertTrue(waitUntilGone(any(app, shop), timeout: 5))
        shot(app, "search")
        clearAndType(app.textFields["vault-search"], "shop\n")
        tap(app, shop)

        tap(app, "vault-entry-scopes")
        tap(app, "vault-scope-\(Self.fixtureWorkspaceId)")
        shot(app, "allowed in")
        tap(app, "vault-scope-save")
        // This device has no way of its own yet: the password, and Face ID from then on.
        type(app, "vault-password", own)
        shot(app, "password with Face ID offered")
        tap(app, "vault-password-open")
        XCTAssertTrue(any(app, "vault-entry-scopes").waitForExistence(timeout: 20), "The places were not saved")
        XCTAssertEqual(holds("devices"), 1, "Face ID was not switched on")
        app.navigationBars.buttons.element(boundBy: 0).tap()

        tap(app, "vault-devices")
        XCTAssertTrue(any(app, "vault-device-remove").waitForExistence(timeout: 10))
        shot(app, "devices")
        tap(app, "vault-rotate")
        type(app, "vault-action-password", own)
        shot(app, "new key")
        tap(app, "vault-action-go")
        XCTAssertTrue(waitUntil(timeout: 20) { self.holds("keyGen") == 2 && self.holds("devices") == 1 }, "No new key, or this device did not go along")
        XCTAssertTrue(waitUntilGone(any(app, "vault-action-go"), timeout: 10))
        tap(app, "vault-device-remove")
        shot(app, "remove device question")
        app.buttons.matching(NSPredicate(format: "label IN %@", ["Remove", "Entfernen"])).allElementsBoundByIndex.last?.tap()
        XCTAssertTrue(any(app, "vault-no-device").waitForExistence(timeout: 15))
        XCTAssertEqual(holds("devices"), 0)
        app.navigationBars.buttons.element(boundBy: 0).tap()

        tap(app, "vault-log")
        XCTAssertTrue(any(app, "vault-log-row").waitForExistence(timeout: 10))
        shot(app, "log")
        app.navigationBars.buttons.element(boundBy: 0).tap()

        tap(app, "vault-export")
        shot(app, "export question")
        app.buttons.matching(NSPredicate(format: "label IN %@", ["Export", "Exportieren"])).allElementsBoundByIndex.last?.tap()
        type(app, "vault-password", own)
        tap(app, "vault-password-open")
        XCTAssertTrue(shareSheetAppears(app), "No share sheet")
    }

    // ── The ways in ──

    /// Whoever declines Face ID gets nothing and is asked nothing else.
    /// Counter-test: `.cancelled` treated like `.password` in `VaultStore.open` shows the password sheet (red).
    func testDeclinedFaceIDOpensNothing() throws {
        let first = try logins()
        enrolThisDevice(first)
        let app = app(lock: "cancelled")
        openLogins(app)
        tap(app, shop)
        tap(app, "vault-entry-show")
        XCTAssertFalse(app.secureTextFields["vault-password"].waitForExistence(timeout: 3), "The password is asked for although the person declined")
        XCTAssertTrue(any(app, "vault-entry-show").exists)
        XCTAssertFalse(any(app, "vault-error").exists, "Declining is no error")
    }

    /// Another face: the password once, and from then on the new one opens the vault.
    /// Counter-test: without `.changed` ⇒ `reason` in `VaultStore.open` the sentence is missing (red).
    func testAnotherFaceNeedsThePasswordOnce() throws {
        let first = try logins()
        enrolThisDevice(first)
        var app = app(lock: "changed")
        openLogins(app)
        tap(app, shop)
        tap(app, "vault-entry-show")
        XCTAssertTrue(any(app, "vault-password-reason").waitForExistence(timeout: 10), "Nobody says why the password is needed")
        shot(app, "Face ID changed")
        type(app, "vault-password", "wrong")
        tap(app, "vault-password-open")
        XCTAssertTrue(any(app, "vault-error").waitForExistence(timeout: 10), "A wrong password is not said")
        shot(app, "wrong password")
        clearAndType(app.secureTextFields["vault-password"], own)
        tap(app, "vault-password-open")
        XCTAssertTrue(waitUntil(timeout: 15) { self.value(app, "vault-value-password") == "placeholder/one" })
        XCTAssertEqual(holds("devices"), 1, "The way from before was not replaced")
        app = self.app()
        openLogins(app)
        tap(app, shop)
        tap(app, "vault-entry-show")
        XCTAssertTrue(waitUntil(timeout: 10) { self.value(app, "vault-value-password") == "placeholder/one" }, "The new face does not open the vault")
    }

    func testWithoutBiometryThePasswordIsAskedForEachTime() throws {
        let app = try logins(lock: "none")
        tap(app, shop)
        tap(app, "vault-entry-show")
        XCTAssertTrue(app.secureTextFields["vault-password"].waitForExistence(timeout: 10))
        XCTAssertFalse(any(app, "vault-password-enrol").exists, "Something is offered that this device does not have")
        shot(app, "no biometry")
        type(app, "vault-password", own)
        tap(app, "vault-password-open")
        XCTAssertTrue(waitUntil(timeout: 15) { self.value(app, "vault-value-password") == "placeholder/one" })
        XCTAssertEqual(holds("devices"), 0)
    }

    private func enrolThisDevice(_ app: XCUIApplication) {
        tap(app, "vault-devices")
        tap(app, "vault-device-enrol")
        type(app, "vault-password", own)
        tap(app, "vault-password-open")
        XCTAssertTrue(waitUntil(timeout: 15) { self.holds("devices") == 1 }, "Face ID was not switched on")
        app.terminate()
    }

    // ── What the server says ──

    /// Changed on another device while the form stood open: the person chooses, and until then nothing can be typed that the choice would throw away.
    /// Counter-test: `locked` always nil in VaultEntryEditor ⇒ the fields take text (red).
    func testAChangeElsewhereIsShown() throws {
        let app = try logins(lock: "none")
        XCTAssertTrue(any(app, shop).waitForExistence(timeout: 10))
        XCTAssertNotNil(control(["do": "allow", "username": "ada@example.com"]))
        reopen(app)
        tap(app, shop)
        tap(app, "vault-entry-edit")
        type(app, "vault-password", own)
        tap(app, "vault-password-open")
        XCTAssertTrue(any(app, "vault-edit-save").waitForExistence(timeout: 20))
        // The write on the other device ends the permission the login had when the form was opened.
        XCTAssertNotNil(control(["do": "change", "username": "ada@example.com", "password": "placeholder/other"]))
        type(app, "vault-edit-password", "/mine")
        tap(app, "vault-edit-save")
        XCTAssertTrue(any(app, "vault-conflict-theirs").waitForExistence(timeout: 20), "The other version is overwritten or lost silently")
        XCTAssertTrue(any(app, "vault-conflict-permission").exists, "Nobody says that the permission is off")
        shot(app, "changed elsewhere")
        for field in ["vault-edit-site-0", "vault-edit-username", "vault-edit-password"] {
            // Not `roleInSheet`, which waits for a control that can be used.
            for _ in 0..<8 where !(any(app, field).exists && any(app, field).isHittable) { app.swipeUp(velocity: .slow) }
            XCTAssertTrue(any(app, field).exists, "\(field) is not reachable")
            XCTAssertFalse(any(app, field).isEnabled, "\(field) takes text while the question stands")
        }
        shot(app, "changed elsewhere, the locked form")
        // Below the title bar it counts as hittable, too.
        for _ in 0..<8 where !any(app, "vault-conflict-mine").exists || any(app, "vault-conflict-mine").frame.minY < app.navigationBars.firstMatch.frame.maxY { app.swipeDown(velocity: .slow) }
        tap(app, "vault-conflict-mine")
        XCTAssertTrue(waitUntilGone(any(app, "vault-edit-save"), timeout: 15))
        app.navigationBars.buttons.element(boundBy: 0).tap()
        XCTAssertTrue(any(app, "vault-note").waitForExistence(timeout: 10), "After the save nobody says it either")
        shot(app, "changed elsewhere, the permission is off")
        XCTAssertNotNil(control(["do": "remove", "username": "ada@example.com"]))
        XCTAssertEqual(holds("logins"), 2)
    }

    /// Whoever saves from the bottom of the form sees why it stays, the second time in a row, too.
    /// Counter-test: `attempts` raised only while it is 0 in VaultEntryEditor ⇒ the second refusal is said out of sight (red).
    func testEveryRefusalComesIntoView() throws {
        let app = try logins(text: "UICTContentSizeCategoryAccessibilityM")
        tap(app, "vault-add")
        type(app, "vault-edit-username", "form")
        type(app, "vault-edit-password", "placeholder/form")
        type(app, "vault-edit-site-0", "no address")
        for time in ["first", "second"] {
            for _ in 0..<8 where !(any(app, "vault-edit-scopes").exists && any(app, "vault-edit-scopes").isHittable) { app.swipeUp(velocity: .slow) }
            XCTAssertFalse(any(app, "vault-error").exists && any(app, "vault-error").isHittable, "The \(time) time it stands in view already: this proves nothing")
            any(app, "vault-edit-save").tap()
            XCTAssertTrue(waitUntilHittable(any(app, "vault-error"), timeout: 10), "The \(time) refusal is said out of sight")
        }
        shot(app, "refused twice")
    }

    /// Stored values go from the open form when the vault closes; what was typed stays, and saving keeps the rest as it was.
    /// Counter-test: without `hide()` in VaultEntryEditor the note stands there again (red).
    func testAClosedVaultLeavesOnlyTypedValues() throws {
        let app = try logins()
        tap(app, "vault-add")
        type(app, "vault-edit-site-0", "form.example.com")
        type(app, "vault-edit-username", "form")
        type(app, "vault-edit-password", "placeholder/form")
        type(app, "vault-edit-note", "stored note")
        tap(app, "vault-edit-save")
        if any(app, "vault-password").waitForExistence(timeout: 5) {
            type(app, "vault-password", own)
            tap(app, "vault-password-open")
        }
        tap(app, "vault-entry-form.example.com-form")
        tap(app, "vault-entry-edit")
        XCTAssertTrue(any(app, "vault-edit-save").waitForExistence(timeout: 20))
        type(app, "vault-edit-username", "er")
        XCUIDevice.shared.press(.home)
        app.activate()
        XCTAssertTrue(any(app, "vault-edit-hidden").waitForExistence(timeout: 10), "Nothing says that the stored values are hidden")
        XCTAssertFalse(app.descendants(matching: .any).matching(NSPredicate(format: "value CONTAINS %@", "stored note")).firstMatch.exists, "A stored value stays in the form")
        XCTAssertEqual(app.textFields["vault-edit-username"].value as? String, "former")
        shot(app, "form after closing")
        tap(app, "vault-edit-save")
        XCTAssertTrue(any(app, "vault-value-username").waitForExistence(timeout: 20))
        XCTAssertEqual(value(app, "vault-value-username"), "former")
        tap(app, "vault-entry-show")
        XCTAssertTrue(waitUntil(timeout: 10) { self.value(app, "vault-value-password") == "placeholder/form" }, "Saving lost the password that was hidden")
    }

    /// What was typed outlives the end of the session, and is not thrown away by a slip.
    /// Counter-test: `typed` always false in VaultEntryEditor closes without a question (red).
    func testWhatIsTypedStays() throws {
        let app = try logins(lock: "none")
        tap(app, "vault-add")
        type(app, "vault-edit-site-0", "typed.example.com")
        type(app, "vault-edit-username", "typed")
        type(app, "vault-edit-password", "placeholder/typed")
        tap(app, "vault-edit-close")
        XCTAssertTrue(app.buttons.matching(NSPredicate(format: "label IN %@", ["Discard changes", "\u{c4}nderungen verwerfen"])).firstMatch.waitForExistence(timeout: 5), "What was typed goes without a question")
        shot(app, "discard question")
        app.buttons.matching(NSPredicate(format: "label IN %@", ["Cancel", "Abbrechen"])).allElementsBoundByIndex.last?.tap()
        XCTAssertNotNil(control(["do": "signOut"]))
        // Whatever the app asks for next says that the session is over; the sign-in page then lies over the form.
        signIn(app, own)
        XCTAssertTrue(waitUntilHittable(any(app, "vault-edit-save"), timeout: 20), "The form is gone")
        XCTAssertEqual(app.textFields["vault-edit-username"].value as? String, "typed")
        tap(app, "vault-edit-save")
        type(app, "vault-password", own)
        tap(app, "vault-password-open")
        XCTAssertTrue(waitUntil(timeout: 20) { self.holds("logins") == 4 }, "The login was not saved after signing in again")
    }

    /// A state from before, a key from before, a vault set up anew: each is said, and what must not be opened stays closed.
    func testAServerThatWentBackIsSaid() throws {
        let app = try logins(lock: "none")
        XCTAssertTrue(any(app, shop).waitForExistence(timeout: 10))
        XCTAssertNotNil(control(["do": "behind", "revision": 1]))
        reopen(app)
        XCTAssertTrue(any(app, "vault-older-revision").waitForExistence(timeout: 10), "The older state is not said")
        shot(app, "older state")
        tap(app, "vault-older-revision-go")
        XCTAssertTrue(waitUntilGone(any(app, "vault-older-revision"), timeout: 5))

        XCTAssertNotNil(control(["do": "behind", "keyGen": 0]))
        reopen(app)
        XCTAssertTrue(any(app, "vault-older-key").waitForExistence(timeout: 10), "The older key is not said")
        XCTAssertFalse(any(app, shop).exists)
        XCTAssertFalse(any(app, "vault-add").exists, "Something can be written")
        shot(app, "older key")

        XCTAssertNotNil(control(["do": "again"]))
        reopen(app)
        XCTAssertTrue(any(app, "vault-new-epoch").waitForExistence(timeout: 10), "The new vault is not said")
        XCTAssertFalse(any(app, shop).exists)
        shot(app, "vault set up anew")
        tap(app, "vault-new-epoch-go")
        XCTAssertTrue(any(app, shop).waitForExistence(timeout: 10))
    }
    private func reopen(_ app: XCUIApplication) {
        app.navigationBars.buttons.element(boundBy: 0).tap()
        tap(app, "settings-key")
    }

    /// The gateway is gone; then a server from before the vault (the fixture itself, which has no such route).
    func testOfflineAndOldServer() throws {
        let app = try logins(lock: "none")
        XCTAssertTrue(any(app, shop).waitForExistence(timeout: 10))
        _ = control(["do": "stop"])
        reopen(app)
        XCTAssertTrue(any(app, "vault-load-error").waitForExistence(timeout: 40), "An unreachable server is not said")
        shot(app, "offline")
        gateway = fixture
        let old = self.app()
        openLogins(old)
        XCTAssertTrue(any(old, "vault-old-server").waitForExistence(timeout: 15), "An old server is not said")
        shot(old, "old server")
    }

    // ── Credentials → Logins ──

    private static let workspace = "10000000-0000-4000-8000-000000000001", project = "30000000-0000-4000-8000-000000000001"
    private func place(_ username: String, _ scopes: [(kind: String, id: String)]) {
        XCTAssertNotNil(control(["do": "place", "username": username, "scopes": scopes.map { ["kind": $0.kind, "id": $0.id] }]))
    }

    /// The logins of a workspace and of its project: one is allowed here, switched off and on again, the last place asks, and a project only shows what comes
    /// from further out. Adding says what it costs, and that a login is used without asking. Counter-tests: `off.insert` left out in PlaceLoginsPane ⇒ the row is gone after
    /// the switch; `meaning(standing: false)` in PlaceLoginAdd ⇒ the sentence stays the same (both red).
    func testTheLoginsOfAWorkspaceAndItsProject() throws {
        try start(["vault": true, "logins": 4])
        place("ada+3@example.com", [("project", "elsewhere")])
        place("ada", [("project", "elsewhere")])
        place("admin", [("workspace", Self.workspace)])
        XCTAssertNotNil(control(["do": "allow", "username": "ada"]))
        let app = app()
        signIn(app, own)
        XCTAssertTrue(app.otherElements["top-bar"].waitForExistence(timeout: 25))
        openCategory(app, "vars")
        tap(app, "vars-kind-logins")
        let shop = "shop.example.com-ada@example.com", git = "git.example.org:8443-ada", printer = "http://printer.local-admin"
        XCTAssertTrue(any(app, "place-login-\(shop)").waitForExistence(timeout: 15))
        XCTAssertTrue(app.buttons["place-switch-\(printer)"].exists)
        XCTAssertFalse(app.buttons["place-switch-\(shop)"].exists, "What is allowed everywhere has a switch here")
        XCTAssertFalse(any(app, "place-login-\(git)").exists)
        shot(app, "logins of a workspace")

        tap(app, "place-add")
        XCTAssertTrue(any(app, "place-choose-\(git)").waitForExistence(timeout: 10))
        XCTAssertFalse(any(app, "place-allow").isEnabled, "Something is chosen beforehand")
        let means = value(app, "place-add-means")
        tap(app, "place-choose-site-3.example.com-ada+3@example.com")
        XCTAssertEqual(value(app, "place-add-means"), means)
        tap(app, "place-choose-\(git)")
        XCTAssertTrue(waitUntil(timeout: 5) { self.value(app, "place-add-means") != means }, "Nobody says that it is used without asking")
        XCTAssertTrue(any(app, "place-again").exists, "The workspace has to sign in once, and nobody says so")
        shot(app, "allow a login here")
        tap(app, "place-allow")
        // The list needs no open vault, the first change does.
        type(app, "vault-password", own)
        tap(app, "vault-password-open")
        let toggle = app.buttons["place-switch-\(git)"]
        XCTAssertTrue(toggle.waitForExistence(timeout: 15), "The login did not arrive")
        let on = toggle.value as? String
        toggle.tap()
        XCTAssertTrue(waitUntil(timeout: 10) { toggle.exists && toggle.value as? String != on }, "The row is gone, or its switch did not go off")
        shot(app, "switched off here")
        XCTAssertTrue(waitUntilHittable(toggle, timeout: 10))
        toggle.tap()
        XCTAssertTrue(waitUntil(timeout: 10) { toggle.value as? String == on })

        // Its only place.
        app.buttons["place-switch-\(printer)"].tap()
        XCTAssertTrue(app.buttons["place-last-open"].firstMatch.waitForExistence(timeout: 8), "The last place does not ask")
        shot(app, "the last place")
        app.buttons["place-last-open"].firstMatch.tap()
        XCTAssertTrue(any(app, "place-entry-close").waitForExistence(timeout: 10), "The login does not open")
        shot(app, "a login from its place")
        tap(app, "place-entry-close")

        app.buttons["scope-picker"].tap()
        XCTAssertTrue(app.buttons["scope-project-\(Self.project)"].waitForExistence(timeout: 8))
        app.buttons["scope-project-\(Self.project)"].tap()
        // A project opens at its chats; the kind is remembered for the workspace.
        openCategory(app, "vars")
        XCTAssertTrue(any(app, "place-section-project").waitForExistence(timeout: 15))
        XCTAssertTrue(any(app, "place-login-\(git)").waitForExistence(timeout: 8))
        XCTAssertFalse(app.buttons["place-switch-\(git)"].exists, "What comes from the workspace has a switch in the project")
        shot(app, "logins of a project")
        tap(app, "place-add")
        tap(app, "place-choose-site-3.example.com-ada+3@example.com")
        XCTAssertTrue(any(app, "place-again").waitForExistence(timeout: 8), "What it costs is not said")
        shot(app, "allow a login in a project")
        tap(app, "place-add-close")
        swipeRightAcrossScreen(app)
        shot(app, "the kinds in the sidebar")
    }

    /// "Allowed in" stands open while another device allows the login elsewhere: the first save shows that with the choice, and sends nothing. Counter-test: `choice = now`
    /// left out in VaultScopePage ⇒ the place of the other device does not show (red).
    func testAllowedInShowsWhatAnotherDeviceChanged() throws {
        try start(["vault": true, "logins": 4])
        place("ada+3@example.com", [("project", Self.project)])
        let app = app()
        signIn(app, own)
        openLogins(app)
        tap(app, "vault-entry-site-3.example.com-ada+3@example.com")
        tap(app, "vault-entry-scopes")
        XCTAssertTrue(any(app, "vault-scope-\(Self.workspace)").waitForExistence(timeout: 15))
        shot(app, "allowed in")
        XCTAssertTrue(waitUntil(timeout: 5) { !self.any(app, "vault-scope-save").isEnabled }, "Nothing is changed yet")
        place("ada+3@example.com", [("project", "elsewhere")])
        tap(app, "vault-scope-\(Self.workspace)")
        XCTAssertTrue(any(app, "vault-scope-cost").waitForExistence(timeout: 5), "What the workspace has to do is not said")
        shot(app, "allowed in, chosen")
        tap(app, "vault-scope-save")
        type(app, "vault-password", own)
        tap(app, "vault-password-open")
        // The place of the other device is one this server does not have: the page offers to remove it.
        XCTAssertTrue(any(app, "vault-scope-gone").waitForExistence(timeout: 15) || roleInSheet(app, any(app, "vault-scope-gone")), "What the other device allowed is not shown")
        shot(app, "allowed in, changed on another device")
        XCTAssertTrue(any(app, "vault-scope-save").isEnabled, "The choice is gone")
        tap(app, "vault-scope-save")
        XCTAssertTrue(waitUntilGone(any(app, "vault-scope-save"), timeout: 15), "The page stays")
        XCTAssertTrue(any(app, "vault-entry-scopes").waitForExistence(timeout: 8))
    }

    /// Without a vault the page leads to one. Counter-test: `place-setup` leading nowhere is red.
    func testLoginsOfAPlaceWithoutAVault() throws {
        try start()
        let app = app()
        signIn(app, own)
        XCTAssertTrue(app.otherElements["top-bar"].waitForExistence(timeout: 25))
        openCategory(app, "vars")
        tap(app, "vars-kind-logins")
        XCTAssertTrue(any(app, "place-setup").waitForExistence(timeout: 15))
        XCTAssertFalse(any(app, "place-add").isEnabled)
        shot(app, "logins of a place without a vault")
        tap(app, "place-setup")
        XCTAssertTrue(any(app, "vault-setup-go").waitForExistence(timeout: 10))
    }

    /// The imported websites stand below the logins, also without a vault; one goes after a question, and a list that cannot be read is no empty one. Counter-tests:
    /// `ImportedSitesSection` left out of PlaceLoginsPane; `.failed` drawn like an empty list ⇒ red.
    func testImportedWebsitesOfAPlace() throws {
        try start()
        XCTAssertNotNil(control(["do": "imports", "sites": ["example.com", "example.net"]]))
        let app = app()
        signIn(app, own)
        XCTAssertTrue(app.otherElements["top-bar"].waitForExistence(timeout: 25))
        openCategory(app, "vars")
        tap(app, "vars-kind-logins")
        XCTAssertTrue(any(app, "imported-example.com").waitForExistence(timeout: 15), "The imported websites are missing")
        shot(app, "imported websites")
        tap(app, "imported-remove-example.com")
        let ok = app.buttons["imported-remove-ok"].firstMatch
        XCTAssertTrue(ok.waitForExistence(timeout: 8), "Nobody is asked")
        XCTAssertTrue(any(app, "imported-example.com").exists)
        shot(app, "remove an imported website")
        ok.tap()
        XCTAssertTrue(waitUntilGone(any(app, "imported-example.com"), timeout: 15), "It is still there")
        XCTAssertTrue(any(app, "imported-waits").waitForExistence(timeout: 8), "Nobody says that an agent still works with it")
        XCTAssertTrue(any(app, "imported-example.net").exists)
        shot(app, "one imported website less")
        XCTAssertNotNil(control(["do": "imports", "failing": true]))
        app.buttons["scope-picker"].tap()
        XCTAssertTrue(app.buttons["scope-project-\(Self.project)"].waitForExistence(timeout: 8))
        app.buttons["scope-project-\(Self.project)"].tap()
        openCategory(app, "vars")
        XCTAssertTrue(any(app, "unread-reason").waitForExistence(timeout: 15), "A list that cannot be read is not said")
        XCTAssertFalse(any(app, "imported-none").exists)
        shot(app, "imported websites that cannot be read")
    }

    /// Counter-test: the row for the list always there in VaultManagement is red.
    func testNeverAskToSaveIsTakenBack() throws {
        try start(["vault": true])
        let app = app()
        signIn(app, own)
        openLogins(app)
        XCTAssertTrue(any(app, "vault-log").waitForExistence(timeout: 15) || roleInSheet(app, any(app, "vault-log")))
        XCTAssertFalse(any(app, "vault-never").exists, "A list with nothing in it")
        XCTAssertNotNil(control(["do": "never", "origin": "https://news.example.com"]))
        app.navigationBars.buttons.element(boundBy: 0).tap()
        tap(app, "settings-key")
        tap(app, "vault-never")
        XCTAssertTrue(any(app, "vault-never-remove-news.example.com").waitForExistence(timeout: 10))
        shot(app, "never ask to save")
        tap(app, "vault-never-remove-news.example.com")
        XCTAssertTrue(any(app, "vault-never-empty").waitForExistence(timeout: 10))
    }

    func testChangePassword() throws {
        let app = try logins()
        app.navigationBars.buttons.element(boundBy: 0).tap()
        tap(app, "settings-account-password")
        type(app, "password-current", own)
        shot(app, "change password")
        type(app, "password-new", "ada ada ada ada ada")
        XCTAssertTrue(any(app, "password-objection").waitForExistence(timeout: 5), "A weak password is not said")
        shot(app, "weak password")
        XCTAssertFalse(any(app, "password-save").isEnabled)
        XCTAssertTrue(scrollUp(app, any(app, "password-suggestion-use")))
        tap(app, "password-suggestion-use")
        tap(app, "password-save")
        XCTAssertTrue(waitUntilGone(any(app, "password-save"), timeout: 20), "The sheet stays")
        XCTAssertTrue(any(app, "settings-account-password").waitForExistence(timeout: 10), "The change signed this device out")
    }

    /// While a new password is under way nothing on the page changes: the words last on screen are the ones that open the account, on both pages that set one.
    /// Counter-test: without `vaultLocked` at “Other words” in PasswordChange it is red.
    func testTheWordsOnScreenAreTheWordsThatAreSet() throws {
        var app = try logins()
        app.navigationBars.buttons.element(boundBy: 0).tap()
        tap(app, "settings-account-password")
        type(app, "password-current", own)
        var words = heldWhileSetting(app, "password-save", ["password-current"], shotName: "password under way")
        XCTAssertTrue(waitUntilGone(any(app, "password-save"), timeout: 30), "The sheet stays")
        XCTAssertEqual(control(["do": "opens", "password": words])?["ok"] as? Bool, true, "Not the words on screen were set")
        app.terminate()

        // The server has seen the password: the set-up of the vault asks for a new one first.
        XCTAssertNotNil(control(["do": "stop"]))
        try start()
        XCTAssertNotNil(control(["do": "reset"]))
        app = self.app()
        signIn(app, reset)
        XCTAssertTrue(any(app, "password-provisional").waitForExistence(timeout: 20))
        tap(app, "password-close")
        openLogins(app)
        tap(app, "vault-setup")
        type(app, "vault-setup-current", reset)
        words = heldWhileSetting(app, "vault-setup-go", ["vault-setup-enrol"], shotName: "set-up under way")
        XCTAssertTrue(any(app, "vault-empty").waitForExistence(timeout: 30), "The vault was not set up")
        XCTAssertEqual(control(["do": "opens", "password": words])?["ok"] as? Bool, true, "Not the words on screen were set")
    }

    private func heldWhileSetting(_ app: XCUIApplication, _ go: String, _ fields: [String], shotName: String) -> String {
        tap(app, "password-suggestion-use")
        let words = value(app, "password-suggestion")
        XCTAssertNotNil(control(["do": "hold"]))
        tap(app, go)
        // Few questions here: the app gives up on an answer after 20 seconds.
        XCTAssertFalse(any(app, "password-suggestion-other").isEnabled, "Other words can be chosen while these are being set")
        for field in fields { XCTAssertFalse(any(app, field).isEnabled, "\(field) can be changed while the password is being set") }
        attach(app, "vault \(shotName)")
        XCTAssertNotNil(control(["do": "hold", "on": false]))
        return words
    }
}
