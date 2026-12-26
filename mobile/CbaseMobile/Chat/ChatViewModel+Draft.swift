// Persisted composer draft of a chat.
import Foundation

extension ChatViewModel {

    // MARK: - Composer draft

    /// A real chat hangs on its id. A draft without a server chat hangs on workspace, project and folder — its model id
    /// is random (see init) and is no good as a key. A chat WITHOUT A MESSAGE stands in no list, so it is still the draft: it keeps the
    /// draft's key until its first message has arrived (`draftSent`); whoever leaves before finds everything in "New chat" again.
    static func draftKey(chatId: String) -> String { // internal, for extensions
        "cbase.mobile.draft:\(chatId)"
    }

    static func draftKey(newIn workspace: Workspace, projectId: String?, folderId: String?) -> String { // internal, for extensions
        "cbase.mobile.draft:new:\(workspace.id):\(projectId ?? "ws"):\(folderId ?? "")"
    }

    /// Key and text are captured when scheduling, not when writing: so the last state arrives even if the view releases
    /// the model within the throttle. Every further change reschedules and cancels the previous run.
    func planeDraft() { // internal, for extensions
        draftTask?.cancel()
        let key = draftKey
        let text = input
        draftTask = Task {
            try? await Task.sleep(nanoseconds: 300_000_000)
            guard !Task.isCancelled else { return }
            Self.writeDraft(text, forKey: key)
        }
    }

    private static func writeDraft(_ text: String, forKey key: String) {
        if text.isEmpty || isDeleted(key) {
            UserDefaults.standard.removeObject(forKey: key)
        } else {
            UserDefaults.standard.set(text, forKey: key)
        }
    }

    /// Write at once without waiting for the throttle — for a view that is about to disappear.
    func flushDraft() {
        draftTask?.cancel()
        draftTask = nil
        Self.writeDraft(input, forKey: draftKey)
    }

    /// After sending there is no draft any more — and a still scheduled write must not revive it.
    func dismissDraft() { // internal, for extensions
        draftTask?.cancel()
        draftTask = nil
        UserDefaults.standard.removeObject(forKey: draftKey)
    }

    // MARK: - Where a late answer belongs

    /// The model whose field shows this draft now. Leaving a chat releases its view, not a send on its way: what comes back from it goes
    /// into the field that is open for the same key by then, otherwise it waits for the next one (web: `chat/chatPlaces.ts`).
    private struct Field { weak var model: ChatViewModel? }
    private static var fields: [String: Field] = [:]
    private static var errorDeposit: [String: [String]] = [:]
    /// What failed on its way, with the id it was sent with (`send`).
    static var failedSends: [String: String] = [:] // internal, for extensions
    /// Keys of deleted chats: nothing is kept for them any more, also not what is still on its way.
    private static var deleted: Set<String> = []
    /// The same for the drafts of new chats in a deleted workspace: how their keys begin.
    private static var deletedDrafts: Set<String> = []
    private static func isDeleted(_ key: String) -> Bool { deleted.contains(key) || deletedDrafts.contains(where: key.hasPrefix) }

    /// This model's field is open: errors that came while nobody was here are said now.
    func takeField() { // internal, for extensions
        Self.fields[draftKey] = Field(model: self)
        for text in Self.errorDeposit.removeValue(forKey: draftKey) ?? [] { addError(text) }
    }

    func leaveField() {
        if Self.fields[draftKey]?.model === self { Self.fields[draftKey] = nil }
    }

    /// The field for what is on its way back: the open one, or this model's own, whose text, quotes and attachments are kept.
    var openField: ChatViewModel { Self.fields[draftKey]?.model ?? self } // internal, for extensions

    /// An error of something started here, said where its chat is open now, or when it is opened next.
    func addErrorAtField(_ text: String) { // internal, for extensions
        if Self.isDeleted(draftKey) { return }
        if let open = Self.fields[draftKey]?.model { open.addError(text) } else { Self.errorDeposit[draftKey, default: []].append(text) }
    }

    /// A message that did not arrive goes back BEFORE whatever has been typed, quoted or attached there since: nothing of either is lost.
    func giveBack(_ text: String, quotes back: [String], attachments files: [Attachment], error: String) { // internal, for extensions
        if Self.isDeleted(draftKey) { return }
        let field = openField
        field.input = Self.joinedDraft(text, field.input)
        field.quotes = back + field.quotes
        for file in files { if let upload = pendingUploads[file.file] { field.pendingUploads[file.file] = upload } }
        for file in files { if let preview = pastedPreviews[file.file] { field.pastedPreviews[file.file] = preview } }
        field.attachments = files + field.attachments
        field.flushDraft()
        addErrorAtField(error)
    }

    /// The first message is there: from now on the chat stands in the list, and what waits at its field belongs to its id. If the next
    /// draft is already open, what stands under the old key is that one's.
    func draftSent() { // internal, for extensions
        let old = draftKey, open = Self.fields[old]?.model
        leaveField()
        draftKey = Self.draftKey(chatId: chat.id)
        if let open, open !== self { return }
        UserDefaults.standard.removeObject(forKey: old)
        Self.quoteDeposit[draftKey] = Self.quoteDeposit.removeValue(forKey: old)
        Self.fileDeposit[draftKey] = Self.fileDeposit.removeValue(forKey: old)
        Self.errorDeposit[draftKey] = Self.errorDeposit.removeValue(forKey: old)
        flushDraft()
        if open != nil { takeField() }
    }

    /// The chats are deleted: what only they held goes with them.
    static func forget(_ ids: [String]) {
        for key in ids.map(draftKey(chatId:)) {
            deleted.insert(key)
            UserDefaults.standard.removeObject(forKey: key)
            quoteDeposit[key] = nil
            fileDeposit[key] = nil
            errorDeposit[key] = nil
        }
        BoardDrafts.forget(ids)
    }

    /// The workspace is deleted, and with it whatever was typed for a new chat in it.
    static func forget(_ ids: [String], workspace: String) {
        forget(ids)
        let new = "\(draftKey(chatId: "new")):\(workspace):"
        deletedDrafts.insert(new)
        for key in UserDefaults.standard.dictionaryRepresentation().keys where key.hasPrefix(new) { UserDefaults.standard.removeObject(forKey: key) }
        quoteDeposit = quoteDeposit.filter { !$0.key.hasPrefix(new) }
        fileDeposit = fileDeposit.filter { !$0.key.hasPrefix(new) }
        errorDeposit = errorDeposit.filter { !$0.key.hasPrefix(new) }
    }
}
