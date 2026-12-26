import XCTest

/// Runs the same cases, with their pictures, in German, in the dark and with large text. What a run looks like comes from the runner, under the
/// name of its `family`: `TEST_RUNNER_CBASE_<family>_LANG=de`, `…_THEME=dark` and `…_SIZE=<content size category>`.
class LookUITestBase: CbaseUITestBase {
    var family: String { "" }
    func setting(_ name: String) -> String? { ProcessInfo.processInfo.environment["CBASE_\(family)_\(name)"].flatMap { $0.isEmpty ? nil : $0 } }
    /// The start arguments of that look.
    var chosenLook: [String] {
        [("LANG", "-cbase.mobile.lang"), ("THEME", "-cbase.mobile.theme"), ("SIZE", "-UIPreferredContentSizeCategoryName")].flatMap { name, key in setting(name).map { [key, $0] } ?? [] }
    }

    /// A text of the app in the language of this run, German out of the app's own tables.
    func said(_ key: String, _ values: [String: String] = [:]) -> String {
        var text = String(key.prefix(upTo: key.range(of: "##")?.lowerBound ?? key.endIndex))
        if setting("LANG") == "de" {
            // A long text stands in the line below its key.
            let row = Self.tables.range(of: "\"\(key)\":").map { Self.tables[$0.upperBound...].drop { $0 != "\"" }.dropFirst().prefix { $0 != "\"" } }
            XCTAssertNotNil(row, "No German for \(key)")
            text = String(row ?? "")
        }
        return values.reduce(text) { $0.replacingOccurrences(of: "{\($1.key)}", with: $1.value) }
    }
    static let tables: String = {
        let kit = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appending(path: "../CbaseMobile/Kit").standardizedFileURL
        let files = (try? FileManager.default.contentsOfDirectory(at: kit, includingPropertiesForKeys: nil)) ?? []
        return files.filter { $0.lastPathComponent.hasPrefix("LocDE") }.compactMap { try? String(contentsOf: $0, encoding: .utf8) }.joined()
    }()

    override func tearDown() {
        if (testRun?.failureCount ?? 0) > 0 { attach(XCUIApplication(), "failed") }
        super.tearDown()
    }

    func element(_ app: XCUIApplication, _ id: String) -> XCUIElement { app.descendants(matching: .any)[id].firstMatch }
}
