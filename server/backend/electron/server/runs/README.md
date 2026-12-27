# `runs/` — runs (a run = one turn of a chat)

**What lives here:** the hub of the server — everything a turn needs from its start to its follow-up work, and what waits
between turns. No domain is imported here (only `routes.js` may): the domain side registers through the hook registry
(`hooks.js`) and through setters wired in `server.js`.

## The three questions

1. **Is the chat occupied?** `running` is not the only re-entry lock. A chat is also occupied while NO turn runs: during
   compaction (`compacting`), behind a run wait row ("parked is like running"), while the target gate judges
   (`state.js:targetCheck`, a counter) and while a graph workflow decides without a turn (`state.js:workflowDecides`). A
   message arriving then is queued (`queue.js:deliverUserPrompt`), steer and `/compact` answer 409, and whoever closes
   such a window lets the queue drain through `auto-continue.js:drainQueue`. All of them ask at one door, `next-turn.js:nextTurnHas`,
   and it knows one more: the row of a turn a restart has not taken up yet. As long as it stands, no other turn begins.
2. **Who owns it — the turn or the chat?** The turn owns its process, its instance and its wait phase. The CHAT owns
   subagents (`agents.js`), monitors (`monitors.js`), the wakeup (`wakeup.js`), open approval cards of background agents
   (`approvals.js`), silent hints (`hints.js`) and the queue (`queue.js`). What the chat owns survives the end of the turn
   and reports back through ONE wake path: `queue.js:deliverUserPrompt` with a cause.
3. **Where does it run and where do its files live?** `instance.js` fixes the instance at the turn start (a turn stays in
   the instance it began in); `runtime-location.js` says where a chat's runtime files live; `runtime-limit.js`,
   `runtime-write.js` and the read paths in `system-prompt.js` are the limit for everything the user container reads or
   writes for a project that runs in a project container.

## Terms

- **Run / turn:** one model turn of a chat, `do-run.js:doRun`. **Run kind:** a registered provider of the preparation of
  a turn (`hooks.js:registerRunKind`, default `runKindDefault`).
- **Cause:** where a turn comes from — `user`, `event`, `schedule`, `agent` (completion notice), `message`,
  `wakeup` (`state.js:CAUSES`). Only `user` entries are bundled and steered; a turn that takes inputs per cause
  takes only inputs of its own cause (`state.js:inputFitsIntoTheRun`).
- **Queue:** the entries of a chat waiting for a turn (`pendingRunInputs`, persisted in `run_inputs`, changed only by
  `state.js:changeRunInputs`). **Set aside:** taken out by somebody who has not yet written down what becomes of it; the table keeps it. **Bundle:**
  contiguous `user` entries from the head become ONE turn (`queue.js:headerBundle`). **Steer:** abort the running turn
  and run all queued user messages as one run (`queue.js:controlNow`). **Held entry:** an entry that waits while a card
  for the human is open (`queue.js:setInputHolds`), or while a graph workflow of the chat waits for the human: only what the
  human typed starts a turn then — it is the answer (`queue.js:startableEntries`).
- **Wait row:** the ONE parked continuation per chat (`pending_resumes`), kind `run` > `judge` > `compact`
  (`limit-gate.js:rowMayWrite`), reason `reset`, `probe`, `credit`, `project` or `serverEnd`. A lower kind never displaces
  a higher one; a second parked `run` is queued behind the first (`limit-gate.js:parkOrQueue`). What a `run` row carries is the turn that
  stood at the limit — read from the `active_runs` row, not the input the process began with.
- **Toggle A / toggle B:** auto-continue at the usage limit / the credit gate (start nothing new from the gate
  threshold). A gate row belongs to toggle B and is woken independently of A. **Overruled:** "start anyway" — an
  argument of exactly one start, never a state.
- **Verdict:** a derived model call in the middle of a flow (target gate, workflow condition). At the limit it is parked
  as a `judge` row with the state it was created in (`auto-continue.js:parkJudge`, `resumeJudge`).
- **Hook / switch:** `fireHooks(kind, payload)` informs subscribers; `turnout(kind, payload)` asks responders and takes
  the first answer that is not `undefined`. The registration list is ONE place in `server.js`; order = registration.
