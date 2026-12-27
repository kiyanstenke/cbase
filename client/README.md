# cbase client — desktop (remote mode)

The desktop app for client/server operation. It contains **no** backend: a thin Electron shell
connects to a cbase gateway and loads the shared web UI from there. Login/sessions are cookies in
the Electron session; in gateway mode the UI shows the login gate, user chip and sign-out by itself
(see `web/src/lib/gateway.tsx`).

## Files

- `main.js` — window (hiddenInset, traffic-light offset), server URL handling
  (`~/Library/Application Support/cbase Client/client-settings.json`), gateway probe (`/gw/info`),
  menu "Switch server…" (Cmd+Shift+K). Sets `nativeTheme.themeSource` to the mode the page chose
  (`cbase:theme`, stored as `theme` in the same file) — this keeps the native traffic lights visible
  without focus. Popups of the same origin (e.g. `/gw/admin`) open as child windows; foreign links
  (e.g. OAuth URLs from provider login consoles) go to the default browser.
- `connect.html` — connect page on first run (enter the server address, check, store).
- `preload.cjs` — the two narrow IPC bridges: `cbaseClient.connect/getServer` on the local connect
  page; `cbaseShell` (theme, window buttons, text size, `appVersion` — `app.getVersion()` for Settings → About —, `vault.open`, see "The vault window", and `machine`, see "This machine") and `cbaseClient.ports` / `cbaseClient.browser` ONLY
  on the configured server origin.
- `browser.js` — the **native browser**: one `WebContentsView` per tab in the main window, bound to
  the rectangle of the browser pane in the web UI. Sessions `persist:browser-<scope>` per
  project/workspace, tabs per scope in `client-settings.json` (`browserTabs`), DevTools docked at the
  bottom, auto-forward of localhost ports through the existing tunnel. The AGENT browser stays
  streamed.
- `browser-rules.js` — the pure rules behind it (profile name, forward decision including origin,
  permissions of a foreign page, port from URL, scope lifetime, bounds clamp including page zoom,
  keyboard, remembered tabs). `browser.js` decides none of this itself — it measures and asks.
  Also the MEASUREMENT "does the container have the port?": `containerMeasurement` asks
  `/api/ports/running?ports=<P>&registered=1` with its own deadline `CONTAINER_DEADLINE_MS` (above
  the server's docker cap); `measurementForRequest` re-measures once in the main frame after an
  expired deadline, and if it stays open `forwardDecision` says "not-measurable": the request is
  cancelled and the pane shows `notMeasurableText(port, reason)`. `has: null` carries a `reason`
  (`deadline` · `status:<n>` · `network` · `unreadable` · `no-server`). `measurementCache` also remembers
  "not measurable" for `appliesMs`, but the main frame ignores a remembered null (`withoutNull`), so
  a reload measures again.
- `forwarding-rules.js` — port forwarding per INSTANCE: key (instance, port), the one-time migration
  of old stored entries to `instance: null`, the tunnel query (with instance
  `&instance=<identifier>`, WITHOUT instance no parameter — the server then decides as for an old
  client), the plan of `select`, and which instance the native browser means for a scope.
  EXCLUSIVE SELECTION: exactly one instance or none forwards, chosen in the services pill; the
  choice is stored as `activeInstance` in `client-settings.json` (IPC `cbase:ports:active`, report
  `cbase:ports-active`), its forwards carry `source: "selection"` and end with the next choice.
  `switchoverPlan` with `mode` "exclusive" (selecting: the local numbers are taken from everyone)
  or "bringAlong" (the pill adds services started later: a manual forward stays, its port is
  reported as `occupied`); `startState` at start: the one-time migration (marker
  `forwardingsWithoutInstanceRemoved`) and only the selection forwards of the active instance, each
  first on its own number; a fallback only selects if its choice still holds in the chain link
  (`ifActive`). Forwards and choice belong to one server: connecting to another one ends and
  forgets them (`main.js forgetForwards`). `instanceForScope` gives the active instance's port to the native browser first.
  Who brings along, and why the pill, is in the header of `web/src/components/pills/ServicesPill.tsx`.
- `shell-rules.js` — the shell's outer boundaries as pure rules: `externalTarget` (what
  `shell.openExternal` receives: http, https, mailto and the VS Code link
  `vscode://vscode-remote/…` with only the pill's two authorities, `tunnel+<name>` and
  `attached-container+<hex>@tunnel+<name>`; opened in the parsed form — `main.js openExternally` is
  the ONE caller), `oauthRelayTarget` (the relay on 127.0.0.1:1455 only passes paths under
  `/api/codex-oauth` — dot segments, backslash and control characters rejected at every decoding
  stage, the prefix checked after normalization) and `ipcSenderAllowed` (every IPC channel of
  `main.js` and `browser.js` goes through `main.js pageMay`: the cbase window, its main frame, the
  origin of the surface "server" · "connect" (connect.html) · "window" (only
  `cbase:get-server-sync`)). `main.js guardWindow` puts the way outward on every window with the UI, also on
  those it opens; `deviceRefused`: camera, microphone, location and the like only for the own origin. Also the two doors of the vault window: `vaultPageRequest`, `vaultSenderAllowed`.
