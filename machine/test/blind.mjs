// A list of the processes that cannot be read, as on a machine too busy to answer in time, for tests: loaded into the service with `--import`. While
// the file `blind` lies in the home, every look fails and leaves a character in it.
import childProcess from "node:child_process";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import path from "node:path";
import process from "node:process";

const FILE = path.join(process.env.HOME, "blind");
const { execFile } = childProcess;
const { appendFileSync, existsSync, readdirSync } = fs;
const blind = () => { if (!existsSync(FILE)) return false; appendFileSync(FILE, "."); return true; };
childProcess.execFile = (program, ...rest) => (program === "ps" && blind() ? rest.at(-1)(new Error("no answer in time"), "", "") : execFile(program, ...rest));
fs.readdirSync = (dir, ...rest) => { if (dir === "/proc" && blind()) throw new Error("no answer in time"); return readdirSync(dir, ...rest); };
syncBuiltinESMExports();
