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
}
