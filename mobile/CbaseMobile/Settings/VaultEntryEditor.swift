import SwiftUI

// Writing a login, new (`base` nil) or in place of `base`. What is typed stays in this sheet; if the vault closes meanwhile, saving opens it again. A login
// that was changed on another device meanwhile is never overwritten silently: what only one side changed is kept from there, what both changed the person
// chooses, and until then the form is locked. When the vault closes, what is stored and was not changed goes from the form (`hidden`), and saving puts it back.
struct VaultEntryEditor: View {
    @ObservedObject var places: VaultPlaces
    @EnvironmentObject private var vault: VaultStore
    @Environment(\.dismiss) private var dismiss
    @State private var base: VaultEntry?
    /// Where the stored values in the form come from. It stays when `base` goes because the login was deleted elsewhere: they still have to leave the screen.
    @State private var origin: VaultEntry?
    @State private var draft: VaultDraft
    /// Kept over a second try: an answer that got lost must not leave the login there twice.
    @State private var id: String
    @State private var visible = false
    @State private var pasted = ""
    @State private var running = false
    @State private var error = ""
    @State private var conflict: VaultConflict?
    /// The stored login a save has put back into the places of the hidden values, as long as the vault stays open.
    @State private var stored: VaultDraft?
    /// Stored values that are not in the form any more, because the vault has closed: empty means "as it is".
    @State private var hidden: Set<VaultDraft.Field> = []
    /// Something was changed before the vault closed.
    @State private var changed = false
    /// The standing permission was not given on this device, and the person lets it go on: for exactly what the text named when they said so.
    @State private var agreed: VaultReadable?
    /// It is another one by now than the form showed: nothing is saved until the person has seen that.
    @State private var permissionChanged = false
    /// Counts the attempts that ended with something to say: each one brings it into view, also when it is the same as before.
    @State private var attempts = 0
    @State private var askDiscard = false
    /// As the form was opened: without a change it closes without a question.
    @State private var before: VaultDraft
    private let hadPermission: Bool
    private static let top = "top"

    init(places: VaultPlaces, base: VaultEntry?, draft: VaultDraft) {
        self.places = places
        hadPermission = base?.permission != nil
        _base = State(initialValue: base)
        _origin = State(initialValue: base)
        _draft = State(initialValue: draft)
        _before = State(initialValue: draft)
        _id = State(initialValue: base?.id ?? VaultRandom.id())
    }

