import PhotosUI
import SwiftUI
import UIKit
import UniformTypeIdentifiers

// An open chat inside the mobile shell. The chat list lives in the LEFT drawer (swipe right) — this view brings only its
// own slim header.
struct MobileChatView: View {
    @EnvironmentObject private var state: AppState
    @EnvironmentObject private var vault: VaultStore
    @EnvironmentObject private var session: SessionStore
    @StateObject private var model: ChatViewModel
    @State private var showingSettings = false
    @State private var showingRename = false
    @State private var showingTeam = false
    @State private var showingDelete = false
    /// Deleting a chat with child chats: the shared question (`childDeleteQuestion`).
    @State private var childDelete: ChildDeleteAsk?
    @State private var showingGoal = false
    @State private var showingArtifacts = false
    @State private var showingFiles = false
    @State private var renameText = ""
    @State private var goalText = ""
    // Handle on the UIKit list for the one jump "own message → to the end". A class in @State: it survives body
    // evaluations without the body having to observe the list.
    @State private var timelineHandle = ChatTimelineHandle()
    // The reader has left the bottom edge → "Jump to end" arrow above the composer. Inverted list: "bottom of the chat" is
    // offset 0, pulling into the history raises it.
    @State private var awayFromLatest = false
    // Long press on a message: the selection dialog belongs OUTSIDE the inverted list (see `chatMessageActions`).
    @State private var messageActionText = ""
    @State private var showingMessageActions = false
    // Selected message text (long press ON the text): the small "Reply / Copy" menu is an overlay OUTSIDE the inverted
    // list, for the same reason as the message dialog. `clear` on the selection removes the blue highlight in the text
    // once the menu closes.
    @State private var textSelection: ChatTextSelection?
    /// Position of the standing selection (the menu follows it while scrolling) — see ChatSelectionTracker.
    @ObservedObject private var selectionTracker = ChatSelectionTracker.shared
    // Tapped chat image (attachment/capture) full screen — presented OUTSIDE the inverted list, for the same reason as the
    // message dialog.
    @State private var viewerImage: ViewerImage?
    @State private var viewerVideo: ViewerVideo?
    // Thinking / tool calls of a row as a sheet from below — likewise presented from here (see ChatDetailSheet.swift).
    @State private var detailRequest: ChatDetailRequest?
    // Subagents of this chat: the header button and the mark in the timeline lead to the SAME sheet. The request carries
    // the block id of the tapped call — empty if the header button opened it. As an `item` and not a switch plus a second
    // value: `.sheet(isPresented:)` read the id from a stale state and opened the overview.
    @State private var agentsSheet: SubagentsRequest?
    // Sheet of the running tasks (pill of the run row). "Open" in it leads to the subagent sheet — only AFTER this sheet
    // closes (`onDismiss`): SwiftUI does not present two sheets at once on one view.
    @State private var tasksSheet = false
    /// How far the keyboard protrudes into the window from below — only for `emptyGreeting`.
    @State private var keyboardHeight: CGFloat = 0
    @State private var tasksTarget: SubagentsRequest?
    /// "Open" on a background graph workflow (card or tasks row) or a row of "Child chats": the id of that chat — shown only AFTER the sheet
    /// closes (`onDismiss`), otherwise the chat switch would replace the view under the still standing sheet.
    @State private var openAfterSheet: String?
    /// The agenda sheet (header button `chat-agenda`) — the agenda, read-only, and the child chats, `Chat/AgendaSheet.swift`.
    @State private var agendaSheet = false
    /// The board of the chat's tree (⋯ → "Board", also of an archived chat), `Chat/BoardSheet.swift`.
    @State private var boardSheet = false
    /// The timeline of this chat's project (header button `chat-timeline-button`, Chat/ProjectTimelineSheet.swift) — only with a project.
    @State private var timelineSheet = false
    /// The code map of this chat's project in the chat's instance (header button `chat-codemap`, Code/CodemapSheet.swift) — only with a project.
    @State private var codemapSheet = false
    // Cells of the UIKit list do NOT inherit SwiftUI's environment — so the effective colour scheme is read and handed to
    // the list as `overrideUserInterfaceStyle`, otherwise the rows would ignore the app's theme switch.
    @Environment(\.colorScheme) private var colorScheme
    /// Counts finished runs — the git button re-reads its state accordingly.
    @State private var runsFinished = 0
    /// Measured height of header plus strips — the stage insets the timeline at the top by that much, so it starts UNDER
    /// the bar instead of behind it (see ChatHeader).
    @State private var headerHeight: CGFloat = ChatHeaderMass.height
    /// With glass: this far the status bar and the shell's TopBar lie above the chat — it extends upward by that much so the
    /// timeline runs through to the screen edge (Kit/CbGlass.swift). Otherwise 0.
    @Environment(\.headerOverhang) private var headerOverhang
    /// "Archive" in the ⋯: the flow with a precheck AFTER the tap. The chat stays open and shows the archive bar — hence
    /// via the model, not via the list.
    @State private var archiveJob: ArchiveJob?
    /// Moving a child chat to another project takes it off the board of its tree.
    @State private var boardMove: BoardMoveAsk?

    /// `preset`: the values of a draft (`initialChat == nil`) — they go out with the first send.
    init(client: APIClient, workspace: Workspace, initialChat: Chat?, preset: NewChatDraft = NewChatDraft()) {
        _model = StateObject(wrappedValue: ChatViewModel(
            client: client,
            workspace: workspace,
            chat: initialChat,
            preset: preset,
            withDynWorkflows: true,
            onChanged: {},
            onCreated: { _ in }
        ))
    }

