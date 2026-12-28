import Foundation

@MainActor
final class SessionStore: ObservableObject {
    enum Phase: Equatable {
        case connecting
        case needsLogin(setup: Bool)
        case startingEnvironment
        case ready
        case connectionFailed(String)
        /// The server no longer accepts this app's API level (`GatewayInfo.compatibility == .needsNewerApp`): RootView blocks with
        /// `NeedsNewerAppView` instead of signing in.
        case needsNewerApp
    }

    @Published var phase: Phase = .connecting
    @Published var serverAddress: String
    @Published var user: GatewayUser?
    @Published private(set) var client: APIClient?
    /// The last `GET /gw/info` of the connected server (version, build, API range); `nil` before the first answer.
    @Published private(set) var gatewayInfo: GatewayInfo?

    /// Why the app is back on the sign-in or connection page, or what the server did not confirm when it went there. Said there, until the
    /// next connection.
    @Published private(set) var notice = ""
    /// The session ended under an app in use: its shell, with every open sheet and form, stands below the pages of this store (`SignInCover`)
    /// until the same account is signed in again. Another account or server gets a shell of its own. `user` and `client` stay with it.
    @Published private(set) var shellStands = false
    /// Said while an account signs in with its readable password for the last time.
    @Published private(set) var movingNote = ""
    /// The last requests of the session before (`leave`), and which departure a late answer belongs to.
    private var goodbyes: Task<Void, Never>?
    private var departure = 0

    private let defaults = UserDefaults.standard
    private var pendingPushToken: String?
    /// The own password is being changed: the server has ended the session of every request that is still under way, not this one.
    private var renewing = false

    init() {
        serverAddress = UserDefaults.standard.string(forKey: "cbase.mobile.server") ?? ""
    }

    func bootstrap() async {
        guard phase == .connecting else { return }
        guard !serverAddress.isEmpty else {
            phase = .connectionFailed("")
            return
        }
        await connect()
    }

    func connect() async {
        phase = .connecting
        departure += 1
        notice = ""
        do {
            var url = try normalizedURL(serverAddress)
            if signedOutOf == url.host() { forgetCookies(of: url) }
            var nextClient = client(for: url)
            let (answer, answeredAt): (GatewayInfo, URL?) = try await nextClient.getWithAddress("/gw/info")
            guard answer.gateway else { throw APIError(status: 0, message: L("No cbase gateway is running at this address.")) }
            // A gateway behind TLS redirects a GET to https and refuses every other http request, signing in first of all.
            if let secured = ServerAddress.secured(url, answeredAt: answeredAt) {
                url = secured
                nextClient = client(for: secured)
            }
            serverAddress = url.absoluteString.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
            defaults.set(serverAddress, forKey: "cbase.mobile.server")
            if nextClient !== client { shellStands = false }
            client = nextClient
            // Another name than the one signed in with here: this device would find nothing of what it remembers, and take a vault for a new one.
            let foreign = answer.authenticated && memory.signedInAs.map { !SignIn.names(answer.user, $0) } ?? false
            if foreign { forgetCookies(of: url) }
            let signedIn = answer.authenticated && !foreign
            // Not signed in: the standing shell still belongs to the one it was built for.
            if signedIn || !shellStands { begin(signedIn ? answer.user : nil) }
            // Before signing in: a server that no longer speaks this app's level would fail at every later route.
            guard apply(answer) else { return }
            if signedIn {
                signedOutOf = nil
                if let name = answer.user?.username { memory.rememberSignIn(name) }
                await ensureEnvironment()
            } else {
                if foreign { notice = SignInRefused.otherAccount.localizedDescription }
                phase = .needsLogin(setup: answer.setup)
            }
        } catch {
            if !shellStands {
                client = nil
                user = nil
                gatewayInfo = nil
            }
            phase = .connectionFailed(error.localizedDescription)
        }
    }

