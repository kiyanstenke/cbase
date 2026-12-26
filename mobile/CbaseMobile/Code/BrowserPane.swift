import SwiftUI
import UIKit

// Streamed browser: server-side Chromium runs headful on a virtual display, and the server streams the WHOLE display — Chrome's
// own tabs, address bar and menus included — as H.264 at 30 fps over one WebSocket (`/api/browsers/<id>/stream`). Input goes back
// over the same socket. This pane therefore draws no tab row and no address row of its own: they are in the picture.
//
// The window is sized to this pane in points (`size`), so the video maps 1:1 onto the view (`BrowserDisplayView`). Decoding:
// `BrowserVideoRenderer`; the pure Annex B parsing: `BrowserVideoFrame.swift`.
@MainActor
final class BrowserSessionModel: ObservableObject {
    @Published var browserId = ""
    @Published var kind = "user"
    @Published var label = ""
    /// An agent's turn currently works in this browser — input stays allowed, the pane shows a slim strip.
    @Published var held = false
    /// cbase fills a sign-in in: the server sends no picture and drops every input until that is over.
    @Published var locked = false
    /// The browser window in CSS pixels (`hello`/`display`); zero until the server named it.
    @Published var displaySize = CGSize.zero
    /// At least one frame of the current browser arrived — until then the pane shows the loading state.
    @Published var hasPicture = false
    @Published var starting = false
    @Published var gone = false
    @Published var error = ""
    /// Viewer mode: an agent's browser. Not "watch only": taps, text, keys and scrolling go into THIS browser (e.g. to sign in on
    /// the agent's behalf).
    @Published var watchingAgent = false
    /// The PROFILE of the agent browser being watched ("chat-<chatId>[-agent-<agentId>]"). The agent starts a new Chromium
    /// in the same profile for every run (turn, workflow step) — new session, new `browserId`. When the session ends,
    /// the model looks for the next one of the same profile (`searchAgentsSession`) instead of silently falling back to
    /// the own browser.
    @Published var watchedProfile = ""
    /// The chosen profile's session is gone, a new one not there yet — the surface says "closed".
    @Published var agentClosed = false

    let renderer = BrowserVideoRenderer()
    /// Restarting, said in the drawer beside its button.
    let told = Told()

    private let client: APIClient
    private let apiBase: String
    private var socket: URLSessionWebSocketTask?
    private var receiveTask: Task<Void, Never>?
    private var pingTask: Task<Void, Never>?
    /// Pings since the last message of the current socket.
    private var unanswered = 0
    private var searchTask: Task<Void, Never>?
    private var sizeTask: Task<Void, Never>?
    private var recoverTask: Task<Void, Never>?
    /// The pane's box in points, as last laid out.
    private var box = CGSize.zero
    /// The size last sent on the current socket — an equal one is not sent again.
    private var sentSize = CGSize.zero
    /// The own browser's socket dropped and `/browser/ensure` was already called for it; reset by the next `hello`. At most one
    /// ensure per incident — a browser that keeps failing shows "closed" instead of looping.
    private var ensuredForIncident = false
    /// How long the next try to start waits after one that did not get through (`tryAgain`).
    private var pause: UInt64 = 0
    /// The pane is on screen (`show`/`hide`). Only then is there a stream: the server counts every one as a viewer.
    private var shown = false
    /// Which browser is meant: counts every choice (an agent's, the own one, a restart). An answer to an older one is dropped.
    private var choice = 0

    init(client: APIClient, apiBase: String) {
        self.client = client
        self.apiBase = apiBase
        renderer.onNeedKeyFrame = { [weak self] in
            self?.send(["t": .string("keyframe")])
        }
    }

    deinit {
        receiveTask?.cancel()
        pingTask?.cancel()
        searchTask?.cancel()
        sizeTask?.cancel()
        recoverTask?.cancel()
        socket?.cancel(with: .goingAway, reason: nil)
    }

    /// The pane came on screen: start the own browser, or connect to the one it showed. The start does not hang on the view: a pane
    /// that goes and comes back meanwhile finds it still under way.
    func show() {
        shown = true
        if browserId.isEmpty { Task { await ensure() } } else { connect() }
    }

