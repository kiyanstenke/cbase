import XCTest

/// The board of a chat's tree (⋯ → "Board"): the list with its groups and filters, an entry with its replies and fields, the form with its
/// draft and a change by somebody else, the trash, the versions, and what stands there when there is nothing to show. The board is
/// `mobile/test-fixtures/chat-gateway/routes-board.mjs` (the server's own rules): the open chat is the root, both extra chats are its
/// children; a change by a chat comes through `POST /fixture/board`. The rules without the views: `web/test/board-ios.test.mjs`.
///
/// Counter-tests (each has to turn its case red): `openAfterSheet` not set in `ChatView` (the tap on a chat closes the sheet and stays); `BoardFormSheet` closing at a conflict
/// (the form is gone); the draft not written on a change (it is empty after the start); `store.writable` ignored in `BoardEntryPage` (an
/// archived tree offers the reply field); the answer sent with the version of today (the question that came meanwhile is gone with it).
final class BoardUITests: BoardUITestBase {
    private func openEntry(_ app: XCUIApplication, _ id: String) {
        let row = app.buttons["board-entry-\(id)"].firstMatch
        // The list first: a row below the edge does not exist yet.
        XCTAssertTrue(app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH %@", "board-entry-")).firstMatch.waitForExistence(timeout: 15), "The list is empty")
        XCTAssertTrue(roleInSheet(app, row), "The entry \(id) is not reachable")
        row.tap()
        XCTAssertTrue(app.navigationBars[id].waitForExistence(timeout: 10), "The entry \(id) did not open")
    }
    /// A row on the page of an entry. Hittable for XCUITest is also what lies under the bar with the field, and there the tap is lost.
    private func tapRow(_ app: XCUIApplication, _ row: XCUIElement) {
        XCTAssertTrue(roleInSheet(app, row), "\(row) is not reachable")
        let bar = element(app, "board-reply-to")
        for _ in 0..<4 where row.frame.maxY > bar.frame.minY - 10 { app.swipeUp(velocity: .slow) }
        XCTAssertTrue(waitUntil(timeout: 5) { row.frame.maxY <= bar.frame.minY - 10 }, "\(row) stays under the field")
        row.tap()
    }
    private func back(_ app: XCUIApplication) { app.navigationBars.buttons.element(boundBy: 0).tap() }
    private func chooseInMenu(_ app: XCUIApplication, _ id: String, _ item: String) {
        let control = element(app, id)
        XCTAssertTrue(roleInSheet(app, control), "\(id) is not reachable")
        control.tap()
        let choice = menuItem(app, item)
        XCTAssertTrue(choice.waitForExistence(timeout: 5), "\(id) does not offer \(item)")
        choice.tap()
    }

    /// Groups, facts, filters, folded done ones; in the dark, so both schemes are seen over the class.
    func testListShowsWhatMattersFirstAndCanBeFiltered() throws {
        let server = try requireFixture()
        let app = launch(server, ["seed": true], arguments: ["-cbase.mobile.theme", "dark"])
        openBoard(app)
        let pinned = app.buttons["board-entry-b1"].firstMatch, forYou = app.buttons["board-entry-b5"].firstMatch
        XCTAssertTrue(pinned.waitForExistence(timeout: 15), "The pinned entry is missing")
        XCTAssertTrue(forYou.exists && pinned.frame.minY < forYou.frame.minY, "Pinned entries do not stand on top")
        attach(app, "Board: the list")
        let task = app.buttons["board-entry-b3"].firstMatch
        XCTAssertTrue(roleInSheet(app, task))
        XCTAssertTrue(task.label.contains(said("Open##state")) && task.label.contains(said("waits for {ids}", ["ids": "b2"])), task.label)
        XCTAssertFalse(app.buttons["board-entry-b6"].exists, "What is done is not folded")
        XCTAssertTrue(roleInSheet(app, app.buttons["board-done"]))
        app.buttons["board-done"].tap()
        XCTAssertTrue(roleInSheet(app, app.buttons["board-entry-b6"].firstMatch), "The done ones do not unfold")
        attach(app, "Board: the list, done ones unfolded")

        let blocked = element(app, "board-status-blocked")
        XCTAssertTrue(scrollUp(app, blocked, attempts: 12), "The filters are not reachable")
        blocked.tap()
        XCTAssertTrue(app.buttons["board-show-all"].waitForExistence(timeout: 5), "A choice without a match says nothing")
        attach(app, "Board: no match")
        app.buttons["board-show-all"].tap()
        XCTAssertTrue(pinned.waitForExistence(timeout: 5))

        // What a chat writes meanwhile comes by itself.
        board(server, ["as": notes, "do": "create", "title": "Written just now"])
        XCTAssertTrue(waitUntil(timeout: 15) { (self.fixtureJSON(server + "/fixture/answer")?["seen"] as? [String: Any])?["GET /api/chats/\(Self.fixtureChatId)/board"] as? Int ?? 0 > 1 }, "The event was not heard")
        XCTAssertTrue(roleInSheet(app, app.buttons["board-entry-b10"].firstMatch), "The new entry is not in the list")
    }

    /// The first entry of an empty board, then its status and assignee on its page.
    func testFirstEntryAndTakingItOver() throws {
        let server = try requireFixture()
        let app = launch(server, nil)
        openBoard(app)
        XCTAssertTrue(app.buttons["board-empty-new"].waitForExistence(timeout: 15), "The empty board offers nothing")
        attach(app, "Board: empty")
        app.buttons["board-empty-new"].tap()
        let title = textEntry(app, "board-form-title")
        XCTAssertTrue(title.waitForExistence(timeout: 10))
        XCTAssertFalse(app.buttons["board-form-save"].isEnabled, "An entry without a title can be saved")
        title.tap()
        title.typeText("Order the paper ")
        XCTAssertTrue(waitUntil(timeout: 5) { app.buttons["board-form-save"].isEnabled })
        attach(app, "Board: the form")
        app.buttons["board-form-save"].tap()
        XCTAssertTrue(app.navigationBars["b1"].waitForExistence(timeout: 15), "The new entry does not open")
        XCTAssertEqual(sent(server).first?["method"] as? String, "POST")
        back(app)
        XCTAssertTrue(app.buttons["board-entry-b1"].firstMatch.waitForExistence(timeout: 10))

        board(server, ["as": Self.fixtureChatId, "do": "change", "id": "b1", "status": "open"])
        openEntry(app, "b1")
        XCTAssertTrue(element(app, "board-assignee").waitForExistence(timeout: 15), "The new status did not arrive")
        chooseInMenu(app, "board-assignee", said("You"))
        XCTAssertTrue(waitUntil(timeout: 10) { ((self.sent(server).last?["body"] as? [String: Any])?["assignee"] as? String) == "human" })
        chooseInMenu(app, "board-status", said("In progress"))
        XCTAssertTrue(waitUntil(timeout: 10) { ((self.sent(server).last?["body"] as? [String: Any])?["status"] as? String) == "in_progress" })
        attach(app, "Board: a task taken over")
    }

    /// Who hears the answer stands there before it is sent; a reference leads to its entry, a chat to itself.
    func testReplyAndReferences() throws {
        let server = try requireFixture()
        let app = launch(server, ["seed": true])
        openBoard(app)
        openEntry(app, "b4")
        XCTAssertTrue(waitUntil(timeout: 10) { self.element(app, "board-reply-to").label == said("Goes to: {names}", ["names": "Architektur-Notizen"]) }, element(app, "board-reply-to").label)
        XCTAssertTrue(roleInSheet(app, app.buttons["board-answered"]), "The question cannot be settled without an answer")
        let field = textEntry(app, "board-reply-field")
        field.tap()
        field.typeText("Keep them ")
        attach(app, "Board: answering")
        app.buttons["board-reply-send"].tap()
        XCTAssertTrue(element(app, "board-note").waitForExistence(timeout: 10), "Nothing says who was woken")
        XCTAssertTrue(element(app, "board-note").label.contains("Architektur-Notizen"))
        XCTAssertTrue(waitUntil(timeout: 5) { !app.buttons["board-answered"].exists }, "The answered question is still open")
        // What the person had before them stays with their answer when a chat rewords it.
        board(server, ["as": notes, "do": "reword", "id": "b4", "n": 1, "text": "I would delete them."])
        let then = app.buttons["board-reply-earlier-2-1"]
        XCTAssertTrue(then.waitForExistence(timeout: 15) || roleInSheet(app, then), "The answer does not say what it was given to")
        tapRow(app, then)
        XCTAssertTrue(roleInSheet(app, element(app, "board-reply-wording-2-1")), "The wording of then does not unfold")
        XCTAssertEqual(element(app, "board-reply-wording-2-1").label, "I would keep them without a name.")
        attach(app, "Board: what an answer was given to")
        back(app)

        openEntry(app, "b7")
        let earlier = app.buttons["board-reply-earlier-1"]
        XCTAssertTrue(roleInSheet(app, earlier), "A reply to an earlier wording does not say so")
        tapRow(app, earlier)
        XCTAssertTrue(element(app, "board-reply-wording-1").label.contains("50 per page"))
        back(app)

        openEntry(app, "b2")
        let reference = app.buttons["board-ref-b1"]
        XCTAssertTrue(roleInSheet(app, reference))
        attach(app, "Board: an entry with everything")
        tapRow(app, reference)
        XCTAssertTrue(app.navigationBars["b1"].waitForExistence(timeout: 10), "The reference does not lead to its entry")
        back(app)
        back(app)

        board(server, ["as": Self.fixtureChatId, "do": "change", "id": "b7", "text": "Decided in b1, not in b99.", "refs": ["chat:\(notes)"]])
        openEntry(app, "b7")
        let named = app.links["b1"]
        XCTAssertTrue(named.waitForExistence(timeout: 15), "The entry a text names is no link")
        XCTAssertFalse(app.links["b99"].exists, "An entry that is not there is a link")
        named.tap()
        XCTAssertTrue(app.navigationBars["b1"].waitForExistence(timeout: 10), "The link in the text does not lead to its entry")
        back(app)
        let chat = app.buttons["board-ref-chat:\(notes)"]
        XCTAssertTrue(chat.waitForExistence(timeout: 15) && roleInSheet(app, chat))
        XCTAssertTrue(chat.label.contains("Architektur-Notizen"), "A chat is shown by its id: \(chat.label)")
        attach(app, "Board: what a text and a reference name")
        tapRow(app, chat)
        XCTAssertTrue(waitUntil(timeout: 20) { app.staticTexts["chat-title"].exists && app.staticTexts["chat-title"].label == "Architektur-Notizen" }, "The tap did not open the chat")

        // Only this chat goes into the archive: the way to where the board goes on, at the same entry.
        XCTAssertNotNil(fixturePost(server + "/fixture/archive", body: ["archive": [notes]]))
        openBoard(app)
        openEntry(app, "b4")
        let elsewhere = app.buttons["board-elsewhere"]
        XCTAssertTrue(elsewhere.waitForExistence(timeout: 15) && roleInSheet(app, elsewhere), "No way to where the board can be written on")
        attach(app, "Board: this chat is in the archive")
        elsewhere.tap() // no field below it
        XCTAssertTrue(textEntry(app, "board-reply-field").waitForExistence(timeout: 20), "The entry does not stand open where it can be answered")
        XCTAssertTrue(app.navigationBars["b4"].exists)
    }

    /// A chat changes the entry while the form is open: named, and "Save mine" keeps what only the chat changed.
    func testChangeByAnotherChatIsNamed() throws {
        let server = try requireFixture()
        let app = launch(server, ["seed": true])
        openBoard(app)
        openEntry(app, "b7")
        app.buttons["board-entry-menu"].tap()
        XCTAssertTrue(app.buttons["board-entry-edit"].waitForExistence(timeout: 5))
        app.buttons["board-entry-edit"].tap()
        replaceText(textEntry(app, "board-form-title"), "By date")
        board(server, ["as": notes, "do": "change", "id": "b7", "title": "Theirs", "tags": ["paging"]])
        app.buttons["board-form-save"].tap()
        let question = element(app, "board-conflict")
        XCTAssertTrue(question.waitForExistence(timeout: 10), "The change of the chat is not named")
        XCTAssertTrue(question.label.contains("Architektur-Notizen") && question.label.contains(said("Title") + ", " + said("Tags")), question.label)
        XCTAssertFalse(app.buttons["board-form-save"].isEnabled, "It can be saved past the question")
        attach(app, "Board: somebody was faster")
        app.buttons["board-conflict-mine"].tap()
        XCTAssertTrue(waitUntilGone(question, timeout: 10))
        XCTAssertTrue(waitUntil(timeout: 10) { self.element(app, "board-entry-title").label == "By date" })
        let body = sent(server).last?["body"] as? [String: Any]
        XCTAssertEqual(body?["title"] as? String, "By date")
        XCTAssertNil(body?["tags"], "\"Save mine\" takes back what only the chat changed")
    }

    /// Typed and not sent: it is there after closing the sheet and after a new start, until it is discarded.
    func testDraftSurvives() throws {
        let server = try requireFixture()
        let app = launch(server, ["seed": true], keepDraft: true)
        openBoard(app)
        app.buttons["board-new"].tap()
        let discard = app.buttons["board-form-discard"]
        if (textEntry(app, "board-form-title").value as? String ?? "").contains("Half a thought") { // of a run that was cut off
            XCTAssertTrue(roleInSheet(app, discard))
            throwAway(app)
            app.buttons["board-new"].tap()
        }
        let title = textEntry(app, "board-form-title")
        XCTAssertTrue(title.waitForExistence(timeout: 10))
        title.tap()
        title.typeText("Half a thought ")
        app.buttons["board-form-close"].tap()
        app.buttons["board-close"].tap()
        XCTAssertTrue(waitUntilGone(app.navigationBars["Board"], timeout: 10))

        app.terminate()
        app.launch()
        openChat(app)
        openBoard(app)
        app.buttons["board-new"].tap()
        XCTAssertTrue(waitUntil(timeout: 10) { (self.textEntry(app, "board-form-title").value as? String ?? "").contains("Half a thought") }, "The draft is gone")
        XCTAssertTrue(roleInSheet(app, discard))
        throwAway(app)
        app.buttons["board-new"].tap()
        XCTAssertFalse((textEntry(app, "board-form-title").value as? String ?? "").contains("Half a thought"), "The discarded draft came back")
        XCTAssertTrue(sent(server).isEmpty, "A draft was sent")
    }
    private func throwAway(_ app: XCUIApplication) {
        app.buttons["board-form-discard"].tap()
        let sure = app.buttons.matching(NSPredicate(format: "label == %@ AND identifier != %@", said("Discard draft"), "board-form-discard")).firstMatch
        XCTAssertTrue(sure.waitForExistence(timeout: 5), "Discarding does not ask")
        sure.tap()
        XCTAssertTrue(waitUntilGone(app.navigationBars[said("New entry")], timeout: 10))
    }

    /// Into the trash, back, and out of it for good only after a question; an earlier wording comes back.
    func testTrashAndVersions() throws {
        let server = try requireFixture()
        let app = launch(server, ["seed": true])
        openBoard(app)
        openEntry(app, "b9")
        app.buttons["board-entry-menu"].tap()
        XCTAssertTrue(app.buttons["board-entry-delete"].waitForExistence(timeout: 5))
        attach(app, "Board: the menu of an entry")
        app.buttons["board-entry-delete"].tap()
        XCTAssertTrue(app.buttons["board-entry-restore"].waitForExistence(timeout: 10), "The page does not say where the entry went")
        XCTAssertFalse(textEntry(app, "board-reply-field").exists, "An entry in the trash can be answered")
        attach(app, "Board: an entry in the trash")
        app.buttons["board-entry-restore"].tap()
        XCTAssertTrue(waitUntilGone(app.buttons["board-entry-restore"], timeout: 10))
        back(app)

        XCTAssertTrue(roleInSheet(app, app.buttons["board-trash"]))
        app.buttons["board-trash"].tap()
        XCTAssertTrue(app.buttons["board-trashed-more-b8"].waitForExistence(timeout: 10))
        attach(app, "Board: the trash")
        // The row and its ⋯ are two targets.
        app.buttons["board-trashed-b8"].firstMatch.tap()
        XCTAssertTrue(app.navigationBars["b8"].waitForExistence(timeout: 10), "The row does not open the entry")
        XCTAssertTrue(app.buttons["board-entry-restore"].waitForExistence(timeout: 10))
        back(app)
        XCTAssertTrue(waitUntilHittable(app.buttons["board-trashed-more-b8"], timeout: 10))
        app.buttons["board-trashed-more-b8"].tap()
        let final = said("Delete permanently")
        XCTAssertTrue(menuItem(app, final).waitForExistence(timeout: 5), "The ⋯ of the row does not open")
        XCTAssertTrue(waitUntilHittable(menuItem(app, final), timeout: 5))
        menuItem(app, final).tap()
        XCTAssertTrue(app.staticTexts[final + "?"].waitForExistence(timeout: 5), "It is deleted without a question")
        attach(app, "Board: deleting for good asks")
        XCTAssertFalse(sent(server).contains { ($0["path"] as? String)?.contains("final") == true })
        app.buttons.matching(NSPredicate(format: "label == %@", final)).firstMatch.tap()
        XCTAssertTrue(element(app, "board-trash-empty").waitForExistence(timeout: 10))
        back(app)

        openEntry(app, "b7")
        app.buttons["board-entry-menu"].tap()
        XCTAssertTrue(app.buttons["board-entry-versions"].waitForExistence(timeout: 5))
        app.buttons["board-entry-versions"].tap()
        let restore = app.buttons.matching(NSPredicate(format: "identifier BEGINSWITH %@", "board-version-")).firstMatch
        XCTAssertTrue(restore.waitForExistence(timeout: 10) && roleInSheet(app, restore), "No earlier wording can be brought back")
        attach(app, "Board: versions")
        restore.tap()
        XCTAssertTrue(waitUntil(timeout: 10) { (self.sent(server).last?["path"] as? String)?.hasSuffix("/restore") == true })
    }

    /// An archived tree can be read and not changed.
    func testArchivedTreeIsReadOnly() throws {
        let server = try requireFixture()
        let app = launch(server, ["seed": true])
        XCTAssertNotNil(fixturePost(server + "/fixture/archive", body: ["archive": [Self.fixtureChatId]]))
        openBoard(app)
        XCTAssertTrue(element(app, "board-locked").waitForExistence(timeout: 15), "Nothing says that it can only be read")
        XCTAssertFalse(app.buttons["board-new"].exists)
        openEntry(app, "b2")
        XCTAssertTrue(element(app, "board-entry-title").waitForExistence(timeout: 10))
        XCTAssertFalse(app.buttons["board-entry-menu"].exists || textEntry(app, "board-reply-field").exists || element(app, "board-status").exists, "An archived tree offers a change")
        attach(app, "Board: read only")
    }

    /// A failure is said with "Try again"; an older server is said once and not offered again.
    func testFailureAndOlderServer() throws {
        let server = try requireFixture()
        let app = launch(server, ["seed": true])
        let path = "/api/chats/\(Self.fixtureChatId)/board"
        XCTAssertNotNil(fixturePost(server + "/fixture/answer", body: ["path": path, "status": 503, "json": ["error": "Just now not."], "times": 1]))
        openBoard(app)
        XCTAssertTrue(app.buttons["unread-again"].waitForExistence(timeout: 15), "A failed load is not said")
        XCTAssertFalse(element(app, "board-empty").exists, "A failed load looks like an empty board")
        app.buttons["unread-again"].tap()
        XCTAssertTrue(app.buttons["board-entry-b1"].firstMatch.waitForExistence(timeout: 10))
        app.buttons["board-close"].tap()
        XCTAssertTrue(waitUntilGone(app.navigationBars["Board"], timeout: 10))

        board(server, ["missing": true])
        openBoard(app)
        XCTAssertTrue(element(app, "board-absent").waitForExistence(timeout: 15), "The older server is not named")
        attach(app, "Board: an older server")
        app.buttons["board-close"].tap()
        XCTAssertTrue(waitUntilGone(app.navigationBars["Board"], timeout: 10))
        app.buttons["chat-menu"].tap()
        XCTAssertTrue(menuItem(app, said("Artifacts")).waitForExistence(timeout: 10))
        XCTAssertFalse(app.buttons["chat-board"].exists, "The menu still offers what this server does not have")
    }

    /// The sheet at half height: the field for the answer stands above the keyboard, with its button.
    func testReplyInTheHalfSheet() throws {
        let server = try requireFixture()
        let app = launch(server, ["seed": true])
        openBoard(app, whole: false)
        openEntry(app, "b5")
        let field = textEntry(app, "board-reply-field")
        XCTAssertTrue(waitUntilHittable(field, timeout: 10), "The field is not reachable in the half sheet")
        attach(app, "Board: an entry in the half sheet")
        field.tap()
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 10))
        field.typeText("It is on its way. A second line follows, so the field has to grow ")
        attach(app, "Board: answering in the half sheet")
        let send = app.buttons["board-reply-send"]
        XCTAssertTrue(waitUntilHittable(send, timeout: 5))
        XCTAssertLessThanOrEqual(send.frame.maxY, app.keyboards.firstMatch.frame.minY + 1, "The keyboard covers the button")
        XCTAssertTrue(element(app, "board-entry-title").exists, "Nothing of the entry is left above the field")
        send.tap()
        XCTAssertTrue(waitUntil(timeout: 10) { (self.sent(server).last?["path"] as? String) == "b5/replies" })
        XCTAssertTrue(waitUntilGone(app.keyboards.firstMatch, timeout: 10) && waitUntilHittable(field, timeout: 10), "The field does not come back after sending")
        attach(app, "Board: answered in the half sheet")
    }

    /// A question comes while an answer is written: said at the field, left open by the answer, and answered by the next one.
    func testQuestionWhileWriting() throws {
        let server = try requireFixture()
        let app = launch(server, ["seed": true])
        openBoard(app)
        openEntry(app, "b4")
        let field = textEntry(app, "board-reply-field"), open = element(app, "board-reply-open"), other = "Zahlungs-Bug im Checkout"
        XCTAssertTrue(waitUntilHittable(field, timeout: 10))
        field.tap()
        field.typeText("Keep them ")
        board(server, ["as": payment, "do": "reply", "id": "b4", "text": "And their invoices?", "mentions": ["human"]])
        XCTAssertTrue(open.waitForExistence(timeout: 15), "Nothing says that a question came meanwhile")
        XCTAssertTrue(open.label.contains(other), open.label)
        XCTAssertFalse(element(app, "board-reply-to").label.contains(other), "The answer is said to go to somebody it does not answer")
        XCTAssertTrue(waitUntilHittable(app.buttons["board-reply-send"], timeout: 5) && waitUntilHittable(app.buttons["board-reply-too"], timeout: 5))
        attach(app, "Board: a question while writing")
        app.buttons["board-reply-send"].tap()
        XCTAssertTrue(waitUntilGone(app.keyboards.firstMatch, timeout: 10))
        XCTAssertTrue(open.waitForExistence(timeout: 10) && open.label.contains(other), "The question left open is not named")
        attach(app, "Board: a question left open")
        app.buttons["board-reply-too"].tap()
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 10), "The way to answer it, too, leads nowhere")
        field.typeText("Those, too ")
        XCTAssertTrue(waitUntil(timeout: 5) { self.element(app, "board-reply-to").label.contains(other) }, element(app, "board-reply-to").label)
        app.buttons["board-reply-send"].tap()
        XCTAssertTrue(waitUntil(timeout: 10) { self.sent(server).count == 2 } && waitUntilGone(open, timeout: 10), "The question is still open")
    }

    /// A chat rewords the reply that is being changed: its wording stands there before anything goes over it.
    func testReplyChangedMeanwhile() throws {
        let server = try requireFixture()
        let app = launch(server, ["seed": true])
        openBoard(app)
        openEntry(app, "b7")
        let more = app.buttons["board-reply-more-1"]
        tapRow(app, more)
        XCTAssertTrue(waitUntilHittable(menuItem(app, said("Edit")), timeout: 5))
        menuItem(app, said("Edit")).tap()
        replaceText(textEntry(app, "board-reply-form-text"), "Fine with all of us")
        board(server, ["as": Self.fixtureChatId, "do": "reword", "id": "b7", "n": 1, "text": "Not fine at all."])
        let now = element(app, "board-reply-conflict")
        XCTAssertTrue(now.waitForExistence(timeout: 15), "The new wording does not stand there")
        XCTAssertEqual(now.label, "Not fine at all.")
        XCTAssertFalse(app.buttons["board-reply-form-save"].isEnabled, "It can be saved past the question")
        attach(app, "Board: the reply was changed meanwhile")
        XCTAssertTrue(sent(server).isEmpty)
        XCTAssertTrue(waitUntilHittable(app.buttons["board-conflict-mine"], timeout: 5))
        app.buttons["board-conflict-mine"].tap()
        XCTAssertTrue(waitUntil(timeout: 10) { ((self.sent(server).last?["body"] as? [String: Any])?["text"] as? String) == "Fine with all of us" })
    }

    /// Two chats of one name are told apart; "done" does not end a question that was not seen.
    func testNamesakesAndAnUnseenQuestion() throws {
        let server = try requireFixture()
        let app = launch(server, ["seed": true, "namesakes": true])
        openBoard(app)
        openEntry(app, "b5")
        let assignee = element(app, "board-assignee")
        XCTAssertTrue(roleInSheet(app, assignee))
        assignee.tap()
        XCTAssertTrue(menuItem(app, "Shop · Checks the design").waitForExistence(timeout: 5), "Two chats of one name look the same")
        attach(app, "Board: chats of one name")
        menuItem(app, said("You")).tap()
        app.buttons["board-entry-menu"].tap()
        XCTAssertTrue(app.buttons["board-entry-edit"].waitForExistence(timeout: 5))
        app.buttons["board-entry-edit"].tap()
        XCTAssertTrue(textEntry(app, "board-form-title").waitForExistence(timeout: 10))
        chooseInMenu(app, "board-form-status", said("Done"))
        board(server, ["as": notes, "do": "reply", "id": "b5", "text": "Which format do you need?", "mentions": ["human"]])
        app.buttons["board-form-save"].tap()
        let question = element(app, "board-conflict")
        XCTAssertTrue(question.waitForExistence(timeout: 10), "The question was ended unread")
        XCTAssertTrue(question.label.contains("Which format do you need?"), question.label)
        attach(app, "Board: done, and a question came")
        XCTAssertEqual(sent(server).count, 1, "It was sent again by itself")
    }

    /// Everything in the form, one picture per screen, and the menus that hang on it.
    func testFormFromTopToBottom() throws {
        let server = try requireFixture()
        let app = launch(server, ["seed": true])
        openBoard(app)
        openEntry(app, "b2")
        app.buttons["board-entry-menu"].tap()
        XCTAssertTrue(app.buttons["board-entry-edit"].waitForExistence(timeout: 5))
        app.buttons["board-entry-edit"].tap()
        XCTAssertTrue(textEntry(app, "board-form-title").waitForExistence(timeout: 10))
        attach(app, "Board: editing, the top")
        let after = element(app, "board-form-after")
        XCTAssertTrue(roleInSheet(app, after), "Nothing can be chosen to wait for")
        after.tap()
        // Neither itself nor what waits for it.
        XCTAssertTrue(app.buttons["board-prerequisite-b6"].firstMatch.waitForExistence(timeout: 10))
        XCTAssertFalse(app.buttons["board-prerequisite-b2"].exists || app.buttons["board-prerequisite-b3"].exists, "The form offers a circle")
        app.buttons["board-prerequisite-b6"].firstMatch.tap()
        attach(app, "Board: what it waits for")
        back(app)
        let tag = element(app, "board-form-tag") // it does not exist before it is scrolled to
        XCTAssertTrue(roleInSheet(app, tag))
        tag.tap()
        tag.typeText("urgent")
        attach(app, "Board: editing, tags")
        XCTAssertTrue(roleInSheet(app, element(app, "board-form-mention")))
        attach(app, "Board: editing, the bottom")
        app.buttons["board-form-save"].tap()
        XCTAssertTrue(waitUntil(timeout: 10) { (self.sent(server).last?["body"] as? [String: Any])?["after"] as? [String] == ["b6"] }, "The choice was not sent")
        XCTAssertEqual((sent(server).last?["body"] as? [String: Any])?["tags"] as? [String], ["api", "urgent"], "What was typed and not added is lost")
    }

    /// Large text: nothing is out of reach, and the question about a change by somebody else fits above the form.
    func testLargeText() throws {
        let server = try requireFixture()
        let app = launch(server, ["seed": true], arguments: ["-UIPreferredContentSizeCategoryName", "UICTContentSizeCategoryAccessibilityXL"])
        openBoard(app)
        attach(app, "Board: large text, the list")
        openEntry(app, "b7")
        attach(app, "Board: large text, an entry")
        XCTAssertTrue(waitUntilHittable(textEntry(app, "board-reply-field"), timeout: 10), "The reply field is not reachable")
        app.buttons["board-entry-menu"].tap()
        XCTAssertTrue(app.buttons["board-entry-edit"].waitForExistence(timeout: 5))
        app.buttons["board-entry-edit"].tap()
        replaceText(textEntry(app, "board-form-title"), "By date")
        board(server, ["as": notes, "do": "change", "id": "b7", "title": "Theirs", "tags": ["paging"]])
        app.buttons["board-form-save"].tap()
        XCTAssertTrue(element(app, "board-conflict").waitForExistence(timeout: 10))
        attach(app, "Board: large text, somebody was faster")
        XCTAssertTrue(waitUntilHittable(app.buttons["board-conflict-load"], timeout: 5) && waitUntilHittable(app.buttons["board-conflict-mine"], timeout: 5), "The question cannot be answered")
        XCTAssertFalse(app.keyboards.firstMatch.exists, "The keyboard takes the place of the question")
        app.buttons["board-conflict-load"].tap()
        XCTAssertTrue(waitUntil(timeout: 10) { (self.textEntry(app, "board-form-title").value as? String) == "Theirs" }, "The new version was not loaded")
    }
}
