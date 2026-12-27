<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="web/public/cbase-lens.png">
    <img src="web/public/cbase-lens-ink.png" alt="cbase" width="96">
  </picture>
</p>

# cbase

**A self-hosted workbench for long-running coding agents.** Let Claude Code, Codex and OpenRouter models work for hours in an
isolated container of their own, and check in from the browser, a Mac app or your iPhone to read along, step in or approve.
Everyone brings their own provider subscription or API key; cbase runs on your server.

Why not just the CLI in a terminal? Because a run outlives your laptop lid: sessions keep going when you disconnect, every user
and every project gets its own container, approvals reach you on your phone, and the same agents can run on a schedule or in a
workflow while you do something else.

## What you get

- **Agents** — Claude Code and Codex through their official CLIs (pinned versions), OpenRouter models through a built-in engine.
  Subagents, skills, effort levels, slash commands, a message queue, approval cards and automatic context compaction.
- **Chats that work together** — an agent can start child chats, each at the provider, model and effort that suit its part, with a lasting
  role; they report back when they are done, blocked or have a question. All chats of such a tree and you share a board: tasks with
  prerequisites and somebody they belong to, pinned rules that reach every chat, decisions and questions. Chats of Claude, Codex and
  OpenRouter can be mixed in one tree.
- **A place to work** — workspaces with projects; a project can get its own container with its own Docker daemon. In the browser:
  a file explorer and editor with language services, terminals, a Git view with branches and diffs, and the agent's
  own browser to watch and take over; preview links through your own ngrok account. VS Code can attach through Remote Tunnels.
- **Logins** — a password vault per account, encrypted on your devices. Agents of every provider ask for a sign-in, you approve it, and cbase
  types it into the page; the agent never sees the password. Each login says in which workspaces and projects it may be used, and a project
  can have an account of its own. You use the same logins yourself in the streamed browser and in the Mac app's own. The Mac app also takes
  sign-ins and passwords over from Chrome, Edge and Brave. What this does not protect is said below, "Limits of the vault and the sign-ins".
- **Automation** — scheduled tasks (one chat per job, each run a message), graph and scripted workflows, and agent messages with
  which chats hand work to each other.
- **Clients** — the web UI, a macOS desktop app around it, and a native iOS app with push notifications. English and German.
- **Operation** — a gateway with user management, one long-lived container per user with its own limits, idle stop, and runs
  that resume after a restart.

## How it works

```
 browser · macOS app · iOS app
              │  HTTPS (TLS at your reverse proxy)
           gateway  ── users, sessions, containers, reverse proxy for HTTP and SSE
              │
   ┌──────────┴──────────┐
 user container A     user container B      one backend per user (Sysbox: its own inner Docker)
   │  agents, files, tools, the user's provider logins
   └─ project containers                  optional: one Docker daemon per project
```

- **One container per user.** The backend is single-tenant and runs unchanged inside it; multi-tenancy comes from the container
  boundary, not from a `user_id` on every query.
- **Own credentials.** Every user signs in to their providers inside their own container. cbase never shares or proxies a login.
- **Your own machines, if you want.** A chat can also work on a Mac you connect: the machine calls the server, and nothing may run there before you
  allowed it at the machine or with your iPhone. See [Working on your own machines](docs/machines.md).
- **One UI.** `web/` is the only source of the interface; the desktop app loads it from the gateway, the iOS app talks to the same API.

## Limits of the vault and the sign-ins

The vault keeps passwords from agents and from whoever reads the server's disk. A browser that is signed in is another matter:

- **Programs in a project container** run as the same user as the browser there. They can read the cookies of that place and, with access to
  the running browser, also plant some. A sign-in taken over from your Mac into a workspace reaches every project of it but those that have
  that website to themselves.
- **An agent with a shell in the backend's container** (a chat without a project container) is practically its administrator. It can read the
  kept cookies, see for which websites a project has logins, and fetch an offer to save a login or make one up. With a login that may be used
  without asking, it could get at the password.
- **What you type into the streamed browser** goes through the server's memory, also when you save it as a login afterwards.
- **A project with a login of its own**, or with a website imported for it, keeps everything its browsers change to itself, whatever website
  it is. So a new sign-in in such a project counts for this project only, and a website that renews its sign-in there may ask for it again
  in the workspace. The other way round it starts with the workspace's sign-ins, but a website that keeps its sign-in in Local Storage and not
  in a cookie may ask for it in the project all the same. What a `claude` you start by hand signs in to, also in a project's folder, stays in
  its own browser profile and reaches no browser of cbase. A project without one shares its sign-ins with the workspace. If you sign in there
  by hand and want the login for that project alone, save it for the project within 15 minutes: after that the sign-in is shared.