    /// `again`: a repeated try; the reason of the last one stays until this one has gone through.
    func ensure(again: Bool = false) async {
        guard !starting else { return }
        starting = true
        if !again {
            error = ""
            pause = 0
        }
        let mine = choice
        defer { if mine == choice { starting = false } }
        do {
            let response: BrowserEnsureResponse = try await client.post("\(apiBase)/browser/ensure")
            guard mine == choice else { return }
            if let id = response.id, !id.isEmpty {
                error = ""
                pause = 0
                gone = false
                watchingAgent = false
                watchedProfile = ""
                agentClosed = false
                searchTask?.cancel()
                if id != browserId { forgetPicture() }
                browserId = id
                connect()
            } else {
                error = response.error ?? L("Error")
            }
        } catch is CancellationError {
            // The pane went while the browser was being fetched again; `show` connects when it returns.
        } catch {
            guard mine == choice else { return }
            self.error = error.localizedDescription
            // Not reached (no network, the server still starting): the next try may get through. A refusal would only be repeated.
            if error is URLError || (error as? APIError).map({ $0.status >= 500 }) == true { tryAgain() }
        }
    }

    /// Tries to start again as long as the pane is on screen, ever more rarely: after 2, 4, 8 … 30 seconds.
    private func tryAgain() {
        guard shown else { return }
        pause = min(max(pause * 2, 2_000_000_000), 30_000_000_000)
        recoverTask = Task { [weak self, pause] in
            try? await Task.sleep(nanoseconds: pause)
            guard !Task.isCancelled, let self, self.shown, !self.watchingAgent else { return }
            await self.ensure(again: true)
        }
    }

    /// Another browser is meant from now on: a start still under way no longer counts.
    private func choose() {
        choice += 1
        told.say("")
        starting = false
        error = ""
        gone = false
        ensuredForIncident = false
        closeSocket()
        searchTask?.cancel()
        searchTask = nil
        recoverTask?.cancel()
        recoverTask = nil
    }

    /// Switch to an agent browser — its profile is remembered (see `watchedProfile`).
    func watch(agent browser: AgentBrowserInfo) {
        choose()
        watchingAgent = true
        watchedProfile = browser.profile
        agentClosed = false
        browserId = browser.id
        forgetPicture()
        connect()
    }

    func stopWatching() {
        choose()
        watchingAgent = false
        watchedProfile = ""
        agentClosed = false
        browserId = ""
        forgetPicture()
        Task { await ensure() }
    }

    /// The pane left the screen: no stream, and nothing under way opens one.
    func hide() {
        shown = false
        told.say("")
        closeSocket()
        searchTask?.cancel()
        searchTask = nil
        recoverTask?.cancel()
        recoverTask = nil
        // The try to get it back ends with the pane: coming back is a new occasion, otherwise a browser gone meanwhile stays "closed".
        ensuredForIncident = false
    }

    /// The own browser only: the server refuses to end an agent's. One that could not be ended goes on running and stays on screen.
    func restart() async {
        guard !browserId.isEmpty, !watchingAgent else { return }
        let mine = choice
        let id = browserId
        guard await told.send({ _ = try await client.send("/api/browsers/\(id)", method: .delete) }), mine == choice else { return }
        choose()
        browserId = ""
        forgetPicture()
        await ensure()
    }

    private func forgetPicture() {
        renderer.clear()
        hasPicture = false
        held = false
        locked = false
        displaySize = .zero
    }

