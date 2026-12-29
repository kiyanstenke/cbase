# `machines/` — chats that work on a connected machine

**What lives here:** the server's side of the machines a user has connected. The service on the machine is in `machine/` (top level);
it hosts processes and files and decides nothing about chats.

| File | What |
|---|---|
| `protocol.js` | the channel: frames, limits, what each may mean. **Byte-equal copy** of `machine/protocol.js` — change that one and copy it |
| `../runtime/machine-paths.js` | `pathOf(inst)`: calculating with paths of a machine; relative names always have "/" |
| `instance.js` | the instance object of a machine from its row; the source for `../runs/instance.js` (`setMachineSource` in `server.js`) |
| `channel.js` | the server's end of the channel: who is connected, hello and what follows from it, the upgrade, short operations |
| `process.js` | a process there, with the face of a `ChildProcess`: positions, credit, what a lost connection leaves to send |
| `run.js` | one run of a chat there: the keys of its processes, what the CLI gets as files, what is noted in `active_runs` |
| `agent.js` | an agent beside that run: a subagent, one of a workflow, one of the outer loop. It has files, tools and a session of its own and ends with this server |
| `engine-run.js` | a turn or an agent whose loop runs here (OpenRouter): when it may go on, the keys of its commands, its files there |
| `engine-again.js` | after a restart of the server: the results of the commands such a turn had running, each once |
| `processes.js` | what both have in common: the paths of an input, what the chat is told of a full disk or a process nobody can prove |
| `mcp-host.js`, `there/` | the MCP servers of a run: they run here, the CLI there starts relays; the two programs that run on the machine |
| `tools.js` | which MCP servers a run there gets, with which access, and where each one runs |
| `adopt.js` | after a restart of the server: go on in the process, give the order again, or go on with the session |
| `go-on.js` | the process or the provider was lost: go on with the session, at most twice in a row |
| `gate.js` | may a turn begin there now: allowed, signed in, a free place, no update ahead; what waits, what is told at once, and what wakes it |
| `update.js` | a new version of cbase for the service there: which turns wait for it, how long, and what happens to the monitors that never end |
| `belongings.js` | what belongs to a chat beside its folder: attachments, outputs, its session; what comes home behind a turn, and when it could not |
| `sessions.js` | the session between this server and a machine: the mirror here, the way there, the way back |
| `program-there.js`, `there/belongings.cjs` | the program that does it on the machine, and how it is asked |
| `prompt.js` | what the system prompt says about the place |
| `folders.js` | binds a chat to a folder of a machine; the folders a person can choose from |
| `copies.js` | copies of a project: when one is made, fetched, brought in and removed, and what the rows say of it |
| `code-out.js`, `code-back.js` | the code itself: every repository to the machine; its work back as branches, and from there into a folder here |
| `code-program.js`, `code-way.js` | the one program that touches repositories, run where they lie; how it is started and how bytes travel between two of it |
| `services.js` | the services of a project in a folder there: start, state, log, stop, their ports, what they end with, and how a new server takes them up again |
| `compose.js` | the Compose model of a project made into one that belongs to a copy: names, volumes and ports of its own, and what leads out of it |
| `docker-there.js` | the one place that starts programs for services and asks Docker, by the project name of the copy |
| `data.js` | the data of the databases: the question to the person, PostgreSQL from container to container, what goes when it was interrupted |
| `home.js` | the way back into a folder: a chat that leaves its copy goes on in a working folder of its own here |
| `away.js` | a chat whose machine is away goes on here, and back when it is there again: when, who, how often, and what it is told |
| `backup.js` | what stands in the copies is fetched during a long turn too: how often, when not, and the clock of both |
| `code-again.js` | the way back of the code into a copy that is there already; what nobody had fetched stands beside it |
| `permission.js` | who may work on a machine, asked before every turn and at every step of a turn whose loop runs here |
| `place.js` | where a chat works, chosen: who may, every refusal with its code, the switch itself, the choice of an agent |
| `move.js` | what an agent does with them (`cbase_machine`): what it hears of them, the move it asks for, the card for a folder of the person; the machine a child chat or a scheduled job begins on |
| `child-place.js` | where a child chat begins that an agent starts: a copy, a folder of the person after their word, the server or another machine with the code of its parent |
| `routes.js` | the routes of the machines, what the gateway says about them (`PUT /api/machines/known`), the event `machine` |
| `language.js` | what `../lsp/` has to know of a folder there: may a language server work in it now (reachable, allowed, trusted by a person), are its packages there; ends those that may no longer |
| `setup.js` | Claude Code, Codex or the language servers are set up there: begun by a person, cancelled, asked for again after a lost connection, why it failed |
| `files.js` | `/api/chats/:id/code/*`: files, git and terminal of such a chat, answered by the code view (`../devtools/code-route.js`) |
| `trash.js` | the copies of a deleted workspace on their way to the trash of their machine, also after a restart |
| `of-workspace.js` | what a workspace has on the machines: its folders with their work, what runs there, what is allowed; for its deletion |
| `terminal.js` | a terminal there with the face of a node-pty process, for `../terminal.js` |