- `vault/`, `native/vault-key.swift`, `tools/build-helper.mjs` — the vault window, below. `import/` — what it reads of another browser, "Logins from outside".
  `autofill/` — the logins of the vault in the native browser, "At a form in the native browser".
- `machine.js`, `machine/` — the window for the machine the app runs on, "This machine" below. `machine/parts/` exists only in the bundle: files of the service
  (`../machine/`), one source for both.

## The vault window

Whoever takes over the server also delivers the page the main window shows, and could read along whatever is typed there. So
everything that needs the password of the account, or opens the vault, happens in a window of the app itself: its page comes from the bundle
(`vault/vault.html`), all cryptography and every request run in the main process.

The page of the server has one call, and its presence is the version switch:

```js
await cbaseShell.vault.open({ page, requestId, entryId, place, site, browserId, offerId });
// page: "sign-in" · "setup" · "logins" · "import" · "password" · "delete-account" · "confirm" (with requestId) · "keep"
// "logins": at most one of entryId (one login) and place ({ kind: "workspace" | "project", id }); without either the whole list
// "import": place, and with it site ("example.com"), a website this Mac took over for that place before
// "keep": what a person typed in a streamed browser and the website took, by browserId and offerId; nothing of what it is about
```

`cbaseShell.vault.pages` lists the pages this app has; where it is missing, in an older app, `entryId` and `place` are dropped on the way.
`cbaseShell.vault.importsChanged()` says that an imported website was taken out, and not which one ("Sign-ins from outside").
Everything the page hands over is an id or the name of a website, in a fixed form (`vaultPageRequest` in `shell-rules.js`; anything else is refused as a whole): names, websites
and texts come from the gateway. It brings the window up, or turns it to another page, at most every two seconds, the latest wish at their
end (`vault/turns.js`); a window the person closed is not brought back by a wish that still waited.

"password" is for a new password, also after an administrator set one: then the vault still opens with the former password, which is asked for as
well, and who no longer knows it changes the present one alone. "delete-account" asks for the password once. When the server took it, this Mac
forgets the name, the id and its way into the vault (`drop` in `vault/memory.js`), and the main window loads the server's page anew, which shows the
sign-in. The one password a page of the server still takes in this app is that of the first account on a new server, which has no page here. The
sign-in of this window therefore tells the person to type the password only there, and not into a page of the server that asks for it.

The promise ends when the window is closed and never carries a value, an error or an outcome: the page asks the gateway afterwards.
A second call while the window is open changes what it shows, unless a person is doing something there: a field that holds something, an open
sheet or a running call keeps the screen, and a request shows as "An agent waits for you" until somebody clicks it. A screen that comes up by
such a call puts the cursor nowhere, ignores Enter for a second, and an open window is raised without taking the keyboard. The website of a
request comes from the gateway, not from the caller.

