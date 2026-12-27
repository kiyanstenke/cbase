# The lock of a browser: what it holds, what is left, what its user checks

For whoever uses `../browsers.js:lockBrowser` to type a password into a page. The gate itself: head of `../browser-gate.js`; what a
client may send: `../browser-gate-methods.js`; what is looked for in the profile: `../browser-lock-profile.js`.

## The interface

`lockBrowser(id, { deadlineMs, graceMs, onDeadline })` → `{ browserId, cdp, targets, closed, alone(targetId), extend(ms), unlock() }`

- `cdp.send(method, params, sessionId)`, `cdp.onEvent(handler)`: the only line to the browser until `unlock`. A page or frame session it
  attaches loads every page from its server: a page that is still loading is stopped, service workers and caches are bypassed before
  `attachToTarget` answers. What is already in the tab may be anybody's: see "The document" below.
- `targets`: nobody is attached to them, and all are in the browser context of the profile (`browserContextId`).
- `await alone(targetId)`: has this tab never had to do with another window, neither opened by one nor opened one, also none that is closed by now?
  Whoever has a handle on the window can read its fields, load it again and lead it elsewhere if it is of the same origin, and there is no way to stop
  such a page for certain: with its scripts switched off, whatever waits for a promise goes on (`Atomics.waitAsync`, `navigator.storage.estimate`, `Blob.text`;
  measured). So type only into a tab that is alone; one from `Target.createTarget` is, until it opens a window. Ask right before typing.
