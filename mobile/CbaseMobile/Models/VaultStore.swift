import Combine
import CryptoKit
import Foundation

// The password vault of the signed-in account on this device: what the server says, the open key, and every change. The pages are in
// Settings/Vault*.swift, the bytes in VaultCrypto.swift, this device's own way in is VaultLock.swift.
//
// What is secret here lives in two places: `opened` (the vault key) and `shown` (the one login on screen). `drop()` lets go of both; it runs when the
// app goes to the background, when the last vault page closes, two minutes after the opening, and when the session ends. Nothing of the vault is written to
// disk, not even the ciphertexts.
//
// No UIKit: web/test/ios-vault-gateway.test.mjs runs this file with the real gateway on the other end.

/// Why a page asks for the password instead of a face or finger.
enum VaultAskReason: Equatable {
    case noBiometry, notEnrolled, changed, removed, chosen
    case failed(String)
}

struct VaultAsk: Identifiable, Equatable {
    let id = UUID()
    let reason: VaultAskReason
    /// The password from before an administrator's reset opens the vault, not the one that signs in.
    let former: Bool
}

enum VaultProblem: LocalizedError, Equatable {
    /// The vault cannot be used until the person has looked at what the server says (`VaultStore.verdict`).
    case verdict
    /// Neither a device nor a password opens it.
    case noWayIn
    /// The ciphertext does not belong to this login: changed on the server without the key.
    case unreadable(String)
    case tooLarge
    /// Something readable would go to the server that nobody on this device has agreed to. The page asks, nothing was sent.
    case notAgreed
    /// The answer names another login, an older state, or is none the contract knows. Nothing is taken over from it.
    case notAsAsked
    /// Whoever takes the server over can try passwords on the vault's wrap: this one would not last.
    case weakPassword
    /// Of the two old passwords after an administrator's reset it is the one of the vault.
    case wrongFormer
    /// Switched off here, the login would be allowed nowhere, which the vault does not take.
    case lastPlace
    case manyPlaces
    /// Nothing can be set aside with this server, or no more of it.
    case tooOld
    case manyAside

    var errorDescription: String? {
        switch self {
        case .verdict: L("Look at your vault under Settings, Logins first. The server answered with something unexpected.")
        case .noWayIn: L("Your password can't open the vault right now: the server's key file for it is missing. A device with Face ID or Touch ID still can.")
        case .unreadable(let site): L("“{site}” can't be read. It was changed on the server without your key. Delete it, or ask the administrator.", ["site": site])
        case .tooLarge: L("This login is too large. Shorten its note.")
        case .notAgreed: L("The server would get this password in readable form. Nothing was sent.")
        case .notAsAsked: L("The server's answer does not fit this login, so nothing was taken over from it. Look whether your change was saved.")
        case .weakPassword: L("This password is too easy to guess for a vault. Choose another one under “Change password”.")
        case .wrongFormer: L("The password from before the reset is wrong. If you don't remember it, leave the field empty.")
        case .lastPlace: L("This login is allowed nowhere else. Open it to choose another place, or delete it.")
        case .tooOld: L("This server is too old for this. It has to be updated first.")
        case .manyAside: L("Too many suggested passwords wait to be confirmed. Discard some under Settings, Logins first.")
        case .manyPlaces: L("A login can be allowed in at most {n} places.", ["n": VaultContract.Limits.scopes])
        }
    }
}

/// What a person agrees to give the server in readable form. The ONE value that travels from the question to the request: what is sent is made of it,
/// never of what the server says about the login.
enum VaultReadable: Equatable, Sendable {
    case password
    /// And the key for the one-time codes.
    case passwordAndCode

    func covers(_ other: VaultReadable) -> Bool { self == .passwordAndCode || other == .password }
}

extension VaultEntry {
    /// The standing permission as the server shows it.
    var permission: VaultReadable? { standing ? standingTotp ? .passwordAndCode : .password : nil }
    /// This state is not older than the other one. `accessRev` alone moves on with places and permission.
    func follows(_ other: VaultEntry) -> Bool { rev >= other.rev && accessRev >= other.accessRev }
    func same(as other: VaultEntry) -> Bool { rev == other.rev && accessRev == other.accessRev }
}

/// The person's word on the standing permission of a login that is written.
enum VaultWord: Equatable {
    /// It ends with the write: every sign-in is confirmed again.
    case ends
    /// As it was given on this device before.
    case given
    /// What was asked and answered just now.
    case agreed(VaultReadable)
}

/// Somebody else changed the entry meanwhile. The person chooses; nothing is merged or overwritten silently.
struct VaultConflict: Error {
    /// `nil`: deleted elsewhere.
    let entry: VaultEntry?
    let secret: VaultSecret?
    /// What was to be saved, with everything only the other side changed, and what both changed.
    let mine: VaultDraft
    var both: [VaultDraft.Field] = []
    /// The standing permission is another one there by now, and covers something nobody on this device has agreed to.
    var asksPermission = false

    /// What stands there now.
    var theirs: VaultDraft? {
        guard let entry, let secret else { return nil }
        return VaultDraft(entry, secret)
    }
}

/// What a form holds while a login is written.
struct VaultDraft: Equatable {
    var sites: [String] = [""]
    var username = ""
    var password = ""
    var note = ""
    var totp: VaultTotp?
    var scopes: [VaultScope] = [.everywhere]

    enum Field: CaseIterable {
        case sites, username, password, note, totp, scopes
        var word: String {
            switch self {
            case .sites: L("Website")
            case .username: L("User name")
            case .password: L("Password")
            case .note: L("Note")
            case .totp: L("One-time code")
            case .scopes: L("Allowed in")
            }
        }
    }

    func same(_ field: Field, as other: VaultDraft) -> Bool {
        switch field {
        case .sites: Set(sites) == Set(other.sites)
        case .username: username.utf8.elementsEqual(other.username.utf8)
        case .password: password.utf8.elementsEqual(other.password.utf8)
        case .note: note.utf8.elementsEqual(other.note.utf8)
        case .totp: totp == other.totp
        case .scopes: Set(scopes) == Set(other.scopes)
        }
    }

    mutating func take(_ field: Field, from other: VaultDraft) {
        switch field {
        case .sites: sites = other.sites
        case .username: username = other.username
        case .password: password = other.password
        case .note: note = other.note
        case .totp: totp = other.totp
        case .scopes: scopes = other.scopes
        }
    }

    /// Both have changed the login. What only the other side changed is taken over, so an old password never comes back with a change of the note; what both
    /// changed differently is for the person to say (`both`) and stays mine here. Without `before` everything that differs is.
    func merged(with theirs: VaultDraft, before: VaultDraft?) -> (draft: VaultDraft, both: [Field]) {
        var out = self, both: [Field] = []
        for field in Field.allCases where !same(field, as: theirs) {
            guard let before else { both.append(field); continue }
            if same(field, as: before) { out.take(field, from: theirs) } else if !theirs.same(field, as: before) { both.append(field) }
        }
        return (out, both)
    }
}

