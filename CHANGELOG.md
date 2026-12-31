# Changelog

All notable changes to cbase are recorded here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and
versions follow [Semantic Versioning](https://semver.org/) as [VERSIONING.md](VERSIONING.md) defines it; before 1.0, a minor release
(0.x.0) may break compatibility. A switch-off is announced under "Deprecated" in an earlier release.

## [Unreleased]

## [0.23.3] - 2026-12-31

### Fixed

- Web and Mac app: opening the menu of a chat while one of its child chats works no longer ends the whole page with "Application error". The menu says which child chat is still at work.

## [0.23.2] - 2026-12-29

### Changed

- The lamp of a working chat blinks once a second, softly, instead of flashing twice.
- The mark of cbase in a working chat turns into a wave, a knot and a ribbon in space and back again. Where there is more room, at the start, while something loads and in an empty chat, it goes
  through seven shapes, among them a double helix, a wound ring and a globe. It stands still in a window nobody works in and with reduced motion. On the web and on iOS;
  there it goes through the shapes once in an empty chat and then rests, to spare the battery.

### Fixed

- iOS: in a task list that stands in the history the item an agent works on turns a ring while the turn runs; it stood still.

## [0.23.1] - 2026-12-29

### Added

- A window nobody works in stands still: on the web and in the desktop app every endless animation is paused as soon as the window loses the focus, and the accent colour turns grey until it is
  back. What waits for you stays amber. The desktop app has to be this version or newer; an older one goes on as before. On iOS the system does this itself.

### Changed

- The turning hexagon is gone. In the chat list, the tabs and at the top right a lamp flashes twice, as on an aircraft, while a chat works; it burns steadily when there is a new reply, and in amber
  in the tab and at the top right when something waits for you. In the chat itself the mark of cbase unrolls to a wave while the agent works, also while something loads. On the web and on iOS.
- The ring at the task an agent works on turns as long as the chat is at work, also while the agent waits for something it started.

## [0.23.0] - 2026-12-29

### Added

- A chat that starts a child chat can name another project of the same workspace for it (`project` of `cbase_child_chat`, the name or the id), also if it has no project
  itself. The child works in that project: its accounts, skills, MCP servers, instructions and allowed machines are those of that project, and a worktree or a copy on a machine is
  made from it. Nothing of the folder, the branch and the open changes of the chat that starts it goes along, and the answer says so. A fork into another project is refused.
- A child chat can start another chat beside itself (`sibling` of `cbase_child_chat`). The new chat belongs to the same parent chat and reports there, and the parent chat is told at once
  who started it, with which role and task. Place, model and permissions are those of the chat that starts it.
- You can put a chat that exists under another chat of the same workspace, with a role and with when its reports wake that chat, and take it out again: "Add to a team…" and
  "Take out of the team" in the menu of a chat, on the web and on iOS. The chat keeps its history, model, folder, permissions and project and brings its child chats; in the
  list it stands below its parent. The agents hear it in front of their next turn; nobody is woken for it. A board the chat had of its own rests while it is in a team and is there
  again afterwards; the tasks its chats are working on go with them. While a question to you is open on the board, the chat cannot go. Not for the chat of a scheduled job, the child
  chat of a workflow or a chat in the archive. No tool of an agent does it; an agent with a shell outside a project container could reach the route, like that of the board.
- If a child chat is to begin on a machine that only the project named for it may use, you are asked on a card, every time.
- The report of a child chat from another project names that project.
- HTTP API: `POST /api/chats/:id/child-chats` takes `project` and `sibling`, and its answer names `project` and `parent`. A delivered report can carry the state `started`.
- HTTP API: `GET /api/chats/:id/parent` says under which chats a chat can be put, `PUT` with `parentId`, `role` and `wake` does it (`parentId: null` takes it out).

### Changed

- Messages in a page are a quiet line now, on the web and in the iOS app: text in the normal colour with a small sign in amber, red or green in front, instead of a filled
  box. Buttons in them are text links. Marks such as "unsaved" or "writes" are a dot beside muted text.

### Fixed

- A server that ended in the middle of the start of a child chat could leave a chat without a task that never began. The chat, its place and its first message are written together now.
- Filling in a password asks the browser whether its profile leads elsewhere. If one of the pages it asks never answered, filling was refused as "busy" after half a minute. Such a
  page is replaced by a new one after a few seconds now.
- A parent chat that is moved to a folder leaves its child chats that stand in another folder where they are; they lost the context files of theirs.

## [0.22.0] - 2026-12-29

### Added

- A chat that works in a copy on a machine can go on on the server when that machine is away: "Go on on the server" in the menu of its place, with a default and
  the times per project on its "Instances" tab. After five minutes without a connection, and only if there is something to do, the chat goes on with the state
  fetched last. When the machine has been back for two minutes, the chat returns to its copy with its commits and open changes; what had not been fetched from
  there stands beside it as a branch. The agent and the history say every move, and name what was made on the server and does not travel (ignored files, stashes).
  A chat you put on the server yourself stays there. Without the choice a chat waits, as before; with it, the waiting line says when it goes on on the server.
- Work in a copy on a machine is also fetched every few minutes during a long turn, commits and open changes, and only when something has changed.
- HTTP API: `GET` and `PUT /api/chats/:id/machine/away` read and set what a chat does when its machine is away (`whenAway`: `wait` or `server`), and the event
  `machine_away` tells a change. `GET /api/projects/:id/machine` is new; it and its `PUT` carry `whenAway`, `awayMinutes` and `backMinutes`. `goesAt` says when
  a chat that waits goes on on the server.

### Fixed

- A chat that comes back from a machine into its folder on the server no longer replaces a file there that Git ignores by one of the same name it brings. The folder stays as it
  is, and the chat hears where its work stands.
- A chat that comes back from a machine more than once no longer goes into its earlier folder on the server while a child chat or another chat works there. Its commits and open
  changes were checked out under the running turn of the other one. It gets a new folder now, and the earlier one stays with whoever works in it.
- A chat that is deleted for good while the end of its last turn is on its way home from a machine leaves nothing behind on the server. A note about its files there stayed.
- A turn on the server no longer waits for a machine whose connection broke while the end of the chat's last turn was being fetched from it. The agent is told that
  this end is missing, and what arrives later no longer replaces the newer memory of the chat.
- The deploy tool no longer takes an iPad within reach for the iPhone to install on. It says that no iPhone is connected instead of failing in the build.

## [0.21.0] - 2026-12-28

### Added

- A chat that starts a child chat can have it begin in a folder that is on one of your machines already (`folder` of `cbase_child_chat`), also without a project. Nothing
  is copied and nothing comes back. You are asked on a card every time, also in a chat that runs without asking; after a no, or if the folder or the machine is not
  there, no child is started. If another chat works in that folder, both agents are told.
- A chat that works in a copy on a machine can send a child to the server or to another of your machines (`machine`: `"server"` or its name). The child gets a folder of
  its own with the commits and open changes of its parent as they are at that moment. Its work stays on its branch on the server and does not come into the parent's
  copy; the report says so. Out of a folder that is not a copy nothing is carried, and the error says what is possible. In the middle of a merge, a rebase or the like
  no child is started, and the parent hears how to end it. Repositories the child does not have, submodules among them, are named to both.
- A project can be renamed, on the web and in the iOS app: "Rename" in the menu of its row. Its folder keeps the name it was made with. Every open window and
  device shows the new name without a reload, an open agenda and the sheet that moves a chat too. A name of blanks and invisible characters alone is none.
- HTTP API: "init" of `GET /api/events` carries `uiLang: { lang, zone }`, and the event `ui_lang` tells a change.
  `PUT /api/ui-lang` takes `chosen: true` when a person chose the language.
- HTTP API: beside `ACCESS_REJECTED` and `SUBMODULE_ACCESS` a source of a project's setup carries `reason` (`token`, `password`, `right`, `host`) and `why`, the sentence
  for it; the answers of the Git routes with `authRequired` carry the same `reason`. `said` is what the host itself wrote.
- HTTP API: `GET /api/machines/:id/folders` and `GET /api/machines` also take `workspaceId`.

### Changed

- A folder below cbase's own copies, or below the folder of its service, can no longer be chosen as the place of a chat on a machine: a copy goes to the trash with all
  that is in it. A chat that works in such a folder already goes on there, and that copy is not removed as long as it does.
- HTTP API: `PATCH /api/projects/:id` refuses an empty name (`NAME_MISSING`) and one of more than 120 characters (`NAME_LONG`), which it used to cut, and the
  event `project_renamed` (`workspaceId`, `projectId`, `name`) tells a change.

### Fixed

- A chat its agent moves to a folder on a machine works in exactly the folder on the card. If a link has taken its place before you answered, the chat stays where it is.
- A child chat with a worktree of its own is created only when that worktree stands. If the turn that asked for it is stopped, its chat archived or the server ends meanwhile,
  there is no child without a task any more, and the half-made worktree is cleared away.
- Bringing work back from a machine names a cherry-pick or revert that is still going on between two commits, and files left in conflict, as not finished.
- Signing in to Claude Code or Codex on a connected machine, on the web and in the desktop app, shows its console again. It said "node-pty not available"
  although the sign-in had started there. A console that gives up now ends what the server started for it.
- A chat that is not begun yet and belongs to no project can go to a connected machine: its folders are shown when the workspace is allowed there, on the web
  and in the iOS app. Where a server and an app of different versions do not understand each other in this sheet, it says so in plain words.
- A newly connected machine is called as its computer is named ("MacBook Pro"), no longer as the network calls it. `--name` still goes first, and one that
  is connected already is renamed in the settings of your machines.
- Your devices in the settings of the logins, and what an import of sign-ins came from, name a Mac as its person named it, no longer as the network calls it.
  A Mac that is listed already keeps its name until Touch ID is switched on there anew.
- The server writes in the language of the app you are using. With one device in German and another in English, the one opened last decided until the next
  start, so a line about a chat that moved could stand in English in a German app. The web and the desktop app now say theirs whenever you come back to them
  or click, if another device has said something else meanwhile. Language servers keep running then; only a language chosen in the settings restarts them.
- A language chosen in one window holds in every window of the browser or the desktop app at once. One that still had the old language put it back as soon as
  it came to the front.
- Moving a chat to a connected machine: a program that is missing there is loaded in the sheet itself, and signed in to there, with the same controls as in the
  settings. Its button used to close the sheet and open the settings of the machine at the top. While a folder in Documents, Desktop or Downloads is read, a
  quiet line says that the system there may be asking its person; and a chat without a project says that a copy needs one. On the web and in the iOS app,
  where a program that is being loaded can now be cancelled too. The sheet also says when the machine is away or loads something else first, follows what
  another window or device does there, and drops a reason that is over.
- When a Git host refuses the access that is stored for it, the row of a new project, the Git bar and the apps say what is wrong with it: the host does not
  accept the token, GitHub takes no password but only a personal access token, or the token has no right to this repository. It said only that the access was
  rejected. Any other reason (an address that is not allowed, a suspended account, terms to accept) is told in the words of the host, and what the host wrote
  stands quietly below. Where no access helps, as with an archived repository, nobody is asked for one. The form for an access to GitHub asks for a "Token"
  and says what the token needs.
- What a Git hook prints is shown as it is, also when it reads like a refused login: the Git bar asked for an access then, and the hook's text was gone.
- An agent that creates a skill in a project whose name two projects of the workspace have is told so, with their ids; the skill went into the first of them.
- Stopping the agents of a connected Mac, or ending what a chat runs there, no longer says that everything has ended while a program that keeps handing itself on goes on.
  On Linux this was put right before.

## [0.20.0] - 2026-12-28

### Added

- When a provider refuses a turn even after cbase has left out everything that may be the reason, the chat says once what is left: other words, or /clear, which
  keeps the work in the folder but begins without the conversation. Only when the provider says that it refuses, not for a line that broke or a certificate.
- HTTP API: `POST …/files/present` (projects and workspaces) says which of the named files are there, hidden ones too.

### Fixed

- iOS: uploading files, folders or photos into a project folder asks before it overwrites files that are there already, as the web does: overwrite, skip, or
  cancel. If the folder cannot be read, nothing is uploaded. There is one upload at a time, and leaving the project ends an open question.
- Uploading a folder over itself, on the web and in the app, asks about the files in its `.git` as well; the tree hides them, and they were replaced unasked.
- iOS: what you wrote is no longer lost unasked. Discarding the unsaved text of a file asks first, and so does leaving the hooks page, a chat's role, a new
  project, a repository to clone and its access, a start command, a new user, and the access of a provider, GitLab or ngrok; an answer typed into a question
  or a waiting workflow, and a note not filed yet, are still there when you come back.
- The menu of the desktop app is German when the app is.
- A sign-in from the vault is sent also when the page rebuilds itself just as the password has gone in; before, it was taken for sent and ended as unclear.
- A further Codex account whose new sign-in is broken off is shown signed out: Codex has taken the old login back by then, and every chat with it failed.
  On a Mac the refusal of a first Claude account that is connected already says that its login stays in the keychain.
- Models only a further Claude account has are offered as soon as its own sign-in has fetched their list, not only after something ran with it.
- If the browser that `CBASE_CHROMIUM` names is not there, none is started and the message names it; before, the installed Chrome was taken without a word.
- On a Mac nothing is left behind any more when a service, a language server, a command or a monitor of an agent is ended in the very moment it starts another process.
- With more than 300 files in conflict the git bar and the app say how many there are and that the list is cut off; the ones left out were counted as staged.
- After /clear a message the provider refused before no longer counts: with OpenRouter the first refusal in the new conversation was taken for the second in a row.
- A rename or a fix of the language service that reaches one file under two names (a linked folder) writes it once, instead of stopping in the middle of the change.
- On a connected Mac without Apple's developer tools an agent that tries `git` or `python3` gets an error it can read, and nothing the service starts for it, nor
  your shell profile when the service reads it, opens the system's dialog to install them. In your own terminal there it still asks. `xcode-select -p` answers
  such an agent with a folder that does not exist.
- `deploy machine --unsigned` says that the package was only built, not "rolled out", and refuses `--commit`.
- `deploy machine` without a key for Apple's check (`mobile.apiKey`) builds and uploads nothing and says so: no connected machine would take the package.

### Security

- A new version of the service for connected machines, and the first one the desktop app installs, is taken only if Apple has checked the package. A package that
  is only signed is refused. The proof lies in the package, so the machine does not have to reach Apple.

## [0.19.0] - 2026-12-28

### Added

- "Your machines" in the settings (with a gateway): connect a machine of your own with the code it shows or by a click in the desktop app, choose which
  workspaces and projects may work on it, see what is installed and signed in there, stop everything on it at once, and remove it again: its turns end
  first, then their work is fetched, and what cannot be fetched is named before. A permission holds only after it was confirmed at the machine or with
  an iPhone it knows; a page or an agent cannot confirm it. A machine you have not seen yet is marked at the gear.
- Locking an account in the administration also stops its connected machines, one that is not connected at its next contact, and the question before says so.
  What was allowed there stays allowed; after unlocking, the person starts each machine again.
- A coding chat can work on one of your machines, chosen where its instance is chosen, also for a chat that has begun and with Claude, Codex and
  OpenRouter alike: in a copy of the project, whose work comes back as branches of its own, or in a folder that is there. Before it moves it says
  which files outside of Git go along, first of all those with secrets by name (the `.env` files, if you choose nothing else), what ends, and whether
  it runs there without asking; a machine that cannot be chosen says why. The chat shows where it works, when its machine cannot be reached and what
  goes on there meanwhile, and its git, files, terminal and tabs are those of the folder there. An approval says on which machine it would happen;
  what did not go along with a copy, or did not come back, is named at its folder; and the report of a child chat names the branches its work stands
  on here.
- On your machine Claude and Codex use the sign-in of that machine, whichever account the workspace has chosen: a chat that waits there for its limit
  is not offered your other accounts, their limits do not hold it, and it goes on at once when you move it to where another account is signed in.
- The services of a project run on your machine too, in the folder of the chat that works there: started by you or by an agent, with their state,
  output and address at the chat ("localhost:3000 on MacBook"). Compose services get names, volumes and ports of their own and can be reached from
  that machine only, so your own containers stay untouched; also when a script starts them, except that its ports are as open as its file says, which
  is then told. What is missing there (Docker, a program, an image for its processor, a taken port) is said before anything starts, and nothing is
  installed. A service goes on while the machine or the server is away, is started again after an update of cbase on the machine, and ends when no
  chat works in its folder any more.
- Errors, go to definition, rename and format also work in a folder on your machine, once you set up the language servers there (about 30 MB)
  and say in the editor, once per folder, that you trust it: they also run programs that lie in the folder. An agent cannot say so for you.
- An agent can work with your machines as well (Claude, Codex and OpenRouter): it sees those allowed for its project and what is missing there, moves its own chat to one
  and back (`cbase_machine`), and starts child chats on one. Such a child begins with the code of the chat that started it, open changes included, and its
  report names the branches that came back. For a folder of yours it asks every time. Stop also ends a move it had asked for. If the machine of a child or of a
  scheduled job is removed before it could begin there, or its copy cannot be made, nothing runs on the server instead until you choose that.
- A chat that comes back from a machine goes on in a working folder of its own, on a branch of its own, with its open changes open again. The project
  folder on the server stays as it is until you bring the work in, or tell the agent to. The chat says which branch it is on. Commits made in that folder
  meanwhile are kept: work that went another way on the machine gets a branch beside them. Child chats and background workflows the chat starts work with that code too.
- A scheduled job can be set up on one of your machines. A run that is due while the machine is not connected waits for it and says so once; its notice
  names the branches. What only you can change there (stopped, not allowed, nobody signed in) ends the run with a notice and is not tried again by itself.
- Before the services of a project first start on a machine, the chat asks whether they get the data of the server or start empty, with the size, and
  names what is not copied; the copying can be cancelled. Users of a PostgreSQL database come along by name, without passwords and rights. Data that is
  there already stays, unless you replace it, per database, also later with "Data …" at the service. Where several machines may work on a project, its
  "Instances" tab has the one agents take.
- The desktop app connects the machine it runs on: it names the account, the server and what a connection lets in, loads the service, checks that it was made by
  whoever made the app, and the system asks once more. A cancel or a crash leaves no half connection. In the same window you choose the projects, show the code for
  an iPhone, see what is there and what ran, and disconnect or remove everything again, with the sign-ins of Claude Code and Codex or without them; another account
  never finds those. "Stop Agents on This Machine" in the menu ends everything at once, also without a server, and also where the service there hangs or is gone. The page of a server can bring this window up, but it can confirm nothing in it. This needs a signed app and a signed package; without them it says so.
- The iOS app has "Your machines", the place of a chat with the services there, and the machine of a new scheduled job, too, with the same words. An
  iPhone can be the one that confirms: scan the code that `cbase-machine phone` shows on the machine, and from then on permissions, and starting again
  after a stop, are confirmed with Face ID or Touch ID, also from afar. It signs exactly what stands on the screen, with a key that never leaves the
  phone and ends when a face is added, after which the phone can be added again; the code never passes the server.
- Deleting a workspace deletes nothing on your machines, unless you tick that the copies cbase made there go to the trash of their machines, those of
  a machine that is not connected at its next contact; a folder of your own always stays, and what could not be moved is named. The question before it
  names every folder there that belongs to it, on which machine, and whether it holds work that is not on the server or databases in Docker; so do the
  notices afterwards, on the web and in the iOS app. It says on which machine a turn has to end first, ends subagents, monitors, terminals and moves
  there, also on a machine that is not connected, at its next contact, and takes away the permissions of the workspace and its projects. Stashes and
  states without a branch that came back from a machine count as work that exists only in the folder on the server.
- The model of an OpenRouter chat works on the server and its tools on the machine: files, search, commands, hooks and monitors. Your key stays on the
  server. Without a connection the running command finishes there and its result counts once; the next step waits until the machine is back. After a
  restart of the server the command goes on as well, and the turn goes on from where it stopped.
- "Always allow" holds where you said it: a permission given for work on a machine holds on that machine only, and one given on the server does not hold
  on your machines. The list in the settings names the machine, or says that it was removed.
- The reason below a menu entry that cannot be chosen is no longer faded with its name.
- Open agenda items nobody has touched for three days no longer go under. The agenda keeper comes back to them, a few at a time and also in a
  chat that has been quiet for long, reads what the chat has said about each since, and tells the agent once, with its next message, which are
  probably settled or moot, with the passage that says so. It closes none of them itself.
- The agenda an agent reads says how long an open item has been untouched and names the oldest first with the request to check them. Notes of
  older items are cut there, so a long agenda takes much less of the context; the whole note is one call away. In the app nothing is cut.
- The agenda says when the agenda keeper does not get through on a chat, since when and why, for example without credit at its provider.

### Changed

- An account that is connected already is not connected a second time (since 0.18.0 it stood there twice and shared one limit): the sign-in, or the
  OpenRouter key, is refused with the name it is connected under, and nothing of it stays; its login is only deleted on the server, not signed out at
  the provider, so the other one stays valid. Claude is told by address and organisation, Codex by person and workspace where the sign-in names both.
  Signing in again to an account works as before, and accounts that are there twice stay.

### Fixed

- What the agenda keeper could not read because its provider failed is made up for later, also when nobody writes in the chat any more.
- When the server restarted at the moment a queued message went to the model, the message could be missing in the history, or the turn before it was done
  again. Message, turn and queue are now written together before the model gets it, with Claude, Codex and OpenRouter alike, on the server and on your
  machines. The same holds for steered messages, answers to a question of the agent, reports of child chats and the board, and wake-ups: none is lost.
  In the worst case the model reads one again when an interrupted turn on the server is repeated.
- The report of a subagent that finished right before the server ended, or whose chat had not read it yet, was lost. It comes after the restart now, once,
  also for the step of a workflow. A step on one of your machines now also hears itself that the restart ended its subagent; before, only the chat
  heard it, after the step.
- What an OpenRouter chat and its subagents had consumed when the server ended in the middle of a turn was missing in the consumption. It is counted now.
- With an OpenRouter chat, a `PreToolUse` hook that does not answer in time is no longer silent: the result says that the tool ran without it.
- A file an agent was writing in a project container or on a machine could keep only its first part when the connection to it broke. Now it stays as it was.
- Messages no longer get lost, and finished work is no longer done again, without a restart either: a report or notice that arrives too late for the
  running turn counts as a turn of its own, so a restart or a usage limit repeats that alone; one that had just gone into a turn you stop or steer
  reaches the next one; a message handed to a Claude or Codex process that ends at that moment goes to a new one. When a machine loses its session or its
  process in a later turn, also while the server is away, the chat goes on with that message, not with its first. Two messages steered one after the other both survive a restart, and so does
  your answer to a workflow while a model still reads it.
- If the database cannot write for a moment, a waiting message, a report or a wake-up stays where it is, is shown, and goes out as soon as it can.
  Before, it could stand there until the next message, get lost, or end the server. The same holds for an answer: it comes into the history in its
  place, and the chat shows as running until then.
- A turn the server was interrupted in is always taken up again. A message, wake-up, report or scheduled run that came in the seconds after a restart
  could take its place; now it waits its turn, and Stop works in those seconds too. The same for a turn that waits for the usage limit while its process
  answers something else, and for a message sent while an agent finds that its session no longer exists.

### Security

- Packages with known holes are replaced: Electron 44.13.3 in the desktop app, `ws` 8.23.4 in the server and in the service on a machine, Next.js 15.5.31 for
  building the web app, and smaller ones below them.

## [0.18.0] - 2026-12-27

### Added

- Several accounts per provider: connect more Claude and Codex subscriptions and more OpenRouter keys under Settings → Providers. In the settings of a
  workspace you choose which account its chats, agents, workflows, scheduled jobs and new terminals use; without a choice it is the first one.
- At a usage limit, a waiting chat offers your other accounts. Choosing one counts for the whole workspace, and everything there that waits for this
  provider goes on at once. Nothing changes accounts by itself, and a running answer ends on the account it began with.
- With another account to choose, a chat whose credit is used up waits for the choice instead of ending. It is tried again once a day, twelve
  times at most.
- Usage, limits, credit and consumption are kept per account, and the consumption can be filtered by account; it begins with the account of the open
  workspace. With several accounts the ring in the header names the one it stands for.
- Another Codex account can sign in with a code, in a browser or on the phone without the desktop app ("Use a code instead").
- Your own logins in the browsers of cbase: step into a sign-in form and cbase offers the login of your vault that fits the project, the workspace or
  everywhere. In the streamed browser (web, desktop and iOS app) you confirm with a passkey, Touch ID, Face ID or your password, cbase signs you in and asks for a
  one-time code where the website wants one. If an agent waits for the same sign-in, your yes answers it too. In the desktop app's own browser cbase fills the
  form in and you send it.
- Both browsers suggest a strong password in forms for a new account or a new password. It is in your vault before it is in the page, and stands under
  "Suggested, not confirmed" in the logins until you save it as a login, for at most 90 days; the list says until when.
- After you signed in there by hand, cbase offers to save the login, with "Not now" and "Never for this website"; the settings list those websites and
  take them off again. A password that is replaced this way is kept at the login for 30 days.
- The desktop app takes over what you have in Chrome, Edge or Brave on your Mac. Passwords go into the vault. Sign-ins (cookies and Local Storage) go,
  website by website, to a workspace or a project, whose agents are then signed in there; on the way only your own container can read them. Nothing is
  chosen for you, and the accounts of the AI providers and your cbase server are left out. Where macOS allows it only with Full Disk Access, the app
  says what that means and reminds you to switch it off again.
- The websites taken over are listed per workspace and project, with "Remove" (web, desktop and iOS app) and "Refresh" (desktop app).
- The desktop app also imports logins from the CSV file of another password manager, as the web does.
- "Credentials" of a workspace or a project has two parts, "Values" and "Logins". "Logins" shows which logins agents may ask for there and where each
  comes from, with a switch for each login of that place itself and "Allow a login here". What comes from the workspace or from everywhere is
  changed there. It says beforehand where agents will have to sign in again.
- Workspace settings, behind the gear at the bottom of the left rail of Coding: rename the workspace, see what is in it, and delete it.
  In the iOS app the gear stands at the bottom of the right drawer and at every workspace in the lists of workspaces.
- A whole workspace can be deleted. The question before it names what goes for good, in numbers, and which running work has to end first, with the
  way there, and which background work and terminals it stops; the name of the workspace has to be typed. Its files on the server are deleted only when
  that is ticked, and then what exists only in the folder is named first: commits, changes and stashes of every repository in it (submodules, worktrees
  and clones in ignored folders too), files git ignores (without dependencies and build output), files under no version control, and what could not be
  read. If any of that has changed before you confirm, the background work is stopped, nothing is deleted, and you are shown what it is now. Only what
  changes while the project containers are already being removed is found later; the message then says that they are gone. Only the folder cbase itself
  created for the workspace is ever deleted. If a step fails, the answer says what is already gone, and deleting again goes on from there; what could
  not be deleted is named.
- When a workspace is deleted, every other window and device leaves it by itself and says so. Places in the vault that name it or one of its projects are taken out
  of the logins, and public links to files of its chats end. A login that is left without a place stays in the vault, and no agent can ask for it;
  replacing its password after a sign-in gives it the place chosen there. The sign-ins kept for the workspace and its projects go with it, and what was
  imported for them; the question before it names the number of imported websites.

### Changed

- OpenRouter: used-up credit, a used-up key limit and a used-up budget are recognised as a limit, also with a single key. The chat says so instead of
  showing the raw error, and with a budget whose reset is known it waits for the reset and goes on by itself. An error in the middle of an answer no
  longer passes for an empty answer, and without a saved key a run says where to add one and sends no request.
- `GET /api/usage/consumption` and `/api/usage/history` name the account they counted (`account`, null = all of the provider); `?account=` counts one.
- Roll this version out with `--gateway`: with an older gateway the browsers of projects keep no sign-ins, and in a workspace that has projects and was used
  before this update no browser does. `./deploy server` and `./deploy all` stop without it.
- A project can have accounts of its own: as soon as a login is allowed for it by name (also beside its workspace or another project), or a website
  was imported for it, everything its browsers change stays in the project, whatever website it is. Its browsers still start with the workspace's
  sign-ins beside their own. A new sign-in there counts for this project only, and a website that renews its sign-in there may ask for it again in the
  workspace. A website that keeps its sign-in in Local Storage may ask for it in the project, although the workspace is signed in there: once the workspace
  has a new cookie at a website, what the project had taken over of its Local Storage goes, so that two accounts are never mixed.
- After this update sign in again in every workspace in which a project has a login of its own, in the workspace and in its projects: an older version
  mixed their accounts in the browser profiles, so none of them is taken over. Everywhere else the workspace stays signed in, and you sign in again
  only where you were signed in nowhere but in the browser tab of a project.
- The sign-ins of the agents' browsers are kept per workspace and project instead of in the browser profiles. The next browser has a sign-in within two
  minutes, also one a subagent made, and the browser tab of a project shares them, cookies and Local Storage. Only a sign-in you make by hand in a project
  without a login of its own stays with the chat or agent you made it in for 15 minutes, so that you can still save it for the project alone; if the server
  restarts in that time, it is lost.
- A `claude` you start by hand, in the folder of a workspace or of a project, keeps its sign-ins in its own browser profile and no longer exchanges anything
  with the browsers of cbase, neither cookies nor Local Storage.
- `DELETE /api/workspaces/:id` needs the name of the workspace in its body (`{ "name": "…" }`); `"files": true` also deletes its files and needs `"seen"`, the mark of
  `GET /api/workspaces/:id/deletion/files`.
- The CPU of services, projects and instances counts in shares of the whole machine (web and iOS), like the machine's own CPU and cbase's part
  beside it. Before, 100 % was one core there, as Docker reports it. The tooltip says the unit (iOS: the ⓘ in the performance display and on an
  instance's page; in the rows of the Apps tab VoiceOver reads it).

### Fixed

- A verdict or a compaction that runs at another provider than its chat waits for the limit of that provider, not for the one of the chat.
- Web: a menu opened inside a sheet no longer appears behind it.
- Deleting a workspace left things behind: its browser profiles, code maps, service logs and notices, settings of its projects, and rows of question
  chats and interrupted turns.
- The CPU in the performance display is the CPU use now: the share of all cores that was busy since the last measurement. It was the load average
  divided by the cores, which counts waiting work and lags by minutes, so a machine that was 13 % busy could stand red at 100 %. The load of the last 1,
  5 and 15 minutes is in the tooltip (iOS: behind the ⓘ), and beside it the share of the cores that waits for the disk, so a machine that is stuck on
  its disk does not look idle. A server from before this version still shows its load, under that name.
- The Apps page (web) names a copy by its whole name again. It cut off the first letter: "k1" stood there as "1", and "Remove" asked for a copy
  of that name, which does not exist.
- Deleting a project ends its browsers. Before, a chat that was left over went on in the one that was signed in for the project, and the profile of the project's
  browser tab stayed on the server.
- Signing out in one chat's browser no longer comes back from another one, and a chat with an outdated sign-in no longer signs out the others.
- When you declined a sign-in and then answer, mention or give a task to the chat on the board, it may ask for that website again, as after a message
  in the chat.
- When you move a chat to another project while its agent waits for a sign-in, you are offered the logins of the project whose sign-ins its browser has.
- Changing where a login is allowed no longer overwrites what another device changed in the meantime.
- On a Mac, a helper program that was started in the very moment its program was being ended could stay behind. It is ended as well now.
- On a Mac, a browser that came to a halt while it was starting kept you waiting for a minute and then failed. It is started once more after 15 seconds.
- After a sign-in at a page that never comes to rest, cbase could say it did not know whether it had worked, although the page had long shown it.

### Security

- The profile of a browser that has ended no longer contains cookies, and those an older version left in the profiles of chats and projects are removed,
  also where you were signed in nowhere else (see "Changed").
  Only the profile of a `claude` you start by hand in a workspace folder keeps its own.
- Before an agent gets a browser, a password cbase suggested is taken out of the page, and open offers to save a login are dropped.
- What the vault and the kept sign-ins do not protect from is in the README, "Limits of the vault and the sign-ins".

## [0.17.0] - 2026-12-26

### Added

- A board for every tree of chats, shared by all chats of the tree and you: tasks with a status, somebody they belong to and prerequisites,
  decisions, questions, and pinned rules that every chat of the tree is told in full. It is there in every coding chat, also without child chats:
  in the `+` menu (web) and in the ⋯ menu (iOS). A chat is told the rules again when its context was compacted: with OpenRouter at once, with
  Claude and Codex at the beginning of the next turn. Entries and replies keep their earlier wordings, and what is deleted lies in a trash first.
- Agents use the board with `cbase_board`, in chats of Claude, Codex and OpenRouter and in trees that mix them. A chat is woken when a task is
  given to it or can begin, when it is mentioned, when you answer it, and for entries it follows; what an agent does wakes others when its turn
  ends, so several changes arrive as one message.
- Agents can give you a task or ask you a question on the board. You get a notice that opens the entry, and your answer wakes who asked. Before
  you send a reply, the entry says whom it reaches.
- If a provider refuses messages because of the words of a board entry, the chat is from then on only told that the
  entry is there, until its wording or the chat's model changes, so a rule the provider does not accept cannot block a chat. A line in the chat
  names the entry. The same goes for the report of a child chat: the chat learns its state and how to read it.
- A child chat can be started for a task of the board, and its report moves that task: one report for chat and board.
- What you wrote is marked as yours. An agent that changes a text of yours makes it its own, and every change stands in the history by name.
- The board can be saved as a Markdown file in the project. Before a chat is deleted, archived or moved out of its tree, the question says what
  becomes of the board and of its unfinished tasks.

### Changed

- A chat with an unfinished task on a board, or with an open question to you there, is not archived automatically.
- For the board, roll out with `--gateway`: with an older gateway a push notice about an entry opens only the chat. Older iOS apps show a message
  from the board as a plain message card.

### Fixed

- A chat could get stuck for good when the provider refused a message, or what a tool brought in (content filter, invalid content, too long): it was sent again with
  every further message, so each of them failed too. The second message in a row that is refused is now sent once more without the refused one, and if need be without
  the history, until it is answered. The agent is told what is missing, and a line in the chat says so. This works with Claude, Codex and OpenRouter. If nothing helps, for example because a
  sign-in is over, the chat keeps its session and every message. The history goes last, only when the provider says that it refuses the input, and neither a stop, a usage limit, an
  overload nor a restart of the server in between costs it.
- `/compact`, the automatic compaction and the summary at a provider switch no longer fail because of a message the provider refused before: it is left out, and the
  summary is told that something is missing there.
- While the browser is locked for a one-time code, the sign-in card offers "Start anew in the browser" instead of a button that led to a browser
  nobody could use, and the browser itself says that cbase is signing in there (web and iOS).
- A screenshot, a recording or a sign-in an agent asks for takes the tab the agent works in or has gone back to, not the one the person has
  open, and a recording begins with the page as it stands.
- Models over OpenRouter get only images in a format they take: large photos are made smaller first, and for an SVG or BMP the model is told why it
  does not see it. An image file is read by its content, whatever its name says. Before, one such image could fail the whole message.
- When one of several uploaded files fails, the others are uploaded all the same, and one message names what is missing and why (web).
- Attachments keep their names, and a message whose attachment is gone is refused with the file's name instead of being sent without it.
- iOS: a text typed as an artifact stays in its sheet with the reason when saving fails, and a message names every file that could not be uploaded.
- iOS: a sheet in which you typed something can no longer be pulled away by accident; its close button asks before the text is discarded.
- iOS: the keyboard no longer turns "--" into a dash or straight quotes into curly ones where code is written: MCP arguments and variables,
  credentials, the code editor, the terminal's command line and artifacts.
- iOS: a message waits for photos and files that are still being fetched, and files that cannot be read are named instead of left out silently.
- iOS: changing one setting of a chat no longer resets the others to an older state.
- iOS: notifications are held back only for the chat that is actually on screen.
- Stopping a service by its port can no longer hit a process cbase itself runs in when the machine is too busy to answer in time.
- The bell counts new entries correctly after switching accounts or servers, and keeps what was seen per account (web and iOS).
- A chat no longer looks as if it were running when a limit or another gate holds the turn a message should begin (web and iOS).
- Desktop app: the keys for back and forward in the browser go exactly one page.

### Security

- An agent inside a project container cannot write on the board in your name. One that works outside of a project container can, as with
  everything else on the server of its user (README.md, "Security").

## [0.16.0] - 2026-12-26

### Added

- A password vault for website logins, one per account ("Logins" in the settings of the web and iOS apps, a window of its own in the
  desktop app). Logins are encrypted on your devices; the server sees only the website and the user name. The vault opens with your cbase
  password, with Face ID or Touch ID in the apps, and with a passkey in the browser. The browser needs https and a host name for that
  (`http://localhost:7719` works, `127.0.0.1` does not) and a password manager whose passkeys can open the vault; otherwise use the apps. If you
  forget the password and no device or passkey opens the vault any more, the logins are lost.
- Agents can ask for a sign-in (`cbase_login`). A card in the chat names the website and the agent's reason; you confirm a login from the
  vault, type one, do it yourself in the agent's browser, or decline. cbase types the login into the page, and the agent never sees it. If you
  are not in the chat, you get a notice, and the agent waits. The card says when the website asks for a second step, when a field is too short
  for the password, and when it is not clear whether the sign-in worked. In a browser in which a certificate warning was clicked away nothing is
  typed. When a cookie banner covers the form, the agent is told to close it first. All of this works in chats of Claude, Codex and OpenRouter.
- You choose for each login in which workspaces and projects agents may ask for it. A standing permission lets a login be used without asking;
  it is only for websites over https, has limits per hour and day, a log and a notice for each use. The switch says what it means: the server can then read this login, and any
  of your agents that runs commands there could get at it.
- One-time codes: a login can keep the key for them. cbase then fills in the code, or shows it for copying.
- Import logins from a CSV file of Chrome, Safari, Firefox, 1Password, Bitwarden or any other table (web). Whatever does not get into the
  vault is named before you are told to delete the file.
- Chats, agents, workflows and scheduled jobs show that they wait for your sign-in.
- Chats of every provider can be forked. Where a session cannot be branched off (Codex, or a child chat or subagent at another provider), the
  conversation comes along as text, cut to what fits, and says what is missing.
- The apps notice when a server names another account than yours, shows an older state of the vault, or a vault with another key, and say so.
- For operators: `vault-recovery.js` gives up a vault key file that is lost for good, and puts the vaults right after an older `gateway.db`
  was restored. Both commands first say what they cost.

### Changed

- The web, desktop and iOS apps of this version sign in with a proof derived from the password; the password itself no longer reaches the
  server. An account moves over at its next sign-in with a new app. This is API level 3; older apps go on signing in.
- Breaking: an account with a password vault no longer accepts sign-ins from apps before 0.16.0 or with the readable password. Update the apps
  before you set up the vault; setting it up says so.
- Breaking: an older gateway cannot sign in an account that has moved over. Keep a copy of `gateway.db` before the update, and back up the new
  vault key file apart from the database (DEPLOY.md, "The vault key").
- Breaking: this version has to be rolled out with `--gateway`; `server` and `all` stop when the gateway on the host is too old for the
  backend. A gateway rollout now keeps a copy of `gateway.db` with the old code.
- `rollback server` stops before it would lock accounts with a password vault out of the web and desktop app, and while a workflow step waits
  for a sign-in that the older release does not know.
- Signing out ends the push notices of that phone also when its own request for that is lost, and so does a session that runs out.
- After a sign-in by cbase an agent's connection to its browser is renewed. It is told so once and goes on in a tab of its own.
- In the desktop app, changing the password and deleting the account happen in the app's own window, not in the page of the server.
- An open dialog has the page to itself: nothing behind it can be clicked or takes the keyboard. A question that comes up by itself waits until
  the open dialog is closed, and Escape in a menu closes only the menu.
- Building the desktop app needs Apple's command line tools; it runs on macOS 13 and later.

### Deprecated

- Signing in with the readable password (API levels 1 and 2).

### Removed

- The streamed browser has no debugging port any more. Agents reach it through the server, each with a ticket for its own chat.
- Extensions in the streamed browser, and access of agents to Chrome's own pages (`chrome://`).

### Fixed

- "Upload files as artifacts" and the other file pickers send the chosen files again in Chromium-based browsers and the desktop app.
- A background agent that finished before the call that started it had its result line stayed in the chat without a result, although it had
  reported.
- A workflow step waits for an agent it continues from an earlier step, and stopping or cancelling the workflow stops that agent too.
- A workflow step whose agent was cut off by a server restart runs again instead of being judged without that work.
- A scheduled run that continues after a restart no longer closes the question it asked itself.
- Moving a project to another workspace closes only the browsers of that project's chats.
- Quitting the streamed browser from its own menu no longer loses the saved tabs, and stopping the server no longer waits for a browser that is
  still starting.
- A browser set to continue where you left off opened every saved tab twice.
- The desktop app no longer draws while its window is hidden, and the ring at an agent's open task turns only while the agent works. Together
  they kept a processor core busy for hours while an agent only waited for a timer.
- The log and the summary of a workflow step keep the answer of its last turn, not of the first one.
- OpenRouter: an agent of a dynamic workflow that waits for the usage limit keeps its task when the server restarts. An agent that ends without
  a word after waiting is asked once more instead of counting as done.
- OpenRouter: stopping a chat or an agent, or "send now", ends a tool call that is still open at once, and its tool servers no longer stay behind.
- OpenRouter: a resumed agent no longer reads the same message twice, nor does a chat the report of its background agent.
- OpenRouter: reports of child chats, task lists, messages to other chats and other tools of the conversation no longer wait for an approval
  card, and they work in plan mode, as with Claude and Codex. Tools that change, run or delete something ask as before.
- OpenRouter: after a stop the next turn knows that the last one was cut off, and "today" follows the time zone of the scheduled job or workspace.
- Workflow editor: unsaved changes are no longer lost without a word when you leave through the menu; they are there, still unsaved,
  when you come back. Escape closes a step's dialog while one of its fields has the focus.
- A question of an agent that a restart of the server interrupted no longer leaves a notice for a card that is gone, and a scheduled run
  that goes on after a restart no longer says that the next one begins.
- A refused or failed file change, and one still waiting for your approval, no longer counts as "created one file".
- Python: finding references or renaming right after a file was created no longer waits ten seconds now and then.
- When Claude or Codex no longer has a chat's session, the agent goes on with the conversation as text instead of starting blank, and
  the chat says so. The same holds for a follow-up to a subagent.
- Long OpenRouter chats keep the summary of the last compaction, and the agent is told what was left out and how to read it. A chat that
  is compacted in the middle of a turn keeps the message it is working on, attached images, the date and the agenda.
- OpenRouter chats no longer see a message twice after a restart, a usage limit or a workflow's command step.
- After a server restart the agent is told that its turn runs again and that part of the work may already be done.
- Changing the model, permission mode, effort, goal or role of a chat applies from the next message on, also while the chat still waits for
  background work or a message is queued. Before, that message could still run with the old settings, for example with full access in a chat
  that shows plan mode.
- Claude and Codex: the first message of a chat, of a fork or after a compaction is no longer lost for the agent when its turn fails because
  of an overload, a network error or a crashed process. When a provider refuses a message, the agent is told that one is missing.
- A message that waited for a usage limit or for credit is no longer lost for Claude and Codex when you cancel its waiting or send another one
  ahead of it. The agent also learns that you cancelled it and does not take the task up again by itself.
- After a usage limit in the middle of a turn the agent knows that it is continuing and checks what is already done, instead of reading the
  message as a second request.
- An OpenRouter subagent started with the conversation of its chat still knows it in its later turns and after a restart, and forking a Codex
  chat whose last message is unanswered keeps that message.
- After `/compact` the agent is told again which child chats exist and what they reported last; after `/clear` it no longer gets notices about
  the conversation that was cleared.
- A forked subagent or child chat no longer sees its own start as a failed call.
- With the interface in German, messages between chats, reports of child chats and silent hints reach the agents in English.
- Codex: compacting a long chat and sending a long paste no longer fail on Linux with "spawn E2BIG", and a message that begins with a
  dash (a list, for example) is no longer refused by the Codex CLI. A conversation longer than one input of Codex drops its oldest
  rounds and is compacted all the same.
- Codex: role, report rule and tool names are back after the session was compacted in the middle of a run. With every provider the state of
  the chat tree is told again after a compaction.
- A child chat of Claude that failed tells the parent chat why instead of "Exit 1: (no stderr)"; the same holds for scheduled jobs.
- iOS: a refusal from the account's container no longer signs you out.
- A click on a notice of a chat at the top right opens that chat instead of reloading the page, and a question or a review no longer carries
  a green tick there.
- A request to the gateway with a body that is no valid JSON is answered with 400.
- Filing a long text into a project keeps all of it. Before, everything after the first 12,000 characters was dropped, and a short addition to
  a long entry could delete the end of that entry. A text that is too long to merge becomes an entry of its own, linked to the one it belongs
  to. A text with a code block is filed under the right category and title again.
- With OpenRouter as the active provider, chat titles, the goal check, workflow checks, summaries and filing work without choosing a model for
  each of them. A goal check that cannot run says why in the chat.
- A code map question that waits says for what and until when, and Stop ends it. A failed answer names the provider and the reason.
- A notification reaches an iPhone that was offline when it was sent, for up to a day.
- A skill call is recognised when a line break follows the name or when it starts with a capital letter.
- Lists of project knowledge apply the status, tag and path filters to knowledge adopted from the workspace too.
- Git: discarding a file under "Changes" no longer throws away what is already staged, and staging, discarding or comparing a file with brackets
  in its path (`app/[id]/page.tsx`) no longer touches other files that match it as a pattern.
- Git: choosing a remote branch in the app switches to a branch that follows it instead of a detached HEAD, where later commits could get lost.
  Switching to a branch that no longer exists no longer discards changes in a folder of the same name.
- Git: "Sync Changes" works when both sides have new commits. It merges, unless you have configured Git otherwise, and stops at a conflict.
- Git: with more than 300 changed files, "Commit" commits only what is staged, and the view says how many more files there are. When "Commit &
  Push" cannot push, it says that the commit was made, and saving the login retries only the push. Sync goes on with
  the push after the login, and a message typed while a commit runs is kept.
- Removing a project or workspace stops the services cbase started for it, so their ports are free again.
- Starting, stopping or relocating a service or an instance yourself no longer reports it as unreachable. A service's start command may have up to
  2,000 characters.
- Workflows: every step, condition, loop list and completion check knows what the workflow was started with, and your answers up to the next
  step. A workflow that asks two questions in a row passes on both answers.
- Workflows: a step that waits with a wakeup or a monitor is finished only when the result has come; before, the next step began at once.
  "continue" at the completion check of a parallel step goes on behind its branches, and skipping one whose branches do not merge ends the
  workflow as failed with the reason instead of as done.
- A scheduled run that sets a wakeup to look again later stays open until then, also over a server restart, and reports the real result.
- A message waiting for the usage limit is no longer lost when a workflow that waited for its lock starts in the same chat.
- Notifications arrive again after an update, a container restart or a reboot of the server without somebody opening cbase first, and notices
  that were missed while the connection was down are no longer skipped.
- Whoever uses cbase every day stays signed in; until now everybody was signed out 30 days after signing in.
- Public links: documents with many images, and links opened by a whole office, show all their images.
- Desktop, port forwarding: a slow reader gets the whole answer, services on ports below 1024 can be forwarded, and stopping a forward or
  connecting to another server closes its open connections.
- With the idle stop switched on, a restart of the gateway no longer puts containers to sleep right away.
- Pressing Enter while a file is still uploading no longer sends the message without it. A file dropped on a new chat is attached instead of
  being opened by the browser, and pasting text or cells that also carry a picture keeps the text.
- The reason of a failed turn stays in the chat after a reload.
- A skill or path whose name begins like a built-in command (`/clear-cache`) no longer runs that command. `/compact` during a turn says why it
  cannot run, and pressing Enter twice on `/goal` sets the goal once.
- A question card that a workflow waits for can be answered after a reload, also in long runs.
- A chat no longer stays "running" after an answer to a workflow that starts no turn, or while a message waits for the project's container.
  Stop no longer hangs when no turn is running.
- A queued message you take back returns with its attachments, and "Paste text as an artifact" keeps the text when the upload fails or you
  decline to overwrite.
- The web chat no longer shows the report or state of another subagent when Codex reuses a call id.
- A note dropped on the workspace page is filed in the workspace it was written in, and text typed while it is being filed stays.
- Unsaved text on the Files page is still there after the page was reloaded, and uploading into the explorer asks before it replaces files (web).
- A notification in the bell opens the chat in its own workspace (web and iOS).
- In the workflow editor, list, account and number fields can be typed into normally.
- Sheets for scheduled tasks, skills, subagents, instructions, context entries and credentials ask before they discard what you typed, and a
  double click on Save no longer creates an entry twice.

### Security

- The gateway looks up the port of a user's container before every connection and before the password vault opens a request, delivers a value or
  asks for an outcome, and drops a container that names another user. After a restart of the docker daemon it could otherwise have listened to,
  and answered, another user's container.
- Locking an account also removes its phones from the notifications; an unlocked account no longer sends to a lost phone.
- Desktop: a second window sends foreign links to the default browser like the first one, and only the server's own pages get camera, microphone,
  location and notifications.
- The gateway stores accounts as proofs: a stolen `gateway.db` alone opens no account and no vault.
- While cbase signs in to a website, no agent, viewer or other tab is connected to that browser. Afterwards nothing in the tab's history can send
  the login again. What this protects and where it ends: SECURITY.md, "The password vault".
- The packed desktop app refuses to start with switches that log or redirect its traffic, and pages of the server cannot read the clipboard while a
  value copied from the vault may still be on it.

## [0.15.1] - 2026-12-25

### Changed

- A paste into the streamed browser may have up to 1,000,000 characters. The web and iOS apps say when a text is too long or was cut.

### Removed

- The DevTools path of the streamed browser (`/api/browsers/<id>/devtools`) is closed. No client has used it since 0.8.0.

### Fixed

- Umlauts, accents and other characters beyond ASCII arrive in the pages of the streamed browser, typed or pasted, and so do long texts and
  texts of several lines. In the browser's own address bar single ones may still be lost.
- Pasting into a page of the streamed browser is a real paste: terminals and editors in a page get the text once, with its line breaks.
- Text typed while a page is busy, or right after another viewer has left, arrives whole and in order.
- A malformed answer of one user's container, or a malformed request, could end the gateway for every user.

### Security

- The gateway no longer passes the session cookie into the user's container.
- The gateway decides what an answer from a user's container may do: it passes on only the headers the clients need, follows no redirect,
  shows no document with scripts on its own address, and connects an upgrade only after a complete, valid handshake.
- Chrome's own password manager and form autofill are off in the streamed browser, and what they had saved no longer travels between chats.
- Text pasted into the streamed browser no longer appears in the list of processes.

## [0.15.0] - 2026-12-24

### Added

- A child chat reports to the chat that started it whether its task is done or blocked, or whether it has a question, and names files,
  its branch and what is open. A failed turn is reported too.
- When an agent starts a child chat it can choose the model, the effort and a lasting role for it, and when the child's reports wake it:
  each one, all of them together, or never.
- Agents see at the beginning of a turn what has changed in their tree of chats.
- Web and iOS: the chat list shows whether a child chat is done, blocked, has a question or failed. "Child chats" in the right bar (web)
  and in the agenda sheet (iOS) lists all chats of the tree with their state and last report, and there the role of a chat is read and
  changed.
- Web and iOS: the card of a report shows its state and leads to each child chat.
- You get a notice when the chats of a tree keep waking each other without progress. Settings, Chats: after how many times (30 by
  default, 0 turns it off).

### Changed

- The end of a child chat's turn alone no longer wakes the chat that started it, so a message and the end of the turn no longer arrive as
  two. If all child chats stop without a report, their parent hears it once.
- iOS: the chat list follows chats that the server creates or changes.

### Fixed

- A message sent to a chat that is just being stopped waits for the next turn instead of being lost.

## [0.14.0] - 2026-12-24

### Added

- Project files named in an answer, such as `src/app.ts:42`, open at their line (web and iOS).
- iOS: a scheduled job can work in a copy of the project.
- Deploy tool: the TestFlight upload can use an App Store Connect API key (`mobile.apiKey`) instead of an Apple account in Xcode.

### Changed

- Web: the workspace is switched at its name in the middle of the header; the sidebar for it is gone.
- Web: the instance of a chat, main or a copy, is shown and switched in the line under the message field, beside the context window.
- Removing a project keeps the attachments, outputs, sessions and browser logins of its chats. They used to be deleted with it.
- "Restart stack" restarts the stacks that run or have crashed, including services behind profiles; stopped ones stay stopped.
- Web search keeps one key per provider.
- Agent hooks that were changed elsewhere meanwhile are no longer overwritten (409), and a workflow without a name is refused (400).
- iOS: when a session ends, the sign-in lies over the app; open sheets and forms are still there after signing in again with the same
  account.
- iOS: signing out no longer waits for the server, and says so if the server did not confirm.
- After a long break a scheduled job catches up with at most one run, the latest one due; the missed ones are one entry with their number.

### Fixed

Projects and containers:

- Removing a project removes nothing until every container has stopped, and can be repeated or taken up again after it broke off. If a
  file of a chat blocks it, the message says what to do.
- A user container that docker refuses to start again and again is replaced once a new one can be created; its volumes stay.
- Re-creating a project container checks its folders before the old one is removed. An instance stays stopped when the server restarts
  during its stop, and a one-shot container that has finished is no longer reported as failed.
- Adopting a layout no longer hangs on an unanswered check, finishes when something new lies in its way, and gives containers their fixed
  names back.
- Clearing away a copy backs it up again if it ran on after a failed attempt, and works with history written by old versions of git.
- Project setup: submodules and unpacked archives survive an interruption, large uploads are placed faster, a source can be left out right
  after an abort, and copying the CLI tools no longer stalls the server.

Scheduled jobs and workflows:

- One-time jobs finish only when nothing is still to come. A job runs exactly once on a day when the clocks change, in every time zone.
- A failed "Run now" on a paused or finished job is reported at once, and a job is still run when its container did not start at the first
  attempt.
- Workflow runs can use their last allowed step, end with a clear reason when their step was edited away, and ring once per step.
- A GitLab trigger that fails to start is tried again, never starts twice and leaves no empty chat behind.
- Dynamic workflows go on after a restart with the scripts they were started with, including the workflows they call, and an approval card
  starts only what it showed. An agent waiting at a usage limit counts once in their token budget.

Agents and models:

- Renaming a symbol reaches every file, also right after the language server started and for files just created, moved or checked out;
  files that could not be checked are named. A read-only file or one that is not UTF-8 stops it before anything is written.
- References and call hierarchy include files that were created a moment ago.
- Agents read times such as "today" in the time zone of the workspace, or in yours where it has none.
- Subagents and workflow agents are told, like the main agent, never to write secret values into files, commits or logs.
- Models behind OpenRouter keep the last entry of a very long history, and every tool result together with its call.
- Web search without a key returns the text of each hit.
- Outer Loop: the timeline no longer gets stuck on a history that is too long for its model; it says so and goes on once the agent is changed.

Usage, notifications and connections:

- After signing in to another account the usage and limits of the old one are no longer shown or applied.
- A push notification without an answer from Apple is sent a second time instead of being lost.
- A connection that stops reading no longer fills the server's memory.

Web client:

- A list or a value that could not be loaded says so, with the reason and "Try again", instead of looking empty. A list already shown stays
  when a refresh fails.
- An older answer no longer undoes a new chat title, a fresh artifact or the choice of folder, and switching the workspace no longer shows
  the chats of the previous one.
- Line numbers and clicks in the Markdown view stay beside their lines below images, tables and drawn blocks, and links and images in the
  short form `[text][name]` are drawn there too.
- The browser pane notices a connection that died silently, says so and reconnects.
- Editing a scheduled job says which half of the change was saved, and a stored voice the account no longer has is named.

iOS app:

- A list that could not be loaded says so and offers "Try again" instead of looking empty, and settings that could not be read show as
  unknown.
- The reason of a refused change stays in sight until it is closed or the change goes through.
- A late answer of an earlier session no longer signs you out of the next one, and an agent sign-in goes on when its console is scrolled
  out of sight.
- A question card stays usable after a failed send, and stays closed once the server has the answer. "Discard the question and archive"
  works when a shell is open as well.
- The context drawer no longer shows the numbers of the workspace that was left, and a left draft no longer pulls you back into its chat.
- The browser notices a dead connection and tries an unreachable server again.
- A finished one-time job shows the time it had, and a number that is too large no longer ends the app.
- The app tells the server its language at every start.

## [0.13.0] - 2026-12-24

### Added

- A rebase, merge, cherry-pick or revert that stopped at a conflict shows a card in the Git bar and in the iOS app: which step and
  commit it stands at, with "Continue", "Skip" and "Abort". Before anything is lost that exists nowhere else, the question names it:
  commits, resolved files, changes that are only staged and ignored files such as `.env`.
- Audio and video can be played and skipped through from artifacts, outputs, attachments and public links; behind a public link at any
  size.

### Changed

- "Commit" and "Continue" ask before they commit files that still contain conflict markers; "Commit" without anything staged used to
  take them along. A branch switch is refused while a rebase or merge is open.
- A public link gives out only the images its Markdown page draws, no longer every image the text mentions.
- What a file is - text, table, image, document - is decided by one table and by its content in the web client, the iOS app and behind
  public links. Texts in an old encoding or in UTF-16 are shown read-only; a file with binary data says so.
- The live editor draws a run of raw HTML around Markdown, such as `<details>`, as one block. HTML that wraps most of a long document,
  such as `<div align="center">` around a whole README, stays source text there.

### Fixed

- iOS: "Discard and switch" in the branch sheet discards the listed files and switches; it only closed the sheet.
- iOS: a tapped notification or file link opens its chat after a cold start too, also while the server is still starting, and the
  newest one wins.
- A change the server refuses says why where it was made, and what was shown before comes back, on the web and in the iOS app: settings,
  services, context, notifications, breakpoints and others used to fail without a word.
- iOS: signing out ends the session on the device also when the server does not answer, and says so. On the web a sign-out the server
  refused is no longer shown as done.
- iOS: the browser tab follows the workspace or project on screen, is released when it is left or the app goes to the background, and
  is found again afterwards.
- iOS: files and outputs are shared in their current state, and a failed preview or download says so and offers "Try again". Saving a
  workflow keeps the names of its parallel branches.
- A large Markdown document behind a public link no longer keeps the server busy, and shows all of its images.
- "Load anyway" gives the whole of a large artifact. Private keys named `.key` are shown as text.
- Clicking into drawn HTML in a Markdown file puts the caret where you clicked, and a line break in a link no longer empties the page.
- Enter while an input method is composing no longer sends the message or submits the field.
- File names with blanks, quotes and accents are read correctly out of a diff, and a question's functions count as changed only when
  they are.
- A very long chat no longer stops the server for a moment at the end of each of its turns: the question card, the notices and the
  chat status read only the rows they need instead of the whole history.

## [0.12.0] - 2026-12-24

### Added

- Agents see a project's services without a port too, can change and retire knowledge entries by their slug, and can put new agenda
  items under each other in one call.
- Agents can read a PDF by page: the images carry `poppler-utils`. The project containers are recreated once for it, each when its
  project is idle.

### Changed

- cbase tools check their arguments before they run: unknown fields and values of the wrong type are refused with the names of the
  fields, clear values such as `"true"` or `"900000"` are converted. They used to fall away silently, so a monitor could run for hours
  instead of minutes.
- Breaking: the routes that hide or adopt something in a project require `enabled` as a boolean and answer 400 without it. The API
  level is 2 for that; level 1 is still served. The iOS app shows its dismissible "older cbase" notice on servers up to 0.11.0.
- The MCP catalogue offers only remote servers that work with a token in a header, and says which header. Asana, Canva, Square,
  Webflow, HubSpot, Vercel, Prisma and Simplescraper are no longer in it; servers already added stay as they are.
- Agents know the rule against background processes up front, and prompts name only tools a run really has. The prompt text changes
  once with this version, so the first turn of a running chat fills the provider's prompt cache anew.

### Fixed

- A subagent in its own Git worktree is told where it works and on which branch to commit. Whoever works in a worktree reads each memory
  file once, in the version of that worktree, including imports of files Git ignores.
- The guard against background shells no longer refuses a command because of text inside a here-document, for example `&` in a commit
  message or a PowerShell script. A shell script written that way is still judged, however it is started.
- After a stop, also of a cancelled workflow, the agent learns in its next turn that the last one was cut off, and is told not to take
  the work up again by itself. Scheduled runs are not affected.
- "Start service with an agent" uses the service of cbase instead of a detached shell, which cbase refuses.
- An http MCP server that has forgotten its session is connected anew without a second approval, and a call may take longer than five
  minutes.
- The answer of an MCP server arrives even if the server leaves its event stream open, and a configured header no longer goes along
  when the server redirects to another host.
- Knowledge adopted from the workspace can be opened by agents, and workspace knowledge no longer carries its search vector along.
- Errors about the agenda, copies and other chats reach agents in English with the real names of the fields. Glob and Grep of the loop engine say what they did
  not search.
- Usage: a background agent that is stopped in the middle of a turn or waits at a usage limit is counted exactly once, with its exact
  tokens and cost, also when the server shuts down and restarts. Agents on Codex in workflows and the Outer Loop are no longer missing
  after a shutdown.
- Outer Loop: the timeline agent no longer reads the same stretch of a chat again and again after a run that was stopped; it takes a
  smaller one. An outage of the provider does not shrink or skip a stretch. A refusal names the fields it ignored.

## [0.11.0] - 2026-12-24

### Changed

- Breaking: removing a service that still runs is refused (409 `SERVICE_RUNNING`, or `SERVICE_UNKNOWN` when that cannot be determined)
  instead of dropping its entry; stop it first.
- Discarding files answers 409 `STILL_OPEN` when git left something open, instead of reporting success.
- A long tool approval arrives shortened after a reconnect; the card says so, and "Show all" comes before "Allow".

### Fixed

- After a connection gap a chat shows its whole state again, on the web and in the iOS app: open approvals, the running workflow, the
  wait at a usage limit, the goal, run time and tokens, and the text written in between. Replies no longer appear twice, and approvals
  that were already decided no longer come back.
- Results stay with the chat they were started in: quotes, attachments, failed messages, command answers and errors no longer land in
  the chat opened meanwhile.
- A message that could not be sent returns to the field with its text, quotes, files and the reason, without overwriting what was typed
  since; the first message of a new chat is back under "New chat". Sending it again no longer delivers it twice, unless the server
  restarted in between.
- Failures are visible: an approval that did not arrive asks again, a queued message that could not be removed stays in the queue, a
  failed slash command says why, a history that could not be read offers "Try again", and renaming, pinning, moving, changing the mode,
  "Steer" and removing a goal say when they fail.
- "Skip" and "Cancel" on an outdated workflow strip are refused instead of acting on a step nobody saw.
- An error or notice in the middle of a reply no longer swallows the text after it or leaves the reply running.
- The main button of a card ("Allow", "Approve", "Send") shows its label in the dark design; it was blank there. The
  approval of a long file change shows all of its lines, not only the first 44.
- A chat in a narrow column no longer slides sideways.
- iOS app: moving a chat to the workspace takes it out of its project.
- Only a person can answer a question or review of a workflow; scheduled jobs, events and notices wait until then and run afterwards in
  the order they arrived.
- The end or dismissal of a background workflow, and the end of a dynamic workflow, is reported exactly once, also across a server
  restart.
- A scheduled run lasts until the workflow it started has ended and shows its outcome; a persistent monitor no longer keeps it open, and
  a background workflow that never began or was stopped shows as error or aborted.
- A chat with an accepted workflow that has not begun is no longer archived; discarding its parked turn dismisses the workflow.
- Workflow conditions right after an answer, approval or skip judge the last step's result instead of nothing.
- A message to a finished workflow agent is refused, and undelivered ones are named in the completion notice; a message to a chat
  waiting at the usage limit says until when.
- Resuming a stopped or failed workflow no longer repeats finished agents, also over the token budget; agents keep their numbers.
- Workflows in worktrees start one at a time while storage is short, and leftovers of an interrupted creation are cleared, also in
  projects with their own container.
- A message whose turn had not begun when the server ended is no longer lost.
- A rebuild of the project structure that a server update interrupts goes on by itself afterwards instead of ending in an error, and can
  be withdrawn at any moment while it waits. One that waits for a stopped main container says so and leads to the instances.
- A main container whose start failed can be started again from its menu.
- Leaving out a folder removes all Docker objects of its stack, even after an interruption; what another container uses by then stays.
- Leaving out a repository no longer damages clones that borrow from it inside other repositories, submodules or bare repositories.
- When the server ends during a stack restart, everything that ran before or came up since runs again. Restarting the stacks no longer
  brings back the old containers of a renamed stack.
- Discarding says when a file stayed open and names the reason where it is known: a repository inside, a submodule, or line endings.
- The instances view and the iOS branch sheet no longer show outdated entries, for example the old branch right after a switch.
- `serverName` in a connection string is named among the real targets of a stack.
- An upload the server refuses, for example because it is too large, names that reason also for clients that close their connection
  after each request, instead of "backend unreachable".

## [0.10.0] - 2026-12-23

### Added

- Public file links can carry a password, set when sharing or later, changed or removed while the address stays. Visitors see only a
  password field until they enter it; repeated wrong attempts are locked for a few minutes, and a new password lifts the link's lock.
- An open public link keeps itself current: it picks up a new version of the file while it is visible and when you come back to it,
  keeps the reading position, and says so when the link has ended or needs a password.
- If a copy of a project cannot be backed up completely, deleting it stops and names the files; "Delete anyway" is a separate second
  step, on the web and in the iOS app. Clean-ups that run by themselves never delete such a copy. "Delete anyway" still saves
  every repository, branch and file it can, and names what it could not save.
- The message about a deleted copy names its backup folder; `docs/deleted-copies.md` explains how to get the work back.

### Changed

- Switching a chat's provider is one step on the server: the conversation is summarised first, by the new provider if the old one is
  at its usage limit. If that fails, the chat stays as it was and says why. A run parked at the old provider's limit continues at once
  with the new one, and waiting messages follow.
- Breaking: `PATCH /api/chats/:id` refuses a change of provider that would lose the conversation (409
  `PROVIDER_SWITCH_NEEDS_SUMMARY`). API clients use `POST /api/chats/:id/provider-switch`; older iOS apps show the reason.
- Breaking: a git action that takes longer than 25 seconds answers 409 `GIT_RUNNING` with an id instead of being ended. API clients
  ask `GET …/git/action?id=` for its result.
- A turn that failed is no longer started a second time by itself.
- A file that is not UTF-8 opens read-only with the reason, on the web and in the iOS app.

### Fixed

- A usage limit in a later turn of a run parks that turn: the messages that hit the limit continue after the reset, the first one is not
  run again, and queued messages are no longer spent on the same limit.
- A chat can leave a provider that is logged out or broken: the new provider writes the summary. A workflow with its own provider and a
  question thread in the code map take the conversation along too.
- A first message the provider rejects no longer makes every further message in the chat fail, and a Codex chat whose session file is
  empty starts a new thread instead of failing on every message.
- A scheduled run that had finished and only waited for a background command is no longer repeated after a server restart.
- A file that could not be read no longer shows the error as its text, where saving would have overwritten the file: you can try again,
  and unsaved text is kept. A chat folder whose files could not be loaded no longer looks empty.
- Unsaved text of an artifact that was deleted meanwhile is offered under "Unsaved files" after a reload.
- iOS: replacing an accented letter by its other Unicode form counts as a change and can be saved; signing in with another account no
  longer keeps the previous account's views and drafts.
- iOS: a short file in the editor starts at the top instead of the middle of the screen, and line numbers stay beside their lines.
- A chat keeps its memory when a turn crashes, reaches a usage limit or is stopped; its session is dropped only when the CLI says that
  it no longer exists.
- Forks of a compacted chat keep its summary, and a fork or child chat started during the first turn gets the conversation.
- A usage limit that resets while a chat is being compacted no longer starts the parked run beside the compaction, and the iOS app no
  longer reports a long compaction as failed while the server is still working on it.
- After a restart of the server the interrupted turn continues, waiting messages are kept, and an unfinished run is no longer reported
  as finished.
- Stopping a turn while its usage limit is being checked no longer schedules it to continue.
- Runs that check a chat from outside no longer make its next turn believe that the chat has moved to another project.
- Saving or editing a file that is not UTF-8 no longer destroys its other characters: the change is refused with a clear message.
  This holds for the editors, artifacts, the agents' file tools and copies of a project.
- Saving a file with mixed line endings no longer changes the lines you did not touch.
- The editor and an agent no longer overwrite each other's text unnoticed, nor do rename, format and code actions of agents.
- Git actions with long hooks, big checkouts or large pushes are no longer ended after a few seconds or shown as failed while git goes
  on. Over a dead connection they end by themselves: after about 90 seconds over ssh, about ten minutes over https.
- An update or a restart of a project container waits for a running commit, push or checkout instead of interrupting it.
- Lines of your own in a project's `info/exclude` keep their encoding.
- iOS, Code tab: a file that loaded late could appear under another file's name and overwrite it when saved. Unsaved text now belongs
  to its file and is kept across files, projects, instances and a restart of the app, and deleting asks first.
- Saving a file on iOS, an artifact on the web, a workflow or the permission list no longer overwrites a version saved elsewhere; the
  editors let you choose.
- Workflow editor: changes made while a save is running stay, leaving with unsaved changes asks, and on iOS closing the step sheet by
  swiping keeps its input.
- The settings for hooks, permissions, search and voice on the web cannot be saved before they are loaded.
- The code map keeps its saved layout when an instance knows fewer areas.
- Deleting a copy proves that everything in it is backed up. Shallow clones, submodules, files staged with `add -f`, older stashes,
  worktrees of new repositories, files the agent cannot read and work in an initially empty project folder are no longer lost.
- A copy that fetched a branch with `--depth 1`, or that holds a file the agent cannot read, can be deleted again; fetching a copy
  without deleting it also saves its open files.
- Switching the branch of an instance no longer leaves commits of a detached HEAD behind, and a worktree with commits on no branch is
  kept when its chat is deleted.
- Changing a project's layout stops a stack that only binds a left-out folder instead of deleting it.
- An interrupted project setup or session copy is redone instead of being taken for complete.
- Deleting a copy also keeps commits that only `refs/original` or another ref holds, changes a stopped `rebase --autostash` put
  aside, new files in a repository below `node_modules`, and submodules or nested repositories of a worktree outside the project
  folder.
- A copy can be deleted again when main has a submodule set up, when it holds a `.git` that is no repository, when a worktree path
  has a line break, or when an old commit has a flaw such as a bad time zone.
- A chat's worktree is kept when its changes are hidden by Git settings, by `assume-unchanged` or in a submodule.
- Setting up a project no longer deletes a Git repository that merely cannot be read.
- "Download" on the page of a public link downloads the file instead of replacing the page with it.

## [0.9.0] - 2026-12-23

### Added

- Markdown in one surface, like a live preview: a Markdown file is drawn and edited in the same place, without "Preview",
  "Source" or "Side by side". Headings, emphasis, tables, highlighted code, formulas (`$…$`, `$$…$$`), Mermaid diagrams, alerts
  (`> [!NOTE]`), images, links and task boxes stand drawn in the text; only the line or block under the caret shows its
  Markdown, and a click on a drawn block puts the caret into its text. A task box ticks the text itself; a link opens with
  ⌘/Ctrl-click while editing and with a plain click in a read-only file. The reading tools stay above it: table of contents,
  find, text size, line width, print, copy and share. This holds for artifacts, the View tab, Markdown files in the code tab
  (which no longer offers a separate Markdown preview), the editors for context, agents and skills, and iOS, where an own
  Markdown file is edited in the same surface and saved as before. Tables, trees and HTML keep their "Preview | Source" switch.
- The chat's files beside an open file. A file of the outputs or artifacts in the middle now has the same tree as the right
  bar on its left, with the outputs and the artifacts: the shown file is marked and its folders open, a click opens another one
  (an output as a tab, an artifact in the Artifacts tab, editable there). The tree folds away to a narrow strip, its width follows
  a drag on its edge, and both are kept; its open folders stay when the tab changes.
- The path above such a file is navigable, as in the code editor: the root ("Outputs", "Artifacts"), every folder and the file are
  buttons that list the entries next to them, and a file from the list opens.
- The reading place is kept. A Markdown file scrolled down stands where it was read when it comes back: after another tab in
  front, another file and back, or the window closed and opened again (for the page's life). On iOS the app keeps it per file
  while it runs.
- Output files open in the middle. A file path in the chat text that points into the chat's outputs, and a file in the bar's
  outputs tree, now open as a tab next to the chat instead of a window over it; only PDFs and office documents, which the tab
  cannot show, still open in the window.
- Public file links. "Share" in the file viewer now asks who the link is for: signed-in people (the link as before) or anyone with
  the link, without a sign-in. A public link always shows the current state of the file and the images it shows, nothing else of
  the chat; it expires after a day, a week, a month or never, and can be revoked in the viewer or under Settings, Environment,
  Public links. The page behind it is a small read-only viewer of its own.
- Artifacts open in the middle. A file chosen in the right bar's artifact tree opens in the chat's new tab "Artifacts" next to
  Explorer, Browser, Terminal and Code map, with editing and saving as before, instead of a window over the page.
  The tab is also in the bar's menu.
- iOS: the file viewer. Markdown, code, CSV/TSV, JSON/YAML/TOML and HTML files of a chat's artifacts, its outputs, a chat
  folder and the code tab open in the same viewer as on the web (carried in the app, no extra download): highlighted code,
  formulas, diagrams, tables, trees. Pinch changes the text size (kept per device), the menu holds the table of contents, the
  text size, find and full screen; images of a document and links to other files open from the same place, with Back. An own
  file of another kind still opens in the editor, with a "Preview | Source" switch above it that previews the unsaved text.
- iOS: file paths in an answer open. A path into the chat's outputs, in running text, inline code or a table, is a link: a tap
  opens the artifacts sheet at the file in the viewer, a folder at its list; "Back" leads to the artifacts.
- iOS: links to a file. A link copied in the web viewer ("Copy link", also to a heading) opens the app on a device that has it,
  shows the chat and the file over it; only links of the server the app is signed in to. The server publishes the association
  when the deploy knows the app's signing team, and the app is built with the server's domain when the deploy names it.
- File viewer (web), other formats: code and text with colours, line numbers and optional wrapping (long files draw only the
  visible lines); CSV and TSV as a table with a fixed header, sorting by a click on a column (numbers by value, also with a
  decimal comma) and a row filter; JSON (also with comments), YAML and TOML as a tree that opens and closes, "Expand all", and a
  click on a key copies its path; HTML rendered without scripts; SVG and images with zoom (buttons, ⌘ + wheel, pinch), moving
  and a checkerboard behind transparency; audio and video in the browser's player. Tables, trees and HTML switch between the
  rendered view and the source; an own file still opens in the editor. The View tab shows these formats too.
- File viewer (web): Markdown files from a chat's outputs, its artifacts and a chat folder's context now open in a full
  reader: highlighted code with a copy button, a table of contents beside the text that follows the
  scroll, Mermaid diagrams, KaTeX formulas (`$…$`, `$$…$$`), GitHub alerts (`> [!NOTE]`), footnotes, task lists, `<details>`,
  find in the document (⌘F), font size and line width, a zoom on images, wide tables that scroll by themselves, print or save
  as PDF, copy as formatted text, and a link to the file or to one of its headings. Images and links resolve relative to the
  file (a link to another file opens it in the same window, with Back); images from the web load without a referrer. Embedded
  HTML is cleaned (no scripts, handlers, styles or forms). The libraries load only when a file is opened.
- File window (web): drag its right or bottom edge or its corner to resize it (kept per device, a double-click resets it), or
  switch it to full screen (Esc goes back first). A file over 1 MiB shows its first MiB with
  "Load anyway" (up to 20 MiB). "Open as tab" puts the file into the chat's tab bar as a "View" tab, which a copied link
  opens again (with the heading).
- Code map: notes on functions. Right-click a box or row and choose "Add note", or use "Notes" in the selection's head over the
  question field; a small window beside the box lists the function's notes newest first (Markdown, each editable and deletable)
  and takes a new one (⌘Enter saves). A function with notes carries a quiet grey note mark with the count, a click opens the
  window, and the hover card shows the newest note's first line. Notes are kept per project; a note whose function is gone stays
  and is listed under "Orphaned notes" in the status line.
- Code map: ask an AI about the code without leaving the map. A slim field at the bottom ("Ask about the code…", ⌘L) opens a
  column that shares the flow sheet's place as the tabs "Code | Chat". A selected box's place, "Open in code" and "What
  depends on this?" stand inside that field instead of a second bar. The selected box comes along as context; ⌥-click or the
  context menu's "Add to question" adds more boxes, and the open flow joins as one chip. Model and effort are chosen in the
  column's head (a fast model by default, kept per user). Answers are short and name their places: `path:LINE` and function
  names are links that light, focus or (⌘-click) open the function. Threads are kept per project — searchable, pinnable,
  archivable — and suggested again while typing a similar question; an answer whose functions changed since is marked. "Take
  into the chat" puts the question and the answer's key point into the chat's field as a draft. Functions with threads carry a
  grey speech bubble with the count.
- iOS: questions about the code from the code map. A function's page has "Ask about it" (the function comes along as
  context, with the grey count of its threads); the map's toolbar opens all threads of the project. The sheet shows the same
  threads as the web — search, archive, swipe to pin, rename, archive or (from the archive) delete — with model and effort,
  the instance in small print, suggestions of earlier threads while typing, stop while answering and the "Code changed since"
  mark. Each question stands in the chat's user bubble; the answer's places and function names open their page in the map,
  and "Take into the chat" puts the question and the answer's key point into the chat's field as a draft.
- iOS: notes on the code map's functions. A function's page lists its notes newest first (date in small print, Markdown) with
  "Add note"; each note can be edited or deleted from its menu (delete asks first). Function rows carry a grey note mark with
  the count, and notes whose function is gone open from the map's toolbar.
- Code map: a question asked in the bottom field answers in a chat that appears over the field, grows with the streaming answer up
  to a cap and then scrolls; follow-ups typed in the field go on in it. ⌘L or its "Side panel" button move the thread into the side
  column, × or Escape put it away. The chat sits in the field's own card and slides in and out; hovering the field's speech bubble
  slides in the recent questions the same way, and one of them opens in that chat.
- Code map questions (server side): a question thread is a chat of its own kind (`question`) per project, bound to the instance
  the map shows, and never listed in the sidebar, the chat search or the push notices. New routes under
  `/api/projects/:id/questions` (list with search and a function filter, marks per function, create with the first question,
  warm) and `/api/questions/…` (ask, turns, rename, pin, archive, change provider, model and effort, stop, delete from the archive,
  settings per user — default Haiku 5.5 with effort low). Its agent only reads: the code map, the language service, ports, service
  logs, credentials, Read/Grep/Glob, and the new `cbase_instance_http` tool (GET, HEAD and OPTIONS to the project's registered
  ports in the thread's instance, 10 s, the body cut after 64 KB), which no other run is offered. Each answer remembers the
  functions it leans on; a thread is marked stale once one of them changed.
- Code map notes (server side): people can keep several short markdown notes on a function, per project (every instance and
  device sees the same). New routes `GET`/`POST /api/projects/:id/notes` and `PATCH`/`DELETE /api/notes/:id`; a note on a function
  the map no longer has is kept. Agents read notes but never write them: `cbase_codemap` marks every listed function that has
  notes, quotes the notes of the function a question names and has a new `notes` action (one function or the whole project, with
  orphaned notes marked); a code map question carries the notes of its context chips. A project container cannot reach the note
  routes.
- Child chats: the agent of a coding chat can start chats of its own with the `cbase_child_chat` tool (Claude, Codex and
  OpenRouter). A child is a full coding chat with the parent's provider, model and effort, in the same project, folder and
  instance; its task is its first message and it starts at once — fresh, or as a fork with the parent's history, and on request
  in its own git worktree and branch. At the end of every turn its last answer reaches the parent as a message (an idle parent
  wakes up); follow-ups go through `cbase_agent_send` to `chat:<id>`, and the parent can list its children and stop one. Every
  chat in the API now carries `parentChatId`. Archiving a chat takes its children along (a running child holds the archive) and
  restoring it brings them back; deleting a chat with children asks whether to delete them too or move them up a level; moving
  a chat to another folder moves its children, and moving a child on its own detaches it.
- Code map: "What depends on this?" in the selection bar lights every function that calls the chosen function, file or folder,
  directly or through others (calls, callbacks, HTTP bridges, constructions), up to the entry points; a list beside the map
  counts what is affected per depth and shows each entry point reached with its chain.
- Code map: functions the agent of the chat changed carry a pen mark ("Show agent changes", on by default); a click on it, or
  on an entry of the "Agent changes" list in the status line, brings the chat to the front at the message that wrote it.
- Code map: a function that serves an HTTP endpoint carries the endpoint as a label ("POST /indexes/{id}/answers") on its row
  and block; the dashed arrows of its callers over HTTP end there. In the entry-points view an endpoint is no longer a box of
  its own between the caller and the handler: one arrow runs from the caller to the labelled handler. On iOS a function's page
  names the endpoints it serves, and a callee reached over HTTP names the endpoint the call goes to.
- Code map: "Unused: n" in the status line lists the functions nothing calls, by file; a click shows the function on the map.
- Code map: a minimap and a zoom bar (−, zoom, +, fit) in the corner; "Show the minimap" in the map settings, on by default.
- Code map on iOS: a read-only sheet from the coding chat's header — search functions and files, a function's callers, callees,
  the entry points that reach it and its code, and the index status.
- Agents: the `cbase_codemap` tool asks the code map index for a project — search, callers and callees (up to five deep), the
  entry points that reach a function with their chains, and a file's functions — instead of searching the code by hand. It
  reads the stored index only and never starts an indexing pass.
- Codex: GPT-6.3 Astra. OpenAI's account catalog only lists it to a newer Codex CLI, so it appears in the model picker once
  the backend runs the new CLI; the built-in fallback list carries it too. `/model astra` now points at GPT-6.3 Astra
  (`astra6.2` for GPT-6.2 Astra, `astra6` for GPT-6 Astra).
- Code map: a "Show full names" map setting. With it on, every box grows as wide as its whole name — a file box also as wide
  as its longest function row — so no name is cut off. Off by default; boxes placed by hand keep their spot, "Reset layout"
  spaces them out again.
- Chat list (web and iOS): child chats — chats a coding agent started, and the child chats of background graph workflows —
  stand slightly indented directly below their parent chat, whatever their age; a chevron on the parent collapses them
  (remembered per chat on this device). Deleting a parent asks whether its child chats go too or move up one level; archiving names the child chats
  that go to the archive with it.

### Changed

- Calmer settings, on the web and in the iOS app: a row is a title and its control, with one short line only where the title
  leaves open what it decides and the rest behind the (i). Sample texts, previews, state badges, repeated headings and the hook
  chain are gone, and "Save" appears only once something changed. The iOS Browser page now has the setting itself: after how
  many minutes without a viewer a page is paused.
- iOS: the sheet "Running tasks" shows a workflow in full, with the same card as "Background tasks": phases, agents, tokens and
  stop, instead of a short row with "Open". A tap on one of its agents opens the agent's page in the same sheet.
- The backend image moves to Claude Code 2.1.354 (Opus 5.6 and Sonnet 5.6) and Codex 0.179.0.
- cbase's compaction settings decide when a Claude chat is compacted. Since 2.1.334 the Claude CLI compacts on its own near
  400K tokens on 1M models; cbase now lets it step in only when the model's window is really full, as before.
- The compaction summary is written directly, without an analysis draft first, and names every check that was run with its
  result, and what was changed that the agent did not create.
- After a compaction the agent gets a short note for each of the up to five files it last read or edited, instead of their
  contents: the context starts smaller, and the agent reads again only what it needs, as in Claude Code.
- A new account tool of the Claude CLI (saving a plugin to the claude.ai account) is blocked like the other account tools.
- The step the agent is working on, in the task list above the composer, shows a turning ring instead of a pulsing dot in a box,
  as on iOS.
- The code map never cuts a name: every box is as wide as its whole name and the marks beside it (change chip, question and note counts); the "Show full names" setting is gone.
- Code map: hovering a box fades the arrows it does not touch; arrows that skip columns run through the gaps between boxes with
  rounded bends, and arrows through the same gap share it. Entering a box glides toward it and fades the new level in.
- Code map: functions with many callers carry a caller count and tint their file's header, entry points stand out, test files
  are muted.
- Code map on big projects: only the boxes and arrows in view are drawn, and below 40 % zoom a file box shows its function count
  instead of its rows; on a test graph of 4,000 functions a pan frame no longer blocks for 140–230 ms.
- Code map: the status is long-polled — the server answers when the index changes (or after 25 s) instead of being asked every
  3 seconds; while indexing, the whole graph is fetched again at most every 4 seconds.
- The agent's task list above the composer: the item in work turns a small ring, and the "n of m done" count is gone. On iOS
  the bar has rounder corners and keeps a gap to the input field.
- Code map: while it loads or indexes, the empty map shows a small graph drawing its arrows in turn with the status and an
  indexing bar, instead of a line of text; a rescan over a map already shown puts the bar into the status line.
- Code map settings: switching "Changes compared with" spins a ring on the chosen option and says the changes are being
  marked again, in the settings and the status line, until the new marks arrive; a refused switch goes back.
- Code map flow panel: clicking another function keeps the panel, its head and the grey code ground in place and only
  fades over the code lines and the flow drawing; a function of a file already read shows at once, and code still on its way shows
  pulsing placeholder lines instead of "Loading…". "Open in code" is now an icon button.
- Code map flow panel: its path morphs from one function to the next — each place glides from its old width to the new one
  while its name fades over, so the path goes straight from its old length to the new; places past the shorter path grow in
  or shrink away.
- Code map, entry points: a module's name (and its branch) now stands left of its strip, centred on it, instead of in the
  strip's top-left corner; the strips lose their header row, and fitting the map leaves room for the names.
- With the move from Codex 0.172.0, every switch cbase passes to Codex was re-measured against the new
  binary: delegation, Codex's own goal, question, plan, skill and plugin tools stay off, the project-memory and tool-name
  prefix behave as before, and every `-c` key cbase sets is accepted by the CLI's new strict config check.

### Fixed

- A download or an answer that the backend breaks off midway now fails visibly, instead of hanging or passing for complete.
- Requests made while an update swaps a user's container wait for the new one instead of failing after 90 seconds, and a container
  that starts slowly is no longer removed while it starts.
- Signing out closes the event streams and tunnels of that session at once; other devices stay connected.
- "Stop" in the administration is no longer undone by a request that was already waiting for the container.
- A client that leaves while a container starts is no longer counted as an open connection, which kept the idle stop from ever
  applying.
- The desktop app and the iOS app follow their server from http to https.
- A search with an expensive regular expression no longer stops the backend for everyone: after 30 seconds, reading included, it
  ends and says so, and a new search ends the one before it. The search tool of the built-in engine no longer blocks either, and it
  ends at once when the run is stopped.
- A document whose preview conversion hangs no longer blocks the previews of the documents after it for good.
- "Import folders" says what it skipped and why, on the web and in the iOS app. Links and special files are skipped instead of
  followed, and one unreadable file or folder no longer ends the import.
- An agent parked at a usage limit continues as soon as the limit is free, not only at the reset the provider had named. A limit
  lifted earlier (a redeemed reset, another account) left a background workflow or a subagent waiting for hours. While one is
  parked, cbase asks Claude or Codex again every few minutes.
- A workflow agent that continues after a usage limit counts as running from its first moment. Until now the workflow learned it
  only at the agent's end and meanwhile kept new agents of the same provider waiting. A server restart in that stretch lets it
  continue its session instead of starting it anew.
- Tables in the Markdown surface keep their words whole. On a phone, and in every narrow pane, the columns were squeezed to a few
  letters; they now take a readable width and the table scrolls sideways.
- A long code line or formula no longer widens a whole Markdown file. On a phone the text wrapped at that width, ran out of the
  screen and the page slid sideways; the text now always fits, and what is wide scrolls inside its own block.
- A workflow's card names the phase in which agents work. A script that runs branches in parallel says its phase once, so the
  card kept showing a phase that had long been finished; the list of active runs now reads the same value.
- The timeline agent enters events also with smaller models: fields that belong to another action are ignored and named in the
  answer instead of rejecting the call, and a run that repeats the same rejected call stops after the fifth time with the reason,
  instead of running to the step limit.
- A Claude chat keeps working after you sign in to another Claude account: the CLI refused to continue a conversation that
  another account had begun.
- A stalled subagent is recognized again while the Claude CLI only reports that its process is alive.
- Codex 0.179 wraps each code-mode call in an item of its own; it no longer shows as an extra "tool_call" card.
- A usage limit reported as just "You've hit your limit" is recognized as one, so the chat waits for the reset instead of
  failing.
- A background workflow keeps its duration across a server restart. A run continued after a restart or deploy counted its time
  from the restart, so a workflow running for hours showed a few minutes.
- The agent's task list survives a compaction. After the conversation was compacted the agent no longer knew its own task
  list, so the steps above the composer stood still until someone asked; the first turn after a compaction now carries the
  list with its open steps, and the agent keeps ticking them off or clears it.
- Coming back to the chat's Artifacts tab no longer reloads the open file. The file was drawn straight into the tab's place,
  which goes away while another tab is in front, so editor, diagrams and the place in the text were built anew on every return.
  It now lives in a box of its own that only moves in and out of the tab, and the reading place is taken up again.
- The Codex usage ring no longer stands at 100 % while work goes on. cbase read the Codex limits only from what the CLI
  wrote during the last turn, so a limit stayed on screen until the next turn, however long ago it had reset, and an
  exhausted side bucket (such as "premium") counted as the whole account. The limits are now asked from the provider through
  `codex app-server` (`account/rateLimits/read`, no tokens, cached for a minute); whether anything is at its limit says the
  provider's own "ordinary usage allowed". The wait after a Codex limit asks the same way when the failed turn names no
  window. The session files remain the fallback, and there a limit without a window expires at the next reset before it.
- The side bar's edge no longer lights up under the pointer through a file open in a chat tab: the code pane beneath the tab is
  now hidden while the tab is in front.
- iOS: the file viewer's table of contents jumps to the heading again; the jump was pulled back to the top of an editable file.
- Markdown editor (web): tables and code blocks of an editable Markdown file draw again in the live preview; their widgets
  declared a field named like CodeMirror's own `editable` getter, which threw in the browser bundle.
- Codex subagents and chats in a project no longer fail with "refresh token was revoked" after a few days or after signing in again. The Codex login now lives in one shared folder that every project container mounts, and each Codex home links to it: a new sign-in reaches every project at once, and a token refresh inside a project is saved for everyone instead of spending the login. Every project container is recreated once, in its next idle moment.
- Code map: the hover card grows with its longest name or path instead of cutting it, wraps only past the room in the pane, and
  moves to the left of the pointer near the right edge.
- Code map: the hover card is set in three parts — name, code and place — told apart by weight and brightness, not by colour: the
  class dimmed before the bold function name, the folder dimmed before the file name, the counts in a quiet foot.
- Code map: a click on the map or one of its boxes no longer draws a focus ring around its edges.
- Code map: dragging or double-clicking no longer marks the map's names, chips and boxes as text; search and input fields still can.
- The code map's toolbar no longer breaks its buttons over two lines on narrow windows: below a certain width "Go to open
  file", "Rescan" and "Reset layout" show only their icon, and no button squeezes.
- Switching between the chat and the code map no longer makes the map (or the chat) jump down and back up for a frame: the
  header is measured again before paint when its title row comes or goes.
- The agent's task list no longer vanishes for a moment when an item is checked off: a task-list call that is still
  streaming its arguments no longer counts as an empty list (web and iOS).

### Security

- Breaking: a preview link is bound to the instance of its project. A project without a project container cannot be shared by a
  link any more, and existing links of such projects end; move the project into a project container to share it. The control port of a browser or debugger is refused, whoever started it.
- Breaking: the gateway refuses requests to its API that another web page sends in the user's name, and a link on another page
  straight to an `/api/…` address. A proxy that does not pass the public `Host` on needs the new setting `GW_PUBLIC_ORIGIN`.
- With `GW_SECURE=1` the gateway sends http visitors to https and tells browsers to stay there (HSTS). The warning at the start
  about a missing `GW_SECURE` now also comes with a gateway on the loopback address.
- A container that cannot be started no longer shows the internal `docker` command line in its error, not even to visitors of a
  public link; it is in the gateway's log.

## [0.8.1] - 2026-12-11

### Added

- Code map, entry points: three new kinds of start — Pages (Next.js `page`/`layout` files of the app and pages router, labelled
  with their route), Framework hooks (FastAPI middleware, exception handlers, `lifespan=`, app-level `Depends(…)`, Express
  `app.use(…)`, Next.js `middleware`/`proxy`) and Agent tools (functions in a `tools=[…]` list, `@tool`, and functions decorated
  with a project decorator that registers them). Servers started from a Dockerfile, a compose file, a Procfile or
  `uvicorn.run("app.main:app")` count as programs.
- Code map: anonymous callbacks handed to a call on the module level (`router.get("/x", async (req, res) => …)`, an MCP
  server's `registerTool`/`setRequestHandler` handler, `app.use((req, res, next) => …)`) are functions of their own, with the
  calls they make, and route handlers, agent tools and hooks point at them.
- Code map, entry points: decorator routes of controller classes (NestJS `@Controller`/`@Get`, under the app's
  `setGlobalPrefix`), single-page apps (the script of `index.html`, a file that mounts the UI with `createRoot` and friends,
  Expo's `App` and `expo-router` screens) and Alembic migrations (`env.py`, each revision's `upgrade`/`downgrade`).

### Fixed

- Code map: functions bound through a wrapper (`forwardRef`, `memo`, `useCallback`, `withX(async …)`), arrow functions whose
  parameters span several lines and generic arrows in TSX now appear on the map; Next.js route handlers exported under another
  name (`export const GET = handler`, `export { handler as POST }`) are linked.
- Code map: code that runs when a file is imported (module-level calls, functions handed on there, imported modules) shows as the
  file's module level, so a program reaches what its imports set up; a nested function hangs on the function that defines it, a
  method handed on as `self.method`/`this.method` gets its arrow, and Python validators, properties and dunder methods hang on
  the class's constructor instead of being marked "unused?".
- Code map: Next.js pages and middleware under `src/` are found; a script that runs build output (`node dist/main`) leads to its
  source; calls into a workspace package resolve to its source through re-exports, also without installed `node_modules`;
  components handed on as JSX attributes and functions in module-level lookup tables count as used; `Class.method` handlers
  resolve; a Python program reaches the plugins its packages load on import.

## [0.8.0] - 2026-12-10

### Added

- The web app has a chat font too (Settings → Appearance → Chat font): Inter, Geist or Manrope for messages, replies and the
  input field, stored on this device like the text size.
- On iOS the chat offers seven more fonts: the bundled Inter, Geist and Manrope (SIL Open Font License) and the built-in Futura,
  Gill Sans, Optima and SF Mono (Settings → Appearance → Chat font).
- Code map in the coding chat ("+" behind the last tab → "Code map"): the project of the chat's instance as folders and files
  with their functions, arrows from callers (left) to callees (right), bundled with a count when zoomed out. Double-click a box
  to enter it, a function to see its flow (branches, loops, try/catch, returns and calls; plain lines fold into one step) next
  to its code, and a call in the flow to go one level deeper. Click to highlight a function and its arrows and open it in the
  editor; drag anywhere to pan (a box too; Space + drag and the middle button as well), move a box by its header (the layout is
  kept per project; pan and zoom survive a trip to the flow), search with ⌘F, and switch on tests, calls into external code, or only
  what this branch changed. Functions without callers that are not exported are marked "unused?"; HTTP calls with a fixed path
  are linked to the matching server route and functions passed as callbacks get a dashed arrow. The editor's context menu
  gains "Show on Code Map". TypeScript, JavaScript and Python, computed through the language servers the editor already runs:
  the map fills while the project is indexed in the background (cached per file by content, only changed files again) and
  pauses while an agent works in the same instance; a language without a language server only skips its own files. New endpoints `POST /api/projects/:id/lsp/codemap/status`, `…/graph` and
  `…/layout`.
  HTTP links also cross repos: a call to a base URL (`${RAG_URL}/crawling/tasks`, `BASE + "/x/" + id`, `new URL(…)`) reaches
  the route whose full path ends with it, prefixes included (FastAPI `include_router`/`APIRouter(prefix=…)`, Express
  `app.use("/p", router)`, Flask blueprints); worktrees and copies of a repo inside the project are left out of the map.
  A second view, "Entry points" (switch "Files | Entry points" in the map's head), shows every way into the application with
  the whole chain behind it: HTTP routes (also SSE and FastAPI websockets), programs (a shebang, `require.main`, `__main__`,
  `package.json` bin/scripts, `pyproject.toml` scripts), scheduled and queued functions (cron, setInterval, BullMQ, Celery,
  APScheduler, …) and, folded away, the other roots (functions nobody calls). Left of a route stand the frontend functions
  that call it; to the right every callee to the end, across repos over the HTTP links, each function once, in a band per
  repo or top folder. Click an entry to light its chain, a function to light every chain through it; "Changed only" keeps
  the entry points whose chain reaches a change. The graph answer gains `entries`.
  Boxes without a stored position (entry points, outside boxes, external code) no longer pile up on one spot and no longer
  freeze pan and zoom of the map.
  A click on a function opens its flow in a floating, rounded panel on the right (drag its left edge to resize); the map
  stays usable beside it — pan, zoom, click another function to swap the panel, click empty map or press Escape to close: its name, file:line, callers and callees to jump to, and "Code | Flow | Both" — both side by
  side once the panel is wide enough. A double-click opens it at full width.
  The code in the panel is coloured like the editor (Dark Modern / Light Modern).
  Entry points show their whole name and path; their box grows to fit instead of cutting it.
  The code map's HTTP links read the syntax tree: Python clients (requests, httpx, aiohttp) now link to the routes they call,
  FastAPI routes written over several lines or with an empty path are found, and calls through the project's own wrappers
  (`request(method, path)`, `self._send(...)`, helpers of helpers) link from the caller that supplies the path, with
  constants imported from other files resolved.
  A call that creates an object links to the class's constructor on the code map (its own, or one inherited from a class of
  the project); a class without one, such as a dataclass or a model, is a linked step and callee in the flow panel that
  opens the class in the code.
  A right-click on a box of the code map marks it with a red outline, a right-click again lifts the mark; marks are kept
  per project in the browser and show in both views.
  A gear beside "Reset layout" opens the map settings: show only the connections of the selected box, and let every
  marked box light the same path a click on it would, in red (visible beside a selection and in the selection-only mode).
  ⌘-click (Ctrl-click off the Mac) on a box selects it quietly: its flow panel opens without lighting its path.
  The name of a band in the entry-points view keeps its size at every zoom and shows the branch its code repo stands on.
  A "Rescan" button indexes every file of the project again (new endpoint `POST …/lsp/codemap/rescan`); the header
  buttons carry small icons, and the map settings gain "Move boxes" (off: boxes stay, dragging them pans the map).
  The map settings choose what the change marks compare against, for the whole project: the main branch (detected as
  before), the last commit (only the uncommitted work), or a named branch, tag or commit (new endpoint
  `POST …/lsp/codemap/base`). A base the repo does not know shows no marks and says so.

- The project memory understands more of the CLAUDE.md format, the same for Claude, Codex and OpenRouter: `@path` imports
  (up to four hops, only within the project), `CLAUDE.local.md`, and rules in `.claude/rules/**/*.md`. A rule without `paths:`
  is loaded in full; a rule with `paths:` and a CLAUDE.md or AGENTS.md in a subfolder are listed with their scope, and the
  agent reads them before it works there. A CLAUDE.md that already mentions `@file` after a blank now pulls that file in,
  as Claude Code does.

- `cbase_screenshot` takes an optional `path`: the agent can show an image that already exists as a file (PNG, JPEG, GIF or
  WebP, such as a chart or a render it made) as a card in the chat, the same way as a browser screenshot. The file is read the
  way the agent itself sees it, through the project container or its copy, so nothing outside the agent's reach can be shown.

- `cbase_task_list`: the agent's task list is now a cbase tool, the same for Claude, Codex and OpenRouter. Each call carries
  the whole list; the open steps show in the bar above the composer on web and iOS while the agent works. The Claude CLI no
  longer offers its own task tools in the mode cbase runs it in, so the bar had stayed empty for Claude chats; the loop
  engine's own `TodoWrite` is replaced by the same tool, and the own task tools of the Claude CLI and of Codex are switched
  off in every run, so an agent never keeps two lists. Older chats still show their earlier task lists.

- Outputs show office documents in the window: a PowerPoint deck (also Word, Excel and their OpenDocument and older formats)
  opens as a PDF the server converts with LibreOffice the first time, kept until the file changes. On iOS, PDFs now show in
  the app as well. New endpoint `GET /api/chats/:id/outputs/preview?path=…`; the backend image now carries LibreOffice
  (about 200 MB).

- Settings → Browser → "Into the background when unwatched": after a chosen time (1, 5, 15 minutes or 1 hour; default never) a
  streamed browser nobody is looking at and no agent is using pauses its pages like a background tab — animations stop, timers
  slow down — and continues as soon as someone looks again. Without it an animated page kept rendering at full rate.

### Changed

- Breaking: the browser view's HTTP API changed. The picture now comes as a WebSocket stream (`GET /api/browsers/<id>/stream`);
  the old single-image stream and its input route are gone, and `GET/PUT /api/browser-background` is new. An iOS app older
  than 0.8.0 shows no picture in the browser view: update the app. The API level stays 1, so such an app is not told it is
  too old.

- Your own messages in the chat stand in a rounder bubble tinted with the accent color at low opacity instead of a grey one,
  on the web and on iOS; on iOS the "›" in front of the text is gone.
- The task list above the composer no longer carries an "Agent's tasks" title (web and iOS); only the progress stands above it once a step is done.
- Subagents now consult the project knowledge before they dig into code, and hand what they learned back in their report
  under `Learnings:`; the main agent checks those and writes what holds into the knowledge base. Before, agents below the chat
  had no guidance on knowledge at all, so work delegated to them never reached it. Workflow agents read knowledge too.

- The rollout tool no longer refuses a branch other than main: it rolls out (to try a feature branch on a server first) but
  warns before the first step and names the branch in a warning row of the final table, so an unintended rollout is seen.
  Committing from a rollout (`--commit`) still works only on main.

- The chat's "Outer loop" sheet is quieter and easier to scan: each agent is one row with a status dot (on, off, running, last
  run failed), the notes read as a timeline with long ones folded to two lines and scroll inside a sheet of fixed height, and
  the notes filter is a row of chips instead of a dropdown. Dialogs keep their rounded corners when they scroll. The button behind the last chat tab is now a "+" that sits centred in the row with a little room to the tab.

- The streamed browser now shows the whole Chrome window — its own tabs, address bar, menus and dialogs — as one continuous
  H.264 video at 30 frames per second, on the web and on iOS. Hover effects, animations and scrolling come through as they
  happen instead of a few pictures per second. Every browser (your own and the agents') runs with a window on a virtual display
  of its own; your browser's window follows the size of the pane, an agent's keeps its size. Mouse, wheel and keyboard go
  straight to that window (Cmd shortcuts become Ctrl, pasting sends your clipboard as text). This replaces the single-image
  stream and the "Stream format" setting; cbase's own tab row and address row over the browser are gone. On iOS a tap clicks,
  one finger scrolls, a long press is a right click and the keyboard button types into the page. The DevTools drawer under the
  web browser is gone too — Chrome's own DevTools open with F12 inside the window. The picture carries no mouse pointer of its
  own (your pointer is the only one, without the lag of the round trip), no window buttons that could close the browser, no
  warning bar about the sandbox and no "Restore pages?" prompt after a restart.
- A browser nobody is looking at stays open instead of closing after 15 minutes, so its pages keep their scroll position, forms
  and script state. After 5 minutes unwatched its pages are asked to release memory (caches, garbage); only the cap on chat
  browsers per server still closes the one unwatched longest.
- The right chat bar can be dragged as wide as you like: it used to stop at 640 pixels, now only the conversation keeps 320
  pixels next to it (enough for the input and to drag the bar back). A width chosen in a wider window is kept and shows
  narrower while the window is smaller.
- While a browser is open in its own window ("Open in its own window"), the right chat bar shows "Opened in its own window"
  with a "Show here" button instead of a second live view. With both watching, the browser took the bar's narrow, tall size
  and the extra window showed it in portrait; now it takes the window's size. Applies within one browser on one computer.
- A preview link now makes the whole application reachable, not only the port it points to. Every other port of the same
  instance answers under the link as `/__cbase_port/<port>/…`, and addresses like `http://127.0.0.1:54321` that the page uses in
  the visitor's browser are rewritten to that path — so a frontend whose login calls a separate auth server (Supabase) works
  through one link without changing its code or `.env`. Supabase's session cookie is translated between the link's name and the
  local one, so the app's server code sees the login too.

### Fixed

- Choosing Helvetica Neue as the chat font on iOS shows Helvetica Neue; it used to fall back to the system font silently.
- Outer-loop agents on a third-party provider (loop engine) can read the observed chat again: `cbase_chat_analysis` was
  rejected as needing an approval in every run. Empty placeholder fields sent to `cbase_timeline_write` are dropped instead
  of rejected, and a rejected field now names the fields the action takes; a small model no longer repeats the same call
  until the step cap.
- The right chat bar no longer wobbles when the chat list on the left is dragged or slides: its width glides only when it opens or closes itself.
- An agent's browser in a project container shows its picture again. Since the whole-display stream its display could not
  start there, and the view stayed empty.
- Claude runs no longer offer the Claude CLI's account-bound tools (cloud triggers, push notifications, plugin publishing,
  uploads and design sync). They acted on the logged-in claude.ai account past cbase, where no schedule, approval or usage
  count saw them.

- Typing into a streamed browser lagged, the more the faster you typed — in a project's browser by seconds. Every character
  started its own input process and waited for the one before; letters, digits and punctuation now go through the one input
  channel that is already open (about ten times faster per key). Umlauts and other characters outside ASCII keep the slower
  path, which keeps them from getting lost.
- A dynamic workflow that called `agent()` with an object instead of a prompt (`agent({ prompt: "…" })`) started an agent whose
  whole task was "[object]"; the run finished without doing anything. Such a call now fails at once with an error that shows
  the right form, `agent("…", { label, phase, … })`.

## [0.7.0] - 2026-12-01

### Changed

- The streamed browser answers hovering faster: a hover effect no longer waits for the page tick (up to 200 ms), at most
  every 50 ms a mouse move releases the next image. In video mode the last image of a burst is held about 25 ms shorter.

### Added

- The streamed browser on the web can arrive as video: Settings → Browser → "Stream format" switches between single images
  (each image sent whole, as before, the default) and video (H.264, only what changed — far fewer bytes, smoother on slow
  connections). Video needs ffmpeg on the server and a browser with WebCodecs; up to two viewers at once get video, everyone
  else, and any viewer whose decoder fails, keeps getting single images. While the page moves, video uses the same smaller,
  softer image as single images do, so the browser keeps up with scrolling; it is sharp again at rest. The choice takes effect
  when the browser view reconnects. iOS and the desktop client are unchanged.

### Fixed

- The mouse wheel scrolls the streamed browser on the web again, and hovering reaches the page at once. Over the WebSocket
  wire, wheel and hover events were collected for one frame and then never sent on their own — they only went out with the
  next click or key press.
- Dragging in the streamed browser works: scroll bars, sliders and text selections follow the mouse. A move with the button
  held reached the browser as plain hovering, so nothing was dragged.
- Releasing the mouse outside the streamed browser after a drag no longer leaves the button pressed in the page, which made
  later clicks open menus or select text at random.
- The agenda keeper no longer runs into the step cap of 60 tool rounds when it keeps repeating a call that fails: a run stops
  after 20 tool calls or after 4 failed calls in a row, with the reason in the run's error. Every outer loop run now records
  its tool calls (tool, success, a short error) with the run, so a failed run shows what it did.

## [0.6.1] - 2026-12-01

### Fixed

- Screenshots and recordings of the agent appear in a chat again after it has shown 20 of them. The per-chat cap counted the
  captures already shown, so every new one was deleted before the end of the turn, although the agent was told it would
  appear. The cap now applies only to captures not shown yet, and never to the one just made.

## [0.6.0] - 2026-12-01

### Changed

- The agent's browser runs on Playwright MCP 0.0.86 (was 0.0.84): snapshots show content inside and behind dialogs again,
  form controls are found by their label, evaluated results keep values JSON cannot carry, plain HTTP addresses stay on
  HTTP, and downloads with the same name no longer overwrite each other.
- A skill's instructions no longer have a length limit when an agent writes them (it was 100,000 characters). The
  description keeps its limit of 1,000 characters, since it is part of every turn.

### Fixed

- Compacting a long chat no longer reports "Compaction failed: HTTP 524" behind a proxy with a request timeout. The server
  answers after at most a minute that the compaction is still running; the chat keeps showing it and reports the end, or
  the reason it failed, when the summary is done (web and iOS).
- Loading the tools of a remote (HTTP) MCP server that refuses the request, for example because of a missing or wrong
  key, now shows the HTTP status and the server's own reason instead of "JSON-RPC undefined".

## [0.5.0] - 2026-11-29

### Changed

- A marked text in the iOS chat now has a handle at each end. Dragging a handle moves that end word by word, also across
  messages; the other end stays put and the Reply/Copy menu follows.
- On the web, the selection menu in the chat follows a selection whose ends are moved by shift-click, the keyboard or the
  handles of a touch screen, so Reply and Copy take the current text.

### Removed

- "Adjust" (rephrasing marked text after an instruction, with the result on the clipboard) is gone from web, iOS and
  server: the marker menu offers Reply and Copy, the routes `/api/adjust` and `/api/adjust/prompts` are removed, and so is
  the `adjust` app agent. Stored instructions and the agent's model choice are deleted at the next start; past usage
  stays visible under "Adjust".

## [0.4.0] - 2026-11-29

### Added

- The agenda of a coding chat gets an archive. A finished subtree can leave the active tree with the new `archive`
  operation and come back to its old place with `restore`. Top-level items that have been finished for a week go to the
  archive on their own. `GET /api/chats/:id/agenda/archive` lists the archive page by page and searches the active items
  and the archive (`q`). `GET /api/chats/:id/agenda` takes `open=1` (only unfinished items) and `point=<id>` (one
  subtree, also an archived one), and the agenda carries the number of archived subtrees (`archived`).
- Web and iOS hide finished agenda items by default; a footer row "n done" shows them. A search field covers the
  active items and the archive, and an "Archive" section at the end lists archived subtrees and opens them read-only.

### Changed

- Agents read only the unfinished part of an agenda by default (`cbase_agenda` with `done: true` for everything, `id`
  for one subtree, `archive` and `search` for the archive). The same applies to the agenda block at the start of a
  session. Writing (`cbase_agenda_write`, `cbase_agenda_maintain`) answers with only the items it touched, the next
  step and the counter instead of the whole agenda. Together this cuts what a long agenda costs per read and per check
  from tens of thousands of tokens to a few hundred.
- An agenda holds up to 500 active items (was 200); the archive does not count.
- A message from one chat to another (`cbase_agent_send` to `chat:<id>`) goes straight into the other chat: with Claude
  into its running turn at the next tool step, otherwise as a turn of its own. An open question card or review in the
  other chat stays open and waits for the human; only a workflow chat waiting at its gate takes the message after the
  answer. The sending chat shows a "Message to …" card, the receiving one a "Message from …" card, each with a jump to
  the other chat. A message carries text only, and an archived chat refuses it.

### Removed

- Channels between chats: the channel sidebar (web) and channel pane (iOS), channel cards in the history, the
  `channel:<id>` address and the `files` field of `cbase_agent_send`, the view `channel` of `cbase_agents_list`, and the
  routes `/api/channels/…`, `/api/chats/:id/channels` and `/api/workspaces/:id/channels`. Existing channels, their
  messages and cards are deleted on the first start. An older iOS app shows an error in its channel pane.

### Fixed

- Agents of a dynamic workflow no longer receive the human's last message of the turn ahead of their job. That message
  outranked the job, so a workflow started in a turn where the human had only asked a side question had every agent
  answer the question instead of doing the agreed work. Each agent now gets only the job the script computed.
- When an agent starts a dynamic workflow or a graph workflow in the background, the start answer now tells it how to write to
  the running agents (`cbase_agent_send` to `wf:<runId>:<n>` or `graph:<startId>`). Agents used to stop and restart a workflow
  to change one instruction, or claimed its agents could not be reached.
- A message can now reach a workflow agent the script has not started yet: `wf:<runId>:<label>` goes onto the job of the
  next agent with that label, `wf:<runId>` onto the job of every agent started from then on. Before, only running, waiting
  or parked agents had an address, so a correction for a later step meant stopping the workflow.
- Dropping a folder on a chat (as attachments, on the artifact list, or on a chat folder's context) uploads the files inside
  it, with their subfolders where the target keeps paths. Before, the browser handed over the folder itself as one unreadable
  file and the upload stopped with "Failed to fetch". A file the browser cannot read, such as a cloud-only placeholder of a sync
  client, now fails with its name and a hint to make it available offline.

## [0.3.1] - 2026-11-25

### Added

- Claude and Codex models now come from the CLIs' own account catalogs: a model the signed-in account can use appears in the
  picker with its effort levels, default level and context window without a cbase update; a model the plan may not use, a
  hidden one, or one that needs a newer CLI stays out. Without a catalog the built-in lists apply. The built-in Codex list
  gains GPT-6.2 Sol, GPT-6.2 Astra and GPT-6.1 Terra, and the `/model astra` alias now points at GPT-6.2 Astra (`astra6`
  for GPT-6 Astra).

### Changed

- The backend image ships Claude Code 2.1.332 (was 2.1.322) and Codex 0.172.0 (was 0.162.1). Every flag, lock list and
  stream shape cbase relies on was re-measured against the new binaries; the guide to dynamic workflows now says that a
  failed call also ends the replay on resume, as the reference does.
- Text that cbase hands a running Claude process without a human having typed it (a completion notice, an event, an
  agent's message or report, a scheduled continuation) is marked `isSynthetic`, so the CLI never takes it for the user's
  own words. A human follow-up stays unmarked.

## [0.3.0] - 2026-11-24

### Added

- Settings in web and desktop show the running version under About.
- The iOS app tells the server its version and API level, shows app and server version in Settings, and says clearly when a
  server needs a newer app.
- `GET /api/version` and build fields in `/gw/info` report the product version, build id and API level.
- `VERSIONING.md` describes how versions, build ids, build numbers and the API level work.

### Changed

- iOS build numbers are computed from the commit count instead of being set by App Store Connect; store builds are made only
  from a release tag.
- `./deploy`: a green gate now serves every clone on the same machine. Its marker lives in `~/.cache/cbase-gate` and is keyed by
  the working tree, the installed dependencies and the local environment, so a deploy from a separate rollout clone of the same
  commit no longer repeats the test suites. The suites no longer read the installation's `deploy.local.json`.
- The desktop app shows the cbase lens and name next to the window buttons, and every left sidebar of the iOS app starts with
  them instead of the section's name.
- In the chat's Outputs list the download button now appears in place of the size or count on hover instead of pushing it
  aside.

## [0.2.0] - 2026-11-23

### Added
- Delete your own account from the iOS app (Settings → Account or Profile → Account) and the web client (Environment settings):
  `POST /gw/account/delete` re-checks the password, refuses the last admin while other users exist, and erases the account with
  both volumes in the background, retried after a restart. Settings on iOS also gets Sign out and a Version row.
- Privacy policy and support page of the iOS app as a GitHub Pages site under `docs/`; the cleanliness guard lets the
  `https://<owner>.github.io/cbase` address through, like the GitHub repository address.
- Download from a chat's Outputs: every file and folder row gets a download link on hover, the Outputs row downloads the whole
  place, and a folder comes as a ZIP (`GET /api/chats/:id/outputs/folder`; links inside are skipped and listed in
  `_CBASE-SKIPPED.txt`). iOS offers the same ZIP in the toolbar of each folder level.

### Changed
- iOS app prepared for App Store review: privacy manifest (`PrivacyInfo.xcprivacy`, no tracking, no collected data, reasons for
  every required-reason API the app uses), export-compliance and usage-description keys in `Info.plist`, iPhone-only for the
  first release, plain http only for servers on the local network, and a "Privacy policy" row in Settings → About; a gate test
  keeps the manifest and these keys in step with the sources.
- The git bar shows its Repositories section with a single repository too (web and iOS), so the repository is always named.
- New logo: a "C" with a blue square. The app icon (iOS, desktop client, home screen, browser tab) is the dark tile; inside the
  apps the mark comes in two variants, a dark letter on light grounds and a light one on dark grounds, picked by the theme on web,
  iOS and the desktop client's connect page. `tools/icon/build-icons.mjs` writes all of them from two source images.

## [0.1.0] - 2026-11-22

### Added
- First public release: gateway with one container per user, per-user backend (Claude Code and Codex harness), shared web UI,
  desktop client (Electron) and iOS app.
- One product version for every part (packages, gateway, iOS app), checked by the gate; `node tools/version.mjs release x.y.z`
  prepares a release.
- Licensed under the GNU Affero General Public License, version 3 (AGPL-3.0-only); the settings page "Third-party notices" links
  the licence and the source code.

### Security
- The first-time setup needs a one-time setup token from the gateway's log (or `GW_SETUP_TOKEN`), so a fresh gateway cannot be
  claimed by whoever reaches it first.
- VS Code Remote Tunnels start only after the user accepted the VS Code Server licence in the UI; cbase never accepts the licence
  on the user's behalf.

[Unreleased]: https://github.com/kiyanstenke/cbase/compare/v0.23.3...HEAD
[0.23.3]: https://github.com/kiyanstenke/cbase/compare/v0.23.2...v0.23.3
[0.23.2]: https://github.com/kiyanstenke/cbase/compare/v0.23.1...v0.23.2
[0.23.1]: https://github.com/kiyanstenke/cbase/compare/v0.23.0...v0.23.1
[0.23.0]: https://github.com/kiyanstenke/cbase/compare/v0.22.0...v0.23.0
[0.22.0]: https://github.com/kiyanstenke/cbase/compare/v0.21.0...v0.22.0
[0.21.0]: https://github.com/kiyanstenke/cbase/compare/v0.20.0...v0.21.0
[0.20.0]: https://github.com/kiyanstenke/cbase/compare/v0.19.0...v0.20.0
[0.19.0]: https://github.com/kiyanstenke/cbase/compare/v0.18.0...v0.19.0
[0.18.0]: https://github.com/kiyanstenke/cbase/compare/v0.17.0...v0.18.0
[0.17.0]: https://github.com/kiyanstenke/cbase/compare/v0.16.0...v0.17.0
[0.16.0]: https://github.com/kiyanstenke/cbase/compare/v0.15.1...v0.16.0
[0.15.1]: https://github.com/kiyanstenke/cbase/compare/v0.15.0...v0.15.1
[0.15.0]: https://github.com/kiyanstenke/cbase/compare/v0.14.0...v0.15.0
[0.14.0]: https://github.com/kiyanstenke/cbase/compare/v0.13.0...v0.14.0
[0.13.0]: https://github.com/kiyanstenke/cbase/compare/v0.12.0...v0.13.0
[0.12.0]: https://github.com/kiyanstenke/cbase/compare/v0.11.0...v0.12.0
[0.11.0]: https://github.com/kiyanstenke/cbase/compare/v0.10.0...v0.11.0
[0.10.0]: https://github.com/kiyanstenke/cbase/compare/v0.9.0...v0.10.0
[0.9.0]: https://github.com/kiyanstenke/cbase/compare/v0.8.1...v0.9.0
[0.8.1]: https://github.com/kiyanstenke/cbase/compare/v0.8.0...v0.8.1
[0.8.0]: https://github.com/kiyanstenke/cbase/compare/v0.7.0...v0.8.0
[0.7.0]: https://github.com/kiyanstenke/cbase/compare/v0.6.1...v0.7.0
[0.6.1]: https://github.com/kiyanstenke/cbase/compare/v0.6.0...v0.6.1
[0.6.0]: https://github.com/kiyanstenke/cbase/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/kiyanstenke/cbase/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/kiyanstenke/cbase/compare/v0.3.1...v0.4.0
[0.3.1]: https://github.com/kiyanstenke/cbase/compare/v0.3.0...v0.3.1
[0.3.0]: https://github.com/kiyanstenke/cbase/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/kiyanstenke/cbase/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/kiyanstenke/cbase/releases/tag/v0.1.0