    var body: some View {
        // Header and strips lie ABOVE the timeline: it runs beneath them and shimmers through the glass; the stage insets it
        // by their measured height.
        ZStack(alignment: .top) {
            // Timeline AND composer live together on the stage (`ChatTimelineStage`, one UIKit tree): the composer floats
            // above the continuous timeline (as in the ChatGPT app) and hangs with its bottom edge by constraint on the
            // `keyboardLayoutGuide` — UIKit moves it in the SAME transaction as the keyboard itself. The timeline is not
            // lifted: the overlap travels as a top inset into the inverted list; rows in the visible window depend only on
            // frame and offset, so readers scrolled up stay still BY CONSTRUCTION.
            timeline
            VStack(spacing: 0) {
                // Under the shell's TopBar (only with glass, otherwise 0): nothing sits here, but the veil reaches up to its
                // top edge, and the measured height includes the overhang — the stage insets the timeline by the WHOLE head
                // zone.
                Color.clear.frame(height: headerOverhang)
                chatHeader
                // Running workflow — directly under the chat name, because it determines the whole chat. A coding chat keeps
                // its agenda.
                ChatMachineStrip(model: model, store: state.machines)
                ChatLimitStrip(model: model, machines: state.machines)
                ChatWorkflowStrip(model: model)
            }
            .modifier(ChatHeaderGlass())
            .onGeometryChange(for: CGFloat.self, of: { $0.size.height }) { headerHeight = $0 }
        }
        // The stage handles keyboard avoidance itself (constraint, see above). The shell removes the keyboard from the safe
        // area at the root for that (`chatManagesKeyboard` in AppShell): SwiftUI's automatic offset arrived in ONE step
        // (336 pt in one frame) and would act in addition to the constraint.
        .background(CbColor.ground)
        // Upward under the TopBar (only with glass): the negative padding enlarges the chat's frame UPWARD, the bottom edge
        // stays where it was — keyboard, island and stage floor keep computing against the same edge. The TopBar lies in
        // front (`zIndex` in the shell).
        .padding(.top, -headerOverhang)
        // NO `ignoresSafeArea(.keyboard)` of its own: the shell already removes the keyboard from the safe area at the root
        // (see `chatManagesKeyboard` in AppShell), and a second release here is not harmless but harmful — it detaches the
        // chat from the layout and lets it grow to the container edge. Measured: the bottom edge jumps from 792 to 840 on
        // opening the keyboard, 48 pt ABOVE the home bar. Those 48 pt cost the LazyVStack a new estimate of its total height
        // and thereby a 106 pt jump in the scroll offset — exactly what was visible as "the timeline moves when the
        // keyboard opens".
        // `chatMessageAction`/`chatTextSelectable` are NOT set on the body here: UIHostingConfiguration cells do not
        // inherit the chat's SwiftUI environment — both values are set per cell in the list (see `ChatTimelineList`).
        .fullScreenCover(item: $viewerImage) { item in
            ImageViewerScreen(image: item.image) { viewerImage = nil }
        }
        .fullScreenCover(item: $viewerVideo) { item in
            VideoViewerScreen(url: item.url) { viewerVideo = nil }
        }
        .sheet(item: $detailRequest) { request in
            ChatDetailSheet(request: request, model: model)
                .cbSheet(.small)
        }
        // A file from a link (Shell/ViewLinks.swift) — over ITS chat only.
        .sheet(item: Binding(
            get: { state.viewJump.flatMap { $0.chatId == model.chat.id ? $0 : nil } },
            set: { if $0 == nil { state.viewJump = nil } }
        )) { jump in
            ViewJumpSheet(jump: jump, client: model.client)
                .cbSheet(.whole)
        }
        .modifier(ChatMachines(model: model, store: state.machines))
        .sheet(item: $agentsSheet, onDismiss: openRememberedChat) { request in
            SubagentsSheet(model: model, initialSelection: request.selection, initialWf: request.wf, onOpenChat: { openAfterSheet = $0 })
                .cbSheet(.half)
        }
        .sheet(isPresented: $tasksSheet, onDismiss: {
            if let target = tasksTarget { tasksTarget = nil; agentsSheet = target } else { openRememberedChat() }
        }) {
            RunningTasksSheet(model: model, onOpen: { item in
                tasksTarget = SubagentsRequest(selection: model.blockIdOfAgent(item.reference))
                tasksSheet = false
            }, onOpenChat: { chatId in
                openAfterSheet = chatId
                tasksSheet = false
            })
            .cbSheet(.half)
        }
        .confirmationDialog(L("Message"), isPresented: $showingMessageActions, titleVisibility: .visible) {
            Button(L("Copy message")) {
                UIPasteboard.general.string = messageActionText
            }
            Button(L("Cancel"), role: .cancel) {}
        } message: {
            Text(messageActionText.prefix(160) + (messageActionText.count > 160 ? "…" : ""))
        }
        // Menu on the text marker. The selection rectangle arrives in window coordinates from the doubly mirrored cell
        // (convert accounts for both flips) — the overlay converts it back via its own global position.
        .overlay {
            // Show only if the selection is visible: while scrolling the tracker follows the position, out of view the menu
            // stays off, and `.gone` means the selection is gone (cell recycled or new selection).
            if let selection = textSelection, case .at(let rect) = selectionTracker.placement {
                ChatSelectionMenuOverlay(
                    selection: selection,
                    rect: rect,
                    // Archived has no "Reply": it would write into an input that is not there.
                    onAsk: model.archived ? nil : { askAboutSelection() },
                    onCopy: { copySelection() }
                )
            }
        }
        .onChange(of: selectionTracker.placement) { _, placement in
            if placement == .gone { textSelection = nil }
        }
        .sheet(isPresented: $showingSettings) {
            ChatSettingsSheet(model: model)
                .cbSheet(.whole)
        }
        .sheet(isPresented: $showingTeam) {
            ChatTeamSheet(chat: listed, projects: model.projects(in: state), client: model.client) { Task { await state.chatList?.load() } }
                .cbSheet(.whole)
        }
        .sheet(isPresented: $agendaSheet, onDismiss: openRememberedChat) {
            AgendaSheet(model: model, onOpenChat: { openAfterSheet = $0 })
                .cbSheet(.half)
        }
        .background { if let list = state.chatList, !model.isDraft { BoardReader(list: list, store: model.board, chat: model.chat) } }
        .sheet(isPresented: $boardSheet, onDismiss: openRememberedChat) {
            BoardSheet(model: model, onOpenChat: { openAfterSheet = $0 })
                .cbSheet(.half)
        }
        .sheet(isPresented: $timelineSheet) {
            if let client = state.client, let pid = timelineProjectId {
                ProjectTimelineSheet(client: client, projectId: pid,
                                     projectName: model.projects(in: state).first(where: { $0.id == pid })?.name ?? "",
                                     chatId: model.isDraft ? nil : model.chat.id,
                                     openAgenda: { DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) { agendaSheet = true } })
                    .cbSheet(.half, chatOperable: true)
            }
        }
        .sheet(isPresented: $codemapSheet) {
            if let client = state.client, let pid = timelineProjectId {
                CodemapSheet(client: client, workspaceId: model.chat.workspaceId, projectId: pid,
                             projectName: model.projects(in: state).first(where: { $0.id == pid })?.name ?? "",
                             chatInstance: model.chat.instance,
                             // FK2: "Take into the chat" puts the draft behind what the composer holds and closes the map
                             toChat: model.archived ? nil : { text in
                                 model.input = CodemapQuestions.appendDraft(model.input, text)
                                 codemapSheet = false
                             })
                    .cbSheet(.half, chatOperable: true)
            }
        }
        .sheet(isPresented: $showingGoal) {
            // Archived is read-only: the header button stays, the sheet has no save.
            GoalSheet(goal: $goalText, onlyRead: model.archived, paused: model.chat.goalPaused) {
                let fresh = goalText.trimmingCharacters(in: .whitespacesAndNewlines)
                // Unchanged ⇒ no PATCH: any write of `goal` lifts the pause on the server, and "Save" without a change would
                // otherwise silently resume a paused goal.
                guard fresh != model.chat.goal.trimmingCharacters(in: .whitespacesAndNewlines) else { return }
                try await model.setGoal(fresh)
            }
            .cbSheet(.whole)
        }
        .sheet(isPresented: $showingArtifacts) {
            ArtifactBrowserSheet(model: model)
                .cbSheet(.whole)
        }
        .sheet(item: $model.outputJump) { jump in
            ArtifactBrowserSheet(model: model, jump: jump)
                .cbSheet(.whole)
        }
        .sheet(item: $model.fileJump) { jump in
            if let place = model.answerPlace {
                AnswerFileSheet(client: model.client, place: place, jump: jump)
                    .cbSheet(.whole)
            }
        }
        .task(id: model.chat.id) { await model.loadOutputPaths() }
        .fileImporter(
            isPresented: $showingFiles,
            allowedContentTypes: [.data, .image, .pdf, .plainText, .sourceCode, .json],
            allowsMultipleSelection: true
        ) { result in
            switch result {
            case .success(let urls): model.attachFiles(urls)
            case .failure(let error): model.addError(error.localizedDescription)
            }
        }
        .alert(L("Rename chat"), isPresented: $showingRename) {
            TextField(L("Title"), text: $renameText)
            Button(L("Cancel"), role: .cancel) {}
            Button(L("Save")) {
                Task {
                    do {
                        try await model.rename(renameText)
                        await state.chatList?.load()
                    } catch {
                        model.error = error.localizedDescription
                    }
                }
            }
        }
        .archiveProcedure($archiveJob, client: model.client)
        .confirmationDialog(L("Delete chat?"), isPresented: $showingDelete, titleVisibility: .visible) {
            Button(L("Delete permanently"), role: .destructive) {
                Task { await deleteChat() }
            }
        } message: {
            Text(L("The history, attachments, and artifacts will be removed."))
        }
        .childDeleteQuestion($childDelete) { ask, choice in
            Task { await deleteChat(children: choice, asked: ask) }
        }
        .task {
            // A draft that is created on the first send stays open in THIS view and counts from then on as the open chat;
            // after the first message the list leads it — it reloads.
            let appState = state
            let draft = state.chatDraftIdentifier
            model.logins = vault.logins
            model.atCreation = { chat in appState.draftCreated(chat, from: draft) }
            model.afterFirstMessage = { _ in Task { await appState.chatList?.load() } }
            await model.start()
        }
        .onChange(of: state.accountsTick) { Task { await model.rereadProviders() } }
        // The jump "agent in chat" from outside (`AppState.openChat(_:agent:)`) — on appearing and on arrival.
        .task(id: state.agentJump?.id) { await agentJumpLead() }
        // From a notification to the card of the sign-in.
        .task(id: state.loginJump?.id) { await loginJumpLead() }
        // To the board of this chat, at one entry: from a notification, a card, a report, the line in the tasks sheet.
        .task(id: state.boardJump?.id) { await boardJumpLead() }
        .boardMoveQuestion($boardMove)
        .sheet(item: $model.loginSheet) { request in
            Group {
                switch request {
                case .answer(let card): LoginSheet(start: card, model: model, logins: vault.logins, atOnce: nil)
                case .save(let offer): LoginSaveSheet(offer: offer, logins: vault.logins)
                }
            }
            .environmentObject(vault)
            .environmentObject(session)
            .environmentObject(state)
            .cbSheet(.whole)
        }
        // Write the draft at once, otherwise only the model's 300 ms throttle carries it.
        .onDisappear { model.flushDraft(); model.leaveField(); model.leaveScreen() }
        // Run ended → the git state may have changed (the agent writes files). The task list is not
        // reloaded here: the coding agent reads it only.
        .onChange(of: model.busy) {
            // The chat stream is the most reliable source for THIS chat: on connecting it says whether a turn really runs.
            // The global list may be stale (slept event stream in the background) — here it is straightened out so chat list
            // and timeline do not claim contradictory things.
            if model.busy { state.runningChats.insert(model.chat.id) }
            else { state.runningChats.remove(model.chat.id) }
            if !model.busy {
                runsFinished += 1
            }
        }
        // The return from the background is handled by the model itself (`ChatViewModel.reconnect`): it reconnects the
        // stream, and its `connected` reconciles. Reloading the chat and restarting here replaced the open bubble mid-turn
        // (the not yet stored text was gone, the following deltas attached to the last stored row), and `start()` did
        // nothing because the old, often dead stream was still there.
    }

    /// The jump "agent in chat" (Chat/AgentJump.swift): if it applies to THIS chat, it waits until the timeline is loaded and
    /// the agent is in the list or the progress tree, then opens the subagent sheet with it — after the grace period
    /// without a hit, the sheet with the list. The request is consumed; an expired one is discarded silently — also if it
    /// was meant for ANOTHER chat: if its target chat never opened it would otherwise linger, and whoever opened that chat
    /// minutes later would get the agents sheet. The grace period counts from the loaded timeline and restarts after every
    /// reload (like `readySince` on the web).
    private func agentJumpLead() async {
        guard let jump = state.agentJump else { return }
        guard !jump.expired else { state.agentJump = nil; return }
        guard jump.chatId == model.chat.id else { return }
        var readySince: Date?
        while !Task.isCancelled, state.agentJump?.id == jump.id {
            if model.loadingLog {
                readySince = nil
                if jump.expired {
                    state.agentJump = nil
                    return
                }
            } else {
                if let target = model.agentJumpTarget(jump.agentId) {
                    state.agentJump = nil
                    agentsSheet = target
                    return
                }
                let since = readySince ?? Date()
                readySince = since
                if Date().timeIntervalSince(since) >= AgentJump.gracePeriod {
                    state.agentJump = nil
                    agentsSheet = SubagentsRequest(selection: "")
                    return
                }
            }
            try? await Task.sleep(nanoseconds: 250_000_000)
        }
    }

    /// To the newest open sign-in of THIS chat, once its history and the list of open ones are there. Nothing open any more: the chat alone.
    private func loginJumpLead() async {
        guard let jump = state.loginJump else { return }
        guard !jump.expired else { state.loginJump = nil; return }
        guard jump.chatId == model.chat.id else { return }
        while !Task.isCancelled, state.loginJump?.id == jump.id, !jump.expired {
            if !model.loadingLog, let card = model.newestOpenLogin, timelineHandle.scroll(to: "login-\(card.id)") { break }
            try? await Task.sleep(nanoseconds: 250_000_000)
        }
        if !Task.isCancelled, state.loginJump?.id == jump.id { state.loginJump = nil }
    }

    /// Opens the board, whose sheet then goes to the entry itself (`BoardSheet`). What is only read here makes room for it; a sheet somebody
    /// writes in does not, and the jump waits for it as long as it is valid.
    private func boardJumpLead() async {
        guard let jump = state.boardJump else { return }
        guard !jump.expired else { state.boardJump = nil; return }
        guard jump.chatId == model.chat.id else { return }
        while !Task.isCancelled, state.boardJump?.id == jump.id {
            if boardSheet { return }
            guard !jump.expired else { state.boardJump = nil; return }
            agendaSheet = false
            agentsSheet = nil
            tasksSheet = false
            detailRequest = nil
            timelineSheet = false
            codemapSheet = false
            showingArtifacts = false
            model.outputJump = nil
            model.fileJump = nil
            if !Self.somethingIsPresented { boardSheet = true; return }
            try? await Task.sleep(nanoseconds: 100_000_000)
        }
    }

    /// Also a sheet of the shell, and one that is on its way out: SwiftUI drops a second one presented meanwhile.
    private static var somethingIsPresented: Bool {
        UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.keyWindow }.contains { $0.rootViewController?.presentedViewController != nil }
    }

    /// The browser of the agent that waits, where a person can sign in by hand.
    private func openBrowser(of card: LoginCard) {
        Task {
            do {
                guard try await state.openBrowser(chatId: card.chatId, agentId: card.agentId ?? "") else {
                    return vault.logins.fail(card, L("The agent's browser is closed. Sign in here, or decline."))
                }
                vault.logins.went(card)
            } catch is CancellationError {
            } catch {
                vault.logins.fail(card, L("The agent's browser can't be reached right now. Try again in a moment."))
            }
        }
    }

    /// Project whose repository belongs to the open chat — an entered project takes precedence, otherwise the chat's
    /// project (so git also appears in the workspace view). Exactly the rule of the git sidebar in the desktop client.
    /// The project OF THE CHAT (not the entered one) — the timeline belongs to it.
    private var timelineProjectId: String? {
        guard let id = model.chat.projectId, !id.isEmpty else { return nil }
        return id
    }

    private var gitProjectId: String? {
        if let entered = state.enteredProject { return entered.id }
        guard let id = model.chat.projectId, !id.isEmpty else { return nil }
        return id
    }

    /// Name for it — shown in the empty state of the git view, so "no repository" names WHICH folder was checked.
    private var gitProjectName: String {
        if let entered = state.enteredProject { return entered.name }
        guard let id = model.chat.projectId else { return "" }
        return model.projects(in: state).first(where: { $0.id == id })?.name ?? ""
    }

    // ── Chat header ──
    private var chatHeader: some View {
        ChatHeader(title: model.chat.title) {
            // Left ONLY the way back. A ☰ button `ChatListButton` for the chat list used to sit beside it — the list still
            // opens with the swipe to the right.
            HeaderButton(systemImage: "chevron.left", label: L("Recent chats"), identifier: "chat-back") {
                state.showChatOverview()
            }
        } trailing: {
            // Git of the associated project (see ChatGitButton) — shows only if a repository really lives there. `id` binds
            // the button to the project: if the chat is moved it is rebuilt with the new folder. Also bound to the chat: the
            // view carries it (`?chat=`), in a copy chat it shows and changes the copy, never the main one. In the sheet one
            // also chooses main or another copy (Chat/ChatGitBar.swift); the choice applies per chat and survives the rebuild
            // via `id`.
            // The chat's instance: in every converted project, with "Create copy …"; in a draft it sits in the strip.
            if !model.isDraft && !model.archived {
                ChatInstanceChoice(model: model, machines: state.machines)
            }
            // On a machine git is its folder there, with a project or without; another project that was entered shows its own.
            if let client = state.client, let projectId = gitProjectId ?? (model.machineBase == nil ? nil : "") {
                ChatGitButton(
                    client: client,
                    projectId: projectId,
                    projectName: gitProjectName,
                    chatId: model.isDraft ? nil : model.chat.id,
                    binding: model.isDraft ? nil : model.chat.instance,
                    runsFinished: runsFinished,
                    instanceEvent: state.instanceEvents[projectId] ?? 0,
                    otherProject: projectId != (model.chat.projectId ?? "")
                )
                .id("\(projectId)|\(model.isDraft ? "" : model.chat.id)")
            }

            // The code map (read version: search, callers/callees, code) of the chat's project in the chat's instance — the web
            // offers it in the chat's tab bar. Without a project none, like the timeline.
            // There is no code map of a machine yet.
            if timelineProjectId != nil, model.machineBase == nil {
                HeaderButton(systemImage: "point.3.connected.trianglepath.dotted", label: L("Code map"), identifier: "chat-codemap") {
                    codemapSheet = true
                }
            }

            // The project timeline — the chat is the origin, not the scope; without a project none. Without a project the place stays empty — the bar knows that
            // already (git only with a repository, goal only with a goal). Identifier NOT "chat-timeline" (that was the menu
            // entry): the timeline carries it (`ChatTimelineStage`), and an always visible button of the same name would fall
            // into the UI tests' query.
            if timelineProjectId != nil {
                HeaderButton(systemImage: "clock.arrow.circlepath", label: L("Timeline"), identifier: "chat-timeline-button") {
                    timelineSheet = true
                }
            }

            // Subagents: the dot shows while one works. The button stays even without a subagent — a button that comes and
            // goes shifts the whole bar.
            if !model.isDraft {
                HeaderButton(
                    // "Background Tasks" with stacked layers instead of two people (web: `BackgroundTasksIcon` in
                    // ChatRightSidebar.tsx). The dot shows while a row of the list runs — computed from the SAME list the sheet
                    // shows (ChatViewModel+BackgroundTasks).
                    systemImage: "square.stack.3d.up",
                    label: L("Background tasks"),
                    identifier: "chat-agents",
                    point: model.backgroundRunning > 0
                ) {
                    agentsSheet = SubagentsRequest(selection: "")
                }
            }

            // Agenda: the plan the agent of this chat keeps — read-only. The button is always there (except in a draft, which
            // has no id yet), for the same reason as the agents button; the dot shows while a step is in progress, and
            // while something on the board of the tree waits for the person.
            if !model.isDraft {
                AgendaButton(store: model.board, inWork: model.agendaInWork) { agendaSheet = true }
            }

            // A PAUSED goal is muted like the other handles and says so — the accent says "a state is in effect" in the head
            // zone, and a resting goal is not in effect.
            if !model.chat.goal.isEmpty {
                HeaderButton(
                    systemImage: "scope",
                    label: model.chat.goalPaused ? L("Goal paused") : L("Active goal"),
                    identifier: "chat-goal",
                    accent: !model.chat.goalPaused
                ) {
                    goalText = model.chat.goal
                    showingGoal = true
                }
            }

            Menu {
                Button(L("Artifacts"), systemImage: "doc.on.doc") {
                    showingArtifacts = true
                    Task { await model.loadArtifacts() }
                }
                .disabled(model.isDraft)
                if BoardOffer.shown(graphChild: model.chat.instancePinned, noRoute: state.boardWithoutRoute) {
                    Button(L("Board"), systemImage: "note.text") { boardSheet = true }
                        .disabled(model.isDraft)
                        .accessibilityIdentifier("chat-board")
                }
                if model.archived {
                    archiveMenu
                } else {
                    activeMenu
                }
            } label: {
                HeaderSymbol(systemImage: "ellipsis")
            }
            .accessibilityIdentifier("chat-menu")
        }
    }

    /// The ⋯ of an ARCHIVED chat (read-only): artifacts and board above, otherwise only the way back and permanent deletion. Anything
    /// else would write — the server would reject it with 409.
    @ViewBuilder
    private var archiveMenu: some View {
        Button(L("Restore"), systemImage: "arrow.uturn.backward") {
            Task {
                do {
                    try await model.restore()
                    state.reportArchive([model.chat.id])
                } catch {
                    model.error = error.localizedDescription
                }
            }
        }
        Divider()
        Button(L("Delete permanently"), systemImage: "trash", role: .destructive) {
            askDelete()
        }
    }

    @ViewBuilder
    private var activeMenu: some View {
        Button(L("Chat settings"), systemImage: "slider.horizontal.3") {
            showingSettings = true
        }
        Button(L("Rename"), systemImage: "pencil") {
            renameText = model.chat.title
            showingRename = true
        }
        .disabled(model.isDraft)
        Button(
            model.chat.pinned ? L("Detach") : L("Pin"),
            systemImage: model.chat.pinned ? "pin.slash" : "pin"
        ) {
            Task {
                do {
                    try await model.togglePin()
                    await state.chatList?.load()
                } catch {
                    model.error = error.localizedDescription
                }
            }
        }
        .disabled(model.isDraft)
        Button(L("Goal"), systemImage: "scope") {
            goalText = model.chat.goal
            showingGoal = true
        }
        Button(L("Compact context"), systemImage: "arrow.down.right.and.arrow.up.left") {
            Task {
                do { try await model.compact() }
                catch { model.error = error.localizedDescription }
            }
        }
        .disabled(model.isDraft || model.busy || model.compacting || model.contextTokens == 0)
        AutocompactMenu(model: model)
            .disabled(model.isDraft)

        Menu(L("Move to project"), systemImage: "folder") {
            Button(L("Workspace")) {
                Task {
                    await move(to: nil)
                }
            }
            // The live project list (`ChatViewModel.projects(in:)`): a just created project is in it without reopening.
            ForEach(model.projects(in: state)) { project in
                Button(project.name) {
                    Task {
                        await move(to: project.id)
                    }
                }
            }
        }
        .disabled(model.isDraft)

        Button(L("Fork chat"), systemImage: "arrow.triangle.branch") {
            Task {
                do {
                    let child = try await model.fork()
                    await state.chatList?.load()
                    state.openChat(child.id)
                } catch {
                    model.error = error.localizedDescription
                }
            }
        }
        .disabled(model.isDraft)
        teamMenu
        Divider()
        // Archive: the precheck comes AFTER the tap — a run, a question, a queue then say why not.
        Button(L("Archive"), systemImage: "archivebox") {
            let id = model.chat.id
            archiveJob = ArchiveJob(target: .chat(id: id, title: model.chat.title), board: boardChat) { dismiss in
                try await model.archive(dismissQuestion: dismiss)
                state.reportArchive([id])
            }
        }
        .disabled(model.isDraft)
        Button(L("Delete"), systemImage: "trash", role: .destructive) {
            askDelete()
        }
        .disabled(model.isDraft || model.busy)
    }

    /// The chat as the list has it: who its parent is changes there with the event, and only the list carries the scheduled job.
    private var listed: Chat { state.chatList?.chats.first { $0.id == model.chat.id } ?? model.chat }

    /// Not for the chat of a scheduled job and the child chat of a workflow (a parent, but no wake mode).
    @ViewBuilder
    private var teamMenu: some View {
        let chat = listed
        if chat.job == nil, chat.wakeMode != nil || (chat.parentChatId ?? "").isEmpty {
            Button(chat.wakeMode == nil ? L("Add to a team…") : L("Change the team…"), systemImage: "person.2") { showingTeam = true }
                .disabled(model.isDraft)
                .accessibilityIdentifier("chat-team")
        }
        if chat.wakeMode != nil {
            Button(L("Take out of the team"), systemImage: "person.2.slash") {
                Task {
                    do { try await ChatTeamSheet.send(ChatTeamChange(parentId: nil), chat.id, model.client) } catch { model.addError(error.localizedDescription) }
                    await state.chatList?.load()
                }
            }
            .accessibilityIdentifier("chat-team-out")
        }
    }

    private func move(to projectId: String?) async {
        var chat = model.chat
        chat.board = boardChat != nil
        await BoardMoveAsk.move(chat, stays: projectId == model.chat.projectId, model.client, ask: $boardMove) {
            do { try await model.move(to: projectId) } catch { model.addError(error.localizedDescription) }
            await state.chatList?.load()
        }
    }

    /// For the questions before archiving, deleting and moving; `nil` = its tree has no board.
    private var boardChat: BoardChat? { state.hasBoard(model.chat) ? BoardChat(withBoard: model.chat) : nil }

    /// Deleting asks: a chat with child chats the list knows asks at once whether they go too or move up one level (as the
    /// overview); any other asks plainly, and a 409 HAS_CHILDREN asks again with the server's number.
    private func askDelete() {
        if let boardChat {
            let below = state.chatList.map { !ChatTree.descendants($0.chats, of: boardChat.id).isEmpty } ?? false
            Task {
                if let ask = await ChildDeleteAsk.about(boardChat, children: below, model.client) { childDelete = ask } else { askPlainly() }
            }
        } else {
            askPlainly()
        }
    }

    private func askPlainly() {
        if let list = state.chatList, !ChatTree.descendants(list.chats, of: model.chat.id).isEmpty {
            childDelete = ChildDeleteAsk(id: model.chat.id, title: model.chat.title, count: nil)
        } else {
            showingDelete = true
        }
    }

    /// The shared delete flow (`ChatDelete`), then the list settles as in the overview and the screen closes.
    private func deleteChat(children: ChildrenChoice? = nil, asked: ChildDeleteAsk? = nil) async {
        let id = model.chat.id
        let below = state.chatList.map { ChatTree.descendants($0.chats, of: id) } ?? []
        do {
            if case .askChildren(let n) = try await model.delete(children: children) {
                childDelete = ChildDeleteAsk(id: id, title: model.chat.title, count: n, after: asked)
                return
            }
        } catch {
            model.error = error.localizedDescription
            return
        }
        await ChatDelete.settle(id, below: below, children: children, list: state.chatList, state: state)
        state.showChatOverview()
    }

    /// No message yet, nothing loading, nothing running, not archived: the free area carries the greeting.
    private var isEmptyChat: Bool {
        model.timeline.isEmpty && !model.busy && !model.loadingLog && !model.archived
    }

    /// The greeting of the empty chat (like the ChatGPT start page) — centred in the space between header and island. The
    /// island stays at the bottom; the shell does not take the keyboard, so the greeting moves up with it itself
    /// (`keyboardHeight`). It lies BEHIND the stage and takes no taps; the project choice is a row in the composer's strip
    /// stack.
    ///
    /// Like the start page of the Claude app: the mark above the greeting (like the star there), turning through its shapes; the greeting one step muted, in the system font (`cbTitle(.greeting)`). The
    /// identifier sits on the TEXT (the test looks for `staticTexts["chat-empty-greeting"]`) — on the stack it would
    /// override the children.
    private var emptyGreeting: some View {
        VStack(spacing: 14) {
            WorkMark(moves: true, once: true).frame(width: 64, height: 64)
            Text(ChatComposer.greeting())
                .cbTitle(.greeting)
                .foregroundStyle(CbColor.textSecondary)
                .multilineTextAlignment(.center)
                .accessibilityIdentifier("chat-empty-greeting")
        }
            .padding(.horizontal, 24)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .padding(.top, headerHeight)
            // Roughly the height of the island including drag zone and stack — it need not be exact, only never below.
            .padding(.bottom, max(keyboardHeight, 34) + 150)
            .allowsHitTesting(false)
            .animation(.easeOut(duration: 0.25), value: keyboardHeight)
    }

    // ── Timeline ──
    //
    // The timeline is an INVERTED UIKit list (`ChatTimelineList`, UICollectionView in a UIViewRepresentable) — as in
    // classic messengers: collection and cells are each mirrored once (doubly mirrored = upright), element 0 sits at offset
    // 0, and that IS the newest message, directly above the composer.
    //
    // Why UIKit instead of ScrollView/LazyVStack: "stand at the end" there presupposed the total height, which a
    // `LazyVStack` does not know — it estimates the height of rows not yet built. Measured on a timeline of a real 32,484
    // pt: first 39,280, standing at the top 72,875, while the keyboard opened temporarily 180,849. Every pull to the
    // estimated edge built other rows and produced the next estimate — a feedback loop that made the timeline visibly jump
    // and, in an unlucky case, ended BEHIND the content (black screen).
    //
    // The inverted UICollectionView NEVER needs the total height: everything not yet measured lies above the visible
    // window in the history, between reader and newest message every row is already exactly measured. Offset 0 is fixed
    // without any estimate — neither opening nor the growing answer in the stream nor the keyboard needs a follow-up. The
    // composer deliberately sits IN the layout (no `safeAreaInset`): the timeline ends at its top edge, and when the
    // keyboard shrinks the space, offset 0 simply stays offset 0.
    private var timeline: some View {
        ZStack {
            if model.loadingLog && model.timeline.isEmpty {
                ChatLoadingSkeleton()
                    .padding(.top, headerHeight)
                    .transition(.opacity)
            } else if isEmptyChat {
                emptyGreeting
                    .transition(.opacity)
            }

            ChatTimelineStage(
                rows: timelineRows,
                handle: timelineHandle,
                colorScheme: colorScheme,
                // On first load only the LIST stays invisible (skeleton behind it), the composer on the stage is visible.
                listHidden: model.loadingLog && model.timeline.isEmpty,
                awayFromLatest: $awayFromLatest,
                showingFiles: $showingFiles,
                showingSettings: $showingSettings,
                chatId: model.chat.id,
                model: model,
                state: state,
                loadAttachment: model.attachmentData,
                // Selection in a question card (cbase_ask).
                onAnswerAsk: { requestId, answers in
                    model.answerAsk(requestId: requestId, answers: answers)
                },
                onDecidePermission: { request, allow, reason, remember in
                    Task { await model.decidePermission(request, allow: allow, reason: reason, remember: remember) }
                },
                onShowPermission: { request in
                    Task { await model.showPermission(request) }
                },
                onDecideApproval: { requestId, allow, reason, input in
                    Task { await model.decideApproval(requestId: requestId, allow: allow, reason: reason, updatedInput: input) }
                },
                onOpenBrowser: openBrowser,
                onMessageAction: { text in
                    messageActionText = text
                    showingMessageActions = true
                },
                onTextHighlight: { selection in
                    textSelection = selection
                },
                onViewImage: { image in
                    viewerImage = ViewerImage(image: image)
                },
                onPlayVideo: { url in
                    viewerVideo = ViewerVideo(url: url)
                },
                onShowDetail: { request in
                    detailRequest = request
                },
                onShowAgents: { blockId in
                    agentsSheet = SubagentsRequest(selection: blockId)
                },
                onShowTasks: { tasksSheet = true },
                topInset: headerHeight
            )
            // An own message brings the reader back to the end — offset 0, exactly.
            .onChange(of: model.timeline.map(\.id)) { oldIDs, newIDs in
                guard newIDs.count > oldIDs.count, model.timeline.last?.role == .user else { return }
                timelineHandle.scrollToLatest()
            }
        }
        .animation(.easeInOut(duration: 0.28), value: model.loadingLog)
        // Only for the greeting of the empty chat (`emptyGreeting`) — on the stack, not on the greeting: it also arises with the
        // keyboard already open.
        .onReceive(NotificationCenter.default.publisher(for: UIResponder.keyboardWillChangeFrameNotification)) { note in
            guard let end = note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect,
                  let window = UIApplication.shared.connectedScenes
                    .compactMap({ ($0 as? UIWindowScene)?.keyWindow }).first
            else { return }
            keyboardHeight = max(0, window.bounds.maxY - end.minY)
        }
    }

    /// Close the menu: remove the highlight in the text, then dismantle the overlay.
    private func dismissTextSelection() {
        textSelection?.clear()
        textSelection = nil
    }

    /// "Copy" on the marker: ONLY the selected excerpt into the clipboard.
    private func copySelection() {
        guard let selection = textSelection else { return }
        UIPasteboard.general.string = selection.text
        UIImpactFeedbackGenerator(style: .light).impactOccurred()
        dismissTextSelection()
    }

    /// Shows the remembered child chat of a graph workflow — WITH composer; an unlisted chat arrives by id
    /// (`SelectedChatHost.fetchPerId`).
    private func openRememberedChat() {
        guard let id = openAfterSheet else { return }
        openAfterSheet = nil
        state.openChat(id)
    }

    /// "Reply" on the marker: put the selection as a quote above the composer (`ChatViewModel.quotes`, card and mark in the
    /// island) and open the keyboard — the user types the reply into the field; the same goes out (`ChatViewModel+Quotes.swift`).
    private func askAboutSelection() {
        guard let selection = textSelection, !model.archived else { return }
        model.attachQuote(selection.text)
        dismissTextSelection()
        ChatInputTextView.focusCurrent()
    }

    /// Rows of the list. Element 0 appears at the BOTTOM at the composer, then it goes upward: approval cards, run
    /// indicator, timeline (newest first), errors.
    private var timelineRows: [ChatTimelineRowKind] {
        var rows: [ChatTimelineRowKind] = []
        for request in model.visibleRequests.reversed() {
            rows.append(.permission(request))
        }
        // The run indicator stands while the run runs — INDEPENDENT of whether text is streaming right now. It used to
        // hang on `!streamingText`, and that flag flips constantly in a real run: text → true (row gone), tool call → false
        // (row there), text → true (row gone). Every flip inserts a row at the bottom or removes it, so it shifts everything
        // above by its height plus row spacing (measured 41 pt) — visible as "suddenly extremely much space under the user
        // message, and it flickers back and forth". As a resting row above the composer it says the right thing anyway: the
        // run runs.
        //
        // In the WAITING phase (and after the turn while something runs in the background) the work rests: the row then
        // shows only [mark] [pill "N running tasks"] — the pill says what is waited for. Whether work runs lives ONCE in
        // `HistoryState`, which parts in `RunningTasks` (both bound to the web).
        let runningTasks = model.runningTasks
        if !RunningTasks.rowsParts(running: HistoryState.runRowVisible(busy: model.busy, waiting: model.waiting), time: model.runStartedAt != nil, tasks: runningTasks.item.count).isEmpty {
            rows.append(.run(ChatRunRowState(
                waiting: false,
                monitors: model.waitMonitors,
                agents: model.waitAgents,
                tasks: model.waitTasks,
                wakeupAt: model.waitWakeupAt,
                startedAt: model.runStartedAt,
                inputTokens: model.inputTokens,
                outputTokens: model.outputTokens,
                running: HistoryState.runRowVisible(busy: model.busy, waiting: model.waiting),
                runningTasks: runningTasks
            )))
        }
        // A sign-in that waits and stands in no loaded row: here at the end, where somebody sees it.
        rows += model.loginsOutside.reversed().map { .item($0) }
        // Rows without content are skipped — a cell without height still costs the row spacing on both sides (see
        // `rendersContent`).
        let visible = model.timeline.filter { item in
            guard item.rendersContent else { return false }
            // Do not show an OPEN coding approval that currently stands as a transient card at the composer a second time in
            // the timeline. After a restart (no transient card any more) the timeline card is the place to decide.
            if let f = item.approval, f.open, f.ruling == nil,
               model.permissionRequests.contains(where: { $0.requestId == f.requestId }) { return false }
            return true
        }
        // The day separator (Chat/DaySeparator.swift) above the first visible row of a calendar day — computed over the LOADED
        // rows; if older ones are still on the server (`logOlder`), the first loaded one gets none. In the inverted list it
        // stands BEHIND its row (= above it); its identifier hangs on it ("day-<row id>").
        let days = DaySeparator.markers(visible.map(\.at), olderBeforehand: model.logOlder, now: Date().timeIntervalSince1970 * 1000)
        for (index, item) in visible.enumerated().reversed() {
            rows.append(.item(item))
            if let day = days[index] { rows.append(.day(day, before: item.id)) }
        }
        if !model.error.isEmpty {
            rows.append(.error(model.error))
        }
        return rows
    }

}

