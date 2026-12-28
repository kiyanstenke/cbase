# `machine/` — the service on a connected machine

Lets chats work on a machine of the user as if Claude Code or Codex had been started there. One outgoing channel to the server; the
service starts processes, carries their input and output, ends them, and moves files. Chats, history and approvals stay on the server.

| File | What |
|---|---|
| `protocol.js` | the channel: every frame, every limit, what each may mean. The source; the server carries a byte-equal copy |
| `contract-cases.mjs` | the contract as cases, run against this service and against the fake machine of the backend tests |
| `service.js` | the channel: hello, welcome, life signs, starting, delivering, operations |
| `runner.js`, `gateway.js` | the paired service: what each answer of `session` changes; the signed requests |
| `permissions.js`, `state.js` | what may work here, the phones, the stop; one file that is always whole |
| `log.js`, `witness.js` | what ran here, one line after the other; the commands an agent ran, read from the output of its CLI |
| `commands.js`, `local.js`, `qr.js` | `cbase-machine <command>` and its way to the running service; with `--json` for the desktop app (`client/machine/`) |
| `stop.js` | the stop and the end of a connection where the service does not run, or hangs; the desktop app has it too |
| `sign-ins.js` | whose the sign-ins of the CLIs here are, and how they go |
| `programs.js`, `checks.js`, `sessions.js` | the CLIs and language servers set up from lists (that of the language servers stands in `lists/lsp/`, with the versions of the backend image); what is there and what is missing; where a CLI looks for a session |
| `copies.js`, `compose.js` | the copies by their id; the containers that belong to them |
| `update.js` | a newer version: signed by the same team, under its own name, really newer, taken over while no agent works |
| `processes.js`, `journal.js` | processes and their output on disk; what a crash left behind; a full disk |
| `lock.js` | one service per folder, and who has it |
| `files.js` | put, get, stored texts, folders |
| `approval.js`, `approval-vectors.json` | what is signed, and the verdict over an approval of an iPhone; values shared with the iOS app |
| `platform/` | the only place that knows the operating system: `index.js` is the contract, one file per system |
| `native/darwin/` | the starter of macOS (Swift, its own README) |
| `install.sh` | the installer the server hands out |
| `main.js` | the service and the commands as one program |

A chat over the whole way (server, service, broken connection, new server, killed service) is `test/chat.test.mjs`; it needs `npm ci` in
`server/backend` too.

`npm ci` here, then `node --test machine/test/<file>.test.mjs`. The gate runs them as the suite "Machine", on Linux too
(`./check --short` in the CI): there the service has no package, no autostart and nobody to ask, it is the proof that nothing outside
`platform/` depends on macOS.

## Rules

- `process.platform` stands in `platform/` alone. The rest asks a function of the contract or a reported capability.
- The connection never decides over a process: a close code or an HTTP status means "later again". Only the answer of `session` ends any.
- Nothing is lost silently: output is on disk before it is sent; a stream that drops its oldest part says so (`skipped`).
- The CLIs have homes of their own below the service's folder (`cli/claude`, `cli/codex`); the person's `~/.claude` and `~/.codex` are not touched.
- A process is ended only with its number AND its start time. What may still live without that proof is told as `unknown`, and so is what the system lets
  nobody of here end (`sudo`): nothing waits for it, neither an update nor a signal.
- A process that ends because the service ends counts as lost, never as stopped: nobody wanted it, so its chat goes on.
- What concerns one process (a journal cut short, an unreadable file) ends that process, never the channel; a full disk ends nothing.
- What the server sends is looked at before it counts, and costs the connection at most, never the service: a frame that does not fit, a token with a
  line break, an id as long as a book. With nothing allowed here it hears what `hello` says and no more; nobody asks the network for it, and a CLI is
  set up only if a person at the machine wants it.
- What extends is written down first and applies then; what restricts applies first (`state.js`).
- A new frame, limit or rule is a case in `contract-cases.mjs` first.

- **More only here, less from anywhere.** A session of the server can stop, take away, remove. A permission, a phone, starting again need a yes at this
  machine or the signature of a phone it knows; the id of a permission counts once. Without any permission nothing starts and no file moves,
  except that a copy goes to the trash: its workspace may be gone before this machine hears of it. What cannot be fetched back, its data in Docker, then stays.
- A yes counts while somebody waits for it: a window that was closed, a command broken off, and the question still on the screen changes nothing, nor is
  the code for a phone worth anything any more.
