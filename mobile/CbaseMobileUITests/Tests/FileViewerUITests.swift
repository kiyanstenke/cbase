// File viewer UI tests (spec "Datei-Viewer" step 3, ops spec 2026-12-21 "Live-Editor"): the web viewer the app carries, over a chat's
// artifact.
import XCTest

final class FileViewerUITests: CbaseUITestBase {
    // ── A Markdown artifact is ONE live surface (ops spec 2026-12-21 "Live-Editor") ──
    /// An own Markdown file opens in the viewer from the app bundle, drawn (headings, bold) and editable in place — no Preview | Source
    /// switch and no native text field any more. Typing there makes the draft unsaved; "Save" writes it; the reading options stand in
    /// the toolbar.
    func testMarkdownArtifactIsOneLiveSurface() throws {
        let server = try requireFixture()
        let app = launchApp(server: server)
        try openFirstChat(app)
        XCTAssertTrue(app.descendants(matching: .any)["chat-composer"].waitForExistence(timeout: 25))
        app.buttons["chat-menu"].tap()
        let artifacts = app.buttons["Artifacts"]
        XCTAssertTrue(artifacts.waitForExistence(timeout: 8))
        artifacts.tap()
        let folder = app.buttons["artifact-dir-issues"]
        XCTAssertTrue(folder.waitForExistence(timeout: 20))
        folder.tap()
        let file = app.buttons["artifact-file-01-login.md"]
        XCTAssertTrue(file.waitForExistence(timeout: 10))
        file.tap()

        let web = app.webViews["file-viewer"]
        XCTAssertTrue(web.waitForExistence(timeout: 20), "A Markdown file must open in the live editor")
        XCTAssertTrue(web.staticTexts["Abschnitt 1"].waitForExistence(timeout: 15), "The document is not drawn")
        XCTAssertFalse(app.segmentedControls["viewer-mode"].exists, "A Markdown file must not offer Preview | Source")
        XCTAssertFalse(app.textViews["artifact-editor"].exists, "No native text field beside the live editor")
        XCTAssertTrue(app.buttons["viewer-options"].exists, "The reading options are missing")

        let saved = { (self.fixtureJSON(server + "/fixture/artifacts")?["issues/01-login.md"] as? String) ?? "" }
        let save = app.buttons["artifact-save"]
        XCTAssertTrue(save.waitForExistence(timeout: 5))
        XCTAssertFalse(save.isEnabled, "\"Save\" is active without a change")
        let line = web.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", "Row 3 des Befundes")).firstMatch
        XCTAssertTrue(line.waitForExistence(timeout: 10))
        line.tap()
        app.typeText(" Live edit.")
        wait(for: [expectation(for: NSPredicate(format: "isEnabled == true"), evaluatedWith: save)], timeout: 10)
        attach(app, "Markdown artifact edited in the live editor")
        save.tap()
        let deadline = Date().addingTimeInterval(20)
        while Date() < deadline, !saved().contains("Live edit.") { Thread.sleep(forTimeInterval: 0.5) }
        XCTAssertTrue(saved().contains("Live edit."), "\"Save\" did not write the live edit")
        XCTAssertTrue(saved().contains("Login-Fehler"), "The edit may only insert, not replace the file")
        _ = fixturePost(server + "/fixture/reset-run", body: [:])
    }

    /// The table of contents jumps (ops spec 2026-12-21 "Live-Editor"): WebKit keeps the caret of the editable surface in view, so a jump
    /// without the caret bounced back to the top.
    func testTableOfContentsJumpsToTheHeading() throws {
        let server = try requireFixture()
        let app = launchApp(server: server)
        try openFirstChat(app)
        XCTAssertTrue(app.descendants(matching: .any)["chat-composer"].waitForExistence(timeout: 25))
        app.buttons["chat-menu"].tap()
        XCTAssertTrue(app.buttons["Artifacts"].waitForExistence(timeout: 8))
        app.buttons["Artifacts"].tap()
        let folder = app.buttons["artifact-dir-issues"]
        XCTAssertTrue(folder.waitForExistence(timeout: 20))
        folder.tap()
        let file = app.buttons["artifact-file-01-login.md"]
        XCTAssertTrue(file.waitForExistence(timeout: 10))
        file.tap()
        let web = app.webViews["file-viewer"]
        XCTAssertTrue(web.waitForExistence(timeout: 20))
        XCTAssertTrue(web.staticTexts["Abschnitt 1"].waitForExistence(timeout: 15))

        let options = app.buttons["viewer-options"]
        XCTAssertTrue(options.waitForExistence(timeout: 10))
        options.tap()
        let entry = app.buttons.matching(NSPredicate(format: "label CONTAINS %@", "Abschnitt 10")).firstMatch
        XCTAssertTrue(entry.waitForExistence(timeout: 5), "The table of contents lists no Abschnitt 10")
        entry.tap()
        Thread.sleep(forTimeInterval: 1.5)
        attach(app, "After the jump to Abschnitt 10")
        let target = web.staticTexts["Abschnitt 10"]
        XCTAssertTrue(target.waitForExistence(timeout: 5) && target.isHittable, "The jump did not reach the heading")
        XCTAssertFalse(web.staticTexts["Abschnitt 1"].isHittable, "The jump bounced back to the top")
    }