    var body: some View {
        NavigationStack {
            ScrollViewReader { list in
                form
                    .onChange(of: attempts) { withAnimation { list.scrollTo(Self.top, anchor: .top) } }
            }
            .navigationTitle(base == nil ? L("Add login") : L("Edit login"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                SheetClose(identifier: "vault-edit-close", label: L("Cancel"), locked: running) { if typed { askDiscard = true } else { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button(running ? L("Saving…") : L("Save")) { Task { await save() } }
                        .disabled(running || conflict != nil || draft.sites.allSatisfy(\.isEmpty) || draft.scopes.isEmpty || (draft.password.isEmpty && draft.totp == nil && pasted.isEmpty && hidden.isDisjoint(with: [.password, .totp])))
                        .accessibilityIdentifier("vault-edit-save")
                }
            }
            .interactiveDismissDisabled(running || typed)
            .confirmationDialog(L("Discard what you typed?"), isPresented: $askDiscard, titleVisibility: .visible) {
                Button(L("Discard changes"), role: .destructive) { close() }
                Button(L("Cancel"), role: .cancel) {}
            }
        }
        .vaultPage()
        .onChange(of: vault.isOpen) { _, open in if !open { hide() } }
    }

    /// The vault has closed: nothing that is stored stays on screen or in memory here, only what the person changed.
    private func hide() {
        guard origin != nil else { return }
        changed = typed
        conflict = nil
        stored = nil
        for field in [VaultDraft.Field.password, .note, .totp] where draft.same(field, as: before) && !before.same(field, as: VaultDraft()) {
            hidden.insert(field)
            draft.take(field, from: VaultDraft())
        }
        for field in [VaultDraft.Field.password, .note, .totp] { before.take(field, from: VaultDraft()) }
        visible = false
    }

    /// Why the form is locked, `nil` = it is not.
    private var locked: String? { conflict != nil ? Self.chooseFirst : running ? L("Saving…") : nil }
    private static var chooseFirst: String { L("Until you have chosen, nothing can be changed in the form.") }

    /// The form with the stored values in the places of the hidden ones. Opens the vault; closed again before they arrive, they come into no form.
    private func shown(_ draft: VaultDraft) async throws -> VaultDraft {
        guard !hidden.isEmpty, let origin else { return draft }
        let stored = try await vault.stored(origin)
        guard vault.isOpen else { throw CancellationError() }
        self.stored = stored
        var out = draft
        for field in hidden where draft.same(field, as: VaultDraft()) { out.take(field, from: stored) }
        return out
    }

    private var typed: Bool { changed || draft != before || !pasted.isEmpty }
    private var given: VaultReadable? { base.flatMap(vault.gaveStanding) }
    /// Without a website that can use it the permission ends, and nothing goes to the server in readable form.
    private var usable: Bool { draft.sites.contains { VaultSite.origin($0).map(VaultSite.takesStanding) == true } }
    private var word: VaultWord { !usable ? .ends : given != nil ? .given : agreed.map(VaultWord.agreed) ?? .ends }

    /// What the places chosen for it cost their agents, for the websites as far as they are typed.
    private var cost: String {
        let sites = draft.sites.filter { $0.contains { ".:".contains($0) } }.compactMap(VaultSite.origin)
        return places.costs(vault.entries, .init(sites: sites, domains: base?.domains ?? [], scopes: base?.scopes ?? []), chosen: draft.scopes)
    }

    private var form: some View {
        CbForm {
            // At the top, and brought into view: whoever saves from the bottom of the form would not see why it stays.
            VaultErrorSection(text: error).id(Self.top)
            if let conflict { conflictSection(conflict).id(Self.top) }
            if permissionChanged {
                VaultNoticeSection(text: L("The standing permission of this login was changed on another device meanwhile. Look at it below, then save again."), identifier: "vault-edit-permission").id(Self.top)
            }
            if !hidden.isEmpty {
                VaultNoticeSection(text: L("The vault has closed. What you have not changed is hidden and stays as it is when you save."), identifier: "vault-edit-hidden", button: L("Show it again")) {
                    Task { await showAgain() }
                }
                .vaultLocked(locked)
            }
            sites
            login
            code
            Section {
                TextField(hidden.contains(.note) ? L("Note: unchanged") : L("Note"), text: $draft.note, axis: .vertical)
                    .lineLimit(2...8)
                    .vaultField()
                    .vaultLocked(locked)
                    .accessibilityIdentifier("vault-edit-note")
            }
            Section {
                NavigationLink {
                    CbList {
                        if !cost.isEmpty { VaultNoticeSection(text: cost, identifier: "vault-scope-cost") }
                        VaultScopeChoice(places: places, scopes: $draft.scopes)
                    }
                        .navigationTitle(L("Allowed in"))
                        .navigationBarTitleDisplayMode(.inline)
                } label: {
                    CbSettingRow(title: L("Allowed in"), hint: draft.scopes.isEmpty ? L("Choose at least one place.") : places.words(draft.scopes), withInfo: false)
                }
                .vaultLocked(locked)
                .accessibilityIdentifier("vault-edit-scopes")
            } footer: {
                if base?.permission != nil, !usable {
                    Text(L("The standing permission ends with this change: only for websites over https.")).accessibilityIdentifier("vault-edit-standing-ends")
                } else if let given {
                    Text(given != base?.permission ? L("The standing permission goes on with the new values, but without the one-time code: that was not given on this device.") : L("The standing permission goes on with the new values."))
                }
            }
            if !cost.isEmpty { VaultNoticeSection(text: cost, identifier: "vault-edit-cost") }
            if let permission = base?.permission, given == nil, usable {
                Section {
                    Toggle(L("Keep the standing permission"), isOn: Binding(get: { agreed != nil }, set: { agreed = $0 ? permission : nil }))
                        .font(.subheadline)
                        .vaultLocked(locked)
                        .accessibilityIdentifier("vault-edit-standing")
                } footer: {
                    Text(permission == .passwordAndCode
                        ? L("It was not given on this device. If you keep it, the server gets the new password and the key for the one-time codes in readable form. Otherwise you confirm every sign-in again.")
                        : L("It was not given on this device. If you keep it, the server gets the new password in readable form. Otherwise you confirm every sign-in again."))
                }
            }
        }
    }

    private var sites: some View {
        Section {
            ForEach(draft.sites.indices, id: \.self) { i in
                TextField("shop.example.com", text: Binding(get: { draft.sites.indices.contains(i) ? draft.sites[i] : "" }, set: { if draft.sites.indices.contains(i) { draft.sites[i] = $0 } }))
                    .keyboardType(.URL)
                    .textContentType(.URL)
                    .vaultField()
                    .vaultLocked(locked)
                    .accessibilityLabel(L("Website"))
                    .accessibilityIdentifier("vault-edit-site-\(i)")
            }
            .onDelete { if draft.sites.count > 1 { draft.sites.remove(atOffsets: $0) } }
            .deleteDisabled(locked != nil)
            if draft.sites.count < VaultContract.Limits.sites {
                Button(L("Add another address")) { draft.sites.append("") }
                    .font(.subheadline)
                    .vaultLocked(locked)
                    .accessibilityIdentifier("vault-edit-site-add")
            }
        } header: {
            Text(L("Website")).textCase(nil)
        } footer: {
            Text(L("The exact address of the sign-in page. A login is used nowhere else."))
        }
    }

    private var login: some View {
        Section {
            // Neither field is marked as user name or password: iOS would offer to save them, as the login of cbase itself.
            TextField(L("User name"), text: $draft.username)
                .vaultField()
                .vaultLocked(locked)
                .accessibilityIdentifier("vault-edit-username")
            HStack {
                Group {
                    if visible {
                        TextField(L("Password"), text: $draft.password)
                            .cbFont(15, design: .monospaced)
                            .vaultField()
                    } else {
                        SecureField(hidden.contains(.password) ? L("Password: unchanged") : L("Password"), text: $draft.password)
                    }
                }
                .vaultLocked(locked)
                .accessibilityIdentifier("vault-edit-password")
                Button { visible.toggle() } label: { Image(systemName: visible ? "eye.slash" : "eye").font(.symbol(15)).frame(width: 34, height: 28).contentShape(Rectangle()) }
                    .buttonStyle(.borderless)
                    .accessibilityLabel(visible ? L("Hide password") : L("Show password"))
                    .accessibilityIdentifier("vault-edit-eye")
            }
        }
    }

    private var code: some View {
        Section {
            if draft.totp != nil {
                CbSettingRow(title: L("One-time code"), hint: L("Stored")) {
                    Button(L("Remove"), role: .destructive) { draft.totp = nil }
                        .buttonStyle(.borderless)
                        .font(.subheadline)
                        .vaultLocked(locked)
                        .accessibilityIdentifier("vault-edit-code-remove")
                }
            } else {
                TextField(hidden.contains(.totp) ? L("Key for one-time codes: unchanged") : L("Key for one-time codes"), text: $pasted)
                    .vaultField()
                    .vaultLocked(locked)
                    .accessibilityIdentifier("vault-edit-code")
            }
        } footer: {
            if draft.totp == nil { Text(L("Optional. The website shows it when you set up an authenticator app, often as “can't scan the code”. Paste the key or the address that begins with otpauth.")) }
        }
    }

    // ── Changed elsewhere ──

    @ViewBuilder private func conflictSection(_ conflict: VaultConflict) -> some View {
        Section {
            if let entry = conflict.entry, let secret = conflict.secret {
                Text(L("This login was changed on another device meanwhile. You both changed: {fields}.", ["fields": conflict.both.map(\.word).joined(separator: ", ")])).font(.subheadline)
                VStack(alignment: .leading, spacing: 3) {
                    Text(verbatim: entry.sites.map(VaultSite.shown).joined(separator: ", "))
                    if !entry.username.isEmpty { Text(verbatim: entry.username) }
                    if conflict.both.contains(.password) { Text(secret.password.utf8.elementsEqual(conflict.mine.password.utf8) ? L("The same password as here") : L("Another password than here")) }
                    Text(locDateTime(locDate(fromServer: entry.updatedAt))).foregroundStyle(.secondary)
                }
                .font(.footnote)
                if entry.permission == nil, hadPermission {
                    Text(L("Its standing permission is off now, whichever version you take: you confirm every sign-in.")).font(.footnote).accessibilityIdentifier("vault-conflict-permission")
                }
                Button(L("Take the other version")) {
                    settle(conflict, taking: conflict.both)
                }
                .accessibilityIdentifier("vault-conflict-theirs")
                Button(L("Keep mine")) {
                    settle(conflict, taking: [])
                    // With another permission than the form showed the person looks first.
                    if !permissionChanged { Task { await save() } }
                }
                .accessibilityIdentifier("vault-conflict-mine")
            } else {
                Text(L("This login was deleted on another device meanwhile.")).font(.subheadline)
                Button(L("Save it as a new one")) {
                    id = VaultRandom.id()
                    settle(conflict, taking: [])
                    Task { await save() }
                }
                .accessibilityIdentifier("vault-conflict-new")
                Button(L("Leave it deleted"), role: .destructive) { dismiss() }
                    .accessibilityIdentifier("vault-conflict-deleted")
            }
        } footer: {
            Text(Self.chooseFirst).accessibilityIdentifier("vault-conflict-locked")
        }
        // The question comes up above, where nobody who listens has asked for it.
        .onAppear { AccessibilityNotification.Announcement(Self.chooseFirst).post() }
    }

    /// The password goes before its field does, or iOS offers to save it, as the one of cbase.
    private func close() {
        draft.password = ""
        dismiss()
    }

    /// From here on the form stands on the login as it is now, or on none if it was deleted.
    private func settle(_ found: VaultConflict, taking fields: [VaultDraft.Field]) {
        var next = found.mine
        if let theirs = found.theirs { for field in fields { next.take(field, from: theirs) } }
        fill(next, over: found.theirs ?? stored)
        if found.entry?.permission != base?.permission { agreed = nil }
        base = found.entry
        origin = found.entry ?? origin
        permissionChanged = found.asksPermission
        if permissionChanged { attempts += 1 }
        conflict = nil
        stored = nil
    }

    /// The whole login in the form: nothing is hidden any more, and all of it counts as changed.
    private func fill(_ whole: VaultDraft, over stored: VaultDraft?) {
        draft = whole
        if let stored { before = stored }
        pasted = ""
        hidden = []
        changed = true
    }

    private func showAgain() async {
        do {
            let whole = try await shown(draft), touched = typed, left = pasted
            fill(whole, over: stored)
            pasted = left
            changed = touched
            stored = nil
        } catch is CancellationError {
        } catch { self.error = vaultErrorText(error) }
        if !error.isEmpty { attempts += 1 }
    }

    // ── Saving ──

    /// What is typed, in the form that is stored; the sentence of what is wrong otherwise.
    private func checked() -> Result<VaultDraft, VaultFormFault> {
        var out = draft
        out.sites = []
        for typed in draft.sites where !typed.trimmingCharacters(in: .whitespaces).isEmpty {
            guard let origin = VaultSite.origin(typed) else { return .failure(.init(text: L("“{text}” is no address of a website.", ["text": typed]))) }
            if !out.sites.contains(origin) { out.sites.append(origin) }
        }
        if out.sites.isEmpty { return .failure(.init(text: L("Enter the address of the website."))) }
        if out.totp == nil, !pasted.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            guard let totp = VaultTotp.pasted(pasted) else { return .failure(.init(text: L("This is no key for one-time codes."))) }
            out.totp = totp
        }
        typealias Limits = VaultContract.Limits
        if out.username.utf16.count > Limits.username || out.password.utf16.count > Limits.password { return .failure(.init(text: L("User name or password is too long."))) }
        if out.note.utf16.count > Limits.note { return .failure(.init(text: L("The note is too long: at most {n} characters.", ["n": locFormattedInt(Limits.note)]))) }
        // One line each: a line break in a user name could not be bound, and no form takes one in a password.
        if [out.username, out.password].contains(where: { $0.unicodeScalars.contains { $0.properties.generalCategory == .control } }) { return .failure(.init(text: L("User name and password must not contain a line break."))) }
        out.note = String(String.UnicodeScalarView(out.note.unicodeScalars.filter { $0.properties.generalCategory != .control || ["\n", "\r", "\t"].contains($0) }))
        return .success(out)
    }

    private func save() async {
        guard !running else { return }
        defer { if conflict != nil || permissionChanged || !error.isEmpty { attempts += 1 } }
        error = ""
        permissionChanged = false
        let ready: VaultDraft
        switch checked() {
        case .failure(let fault): return error = fault.text
        case .success(let draft): ready = draft
        }
        running = true
        await write(ready)
        running = false
    }

    private func write(_ checked: VaultDraft) async {
        do {
            switch try await vault.save(merging: try await shown(checked), id: id, replacing: base, standing: word, had: hadPermission) {
            case .fine: break
            case .bothKept: vault.note = L("The login was also changed on another device. Both changes are kept.")
            case .permissionEnded: vault.note = L("The login is saved. Its standing permission is off now: you confirm every sign-in.")
            case .permissionLost: vault.note = L("The login is saved. Its standing permission ended: the server's key file for the vault is missing.")
            }
            close()
        } catch is CancellationError {
        } catch let found as VaultConflict {
            // Closed by now: what is stored comes into no form. Saving again asks for the vault and finds the same.
            guard vault.isOpen else { return }
            // Only the permission is open: nothing in the login itself to choose from.
            if found.entry != nil, found.both.isEmpty { return settle(found, taking: []) }
            conflict = found
        } catch {
            self.error = vaultErrorText(error)
        }
    }
}

private struct VaultFormFault: Error { let text: String }