    /// The chosen agent profile's session is gone — or only its stream (app in the background, network change, gateway restart):
    /// find the newest session of the same profile and attach to it. Only while the surface is meant to be connected —
    /// `disconnect` aborts, a new `connect` keeps searching. The list is the same as in the drawer (`GET /api/browsers`).
    ///
    /// `except`: an id that is certainly dead (the server sent `gone`). A stream end without `gone` does NOT mean the
    /// session is gone — otherwise a living agent browser would show as "closed" permanently after every drop, precisely while
    /// signing in on the agent's behalf. The surface shows "closed" only when a list answer no longer carries the profile
    /// (a failed request is not an empty list).
    private func searchAgentsSession(except deadId: String?) {
        guard watchingAgent, !watchedProfile.isEmpty else { return }
        if deadId != nil {
            agentClosed = true
            gone = true
            forgetPicture()
        }
        searchTask?.cancel()
        let profile = watchedProfile
        let oldId = browserId
        searchTask = Task { [weak self] in
            // A stream end without gone: wait briefly, so a stream that fails again at once does not reconnect in a loop.
            if deadId == nil { try? await Task.sleep(nanoseconds: 1_000_000_000) }
            while !Task.isCancelled {
                guard let self else { return }
                let response: AgentBrowsersResponse? = try? await self.client.get("/api/browsers")
                if Task.isCancelled || !self.watchingAgent || self.watchedProfile != profile { return }
                // The list is in discovery order: the LAST session of the profile is the newest.
                if let fresh = response?.browsers.last(where: { $0.kind == "agent" && $0.profile == profile && $0.id != deadId }) {
                    if fresh.id != oldId { self.forgetPicture() }
                    self.browserId = fresh.id
                    self.gone = false
                    self.agentClosed = false
                    self.connect()
                    return
                }
                if response != nil, !self.agentClosed {
                    self.agentClosed = true
                    self.gone = true
                    self.forgetPicture()
                }
                try? await Task.sleep(nanoseconds: 2_000_000_000)
            }
        }
    }

    // ── The socket ──

