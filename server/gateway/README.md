# `server/gateway/` — the control plane

The gateway is the only process that listens on the network. It logs users in, starts one long-lived container per user, proxies
`/api/*` (HTTP and SSE) to that container and serves the shared web UI (`web/out`). It has no npm dependencies — only Node built-ins
(Node 22, `node:sqlite`). Configuration (`GW_*`) and the overall server layout: [../README.md](../README.md).

| File | What |
|---|---|
| `index.js` | the process: routes, login and sessions, administration, container lifecycle, serving `web/out` |
| `schedule-wakeup.js` | which sleeping containers the tick starts for their next scheduled job; a start that failed is tried again, ever more rarely |
| `outerShell.js` | what `index.js` reads from every request before it decides, as pure functions |
| `proxy.js` | the streaming reverse proxy to the user container (no buffering, so SSE and uploads pass through); no cookie and no Authorization goes into the container; of its answers only the headers on a list come back, no redirect, and no document that could run a script on the gateway's origin; an upgrade is connected through only after the container's 101 |
| `containers.js` | one container and named volumes per user over the docker CLI; `docker inspect` is the source of truth |
| `users.js` | users and sessions in the gateway's own SQLite database (scrypt over the password or its proof, only token hashes stored) |
| `sign-in.js` | signing in with a proof instead of the password, the way older apps take, the user's own password change; the one place a password is checked |
| `vault-contract.js`, `vault-vectors.json` | the sheet of the sign-in and the password vault for gateway, backend, web, iOS and desktop, and its bytes ("Password vault" below) |
| `vault-place-cases.json`, `vault-place-cases.mjs` | what a workspace or a project shows of the vault, as cases every client reproduces, and the reference that writes them: sections, switches, "not used here" and whose login counts instead, what can be added, and what that costs: the websites agents then sign in to again (a project) or once (a workspace), and those of which only the backend, with its list of endings, could tell (`maybe`). `forms`: the same for a login that is being typed |
| `vault-csv-cases.json` | files of other password managers and what is read out of them, for the readers of web and desktop app; written by `web/test/fixtures/vault-csv-cases.mjs` |
| `vault-routes.js`, `vault-store.js` | the routes under `/gw/vault` (dispatched from the sheet) and their rows in `gateway.db` |
| `vault-grants.js`, `vault-notice.js` | a sign-in in the user's container and the one value it gets; the notification for a use without asking |
| `vault-key.js`, `vault-wraps.js`, `vault-crypto.js` | the server's key file, the way into a vault by password, the cryptography the gateway computes itself |
| `vault-recovery.js` | for the operator, with the gateway stopped: the key file is lost for good, or an older `gateway.db` was put back |
| `vault-words.txt`, `vault-common-passwords.txt` | the words a password is suggested from, and the passwords many people have ("The password that opens a vault" below) |
| `machine-contract.js` | the sheet of the connected machines: routes, limits, refusals ("Connected machines" below) |
| `machines.js`, `machine-routes.js` | their rows and rules in `gateway.db`; the routes of the user and of the machine, the channel into the user's container |
| `machine-packages.js`, `machine-notice.js` | the packages and the installer a deploy laid down; the notification for a new machine |
| `i18n-de.js` | German texts of the gateway's own notifications |
| `resources.js`, `cbase-share.js` | RAM and CPU per user container as a computation; the server share of all user containers |
| `host-cpu.js` | how busy the machine's CPU is, from the kernel's counters; the backend carries the same file byte for byte |
| `administration-contract.js` | the administration page's contract between gateway, web and iOS |
| `public-links.js` | public file links: one file of a chat for anyone with the address, optionally behind a password |
| `workspace-gone.js` | a person deleted a workspace: the vault's entries lose it and its projects as places, links to files of its chats end, nothing is allowed for it on a machine any more, and the container is told anew which websites are a project's own |
| `markdown-images.js` | which images a shared Markdown document draws — the only files next to it a link gives out; reads hostile text in one pass |
| `push.js` | iPhone notifications over APNs (the APNs key stays in the gateway, never in a user container). A request without an answer after 10 s drops the connection and is sent once more; what finally failed stands in the log and next to the device (`push-delivery.test.js`). Beside the alert it carries where a tap leads: chat, workspace, project and, for a notice about the board, its entry (`boardEntry`). A device that is offline gets it later: Apple keeps it for a day (`PUSH_KEEP_S`), but only the newest one per app. Host ports are handed out anew at every start of a container, so the port is looked up before each connection, the minute tick listens to whatever runs, and a container that names another user (`x-cbase-user`; an older image names none) is dropped (`watcher-port.test.js`) |
| `build-info.js` | what `/gw/info` reports about the running build (`<root>/current/build.json`), and the copy of the API level |
| `gateway-harness.mjs`, `vault-device.mjs`, `machine-device.mjs`, `machine-bench.mjs`, `*.test.js` | the tests: the real gateway as a child process against a fake docker; a device, a machine and an iPhone in Node that compute what the real ones compute |

## Public file links

A signed-in user can share one file of a chat under `/s/<token>`, without a sign-in, until the link expires or is revoked. The page runs
in an opaque origin and always shows the current state: while it is open and visible it asks every 30 seconds, and when it comes back
into view, whether the file changed. Such a question never wakes a sleeping container.

Per address and minute 120 requests are answered; the pictures and media of a link that is open have a brake of their own (1,500), because
one document may show hundreds and a whole office may stand behind one address.

