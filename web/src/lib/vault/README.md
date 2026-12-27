# `lib/vault/` — signing in with a proof, and the password vault

What this browser computes and remembers so that the server never gets the readable password and never sees a login. The formats and routes
are the gateway's (`server/gateway/README.md`, "Password vault"; `vault-contract.js`, `vault-vectors.json`); this folder is built against them.
Imports carry the `.js` ending like `lib/api/`; nothing here imports a component.

| File | What |
|---|---|
| `ask.ts`, `fault.ts` | every request, with a time limit; what a failure is: a refusal, a lost answer, an ended session |
| `contract.ts` | the mirror of the gateway's sheet, bound in `web/test/vault-contract.test.mjs` |
| `ways.ts`, `web-way.ts`, `plain-way.ts` | the few primitives, once in WebCrypto and once in plain JavaScript: a page over plain http in a local network has no `crypto.subtle`. The long derivation there gives the page a turn every few thousand rounds |
| `crypto.ts`, `totp.ts`, `bytes.ts` | proof and key of a password, wraps, entries, passwords set aside, a value sealed for one form, the receiving end of an offer to save (`saveReceiver`); one-time codes |
| `password-rule.ts` | the rule for the password that opens a vault and the five suggested words (lists in `web/public`, the gateway's bytes) |
| `memory.ts` | what is kept in `localStorage` per server: which names sign in with the proof, who signed in last, whose vault a user name has, per vault the highest key generation and revision seen and a one-way value of its key, and the logins whose standing permission was switched on here, and whether with the one-time code. No secret |
| `sign-in.ts` | every way a password takes to the gateway: sign-in, first account, administration, deleting the account — the one place that decides between proof and readable password |
| `accounts.ts` | the passwords of the administration and of deleting the account, over `sign-in.ts` |
| `requests.ts` | the answers of `/gw/vault` in one form |
| `login-flow.ts` | the way of one value to a sign-in an agent waits for: opening, sealing, what became of it, the offer to save what was typed |
| `field.ts` | the logins at the streamed browser: the events of its stream in one form, what is offered for a field and when, where the button stands |
| `offer.ts` | what a person typed there on its way into the vault: fetched once, sealed for this page; whose password it is; the writing |
| `suggest.ts` | a new password for a website, the same rule in the three clients |
| `passkey.ts` | WebAuthn with the PRF extension, found out by trying |
| `vault.ts`, `use-vault.ts` | the vault of this page: list, key while it is open, every change; React's view of it |
| `place.ts` | the logins as a workspace or a project sees them, and what it costs its agents when one more is allowed there; held to `server/gateway/vault-place-cases.json` like iOS and the desktop app |
| `csv.ts`, `sites.ts`, `texts.ts` | logins from files and into one (`server/gateway/vault-csv-cases.json` is shared with the desktop app); websites as origins; the sentence per refusal |

Rules:

- **Where a secret ends.** The vault key lives in `Vault.key` alone and is overwritten by `lock()` (page closed, two minutes without a hand on it, another key or
  vault on the server). The two minutes are over by the clock, also after sleep, and a key that arrives after a `lock()` is not taken any more. Every other key is overwritten in the function that made it. Text cannot be overwritten in JavaScript: components drop it with their state and never
  give it to React as `value`, which would write it into the document (`components/vault/SecretField.tsx`).
- **The readable password** goes out only through `sign-in.ts`, to a server from before 0.16 or once per account at scheme 1, never for a name in `memory.ts`, and from
  somebody who is signed in already never to a server that takes proofs (`startAgain`), whatever the name.
- **The name is the server's word, too.** The answer to a sign-in names the one that was typed, or it is none; at a start the server names whoever signed in here last, or the
  sign-in page stands there and says so. An account cannot be renamed. In the Mac app its own window signs in, so there the page takes the name it hears after it.
- **A vault is known by its key** (`recognise`): epoch, generation and revision are numbers a server can repeat around a vault of its own. One that opens with another
  key is a vault set up anew. A higher generation made on another device cannot be compared.
- **An unanswered request is not a failed one**, and neither is one a proxy answered with its own error (`unanswered`: a 5xx without a code of the gateway). Ids
  are made here, so the list tells whether it arrived, and is asked before anything is called a failure. A refusal that says "outdated" brings
  the new state before it is told.
- **An answer is about what was asked** (`answeredEntry`, `answeredBatch`): another login, an older state or another ciphertext says as little as none, and the state is
  read. A refusal is believed by the list that is read after it, not by what it carries.
- **Back is said.** Another user behind a known name is a vault set up anew, or one that is gone. An earlier state of a login, or one that is missing without a deletion, is
  an older state like a lower revision, also right after a change made here (`newest`), and is never put together with what was typed (`newerThan`).
- **A step ends with the vault.** What was sent off before it was locked still arrives, but no further request of that step follows (`stillOpen`); nothing opens it again by itself.
- **One page, one account.** Whoever signs in at this address in another tab ends the vault of this page: nothing typed for the one is shown to or stored with the other.
- **"The session has ended" is the gateway's word** (`sessionOver`, a 401 of `/gw/…`): a 401 of the container behind it says nothing about that.
- **A file is taken over whole or by name.** Every cell with something in it is in the vault, deliberately not chosen, or named by its column — checked over the cells
  of the row, so a column nobody has heard of is named, too. A row is compared with the vault as it is now and with what the rows above it bring. One cell is one address (`csv.ts`): what stands behind a comma never becomes a website a password is bound to. A file
  whose quotation marks do not fit together is not read at all: where a login ends in it is a guess, and the ones behind would vanish in one cell. Whatever does
  not get into the vault is named before anybody is told to delete the file.
- **Only what stood on the screen is sent.** `LoginFlow` takes the opening and the login as they were shown; another request, page or user name in their place sends nothing.
  While a change is on its way its fields are locked (`Fields`), the suggestion of a password included. What is typed keeps the website it was typed for, and another one gets it only after a yes to a sentence with both names.
- **The same login is one that may be used where it was typed.** The same user name for the same website that is allowed somewhere else only may be another account:
  replaced or kept next to it, as the person says. The answer is bound to the login that was named: if it is another one by then, nothing is written and it is asked again.
- **A password an offer replaces is kept for a while** (`replacePassword`): it is set aside before the login is written, and nothing is written where it was that password already. What is set aside is
  sealed with the key of the vault and goes along to a new one, all of it or none (`rotate`). The password of an offer lives in the one step that writes it.
- **What was typed and put back is no change**, and never goes over what another device has written there meanwhile.
- **Time is the clock's**, not a timer's: what waits to be saved is gone after its ten minutes, also when the machine slept through them.
- **An ended standing permission is told**, all of it or only the one-time code in it, also one this page had not known of: what the change replaced on the server
  is compared with what stands there afterwards (`Written.ended`), also when the answer to the change that ended it was lost.
- **What opens the vault is said**: the present password, a former one, or none, before a password is changed and after it. The rule for passwords holds wherever
  this browser has seen a vault, whatever the server says.
- **What another device took away stays away.** Every change of a login that exists carries the `accessRev` it was made from, so one made on an old state of its
  places or its standing permission is refused and put together with the new one: a field nobody touched here takes the server's value, one changed on both
  is asked about. A permission that a list shows as off is forgotten in `memory.ts` too. The gateway refuses, but it would have read the password by then: a change that
  sends a readable one reads the state first and does not send it for another one.
- **The server's word is not enough.** An answer of a wrong form is an error (`requests.ts`), its texts are never drawn, and a readable password for a standing permission,
  and the secret of the code, go out only where the person switched on exactly that in this browser, and only for a login with a website
  that can use it (`standingSite`: https, or this machine). The gateway refuses the others, but it would have read the password by then.
- **What is empty is left out** (`picked`): a login without a user name sends the password alone, or `{}` where the name alone is asked for, never `""`. The browser of the
  agent then keeps a name the page has filled in, or says `name_missing`. Every white space goes out of a one-time code.
- **A refusal says its reason.** `NO_FORM` brings the status of the card and gets its sentence; `BUSY` is somebody else answering, not a server that is silent. A refused code
  (`rejectedPurpose`) is not called a refused password.
- **What a web page cannot do.** The page itself comes from the server: one that has been taken over reads what is typed and copied here. The memory belongs to the exact address,
  so another port or `http` instead of `https` starts without it. The apps have neither limit.
- Guards: `web/test/vault-*.test.mjs`; `vault-flows.test.mjs` runs all of it against the real gateway.
