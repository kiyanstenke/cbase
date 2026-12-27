# `machine/native/darwin/` — the starter of macOS

What Node cannot do on a Mac, in Swift, without packages. `starter/` becomes `cbase-machine` in `cbase Machine.app`, `processes/` the helper beside it,
`check/` is only for the tests. Built, signed and packed by `node tools/deploy/deploy.mjs machine` (DEPLOY.md).

| File | What |
|---|---|
| `starter/main.swift` | `run`: starts the service, starts it again, passes the end on. `native <verb>`: one question of the service. Everything else: the commands |
| `starter/Supervisor.swift` | when a version counts as broken (not one that had greeted its server: `up`), the way back, and what a signal does while no service runs; no system calls beyond files, so `check/` can try it |
| `starter/Native.swift` | the key in the Secure Enclave, Touch ID, notices, the trash, the signature of a package, the autostart |
| `processes/main.swift` | the coalition of every process |
| `check/loop/Native.swift` | in the place of `starter/Native.swift` for a test: with it the loop of `run` is started for real, and asks neither the system nor a person |

- The other side of `native` is `machine/platform/darwin/starter.js`; the dummy for the tests is `machine/test/fake-starter.mjs`. A new verb stands in all three
  (guard: `machine/test/native.test.mjs`).
- The starter is an app of its own because macOS binds folders, the local network, notices and the key to a signed app. The service is its child and inherits that.
- It never gets a flag that skips a question. A key without a Secure Enclave is refused, not replaced.
- The tests compile it and never start it as it is: starting would ask the system and the person.

Not tried yet on a signed build, and so not relied on elsewhere: whether the permissions of macOS stay after an update, whether the coalition stays when launchd starts it
again, whether the key signs while the screen is locked.
