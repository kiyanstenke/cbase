// A disk without room, for tests: loaded into the service with `--import`. As long as the file named by CBASE_TEST_FULL_DISK exists, every
// write of more bytes fails as it does on a full disk — a write of output in the middle, so a part of it has reached the file.
import fs from "node:fs";
import process from "node:process";

const { writeSync, writeFileSync } = fs;
const full = () => fs.existsSync(process.env.CBASE_TEST_FULL_DISK);
const refuse = () => { throw Object.assign(new Error("ENOSPC: no space left on device, write"), { code: "ENOSPC", syscall: "write", errno: -28 }); };
fs.writeSync = (fd, bytes, from = 0, length = bytes.length - from, at = null) => {
  if (!full()) return writeSync(fd, bytes, from, length, at);
  if (length > 1) return writeSync(fd, bytes, from, length >> 1, at);
  return refuse();
};
fs.writeFileSync = (file, bytes, o) => (full() && o?.flag !== "a" ? refuse() : writeFileSync(file, bytes, o)); // "a": the log of the fake machine