Rows: `../store/machines.js`. Where a chat works: `placeOf(inst)` in `../runs/instance.js` → "main" | "copy" | "machine".

## The most frequent questions

- **How does a chat get to a machine?** `chats.instance = "machine-<copyId>"`. The machine is asked before the project, so a chat without
  a project can work there; a row that is missing or not ready locks the chat (`CopyLocked`), it never falls back to the server.
- **May I ask which operating system it is?** No. Ask the capabilities it reported (`machines.can`), the rules of its paths
  (`paths`) or what was measured (`caseSensitive`). `platform` is shown and chooses the package, nothing else.
- **How does a process start there?** Like everywhere: `inProject(inst, cmd, args)`. Its third branch (`../runtime/onMachine.js`) names a
  program of the machine and leaves out every secret and path of this server. There is no `pid`, only `kill()`.
- **What happens when the connection breaks?** Nothing to the turn: the process goes on, and what it says is delivered later. A run ends only
  by the end of its process, or when the machine no longer knows it.
- **And to a command somebody waits for** (a file, git, a search)? It is answered at once with `MACHINE_OFFLINE`, and what was answered with a no is
  not done later, when the person has worked on in that folder: only a command that had begun and needs no input goes on. A start that may
  not have arrived is not repeated, an input does not get its end any more (`withdraw` in `process.js`), and the answer says that it is not certain.
- **What does a new server do with a turn there?** `active_runs.machine_*` name the process, the place in its output at which the turn
  began, how much of its input holds the order, and the folder. `adopt.js` decides with them when the machine is back. Until then the chat
  counts as running from before the server listens, so nothing starts beside the process. What was written goes only when the machine
  answers that it delivers it again.
- **May the old order be given again?** Only if the process never got it whole, or its CLI never took it up (`machine_began`, told by the
  connectors with `run.turnBegan()`). Otherwise the session goes on with one sentence (`GO_ON`).
- **And when that order is answered, and only a notice behind it is not?** The row goes on naming both, because the output is read again from the
  beginning of the turn. What is left is noted beside it (`left` in `machine_given`, `run.js` `leaves`): where no process is found any more, the
  chat goes on with that alone. What the CLI has named counts as arrived (`arrived`), whatever a service that ended hard still knows of its input.
- **What else does the new server have to know of the start?** `active_runs.machine_given`: the settings of the chat the process was started with
  — it runs with them whatever the person changed since, so it yields like any other to a message with other settings (`../runs/turn-settings.js`)
  —, the silent hints that went in with the order, so that they are used up at its end and not read twice, and what it was told of its tree and
  the board (`digestKept` in `../runs/tree.js`), for the same reason. Nobody tells the agent that its turn runs again: it does not. Further the
  session the process was to resume, because the row of the chat may name the one it opened itself by now (`chatAtTurnBegin` in
  `../runs/turn-session.js`), and which attempt it is after an input the provider refused.