extension VaultDraft {
    init(_ entry: VaultEntry, _ secret: VaultSecret) {
        self.init(sites: entry.sites, username: entry.username, password: secret.password, note: secret.note, totp: secret.totp, scopes: entry.scopes)
    }
}

/// What a saved login came to besides being saved.
enum VaultSaved: Equatable {
    case fine
    /// Another device had changed it, too; nothing contradicted, and both changes are kept.
    case bothKept
    /// It had a standing permission, and has none now: nobody said that the new password may go to the server.
    case permissionEnded
    /// The person wanted it to go on, and the server could not keep it.
    case permissionLost
}

@MainActor
final class VaultStore: ObservableObject {
    enum Phase: Equatable { case idle, loading, failed(String), oldServer, ready }

    #if DEBUG
    static let lock: VaultLock = InjectedVaultLock.chosen ?? BiometricVaultLock()
    /// On a busy machine a UI test needs longer for one form than a person.
    static let openFor: Duration = .seconds(ProcessInfo.processInfo.environment["CBASE_VAULT_OPEN_FOR"].flatMap(Double.init) ?? 120)
    #else
    static let lock: VaultLock = BiometricVaultLock()
    static let openFor: Duration = .seconds(120)
    #endif
    /// How this device is called in the list of devices. The app sets the name (UIKit).
    static var deviceLabel = "iPhone"
    /// Ends when the app is in front. The app sets it (`VaultCover`).
    static var untilInFront: @MainActor () async -> Void = {}

    @Published private(set) var phase: Phase = .idle
    @Published private(set) var status: VaultStatus?
    @Published private(set) var entries: [VaultEntry] = []
    /// What the last answer means against what this device remembers.
    @Published private(set) var verdict: VaultVerdict = .fine
    @Published private(set) var isOpen = false
    /// The login on screen with its values; gone with `drop`.
    @Published private(set) var shown: (id: String, rev: Int, secret: VaultSecret)?
    /// The password is asked for; the topmost page shows the sheet.
    @Published private(set) var asking: VaultAsk?
    /// Said once, on the page that is open: a way in that could not be set up.
    @Published var note = ""

    /// The sign-ins agents wait for.
    private(set) lazy var logins = LoginStore(vault: self)

    private unowned let session: SessionStore
    private var opened: (vault: OpenVault, until: ContinuousClock.Instant)?
    /// Counts `drop`: closed, left, locked, signed out.
    private var drops = 0
    /// What an order began with. It is noted ONCE, before the first wait, goes through every step, and is compared after every wait (`still`): closed
    /// meanwhile is closed, no question of the system comes up any more, nothing leaves, and a late answer opens nothing. What a request that was sent has
    /// come to belongs to the account it was sent for, whoever is signed in by then.
    struct Began {
        fileprivate let drops: Int
        fileprivate let owner: String
        let client: APIClient
        let memory: VaultMemory
    }
    /// The key a rotation is about to put in the place of the open one: its arrival closes nothing.
    private var making: Int?
    /// In the background nothing is kept open, not even what a request under way brings.
    private var away = false
    private var closing: Task<Void, Never>?
    private var waiting: CheckedContinuation<OpenVault, Error>?
    /// Server and account everything above belongs to.
    private var owner = ""
    /// Only the answer to the latest question counts. Whoever asked an earlier one waits for that answer, too: it was asked for later and says at least as much.
    private var round = 0
    private var question: Task<Asked?, Never>?
    /// What a question for the state has come to. `nobody`: nothing was asked, nobody is signed in.
    enum Asked { case heard, failed(String), nobody }
    /// The newest state of the logins this session has seen, and of the vault it was in: a list that goes behind it is an older one.
    private var newest: (seen: VaultSeen, entries: [VaultEntry])?
    /// The vault that opened with another key than the one this device knows, although it is said to be the same.
    private var foreign: VaultStatus.Vault?
    private var pages: [UUID] = []
    private var watching: Set<AnyCancellable> = []

    init(session: SessionStore) {
        self.session = session
        // Signed out, ended, another account or server: nothing of the former one stays.
        session.$phase.dropFirst().sink { [weak self] phase in
            guard let self, phase != .ready, phase != .startingEnvironment else { return }
            self.drop()
        }.store(in: &watching)
        session.$user.map { $0?.username }.removeDuplicates().dropFirst().sink { [weak self] _ in self?.forget() }.store(in: &watching)
    }

    var vault: VaultStatus.Vault? { status?.vault }
    var client: APIClient? { session.client }
    var biometry: VaultBiometry { Self.lock.biometry }
    /// The names a password must not contain.
    var forbiddenNames: [String] { [session.user?.username ?? ""] + PasswordRule.hostParts(URL(string: session.serverAddress)?.host ?? "") }
    /// The vault stands and may be used: `olderRevision` is told, the others wait for the person.
    var usable: Bool { vault != nil && [.fine, .olderRevision].contains(verdict) }
    /// The vault may be used, and this device or the password opens it.
    var canOpen: Bool { usable && ((enrolled && biometry != .none) || vault.map { [.current, .former].contains($0.password.state) } == true) }
    /// This device opens the vault by itself.
    var enrolled: Bool { deviceWrap != nil }
    var ownDeviceId: String { PushNotifications.installationID }

    // ── Loading ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

    private func forget() {
        drop()
        logins.forget()
        round += 1
        question = nil
        foreign = nil
        phase = .idle
        status = nil
        entries = []
        verdict = .fine
        note = ""
        owner = ""
        newest = nil
    }

    private var who: String? { session.client == nil ? nil : session.user.map { "\(session.memory.server)|\($0.username)" } }

    func begin() throws -> Began {
        guard let client = session.client, let who else { throw CancellationError() }
        return Began(drops: drops, owner: who, client: client, memory: session.memory)
    }
    func still(_ began: Began) throws { if began.drops != drops || Task.isCancelled { throw CancellationError() } }
    /// The same account of the same server is signed in.
    func here(_ began: Began) -> Bool { who == began.owner }

    /// `quietly`: a look after an unclear answer; if that fails, too, the pages stay as they are.
    @discardableResult
    func load(quietly: Bool = false) async -> Asked {
        guard let client = session.client, let mine = who else { return .nobody }
        if mine != owner {
            // Empty: nothing was loaded yet in this session, and what the person did at a card until now is theirs.
            if !owner.isEmpty { forget() }
            owner = mine
        }
        round += 1
        let own = round
        if status == nil { phase = .loading }
        let asked = Task { await ask(own, client, quietly) }
        question = asked
        var came = await asked.value
        while came == nil, owner == mine, let latest = question { came = await latest.value }
        return came ?? .nobody
    }

    /// One question and its answer; `nil`: a newer question is under way.
    private func ask(_ own: Int, _ client: APIClient, _ quietly: Bool) async -> Asked? {
        do {
            // Only what changed, as long as there is something to change; after an older state the whole one.
            let since = verdict == .fine ? vault : nil
            let query = since.map { [URLQueryItem(name: "since", value: String($0.revision)), URLQueryItem(name: "epoch", value: $0.epoch)] } ?? []
            let fresh: VaultStatus = try await client.get("/gw/vault", query: query, timeout: 20)
            guard own == round else { return nil }
            take(fresh)
            phase = .ready
            return .heard
        } catch {
            guard own == round else { return nil }
            let text = vaultErrorText(error, changing: false)
            if !quietly || status == nil { phase = (error as? APIError)?.status == 404 ? .oldServer : .failed(text) }
            return .failed(text)
        }
    }

