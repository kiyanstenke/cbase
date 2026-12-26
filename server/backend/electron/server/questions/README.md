# `questions/` — asking an AI about the code from the code map

**What lives here:** the server half of the mini chat in the code map (web `components/codemap/`). A **question thread** is a chat
row of kind `question` (contract.js `QUESTION_KIND`) bound to a project and the instance the map showed at the first question. It
runs through the ordinary run machinery (provider, streaming, stop, history) as the run kind `question`, but it is no chat of the
sidebar: chat lists and folders read `kind = 'normal'`, the chat search searches only those, the outer loop, the agenda keeper and
the timeline observe only coding chats (`outerloop/activation.js areaMatches`, `store/agenda.js`), and its turn sends no push.

| File | What | Called by |
|---|---|---|
| `contract.js` | leaf: kind, toolset name, builtins, default settings (claude / Haiku 5.5 / low), caps, chip normalisation (`chipsFrom`), the chips as context text (`chipsText`, with the notes people wrote on their functions, `../notes/`), the HTTP tool's limits | everything here, tests |
| `run-kind.js` | the run kind: toolset `question`, builtins Read/Grep/Glob, permission mode (`plan` for Codex — its read-only sandbox — else `bypassPermissions`), the role prompt, `push: false` | `server.js` (registerRunKind) |
| `threads.js` | settings per user, thread view (`stale` FK3), list, marks, create + first turn, follow-up, patch (title, pin, archive, provider/model/effort — another provider goes through `runs/post-run.js:switchChatProvider`, 409 beside a turn or if nobody can summarize), delete (archive only), stop, turns, warm; the end of a turn is settled on the next read (`settleThread`: answer = the assistant rows after the last question or tool row, then the references) — no hook but one: `questionRunEnded` keeps why a run failed. A turn parked at a limit stays `running` with a `note` (for what, until when); Stop ends it with its continuation | `routes.js` |
| `references.js` | what an answer leans on: the code map target of a thread, the index's functions, digests of a function's lines (memo per file sha), the citations of an answer (`path:LINE`, backticked names), `staleOf` | `threads.js` |
| `http.js` | `cbase_instance_http`: GET/HEAD/OPTIONS to a registered port of the project in the thread's instance, 10 s, 64 KB, no redirects | `routes.js` |
| `routes.js` | the routes (list at the top of the file) | `server.js` ROUTES |

Data: `../store/questions.js` (`question_asks`, `question_refs`). MCP: the set `question` in `../../mcp/toolsets.js`, the tool in
`../../mcp/tools/questions.js`, its lock for every other run in `../../mcp/visibility.js` (`lockedForToolset`); fence row
`question-http`.

**Terms.** *Context chip* — a function, a file/folder or a flow the human pointed at; it goes into the turn as a silent hint
(`runs/hints.js`, source `code-map-context`), never as the visible question. *Reference* — a function of the chips or of the
answer's citations, stored with the digest of its lines at answer time. *Stale* — a reference's current digest differs or the
function is gone; an index without functions judges nothing, and neither is a function judged whose file is another text than the
index saw (the index pauses while an agent works): its reference is recorded without a digest, which follows once the index caught up.

**Three typical questions.**
1. *Why can the question agent not write?* Four sides: MCP set `question` (nothing that writes), builtins Read/Grep/Glob, the
   short prompt with the read-only role, and for Codex the permission mode `plan` (read-only sandbox). Codex has no switch for its
   shell: it can still READ anything its sandbox shows; only the MCP cut and the prompt hold there.
2. *Why is `warmed` always false (FK14)?* No provider runtime holds a started process without its first input: the system prompt,
   the MCP configuration and the CLI arguments are built per turn in `runs/do-run.js`, and the CLI is spawned with that turn's
   input. A pre-started process would need a seam that hands a living child to doRun — not built.
3. *Why is a thread not stale although the code changed?* The digest compares the code map's index; a file changed on disk is seen
   once the map (open in the app) has re-indexed it.

**What does NOT live here.** The drawing, the chips, the links in an answer (`web/`); the code map index (`../codemap/`).
