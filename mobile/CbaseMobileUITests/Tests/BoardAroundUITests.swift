import XCTest

/// The board OUTSIDE its sheet: the line in the tasks sheet and the dot on its button, the sign in the chat list, what the board says in the history,
/// the ways from the bell and from a notification to an entry, and what the questions before deleting, archiving and moving a chat say — with the
/// board saved as a file from there. The rules without the views: `web/test/board-ios-around.test.mjs`, `web/test/agents-message-binding.test.mjs`.
///
/// Counter-tests (each seen to turn its case red): `boardJumpLead` not closing the tasks sheet (the board never comes up under it); the page of an entry
/// without `.id` in `BoardSheet` (an open board stays on "loading" at the next entry); the card without `ChatPaths(entries: true)` (no link).
final class BoardAroundUITests: BoardUITestBase {
    private func overview(_ server: String, _ more: @escaping () -> Void = {}, arguments: [String] = [], seed: Bool = true) -> XCUIApplication {
        let app = launch(server, seed ? ["seed": true] : nil, arguments: arguments, open: false, more: more)
        normalizeToChatsOverview(app)
        XCTAssertTrue(app.buttons["overview-chat-\(Self.fixtureChatId)"].firstMatch.waitForExistence(timeout: 25), "The chat is missing in the list")
        return app
    }
    private func family(_ server: String) { XCTAssertNotNil(fixturePost(server + "/fixture/family", body: ["on": true])) }
    private func openTasks(_ app: XCUIApplication) {
        XCTAssertTrue(app.buttons["chat-agenda"].waitForExistence(timeout: 20))
        app.buttons["chat-agenda"].tap()
        XCTAssertTrue(app.navigationBars[said("Agenda")].waitForExistence(timeout: 10), "The tasks sheet did not open")
    }
    private func file(_ server: String, _ name: String) -> String? { fixtureJSON(server + "/fixture/file?path=\(name)")?["content"] as? String }
    private func deleted(_ server: String) -> [String] { fixtureJSON(server + "/fixture/archive")?["deleted"] as? [String] ?? [] }
    private func archived(_ server: String) -> [String] { fixtureJSON(server + "/fixture/archive")?["chats"] as? [String] ?? [] }
    private func menu(_ app: XCUIApplication, _ item: String) {
        XCTAssertTrue(app.buttons["chat-menu"].waitForExistence(timeout: 20))
        app.buttons["chat-menu"].tap()
        let choice = menuItem(app, said(item))
        // With large text the last ones lie below the edge of the menu and do not exist yet.
        XCTAssertTrue(menuItem(app, said(item == "Delete" || item == "Archive" ? "Chat settings" : item)).waitForExistence(timeout: 10), "The menu did not open")
        // The last one is cut off by that edge: hittable, and a tap there is lost.
        if item == "Delete" { app.swipeUp(velocity: .slow) }
        for _ in 0..<4 where !(choice.exists && choice.isHittable) { app.swipeUp(velocity: .slow) }
        XCTAssertTrue(choice.exists, "The menu has no \(item)")
        choice.tap()
    }
    private let saveName = "board-queue-test.md"

