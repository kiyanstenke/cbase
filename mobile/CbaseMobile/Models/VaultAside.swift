import Foundation

// The passwords beside the logins of the vault: one that cbase suggested to a website which has not taken it yet, and the one a login had before another took its place. Both go by themselves after a
// while; which website and which user name is there without opening the vault, the password is not. What the server keeps of them: server/gateway/README.md; their form: VaultModels.swift; how they are sealed: VaultCrypto.swift.

extension VaultStore {
    /// Whether this server keeps any: an older one does not.
    var keepsAside: Bool { vault?.aside != nil }
    /// Suggested, and no website has confirmed them. The latest first.
    var suggested: [VaultAside] { asides.filter { $0.kind == .new } }
    func former(of entry: VaultEntry) -> [VaultAside] { asides.filter { $0.kind == .former && $0.entryId == entry.id } }
    private var asides: [VaultAside] { (vault?.aside ?? []).sorted { $0.createdAt > $1.createdAt } }

    /// Before anything else happens with it. A try whose answer was lost for good may leave a second one behind; it stands in the list like any other. → its id
    func setAside(_ kind: VaultAsideBinding.Kind, _ password: String, origin: String, username: String, entryId: String?, _ began: Began, _ open: OpenVault) async throws -> String {
        guard keepsAside else { throw VaultProblem.tooOld }
        struct Body: Encodable {
            let kind: VaultAsideBinding.Kind, entryId: String?, origin: String, username: String, keyGen: Int, cipher: String
            private enum Keys: String, CodingKey { case kind, entryId, origin, username, keyGen, cipher }
            /// `entryId` is there also without one: null.
            func encode(to encoder: Encoder) throws {
                var c = encoder.container(keyedBy: Keys.self)
                try c.encode(kind, forKey: .kind)
                try c.encode(entryId, forKey: .entryId)
                try c.encode(origin, forKey: .origin)
                try c.encode(username, forKey: .username)
                try c.encode(keyGen, forKey: .keyGen)
                try c.encode(cipher, forKey: .cipher)
            }
        }
        let id = VaultRandom.id()
        let cipher = try open.seal(VaultPassword(password), as: VaultAsideBinding(userId: open.userId, id: id, keyGen: open.keyGen, kind: kind, origin: origin, entryId: entryId))
        do {
            let _: VaultDone = try await change(began, open) {
                try await began.client.vault(.put, "/aside/\(id)", body: Body(kind: kind, entryId: entryId, origin: origin, username: username, keyGen: open.keyGen, cipher: cipher), open: open)
            }
        } catch let error as APIError where error.code == "FULL" {
            throw VaultProblem.manyAside
        } catch where unclear(error) && here(began) && vault?.aside?.contains(where: { $0.id == id && $0.cipher == cipher }) == true {
            return id // only the answer got lost
        }
        await load()
        return id
    }

    func read(_ aside: VaultAside, _ open: OpenVault) throws -> String {
        guard let password = try? open.open(aside.cipher, as: aside.binding(in: open)) else { throw VaultProblem.unreadable(VaultSite.shown(aside.origin)) }
        return password.password
    }
    /// Opens the vault.
    func read(_ aside: VaultAside) async throws -> String { try read(aside, try await open(begin())) }

    /// Gone is gone, whoever took it away.
    func dropAside(_ id: String) async throws {
        let began = try begin()
        try await dropAside(id, began, try await open(began))
    }
    func dropAside(_ id: String, _ began: Began, _ open: OpenVault) async throws {
        do {
            let _: VaultDone = try await change(began, open) { try await began.client.vault(.delete, "/aside/\(id)", open: open) }
        } catch let error as APIError where error.code == "NOT_FOUND" {
        } catch where unclear(error) && here(began) && vault?.aside?.contains(where: { $0.id == id }) == false {
        }
        await load()
    }

    /// The website has taken it and it is in a login: it is suggested no longer. What stays by a failure stands among the suggested ones.
    func confirmed(_ origin: String, _ password: String, _ began: Began, _ open: OpenVault) async {
        for one in suggested where one.origin == origin && (try? read(one, open)).map({ $0.utf8.elementsEqual(password.utf8) }) == true { try? await dropAside(one.id, began, open) }
    }

    /// Another password for a login, after the person's yes; `origin`: the website that took it. What it had is set aside first, for a while. `nil`: it was this password already, and nothing is
    /// written. `places`: where a login is allowed from now on that is allowed nowhere, for its workspace was deleted. A standing permission was given for the former password and ends with it, unless it was given on this device: that is `word`, as everywhere (`VaultStore.save`).
    func replacePassword(of entry: VaultEntry, with password: String, origin: String, places: [VaultScope] = [], standing word: VaultWord = .ends, _ began: Began, _ open: OpenVault) async throws -> VaultSaved? {
        let secret = try secret(of: entry, open), had = secret.password
        let scopes = entry.scopes.isEmpty ? places : entry.scopes, same = had.utf8.elementsEqual(password.utf8)
        if same && scopes == entry.scopes { return nil }
        // One of an earlier try serves as well.
        let held = former(of: entry).contains { (try? read($0, open)).map { $0.utf8.elementsEqual(had.utf8) } == true }
        let aside = had.isEmpty || same || held || !keepsAside ? nil : try await setAside(.former, had, origin: origin, username: entry.username, entryId: entry.id, began, open)
        do {
            return try await write(VaultDraft(sites: entry.sites, username: entry.username, password: password, note: secret.note, totp: secret.totp, scopes: scopes), entry.id, entry, word, began, open)
        } catch {
            if let aside, !unclear(error) { try? await dropAside(aside, began, open) }
            throw error
        }
    }

    /// What nobody can open any more goes before a rotation: the server takes all that is set aside or none, and it would stand in the way for ever.
    func dropUnreadable(_ began: Began, _ open: OpenVault) async throws {
        for one in vault?.aside ?? [] where (try? read(one, open)) == nil { try await dropAside(one.id, began, open) }
    }
    /// Everything set aside, for the new key of a rotation. `nil`: this server keeps none, and refuses the list.
    func asideAgain(_ old: OpenVault, _ fresh: OpenVault) throws -> [VaultAsideAgain]? {
        try vault?.aside?.map { one in
            let password = try read(one, old), binding = VaultAsideBinding(userId: fresh.userId, id: one.id, keyGen: fresh.keyGen, kind: one.kind, origin: one.origin, entryId: one.entryId)
            return VaultAsideAgain(id: one.id, cipher: try fresh.seal(VaultPassword(password), as: binding))
        }
    }
}

struct VaultAsideAgain: Encodable { let id: String; let cipher: String }
