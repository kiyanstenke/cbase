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