    /// Nothing speaks of a board before its first entry; then the sign comes at the topmost chat alone, the dot and the line in the chat.
    func testSignDotAndLineComeWithTheFirstEntry() throws {
        let server = try requireFixture()
        let app = overview(server, { self.family(server) }, seed: false)
        let sign = element(app, "chat-board-sign-\(Self.fixtureChatId)")
        XCTAssertTrue(waitForFixture(timeout: 15) { self.fixtureJSON(server + "/fixture/archive")?["streams"] as? Int ?? 0 > 0 })
        XCTAssertFalse(sign.exists, "A sign without a board")
        board(server, ["seed": true])
        board(server, ["as": notes, "do": "create", "title": "Written just now"])
        XCTAssertTrue(sign.waitForExistence(timeout: 15), "The first word on the board brings no sign")
        XCTAssertFalse(element(app, "chat-board-sign-\(notes)").exists, "A child chat has the sign too")
        attach(app, "Around: the sign in the list")

        app.buttons["overview-chat-\(Self.fixtureChatId)"].firstMatch.tap()
        XCTAssertTrue(waitUntil(timeout: 20) { app.buttons["chat-agenda"].exists && app.buttons["chat-agenda"].label.contains(self.said("Board: for you")) }, "The button does not say that something waits")
        attach(app, "Around: the dot")
        openTasks(app)
        let line = app.buttons["chat-agenda-board"]
        XCTAssertTrue(line.waitForExistence(timeout: 10), "The line is missing")
        XCTAssertTrue(line.label.contains(said("{n} unfinished", ["n": "3"])) && line.label.contains(said("{n} for you", ["n": "2"])), line.label)
        attach(app, "Around: the line")
        drawUp(app, said("Agenda")) // with large text it lies under the search field
        XCTAssertTrue(waitUntilHittable(line, timeout: 5))
        line.tap()
        XCTAssertTrue(app.navigationBars["Board"].waitForExistence(timeout: 10), "The line does not lead to the board")
    }

    /// The card of a message, a reference in a report, and both ways to the entry.
    func testTheCardInTheHistoryLeadsToItsEntry() throws {
        let server = try requireFixture()
        addTeardownBlock { _ = self.fixturePost(server + "/fixture/message-out", body: ["off": true]) } // `reset-run` leaves it
        let from = "&quot;Architektur-Notizen&quot; (chat:\(notes))"
        let app = overview(server, {
            XCTAssertNotNil(self.fixturePost(server + "/fixture/message-out", body: ["rows": [
                "<cbase-message from=\"Architektur-Notizen\" kind=\"report\" address=\"chat:\(self.notes)\" state=\"done\">\nboard:b7 says how the orders are paged.\n</cbase-message>",
                "<cbase-message from=\"2 entries\" kind=\"board\" address=\"\">\n- [b2] mentioned by \(from) — &quot;Build the endpoint for orders&quot;: The table has no index on the date.\n- [b3] assigned by \(from) — &quot;Show the orders&quot;: The endpoint stands.\n</cbase-message>",
            ]]))
        })
        app.buttons["overview-chat-\(Self.fixtureChatId)"].firstMatch.tap()
        let entry = app.buttons["board-line-b2"]
        XCTAssertTrue(entry.waitForExistence(timeout: 20), "The card has no row for the entry")
        XCTAssertTrue(element(app, "board-line-reason-b2").label.contains(said("Mentioned by {name}", ["name": "Architektur-Notizen"])), element(app, "board-line-reason-b2").label)
        attach(app, "Around: the card in the history")
        entry.tap()
        XCTAssertTrue(app.navigationBars["b2"].waitForExistence(timeout: 15), "The row does not lead to its entry")
        attach(app, "Around: the entry from the card")
        app.navigationBars.buttons.element(boundBy: 0).tap()
        XCTAssertTrue(waitUntilHittable(app.buttons["board-close"], timeout: 10))
        app.buttons["board-close"].tap()
        XCTAssertTrue(waitUntilGone(app.navigationBars["Board"], timeout: 10))
        // The text of a card is one element; the entry stands at its beginning.
        let report = app.staticTexts["board:b7 says how the orders are paged."].firstMatch
        XCTAssertTrue(waitUntilHittable(report, timeout: 10), "The report is missing")
        report.coordinate(withNormalizedOffset: CGVector(dx: 0.08, dy: 0.25)).tap()
        XCTAssertTrue(app.navigationBars["b7"].waitForExistence(timeout: 15), "The link does not lead to its entry")
    }

