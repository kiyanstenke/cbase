# cbase server — gateway + per-user backend

The server makes cbase multi-tenant **without** rewriting the backend: every user gets their own Docker container in which the
backend (`server/backend/`) runs single-tenant. The gateway in front handles login, user management, container lifecycle and
proxying.

```
Client ──HTTPS/SSE──▶ Gateway (gateway/)      ──▶ container user A (backend/ image, volume A)
                       · cbase login (cookie)  ──▶ container user B (…, volume B)
                       · user administration (admin)
                       · serves the web UI (web/out)
                       · proxies /api/* to the container (incl. SSE/terminals)
                       · idle stop (optional)
```

## Components

### `backend/` — image of the per-user backend
- `Dockerfile`: `node:22-bookworm-slim` + git/ripgrep/compilers + the **claude and codex CLIs** (npm -g, pinned) + backend code.
  Runs as user `agent`; `$HOME=/home/agent` is the persistent volume (SQLite DB, workspaces, `~/.claude`, `~/.codex`).
- `headless.js`: starts `startServer` from `server/backend/electron/server` without Electron. The image sets `CBASE_HOST=0.0.0.0`; data lives under `/home/agent/cbase`. Optional:
  `CBASE_UI_LANG=de` makes German the default language until a client reports its own (English otherwise).
- `build.sh`: stages a lean build context (copies `server/backend/electron`) and builds the images `cbase-backend` (override
  with `CBASE_IMAGE`) and `cbase-projectbox`.

```bash
server/backend/build.sh
```

### `gateway/` — control plane (no external dependencies)
- `index.js` — HTTP server: `/gw/*` (auth, admin, environment), static web UI, `/api/*` proxy.
- `users.js`, `sign-in.js` — users and sessions (node:sqlite, scrypt, token hashes); signing in with a proof derived from the password,
  and with the password itself for apps before 0.16.
- `vault-*.js` — the password vault: ciphertexts of the users' logins, and the one sealed value a sign-in in a container gets. Contract,
  routes, codes, limits and what it does not protect from: [gateway/README.md](gateway/README.md), "Password vault".
- `machines.js`, `machine-routes.js` — the users' connected machines: pairing, wishes and signatures for permissions, the stop, and their channel into
  the user's container. Who decides what: [gateway/README.md](gateway/README.md), "Connected machines".
- `containers.js` — Docker CLI: create/start/stop one container per user (`cbase-u-<id>`, volume `cbase-u-<id>-home`, dynamic
  host port on 127.0.0.1), health wait, single flight. The wait follows the container's name: when a deploy swaps the container
  meanwhile, the request goes to the successor. A container that runs without answering is never removed for that at once — the
  request gets a 503 and the next one waits on. What docker reports stays in the log; a client gets a neutral 502.
  The administration's stop (like a lock or a deletion) ends requests that are still waiting with a 503; only a later one starts the
  container again.
- `proxy.js` — streaming proxy (SSE-safe; counts open streams for the idle reaper). A response the backend breaks off ends the
  client's connection as broken, an event stream ends cleanly so the client reconnects.
- `resources.js` — the pure computations of the administration: required keys of the bodies, `docker run` / `docker update`
  arguments, back-computation from `docker inspect`, response shapes, `resources-desired.json`. The numbers themselves (levels,
  shares, minimum RAM, buffer, reserve) live ONCE in `administration-contract.js` — the seam to web and iOS, a sheet without imports.
- `cbase-share.js` — consumption from the cgroups (host share for `/gw/host`, per container for the administration on request).
- `push.js` — per-user event stream and APNs delivery; `outerShell.js` — login brake and error policy of the gateway's outer
  skin.
- The administration (admins only) is **Settings → Admin** in web and iOS; `GET /gw/admin` redirects there
  (`/?settings=administration`).

```bash
cd web && npm run build          # build the web UI once (the gateway serves web/out)
node server/gateway/index.js     # start the gateway
```

On first call the UI asks for the **initial setup** (admin account). It needs the **setup token** the gateway prints in its log at
start and stores in `GW_DATA/setup-token`, by default `server/gateway/data/setup-token` (or the value of `GW_SETUP_TOKEN`, then no file is written); without it nobody can claim the first admin account, and
the file is removed once the admin exists (`gateway/setup-token.js`). After that the admin creates users under
**Settings → Admin**. A user's first API access provisions their container automatically (seconds), with the limits
stored for that user.

