import SwiftUI

/// The sheet behind the pill "N running tasks": the iOS counterpart of the pill's sheet on the web
/// (`web/src/components/chat/TasksPill.tsx`). Presented from the chat root (`ChatView`), never from the run row's cell.
///
/// It carries what the former chips above the input field said: the description of every background command and
/// monitor (fallback "No description"), wake time with countdown, reason and follow-up prompt of the wakeup, the two
/// explanatory sentences. Plus subagents, with "Open" (the subagent sheet, with the subagent selected) and "Stop" where the
/// server has a human stop (`RunningTasks.hasStop`). The list reads the model LIVE: an entry that ends drops out.
///
/// WORKFLOWS stand here in full, with the SAME cards as in the subagent sheet (`DynWorkflowCard`, `GraphRunCard`): phases,
/// agents, tokens, stop. A short row with "Open" would only lead to the same card one sheet further. A tap on a
/// workflow agent pushes its page (`DynWorkflowAgentPage`) in this sheet, so the card keeps its expanded phases on the way
/// back; "Open" of a graph workflow shows its child chat.
///
/// A `ScrollView` with surfaces (`CbPane`), as the subagent sheet — NOT a `List`: a list animates the height of its row on its own,
/// so on unfolding a phase its title slid across the table below it and back (seen on the device). `.bordered` buttons, stop
/// with a confirmation like in the subagent sheet and in the tree.
struct RunningTasksSheet: View {
    @ObservedObject var model: ChatViewModel
    /// "Open" of a subagent: the root closes this sheet and then opens the subagent sheet.
    let onOpen: (RunningTasks.Item) -> Void
    /// "Open" of a graph workflow with the id of its child chat: the root closes this sheet and then shows the chat.
    let onOpenChat: (String) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var now = Date()
    @State private var stopQuestion: RunningTasks.Item?
    @State private var stops: Set<String> = []
    /// The pushed pages: a workflow agent (`DynTreeSelection`), above it the page of one of its calls (block id). ONE path for
    /// both: with `navigationDestination(item:)` for the agent, the link to a call above it opened nothing.
    @State private var path = NavigationPath()
    /// The workflow agent whose page is (or was last) pushed — its transcript carries the calls.
    @State private var wfAgent: DynTreeSelection?

