# `mobile/test-fixtures/chat-gateway/` — the fixture gateway of the iOS tests

The entry point is `../chat-gateway.mjs` (port 17718, prints `CBASE_MOBILE_FIXTURE_READY`). It owns the HTTP server, the router order
(`ROUTERS`, first match wins), the 404 and the shutdown. State, seeds and the routers live here. The fixture speaks the backend's wire
contract closely enough for the UI tests; **a fixture that mirrors the contract wrongly tests its own invention** — copy values from the
real catalogs instead of choosing them.

All state lives in one object, `S` (`state.mjs`): every file reads AND reassigns `S.x` (an imported ESM binding could not be reassigned).
Because a never-assigned `S.x` reads as `undefined` instead of throwing, the module order in `state.mjs` is meaningful (`extraChats` reads
`S.chat` immediately).

| File | What |
|---|---|
| `state.mjs` | ids (`workspaceId`, `chatId`, `projectId` …), `export const S = {}` with every state field, containers (`extraChats`, `chatStreams`, `browserState`, `terminalState`), tables, seed functions, format helpers (`json`, `event`, `chatEvent`, `globalEvent`, `body`, `schedule`, `clearRun`, `publicQueue`), the archive helpers (`archiveEmpty`, `archivePage`, `matchesArchive`, `withArchive`, `finalSet`, `archiveOpen`), the git seed (`gitTree`, `gitGraph`, `gitCommitPart`, `gitViewRows`, `gitViewResponse`), and **`NEXT`** |
| `showcase.mjs` | the opt-in **showcase mode** for the App Store screenshots (`ScreenshotUITests`): only with `CBASE_FIXTURE_SHOWCASE=1` at startup. `applyShowcase()` rewrites the seed in place once (workspace "Demo", project "storefront", six English chat titles, the history of the main chat with tool rows, a code block, a table and an open approval card, the code-tab files), and `routesShowcase` — FIRST in `ROUTERS`, `NEXT` when the mode is off — answers account, usage rings and the project's git (tree, graph, commit files, diffs). Without the variable the default data stays exactly as the UI tests expect it; do not run UI tests against a showcase fixture |
| `vault-gateway.mjs` | **a REAL gateway** beside the fixture (`POST /fixture/vault-gateway { do: "start" }` answers its address) for the sign-in and the password vault: `server/gateway/gateway-harness.mjs` in a throwaway folder, with the fixture's routes as the user's container; the switches play an administrator, another device and a server that was set back |
| `logins.mjs` | the container's half of a sign-in an agent waits for: the login gate the real gateway asks, and the cards, made by the backend's own `vault/wire.js`; the test says what the form came to. Also used by `web/test/ios-login-gateway.test.mjs` |
| `answers.mjs` | **the answer of one route chosen by the test** (`POST /fixture/answer`): hold a request until it is let go, or answer it with a status and body of the test's choice, or let the route's own answer set a cookie; `GET` counts every request by method and path and names the cookie it carried last. Reset by `reset-run` |
| `seeds.mjs` | the histories (`seededHistory`, `MARKDOWN_SHOWCASE`, `mainHistory`), `startFixtureRun` (the run simulation with its `schedule` closures), the workflow marker/approval histories and `dynTreeSeed` |
| `routes-settings.mjs` | gateway info (the server's version and API range, variant picked by `POST /fixture/server-api { variant: "current" \| "old" \| "newer" \| "older", build? }`, reset by `reset-run`; `GET /fixture/client` returns the `X-Cbase-Client` and `User-Agent` of the app's last request, recorded by `recordClient` in the entry), account self-deletion (`POST /gw/account/delete`, answer picked by `POST /fixture/account-delete { mode: "202" \| "403" \| "409" }`, reset by `reset-run`), push, `/gw/host`, autocompact, TTS, web search, permission rules, auto-continue, credit gate, hooks, GitLab accounts, notify, env, logout, health, agent models and default effort, dynamic-workflow cap/size, auto-archive, the wake notice of a chat tree, and the administration (`routesAdministration`: users, resources, password, start/restart/stop) |
| `routes-usage.mjs` | providers and usage: `GET /api/usage/*` in the shapes of the usage contract, `GET/PUT/DELETE /api/openrouter`, `PUT /api/default-model`, OpenRouter prices, the `POST /fixture/openrouter` switch |
| `routes-accounts.mjs` | several accounts per provider and the choice of a workspace (`/api/accounts`, `PUT /api/workspaces/<id>/accounts`, the sign-in and sign-out with `account`, the numbers of a further account); `POST /fixture/accounts` adds a second one of each, signs one in or out, sets what runs and what is left |
| `routes-scheduled.mjs` | scheduled jobs (`/api/workspaces/:ws/scheduled`, run, runs) and the job chats under `/api/chats/<id>`; own state, reset through `resetScheduled`; seed switch `POST /fixture/scheduled` |
| `routes-fixture.mjs` | `/fixture/state`, the seed switches (agent messages, delivered reports and any message given as `rows` `/fixture/message-out`, approval, history, services, second workspace, foreign pinned chat), the code tab (files tree/read/write/download/upload; `/fixture/file` writes or reads one as somebody else), one-shot switches (subagent, background agent, waiting agent, ask, open call, group tools, native tasks), the archive switches (`/fixture/archive`), the reconciliation switches (`gap`, `row`, `run-stream`, `stream-silent`, `stream-abort`, `stream-flapping`, `image`, `reconcile`), the open tool approvals (`permission`), a message that waits and then fails (`message-held`), changes to the chat that fail (`patch-fails`), a single harness event (`event`), a single event of the global stream (`global-event`; `fixture/opened-push` stands for a tap on a notification), the dynamic/graph workflow switches, and **`/fixture/reset-run`** (`launchApp` calls it before EVERY test) |
| `routes-workspace.mjs` | overview, workflows, vars, skills (routes of the skills contract, `/fixture/pages-skills`), project workflows, chat workflows/skills, the dynamic-workflow library |
| `routes-run.mjs` | review-wait, workflow-ahead, limit-wait, auto-continue, workflow run, background agents (`agent-after-run`, stop, background), services/events, `/fixture/notice` (with `boardEntry`: about an entry of a board), project services and resources, port conflicts |
| `routes-git.mjs` | git (stage/unstage/commit/diff, then the `startsWith(git/)` catch-all), `/fixture/git`, the git overview behind the `POST /fixture/gitView` switch, the graph (`git/log`, `git/show`) |
| `browser-stream.mjs` | the streamed browser's WebSocket (`/api/browsers/<id>/stream`, display wire contract v1): `hello`, `display` after `size`, `pong`, and one real H.264 key frame (green corner top left) sent every 500 ms; every app message is recorded in `browserState.inputs`. The entry wires it to the server's `upgrade` |
| `routes-devtools.mjs` | `/fixture/settings` (read-out and reset), `GET /fixture/settings-ordering` (read from `web/src/components/settings/SettingsModal.tsx` on every request), `/fixture/gitlab`, browser (`ensure`, `/fixture/browser` read-out and reset), terminal (stream like the server: `id:`/`until`, resume via `Last-Event-ID` or `?from=`) |
| `routes-board.mjs` | the board of a tree (`/api/chats/<id>/board…`), in memory, with the backend's own `board/rules.js`, `wire.js` and `wording.js`; `GET …/board/export` answers the file, and `S.boards` says which chats carry `board`; `POST /fixture/board` seeds it, plays an older server, loses an answer or lets a chat change something, `GET` lists what the app wrote. Also used by `web/test/board-ios.test.mjs` |
| `routes-deletion.mjs` | the list of the workspaces, their renaming and deletion (`PATCH`/`DELETE /api/workspaces/<id>`, `GET …/deletion`, `…/deletion/files`) with the events `workspace_renamed` and `workspace_deleted`; `POST /fixture/deletion` sets what the question says or deletes one as somebody else, `GET` lists what the app sent. Held against the backend by `web/test/ios-workspace-settings.test.mjs` |
| `routes-machines.mjs` | the connected machines (`/gw/machines…`, `/api/machines…`, `/api/chats/<id>/place`, `/machine/data`, `/api/projects/<id>/machine…`, the services with `?instance=<project>/machine-<copy>`): the world of the web's tests (`web/test/fixtures/machines-world.mjs`), and beside it an iPhone that confirms, judged by the machine's own `machine/approval.js`. `POST /fixture/machines` lays anything over it, sends an event, refuses a route; `GET` returns what was asked for; without it there is no machine |
| `routes-chat.mjs` | usage, providers (`caps` and `efforts` like the server, a third provider without effort), chat folders (archive, context, permanent delete), artifacts, `/api/chats`, `/api/events`, the main chat (GET/PATCH/DELETE, log, log/delta, stream, message, queue, control, stop, compact, attachments, agenda, the tree of its child chats behind `POST /fixture/family`), dynamic and graph workflow routes, the chat archive, and the catch-all over the extra chats |

