# `components/codemap/` — the code map of a coding chat

The view `codemap` from the + menu of the chat's tab bar (`lib/chat-tabs.ts` `CODEMAP`), bound to the chat's instance like the
Explorer. Folders and files as boxes with their functions, arrows from callers (left) to callees (right); a double-click enters a box
or opens a function's flow diagram. The server builds the index from the language servers the editor already runs
(`server/backend/electron/server/codemap/`); this folder only draws it.

## Questions this folder answers

1. **Where does the data come from?** `codemapData.ts` (`useCodemapData`) carries out the pure rules of `lib/codemap-sync.ts`:
   `status` every 3 s while the view is visible and on screen, `graph` for every new `version` (also while "unavailable"), the
   layout local until a `get` succeeded and then written as debounced, merged `patch`es (null deletes; flushed on unmount), the
   status line's sentences per reason code and language. Paths and shapes: `lib/api/codemap.ts` (contract version 2, one file).
2. **Where is the logic?** Not here: `lib/codemap.ts` (one level, filters, "unused?", search, focus, glow keys),
   `lib/codemap-layout.ts` (layered layout and arrow geometry), `lib/codemap-flow.ts` (Lezer → flow model). Guards
   `web/test/codemap.test.mjs`, `web/test/codemap-flow.test.mjs`.
3. **How do the map and the editor reach each other?** "Open in code" calls `ChatTabsState.openAt` (a file tab at a position; the
   target's CodePane carries out `controlled.jump`). "Show on Code Map" in the editor's context menu (`components/code/codemap-command.ts`,
   only in a chat's code area) sends `CODEMAP_FOCUS_EVENT`; the chat with the same target opens the view with `mapFocus`.
4. **What do the lists show?** Left over the map, one at a time. "What depends on this?" (the selection bar, for a function, file
   or folder): `impactOf` walks every caller over calls, callbacks, HTTP bridges and constructions, over the whole project (only
   "Tests" applies), with the count per depth and the entry points reached (entries, routes, roots), each with its chain; `impactLit`
   lights it on the level in front instead of the selection's own path (in the files view through `LevelView.anchors`, so an arrow
   between two lit boxes that is no link stays dark); a click on empty map or Escape puts it out. "Unused: n" in the status line
   lists `unusedList` per file; a row focuses its function (`focusOn`). "Agent changes: n" (map setting "Show agent changes", on by
   default): the stage derives the files this chat's write tools wrote from the history (`lib/chat-tabs.ts` `writtenFiles`,
   `relativeToRoot`, with the bubble index) and hands them in as `agentWrites`; `agentMarks` marks, in each written file, the
   functions the graph marks as changed, or the file itself. A pen on a row, block, file or folder box (and a list entry) goes back
   to the chat at the latest place: the stage brings the chat tab to the front and `showBubble` (`chat/chatRowsJump.ts`) scrolls to
   that bubble and highlights it.

