import Foundation
import SwiftUI

// Global state of the mobile shell: home tabs (workspaces/apps/profile), active workspace, entered project, chosen category
// and the two drawers. The left drawer is category-specific, so the long-lived pane models (chat list, terminals, code,
// browser) live here so that drawer and content area always see the same instance.

// Three tabs: Coding · Apps · Profile. A remembered legacy raw value under `cbase.mobile.tab` no longer yields a `HomeTab` and
// falls back to the default in `restorePersisted`.
enum HomeTab: String, CaseIterable, Identifiable, Sendable {
    case workspaces
    case apps
    case profile

    var id: String { rawValue }

    // Labels as on the desktop: the implementation and coding agents run under the first tab, hence "Coding". The rawValue
    // `workspaces` stays: it is baked into stored states and into the accessibility identifiers of the UI tests.
    var displayLabel: String {
        switch self {
        case .workspaces: return "Coding"
        case .apps: return "Apps"
        case .profile: return "Profile"
        }
    }
}

enum WorkspaceCategory: String, CaseIterable, Identifiable, Sendable {
    case chats
    // The scheduled jobs directly after the chats; the same position as `scheduled` in web/src/lib/coding-tabs.ts (Code/ScheduledPane.swift).
    case scheduled
    case agents
    case workflows
    case projects
    case mcp
    case context
    case vars
    // Directly after the credentials; the same position as `skills` in web/src/lib/coding-tabs.ts.
    case skills
    case code
    case terminal
    case browser

    var id: String { rawValue }

    /// The raw value of the former standalone category "Dynamic workflows". It is now the kind "Dynamic" under "Workflows"
    /// (`WorkflowKind`); a stored `cbase.mobile.cat:<ws>` with this value leads to `.workflows` + `.dynamisch` in `AppState.enter`
    /// instead of silently to `.chats`. Deliberately placed AFTER `var id`: web/test/coding-tab.test.mjs reads the cases up to there.
    static let legacyDynworkflows = "dynworkflows"

    var displayLabel: String {
        switch self {
        case .chats: return "Chats"
        case .scheduled: return "Scheduled"
        case .agents: return "Agents"
        case .workflows: return "Workflows"
        case .projects: return "Projects"
        case .mcp: return "MCP"
        case .context: return "Context"
        case .vars: return "Credentials"
        case .skills: return "Skills"
        case .code: return "Files"
        case .terminal: return "Terminal"
        case .browser: return "Browser"
        }
    }

    /// A short clause per category; it appears in the overview of the Coding tab under the name. Short enough for one line; each
    /// page carries the detailed explanation in its own subtitle.
    var clause: String {
        switch self {
        case .chats: return "Work with the coding agents"
        case .scheduled: return "Tasks that message their chat at set times"
        case .agents: return "Your own subagents with role and model"
        case .workflows: return "Flows as a graph or as a saved script"
        case .projects: return "The projects of this workspace and their services"
        case .mcp: return "External tool servers for the agents"
        case .context: return "Dumpster and memory — what the agents know"
        case .vars: return "Access data and variables, kept sealed"
        case .skills: return "Instructions the agents load when needed"
        case .code: return "Files, search, git, problems and debug"
        case .terminal: return "Shell sessions in the workspace"
        case .browser: return "Your browser — and the agents' to watch"
        }
    }

    var symbol: String {
        switch self {
        case .chats: return "bubble.left.and.bubble.right"
        case .scheduled: return "clock"
        case .agents: return "person.2"
        case .workflows: return "arrow.triangle.branch"
        case .projects: return "folder"
        case .mcp: return "puzzlepiece.extension"
        case .context: return "tray.full"
        case .vars: return "key"
        case .skills: return "wand.and.stars"
        case .code: return "doc.text"
        case .terminal: return "terminal"
        case .browser: return "globe"
        }
    }

    /// Categories with a tool character of their own are set apart in the list.
    var isTool: Bool {
        switch self {
        case .code, .terminal, .browser: return true
        default: return false
        }
    }
}

enum ContextSubView: String, CaseIterable, Sendable {
    case dumpster
    case memory

    var displayLabel: String { self == .dumpster ? "Dumpster" : "Memory" }
}

enum CodeSubView: String, CaseIterable, Sendable {
    case files
    case search
    case git
    case problems
    case debug

    var displayLabel: String {
        switch self {
        case .files: return "Files"
        case .search: return "Search"
        case .git: return "Git"
        case .problems: return "Problems"
        case .debug: return "Debug"
        }
    }

    var symbol: String {
        switch self {
        case .files: return "folder"
        case .search: return "magnifyingglass"
        case .git: return "arrow.triangle.branch"
        case .problems: return "checkmark.seal"
        case .debug: return "ladybug"
        }
    }
}

/// The two kinds of the category "Workflows": the graph workflows and the library of dynamic workflows. The same values in the
/// same order as `WORKFLOW_KINDS` on the web (web/src/lib/coding-tabs.ts, bound by web/test/coding-tab.test.mjs).
enum WorkflowKind: String, CaseIterable, Sendable {
    case graph
    case dynamic
}

/// The kinds of the category "Agents": the subagents, the outer loop and the instructions for agents. The same values in the same
/// order as `AGENT_KINDS` on the web (web/src/lib/coding-tabs.ts).
enum AgentKind: String, CaseIterable, Sendable {
    case subagents
    case outerloop
    case instructions
}

/// The kinds of the category "Credentials": the values agents may read, and the logins of the vault that count here. The same values in the same order as
/// `VARS_KINDS` on the web (web/src/lib/coding-tabs.ts).
enum VarsKind: String, CaseIterable, Sendable {
    case values
    case logins
}

enum ItemsSection: String, CaseIterable, Sendable {
    case own
    case adopt

    var displayLabel: String { self == .own ? "Own" : "Adopt" }
}

enum VarsFilter: String, CaseIterable, Sendable {
    case all
    case secret
    case variable
    case link
    case freeText

    var displayLabel: String {
        switch self {
        case .all: return "All"
        case .secret: return "Secrets"
        case .variable: return "Variables"
        case .link: return "Links"
        case .freeText: return "Free text"
        }
    }
}

/// Sort order of the chat list (overview and left drawer share it).
enum ChatSort: String, CaseIterable, Identifiable, Sendable {
    case newest
    case oldest
    case title
    /// Grouped by project (workspace chats first), newest on top within each.
    case project

    var id: String { rawValue }

    var displayLabel: String {
        switch self {
        case .newest: return "Newest first"
        case .oldest: return "Oldest first"
        case .title: return "Title A–Z"
        case .project: return "By project"
        }
    }

    var symbol: String {
        switch self {
        case .newest: return "arrow.down"
        case .oldest: return "arrow.up"
        case .title: return "textformat.abc"
        case .project: return "folder"
        }
    }
}

/// The sections of the profile page; only the account.
enum ProfileSubView: String, CaseIterable, Sendable {
    case account

    var displayLabel: String { "Account" }
}

struct EnteredProject: Equatable, Hashable, Sendable {
    let id: String
    let name: String
}

/// Open state of the two drawers, deliberately a tiny object of its own.
///
/// It used to be `@Published` in `AppState`. Because half the app observes `AppState`, SwiftUI re-evaluated the whole view tree
/// when a swipe was released, exactly when the spring started. That was the stutter when the thumb lifted. Now only the shell
/// listens (`DrawerFlagWatcher`); the write sites stay unchanged because `AppState.leftOpen`/`rightOpen` forward to this.
@MainActor
final class DrawerFlags: ObservableObject {
    @Published var left = false
    @Published var right = false

    /// Sides that close WITHOUT travel the next time they close; set only for an OPEN side, i.e. exactly when the shell's observer is
    /// about to report a close, and consumed there (`takeWithoutTravel`). Not published: nobody draws afterwards, the shell asks at
    /// the moment of closing.
    private var withoutTravel: Set<DrawerSide> = []

    /// Closes both sides without travel; `true` if one was open.
    func closeWithoutTravel() -> Bool {
        let wasOpen = left || right
        if left { withoutTravel.insert(.left); left = false }
        if right { withoutTravel.insert(.right); right = false }
        return wasOpen
    }

    /// Whether THIS close happens without travel; the marker applies exactly once.
    func takeWithoutTravel(_ page: DrawerSide) -> Bool {
        withoutTravel.remove(page) != nil
    }
}