    /// From the bell into another workspace, and by a notification while a sheet is open; an entry in the trash and one that is gone.
    func testNoticesLeadToTheEntry() throws {
        let server = try requireFixture()
        let app = launch(server, ["seed": true], arguments: ["-cbase.mobile.ws", Self.fixtureWorkspaceId2], open: false, more: {
            _ = self.fixturePost(server + "/fixture/second-workspace", body: ["on": true])
            _ = self.fixturePost(server + "/fixture/notice", body: ["clear": true])
            _ = self.fixturePost(server + "/fixture/notice", body: ["kind": "question", "title": "Architektur-Notizen asks you", "body": "Keep orders of deleted customers?", "boardEntry": "b4"])
        })
        let bell = app.buttons["drawer-bell"]
        XCTAssertTrue(waitForFixture(timeout: 20) { self.fixtureSeen(server, "GET /api/workspaces/\(Self.fixtureWorkspaceId2)/overview") > 0 }, "The app does not stand in the other workspace")
        if !waitUntil(timeout: 5, { bell.exists && bell.isHittable }) { swipeLeftAcrossScreen(app) }
        XCTAssertTrue(waitUntilHittable(bell, timeout: 10), "The bell is missing")
        bell.tap()
        let notice = element(app, "notification-1")
        XCTAssertTrue(notice.waitForExistence(timeout: 15), "No notice")
        attach(app, "Around: the notice")
        notice.tap()
        XCTAssertTrue(app.navigationBars["b4"].waitForExistence(timeout: 25), "The notice does not lead to the entry")
        XCTAssertTrue(waitUntil(timeout: 15) { self.element(app, "board-entry-title").label == "Keep orders of deleted customers?" }, "The entry is not shown")
        attach(app, "Around: the entry from the bell")

        let push = { (entry: String) in _ = self.fixturePost(server + "/fixture/global-event", body: ["type": "fixture/opened-push", "payload": ["workspaceId": Self.fixtureWorkspaceId, "chatId": Self.fixtureChatId, "boardEntry": entry]]) }
        // The board is open already: the page changes.
        push("b8")
        XCTAssertTrue(app.navigationBars["b8"].waitForExistence(timeout: 15), "The open board does not follow")
        XCTAssertTrue(element(app, "board-entry-trashed").waitForExistence(timeout: 15), "An entry in the trash does not say so")
        attach(app, "Around: an entry in the trash")
        push("b99")
        XCTAssertTrue(app.navigationBars["b99"].waitForExistence(timeout: 15))
        XCTAssertTrue(element(app, "board-entry-gone").waitForExistence(timeout: 15), "An entry that is gone does not say so")
        attach(app, "Around: an entry that is gone")
        app.navigationBars.buttons.element(boundBy: 0).tap()
        XCTAssertTrue(waitUntilHittable(app.buttons["board-close"], timeout: 10))
        app.buttons["board-close"].tap()
        XCTAssertTrue(waitUntilGone(app.navigationBars["Board"], timeout: 10))
        // Under the tasks sheet.
        openTasks(app)
        push("b2")
        XCTAssertTrue(app.navigationBars["b2"].waitForExistence(timeout: 20), "The open sheet stands in the way")
        XCTAssertFalse(app.navigationBars[said("Agenda")].exists)
        _ = fixturePost(server + "/fixture/notice", body: ["clear": true])
    }