- **What if an attempt after a refused input is lost** (`../runs/turn-session.js`, "REFUSED FOR GOOD")? As long as nobody has answered it, nothing is
  given up: a new server that finds its process goes on in the attempt; lost with its process, the same attempt begins once more; if the new
  server finds no process, the turn begins again in the session the chat still has, and the attempts by themselves. Once it is answered
  (`active_runs.settled`) it is a turn like any other. A refused turn whose process is lost afterwards is over: it does not go on.
- **And a message the CLI never took up when its turn is closed here** (stopped, given up, the folder gone)? As at the end of a run on the
  server: the next turn learns that one may be missing, or gets the conversation as text (`inputOfClosedTurn` in `../runs/resume.js`).
- **With which session does a lost turn go on?** `sessionAfterLoss` in `../runs/turn-session.js`: the one the CLI named, unless the memory still
  stands elsewhere (a fork, a summary) and the CLI never took the order up. If the CLI does not know the session either, the conversation goes
  along as text, with the order and a word in front (`anew` in `go-on.js`).
- **How do the tools of cbase get there?** Not at all: every MCP server runs here, with its address and tokens (`mcp-host.js`). The configuration of the
  CLI names a relay (`there/mcp-relay.cjs`), and one process per run there (`there/mcp-host.cjs`, purpose "mcp") carries the lines of all of them through its
  stdin and stdout, so a lost connection only delays a call. A new server starts that process anew at the same address (`CBASE_ENDPOINT`, given by the
  service for the run); the relays find it with the key in `machine_given.relay`, ask an open question for permission once more, and so a call whose
  card nobody had answered (`machine_given.asking`), and answer every other open call with "nobody knows whether it took effect".
- **And if the project's container is not ready yet when the turn goes on?** Its MCP servers stay with the CLI (`later` in `tools.js`): a call is told
  to come again, and the real server starts as soon as the container is ready — never beside the backend.
- **An answer names a file of this server, and the machine is away?** The answer waits for it. A file that cannot be brought is named as missing; a path
  of this server never goes out (`#brought` in `mcp-host.js`, `without` in `belongings.js`).
- **Something begins a turn while the machine is away?** Only a message somebody has just typed is answered at once ("not connected"); a wakeup, the
  report of a monitor or an agent, the message of another chat, a job, a workflow step, the end of a usage limit wait in the wait row and begin once,
  when the machine is back (`typed` in `gate.js`, `forTyped` in `../runs/project-lock.js`).
- **Agents beside a turn that ended with the server?** Their chat gets one notice about all of them (`../runs/agent-restart.js`): a turn that goes on
  takes nothing new with it, so a silent hint would come too late. A monitor with a time limit likewise, if a turn goes on.
- **Whose account, and whose limits?** A CLI there uses the sign-in of the machine, whatever account the workspace has chosen on this server: its
  account is `<provider>@<machine>` (`../runs/place-account.js accountAt`). It is booked and noted under that name, gets no login folder
  (`accountEnvironment` is empty), and a choice for the workspace neither wakes nor moves it. What runs here for the chat has the account of the
  workspace: its MCP servers (`mcp-host.js`), titles, verdicts, compactions, and OpenRouter, whose key stays here. No measurement of this server
  holds or lets go a turn or an agent there, unless exactly one account of this server is the same one (`accountHere` in `gate.js`: address and
  organisation). A turn that waits at a limit goes on at once when its place, and with it its account, changes (`waitsForAccount` in
  `../runs/account-switch.js`).
- **What is not offered there?** `MACHINE_LOCKED` in `mcp/visibility.js` (marker `CBASE_MACHINE`): what would answer about this server instead of the machine.
  Whatever an agent there is told names none of it either (`machine` in `../runs/system-prompt.js`), nor a model nobody is signed in for (`hostsThere` in
  `run.js`); a new tool or sentence is held by `machine-prompt.test.js`.
  There is no browser either: its server would run on the person's machine, and which browser it may use there has not been decided.
- **Where does an MCP server of the person run?** With the project, not on the machine: in its container if it has one, otherwise beside the backend.
- **What if the folder goes** (its project is deleted, the machine removed)? The turns that work in it end visibly, there and here (`released` in
  `adopt.js`) — also the last turn of a chat that has moved away already. A turn that began on a machine never goes on on the server.