    /// The reading place stays (ops spec 2026-12-21 "Live-Editor"): scrolled down, back to the tree and the file opened again — a new
    /// web view — it stands where it was, not at the top.
    func testMarkdownKeepsItsReadingPlace() throws {
        let server = try requireFixture()
        let app = launchApp(server: server)
        try openFirstChat(app)
        XCTAssertTrue(app.descendants(matching: .any)["chat-composer"].waitForExistence(timeout: 25))
        app.buttons["chat-menu"].tap()
        XCTAssertTrue(app.buttons["Artifacts"].waitForExistence(timeout: 8))
        app.buttons["Artifacts"].tap()
        let folder = app.buttons["artifact-dir-issues"]
        XCTAssertTrue(folder.waitForExistence(timeout: 20))
        folder.tap()
        let file = app.buttons["artifact-file-01-login.md"]
        XCTAssertTrue(file.waitForExistence(timeout: 10))
        file.tap()

        let web = app.webViews["file-viewer"]
        XCTAssertTrue(web.waitForExistence(timeout: 20))
        let first = web.staticTexts["Abschnitt 1"]
        XCTAssertTrue(first.waitForExistence(timeout: 15))
        for _ in 0..<3 { web.swipeUp(velocity: .slow) }
        Thread.sleep(forTimeInterval: 1.0)
        let late = web.staticTexts["Abschnitt 10"]
        XCTAssertTrue(late.waitForExistence(timeout: 5) && late.isHittable, "Scrolling did not reach the later sections")
        XCTAssertFalse(first.exists && first.isHittable, "Scrolled, but the top still shows")

        // Without unsaved text the system's Back leads to the tree.
        let back = app.navigationBars.buttons.element(boundBy: 0)
        XCTAssertTrue(back.waitForExistence(timeout: 5))
        back.tap()
        XCTAssertTrue(file.waitForExistence(timeout: 10))
        file.tap()
        let again = app.webViews["file-viewer"]
        XCTAssertTrue(again.waitForExistence(timeout: 20))
        let lateAgain = again.staticTexts["Abschnitt 10"]
        XCTAssertTrue(lateAgain.waitForExistence(timeout: 15), "The document is not drawn again")
        Thread.sleep(forTimeInterval: 1.0)
        attach(app, "File opened again at its reading place")
        XCTAssertTrue(lateAgain.isHittable, "The file opened again at the top, not where it was read")
        XCTAssertFalse(again.staticTexts["Abschnitt 1"].isHittable, "The file opened again at the top")
    }

    /// An artifact that could not be read says why and offers another try, which then shows it.
    /// Counter-test: without the button in `NoPreview` only closing and opening the file again helps (red).
    func testArtifactThatCouldNotBeReadOffersAnotherTry() throws {
        let server = try requireFixture()
        let app = launchApp(server: server, preparation: {
            _ = self.fixturePost(server + "/fixture/answer", body: ["path": "/api/chats/\(Self.fixtureChatId)/artifacts/file", "status": 503, "times": 1, "json": ["error": "The server is starting"]])
        })
        try openFirstChat(app)
        XCTAssertTrue(app.descendants(matching: .any)["chat-composer"].waitForExistence(timeout: 25))
        app.buttons["chat-menu"].tap()
        XCTAssertTrue(app.buttons["Artifacts"].waitForExistence(timeout: 8))
        app.buttons["Artifacts"].tap()
        XCTAssertTrue(app.buttons["artifact-dir-issues"].waitForExistence(timeout: 20))
        app.buttons["artifact-dir-issues"].tap()
        XCTAssertTrue(app.buttons["artifact-file-01-login.md"].waitForExistence(timeout: 10))
        app.buttons["artifact-file-01-login.md"].tap()
        XCTAssertTrue(app.staticTexts["The server is starting"].waitForExistence(timeout: 15), "The read error is not shown")
        attach(app, "Artifact with a read error")
        app.buttons["file-retry"].tap()
        // "Save" stands there once the text is loaded, with and without the web viewer in the build.
        XCTAssertTrue(app.buttons["artifact-save"].waitForExistence(timeout: 20), "The second try does not show the file")
        XCTAssertFalse(app.buttons["file-retry"].exists)
    }

