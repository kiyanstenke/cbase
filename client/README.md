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
  page; `cbaseShell` (theme, window buttons, text size, `appVersion` — `app.getVersion()` for Settings → About — and `vault.open`, see "The vault window") and `cbaseClient.ports` / `cbaseClient.browser` ONLY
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
- `vault/`, `native/vault-key.swift`, `tools/build-helper.mjs` — the vault window, below.

## The vault window

Whoever takes over the server also delivers the page the main window shows, and could read along whatever is typed there. So
everything that needs the password of the account, or opens the vault, happens in a window of the app itself: its page comes from the bundle
(`vault/vault.html`), all cryptography and every request run in the main process.

The page of the server has one call, and its presence is the version switch:

```js
await cbaseShell.vault.open({ page, requestId });
// page: "sign-in" · "setup" · "logins" · "password" · "delete-account" · "confirm" (with requestId)
```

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
- `vault/page*.js`, `vault.css` — the page. `i18n-de.js` — its German; `node tools/check/translations.mjs` finds a missing pair.
- `vault/helper.js` calls `native/vault-key.swift`, packed as `Contents/Helpers/cbase Vault`: a key in the Secure Enclave that only a finger
  enrolled right now can use, and the clipboard of this Mac alone, cleared after a minute. Without the chip or without a finger the
  vault asks for the password each time; there is nothing in between. `npm start` finds the helper after one `npm run helper`.

What holds for every answer a person gives: approving, typing and declining name the request **and** the grant that stood on the screen, and
anything else in between sends nothing. Typed values stay until the person drops them: when the session ends the sign-in comes on a sheet
over the form, Escape on a conflict goes back to it, a refusal leaves the fields as they are, and closing the window asks. A write whose
answer was lost is looked up before it is repeated; a new login keeps its id over all attempts. An empty user name is left out of what is sealed
(`fillValue` in `vault/entry.js`); typed by hand, the window asks for it.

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

## Tests

All run without Electron: `cd client && node --test test/*.test.mjs`.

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
- `test/vault-page.test.mjs`, `test/vault-page-agent.test.mjs` — the page's own scripts in a DOM (jsdom, from `web/`) over the real `vault.js`
  and gateway: what must not get lost or be answered by mistake; the second one while an agent waits. All use `test/vault-bench.mjs`.
- `test/vault-desk.test.mjs` — `vault/vault.js` against the real gateway (a process of its own on localhost), with a software key for Touch ID.
- `test/vault-window.test.mjs` — the window, its channels and its bridge in the fake Electron.
- `test/vault-helper.test.mjs` — the call of the helper, and the real one as far as it answers without a finger (macOS).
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