- **Completion notice:** a subagent's report in the form `<task-notification>` (`completionNotice.js`), stored under the
  role of a user message but a system notice. **Agent message:** `<cbase-message …>` (`message-marker.js`). **Silent
  hint:** what an agent learns WITHOUT being woken (`hints.js:depositHint`), fenced in front of its next input.
- **Open work / quiet:** the ONE computation of what is still going on (`routes.js`, `/api/runs/active`: `busy` for the
  deploy's idle gate, `quiet`/`open` for the test harness). What waits for a clock does not count.
- **Background work:** live subagents, running dynamic workflows and graph workflows of a chat — ONE query
  (`background.js`).
- **Read-only:** chats of a kind whose agent no longer exists accept nothing (`only-readable.js`, `manager-lock.js`).
- **Sandboxed oneshot:** a `runOnce` with foreign text runs in an empty cwd without tools (`sandboxing.js`).

## Map of files

| File | What |
|---|---|
| `state.js` | State of all runs: `running`, `compacting`, `runWaiting`, `pendingRunInputs`, the controller maps, `stopRun`, `waitForRunEnd`, `CAUSES`. Maps and sets are MUTATED across file boundaries, never rebound. `tryAgain`: whatever the database refused, once more after a moment, one timer per key. |
| `do-run.js` | `doRun` in one piece — the turn; turn preamble, turn completion, wait phase. Close to the line-count guard: new things go into a building block of their own. |
| `work-end.js` | The verdict at the end of work: compaction, queue, end hooks, target gate; deferred while background work is open and caught up once (`catchUpVerdict`). |
| `bring-along.js` | The files of a chat move to the runtime folder of its new project before a turn, or, while background work lives, are copied. |
| `queue.js` | Queue, delivery (`deliverUserPrompt`), injection into the running process, bundling, steer. |
| `limit-gate.js` | The two usage settings, limit windows, the gate verdict at the spawn layer (`gateVerdictHook`), the wait row, `creditGateHolds`, `projectLockHolds`, `clearAwayGateWithoutTurn`. |
| `auto-continue.js` | Scheduling and firing of a parked continuation, the sweeper, parked verdicts, history rows of role `limit`, `drainQueue`, the queue after a restart, and `drainAgain`: a next turn the database refused is tried again. |
| `resume.js` | Resumption of interrupted work after a restart, and of a turn left behind while the server lives on (`takeUpLeft`). |
| `next-turn.js` | The door to a chat's next turn: who has it (`nextTurnHas`), the turn still owed to a model (`owedTurn`), and the row of one that does not come (`noTurnComes`). |
| `turn-rows.js` | What a turn writes when the database refuses it for a moment: its rows are held and come in their order (`keepRow`), its end is told only once it is written down (`untilWritten`). |
| `session-wait.js` | Whoever forks a chat whose turn is running waits here for that turn's session (by event, bounded). |
| `active-turn.js` | What a restart runs again and the limit parks: the `active_runs` row follows the turn that is running now (queue bundle, agent report, wakeup, mid-turn input), with the history row its input begins with (`inputFrom`). `handOver` is the one way of a message into a running process: turn, queue and history row in one commit before its first byte. `processBegins` answers what the process has in hand: given to it and not yet answered by a model. That is what the row names, and what goes to a model once more if the process ends. A turn that stands at the usage limit while its process takes another is kept beside that one (`limited`). |
| `post-run.js` | After the run: automatic title, target verdict and target gate, clearing and compacting the context, autocompact. |
| `fork-history.js` | The conversation as fenced, capped text for a run that inherits it but cannot branch the session off: the first turn of a fork, a turn whose session the provider no longer has (`do-run.js`) and a subagent of the type "fork" (`agents.js`). `lookBack`: the loop engine's memory of a chat, with the last summary and what is missing in front of a cut. |
| `history-boundary.js` | Where a chat's conversation begins (newest /clear or compaction, or where it went on without a history the provider refused), read without the history before it. |
| `compaction-baseline.js`, `compaction-attachments.js`, `after-compaction.js` | cbase's own compaction: wordings and numbers, the attachments after a compaction, the first turn after it. |
| `system-prompt.js` | `buildSystemPrompt` and its blocks (project memory, project focus, worktree section — `worktreeSection`, `worktreeAsCwd` —, copy paragraph, subagent choice, target, scheduled job, folder context), `resolveCwd`, caps for stored tool inputs/outputs, engine transcript. |
| `hooks.js` | Hook registry: run kinds, event hooks (`HOOK_KINDS`), switches (`SWITCHES_KINDS`), `observeHooks` for the golden harness. |
| `permissions.js`, `approvals.js`, `approval-ruling.js` | Remembered rules and `requestPermission`; the waiting room of open approvals with ownership per agent; the ruling line of a card. |
| `ask.js`, `question-history.js` | Question cards (cbase_ask); when a card closes in the history and what the agent reads about it. |
| `agents.js` | Owner of the subagents per chat: spec factory, core, live agents, caps, parking, stop, consumption. |
| `agent-restart.js` | The subagents after a restart: orphaned, or a parked one picked up again. That one was ended in the step of a workflow on a machine is owed to that step like a report (`owed`), everywhere else it stands in the queue. |
| `logins.js` | The sign-ins agents wait for (`../vault/`), as far as runs, workflows and schedules know them: does the chat wait for a person, did this turn ask for it, nobody waits any more, an agent is back. |
| `agent-traces.js` | What an agent leaves behind outside its output file (MCP configuration, browser profile, Playwright configs): their names (`profileOf`, `agentMcpFile`, `agentTraces`) and the clean-up at its end (`cleanUpAgent`). |
| `agent-set.js`, `call-blocks.js` | A subagent's toolset (a child never gets more than its parent agent); which call block belongs to a subagent start. |
| `background.js` | Open background work of a chat, with sources set from `server.js`. |
| `completionNotice.js`, `message-marker.js`, `monitor-notice.js` | The forms of system notices under the user role: completion notice, agent message, monitor notice. |
| `monitors.js`, `wakeup.js` | Owners of monitors and of the wakeup per chat — both outlive the turn; the wakeup and a persistent monitor also a restart (the monitor starts again with the same id and log; a crash loop is given up after `CBASE_MONITOR_RESUME_MAX` attempts with one notice). A persistent monitor has no total event cap, only the throttle. |
| `hints.js` | The silent hint to the next turn; the words after a turn that was stopped (`STOPPED_TURN`, deposited at the abort in `do-run.js` unless the result had come, and when a person discards or steers away a waiting one, `auto-continue.js`; a scheduled run does not read them); the words in front of a turn a restart runs again (`RESTARTED_TURN`) or one that goes on after the usage limit struck in its middle (`LIMITED_TURN`, by the wait row's `payload.begun`); the words after a message the model never got (`earmarkLostInput`). /clear withdraws all of them (`CONVERSATION_SOURCES`). |
| `account-session.js` | A CLI session belongs to the account it was led under: `refusedElsewhere` (did the provider refuse it because another account led it? then the turn begins once more without it, in the chat and in a subagent), `answeredUnder` (note who answered in it), the row with the reason. |
| `account-switch.js` | `continueWithAccount(workspaceId, provider)`: another account was chosen for the workspace, so what waits at the limit of the old one goes on at once — wait rows by the provider of the ROW, and everyone parked in memory (`agents.js:wakeAtAccount`). Called by `../workspaces/accounts-routes.js` only; nothing changes an account by itself. `waitsForAccount(chatId)`: the same for a turn whose chat moves to a place where another account is signed in (`../machines/place.js`). |
| `place-account.js` | `accountAt({ instance, identifier, chatId, workspaceId, provider })`: whose account work uses WHERE IT RUNS — on a connected machine that machine's sign-in, `<provider>@<machine>`, otherwise `accountFor`. `measuredAs(account)`: the account of this server whose limits speak for it, "" for none. |
| `turn-session.js` | What becomes of the chat's session with a turn (kept as soon as it is known, taken back, given up) and what a turn without an answer leaves behind: `withoutAnswer`, the marker behind an input the provider refused (`refused`), the turn that begins once more after the second in a row (`again`), the row with the reason (`rowOfFailure`), a refused input without what cbase put in front of it (`refusedInput`). |
| `refused-attempts.js` | In which order a turn whose input was refused begins once more, each time without another part of the request that may be the reason, and what the model is told of it. |
| `input-lost.js` | A turn that ended before its input reached the model (its process died, it was stopped before the session was there, its start threw, the project lock ended it, or it waited at the limit and its row was discarded): the next turn gets the conversation as text or the notice that a message may be missing, and the hints the input carried once more. |
| `human-input.js` | ONE reading of what the human typed in this turn; the announcement `/workflow:<short name>`; the observer of the turns inside a run (`setTurnStepObserver`): a run carries several, and no hook fires between two. |
| `tree.js` | What a run carries of its chat's family: the fixed part for the system prompt, the digest in front of the input at EVERY beginning of a turn (`digestOfTurn`; inside the running process through `queue.js` `digestOfNextTurn`), its watermark, and the one signal that says the model had the input (`inputAccepted`): only then does the watermark count; `inputRefused` says that the provider refused it, which the board remembers. A leaf with a setter, filled by `../board/digest.js`, which puts the tree (`../chats/tree.js`) and the board together. The digest is forgotten when the provider compacts, also in the middle of a run, after cbase's own compaction and when the session is gone (`treeForgotten`); where cbase itself compacts in the middle of a turn, the loop engine, the board is put behind the summary at once (`boardAgain`). |
| `agenda-block.js` | Who keeps the agenda, and the fenced block that brings it into a turn without a resumed session. |
| `archive.js` | The archive seen from the runs: open work (`openWork`, the reasons `ARCHIVE_REASONS`), fetching a chat back at every run start, the event `chat_archive`. |
| `only-readable.js`, `manager-lock.js` | Chats that only stay readable. |
| `turn-settings.js` | The settings the open process of a chat runs with (model, permissions, effort, goal, role). Changed since ⇒ the next input gets a process of its own. |
| `machine-run.js` | What a turn on a connected machine needs from `../machines/`, as a leaf with a seam; `runsThere`: the runs there now. |
| `own-worktree.js` | The worktree of its own a chat works in, if it works at the place where that lies. |
| `instance.js`, `instance-switch.js`, `wait-phase-yield.js` | The instance of a run and of a turn; the ONE way to change a chat's instance; giving up the wait phase when the chat stands elsewhere or has other settings. |
| `runtime-location.js` | The runtime folder per project: where MCP file, attachments, outputs, profiles and worktrees of a chat live. |
| `runtime-limit.js`, `runtime-write.js` | The limit of a project in a container for readers and writers in the user container: anchors, area, descriptor-checked reading and writing. While a project is being deleted its folder is closed for writers (`closeRuntimeFolder`, 409). |
| `outputs.js`, `outputs-view.js` | The output place of a chat (what agents must still read after their end) and its read-only view for the human. |
| `keep-chat-files.js` | Deleting a project with its runtime folder: puts what the surviving chats left there to the flat place, by hard link where that works — attachments and outputs complete or not at all, scratch and browser profiles as well as possible (what stays behind is named). |
| `session-location.js`, `session-transfer.js` | Where the CLI sessions live and when they move; the mechanics of the move. |
| `backend-access.js`, `lfs-environment.js` | A run's access to the backend; the Git/LFS environment of agent starts. |
| `git-post-work.js` | Removing worktrees of projects in a container — as a job in the project container, as post-work if it is stopped. Never removes a worktree with unsaved changes. |
| `project-lock.js` | The lock per project seen from runs/: the question, the reasons `project`/`serverEnd`, the check-back. |
| `server-end.js` | The orderly end of the server process; waits for late bookings (`holdServerEnd`). |
| `sandboxing.js`, `saver.js` | The sandboxing of a oneshot; the CPU saver toggle and who carries it. |
| `booking.js`, `lateBooking.js`, `turn-output.js`, `upstream-display.js` | Booking a main turn's consumption; late booking after a crash; the main run's output per turn; the provider behind a router (display only). |
| `routes.js` | Routes: `/api/runs/active`, `/api/active-runs`, and under `/api/chats/:id` stop, steer, permissions, ask, fork, monitor, agent*, wakeup, compact, provider-switch, auto-continue, message. The named exception that may import domains. |

## What does NOT live here

- The domains: workflows (`workflows/`, `dynworkflows/`), agent messages (`communication/`), scheduled jobs (`scheduled/`), project
  containers and copies (`projectbox/`, `stacks/`), the outer loop (`outerloop/`). They subscribe
  to hooks or are set through setters; `runs/` never imports them (guard `server/backend/test/import-direction.test.js`).
- The provider connectors and the subagent core (`providers/`), the MCP tools and their rules (`../mcp/`), persistence
  (`store/`), the SSE stream (`runtime/sse.js`).
- The routes of dynamic workflows (`dynworkflows/routes.js`) and the global usage toggles (`settings/routes.js`).

## Invariants and traps

- **`/api/runs/active`:** `busy` is true as soon as a run OR a live background agent exists (an agent that outlives its
  turn has no journal; a swap would lose its work). Running dynamic workflows do NOT count in `busy` — they have a journal
  and resume after the restart — but are listed. A sign-in that is being filled in counts, one that waits for a person does not. A waiting wakeup counts in neither (but the graph step and the scheduled run that set it wait for it: `../workflows/step-work.js`, `../scheduled/run.js:wakeupToCome`). A new item of open work needs its
  row in `routes.js:openWork` and its subtest in `server/backend/test/quiet.test.js`. A new field is visible from a
  project network only once it is in the fence's allow list (`projectbox/fence.js`).
- **Gate order in `doRun`:** fetch back from the archive, then the project lock, then the credit gate — all behind
  `running.add` and before the try. A turn that does not get past them gives everything back in
  `limit-gate.js:clearAwayGateWithoutTurn` (ONE place for holding, throw, error state and stop).
- **A stop during the gate await** does not park: `creditGateHolds` asks the abort marker after its await.
- **Own log and stderr lines** that reach a run must not match the limit patterns in `../limits.js`
  (`detectLimitHit`, `detectModelSwitch`) — "… limit reached" would park a run instead of failing it.
- **System prompt and cache:** nothing volatile goes into the system prompt (no time, no agenda content, no run
  history). The description side must match the execution side: a run is told only about tools it has.
- **Setters, not imports:** a setter that is left unwired silently does nothing — where that silence would be the fault
  (stopping a run that waits for an approval), a leaf with a real import is used instead (`approvals.js`).
- **Tests wait for events, not durations:** `wakeup.js:wakeupNow`, `auto-continue.js:wakeupCycles` and
  `hooks.js:observeHooks` are test seams.

## Frequent questions

- Why can a chat not be archived, and why is an archived one suddenly active again? → `archive.js:openWork` and
  `archive.js:fetchBack` (every run start in `do-run.js`).
- Which account does a run use, and whose limits count? → `place-account.js:accountAt` (on this server `../providers/accounts.js:accountFor`), asked once per start (`do-run.js`, `agents.js:buildSpec`) and
  carried in the spec; limits, windows and measurements are asked per account (`limit-gate.js:accountOfChat`), a booking names the account the turn
  RAN with (`booking.js`). Whoever fails at the limit of an account its workspace no longer uses does not wait: `auto-continue.js:maybeAutoContinue`
  and `agents.js:agentLimitChoice` compare after their last `await`. Used-up credit is a wait only for a chat and only with another account to choose.
- Why does a run not start but wait? → `limit-gate.js:gateVerdict` and `limit-gate.js:parkOrQueue`; who wakes it:
  `auto-continue.js:fireAutoContinue`. With reason `project` or `serverEnd` the lock per project holds
  (`project-lock.js`, `limit-gate.js:projectLockHolds`), woken by the instance's transition to ready.
- What happens to a second message during a run? → `queue.js:enqueueRunInput`, `takeNextRunInput` and `headerBundle`.
- Why does an agent message not go into the running turn of a scheduled run? → `state.js:inputFitsIntoTheRun`; it
  becomes a follow-up run of its own.
- Why does "steer" not start although the turn is stopped? → `queue.js:controlNow` asks again after
  `state.js:waitForRunEnd` (which returns silently after its deadline); if the old run still stands, the messages go back
  to the front of the queue.
- Who starts the queue after a compaction? → `post-run.js:compactChatContext` (finally) through `drainQueue`, never
  directly.
- How does a chat change its provider without losing its memory? → `post-run.js:switchChatProvider`, one operation of
  `compactChatContext` with `change`: the summary of the old provider's conversation (of the new one, if the old cannot write it),
  provider and model in one update. Three ways use it: `POST …/provider-switch` in `routes.js`, the PATCH of a question thread
  (`questions/threads.js`) and a graph workflow with a provider of its own (`workflows/driver.js:providerDue`, before its first step).
  The chat PATCH only refuses a provider whose first turn would know nothing of the conversation (`post-run.js:unsummarized`).
- What happens to a run parked at the old provider's limit after a provider switch? → `auto-continue.js:parkedAfterSwitch`: it
  continues at once with the new provider, the queue behind it follows; what waits for a container keeps waiting.
- When is a chat's CLI session given up? → only when the CLI says it does not exist (`sessionMissing`,
  `providers/contract.js`): then `do-run.js` starts the turn once more without it, with the conversation as text like a fork
  (`fork-history.js`), and a hint row tells the person. And when the provider refused the SECOND input in a row in it, and the model has answered the same
  turn in a new one (`turn-session.js`, "REFUSED FOR GOOD"): the CLI keeps a refused message, and what a tool brought in, and sends it with every later request, so no
  turn would ever be answered again. Every other failure keeps the session — except one
  nobody ever answered in, whose input the provider refused (`turn-session.js:withoutAnswer`, `../providers/input-refused.js`): it holds
  nothing else, and the next turn learns that a message is missing. After an overload, a network or sign-in error, the usage limit
  or a dead process the message is not lost: the session stays, or the next turn gets the conversation as text (`input-lost.js`).
- What does a turn do whose input was refused for the second time in a row? → it begins once more at once (`do-run.js:onceMore`), also a later one of the same
  process, a scheduled one or a step of a workflow, at every provider: without the refused inputs (first still with those that were only refused beside another one); then with the words of cbase that may be the reason only named or left out;
  then without anything cbase puts in front; then with nothing but the input (`refused-attempts.js`). So the conversation goes last, only for what nothing else explains, and only if the
  provider STATED the refusal (`../providers/input-refused.js`): after words nobody knows only the refused inputs are left out. It costs at most six requests, as a rule two. What was left out when the model answers
  stays out, the agent reads in its place what is missing, and the person gets a row. If nothing is answered, the input is the reason itself: the
  chat keeps its session, and the next message begins there. The marker of the input stays while the attempts run, so a stop, a limit or an overload in between costs nothing either, and
  a restart keeps what the turn goes on without (`store.settleActiveRun`). A turn refused in its middle, after the model had begun, counts as the first of a row, and no text has any of it again.
  Limits: a subagent's session is not given up — its parent starts another; what stands in the instructions (a goal, a project's own rules) is never left out.
