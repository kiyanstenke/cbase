import Foundation

// What this device remembers about servers and vaults (server/gateway/README.md, "What a device remembers"). A server can answer with a state
// from before: a restored backup, or one that wants the old key or the readable password back. No ciphertext shows it, so the device does.
//
// It lies in the app's own preferences: deleting the app takes it along, and a new installation starts without it. No secret stands here.
// Foundation only; executed by web/test/ios-vault-crypto.test.mjs.

/// One vault as it was last seen: `epoch` names it, `keyGen` and `revision` only ever grow.
struct VaultSeen: Codable, Equatable, Sendable {
    var epoch: String
    var keyGen: Int
    var revision: Int
    /// What the vault key of `keyGen` looks like (`OpenVault.mark`), from the last time this device opened the vault. The other three are the server's word; this
    /// one it can't give for a vault of its own making. `nil`: not opened here yet.
    var key: String?
}

enum VaultVerdict: Equatable, Sendable {
    /// Nothing to say: seen for the first time, or as new as ever.
    case fine
    /// There was a vault here, and the server says there is none.
    case gone
    /// The vault was set up anew. It is opened only after the person confirmed it.
    case otherEpoch
    /// The key from before a rotation: not opened, nothing written. Whoever was locked out may hold that key.
    case olderKey
    /// Taken as it is, and the person is told.
    case olderRevision

    static func of(_ now: VaultSeen?, seen: VaultSeen?) -> VaultVerdict {
        guard let seen else { return .fine }
        guard let now else { return .gone }
        if now.epoch != seen.epoch { return .otherEpoch }
        if now.keyGen < seen.keyGen { return .olderKey }
        return now.revision < seen.revision ? .olderRevision : .fine
    }
}

struct VaultMemory {
    let store: UserDefaults
    /// The host alone: an account known over https must not get its password sent over http, nor a server lose what is known about it by answering on
    /// another port.
    let server: String

    init(server address: String, store: UserDefaults = .standard) {
        self.store = store
        server = Self.server(address)
    }

    static func server(_ address: String) -> String {
        URL(string: address)?.host?.lowercased() ?? address.lowercased()
    }

    // ── The sign-in ──
    // An account that has moved to the proof never gets its readable password asked for again, whatever the server answers.

    private static let proofKey = "cbase.mobile.signInByProof"
    private func account(_ name: String) -> String { "\(server)|\(SignInName.canonical(name))" }

    func signsInByProof(_ name: String) -> Bool { (store.stringArray(forKey: Self.proofKey) ?? []).contains(account(name)) }

    /// This server has taken proofs before: it has no reason to ask for any readable password.
    var serverTakesProofs: Bool { (store.stringArray(forKey: Self.proofKey) ?? []).contains { $0.hasPrefix(server + "|") } }

    func rememberProof(_ name: String) {
        guard !signsInByProof(name) else { return }
        store.set((store.stringArray(forKey: Self.proofKey) ?? []) + [account(name)], forKey: Self.proofKey)
    }

    /// The name this device last signed in with here. Everything it remembers lies under that name, so an answer that names another one would make all of it
    /// invisible. The server has no renaming: a name never changes.
    private static let nameKey = "cbase.mobile.signedInAs"
    var signedInAs: String? { store.dictionary(forKey: Self.nameKey)?[server] as? String }
    func rememberSignIn(_ name: String?) {
        var all = store.dictionary(forKey: Self.nameKey) ?? [:]
        all[server] = name.map(SignInName.canonical)
        store.set(all, forKey: Self.nameKey)
    }

    // ── The vault ──

    private static let vaultKey = "cbase.mobile.vaultSeen"
    private static let wrapKey = "cbase.mobile.vaultDevice"
    private static let standingKey = "cbase.mobile.vaultStanding"
    private static let perVault = [Self.vaultKey, Self.wrapKey, Self.standingKey]
    private static let accountKey = "cbase.mobile.vaultAccount"
    /// The name of this vault's key in the keychain, too.
    func keyName(_ userId: String) -> String { "\(server)|\(userId)" }