With a password (set when creating the link or later; the address stays) every address of the link answers 401 without a word about the
file. The password is stored as a salted scrypt hash and never returned. The right one opens the link in that browser for 12 hours, at
most until the link ends; a changed or removed password and a revoked link end that at once. Ten wrong attempts within five minutes lock
an address, thirty over all addresses lock the link for addresses that have not opened it with this password before; a new password
starts the link's count anew (an address keeps its own). The owner's side is not affected. A protected link can be told from an unknown
one (401 instead of 404). The addresses of the page's pictures and media carry a key that expires with the visit: who gets such an
address can load that one link's file until then.

An older gateway does not know the password column and would serve protected links openly: revoke them before going back to one.

Tests: `node --test server/gateway/*.test.js`, or the whole gate with `./check` from the repository root.

## Connected machines

A user can connect machines of their own, on which chats then work as if Claude Code or Codex had been started there. The service on the machine
is `machine/`, the backend's side `server/backend/electron/server/machines/`. The gateway pairs them, says who may connect, carries wishes and
signatures, and passes the channel through. Every route, field, limit and refusal: `machine-contract.js`.

**Who decides what.** Taking away works with every session and at once: a permission, the stop, removing, fewer chats, an iPhone. Allowing more
is decided on the machine: a permission stands here as a wish with a random `grant` id and counts only when the machine has noted that id, after a
person confirmed it there or with a signature of an iPhone the machine knows. So a stolen cookie, an admin's new password or a gateway that was
taken over allow nothing. What the gateway checks of a signature is only there to tell the person at once; the verdict is the machine's.
Off and on again is a new id, so an old signature never fits again. A new password by an admin stops every machine and takes all permissions back.

**The stop.** Every stop is one of its own: pressed here it has no name (`stopId` null) until the machine has halted and named it, and `start` lifts only the stop it
names. So a start that was under way, or one an iPhone has signed and the machine has not taken yet, is over when somebody presses Stop, also on a machine that is
stopped already: that one gives its stop the same name again. Another stop in the way is a `409 STOP_OTHER`; the machine then gives its start up, asks `session`
and stays stopped.

**Connecting.** By click: the desktop app's main process asks for a pairing (`POST /gw/machines/pairings`, refused to a page) and hands it to the service.
Which package it loads before that, and how large it is, stands in `offers` of `GET /gw/machines`.
By code: the machine asks (`POST /gw/machine/pairings`) and shows the code, a signed-in user confirms it. Either way the machine ends it with
`POST /gw/machine/pair` and its public key. Without `publicKey` it only asks: `202 { state: "open" }`, with `user` once somebody has confirmed — that is the
moment to ask at the machine whether this is the right account. The same request again after a lost answer gets the same machine.
A pairing lives ten minutes, and no longer than the session that opened or confirmed it: a new password or signing out takes it back. A session has one by click at a
time. No `POST` of the machine is taken from a page (`403 PAGE`): so nothing that runs in the app's window can connect a machine by itself. What this does not stop is
a script there with a helper outside: whoever has the session can confirm a code. The user hears of every new machine on their phones.

**The session** (`POST /gw/machine/session`) is signed with the machine's key over `cbase-machine:1:session:<id>:<at>:<nonce>`; `at` within 60 seconds, every
`nonce` once, also over a restart. The machine reports `live` (processes that run, or ended without the server having heard it), `log` (`{ count, head, broke? }` or null), `confirmed` (grants
it has noted), `approvers` (iPhones it knows), `stopId` (its present stop or null), and optionally `version`, `takenBack` (grants taken back there: the wish goes) and
`judged` (approvals it is done with). The answer is always a 200 that names the machine:

| `state` | with |
|---|---|
| `ok` | `token` and `expiresAt` for the channel, `user`, `name`, `rev`, `maxChats`, `grants`, `approvers`, `approvals`, `log`, `package`, `ready` (the container runs) |
| `stopped` | `approvers`, `approvals`, `log`; without `approvals` while the user is locked: the lock stops every machine of the user, keeps its permissions, and after it only a person starts it again |
| `removed` | nothing: the machine ends everything and deletes its key |
| `unknown` | nothing ends: nobody known has signed. `reason` and `now` only for one that could sign: its clock is wrong (`clock`), or the request was there already (`used`) |

`approvers` is the whole list, in every state: an iPhone that is missing from it is not known any more. `log` is the state that stood here before this session. The
gateway sees by itself only that a log is no longer than before and yet another one; one that was written anew and made longer looks like one that went on. So the machine compares:
the checksum of its line number `log.count` has to be `log.head`, else it says `broke: true` in `log` of its next sessions until one was answered. Asking again while the channel stands does not touch the channel, but takes the token before back.
`POST /gw/machine/start` (with `stopId`) and `/gw/machine/disconnect`, signed the same way for `start` and `disconnect`, lift the stop and take the machine off. A `disconnect` whose answer was lost may be sent again.

**The channel** (`GET /gw/machine/channel`, `Authorization: Bearer <token>`) becomes `/api/machines/channel` in the user's container, with the machine's id in
`x-cbase-machine`. A client's own header of that name is dropped, no client gets to that path, and the port tunnel does not lead to the backend itself. The container's port is looked up for each connection, and on the very connection the channel then runs over the container
has to name its user first (`x-cbase-user`): host ports are handed out anew, and a machine carries out what its container says. Whatever the container refuses
with is a 502. A channel does not wake a container and does not keep one awake; a session with `live` above 0 does wake it. **Every change ends the
channel and its token**, so the machine asks `session` anew and learns what holds; what runs there notices nothing.

**What the container is told:** `PUT /api/machines/known` with every machine of the user (removed ones too) and its permissions, before each channel, after each change
while the container runs, and when it has started anew. A container that did not take it is told again after 1, 2, 4 … seconds, then once a minute, and gets no channel until it
has; only a 404 passes, from an image that does not know the list. A client cannot reach that path.

