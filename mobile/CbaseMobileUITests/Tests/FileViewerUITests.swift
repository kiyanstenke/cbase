// File viewer UI tests (spec "Datei-Viewer" step 3): the web viewer the app carries, over a chat's artifact.
import XCTest

final class FileViewerUITests: CbaseUITestBase {
    // ── The file viewer (spec "Datei-Viewer" step 3) over an own Markdown artifact ──
    /// An own file opens in the editor as before; "Preview" shows the web viewer from the app bundle with the rendered document —
    /// and the unsaved draft, not the saved file. The reading options (table of contents, text size, find) stand in the toolbar.
    func testArtifactPreviewShowsTheViewerWithTheDraft() throws {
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

        let editor = app.textViews["artifact-editor"]
        XCTAssertTrue(editor.waitForExistence(timeout: 20), "An own file must open in the editor (E16)")
        editor.tap()
        editor.typeText("Draft line for the preview.")
        let preview = app.segmentedControls["viewer-mode"].buttons["Preview"]
        XCTAssertTrue(preview.waitForExistence(timeout: 5), "No Preview | Source switch over a Markdown file")
        preview.tap()

        let web = app.webViews["file-viewer"]
        XCTAssertTrue(web.waitForExistence(timeout: 15), "The viewer did not appear")
        // Where the caret lands on the tap decides where the draft line goes — the headings further down stay headings.
        XCTAssertTrue(web.staticTexts["Abschnitt 1"].waitForExistence(timeout: 15), "The document is not rendered in the viewer")
        XCTAssertTrue(web.staticTexts["Die Anmeldung bricht ab."].exists, "Markdown is not rendered (bold text split off)")
        XCTAssertTrue(web.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", "Draft line for the preview.")).firstMatch.waitForExistence(timeout: 10),
                      "The preview does not show the unsaved draft")
        XCTAssertTrue(app.buttons["viewer-options"].exists, "The reading options are missing")
        attach(app, "Artifact in the file viewer")

        app.segmentedControls["viewer-mode"].buttons["Source"].tap()
        XCTAssertTrue(editor.waitForExistence(timeout: 10), "Source does not bring the editor back")
        _ = fixturePost(server + "/fixture/reset-run", body: [:])
    }
}
