import SwiftUI

// ── The close of a sheet in which somebody writes ───────────────────────────────────────
//
// What is typed there lives only in the sheet. One pull at its top edge used to throw a whole skill away. So with something changed the
// sheet cannot be pulled away, and the ✕ asks first; an untouched one closes at once, either way. The twin of `useDiscard` on the web.
// Guard: web/test/ios-sheets.test.mjs (6), every `TextEditor` in a sheet.

extension View {
    /// Instead of `SheetClose` in the `toolbar` of an editor, on what stands inside its `NavigationStack`. `draft` is what the sheet
    /// edits, compared with what it was at the opening. `ready`: false until the sheet's fields carry what is stored; another `loaded`: a
    /// newer state was put into them, and it counts from there.
    func cbEditorClose<Draft: Equatable>(
        _ draft: Draft, ready: Bool = true, loaded: Int = 0, identifier: String? = nil, label: String = L("Cancel"), locked: Bool = false
    ) -> some View {
        modifier(EditorClose(draft: draft, opening: ready ? loaded : nil, identifier: identifier, label: label, locked: locked))
    }
}

private struct EditorClose<Draft: Equatable>: ViewModifier {
    let draft: Draft
    let opening: Int?
    let identifier: String?
    let label: String
    let locked: Bool
    @State private var before: Draft?
    @State private var asks = false
    @Environment(\.dismiss) private var dismiss

    private var typed: Bool { before.map { $0 != draft } ?? false }

    func body(content: Content) -> some View {
        content
            .toolbar {
                SheetClose(identifier: identifier, label: label, locked: locked) { if typed { asks = true } else { dismiss() } }
            }
            .interactiveDismissDisabled(typed || locked)
            .confirmationDialog(L("Discard what you typed?"), isPresented: $asks, titleVisibility: .visible) {
                Button(L("Discard changes"), role: .destructive) { dismiss() }
                Button(L("Cancel"), role: .cancel) {}
            }
            .onChange(of: opening, initial: true) { before = opening == nil ? nil : draft }
    }
}