- `extend(ms)`: the deadline counts anew from now, for a holder that waits for a person (a one-time code); `false` once it is over.
- `unlock()`: clears the tabs the holder worked in (below), detaches it, then everybody goes on. The caller has left the page before (`about:blank` or the page after the login).
- Codes: `BROWSER_GONE`, `BROWSER_LOCKED`, `BROWSER_NOT_CLEAN` (somebody is still attached, to whatever part of the browser, or there is
  another browser context; a proxy or a certificate authority is set in the profile), `BROWSER_WARNED` (`hosts`: somebody clicked their certificate
  warnings away), `BROWSER_BUSY` (a text did not stop being typed, a page of Chrome's did not answer in time: the next try may go well). `deadlineMs` counts
  from the moment the lock is handed out. Whoever does not unlock in time, or whose browser does not confirm the unlock, loses the browser.

## The document: only a new one is clean

The cut ends sessions, not scripts. What a client has run in the page that is open (listeners on its fields, a changed form) lives as long
as this DOCUMENT, and the lock cannot see it. It ends only when another document is loaded, and not every navigation does that: to the same address
with another `#fragment`, by `history.pushState`, with an answer 204 or a download the document stays; the first of these is not even an error. So whoever types:

1. attaches, `Page.enable`, and navigates to `about:blank` first, then to the address;
2. requires a `loaderId` and no `errorText` in the answer of `Page.navigate`, and the event `Page.frameNavigated` with that `loaderId` for the main
   frame. Otherwise the document is the old one: do not type;
3. asks for both again right before typing: a page can navigate itself.

A page back from the history is a document of before, too (back/forward cache): never go there. That the filling keeps to all of this:
`vault-fill-refused.test.js` (3) and `vault-fill-moves.test.js` (4).

**A dialog of the page** holds up every command to it. "Leave this page?" (`beforeunload`, a client can set it up) is answered with yes for the holder.
Everything else, `alert`, `confirm`, `prompt`, is the holder's: it hears `Page.javascriptDialogOpening` without `Page.enable` and answers with
`Page.handleJavaScriptDialog`, or its next command waits until the deadline.

**What was sent stays with the page that answered.** A page that came from a POST is sent again, password included, by a reload and by going back to it,
and a client can read it then. So `unlock` (`../browser-lock-leave.js`) empties the history of each tab the holder did something in or saw a document load in,
of each that came meanwhile, and of those that can reach them and changed their address. A tab that still *shows* the answer to a POST is closed, and an empty one takes
its place; a frame that shows one is led to `about:blank`; a document that is still on its way is stopped. The same happens to a tab that cannot be cleared
within five seconds, and if it cannot even be closed, the browser ends. A holder that leaves by an ordinary navigation to a page it has seen notices nothing. A
tab it was only attached to keeps its history.

## What a client can set up before, and what has become of it

Checked with a real Chromium: *test* = `server/backend/test/browser-gate-chromium.test.js`, `browser-gate-methods.test.js`,
`browser-lock.test.js`; *measured* = once by hand (Chrome 151 and 159), no guard.

| State | During the lock | How checked |
| --- | --- | --- |
| Init scripts, bindings, page scripts of the client | ended with its session | test (2) loads the page again and compares |
| Fetch interception, extra headers, user agent, blocked addresses, offline, throttling | ended | test (2), also the headers the server got |
| The size a client gave a page | stays after its session; the holder's session takes it away before it is handed out | `browser-gate-chromium.test.js` (2) |
| Emulation (scale, touch, media, language, time zone, place, sensors, cookies off, scripts off), bypassed CSP, fonts | ended | test (2) |
| Ignored input, intercepted drags and file choosers, virtual authenticator, breakpoints, new targets that wait for a debugger, tracing | ended | test (2) |
| A script paused in the debugger, a page that never finishes loading | ended, stopped | test (3) |
| Rights and download folder given through the browser's session | ended | rights: test (2); downloads: not checked |
| A browser context of a client, its pages, cookies and ignored certificates | gone; a client cannot give it a proxy or keep it | test (1), certificates measured |
| Another context, whoever made it | the lock is refused | test (`browser-lock.test.js`) |
| Hidden targets | gone with the client | measured |
| Wrapped sessions (`sendMessageToTarget`, not flat), sessions on the browser, a tab or `browser_ui` | cannot be opened; if one exists all the same, the lock is refused | test (1), `browser-lock.test.js` |
| An open JavaScript dialog | dismissed | `browser-lock.test.js` |
| What a viewer has typed or pasted and is still on its way | the step that is giving the page its text ends first, what has not been pressed is dropped, and what waits in the X server or in Chrome arrives BEFORE the lock is handed out: a page has to hear a word of probe keys behind it (`inputArrived` in `../browser-text.js`; with the focus in the address bar the page in front gets it). If none does in ten seconds, the lock is refused | `browser-text.test.js` (a), (b), (d), (e) |
| A page of Chrome's own (settings, extensions, view-source, DevTools) | a client cannot open one, nor go back to one, and has no session on one a person opens in its tab; its scripts do nothing there | `browser-gate-chromium.test.js` (5), (6) |
| A proxy, or a policy about proxies or certificate authorities, whoever set it | the lock is refused | `browser-gate-chromium.test.js` (7), `browser-lock.test.js` |
| Listeners and changes in the document that is open | STILL THERE until another document is loaded (above) | the one who types |
| Windows of `devtools:` and `chrome:` | closed | `browser-lock.test.js` |
| Service worker of the site, whoever put it there | stopped in the debugger, a new one before its first line, and going on afterwards; the holder's pages do not come from it. It could take a page over and lead it elsewhere. What it costs: a new window of any page stands still until it is told to go on, which the lock does | `browser-lock.test.js`, `vault-windows.test.js` (6) |
| Shared workers, whoever answered for their script | ended; the pages that used one lose it until they are loaded again | `vault-windows.test.js` (6) |
| HTTP cache, memory cache, prefetched and prerendered pages | still there; the pages the holder loads do not come from them. A holder that types into a page that stood there before has to see to it itself: a client may have answered a script of the website, and the tab keeps that one in its memory (`clean` in `../vault/human.js`) | test (4), `human-clean.test.js` (1); prefetch and prerender measured |
| Virtual time, frozen lifecycle | would stay, therefore refused to clients | measured, `browser-gate-methods.test.js` |
| A certificate warning that was clicked away | the lock is refused, with the host | `vault-fill-connection.test.js` (5), `browser-warnings.test.js` |
| A certificate warning that still stands in a tab | the tab is led to `about:blank` before the lock asks: a client can have left a timer in the page that clicks it away later | `vault-fill-connection.test.js` (5) |
| Ignored certificate errors in the profile's context | connections it let through are reused, therefore refused | measured, `browser-gate-methods.test.js` |
| The list of tabs to come back with (`cbase-tabs.json`) | not written while it is locked: an address may carry what was typed | `browser-lock.test.js` (7) |
| Extensions | none are loaded (below) | `browser-launch.test.js` |

## What stays, and what the user of the lock checks

- **Cookies and site storage** (localStorage, IndexedDB, Cache Storage) belong to the site and stay. A page of the site itself may act on
  what a client wrote there; the lock cannot tell.
- **Certificates.** A warning somebody clicked away (a client can, by typing `thisisunsafe`) stays in the profile for a week, and whoever answers for that host
  may write into the page. The lock asks Chromium for them (`chrome://prefs-internals`, live; the file of the profile is written seconds later) and is
  refused while there is one, but for this machine itself. Nothing takes one back in a running browser (measured, `browser-warnings.js`); a streamed one has
  forgotten them when it starts again (`browser-profiles.js`). Read the certificate state of the loaded page all the same
  (`Security.enable`, `visibleSecurityStateChanged`) and the final address, and type only over `https` (or on the loopback).
- **A dialog that opens between the lock and the holder's first attach** belongs to nobody, and Chromium lets nobody attach to that page any
  more (measured, `vault-fill-moves.test.js` (4)). The holder replaces the tab. In another tab it stays until a person closes it in the window.
- **Settings of the profile.** A client has no session on `chrome://settings`. One gap of about a millisecond is left: a person opens the
  settings in the tab a client is attached to, and a message of the client that is already on its way arrives there before Chromium has told
  the gate (measured by flooding it). What could be set in it to lead a login elsewhere, a proxy, the lock looks for each time and refuses. Not
  looked for: DNS over HTTPS (`dns_over_https.*`). A foreign name server leads to a foreign machine, not past its certificate: so `https`, the
  certificate state and the final address, as above, are the check for it, and never a page without them.
- **Policies of the machine** (an administrator's) about proxies or certificate authorities refuse the lock as well: whether they are meant
  well cannot be seen.
- **The tab in front and the agent's** are after the lock the ones from before, whatever the holder has opened and closed.
- **The window** (size, minimised, which tab is in front) stays as a client left it. Only the tab in front takes keys: the holder turns on
  `Emulation.setFocusEmulationEnabled` in its session, which ends with it (measured with a window; without one every tab takes them).
- **Processes beside the browser.** Whoever may write to the profile folder, trace processes of the same user or press keys on its display is
  outside of what a lock can hold. `Input.setIgnoreInputEvents` is no way to hold off the last: Chromium then drops the holder's own
  `Input.dispatchKeyEvent` as well, without an error (measured).

## What the agent notices

The call that was cut says that cbase is signing in. The next one waits, and is then refused once with what has changed: a new connection, the
numbers of the tabs, everything it had set up. The one after works, in the tab the agent did something in last (`trail` in `../browser-gate.js`),
whichever is in front; if that tab is gone, in a new empty one. A tab of the person's is never taken for its own: in the browser of a chat that is also
a tab the agent was given and did nothing in. If the browser has ended meanwhile (the deadline, a crash), another text says so, and it begins in an empty tab
of the new one.

What a client may not use, and what works instead, stands in each refusal (`INSTEAD` in `../browser-gate-methods.js`). Not to be had at all: a proxy
of its own, a context that outlives it, extensions, Chrome's own pages, virtual time and a frozen lifecycle, storage of all sites at once.

## Extensions stay off

`--disable-extensions` applies to every streamed browser, a person's too, where one could install extensions before. The script of an
extension sees every page and every field, whoever loaded it, and the lock could not end it. The background pages Chrome brings itself are
off for the same reason.