    /// The client for a server: the standing shell keeps the one its views hold, everybody else gets a new one.
    private func client(for url: URL) -> APIClient {
        if shellStands, let client, client.baseURL == url { return client }
        let fresh = APIClient(baseURL: url)
        fresh.onSessionEnded = { [weak self, weak fresh] era, byGateway in
            Task { @MainActor in
                guard let fresh else { return }
                // Said by something behind the gateway: it is asked itself.
                if !byGateway, (try? await fresh.get("/gw/info") as GatewayInfo)?.authenticated != false { return }
                self?.sessionEnded(fresh, era: era)
            }
        }
        return fresh
    }

    /// A session begins. Whatever was asked before it belongs to another one, and the shell of another account goes.
    private func begin(_ account: GatewayUser?) {
        if shellStands, account?.username != user?.username {
            shellStands = false
            client = client.map { client(for: $0.baseURL) }
        }
        client?.nextEra()
        user = account
    }

    /// Reads `GET /gw/info` again (Settings → About shows the server's build; the server may have been updated since connecting —
    /// to one that needs a newer app, too). A failed read keeps the last answer.
    func refreshGatewayInfo() async {
        guard let client else { return }
        if let info: GatewayInfo = try? await client.get("/gw/info") { apply(info) }
    }

    /// THE place a fresh `/gw/info` lands: it becomes `gatewayInfo`, and its API range is judged for this app. A server that no
    /// longer speaks the app's level switches the phase to `.needsNewerApp` (RootView then blocks) and the answer is false — the
    /// caller goes no further. Every read of `/gw/info` goes through here, so no path can keep working past an updated server.
    @discardableResult
    private func apply(_ info: GatewayInfo) -> Bool {
        gatewayInfo = info
        guard info.compatibility != .needsNewerApp else {
            phase = .needsNewerApp
            return false
        }
        return true
    }

    /// The soft notice for an OLDER server (`.olderServer`) appears once per server address and server build; this is its memory.
    func olderServerNoticeDue() -> Bool {
        guard let info = gatewayInfo, info.compatibility == .olderServer else { return false }
        return defaults.string(forKey: olderServerNoticeKey) != olderServerNoticeValue(info)
    }

    func dismissOlderServerNotice() {
        guard let info = gatewayInfo else { return }
        defaults.set(olderServerNoticeValue(info), forKey: olderServerNoticeKey)
    }

    /// One key per server address; the value is the server's level and build, so an updated (still older) server asks once more.
    private var olderServerNoticeKey: String { "cbase.mobile.olderServerNotice:\(serverAddress)" }
    private func olderServerNoticeValue(_ info: GatewayInfo) -> String { "level=\(info.api?.level ?? 1) build=\(info.build ?? info.version ?? "")" }

    /// What this device remembers about the connected server.
    var memory: VaultMemory { VaultMemory(server: serverAddress) }

    /// Signs in with the proof of the password. The readable password leaves the device only for a server from before 0.16 and once for an account
    /// that has not moved yet, never for one this device knows to have moved (`SignIn.way`).
    func login(username: String, password: String, setup: Bool, setupToken: String = "") async throws {
        guard let client else { throw APIError(status: 0, message: L("Not connected to a server yet.")) }
        let signIn = SignIn(client: client, memory: memory)
        defer { movingNote = "" }
        var byProof = true
        let response: LoginResponse
        if setup {
            // First-time setup also carries the one-time token from the gateway's log (server/gateway/setup-token.js).
            let new = try await newPassword(password)
            if case .readable = new { byProof = false }
            response = try await client.post("/gw/setup", body: SetupBody(username: username, setupToken: setupToken.trimmingCharacters(in: .whitespacesAndNewlines), password: new))
        } else {
            let body: LoginBody
            switch try await signIn.way(username) {
            case .proof(let parameters):
                body = LoginBody(username: username, proof: await PasswordKeys.derive(password, parameters).proof, deviceId: PushNotifications.installationID)
            case .lastReadable:
                movingNote = L("This once more the server sees your password. From now on it gets only a proof that you know it.")
                body = LoginBody(username: username, password: password, upgrade: NewProof(await PasswordKeys.derive(password)), deviceId: PushNotifications.installationID)
            case .oldServer:
                body = LoginBody(username: username, password: password)
            }
            response = try await client.post("/gw/login", body: body)
            byProof = body.proof != nil || response.upgraded == true
        }
        if byProof { memory.rememberProof(username) }
        guard SignIn.names(response.user, username) else {
            forgetCookies(of: client.baseURL)
            throw SignInRefused.otherAccount
        }
        memory.rememberSignIn(username)
        begin(response.user)
        signedOutOf = nil
        departure += 1
        notice = ""
        defaults.set(username, forKey: "cbase.mobile.username")
        // The server may have been updated while the sign-in stood open: judge its range once more before the environment starts.
        if let info: GatewayInfo = try? await self.client?.get("/gw/info"), !apply(info) { return }
        await ensureEnvironment()
    }