@MainActor
final class AppState: ObservableObject {
    // ── Navigation ──
    @Published var tab: HomeTab = .workspaces
    @Published var category: WorkspaceCategory = .chats
    let drawers = DrawerFlags()
    /// Not published; see `DrawerFlags`.
    var leftOpen: Bool {
        get { drawers.left }
        set { drawers.left = newValue }
    }
    var rightOpen: Bool {
        get { drawers.right }
        set { drawers.right = newValue }
    }
    /// Counter for fading in the content: every step fades the page below the header into `CbFade.content` (`AppShell`,
    /// `.cbFadeIn(bei:)`). Incremented in the SAME step as the view change, so the new content is already at opacity 0 in the first
    /// frame instead of flashing in fully once.
    @Published private(set) var fadeIn = 0
    @Published var showSettings = false
    /// Where the settings jump to when opened: "<page>" or "<page>:<subpage>", e.g. "usage:claude" from a ring in the header.
    /// `SettingsView` reads it once and clears it; `nil` = the list. Set BEFORE `showSettings = true` (`openSettings`).
    @Published var settingsJump: String?
    @Published var showNotifications = false
    // ── Scope ──
    @Published var workspaces: [Workspace] = []
    @Published var activeWorkspaceId: String?
    @Published var enteredProject: EnteredProject?
    @Published var overview: WorkspaceOverview?
    @Published private(set) var overviewLoad = FirstLoad()
    @Published var loadingWorkspaces = true
    @Published var workspaceError = ""
    /// Whose settings are open (Shell/WorkspaceSettings.swift). They keep THEIR workspace, also while it goes and another one opens behind them.
    @Published var workspaceSettings: Workspace?
    private var workspaceSettingsNext: Workspace?
    /// Deleted while this session ran, by whomever. An id is never given twice.
    @Published private(set) var deletedWorkspaces: Set<String> = []
    @Published var workspaceNotice: WorkspaceNotice?

    // ── Sub-views of the left drawer ──
    @Published var contextSub: ContextSubView = .memory
    @Published var codeSub: CodeSubView = .files
    @Published var profileSub: ProfileSubView = .account
    /// The Coding tab starts at an OVERVIEW of its categories: a tap on the tab always leads there, and a category is opened from it
    /// (or via the right drawer, which shortens the way). The marker is PERSISTED (`persistScope`): whoever leaves the app in the
    /// middle of a terminal returns there, and whoever leaves it on the overview does too. Without a stored state (fresh install)
    /// the tab starts at the overview.
    @Published var showingCodingOverview = true
    @Published var appsSelectedProject: String?
    /// Own items vs. takeover of workspace items (agents/skills/MCP/credentials in the project).
    @Published var itemsSection: ItemsSection = .own
    /// The kind of the category "Workflows" (segment bar `Workflows/WorkflowKindBar.swift`), remembered per workspace like the
    /// category itself (`cbase.mobile.wfart:<ws>`, read in `enter`); like `cbase-wf-kind:<ws>` on the web.
    @Published var workflowKind: WorkflowKind = .graph {
        didSet {
            if let id = activeWorkspaceId { defaults.set(workflowKind.rawValue, forKey: "cbase.mobile.wfart:\(id)") }
        }
    }
    /// The kind of the category "Agents" (segment bar `Code/AgentKindBar.swift`), remembered per workspace like the workflow kind
    /// (`cbase.mobile.agentenart:<ws>`, read in `enter`); like `cbase-agents-kind:<ws>` on the web.
    @Published var agentKind: AgentKind = .subagents {
        didSet {
            if let id = activeWorkspaceId { defaults.set(agentKind.rawValue, forKey: "cbase.mobile.agentenart:\(id)") }
        }
    }
    /// The kind of the category "Credentials" (segment bar `Code/VarsKindBar.swift`), remembered per workspace (`cbase.mobile.varskind:<ws>`); like
    /// `cbase-vars-kind:<ws>` on the web.
    @Published var varsKind: VarsKind = .values {
        didSet {
            if let id = activeWorkspaceId { defaults.set(varsKind.rawValue, forKey: "cbase.mobile.varskind:\(id)") }
        }
    }
    /// Only for the values.
    @Published var varsFilter: VarsFilter = .all
    @Published var contextCategory: String?
    /// Categories of the project context (reported by the ProjectContextPane, for the drawer).
    /// `nil` = not read; the context page says why.
    @Published var projectContextCounts: [ContextCategory]?
    @Published var projectsSelected: String?

    // ── Chat selection ──
    /// The chosen chat. It stays chosen while the person is elsewhere in the app; whether they see it is `chatOnScreen`.
    @Published var selectedChatId: String?
    /// Overview page instead of an open chat (when entering a workspace).
    @Published var showingChatOverview = true

    // ── Chat list: sort order, search ──
    // The sort order survives an app restart (the user sets it once); the search is deliberately transient. Both views (overview +
    // left drawer) work on THIS state so they never show different things. There is no project filter to switch on: in an entered
    // project ONLY its chats and folders appear; `visibleChats`/`visibleFolders` depend solely on `enteredProject`.
    @Published var chatSort: ChatSort = .newest {
        didSet { defaults.set(chatSort.rawValue, forKey: "cbase.mobile.chats.sort") }
    }
    @Published var chatSearch = ""
    /// Expanded chat folders. Folder identifiers are globally unique, so one shared key suffices for all workspaces. Structure should
    /// not have to be expanded again at every start.
    @Published var openChatFolders: Set<String> = [] {
        didSet { defaults.set(Array(openChatFolders), forKey: "cbase.mobile.chats.open-folders") }
    }
    /// Collapsed parents of child chats (`Chat/ChatTree.swift`): remembered per chat on this device, default expanded. Chat
    /// identifiers are globally unique, so one key serves every workspace.
    @Published var collapsedChats: Set<String> = [] {
        didSet { defaults.set(Array(collapsedChats), forKey: "cbase.mobile.chats.collapsed-parents") }
    }
    /// The values of the open draft (project, folder, model, level, instance): what the "New chat" entry chose. Deliberately
    /// transient; they apply only to the draft that is open right now. `nil` means no entry chose (app start, after opening a chat);
    /// `draftDefault` with the entered project then applies.
    @Published private(set) var chatDraft: NewChatDraft?
    /// The identifier of the draft view (`ChatHost`): it changes when an entry opens a DIFFERENT draft or the open one is already
    /// created; the model takes the values only in `init`. The same still-empty draft keeps it (local attachments stay).
    @Published private(set) var chatDraftIdentifier = UUID()
    /// The chat the open draft was created as on first send. The draft view keeps holding it (the list shows it only from the first
    /// message) and `selectedChatId` points to it (marking in the list, no banner for the open chat). If the view is rebuilt
    /// (category switched and back), it opens it as a chat instead of an empty draft.
    @Published private(set) var createdDraft: Chat?

    // ── Live state (global SSE stream) ──
    @Published var runningChats: Set<String> = []
    /// Chats with an open dynamic workflow, the runIds per chat: the workflow runs outside the turn, `runningChats` does not know it,
    /// yet the chat list's hexagon spins. Twin of web/src/lib/workflow-chats.ts (guard web/test/workflow-chats.test.mjs): initial
    /// state `dynWorkflows`, then the event `dyn_workflow` with `open`.
    @Published var workflowChats: [String: Set<String>] = [:]
    @Published var unreadChats: Set<String> = []
    @Published var unreadNotifications = 0
    /// Is the chat working: a turn is running OR a dynamic workflow is open? (Web: `chatWorking` in lib/workflow-chats.ts)
    func chatWorking(_ id: String) -> Bool { runningChats.contains(id) || workflowChats[id] != nil }

    /// The connected machines (Models/MachinesStore.swift): one reading for the settings, the chats and the lists.
    let machines = MachinesStore()

