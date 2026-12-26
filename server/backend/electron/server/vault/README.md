# `vault/` — sign-ins an agent waits for

**What lives here:** the backend's half of the password vault. An agent calls `cbase_login`; the page in its browser is measured; a
person (or a standing permission at the gateway) answers; the value comes sealed to a key of this process and goes into the page. The
agent never sees it. The vault itself, its keys and who may use an entry are the gateway's: `server/gateway/README.md`, "A sign-in in
the container", is the contract.

| File | What |
|---|---|
| `wire.js` | the sheet for the clients: card, states, history role, stream event, routes; `test/fixtures/login-wire/` holds one of every kind |
| `requests.js` | the requests from the call to the outcome: `askLogin` (the tool), `loginGate` (the gateway's questions), notice, end, restart |
| `origin.js` | whose work a chat does: its family (`chatFamily`), the chat the work began in (`workOrigin`), noted where a turn begins |
| `sealed.js` | the key of ONE opening and the unsealing |
| `seam.js` | where the browser half docks on (`setLoginBrowser`), and THE switch whether the tool is offered (`loginOffered`) |
| `login-browser.js` | the browser half: whose browser it is, `measure`, `fill`, `hold` |
| `fill.js` | one filling, from the lock to the clean page; its head has the order that must not change, and where the value is |
| `page.js`, `field-detector.js` | what stands in a tab, measured by the browser; which fields are a sign-in form, and the part that runs in the page |
| `outcome.js` | what became of the form: `rejected` and `signed_in` only with evidence, else `unknown` |
| `site.js`, `public-suffixes.txt` | which website an address belongs to (`websiteOf`), the one rule: a decline, "another website" and a form in a frame go by it, and which one may be typed into (the list: `tools/public-suffixes.mjs`) |
| `waking.js` | tells an agent that is no longer in its call; an answer that is still queued when the chat is stopped becomes a silent hint (`endLoginWait`) |
| `words.js` | what an agent wrote, as one line for a person |
| `old-clients.js` | the history for an app from before the card: a plain line instead of nothing |
| `routes.js` | the routes; the list stands at the top of the file |

Rows: `../store/login-requests.js`. What runs, workflows and schedules have to know: `../runs/logins.js` (`waitsForPerson`,
`turnWaitsForPerson`, `withdrawLogins`, `tellLogins`) and `../workflows/step-work.js`. The tool: `../../mcp/tools/login.js`.

**The browser half.** `seam.js` describes `measure`, `fill` and `hold`; `../server.js` registers `login-browser.js` there. Without one, or without a
gateway in front, no agent is offered the tool and the route answers 404. `test/login-harness.mjs` has a scripted one, `test/signin-site.mjs`
websites that want the password, `test/signin-pages.mjs` and `test/signin-pages-world.mjs`
some hundred and thirty sign-in pages of the usual kinds with what has to come of each (`test/signin-table.mjs` goes through them).

**Which tab.** The agent's own, if it never had to do with another window. Otherwise a new one that nobody has a handle on, closed afterwards: a sign-in
in a popup, or behind a link that opened a tab. What is lost with it: the page that opened the popup is not told. The session is there all the same,
and the agent, which is told so, loads that page again or clicks there once more. The agent's tab is loaded again after a success, otherwise left alone.
What only shows an address (is the form there without a click, is it gone after the sign-in) is looked at in a hidden tab, where nothing is ever typed.

**What counts as signed in.** The website has answered the form without a refusal, the page asks for no further step (a code, a number to
call, an answer, another password), and there is a way to sign out that was not there on the sign-in page: on the page it led to, or at the address of the sign-in for
somebody who comes there anew. Mostly it lies in a closed menu; one nobody sees counts on the same website, if nothing in sight offers a way in or to an account. A way out
that ends a session on another device or everywhere is none. Words of a page are no evidence for it, they only speak against it, and beside a new way out in sight only where the page is about
them: in its title, its first headings, or when there is little else on it. On such a page with hardly more than a sentence the way out alone is not enough, the address of the
sign-in has to show it, too. `rejected` needs a clear refusal beside the form that was sent, or its proof: "Login failed" alone, or with name or password named, and no other
reason beside it. As long as the page waits for an answer of its server, a guess waits longer (`busy`), and when the proof has shown nothing the page is looked at until the time
is over: a slow program says who is in only at the end. Whether to stay signed in is left to the agent, unless the proof shows the inside already. Everything
else is `unknown`: then a person is asked to look, and the agent looks for itself once and goes on if it is in. It is not asked again by itself, and "Done" ends it.

**What it takes for something it is not.** A page tells only what stands on it, and the agent sees it itself in every case.

- `signed_in`, and nobody is in: a failure without a word that leads to a public page which has the menu of everybody in it and no way in to be seen (a button "Create account"
  is none, it may be a customer's); a second step in words nobody here knows, with a way out in sight, to which the address of the sign-in leads as well, or that stands on a
  page with more than a few links; a question of another kind ("Which office?") that has to be answered first.
- `unknown`, and somebody is in: a menu that is only built when it is opened, a sign-in the page remembers only in itself, a language nobody here reads, "Unable to sign in" and other
  words that name no reason. After it the page has been looked at for some twenty seconds.
- `unknown` instead of `rejected`: a refusal in words of its own, or beside a word like "later", "session" or "server".

**A second step.** A one-time code is asked for on the card, also when its field turns up beside the password; the browser stays locked until then if the page still
has the password. A field for a few signs that calls itself
no more than "code" counts as one right after the password only, so the browser stays locked for it, too. Nobody can do anything in a locked browser, so the card
then offers "Start anew in the browser" (`anew`) in place of "Done": what waits there is given up, and the person signs in by hand on the fresh page. An approval on the phone, a choice of methods or a confirmation ends as `second_step`, if the
page is about it or tells somebody to do it: a page that came by GET stays as it is, and the person goes on
there. One that answered the form itself, or stands in the same document, can still be asked for the password: it is waited for some twenty seconds, for
a quick approval, then it has to go, and the person signs in by hand.

**A clicked-away certificate warning** (`certificate_warning`, `../browser-warnings.js`). Chromium remembers it for a week, for the host, and from then on takes what
anybody answers there: a script in the sign-in page, or the password itself. So nothing is typed in such a browser. The agent hears the host before anybody is
asked. A warning that still stands in a tab is left when the browser is locked (that tab is empty afterwards), so nobody clicks it away meanwhile. A streamed browser has forgotten it when it is closed and opened again. Warnings for this machine itself do not count.

**What a status is about.** Some say only what the page or the browser looked like (`PAGE_STATUSES` in `wire.js`): the next look that finds a form ends them, on the
card too, and when the agent asked again the request is announced once more, so that a standing permission can answer. A refusal ends when something else is
asked for. `other_site` stands only where the form of the other website was found; otherwise nobody knows, and it is `unknown`. `name_missing`: the page asks
for a user name, the login has none, and the page has none filled in.

**Used without asking.** A delivery that says so (`standing`) puts a notice with website and chat into cbase's own list. It is not pushed: the gateway tells the
phones itself.

**Who waits how.** Nobody keeps a turn, a process or `busy`, at any depth, and there is no deadline. Only a form that is being filled in is work.

| Caller | Waits | Woken by |
|---|---|---|
| main agent, child chat | its turn ends, like after a question card | a turn of cause `login`, without a line in the history |
| subagent | parked without a date (`providers/agent-runtime.js`, `parkReason` `login`) | the answer as the input it resumes with |
| agent of a dynamic workflow | the same, in the journal as `waiting` / `login`; it holds no slot and no other agent | the same |
| step of a graph workflow, or an agent it started | the run is `waiting`, pending kind `agent_login`; the turn of the step is over | `workflows/gates.js loginAnswered`, then the turn or the agent; the step is judged when the last one is through |
| scheduled run | ends with `question`, not as done; the next occurrence withdraws what is still open | as the main agent |
| outer loop | has no such tool | |

All of this holds for every provider. Codex and OpenRouter take no message in the middle of a turn: there the answer opens the next one. A provider
without a session (OpenRouter) resumes with the stored history: `subagent_history`, for a workflow `dyn_workflow_agent_memory`. The tests run in a
chat of each (`test/login-providers.mjs`).

An answer that comes while the credit gate is closed turns the parked agent into one parked at the limit, with the answer in its image; so does one
that came in the middle of its turn when the gate is closed at the end of it.

**Who asks, and who has heard.** Measuring a page takes time: nothing is written for a caller whose turn is over, is another one or is being
stopped by then. An answer counts as heard only in the call that made the request, while its turn lasts; everybody else is woken as well.

**What ends the waiting.** A stop that is meant as one (`../workflows/stop-chat.js`, an agent's and a workflow's own stop): whoever was stopped
waits for nothing, and what was answered but still stood in the queue starts nothing. A dynamic workflow whose agents all wait ends with the
graph step it belongs to. "Steer" does not. The next occurrence of a schedule. Another website or purpose: the old request is withdrawn and a new
one asked, because the reason was written for the website it names.

**How often a person is asked.** A person is asked for one piece of work, however many chats it is spread over: the family of a chat (its tree,
the graph workflows started from it) and every chat whose turn began with a message from there. That origin is noted at the begin of the turn
and stands with every request; a side note, the chat's own agents, children and parent do not change it, a turn that a person or a schedule
begins is the chat's own work again. A decline holds for the website in the whole work until a person has written there
(`../store/person-rows.js`; the moment of typing counts, not that of the delivery), and ends the other requests for it. Five requests of one
work may wait at once. A second call whose first request ended well while the page was looked at gets that answer.
The phone rings once for a request, once more for every value that did not work, and
once in ten minutes for a website that is withdrawn and asked for again.

**Terms.** *Request*: one question to a person, the unit the gateway knows; a value answers it once. *Sign-in*: what the agent asked for, one
card; it can take several requests (the one-time code is one of its own). *Opening*: one look at the page with one key pair.

**Typical questions.**
1. *Where is a value in memory, and until when?* Head of `requests.js`. Nothing of it stands in a row, an event, a log line or an answer.
2. *What happens at a restart?* What waited goes on waiting; keys are gone, so an approval under way is refused. A form that was being filled in
   counts as `unknown` and is never repeated — settled before the server listens (`settleLogins`). An answer for an agent that is not back yet
   stays owed until it is picked up. An agent that was in the middle of its turn begins anew, its request is withdrawn; if it worked for a graph
   step whose turn was over, the step runs again (`../workflows/driver.js repeatStep`).
3. *Why does a typed message not close the card?* Several agents of a chat can wait at once, and a question about the sign-in is no answer to it.
4. *Why no notice at once?* A standing permission answers within seconds. The person is called when nobody has (`CBASE_LOGIN_GRACE_MS`), or when a
   filled form needs them. Nobody here knows whether a client has the chat open.
5. *Why `unknown`, although it worked?* The page does not say so in a way this side can check: no way to sign out in the document (a menu
   that is only built when it is opened), a sign-in that is remembered only in the open page, one that goes over a socket, a language not in `outcome.js`. To teach it a page: a line in
   `test/signin-pages.mjs` first, with the outcome for a right and for a wrong password.
6. *Why does an agent hear `after_a_step`?* The filling loads the address anew. A form that is only there after a click would not be found, so nobody is
   asked for it.
