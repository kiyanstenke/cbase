// Runs a program to its end and says what came out: for the service's own questions (a version, a sign-in, Docker), never for a chat.
import { execFile } from "node:child_process";
import process from "node:process";

/** → { code, stdout, stderr }; code null: not found, killed or over the time. Never throws. */
export const output = (file, args, { env = process.env, cwd, timeout = 15_000, input = "" } = {}) => new Promise((resolve) => {
  const child = execFile(file, args, { env, cwd, timeout, killSignal: "SIGKILL", maxBuffer: 16 * 1024 * 1024, windowsHide: true },
    (error, stdout, stderr) => resolve({ code: error ? (Number.isInteger(error.code) ? error.code : null) : 0, stdout, stderr }));
  child.stdin?.on("error", () => {});
  child.stdin?.end(input);
});