At a streamed browser the person begins a sign-in themselves (`purpose` "human"): nobody waits for it, so with one login that fits the finger is asked for at once and the window goes again, and what came
of it stands beside the browser. A frame, another alphabet, a connection without encryption or a login that was refused keeps the button. A new password is set aside in the vault before it goes out
(`approveFresh`). For "keep" the main process fetches the offer itself, once, sealed for this process (`streamedAsk` in `vault/forms.js`). Guard: `test/vault-streamed.test.mjs`.

There is one way out (`leave` in `vault/window.js`): the window's own buttons, the red one, closing the main window, quitting and "Switch
server…" all close it like the red button, before anything else happens. Where something typed waits (a form, or a login that is saved after
its sign-in) the person is asked, and after "Stay" nothing has changed: the main window, the app and the server stay too.

A screen belongs to the account it was drawn for. The page sends that user id with everything it asks for, and `vault.js` refuses it as
`OTHER_USER` when somebody else is signed in meanwhile; the sheet that opens the vault names the account. Typed values wait for their own
account alone, and names of workspaces are not carried over to the next one.

- `vault/window.js` — the window (sandbox, a session of its own in memory whose every request but the window's own files is cancelled,
  no navigation, no second window, left out of screenshots) and the two channels `cbase:vault:open` and `cbase:vault:call`.
- `vault/vault.js` — what the page may ask for, and everything that holds a key. Its header says where each secret ends. The
  vault key is overwritten after two minutes, on a lock of the screen, on sleep and when the window closes; an approval and an export
  ask anew even when the vault is open.
  Two minutes, ten minutes for typed values and one for the clipboard go by the clock: after a sleep they are looked at on waking and before
  every call. An answer without a word of the gateway (none at all, or a 5xx without a `code`) is an unknown result: the state, or for the
  password the salt of the sign-in, says whether it was carried out. An answer that names another login than the one asked for, or an older
  revision, is no answer either. The answer to a password or a finger belongs to its question: cancelled or locked meanwhile, it opens nothing.
  An order opens the vault once: locked while it runs, it ends, and the person orders anew. Until its answer the screen it came from is inert.
- A list in which one login went back, or is missing although nothing was written since, is an older state like any other: the window says it,
  over the form where an order is under way, and "Go on" takes that state. So it also ends when the odd answer was the newer one.
- The words of an agent stand in a frame of their own on the page that confirms a sign-in, never inside a sentence of cbase.
- A login changed on two devices is put together field by field (`write` in `vault.js`): the page sends only what the person changed, and
  asks only about fields both sides changed. Places and the standing permission count as fields: the write carries the `accessRev` of the
  state the form stands on, so what was taken away on another device does not come back. Before a password goes out in readable form for
  a standing permission the state is read once more. When the vault locks, the note leaves an open form; what was typed stays and can be saved later.
- `vault/answers.js` — the form of every answer of the gateway. What does not fit is no answer: the page says so and draws nothing of it. The
  page has the second lock: `h` in `page-kit.js` takes no object of an answer as properties of an element.
- `vault/crypto.js`, `password.js`, `entry.js`, `memory.js`, `sheet.js` — the contract of `server/gateway/README.md` ("Password vault") in
  Node's crypto; `memory.js` is this Mac's memory (`vault-device.json`, 0600), by the host name of the server without scheme and port: which
  accounts sign in without the readable password, the name of the last sign-in (an answer about another name is none: the page that signs in says so), which user id belongs to each name (another one is told like a vault that was set up anew), the newest state, the fingerprint of the vault key (`knownKey` in `crypto.js`; the same numbers around another key are another vault) of the vault it has seen, and which standing permissions were
  switched on here, until the server shows them off. For any other one the person is asked before a sign-in sends the password in readable form. Who is signed in from before 0.16 and sets the vault up or changes the password is signed in once more with the password just typed, which moves the account to the proof; not where this Mac knows that the server takes proofs, nor where a vault exists. The two word lists are packed from `server/gateway/`.