    func ensureEnvironment() async {
        guard let client else { return }
        phase = .startingEnvironment
        do {
            let _: EnvironmentResponse = try await client.post("/gw/env/ensure")
            dropForeignNotification()
            phase = .ready
            shellStands = false
            if let pendingPushToken { await registerPushToken(pendingPushToken) }
        } catch let error as APIError where error.isUnauthorized {
            if !shellStands { user = nil }
            phase = .needsLogin(setup: false)
        } catch {
            phase = .connectionFailed(error.localizedDescription)
        }
    }

    /// A notification tapped while signed out waits for the session (`PushNotifications.pendingPayload`). It belongs to the account that
    /// was signed in here last: with another one, or on another server, it is dropped. Its chat would not be found there.
    private func dropForeignNotification() {
        let key = "cbase.mobile.lastSession"
        let now = "\(serverAddress)|\(user?.username ?? "")"
        if let last = defaults.string(forKey: key), last != now { PushNotifications.pendingPayload = nil }
        defaults.set(now, forKey: key)
    }

    /// Signed out here at once and in any case: the cookies go before the server is asked, so an app closed meanwhile starts signed out, too.
    /// If the server does not confirm, the sign-in page says so later (its session may still be valid elsewhere, this device still registered
    /// for notifications).
    func logout() {
        if let client {
            leave(client, signOut: true)
            forgetCookies(of: client.baseURL)
            signedOutOf = client.baseURL.host()
            // What is still under way speaks of the session that goes.
            self.client = self.client(for: client.baseURL)
        }
        user = nil
        phase = .needsLogin(setup: false)
    }

    /// Tells the server that this device goes. Nobody waits for it; what it did not confirm is said unless the next session has begun.
    private func leave(_ client: APIClient, signOut: Bool) {
        let last = client.farewell()
        departure += 1
        let mine = departure
        notice = ""
        goodbyes = Task {
            let device = await unheard { try await self.removePushDevice(last) }
            // A server that did not answer at all is not waited for a second time.
            let session = !signOut ? nil : device is URLError ? device
                : await unheard { let _: OKResponse = try await last.post("/gw/logout", timeout: Self.goodbye) }
            guard mine == departure else { return }
            notice = session.map { L("You are signed out on this device, but the server did not confirm it: {msg}", ["msg": $0.localizedDescription]) }
                ?? device.map(Self.deviceStays) ?? ""
        }
    }

    /// The session ended on the server while the app was in use (signed out elsewhere, locked, a month of rest): the sign-in page over
    /// the shell instead of an app in which every request fails. `era`: the session the refused request was sent in; the refusal of an
    /// earlier one, however late it comes, says nothing about this one.
    private func sessionEnded(_ ended: APIClient, era: Int) {
        guard client === ended, era == ended.era, phase == .ready, !renewing else { return }
        ended.nextEra()
        forgetCookies(of: ended.baseURL)
        shellStands = true
        notice = L("Your session has ended. Please sign in again.")
        phase = .needsLogin(setup: false)
    }

    /// How long leaving waits for the server.
    private static let goodbye: TimeInterval = 10

    private static func deviceStays(_ reason: Error) -> String {
        L("This device may go on receiving this account's notifications, the server did not confirm: {msg}", ["msg": reason.localizedDescription])
    }