- **And if the person only moved the chat?** Its turn ends where it began, also when a new server finds it again (`adopt.place`). What would have to
  begin anew there — an order that never arrived, a process that is lost, a session the CLI does not know, an input that was refused — does not: the turn ends visibly, the chat goes on at its new place.
- **And "Stop" while the machine is away?** It is noted in the row and carried out at the next contact, also by the next server. A turn
  that only waits for its machine after a restart ends at once. Such turns are named in `/api/runs/active` (`machineTurns`), not in `busy`.
- **What if the machine has no room for more output?** It says `paused`; the server lets it forget what it has. A new server can then not
  read the turn from its beginning (`machine_at` −1) and goes on with the session.
- **And a turn that continued after a usage limit, or for a goal that is gone by now?** Its process goes on like any other after a restart; the
  wait row falls with its end. Only what would begin anew asks the goal again.
- **What if the service there crashed and something may still live?** Nothing begins beside it. The chat names the machine and waits until it is
  gone or somebody presses Stop (`unproved` in `process.js`).
- **What does a frame of the channel mean?** The head of `protocol.js`. New frame or rule: a case in `machine/contract-cases.mjs`, which
  runs against the real service and against the fake machine of the tests (`server/backend/test/machine-harness.mjs`).

- **Who says which machine it is?** The gateway (`server/gateway/machine-routes.js`): it pairs, holds the wishes and names the machine in
  `x-cbase-machine` — on a connection on which this server has just named its user (`x-cbase-user` of `HEAD /api/health`). This server believes the header, so
  whoever reaches its port directly can name any machine of its user; no client, project container or port tunnel does.
- **And when a machine falls asleep without a word?** It says that it lives every 30 s; after 90 s of silence its connection is dropped here
  (`dropSilent` in `channel.js`), which means what any other end of it means.
- **What if somebody stops everything on it?** The gateway says so (`known` in `routes.js`), and its turns end here at once as if a person had stopped each one,
  also those that wait for it after a restart (`halted` in `adopt.js`). Until it is started again, there or with a phone it knows, everything is a 409
  `MACHINE_STOPPED`.
- **Where are the parts proven together?** `server/backend/test/machine-whole*.test.js`: the program `cbase-machine`, the gateway and the server, each a
  process of its own; only the CLIs and Docker are fakes. `-web` leads a person through it, `-tree` an agent that gives a task of the board to a machine,
  `-work` a job and a workflow while the machine is away; the iPhone has `web/test/ios-machines-whole.test.mjs`.

- **How does the memory of the agent move with the chat?** Per machine a mirror lies here (`<data>/machines/<id>/claude`, `codex`), a CLI home like any other for
  `../runs/session-location.js`: the newest copy counts, whatever its place. Before a turn there `laySession` sends it if the newest is not the one of this machine; behind
  every turn `bringSession` fetches what the CLI wrote on. An end that could not be fetched comes with the next contact — unless a turn has begun elsewhere
  meanwhile: then it stays there, and the agent is told that its memory may stop early (`elsewhere` in `belongings.js`).
- **What if that fails?** The turn is over all the same. The chat says once that something is still out there; the record of the chat
  (`<data>/machines/<id>/chats/<chat>.json`) keeps it for the next contact, also of the next server.
- **Under which path does the agent see an attachment?** Under that of the machine: `Files.named` in `belongings.js` puts it in for ours, on every way into the process. A
  message whose file is not there yet stays in the queue until it is.
- **And the files cbase names in an answer** (the report of a subagent, the script of a workflow)? They go there when the answer does, and are named as they
  lie there (`Files.carry`); the text of a report takes the way of every message.
- **What if a subagent is running when the machine goes away?** It works on, its stall clock stands, its report comes with the next contact. A workflow and
  the outer loop start their next agent when the machine is back. With the service there, or with this server, an agent ends, and the chat is told.
- **And its outputs?** `chats/<chat>/outputs` there; they come into the output location here. What cbase keeps there itself (`agents/`, `workflows/` …) never comes from a machine.
- **Who reads the CLAUDE.md there?** This server, through the file access, by the same rules as for a project (`projectMemoryThere` in `../runs/system-prompt.js`).
- **Who may write to an agent there?** The chats of its own tree, and those whose project is allowed on that machine (`senderRefusal` in `place.js`); every other
  chat gets 403 `MACHINE_SENDER`. A message has that agent act on the person's own computer.
