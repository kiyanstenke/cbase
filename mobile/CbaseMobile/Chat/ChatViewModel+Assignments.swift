// Chat actions of ChatViewModel: stop, steer, queue, attachments, compact, clear.
import Foundation
import UniformTypeIdentifiers

extension ChatViewModel {

    func stopRun() async {
        guard busy, !stopping else { return }
        stopping = true
        let turn = runStartedAt
        do {
            let response: OKResponse = try await client.post("/api/chats/\(chat.id)/stop")
            // With a `note` no turn was running (a workflow halted, a sign-in withdrawn, or nothing at all): no `run_aborted` follows.
            // One that began since is another one, and it can be stopped again. The same rule as the web (`stop` in ChatPane).
            if let note = response.note {
                stopping = false
                if runStartedAt == turn {
                    startPending = false
                    busy = false
                    runStartedAt = nil
                    streamingText = false
                }
                if response.ok != true { pushInfo(title: L("Note"), body: note) }
            }
        } catch {
            stopping = false
            addError(error.localizedDescription)
        }
    }

    /// "Steer": abort the running turn and send ALL queued user messages at once — each as its own row, together ONE
    /// run. No confirmation, as in the Codex app.
    ///
    /// The queue is NOT cleared up front: the server clears it and sends `message_queue: []`. Clearing as well would
    /// make the strips vanish before the abort is through — and a failure would leave us with neither display nor text.
    func control() async {
        guard !controlRunning, queued.contains(where: { $0.controllable ?? true }) else { return }
        controlRunning = true
        defer { controlRunning = false }
        do {
            struct Response: Decodable { let ok: Bool; let queue: [QueuedMessage]? }
            let response: Response = try await client.post("/api/chats/\(chat.id)/control")
            if let queue = response.queue { queued = queue }
        } catch {
            addError(error.localizedDescription)
        }
    }

    func cancelQueued(_ item: QueuedMessage) async {
        let place = queued.firstIndex { $0.id == item.id } ?? 0
        queued.removeAll { $0.id == item.id }
        do {
            // `text` and `attachments`: what was written. The row's text may be the names of the files (an older server names neither).
            struct Response: Decodable { let ok: Bool; let queue: [QueuedMessage]?; let text: String?; let attachments: [Attachment]? }
            let response: Response = try await client.delete("/api/chats/\(chat.id)/message/queue/\(item.id)")
            if let queue = response.queue { queued = queue }
            if input.isEmpty { input = response.text ?? item.text }
            attachments = (response.attachments ?? []) + attachments
        } catch {
            // 404: taken into the turn at that very moment, and the stream says so. Anything else: it still waits, its row comes back.
            if (error as? APIError)?.status == 404 { return }
            if !queued.contains(where: { $0.id == item.id }) { queued.insert(item, at: min(place, queued.count)) }
            addError(error.localizedDescription)
        }
    }

    /// Takes what was chosen into the field, one after another. The field waits from the CHOICE to the last one (`uploading`): a photo may
    /// first come from iCloud, and a message sent meanwhile went out without it.
    func attach<Choice>(_ chosen: [Choice], _ take: @escaping (Int, Choice) async -> Void) {
        attaching += chosen.count
        Task {
            for (index, one) in chosen.enumerated() {
                await take(index, one)
                attaching -= 1
            }
        }
    }

    /// Files from the picker; one that cannot be read is named.
    func attachFiles(_ urls: [URL]) {
        attach(urls) { _, url in
            let scoped = url.startAccessingSecurityScopedResource()
            defer { if scoped { url.stopAccessingSecurityScopedResource() } }
            guard let data = try? Data(contentsOf: url) else {
                self.addErrorAtField(L("\"{name}\" could not be read.", ["name": url.lastPathComponent]))
                return
            }
            await self.upload(name: url.lastPathComponent, data: data)
        }
    }

    func upload(name: String, data: Data) async {
        guard !data.isEmpty else {
            addErrorAtField(L("\"{name}\" is empty and was left out.", ["name": name]))
            return
        }
        // Until the first message has arrived the attachments are the draft's: they stay here and go up with the message.
        if isDraft || firstMessagePending {
            let file = "draft-\(UUID().uuidString)"
            pendingUploads[file] = (name, data)
            attachments.append(Attachment(
                name: name,
                file: file,
                mime: Self.localMimeType(for: name),
                size: data.count
            ))
            return
        }
        attaching += 1
        defer { attaching -= 1 }
        do {
            let attachment = try await client.upload(
                "/api/chats/\(chat.id)/attachments",
                name: name,
                data: data,
                asArtifact: !PastedText.matches(name: name)
            )
            openField.attachments.append(attachment)
        } catch {
            addErrorAtField(L("Upload failed: {msg}", ["msg": error.localizedDescription]))
        }
    }