    private func removePushDevice(_ client: APIClient) async throws {
        _ = try await client.send(
            "/gw/push/devices/current",
            method: .delete,
            body: PushDeviceRemoval(installationId: PushNotifications.installationID),
            timeout: Self.goodbye
        )
    }

    /// Why a request at the end of a session failed, nil if it went through. 401 is no failure: the session is over already.
    private func unheard(_ request: () async throws -> Void) async -> Error? {
        do { try await request() } catch let error as APIError where error.isUnauthorized { return nil } catch { return error }
        return nil
    }

    /// The system writes its cookie store to disk some seconds later: an app closed right after signing out would find the session there
    /// again. This mark (the host) is there at once, and the next `connect` deletes once more.
    private var signedOutOf: String? {
        get { defaults.string(forKey: "cbase.mobile.signedOutOf") }
        set { defaults.set(newValue, forKey: "cbase.mobile.signedOutOf") }
    }

    private func forgetCookies(of server: URL) {
        let jar = HTTPCookieStorage.shared
        for cookie in jar.cookies(for: server) ?? [] { jar.deleteCookie(cookie) }
    }

    // ── The own password ──

    /// The keys of the own current password, as the server has it stored now. Whether it is the right one shows when the proof is sent.
    func keys(_ password: String) async throws -> PasswordKeys {
        guard let client, let user else { throw APIError(status: 0, message: L("Not connected to a server yet.")) }
        let signIn = SignIn(client: client, memory: memory)
        var way = try await signIn.way(user.username)
        // On the day of the update the session in use is one from before, and nobody has to sign out and in for that. Not on a server that is known to take proofs.
        if way == .lastReadable, !memory.serverTakesProofs {
            if let moved = try await move(password, of: user.username, client) { return moved }
            way = try await signIn.way(user.username)
        }
        guard case .proof(let parameters) = way else { throw APIError(status: 409, message: "", code: "SIGN_IN_AGAIN") }
        return await PasswordKeys.derive(password, parameters)
    }

    /// Signs in once more with the password just typed, which moves the account to the proof, and lets go of the session before. `nil`: the account has moved
    /// on another device meanwhile.
    private func move(_ password: String, of name: String, _ client: APIClient) async throws -> PasswordKeys? {
        let memory = self.memory, keys = await PasswordKeys.derive(password)
        let here = { self.client === client && self.user?.username == name }
        guard here() else { throw CancellationError() }
        let former = client.farewell(), response: LoginResponse
        do {
            response = try await client.post("/gw/login", body: LoginBody(username: name, password: password, upgrade: NewProof(keys), deviceId: PushNotifications.installationID))
        } catch let error as APIError where error.isUnauthorized {
            // The password is wrong, the session is not over.
            throw APIError(status: 403, message: L("Wrong password."), code: "PROOF")
        }
        if response.upgraded == true { memory.rememberProof(name) }
        guard here() else {
            if user == nil { forgetCookies(of: client.baseURL) }
            throw CancellationError()
        }
        guard SignIn.names(response.user, name) else {
            sessionEnded(client, era: client.era)
            notice = SignInRefused.otherAccount.localizedDescription
            throw SignInRefused.otherAccount
        }
        memory.rememberSignIn(name)
        // What is still under way was sent in the session before.
        client.nextEra()
        user = response.user
        // Unheard on purpose: without an answer the former session stays in the list of the server until it runs out, or the next password ends it.
        _ = await unheard { let _: OKResponse = try await former.post("/gw/logout", timeout: Self.goodbye) }
        // The phone was registered with the session that is gone.
        if let pendingPushToken { await registerPushToken(pendingPushToken) }
        return response.upgraded == true ? keys : nil
    }