    /// Everything below lies under the user id the SERVER names. This is the one it named for the account so far: with another one it would look as if this
    /// device had never seen a vault.
    func userId(of name: String) -> String? { store.dictionary(forKey: Self.accountKey)?[account(name)] as? String }
    func remember(userId: String?, of name: String) {
        guard userId != self.userId(of: name) else { return }
        var all = store.dictionary(forKey: Self.accountKey) ?? [:]
        all[account(name)] = userId
        store.set(all, forKey: Self.accountKey)
    }

    func seen(_ userId: String) -> VaultSeen? {
        (store.dictionary(forKey: Self.vaultKey)?[keyName(userId)] as? Data).flatMap { try? JSONDecoder().decode(VaultSeen.self, from: $0) }
    }

    /// A list says nothing about the key: what is known of it stays as long as it is said to be the same one.
    func remember(_ seen: VaultSeen?, _ userId: String) {
        var seen = seen
        if let now = seen, now.key == nil, let known = self.seen(userId), known.epoch == now.epoch, known.keyGen == now.keyGen { seen?.key = known.key }
        put(try? seen.map(JSONEncoder().encode), Self.vaultKey, userId)
    }

    /// The wrap this device made for itself; without it the device has no way of its own into the vault.
    func deviceWrap(_ userId: String) -> String? { store.dictionary(forKey: Self.wrapKey)?[keyName(userId)] as? String }
    func rememberDeviceWrap(_ id: String?, _ userId: String) { put(id, Self.wrapKey, userId) }

    /// The standing permissions given on THIS device, per login whether the one-time code is part of it. Whether a login has one says the server, too, but
    /// on its word alone no password leaves in readable form.
    func standing(_ userId: String) -> [String: Bool] { store.dictionary(forKey: Self.standingKey)?[keyName(userId)] as? [String: Bool] ?? [:] }
    /// `code` nil: there is none (any more).
    func rememberStanding(_ entryId: String, code: Bool?, _ userId: String) {
        var all = standing(userId)
        all[entryId] = code
        put(all.isEmpty ? nil : all, Self.standingKey, userId)
    }
    func forgetStanding(_ userId: String) { put(nil, Self.standingKey, userId) }

    /// The account is gone from the server, and with it everything this device knew about it. Returns the vault whose key goes, too.
    func forget(account name: String) -> String? {
        let userId = userId(of: name)
        if let userId { for key in Self.perVault { put(nil, key, userId) } }
        remember(userId: nil, of: name)
        rememberSignIn(nil)
        store.set((store.stringArray(forKey: Self.proofKey) ?? []).filter { $0 != account(name) }, forKey: Self.proofKey)
        return userId.map(keyName)
    }

    private func put(_ value: Any?, _ key: String, _ userId: String) {
        var all = store.dictionary(forKey: key) ?? [:]
        all[keyName(userId)] = value
        store.set(all, forKey: key)
    }

    /// The deliberate step of the person, for a server that was set back on purpose. Returns the vaults whose keys go, too.
    func forget() -> [String] {
        let mine = { (key: String) in key.hasPrefix(server + "|") }
        rememberSignIn(nil)
        store.set((store.stringArray(forKey: Self.proofKey) ?? []).filter { !mine($0) }, forKey: Self.proofKey)
        store.set((store.dictionary(forKey: Self.accountKey) ?? [:]).filter { !mine($0.key) }, forKey: Self.accountKey)
        var vaults = Set<String>()
        for key in Self.perVault {
            let all = store.dictionary(forKey: key) ?? [:]
            vaults.formUnion(all.keys.filter(mine))
            store.set(all.filter { !mine($0.key) }, forKey: key)
        }
        return vaults.sorted()
    }
}
