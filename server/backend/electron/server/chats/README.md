# `chats/` — chats

**What lives here:**
- **Routes** (`routes.js`): in `ROUTES` (`server.js`) sit `chatFolderRoutes` (`/api/chat-folders[/:id]` with `/archive`,
  `/artifacts`, `/context`, `/context/upload`, `/context/file`, `/context/download`), `chatListRoute` (`GET /api/chats`),
  `chatCreateRoute` (`POST /api/chats`) and the **owner `chatRoutes`** of the family `/api/chats/:id(/sub)`: preamble
  (regex, `store.getChat`, 404), the write locks, then `fctx = { ...ctx, id, sub, chat }` through the sub-table of
  sub-slices in order — first `archiveChatRoutes` (`GET`/`PUT /archive`), then `coreChatRoutes` (GET/PATCH/DELETE, `/log`),
  `instanceChatRoutes` (`POST /instance`), `contextChatRoutes` (`/log/delta`, `/log/row/<id>`, `/clear`), `itemChatRoutes`
  (`/workflows` GET, `/skills`), `fileChatRoutes` (`/captures[/record]`, `/attachments`, `/artifacts[/file|/upload|/download]`,
  `/folder-context[/file]`, `/stream`) and the sub-slices of other domains (`runs/`, `workflows/`,
  `dynworkflows/`, `communication/`, `outerloop/`, `agenda/`, `toolchain/`, `devtools/`). The first result ≠
  `NEXT` answers; if everything falls through, the request ends in the dispatcher's 404 (guard
  `server/backend/test/dispatcher.test.js`). Sub-slices are named `*ChatRoutes` and live in the folder of their domain.
- **Creation** (`creation.js`): `chatCreation(body, { modeRequired })` computes the fields for `store.createChat` from the
  body of a creation path — or the refusal with status and wording (workspace, project, folder, provider, model, effort
  level, ultracode, instance). Two readers: `routes.js:chatCreateRoute` and the creation path of scheduled jobs
  (`../scheduled/routes.js` — a job chat is a coding chat). Guard `server/backend/test/chat-creation.test.js`.
- **Genus** (`genus.js`, a leaf: imports only store and i18n): `archivable` (coding chat, no special chat, no app agent, no
  child chat of a background run), `isChildChat`, `treeRoot`/`treeDepth`, `canHaveBoard`, `chatKind` (the kind of a non-archivable chat in words) and `forkRefusal`.
  Two readers: `routes.js` and `runs/routes.js` (`/fork`) — an import of `routes.js` there would close a cycle.
- **The ONE archive path** (`archive.js`): `chatArchive(chatId, { reason, dismissQuestion })` — check open work
  (`runs/archive.js:openWork`), write (`store.archiveChat` → `chats.archive_reason`), end the shells of the chat rail, send
  `chat_archive`; synchronous, no await between check and write. Two callers: `PUT /api/chats/:id/archive`
  (`reason: "user"`; the genus 400 and the 409 with `open` stay in the route, `dismissQuestion` only there) and the
  auto-archive (`reason: "auto"`; never dismisses a question, and an open terminal of the chat rail is open work there).
- **Auto-archive** (`auto-archive.js`): the global setting (`app_settings.chat_auto_archive` `{enabled, days}`, default
  off / 30, route `GET|PUT /api/chat-auto-archive` in `settings/routes.js`, both fields required, `days` whole 1–365) and
  the cycle the tick in `server.js` triggers (`CBASE_AUTO_ARCHIVE_MS`, default hourly; a PUT that enables it or changes the
  days triggers one right AFTER its response). The cycle is asynchronous: start in the next `setImmediate`, chunks of 25
  candidates with the event loop yielded in between, ONE at a time (a trigger during a running one is remembered and runs
  once afterwards; a setting changed between two chunks aborts; the server end halts it), and a throwing candidate costs
  only itself. Candidates (`store/chats.js:autoArchiveCandidates`): archivable, active, not pinned, with a message, last
  activity = max(last message, `created_at`, `restored_at`) older than `days` days. Guard
  `server/backend/test/chat-auto-archive.test.js`.
