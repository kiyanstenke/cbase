// `cbase-processes`: prints "<pid> <coalition>@<start of the system>" for every process of this user. The kernel gives each job of launchd a
// coalition, and whatever comes from it inherits the number, also after it detached and after the job is gone — nothing else finds
// everything. Node cannot ask for it. PROC_PIDCOALITIONINFO is no promise of Apple's: where it gives nothing, nothing is printed, and the
// service falls back to parents, groups and marks (machine/platform/darwin.js).
import Darwin

@_silgen_name("proc_listallpids") func proc_listallpids(_ buffer: UnsafeMutableRawPointer?, _ size: Int32) -> Int32
@_silgen_name("proc_pidinfo") func proc_pidinfo(_ pid: Int32, _ flavor: Int32, _ arg: UInt64, _ buffer: UnsafeMutableRawPointer?, _ size: Int32) -> Int32
let coalitionInfo: Int32 = 20

var length = 0
sysctlbyname("kern.bootsessionuuid", nil, &length, nil, 0)
var text = [CChar](repeating: 0, count: max(length, 1))
sysctlbyname("kern.bootsessionuuid", &text, &length, nil, 0)
let boot = String(cString: text)

var pids = [Int32](repeating: 0, count: Int(proc_listallpids(nil, 0)) + 256)
let count = Int(proc_listallpids(&pids, Int32(pids.count * MemoryLayout<Int32>.size)))
for pid in pids.prefix(max(0, count)) where pid > 0 {
    var numbers = [UInt64](repeating: 0, count: 5) // two kinds of coalition, three reserved
    let size = Int32(numbers.count * MemoryLayout<UInt64>.size)
    if proc_pidinfo(pid, coalitionInfo, 0, &numbers, size) == size, numbers[0] != 0 { print("\(pid) \(numbers[0])@\(boot)") }
}
