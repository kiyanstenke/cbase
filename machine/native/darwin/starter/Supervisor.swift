// What the starter decides while the service runs below it. It is the part that still works when a new version of the service does not, so
// the way back is here and not in the service (machine/update.js lays the versions down and switches forward).
//
//   <service>/versions/<version>/   the packages · current, previous: links to one of them, relative · bad: versions not to be taken again
import Foundation

/// Ends of the service that nobody asked for. Three within a minute mean: this version does not run here.
struct Deaths {
    static let most = 3
    static let within: TimeInterval = 60
    private var times: [Date] = []

    mutating func died(at now: Date) -> Bool {
        times = times.filter { now.timeIntervalSince($0) < Deaths.within } + [now]
        return times.count >= Deaths.most
    }
    mutating func forget() { times = [] }
}

/// The one process below the starter, and whether everything is to end. A number counts only as long as its process was not collected: after that
/// it may belong to any program of the person.
struct Life {
    private(set) var child: pid_t = 0
    private(set) var ending = false
    /// Once somebody asked for the end, nothing is started any more, whatever pause runs out.
    var mayStart: Bool { !ending && child == 0 }
    mutating func started(_ pid: pid_t) { child = pid }
    mutating func collected() { child = 0 }
    /// The system or a person wants the end. → whom to pass it on to, or nil: nobody runs, so the starter ends at once
    mutating func end() -> pid_t? { ending = true; return child > 0 ? child : nil }
}

struct Versions {
    let service: URL
    private var files: FileManager { .default }
    private func link(_ name: String) -> URL { service.appendingPathComponent(name) }
    func behind(_ name: String) -> String? { try? files.destinationOfSymbolicLink(atPath: link(name).path) }

    /// The program that lies behind `current`.
    var starter: URL { link("current").appendingPathComponent("cbase Machine.app/Contents/MacOS/cbase-machine") }

    /// Did the service with this number come as far as to greet its server? It writes its number into `up` then. How it ends afterwards says nothing
    /// about its version: it may be what the server sent, and a server must not be able to bring an older version back.
    func wasUp(_ pid: pid_t) -> Bool {
        guard let text = try? String(contentsOf: link("up"), encoding: .utf8) else { return false }
        return pid > 0 && text.trimmingCharacters(in: .whitespacesAndNewlines) == String(pid)
    }

    /// Back to the version before, noted as bad so that the next offer of the server is not taken for new. There is one way back, not two:
    /// `previous` goes with it. → the version gone back to, or nil: there is none.
    func goBack() -> String? {
        guard let now = behind("current"), let before = behind("previous"), before != now,
              files.fileExists(atPath: service.appendingPathComponent(before).path) else { return nil }
        let bad = link("bad")
        let known = (try? String(contentsOf: bad, encoding: .utf8)) ?? ""
        try? (known + (now as NSString).lastPathComponent + "\n").write(to: bad, atomically: true, encoding: .utf8)
        // Renaming over the old link: at no moment does `current` point to nothing.
        guard rename(link("previous").path, link("current").path) == 0 else { return nil }
        return (before as NSString).lastPathComponent
    }
}
