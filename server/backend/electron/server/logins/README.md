# `logins/` — the sign-ins of the agents' browsers

**What lives here:** what is kept of the websites the agents' browsers are signed in at, from one browser to the next. Cookies and Local Storage, per workspace, and
per project for one that has a sign-in of its own. Every browser B starts gets them at its start and gives them back while it runs and at its end. How a login of the vault gets into a form is `../vault/`; this folder never sees a password.

| File | What | Called by |
|---|---|---|
| `session.js` | the sign-ins of ONE browser: `prepare`, `start`, `read`, `renew`, `end`, `over`; what it is told of a sign-in (`asked`, `typing`, `typed`, `settled`, `startAnew`); `siteReplaced`: what a person replaced or removed, in the browsers that are open; what the gateway said about whose a website is, and what waits for it | `../browsers.js`, `../devtools/`, `../vault/`, `../server.js` |
| `apart.js` | does a project keep what its browsers change to itself: yes, no, or nobody knows yet (`standingOf`) | the others here |
| `rules.js` | pure: what a browser gets, which of the two places a website comes from, what has changed in it, what counts as a sign-out | `session.js` |
| `browser-steps.js` | what is said to a browser: cookies in and out, what is due in its Local Storage; single cookies out of one that goes on | `session.js`, `seed.js` |
| `site-data.js` | Local Storage and IndexedDB as files, between the profiles of one line; what is cleared when a website becomes a project's own, and what is due when a person replaces or removes one (`choresFor`); when a browser goes over to the project's line (`moveOver`), what the projects of a workspace give up when somebody signs in anew there (`reachProjects`), and which profiles at rest give up what they have (`giveUpAtRest`) | `session.js`, `import.js`, `../projectbox/erase.js` |
| `leveldb-keys.js` | which addresses have something in the Local Storage of a profile, read out of the files Chromium writes: only the keys, and up to a limit for the whole folder (`READ_MAX`) | `site-data.js` |
| `routes.js` | `/api/logins/import…`, `/api/logins/imports`: what goes over them, and what is refused with which code | `../server.js` |
| `import.js` | sign-ins out of a person's own browser: one key per import, one part per website; the list, and taking one out again | `routes.js` |
| `incoming.js` | pure: what of a part may come in, in which form, how much of it, and never what | `import.js`, `routes.js` |
| `catch-up.js` | after a large import: a browser nobody sees writes its Local Storage once, for the stock of the place | `import.js` |
| `seed.js` | once per workspace: what an older version left in the profiles of its own browser and of a `claude` started by hand, or none of it, where whose that is cannot be told | `session.js`, `import.js` |
| `stock.js` | the database `<data>/logins/stock.db`, and the only one that opens it: cookies per place, sign-outs, what a person removed, which websites a project has a copy of, what is still to be done to the Local Storage of a profile, where an import has put some | the others here |
| `forget.js` | opens it at the start, writes down once whose the profiles of an older version are, and takes the cookies out of every profile at rest; takes everything along that belongs to a deleted project or workspace, and what is over; the folder of a project's own Local Storage | `../server.js` |