    var body: some View {
        let tasks = model.runningTasks
        // The order of the list stays: subagents, workflows, then commands, monitors and the wakeup.
        let agents = tasks.item.filter { $0.kind == .agent }
        let workflows = tasks.item.filter { $0.kind == .workflow || $0.kind == .graph }
        let others = tasks.item.filter { p in !agents.contains { $0.key == p.key } && !workflows.contains { $0.key == p.key } }
        NavigationStack(path: $path) {
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    if !agents.isEmpty { pane(agents) }
                    if !workflows.isEmpty {
                        VStack(alignment: .leading, spacing: 6) {
                            ForEach(workflows) { p in card(p) }
                        }
                    }
                    if !others.isEmpty { pane(others) }
                    footnote(tasks)
                }
                .padding(16)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .cbSheetBase()
            .overlay {
                if tasks.item.isEmpty {
                    Text(L("Nothing is running alongside right now."))
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                        .accessibilityIdentifier("chat-tasks-empty")
                }
            }
            .navigationTitle(L("Running tasks"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { SheetClose(identifier: "chat-tasks-close") { dismiss() } }
            .navigationDestination(for: DynTreeSelection.self) { selection in agentPage(selection) }
            // A step of the agent's transcript leads to the page of its call, as in the subagent sheet.
            .navigationDestination(for: String.self) { id in
                if let wfAgent, let wf = model.dynAgent(wfAgent), let block = findChatBlock(id, in: model.dynAgentSteps(wfAgent)) {
                    BlockPage(block: block, root: false, live: wf.run.status == "running" && wf.row.agent.status == "running")
                } else {
                    Text(L("This call is no longer available"))
                        .foregroundStyle(.secondary)
                        .modifier(SheetHeader(title: "", root: false))
                }
            }
        }
        .task {
            // "since …" and the wakeup's countdown, only while the sheet is up.
            while !Task.isCancelled {
                now = Date()
                try? await Task.sleep(nanoseconds: 1_000_000_000)
            }
        }
        .confirmationDialog(
            stopTitle(stopQuestion?.kind),
            isPresented: Binding(get: { stopQuestion != nil }, set: { if !$0 { stopQuestion = nil } }),
            titleVisibility: .visible
        ) {
            Button(stopButton(stopQuestion?.kind), role: .destructive) {
                guard let p = stopQuestion else { return }
                stopQuestion = nil
                stop(p)
            }
            Button(L("Cancel"), role: .cancel) { stopQuestion = nil }
        } message: {
            Text(stopText(stopQuestion?.kind))
        }
    }

    /// The short rows on one surface, a hairline between two of them.
    private func pane(_ items: [RunningTasks.Item]) -> some View {
        CbPane {
            ForEach(items) { p in
                if p.key != items.first?.key { CbSeparator() }
                row(p)
            }
        }
    }

    /// A workflow in full: the card of the subagent sheet, which brings its own surface.
    @ViewBuilder
    private func card(_ p: RunningTasks.Item) -> some View {
        if p.kind == .graph {
            if let run = model.graphView(p.reference) {
                GraphRunCard(model: model, run: run, now: now, onOpen: onOpenChat)
            }
        } else if let run = model.dynTree.runs.first(where: { $0.runId == p.reference }) {
            DynWorkflowCard(model: model, run: run, now: now) { selection in
                wfAgent = selection
                path.append(selection)
            }
        }
    }

    /// The page of a workflow agent. It stays while the run ends (the tree keeps the run, only the list drops it).
    @ViewBuilder
    private func agentPage(_ selection: DynTreeSelection) -> some View {
        Group {
            if let wf = model.dynAgent(selection) {
                DynWorkflowAgentPage(model: model, run: wf.run, row: wf.row)
            }
        }
        .navigationTitle(L("Workflow agent"))
        .navigationBarTitleDisplayMode(.inline)
    }

    private func row(_ p: RunningTasks.Item) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .firstTextBaseline, spacing: 10) {
                Image(systemName: symbol(p.kind))
                    .foregroundStyle(.tint)
                    .frame(width: 20)
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 2) {
                    Text(name(p))
                        .font(.body)
                        .lineLimit(3)
                    Text(subline(p))
                        .font(.footnote)
                        .monospacedDigit()
                        .foregroundStyle(.secondary)
                }
            }
            if p.kind == .wakeup {
                Text(L("The chat is woken at the given time by itself — until then you can keep writing."))
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
                if !p.reason.isEmpty { detail(L("Reason"), p.reason) }
                if !p.prompt.isEmpty { detail(L("Then"), p.prompt, mono: true) }
            }
            let open = p.kind == .agent
            let stop = RunningTasks.hasStop(p)
            if open || stop {
                HStack(spacing: 8) {
                    if open {
                        Button(L("Open")) { onOpen(p) }
                            .accessibilityIdentifier("chat-task-open")
                    }
                    if stop {
                        Button(stops.contains(p.key) ? L("Stopping…") : L("Stop"), role: .destructive) { stopQuestion = p }
                            .disabled(stops.contains(p.key))
                            .accessibilityIdentifier("chat-task-stop")
                    }
                }
                .buttonStyle(.bordered)
                .controlSize(.small)
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("chat-task-\(p.kind.rawValue)")
    }

    @ViewBuilder
    private func footnote(_ tasks: RunningTasks.Result) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            if tasks.item.contains(where: { $0.kind == .command || $0.kind == .monitor }) {
                Text(L("Keeps running alongside while the chat stays responsive. As soon as it finishes, the agent evaluates the result on its own."))
            }
            if !tasks.complete {
                Text(L("This chat's workflows have not loaded yet — more may be running."))
                    .accessibilityIdentifier("chat-tasks-incomplete")
            }
        }
        .font(.footnote)
        .foregroundStyle(.secondary)
        .fixedSize(horizontal: false, vertical: true)
        .padding(.horizontal, 14)
    }

    private func detail(_ title: String, _ value: String, mono: Bool = false) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(title)
                .font(.caption)
                .foregroundStyle(.secondary)
            Text(value)
                .font(mono ? .footnote.monospaced() : .footnote)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    private func symbol(_ kind: RunningTasks.Kind) -> String {
        switch kind {
        case .agent: return "person"
        case .workflow: return "point.3.connected.trianglepath.dotted"
        case .graph: return "flowchart"
        case .command: return "terminal"
        case .monitor: return "waveform.path.ecg"
        case .wakeup: return "alarm"
        }
    }

    private func name(_ p: RunningTasks.Item) -> String {
        if p.kind == .wakeup { return L("Scheduled to continue") }
        return p.name.isEmpty ? L("No description") : p.name
    }

    /// "Subagent · for 1m 05s", "Alarm · at 14:05 · in 19:58", "Subagent · waits until 14:05": the same parts as on the
    /// web; the duration in the run row's format (`formatDuration`).
    private func subline(_ p: RunningTasks.Item) -> String {
        let kind = L(RunningTasks.kindWord[p.kind] ?? "")
        let time: String
        if p.kind == .wakeup, let until = p.until {
            let target = Date(timeIntervalSince1970: until / 1000)
            time = "\(L("at {time}", ["time": target.formatted(date: .omitted, time: .shortened)])) · \(L("in {time}", ["time": Self.durationShort(target.timeIntervalSince(now))]))"
        } else if p.waitsForLogin {
            time = L("waiting for your sign-in")
        } else if p.kind == .agent, let until = p.until {
            time = SubagentEntry.waitingUntilText(Date(timeIntervalSince1970: until / 1000))
        } else if let since = p.since {
            time = L("for {duration}", ["duration": ChatViewModel.formatDuration(max(0, Int(now.timeIntervalSince(Date(timeIntervalSince1970: since / 1000)))))])
        } else {
            time = ""
        }
        return time.isEmpty ? kind : "\(kind) · \(time)"
    }

    /// Remaining time "4:07" or "1:02:30" (the form of the old wakeup card, `durationShort` on the web).
    static func durationShort(_ seconds: TimeInterval) -> String {
        let total = max(0, Int(seconds.rounded()))
        let h = total / 3600, m = (total % 3600) / 60, s = total % 60
        return h > 0 ? String(format: "%d:%02d:%02d", h, m, s) : String(format: "%d:%02d", m, s)
    }

    private func stopTitle(_ kind: RunningTasks.Kind?) -> String {
        switch kind {
        case .monitor: return L("Stop this monitor?")
        case .wakeup: return L("Stop this wakeup?")
        default: return L("Stop this subagent?")
        }
    }

    private func stopButton(_ kind: RunningTasks.Kind?) -> String {
        switch kind {
        case .monitor: return L("Stop monitor")
        case .wakeup: return L("Stop wakeup")
        default: return L("Stop")
        }
    }

    private func stopText(_ kind: RunningTasks.Kind?) -> String {
        switch kind {
        case .monitor: return L("The monitor's command ends; the main agent learns about it in its next turn.")
        case .wakeup: return L("The chat will then not be woken; the main agent learns about it in its next turn.")
        default: return L("The main agent receives a “stopped by the human” result and keeps working.")
        }
    }

    private func stop(_ p: RunningTasks.Item) {
        stops.insert(p.key)
        Task {
            switch p.kind {
            case .monitor: await model.stopMonitor(p.reference)
            case .wakeup: await model.stopWakeup()
            default: await model.stopAgent(p.reference)
            }
            stops.remove(p.key)
        }
    }
}
