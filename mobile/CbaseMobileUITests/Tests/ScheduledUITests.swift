// Coding → Scheduled and the clock in the chat list. Fixture state lives in
// `mobile/test-fixtures/chat-gateway/routes-scheduled.mjs` (`/fixture/scheduled`, cleared by `reset-run` — so the seed
// belongs in the `launchApp` setup closure).
import XCTest

final class ScheduledUITests: CbaseUITestBase {
    /// The seeded jobs and their chats (routes-scheduled.mjs SCHEDULED_*).
    static let scheduledId = "61000000-0000-4000-8000-000000000001"
    static let scheduledChatId = "60000000-0000-4000-8000-000000000001"
    static let scheduledPauseId = "61000000-0000-4000-8000-000000000002"
    static let scheduledPauseChatId = "60000000-0000-4000-8000-000000000002"

    private func seedScheduled(_ server: String) {
        XCTAssertNotNil(fixturePost(server + "/fixture/scheduled", body: ["seed": true]), "The fixture's scheduled seed is missing")
    }

    private func fixtureScheduled(_ server: String) -> [String: Any] {
        fixtureJSON(server + "/fixture/scheduled") ?? [:]
    }

    // ── The clock in the chat list ──────────────────────────────────────────────
    func testJobChatCarriesTheClockInTheChatList() throws {
        let server = try requireFixture()
        let app = launchApp(server: server) { self.seedScheduled(server) }
        normalizeToChatsOverview(app)

        let clock = app.images["chat-job-clock-\(Self.scheduledChatId)"]
        XCTAssertTrue(clock.waitForExistence(timeout: 12), "A job chat carries no clock in the chat list")
        let occurrence = app.staticTexts["chat-job-occurrence-\(Self.scheduledChatId)"]
        XCTAssertTrue(occurrence.waitForExistence(timeout: 4), "The next occurrence is missing beside the clock")
        // The fixture fixes the occurrence at tomorrow 08:00 — the row shows it short, not as a full date.
        XCTAssertEqual(occurrence.label, "tomorrow 08:00", "The next occurrence is not in short form on the row")

        // A paused job names no occurrence, but its status word.
        let pause = app.staticTexts["chat-job-occurrence-\(Self.scheduledPauseChatId)"]
        XCTAssertTrue(pause.waitForExistence(timeout: 4), "The paused job chat carries no clock")
        XCTAssertEqual(pause.label, "Paused")

        // Counter-check: a chat without a job (`job: null`) carries no clock.
        XCTAssertTrue(app.buttons["overview-chat-\(Self.fixtureChatId)"].exists, "The main chat is missing from the list")
        XCTAssertFalse(app.images["chat-job-clock-\(Self.fixtureChatId)"].exists, "A chat without a job carries a clock")
        attach(app, "Chat list with clock")
    }

    // ── List, Run now, Pause ────────────────────────────────────────────────
    func testScheduledListNowExecuteAndPause() throws {
        let server = try requireFixture()
        let app = launchApp(server: server) { self.seedScheduled(server) }
        normalizeToChatsOverview(app)
        openCategory(app, "scheduled")

        let row = app.buttons["scheduled-row-\(Self.scheduledId)"]
        XCTAssertTrue(waitUntilHittable(row, timeout: 12), "The active job is missing under \"Upcoming\"")
        XCTAssertFalse(app.buttons["scheduled-row-\(Self.scheduledPauseId)"].exists, "A paused job is listed under \"Upcoming\"")
        row.tap()

        let cadence = app.staticTexts["scheduled-detail-cadence"]
        XCTAssertTrue(cadence.waitForExistence(timeout: 8), "The job sheet does not open")
        // `LabeledContent` merges label and value into ONE element ("Repeat, Werktags um 08:00").
        XCTAssertTrue(cadence.label.hasSuffix("Werktags um 08:00"), "The cadence is not in plain text: \(cadence.label)")

        let now = app.buttons["scheduled-now"]
        XCTAssertTrue(waitUntilHittable(now, timeout: 6))
        now.tap()
        XCTAssertTrue(waitForFixture(timeout: 8) { (self.fixtureScheduled(server)["now"] as? Int) == 1 },
                      "\"Run now\" did not reach the server")
        // The occurrence is now waiting — a second press would be a 409; the button stays inactive, the state says why.
        let state = app.staticTexts["scheduled-detail-state"]
        XCTAssertTrue(state.waitForExistence(timeout: 4))
        XCTAssertTrue(state.label.hasSuffix("Queued"), "The waiting occurrence is not labelled \"Queued\": \(state.label)")
        XCTAssertFalse(now.isEnabled, "\"Run now\" stays usable with a waiting occurrence")

        app.buttons["scheduled-pause"].tap()
        XCTAssertTrue(waitForFixture(timeout: 8) {
            let patches = self.fixtureScheduled(server)["patches"] as? [[String: Any]] ?? []
            return patches.last?["status"] as? String == "paused" && patches.last?.count == 2
        }, "\"Pause\" does not send exactly `status: paused`")
        app.buttons["scheduled-detail-finished"].tap()

        // Now it is under "Paused" — and no longer under "Upcoming".
        XCTAssertTrue(row.waitForNonExistence(timeout: 6), "A paused job stays under \"Upcoming\"")
        let segment = app.buttons["scheduled-seg-paused"]
        XCTAssertTrue(segment.waitForExistence(timeout: 4))
        segment.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        XCTAssertTrue(app.buttons["scheduled-row-\(Self.scheduledId)"].waitForExistence(timeout: 6),
                      "The job just paused is missing under \"Paused\"")
        XCTAssertTrue(app.buttons["scheduled-row-\(Self.scheduledPauseId)"].exists)
        attach(app, "Scheduled: paused")
    }