    // ── Long-lived pane models ──
    @Published private(set) var chatList: WorkspaceChatsViewModel?
    /// Event `outer_loop` (a run of an outer loop agent changes state): the list, the runs and the chat info hang on this counter
    /// and reload, without a polling interval.
    @Published private(set) var outerLoopTick = 0
    /// Counts what happened to the accounts of the providers: open pages read them again (`AccountsModel`).
    @Published private(set) var accountsTick = 0
    /// Event `instructions` `{ workspaceId, projectId }`: after every write of a section the "Instructions" page reloads
    /// (`Code/AgentInstructionsPane.swift`).
    @Published private(set) var instructionsTick = 0
    /// Event `scheduled` (a run of a scheduled job changes state or the job is deleted): the "Scheduled" page and its open sheet
    /// reload, and so does the chat list, whose clock carries the next occurrence (`Chat.job`).
    @Published private(set) var scheduledTick = 0
    /// Event `timeline` `{ projectId }`: a counter per project; the page Projects → Timeline and the sheet from the chat reload
    /// (Code/ProjectTimeline.swift).
    @Published private(set) var timelineTick: [String: Int] = [:]
    /// Event `preview/link` (a preview link changes state): the ports popover and the ngrok group of the integrations reload,
    /// without a polling interval (`Shell/PreviewLinks.swift`).
    @Published private(set) var previewTick = 0
    /// Archive: counts the `chat_archive` events and the own actions (`reportArchive`). Open conversations (`ChatComposer`) and the
    /// archive list hang on the counter `archiveChanged`; an open conversation asks WHOM a notice named with
    /// `archiveNamed(_:since:)` and the OLD counter value of its `onChange`, because two notices before the next render produce
    /// one `onChange` and both must arrive (`ArchiveNotices`).
    @Published private(set) var archiveNotices = ArchiveNotices()
    var archiveChanged: Int { archiveNotices.revision }
    func archiveNamed(_ chatId: String, since old: Int) -> Bool { archiveNotices.named(chatId, since: old) }
    /// The first switching on of the auto-archive sends one `chat_archive` per archived chat, and EACH reloaded the coding list and
    /// the archive. An event that names no open chat therefore waits here (`reportArchive(…, sofort: false)`); all together go out
    /// as ONE notice `archiveBundleNs` after the LAST one; every further one cancels the waiting task and restarts it. An immediate
    /// one takes everything collected along.
    private var archiveCollected: [String] = []
    private var archiveBundle: Task<Void, Never>?
    static let archiveBundleNs: UInt64 = 300_000_000
    @Published private(set) var terminals: TerminalSessionsModel?
    @Published private(set) var codeModel: CodeBrowserModel? { didSet { if oldValue !== codeModel { oldValue?.leave() } } }
    /// The Code tab's unsaved texts, for every project and instance — they outlive the models and the app (CodeEditing.swift).
    let codeDrafts = CodeDrafts(file: .applicationSupportDirectory.appending(path: "code-drafts.json"))
    let contextDrops = ContextDrops()
    private var account = ""
    /// Per project a counter of the `project/layout` events; the "Outline" page reloads on it.
    @Published var layoutEvents: [String: Int] = [:]
    /// Per project a counter of the `project/superseded` events and the last end (for display in the sheet).
    @Published var supersededEvents: [String: Int] = [:]
    @Published var supersededEnd: [String: JSONValue] = [:]
    /// One model per scope. The one that goes lets its stream go: an unfinished start would otherwise still connect it.
    @Published private(set) var browserModel: BrowserSessionModel? {
        didSet { if oldValue !== browserModel { oldValue?.hide() } }
    }
    @Published private(set) var gitModel: GitModel?
    @Published private(set) var debugModel: DebugModel?
    /// The instance choice of the Code tab in the entered project (Code/CodeInstanceChoice.swift); nil in the workspace.
    @Published private(set) var codeInstance: CodeInstanceModel?
    /// Counts the `project/instance` and `project/copy` events per project: the instance choice of a chat's git sheet
    /// (Chat/ChatGitBar.swift) rereads the project list at each one (a copy became ready, was cleaned up, a chat moved in or out).
    @Published private(set) var instanceEvents: [String: Int] = [:]
    /// A jump to a sub-item of a project (`projectShow` in Code/ProjectView.swift; "Instances" from "Create copy …" at a chat's
    /// instance choice, "Git" from the git overview): the Projects page sets the segment (`ProjectsPane`), the tab picks the wish up
    /// (`ProjectInstancesPage`: open instance, "Create copy" dialog) and clears it. A wish nobody picks up within a minute expires
    /// (`ProjectWish.verfallen`).
    @Published var projectWish: ProjectWish?
    /// A jump "agent in chat" (`openChat(_:agent:)`, Chat/AgentJump.swift): the view of THIS chat opens the subagent sheet with the
    /// agent as soon as its history is loaded, and clears the request.
    @Published var agentJump: AgentJump?
    @Published var loginJump: LoginJump?
    @Published var boardJump: BoardJump?
    /// What the global stream says about boards; an open board (Chat/BoardSheet.swift) reads again on its chat's count.
    @Published private(set) var boardTicks = BoardTicks()
    /// This server answered 404 for a board: it is older, and the menu stops offering one.
    @Published var boardWithoutRoute = false
    /// A file to show over its chat, from a link (Shell/ViewLinks.swift); `MobileChatView` presents it and clears it.
    @Published var viewJump: ViewJump?

    private(set) var client: APIClient?
    private var eventsTask: Task<Void, Never>?
    /// Batched reload of the workspaces after `project/setup`/`project/upload`/`project/instance` (a setup reports several within seconds).
    private var projectListTask: Task<Void, Never>?
    private var notificationsTask: Task<Void, Never>?
    private var pendingPushPayload: [AnyHashable: Any]?
    /// A file link that came before the session was ready (`openViewLink`), opened in `attach`.
    private var pendingViewLink: URL?
    /// Reading the workspaces after signing in (`attach`), again and again until the server gave the list once.
    private var start: Task<Void, Never>?
    /// The last place is restored, or there is none: the FIRST list of workspaces was there. Whatever opens a chat from outside waits
    /// for it (`started`): restoring closes the open chat, and one opened before it would be gone again.
    private var placeRestored = false
    private var waitingForPlace: [CheckedContinuation<Bool, Never>] = []
    /// Counts everything that leads somewhere: a notification, a link, the user's own choice. Whatever still waits for an answer of the
    /// server checks its number afterwards; an older one opens nothing any more.
    private var opening = 0
    /// Counts the sign-outs: a list of workspaces asked for before one belongs to the account that went.
    private var signedOut = 0
    /// Count the questions for the list of workspaces: an answer overtaken by that to a later question counts for nothing. It would take a
    /// workspace created meanwhile for a deleted one.
    private var listAsked = 0
    private var listRead = 0
    /// Whose deletion was sent from here and not refused.
    private var deletingHere: Set<String> = []
    private var remembered = RememberedPlaces()
    private var scopeToken = ""
    private var seenNotificationId = 0
    private var seenNotificationKey = ""

    private let defaults = UserDefaults.standard

    // ── Derived values ──
    var activeWorkspace: Workspace? {
        workspaces.first(where: { $0.id == activeWorkspaceId })
    }
    /// Which accounts the open workspace works with, without one the first of each provider; `nil` = the list was not read yet.
    var activeChoice: AccountChoice? { activeWorkspace?.accounts ?? (listRead > 0 ? AccountChoice() : nil) }

    var scopeApiBase: String {
        if let project = enteredProject { return "/api/projects/\(project.id)" }
        if let id = activeWorkspaceId { return "/api/workspaces/\(id)" }
        return ""
    }

    var scopeKey: String {
        if let project = enteredProject { return "proj:\(project.id)" }
        return "ws:\(activeWorkspaceId ?? "-")"
    }

    var scopeName: String {
        enteredProject?.name ?? activeWorkspace?.name ?? L("Workspace")
    }

    /// The coding categories. In the entered project `.projects` is also part of them: there it is called "Project" and opens the
    /// view of THIS project directly (`ProjectsPane(onlyProject:)`) instead of being absent. The list stays the same (right drawer and
    /// overview both read only it); name and symbol are computed by `categoryTitle` and `categorySymbol`.
    var categories: [WorkspaceCategory] {
        WorkspaceCategory.allCases
    }

    /// The name of a coding category (English key for `L`): in the entered project `.projects` is called "Project".
    func categoryTitle(_ category: WorkspaceCategory) -> String {
        category == .projects && enteredProject != nil ? "Project" : category.displayLabel
    }

    /// The symbol for it: in the entered project a separate one in place of "Projects" (as on the web).
    func categorySymbol(_ category: WorkspaceCategory) -> String {
        category == .projects && enteredProject != nil ? "folder.badge.gearshape" : category.symbol
    }

    /// The overview's clause for it.
    func categoryClause(_ category: WorkspaceCategory) -> String {
        category == .projects && enteredProject != nil ? "Services, outline and instances of this project" : category.clause
    }

    /// Does the shell show a conversation (or the draft of one)? A sheet over it changes nothing.
    var conversationOnScreen: Bool {
        tab == .workspaces && activeWorkspaceId != nil && category == .chats && !showingChatOverview && !showingCodingOverview
    }

    /// The chat the person has in front of them. Only for this one a notification stays silent and an answer is read at once.
    var chatOnScreen: String? {
        conversationOnScreen ? selectedChatId : nil
    }

    /// The chat came on screen (`AppShell`), also by way of a tab or a category, without anybody opening it anew.
    func sawChat(_ id: String?) {
        if let id, unreadChats.contains(id) { unreadChats.remove(id) }
    }

    // There is no count behind each coding category any more; `overview.contextCount` is still read, in the left drawer
    // (see LeftDrawerBody).

    // ── Setup ──
    func attach(client: APIClient, account: String = "") {
        // The same client with another account (signed out and in again): nothing of the one before may stay — neither what the models
        // show nor the name its unsaved texts are kept under.
        guard self.client !== client || self.account != account else { return }
        if self.client != nil { detach() }
        self.client = client
        self.account = account
        // The UIKit delegate of the notifications cannot reach any EnvironmentObject: this narrow path tells it whose card is on screen.
        PushNotifications.chatOnScreen = { [weak self] in self?.chatOnScreen }
        restorePersisted()
        readSeenNotifications(server: client.baseURL.absoluteString)
        machines.attach(client: client, account: account)
        start = Task {
            await loadWorkspaces(initial: true)
            // The server may still be starting: without the list there is no place and no chat to open.
            var pause: UInt64 = 1_000_000_000
            while !placeRestored {
                do { try await Task.sleep(nanoseconds: pause) } catch { return }
                await loadWorkspaces()
                pause = min(pause * 2, 15_000_000_000)
            }
        }
        startEventStream()
        startNotificationPolling()
        if let pendingPushPayload {
            self.pendingPushPayload = nil
            Task { await openPushPayload(pendingPushPayload) }
        }
        if let pendingViewLink {
            self.pendingViewLink = nil
            Task { await openViewLink(pendingViewLink) }
        }
    }

