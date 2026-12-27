# `lsp/` — The language service (editor navigation like VS Code)

**What lives here:** the core through which B talks to real language servers (LSP over stdio). B is their ONLY client: one
session per (project, instance, language), started on first use through `runtime/inProject.js` (`inProject` with the instance —
in the project container, otherwise in B), with no idle shutdown, ended at a lock, a stop and at server end. The editor gets
responses in the shape of `contract.js`; the agents get the same computation through `/api/lsp` in their own wrapper (1-based,
absolute paths, kinds as a word; MCP `cbase_lsp` reading, `cbase_lsp_edit` writing — also with the token of a copy IN the copy).

| File | What | Called by |
|---|---|---|
| `contract.js` | Leaf with no imports: languages, suffixes, states, reasons, capabilities, actions, error codes — the seam to the web (`web/test/lsp-binding.test.mjs`) | everything here, `web/` |
| `table.js` | which server per language (package, start script, settings like VS Code; the five packages pinned in `server/backend/Dockerfile`, `vscode-langservers-extracted` carries JSON, CSS/SCSS/Less and Markdown); test seams `setLspTable`, `CBASE_LSP_FAKE` | `sessions.js` |
| `markdown.js` | the client side of the Markdown server (like VS Code `markdown-language-features` client.ts): `markdown/parse` with markdown-it (front matter rule, linkify without fuzzyLink; buffer before disk), `markdown/fs/*` and the search INSIDE (a copy through its container, all suffixes in one pass), `markdown/fs/stat` also outside (existence and kind only — links out of the project do not count as missing), watchers and `markdownFreshness` (report changed files before every action; in a copy through the container's `stamp`, throttled and not awaited) | `actions.js` (`setClientPage`, `markdownFreshness`) |
| `connection.js` | JSON-RPC over stdio (Content-Length), requests with a deadline (the deadline timer keeps the event loop alive), abort, notifications; cap `MESSAGE_MAX` (64 MB) per message — beyond that a protocol error, the process is killed | `sessions.js` |
| `text.js` | UTF-16 positions ↔ offsets, applying edits, URI ↔ path | everything here |
| `documents.js` | open documents per session (the editor's buffer with a lease, the state of the disk for agents), didOpen/didChange/didClose, diagnostics push/pull for the version OF the request (if another window reconciles during the wait: the last report for this state, or empty) | `actions.js` |
| `sessions.js` | start (memory gate, start lock, stopped instance, restart gap 60 s), initialize with capabilities, the server's requests (configuration, capturing applyEdit, dynamic registration with options, …; a language's client side through `setClientPage`), status event `lsp/status`, end; external targets (token 30 min, index per session and path, cap `EXTERNAL_CAP`; editor only); `groupsInB` (the groups of the servers in B — the plan of a relocation excludes them) | `actions.js`, `server.js`, `projectbox/idle.js` (setter) |
| `limit.js` | what B reads from disk (`readDisk`, `readExternal` — descriptor, never blocking on the path; `readDiskAgent` — in a copy through its container) and where it writes (agents only: `writeForAgent` → `writeEverythingOrNothing` in B or `writeEverythingOrNothingCopy` through the container with a sha256 comparison); `checkEdit`: one location outside ⇒ 403 `OUTSIDE`, nothing applied; `checkClosed`: a file the session does not hold open is only edited if the disk still is what the server meant (a rename: the old name stands at every place), otherwise 409 and nothing in any file; every file is opened for writing once before the first one is written, so half a change needs a disk that fails between two writes — the 409 then names `changed` and `unchanged` | `actions.js`, `agents.js` |
| `disk.js` | what changed on disk beside a running TypeScript or Python server (created, changed, deleted: `workspace/didChangeWatchedFiles`): a baseline before the start, then a look with every request that answers across files or comes from an agent, and after a write of cbase itself — on a thread, in a copy in its container; node_modules, ignored files and virtual environments stay out, no polling | `sessions.js` (`takeBaseline`), `actions.js` (`diskLook`, `folderTouched`), `limit.js` (`toldStamp`) |
| `reach.js` | does the server know every file its answer is about — TypeScript names the files of its project (`projectInfo`), Python says when it has listed the project (`disk.js:scanned`, waited for): a rename asks, opens only the files with the old name that the server may not know (outside the TypeScript project, never listed, new and not taken in), and asks once more (caps `REACH_CAPS`; what remains is named: `alsoContains`, `unchecked`, `searchIncomplete`; nothing for a name that cannot leave its file); references, implementations and call hierarchy open the files that arose since the start before the question, until the server knows them. The documents are guests (`documents.js:openGuests`) | `actions.js`, `agents.js` |
| `actions.js` | `editorAction(action, target, body)` (B never writes; `sync` = the reconcile only), `indexReading` (the code map's outline + outgoing calls of one file as a guest: never replaces a buffer, closes what it opened — `codemap/extract.js`), `languageOf`, the building blocks for `agents.js` (`withDocument`, `diskReconcile` — before rename/code_action the session's documents against the disk, `rawCodeActions`, `applyCodeAction` — several edits on one file in sequence into ONE change, `formatDocument`); hooks: `setFormatter`, `setInterpreterMachine`, `setStatusAddition` | `routes.js`, `agents.js`, `server.js`, `codemap/` |
| `agents.js` | `agentAction(action, target, body)`: AGENT_READ and AGENT_CHANGE — read from disk, write all or nothing, caps with `truncated`, `code_action` through the `index` from `code_actions` at the same position | `devtools/routes.js` (`/api/lsp`) |
| `formatter.js` | the project's formatter: Prettier from `node_modules/.bin` upward, ruff before black from the interpreter's bin/ and the venvs of the file — run IN the instance; `statusAddition` (`formatter`, `interpreter`, `format` in `features` only if there is one) | `server.js` (setter) |
| `interpreter.js` | the Python interpreter per project: the choice in `lsp.python.<projectId>`, otherwise the shallowest `.venv`/`venv` down to depth 3 (synchronous in B, remembered for 60 s, with caps per folder and overall); action `interpreter` (candidates checked in the container, `set` only on the project level, a change ends the Python sessions) | `server.js` (setter), `formatter.js` |
| `run.js` | a short process in the instance (`inProject`, stdin through `kind-stdin.js`, deadline/output caps that are reported) | `formatter.js`, `interpreter.js` |
| `there.js` | what is different in a folder on a connected machine: the seam to `machines/language.js` (may a server work there now, are the packages there), the unused time after which one ends, the message bundles laid down there | `sessions.js`, `table.js`, `run.js`, `server.js` (setter) |
| `look-there.js` | what such a folder has for Python and for formatting: one small program started there, remembered for 60 s; it only looks, except for the versions of the action `interpreter` | `interpreter.js`, `formatter.js` |
| `routes.js` | `lspEditorResponse(action, body, resolve)` → `{ status, body }` and `responseFromError(e)` — NOT a route in the registry: the route lives in `devtools/code-route.js` (`/lsp/*`, both levels) and `devtools/routes.js` (`/api/lsp`) | `devtools/` |
| `l10n/` | the German message bundles of the CSS, JSON and Markdown servers, verbatim from microsoft/vscode-loc; `provenance.json` holds their origin markers and sha256 | `table.js` (`l10nBundle`), the image |

**Terms.** *Target* — `{ projectId, instance, root, base, area?, abs?, beforeWrite? }`, computed by the caller
(`devtools/code-route.js:lspTargetFor`, `devtools/routes.js:lspAgentTarget`); `lsp/` never imports `runs/` (guard in
`test/import-direction.test.js`). *Base* — what `file` is relative to (editor: the root of the level; agent: `null`, absolute
paths). *Area* — the mount-point anchor of an instance where reading and writing happen (`runs/runtime-limit.js`). *External* — a
location outside the root, readable in the editor only through a token (`read`), never writable.

**On a connected machine** the core stays here and the language server runs there (`purpose: "lsp"`): the paths are those of the machine and are
never read here (`text.js`, every function with an instance), an edit through several files is ONE process there, all or nothing
(`runtime/fileAccess.js:writeSeveral`), and a link that leads out of the folder is outside. Whatever looks at many files asks for all of
them at once (`readAll`, `stamp`: lists on stdin), because the machine is behind a network. Where its disk does not tell upper and lower case apart, a file a server names
in another case is the one that lies there (`text.js:nameOnDisk`). The server ends after ten minutes without a question,
with the connection, with the permission and with the last chat of the folder; whoever waits gets the refusal of the machine (409 with its code), and
the next question starts a new one. What of the folder runs is what runs in a copy on the server: its own TypeScript (`node_modules/typescript`) and the Python of its `.venv`, once a server for
the language starts, and its Prettier, ruff or black when somebody formats. Being shown (the state, the search for a formatter or a Python) runs nothing.
And none of it before a person has called the folder trusted (`MACHINE_UNTRUSTED`, asked in the editor once per folder; `../store/machines.js` `machine_trust`):
`run.js` and `sessions.js` start nothing there until then, whoever asks.

**Five typical questions.**
1. *Why does no server start?* `sessions.js:situationBefore` (stopped instance ⇒ `stopped`; lock, relocation, setup, layout ⇒
   `starting`/`off` through `setStartLock`, registered in `server.js`), then a missing package (`missing`), then the memory gate
   (`memory`).
2. *Why 403 OUTSIDE on a rename?* `limit.js:checkEdit` — a location of the WorkspaceEdit (also create/rename/delete) lies outside
   the instance; nothing is applied, not even the part inside.
3. *Why 409 "changed on disk since the language server read it"?* `limit.js:checkClosed` — the server computed on an old text of a
   file it reads itself; the present text went to it, the next try computes on that.
4. *Why does a rename name files under `unchecked`?* `reach.js` — they carry the old name, and the server cannot know their places: outside its
   project and above the caps, or not UTF-8. `alsoContains` it knows: a comment, a string, another symbol.
5. *Why does it not format with Prettier/ruff?* `formatter.js:formatterCandidates` (where it searches) and `firstExecutable`
   (the CONTAINER decides what is executable); registered in `server.js` through `setFormatter`, `setStatusAddition`,
   `setInterpreterMachine` and `sessions.js:setInterpreterSupplier`. A failing formatter is a 400 with its message.

**What does NOT live here.** The routes themselves (`devtools/`), the instance and area computation (`runs/instance.js`,
`runs/runtime-limit.js`), the start in the container (`runtime/inProject.js`), the editor's writing (it writes through
`/files/write` — locked like every write path), the MCP tools (`mcp/tools/workspace.js`, a separate process — the action lists
there are bound by `test/mcp-schema.test.js`), the UI (`web/`). Tests: `test/lsp-core.test.js` (against `test/fake-lsp.mjs`),
`test/lsp-agents.test.js`, `test/lsp-disk.test.js` (files changed beside the server), `test/lsp-reach.test.js` (a rename reaches every
file and is whole or not begun), `test/lsp-copy.test.js` (look, search and write of a copy), `test/lsp-formatter.test.js`, `test/lsp-markdown.test.js` (client side of the Markdown server, ⌘-click
on links, CSS table), `test/lsp-vu.test.js` (`link`, `colors`, language of the messages — `locale`, the German bundles in `l10n/`
with `provenance.json`), `test/lsp-vv.test.js` (Markdown in a copy, color notations), `test/lsp-vx.test.js` (the language switch
restarts the sessions at once — `shutdown`/`exit`, documents carried over, `lsp/diagnostic_refresh`),
`test/machine-lsp.test.js`, `test/machine-lsp-edits.test.js`, `test/machine-lsp-setup.test.js`, `test/machine-lsp-trust.test.js`, `test/machine-lsp-many.test.js` (a connected machine), `test/language-service-fifo.test.js`, `test/fence.test.js`, `test/fence-instance.test.js`, `test/files-in-copy.test.js`.