/// Root of the hosted composer tree on the stage (see `ChatStageController`). The tree is deliberately cut TIGHT around
/// padding + island: the hosting view swallows touches even in EMPTY places (neither `hitTest → nil` nor
/// `allowsHitTesting(false)` pass a drag through to the collection). Every additional surface here would be a dead band
/// in which the timeline neither scrolls nor gets taps. The jump arrow therefore lives in a SEPARATE, tightly cut
/// mini-hosting on the stage (`ChatStageController.arrowHost`) — it too moves there by constraint, in sync with the
/// keyboard.
struct ChatComposerRoot: View {
    @ObservedObject var model: ChatViewModel
    let state: AppState
    @Binding var showingFiles: Bool
    @Binding var showingSettings: Bool

    var body: some View {
        ChatComposer(model: model, showingFiles: $showingFiles, showingSettings: $showingSettings)
            .environmentObject(state)
            // Hosted: does not inherit the root's tint — the accent therefore arrives here.
            .cbAccent()
            // Anchored at the BOTTOM: if the hosting frame lags an animated content height by one frame, the input row still
            // stays on the bottom edge — the overhang then lies at the top in the transparent drag zone. Without the anchor
            // the content would sit centred in the deviating frame (measured: exactly half a stroke, 84.5 pt deflection of
            // the input row).
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottom)
    }
}