**Router contract** (same as the backend dispatcher, `server/backend/electron/server/server.js`): every routes file exports
`async function routes<X>(ctx)`, its first line is `const { req, res, url, path, method } = ctx;`, its last line is `return NEXT;`.
Any other return value (also `undefined` from `json(res, …)`) means "answered"; only the `NEXT` symbol means "continue". Order matters in
two places: `startsWith(git/)` sits behind `git/stage`, `git/unstage`, `git/commit`, `git/diff` (all in `routes-git.mjs`), and the catch-all
over `extraChats` is the end of `routes-chat.mjs`, which is the last router.

**Where do new things go?**

- *A new route* — into the `routes-*.mjs` of its path area, as `if (path … && method …) {…}` with `return json(res, …)` (or `return;` after
  an SSE `res.write`); in `routes-chat.mjs` BEFORE the catch-alls, in `routes-git.mjs` BEFORE the `startsWith(git/)` catch-all. A new path area
  is a new file plus a line in `ROUTERS` (`../chat-gateway.mjs`) before `routesChat`.
- *New state or a test switch* — state as `S.x = …` in `state.mjs` (at its place in the order, not at the end, if a seed call writes to it),
  reset in `resetSettings` or `/fixture/reset-run` (`routes-fixture.mjs`); the switch itself as a `/fixture/<name>` route in
  `routes-fixture.mjs`; one-shot switches are consumed at the start of a run in `startFixtureRun` (`seeds.mjs`). Exception on purpose: a
  counter-probe toggle that no test sets and `reset-run` therefore does NOT clear (`/fixture/waiting-agent-counter-probe`; set from outside
  with curl, reverted with `{}`).
