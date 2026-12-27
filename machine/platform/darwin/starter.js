// The bridge to the signed starter (machine/native/darwin/), which does what Node cannot: the key in the Secure Enclave, Touch ID,
// notifications, the trash, the check of a package. It is one short call per question: `<starter> native <verb> [args]`, the text or
// bytes on stdin, one line of JSON on stdout. The starter names itself in CBASE_MACHINE_STARTER when it starts the service; without it —
// the service runs from the repository — there is nobody to ask, and every function gives its "cannot" answer.
import { spawn } from "node:child_process";
import path from "node:path";
import process from "node:process";

export const starter = () => process.env.CBASE_MACHINE_STARTER || null;
/** Started by launchd as a job of its own: only then its scope holds nothing of the person's. */
export const ownScope = () => process.env.CBASE_MACHINE_OWN_SCOPE === "1";
/** The helper beside the starter that reads the scopes of all processes. */
export const processesHelper = () => starter() && path.join(path.dirname(starter()), "cbase-processes");

/** → the answer, or null without a starter; throws with the starter's own words when it refuses. */
export function native(verb, args = [], input = "") {
  const program = starter();
  if (!program) return Promise.resolve(null);
  return new Promise((resolve, reject) => {
    const child = spawn(program, ["native", verb, ...args], { stdio: ["pipe", "pipe", "pipe"] });
    const out = [];
    const err = [];
    child.stdout.on("data", (d) => out.push(d));
    child.stderr.on("data", (d) => err.push(d));
    child.stdin.on("error", () => {});
    child.once("error", reject);
    child.once("close", (code) => {
      const text = Buffer.concat(out).toString("utf8").trim();
      if (code !== 0) { reject(new Error(Buffer.concat(err).toString("utf8").trim().slice(0, 500) || `the starter ended with ${code}`)); return; }
      try { resolve(JSON.parse(text)); } catch { reject(new Error(`the starter answered ${verb} with no JSON`)); }
    });
    child.stdin.end(input);
  });
}
