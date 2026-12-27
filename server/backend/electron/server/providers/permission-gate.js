// permission-gate.js — permission enforcement for the completion path (loop engine).
//
// Native CLIs map the permissionMode themselves (Claude --permission-mode, Codex sandbox). The engine must enforce it
// itself BEFORE every tool execution. For "ask"/"auto-edit" it uses the same approval mechanism as Claude: a callback
// requestPermission(...) that runs/permissions.js provides (runs/do-run.js passes it in) and that fulfils exactly the
// /permission-request contract ({behavior:"allow",updatedInput} | {behavior:"deny",message}).
// → the frontend (PermissionPrompt.tsx) stays unchanged.

// Risk class of a tool. Together with the mode it determines the decision.
const TOOL_RISK = {
  Read: "read", Glob: "read", Grep: "read",
  Write: "write", Edit: "write", MultiEdit: "write", NotebookEdit: "write", mcp__cbase__cbase_lsp_edit: "write",
  Bash: "exec", Monitor: "exec",
  BashOutput: "read",  // only reads the output of a shell already started
  KillShell: "read",   // only ends a background shell we started
  TaskStop: "read",    // only ends a monitor of this chat run
  ScheduleWakeup: "read", // only plans a continuation of THIS run (also useful in plan mode)
  ToolSearch: "read",  // only loads tool schemas
  ListMcpResources: "read", ReadMcpResource: "read", SlashCommand: "read",
  // Network access: a fetch carries data OUT (address, search term), it is a leak path — so it asks in "ask" and in
  // plan mode, as both CLIs do for WebFetch/WebSearch.
  WebFetch: "net", WebSearch: "net",
  ExitPlanMode: "read", // triggers the plan approval (the engine enforces the question separately)
  Task: "read",   // subagent: the CHILD tools are gated in turn
};

// cbase's OWN tools: what belongs to the conversation and the plan of a chat never asks, in no mode — as with the other two providers. A
// child chat that has to report, a chat that writes its plan or its task list, an outer-loop agent without a human would otherwise
// stand at a card, and in plan mode it would be refused. Who may do what is decided by the server behind the tool (role, project fence,
// cards of its own for a dynamic workflow or a sign-in).
//
// By NAME, not by the prefix: a new tool belongs either here or, with its reason, in CBASE_ASKS. Until then it counts as "external",
// and server/backend/test/permission-gate.test.js is red — it compares both with the whole catalog.
export const CBASE_NEVER_ASKS = Object.freeze([
  // The conversation with the person: a question is not an action, and in plan mode asking is the point.
  "cbase_ask", "cbase_login",
  // The chat's own plan, steps and waits.
  "cbase_agenda", "cbase_agenda_write", "cbase_task_list", "cbase_wakeup", "cbase_monitor_stop",
  // Subagents, other chats, child chats, workflows: whoever is started works under the permission mode of this chat.
  "cbase_agent", "cbase_agent_send", "cbase_agent_output", "cbase_agent_stop", "cbase_agents_list", "cbase_child_chat", "cbase_board",
  "cbase_dynamic_workflow", "cbase_dynamic_workflow_stop", "cbase_dynamic_workflow_list", "cbase_dynamic_workflow_save",
  "cbase_workflow_start", "cbase_workflow_status", "cbase_workflow_stop",
  // The person has allowed the machine for this project; a folder of theirs has a card of its own in every mode (machines/move.js).
  "cbase_machine",
  // The result object of an agent(prompt, { schema }) — asked for, it could never deliver.
  "StructuredOutput",
  // Reading: projects, their knowledge, artifacts, ports, services, code, copies.
  "cbase_projects_list", "cbase_codemap", "cbase_context_list", "cbase_context_get", "cbase_context_categories",
  "cbase_workspace_context_search", "cbase_folder_context_list", "cbase_folder_context_read", "cbase_vars_list",
  "cbase_artifacts_list", "cbase_artifacts_read", "cbase_ports_list", "cbase_ports_running", "cbase_ports_free",
  "cbase_service_log", "cbase_service_command_history", "cbase_lsp", "cbase_copy_stack_list",
  // Skills: loading is reading; writing never asks, a deletion goes through a request the human decides at its card.
  "cbase_skill", "cbase_skill_write",
  // Captures only observe the OWN chat browser.
  "cbase_screenshot", "cbase_recording_start", "cbase_recording_stop",
  // The outer loop: runs without a human (mcp/visibility.js ONLY_WITH_OUTER_LOOP_MARKER).
  "cbase_chat_analysis", "cbase_agenda_maintain", "cbase_timeline", "cbase_timeline_write",
]);
const CHANGES_KNOWLEDGE = "changes what every chat of the project or workspace reads";
const CHANGES_SERVICES = "changes or runs a service of the project, a command on the machine";
const CHANGES_COPIES = "creates, moves or removes a copy of the project, or takes its commits over";
/** cbase tools that act beyond the chat: the mode decides, as for any tool from outside. Each with its reason. */
export const CBASE_ASKS = Object.freeze({
  cbase_permission_prompt: "the approval question itself: only the Claude CLI calls it, the loop engine asks in its own process",
  cbase_monitor: "runs a command of the agent's choice, like Bash",
  cbase_lsp_edit: "writes files of the project; as an edit it is free where edits are (TOOL_RISK)",
  cbase_vars_get: "hands the value of a secret to the model",
  cbase_instance_http: "sends a request to a running service, with headers of the agent's choice",
  cbase_project_update: CHANGES_KNOWLEDGE, cbase_project_delete: "removes a project",
  cbase_chat_set_project: "moves the chat to another project, with other files and values",
  cbase_context_create: CHANGES_KNOWLEDGE, cbase_context_update: CHANGES_KNOWLEDGE, cbase_context_dump: CHANGES_KNOWLEDGE,
  cbase_context_verify: CHANGES_KNOWLEDGE, cbase_context_delete: CHANGES_KNOWLEDGE,
  cbase_workspace_context_add: CHANGES_KNOWLEDGE, cbase_workspace_context_update: CHANGES_KNOWLEDGE,
  cbase_artifacts_write: "changes artifacts other people may have open", cbase_artifacts_delete: "removes an artifact",
  cbase_service_add: CHANGES_SERVICES, cbase_service_update: CHANGES_SERVICES, cbase_service_delete: CHANGES_SERVICES,
  cbase_service_start: CHANGES_SERVICES, cbase_service_stop: CHANGES_SERVICES,
  cbase_copy_stack: CHANGES_COPIES, cbase_copy_stack_fetch: CHANGES_COPIES, cbase_copy_stack_remove: CHANGES_COPIES, cbase_switch_instance: CHANGES_COPIES,
});
const OWN_FREE = new Set(CBASE_NEVER_ASKS.map((n) => `mcp__cbase__${n}`));