    /// The state as it is now, for a step that must not go by an older one.
    private func hear(_ began: Began) async throws {
        let key = usable ? vault?.keyGen : nil
        let asked = await load(quietly: true)
        guard here(began), !Task.isCancelled else { throw CancellationError() }
        switch asked {
        case .nobody: throw CancellationError()
        case .failed(let text): throw APIError(status: 0, message: text)
        case .heard: if usable, let key, vault?.keyGen != key { throw APIError(status: 409, message: "", code: "KEY_GEN") }
        }
    }

    /// Right before something readable leaves: the server would refuse a change of an old state, but would have seen the password by then.
    func look(_ began: Began) async throws {
        try await hear(began)
        guard usable else { throw VaultProblem.verdict }
        try still(began)
    }

    /// What this device remembers of the vault of the person signed in, under whatever user id the server names now.
    private var remembered: VaultSeen? {
        let memory = session.memory
        return [session.user.flatMap { memory.userId(of: $0.username) }, status?.userId].compactMap { $0 }.compactMap(memory.seen).first
    }

    private func take(_ fresh: VaultStatus) {
        let before = vault?.keyGen, used = usable, memory = session.memory, name = session.user?.username ?? ""
        status = fresh
        if let known = memory.userId(of: name), known != fresh.userId, memory.seen(known) != nil {
            // Another user id for this name would make the device forget the vault it knows.
            verdict = fresh.vault == nil ? .gone : .otherEpoch
        } else {
            memory.remember(userId: fresh.userId, of: name)
            verdict = VaultVerdict.of(fresh.vault?.seen, seen: memory.seen(fresh.userId))
        }
        // Until the server shows another vault again, or the person has said so: what was found out by opening it, no list takes back.
        if let foreign, let now = fresh.vault, now.epoch == foreign.epoch, now.keyGen == foreign.keyGen, now.password.id == foreign.password.id { verdict = .otherEpoch } else { foreign = nil }
        guard let vault = fresh.vault else {
            entries = []
            newest = nil
            if used { drop() }
            return
        }
        if vault.full { entries = [] }
        for change in vault.entries {
            entries.removeAll { $0.id == change.id }
            if case .entry(let entry) = change { entries.append(entry) }
        }
        // Switched off, on whatever device: what was given here is over, and the next permission is asked for again.
        for (id, code) in memory.standing(fresh.userId) {
            let now = entries.first { $0.id == id }?.permission
            if now == nil || (code && now == .password) { memory.rememberStanding(id, code: now == nil ? nil : false, fresh.userId) }
        }
        if usable {
            if goesBehind(vault.seen) { verdict = .olderRevision } else { newest = (vault.seen, entries) }
        }
        entries = sorted(entries)
        if verdict == .fine { memory.remember(vault.seen, fresh.userId) }
        // The key in memory opens nothing any more.
        if (used && !usable) || (before != nil && before != vault.keyGen && making != vault.keyGen && opened?.vault.keyGen != vault.keyGen) { drop() }
        if let shown, !entries.contains(where: { $0.id == shown.id && $0.rev == shown.rev }) { self.shown = nil }
    }

    /// A login in a state from before the one that is known, or one that is missing although the vault has not changed: the server went back, whatever
    /// revision it names.
    private func goesBehind(_ now: VaultSeen) -> Bool {
        guard let newest, newest.seen.epoch == now.epoch else { return false }
        return newest.entries.contains { known in entries.first { $0.id == known.id }.map { !$0.follows(known) } ?? (now.revision <= newest.seen.revision) }
    }

    /// The server has confirmed one's own write: that much is known, before the next list says what it likes.
    private func book(_ entry: VaultEntry, _ began: Began) {
        guard here(began) else { return }
        let booked = { (all: [VaultEntry]) in all.first { $0.id == entry.id }.map(entry.follows) ?? true ? all.filter { $0.id != entry.id } + [entry] : all }
        entries = sorted(booked(entries))
        if let newest { self.newest = (newest.seen, booked(newest.entries)) }
    }

    private func sorted(_ all: [VaultEntry]) -> [VaultEntry] { all.sorted { ($0.host, $0.username.lowercased(), $0.id) < ($1.host, $1.username.lowercased(), $1.id) } }

    /// The person has read what the server says and goes on with it: an older state, a vault set up anew, or none.
    func accept() {
        guard let status, let name = session.user?.username else { return }
        let memory = session.memory
        if verdict == .otherEpoch || verdict == .gone {
            for userId in Set([memory.userId(of: name) ?? status.userId, status.userId]) {
                forgetDevice(userId, memory)
                memory.forgetStanding(userId)
                memory.remember(nil, userId)
            }
            memory.remember(userId: status.userId, of: name)
        }
        memory.remember(status.vault?.seen, status.userId)
        foreign = nil
        newest = status.vault.map { ($0.seen, entries) }
        verdict = .fine
    }

    /// The deliberate step for a server that was set back on purpose.
    func forgetServer() async {
        drop()
        foreign = nil
        session.forgetServer()
        // Signed in here with the proof just now: that much is known again.
        if let name = session.user?.username {
            session.memory.rememberProof(name)
            session.memory.rememberSignIn(name)
        }
        await load()
    }

    // ── Opening ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

    private var deviceWrap: VaultWrap? {
        guard let status, let id = session.memory.deviceWrap(status.userId) else { return nil }
        return vault?.wraps.first { $0.id == id && $0.kind == "device" && $0.keyGen == vault?.keyGen }
    }

    /// The open vault: the one that is open already, or a face, a finger or the password. `again`: asks in any case (the export).
    /// Throws `CancellationError` when the person declines, or has left since the order began. An order calls it once and hands the vault on.
    func open(_ began: Began, again: Bool = false) async throws -> OpenVault {
        try still(began)
        if !again, let opened, opened.until > .now { return opened.vault }
        if status == nil { await load() }
        guard here(began) else { throw CancellationError() }
        guard usable, let status, let vault else {
            if case .failed(let text) = phase { throw APIError(status: 0, message: text) }
            throw VaultProblem.verdict
        }
        try still(began)
        var reason = VaultAskReason.notEnrolled
        if let wrap = deviceWrap {
            do {
                return try keep(try await openByDevice(wrap, vault, status.userId, began), began, used: wrap)
            } catch let error as VaultLockError {
                switch error {
                case .cancelled: throw CancellationError()
                case .password: reason = .chosen
                case .changed: reason = .changed
                case .unavailable: reason = .noBiometry
                case .failed(let text): reason = .failed(text)
                }
            } catch VaultCryptoError.unreadable {
                // The half in the app's folder is another one than when the wrap was made.
                reason = .changed
            }
        } else if biometry == .none {
            reason = .noBiometry
        } else if session.memory.deviceWrap(status.userId) != nil {
            reason = .removed
        }
        guard [.current, .former].contains(vault.password.state) else { throw VaultProblem.noWayIn }
        refuse()
        // The device's question has been waited for.
        try still(began)
        let open = try await withCheckedThrowingContinuation { waiting in
            self.waiting = waiting
            asking = VaultAsk(reason: reason, former: vault.password.state == .former)
        }
        try still(began)
        return open
    }