    /// A password somebody gets, in the form this server takes. The server sees no more than a proof, so how long it is, is checked here.
    func newPassword(_ password: String) async throws -> NewPassword {
        guard let client else { throw APIError(status: 0, message: L("Not connected to a server yet.")) }
        guard password.unicodeScalars.count >= PasswordRule.minWithoutVault else { throw APIError(status: 0, message: L("At least {n} characters.", ["n": PasswordRule.minWithoutVault])) }
        do {
            let _: SignIn.Start = try await client.post("/gw/login/start", body: SignIn.StartBody(username: user?.username ?? ""))
        } catch let error as APIError where SignIn.oldServer(error) {
            guard !memory.serverTakesProofs else { throw SignInRefused.readableAsked }
            return .readable(password)
        }
        return .proof(NewProof(await PasswordKeys.derive(password)))
    }

    /// Changes the own password. The server ends every session and gives this one a new cookie; what was sent before belongs to the old one, and
    /// its refusal must not sign this device out. Returns what the vault's password is now (PASSWORD_WRAP_STATES).
    func changePassword(from current: PasswordKeys, to fresh: PasswordKeys, vaultWrap: VaultPasswordWrapBody?, auth: String?) async throws -> String {
        guard let client else { throw APIError(status: 0, message: L("Not connected to a server yet.")) }
        let new = NewProof(fresh)
        let body = PasswordChangeBody(currentProof: current.proof, proof: new.proof, salt: new.salt, iterations: new.iterations, vaultWrap: vaultWrap, deviceId: PushNotifications.installationID)
        renewing = true
        defer { renewing = false }
        do {
            let answer = try await client.send("/gw/account/password", method: .post, body: body, headers: auth.map { [VaultContract.vaultHeader: $0] } ?? [:], timeout: 45)
            client.nextEra()
            user?.provisional = false
            // The server forgot the phones of every session, this one included.
            if let pendingPushToken { await registerPushToken(pendingPushToken) }
            return try JSONDecoder().decode(PasswordChanged.self, from: answer).vaultPassword
        } catch let error as APIError where error.isUnauthorized {
            renewing = false
            sessionEnded(client, era: client.era)
            throw error
        } catch where unclear(error) {
            guard await holds(new.salt, client) else {
                throw APIError(status: 0, message: L("No clear answer came from the server, so it is not known whether the password was changed. Try again. If your current password is refused, the new one is in force."))
            }
            user?.provisional = false
            if (try? await client.get("/gw/info") as GatewayInfo)?.authenticated == false {
                // The new session was in the answer that got lost.
                renewing = false
                sessionEnded(client, era: client.era)
                notice = L("Your password was changed. Sign in with the new one.")
            } else {
                client.nextEra()
            }
            return vaultWrap == nil ? "former" : "current"
        }
    }

    /// The salt the server names for this account says whether it holds the new password. Anything else proves nothing.
    private func holds(_ salt: String, _ client: APIClient) async -> Bool {
        guard let name = user?.username, case .proof(let held)? = try? await SignIn(client: client, memory: memory).way(name) else { return false }
        return held.salt == salt
    }

    /// The deliberate step of the person for a server that was set back on purpose: this device begins with it like a new one.
    func forgetServer() {
        for vault in memory.forget() { VaultStore.lock.remove(vault) }
    }

    /// Deletes the OWN account (POST /gw/account/delete, App Store guideline 5.1.1(v)). Like `logout`, the push device goes first —
    /// afterwards there is no session to remove it with; if the deletion is refused (403 wrong password, 409 last admin), the device
    /// is registered again and the error goes to the sheet unchanged (it words it by its code). On 202 the app returns to the login — or to the setup if the
    /// gateway already reports no user.
    func deleteAccount(password: String) async throws {
        guard let client, let user else { throw APIError(status: 0, message: L("Not connected to a server yet.")) }
        let memory = self.memory
        let proof: AccountDeleteBody = switch try await SignIn(client: client, memory: memory).way(user.username) {
        case .proof(let parameters): AccountDeleteBody(proof: await PasswordKeys.derive(password, parameters).proof)
        case .lastReadable, .oldServer:
            // Not even for a name of which nothing is known here: a server that takes proofs has no use for a readable password.
            if memory.serverTakesProofs { throw SignInRefused.readableAsked } else { AccountDeleteBody(password: password) }
        }
        // Unheard on purpose: the deletion right after it takes the server's row of this device along.
        try? await removePushDevice(client)
        do {
            try await client.deleteOwnAccount(proof)
        } catch {
            // No answer, and no session any more: it went with the account.
            let gone = unclear(error) ? (try? await client.get("/gw/info") as GatewayInfo)?.authenticated == false : false
            if !gone {
                if let pendingPushToken { await registerPushToken(pendingPushToken) }
                throw error
            }
        }
        // The key for its vault, and everything this device knew about it, go along.
        if let vault = memory.forget(account: user.username) { VaultStore.lock.remove(vault) }
        let info: GatewayInfo? = try? await client.get("/gw/info")
        self.user = nil
        if let info, !apply(info) { return }
        phase = .needsLogin(setup: info?.setup ?? false)
    }