    func connect() {
        guard shown, !browserId.isEmpty else { return }
        if agentClosed {
            searchAgentsSession(except: nil)
            return
        }
        closeSocket()
        let id = browserId
        var query: [URLQueryItem] = []
        if let size = Self.wireSize(box) {
            query = [URLQueryItem(name: "w", value: String(Int(size.width))), URLQueryItem(name: "h", value: String(Int(size.height)))]
        }
        let task: URLSessionWebSocketTask
        do {
            task = try client.webSocket("/api/browsers/\(id)/stream", query: query)
        } catch {
            self.error = error.localizedDescription
            return
        }
        socket = task
        // The picture of the last connection stays until the first key frame of this one replaces it.
        renderer.reset()
        task.resume()
        sendSize()

        receiveTask = Task { [weak self] in
            while !Task.isCancelled {
                let message: URLSessionWebSocketTask.Message
                do {
                    message = try await task.receive()
                } catch {
                    break
                }
                guard let self, self.socket === task else { return }
                self.unanswered = 0
                switch message {
                case .data(let data):
                    self.handleVideo(data)
                case .string(let text):
                    self.handleEvent(text, id: id)
                @unknown default:
                    break
                }
            }
            guard let self, !Task.isCancelled, self.socket === task else { return }
            self.socketEnded(id: id)
        }

        // A dead line says nothing, and the last picture stays as if it were live: three pings without any message end it here.
        unanswered = 0
        pingTask = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 5_000_000_000)
                guard !Task.isCancelled, let self, self.socket === task else { return }
                guard self.unanswered < 3 else { self.socketEnded(id: id); return }
                self.unanswered += 1
                self.send(["t": .string("ping"), "c": .number((Date().timeIntervalSince1970 * 1000).rounded())])
            }
        }
    }

    private func closeSocket() {
        receiveTask?.cancel()
        receiveTask = nil
        pingTask?.cancel()
        pingTask = nil
        sizeTask?.cancel()
        sizeTask = nil
        socket?.cancel(with: .goingAway, reason: nil)
        socket = nil
        sentSize = .zero
    }

    /// The socket ended without `gone` and without us closing it (dropped line, app in the background, gateway restart, a
    /// browser id the server no longer knows).
    private func socketEnded(id: String) {
        closeSocket()
        if watchingAgent, !watchedProfile.isEmpty {
            searchAgentsSession(except: nil)
            return
        }
        guard !ensuredForIncident else {
            gone = true
            forgetPicture()
            return
        }
        ensuredForIncident = true
        recoverTask?.cancel()
        recoverTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 1_000_000_000)
            guard !Task.isCancelled, let self, self.socket == nil, self.browserId == id, !self.watchingAgent else { return }
            await self.ensure()
        }
    }

    private func handleVideo(_ data: Data) {
        guard let frame = BrowserVideoFrame(message: data) else { return }
        renderer.render(frame)
        if !hasPicture { hasPicture = true }
    }

    private func handleEvent(_ text: String, id: String) {
        guard let data = text.data(using: .utf8),
              let message = try? JSONDecoder().decode(JSONValue.self, from: data),
              let event = message["event"]?.stringValue else { return }
        let payload = message["data"] ?? .object([:])
        switch event {
        case "hello":
            kind = payload["kind"]?.stringValue ?? "user"
            label = payload["label"]?.stringValue ?? ""
            held = payload["held"]?.boolValue ?? false
            locked = payload["locked"]?.boolValue ?? false
            applyDisplay(payload["display"])
            gone = false
            error = ""
            ensuredForIncident = false
        case "display":
            applyDisplay(payload)
        case "held":
            held = payload["held"]?.boolValue ?? false
        case "locked":
            locked = payload["locked"]?.boolValue ?? false
        case "textCut":
            let max = Int(payload["max"]?.doubleValue ?? 0)
            told.say(L("Only the first {max} characters were pasted: this place takes text only key by key.", ["max": max.formatted()]))
        case "gone":
            closeSocket()
            if watchingAgent, !watchedProfile.isEmpty {
                searchAgentsSession(except: id)
                return
            }
            gone = true
            forgetPicture()
        default:
            // `pong` carries only the round trip; that it came at all is counted at the socket.
            break
        }
    }

    private func applyDisplay(_ value: JSONValue?) {
        guard let width = value?["w"]?.doubleValue, let height = value?["h"]?.doubleValue, width > 0, height > 0 else { return }
        let size = CGSize(width: width, height: height)
        if size != displaySize { displaySize = size }
    }

    private func send(_ object: [String: JSONValue]) {
        guard let socket,
              let data = try? JSONEncoder().encode(JSONValue.object(object)),
              let text = String(data: data, encoding: .utf8) else { return }
        socket.send(.string(text)) { _ in }
    }

    func send(_ input: BrowserInput) {
        if case .text(let text, paste: true) = input {
            let n = text.utf16.count
            told.say(n > BrowserInput.textMax
                ? L("Nothing was pasted: the text has {n} characters, at most {max} are possible.", ["n": n.formatted(), "max": BrowserInput.textMax.formatted()])
                : "")
            if n > BrowserInput.textMax { return }
        }
        send(input.message)
    }

    // ── Size: the pane's box decides the window ──

    /// Called on every layout of the pane. Debounced: a rotation or the keyboard sliding in lays out several times in a row,
    /// and every `size` resizes the browser window on the server.
    func layout(box newBox: CGSize) {
        box = newBox
        sizeTask?.cancel()
        sizeTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: 150_000_000)
            guard !Task.isCancelled else { return }
            self?.sendSize()
        }
    }

    private func sendSize() {
        guard socket != nil, let size = Self.wireSize(box), size != sentSize else { return }
        sentSize = size
        send(["t": .string("size"), "w": .number(Double(size.width)), "h": .number(Double(size.height))])
    }

    /// Whole CSS pixels; nil for a box that is not laid out yet.
    private static func wireSize(_ box: CGSize) -> CGSize? {
        guard box.width > 50, box.height > 50 else { return nil }
        return CGSize(width: box.width.rounded(.down), height: box.height.rounded(.down))
    }
}

struct BrowserPane: View {
    @ObservedObject var model: BrowserSessionModel
    let active: Bool
    @State private var keyboard = false

    @Environment(\.scenePhase) private var scenePhase
    /// Nobody looks at an app in the background either: its stream would go on counting as a viewer.
    private var onScreen: Bool { active && scenePhase != .background }