    private func openByDevice(_ wrap: VaultWrap, _ vault: VaultStatus.Vault, _ userId: String, _ began: Began) async throws -> OpenVault {
        let secret = try await readLock(began.memory.keyName(userId), L("Open your vault"))
        let key = try VaultWrapBinding(kind: .device, userId: userId, wrapId: wrap.id, keyGen: vault.keyGen).open(wrap.cipher, with: Self.lock.wayKey(secret))
        return try recognized(OpenVault(vaultKey: key, userId: userId, keyGen: vault.keyGen), vault, began)
    }

    /// Epoch and key generation are the server's word, and so is the wrap that the password opens: it could hold a key of its own under them. Every opening
    /// goes through here, before anything is read or written with the key. A key this device has not seen yet is taken, and recognized from then on.
    private func recognized(_ open: OpenVault, _ vault: VaultStatus.Vault, _ began: Began) throws -> OpenVault {
        try still(began)
        let memory = began.memory
        guard var seen = memory.seen(open.userId), seen.epoch == vault.epoch, seen.keyGen == open.keyGen else { return open }
        guard let known = seen.key else {
            seen.key = open.mark
            memory.remember(seen, open.userId)
            return open
        }
        if known == open.mark { return open }
        foreign = vault
        verdict = .otherEpoch
        drop()
        throw VaultProblem.verdict
    }

    /// The vault with the password its wrap was made with. The server gives the wrap out only for the proof of that password.
    private func openByPassword(_ password: String, _ began: Began) async throws -> OpenVault {
        guard usable, let status, let vault else { throw VaultProblem.verdict }
        guard [.current, .former].contains(vault.password.state) else { throw VaultProblem.noWayIn }
        guard let parameters = SignInParameters(salt: vault.password.salt, iterations: vault.password.iterations) else { throw SignInRefused.parameters }
        let keys = await PasswordKeys.derive(password, parameters)
        try still(began)
        struct Wrap: Decodable { let id: String; let keyGen: Int; let cipher: String }
        let wrap: Wrap = try await began.client.vault(.post, "/password-wrap", body: ProofBody(proof: keys.proof))
        guard wrap.keyGen == vault.keyGen else { throw APIError(status: 409, message: "", code: "KEY_GEN") }
        let key = try VaultWrapBinding(kind: .password, userId: status.userId, wrapId: wrap.id, keyGen: wrap.keyGen).open(wrap.cipher, with: keys.kek)
        return try recognized(OpenVault(vaultKey: key, userId: status.userId, keyGen: wrap.keyGen), vault, began)
    }

    /// The person's answer to `ask`, and to no other question: one that was closed, or whose vault was locked, opens nothing any more, also not when
    /// the next one has come up meanwhile. Throws what the sheet shows; the question stays then.
    func answer(_ ask: VaultAsk, _ password: String, enrol: Bool) async throws {
        let began = try begin()
        let stands = { if self.asking?.id != ask.id { throw CancellationError() } }
        try stands()
        let vault = try await openByPassword(password, began)
        try stands()
        if enrol { await enrolQuietly(vault, began) }
        try stands()
        let open = try keep(vault, began)
        let waiting = waiting
        self.waiting = nil
        asking = nil
        waiting?.resume(returning: open)
    }

    /// The question is closed without an answer.
    func refuse() {
        let waiting = waiting
        self.waiting = nil
        asking = nil
        waiting?.resume(throwing: CancellationError())
    }

    /// THE place where the vault becomes open.
    @discardableResult
    private func keep(_ vault: OpenVault, _ began: Began, used wrap: VaultWrap? = nil) throws -> OpenVault {
        try still(began)
        if away { return vault }
        let until = ContinuousClock.now + Self.openFor
        opened = (vault, until)
        isOpen = true
        closing?.cancel()
        closing = Task { [weak self] in
            try? await Task.sleep(until: until, clock: .continuous)
            if !Task.isCancelled { self?.drop() }
        }
        // For the list of devices only; opening does not wait for it.
        if let wrap {
            Task { let _: VaultDone? = try? await began.client.vault(.post, "/wraps/\(wrap.id)/used", open: vault) }
        }
        return vault
    }

    /// THE place where the vault key and the login on screen are let go.
    func drop() {
        drops += 1
        closing?.cancel()
        closing = nil
        opened = nil
        if shown != nil { shown = nil }
        if isOpen { isOpen = false }
        refuse()
    }

    func wentAway() {
        away = true
        drop()
    }
    func cameBack() { away = false }

    // ── The pages ──
    // The vault stays open while one of its pages is on screen. Going from one to the next, the new one appears before the old one goes.

    var topPage: UUID? { pages.last }

    func entered(_ page: UUID) {
        pages.removeAll { $0 == page }
        pages.append(page)
        objectWillChange.send()
    }

    func left(_ page: UUID) {
        pages.removeAll { $0 == page }
        objectWillChange.send()
        guard pages.isEmpty else { return }
        drop()
        note = ""
    }

    /// Something of the vault is on screen: covered in the app switcher (`VaultCover`).
    var onScreen: Bool { !pages.isEmpty }
    /// The system's own question is open. It takes the app out of the foreground for a moment, which is no reason to cover anything.
    private(set) var prompting = false

    private func readLock(_ name: String, _ reason: String) async throws -> Data {
        prompting = true
        defer { prompting = false }
        let secret = try await Self.lock.read(name, reason: reason)
        // Nothing is shown before the app is in front again: who goes from the question straight to the app switcher takes the app out of the foreground only
        // once, at the question, and the page would stand there uncovered.
        await Self.untilInFront()
        return secret
    }

    // ── This device ──────────────────────────────────────────────────────────────────────────────────────────────────────────

    /// Face ID or Touch ID from now on. Asks once right away: the system wants the person's leave for the first use, and what was never read
    /// back is no way in. Nothing is asked or written once the vault was closed.
    private func enrol(_ open: OpenVault, _ began: Began) async throws {
        try still(began)
        let name = began.memory.keyName(open.userId), former = began.memory.deviceWrap(open.userId)
        do {
            let secret = try Self.lock.create(name)
            guard try await readLock(name, L("Open your vault with {way} from now on", ["way": biometry.name])) == secret else { throw VaultLockError.changed }
            try still(began)
            let id = VaultRandom.id()
            let cipher = try VaultWrapBinding(kind: .device, userId: open.userId, wrapId: id, keyGen: open.keyGen).seal(open.vaultKey, with: Self.lock.wayKey(secret))
            let _: VaultDone = try await began.client.vault(.post, "/wraps", body: DeviceBody(id: id, keyGen: open.keyGen, cipher: cipher, label: Self.deviceLabel, deviceId: ownDeviceId), open: open)
            began.memory.rememberDeviceWrap(id, open.userId)
        } catch {
            // Its own way in, not one that was made since.
            if began.memory.deviceWrap(open.userId) == former { forgetDevice(open.userId, began.memory) }
            throw error
        }
    }