- **Changing where a login may be used** costs a sign-in: a project that gets a login of its own signs in to that website anew, and so does the
  workspace when a project's login is extended to it.
- **"Remove"** at a website you took over does not reach copies a program has already made, and does not sign you out there. Do that on the
  website itself.
- **A gateway somebody has taken over** can hand out keys of its own and read what is typed or approved from then on.

## Status

cbase is pre-1.0. The author uses it daily on one self-hosted server; there are no stability guarantees yet, and
`main` is the only supported branch. The provider CLIs are pinned and moved deliberately. Parts are macOS-only: the desktop app,
the iOS build and the macOS test suite.

## Requirements

- **Server:** Linux x86_64 with Docker. [Sysbox](https://github.com/nestybox/sysbox) is recommended: it gives every user container
  its own inner Docker without `--privileged`. Without it (`GW_RUNTIME` empty) the gateway runs plain Docker containers: not
  privileged, no Docker socket, ports bound to `127.0.0.1`, but weaker isolation against a container escape and no project
  containers. The gateway warns at start. Use Sysbox for anything shared.
- The OS user running the gateway must be able to run `docker`.
- **Node.js 22** (22.13 or later in the 22.x line; `node:sqlite`) for the gateway and the tools (the backend image brings its own).
- **Clients:** any current browser; the desktop app needs macOS, the iOS app Xcode 26 or newer.
- **Providers:** each user needs their own Claude and/or ChatGPT/Codex subscription, or API keys (OpenRouter). Several accounts of one
  provider can be connected and one chosen per workspace.

## Quick start

```sh
git clone https://github.com/kiyanstenke/cbase.git && cd cbase
server/backend/build.sh                     # build the backend image (once, and after changes; the first build takes minutes)
(cd web && npm ci && npm run build)         # build the UI; the gateway serves web/out

GW_RUNTIME=sysbox-runc node server/gateway/index.js   # with Sysbox (check: docker info | grep -i sysbox)
node server/gateway/index.js                          # or without Sysbox (no project containers)
```

If you build with `CBASE_IMAGE=<name>`, start the gateway with `GW_IMAGE=<name>` (default for both: `cbase-backend`), or creating
a user's container fails.

The gateway listens on `127.0.0.1:7719`. Its log prints a **setup token** (also stored in `<GW_DATA>/setup-token`,
by default `server/gateway/data/setup-token`, unless you set `GW_SETUP_TOKEN`).

1. Open `http://localhost:7719`, enter the setup token and create the admin account. (Not `127.0.0.1`: the password vault needs a host name,
   and https from any other machine — [DEPLOY.md](DEPLOY.md#the-address-of-the-web-page).)
2. Under **Settings → Providers**, sign in to Claude or Codex, or add an OpenRouter key. The Codex browser sign-in works from the
   macOS desktop app; from a browser or iPhone run `codex login --device-auth` in a cbase terminal.
3. Create a workspace, add a project, start a chat.
4. Add more users under **Settings → Admin**; a user's first request starts their container.

Desktop app: `(cd client && npm ci && npm start)` — it asks for the gateway address. iOS: open `mobile/CbaseMobile.xcodeproj` in
Xcode, set your team and run; if Xcode reports the bundle ID as taken, use your own and set `GW_APNS_TOPIC` to it for push
([mobile/README.md](mobile/README.md)). Installing the backend's own dependencies on the host (`server/backend`, `npm ci`) is only
needed for development and the tests — see [CONTRIBUTING.md](CONTRIBUTING.md).

Project containers need the project-box image inside each user container. `./deploy server` distributes it (see
[DEPLOY.md](DEPLOY.md)); with the manual start, load the image `build.sh` built into a running user container yourself:

```sh
docker save cbase-projectbox:hand | docker exec -i cbase-u-<id> docker load
docker exec cbase-u-<id> docker tag cbase-projectbox:hand cbase-projectbox:latest
```

Without it, projects run inside the user container.

## Running it for real

Put the gateway behind a TLS reverse proxy (Caddy, nginx, Traefik) and start it with `GW_SECURE=1` (required behind TLS: `Secure`
session cookie, http redirected to https, HSTS; the gateway warns at start while it is unset). Keep `GW_HOST=127.0.0.1` when the
proxy runs on the same host; use `0.0.0.0` only for a proxy elsewhere and list that proxy in `GW_TRUSTED_PROXYS`. The proxy passes
`Host` and `X-Forwarded-Proto` on (nginx: `proxy_set_header Host $host;` and `proxy_set_header X-Forwarded-Proto $scheme;`; Caddy,
Traefik and Cloudflare do it by themselves; a proxy that itself stands behind another TLS proxy must pass the outer one's
`X-Forwarded-Proto` on instead of its own `http`, or every page redirects to itself forever — see
[server/README.md](server/README.md)) and must overwrite `CF-Connecting-IP` with the client address (Caddy `header_up
CF-Connecting-IP {remote_host}`, nginx `proxy_set_header CF-Connecting-IP $remote_addr;`) — the login brake counts failures per
that address.
`./deploy` builds, checks and rolls out web, backend and desktop app to a server over SSH — [DEPLOY.md](DEPLOY.md). Every gateway
setting (`GW_*`) and the server layout: [server/README.md](server/README.md).

## Security

Agents run shell commands with full rights inside their user's container — that is the point, and it is also the boundary. Use
Sysbox (without it, containers are plain Docker containers with weaker isolation), give each container sensible limits, and keep the
host's Docker socket away from anything else: the gateway's Docker access is root-equivalent on the host. Report vulnerabilities as
described in [SECURITY.md](SECURITY.md).

An agent that works outside a project container can reach the cbase server of its user from its shell, and the server cannot tell it from
that user. What the board of a chat tree marks as your own words is therefore safe from a mix-up, not from an agent set on faking it; an
agent inside a project container cannot write there in your name.

## Provider terms

cbase ships no model access and proxies no login. Each user signs in inside their own container with the providers' official
tools or an API key, and each user is responsible for following their provider's terms. Consumer subscriptions are licensed to
the person who holds them; whether a provider allows using one through a self-hosted tool like this is for the provider to decide.
Whether several subscriptions may be used side by side is decided by the provider's terms.
For shared, team or commercial use, use API keys.

Images built from `server/backend/Dockerfile` install the Claude Code CLI (proprietary, Anthropic's terms apply) and the Codex CLI
(Apache-2.0), and download Microsoft's VS Code CLI (Microsoft Software License Terms, <https://aka.ms/vscode-server-license>; the
VS Code tunnel asks each user to accept them once). Such images are for your own use: do not push them to a public registry.

## Documentation

| | |
|---|---|
| [server/README.md](server/README.md) | gateway, user containers, settings, provider sign-in |
| [DEPLOY.md](DEPLOY.md) | the deploy tool: building, checking and rolling out to a server |
| [DESIGN.md](DESIGN.md) | the interface: colour roles, building blocks, the iOS kit |
| [AGENTS.md](AGENTS.md) | for coding agents (and their people): how the system is built, the rules and the traps |
| [tools/check/README.md](tools/check/README.md) | the gate and every guard in it |
| [docs/](docs/) | the project's GitHub Pages site: [privacy policy](https://kiyanstenke.github.io/cbase/privacy/) and [support](https://kiyanstenke.github.io/cbase/support/) of the iOS app, [working on your own machines](docs/machines.md), [getting work back from a deleted copy](docs/deleted-copies.md) |

## Contributing

`./check` is the gate for the whole tree; `./check --quick` runs everything but the test suites in seconds. Setup, the full gate
and how to send a change: [CONTRIBUTING.md](CONTRIBUTING.md). Conduct: [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).

## Licence and trademarks

cbase is free software under the GNU Affero General Public License, version 3 (AGPL-3.0-only) — [LICENSE](LICENSE),
[NOTICE](NOTICE). You may use, change and run it, also commercially; if you offer a modified version to users over a network, you
must give them its source code (section 13) — build the UI with `NEXT_PUBLIC_SOURCE_URL=<your repository>` so that **Settings →
Third-Party Notices** points your users at your source, not at this repository. Third-party notices are in
[web/public/THIRD_PARTY_NOTICES.txt](web/public/THIRD_PARTY_NOTICES.txt). cbase is not affiliated with or endorsed by Anthropic,
OpenAI, Microsoft or any other provider it works with; their names describe compatibility. See [TRADEMARKS.md](TRADEMARKS.md).