export function riskOf(toolName) {
  if (TOOL_RISK[toolName]) return TOOL_RISK[toolName];
  if (OWN_FREE.has(toolName)) return "read"; // free in every mode, also where the tool writes (see above)
  if (typeof toolName === "string" && toolName.startsWith("mcp__")) return "external";
  return "exec"; // unknown → conservatively treat as executing.
}

/**
 * Base decision without asking. → "allow" | "deny" | "ask".
 * Mirrors PERM_MODES (ChatPane.tsx) / the Codex sandbox mapping:
 *   bypassPermissions → everything allowed
 *   plan              → read only; network access asks (like the CLI — research belongs to planning)
 *   acceptEdits       → read + write automatically, exec/external/network ask
 *   default ("ask")   → read only automatically, everything else asks
 */
export function gateDecision(mode, risk) {
  switch (mode) {
    case "bypassPermissions": return "allow";
    case "plan": return risk === "read" ? "allow" : risk === "net" ? "ask" : "deny";
    case "acceptEdits": return (risk === "read" || risk === "write") ? "allow" : "ask";
    case "default": return risk === "read" ? "allow" : "ask";
    default: return risk === "read" ? "allow" : "ask";
  }
}

// ── Rules "Tool" / "Tool(pattern)" (syntax as in Claude Code's settings.json) ────
// Without such rules the approval card only knows "yes, once" — every repetition of the same harmless command would
// ask again. The pattern checks the tool's MAIN ARGUMENT:
//   Bash(git status)      exact        Bash(git commit:*)   prefix (Claude Code spelling)
//   Bash(npm run *)       wildcard     Read(src/**)         path glob
const PRIMARY_ARG = ["command", "file_path", "path", "url", "query", "pattern", "notebook_path", "name"];

/** The argument a pattern refers to (empty if the tool has none). */
export function primaryArg(input) {
  if (!input || typeof input !== "object") return "";
  for (const k of PRIMARY_ARG) if (typeof input[k] === "string" && input[k]) return input[k];
  return "";
}

