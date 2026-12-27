// The start command of a service: is it a command at all, and what can be saved of one that is not. For whoever stores it (projects/routes.js, projects/scans.js).
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { T } from "./i18n.js";

// Pure syntax check WITHOUT execution (`bash -n -c`): null = ok, otherwise a compact error text.
// Catches the typical scan-agent accidents (prose in the command → "syntax error near '('") BEFORE a broken command is stored —
// the agent gets the error as the answer and can correct. ALWAYS bash on purpose (not loginShell): zsh -n waves practically
// everything through (empirically — it even accepts unbalanced parentheses), bash is strict, present everywhere and the execution
// shell in the container anyway.
// An error text ONLY if bash answered (exit ≠ 0). If the CHECK itself fails — `spawnSync` then does not throw, it returns `r.error`
// (ETIMEDOUT after 5 s under load, EAGAIN, E2BIG) or a signal instead of an exit code —, the verdict is unknown, and unknown is
// not wrong: null (until then the scan emptied valid commands, PATCH/POST answered 400). A NUL byte runs no shell (spawn throws
// at the argument): that is an answer.
export function checkCommandSyntax(cmd) {
  const c = String(cmd || "").trim();
  if (!c) return null;
  if (c.includes("\0")) return T("Command contains a NUL byte");
  const bash = fs.existsSync("/bin/bash") ? "/bin/bash" : "/usr/bin/bash";
  const r = spawnSync(bash, ["-nc", c], { timeout: 5000, encoding: "utf8" });
  if (r.error || r.status === null || r.status === 0) return null;
  return String(r.stderr || T("Syntax error")).trim().split("\n").slice(-2).join(" ").slice(0, 300);
}

// Repair attempt for scan commands: check first, only on error remove known prose appendages ("(folder/)" at the end,
// "; Browser: http://…") and check again. What cannot be repaired is emptied (an honest "no start command" instead of a
// guaranteed failed start).
export function sanitizeStartCommand(cmd) {
  const c = String(cmd || "").trim();
  if (!c || !checkCommandSyntax(c)) return { cmd: c, dropped: false };
  const stripped = c.replace(/\s*;?\s*Browser:.*$/i, "").replace(/\s*\([^()]*\)\s*$/, "").trim();
  if (stripped && !checkCommandSyntax(stripped)) return { cmd: stripped, dropped: false };
  return { cmd: "", dropped: true };
}