- **How does the person see where something happens?** A card names the machine (`machine`), a notice ends in "(on …)", and a chat whose turn works there hears
  `machine_run` when the machine goes or comes back, and at once when somebody opens it. In `GET /api/runs/active` such a turn stands in `machineTurns`; while its machine is away neither it nor its
  agents hold a swap of the server.
- **Where does a monitor run?** There, in the person's shell. A WebSocket is watched from here, so `localhost` is refused.

## A model that works on this server

OpenRouter has no CLI: the loop of its turns runs here (`../providers/engine.js`) and holds the key, the requests, the tools of cbase and the MCP servers.
What touches the project runs there (`../providers/tools-there.js`): files and search by the program of the file access, which judges every path by its real
place there; `Bash` and the hooks of the project in the person's shell. `engine-run.js` is the side of the machine of such a turn, or of an agent beside one.

- **Without a connection** the running command ends there, its result comes with the next contact, and nothing begins before that: no request, no tool,
  no hook. A stop is answered at once; the command ends at the next contact.
- **This server restarts.** The command goes on. `engine-again.js` waits for it, writes its result once, runs the hooks behind it, and the turn goes on
  with one sentence. What only waited for a yes, a hook or the machine did not run, and its answer says so; a file operation or a tool of cbase nobody
  heard of gets the answer that it is not certain whether it was done. The commands of an agent end.
- **The permission is taken back.** Nothing begins there any more, and the turn ends at its next step with the reason.
- **The service there crashes.** The command is lost, the answer says so, and the loop goes on. Nothing is started twice by itself.
- **WebFetch and WebSearch** go out from here. `localhost` is that machine and a private address its network, so both are refused with a word about `curl`.
- **"Don't ask again"** holds where it was said: a rule ends in `@machine:<id>` if it was made for work on a machine (`../runs/permissions.js`).

## Services and their data

The routes of a project's services (`../projects/routes.js`) come here when their `instance` is one of a machine; the buttons of a person and the tools
of an agent are the same as on the server. A refusal comes before anything starts, with a code and what it names, and nothing is ever installed.

- **A start command** runs in the folder there, in the person's shell, with the values of the project as its environment. They are written to no file.
- **`docker compose up …`** is the only form in which containers start. cbase lets Compose there print the model of the project, gives it names, volumes
  and ports of the copy (`compose.js`) and hands it back over stdin. Every port is bound to 127.0.0.1, and what is built is named after the copy. What leads
  out of the copy (`COMPOSE_OUTSIDE`: a folder or a link elsewhere, another Docker, devices and rights of the machine, a setting nobody knows here) or begins
  containers in another way (`COMPOSE_COMMAND`) does not start. Two Compose files with the same service name in one copy would meet in the one project
  `cbase-<copy>`.
- **A command that calls Compose itself** (`make up`, a script) cannot be read. Every process in a copy has `COMPOSE_PROJECT_NAME=cbase-<copy>`, in a folder of
  the person only a service has it; containers of the copy that begin while the command runs belong to its service, end with it, and their volumes hold the copy.
  Their ports are as the file says, so one that is open to the network is told. Not reached: a script with `-p` of its own outside the folder, a volume with a
  fixed `name:`, `docker run`.
- **The process of a service stays** when the connection or this server goes: `machine_services.run_key` names it, `arrived` takes it up again or ends
  what nobody has a row for any more. Its log is what the machine still holds. When cbase on the machine began anew it is started again, once.
- **A stop is done when Docker has done it.** Until then the row says "stopping": without a connection, or when Docker refuses, it is tried again at the next
  contact, when Docker begins to run there, and by whoever presses stop.
- **It ends** with a stop, with the last chat that leaves the folder, with its copy, project or workspace, with the permission, with "stop everything" and
  with the machine. Its data stays until a person gives it up: a copy that holds any answers `NOT_FETCHED` with `left: [{ kind: "data", name }]`.
  The deletion of a project or workspace deletes nothing there, so its databases are named before and after (`data` of a copy and of `onMachines`).