    func prepareServerChange() {
        if let client { leave(client, signOut: false) }
        shellStands = false
        client = nil
        user = nil
        gatewayInfo = nil
        phase = .connectionFailed("")
    }

    var savedUsername: String {
        defaults.string(forKey: "cbase.mobile.username") ?? ""
    }

    func receivePushToken(_ token: String) {
        pendingPushToken = token
        guard phase == .ready else { return }
        Task { await registerPushToken(token) }
    }

    /// The server writes notifications and messages in this language, and clock times in this zone.
    /// `chosen`: a person chose it in the settings; only then do language servers that speak another one restart.
    func report(language: AppLang, chosen: Bool = false) async throws {
        guard let client else { return }
        struct Body: Encodable { let lang: String; let zone: String; let chosen: Bool }
        _ = try await client.send("/api/ui-lang", method: .put, body: Body(lang: language.rawValue, zone: TimeZone.current.identifier, chosen: chosen), timeout: 10)
    }

    /// At every start and return to the front, as the web does at its start: otherwise the server keeps speaking the language of whichever
    /// client chose one last.
    func reportLanguage() {
        // Unheard on purpose: nobody chose anything, the next start sends it again.
        Task { try? await report(language: Loc.lang) }
    }

    private func registerPushToken(_ token: String) async {
        // The farewell of the session before removes this device: a late one would remove the new registration.
        await goodbyes?.value
        guard let client, phase == .ready else { return }
        let body = PushDeviceRegistration(
            installationId: PushNotifications.installationID,
            token: token,
            environment: PushNotifications.environment,
            locale: Loc.lang.rawValue
        )
        do {
            let _: OKResponse = try await client.put("/gw/push/devices/current", body: body)
        } catch let error as APIError where error.isUnauthorized {
            // Normal session restoration handles signing in again.
        } catch {
            // APNs registration is an extra and must not block app start.
        }
    }

    private func normalizedURL(_ raw: String) throws -> URL {
        var value = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if !value.lowercased().hasPrefix("http://") && !value.lowercased().hasPrefix("https://") {
            value = "https://\(value)"
        }
        while value.hasSuffix("/") { value.removeLast() }
        guard let url = URL(string: value), url.host != nil else {
            throw APIError(status: 0, message: L("Please enter a valid server address."))
        }
        return url
    }
}

// MARK: - Server address (executed by web/test/ios-server-address.test.mjs: from here to the end, Foundation only)

enum ServerAddress {
    /// The https form of the stored server address if the server answered there after a redirect, else nil: only http ⇒ https, only
    /// on the same host name (the desktop client's rule, client/shell-rules.js `securedServerUrl`).
    static func secured(_ address: URL, answeredAt: URL?) -> URL? {
        guard let answeredAt, address.scheme?.lowercased() == "http", answeredAt.scheme?.lowercased() == "https",
              let host = address.host?.lowercased(), host == answeredAt.host?.lowercased(),
              var components = URLComponents(url: address, resolvingAgainstBaseURL: false) else { return nil }
        components.scheme = "https"
        components.port = answeredAt.port
        return components.url
    }
}
