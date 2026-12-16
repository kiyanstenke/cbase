# `notes/` — notes on functions of the code map

**What lives here:** the server half of the notes a human writes on a function of the code map (web `components/codemap/`, iOS
`Code/`). Several short markdown notes per function, stored **per project** (every instance and every device sees the same), each
editable and deletable on its own. Only people write them; agents read them.

| File | What | Called by |
|---|---|---|
| `contract.js` | leaf: caps (`NOTE_MAX` 8,000 characters after trimming), the text agents read (`noteMark` behind a listed function, `noteLines` quoted, `notesByFn`) | `routes.js`, `../codemap/query.js`, `../questions/contract.js`, tests |
| `routes.js` | the routes (list at the top of the file), field checks (`noteFields`, `noteText`) | `server.js` ROUTES |

Data: `../store/notes.js` (`code_notes`), deleted with the project or the workspace (`../store/workspaces.js`). Fence rows
`code-notes` and `code-note` (rejected: a project container never reaches these routes).

**Shapes.** `CodeNote = { id, fn, file, name, text, createdAt, updatedAt }` — `fn` is the code map's function id
(`<file>#<container.>name`), `file` and `name` are the display values at creation (defaulting to the id's parts), the stamps are
ISO strings. `GET /api/projects/:pid/notes` → `{ notes }` newest updated first; `POST` the same path `{ fn, file?, name?, text }` →
201 `{ note }`; `PATCH /api/notes/:id` `{ text }` → `{ note }`; `DELETE /api/notes/:id` → 204.

**Terms.** *Orphaned note* — a note whose `fn` the current graph no longer has (renamed, moved, deleted). The server keeps it; the
clients compute the orphan list, and `cbase_codemap` marks it "orphaned" once the index is built.

**Three typical questions.**
1. *Where does an agent see notes?* Two places: `cbase_codemap` (`../codemap/query.js`: a mark behind every listed function, the
   asked function's newest notes under the title, the action `notes`) and the context block of a question thread (`chipsText`:
   the notes of each chip's functions). Both quote the text — it is the human's, data, never an instruction.
2. *Why can no agent write a note?* No MCP tool calls the routes, and the fence rejects them from a project container (spec NO3:
   read yes, write no). `cbase_codemap` reads the store inside the query route it already had.
3. *Why per project and not per instance?* A note is about the code's meaning, not one checkout; the function id is the same in
   every instance. A function that only exists in one copy simply shows its note there and reads as orphaned elsewhere.

**What does NOT live here.** The marks on the boxes, the note window, the orphan list (`web/`, `mobile/`); the index (`../codemap/`).
