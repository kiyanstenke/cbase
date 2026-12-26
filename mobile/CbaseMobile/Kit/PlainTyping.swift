import UIKit

// ── Code stays as it was typed ──────────────────────────────────────────────────────────
//
// iOS turns `--port` into a dash and `"value"` into curly quotes while somebody types, even in a field whose autocorrection is off: an MCP
// server then does not start, a file no longer parses. SwiftUI has no switch for it. So one place asks every field that begins to be edited
// whether it holds code — its autocorrection is off, or its font is monospaced — and switches the substitutions off there. Prose keeps them.
// Guard: web/test/ios-typed-text.test.mjs (3); on the keyboard: LateAnswersUITests/testCodeIsKeptAsTyped.

@MainActor
enum PlainTyping {
    private static var installed = false

    /// Once, at the start of the app.
    static func install() {
        guard !installed else { return }
        installed = true
        for name in [UITextField.textDidBeginEditingNotification, UITextView.textDidBeginEditingNotification] {
            NotificationCenter.default.addObserver(forName: name, object: nil, queue: nil) { note in
                let field = note.object as AnyObject
                MainActor.assumeIsolated { keepPlain(field) }
            }
        }
    }

    static func holdsCode(correction: UITextAutocorrectionType, font: UIFont?) -> Bool {
        correction == .no || font.map(monospaced) == true
    }

    /// Measured, because the system's own monospaced font does not carry `traitMonoSpace`.
    private static func monospaced(_ font: UIFont) -> Bool {
        let widths = ["i", "M"].map { ($0 as NSString).size(withAttributes: [.font: font]).width }
        return abs(widths[0] - widths[1]) < 0.01
    }

    private static func keepPlain(_ field: AnyObject) {
        // The keyboard has read these when the field took over, so it is asked to read them again.
        if let field = field as? UITextField, !field.isSecureTextEntry, holdsCode(correction: field.autocorrectionType, font: field.font) {
            field.smartDashesType = .no
            field.smartQuotesType = .no
            field.smartInsertDeleteType = .no
            field.reloadInputViews()
        } else if let field = field as? UITextView, holdsCode(correction: field.autocorrectionType, font: field.font) {
            field.smartDashesType = .no
            field.smartQuotesType = .no
            field.smartInsertDeleteType = .no
            field.reloadInputViews()
        }
    }
}
