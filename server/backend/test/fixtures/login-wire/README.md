# login-wire — the sign-in card, one of every kind

What a client gets when an agent waits for a sign-in. The sheet with the rules is
`server/backend/electron/server/vault/wire.js`; `cases.json` holds made-up cards for the tests of web and iOS.
Written by `node server/backend/test/fixtures/login-wire/write.mjs`, never by hand.

- `role`, `event`: the history role, and the stream event without its card.
- `cases`: `name` and `card`, one per state and one per status, only in pairs the backend can write (`stateOf` in the sheet).
- `stories`: `name`, `rows` (history rows as `GET …/log` gives them, `text` is a card as JSON), `events` (the same as the stream
  gives them) and `cards` (what a client shows in the end, in this order). From `rows`, from `events`, and from the first half
  of one followed by all of the other, the client must arrive at the same `cards`.
- `routes`: the ways from a card.

Guarded by `server/backend/test/login-wire.test.js`. A new case belongs into `write.mjs`, not into one test.
