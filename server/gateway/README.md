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
| `users.js` | users and sessions in the gateway's own SQLite database (scrypt passwords, only token hashes stored) |
| `resources.js`, `cbase-share.js` | RAM and CPU per user container as a computation; the server share of all user containers |
| `administration-contract.js` | the administration page's contract between gateway, web and iOS |
| `public-links.js` | public file links: one file of a chat for anyone with the address, optionally behind a password |
| `markdown-images.js` | which images a shared Markdown document draws — the only files next to it a link gives out; reads hostile text in one pass |
| `push.js` | iPhone notifications over APNs (the APNs key stays in the gateway, never in a user container). A request without an answer after 10 s drops the connection and is sent once more; what finally failed stands in the log and next to the device (`push-delivery.test.js`) |
| `build-info.js` | what `/gw/info` reports about the running build (`<root>/current/build.json`), and the copy of the API level |
| `gateway-harness.mjs`, `*.test.js` | the tests: the real gateway as a child process against a fake docker |

## Public file links

A signed-in user can share one file of a chat under `/s/<token>`, without a sign-in, until the link expires or is revoked. The page runs
in an opaque origin and always shows the current state: while it is open and visible it asks every 30 seconds, and when it comes back
into view, whether the file changed. Such a question never wakes a sleeping container.

With a password (set when creating the link or later; the address stays) every address of the link answers 401 without a word about the
file. The password is stored as a salted scrypt hash and never returned. The right one opens the link in that browser for 12 hours, at
most until the link ends; a changed or removed password and a revoked link end that at once. Ten wrong attempts within five minutes lock
an address, thirty over all addresses lock the link for addresses that have not opened it with this password before; a new password
starts the link's count anew (an address keeps its own). The owner's side is not affected. A protected link can be told from an unknown
one (401 instead of 404). The addresses of the page's pictures and media carry a key that expires with the visit: who gets such an
address can load that one link's file until then.

An older gateway does not know the password column and would serve protected links openly: revoke them before going back to one.

Tests: `node --test server/gateway/*.test.js`, or the whole gate with `./check` from the repository root.