### Administration: users and resources per container

Routes (all behind the admin check, otherwise 403; fields and required keys in `gateway/administration-contract.js`):

| Route | Effect |
|---|---|
| `GET /gw/admin/administration` | `{ server, user }`: threads, RAM, reserve, sum of RAM limits; per user role, lock, resources, `actual` (from `docker inspect` and `cpu.weight`), `consumption` (cgroups), container state. Docker silent ⇒ 502 (never "missing"). |
| `POST /gw/admin/users` | create (`username`, `password`, `role` — all required; `proof`, `salt`, `iterations` in place of `password` from a client that sends none; from a readable one the gateway derives them itself, the vault then asks for an own password first); resources = the unit's template |
| `PATCH /gw/admin/users/:id` | EXACTLY one of `role` / `locked`; demoting or locking the last active admin, or locking yourself ⇒ 400; unlocking an account its owner deleted ⇒ 409 |
| `POST /gw/admin/users/:id/password` | set the password (`password`, or `proof`, `salt`, `iterations`). It ends every session, is provisional until the user chooses an own one, takes back every standing permission of the user's vault and does not open the vault |
| `PUT /gw/admin/users/:id/resources` | `ramGiB`, `cpuPrio`, `cpuMax` (all required, `null` = no hard limit): stored first, then applied with `docker update <id>` (swap = 2 × RAM; "no limit" = `--cpus <threads>`). RAM below consumption + 512 MiB of a running container ⇒ 409 with `consumptionBytes`; 409 during teardown; stored but not applied ⇒ 502. |
| `POST /gw/admin/users/:id/start` · `restart` · `stop` | container actions; locked or being torn down ⇒ 409 |
| `DELETE /gw/admin/users/:id[?purge=1]` | lock, tear down, then delete; your own account ⇒ 400 (that is the route below) |