    private func enrolQuietly(_ open: OpenVault, _ began: Began) async {
        var said = ""
        do {
            try await enrol(open, began)
            await load()
        } catch is CancellationError {
        } catch VaultLockError.cancelled {
            said = L("{way} was not switched on. Your password goes on opening the vault.", ["way": biometry.name])
        } catch VaultLockError.unavailable, VaultLockError.password {
            said = L("{way} can't be used. Allow it for cbase in the Settings app of this device.", ["way": biometry == .none ? "Face ID" : biometry.name])
        } catch VaultLockError.failed(let text) {
            said = text
        } catch {
            said = vaultErrorText(error)
        }
        if !said.isEmpty, here(began) { note = said }
    }

    /// Switches Face ID or Touch ID on for the vault. What went wrong stands in `note`.
    func enrolThisDevice() async throws {
        let began = try begin(), open = try await open(began)
        // The question for the password offers it, too.
        if !enrolled { await enrolQuietly(open, began) }
    }

    /// Of the account a step belongs to, which need not be the one signed in when it ends.
    private func forgetDevice(_ userId: String, _ memory: VaultMemory) {
        Self.lock.remove(memory.keyName(userId))
        memory.rememberDeviceWrap(nil, userId)
    }

    /// Takes a device or passkey off the vault. Returns how many sign-ins of it ended.
    @discardableResult
    func remove(_ wrap: VaultWrap) async throws -> Int {
        struct Removed: Decodable { let sessions: Int }
        let began = try begin(), open = try await open(began)
        let removed: Removed = try await change(began, open) { try await began.client.vault(.delete, "/wraps/\(wrap.id)", open: open) }
        if wrap.id == began.memory.deviceWrap(open.userId) { forgetDevice(open.userId, began.memory) }
        await load()
        return removed.sessions
    }

    // ── Logins ───────────────────────────────────────────────────────────────────────────────────────────────────────────────

    /// Everything that changes the vault goes through here, with the vault the order has opened: an answer that says the key is another one by now closes
    /// it, and after one that says something else has changed the pages show how it stands.
    func change<T>(_ began: Began, _ open: OpenVault, _ work: () async throws -> T) async throws -> T {
        try still(began)
        do {
            return try await work()
        } catch where !here(began) {
            throw error // of an account that is not signed in any more: nothing here is closed or read for it
        } catch let error as APIError where ["VAULT_LOCKED", "KEY_GEN", "NO_VAULT"].contains(error.code) {
            drop()
            await load()
            throw error
        } catch let error as APIError where ["REV", "NOT_FOUND", "VAULT_EXISTS"].contains(error.code) {
            await load()
            throw error
        } catch is DecodingError {
            await load()
            throw VaultProblem.notAsAsked
        } catch where unclear(error) {
            // It may have been done: the pages show how it stands.
            await load(quietly: true)
            throw error
        }
    }

    func secret(of entry: VaultEntry, _ open: OpenVault) throws -> VaultSecret {
        guard let secret = try? open.open(entry.cipher, as: entry.binding(in: open)) else { throw VaultProblem.unreadable(entry.host) }
        return secret
    }

    /// What is stored in the place of `base`. Opens the vault. After a new key made elsewhere `base` opens no more; then it is the login as it stands
    /// now, and saving finds out whether anything but the key has changed.
    func stored(_ base: VaultEntry) async throws -> VaultDraft {
        let open = try await open(begin())
        if let secret = try? secret(of: base, open) { return VaultDraft(base, secret) }
        let now = entries.first { $0.id == base.id } ?? base
        return VaultDraft(now, try secret(of: now, open))
    }

    /// Opens the vault and puts the login's values on screen (`shown`).
    @discardableResult
    func reveal(_ entry: VaultEntry) async throws -> VaultSecret {
        if let shown, shown.id == entry.id, shown.rev == entry.rev { return shown.secret }
        let secret = try secret(of: entry, try await open(begin()))
        // Closed between the answer and here: what was let go does not come back.
        if isOpen { shown = (entry.id, entry.rev, secret) }
        return secret
    }

    /// What of this login's standing permission was given on this device: only that goes on with new values without a question. The server's word alone
    /// sends nothing in readable form.
    func gaveStanding(_ entry: VaultEntry) -> VaultReadable? {
        guard let now = entry.permission, let mine = status.flatMap({ session.memory.standing($0.userId)[entry.id] }) else { return nil }
        return mine && now == .passwordAndCode ? .passwordAndCode : .password
    }

    /// What may leave in readable form with a write of `entry`, by the person's word and never more than the permission covers. `nil` = it ends.
    private func sends(_ entry: VaultEntry?, _ word: VaultWord) -> VaultReadable? {
        guard let entry, let now = entry.permission else { return nil }
        switch word {
        case .ends: return nil
        case .given: return gaveStanding(entry)
        case .agreed(let agreed): return now.covers(agreed) ? agreed : now
        }
    }

    /// Booked under the login that was asked for, whatever the answer says. `sent`: what the person agreed to; the server's word can only take away from it.
    private func remember(_ id: String, _ sent: VaultReadable?, now: VaultReadable?, _ userId: String, _ memory: VaultMemory) {
        memory.rememberStanding(id, code: sent != nil && now != nil ? sent == .passwordAndCode && now == .passwordAndCode : nil, userId)
    }

    /// An answer counts only for the login that was asked for, in the state that was to come. Any other is none: the list is read anew, the person told.
    private func expected(_ entry: VaultEntry, _ id: String, _ rev: Int, orLater: Bool = false) async throws {
        guard entry.wellFormed, entry.id == id, orLater ? entry.rev >= rev : entry.rev == rev else {
            await load()
            throw VaultProblem.notAsAsked
        }
    }

    /// Saves a login that may have been changed elsewhere as well. What only the other side changed is taken over from there, places and standing permission
    /// included; `VaultConflict` where both changed the same, or where going on would send something nobody has agreed to here.
    /// `had`: the login had a standing permission when the person began, even if `base` says by now that it has none.
    func save(merging draft: VaultDraft, id: String, replacing base: VaultEntry?, standing word: VaultWord = .ends, had: Bool = false) async throws -> VaultSaved {
        let began = try begin(), open = try await open(began), had = had || base?.permission != nil
        var draft = draft, base = base, merged = false
        // Somebody writes all the time, or the server says so: at some point the person hears it.
        for _ in 0..<3 {
            do {
                let saved = try await write(draft, id, base, word, began, open)
                guard saved == .fine else { return saved }
                // Taken away on the other device: that both changes are kept would be half of it.
                return had && base?.permission == nil ? .permissionEnded : merged ? .bothKept : .fine
            } catch let found as VaultConflict {
                guard let entry = found.entry, found.both.isEmpty, !found.asksPermission else { throw found }
                (draft, base, merged) = (found.mine, entry, true)
            }
        }
        throw APIError(status: 409, message: "", code: "REV")
    }

