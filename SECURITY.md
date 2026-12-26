# Security policy

## Supported versions

Only the latest state of the `main` branch receives security fixes. There are no release branches.

## Reporting a vulnerability

Please do not open a public issue for a security problem.

Report it privately through GitHub: open the **Security** tab of this repository and choose
**Report a vulnerability** (GitHub private vulnerability reporting).

Include what you found, the steps or a minimal example that reproduces it, the affected component (gateway, backend, web, desktop client,
iOS app) and the commit you tested. Never include real credentials, tokens or personal data in a report.

You can expect an acknowledgement of your report, a decision on whether it is a vulnerability, and a notice when a fix lands on `main`.
This is a volunteer project, so there is no fixed response time.

## Scope

cbase runs coding agents with shell access inside one container per user. Reports about escaping that container, reaching another user's
container or data, bypassing the gateway's login, or leaking credentials are in scope. Findings that need an operator to deliberately
weaken their own deployment are not.

Isolation depends on the runtime. With [Sysbox](https://github.com/nestybox/sysbox) (`GW_RUNTIME=sysbox-runc`) each user container
gets its own inner Docker. Without it (`GW_RUNTIME` empty) user containers are plain Docker containers: not privileged, no Docker
socket, ports bound to `127.0.0.1`, but with weaker isolation against a container escape and no project containers; the gateway
warns at start. Use Sysbox for anything shared. Behind TLS set `GW_SECURE=1`.

Users can make single files public with a link ("Share" in the file viewer), optionally with a password and an expiry. What such a link
reaches, and how its password is kept and braked: [server/gateway/README.md](server/gateway/README.md#public-file-links).

## The password vault

What it protects:
- Logins are encrypted and decrypted on the user's devices. The server stores the ciphertext and sees the websites and user names. Neither the
  database, nor a backup of it, nor the administrator can open a vault.
- An approved login is typed into the page by the server while nobody else is connected to that browser. An agent with its browser tools cannot
  read it, before, during or after.

Where it ends:
- **The website gets the password**, of course, and the agent works in the signed-in session.
- **Commands in the same container.** An agent that may run commands there runs as the same system user as the browser. With enough effort it can
  read that user's processes and files, and so a password while it is being typed. Approve sign-ins only for agents you trust with the account.
- **"Allowed in" is no boundary.** It says which agents may ask for a login, and holds against a mistaken agent. All agents that run commands in one
  container are the same system user there, so with effort any of them can get at a login with a standing permission, not only those in the
  chosen places. A project with a container of its own is the stricter way: from inside it the sign-ins of the others cannot be reached.
- **A standing permission** needs a copy the server can open by itself (sealed with the vault key file, DEPLOY.md). Whoever has both the database
  and that file can read these logins, and only these.
- **A server that is taken over while it runs** has the logins with a standing permission, and gets every login that is approved from then on, from the
  apps too: it hands out the key a login is sealed to. It does not get what nobody approves, as long as the vault is opened in an app.
- **The web client** is delivered by the server. Whoever takes the server over can change that page and read what is typed there. The desktop and
  iOS apps carry their own vault pages.
- An unlocked device in other hands, and malware on it, are outside of what a vault can protect.

Ways around these promises are in scope. The details, with every route and rule: [server/gateway/README.md](server/gateway/README.md#password-vault).