- **Data**: the first start that needs a database waits for a person (`GET`/`POST /api/chats/:id/machine/data`), also when an agent asked; the agent is told the
  answer. With `{ ask: <service> }` the question comes again, to replace what is there. PostgreSQL goes through the channel with `pg_dump` and `pg_restore`
  inside the containers (`postgres.js`); its users come along by name, without passwords and without rights on tables; every other database starts empty.
  "copying" stands in the row before the first byte, and whatever still says so while nobody copies is thrown away. The copying ends with a cancel and with
  the last chat in the folder.

Guards: `machine-compose.test.js`, `machine-services.test.js`, `machine-services-ends.test.js`, `machine-services-copy.test.js`, `machine-data.test.js`,
`machine-data-source.test.js`, `machine-data-ended.test.js`, `machine-data-broken.test.js`; their docker is `fake-machine-docker.mjs`, a
folder with the command line these files use. No test asks a real Docker.

## Choosing the place

`POST /api/chats/:id/place` is the only way to a machine and back; a PATCH of `instance` or `projectId` on such a chat is a 409, so an older client
cannot move it unnoticed. **Who may** stands in two places: the gateway names the wishes, the machine says which it has noted (`confirmed`), and
its own word on the open connection wins. These rows only decide what cbase offers; the machine checks every start itself, and that is what holds
against an agent in the backend's container, which could call these routes.

An agent has one route of its own (`/agent-machine`, `move.js`) and hears only of machines the person has allowed for its project. A folder it names is the person's,
so every time a card asks them first, in a chat that runs without asking too. What it cannot move is told to it with a wake call, for it has ended its turn.

A running turn ends where it began. The next begins at the new place, by itself if one was open. `when: "now"` stops it, and does not wait for a
machine that is away (`letGo`); `state` is "now" only when that turn is over. A folder keeps where on the server its chat came from
(`fromInstance`), also from one folder to the next and when the machine is removed: that is where the chat goes back to,
unless the person names another one (`instance`). Several chats may work in one copy; each leaves it with a wish of its own (`about.leaving`, by chat). Nothing is copied to a
chosen folder and nothing fetched from it.

**A chat may begin on a machine**: a child chat (`machine` of `cbase_child_chat`, which gets the code of the chat that starts it, with its open changes) and a
scheduled job a person sets up there (`machine` of `POST …/scheduled`). It stands on the server until its copy does, but no turn of it begins meanwhile
(`about.begins` of the copy, `beginsIn` in `copies.js`, asked by `gate.js`). If the copy cannot be made its turns end with the reason, and a child reports it to
the chat above: nothing it was to do there is done here instead, unless somebody chooses its place anew. That holds when the machine is removed meanwhile too: the row of
the copy stays, without a machine (`makingLost`), and a copy a chat is to begin in is never dismissed (409 `COPY_IN_USE`).

**Where else may a child begin?** (`child-place.js`) On a machine the project of the child may use. If the project of the chat that starts it may not, the person is asked on a card, every
time, also in a chat that runs without asking (`askForMachine`): a project named by an agent opens nothing the person has not opened to that agent. In an existing `folder` there: the card stands in the chat of the parent, and there is no child before the yes, so a
no, a deadline or a machine that went away leaves none. And for a parent that works in a copy itself on the server (`machine: "server"`) or on another machine: what stands in its copy
now is fetched in the middle of its turn, the child gets a folder of its own here with it (`given` in `home.js`, also where nothing was done, and only whole), and a
copy elsewhere is made from that folder. So nothing goes from one machine to the other but over this server. The way back ends here too: no work of a child gets into the
copy of its parent, and the report says that (`away` in `../chats/report-message.js`). Out of a folder of the person nothing is fetched, so nothing is carried from there. A
fork that begins elsewhere than its parent on a machine reads the history as text: the newest part of the session is still over there.