    /// Something is opened from outside: waits until the last place is restored. Nil if somebody signed out or something newer was opened
    /// meanwhile, otherwise the number of this opening, to be checked after every further wait.
    private func startOpening() async -> Int? {
        opening += 1
        let mine = opening
        if !placeRestored {
            guard client != nil, await withCheckedContinuation({ waitingForPlace.append($0) }) else { return nil }
        }
        return mine == opening ? mine : nil
    }

    private func placeIsRestored(_ restored: Bool) {
        placeRestored = restored
        let waiting = waitingForPlace
        waitingForPlace = []
        for one in waiting { one.resume(returning: restored) }
    }

    func detach() {
        start?.cancel()
        start = nil
        placeIsRestored(false)
        opening += 1
        signedOut += 1
        // It was meant for the account that goes.
        pendingPushPayload = nil
        machines.detach()
        eventsTask?.cancel()
        eventsTask = nil
        notificationsTask?.cancel()
        notificationsTask = nil
        unreadNotifications = 0
        client = nil
        chatList = nil
        boardWithoutRoute = false
        terminals = nil
        codeModel = nil
        browserModel = nil
        gitModel = nil
        debugModel = nil
        codeInstance = nil
        overview = nil
        contextDrops.forget()
        AnswerDrafts.forget()
        workspaces = []
        activeWorkspaceId = nil
        enteredProject = nil
        workspaceSettings = nil
        workspaceNotice = nil
        deletedWorkspaces = []
        deletingHere = []
        // Otherwise the same scope counts as built after signing in again, and the models above stay nil.
        scopeToken = ""
    }

    private func restorePersisted() {
        if let saved = defaults.string(forKey: "cbase.mobile.ws") { activeWorkspaceId = saved }
        if let raw = defaults.string(forKey: "cbase.mobile.tab"), let value = HomeTab(rawValue: raw) {
            tab = value
        }
        // The "Only this project" switch is gone, and so is its stored value.
        defaults.removeObject(forKey: "cbase.mobile.chats.only-project")
        if defaults.object(forKey: "cbase.mobile.codingOverview") != nil {
            showingCodingOverview = defaults.bool(forKey: "cbase.mobile.codingOverview")
        }
        if let raw = defaults.string(forKey: "cbase.mobile.chats.sort"), let value = ChatSort(rawValue: raw) {
            chatSort = value
        }
        // The sort order of the task list is gone, and so is its stored value.
        defaults.removeObject(forKey: "cbase.mobile.todos.sort")
        if let saved = defaults.stringArray(forKey: "cbase.mobile.chats.open-folders") {
            openChatFolders = Set(saved)
        }
        if let saved = defaults.stringArray(forKey: "cbase.mobile.chats.collapsed-parents") {
            collapsedChats = Set(saved)
        }
    }

    // ── Child chats ──
    func toggleChildChats(_ id: String) {
        if collapsedChats.contains(id) { collapsedChats.remove(id) } else { collapsedChats.insert(id) }
    }

    // ── Chat folders ──
    func toggleChatFolder(_ id: String) {
        if openChatFolders.contains(id) { openChatFolders.remove(id) } else { openChatFolders.insert(id) }
    }

    func revealChatFolder(_ id: String) {
        openChatFolders.insert(id)
    }

    /// Visible folders: in the entered project only its folders, otherwise all of the workspace (like the web,
    /// `ChatPane.visibleFolders`). While a search runs, only folders remain whose name matches or that contain a matching chat;
    /// otherwise empty folders would stand above the hit.
    func visibleFolders(_ folders: [ChatFolder], matching chats: [Chat]) -> [ChatFolder] {
        var list = folders
        if let project = enteredProject {
            list = list.filter { $0.projectId == project.id }
        }
        let needle = chatSearch.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !needle.isEmpty else { return list }
        let hit = Set(chats.compactMap(\.folderId))
        return list.filter { $0.name.lowercased().contains(needle) || hit.contains($0.id) }
    }

    /// Restrict and sort the chat list to the entered project and the search. In a project ONLY its chats appear, pinned or not,
    /// and workspace chats without a project do not either (like the web, `ChatPane.scopedChats`). Pinned chats always stand on top;
    /// otherwise "Oldest first" would devalue pinning.
    func visibleChats(_ chats: [Chat], projects: [Project] = [], folders: [ChatFolder] = []) -> [Chat] {
        var list = chats
        if let project = enteredProject {
            list = list.filter { $0.projectId == project.id }
        }
        let needle = chatSearch.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if !needle.isEmpty {
            list = list.filter { chat in
                if chat.title.lowercased().contains(needle) { return true }
                if chat.model.lowercased().contains(needle) { return true }
                if chat.provider.lowercased().contains(needle) { return true }
                // The folder name counts too; otherwise a search would find the folder but none of its chats and show an empty folder.
                if let id = chat.folderId,
                   let folder = folders.first(where: { $0.id == id })?.name.lowercased(),
                   folder.contains(needle) { return true }
                if let name = projects.first(where: { $0.id == chat.projectId })?.name.lowercased() {
                    return name.contains(needle)
                }
                return false
            }
        }
        let sort = chatSort
        // Project name for grouping; workspace chats (without a project) sort first as "". If the name is missing (project not in the
        // list), the identifier counts; the point is a stable grouping.
        let projectName: (Chat) -> String = { chat in
            guard let id = chat.projectId, !id.isEmpty else { return "" }
            return projects.first(where: { $0.id == id })?.name ?? id
        }
        list.sort { first, second in
            if first.pinned != second.pinned { return first.pinned }
            switch sort {
            case .newest: return first.updatedAt > second.updatedAt
            case .oldest: return first.updatedAt < second.updatedAt
            case .title: return first.title.localizedCaseInsensitiveCompare(second.title) == .orderedAscending
            case .project:
                let left = projectName(first)
                let right = projectName(second)
                if left != right {
                    return left.localizedCaseInsensitiveCompare(right) == .orderedAscending
                }
                return first.updatedAt > second.updatedAt
            }
        }
        return list
    }

    private func persistScope() {
        if let id = activeWorkspaceId { defaults.set(id, forKey: "cbase.mobile.ws") }
        defaults.set(tab.rawValue, forKey: "cbase.mobile.tab")
        defaults.set(showingCodingOverview, forKey: "cbase.mobile.codingOverview")
        if let id = activeWorkspaceId {
            defaults.set(category.rawValue, forKey: "cbase.mobile.cat:\(id)")
            if let project = enteredProject {
                defaults.set([project.id, project.name], forKey: "cbase.mobile.proj:\(id)")
            } else {
                defaults.removeObject(forKey: "cbase.mobile.proj:\(id)")
            }
        }
    }

    /// Reloads the workspaces (including the setup state per project) 300 ms after the last project event.
    /// A removal of old containers is finished: from the `project/superseded` event or, if it was lost in a gap of the stream, from
    /// the sheet asking again (`GET …/superseded?state=1`, `last`; `nil` = no report any more, e.g. after a backend restart). The
    /// sheet hangs on the counter, the field on the end, the number `superseded` on the project list.
    func takeOverSuperseded(_ projectId: String, end: JSONValue?) {
        supersededEvents[projectId, default: 0] &+= 1
        supersededEnd[projectId] = end
        projectListSoon()
    }

