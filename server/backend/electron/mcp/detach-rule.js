// The ONE rule against detached shell commands. A suite once ran as a background command, or under a monitor that died with the
// turn — the agent believed it would be notified. A command that is meant to outlive the end of the answer is a MONITOR in cbase
// (belongs to the chat, reports back, can be stopped); what detaches from the shell dies at the end of the turn or keeps running
// invisibly. Therefore it is refused at the CALL, not just explained.
//
// Who asks:
//   - Claude: the PreToolUse hook `mcp/bash-guard.js` (via `--settings` in every chat, subagent and workflow agent run,
//     providers/connectors/claude.js `bashGuardSettings`) — the refusal comes back as a tool result, the turn goes on.
//   - Loop engine (OpenRouter etc.): providers/tool-runtime.js before `Bash`.
//   - Codex: NOT — the Codex CLI runs its shell itself, cbase sees the command only afterwards. There the prompt and the tool
//     description carry the rule alone (known gap).
// The same sentences stand in the system prompt (runs/system-prompt.js via mcp/monitor-rule.js) — execution and description side
// say the same because it is the same text. Guard: server/backend/test/detach-rule.test.js.
//
// The detection is deliberately modest (word level, no shell grammar). Judged are only the parts a shell runs (mcp/here-docs.js): the
// text of a here-document is data, unless a shell takes it (`bash <<EOF`) or the rest of the command may run what it was written to,
// and in one with an unquoted delimiter every `$(…)` and backtick is run all the same. Detected there, outside quotes and comments:
//   run_in_background: true · nohup · setsid · disown · daemonize · start-stop-daemon · `screen` with -d/-dm… · `tmux new|new-session`
//   with -d · a single `&` as a control character (end or before the next command) — unless the same part contains `wait` (then
//   the shell itself waits for its children, and that is allowed).
// Not refused: `&&`, `&>`, `&>>`, `>&`, `2>&1`, `|&`, `<&`, a `&` in quotes, `\&`.
// Known gaps (honestly): a detach inside a script the command calls (`./start.sh`), in a `$(…)` between double quotes, in
// `bash -c "…"`/`sh -c '…'` (the inner text is a string), via `eval`, via `systemd-run`, `at`, `(cmd &)` with `wait` elsewhere, or a
// program that daemonizes itself (`docker run -d`, `pm2 start`); of a here-document: a text that another program than a shell starts
// (a Python program, a Makefile, the scripts of a package.json, `crontab -`), and a script without the ending `sh` that was
// executable before and stands behind another command (`caffeinate ./run`). The prompt catches those.
//
// A leaf (it imports only the leaf here-docs.js): the hook process, the MCP server and the server read it.
import { runParts } from "./here-docs.js";

const REFUSED = "Refused: In cbase, background shells (run_in_background, nohup, setsid, disown, a trailing &, screen/tmux -d) die with the end of your answer, or keep running invisibly — nobody tells you when they end. ";
/** The refusal — short, with the way out. Only the main run has cbase_monitor (mcp/visibility.js); every agent below it waits itself. */
export const DETACH_REFUSAL = `${REFUSED}Start the command as cbase_monitor instead, with report: "end" (reports once with the exit code when it is done) or report: "rows" (every matching line wakes you). Run short commands normally in the foreground.`;
const IN_FOREGROUND = "in the foreground and wait for it, with a timeout long enough for it; what takes longer than your shell allows you name in your result.";
export const DETACH_REFUSAL_WITHOUT_MONITOR = `${REFUSED}Run the command ${IN_FOREGROUND}`;

const BAN = "A shell command in the background (such as run_in_background) and any detaching (nohup, setsid, disown, a trailing &, screen/tmux -d) are forbidden in cbase: such processes die with the end of your answer or keep running invisibly — where cbase sees the command before execution, it refuses it.";
/**
 * The sentence for prompt and tool description. Provider-neutral and with separate ways: "Bash with run_in_background … where cbase
 * runs the shell" was wrong for Codex (exec_command/write_stdin, cbase sees the command only afterwards — see above), and
 * "you start as cbase_monitor (a service via cbase_service_start)" left open what belongs where. It is the ONLY place of the
 * prohibition in the system prompt — MONITOR_RULE (mcp/monitor-rule.js) does not repeat it. A run without cbase_monitor (subagent,
 * workflow agent) gets detachRuleWithoutMonitor behind its frame (runs/agents.js).
 */