    var body: some View {
        VStack(spacing: 0) {
            if model.watchingAgent || model.kind == "agent" {
                agentRow
            }
            if model.held && !model.gone {
                heldStrip
            }
            ToldLine(told: model.told).padding(.horizontal, 12)

            if model.agentClosed {
                // The agent's session is gone, the next one of the same profile comes with its next run — the
                // model then attaches by itself. No "Start browser": that belonged to the own browser, and
                // "Own browser" at the top leads back there.
                Text(L("The agent's browser is closed."))
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
                    .padding(.horizontal, 24)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                    .accessibilityIdentifier("browser-agent-closed")
            } else if !model.error.isEmpty || model.gone {
                VStack(spacing: 12) {
                    Text(model.error.isEmpty ? L("Browser was closed.") : model.error)
                        .font(.caption)
                        .foregroundStyle(.secondary)
                        .multilineTextAlignment(.center)
                    PillButton(title: L("Start browser"), prominent: true) {
                        Task { await model.ensure() }
                    }
                    .accessibilityIdentifier("browser-start")
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                GeometryReader { geo in
                    ZStack(alignment: .bottomTrailing) {
                        BrowserDisplay(
                            renderer: model.renderer,
                            displaySize: model.displaySize,
                            keyboard: keyboard && active && !model.locked,
                            onInput: { model.send($0) },
                            onKeyboardChange: { up in
                                if keyboard != up { keyboard = up }
                            }
                        )

                        if model.locked {
                            // Over the last picture too: it is an old one, and nothing in it can be pressed.
                            lockedNote
                        } else if !model.hasPicture && active {
                            // Animate only in the visible tab — a permanent animation in a hidden pane never lets the app
                            // come to rest.
                            CbLoading(label: L("Browser starting …"))
                                .frame(maxWidth: .infinity, maxHeight: .infinity)
                                .background(CbColor.ground)
                                .allowsHitTesting(false)
                        }

                        if !model.locked {
                            keyboardButton
                                .padding(10)
                        }
                    }
                    .onAppear { model.layout(box: geo.size) }
                    .onChange(of: geo.size) { _, size in model.layout(box: size) }
                }
            }
        }
        .background(CbColor.ground)
        .task {
            if onScreen { model.show() }
        }
        .onChange(of: onScreen) { _, isOnScreen in
            if isOnScreen {
                model.show()
            } else {
                keyboard = false
                model.hide()
            }
        }
        .onDisappear { model.hide() }
    }

    private var agentRow: some View {
        HStack(spacing: 6) {
            Circle().fill(Color.accentColor).frame(width: 6, height: 6)
            Text(L("Agent browser") + (model.label.isEmpty ? "" : " · \(model.label)"))
                .font(.caption2)
                .foregroundStyle(.secondary)
                .lineLimit(1)
            Spacer()
            PillButton(title: L("Own browser")) { model.stopWatching() }
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 6)
        .overlay(alignment: .bottom) { CbHairline() }
    }

    /// Slim and quiet: the agent's turn is working in this browser. Input is still allowed — it is information, not a lock.
    private var heldStrip: some View {
        HStack(spacing: 6) {
            Circle().fill(Color.accentColor).frame(width: 5, height: 5)
            Text(L("Agent has control"))
                .cbFont(11, weight: .medium)
                .foregroundStyle(Color.accentColor)
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 4)
        .background(Color.accentColor.opacity(0.10))
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("browser-held")
    }

    private var lockedNote: some View {
        VStack(spacing: 6) {
            Text(L("cbase is signing in here"))
                .cbFont(14, weight: .semibold)
            Text(L("Until that is done, nobody can watch or type here. If a one-time code is needed, enter it on the card in the chat."))
                .font(.caption)
                .foregroundStyle(.secondary)
        }
        .multilineTextAlignment(.center)
        .padding(.horizontal, 24)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(CbColor.ground)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("browser-locked")
    }

    /// The keyboard has no field of its own: the picture is the field, characters go straight into the focused element of the
    /// page.
    private var keyboardButton: some View {
        Button { keyboard.toggle() } label: {
            Image(systemName: keyboard ? "keyboard.chevron.compact.down" : "keyboard")
                .font(.symbol(13, weight: .medium))
                .foregroundStyle(keyboard ? Color.accentColor : Color.secondary)
                .frame(width: 34, height: 34)
                .background(CbColor.surface, in: Circle())
                .overlay { Circle().stroke(Color.secondary.opacity(0.18)) }
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("browser-keyboard-toggle")
        .accessibilityLabel(keyboard ? L("Hide keyboard") : L("Keyboard"))
    }
}

// ── Left drawer: agent browsers ─────────────────────────────────────────
//
// No tab list: the tabs are Chrome's own, in the picture.
struct BrowserSidebar: View {
    @ObservedObject var model: BrowserSessionModel
    @EnvironmentObject private var state: AppState
    @State private var agentBrowsers: [AgentBrowserInfo] = []

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 8) {
                HStack {
                    SectionLabel(text: L("Agent browser"))
                    Spacer()
                    PillButton(title: L("Refresh")) { Task { await loadAgents() } }
                }
                // Empty is not unknown: "no agent browser" only once the list has answered.
                if loaded && agentBrowsers.isEmpty {
                    Text(L("No agent browser active.")).font(.caption).foregroundStyle(.secondary)
                }
                // One name per row, on the right the tab count and a dot while the agent is currently steering the browser —
                // no sentence on it (a description on every row, and a dot on every row even for an idle one, was far too long).
                ForEach(agentBrowsers) { browser in
                    let selected = model.watchingAgent && !browser.profile.isEmpty && model.watchedProfile == browser.profile
                    Button {
                        model.watch(agent: browser)
                        state.closeDrawersAfterChoice()
                    } label: {
                        HStack(spacing: 7) {
                            Text(Self.name(browser))
                                .cbFont(12.5, weight: selected ? .semibold : .regular)
                                .lineLimit(1)
                            Spacer(minLength: 6)
                            if browser.controlsCurrently(now: now) {
                                Circle().fill(Color.accentColor).frame(width: 6, height: 6)
                                    .accessibilityLabel(L("in use##controlling"))
                            }
                            Text(verbatim: "\(browser.tabs)")
                                .font(.caption2)
                                .monospacedDigit()
                                .foregroundStyle(.secondary)
                        }
                        .padding(.horizontal, 9)
                        .padding(.vertical, 6)
                        .cbSelection(selected, in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("browser-agent-row")
                }

                // An agent's browser belongs to its run: only the own one can be started anew.
                if !model.watchingAgent {
                    Divider().padding(.vertical, 6)
                    PillButton(title: L("Restart browser")) { Task { await model.restart() } }
                        .accessibilityIdentifier("browser-restart")
                    ToldLine(told: model.told)
                }
            }
            .padding(.horizontal, 14)
            .padding(.bottom, 14)
        }
        // Poll on a clock while the drawer is open: which agents are browsing (and which one steers) changes
        // with each of their runs. Also at once when the surface has switched to a new session.
        .task {
            while !Task.isCancelled {
                await loadAgents()
                try? await Task.sleep(nanoseconds: 10_000_000_000)
            }
        }
        .onChange(of: model.browserId) { Task { await loadAgents() } }
    }

    /// Loaded means: the list has answered once for THIS workspace.
    private var loaded: Bool { loadedFor != nil && loadedFor == state.activeWorkspaceId }
    @State private var loadedFor: String?
    @State private var now: Double = Date().timeIntervalSince1970 * 1000

    /// The short name: the server names the chat or the subagent; its folder name is not a name.
    static func name(_ browser: AgentBrowserInfo) -> String {
        browser.label.isEmpty || browser.label == browser.profile ? L("Agent browser") : browser.label
    }

    private func loadAgents() async {
        guard let client = state.client, let workspaceId = state.activeWorkspaceId else { return }
        // A failure is not an empty list: only an answer sets list and flag.
        guard let response: AgentBrowsersResponse = try? await client.get(
            "/api/browsers",
            query: [URLQueryItem(name: "workspaceId", value: workspaceId)]
        ) else { return }
        guard workspaceId == state.activeWorkspaceId else { return }
        agentBrowsers = response.browsers.filter { $0.kind == "agent" }
        now = Date().timeIntervalSince1970 * 1000
        loadedFor = workspaceId
    }
}
