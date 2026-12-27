// Only for machine/test/native.test.mjs: the decisions of the starter (../starter/Supervisor.swift) without the starter.
//   check deaths <seconds> …     prints for each end whether it was one too many
//   check back <service>         prints the version gone back to, or "none"
//   check up <service> <pid> …   prints for each number whether that service came as far as its server
import Foundation

let arguments = CommandLine.arguments
if arguments[1] == "deaths" {
    var deaths = Deaths()
    print(arguments.dropFirst(2).map { deaths.died(at: Date(timeIntervalSince1970: Double($0)!)) ? "back" : "again" }.joined(separator: " "))
} else if arguments[1] == "up" {
    let versions = Versions(service: URL(fileURLWithPath: arguments[2]))
    print(arguments.dropFirst(3).map { versions.wasUp(pid_t($0)!) ? "up" : "not up" }.joined(separator: " "))
} else {
    print(Versions(service: URL(fileURLWithPath: arguments[2])).goBack() ?? "none")
}