    /// An image as an attachment — the ONE path for the photos picker and the clipboard: name
    /// "<source>-<seconds>-<number>.<extension>", extension from the type (without a type "jpg"), uploaded via `upload`
    /// (chip, progress, draft before the first send, error line).
    func uploadImage(data: Data, type: UTType?, source: String, number: Int) async {
        let suffix = type?.preferredFilenameExtension ?? "jpg"
        await upload(name: "\(source)-\(Int(Date().timeIntervalSince1970))-\(number).\(suffix)", data: data)
    }

    /// Images from the clipboard ("Paste" in the input field, `ClipboardImages`) — one after another, in the order of
    /// the items. An item without a readable image reports as an error line; the others go out anyway.
    func uploadClipboard(_ images: [NSItemProvider]) {
        attach(images) { index, provider in
            guard let image = await ClipboardImages.load(provider) else {
                self.addErrorAtField(L("Could not read the image from the clipboard."))
                return
            }
            await self.uploadImage(data: image.data, type: image.type, source: "Bild", number: index + 1)
        }
    }

    /// Store a large paste as an attachment instead of writing it into the input field (see `PastedText`).
    /// The text is known here — so the preview is stored at once, without reloading.
    func uploadPastedText(_ text: String) async {
        let before = attachments.count
        await upload(name: PastedText.fileName(), data: Data(text.utf8))
        if attachments.count > before, let added = attachments.last {
            let preview = PastedText.preview(text)
            pastedPreviews[added.file] = preview
            // Remember it for the timeline too: the card in the message then does not have to fetch the text
            // from the server again.
            PastedPreviewCache.byFile[added.file] = preview
        }
    }

    func removeAttachment(_ attachment: Attachment) {
        attachments.removeAll { $0.id == attachment.id }
        pendingUploads.removeValue(forKey: attachment.file)
        pastedPreviews.removeValue(forKey: attachment.file)
    }

    /// How long a request that writes a summary (`/compact`, provider switch) may stay unanswered: longer than the server waits before
    /// it answers `pending` (60 s, runs/routes.js `compactAnswerMs`). With the session's 45 s the app reported a failure while the
    /// server went on and compacted. Bound in web/test/chat-seam-binding.test.mjs.
    static let summaryTimeout: TimeInterval = 90

    /// `/compact <instruction>`: appended to the summary task, as in Claude Code (server runs/compaction-baseline.js).
    func compact(instruction: String = "") async throws {
        guard !isDraft else { return }
        guard !busy, !compacting else { return }
        compacting = true
        let response: CompactResponse
        do {
            response = try await client.post(
                "/api/chats/\(chat.id)/compact", body: ["instruction": instruction], timeout: Self.summaryTimeout
            )
        } catch {
            compacting = false
            throw error
        }
        // `pending`: the summary takes longer than the server waits — "compacting" stays until the stream reports the end.
        if response.pending == true {
            compactPending = true
            return
        }
        compacting = false
        if response.ok {
            contextTokens = 0
            chat.contextTokens = 0
        } else if let note = response.note {
            pushInfo(title: "Context", body: note)
        }
    }

    func clearContext() async throws {
        guard !isDraft else {
            pushInfo(title: L("Note"), body: L("There is no history to clear yet."))
            return
        }
        guard !busy, !compacting else {
            pushInfo(title: L("Note"), body: L("The current run must finish before /clear."))
            return
        }
        let response: ClearChatResponse = try await client.post("/api/chats/\(chat.id)/clear")
        applyClear(at: response.at)
    }

    func applyClear(at: Double) { // internal, for extensions
        guard at > lastClearAt else { return }
        lastClearAt = at
        closeOpenAsks()
        for index in timeline.indices { timeline[index].dimmed = true }
        timeline.append(TimelineItem(role: .clear, label: "Chat cleared up to here"))
        contextTokens = 0
        chat.contextTokens = 0
    }
}
