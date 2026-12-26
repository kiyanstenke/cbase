import Foundation

// Signing in with a proof instead of the password (server/gateway/README.md, "Signing in"): which way an account signs in, and the bodies of
// every route that takes a password. `SessionStore` walks these ways; the bytes come from SignInCrypto.swift.

/// Why nothing was sent.
enum SignInRefused: LocalizedError, Equatable {
    /// The account has moved to the proof, and the server asks for the readable password again: set back to a backup, or somebody else's.
    case readableAsked
    /// Salt or rounds outside of the agreed limits, or a way this app does not know.
    case parameters
    /// The server names another account than the one that signed in.
    case otherAccount

    var errorDescription: String? {
        switch self {
        case .readableAsked:
            L("This server wants to see your password itself. It never needed to before, so the app did not send it. The server may have been set back to an older state: ask its administrator for a new password.")
        case .parameters:
            L("The server's answer does not fit this app. Nothing was sent. Update the app, or ask the administrator of the server.")
        case .otherAccount:
            L("The server answered for another account than the one you signed in with, so nothing was opened. Try again. If it happens again, ask its administrator.")
        }
    }
}

enum SignInWay: Equatable {
    /// Scheme 2: the server gets only the proof.
    case proof(SignInParameters)
    /// Scheme 1: the readable password once more; the account moves to the proof with it.
    case lastReadable
    /// A server from before 0.16.
    case oldServer
}

struct SignIn {
    /// Whether an answer speaks of the account with this name. Compared by its bytes: two names that only look the same are two.
    static func names(_ account: GatewayUser?, _ name: String) -> Bool {
        account.map { SignInName.canonical($0.username).utf8.elementsEqual(SignInName.canonical(name).utf8) } ?? false
    }

    let client: APIClient
    let memory: VaultMemory

    struct Start: Decodable { let scheme: Int; let salt: String?; let iterations: Double? }
    struct StartBody: Encodable { let username: String }

    /// Asks the server how this account signs in. Every way that would give away the password of an account known to have moved to the proof
    /// ends here, before anything is sent.
    func way(_ username: String) async throws -> SignInWay {
        let way: SignInWay
        do {
            let start: Start = try await client.post("/gw/login/start", body: StartBody(username: username))
            if start.scheme == SignInContract.scheme {
                guard let parameters = SignInParameters(salt: start.salt, iterations: start.iterations) else { throw SignInRefused.parameters }
                return .proof(parameters)
            }
            guard start.scheme == SignInContract.legacy else { throw SignInRefused.parameters }
            way = .lastReadable
        } catch let error as APIError where Self.oldServer(error) {
            way = .oldServer
        }
        guard !memory.signsInByProof(username) else { throw SignInRefused.readableAsked }
        return way
    }

    /// How a server from before 0.16 answers `start` (OLD_SERVER_START), and only such a one: its check of the session, or an unknown route.
    static func oldServer(_ error: APIError) -> Bool {
        error.status == 404 || (error.status == 401 && error.body?["gateway"]?.boolValue == true)
    }
}

/// What the server stores for a new password.
struct NewProof: Encodable, Sendable {
    let proof: String
    let salt: String
    let iterations: Int

    init(_ keys: PasswordKeys) {
        proof = keys.proof
        salt = keys.parameters.salt
        iterations = keys.parameters.iterations
    }
}

/// `POST /gw/login`: the proof, or the readable password with or without the move. A key without a value is left out.
struct LoginBody: Encodable, Sendable {
    let username: String
    var proof: String?
    var password: String?
    var upgrade: NewProof?
    var deviceId: String?
}

/// Where a password is set — setup, a new user, an administrator's reset: `proof`, `salt` and `iterations`, or `password` for a server from
/// before 0.16. Never both.
enum NewPassword: Sendable {
    case proof(NewProof)
    case readable(String)

    private enum Keys: String, CodingKey { case proof, salt, iterations, password }
    func encode(into encoder: Encoder) throws {
        var c = encoder.container(keyedBy: Keys.self)
        switch self {
        case .proof(let new):
            try c.encode(new.proof, forKey: .proof)
            try c.encode(new.salt, forKey: .salt)
            try c.encode(new.iterations, forKey: .iterations)
        case .readable(let password):
            try c.encode(password, forKey: .password)
        }
    }
}

struct SetupBody: Encodable, Sendable {
    let username: String
    let setupToken: String
    let password: NewPassword

    private enum Keys: String, CodingKey { case username, setupToken }
    func encode(to encoder: Encoder) throws {
        try password.encode(into: encoder)
        var c = encoder.container(keyedBy: Keys.self)
        try c.encode(username, forKey: .username)
        try c.encode(setupToken, forKey: .setupToken)
    }
}

/// `POST /gw/account/password`.
struct PasswordChangeBody: Encodable, Sendable {
    let currentProof: String
    let proof: String
    let salt: String
    let iterations: Int
    let vaultWrap: VaultPasswordWrapBody?
    let deviceId: String
}
struct PasswordChanged: Decodable { let vaultPassword: String }