- **Child chats an agent starts** (`child-chats.js`, routes `child-routes.js` → `childChatRoutes` in the sub-table): MCP
  `cbase_child_chat` — `POST /api/chats/:id/child-chats` (start: same place as the parent, and its run values unless `model`/`effort`
  name others — `../providers/model-choice.js`, the rule of `cbase_agent`; the task as a `<cbase-message>` from
  `chat:<parent>`, optional `project` (another one of the workspace)/`sibling` (it belongs to the parent of the chat that starts it, which is told at once)/`fork`/`worktree`/`machine`/`folder` (it begins on a connected machine, in a folder there, or on the server, `../machines/README.md`)/`wake`/`role`; `entry` = put on that task of the board, whose title and text it reads), `GET …/child-chats` (the direct children with state, report,
  model and `owes`), `POST …/child-chats/:child/stop`, `POST …/child-chats/report` (`:id` is the child); only the role "coding"
  (`../communication/sender.js`). `childWorktreeClosed` (hook "chatClosed") removes an unchanged own worktree. The link is `chats.parent_chat_id` (`../store/child-chats.js`: archive triggers, descendants); a
  graph run's child chat shares the column but stays `isChildChat` and is never handled here. Archive (`archive.js`
  `archiveOpenWork`: a child's open work holds the parent), delete (`?children=delete|detach`, 409 `HAS_CHILDREN`) and folder
  moves in `routes.js`. Guard `server/backend/test/child-chats.test.js`.
- **A person puts a chat under another one** (`team.js` → `teamChatRoutes`): `GET /api/chats/:id/parent` (where it can go) and `PUT` `{ parentId | null, role?, wake? }`. It becomes a child
  chat like any other and brings its own, and keeps its folder. No tool of an agent leads there; whoever reaches the route from a shell outside a project container without the marks of a run is not held, as at the board. What counts from when, and what becomes of its board: the header of the file. Guard `server/backend/test/chat-team.test.js`.
- **Reports of child chats and what wakes the parent** (`child-reports.js`, its header is the rule book; states in
  `report-states.js`, rows in `../store/chat-family.js`): the end of a child's turn alone is NOT reported. A child reports with
  `cbase_child_chat` action `report`; the last report of a turn, on tasks of the board the last one per entry, is delivered when that turn is over (`turnEvents`, `runOver`),
  as ONE `<cbase-message kind="report">`, by the child's `wake` mode (each · all · never). One child: `address="chat:<id>"` and
  `state` (done · blocked · question · error; left out for a silent child) as attributes. Several: neither, one line each,
  `- "<title>" (chat:<id>) — <state>: <text>`, where a silent child's word is `silent`; the clients read that form, never translate it. A child that OWES a result and rests
  without one is caught by the net, once (`settleChat`). Every event that can change the answer calls `settleSoon()`; a new
  one must do so too, otherwise only the sweep in `server.js` finds it. A new kind of open work belongs into `chatRests`: what it
  does not know there, the net takes for silence. Parents are settled from the bottom of the tree up. The delivery itself —
  one queued message that is added to, the frame, the counter — is `wake.js` (`wakeChat`). What happens on the board of the
  tree (`../board/`) is settled in the same pass and goes in the same message (`kind="board"`, `boardChanged`), and a report moves
  the entry it is about (`reportOnBoard`). Guards `chat-tree-reports.test.js`, `chat-tree-rests.test.js`,
  `chat-tree-restart.test.js`, `board-wake.test.js`, `board-report.test.js`, `board-lifecycle.test.js`.