    /// A file fetched for sharing counts for the state it was fetched in: when the agent writes the file, "Download" stands there again
    /// instead of "Share" with the old text.
    /// Counter-test: a `FetchedFile` that ignores the state keeps "Share" (red).
    func testShareNeverOffersTheTextBeforeAChange() throws {
        let server = try requireFixture()
        let app = launchApp(server: server)
        try openFirstChat(app)
        XCTAssertTrue(app.descendants(matching: .any)["chat-composer"].waitForExistence(timeout: 25))
        app.buttons["chat-menu"].tap()
        XCTAssertTrue(app.buttons["Artifacts"].waitForExistence(timeout: 8))
        app.buttons["Artifacts"].tap()
        XCTAssertTrue(app.buttons["artifact-dir-issues"].waitForExistence(timeout: 20))
        app.buttons["artifact-dir-issues"].tap()
        XCTAssertTrue(app.buttons["artifact-file-01-login.md"].waitForExistence(timeout: 10))
        app.buttons["artifact-file-01-login.md"].tap()
        XCTAssertTrue(app.buttons["artifact-save"].waitForExistence(timeout: 20))

        let list = "/api/chats/\(Self.fixtureChatId)/artifacts"
        _ = fixturePost(server + "/fixture/answer", body: ["path": list + "/download", "json": ["text": "before"]])
        app.buttons["Download"].tap()
        XCTAssertTrue(app.buttons["Share"].waitForExistence(timeout: 10), "The fetched file cannot be shared")
        attach(app, "Artifact fetched for sharing")

        var changed = try XCTUnwrap(fixtureJSON(server + list + "/file?path=issues/01-login.md"))
        changed["sha256"] = String(repeating: "c", count: 64)
        _ = fixturePost(server + "/fixture/answer", body: ["path": list, "json": [changed]])
        _ = fixturePost(server + "/fixture/event", body: ["subtype": "artifact_changed"])
        XCTAssertTrue(app.buttons["Download"].waitForExistence(timeout: 15), "After a change the old file is still offered for sharing")
        XCTAssertFalse(app.buttons["Share"].exists)
        _ = fixturePost(server + "/fixture/reset-run", body: [:])
    }

    /// A path into the chat's outputs in an answer is a link: a tap opens the artifacts sheet at the file, "Back" leads to the
    /// artifacts. The path stands in inline code and wraps over several lines, as agents write it.
    func testOutputPathInTheChatOpensTheFile() throws {
        let server = try requireFixture()
        let app = launchApp(server: server)
        try openFirstChat(app)
        XCTAssertTrue(app.descendants(matching: .any)["chat-composer"].waitForExistence(timeout: 25))
        _ = fixturePost(server + "/fixture/row", body: ["role": "assistant", "text": "The report:\n\n`/srv/cbase/outputs/fixture/review-31.md`\n\nNothing else."])
        let path = app.staticTexts["/srv/cbase/outputs/fixture/review-31.md"]
        XCTAssertTrue(path.waitForExistence(timeout: 15))
        attach(app, "Path into the outputs as a link")
        path.coordinate(withNormalizedOffset: CGVector(dx: 0.1, dy: 0.25)).tap()

        XCTAssertTrue(app.navigationBars["review-31.md"].waitForExistence(timeout: 15), "The tap on the path opens nothing")
        let web = app.webViews["file-viewer"]
        XCTAssertTrue(web.waitForExistence(timeout: 20))
        XCTAssertTrue(web.staticTexts["Review 31"].waitForExistence(timeout: 15), "The file is not drawn")
        attach(app, "File opened from its path")

        // A long code line scrolls inside its box: it once widened the whole surface (web/src/components/MarkdownEditor.tsx
        // `.cm-content`), all text wrapped at that width and lay half outside, and the page slid sideways.
        let after = web.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'The rest of the parts'")).firstMatch
        XCTAssertTrue(after.waitForExistence(timeout: 5), "The text after the code block is not drawn")
        XCTAssertLessThanOrEqual(after.frame.maxX, app.frame.maxX, "The code line widens the document: its text runs out of the screen")

        // A wide table keeps its words whole and scrolls sideways (web/src/components/MarkdownEditor.tsx `.cm-table-widget`): it once
        // squeezed the columns to single letters into the width of the phone.
        let first = web.staticTexts["Tolerances missing"]
        let last = web.staticTexts["Outcome-Probe"]
        XCTAssertTrue(first.waitForExistence(timeout: 5), "The table is not drawn")
        XCTAssertLessThan(first.frame.height, 40, "The first column is squeezed: its two words wrap")
        XCTAssertGreaterThan(last.frame.minX, app.frame.maxX - 1, "The last column must lie outside before the table is scrolled")
        for _ in 0..<4 where !(last.frame.maxX <= app.frame.maxX) {
            let y = first.frame.midY
            let at = { (x: CGFloat) in app.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: x, dy: y)) }
            at(320).press(forDuration: 0.02, thenDragTo: at(60))
            Thread.sleep(forTimeInterval: 0.6)
        }
        XCTAssertLessThanOrEqual(last.frame.maxX, app.frame.maxX, "The table does not scroll sideways")
        attach(app, "Table scrolled to its last column")
        app.navigationBars.buttons.element(boundBy: 0).tap()
        XCTAssertTrue(app.buttons["outputs-entry-point"].waitForExistence(timeout: 10), "Back does not lead to the artifacts")
        _ = fixturePost(server + "/fixture/reset-run", body: [:])
    }
}