Every signed-in user can delete their OWN account (Settings → Environment in the web, Profile → Account in iOS; App Store guideline
5.1.1(v)): `POST /gw/account/delete` with exactly `{ password }` or `{ proof }` (the current password, through the same brake as the login; wrong ⇒ 403,
nothing locked, `code: "PASSWORD"`; for a readable password a sentence without a code, which the apps before 0.16 show as it is). The last active admin while other users exist ⇒ 409 (`code: "LAST_ADMIN"`); the clients show
their own translated sentence per code (`ACCOUNT_DELETE_CODES`), the server's English `error` only for a code they do not know.
Otherwise the row is marked (`erase_requested_at`) and locked, the session ends, the answer is 202 — and the teardown (container and
both volumes, the same path as the admin's delete) runs in the background. A marked row cannot be unlocked; if its teardown fails,
the gateway retries it at every start and every tick (`GW_TICK_MS`, one minute), warning at most once an hour per account. When the
last user is gone, the gateway is back in setup state with a new setup token in its log.

The values live in `gateway.db` (table `container_resources`). If a user has no row (existing state), the gateway reads the limits
of their container from `docker inspect` at start and adopts them — the container itself does not change; without a container the
template applies. At every start and every change the gateway atomically writes `GW_DATA/resources-desired.json`
(`{ <userId>: { memory, nanoCpus, cpuShares } }`), against which the deploy tool compares each container.

## Configuration (env)

| Variable | Default | Meaning |
|---|---|---|
| `GW_PORT` | `7719` | gateway port |
| `GW_HOST` | `127.0.0.1` | bind address; keep `127.0.0.1` when the TLS proxy runs on the same host, `0.0.0.0` only for a proxy elsewhere (list it in `GW_TRUSTED_PROXYS`) |
| `GW_DATA` | `gateway/data` | gateway DB (users, sessions, password vaults) |
| `GW_VAULT_KEY_FILE` | `<GW_DATA>/../secrets/vault-key` | the key that seals what the server itself can hand out of a password vault; created with the first vault, refused inside `GW_DATA`. Back it up separately from `GW_DATA` ([DEPLOY.md](../DEPLOY.md), "The vault key") |
| `GW_WEB_DIR` | `../../web/out` | built web UI |
| `GW_BUILD_FILE` | `../current/build.json` (next to the gateway folder) | the build stamp `/gw/info` reports (written by the deploy into every release); missing ⇒ build `unknown` |
| `GW_MACHINE_PACKAGES` | `../machine-packages` (next to the gateway folder) | the packages of the service for connected machines and their installer (`gateway/README.md`, "Connected machines") |
| `GW_IMAGE` | `cbase-backend` | backend image |
| `GW_IDLE_STOP_MIN` | `0` (off) | stop a container after X min without activity/streams (the volume stays) |
| `GW_CONTAINER_MEM` / `GW_CONTAINER_CPUS` | — | only the **template** for new users and for existing users without a container; what applies is stored per user in `gateway.db` (`CPUS` is a HARD limit) |
| `GW_CONTAINER_CPU_SHARES` | — | template of the weight under contention (`--cpu-shares`), rounded to the nearest level (1287 = "low" = cpu.weight 50). Only counts against siblings in system.slice; the conversion depends on the runtime (`CPU_PRIO_SHARES` in `administration-contract.js`) |
| `GW_SECURE` | — | `1` = TLS stands in front: Secure flag on session cookies, and by the proxy's `X-Forwarded-Proto` a page asked for over `http` is redirected to `https` (308; anything but GET/HEAD is refused) and `https` answers carry HSTS (one year, this host only). A request without that header (health check on the host) stays as it is |
| `GW_PUBLIC_ORIGIN` | — (the `Host` header) | the public address, e.g. `https://cbase.example.com`; only needed when the proxy does not pass the public `Host` on — the origin check compares against it and the https redirect goes there |
| `GW_SETUP_TOKEN` | — (random, in `GW_DATA/setup-token`) | the token the first-time setup asks for; only needed while no user exists |
| `GW_TRUSTED_PROXYS` | — (loopback only) | comma list of further addresses whose `CF-Connecting-IP` counts as the real client address (login brake) and whose `X-Forwarded-Proto` is believed (`GW_SECURE`); only needed if cloudflared does not connect over loopback |
| `GW_USER_QUOTA_GB` | `0` (none) | optional storage quota shown for the own environment |
| `GW_CGROUP_ROOT` | — | cgroup root override for the consumption meter (tests) |
| `GW_TICK_MS` | `60000` | period of the gateway's minute tick (retry of pending account deletions, event streams of the running containers, schedule wakeup); tests set it short or very long |
| `GW_PROJECT_STOP_CAP_MS` | derived | cap for the exec that stops project containers before a backend is removed (tests set it small) |
| `GW_START_REPLACE_MS` | 60 s | a container the daemon refuses to start is replaced (its volumes stay) after three refusals in a row over at least this time, and only if a new one can be created |
| `GW_HEALTH_GRACE_MS` / `GW_HEALTH_START_MS` | 30 s / 90 s | how long a request waits for a running / a just started backend before it gets a 503 (tests set them small) |
| `GW_PUSH_SILENCE_MS` / `GW_PUSH_GAP_MS` / `GW_PUSH_SHORT_MS` | 90 s / 2 s / 1 s | idle deadline, reason gap and "too short stream" threshold of the event stream |
| `GW_APNS_TEAM_ID` | — | Apple team ID for native iPhone notifications |
| `GW_APNS_TOPIC` | `dev.cbase.mobile` | APNs topic / bundle ID |
| `GW_APNS_KEY_ID` / `GW_APNS_KEY_PATH` | — | key ID and `.p8` secret for sandbox and production |
| `GW_APNS_SANDBOX_KEY_ID` / `GW_APNS_SANDBOX_KEY_PATH` | shared key | optional override for Xcode development builds |
| `GW_APNS_PRODUCTION_KEY_ID` / `GW_APNS_PRODUCTION_KEY_PATH` | shared key | optional override for TestFlight / App Store |

A normal APNs signing key serves both environments; the separate variables are only for deliberately environment-restricted
keys. Key files belong to the gateway as a host/orchestrator secret, never in the image or the user containers. The app registers
tokens authenticated under `/gw/push/devices/current`; the gateway ties them to the logged-in user and removes tokens APNs
rejects or reports expired.

**Outer skin of the gateway** (`gateway/outerShell.js`, guard `gateway/index.test.js`):

- **Login brake:** only failures count, per connection (IPv4 address, for IPv6 the /64; 10 in 5 min) and per user name (30 in
  5 min — a connection from which the name logged in successfully in the last 30 days is exempt; remembered in `gateway.db`, table
  `login_proven`, so it survives a restart). Password checking (scrypt) runs asynchronously, at most two at a time — beyond that
  429 at once.
- **Origin check:** before `/gw/*`, `/api/*` and every WebSocket upgrade the gateway refuses requests of another web page (403
  `ORIGIN`): `Sec-Fetch-Site` must be `same-origin` or `none`; where the browser sends none, `Origin` must be the gateway's own
  address. Requests with neither header (iOS app, desktop tunnel, curl) are not affected, nor are public file links. A link on
  another page to a `/api/…` address therefore answers 403; opened from the address bar it works.
- **Signing out** closes the event streams and tunnels of that session; the user's other devices keep theirs. A tunnel ticket
  belongs to the session that fetched it.
- **No delivery token any more:** `/gw/ingest-tokens` is gone, the table `ingest_tokens` is dropped at start, and `/api/ingest/*`
  is a path like any other — 401 without a session, without waking a backend.
- **Deleting a user** locks first (sessions, login, container start), then tears down; the user disappears only when the container
  (and with `purge` both volumes) is really gone — otherwise 500, the user stays locked ("deletion incomplete" in the
  administration) and the deletion can be repeated.
- **Event stream per user** (`gateway/push.js`): one event at most 1 MiB, a per-minute budget, an idle deadline; catching up on
  missed notifications takes at most 200 notes per response (the backend's ring buffer holds 100) and writes the cursor once. A
  violation — also a stream the backend closes after less than a second — doubles the reconnect gap up to 5 min.

## Provider auth (own subscription per user)

Each user signs in to their LLM providers **inside their own container**, under **Settings → Providers**:
- **Claude:** the sign-in runs `claude auth login` in a login console in the UI (credentials in the container's `~/.claude`).
- **Codex:** the sign-in runs `codex login`, whose browser callback goes to `localhost:1455`. Only the macOS desktop app catches it
  there and relays it through the gateway to the backend (`/api/codex-oauth/*`), so sign in from the desktop app. From a browser or
  the iOS app, open a terminal in cbase and run `codex login --device-auth` instead (device-code flow, no callback). The backend
  also honours `CBASE_CODEX_DEVICE_AUTH=1`, but the gateway does not pass container variables through, so it only helps when you
  build it into the image or start the backend yourself.
- **OpenRouter:** an API key in the same settings page — it lives in the user's container database.

**Several accounts.** Each provider can have further accounts beside the first; a workspace chooses one per provider in its settings. The first
login stays where it always was, a further one lies in `~/.claude-login/<id>` or `~/.codex-login/<id>`. These folders are mounted in every project
container, so an agent there can read all of them: the choice says which account is used, it does not separate them. VS Code windows and services keep the
first account. Without the desktop app a further Codex account signs in with **Use a code instead** in its sign-in window: no
callback, the code is entered on the provider's page. An older release ignores the further accounts and
runs every workspace on the first one; they are there again after the next update.

Which of these a provider permits for a self-hosted, multi-user tool is the provider's decision; see "Provider terms" in the root README.

## Security / limits

- Isolation = container boundary: bash and agents only see their own `/home/agent`.
- The gateway binds container ports on `127.0.0.1` only; outward, only the gateway speaks.
- TLS is the job of an upstream reverse proxy (Caddy/nginx/Traefik) or tunnel — then set `GW_SECURE=1` and let the proxy pass
  `Host` and `X-Forwarded-Proto` on (Caddy, Traefik and Cloudflare do; nginx `proxy_set_header Host $host;` and
  `proxy_set_header X-Forwarded-Proto $scheme;`). The gateway takes the client address
  for its login brake from `CF-Connecting-IP`, so the proxy must overwrite that header with the real client address (Caddy
  `header_up CF-Connecting-IP {remote_host}`, nginx `proxy_set_header CF-Connecting-IP $remote_addr;`); passed through unchanged,
  a client can choose its own address.
- Two proxies in a row (TLS ends at the outer one, the inner one is reached over http): the inner one must pass the outer one's
  `X-Forwarded-Proto` and `CF-Connecting-IP` on unchanged. With its own `$scheme` it reports `http` for every request, and with
  `GW_SECURE=1` every page redirects to itself forever. nginx: `proxy_set_header X-Forwarded-Proto $http_x_forwarded_proto;` and
  `proxy_set_header CF-Connecting-IP $http_cf_connecting_ip;`; Caddy: name the outer proxy in `trusted_proxies`; Traefik: in
  `forwardedHeaders.trustedIPs` of the entry point. The inner proxy must then be reachable for the outer one only.
- The gateway's `docker` access is root-equivalent on the host; operate it accordingly.