- What does a compaction by cbase do with what the provider refused? → it leaves it out (`post-run.js:compactChatContext`, by the markers:
  `../providers/transcript.js` `refusedRows`): in the request, the kept round, the transcript file and what the first turn afterwards is told beside the summary. A line
  stands in its place, also for a history that is lost as a whole (`fork-history.js:lostBefore`). The markers are closed then, so the next refusal is the first of a row. Limit: words the
  provider once took and refuses now have no marker; a compaction with them fails until the chat has gone on without that history.
- Why does a subagent keep running after the turn, and how does the main agent learn that it is done? → `agents.js`
  (owner per chat) and `completionNotice.js` through `queue.js:deliverUserPrompt` (cause `agent`).
- Where does a runtime file of a chat live? → `runtime-location.js:locationFor`/`locationForChat`.
- Why does a turn run in the project container instead of the user container? → `instance.js:instanceOfChat` at the
  turn start in `do-run.js`.
- Where does the system prompt come from, and what follows the run? → `system-prompt.js:buildSystemPrompt`; then
  `post-run.js:maybeAutoTitle`, `goalGateAfterRun`, `compactChatContext`.
- Why does a resume find its session after a project's relocation? → `session-location.js:sessionForStart`,
  `session-transfer.js`.
- Which target applies, and may a continuation of the target gate still begin? → `post-run.js:targetNow` and
  `targetResumptionDropped`.