    // ── New job ─────────────────────────────────────────────────────────────
    func testNewJobSendsCadenceModeAndInstructions() throws {
        let server = try requireFixture()
        let app = launchApp(server: server)
        normalizeToChatsOverview(app)
        openCategory(app, "scheduled")

        // Without a seed: the empty state only after the successful response.
        XCTAssertTrue(app.staticTexts["scheduled-empty"].waitForExistence(timeout: 12), "The empty list says nothing")
        app.buttons["scheduled-new"].tap()

        let field = app.descendants(matching: .any)["scheduled-instructions"]
        XCTAssertTrue(field.waitForExistence(timeout: 8), "The \"New job\" dialog does not open")
        field.tap()
        field.typeText("Test the nightly build")

        let save = app.buttons["scheduled-save"]
        let ready = NSPredicate(format: "isEnabled == true")
        expectation(for: ready, evaluatedWith: save)
        waitForExpectations(timeout: 10)
        save.tap()

        XCTAssertTrue(waitForFixture(timeout: 8) { !((self.fixtureScheduled(server)["attachments"] as? [Any]) ?? []).isEmpty },
                      "The creation did not reach the server")
        let creation = (fixtureScheduled(server)["attachments"] as? [[String: Any]])?.last ?? [:]
        XCTAssertEqual(creation["instructions"] as? String, "Test the nightly build")
        // Preset like a new chat: daily at 08:00, full access, provider and model set.
        XCTAssertEqual(creation["cadence"] as? String, "daily")
        XCTAssertEqual((creation["plan"] as? [String: Any])?["clockTime"] as? String, "08:00")
        XCTAssertEqual(creation["permissionMode"] as? String, "bypassPermissions")
        XCTAssertFalse((creation["provider"] as? String ?? "").isEmpty, "The creation sends no provider")
        XCTAssertFalse((creation["model"] as? String ?? "").isEmpty, "The creation sends no model")
        XCTAssertFalse((creation["timeZone"] as? String ?? "").isEmpty, "The creation sends no time zone")

        // The new job is in the list — its name is the first line of the instructions.
        XCTAssertTrue(app.staticTexts["Test the nightly build"].waitForExistence(timeout: 8), "The new job is missing from the list")
        attach(app, "Scheduled: new job")
    }

    /// In a project with copies a new job can work in one of them, like a new chat; without a choice it works in main.
    /// Counter-test: without `instance` in `ScheduledCreation` the server is told nothing (red).
    func testANewJobCanWorkInACopy() throws {
        let server = try requireFixture()
        let app = launchApp(server: server, preparation: {
            // The fixture's workspace, its project converted and with a ready copy.
            let row: [String: Any] = ["id": Self.fixtureProjectId, "name": "Fixture project", "path": "/tmp/mobile-fixture/shop", "createdAt": 1, "instance": [
                "identifier": "\(Self.fixtureProjectId)/main", "converted": true, "state": "ready",
                "copies": [["identifier": "\(Self.fixtureProjectId)/copy-till", "state": "ready", "copyState": "ready"]],
            ]]
            _ = self.fixturePost(server + "/fixture/answer", body: ["path": "/api/workspaces", "json": [[
                "id": Self.fixtureWorkspaceId, "name": "Fixture", "path": "/tmp/mobile-fixture", "createdAt": 1, "projects": [row]]]])
        })
        normalizeToChatsOverview(app)
        openCategory(app, "scheduled")
        XCTAssertTrue(app.staticTexts["scheduled-empty"].waitForExistence(timeout: 12))
        app.buttons["scheduled-new"].tap()
        let field = app.descendants(matching: .any)["scheduled-instructions"]
        XCTAssertTrue(field.waitForExistence(timeout: 8))
        XCTAssertFalse(app.buttons["scheduled-instance"].exists, "Without a project there is no copy to choose")
        let project = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Project'")).firstMatch
        XCTAssertTrue(roleInSheet(app, project))
        project.tap()
        app.buttons["Fixture project"].firstMatch.tap()
        let instance = app.buttons["scheduled-instance"]
        XCTAssertTrue(roleInSheet(app, instance), "The copies are not offered")
        instance.tap()
        let copy = app.buttons.matching(NSPredicate(format: "label CONTAINS 'till'")).firstMatch
        XCTAssertTrue(copy.waitForExistence(timeout: 8))
        copy.tap()
        XCTAssertTrue(waitUntil(timeout: 5) { instance.label.contains("till") }, "The choice does not stay: \(instance.label)")
        // Typed last: an open menu makes the keyboard go, the form slides down with the menu on it, and a tap on where its entry was closes it.
        field.tap()
        field.typeText("Test the nightly build")
        attach(app, "Scheduled: a job in a copy")
        let save = app.buttons["scheduled-save"]
        XCTAssertTrue(waitUntilHittable(save, timeout: 8) && getsOperable(save))
        save.tap()
        let sent = { (self.fixtureScheduled(server)["attachments"] as? [[String: Any]])?.last }
        XCTAssertTrue(waitForFixture(timeout: 8) { sent() != nil }, "The creation did not reach the server")
        XCTAssertEqual(sent()?["instance"] as? String, "copy-till")
        XCTAssertEqual(sent()?["projectId"] as? String, Self.fixtureProjectId)
    }

