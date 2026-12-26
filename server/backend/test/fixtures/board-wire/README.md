# board-wire — what web and iOS get of a board

Written by `node server/backend/test/fixtures/board-wire/write.mjs`, never by hand; the forms are in
`server/backend/electron/server/board/README.md`. One made-up board, written step by step into a real store.

- `board.json`: `board` (`GET …/board`), the same as `archived` (nothing can be written), `none` (a chat without a board), and the `event`.
- `entries.json`: `GET …/board/:e` for every entry, by its key. `b1` has a follower by its tag, `b3` a task with a report, `b4` waits for it, `b5` a question answered to an
  earlier wording of the entry and of a reply, with a deleted reply and two followers, one of them in the archive, `b6` for the person, with an open question, `b7` its author is gone, `b8` its assignee is in the archive, `b9` set free by
  the server, `b10` in the trash, `b11` brought back by a chat.
- `versions.json`: `GET …/board/:e/versions`. `trash.json`: `GET …/board/trash`.
- `answers.json`: `written`, what a writing route answers; `refusals`, `{ status, body }` one per code.
- `messages.json`: `name`, `parts` and `text`, the message a chat is woken with as the history keeps it.
- `reports.json`: the same for messages of the kind `report` that name entries of the board.

Guarded by `server/backend/test/board-wire.test.js`. A new case belongs into `write.mjs`, not into one test.