- A connection is whole or none. The key is made after the yes and goes again with every failure; what died between the server's answer and the
  autostart, `settle` finishes, and where cbase removed the machine it takes the autostart away (`begun` in `state.js`).
- Unseen nothing starts: the line of the log is written first, with what is run, and never holds a value of the environment. Refusals are counted, so
  nobody who may do nothing can fill it. A log that cannot be read stops no stop.
- What belongs to a run is found by parent and group, by the mark in its environment (`CBASE_MACHINE_RUN`), and on macOS by the coalition of the
  service. What a run leaves when it ends by itself stays, is remembered, and ends with the stop or with the permission it was started under.
  What cannot be ended is named. Without a coalition the stop says that it cannot see everything.
- An end is repeated until a list was read and was empty, and reaches whole groups: who forks in the moment its parent is ended stands in no list taken before.
- The stop comes to an end whatever state the service is in. A service that works gives a sign of life every second, however long Docker takes; one that gives none is
  ended itself, and everything it had started after it. "Nothing runs here" is never concluded from a missing program or file, only from a look.
- The sign-ins of the CLIs stay over a disconnect for the same account of the same server (`signedFor`). Before anybody else is connected they are removed, and where that
  cannot be done nobody else is connected. `disconnect --sign-out` removes them at once.
- An answer of the server that was lost may have been a yes: the same question is asked again before the key goes, and where nobody answers the person hears that the server
  may list this machine.
- Containers are found two ways: the project cbase named (`cbase-<copyId>`, taken down), and any other Compose project whose folder lies in a copy (its
  containers are stopped and stay). After a crash the first are taken down before hello; the others are what a run left, and stay.
- A turn of OpenRouter lives on the server. The frame `turn` and `welcome.turns` name it here, so that an update waits for it and the machine stays awake.
- A coalition counts only when launchd started the starter (`CBASE_MACHINE_OWN_SCOPE`): in a terminal it is the terminal's, with everything in it.
- What a version of a CLI prints is the witness for its commands; a CLI that prints them otherwise is a case in `test/log.test.mjs`.

## How it ends and begins again

The starter (or the autostart) starts the service again after every end. Code 0: at once, it asked for it — another version may lie behind `current`.
3: another service runs on this folder. 4: this machine is connected to nobody. Three other ends within a minute: the starter goes back to `previous` —
unless the service had greeted its server (`up` holds its number then): from there on it may be the server that ends it, and no server brings an older
version back. A version that ends only after that is mended by the next one, not by the way back.

```
<service>/state.json      server, id, permissions, phones, the stop      <service>/versions/<version>/   the packages
<service>/log-head        the last line of the log, by number and sum    <service>/current, previous     links to two of them
<service>/run/            processes and their output                     <service>/bad, signer           versions not to take, who signed
<service>/cli/            homes of the CLIs: sign-ins, sessions          <service>/programs/             the CLIs themselves
<service>/incoming/       files that are still coming in, by name        <service>/up                    the service that greeted its server
<service>/holder          who has the folder, while it is taken          <service>/attempt               the desktop app is connecting
```
The folder is left out of the backups of the system: the sign-ins lie in it.

The first package comes with `install.sh` or with the desktop app; both check it like an update (`update.js` `lay`), against the team of a signer the
person was shown or against the team that signed the app (`verifyPackage(file, like)`). An update and the desktop app also want Apple's check of the
package (`notarized`); its ticket is stapled to the package, so the machine needs no way to Apple for it. The script only says whether it is there.

On Linux there is no package yet: nobody could check who signed it. The service runs from the repository there, a yes is typed, and the key is a file.

## What this does not do

- Whoever takes the server over can act on a machine with a permission, as its user: project and workspace of a start come from there.
- Any program of the same user can call the local commands. What extends anything asks the person; where the system has no way to ask (Linux), a typed yes is
  all there is, and a program of the same user could give it.
- The log shows that something was removed, it does not prevent it.
- Containers started without Compose or by Compose outside the copies, simulators, and what an agent hands to the system to start later are not reached by
  the stop. A copy that is removed leaves the stopped containers an agent made in it, with their data.
- A log written anew is noticed where the old one is gone: with every `session` the service looks for the line the server knew, says `broke` when there
  is none, and `verify` says it too. A program that also replaces the service is not noticed by it.
- Whoever may start something here can fill the log with it: every start is written.
