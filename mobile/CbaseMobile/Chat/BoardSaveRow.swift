import SwiftUI

/// "Save the board": a row in the questions before a board goes (`Chat/BoardQuestions.swift`) and on the board itself. Where the server
/// refuses the file, its reason stands there and the board can be shared instead. Logic: `Chat/BoardSave.swift`.
struct BoardSaveRow: View {
    let chat: BoardChat
    var label = L("Save the board as a file first")
    /// One of several: whose board.
    var title: String?
    var name: (String) -> String = { $0 }
    /// While the file is written, nothing else is to be pressed.
    var hold: (Bool) -> Void = { _ in }

    @EnvironmentObject private var state: AppState
    @StateObject private var saving = BoardSaving()

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if let title {
                Text(title).font(.subheadline).foregroundStyle(CbColor.text).lineLimit(2)
            }
            if saving.saved.isEmpty {
                Button {
                    guard let client = state.client else { return }
                    Task { await saving.run(chat.id, in: chat.place(state.workspaces, machine: state.machines.chatMachine(chat.instance)?.name), client, name: name) }
                } label: {
                    HStack(spacing: 8) {
                        Label(label, systemImage: "square.and.arrow.down").font(.subheadline)
                        if saving.busy { Spacer(minLength: 0); ProgressView().controlSize(.small) }
                    }
                }
                .buttonStyle(.borderless)
                .disabled(saving.busy)
                .accessibilityIdentifier("board-save-\(chat.id)")
            } else {
                Label(saving.saved, systemImage: "checkmark")
                    .font(.subheadline)
                    .foregroundStyle(CbColor.textSecondary)
                    .accessibilityElement(children: .combine)
                    .accessibilityIdentifier("board-saved-\(chat.id)")
            }
            if !saving.error.isEmpty {
                InlineError(message: saving.error).accessibilityIdentifier("board-save-error-\(chat.id)")
                if let file = saving.file {
                    ShareLink(item: file) { Label(L("Share"), systemImage: "square.and.arrow.up").font(.subheadline) }
                        .buttonStyle(.borderless)
                        .accessibilityIdentifier("board-share-\(chat.id)")
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .onChange(of: saving.busy) { hold(saving.busy) }
        .onAppear { saving.shows(true) }
        .onDisappear { saving.shows(false) }
        .alert(L("“{name}” is already there. Replace it with the board as it is now?", ["name": saving.asked ?? ""]),
               isPresented: Binding(get: { saving.asked != nil }, set: { if !$0 { saving.reply(false) } })) {
            Button(L("Replace"), role: .destructive) { saving.reply(true) }
            Button(L("Cancel"), role: .cancel) { saving.reply(false) }
        }
    }
}
