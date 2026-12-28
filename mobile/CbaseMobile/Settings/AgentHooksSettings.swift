import SwiftUI

// ── Hooks ───────────────────────────────────────────────────────────────────
struct HooksSettingsView: View {
    @EnvironmentObject private var session: SessionStore
    @EnvironmentObject private var state: AppState
    @State private var hooks: [AgentHook] = []
    /// What the server holds.
    @State private var saved: [AgentHook] = []
    @State private var events: [String] = ["PreToolUse", "PostToolUse", "UserPromptSubmit"]
    @State private var status = ""
    @State private var loaded = false
    /// The blocks below with something typed and not saved.
    @State private var unsaved: Set<String> = []

    var body: some View {
        // `ScrollViewReader`: the approvals input scrolls itself to the middle once the keyboard appears
        // (`HooksApprovalsSection`) — the list's keyboard avoidance pushed it behind the glass header bar on first focus
        // (measured seven times out of twelve).
        ScrollViewReader { role in
        CbList {
            CbSettingGroup(
                title: L("Hooks"),
                hint: L("Shell commands on agent events. Only for third-party models.")
            ) {
                // The group carries a row and not just its header: a section without a row is nothing to rely on in a
                // `List` — and "+ Hook" is the action that belongs to this heading.
                Button(L("+ Hook")) {
                    hooks.append(AgentHook(event: events.first ?? "PreToolUse", matcher: "*", command: ""))
                }
                .accessibilityIdentifier("hook-add")
            }
            // One section per hook: that is a FORM (picker, two fields, delete) and not a setting with a control on the
            // right — the row form did not fit.
            ForEach($hooks) { $hook in
                Section {
                    Picker(L("Event"), selection: $hook.event) {
                        ForEach(events, id: \.self) { event in
                            Text(event).tag(event)
                        }
                    }
                    TextField(L("Tool pattern (regex) or *"), text: $hook.matcher)
                        .font(.system(.body, design: .monospaced))
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                    TextField(L("Shell command"), text: $hook.command, axis: .vertical)
                        .cbFont(12, design: .monospaced)
                        .lineLimit(1...4)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                    Button(L("Remove"), role: .destructive) {
                        hooks.removeAll { $0.id == hook.id }
                    }
                }
            }
            // "Save" stands there only once there is something to save.
            if hooks != saved || !status.isEmpty { Section {
                if hooks != saved {
                    Button(L("Save")) { Task { await save() } }
                        .disabled(!loaded)
                        .accessibilityIdentifier("hooks-save")
                }
                if !status.isEmpty {
                    Text(status).font(.caption).foregroundStyle(.secondary)
                }
            } }

            // The three further blocks of the hooks page — as in the web client, in the same order. Each brings its own
            // state, its own loading and its own status (HooksExtras.swift) so that the failure of one route does not take
            // the other two with it.
            HooksApprovalsSection(machines: state.machines, role: role, unsaved: $unsaved)
            HooksWebSearchSection(unsaved: $unsaved)
            HooksReadAloudSection(unsaved: $unsaved)
        }
        }
        .navigationTitle(L("Hooks"))
        .navigationBarTitleDisplayMode(.inline)
        .cbPageBack(unsaved: hooks != saved || !unsaved.isEmpty, identifier: "hooks-back")
        .task { await load() }
    }

    private func load() async {
        guard let client = session.client else { return }
        do {
            let response: AgentHooksResponse = try await client.get("/api/agent-hooks")
            hooks = response.hooks
            saved = response.hooks
            if !response.events.isEmpty { events = response.events }
            loaded = true
        } catch {
            status = error.localizedDescription
        }
    }

    private func save() async {
        guard let client = session.client else { return }
        // The PUT replaces the list and names the one the changes were made on: hooks saved elsewhere in the meantime are a 409. They are
        // shown together with the changes made here, and the human saves again.
        struct Body: Encodable { let hooks: [AgentHook]; let base: [AgentHook] }
        status = L("Saving…")
        do {
            let response: AgentHooksResponse = try await client.put(
                "/api/agent-hooks",
                body: Body(hooks: hooks.filter { !$0.command.trimmingCharacters(in: .whitespaces).isEmpty }, base: saved)
            )
            hooks = response.hooks
            saved = response.hooks
            status = L("Saved.")
        } catch {
            if let e = error as? APIError, e.code == "CHANGED", let now = AgentHook.list(e.body?["hooks"]) {
                hooks = AgentHook.withOwnChanges(stored: now, base: saved, own: hooks)
                saved = now
            }
            status = error.localizedDescription
        }
    }
}
