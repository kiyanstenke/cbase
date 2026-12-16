// The run kind "question" (registered in server.js): what a turn of a question thread gets instead of a coding chat's run.
//
// THE READ FENCE (FK2, FK10) holds on every side doRun has:
//   MCP        toolset "question" (mcp/toolsets.js): the code map, the language service (read), ports, service log,
//              credentials and the HTTP tool — nothing that writes; cbase_instance_http exists ONLY in this set
//              (mcp/visibility.js lockedForToolset)
//   builtins   Read, Grep, Glob (Claude `--tools`, loop engine `spec.builtinTools`) — no Bash, no Edit, no Write
//   Codex      Codex has no switch for its shell: the permission mode "plan" puts it in the read-only sandbox
//              (connectors/codex.js pushCodexSandbox) — it can still READ with its shell, it cannot write
//   prompt     the cut set gets the short system prompt (`full: !toolset`) and the role below
// No push (FK16): the thread is no chat of the sidebar, its answer is read in the code map.

import { providerForChat } from "../providers/index.js";
import { runKindDefault } from "../runs/hooks.js";
import { QUESTION_BUILTINS, QUESTION_KIND, QUESTION_TOOLSET } from "./contract.js";

export const QUESTION_ROLE = [
  "You answer a human's question about the code of this project, asked from the code map. You only read: you never change files, never run",
  "commands that change anything and never claim to have changed something.",
  "Answer briefly — 3 to 10 lines — in the language of the question. ALWAYS name the places your answer leans on as `path/to/file.ext:LINE`",
  "(relative to the project, the same paths the code map shows; the line where the function or statement starts) and name functions in",
  "backticks (`name` or `Class.method`). Quote code only in short excerpts. If the context block before the question names functions,",
  "start from them; cbase_codemap answers callers, callees and entry points faster than searching.",
].join("\n");

/** The predicate of the run kind: a chat of kind 'question'. */
export const isQuestionChat = (chat) => Boolean(chat) && chat.kind === QUESTION_KIND;

/** The provider of the run kind (runs/hooks.js registerRunKind). */
export function questionRunKind(chat) {
  return {
    ...runKindDefault(chat),
    toolset: QUESTION_TOOLSET,
    builtinTools: [...QUESTION_BUILTINS],
    permissionMode: providerForChat(chat) === "codex" ? "plan" : "bypassPermissions",
    promptBeforeFocus: QUESTION_ROLE,
    push: false,
  };
}