- `vault/page*.js`, `vault.css` — the page; `page-place.js` is "logins" for one place: what counts there and where it comes from, its switches and
  "Allow a login here", and what a place costs the agents there (`V.costHint`, also under "Allowed in" of a form and of an import). A switch reads the login anew before it changes its places (`allow` in `vault.js`), so what another device allowed stays. `i18n-de.js` — its German; `node tools/check/translations.mjs` finds a missing pair.
- `vault/helper.js` calls `native/vault-key.swift`, packed as `Contents/Helpers/cbase Vault`: a key in the Secure Enclave that only a finger
  enrolled right now can use, and the clipboard of this Mac alone, cleared after a minute. Without the chip or without a finger the
  vault asks for the password each time; there is nothing in between. `npm start` finds the helper after one `npm run helper`.

What holds for every answer a person gives: approving, typing and declining name the request **and** the grant that stood on the screen, and
anything else in between sends nothing. Typed values stay until the person drops them: when the session ends the sign-in comes on a sheet
over the form, Escape on a conflict goes back to it, a refusal leaves the fields as they are, and closing the window asks. A write whose
answer was lost is looked up before it is repeated; a new login keeps its id over all attempts. An empty user name is left out of what is sealed
(`fillValue` in `vault/entry.js`); typed by hand, the window asks for it.

### At a form in the native browser

The person signs in there themselves. A click into a field of a sign-in form brings a chip below it, the click on the chip opens the vault window, and one login goes into the page, or a new password into a
form for one. Nothing is ever sent off; the person presses the button of the website. What they typed themselves is offered for saving. It has nothing to do with the browser of an agent, and the chip says so once per place.

- `autofill/in-page.js` — what runs in the page, in a world of its own that the page cannot see, and only after the person did something there. What a sign-in form is comes from the backend's
  `field-detector.js`, packed beside it. The main frame alone: Electron reaches no other one this way.
- `autofill/autofill.js` — the decisions, without Electron: when to look, whose page it is, which logins count, and that a value goes into the very document that was looked at or nowhere. The origin is read by the
  main process and has to be what the page and the address say as well. A page from this Mac counts only while the tunnel it came through stands: when the port changes hands, the page that is still open belongs to
  the program before.
- `autofill/offers.js` — "Save this login?". Name and password are read once, at the press of the button or of Enter, and stay in the main process until the form is gone, a quarter of a minute at most, and as an
  offer for two minutes. Whatever is unclear is no offer: the form stands, is switched off or only out of sight, the website answered with an error, cbase filled the password in itself. A form that comes
  back takes a standing offer away. So a website that keeps its form hidden in the page after a sign-in without a new page gets none.
- `autofill/rules.js` — the pure rules. A login counts over https. On this Mac it counts only behind a tunnel of cbase into a project of this place, at the same number as there and with nobody listening beside it:
  `localhost:3000` may be any program. The nearest place wins (project, workspace, everywhere), as the gateway does it for an agent.
- `autofill/chip.js`, `chip.html`, `chip-page.js`, `chip.css`, `preload.cjs` — the chip, a small view above the page. It gets a user name and never a value, and loads nothing but its own files.
- `vault/forms.js`, `vault/page-fill.js` — the vault's part. One click is one confirmation, by finger or password, also when the vault is open. The value goes from the main process into the page and never to the
  vault window. An agent that waits in that window goes onto its bar when a click on the chip takes the screen, and the window stays open for it. The page of the server cannot open this window page (`VAULT_PAGES` does not name it); what the chip is told of the vault (`logins` in `vault/window.js`) is what the server's list says without a key.
- `vault/page-keep.js`, `vault/aside.js`, `vault/suggest.js` — what is saved from there, and what stands beside the logins (`aside` in the contract of the gateway). A suggested password is in the vault before it is
  in the page and stays under Logins, More, "Suggested, not confirmed" until it is a login, for ninety days at most; it is taken away again only when the page certainly got nothing of it. With a form that names nobody
  the person says which login of this website at this place it is about, or that it is a new one, also where there is only one; without any the login is saved without a name. A password that is replaced through an offer, an agent's included, stands at its login for thirty days. A new key for
  the vault takes both along. An older server knows none of it: then nothing is suggested.