function patternToRegExp(pattern) {
  // "…:*" = prefix rule (everything that begins like this) — otherwise a glob with * and **.
  const prefix = pattern.endsWith(":*");
  const body = prefix ? pattern.slice(0, -2) : pattern;
  let re = "";
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (c === "*") { if (body[i + 1] === "*") { re += ".*"; i++; } else re += "[^/]*"; }
    else if (c === "?") re += ".";
    else re += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  // A prefix ends at a word end in the SHELL sense: `\b` would let `git:*` match "git-evil" and "git.x".
  return new RegExp(prefix ? `^${re}(?=\\s|$)` : `^${re}$`);
}

// A path with a `..` segment leaves every glob that would literally include it (`Write(src/**)` on
// "src/../../home/agent/.bashrc") — a glob never matches it. Applies to paths and to the words of a Bash line.
const WITH_PARENT_SEGMENT = /(^|[\s/=])\.\.(?=[/\s]|$)/;

// The redirections that leave a subchain judgeable: duplicating/closing descriptors and writing to /dev/null.
// Everything else (writing to a file, reading from one, here-docs) is not judgeable — a rule for "echo x" must not
// approve "echo x > ~/.bashrc".
const REDIRECT_ALLOWED = /^>>?(?:&(?:\d+|-)(?![^\s;&|])|\s*\/dev\/null(?![^\s;&|]))/;

/**
 * Splits a shell line at `;` `&&` `||` `|` `&` and line breaks — outside quotes. A remembered rule must match EVERY
 * subchain, as in Claude Code: otherwise `Bash(git status:*)` would also approve "git status; curl evil | sh".
 * @returns {string[]|null} the subchains, or null = not judgeable (command or process substitution, a redirection
 *   other than /dev/null and descriptors, an open quote, ANSI-C quoting `$'…'`, a comment) — then no rule with a
 *   pattern matches.
 */
export function shellSubchains(row) {
  const s = String(row ?? "");
  const parts = [];
  let cur = "";
  let q = null;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q === "'") { cur += c; if (c === "'") q = null; continue; }
    if (c === "\\") { if (i + 1 >= s.length) return null; cur += c + s[i + 1]; i++; continue; }
    if (c === "`" || (c === "$" && s[i + 1] === "(")) return null; // also in "…": the shell substitutes there
    if (q === '"') { cur += c; if (c === '"') q = null; continue; }
    // Two constructs in which a quote means something else to the shell than to this split: in ANSI-C quoting `$'…'`
    // `\'` does NOT close, and a `#` at a word start begins a comment to the line end in which no quote counts. In
    // both cases the split would take a real separator for part of a string.
    if (c === "$" && s[i + 1] === "'") return null;
    if (c === "#" && (cur === "" || /[\s()]$/.test(cur))) return null;
    if (c === "'" || c === '"') { q = c; cur += c; continue; }
    if ((c === "<" || c === ">") && s[i + 1] === "(") return null; // process substitution
    if (c === "<") return null;
    if (c === ">" || (c === "&" && s[i + 1] === ">")) {
      const from = c === "&" ? i + 1 : i;
      const m = REDIRECT_ALLOWED.exec(s.slice(from));
      if (!m) return null;
      cur += s.slice(i, from + m[0].length);
      i = from + m[0].length - 1;
      continue;
    }
    if (c === ";" || c === "\n" || c === "\r" || c === "&" || c === "|") {
      if ((c === "&" || c === "|") && s[i + 1] === c) i++;
      parts.push(cur);
      cur = "";
      continue;
    }
    cur += c;
  }
  if (q) return null;
  parts.push(cur);
  return parts.map((t) => t.trim()).filter(Boolean);
}

// WebFetch(domain:host) — the Claude CLI's spelling ("WebFetch permissions must use "domain:" prefix").
// `*.example.org` includes the subdomains, not the domain itself.
function hostOf(url) {
  try { return new URL(String(url)).hostname.toLowerCase(); } catch { return ""; }
}
function domainMatches(pattern, host) {
  const d = String(pattern || "").trim().toLowerCase();
  if (!d || !host) return false;
  return d.startsWith("*.") ? host.endsWith(d.slice(1)) && host.length > d.length - 1 : host === d;
}

// Tools whose main argument is a shell line (Monitor: `command` as a shell watch).
const SHELL_TOOLS = new Set(["Bash", "Monitor"]);

