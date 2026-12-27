// Programs nobody here may end, as those that work as another user (`sudo`), for tests: loaded into the service with `--import`. Whoever stands with
// its number in the file `unreachable` of the home gets no signal; the answer is the one the system gives then. A signal to a whole group reaches the others in it.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";

const kill = process.kill.bind(process);
const FILE = path.join(process.env.HOME, "unreachable");
process.kill = (pid, signal) => {
  let numbers = "";
  try { numbers = fs.readFileSync(FILE, "utf8"); } catch { /* everybody can be reached */ }
  if (pid < 0 && signal !== 0 && numbers) {
    const group = execFileSync("ps", ["-axo", "pid=,pgid="], { encoding: "utf8" }).split("\n").map((l) => l.trim().split(/\s+/).map(Number)).filter(([, g]) => g === -pid).map(([p]) => p);
    for (const p of group) try { process.kill(p, signal); } catch { /* not to be reached, or ended meanwhile */ }
    return true;
  }
  if (signal !== 0 && numbers.split("\n").includes(String(pid))) throw Object.assign(new Error("kill EPERM"), { code: "EPERM", errno: -1, syscall: "kill" });
  return kill(pid, signal);
};