    /// The topmost chat goes with its board: the numbers, the file (first over another one), and only then the chat.
    func testTheBoardIsSavedBeforeItsChatIsDeleted() throws {
        let server = try requireFixture()
        let app = overview(server, {
            self.family(server)
            XCTAssertNotNil(self.fixturePost(server + "/fixture/file", body: ["path": self.saveName, "content": "old"]))
        })
        app.buttons["overview-chat-\(Self.fixtureChatId)"].firstMatch.tap()
        menu(app, "Delete")
        let text = element(app, "board-goes-text")
        XCTAssertTrue(text.waitForExistence(timeout: 15), "The question says nothing about the board")
        XCTAssertTrue(text.label.contains(said("Its board with {n} entries is deleted with it.", ["n": "8"])), text.label)
        XCTAssertTrue(text.label.contains(said("That also happens if you keep the child chats.")), text.label)
        attach(app, "Around: before deleting")
        let save = app.buttons["board-save-\(Self.fixtureChatId)"]
        if setting("SIZE") != nil { drawUp(app, said("Delete chat?")) }
        XCTAssertTrue(roleInSheet(app, save))
        save.tap()
        let ask = app.alerts.firstMatch
        XCTAssertTrue(ask.waitForExistence(timeout: 15), "The other file would be written over")
        attach(app, "Around: the file is there")
        ask.buttons[said("Cancel")].tap()
        XCTAssertTrue(waitUntilGone(ask, timeout: 5))
        XCTAssertEqual(file(server, saveName), "old")
        XCTAssertTrue(waitUntilHittable(save, timeout: 5))
        save.tap()
        XCTAssertTrue(ask.waitForExistence(timeout: 15))
        ask.buttons[said("Replace")].tap()
        let saved = element(app, "board-saved-\(Self.fixtureChatId)")
        XCTAssertTrue(saved.waitForExistence(timeout: 15), "Nothing says where the file lies")
        XCTAssertTrue(saved.label.contains(saveName), saved.label)
        XCTAssertTrue(file(server, saveName)?.hasPrefix("# Board: ") == true, "The file is not the board")
        attach(app, "Around: saved")
        let go = app.buttons["chat-delete-children-detach"]
        XCTAssertTrue(roleInSheet(app, go))
        go.tap()
        XCTAssertTrue(waitForFixture(timeout: 15) { self.fixtureSeen(server, "DELETE /api/chats/\(Self.fixtureChatId)") == 1 }, "The chat was not deleted")
        XCTAssertTrue(waitUntilGone(text, timeout: 10))
    }

    /// Where the file cannot be written, the server's reason stands there and the board can be shared.
    func testARefusedFileCanBeShared() throws {
        let server = try requireFixture()
        let app = overview(server)
        app.buttons["overview-chat-\(Self.fixtureChatId)"].firstMatch.tap()
        XCTAssertTrue(app.buttons["chat-menu"].waitForExistence(timeout: 20))
        for path in ["/api/projects/\(Self.fixtureProjectId)/files/write", "/api/workspaces/\(Self.fixtureWorkspaceId)/files/write"] {
            XCTAssertNotNil(fixturePost(server + "/fixture/answer", body: ["method": "PUT", "path": path, "status": 409, "json": ["error": "The copy of this chat stands still.", "code": "ASLEEP"]]))
        }
        menu(app, "Delete")
        let save = app.buttons["board-save-\(Self.fixtureChatId)"]
        XCTAssertTrue(save.waitForExistence(timeout: 15))
        save.tap()
        let share = app.descendants(matching: .any)["board-share-\(Self.fixtureChatId)"].firstMatch
        XCTAssertTrue(share.waitForExistence(timeout: 15), "The board cannot be taken along")
        XCTAssertTrue(element(app, "board-save-error-\(Self.fixtureChatId)").label.contains("The copy of this chat stands still."))
        attach(app, "Around: not written")
        share.tap()
        XCTAssertTrue(shareSheetAppears(app), "Nothing to share it with")
        dismissShareSheet(app)
        app.buttons["board-goes-cancel"].tap()
        XCTAssertTrue(waitUntilGone(app.buttons["board-goes-cancel"], timeout: 10))
        XCTAssertEqual(fixtureSeen(server, "DELETE /api/chats/\(Self.fixtureChatId)"), 0)
    }