- **The tree of a chat** (`tree.js`): root, members and their state (`GET /api/chats/:id/tree`), the fields `report`, `role`,
  `wakeMode`, `board` (there is something on the board of its tree, `../board/`) on every chat object (`withFamily`), and what a run gets of it through `../runs/tree.js`: the FIXED part in the
  system prompt (`familyPrompt`: how a child reports, the role), the changes since the chat's last turn in front of the input
  (`treeDigest`, at most 12 lines; `../board/digest.js` puts the board's part behind it, and remembers for both which words the
  provider refused twice in a row: such a report is only named, `words`). Only a person changes a role (`PATCH /api/chats/:id`, 403 through the fence or with an
  agent's marker). `tree-notice.js` counts the automatic deliveries in a tree and says something at every N-th (setting
  `/api/tree-wake-notice`); it holds nothing back. Guards `chat-tree.test.js`, `chat-tree-refused.test.js`.
- **Fork** (`fork.js`): `forkChat(chat, { child })` — the ONE fork (copied history, inherited session, artifacts, agenda), for
  `POST /api/chats/:id/fork` (`../runs/routes.js`) and a child chat with `fork: true`. At EVERY provider: where the session cannot be
  branched off (`branchesSession`: no `caps.fork`, or a child at another provider), the first input carries the history as text
  (`../runs/fork-history.js`). Guard: `chat-fork-providers.test.js`.
- **The ONE closing path** (`erase.js`): `closeChats(chats, deleteRows)` and `deleteChatPermanently(chat)` — rows gone,
  then everything on disk and in the process. Every delete path goes through here (`DELETE
  /api/chats/:id`, `DELETE /api/chat-folders/:id?permanently=1`, `DELETE /api/workspaces/:id`, the rollback of a
  half-created fork). In three parts (processes and hooks, rows — `rowsTheChats`, files — `cleanUpChatFiles`). The checks before it (409 during a run, 400 for special
  chats) stay with the caller; archiving is NOT a delete path. Child chats of background graph workflows go with their
  orchestrator on every path (`withChildren`). Guard `server/backend/test/closePath.test.js`.