    /// Writes a login; `base`: the one it replaces, in the state the form stands on. `id` stays the same when a new one is tried again, so an answer that got
    /// lost does not leave two. `word`: whether the permission it had goes on, for which the new password goes to the server in readable form.
    @discardableResult
    func save(_ draft: VaultDraft, id: String, replacing base: VaultEntry?, standing word: VaultWord = .ends) async throws -> VaultSaved {
        let began = try begin()
        return try await write(draft, id, base, word, began, try await open(began))
    }

    func write(_ draft: VaultDraft, _ id: String, _ base: VaultEntry?, _ word: VaultWord, _ began: Began, _ open: OpenVault) async throws -> VaultSaved {
        if let base, !draft.password.isEmpty, sends(base, word) != nil {
            try await look(began)
            guard let now = entries.first(where: { $0.id == id }) else { throw VaultConflict(entry: nil, secret: nil, mine: draft) }
            guard now.same(as: base) else { return try await settled(now, draft, id, base, word, began, open) }
        }
        // After the look: what this device remembers may have ended with it.
        let sent = draft.password.isEmpty || !draft.sites.contains(where: VaultSite.takesStanding) ? nil : sends(base, word)
        let secret = VaultSecret(password: draft.password, note: draft.note, totp: draft.totp)
        struct Written: Decodable { let entry: VaultEntry; let standing: String? }
        do {
            let rev = base?.rev ?? 0
            let written: Written = try await change(began, open) {
                let cipher = try open.seal(secret, as: open.binding(id, rev: rev + 1, sites: draft.sites, username: draft.username))
                guard cipher.utf8.count <= VaultContract.Limits.cipher else { throw VaultProblem.tooLarge }
                // The permission goes on with the new values, otherwise it would end with the revision it was given for.
                let standing = sent.map { VaultStandingBody(password: draft.password, totp: $0 == .passwordAndCode ? draft.totp : nil) }
                return try await began.client.vault(.put, "/entries/\(id)", body: VaultEntryBody(
                    rev: rev, accessRev: base?.accessRev, keyGen: open.keyGen, sites: draft.sites, username: draft.username, hasPassword: !draft.password.isEmpty,
                    hasTotp: draft.totp != nil, hasNote: !draft.note.isEmpty, cipher: cipher, scopes: draft.scopes, standing: standing), open: open)
            }
            try await expected(written.entry, id, rev + 1)
            book(written.entry, began)
            // Before the list is read: what it shows is newer.
            remember(id, sent, now: written.entry.permission, open.userId, began.memory)
            await load()
            return base?.permission == nil ? .fine : sent == nil ? .permissionEnded : written.entry.standing ? .fine : .permissionLost
        } catch let error as APIError where error.code == "REV" {
            guard let current = error.body?["current"], let data = try? JSONEncoder().encode(current), let change = try? JSONDecoder().decode(VaultChange.self, from: data) else { throw error }
            // Closed meanwhile: what is stored comes into no question and no form. Saving again finds it again.
            try still(began)
            switch change {
            case .entry(let entry): return try await settled(entry, draft, id, base, word, began, open)
            case .deleted(let gone, let rev):
                guard gone == id, rev >= base?.rev ?? 1 else { throw VaultProblem.notAsAsked }
                throw VaultConflict(entry: nil, secret: nil, mine: draft)
            }
        }
    }

    /// `entry` stands in the place of `base` by now. An answer that got lost is one's own write; anything else is a conflict. Another login, or a state from
    /// before the one that is known, is neither: merged into this one it would bring a foreign website or a former password into it.
    private func settled(_ entry: VaultEntry, _ draft: VaultDraft, _ id: String, _ base: VaultEntry?, _ word: VaultWord, _ began: Began, _ open: OpenVault) async throws -> VaultSaved {
        let known = entries.first { $0.id == id }
        guard entry.wellFormed, entry.id == id, base.map({ entry.follows($0) && !entry.same(as: $0) }) ?? true, known.map(entry.follows) ?? true else { throw VaultProblem.notAsAsked }
        let secret = try secret(of: entry, open), theirs = VaultDraft(entry, secret)
        // `nil` if it can't be read any more: then everything that differs is for the person to say.
        let before = base.flatMap { old in (try? self.secret(of: old, open)).map { VaultDraft(old, $0) } }
        let sent = sends(entry, word), other = entry.permission != base?.permission && entry.permission != nil && sent != entry.permission
        // Everything as it was to be saved, or taken over from there: nothing is left to write.
        let next = draft.merged(with: theirs, before: before)
        if next.both.isEmpty, VaultDraft.Field.allCases.allSatisfy({ next.draft.same($0, as: theirs) }), entry.permission == nil || sent == entry.permission {
            remember(id, sent, now: entry.permission, open.userId, began.memory)
            await load()
            return base?.permission != nil && entry.permission == nil ? .permissionEnded : .fine
        }
        throw VaultConflict(entry: entry, secret: secret, mine: next.draft, both: next.both, asksPermission: other)
    }

    func delete(_ entry: VaultEntry) async throws {
        struct Rev: Encodable { let rev: Int }
        let began = try begin(), open = try await open(began)
        do {
            let _: VaultDone = try await change(began, open) { try await began.client.vault(.delete, "/entries/\(entry.id)", body: Rev(rev: entry.rev), open: open) }
        } catch let error as APIError where error.code == "NOT_FOUND" {
            // Deleted elsewhere already, which is what was asked for.
        } catch where unclear(error) && here(began) && usable && !entries.contains(where: { $0.id == entry.id }) {
            // Only the answer got lost.
        }
        began.memory.rememberStanding(entry.id, code: nil, open.userId)
        await load()
    }

    /// The places a person has chosen for a login. `nil`: done. Otherwise its places were changed on another device since the choice began, and nothing was sent or taken:
    /// this is the same change on the login as it stands now, for the person to look at.
    func allow(_ choice: PlaceChoice) async throws -> PlaceChoice? {
        let began = try begin(), open = try await open(began)
        try await look(began)
        func now() throws -> VaultEntry { if let now = entries.first(where: { $0.id == choice.entry.id }) { now } else { throw APIError(status: 404, message: "", code: "NOT_FOUND") } }
        func moved(_ now: VaultEntry) -> Bool { Set(now.scopes) != Set(choice.entry.scopes) }
        let entry = try now()
        if Set(entry.scopes) == Set(choice.scopes) { return nil }
        if moved(entry) { return choice.onto(entry) }
        do {
            try await place(entry, choice.scopes, began, open)
        } catch where !(error is CancellationError) && here(began) {
            // Changed between the reading and the change, or only the answer got lost: the list was read again with the refusal.
            guard let after = try? now(), moved(after) else { throw error }
            return Set(after.scopes) == Set(choice.scopes) ? nil : choice.onto(after)
        }
        return nil
    }

