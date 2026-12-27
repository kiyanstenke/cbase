import Foundation

// The logins of the vault as a workspace or a project sees them: which sections there are, what stands in them, what can be added, and what a switch makes
// of the places of a login. Pure. The reference, with what each word means, is server/gateway/vault-place-cases.mjs; web/test/ios-vault-place.test.mjs
// compiles this file and holds it to the cases it writes. The page is Code/PlaceLoginsPane.swift.

/// A workspace or a project. `workspaceId`: of the project; `nil` while it is not known.
struct LoginPlace: Equatable, Sendable {
    let kind: VaultScope.Kind
    let id: String
    var workspaceId: String?
    var scope: VaultScope { VaultScope(kind: kind, id: id) }
}

enum PlaceLogins {
    struct Row: Equatable, Identifiable, Sendable {
        let id: String
        /// The sections further out it is allowed in as well: it stays usable there when it is switched off here.
        let wider: [VaultScope.Kind]
        /// Its only place: it cannot be switched off.
        let last: Bool
        /// Its websites for which the login of a narrower section counts, and the narrowest section that has one.
        let displaced: [String]
        let by: VaultScope.Kind?
        let standing: Bool
        /// `login` or `code`.
        let refused: String?
    }

    struct Section: Equatable, Identifiable, Sendable {
        let kind: VaultScope.Kind
        /// Only in the narrowest; what comes from further out is changed at the login itself.
        let switches: Bool
        let rows: [Row]
        var id: VaultScope.Kind { kind }
    }

    /// Where agents have to sign in once more when a login is allowed at a place, by the names of the websites; `maybe`: nobody here can tell. In a project the cookies
    /// of its websites become the project's own; in a workspace a login that was a project's so far starts signed out.
    struct Cost: Hashable, Sendable {
        var again: [String] = []
        var maybe: [String] = []
        var none: Bool { again.isEmpty && maybe.isEmpty }
    }

    /// A login that does not count here.
    struct Rest: Equatable, Identifiable, Sendable {
        let id: String
        let cost: Cost
    }

    /// A login as it will stand; `scopes`: where it is allowed so far.
    struct Costing {
        var sites: [String]
        var domains: [String] = []
        var scopes: [VaultScope] = []
    }

    /// From narrow to wide.
    private static let order: [VaultScope.Kind] = [.project, .workspace, .all]

    static func sections(_ entries: [VaultEntry], _ place: LoginPlace) -> [Section] {
        let ids: [VaultScope.Kind: String] = place.kind == .project
            ? [.project: place.id, .all: ""].merging(place.workspaceId.map { [.workspace: $0] } ?? [:]) { $1 } : [.workspace: place.id, .all: ""]
        let kinds = Array(order.drop { $0 != place.kind })
        let placed: [(entry: VaultEntry, held: [VaultScope.Kind])] = entries.map { entry in
            (entry, kinds.filter { kind in ids[kind].map { id in entry.scopes.contains(VaultScope(kind: kind, id: id)) } ?? false })
        }.filter { !$0.held.isEmpty }
        func rank(_ kind: VaultScope.Kind) -> Int { kinds.firstIndex(of: kind) ?? kinds.count }

        func displaced(_ entry: VaultEntry, _ held: [VaultScope.Kind]) -> (sites: [String], by: VaultScope.Kind?) {
            let narrower = placed.filter { rank($0.held[0]) < rank(held[0]) }, can = answers(entry)
            func at(_ site: String, _ what: String) -> [VaultScope.Kind] { narrower.filter { $0.entry.sites.contains(site) && answers($0.entry).contains(what) }.map { $0.held[0] } }
            let sites = entry.sites.filter { site in !can.isEmpty && can.allSatisfy { !at(site, $0).isEmpty } }
            return (sites, sites.flatMap { site in can.flatMap { at(site, $0) } }.min { rank($0) < rank($1) })
        }
        return kinds.map { kind in
            Section(kind: kind, switches: kind == place.kind, rows: placed.filter { $0.held[0] == kind }.map { entry, held in
                let (sites, by) = displaced(entry, held)
                return Row(id: entry.id, wider: Array(held.dropFirst()), last: entry.scopes.count == 1, displaced: sites, by: by, standing: entry.standing,
                           refused: entry.rejectedAt == nil ? nil : entry.rejectedPurpose ?? "login")
            })
        }
    }