    func projectListSoon() {
        projectListTask?.cancel()
        projectListTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 300_000_000)
            guard !Task.isCancelled else { return }
            await self?.loadWorkspaces()
        }
    }

    /// False if the list could not be read.
    @discardableResult
    func loadWorkspaces(initial: Bool = false) async -> Bool {
        guard let client else { return false }
        if initial { loadingWorkspaces = true }
        let session = signedOut
        listAsked += 1
        let mine = listAsked
        var read = false
        do {
            let answer: [Workspace] = try await client.get("/api/workspaces")
            guard session == signedOut else { return false }
            guard mine > listRead else { return true }
            listRead = mine
            read = true
            // An answer from before a deletion still names it.
            let list = answer.filter { !deletedWorkspaces.contains($0.id) }
            let missing = workspaces.filter { w in !list.contains { $0.id == w.id } }
            workspaces = list
            workspaceError = ""
            // Deleted while nobody here was listening.
            for one in missing { workspaceDeleted(gone(one)) }
            remembered.sweep(defaults)
            let known = list.first(where: { $0.id == activeWorkspaceId })
            // No scope is built yet: this is the first list with a workspace, whichever try brought it.
            if scopeToken.isEmpty, let last = known ?? list.first {
                place(workspaceId: last.id, restore: true)
                Task { await reloadOverview() }
            } else if known == nil, activeWorkspaceId != nil {
                leaveWorkspace()
            }
            nameEnteredProject()
            // Not after the overview: what waits needs the place, not its numbers.
            if !placeRestored { placeIsRestored(true) }
        } catch let apiError as APIError where apiError.isUnauthorized {
            workspaceError = apiError.message
        } catch {
            workspaceError = error.localizedDescription
        }
        loadingWorkspaces = false
        return read
    }

    // ── Settings of a workspace, and a deleted one ──
    func workspaceRenamed(_ id: String, to name: String) {
        guard let i = workspaces.firstIndex(where: { $0.id == id }), workspaces[i].name != name else { return }
        workspaces[i].name = name
    }

    /// The name is a label everywhere and the id the key: whoever holds the project puts the new one in.
    func projectRenamed(_ id: String, to name: String) {
        for w in workspaces.indices {
            for p in workspaces[w].projects.indices where workspaces[w].projects[p].id == id && workspaces[w].projects[p].name != name { workspaces[w].projects[p].name = name }
        }
        if let p = overview?.projects.firstIndex(where: { $0.id == id }), overview?.projects[p].name != name { overview?.projects[p].name = name }
        nameEnteredProject()
    }

    /// The entered project carries its name along, also into the next start: it follows the list.
    private func nameEnteredProject() {
        guard let entered = enteredProject, let now = activeWorkspace?.projects.first(where: { $0.id == entered.id })?.name, now != entered.name else { return }
        enteredProject = EnteredProject(id: entered.id, name: now)
        gitModel?.scopeName = now
        persistScope()
    }

    /// The deletion of this workspace goes out from here, or was refused.
    func deletesHere(_ id: String, _ on: Bool) {
        if on { deletingHere.insert(id) } else { deletingHere.remove(id) }
    }

    /// What this device knows of a workspace that is no longer in the list; the chats only of the open one.
    func gone(_ workspace: Workspace, leftBehind: [String] = [], onMachines: [LeftOnMachine] = []) -> WorkspaceGone {
        let list = workspace.id == activeWorkspaceId ? chatList : nil
        return WorkspaceGone(workspaceId: workspace.id, name: workspace.name, projectIds: workspace.projects.map(\.id),
                             chatIds: list?.chats.map(\.id) ?? [], folderIds: list?.folders.map(\.id) ?? [], leftBehind: leftBehind, onMachines: onMachines)
    }

    /// A workspace was deleted, here or anywhere: it leaves the list, what was remembered for it is forgotten, and whoever had it open (or
    /// its settings) is told once and stands in another one, or before the invitation to create one.
    func workspaceDeleted(_ gone: WorkspaceGone) {
        // Every time: the event may know more of it than the list or the answer that came first. What stayed on the server the list does not say.
        forget(gone)
        let id = gone.workspaceId, here = deletingHere.contains(id), open = activeWorkspaceId == id, server = gone.leftBehind.joined(separator: ", ")
        let left = !gone.leftBehind.isEmpty || !gone.onMachines.isEmpty
        guard deletedWorkspaces.insert(id).inserted || left else { return }
        let name = gone.name.isEmpty ? workspaces.first { $0.id == id }?.name ?? "" : gone.name
        workspaces.removeAll { $0.id == id }
        if open || here || workspaceSettings?.id == id {
            let first = server.isEmpty ? L("The workspace was deleted.") : L("The workspace was deleted. Left on the server: {names}", ["names": server])
            workspaceNotice = WorkspaceNotice(title: name.isEmpty ? L("Workspace") : name, text: ([first] + LeftOnMachine.sentences(gone.onMachines)).joined(separator: "\n"),
                                              passing: here && !left, left: left)
        }
        if open { leaveWorkspace() }
    }

    /// The open workspace is gone. Nobody chose anything: what is just being opened from outside goes on (`opening` stays).
    private func leaveWorkspace() {
        if let next = workspaces.first {
            place(workspaceId: next.id)
            Task { await reloadOverview() }
            return
        }
        activeWorkspaceId = nil
        enteredProject = nil
        overview = nil
        selectedChatId = nil
        leaveDraft()
        showingChatOverview = true
        appsSelectedProject = nil
        rebuildScopeModels()
        defaults.removeObject(forKey: "cbase.mobile.ws")
        // A drawer has nothing left to choose from and would hide the invitation.
        closeDrawersAfterChoice()
    }

    private func forget(_ gone: WorkspaceGone) {
        let chats = Set(gone.chatIds)
        if !runningChats.isDisjoint(with: chats) { runningChats.subtract(chats) }
        if !unreadChats.isDisjoint(with: chats) { unreadChats.subtract(chats) }
        if workflowChats.keys.contains(where: chats.contains) { workflowChats = workflowChats.filter { !chats.contains($0.key) } }
        if !collapsedChats.isDisjoint(with: chats) { collapsedChats.subtract(chats) }
        if !openChatFolders.isDisjoint(with: gone.folderIds) { openChatFolders.subtract(gone.folderIds) }
        if let project = appsSelectedProject, gone.projectIds.contains(project) { appsSelectedProject = nil }
        ChatViewModel.forget(gone.chatIds, workspace: gone.workspaceId)
        codeDrafts.forget(["/api/workspaces/\(gone.workspaceId)"] + gone.projectIds.map { "/api/projects/\($0)" })
        remembered.forget(gone, in: defaults)
    }

    /// The user enters a workspace.
    func enter(workspaceId: String) async {
        opening += 1
        place(workspaceId: workspaceId)
        await reloadOverview()
    }

    /// Into a workspace; `restore`: category and project from the last visit. The overview of the workspace is the caller's.
    private func place(workspaceId: String, restore: Bool = false) {
        let changed = workspaceId != activeWorkspaceId
        activeWorkspaceId = workspaceId
        // The numbers of the one before are not this one's, however long its own take or if they fail.
        if changed { overview = nil }
        if changed || restore {
            var restoredProject: EnteredProject?
            if restore, let saved = defaults.stringArray(forKey: "cbase.mobile.proj:\(workspaceId)"),
               saved.count == 2 {
                restoredProject = EnteredProject(id: saved[0], name: saved[1])
            }
            enteredProject = restoredProject
            let savedKind = defaults.string(forKey: "cbase.mobile.wfart:\(workspaceId)").flatMap(WorkflowKind.init(rawValue:))
            workflowKind = savedKind ?? .graph
            agentKind = defaults.string(forKey: "cbase.mobile.agentenart:\(workspaceId)").flatMap(AgentKind.init(rawValue:)) ?? .subagents
            varsKind = defaults.string(forKey: "cbase.mobile.varskind:\(workspaceId)").flatMap(VarsKind.init(rawValue:)) ?? .values
            if restore, let raw = defaults.string(forKey: "cbase.mobile.cat:\(workspaceId)"),
               raw == WorkspaceCategory.legacyDynworkflows {
                // Named legacy: the former category "Dynamic workflows" is now the kind "Dynamic".
                category = .workflows
                workflowKind = .dynamic
            } else if restore, let raw = defaults.string(forKey: "cbase.mobile.cat:\(workspaceId)"),
               let value = WorkspaceCategory(rawValue: raw) {
                category = value
            } else {
                category = .chats
            }
            selectedChatId = nil
            leaveDraft()
            showingChatOverview = true
            appsSelectedProject = nil
        }
        rebuildScopeModels()
        persistScope()
    }

    func enterProject(_ project: Project) {
        opening += 1
        enteredProject = EnteredProject(id: project.id, name: project.name)
        projectContextCounts = nil
        category = .chats
        selectedChatId = nil
        leaveDraft()
        showingChatOverview = true
        rebuildScopeModels()
        persistScope()
        Task { await reloadOverview() }
    }

    /// "Open in the Code tab" from the outline: the code category of the (just entered) project, the tree expanded down to the repo.
    /// If the model does not exist yet (a remembered copy is loading, `waiting`), the wish waits until it does.
    func showCode(projectId: String, path: String) {
        guard enteredProject?.id == projectId else { return }
        select(category: .code)
        codeSub = .files
        if let m = codeModel { m.show(path) } else { codeTargetWaiting = (projectId, path) }
    }
    private var codeTargetWaiting: (projectId: String, path: String)?

    /// Per project the last applied (or already present on entering) end of an outline (`report.end.at`); missing = not yet read. An
    /// end is thus applied exactly once, even if the event was lost in the stream.
    private var layoutEndAt: [String: Double] = [:]

    /// Read the job's end and apply it to the Code, Git and Debug tabs if it is newer than the last one seen. `firstTime`: only
    /// remember it (an older end does not belong to what is open now).
    func bringAlongLayout(projectId: String, firstTime: Bool = false) async {
        guard let client else { return }
        struct Response: Decodable { let job: LayoutJob }
        var end: LayoutReport.End?
        do {
            let r: Response = try await client.get("/api/projects/\(projectId)/layout/job")
            end = r.job.state == "finished" ? r.job.report?.end : nil
        } catch let e as APIError where e.code == "NO_JOB" {
            end = nil
        } catch {
            return
        }
        let at = end?.at ?? 0
        let soFar = layoutEndAt[projectId]
        layoutEndAt[projectId] = max(at, soFar ?? 0)
        if firstTime && soFar == nil { return }
        guard let end, at > (soFar ?? 0) else { return }
        applyLayout(projectId: projectId, LayoutEnd(ways: end.ways ?? [], gone: end.gone ?? []))
    }

    /// The project's location in the viewed area: "" on its project route, its folder relative to the workspace on the workspace
    /// route; otherwise the area does not show the project.
    private func applyLayout(projectId: String, _ end: LayoutEnd) {
        let prefix: String
        if scopeApiBase == "/api/projects/\(projectId)" {
            prefix = ""
        } else if let ws = workspaces.first(where: { scopeApiBase == "/api/workspaces/\($0.id)" }),
                  let p = ws.projects.first(where: { $0.id == projectId }) {
            let root = ws.path.hasSuffix("/") ? String(ws.path.dropLast()) : ws.path
            guard p.path.hasPrefix(root + "/") else { return }
            prefix = String(p.path.dropFirst(root.count + 1)).trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        } else {
            return
        }
        codeModel?.afterLayout(end, prefix: prefix)
        gitModel?.afterLayout(end, prefix: prefix)
        debugModel?.afterLayout(end, prefix: prefix)
    }

    func leaveProject() {
        guard enteredProject != nil else { return }
        opening += 1
        enteredProject = nil
        selectedChatId = nil
        leaveDraft()
        showingChatOverview = true
        rebuildScopeModels()
        persistScope()
        Task { await reloadOverview() }
    }

    func select(category next: WorkspaceCategory) {
        guard categories.contains(next) else { return }
        category = next
        // Choosing a category means leaving the overview, from wherever (overview, right drawer, services menu of the header).
        showingCodingOverview = false
        visitedCategories.insert(next)
        persistScope()
    }

    /// Open a specific coding category: tab, category, leave the overview. The one path for the overview rows and cross-references.
    func openCoding(_ next: WorkspaceCategory) {
        select(tab: .workspaces)
        select(category: next)
    }

    /// Terminal and browser stay permanently mounted after the first visit (running commands and the screencast survive the
    /// category change), and not at all before, so unused panes build no connections.
    @Published private(set) var visitedCategories: Set<WorkspaceCategory> = [.chats]

    func hasVisited(_ category: WorkspaceCategory) -> Bool {
        visitedCategories.contains(category)
    }

    func select(tab next: HomeTab) {
        // A tap on "Coding" ALWAYS leads to the overview first: the tab is an area with many categories. A second tap on the already
        // active tab therefore also leads to the overview; the gesture "tap the tab again = go home" exists on iOS.
        if next == .workspaces { showingCodingOverview = true }
        tab = next
        persistScope()
    }

    /// Briefly fade in the content below the header (see `fadeIn`); call it in the same step as the switch.
    func fadeInContent() {
        fadeIn &+= 1
    }

    /// A CHOICE in a drawer closes it WITHOUT travel: the card is immediately back in its place and the new content fades in instead
    /// of the whole card sliding back sideways. Dragging, releasing, the tap next to the drawer and its ✕ keep travelling with the
    /// shell's spring (`AppShell.settleDrawer`). With both drawers closed the call does nothing; the same paths (`openChat`, …) also
    /// serve pages and pushes. `fadeIn: false` if no new content comes.
    func closeDrawersAfterChoice(fadeIn: Bool = true) {
        // Whatever could not be changed in the chat list was said there; the list stays mounted, so its line does not go by itself.
        chatList?.changes.say("")
        if drawers.closeWithoutTravel(), fadeIn { fadeInContent() }
    }

    func reloadOverview() async {
        guard let client, let id = activeWorkspaceId else {
            overview = nil
            return
        }
        if overview == nil { overviewLoad = FirstLoad() }
        do {
            let fresh: WorkspaceOverview = try await client.get("/api/workspaces/\(id)/overview")
            // Another workspace was entered meanwhile: its overview is not overwritten by a late answer.
            guard id == activeWorkspaceId else { return }
            overview = fresh
            overviewLoad.read()
        } catch {
            // The overview is display only; errors must not block navigation. Where its numbers stand, the reason does (`LeftDrawerBody`).
            if id == activeWorkspaceId { overviewLoad.failed(error) }
        }
    }

    /// On a scope change (workspace/project) rebuild all scope-bound models.
    private func rebuildScopeModels() {
        guard let client, let workspace = activeWorkspace else {
            chatList = nil
            terminals = nil
            codeModel = nil
            browserModel = nil
            gitModel = nil
            debugModel = nil
            codeInstance = nil
            // Reset the identifier too: otherwise the SAME scope, available again later, counts as "already built" and the models stay nil forever.
            scopeToken = ""
            return
        }
        let token = scopeKey
        guard token != scopeToken else { return }
        scopeToken = token
        chatList = WorkspaceChatsViewModel(client: client, workspaceId: workspace.id)
        browserModel = BrowserSessionModel(client: client, apiBase: scopeApiBase)
        // Code, Git, Debugger and Terminal follow the Code tab's instance choice; in the workspace and without a choice that is main, with
        // models and addresses as before. The choice reads the project list; until then what it says without a list applies (for a
        // remembered copy: wait, never briefly main without a label).
        if let project = enteredProject {
            let choice = CodeInstanceModel(client: client, projectId: project.id)
            choice.onSwitch = { [weak self] w in self?.buildCodeModels(w) }
            choice.unsaved = { [weak self] in self?.codeModel?.dirty == true ? 1 : 0 }
            codeInstance = choice
            choice.apply()
            Task { await choice.load() }
        } else {
            codeInstance = nil
            buildCodeModels(nil)
        }
        // The chat list MUST be kicked off here. Otherwise the fresh model sits in `loading`, and the permanently mounted chat overview's
        // `.task` does NOT fire again when the model is replaced. Whoever switched into a project and back saw the loading skeleton
        // forever.
        Task { await chatList?.startIfNeeded() }
    }

    /// The models of the Code tab (Code, Git, Debugger, Terminal) for the effective instance choice: nil or without a copy, main.
    /// If the choice is pending (list loading, copy remembered), they stay empty: the view then shows "Loading…".
    private func buildCodeModels(_ choice: CodeInstance.Choice?) {
        guard let client else { return }
        if choice?.waiting == true {
            codeModel = nil
            gitModel = nil
            debugModel = nil
            terminals = nil
            return
        }
        let param = choice?.param
        let copy = choice?.copy
        terminals = TerminalSessionsModel(client: client, apiBase: scopeApiBase, scopeKey: scopeKey, instance: param, copy: copy)
        let code = CodeBrowserModel(client: client, apiBase: scopeApiBase, drafts: codeDrafts, account: account, instance: param, copy: copy)
        code.onError = { [weak self] e in self?.codeInstance?.error(e) }
        codeModel = code
        gitModel = GitModel(client: client, apiBase: scopeApiBase, scopeName: scopeName, instance: param)
        debugModel = DebugModel(client: client, apiBase: scopeApiBase, instance: param)
        if let z = codeTargetWaiting, enteredProject?.id == z.projectId {
            codeTargetWaiting = nil
            code.show(z.path)
        }
        if let pid = enteredProject?.id, layoutEndAt[pid] == nil { Task { await bringAlongLayout(projectId: pid, firstTime: true) } }
    }

    // ── Chat selection ──
    func openChat(_ id: String) {
        opening += 1
        selectedChatId = id
        showingChatOverview = false
        showingCodingOverview = false
        unreadChats.remove(id)
        closeDrawersAfterChoice()
        category = .chats
        // Another chat (or the same one from the list after the view left it) opens through the list.
        if id != createdDraft?.id { leaveDraft() }
        // The last entry's choice applies only to ITS draft; the next one without an entry starts at the default again.
        chatDraft = nil
        persistScope()
    }

    /// Something else is open from now on: a draft still being created on the server only appears in the list (`draftCreated`).
    private func leaveDraft() {
        createdDraft = nil
        chatDraftIdentifier = UUID()
    }

    /// Open the chat and an agent in it (twin of `openAgent` in web/src/lib/agent-jump.ts): like `openChat(_:)`, plus the request
    /// that `MobileChatView` translates into the subagent sheet with exactly this agent.
    func openChat(_ id: String, agent agentId: String) {
        agentJump = agentId.isEmpty ? nil : AgentJump(chatId: id, agentId: agentId)
        openChat(id)
    }

    /// Onto the board of the OPEN chat, at `entry` or its list.
    func openBoard(of chatId: String, entry: String?) {
        guard !chatId.isEmpty else { return }
        boardJump = BoardJump(chatId: chatId, entry: entry)
    }

    /// The browser an agent of the chat works in, as the visible category. False only if the environment says that it has none (any more).
    func openBrowser(chatId: String, agentId: String) async throws -> Bool {
        guard let client, let browserModel else { throw CancellationError() }
        let answer: AgentBrowsersResponse = try await client.get("/api/browsers", timeout: 20)
        guard let browser = answer.browsers.last(where: { $0.kind == "agent" && $0.chatId == chatId && $0.agentId == agentId }) else { return false }
        browserModel.watch(agent: browser)
        openCoding(.browser)
        fadeInContent()
        return true
    }

    /// The values the draft view starts with: the last entry's choice, otherwise the entered project.
    var draftDefault: NewChatDraft {
        if let chatDraft { return chatDraft }
        var preset = NewChatDraft()
        preset.projectId = enteredProject?.id ?? ""
        return preset
    }

    /// `inFolder` starts the draft IN a chat folder; the chat is only created with the first message, so the folder binding must
    /// accompany the draft until then.
    func startNewChat(inFolder folderId: String? = nil) {
        var preset = NewChatDraft()
        preset.projectId = enteredProject?.id ?? ""
        preset.folderId = folderId ?? ""
        openDraft(preset)
    }

    /// Open the draft of a new chat: the ONE path for the drawer, the "New chat" sheet, the folder menu and "Start chat" on an
    /// instance. No `POST`: the chat is created on first send with exactly these values (`ChatViewModel.ensureServerChat`).
    func openDraft(_ preset: NewChatDraft) {
        opening += 1
        if preset != draftDefault || createdDraft != nil { chatDraftIdentifier = UUID() }
        chatDraft = preset
        createdDraft = nil
        selectedChatId = nil
        showingChatOverview = false
        showingCodingOverview = false
        closeDrawersAfterChoice()
        category = .chats
        if !preset.folderId.isEmpty { revealChatFolder(preset.folderId) }
        persistScope()
    }

    /// The open draft was just created. The view stays (it holds history, stream and sending), the chat counts as the open one from
    /// now on; the list reloads after the first message (`ChatViewModel.afterFirstMessage`). `draft`: the one it was; left meanwhile
    /// (`leaveDraft`), it opens nothing.
    func draftCreated(_ chat: Chat, from draft: UUID) {
        guard draft == chatDraftIdentifier else { return }
        createdDraft = chat
        selectedChatId = chat.id
    }

    func showChatOverview() {
        showingChatOverview = true
        selectedChatId = nil
        closeDrawersAfterChoice()
    }

    // ── Notifications (service events) ──
    /// The entries are numbered by ONE backend, and behind a gateway every account has its own: the highest number seen is kept per server
    /// and account. The one key for all of them from before goes to the account that is there first.
    private func readSeenNotifications(server: String) {
        let old = "cbase.mobile.notif-seen"
        seenNotificationKey = [old, server, account].joined(separator: "\n")
        if let before = defaults.object(forKey: old) {
            if defaults.object(forKey: seenNotificationKey) == nil { defaults.set(before, forKey: seenNotificationKey) }
            defaults.removeObject(forKey: old)
        }
        seenNotificationId = defaults.integer(forKey: seenNotificationKey)
    }

    /// `seq` is the highest number the backend ever gave: below the one seen, it counts anew (another data folder), and nothing of it was
    /// seen. An older server does not name it.
    private func countsAnew(_ response: ServiceEventsResponse) {
        if let seq = response.seq, seq < seenNotificationId { seenNotificationId = 0 }
    }

    func markNotificationsRead(_ response: ServiceEventsResponse) {
        countsAnew(response)
        unreadNotifications = 0
        guard let highest = response.events.map(\.id).max(), highest > seenNotificationId else { return }
        seenNotificationId = highest
        defaults.set(highest, forKey: seenNotificationKey)
    }

    private func startNotificationPolling() {
        guard notificationsTask == nil, let client else { return }
        notificationsTask = Task { [weak self] in
            while !Task.isCancelled {
                if let response: ServiceEventsResponse = try? await client.get(
                    "/api/services/events",
                    query: [URLQueryItem(name: "since", value: "0")]
                ), !Task.isCancelled { // else it is the answer to the account that went
                    self?.applyNotifications(response)
                }
                try? await Task.sleep(nanoseconds: 30_000_000_000)
            }
        }
    }

    private func applyNotifications(_ response: ServiceEventsResponse) {
        countsAnew(response)
        unreadNotifications = response.events.filter { $0.id > seenNotificationId }.count
    }

    // ── Global event stream (running chats / new answers) ──
    /// After the background: rebuild the global stream immediately instead of waiting until the system reports the sleeping
    /// connection as dead. Its first event ("init") carries the AUTHORITATIVE list of running chats. Without this, a stale
    /// "running" state stood for minutes after tapping a notification and then vanished abruptly once the stream eventually
    /// reconnected by itself.
    func restartEventStream() {
        eventsTask?.cancel()
        eventsTask = nil
        startEventStream()
    }

    private func startEventStream() {
        guard eventsTask == nil, let client else { return }
        eventsTask = Task { [weak self] in
            var retry: UInt64 = 500_000_000
            while !Task.isCancelled {
                do {
                    for try await event in client.stream("/api/events") {
                        self?.handleGlobalEvent(event)
                    }
                    retry = 500_000_000
                } catch is CancellationError {
                    return
                } catch {
                    try? await Task.sleep(nanoseconds: retry)
                    retry = min(retry * 2, 8_000_000_000)
                }
            }
        }
    }

    private func handleGlobalEvent(_ event: JSONValue) {
        let type = event["type"]?.stringValue ?? ""
        #if DEBUG
        // A UI test cannot tap a notification while the app runs: the fixture hands over its payload as an event. Not in a release build.
        if type == "fixture/opened-push" {
            let payload = (event["payload"]?.objectValue ?? [:]).compactMapValues(\.stringValue)
            Task { await openPushPayload(payload) }
            return
        }
        #endif
        machines.heard(event)
        if type == "init" {
            boardTicks.connected()
            boardWithoutRoute = false // it may have been updated meanwhile
            // Whatever happened to a workspace while nobody listened stands in the list.
            Task { await loadWorkspaces() }
            accountsTick &+= 1
            runningChats = Set(event["running"]?.arrayValue?.compactMap(\.stringValue) ?? [])
            // An older backend sends no `dynWorkflows`: "none known"; the events after it are still correct.
            var workflows: [String: Set<String>] = [:]
            for row in event["dynWorkflows"]?.arrayValue ?? [] {
                guard let chatId = row["chatId"]?.stringValue, !chatId.isEmpty,
                      let runId = row["runId"]?.stringValue, !runId.isEmpty else { continue }
                workflows[chatId, default: []].insert(runId)
            }
            workflowChats = workflows
            // Reconnected: an outline's end may have fallen into the gap.
            if let pid = enteredProject?.id, layoutEndAt[pid] != nil { Task { await bringAlongLayout(projectId: pid) } }
        } else if type == "run", let id = event["chatId"]?.stringValue {
            if event["running"]?.boolValue == true {
                runningChats.insert(id)
            } else {
                runningChats.remove(id)
                if event["answered"]?.boolValue == true, id != chatOnScreen {
                    unreadChats.insert(id)
                }
                Task { await chatList?.load() }
            }
        } else if type == "dyn_workflow", let id = event["chatId"]?.stringValue, !id.isEmpty,
                  let runId = event["runId"]?.stringValue, !runId.isEmpty, let open = event["open"]?.boolValue {
            // Start and end of a run, counted per runId: one run's end does not stop the icon of a second run.
            var runs = workflowChats[id] ?? []
            if open { runs.insert(runId) } else { runs.remove(runId) }
            let fresh: Set<String>? = runs.isEmpty ? nil : runs
            if workflowChats[id] != fresh { workflowChats[id] = fresh } // publish only on change, so the list is not redrawn
        } else if type == "workspace_deleted", let gone = WorkspaceGone(event: event) {
            workspaceDeleted(gone)
        } else if type == "workspace_renamed", let id = event["workspaceId"]?.stringValue, let name = event["name"]?.stringValue {
            workspaceRenamed(id, to: name)
        } else if type == "project_renamed", let id = event["projectId"]?.stringValue, let name = event["name"]?.stringValue {
            projectRenamed(id, to: name)
        } else if type == "skills", let wid = event["workspaceId"]?.stringValue {
            // A mutation, an undo, a request or a decision: open skill pages and request cards in this workspace's chat reload
            // (`Models/SkillHistoryModels.swift`).
            SkillEvents.shared.report(workspaceId: wid)
        } else if type == AccountContract.choiceEvent, let id = event["workspaceId"]?.stringValue {
            workspaceWorks(id, with: AccountChoice(event: event["accounts"]))
        } else if type == AccountContract.accountsEvent {
            accountsTick &+= 1
        } else if type == "outer_loop" {
            outerLoopTick &+= 1
        } else if type == "instructions" {
            instructionsTick &+= 1
        } else if type == "timeline", let pid = event["projectId"]?.stringValue, !pid.isEmpty {
            timelineTick[pid, default: 0] &+= 1
        } else if type == "scheduled" {
            scheduledTick &+= 1
            Task { await chatList?.load() }
        } else if type == "chat_meta" || type == "chat_created" {
            // The server changed a chat (a child was started or reported, a role, a workflow's model) or made a new one: the list shows it,
            // as on the web.
            Task { await chatList?.load() }
        } else if type == "board" {
            let chatIds = event["chatIds"]?.arrayValue?.compactMap(\.stringValue) ?? []
            boardTicks.heard(chatIds)
            Task { await chatList?.boardHeard(rootId: event["rootId"]?.stringValue ?? "", chatIds: chatIds) }
        } else if type == "preview/link" {
            previewTick &+= 1
        } else if type == "chat_title",
                  let id = event["chatId"]?.stringValue,
                  let title = event["title"]?.stringValue {
            chatList?.applyTitle(title, to: id)
        } else if type == "project/layout", let projectId = event["projectId"]?.stringValue {
            // The open "Outline" page hangs on this project's counter (job, check, end); the project list carries the job as a row, and a check
            // changes nothing there.
            layoutEvents[projectId, default: 0] &+= 1
            if event["kind"]?.stringValue != "check" { projectListSoon() }
            if event["kind"]?.stringValue == "finished" {
                // The Code, Git and Debug tabs move to the new paths (file, folder, chosen repo, breakpoints), via the job's end with its
                // timestamp, so it takes effect exactly once.
                Task { await bringAlongLayout(projectId: projectId) }
            }
        } else if type == "project/superseded", let projectId = event["projectId"]?.stringValue {
            // Removing old containers is done or failed: the number `superseded` on the project list and the open sheet
            // (`OldContainerRemove.swift`, hangs on the counter) reload.
            takeOverSuperseded(projectId, end: event)
        } else if type == "project/setup" || type == "project/upload" {
            // The setup of a new project went one step further: the project list carries its state.
            // A retroactive upload was placed, failed (also CONFLICT) or is interrupted: the same field `uploads`; without this branch the
            // row would stay on "placing files" until pull-to-refresh.
            projectListSoon()
        } else if type == "project/instance", let projectId = event["projectId"]?.stringValue {
            // The instance choice of a chat's git sheet (Chat/ChatGitBar.swift) hangs on this project's counter.
            instanceEvents[projectId, default: 0] &+= 1
            // "Container being created" → ready appears in the project list.
            projectListSoon()
            // A copy of this project became ready, paused or was cleaned up: the Code tab's choice rereads.
            if let choice = codeInstance, projectId == choice.projectId { Task { await choice.load() } }
        } else if type == "project/copy", let projectId = event["projectId"]?.stringValue {
            // The clean-up path silently deletes a copy's instance row and afterwards reports only `project/copy` (→ removed); without this
            // counter the git sheet's choice would keep its old own copy after a move out.
            instanceEvents[projectId, default: 0] &+= 1
            // `instance.copies` of the project list carries the chats' instance choice (composer, header): reread.
            projectListSoon()
        } else if type == "chat_archive" {
            // Archived or restored, by another client, with a folder, by a run, by the auto-archive. If it names the OPEN chat it takes effect
            // immediately and its bar appears at once; otherwise bundled (the auto-archive reports each chat individually). The kind
            // (`kind`) once decided whether the coding list reloads; a legacy conversation appears in no list now, and one reload too many
            // does no harm.
            let chatIds = event["chatIds"]?.arrayValue?.compactMap(\.stringValue) ?? []
            reportArchive(chatIds, immediately: selectedChatId.map { chatIds.contains($0) } ?? false)
        }
    }

    /// The same notice as the `chat_archive` event, also for the OWN action, without waiting for the stream (it may be down; an open
    /// conversation would otherwise show the bar only the next time it opens). Own actions take effect at once (default);
    /// `sofort: false` sets only the event that names no open chat, and it is bundled (`archiveBundle`).
    func reportArchive(_ chatIds: [String], immediately: Bool = true) {
        archiveCollected += chatIds
        archiveBundle?.cancel()
        archiveBundle = nil
        guard !immediately else {
            archiveServe()
            return
        }
        archiveBundle = Task { [weak self] in
            try? await Task.sleep(nanoseconds: Self.archiveBundleNs)
            guard !Task.isCancelled else { return }
            self?.archiveServe()
        }
    }

    /// What was collected as ONE notice: per id into `ArchiveNotices` (even bundled, no id is lost), then the coding list reloads (as at
    /// a run's end). The archive list and the open conversations read the counter themselves (`ArchiveList`, `ChatComposer`), once
    /// per bundle.
    private func archiveServe() {
        let chatIds = archiveCollected
        archiveCollected = []
        archiveBundle = nil
        archiveNotices.report(chatIds)
        Task { await chatList?.load() }
    }

    /// A link to a file (`/workspaces/?ws=…&chat=…&view=…`) of THIS server: enter its workspace, open the chat, show the file over it.
    /// Returns false for anything else (another server, a broken link). The project is not in the link: the chat opens by its id.
    @discardableResult
    func openViewLink(_ url: URL) async -> Bool {
        // A cold start from a link: the session is not ready yet — the link waits like a notification does (`attach`).
        guard let client else { pendingViewLink = url; return false }
        guard let (workspaceId, jump) = ViewLinks.parse(url, server: client.baseURL) else { return false }
        guard let mine = await startOpening(), await reach(workspaceId: workspaceId, for: mine) else { return false }
        showNotifications = false
        tab = .workspaces
        viewJump = jump
        openChat(jump.chatId)
        return true
    }

    /// Open the target of a native notification. Workspace and project are in the payload because the last locally opened scope may
    /// differ from the chat that reported.
    func openPushPayload(_ payload: [AnyHashable: Any]) async {
        guard client != nil else {
            pendingPushPayload = payload
            return
        }
        let string = { (key: String) -> String in payload[key] as? String ?? "" }
        let workspaceId = string("workspaceId")
        let projectId = string("projectId")
        let chatId = string("chatId")
        // A machine was connected: it belongs to no chat.
        if string("kind") == "machine", chatId.isEmpty { return openSettings("machines") }
        // Every other push carries `chatId` and opens through `openChat`.
        if string("kind") == LoginCard.role, !chatId.isEmpty { loginJump = LoginJump(chatId: chatId) }
        if let entry = BoardJump.entry(string("boardEntry")) { openBoard(of: chatId, entry: entry) }
        await openCodingChat(chatId, workspaceId: workspaceId, projectId: projectId)
    }

    /// Into the workspace of what is being opened. One that is not in the list may be newer than it, so the list is read once more; still
    /// not in it, the workspace is gone: that is said, the place stays and nothing opens. False then, or if something newer was opened
    /// meanwhile.
    private func reach(workspaceId: String, for mine: Int) async -> Bool {
        guard !workspaceId.isEmpty, workspaceId != activeWorkspaceId else { return true }
        let listed = { self.workspaces.contains(where: { $0.id == workspaceId }) }
        if !listed() {
            let read = await loadWorkspaces()
            guard mine == opening else { return false }
            if read, !listed() {
                showNotifications = false
                workspaceNotice = WorkspaceNotice(title: L("This workspace no longer exists"))
                return false
            }
        }
        if listed() {
            place(workspaceId: workspaceId)
            Task { await reloadOverview() }
        }
        return true
    }

    /// Open a coding chat in its scope: first enter the chat's workspace and project, then the chat. The ONE path for a notification
    /// and for a chat the server creates ("Start service with agent"). An empty `chatId` only opens the scope.
    func openCodingChat(_ chatId: String, workspaceId: String, projectId: String) async {
        guard let mine = await startOpening(), await reach(workspaceId: workspaceId, for: mine) else { return }
        if !projectId.isEmpty, enteredProject?.id != projectId {
            let listed = { self.activeWorkspace?.projects.first(where: { $0.id == projectId }) }
            if listed() == nil {
                await loadWorkspaces()
                guard mine == opening else { return }
            }
            if let project = listed() { enterProject(project) }
        } else if projectId.isEmpty, enteredProject != nil {
            // A workspace chat lies outside the currently open project. Without this switch the chat would be selected but not found in the
            // project chat list.
            leaveProject()
        }

        showNotifications = false
        tab = .workspaces
        if !chatId.isEmpty { openChat(chatId) }
    }
}

extension AppState {
    /// Which accounts a workspace works with, said by the answer to a choice or by the event of one made elsewhere.
    func workspaceWorks(_ id: String, with choice: AccountChoice) {
        accountsTick &+= 1
        guard let i = workspaces.firstIndex(where: { $0.id == id }), workspaces[i].accounts != choice else { return }
        workspaces[i].accounts = choice
    }

    /// The settings of a workspace out of the settings of the app: one sheet comes only when the other is gone (`settingsClosed`).
    func leaveSettings(for workspace: Workspace) {
        workspaceSettingsNext = workspace
        showSettings = false
    }
    func settingsClosed() {
        guard let next = workspaceSettingsNext else { return }
        workspaceSettingsNext = nil
        workspaceSettings = next
    }

    /// Opens the settings, optionally straight onto a page (`settingsJump`, e.g. "usage:codex").
    func openSettings(_ jump: String? = nil) {
        settingsJump = jump
        showSettings = true
    }
}