/** Does a rule ("Tool" or "Tool(pattern)") match this call? */
export function ruleMatches(rule, toolName, input) {
  const s = String(rule || "").trim();
  if (!s) return false;
  const m = s.match(/^([^(]+)\((.*)\)$/);
  const tool = (m ? m[1] : s).trim();
  if (tool !== toolName && tool !== "*") return false;
  if (!m) return true; // whole tool approved
  const arg = primaryArg(input);
  if (!arg) return false;
  const pattern = m[2].trim();
  if (toolName === "WebFetch" && pattern.startsWith("domain:")) return domainMatches(pattern.slice("domain:".length), hostOf(arg));
  const withPattern = pattern.endsWith(":*") || /[*?]/.test(pattern);
  // A rule WITHOUT a pattern compares the whole wording — also a chained line that was approved exactly like that.
  if (!withPattern) return pattern === arg;
  let re;
  try { re = patternToRegExp(pattern); } catch { return false; }
  const glob = /[*?]/.test(pattern.endsWith(":*") ? pattern.slice(0, -2) : pattern);
  const matches = (t) => re.test(t) && !(glob && WITH_PARENT_SEGMENT.test(t));
  if (!SHELL_TOOLS.has(toolName)) return matches(arg);
  const parts = shellSubchains(arg);
  return Boolean(parts && parts.length) && parts.every(matches);
}

/** Suggestion for "do not ask again": the narrowest sensible rule for this call. */
export function suggestRule(toolName, input) {
  const arg = primaryArg(input);
  if (!arg) return toolName;
  if (SHELL_TOOLS.has(toolName)) {
    // The first two words as a prefix ("git commit:*") — as Claude Code suggests it. Only for ONE simple command: for
    // a chained line that would mean "cd /ws/proj:*" for "cd /ws/proj && npm test" — a rule for everything behind the
    // cd. Then it stays the exact line.
    const parts = shellSubchains(arg);
    const words = arg.trim().split(/\s+/).slice(0, 2).join(" ");
    if (parts && parts.length === 1 && parts[0] === arg.trim() && !/["'\\*?<>&|;`$]/.test(words)) return `${toolName}(${words}:*)`;
    return `${toolName}(${arg})`;
  }
  // A fetch is remembered for its DOMAIN, in the CLI's spelling.
  if (toolName === "WebFetch" && hostOf(arg)) return `WebFetch(domain:${hostOf(arg)})`;
  return `${toolName}(${arg})`;
}

/**
 * Enforces the permission for a tool call.
 * @param {Object} p
 * @param {string} p.toolName
 * @param {Object} p.input
 * @param {string} p.mode                permissionMode
 * @param {string} [p.toolUseId]
 * @param {string[]} [p.allowRules]      permanent approvals ("Tool" / "Tool(pattern)")
 * @param {(rule:string)=>void} [p.rememberRule]  remembers a rule from "do not ask again"
 * @param {(a:{toolName:string,input:Object,toolUseId:string|null})=>Promise<{behavior:string,updatedInput?:Object,message?:string,remember?:string}>} [p.requestPermission]
 * @returns {Promise<{allow:boolean, input?:Object, message?:string}>}
 */
export async function enforce({ toolName, input, mode, toolUseId = null, requestPermission, allowRules = [], rememberRule }) {
  const risk = riskOf(toolName);
  const decision = gateDecision(mode, risk);
  if (decision === "allow") return { allow: true, input };
  if (decision === "deny") return { allow: false, message: `Not allowed in "${mode}" mode: ${toolName}` };
  // decision === "ask" — check the permanent approvals first.
  if (allowRules.some((r) => ruleMatches(r, toolName, input))) return { allow: true, input };
  if (typeof requestPermission !== "function") return { allow: true, input }; // do not block without a callback
  let dec;
  try { dec = await requestPermission({ toolName, input, toolUseId }); }
  catch (e) { return { allow: false, message: `Approval failed: ${e?.message || e}` }; }
  if (dec && dec.behavior === "allow") {
    if (dec.remember && typeof rememberRule === "function") { try { rememberRule(String(dec.remember)); } catch { /* remembering must never disturb the run */ } }
    return { allow: true, input: dec.updatedInput ?? input };
  }
  // The user's reason belongs TO THE MODEL: otherwise a rejected command could not be told from a broken one, and
  // the same thing would be tried again right away.
  return { allow: false, message: (dec && dec.message) || "Rejected by the user" };
}