Rows without a secret: `../store/login-lines.js` (`login_owned`: which websites belong to one project alone, for a login or an import; `login_imports`: what was imported from a person's browser).

**The rule.** A project with a sign-in of its own (a login of the vault is allowed for it by name, or somebody imported a website for it) keeps EVERYTHING its browsers change to itself: not for any website, and at no time, does it go into the
workspace's stock or into another project's. Not after a restart, not whatever the end of a sign-in was, and not while nobody knows yet what the gateway says about the project. Its browsers do start with the workspace's sign-ins, beside its own.
A project without one shares with its workspace, both ways.

Why so coarse: a sign-in is handed on. The account is at one address, the program it opens at another, and what lies in between is redirects, links, windows and second forms. An earlier version tried to work out which websites belong to a sign-in, and
each time somebody looked closely another way was found on which a project's account came into the workspace. So nobody works that out here, and nothing may be built that does.

**What that costs**, and it is accepted: a new sign-in in such a project counts for this project only, whatever website it is. And a website that gives a sign-in a new value now and then, and takes the old one away, may ask for it again in the
workspace after the project's browser has got the new one, and the other way round. A website that keeps its sign-in in Local Storage may ask for it in the project, though the workspace is signed in there (below). The sentence stands where a person allows
or imports a login for a project.

**Terms.** A *place* is `ws:<id>` or `proj:<id>`. A project is *apart* as long as it has a sign-in of its own. A website is *its own* while a login for it is allowed for that project, or somebody imported it there. A cookie belongs to exactly one website: the
project's own one its host or the page around it lies under, else that of the page around it (a partitioned cookie), else that of its host. A *copy* is a website that is not its own, but comes from the project all the same, because its browsers
have changed it. A *line* is whose Local Storage a profile has: that of its workspace, or that of a project that is apart.

**Which of the two a website comes from**, in a browser of a project that is apart. Never one part from here and one from there: half a sign-in of each would be none, or somebody else's.
- its own: from the project, always, also if the project has nothing there. The workspace's account at that website never gets in.
- one the project has a copy of: from the project. A copy begins with the first change of one of its browsers, and that takes along everything this browser has of the website.
- every other one: from the workspace.

So the last sign-in counts, as far as it is known. When somebody signs in in the workspace, the projects' copies of that website end, and the next browser of a project has the new sign-in (`reachProjects`); but not where somebody signed in in the project
later than that. Known is a sign-in that went over a request, a field of the streamed browser, or "Done"; an import and its removal count like one. What an agent types without telling anybody is not known: then the project keeps its copy, though the
workspace's sign-in may be the newer one. A copy ends as well 30 days after the project has nothing of the website any more.

Local Storage lies in one database for all websites, so it does not come from the workspace anew with every browser, as the cookies do. The project's begins as a copy of the workspace's, without its own websites, when it gets its first sign-in of its own; from
then on only an import into the workspace brings something of it. What lies there goes as soon as it no longer belongs to the cookies (`site-data.js outdated`): once the workspace has another cookie at that website, by value, or none any more; once the project has the
website from one of its browsers whose Local Storage is not back; once it is the project's own, or is not any more; and all that is not the project's, when a browser broke off before it was read a last time. For which addresses there is something is read from the files of the profile,
so nobody guesses hosts. So a browser of the project has the cookies and the Local Storage of the same sign-in, or one of the two is missing, never those of two. **What that costs:** where a website keeps its sign-in in Local Storage, a sign-in of the workspace does not arrive in such a project
after that first moment, and one that came along is gone after the workspace's next new cookie there. The project then signs in itself, and from the first cookie its browser changes on the website is the project's, whole. Nobody asks whether a cookie was the sign-in: that would be guessing again.

**The one thing that waits.** In a project without a sign-in of its own, somebody signs in by hand and saves the login for the project afterwards. From the first sign of it (an agent's card asks for a sign-in, a person sends a password) nothing that
browser changes goes to the workspace, for 15 minutes after the last such sign (`HOLD_MS`), also if it ends meanwhile. As long as that waits, and as long as the gateway is silent, the profile of that browser stands on no line: no other browser takes anything from it, a chat that is moved, or
whose project is deleted, gives it up, and only the next browser of the same project on the same profile goes on with it, signed in with its cookies and its Local Storage, and waits in its place (`session.js goOn`): the agent that asked and is woken again, or the chat whose browser was closed. Every
other browser there has the sign-in only when the time is over, or it was saved. A website the workspace has a later sign-in of comes from the workspace, whole, and its Local Storage goes. Saved for the project in that time, all of it since then is the project's; otherwise it goes to the workspace. If two such
sign-ins wait for the same website, the later one stays, in whatever order they are written down, and so does an import that came after them; what an older one has of it in Local Storage goes into no stock. No other browser is held up, and a login of the vault
holds up nothing. Not covered: a password an agent types into the page without asking for anything, for nobody sees that it is one; somebody who saves the login after more than 15 minutes; and a server that ends in between, for what waits is only in
memory and is lost then, the Local Storage in the profile too: the next browser there gives it up.

**Beginning and end.** The project gets its first sign-in of its own while its browsers run: from that moment everything is the project's, also what they had changed and not given back yet. What they had given to the workspace before stays there. Of a website that is its
own from then on such a browser may still have the workspace's sign-in; that is nobody's, until somebody signs in there anew. It has none any more: browsers that run stay the project's to their end, the next ones share again, and begin with the
workspace's. Nothing of what the project had gathered goes along. It is kept for 30 days, in case the switch is set back, then it goes. If the project has another sign-in of its own meanwhile and its browsers go on, the cookies of that website are kept as long,
but its Local Storage only until the next of them starts: from then on that website is the workspace's there.

**The way of a cookie.** A browser starts with an empty page. B clears its cookies, sets those of its place, reads them back (what everything later is compared with), and only then come the saved tabs and an agent. What has
changed since the last reading is written down every two minutes, after a sign-in and before the end; a cookie that is gone was signed out of. A profile whose browser has ended carries no cookies.

**The way of an import.** The desktop app reads a website out of the person's browser (`client/import/`) and seals it to a key that only this process has (`../vault/sealed.js`): the gateway passes it on and cannot read it. `incoming.js` takes what
belongs to the website and may come in, `replaceSite` puts it in the place of what was there, cookies in one transaction with what is due in the Local Storage. Open browsers get it at once if nobody works in them. For a project the website is its
own from then on, and its Local Storage has a line of its own before anything of the import is in it. A workspace's import reaches all of its projects, whoever has a Local Storage of its own included, but for those the website belongs to.

**Rules that hold here.**
- Only what CHANGED is written. So a chat does not bring back what another one has signed out of, and it does not matter which one ends last.
- Who may say "shares": without a gateway the rows (`store.ownedLogins`), with one only what it has said in this run of the server. The rows alone are enough for "apart".
- From an older version: a workspace in which a project has a sign-in of its own begins with no kept sign-ins and no Local Storage. In that version a project's sign-ins went into the workspace's profiles, and nobody can tell them apart. A browser that starts before the
  gateway has spoken waits for it, for ten seconds after the first one that did, then it starts without kept sign-ins and keeps none, whether it is a project's or the workspace's own. The next one asks again and waits no more (`seed.js`).
- Two browsers may have the same sign-in, one of them an old one. An old one neither ends nor replaces a newer one, and what was signed out of does not come back from a browser that had it before, however often the website renews it there.
  If the website gives such a browser a new value without ever taking the old one away, a sign-in by hand in it is not seen as one, unless it went through a request.
- Reading the files of a Local Storage holds up the whole server, and a program in a project container can write any file there. So one reading has a price, and what would cost more than anybody's (`leveldb-keys.js`) is not known, which is not "nothing there": a profile gives up its Local
  Storage then, and a stock begins anew with what the next browser of its place gives back.
- A project that is deleted ends its browsers first, those of its chats and their agents as well, for the chats go on as chats of the workspace (`../projectbox/erase.js`). The profile of its own browser goes with it, and those of its chats give up its Local Storage.
- A profile without a row has nobody's Local Storage: it gives it up. Only the profile of a workspace's own browser and the folder beside it are known without one.
- Unknown is not empty: a project's browser writes nothing before the gateway has spoken in this run of the server, unless it is known that the project is apart; what a browser does not say is no sign-out; a full browser that lets a cookie go is none either.
- Cookies go over B's line to the browser and never as a file: a project container could change the file. Local Storage does go as files, and never from a profile of another line.
- The values lie readable, like in the profile of a browser. So they stand in a file of their own that only this user can read, and in no other table, log line, error or answer. The fence lets no project container to `/api/logins/**`.
- That is no wall against an agent that runs in this container and not in one of a project: it is the same user, and it could always read the profile of a browser. A project container sees neither this folder nor the profiles.
- A `claude` a person starts by hand has a browser of its own, on a profile of its own (`forget.js byHandProfile`), also when it is started in the folder of a project. Nobody can say for which project it is signed in somewhere, so it exchanges nothing with anybody, neither
  cookies nor Local Storage. Only what an older version left there is taken over, once.
- A cookie of a session is not kept.
- An import never brings the account of a provider (Claude, Codex, OpenRouter: `../providers/account-sites.json`), what goes to this cbase server, or what was sent in the open. The desktop app leaves the same out; here it is asked again, for a part can come from anybody
  with a session. Without the address of this server, which only the gateway can say, there is no import.
- A website is replaced and never mixed, and a part of which nothing may come in changes nothing. Taking one out takes everything the place has of it by then, also what the agents have renewed.
- Under an agent nothing changes: its browser gets what a person replaced or removed as soon as it is free, and until then nothing it has of that website goes anywhere.
- A project's browser that is open when the project gets its line goes over to it with the import, as long as nobody has given anything back there. Later, or while another of the project's websites is still the workspace's in it, it has the imported Local
  Storage and works with it, but what the website renews there ends with that browser: the next one begins with what was imported, or with what another one has given back. Its cookies are kept in any case.
- Taken out, a website is gone from the profiles of chats and agents at rest as well: they give up their Local Storage and take the rest from the stock. The stocks themselves (the profile of the workspace's own browser, the folders of the workspace and of a project, and the profile of a
  project's own browser, which programs in its container can read) keep the value until the next browser of that place has ended.
- Taken out here is not signed out there: the website still knows the sign-in, a program in a project container may have made a copy, and Chromium's own files keep a cleared value of Local Storage until it tidies them up.
- A browser gets at most 2,500 cookies (`rules.js`), a place may keep more. Then the room is divided by website, so that none is missing altogether, and what a page's script cannot read goes first. How many are left out the answer to an import and the list say (`over`).
- A place holds at most 20,000 cookies. Above that what is there is replaced and deleted, and nothing new comes in.
- What a project had of its own stays for 30 days after the website is no longer its own; sign-outs as long. Chores too, and longer until every stock of the line has done them. A profile further behind than that gives up its Local Storage.
- A database that cannot be opened is not an empty one: `stockReady()` is false then, and nothing is written into a browser or read out of one.

**Five typical questions.**
1. *Who says which websites are a project's own?* The gateway, which knows the places of every login: the whole state each time (`store.setOwnedLogins`), and before it sends a login of the project once more. A project that is not there is left out. Beside it an import. What cannot be written down
   of it counts as unknown: a project's browser then waits, as after a start. That a profile has a folder with an odd name is no reason (`../browser-profiles.js originsWithDatabase`): programs in a project container can write there.
2. *What does `cuts` do?* A person removes a website while agents work. Their browsers still have its cookies and would bring them back when they end; one that was started before the cut brings nothing of that website.
3. *Why are the origins of an import written down (`imported`)?* A browser cannot be asked where a website has Local Storage. Its cookies say so, until they are over; then nobody would find what an import had put there, and taking it out would leave somebody signed in.
4. *Why does deleting ask what is still there?* A crash between the rows of the main database and this one would leave sign-ins of a project nobody can see any more. The next start makes up for it. A workspace is asked before its rows
   go as well (`dropLoginsOf`), so that a person hears what could not be removed while they can still try again. Whatever waits here for something (`await`) may find its place deleted afterwards and has to look once more before it writes:
   `server/backend/test/workspace-delete-logins.test.js` lets the deletion fall into every one of these steps.
5. *Why does a browser start for an import nobody opened one for?* Local Storage is written by a page of each address, and on a Mac each of them takes some 60 ms (its privacy service is asked for every page). After an import of 100 websites with two addresses each the next browser took 12.6 s to start, and 0.5 s once that was done for it.