    /// The switch of one place. The login is read anew first, so every other place is kept as it is now, not as it stood on the screen.
    func allow(_ id: String, at place: VaultScope, on: Bool) async throws {
        let began = try begin()
        // Nobody shows a face for a change that cannot be made. But the list can be older than what another device did since: it is read anew before that is said.
        func onlyHere() -> Bool { !on && entries.first { $0.id == id }.map { PlaceLogins.switched($0.scopes, place, on: false).isEmpty } == true }
        if onlyHere() {
            try await look(began)
            if onlyHere() { throw VaultProblem.lastPlace }
        }
        let open = try await open(began)
        try await look(began)
        guard let now = entries.first(where: { $0.id == id }) else { throw APIError(status: 404, message: "", code: "NOT_FOUND") }
        let scopes = PlaceLogins.switched(now.scopes, place, on: on)
        if scopes == now.scopes { return }
        guard !scopes.isEmpty else { throw VaultProblem.lastPlace }
        guard scopes.count <= VaultContract.Limits.scopes else { throw VaultProblem.manyPlaces }
        try await self.place(now, scopes, began, open)
    }

    private func place(_ entry: VaultEntry, _ scopes: [VaultScope], _ began: Began, _ open: OpenVault) async throws {
        struct Scopes: Encodable { let scopes: [VaultScope]; let accessRev: Int? }
        let body = Scopes(scopes: scopes, accessRev: vault?.aside == nil ? nil : entry.accessRev)
        let _: VaultDone = try await change(began, open) { try await began.client.vault(.put, "/entries/\(entry.id)/scopes", body: body, open: open) }
        await load()
    }

    /// Whether logins typed at `origin` are offered for saving. Needs no open vault: it only keeps a question away.
    func setNever(_ origin: String, on: Bool) async throws {
        struct Never: Encodable { let origin: String; let on: Bool }
        let began = try begin()
        do {
            let _: VaultDone = try await began.client.vault(.put, "/never", body: Never(origin: origin, on: on))
        } catch where unclear(error) {
            await load(quietly: true)
            guard vault?.never?.contains(origin) == on else { throw error }
            return
        }
        await load()
    }

    private struct Switched: Decodable { let entry: VaultEntry }

    /// The standing permission for exactly `wanted`, which goes to the server in readable form, also where that is less than before. `agreed`: the person's
    /// answer to the question that named it. Without one only what was given on this device goes again; otherwise `notAgreed`, and the page has to ask.
    func setStanding(_ entry: VaultEntry, to wanted: VaultReadable, agreed: VaultReadable? = nil) async throws {
        guard entry.sites.contains(where: VaultSite.takesStanding) else { throw APIError(status: 400, message: "", code: "STANDING_HTTP") }
        guard (agreed ?? gaveStanding(entry))?.covers(wanted) == true else { throw VaultProblem.notAgreed }
        let began = try begin(), open = try await open(began)
        try await look(began)
        guard let now = entries.first(where: { $0.id == entry.id }) else { throw APIError(status: 404, message: "", code: "NOT_FOUND") }
        guard now.same(as: entry), (agreed ?? gaveStanding(now))?.covers(wanted) == true else { throw APIError(status: 409, message: "", code: "REV") }
        let switched: Switched = try await change(began, open) {
            let secret = try self.secret(of: entry, open)
            return try await began.client.vault(.put, "/entries/\(entry.id)/standing", body: VaultStandingBody(rev: entry.rev, password: secret.password, totp: wanted == .passwordAndCode ? secret.totp : nil), open: open)
        }
        try await expected(switched.entry, entry.id, entry.rev)
        book(switched.entry, began)
        remember(entry.id, wanted, now: switched.entry.permission, open.userId, began.memory)
        await load()
    }

    /// Sends nothing readable.
    func endStanding(_ entry: VaultEntry) async throws {
        let began = try begin(), open = try await open(began)
        let switched: Switched = try await change(began, open) { try await began.client.vault(.delete, "/entries/\(entry.id)/standing", open: open) }
        remember(entry.id, nil, now: nil, open.userId, began.memory)
        try await expected(switched.entry, entry.id, entry.rev, orLater: true)
        book(switched.entry, began)
        await load()
    }

    // ── The vault as a whole ─────────────────────────────────────────────────────────────────────────────────────────────────

    /// There is a vault, or this device remembers one: a new password has to be good enough for it, also when the server says that there is none.
    var knowsVault: Bool { vault != nil || remembered != nil }
    /// Before a password gets a wrap of the vault key.
    private func lasts(_ password: String) throws {
        if PasswordRule.bundled.fault(password, names: forbiddenNames) != nil { throw VaultProblem.weakPassword }
    }

    /// Sets the vault up with the password that signs in. `wantsDevice`: Face ID or Touch ID from the start.
    func create(password: String, wantsDevice: Bool) async throws {
        guard let userId = status?.userId else { return }
        try lasts(password)
        let began = try begin(), keys = try await session.keys(password)
        try still(began)
        let open = OpenVault.fresh(userId: userId, keyGen: 1)
        struct Created: Decodable { let epoch: String; let revision: Int }
        let wrap = try passwordWrap(open, keys)
        try await sure(wrap, open, began) {
            let created: Created = try await began.client.vault(.post, body: CreateBody(proof: keys.proof, vaultAuth: open.auth, wrap: wrap))
            return VaultSeen(epoch: created.epoch, keyGen: 1, revision: created.revision)
        }
        forgetDevice(userId, began.memory)
        began.memory.forgetStanding(userId)
        await load()
        // Closed meanwhile: the vault stands, and stays closed.
        guard (try? keep(open, began)) != nil else { return }
        if wantsDevice { await enrolQuietly(open, began) }
    }

    /// A step that replaces the whole vault, booked in what this device remembers. Without an answer it may have gone through: then the vault that stands
    /// there now opens with exactly this wrap.
    private func sure(_ wrap: VaultPasswordWrapBody, _ open: OpenVault, _ began: Began, _ step: () async throws -> VaultSeen) async throws {
        let booked = { (seen: VaultSeen) in began.memory.remember(VaultSeen(epoch: seen.epoch, keyGen: seen.keyGen, revision: seen.revision, key: open.mark), open.userId) }
        do {
            booked(try await step())
        } catch let error as APIError where error.code != nil && error.code != "VAULT_EXISTS" {
            throw error
        } catch {
            await load()
            guard let seen = vault?.seen, vault?.password.id == wrap.id else { throw error }
            booked(seen)
        }
    }

    private func passwordWrap(_ open: OpenVault, _ keys: PasswordKeys) throws -> VaultPasswordWrapBody {
        let id = VaultRandom.id()
        return VaultPasswordWrapBody(id: id, cipher: try VaultWrapBinding(kind: .password, userId: open.userId, wrapId: id, keyGen: open.keyGen).seal(open.vaultKey, with: keys.kek))
    }

