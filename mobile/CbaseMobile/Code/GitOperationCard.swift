import SwiftUI

extension GitOperation.Words {
    var text: String { L(key, vars) }
}

/// The open merge, rebase, cherry-pick or revert of a repo, above its commit field (twin of components/git-bar/GitOperationCard.tsx):
/// what it is, where it stands, and the ways out. It hangs on `operation` of the tree, NOT on files in conflict: with the last staged file
/// the button used to vanish while the rebase was still open. The error comes from the model (`operationErrors`) and stays until the next
/// tap — the six-second poll clears the message at the top of the sheet.
struct GitOperationCard: View {
    @ObservedObject var model: GitModel
    let repo: GitRepo
    let operation: GitOperation

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                Text(operation.title.text)
                    .cbFont(14, weight: .medium)
                    .foregroundStyle(CbColor.text)
                    .accessibilityIdentifier("git-operation-title")
                Spacer(minLength: 4)
                if let progress = operation.progress {
                    Text(progress.text).cbFont(12).monospacedDigit().foregroundStyle(CbColor.textMuted)
                }
            }
            if let commit = operation.commit {
                HStack(spacing: 6) {
                    Text(verbatim: commit.hash).cbFont(12, design: .monospaced)
                    Text(verbatim: commit.subject).cbFont(13).lineLimit(1)
                }
                .foregroundStyle(CbColor.textSecondary)
            }
            Text(operation.hint.text).cbFont(12.5).foregroundStyle(CbColor.textMuted).fixedSize(horizontal: false, vertical: true)
            // A word is never broken: with large type or long words the buttons stand below each other.
            ViewThatFits(in: .horizontal) {
                HStack(spacing: 8) { buttons }
                VStack(spacing: 8) { buttons }
            }
            if let error = model.operationErrors[repo.id] {
                Text(error)
                    .cbFont(12)
                    .foregroundStyle(.red)
                    .textSelection(.enabled)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("git-operation-error")
            }
        }
        .padding(12)
        .background { RoundedRectangle(cornerRadius: 14, style: .continuous).fill(CbGlass.inside) }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("git-operation")
    }

    private var buttons: some View {
        ForEach(operation.actions, id: \.self) { action in
            Button(role: action == "abort" ? .destructive : nil) { Task { await model.operate(repo, action) } } label: {
                Text(L(GitOperation.label(action)))
                    .cbFont(14, weight: .medium)
                    .lineLimit(1)
                    .fixedSize()
                    .foregroundStyle(action == "abort" ? Color.red : CbColor.text)
                    .padding(.horizontal, 11)
                    .frame(maxWidth: .infinity, minHeight: 36)
                    .cbGlassButton(Capsule())
            }
            .buttonStyle(.plain)
            .disabled(model.busy || (action == "continue" && !operation.canContinue))
            .opacity(action == "continue" && !operation.canContinue ? 0.45 : 1)
            .accessibilityIdentifier("git-operation-\(action)")
        }
    }
}

/// The server's question before resolved work is lost or conflict markers are committed: its text names what goes, the yes goes back with exactly this question.
struct GitOperationQuestion: ViewModifier {
    @ObservedObject var model: GitModel

    func body(content: Content) -> some View {
        content.alert(
            model.operationQuestion?.loss.title ?? "",
            isPresented: Binding(get: { model.operationQuestion != nil }, set: { if !$0 { model.operationQuestion = nil } }),
            presenting: model.operationQuestion
        ) { q in
            Button(L("Cancel"), role: .cancel) {}
            Button(L(q.loss.yes(q.action)), role: .destructive) {
                if let again = q.again { again(q.loss.confirm) } else { Task { await model.operate(q.repo, q.action, confirm: q.loss.confirm) } }
            }
        } message: { q in
            Text(q.loss.text)
        }
    }
}