    /// The logins that do not count here: what "Allow a login here" offers.
    static func rest(_ entries: [VaultEntry], _ place: LoginPlace) -> [Rest] {
        let here = Set(sections(entries, place).flatMap { $0.rows.map(\.id) })
        let ground = Ground(entries, place.scope)
        return entries.filter { !here.contains($0.id) }.map { Rest(id: $0.id, cost: ground.cost(Costing(sites: $0.sites, domains: $0.domains, scopes: $0.scopes))) }
    }

    /// What it costs to allow `login` at a place.
    static func cost(_ entries: [VaultEntry], _ login: Costing, _ place: VaultScope) -> Cost { Ground(entries, place).cost(login) }

    /// What a place has already: the names the vault has learned, those of its own websites, every name above one of them, and the ends of its hosts whose name nobody knows.
    private struct Ground {
        let place: VaultScope
        let known: Set<String>
        var own: Set<String> = [], above: Set<String> = [], loose: Set<String> = []

        init(_ entries: [VaultEntry], _ place: VaultScope) {
            self.place = place
            known = Set(entries.flatMap(\.domains))
            for entry in entries where entry.scopes.contains(place) || (place.kind == .workspace && entry.scopes.contains(.everywhere)) {
                for host in entry.sites.map(PlaceLogins.host) + entry.domains {
                    let name = upwards(host).first(where: known.contains)
                    own.insert(name ?? host)
                    above.formUnion(upwards(name ?? host))
                    if name == nil, let end = end(host) { loose.insert(end) }
                }
            }
        }

        func cost(_ login: Costing) -> Cost {
            var out = Cost(), hosts: [String] = []
            if place.kind == .workspace, !login.scopes.contains(where: { $0.kind == .project }) || login.scopes.contains(place) { return out }
            for host in login.sites.map(PlaceLogins.host) where !hosts.contains(host) { hosts.append(host) }
            // A name that stands there as one of its websites already is not said twice.
            let covered = Set(hosts.flatMap(upwards))
            for domain in login.domains where !covered.contains(domain) && !hosts.contains(domain) { hosts.append(domain) }
            for host in hosts {
                let name = upwards(host).first { known.contains($0) || login.domains.contains($0) }
                if above.contains(name ?? host) || upwards(name ?? host).contains(where: own.contains) { continue }
                if name == nil, let end = end(host), loose.contains(end) { out.maybe.append(host) } else { out.again.append(host) }
            }
            return out
        }

        /// A name and every name above it, the longest first.
        private func upwards(_ name: String) -> [String] {
            let labels = name.split(separator: ".", omittingEmptySubsequences: false)
            return labels.indices.map { labels[$0...].joined(separator: ".") }
        }
        /// The end two hosts share when they look like one website; `nil` for an address and a bare name.
        private func end(_ host: String) -> String? {
            let end = host.split(separator: ".", omittingEmptySubsequences: false).suffix(2).joined(separator: ".")
            return end.range(of: "\\.(?=.*[a-z])[a-z0-9-]+$", options: .regularExpression) == nil ? nil : end
        }
    }

    /// `scopes` after the switch of a place: every other place stays. `[]` = it was the last one.
    static func switched(_ scopes: [VaultScope], _ place: VaultScope, on: Bool) -> [VaultScope] {
        let others = scopes.filter { $0 != place }
        return !on ? others : others.count < scopes.count ? scopes : scopes + [place]
    }

    private static func answers(_ entry: VaultEntry) -> [String] { (entry.hasPassword ? ["password"] : []) + (entry.hasTotp ? ["code"] : []) }
    /// As a browser compares cookies: without the port.
    private static func host(_ site: String) -> String { URLComponents(string: site)?.encodedHost ?? site }
}

/// "Allowed in" while a person chooses: the places, and the login as it stood when the choice began. What another device has done since then is not in it.
struct PlaceChoice: Equatable, Sendable {
    private(set) var entry: VaultEntry
    var scopes: [VaultScope]

    init(_ entry: VaultEntry) {
        self.entry = entry
        scopes = entry.scopes
    }

    var changed: Bool { Set(scopes) != Set(entry.scopes) }

    /// The same change on the login as it stands now: what was taken away or added elsewhere stays so, unless it was changed here.
    func onto(_ now: VaultEntry) -> PlaceChoice {
        var next = PlaceChoice(now)
        next.scopes = now.scopes.filter { scopes.contains($0) || !entry.scopes.contains($0) } + scopes.filter { !entry.scopes.contains($0) && !now.scopes.contains($0) }
        return next
    }
}
