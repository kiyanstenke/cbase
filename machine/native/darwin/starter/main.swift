// `cbase-machine` on macOS: the program inside `cbase Machine.app`. macOS binds what it allows (folders, the local network, the key) to the
// signature of this app, so everything the service does hangs below it.
//
//   cbase-machine run              starts the service and starts it again whenever it ends (what the LaunchAgent calls)
//   cbase-machine native <verb>    Native.swift
//   cbase-machine <anything else>  the commands of machine/commands.js, in this terminal
import Foundation

let own = Bundle.main.executableURL!.resolvingSymlinksInPath()
let contents = own.deletingLastPathComponent().deletingLastPathComponent()
let node = contents.appendingPathComponent("MacOS/node").path
let program = contents.appendingPathComponent("Resources/service/main.js").path
let arguments = Array(CommandLine.arguments.dropFirst())
let service = URL(fileURLWithPath: NSHomeDirectory()).appendingPathComponent("Library/Application Support/cbase Machine")

func say(_ text: String) { FileHandle.standardError.write(Data((text + "\n").utf8)) }

/// Its environment for the service: who the starter is, and whether launchd keeps this job apart from everything else.
func environment() -> [String: String] {
    var env = ProcessInfo.processInfo.environment
    env["CBASE_MACHINE_STARTER"] = own.path
    env["CBASE_MACHINE_OWN_SCOPE"] = getppid() == 1 && env["XPC_SERVICE_NAME"] == bundleId ? "1" : nil
    env["NODE_OPTIONS"] = nil
    return env
}
func withStrings<T>(_ strings: [String], _ body: ([UnsafeMutablePointer<CChar>?]) -> T) -> T {
    let pointers = strings.map { strdup($0) }
    defer { pointers.forEach { free($0) } }
    return body(pointers + [nil])
}
func become(_ file: String, _ args: [String]) -> Never {
    let env = environment().map { "\($0.key)=\($0.value)" }
    _ = withStrings([file] + args) { a in withStrings(env) { e in execve(file, a, e) } }
    say("cannot be started: \(file): \(String(cString: strerror(errno)))")
    exit(1)
}

if arguments.first == "native", arguments.count > 1 {
    do {
        let input = FileHandle.standardInput.readDataToEndOfFile()
        let answer = try JSONSerialization.data(withJSONObject: Native.answer(arguments[1], Array(arguments.dropFirst(2)), input))
        FileHandle.standardOutput.write(answer + Data("\n".utf8))
        exit(0)
    } catch { say((error as? Failure)?.text ?? error.localizedDescription); exit(1) }
}
if arguments.first != "run" { become(node, ["--disable-warning=ExperimentalWarning", program] + arguments) }

// MARK: Above the service

let versions = Versions(service: service)
var deaths = Deaths()
var life = Life()
var sources: [any DispatchSourceProtocol] = []
let answers = Answers { grant in // the button "Take back": the same as the command
    let p = Process()
    p.executableURL = own
    p.arguments = ["allow", "--take-back", grant]
    try? p.run()
}

/// In the group of the starter on purpose: that is how the service tells what belongs to itself from what it hosts.
func startService() {
    guard life.mayStart else { return }
    var child: pid_t = 0
    let env = environment().map { "\($0.key)=\($0.value)" }
    let failed = withStrings([node, "--disable-warning=ExperimentalWarning", program] + arguments) { a in withStrings(env) { e in posix_spawn(&child, node, nil, nil, a, e) } }
    if failed != 0 { say("the service cannot be started: \(String(cString: strerror(failed)))"); ended(-1, former: 0); return }
    life.started(child)
    let exited = DispatchSource.makeProcessSource(identifier: child, eventMask: .exit, queue: .main)
    exited.setEventHandler {
        exited.cancel()
        var status: Int32 = 0
        waitpid(child, &status, 0)
        life.collected()
        ended(status & 0x7f == 0 ? (status >> 8) & 0xff : -1, former: child)
    }
    exited.resume()
}
func again(after seconds: Double) { DispatchQueue.main.asyncAfter(deadline: .now() + seconds) { startService() } }

func ended(_ code: Int32, former pid: pid_t) {
    if life.ending { exit(0) }
    switch code {
    case 0: // it asked for it: another version may lie behind `current` by now, with a starter of its own
        if FileManager.default.isExecutableFile(atPath: versions.starter.path) { become(versions.starter.path, arguments) }
        again(after: 1)
    case 3: again(after: 30) // another service holds the folder
    case 4: again(after: 60) // connected to nobody: the autostart is being taken away
    default:
        if versions.wasUp(pid) { again(after: 1); return }
        guard deaths.died(at: Date()) else { again(after: 1); return }
        deaths.forget()
        if let before = versions.goBack() {
            say("this version ended \(Deaths.most) times within a minute; back to \(before)")
            become(versions.starter.path, arguments)
        }
        again(after: 30)
    }
}

for name in [SIGTERM, SIGINT] {
    signal(name, SIG_IGN)
    let source = DispatchSource.makeSignalSource(signal: name, queue: .main)
    source.setEventHandler { if let child = life.end() { kill(child, SIGTERM) } else { exit(0) } }
    source.resume()
    sources.append(source)
}
startService()
RunLoop.main.run()