    /// A child chat: what becomes of its tasks when it is moved, archived and deleted. The board stays, so nothing has to be saved.
    func testAChildChatSaysWhatBecomesOfItsTasks() throws {
        let server = try requireFixture()
        let app = overview(server, { self.family(server) })
        app.buttons["overview-chat-\(notes)"].firstMatch.tap()
        XCTAssertTrue(app.buttons["chat-menu"].waitForExistence(timeout: 20))
        let one = said("1 unfinished task on the board becomes free.")

        menu(app, "Move to project")
        // The submenu of an action list: the workspace, where this chat does not lie or lies already.
        let target = [said("Workspace"), "Fixture-Projekt"].map { menuItem(app, $0) }
        XCTAssertTrue(waitUntil(timeout: 5) { target.contains { $0.exists } })
        for choice in target where choice.exists && !app.alerts.firstMatch.exists {
            choice.tap()
            if app.alerts.firstMatch.waitForExistence(timeout: 8) { break }
            menu(app, "Move to project")
            _ = waitUntil(timeout: 5) { target.contains { $0.exists } }
        }
        let move = app.alerts.firstMatch
        XCTAssertTrue(move.exists, "Nobody asks before the chat leaves its tree")
        XCTAssertTrue(move.staticTexts.allElementsBoundByIndex.contains { $0.label.contains(one) && $0.label.contains(self.said("It then leaves the tree it was started in, and with it the board.")) })
        attach(app, "Around: before moving")
        move.buttons[said("Cancel")].tap()
        XCTAssertTrue(waitUntilGone(move, timeout: 5))

        menu(app, "Archive")
        let archive = app.alerts.firstMatch
        XCTAssertTrue(archive.waitForExistence(timeout: 15), "Nobody asks before the chat is archived")
        XCTAssertTrue(archive.staticTexts.allElementsBoundByIndex.contains { $0.label == self.said("1 unfinished task on the board stays with it; another chat can take it over.") })
        attach(app, "Around: before archiving")
        archive.buttons[said("Cancel")].tap()
        XCTAssertTrue(waitUntilGone(archive, timeout: 5))
        XCTAssertEqual(archived(server), [])

        menu(app, "Delete")
        let plain = app.buttons["chat-delete-plain"].firstMatch
        XCTAssertTrue(plain.waitForExistence(timeout: 15), "The question does not come")
        XCTAssertFalse(app.buttons["board-goes-cancel"].exists, "Something to save, although the board stays")
        XCTAssertTrue(app.staticTexts.allElementsBoundByIndex.contains { $0.label.contains(one) })
        attach(app, "Around: before deleting a child chat")
        plain.tap()
        XCTAssertTrue(waitForFixture(timeout: 15) { self.deleted(server) == [self.notes] })
    }

    /// An archived folder names its boards, and each can be saved.
    func testAFolderNamesItsBoards() throws {
        let server = try requireFixture()
        var folder = ""
        let app = overview(server, {
            folder = self.fixturePost(server + "/fixture/archive", body: ["createFolder": ["name": "Research", "chatIds": [self.payment]]])?["folderId"] as? String ?? ""
            _ = self.fixturePost(server + "/fixture/archive", body: ["archiveFolder": [folder]])
        })
        app.buttons["chats-archive"].tap()
        let more = app.buttons["archive-menu-\(folder)"]
        XCTAssertTrue(more.waitForExistence(timeout: 15), "The archive does not show the folder")
        more.tap()
        let erase = menuItem(app, said("Delete permanently"))
        XCTAssertTrue(erase.waitForExistence(timeout: 6))
        erase.tap()
        let text = element(app, "board-goes-text")
        XCTAssertTrue(text.waitForExistence(timeout: 15), "The folder says nothing about its board")
        XCTAssertTrue(text.label.contains(said("1 board is deleted with the folder.")), text.label)
        attach(app, "Around: before deleting a folder")
        app.buttons["board-save-\(payment)"].tap()
        XCTAssertTrue(element(app, "board-saved-\(payment)").waitForExistence(timeout: 15))
        app.buttons["folder-delete-permanently"].tap()
        XCTAssertTrue(waitForFixture(timeout: 15) { self.fixtureSeen(server, "DELETE /api/chat-folders/\(folder)") == 1 }, "The folder was not deleted")
    }
}