/// The floating arrow to the chat end — mini-hosting of its own on the stage, cut tight around the button so the area
/// beside it belongs to the timeline (see `ChatComposerRoot`). The padding around it keeps the distance to the composer's
/// top edge.
///
/// Form: a circle in the stage's ground colour (`CbColor.ground`) with a fine ring, arrow with a shaft in primary text, no
/// shadow — as on the web (`ChatStage.tsx`).
struct ChatArrowOverlay: View {
    let away: Bool
    let handle: ChatTimelineHandle

    var body: some View {
        Button {
            handle.scrollToLatest()
        } label: {
            Image(systemName: "arrow.down")
                .font(.symbol(15, weight: .medium))
                .foregroundStyle(CbColor.text)
                .frame(width: 34, height: 34)
                // With glass a glass circle above the timeline, otherwise opaque with an edge.
                .cbGlass(Circle(), interactive: true) {
                    Circle().fill(CbColor.ground)
                        .overlay(Circle().strokeBorder(CbColor.text.opacity(0.2), lineWidth: 1))
                }
        }
        .accessibilityIdentifier("jump-to-latest")
        .accessibilityLabel(Text(L("Jump to latest")))
        .padding(.horizontal, 12)
        .padding(.top, 12)
        .padding(.bottom, 10)
        .opacity(away ? 1 : 0)
        .scaleEffect(away ? 1 : 0.6)
        .allowsHitTesting(away)
        .animation(.spring(duration: 0.25), value: away)
    }
}