**What may have changed while somebody was waited for?** Everything, so all of it is asked again, and the child comes last. The card names a machine and a real path: the
machine is held by its id, since names change, and the path is measured once more in the moment the chat is bound; if a link has taken its place, that is an
error (`folderApproved`, the same for a chat that moves). A turn that was stopped, an archived parent, a permission taken back or a task somebody else has taken: no child. Its folder here is made before its
row, so a crash leaves a folder at most, which the next start clears (`../workflows/half-tree.js`). A parent in the middle of a merge, a rebase or the like is told
to finish it first; repositories that were made there, are gone here or were removed there, and submodules, are named to both. When such a child is deleted and has
done nothing, its folder goes with it although it holds the open changes of its parent (`stillGiven` in `home.js`).

**Which folders can nobody choose?** Those of cbase itself: below its copies, which go to the trash with all that is in them, and below the folder of its service. A copy in
which such a folder was chosen before that rule stays as long as a chat works there (`worksWithin`).

**Who may take a move back?** Its agent, by asking for the place it is at, until its turn is over; a person at any time. **Stop** takes back what only the agent asked for
(`turnStopped` in `place.js`); a place a person chose stays chosen, but nothing begins there by itself then. When a person and the agent ask for the same, it is one move, and
the agent is woken.

**What starts from a chat that came back?** Its code is in its own folder and nowhere else, so a child chat or a workflow in the background works in that folder too
(`shared`, `../runs/own-worktree.js`), and one with a worktree of its own begins at the commit it stands at.

**Jobs and workflows** have no place of their own: they work where their chat does. A graph workflow in the background is pinned to the copy of the chat that
started it. While the machine is away an occurrence or a step waits (an occurrence in a copy goes on here if that was chosen); an occurrence says so once. What a machine refuses (stopped, not allowed, nobody signed
in) ends an occurrence with a notice and is not tried again by itself, for only a person can change it. The notice of a run names the branches.

## A copy of the project

- **What goes?** Every repository below the project: branches, tags, known remote branches, the open changes and what nobody tracks yet, open again
  there. Ignored files only if the person chose them (`machine_projects.extra_files`; never asked: `.env*`), secrets by name or first bytes and files above
  100 MB not at all; a chosen file goes whatever its size. What did not go (stashes and large ignored files too) is in the notes of the copy, in the hint for
  its agent and in the list of the copies. An access in an address stays here, whatever setting it stands in.
- **Does anything change here?** No branch, index or file. Open changes are a commit written with an index of its own; two hidden refs per copy
  (`refs/cbase/machine/<copyId>/sent`, `/base`) keep what both sides had.
- **Where is it there?** `<copies>/<project>/<title>-<id>`, with `.cbase-copy` naming it; the objects also in a mirror per project and repository
  (`<copies>/.mirror/`), so the next copy costs only what is new. Copy and mirror are left out of the backups of the machine where it can do that.
- **And when it breaks?** A lost connection only delays: the processes go on. A service or a server that died begins the step again, and the bytes that
  had arrived are not sent again. A copy that stands in `building` is wanted: the next contact goes on with it. Until it stands the chat works here.
- **How does the work come back?** At the end of every turn and of an agent that outlived one (`agentWorks` in `copies.js`), before a chat leaves, before the copy goes and when somebody asks: as branches
  `machine/<machine>/<chat>/<branch>` and `machine-open/<machine>/<chat>` for the open changes; stashes, a detached HEAD and former states below
  `refs/cbase/machine/<copyId>/`. Another working folder of a repository there (`git worktree`) counts too: its open changes are a branch
  `machine-open/<machine>/<chat>-<folder>`, its detached HEAD a hidden ref. Nothing is merged and no folder written. A name somebody works on here is left alone, the new state gets a number.
  A repository made there comes as a bundle into the folder of the chat (Outputs → `repositories`). A branch that cannot come (a history that ends
  there, content git refuses) holds nothing else back: it is a note `refused`, and holds the copy.
- **Who hears of it?** The report of a child chat names its branches to the chat above and therefore waits until they are here, or cannot come now
  (`workOf`); one that works in the same copy waits for nothing. What did not come is in `missed` of the row until the next fetch.