### Logins from outside

"Import…" takes logins from the file of another password manager, or the passwords of Chrome, Edge or Brave on this Mac. Everything is read in the main process: the page sees websites, user names and what
will become of each row, never the file and never a password. Nothing is ticked for the person, nothing that is in the vault is overwritten, and what does not get in is named before anybody is told to
delete the file.

- `vault/csv.js` — the reader of the file: the same rules as `web/src/lib/vault/csv.ts`, held to the same cases (`server/gateway/vault-csv-cases.json`).
- `vault/imports.js` — one import at a time, in the main process: compares with the vault, adds what a login lacks, sends the rest in batches of 100 and goes on where it stopped. What was read is
  dropped with the page, the window, another account and after ten minutes by the clock, also when the Mac slept or a run was on its way. `vault/page-import.js` — its screens. As long as something is chosen,
  left to do or left to read there, the request of an agent waits beside the screen, and closing the window asks.
- `import/reader.js` — another browser, in the order a person goes: is there one, may it be read, which profile, which names, and only then the key and the values. `cookies` and Local Storage are read by
  it as well, for "Sign-ins from outside".
- `import/access.js` — macOS 27 protects the data of other makers' apps, and which way opens it is known only by trying: read it; refused, the person chooses the folder in the dialog of the system; refused
  again, Full Disk Access is explained, with what it means. As long as the app has it, the page says so, after the import too. Refused is never shown as "nothing found". The reading happens in the app and not in the helper:
  macOS gives such access to an app, not to a program that comes with it.
- `import/database.js` — a database is read from a copy in a folder only this user can enter, with its journal, so that a change that was broken off is taken back. The browser may be running, and nothing of it
  is written. The copy goes in any case; what a crash leaves behind goes at the next start.
- `import/profile.js`, `import/storage.js` — cookies, passwords and Local Storage as Chromium keeps them. A value that does not come out exactly is "cannot be read", never guessed; a database of a later kind is not
  read at all. Local Storage is kept in one of two ways, and which one is looked at first: asked the wrong way Chromium answers "empty".
- `import/website.js` — what is never offered and never read: the accounts of every provider (`server/backend/electron/server/providers/account-sites.json`, one list for this app and the backend), whatever goes to
  the person's own cbase server, and anything over http except on this machine. A server that runs on this Mac is itself under every name of this Mac, and the session cookie of cbase stays here whatever
  host it belongs to. Passwords that are not offered are named with the reason. The file of a password manager is the person's own choice, row by row: there these websites are taken like any other.

The key of the other browser comes from the helper (`browser-key`). It knows three browsers and no other entry of the keychain, and asks for a finger or the password of this Mac itself, each time, in words of its own:
"Always Allow" in the question of macOS allows the helper, which any program could start. It gives back the derived key, not the password in the keychain.