    /// The runs of a job that were not read are not "No run yet." (Kit/FirstLoad.swift; counter-test there).
    func testRunsThatWereNotReadSaySo() throws {
        let server = try requireFixture()
        let path = "/api/workspaces/\(Self.fixtureWorkspaceId)/scheduled/\(Self.scheduledId)/runs"
        let app = launchApp(server: server) {
            self.seedScheduled(server)
            _ = self.fixturePost(server + "/fixture/answer", body: ["path": path, "status": 503, "json": ["error": "The server is starting"]])
        }
        normalizeToChatsOverview(app)
        openCategory(app, "scheduled")
        let row = app.buttons["scheduled-row-\(Self.scheduledId)"]
        XCTAssertTrue(waitUntilHittable(row, timeout: 12))
        row.tap()
        let again = app.buttons["unread-again"]
        XCTAssertTrue(scrollUntilHittable(app, again), "Nothing says that the runs are missing")
        XCTAssertFalse(app.staticTexts["No run yet."].exists)
        _ = fixturePost(server + "/fixture/answer", body: ["path": path, "json": ["items": [Any](), "next": 0]])
        again.tap()
        XCTAssertTrue(app.staticTexts["No run yet."].waitForExistence(timeout: 8))
    }

    /// A one-time job whose time has passed: its time is shown, and changing its instructions leaves it alone (the server refuses a past one).
    func testEditingAPastOneTimeJobKeepsItsTime() throws {
        let server = try requireFixture()
        let app = launchApp(server: server) {
            self.seedScheduled(server)
            guard var job = (self.fixtureJSON(server + "/api/workspaces/\(Self.fixtureWorkspaceId)/scheduled")?["items"] as? [[String: Any]])?.first(where: { $0["id"] as? String == Self.scheduledId }) else { return XCTFail("No job") }
            job["cadence"] = "oneTime"
            job["plan"] = ["at": 1_700_000_000_000]
            _ = self.fixturePost(server + "/fixture/answer", body: ["path": "/api/workspaces/\(Self.fixtureWorkspaceId)/scheduled", "json": ["items": [job], "now": 1_800_000_000_000]])
            _ = self.fixturePost(server + "/fixture/answer", body: ["path": "/api/workspaces/\(Self.fixtureWorkspaceId)/scheduled/\(Self.scheduledId)", "json": job])
        }
        normalizeToChatsOverview(app)
        openCategory(app, "scheduled")
        let row = app.buttons["scheduled-row-\(Self.scheduledId)"]
        XCTAssertTrue(waitUntilHittable(row, timeout: 12))
        row.tap()
        let edit = app.buttons["scheduled-edit"]
        XCTAssertTrue(edit.waitForExistence(timeout: 8), app.debugDescription)
        edit.tap()
        let field = app.descendants(matching: .any)["scheduled-instructions"]
        XCTAssertTrue(field.waitForExistence(timeout: 8))
        XCTAssertTrue(app.descendants(matching: .any)["scheduled-moment"].firstMatch.waitForExistence(timeout: 8))
        attach(app, "Scheduled: a past one-time job")
        // 1_700_000_000_000 is a day in November 2023; with the present as the lower bound the present stands there.
        let day = app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS '2023' OR value CONTAINS '2023' OR label CONTAINS '11/14/23' OR value CONTAINS '11/14/23'")).firstMatch
        XCTAssertTrue(day.waitForExistence(timeout: 5), "The time of the job is not the one shown")
        field.tap()
        field.typeText(" and more")
        app.buttons["scheduled-save"].tap()
        XCTAssertTrue(waitForFixture(timeout: 8) { !((self.fixtureScheduled(server)["patches"] as? [Any]) ?? []).isEmpty }, "The change did not reach the server")
        let patch = (fixtureScheduled(server)["patches"] as? [[String: Any]])?.last ?? [:]
        XCTAssertNil(patch["plan"], "The time was sent along although nobody touched it: \(patch)")
    }
}