- **How does anybody know what is here already?** By asking the repository here at every fetch, never from the row: it may have been cloned anew. Before a
  copy goes, only what a ref leads to counts.
- **Where does a chat go on that comes back?** In a working folder of its own (`home.js`: a git worktree on the branch `cbase/machine-<chat>`), at the commit it
  stood at there, its open changes open again. The project folder stays as it is. Going there and back again uses the same folder; if somebody changed it
  meanwhile nothing is written over, and the agent is told where its work stands. Its branch only goes forward: work that does not hold what was committed here meanwhile
  gets a branch beside it (`advance` in `code-program.js`), and everybody is told the branch that is checked out there now (`branchNow`), not the one it was made with. If nothing was done there, or its instance is not the one the copy was
  made from, it goes on where it was. Such a folder belongs to one instance of one project (`../runs/own-worktree.js`).
- **And when its machine is away?** It waits, or it goes on here (`about.whenAway` of the copy, `away.js`). The choice belongs to the copy: every chat in it leaves and goes back with the others,
  into one folder. Away counts from the last connection, or from the start of this server; a machine somebody stopped or may not use any more is not "away". The old
  processes count as ended the moment the chats leave, and the service ends them with the first word it hears; before that is done nothing looks at the copy. At most one of the
  two places is worked in at any time: that is the invariant at the head of `away.js`, and `machine-away-any-order.test.js` watches it over random rows of events.
- **Back into the old copy, or a new one?** The old one: its packages, ignored files and data are there. `code-again.js` moves only repositories in which something was done here. Did both sides
  work, the copy stands at the state of here afterwards, its commits stay on their branch and its open changes are a commit on `cbase/unfetched-<chat>`, unless what comes is proved to
  hold them. A copy that cannot take that (a merge open there, a file in the way) is left as it is, and a new one is made beside it. What goes back is the folder recorded at the
  departure (`away.folder`) and never what `sourceOf` would fall back to: that is the project folder of the person.
- **What does the fetch during a turn disturb?** Nothing: it reads with an index of its own, takes no lock and runs no hook. An unchanged fingerprint is not fetched, and a slow line is asked
  less often (`backup.js`).
- **And into the project folder here?** Only by the word of a person, `POST /api/machines/copies/:id/bring`: as a commit or as open changes. The open changes here
  stay open and the staged ones staged; a conflict, a file in the way, a staged change of the same file or another git at work is a no with its paths and
  nothing is written. What fails in the middle is undone. While an agent works in that folder it is a 409 `FOLDER_BUSY`.
- **Is what comes from a machine trusted?** No. It goes into an empty repository first and from there through a fetch with fsck. Sizes are limited here, and only files that were asked for get in.
- **When does a copy go?** When somebody removes it, or with its last chat. First everything is fetched; what no fetch brings (files outside Git, a
  repository made there whose chat is gone, data of its services) is a 409 `NOT_FETCHED` with the list. After the word of a person it goes to the trash of the machine.
- **And when its workspace is deleted?** Nothing there goes, unless the person ticked it: then the copies cbase made go to the trash there (`trash.js`), of a machine
  that is away at its next contact; the gateway may have taken its permission by then, so the machine does it without one, but leaves the data in Docker. The folders are named before and after, with the work in them that is not here; what runs
  there ends, at the latest at the next contact, and nothing is carried any more. With the rows cbase forgets the folders.

## Who asks where a chat works

Everybody who asks `instanceOfChat` and its kin has a row in `server/backend/test/machine-instances.test.js`: it goes **there** through the seam
(`../runtime/onMachine.js`: a start, and the errors `noFromMachine` with `code` and 409), or it **refuses** with a code and a text. Nothing goes on
in the project's folder on this server instead. A new caller without a row is red. The locks, the idle state and the stop of a project's
container do not concern such a chat; only deleting the project does.

Refused so far, each with a sentence: a worktree of its own there (also for a subagent), the
code map, the debugger, the browser, a ZIP of a folder, and everything that is a thing of a project container (`MACHINE_PLACE`).

## What does not belong here

Giving a permission (only the machine or a phone it knows does), anything about one operating system (`machine/platform/`).