    /// Changes the password that signs in and opens the vault, in one step. `former`: the one from before an administrator's reset, where no device
    /// opens the vault. Returns whether the new password opens the vault (true without one).
    func changePassword(from current: String, to fresh: String, former: String = "") async throws -> Bool {
        let began = try begin()
        try await hear(began)
        // A vault this device knew, and the server says there is none: without the person's word it is not left behind.
        guard usable || (vault == nil && verdict == .fine) else { throw VaultProblem.verdict }
        try still(began)
        if knowsVault { try lasts(fresh) }
        let now = try await session.keys(current)
        try still(began)
        var open: OpenVault?
        if let vault, let status {
            if let opened, opened.until > .now {
                open = opened.vault
            } else if vault.password.state == .current {
                open = try await openByPassword(current, began)
            } else if !former.isEmpty {
                do { open = try await openByPassword(former, began) } catch let error as APIError where error.code == "PROOF" { throw VaultProblem.wrongFormer }
            } else if let wrap = deviceWrap {
                do { open = try await openByDevice(wrap, vault, status.userId, began) } catch VaultLockError.cancelled { throw CancellationError() } catch { /* it stays with the password from before */ }
            }
        }
        let new = await PasswordKeys.derive(fresh)
        try still(began)
        let state = try await session.changePassword(from: now, to: new, vaultWrap: try open.map { try passwordWrap($0, new) }, auth: open?.auth)
        await load()
        return vault == nil || state == "current"
    }

    /// The vault stays with a former password after one was chosen without it: from now on the current one opens it.
    func openWithCurrentPassword(_ password: String) async throws {
        try lasts(password)
        let began = try begin(), keys = try await session.keys(password), open = try await open(began)
        struct Rewrap: Encodable { let proof: String; let wrap: VaultPasswordWrapBody }
        let _: VaultDone = try await change(began, open) { try await began.client.vault(.put, "/password-wrap", body: Rewrap(proof: keys.proof, wrap: try self.passwordWrap(open, keys)), open: open) }
        await load()
    }

    /// A new vault key: every login encrypted anew. All other devices and passkeys have to be let in again with the password.
    func rotate(password: String) async throws {
        try lasts(password)
        let began = try begin(), keys = try await session.keys(password), old = try await open(began)
        // The whole vault as it stands now, or the server refuses.
        try await look(began)
        guard old.keyGen == self.vault?.keyGen else { throw VaultProblem.verdict } // with another key nothing would open
        try await dropUnreadable(began, old)
        guard let vault, old.keyGen == vault.keyGen else { throw VaultProblem.verdict }
        let again = enrolled && biometry != .none
        let fresh = OpenVault.fresh(userId: old.userId, keyGen: old.keyGen + 1)
        struct Entry: Encodable { let id: String; let rev: Int; let cipher: String }
        struct Rotation: Encodable { let proof: String; let keyGen: Int; let vaultAuth: String; let wrap: VaultPasswordWrapBody; let entries: [Entry]; let aside: [VaultAsideAgain]? }
        let sealed = try entries.map { entry in
            Entry(id: entry.id, rev: entry.rev, cipher: try fresh.seal(try secret(of: entry, old), as: fresh.binding(entry.id, rev: entry.rev, sites: entry.sites, username: entry.username)))
        }
        let aside = try asideAgain(old, fresh)
        struct Rotated: Decodable { let revision: Int }
        let wrap = try passwordWrap(fresh, keys)
        making = fresh.keyGen
        defer {
            making = nil
            // Somebody else's new key came first.
            if let opened, opened.vault.keyGen != self.vault?.keyGen { drop() }
        }
        try await sure(wrap, fresh, began) {
            let rotated: Rotated = try await self.change(began, old) {
                try await began.client.vault(.post, "/rotate", body: Rotation(proof: keys.proof, keyGen: fresh.keyGen, vaultAuth: fresh.auth, wrap: wrap, entries: sealed, aside: aside), open: old, timeout: 120)
            }
            return VaultSeen(epoch: vault.epoch, keyGen: fresh.keyGen, revision: rotated.revision)
        }
        forgetDevice(old.userId, began.memory)
        await load()
        // Closed meanwhile: the new key is in force, and the vault stays closed.
        guard (try? keep(fresh, began)) != nil else { return }
        if again { await enrolQuietly(fresh, began) }
    }

    /// Everything of the vault goes. The proof of the password that signs in is enough: whoever lost every way in must be able to start again.
    func deleteAll(password: String) async throws {
        guard let userId = status?.userId else { return }
        let began = try begin(), keys = try await session.keys(password)
        try still(began)
        do {
            let _: VaultDone = try await began.client.vault(.delete, body: ProofBody(proof: keys.proof))
        } catch where unclear(error) || (error as? APIError)?.code == "NO_VAULT" {
            // Only the answer got lost, or it was gone already: that is what was asked for.
            guard here(began), case .heard = await load(quietly: true), here(began), vault == nil else { throw error }
        }
        forgetDevice(userId, began.memory)
        began.memory.remember(nil, userId)
        began.memory.forgetStanding(userId)
        guard here(began) else { return }
        drop()
        await load()
    }

    /// All logins as text, after the person proved themselves once more. The log of the vault says that it happened.
    func export() async throws -> (text: String, count: Int) {
        let began = try begin(), open = try await open(began, again: true)
        try await look(began)
        let all = try entries.map { (entry: $0, secret: try secret(of: $0, open)) }
        struct Count: Encodable { let count: Int }
        let _: VaultDone = try await change(began, open) { try await began.client.vault(.post, "/exported", body: Count(count: all.count), open: open) }
        // Left meanwhile: the readable logins go nowhere any more.
        try still(began)
        return (VaultCSV.text(all), all.count)
    }

    func log(before: Int? = nil) async throws -> [VaultLogRow] {
        guard let client = session.client else { return [] }
        struct Rows: Decodable { let rows: [VaultLogRow] }
        let answer: Rows = try await client.get("/gw/vault/log", query: before.map { [URLQueryItem(name: "before", value: String($0))] } ?? [], timeout: 20)
        guard Set(answer.rows.map(\.id)).count == answer.rows.count, VaultTime.fits(answer.rows.map(\.at)) else { throw APIError(status: 0, message: L("The server sent something that is not an answer of the vault.")) }
        return answer.rows
    }

    private struct ProofBody: Encodable { let proof: String }
    private struct CreateBody: Encodable { let proof: String; let vaultAuth: String; let wrap: VaultPasswordWrapBody }
    private struct DeviceBody: Encodable {
        let id: String
        let kind = "device"
        let keyGen: Int
        let cipher: String
        let label: String
        let deviceId: String
        let platform = "ios"
    }
}

struct VaultDone: Decodable { let ok: Bool }

extension APIClient {
    /// A change under /gw/vault. `open`: the header that proves the vault open; the session alone changes nothing there.
    func vault<T: Decodable>(_ method: HTTPMethod, _ path: String = "", body: some Encodable = EmptyBody(), open: OpenVault? = nil, timeout: TimeInterval = 30) async throws -> T {
        let data = try await send("/gw/vault\(path)", method: method, body: body, headers: open.map { [VaultContract.vaultHeader: $0.auth] } ?? [:], timeout: timeout)
        return try JSONDecoder().decode(T.self, from: data)
    }
}