- *Why does a test see its predecessor's history?* — `reset-run` clears run, queue, one-shot switches and the seed, NOT `/fixture/history`
  (`S.seededHistoryCount` and others); whoever needs a specific length seeds it (`setFixtureHistory` in `CbaseUITestBase.swift`).

**Bound to the server:** `agendaTreeOf` (in `routes-chat.mjs`, switch `POST /fixture/agenda { tree: true }`) is exported and compared by
`server/backend/test/agenda.test.js` with the server's own computation of the same tree — change the tree before the computation, not the
other way round. `archivePage` is the server's, word for word (only a MISSING parameter means "without", `?archive=` is 400), and
`web/test/ios-archive.test.mjs` binds it. The fixture deliberately does NOT mirror: a write lock on archived chats (messages and `PATCH` on
an archived chat do not answer 409), `not_archivable`, and the extra sentence of the folder 409 from `chats/routes.js:folderLockSet`;
`contextFiles` is always a number, never `null`.

**Not here:** the tests (`../../CbaseMobileUITests/`), the app (`../../CbaseMobile/`), the web DOM probes (run by hand in a real browser against a real server).
A formatter breaks the layout of the routes bodies (4 spaces inside a function with a 2-space shell, like the backend). There is no
`package.json`: `.mjs` is ESM, imports carry the full extension.
