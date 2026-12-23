import Foundation

// Is it the SAME text of a file? Swift's `==` on strings compares what is read, not what is stored: an accented letter of one character and one made
// of a plain letter and its accent are equal to it. Replacing one by the other then counted as "nothing changed" — no save, no draft. A file is its
// bytes, as on the web (JavaScript compares code units). Foundation only, no L(…): web/test/editor-drafts-ios.test.mjs compiles it.
extension String {
    func sameText(as other: String) -> Bool {
        var a = self, b = other
        return a.withUTF8 { x in
            b.withUTF8 { y in x.count == y.count && (x.isEmpty || memcmp(x.baseAddress!, y.baseAddress!, x.count) == 0) }
        }
    }
}

/// A file's text where `==` is asked by others (`onChange`, a synthesized `Equatable`).
struct FileText: Equatable {
    let text: String
    init(_ text: String) { self.text = text }
    static func == (a: Self, b: Self) -> Bool { a.text.sameText(as: b.text) }
}