**Packages** lie in `GW_MACHINE_PACKAGES` as `<os>-<arch>.tar.gz` with `<os>-<arch>.json` (`{ version, sha256, size }`), next to `install.sh`. `GET /gw/machine/install` puts
`CBASE_SERVER` and `CBASE_PACKAGES` (one line each: system, version, checksum, size) in front of it. The signature is checked by the machine.

**What this does not protect from.** Once a project is allowed, whoever takes the server over can act on that machine as its user, and so can whatever
runs in the user's own container (an agent there, a terminal): it reaches the backend's port from inside, where nobody asks for a name. A log that was
cut or written anew on the machine is noticed (`log.brokenAt`), not prevented — as long as the service there still is the one that compares.

## Password vault

Users keep logins (website, user name, password, note, one-time code) that agents may use without seeing them. The values are encrypted
on the user's device; the gateway stores ciphertexts it has no key for. Everything below is fixed in `vault-contract.js`; an
implementation is right when it reproduces `vault-vectors.json` and refuses what stands there under `refused`. "base64url" always means: without padding,
in its one spelling; `BYTE_FIELDS` says how many bytes each field holds.

Forms: every `id` of an entry, a wrap and a grant is a UUID in **lower case** (`ID_FORM`), spelled the same in the path, the body and the bound data.
Swift's `uuidString` is upper case; another spelling is a `BODY`. Characters are UTF-16 units in the limits, code points in the password rule and for `reason`.
Text is well-formed (no half of a surrogate pair), and a note holds no control characters but tab and line break.

### Keys

- `master` = PBKDF2-HMAC-SHA256 over UTF-8(NFKC(password)), 16 bytes of salt, 600,000 rounds. From it by HKDF (empty salt, info string from
  `INFO`): the **proof**, sent in place of the password, and the key of the password wrap, which stays on the device.
- A client refuses a `salt` of another length and `iterations` outside 600,000 to 5,000,000: a hostile server could otherwise ask for a proof
  that is cheap to guess. The proof signs in like a password would: never log it, never put it into an address.
- The **vault key** is 32 random bytes made on the device. Each way in (password, device, passkey) stores it encrypted with its own key: a
  *wrap*. A device or passkey derives that key from its 32 secret bytes with `INFO.deviceWrap` or `INFO.passkeyWrap`. From the vault key come the key of
  the entries and `vaultAuth`, the header `X-Cbase-Vault` that proves an open vault.
- A ciphertext is `v1.` + base64url(nonce ‖ ciphertext ‖ tag), AES-256-GCM. Its bound data are the lines of `BOUND`, joined with line feeds after
  the first line `cbase/vault/v1`. User name and websites are bound **exactly as they are stored**: no Unicode normalisation, or an accent written as a
  character of its own makes the entry unreadable elsewhere. An entry's plaintext is `{ "password", "note", "totp" }` as JSON (`totp` null or `{ secret, algorithm, digits, period }`),
  filled up with spaces to a multiple of 256 bytes. A password set aside is `{ "password" }`, encrypted and padded like an entry, with the line `aside` of `BOUND` (`-` where it has no entry). The device brings a pasted `secret` into the stored form **before** it encrypts: upper case, without spaces,
  dashes and `=` (`totpSecrets` in the vectors); every other client and the gateway take it as it is.