What only a person can try, in the built client: whether macOS lets the app into the folder right away, after the dialog, or only with Full Disk Access; whether the app stands in that list by itself; and the two
questions for the key (the helper's own, then the one of macOS; cancel, "Allow", "Always Allow").

### Sign-ins from outside

The same screen has a second kind: "Sign-ins", the cookies and the Local Storage of chosen websites, for the agents of one workspace or project. They go into the container on the server and never into the vault, which
nobody needs for it. The page of the server opens it with a place (`"import"`), and below the logins of a place it lists what was imported (`web/src/components/vault/ImportedSites.tsx`).

- `vault/page-signins.js` — the screens: browser and profile, websites by name alone and none of them ticked, for whom, everything once more in one sight, and only then the question for the key; at the end every website with
  what became of it. A website the page of the server names ("Refresh") counts only when this Mac's own notes say that it took exactly that one for exactly that place; otherwise it begins at the start, and the name does not show.
- `vault/signins.js` — the main process's part. The server is asked first whether it takes an import for this place. Each website goes by itself, sealed to a key only the container has, under a number: an answer that was
  lost is asked for again under the same one. Stopped in the middle, the same order goes on, and any other one begins anew; what was read ends like that of `imports.js`, and a run that is under way ends with it.
- `import/native.js` — the same cookies in this app's own browser, in the profile of the place, and for a workspace in those of its projects, but for the ones the website belongs to. Electron knows no
  partitioned cookies, and Local Storage is not written there; the last screen names the websites this concerns. An answer to a request from before may set no cookie any more when a website is replaced or
  taken out: it would bring the former sign-in back. Tabs and frames that show a website that was taken out load anew.
- `import/kept.js` — what this Mac remembers of its imports (in `vault-device.json`: websites, places, profiles, no cookie), and the way back: when the web says that something was taken out, and when the
  browser of a place opens, the app compares its notes with the list of the server and takes what is gone there out of its own browser. The remembered tabs of the place wait for that, five seconds at most.
  A list that cannot be read is no answer, and a website that writes its cookies anew all the time stays noted for the next look. An import once more for the same place that reaches fewer projects keeps
  the others in the notes. What somebody signed in to at that website by hand in the same profile goes with it: it is one sign-in per website.

A standing permission is for websites over https or on this machine (`mayStand`). Any other website of the login goes on asking and is named; with
none left the switch is off, and an edit that leads there ends the permission before anything readable goes out.

Every request names the level of the HTTP API this app speaks (`API_LEVEL` in `vault/vault.js`). Where `/gw/info` says that the server serves only
newer ones (`api.oldest`), the window says "Update the app" and sends nothing else.

While a value copied from the vault may still be on the clipboard, the page of the server is refused to read it (`clipboardRefused` in
`shell-rules.js`). ⌘V works as ever; the paste buttons of the web client that read the clipboard themselves fail for that minute.

The packed app is closed against foreign code that would run under its name (`build.electronFuses`): no `ELECTRON_RUN_AS_NODE`, no
`NODE_OPTIONS`, no `--inspect`, only `app.asar`, and that one only with the hash in the signed Info.plist; `main.js` takes no
remote debugging port. It also does not start with a switch of Chromium that would let another program log or redirect its requests
(`REFUSED_SWITCHES` in `shell-rules.js`: network log, TLS keys, host rules, proxy, no check of certificates; exit code 1, the reason on stderr), and it
drops `SSLKEYLOGFILE`. A proxy set in the System Settings works as before. Every client deploy reads this from the built bundle before it installs it. One consequence: `NODE_EXTRA_CA_CERTS` no
longer reaches the app. The windows trust the keychain of the Mac as before, but the tunnel of the port forwarding is a WebSocket of Node: to a
gateway with a private certificate authority it does not connect.

What only a person can try, in the built client: the Touch ID prompt (its name and sentence; finger, cancel, "Use password"), a finger added or
removed in the System Settings (the password is asked once, then Touch ID can be switched on again), screen lock and sleep with the
window open, a screenshot (the window is missing in it), and a copied password on an iPhone nearby (it does not arrive there).

## This machine

The app connects the machine it runs on (`../machine/README.md`, `../server/gateway/README.md` "Connected machines") and looks after the service there. It is a second
door to what `cbase-machine` does in a terminal, never a second way of doing it: `machine/desk.js` starts that program with `--json`, and the program and the service
decide. The app keeps nothing itself, so it is right again after a crash, an update, or a connection made in the terminal.

- `machine.js` — the window, its channels, the menu "This Machine". Built like the vault window: a page of the app, a session in memory whose every request but its own
  four files is cancelled, a policy that starts at 'none', no navigation, no second window, no developer tools, left out of pictures. It floats over the other windows
  of the app while the app is in front, and while it stands no page opens a window of its own.
- `machine/desk.js` — what it can do. `machine/program.js` — one command of the service, its answers, its end. `machine/parts.js` — what comes from the service: the
  operating system (`platform/`), checking and laying down a package (`update.js`), the code (`qr.js`). Nothing else here knows which system it is.
- `machine/page.js` — the screens. A press counts only when a screen has stood for 600 ms, and no button that grants something has the keyboard by itself.

**The server's page** gets `cbaseShell.machine`: `connect`, `allow`, `phone`, `stop`, `start` bring the window up and take no argument; `status` says
`{ installed, id, server, state }`, `id` only of a machine of whoever is signed in there (otherwise "elsewhere"); `pickFolder` opens the dialog of the system, only on such a
machine. While the window stands, the page can raise it and no more. A refusal is thrown with its reason. An older app has no `machine`, and the web shows the way over the
terminal; an older server has no `offers`, and the window says that it has to be updated.

**Connecting.** The window names the account, the server, what it lets in and what is loaded. After "Connect": the package (checksum, signed by the team that signed the app,
its version), a pairing from the main process, `connect --pairing --user`, the question of the system, the key, the autostart. Whole or not at all: a cancel, a closed window,
another server, the end of the app, a system that does not start the service undo it on both sides, and what was loaded for it goes too; where the server cannot be told of
it, the window says so. Once the service is starting there is nothing left to cancel. What died in between, `settle` finishes or clears at the next start of the app; the note
`attempt` beside the package says that it was only being connected. The clean-up of one attempt ends before the next begins, and the window and the app wait ten
seconds for it at most: then the program brings it to its end by itself.

One account of one server is connected at a time, per user of the computer. The sign-ins of Claude Code and Codex stay over a disconnect unless the person ticks that they
go; another account never finds them, and the window says before that they are removed (`machine/sign-ins.js`).

**The end of the app** ends nothing on the machine: the service belongs to the system. It updates itself from its server; the app only brings the first package. **The stop** in the
menu runs at once, without a server, a sign-in or a question, for every account, and goes on when the window or the app goes. The program of the service does it; where none is left,
or it fails, the app does the same itself (`machine/stop.js`, among the parts), on every system. A service that hangs is ended with everything it had started, and "no service was
found" stands there only after a look.

What only a person can try, with a signed app and a signed package: the question of the system, the autostart under "Login Items", the notices, an iPhone at the code.

## Tests

All but three run without Electron: `cd client && node --test test/*.test.mjs`.

- `test/browser-rules.test.mjs`, `test/forwarding-rules.test.mjs` — the pure rules. The latter also
  holds "every relative file of the shell is in `build.files` AND `SHELL_FILES`".
- `test/shell-client.test.mjs` — the real `main.js` against a fake Electron from
  `test/shell-harness.mjs` (load hooks instead of the Electron import): theme contract, traffic
  lights on blur, `TRAFFIC_LIGHT_POSITION`, forwarding and selection over IPC, the outer boundaries
  (window open/will-navigate/permission with `smb://`, the relay with `/../`, every registered
  channel against subframe, child window, navigated-away frame and foreign origin).
- `test/browser-wiring.test.mjs` — a binding by path to lines in the main process whose absence
  breaks the browser (second window failing on IPC, views running on after close, permissions
  without a handler, two binders on one port, still-frame race). It says "the countermeasure is
  still there", not "it works" — the proof is the smoke test in the built client.
- `test/vault-crypto.test.mjs` — the vault's cryptography against the vectors and the sheet of the gateway, the password rule, the forms.
- `test/vault-answers.test.mjs`, `test/vault-devices.test.mjs`, `test/vault-account.test.mjs` — the same against answers of another form or of
  another request; against changes from other devices and answers that never arrive; against another account and another vault.
- `test/vault-page.test.mjs`, `test/vault-page-agent.test.mjs`, `test/vault-place.test.mjs` — the page's own scripts in a DOM (jsdom, from `web/`) over the real `vault.js`
  and gateway: what must not get lost or be answered by mistake; the second one while an agent waits, the third one for the logins of a place. All use `test/vault-bench.mjs`.
- `test/vault-desk.test.mjs` — `vault/vault.js` against the real gateway (a process of its own on localhost), with a software key for Touch ID.
- `test/vault-csv.test.mjs`, `test/vault-import.test.mjs` — the reader of files against the shared cases; logins from outside into the vault, with the page and the real gateway.
- `test/import-read.test.mjs` — what is read of another browser, over profiles `test/import-bench.mjs` makes, with a key of its own. No profile, keychain or browser of the Mac is touched.
- `test/import-signins.test.mjs`, `test/import-page.test.mjs` — sign-ins from outside: the main process's part and the screens, over `test/signins-bench.mjs` (the real gateway, the container by the contract). The app's code against
  the real container is `server/backend/test/logins-import-desktop.test.js`. `test/import-electron.test.mjs` — the cookies in the real Electron, and the tabs that show their websites (`test/import-app/`), macOS only.
- `test/vault-window.test.mjs` — the window, its channels and its bridge in the fake Electron.
- `test/autofill.test.mjs`, `test/autofill-vault.test.mjs` — the native browser's logins: the decisions over tabs of the test, and the vault's part with its page and the real gateway.
- `test/autofill-electron.test.mjs` — the same in the **real** Electron (macOS): `test/autofill-app/` starts `browser.js` with a window nobody sees, a data folder of its own and pages from this machine, and
  presses with input of the browser itself.
- `test/autofill-offers.test.mjs`, `test/vault-aside.test.mjs` — a new password and "Save this login?": when they are offered, and what the vault makes of them, with the page and the real gateway.
- `test/vault-helper.test.mjs` — the call of the helper, and the real one as far as it answers without a finger (macOS).
- `test/machine-connect.test.mjs` — `machine/desk.js` over the real gateway and the real program of the service with the dummy of its starter (`test/machine-bench.mjs`), in a
  throwaway home, macOS only; `test/machine-halt.test.mjs` — the stop with a service that hangs or is gone (the latter everywhere);
  `test/machine-ends.test.mjs` — attempts broken off, an app that was killed, for whom an answer is meant. `test/machine-program.test.mjs` — how a command is started and ended, everywhere.
- `test/machine-window.test.mjs`, `test/machine-page.test.mjs` — the window, its channels, bridge and menu in the fake Electron; its page in a DOM.
- `test/machine-electron.test.mjs` — the window in the **real** Electron (macOS), never shown: the policy of the page, and what the gateway sees of the requests.
- `test/services-instances-ios.test.mjs` — text and executed-Swift guards for the iOS services pill.

Whether AppKit really draws the traffic lights visibly is not covered by any test; check it in the
built client.

**Pitfall:** a new file under `client/` must be registered in TWO places — `build.files` in
`client/package.json` (otherwise electron-builder does not pack it and the app does not start) and
`client/shell-files.json` (otherwise the deploy tool reports "unchanged"
and leaves the old bundle). `test/forwarding-rules.test.mjs` holds every relative import, from `main.js` on,
and what the vault's page names against both lists.

## Development & build

```bash
cd client
npm install
npm start          # starts the app (first run: connect page; the FIRST start downloads the Electron binary)
npm run dist       # packages cbase Client.app (electron-builder, dist/mac-arm64)
```

The build compiles the Swift helper of the vault: on a Mac without Apple's command line tools it ends with the hint
`xcode-select --install`.

To install, copy the built bundle to `/Applications`:

```bash
cp -R "dist/mac-arm64/cbase Client.app" "/Applications/cbase Client.app"
```

## App icon

`build/icon.png`, `build/icon.icns` and `build/Assets.car` are produced by
`tools/icon/build-icons.mjs` from `tools/icon/source.png`, together with the iOS icon and the lens.

```bash
node tools/icon/build-icons.mjs     # from the repo root; sharp comes from server/backend/node_modules
```

`tools/make-mac-icon.swift` is the older way: it fits a borderless artwork into the shape of a
template with a macOS mask (`swift tools/make-mac-icon.swift <artwork.png> <template.png> <target.png>`).
`build/icon.png` itself works as the template.

## Flow

1. First run → connect page: enter the gateway address (e.g. `https://cbase.example.com`).
2. The app checks `/gw/info`, stores the URL and loads the UI from the gateway.
3. Gateway login (or first-time setup of the admin account) → the personal server environment
   (container) starts automatically → the full cbase app.
