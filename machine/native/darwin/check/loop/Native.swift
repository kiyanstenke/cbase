// In the place of ../../starter/Native.swift, so that a test can run the loop of the starter (main.swift, Supervisor.swift) for real: nothing here
// asks the system or a person.
import Foundation

struct Failure: Error { let text: String }
let bundleId = "dev.cbase.machine"
enum Native {
    static func answer(_ verb: String, _: [String], _: Data) throws -> [String: Any] { throw Failure(text: "not here: \(verb)") }
}
final class Answers {
    init(takenBack _: @escaping (String) -> Void) {}
}
