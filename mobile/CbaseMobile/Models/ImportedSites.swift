import Foundation

// The websites whose sign-in somebody took over from a browser of their own, per workspace or project (server/backend/electron/server/logins/routes.js). The phone shows them and takes them out; taking them
// over is the Mac app's. Pure but for the two requests; web/test/ios-imported-sites.test.mjs compiles this file. The view is Code/ImportedSitesSection.swift.

struct ImportedSite: Equatable, Identifiable, Sendable {
    let site: String
    /// `nil` in each: the server did not say it.
    let browser: String?
    let profile: String?
    let device: String?
    let at: Date?
    var id: String { site }

    /// How the browsers are called; one this app does not know keeps the name it was given.
    private static let names = ["chrome": "Chrome", "edge": "Edge", "brave": "Brave"]
    /// "Chrome, Work"
    var source: String { [browser.map { Self.names[$0] ?? $0 }, profile].compactMap { $0 }.joined(separator: ", ") }
}

struct ImportedSites: Equatable, Sendable {
    var sites: [ImportedSite]
    /// More is kept for this place than a browser holds.
    var crowded: Bool

    /// An answer without a list is none, and not "nothing imported".
    init?(_ answer: JSONValue) {
        guard let rows = answer["imports"]?.arrayValue else { return nil }
        func text(_ row: JSONValue, _ key: String) -> String? { row[key]?.stringValue.flatMap { $0.isEmpty ? nil : $0 } }
        sites = rows.compactMap { row in
            text(row, "site").map {
                ImportedSite(site: $0, browser: text(row, "browser"), profile: text(row, "profileLabel"), device: text(row, "device"),
                             at: row["at"]?.doubleValue.flatMap { $0 > 0 && VaultTime.fits([$0]) ? Date(timeIntervalSince1970: $0 / 1000) : nil })
            }
        }
        crowded = (answer["over"]?.intValue ?? 0) > 0
    }

    enum Reading: Equatable, Sendable {
        case loading, failed(String), there(ImportedSites)
        /// An older server: nothing is shown.
        case none
    }

    static func load(_ client: APIClient, _ place: VaultScope) async throws -> Reading {
        do {
            let answer: JSONValue = try await client.get("/api/logins/imports", query: [URLQueryItem(name: "scope", value: place.kind.rawValue), URLQueryItem(name: "id", value: place.id)])
            return Self(answer).map(Reading.there) ?? .failed(L("Invalid server response"))
        } catch let error as APIError where error.status == 404 && error.code == nil {
            return .none
        }
    }

    private struct Removal: Encodable { let scope: VaultScope; let site: String }
    /// → whether it stays with an agent that is working right now, until that is done.
    static func remove(_ client: APIClient, _ place: VaultScope, _ site: String) async throws -> Bool {
        let data = try await client.send("/api/logins/imports", method: .delete, body: Removal(scope: place, site: site))
        return ((try? JSONDecoder().decode(JSONValue.self, from: data))?["waits"]?.intValue ?? 0) > 0
    }
}