export const DETACH_RULE = `${BAN} A service that should keep running you start with cbase_service_start; a command with an end (build, test suite, deploy) whose result you wait for, as cbase_monitor.`;
/** The same rule on a connected machine: what is no service of the project and should keep running is a monitor without a time limit. */
export const DETACH_RULE_ON_MACHINE = `${BAN} A service of the project that should keep running you start with cbase_service_start. Anything else that should keep running (a watcher) you start as cbase_monitor with persistent: true and end with cbase_monitor_stop; a command with an end (build, test suite, deploy) whose result you wait for, as cbase_monitor with report: "end".`;
/** The same rule for a run without cbase_monitor. `service`: the run has cbase_service_start. */
export const detachRuleWithoutMonitor = ({ service = true } = {}) =>
  `${BAN}${service ? " A service that should keep running you start with cbase_service_start." : ""} A command with an end (build, test suite) you run ${IN_FOREGROUND}`;

const WORDS = new Set(["nohup", "setsid", "disown", "daemonize", "start-stop-daemon"]);

/**
 * The command without quote contents and comments: every character in '…', "…" or after `\` becomes `_`, a comment
 * (`#` at a word start) up to the end of the line is dropped. Pure, exported for the guard.
 */
export function withoutQuotes(command) {
  const s = String(command ?? "");
  let out = "";
  let quote = "";
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quote) {
      if (c === "\\" && quote === '"' && i + 1 < s.length) { out += "__"; i++; continue; }
      if (c === quote) { quote = ""; out += c; continue; }
      out += "_";
      continue;
    }
    if (c === "\\" && i + 1 < s.length) { out += "__"; i++; continue; }
    if (c === "'" || c === '"') { quote = c; out += c; continue; }
    if (c === "#" && (i === 0 || /[\s;&|(]/.test(s[i - 1]))) {
      while (i < s.length && s[i] !== "\n") i++;
      out += "\n";
      continue;
    }
    out += c;
  }
  return out;
}

/** Is there a single `&` as a control character at position i (not &&, &>, >&, |&, <&)? */
function individualAnd(s, i) {
  if (s[i] !== "&") return false;
  const before = s[i - 1] || "";
  const next = s[i + 1] || "";
  if (before === "&" || next === "&") return false; // &&
  if (next === ">") return false; // &> and &>>
  if (before === ">" || before === "<" || before === "|") return false; // >&, 2>&1, <&, |&
  return true;
}

/**
 * Why this Bash call is refused — `null` if it is allowed. `input`: the tool's input
 * (`{ command, run_in_background }`), `monitor`: the run has cbase_monitor (otherwise the refusal does not send there). Pure.
 */
export function detachReason(input, { monitor = true } = {}) {
  const e = input && typeof input === "object" ? input : {};
  const text = monitor ? DETACH_REFUSAL : DETACH_REFUSAL_WITHOUT_MONITOR;
  if (e.run_in_background === true || e.run_in_background === "true") return { form: "run_in_background", text };
  const command = typeof e.command === "string" ? e.command : "";
  let parts;
  try { parts = runParts(command); } catch { parts = [command]; } // unread: the whole command, as strictly as one without a here-document
  for (const part of parts) {
    const form = detachedForm(part);
    if (form) return { form, text };
  }
  return null;
}

/** The detaching form in one part of a command that a shell runs — "" if there is none. */
function detachedForm(part) {
  if (!part.trim()) return "";
  const s = withoutQuotes(part);
  const words = s.split(/[\s;|&()<>`]+/).filter(Boolean);
  for (const w of words) {
    const name = w.split("/").pop();
    if (WORDS.has(name)) return name;
  }
  // screen -d / -dm / -dmS …: a flag that begins with -d (letters only), anywhere after `screen`.
  for (let i = 0; i < words.length; i++) {
    const name = words[i].split("/").pop();
    if (name === "screen" && words.slice(i + 1).some((w) => /^-[A-Za-z]*d[A-Za-z]*$/.test(w) && w.startsWith("-d"))) return "screen -d";
    if (name === "tmux") {
      const rest = words.slice(i + 1);
      const k = rest.findIndex((w) => w === "new" || w === "new-session" || w === "new-window");
      if (k >= 0 && rest.slice(k + 1).some((w) => /^-[A-Za-z]*d[A-Za-z]*$/.test(w))) return "tmux -d";
    }
  }
  const waiting = words.includes("wait");
  if (!waiting) {
    for (let i = 0; i < s.length; i++) if (individualAnd(s, i)) return "&";
  }
  return "";
}