- A sealed value for a fill is `v1.` + base64url(ephemeral P-256 key ‖ nonce ‖ ciphertext ‖ tag): ECDH, then HKDF with both public keys (ephemeral first)
  as salt. Its plaintext is `{ "username", "password" }` or `{ "code" }`, only what `fields` asks for, padded like an entry. Two more kinds have the same form, each with an info string of `INFO` and a line of
  `BOUND` to itself, so that none passes for another: `save` (the backend to a device: `{ "password" }`, typed by a person in the streamed browser, who is asked whether to keep it) and `import` (the desktop app to the
  backend: what one website kept in a browser of the person's, `n` numbers the parts of one import). The keys of both come from cbase's own API in the container, not from the gateway.


### Signing in

| Route | |
|---|---|
| `POST /gw/login/start` | `{ username }` → `{ scheme, salt, iterations }`. Scheme 2: derive the proof. Scheme 1 (`salt` and `iterations` null): this account still signs in with the readable password. Unknown names get a made-up answer that stays the same. **A server from before 0.16** answers 401 with `gateway: true` (its check of the session comes first) or 404 (`OLD_SERVER_START`): neither means "signed out" here, and this server answers this route with neither. The client then sends the readable password as ever — unless it remembers scheme 2 for the account |
| `POST /gw/login` | `{ username, proof }`; for scheme 1 `{ username, password, upgrade: { salt, iterations, proof } }` with a new salt: the server checks the password as before, derives the proof itself and stores it if yours is the same (`upgraded`). Optional `deviceId`: the id this installation gives itself and keeps (1 to 128 printable ASCII characters; on iOS the installation id of its push registration), the same as in its wrap. Answer: `user` (`username`, `role`, `provisional`) (an admin chose this password: ask for an own one; also in `/gw/info`) |
| `POST /gw/account/password` | the user's own change: `{ currentProof, proof, salt, iterations }`, with a vault also `vaultWrap` (`{ id, cipher }`, the vault key wrapped with the new password) and the vault header. Ends every session with the notifications to its phones, and gives the caller a new one; `vaultPassword` says what the vault's password is now. The salt must be new, and the client refuses the old password as the new one: the server cannot see that |

- A client remembers per server and account that it is at scheme 2 and from then on sends no readable password there, whatever `start`
  answers. It remembers the **canonical name**: white space around it cut off, lower case (`signInNames` in the vectors) — the server takes every spelling for the
  same account, and "Ada" must not get around what is remembered for "ada". If such an account does come back with scheme 1 (a server set back to an
  older state), the client says so instead of signing in; a new password from an admin ends that (it is always stored at scheme 2), or "forget this server" as a
  deliberate step of the person. Creating a user, setting a password (administration) and the setup take `proof`, `salt`, `iterations` in place of `password`, never both.
  The server derives the proof of a readable one itself: no account is created at scheme 1 any more.
  Deleting the account takes `{ proof }` or `{ password }`. A wrong proof is a 403 with `code: "PASSWORD"`; a refused readable password is a 403 without a code, the same for
  every reason, because the apps from before show the server's sentence only then.
- Apps before 0.16 (API level 1 and 2) send the readable password. That works until the account has a vault; from then on it is refused with the
  same text as a wrong one. The server has seen the password then, and the vault asks for a new one (`needsNewPassword`).
- Which client is an old one, the server knows from how it signed in: a session opened with the readable password and without `upgrade` stands in `oldClients`, whatever
  the client says about itself, until it names another version.
- Going back to a gateway before 0.16 locks out everyone who has moved to the proof: `./deploy … --gateway` copies `gateway.db` before the first start of this one ([DEPLOY.md](../../DEPLOY.md), "Back to a version before 0.16"). Where the older gateway
  set a new password meanwhile, this one notices at its start: the account is at scheme 1 again, and for its vault that was a reset.

### Routes of the vault

All need the session. "Needs": `vault` = the header `X-Cbase-Vault`; `proof` = the sign-in proof in the body, through the brake of the sign-in. A key that is
not listed is refused. The sheet lists the keys of every answer (`answer`, `more`, `VIEWS`). A change answers `ok: true`; what changes entries adds the vault's new `revision` and,
for one entry, `entry` as it is now. A refusal is `{ error, code }`, with `REV` also `current` (the entry now, or its tombstone), with `NO_FORM` also `status` and, where there is one, `detail`, and `id` where one of several is meant.

- An **entry** has the fields of a write and `domains`, `standing` and `standingTotp` (whether a copy for the password and one for the code is kept), `rejectedAt` and `rejectedPurpose` (when the website last refused it, and what: `login` the password, `code` the one-time code; null together), `createdAt`, `updatedAt`. A deleted
  one is `{ id, rev, deleted: true }`.
- A **wrap** has the fields it was stored with and `createdAt`, `lastUsedAt`. `oldClients` are `{ client, lastSeen }`; `client` is null for a page that does not name itself.
- A row of the **log**: `id`, `at`, `kind`, `entryId`, `site`, `username`, `chatId`, `agentId`, `device` (label of the wrap), `purpose`, `standing`, `requestId`, `grantId`, `outcome`, `count`; null where it does not apply.

| Route | Needs | Body and effect |
|---|---|---|
| `GET /gw/vault` | session | `exists`, `userId`, `needsNewPassword`, `standing` (`key`: a state of the key file), `oldClients` (apps that still send the readable password), and with a vault `epoch`, `keyGen`, `revision`, `createdAt`, `password` (`state`, `id`, `keyGen`, `salt`, `iterations`), `wraps`, `full`, `entries`, `never` (origins), `aside` (below; both whole every time). `?since=<revision>&epoch=<epoch>`: only what changed; `full: true` = the whole state, see "What a device remembers" |
| `GET /gw/vault/log` | session | `rows`, newest first; `?before=<id>&limit=` |
| `POST /gw/vault` | proof | set up: `proof`, `vaultAuth`, `wrap` (`{ id, cipher }`, bound to `keyGen` 1). Answers `epoch` and `revision`. `NEW_PASSWORD` if the server or an admin ever knew the password |
| `DELETE /gw/vault` | vault or proof | everything of the vault, standing copies and log included; the sign-in password stays |
| `POST /gw/vault/password-wrap` | proof | gives out the password wrap (`id`, `keyGen`, `cipher`). The proof is the one of the password the wrap was made with: after an admin's reset the one from before |
| `PUT /gw/vault/password-wrap` | vault and proof | `wrap` with the current sign-in password, where that was chosen without `vaultWrap` (`password.state` is `former`). **Not the way after an admin's reset**: `NEW_PASSWORD`, or the admin's password would open the vault. That way is: open the vault with a device or the former password, then `POST /gw/account/password` with `vaultWrap` |
| `POST /gw/vault/rotate` | vault and proof | a new vault key: `keyGen` + 1, the new `vaultAuth`, `wrap`, every entry as `{ id, rev, cipher }` with its revision unchanged, and `aside`: everything set aside, as `{ id, cipher }`; without `aside` (an app from before) that is deleted, nobody could read it any more. `NEW_PASSWORD` as above. All devices and passkeys have to enrol again |
| `POST /gw/vault/wraps` | vault | a device (`id`, `kind`, `keyGen`, `cipher`, `label`, `deviceId`, `platform`) or passkey (`credentialId`, `prfSalt`, `rpId`). A device that enrols again replaces its wrap; the session belongs to it from then on |
| `POST /gw/vault/wraps/:id/used` | vault | the way in that was just used |
| `DELETE /gw/vault/wraps/:id` | vault | takes it out, for a device with its sessions (`sessions`: how many) and the notifications to it, not your own. What it saw while it was open it keeps: offer a rotation |
| `PUT /gw/vault/entries/:id` | vault | `rev` is the revision you replace (0 = new), the ciphertext is bound to `rev` + 1. With `rev` above 0 also `accessRev`, as the entry you changed had it (below). `sites` (exact origins), `username`, `hasPassword`, `hasTotp`, `hasNote`, `cipher`, `scopes` (at least one; none only for an entry that has none: its workspace was deleted). A standing permission ends with the old revision unless the write brings `standing` (`{ password, totp }`); an answer with `standing: "VAULT_KEY"` says that the entry is written and the permission is not. `STANDING_HTTP`: no website of the entry can use one, nothing is written |
| `DELETE /gw/vault/entries/:id` | vault | `rev` |
| `POST /gw/vault/import` | vault | `entries` as above, each with its new `id` and `rev` 0, without `standing`; all or none |
| `PUT /gw/vault/entries/:id/scopes` | vault | `scopes`: `{ kind: "all", id: "" }`, `workspace` or `project` with the id of the container's database. With `accessRev` (optional) an outdated one is refused with `REV`: for a switch in a list, which writes back all places it was shown |
| `PUT /gw/vault/entries/:id/domains` | vault | `domains`: where a sign-in with this entry has led to. The backend adds to it after a successful sign-in; never used to choose an entry |
| `PUT /gw/vault/entries/:id/standing` | vault | the standing permission: `rev`, `password` and `totp` (or null) in readable form, the one place where the server is meant to see them. `STANDING_HTTP` when none of the websites is over https or on this machine (`STANDING_SITE`, cases in `standing_sites` of the vectors): the copy would never be used. With some of them it is, the others go on asking |
| `DELETE /gw/vault/entries/:id/standing` | vault | off, the copy is deleted (older backups still hold it) |
| `POST /gw/vault/exported` | vault | `count`: a note for the log |
| `PUT /gw/vault/never` | session | `origin`, `on`: whether the person is never asked to save a login for this website. It keeps a question away and shows nothing, so a session is enough |
| `PUT /gw/vault/aside/:id` | vault | sets a password aside, beside the entries: `kind` (`new`: suggested, the website has not taken it yet; `former`: an entry had it before), `entryId` (of the entry, or null for a `new` one), `origin`, `username`, `keyGen`, `cipher`. The same again is `ok`, another content under a known id is `REV`. At the limit the oldest `former` goes; with none, `FULL` |
| `DELETE /gw/vault/aside/:id` | vault | the person has saved it or does not want it any more |
| `POST /gw/vault/requests/:id/open` | session | opens a sign-in that waits in the container: `grant` (`id`, `nonce`, `expiresAt`), `request`, `candidates`. `NO_FORM`: the agent's browser shows nothing that can be filled in now, `status` says why, as on the card. `BUSY`: somebody else is answering it right now |
| `POST /gw/vault/requests/:id/decline` | session | says no. `BUSY` as above |
| `POST /gw/vault/grants/:id/approve` | vault, or `entryId` null | `entryId` and `sealed`. Null: a person typed into a form no entry exists for; bind `-` as the entry. `confirmed: false`: the container did not answer in time or broke off — it may have the value, so do not offer to approve again, follow the grant |
| `GET /gw/vault/grants/:id` | session | what became of a grant of this user: `id`, `requestId`, `outcome` (null while it is not used). Works without a vault and after a restart |

`accessRev` of an entry starts at 1 and goes up with every change of its places or its standing permission, whoever makes it: a device, a write of the entry, an admin's new password.
Those changes leave the ciphertext and so `rev` alone, but every write of an entry brings all places and the permission along; without the second number a device with an older list would give back, by saving a
note, what the person has just taken away on another one. An outdated `accessRev` is refused with `REV` like an outdated `rev`, and nothing is written; `/scopes`, `/standing` and deleting do not ask for it, there the
latest word of the person counts.

`aside` in the answer of `GET /gw/vault` is `{ id, kind, entryId, origin, username, keyGen, cipher, createdAt, until }`: a `former` password goes by itself after `asideFormerDays` or with its entry, a `new` one after `asideNewDays`. It
is not a field of the entry, because an app from before would write the entry back without it. A server from before sends no `aside` at all; a client then uses neither the three routes above nor `aside` and `accessRev` in the
two that got them.

With the cookie of a session alone nobody changes anything here; saying no is the one exception. Opening, declining, approving with `entryId` null and following a grant work without a vault.

### What a device remembers

A server can answer with a state from before: a restored backup, or one that is lying. An old state is consistent in itself, so no ciphertext shows it; the device has to. It keeps, per
server, the name it last signed in with, `userId` and `epoch` (random, made at set-up), the highest `keyGen` and `revision` it has seen, and a **fingerprint of the vault key** it opened
with that `epoch` and `keyGen`: base64url(HKDF-SHA-256(vault key, salt empty, info `cbase/vault/known/v1`, 32 bytes)). It opens nothing and is never sent.

- a lower `keyGen` ⇒ it does not open the vault and writes nothing. The rotation took place because somebody else may hold that key.
- a lower `revision` ⇒ it takes over the full state and **tells the person** that the server went back to an older one.
- another `epoch` ⇒ the vault was set up anew: it tells the person, drops everything it holds of the former one, and opens the new one after they confirmed it. A lying server can make up an epoch, too.
- another `userId` for a user name whose vault it remembers (it keeps the `userId` per server and canonical user name) ⇒ the same as another `epoch`; without a vault there, the vault
  counts as gone. Otherwise one changed field would make the device forget everything above. An account that was deleted and made again looks like this, too.
- another **user name** than the one signed in with ⇒ no answer at all. Everything above lies under that name, and with a made-up one the device would find nothing of it. After `/gw/login`
  and `/gw/setup` the name in the answer has to be the typed one (both canonical), at a start the one in `/gw/info` has to be the name of the last sign-in on this server. Otherwise the
  device says so, shows the sign-in page and looks nothing up under the foreign name. The gateway has no way to rename an account, so no honest answer is refused.
- the same `epoch` and the same `keyGen`, but the key that comes out of the wrap has another fingerprint ⇒ the same as another `epoch`: nothing is opened, nothing written. `epoch` and
  `keyGen` are the server's word, and whoever has learned the password can wrap a key of their own for it: what the person saves next would be readable to them. The fingerprint is stored
  after every successful opening, and by the device that sets the vault up or rotates it. A memory from before the fingerprint takes it at the next opening.
- **What this does not cover:** a higher `keyGen` made on another device cannot be checked, the device takes its key as it comes. Nor can a device that signs in for the first time check
  anything.
- a write the server has confirmed counts at once: the device books the entry of the answer (its own write, a standing permission given or ended) before it reads the next list.
- an entry with a lower `rev` or `accessRev` than the one it holds, or a known entry missing from a full state of the same `revision` ⇒ the same as a lower `revision`.

The person can end this deliberately ("forget this server"), for a backup that was restored on purpose. `epoch` goes along with `since`; without the right one the answer is the full state.
After a restore the operator runs `vault-recovery.js after-restore` ([DEPLOY.md](../../DEPLOY.md), "The vault key"). It raises every revision, so that no device misses changes; the devices then
have no older state to report, so the operator tells the people. What may have been taken from someone since (sessions, notifications, standing permissions) it ends.

### A sign-in in the container

The container holds no authority at the gateway. The backend announces, the gateway fetches. These routes are the backend's, and the gateway does not
pass them on from outside. What the container sets off by itself never starts a container that was stopped; a person's request does. Before every question and before a
value leaves, the gateway looks up the port of this user's container; an answer that names another user is none.

1. The backend writes `{ type: "login-request", id }` on `/api/events` (`id`: 16 to 64 letters, digits, `-`, `_`). A client opens the request with the route above. It may announce the same
   request again at any time. After every connection of its event stream the gateway asks `GET /api/login-gate` for `requestIds`: everything that waits for an answer now, the newest first (it takes the first `waitingPerUser`).
2. `POST /api/login-gate/:requestId/open` with a `nonce`: the backend measures the browser **now** and answers `requestId`, `purpose`, `origin` (of the form's
   frame), `topOrigin` (of the page), `workspaceId`, `projectId`, `chatId`, `agentId` (null where there is none), `reason`, `fields` (of `username`, `password`, `code`, `new-password`), `limits` and a
   fresh `publicKey` (P-256, 65 bytes). Where it finds no form it refuses with 409 `{ code: "NO_FORM", status, detail }` (`NO_FORM_STATUSES`; `detail` as below, or none), while a value is being filled in with 409
   `{ code: "BUSY" }`; the gateway passes both on, and holds `status` and `detail` to their forms first. 404 and 410 become `REQUEST_GONE`, everything else `BACKEND`. It keeps the private key in memory under this nonce. An opening does not end an earlier one; the first delivery does.
3. The gateway makes a grant of it: bound to the session, for 90 s, for one value. `candidates` are the entries of exactly this `origin` that are active in the
   narrowest level with a hit (project, workspace, everywhere): `{ entryId, sites, username, hasTotp, scope, standing, rejectedAt, rejectedPurpose }`.
4. The device checks `origin` against the websites **it decrypted**, seals the value and approves. `POST /api/login-gate/:requestId/deliver` brings `grantId`, `nonce`, `origin`, `entryId`,
   `sealed` and `standing` (true: nobody was asked) to the backend, which answers `accepted` at once (200) and fills afterwards; 409 or 410 = too late.
5. When the form is through, the backend writes `{ type: "login-outcome", id }`; the gateway fetches `GET /api/login-gate/:requestId/outcomes`: `outcomes` as `{ grantId, status, domains }`, one per
   delivery, with `detail` where there is something to say beside the status (below). It also asks after every connection of the event stream, a few times more where it got no answer, and before it uses the same entry again without a person. 404 = the request is unknown, the fill becomes `unknown`.
   A sign-in may end well only after that, by a code of its own (`OUTCOMES_OPEN`). Then the backend reports the password once more, as `signed_in` with all the domains, and its entry learns them. If that news is lost, the next sign-in brings it. The domains are there so that a login can be offered at the other websites of the same sign-in; whose a sign-in is does not hang on them.
6. `POST /api/login-gate/:requestId/decline`: a person said no. The answer names `origin` and `chatId` for the log; refusals as in 2.

**What belongs to one project.** `PUT /api/login-gate/owned` brings `projects` as `{ projectId, names }`: per project the hosts of the websites whose logins are allowed for that project by name, also where the workspace or another project is named beside it. The gateway sends the whole state after every
connection of the event stream and after every change, empty lists too; the backend answers `ok`, and from then on keeps **everything** the browsers of a project in this list change to that project, whatever website it is; the names say which websites are always and only the project's
(`server/backend/electron/server/logins/README.md`). Before a value of a login leaves that the project of the request has by name, the state is sent once more and has to be answered with `ok`: otherwise nothing leaves, and the outcome is `failed`. A failed call is repeated after 5 s, 30 s and then every minute, as long as the event stream stands, also when docker did not name the port; no container is started for it: no
news is never taken for an empty list. An environment that does not know the route is not asked again before the next change. Of a project it names every host. At most `ownedProjects` projects; one more says that there are more, and then a project that is not in the list counts as one that is.

**The gateway's own hosts.** To everything under `/api/logins` the gateway adds the header `x-cbase-public-host` (`PUBLIC_HOST_HEADER`): the host of the request and of its public address, joined with a comma. What a client puts there is taken
out. An import of cookies leaves these hosts out, and does not take place without the header.

**What is sealed.** Exactly the `fields` that were asked for, without the empty ones: a login without a user name gives `{ password }`, and `{}` for a form that asks for the name alone. Never `""`. If the page has filled a name in
itself, that one is kept; if it has none, nothing is typed and the outcome is `name_missing`. All white space is taken out of a one-time code ("123 456"), by the client and once more by the backend. Cases: `fillValues` of the vectors.

How long: the backend keeps a waiting request for as long as the agent waits, and its outcomes for 24 hours after the last delivery (`outcomeHours`); the gateway asks that long, then the fill is
`unknown`. The gateway opens each announcement once; what it could not answer, it tries again when it is announced again or listed after a connection.

`purpose`: `login`; `code`, a request of its own for the one-time code of the same sign-in (`fields` is exactly `code`); `human`, a person clicked into a field: `username` and `password`, or exactly `code`.
`code` never stands beside another field.
`new-password` does not either, and comes with `human` alone: the person has the browser put a suggested password into a form that asks for a new one. `candidates` is empty, `entryId` is null, the value is `{ "new-password" }`, nothing is submitted, and the outcome
is `filled`. `limits` is `{ min, max }` where the website says how many characters it takes, otherwise null; with every other field it is null. An app from before does not know this field and refuses the request. A form with user name, password **and** code is two requests: `login` for the first two, which are filled in but not submitted, then `code`, then the form is submitted. Each is a
grant, a delivery and an outcome of its own; the first one reports `code_needed`. `candidates` go by what is asked: entries with a code for `code`, entries with a password for everything else, `username` alone included.
`status`: `signed_in`, `rejected`, `code_needed`, `captcha`, `unknown`, `page_changed`, `foreign_frame`, `ambiguous`, `unsupported`, `no_form`, `timeout`, `other_site`, `second_step` (the website wants more than the password, the person goes on in the browser), `too_long`
(the field takes fewer characters than the value has, nothing was typed), `certificate_warning` (a warning was clicked away in that browser, nothing was typed), `name_missing` (the page asks for a user name, the login has none and the page has none filled in; nothing was typed), `filled` (put in, and not sent: the person goes on in the page). `other_site` stands only where the
form of the new website was found: `origin` of the request is the new one then; without one it is `unknown`. The gateway adds `sent` (under way, or nobody knows yet), `failed`
(surely not taken: no connection, or a 4xx) and `declined`. No answer in time, a connection that breaks and a 5xx leave it at `sent`: the form may be filled. The first report counts, but a `rejected` counts whenever it comes, and `signed_in` after one that had left it open (`OUTCOMES_OPEN`). After `rejected` the entry carries `rejectedAt` and `rejectedPurpose` and is no longer used without asking — after a refused code only the code, after a refused password both — until a person confirms
what was refused, changes the entry or switches the standing permission.

`detail` (optional, a text): with `too_long` how many characters the field takes (a whole number from 2 to 999999), with `certificate_warning` the host as a browser writes it (at most `detail` = 260 characters). The gateway checks length and characters
first, then the form; under any other status, or in another form, it leaves the field out and books the outcome all the same. It keeps it in memory beside the grant and hands it out with `GET /gw/vault/grants/:id`; it is not written to the log and is
gone with the grant or a restart, then the clients say the sentence without it. A backend that never sends it is as valid. The card in the chat carries its own `detail`.

**Standing permission.** On the event the gateway opens the request itself and answers it if exactly one candidate is left, it has a copy for what is asked
(`purpose` `code` needs the one with the secret), `origin` and `topOrigin` are both among its websites, both over https (or on this machine), what is asked was not refused, the login has a user name where one is asked for, and the caps leave room.
Never for `human`. Otherwise the person decides. Every use stands in the log before the value leaves and is told twice: the gateway sends "Login used without asking" to every iPhone, with website and user name, and the backend puts a notice
with website and chat into cbase's own list, for whoever has no iPhone. At most `unattendedPerMinute` requests are opened like this, `waitingPerUser` wait their turn; what is above that waits for the person.

**A client after the approval.** `approve` answers before the form is filled. The client then asks `GET /gw/vault/grants/:id`: at once, on every `login-outcome` with its `requestId`, and every few seconds while `outcome` is `sent` (the event may
arrive before the gateway has fetched the outcome).

**Saving a login that was typed.** The client keeps the typed values in memory, approves with `entryId` null and follows the grant.
`signed_in` ⇒ it offers to save. `code_needed` ⇒ it goes on waiting, for the outcome of the `code` request of the same sign-in. `unknown` and `second_step` ⇒ it may offer, and says that nobody knows whether the password is right. Anything else ⇒ it does not offer.
It never saves without the person's yes. Then it writes the entry (`PUT /gw/vault/entries/:id`, `rev` 0) with `origin` as its only website, also when the form stands in a page of another one: `topOrigin` is named to the person, never saved by itself, so such a login keeps asking until they add that website; the person chooses the scope, the project of
the request is suggested. That needs the open vault; without one, set-up comes first. The values are dropped after the answer, or after ten minutes.

### Codes and limits

`BODY` a key is missing, unknown or malformed, also an id in the path · `PROOF` wrong password · `VAULT_LOCKED` the vault header is missing or wrong · `NO_VAULT` · `NOT_FOUND` also for what belongs to
someone else · `VAULT_EXISTS` · `NEW_PASSWORD` the server or an admin knows this password, choose an own one first · `VAULT_REWRAP` the change must carry `vaultWrap` · `SIGN_IN_AGAIN` the account is still at scheme 1 · `REV` changed
elsewhere, `current` is the entry now · `KEY_GEN` the vault was rotated · `ENTRY` not a candidate of this grant · `FULL` · `GRANT_GONE` used or over · `REQUEST_GONE` the backend no longer
has it · `NO_FORM` nothing there that can be filled in, `status` says why · `BUSY` somebody is answering this request right now · `STANDING_HTTP` no website of the entry can use a standing permission · `TOO_LARGE` the body or one ciphertext · `BRAKE` too many attempts · `VAULT_KEY` the server's key file is missing · `BACKEND` the container did not answer as agreed.

| Limit | |
|---|---|
| `entries` 2,000 · `cipher` 48 Ki characters each: holds the values below in any script · `totalCipher` 8 Mi together | per vault |
| `sites` 10 (`site` 300 characters) · `scopes` 50 · `domains` 30 · `username` 320 · `password` 1,024 · `note` 10,000 (the client checks it) · `totpSecret` 512 | per entry |
| `wraps` 20 · `label` 80 · `id` 128 (workspace, project, chat, device) · `credentialId` 1,364 · `reason` 500 · `sealed` 8 Ki | |
| one entry 128 KiB · `importBatch` 100 entries, 8 MiB · rotation 12 MiB · anything else 64 KiB | per request |
| `logRows` 2,000 or `logDays` 180 · `tombstoneDays` 90 | kept |
| `never` 500 · `aside` 100 (`cipher` at most `sealed`) | websites without the question, passwords set aside |
| `asideFormerDays` 30 · `asideNewDays` 90 | how long a password set aside is kept |
| `ownedProjects` 2,000 | projects with logins of their own |
| `grantMs` 90 s · `grantsPerUser` 20 | open approvals |
| `outcomeHours` 24 | how long an outcome is asked for |
| `waitingPerUser` 10 · `unattendedPerMinute` 10 | announcements worked through without a person |
| `standingPerEntryHour` 3, for the sign-in and for its code each · `standingPerUserDay` 30, all together | used without asking |

### The password that opens a vault

The server sees a proof and cannot judge it, so every client applies the same rule (`PASSWORD_RULE`, cases in the vectors) and suggests five random words first.
All lengths count code points: not UTF-16 units (`length`), not what a reader takes for one letter (Swift's `count`).
On the NFKC form: fewer than 14 characters ⇒ `short`. In lower case: contains the user name or a part of the server's host name, if that has at least 4 characters ⇒ `name` (the parts: the host without its port, split at everything that is neither
letter nor digit; `passwordRule.hosts`);
letters and digits alone are, as a whole, on the list of common passwords ⇒ `common`. Then it is collapsed; fewer than 12 characters left ⇒ `weak`. In this order:

1. A block of four or more characters that repeats immediately stands once (`(.{4,}?)\1+`, from the left).
2. From left to right, at each place the longest of these three, then on behind it: a year 19xx or 20xx, or a run of three or more along the alphabet, the digits or a keyboard row
   (`rows`, both directions) becomes **one** character; an item of the common list with at least four characters (`itemLength`), also inside a word, becomes **three** (`itemWeight`).
   On a tie it is the one character. Where none begins, the character stays.
3. Whatever now repeats immediately stands once (`(.+?)\1+`), again and again until nothing changes. An item is **one** unit here, the same one wherever the same item stands:
   two different items are no repetition, although both count three.

So `Football-dragon-12` leaves 10 and is weak, and four or five random words are fine even if each of them is on the list. `collapsed` in the vectors is what is left, with `#` for a year or a run and `***` for an item.

The two lists are files in this folder, `vault-words.txt` and `vault-common-passwords.txt`; every client ships the same bytes, and `passwordRule.lists` of the vectors has their SHA-256. UTF-8, one item per line, a line
feed after every line, sorted by code unit, none twice, no comments. Words: `a` to `z`, three to nine letters. Common passwords: already in the form that is compared (NFKC, lower case, letters and digits alone).
A suggestion is five words, each drawn evenly from the **whole** list with the system's random generator (no remainder of a random byte), joined with a space, and drawn again if the rule refuses it.
From a list with fewer than 7,776 words no client suggests anything. Where the two lists come from: [THIRD_PARTY_NOTICES.txt](../../web/public/THIRD_PARTY_NOTICES.txt); a client that ships them ships that notice. After a change of a file: `node server/gateway/vault-device.mjs > server/gateway/vault-vectors.json`.

### The key file

`GW_VAULT_KEY_FILE` (default `<GW_DATA>/../secrets/vault-key`): 32 random bytes that seal the standing copies and, as a second layer, the password wraps. `standing.key`: `none` (created
with the first vault), `ready`, `lost` (it went away or changed while the gateway runs: what is stored works until the restart, nothing new is sealed, the log says so within a minute, every hour, and when the gateway is told to stop), `missing`, `foreign` (another file than the rows were sealed with), `refused` (inside `GW_DATA`). After a start without the right file standing permissions are off
and the password wrap is `locked`: the vault opens with a device or passkey. `password.state` otherwise: `none`, `current`, `former` (an admin set a new sign-in password; the
one from before still opens the vault). No new file is created while sealed rows exist, so nobody can set up a vault then. If the file is lost for good: stop the gateway and run
`vault-recovery.js give-up-key`; then every user opens the vault with a device or passkey and stores the password wrap anew. A vault without either is lost.

### What this does not protect from

- **A taken-over container.** Website, workspace and project of a request are what the container says, and the value is filled in there. It can ask for any
  website and gets every entry with a standing permission, up to the caps, and every value a person approves. Scopes hold against a mistaken agent.
- **A taken-over server.** It delivers the web page that asks for the password. From then on it has whatever is typed there. While it runs it also hands out the key a value is sealed to, and can hand out its own:
  it gets every value a person approves from then on, from the apps too, and every standing copy. It does not get what nobody approves, as long as the vault is opened in an app.
- **Backups.** A deleted standing copy is still in an older copy of the database; together with the key file that opens it.