- **CLI sessions of a deleted chat** (`sessions.js`): the closing path takes the transcripts with it — the chat's Claude
  session, its Codex rollouts, the sessions of its subagents and of the outer loop runs on it, the carried AND every
  previous one (`previous_sessions`, written by two triggers in `store/subagents.js`), in ALL CLI homes (the backend's and
  those of every project runtime folder). Three points in time: `sessionsBeforeDeletion` while the rows exist,
  `collectSubagents` per chat before their records fall, `cleanUpSessions` after ALL rows — an id another chat or subagent
  still carries (`store.sessionCarried`; a fork inherits its original's session) stays. The mechanics live in
  `../runs/session-transfer.js`. Open: sessions of the agents of dynamic workflows, further CLI folders under the id
  (`file-history/` …), the Codex entry `[projects."…"]`, and ids overwritten before `previous_sessions` existed.
- **The history in a window** (`log-window.js`): without parameters `GET /api/chats/:id/log` returns the full history (old
  contract); `?window=1[&before=<id>][&from=<id>]` → `{ total, lastId, older, rows }` — the latest `WINDOW_ROWS` before
  `before`, starting at a bubble boundary (`BOUNDARY_ROLES`), with `from` everything from the boundary at or before `from`;
  long tool results truncated to `TRUNCATE_CHARACTERS` (`truncated` = full length; never those a client reads as JSON —
  `staysWhole`); `GET …/log/delta?…&truncate=1` truncates likewise; `GET …/log/row/<id>` returns one row untruncated.
  Guard `server/backend/test/log-window.test.js`.
- **Captures at the turn end** (`captures-show.js`): the subscriber `capturesShowHook` of "beforeRunBroadcast" (registered
  in `server.js`) ends a running capture of the main agent and shows every capture marked to show (`../captures.js:toShow`)
  that is not sent yet, in capture order, as a card (`postCaptureMessage`: `addMessage` role `capture` + SSE
  `capture_message`, one notice per turn); from the seventh per turn on with `collapsed: true` (`CAPTURES_PER_TURN`). Guard
  `server/backend/test/captures-turn-end.test.js`.
- **Outputs** (`outputs-routes.js`): the sub-slice `outputsChatRoutes` — `GET /outputs` (list of the output folder) and
  `GET /outputs/file?path=<rel>[&inline=1]` (the file via the checked descriptor, `nosniff`, active types in the sandbox
  CSP, `private, no-cache`), `GET /outputs/preview?path=<rel>` (an office document as PDF, converted once by LibreOffice and cached under its checksum; one conversion at a time, the deadline ends the converter's whole process group: `office-preview.js`), `GET /outputs/folder?path=<rel>` (a folder — `path=` empty: the whole location — as a streamed ZIP
  inside the area, links skipped). GET only. The computation lives in `../runs/outputs-view.js`. Guards
  `server/backend/test/outputs-view.test.js`, `outputs-folder-zip.test.js`.
- **Ultracode** (`ultracode.js`): `ultracodeFollowUp(chat, fields)`, the ONE ultracode rule. Effort level and ultracode
  are two INDEPENDENT axes: the rule only normalises the toggle (`chats.ultracode`) to 0/1 and never touches level, model
  or provider. Every write path passes through it (`chats/routes.js`, `chats/creation.js`, `runs/routes.js`,
  `workflows/driver.js`, `workflows/triggers.js`, `workflows/graph-start.js`, `scheduled/routes.js`). Guard
  `server/backend/test/ultracode-rule.test.js`.
- **"Auto" is gone** (`auto-gone.js`): the one-time migration `migrateAutoChats` (called from `server.js` after the
  provider migration; marker `migration.effort_auto_gone` in `app_settings`): every chat without a level gets ONCE the
  level it really ran with (Claude/Codex: the value from `~/.claude/settings.json` / `~/.codex/config.toml`, else the
  catalog level of its model; third-party providers: the default level plus a message of role `hint`; a model without
  levels keeps `""`).
- **Helpers** (`helpers.js`): `artifactSiblings` (the other chats of the same folder, with which artifacts are shared
  READ-ONLY), `artifactSource` (source chat of an artifact access: own or sibling, else `null`) and `folderContextChanged`
  (a context file change to all chats of the folder).

**The archive at these routes:**
- **Write lock:** after the 404 line and BEFORE the sub-table `chatRoutes` answers an archived chat with 409
  `archiveLock()` unless `archiveAllowed(sub, m)` admits the request — every `GET`, `DELETE ""`, `PUT /archive`, `POST
  /stop` (the emergency valve), and the stop of a dynamic workflow and a graph workflow. Every future sub-route is
  thereby locked on its own. Because `chatRoutes` reads the chat BEFORE the body, the sub-slices of this file check a
  SECOND time after `await readBody(`/`await readRawBody(` (`archivedNow`, fresh from the DB); an exception carries the
  comment `// archive: <reason>` at the body await. `archive.test.js` counts both in the source. The second check applies
  to THIS file only — the body paths in `runs/` and `workflows/` start a run (which restores the chat) or
  come via MCP from the running chat. The same allowlist applies to a read-only chat (`runs/only-readable.js`); a manager
  chat has its own (`runs/manager-lock.js`).
- **Folders:** `chatFolderRoutes` carries `GET`/`PUT /archive` and `DELETE ?permanently=1`. The pre-check names what the
  NEXT action affects: on an active folder `chats` = the chats archiving would take along (`store.chatsInFolder`), on an
  archived one exactly those `?permanently=1` deletes (`finalSet` — ONE function for confirmation and deletion);
  `contextFiles` in both cases, `null` if counting fails (`contextFilesCount` — never a guessed 0); `boards` in both cases: those of
  the topmost chats among them (`folderBoards`), which can then only be read, or are deleted. An active chat with open
  work or a non-archivable chat in the folder (`folderLocks`, reason `not_archivable`, way out `PATCH {folderId: null}`)
  yields 409 and nothing changes. `?permanently=1` only works on an archived folder (else 400), any other value is 400.
- **Genus:** `POST /api/chats` refuses a folder of another genus (400), `PATCH folderId` likewise and also every
  non-archivable chat (in: no; out with `folderId: null`: always). The fork (`runs/routes.js`) takes over the genus of its
  original and with it its folder; a non-archivable chat is a 400 there (`genus.js:forkRefusal`).
- **Child chats of background graph workflows:** a child chat (row in `graph_starts` with `child_chat_id`) appears in no
  chat list, `GET ""` carries `parentChatId`, `archivable` excludes it, and the orchestrator's archive is 409 while a child
  waits or runs. `DELETE ""` on the orchestrator first calls `workflows/graph-start.js:stopKindRuns` (at most 15 s; if one
  is still stopping ⇒ 409), checks again and then closes.
- **Lists:** the archive side at `GET /api/chats` and `GET /api/chat-folders` is read via `runs/archive.js:archivePage` —
  only a MISSING parameter means "active only", an empty or unknown one is 400.
- **No empty chats in the lists:** a chat without a row in `messages` AND without a queued input (`run_inputs`) appears on
  no side of `GET /api/chats` and does not count in `chatCount` of `GET /api/chat-folders`; `GET /api/chats/:id` still
  returns it (a draft). The filter is an OPTION (`onlyWithMessage`) at `store.listChats`/`chatFolderCounts`, set ONLY at
  these client routes — the agents' tools and the delete set of a folder still read every chat. Guard
  `server/backend/test/chat-list-without-empty.test.js`.
- **Project switch mid-turn:** `PATCH projectId` is ALLOWED while a turn runs and beside live subagents or dynamic
  workflows — the switch applies from the next turn. The running turn is pinned to its project (`runs/instance.js:pinTurn`)
  and counts toward the idle state of its old project; the fence admits the calls from the instance of a live run to the
  routes of THIS chat (`projectbox/fence.js`). The PATCH marks the turn (`turnProjectSwitched`) — the next turn carries
  ONE silent hint where the previous one ran. Guards: `server/backend/test/project-lock.test.js`,
  `server/backend/test/fence.test.js`.

**What does NOT live here:** runs — `doRun`, queue, questions, approvals, limit gates, system prompt — live in `runs/`;
the persistence of chats, folders and messages in `store/chats.js`; the event stream per chat in `runtime/sse.js`.

**Terms → file:** capture as a message → `captures-show.js` · sibling chats, shared artifacts, folder context →
`helpers.js` · chat folder, chat list, history, attachments, artifacts, stream → `routes.js` · archive of a chat or folder,
write lock, delete set of an archived folder → `routes.js` · creation → `creation.js` · genus, archivable, forkable →
`genus.js` · delete permanently, the closing path → `erase.js` · CLI sessions of a deleted chat → `sessions.js` · archive
a chat (route and tick) → `archive.js` · auto-archive, setting and cycle → `auto-archive.js` · history window →
`log-window.js` · open work, restore, event `chat_archive` → `../runs/archive.js`.

**The most common questions:**
- May a chat read another chat's artifacts, and which? → `helpers.js:artifactSource` / `helpers.js:artifactSiblings` (only
  the same chat folder; writing always happens in the own chat).
- Where does a new sub-route of `/api/chats/:id` go, and why does an unknown sub-path answer 404 instead of hanging? →
  `routes.js:chatRoutes` (the sub-table; a new sub-slice is named `*ChatRoutes`, ends with `return NEXT;` and is entered
  there — `tools/check/lib/tree-rules.mjs` compares declaration and registry). A new WRITING sub-route is 409 on an
  archived chat on its own (`routes.js:archiveAllowed`); if it reads a body and then writes without a run, it calls
  `archivedNow(id)` after the await — or carries `// archive: <reason>`, otherwise `archive.test.js` is red.
- What happens on deletion to a chat's subagents that outlived their turn, and where does a new leftover of a chat go? →
  `erase.js` (closes every open core of the chat via `runs/agents.js:closeAgentsOfTheChat`, then records, silent hints and
  the output folder); a new leftover belongs there, not in one of the callers.
- What does "delete permanently" delete on an archived folder, and where does the confirmation get its numbers? →
  `routes.js:finalSet` (the same set for `GET …/archive` and `DELETE …?permanently=1`) and `routes.js:contextFilesCount`
  (`null` = unknown); deletion per chat via `erase.js:deleteChatPermanently`.