5. **How do I ask about the code?** (spec "Fragen zur Codekarte", FK1–FK16) A question thread is a chat of its own kind on the server,
   per project, bound to the instance the map showed at the first question. Collapsed, a slim field at the bottom centre ("Ask about
   the code…", ⌘L; typing suggests old threads, Enter asks anew); open, a right column that shares the flow sheet's place as the tab
   "Flow | Questions" (never a second panel): model and effort (the shared pickers; the choice is kept per user for new threads, a
   thread keeps its own), the instance, the thread list (search, pin, rename, archive, delete only from the archive), the open
   thread and the field. Context comes as chips: the selection (or the opened level) by itself, more boxes or rows by ⌥-click or the
   context menu's "Add to question", the open flow as one chip. Answers link `path:LINE` and backticked names (`refParts`): hover
   lights the box through the map's glow, a click focuses it, ⌘-click opens the place in the code tab. "Take into the chat" puts the
   question, the answer's key point and the context into this chat's composer as a draft. A function with threads carries a grey
   speech bubble with the count; a click opens the questions filtered to it. Paths and shapes: `lib/api/questions.ts`; the pure
   rules (chips, references, suggestions, hand-over, warm-up gate): `lib/codemap-questions.ts`; the data: `questionsData.ts`
   (answers are read again every 800 ms while one runs; the field warms the agent on focus, at most once a minute). Guard
   `web/test/codemap-questions.test.mjs`.
6. **How do notes on a function work?** (spec "Notizen an Funktionen der Codekarte", NO1/NO2) Short Markdown notes per function,
   kept per project on the server (`lib/api/notes.ts`, data `notesData.ts`, pure rules `lib/codemap-notes.ts`). The context menu's
   "Add note" or "Notes" in the selection's head over the question field opens a small window beside the box or over the field
   (`CodemapNotes.tsx` `NoteWindow`: newest first, edit and delete per note, ⌘Enter saves, Escape closes). A function with notes
   carries a grey note mark with the count beside the speech bubble; the hover card shows the newest note's first line. Notes whose
   function left the graph stay and are listed under "Orphaned notes: n" in the status line. Guard `web/test/codemap-notes.test.mjs`.

## Map

| File | What |
|---|---|
| `CodemapView.tsx` | The view: head (breadcrumbs, search ⌘F, toggles Tests · External code · Changed only, "Go to open file", "Reset layout"), map or flow, the lists (impact, unused, agent changes; question 4), status line (progress, "Index paused, agent working", unavailable reason, the list counts). Opens at the stored last level, the first time at the root. |
| `CodemapCanvas.tsx` | One level: boxes and blocks, SVG arrows (bundled with a count below 55 % zoom, per function row above), pan (wheel, dragging the background), zoom (⌘/Ctrl + wheel, trackpad pinch), dragging boxes (stored), click = highlight + bar with file:line and "Open in code", hover card, glow of changed blocks; hovering a box (nothing selected) fades the arrows it does not touch and pales the boxes they do not reach; an arrow that skips columns passes through the gaps between the boxes (`routeThrough`), arrows through the same gap share it. A double-click on a folder or file box zooms toward it for 250 ms (the rest fading) before its level opens; a new level fades in, growing after going down, shrinking after going up (`levelStep`; none with reduced motion). Meaning by form: a function with many callers (`hotspots`) shows its caller count and warms its file's header, entry points (`entryMarks`: routes and what an entry starts) carry an accent edge and their file a mark, a function that serves an HTTP endpoint carries its label (`endpointsOf`, on the row and as the block's second line; in the entry-points view the endpoint is no box of its own), test files are muted and labelled. Bottom right: the zoom bar (−, zoom in %, +, fit) and the minimap (every box as a rect, the pane as a frame; a press or drag in it moves the pane; the map setting "Show the minimap" hides it). The selection bar carries "What depends on this?"; the agent's pen marks what this chat's agent changed (a click goes to the chat). Big projects: only boxes and arrows in the pane (plus a margin, snapped to a grid so a pan within a cell redraws no arrow) are drawn, and below 40 % zoom a file box drops its rows for its function count. |
| `CodemapFlow.tsx` | The flow diagram of one function: steps top-down, linked calls double-clickable (breadcrumbs Map › file › fnA › fnB), the code on the right (collapsible), step ↔ lines marked both ways. |
| `codemapData.ts` | The data hook (see above). |
| `CodemapQuestions.tsx` | The questions' field (collapsed) and column (open): head with model, effort and instance, thread list, thread, chips (question 5). |
| `questionsData.ts` | The questions' data hook: threads, turns while an answer runs, marks per function, prefs, warm-up. |
| `CodemapNotes.tsx` | The note window of one function and the list of orphaned notes (question 6). |
| `notesData.ts` | The notes' data hook: all notes of the project, per function, counts; add, edit, delete reload them. |

Checked by hand in a real browser (not in the gate): pan/zoom feel, dragging, the hover card's position.
