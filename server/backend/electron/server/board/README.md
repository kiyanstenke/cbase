# `board/` — the board of a tree of chats

All chats of a tree (`../chats/tree.js`) and the person share ONE board: tasks, rules, decisions, questions. It belongs to the topmost
chat, the root. Every coding chat can have one, with or without child chats; it exists with its first entry.

**Terms.** An *entry* (`b1`, `b2` …) has a title, a text, replies; with a `status` it is a *task*. An *actor* is a chat id, `human` or
`system`. A *wake* is a row of the outbox: who is to hear of a change, and why.

**What lives here**

| File | What |
|---|---|
| `rules.js` | PURE. The limits (`BOARD_CAP`), what comes in (`readFields`, `afterProblem`, `boardTooFull`), how an entry stands (`effective`, `isStale`, `versionOf`, `inOrder`), whose words it holds (`wordsByAfter`, `restored`), who hears of it (`reach`, `answerTargets`, `isForPerson`) |
| `wording.js` | The sentence over what an agent reads (`BOARD_NOTE`), its `HINTS`, and every refusal by its code (`refusal`) |
| `board-message.js` | The message a chat is woken with: `boardMessage(parts)` → `{ display, prompt }`, bundled, capped, framed. Without the data layer |
| `wire.js` | PURE. What web and iOS get: `boardOf`, `entryOf`, `trashOf`, `versionsOf`, `writtenOf`, `boardEvent`, `whoOf` |
| `change.js` | Every way to change a board, one transaction each: `boardChange(chatId, actor, compute)` and the operations it is given; the event; `setBoardDelivery` |
| `view.js` | The board as it stands (`readBoard`; `boardReader` for one look at many chats), and how an entry, a name, the last replies are read from it for the person |
| `agent-view.js` | What the tool reads: `agentList`, `agentEntry`, in parts of at most `BOARD_CAP.read` characters |
| `wakes.js` | The outbox on its way out: whether a reason still holds when it goes (`boardParts`), what is said of it, how what lies unread stands now (`partsNow`), the end of a turn (`boardTurnOver`), what a child still owes (`tasksOwed`), the tasks of chats that left the tree (`freeLeavers`) |
| `person.js` | What the person is told: rows with the target `human` become notices of the kinds `question` and `info`, settled once nothing waits for them or the tree is archived (`tellPerson`). A notice names the chat that asks and leads to the board of the TOPMOST chat: the one that asked may be moved, deleted or archived meanwhile |
| `digest.js` | What a chat is told when a turn of it begins: `turnDigest`, behind the digest of the tree; see "What a turn is told" |
| `export.js` | The board as one Markdown file, in the person's language |
| `routes.js` | `boardChatRoutes`: the tool's route and those of the person; which field belongs to which action |
| `../../mcp/tools/board.js` | The tool `cbase_board`, a thin call of its route |
| `../store/board.js` | The rows, the two triggers, and the statement that lets only one chat take a task |

**What does not live here:** who is in a tree and whether a chat rests (`../chats/`), when a chat is told and how a message gets into it (`../chats/child-reports.js`
`settleSoon`, `../chats/wake.js` `wakeChat`: the ONE way for reports of child chats and for the board), the agenda (`../agenda/`), which is the plan of ONE chat.

**The three questions**
- *May this chat do that?* Every chat of the tree may change everything, and every change stands in the log under its name. What a chat
  does NOT get by it is the person's authority, see "Whose words".
- *Is it stale?* `isStale(entry, version, fields)`: title and text have one version, all the rest another, both from the one clock of the
  board. A new reply raises neither. A question to the person raises the `version` shown, but makes nobody's change stale. A version the
  board has not reached yet was never read: `STALE` too.
- *Who hears of it?* `reach`, `answerTargets` and `followersOf` (`view.js`), for the view and the waking alike.

**A limit, stated:** the routes `/board/**` stand for the person. An agent with a shell OUTSIDE a project container can reach them and pass
itself off as the person, as with every route of this server.

## How a change is written

In ONE transaction (`store.boardTransaction`; never call `boardChange` inside another one, the clients would hear of it before it stands): read the root, the archive and the entry anew; `nextBoardVersion(root)` for the stamp `{ version, by, name, at }`;
write the entry or the reply; `addBoardLog`; the wakes (`addBoardWake`) and open questions (`addBoardAsk`, `dropBoardAsks`). A change that
changes nothing writes nothing. Delivering comes AFTER the transaction: the queue opens one of its own. It docks
at `setBoardDelivery(({ rootId, actor, finished, reported }) => …)`, called once after every change that stands (`finished`: a task became
`done`; `reported`: the child whose report the change wrote); `../server.js` docks `boardChanged` of `../chats/child-reports.js`. As long as
nobody has docked, the rows lie in `board_wakes` and nobody is woken. `held` rows wait for the end of the turn of who wrote them, however it
ends (also at a usage limit, a stop, an error, a server end); a mention of somebody other than the own parent does not.

A reason is looked at again when the row goes out, and once more as long as the message lies unread in a queue: a task given on calls only
the last assignee, and one that is opened again takes back the `free` of the tasks that wait for it. What falls stands in the digest. What
stays says title and text as they are when it is read. The person's word falls only if the person took it back, and stays as the person wrote
it: it reaches the chat it was said to although a chat reworded or deleted it, and although that chat was moved out of the tree. A target whose turn a server end cut off is told after that turn is taken up again.

A chat that a person puts under another one (`../chats/team.js`) works on the board of its new tree; a board of its own rests meanwhile.
The unfinished tasks the chats that go work on among themselves go with them under the same key (`tasksGoAlong`, log row `moved`), and come back with them; a question of theirs to the
person has to be answered before.
A chat that leaves the tree for good (moved, taken out, deleted) loses its unfinished tasks (`freed`, by the server), its open questions and what it
followed; the archive changes nothing. A finished task keeps its name; opened again it is free like the others.

The event `board` goes out with every change. `chat_meta` of the root (the chat lists load anew) only when the first entry comes, the last one
goes, or a question to the person opens or closes: only then the field `board` or the mark of the chat changes.

An open question of a chat to the person ends with the person's answer, their `done` or their deleting, with `answered: true`, when the chat
takes it back, when it sets the entry to `done` itself, or when the entry is deleted: a chat whose question ANOTHER chat deletes is woken
(`followed`, although it need not follow the entry, and the entry lies in the trash then). Asked once more, it stays the one question and calls
nobody again. With `answered: true`, `done` and deleting the person ends only what they have seen: a question asked after the `version` sent
along is a 409 `STALE` that names who asked. A reply of the person is never refused for that, for its text would be lost: with the `version`
it was written at it answers the questions up to then, and one asked later stays open, stands in `asks` of the answer, and its chat is not
woken with `answer`. Without a `version` a reply answers all of them.

**An answer says to what.** The log row of a reply of the person, of their `done` and of `answered` keeps the questions it answers as they read at
the `version` the person had: a "yes" is never given to a wording that came later. Every chat it wakes with `answer` hears its own question, or
that of the archived chat it stands in for, and who else had asked there.

What comes out of the trash is news: an unfinished task wakes its assignee (`assigned`, or `free` once it waits for nothing), and one without
a reachable assignee whose prerequisites are done meanwhile goes to the next one. A finished task that is opened again is news in the same
way: `assigned` to who has it, or `free` once it waits for nothing; if its assignee is in the archive or gone, `free` to the next one. One
that nobody had wakes nobody.

A child that `take`s a task owes its parent the result; it owes it no more once it no longer has any task it took, unless its parent had asked
it for something. `take` of one's own open task that waits for nothing sets it `in_progress`.

Who frees its own next task is not woken for it: the answer names it in `freed`, with a hint, and if its parent gave it that task it owes the
result from then on. Who stops there is caught by the net of `../chats/child-reports.js`, which names the unfinished tasks.

**One report for status and board.** `cbase_child_chat` with `report` moves the entry it names in `entry`; without one the only task the
parent gave the child that is `in_progress` and waits for nothing; else the only one the child reported with the same state in this turn; else,
with none in progress, the only one it blocked itself (`working` → `in_progress`, `done` → `done`, `blocked` and `question` → `blocked`). A task it was given and never took, still `open`, is
moved only by a report that names it; without a name the answer lists it as `notMoved`. It
stands there as a reply (not for `working`). Its answer says what moved (`entry`), what did not (`notMoved`) and what is free now (`freed`). The
other way round, a child that sets a task here to `done` or `blocked` has reported by that, if its parent gave the task, or if it took it and
owes its parent nothing else: its newest reply there in this turn is the text, and `hint` says so. A step it wrote down for itself is a change
of the board and nothing more. Going on with it takes such a report back as long as the parent has not got it. At the end of a turn the last
report of EVERY entry counts, and a debt ends only when no task of the parent is left that the child could go on with; a report without an
entry speaks for all of them. A child started with `entry` has the task from the start and is not woken for it; a report that names no entry
moves that task although the child never took it.

A child started for a task that still waits for other chats owes nothing yet: it ends its turn as it was told to, and nobody is woken for that. It
owes the result from the moment the task is free. Where nobody works on what it waits for, or its own parent has it, it owes from the start, and the
net says what it waits for. Of children that report together, one that waits like this is still to come.

Whoever gives a task to its own child is told by the `hint` that the report comes by itself, everybody else that it does not.

The log keeps 50 wordings per entry and per reply, those of the person and those of chats counted apart, so no chat can push out what the
person said. What never falls: a reply as it was first written, and every wording an answer of the person was given to.

The log row says what happened (`kind`), and a new wording stands in it in full (`title`, `text`, `wordsBy`) at the version of the change —
`create` and `text` for an entry, `reply`, `report` and `reply_text` with `replyN` for a reply. The others say it in `detail`:

| `kind` | `detail` |
|---|---|
| `status` | `{ from, to }`, a status or null; `asked?`, `instead?` |
| `reply` | `{ asked?: [{ by, name, archived?, texts }], instead? }`: the questions it answers; `instead`: who hears it for those in the archive |
| `assign`, `freed` | `{ from, to }`, actors or null (`freed`: the server, because the assignee left the tree); `start: true`: the child was started for it |
| `links` | `{ fields }`, those of `after`, `refs`, `tags` that changed |
| `delete`, `restore` | `{ reply }`, the number, when it was a reply; else `{}` |
| `pin`, `unpin` | `{}` |

`asked`, `instead` and `start` stay on the server (`versionsOf`). `mentions`, `asks` and wakes hold actors, never addresses; tags of `board_follows` stand as `tagKey` writes them.

## Whose words

`wordsBy` says whose words title AND text are (of a reply: its text). `words: "human"` is told only of `human`.
- A chat that changes a wording makes it its own. The person who edits somebody else's text does not; only `ownWords: true` does, and it
  writes title and text along, so that it counts as a new wording.
- `restored(row, actor)`: what the person threw away comes back from a chat as the chat's words, unpinned and no longer assigned by the
  person, and so do the person's replies in it; `restoredBy` names it.
- `pinnedBy` stands beside the words: a text of the person pinned by a chat is a request of the tree, not a rule of the person.
- A reply knows the wording it answers (`toVersion`); reads the entry differently today, the reply carries `earlier`.
- An answer of the person belongs to the replies before it, too: `earlierReplies` on it says how those read then that a chat has reworded or
  deleted since (`repliesThen` in `view.js`; the five before it at most, a reworded reply has its `changedAt` in any case).
- The Markdown file says all of this in words: outside the app it is the only source.

## Addresses and keys

`b3` is `entryKey(3)`; the number runs over all boards and is never given twice. `"human"`, `"chat:<id>"`, for agents also `"me"`, and
`""` for nobody (the tool: `"nobody"`, or `clear`): `actorOf`. A reference is a path, a URL, `chat:<id>` or `b<n>`; the prefix `board:` belongs to the server, which marks the
report of a child chat with `board:b3` as its first reference.

## The tool `cbase_board`: `POST /api/chats/:id/agent-board`

Body `{ action, … }` and the caller's marks (`ofProfile`, `workflowAgent`, `outerLoop`). A field that is missing changes nothing; one that is
unknown or does not belong to the action is a 400.

**An empty value is no value.** Weaker models fill in every field they can think of, so `""`, `[]`, `null` and `reply: 0` count as not given,
in every action; `false` and 0 as well where the action has no such field. A `change` empties only what `clear` names, and its `hint` says which
fields came empty and stayed. `pinned: false` in a change that has other placeholders and changes something else counts as one of them. The
person's routes below know no placeholders: there an empty value empties.

| Field | Form | For |
|---|---|---|
| `action` | `read` `create` `change` `take` `reply` `delete` `restore` `follow` | |
| `id` | `"b3"` | all but `create`; `read`: optional; `follow`: this or `tag` |
| `version` | number | `change`, `delete`: required |
| `title`, `text` | see the limits | `create` (title required), `change`, `reply` (text required) |
| `status` | `open` `in_progress` `blocked` `done` | `create`, `change`; filter of `read` |
| `assignee` | `"me"` `"human"` `"chat:<id>"`; `"nobody"` = none, like `clear` | `create`, `change`; filter of `read` |
| `after`, `refs`, `tags` | lists | `create`, `change`; `refs` also `reply` |
| `pinned` | true, false | `create`, `change` |
| `mention` | list of `"chat:<id>"`, `"human"` | `create`, `change`, `reply` |
| `clear` | list of `text` `assignee` `after` `refs` `tags` `mention` `pinned`; `mention` takes the own open question back | `change`, of a reply only `refs` |
| `reply` | number of a reply | `change`, `delete`, `restore`: means that reply |
| `tag` | text | `follow`; filter of `read` |
| `on` | true (default), false | `follow` |
| `trash`, `offset` | true; number | `read` |

`assignee` without `status` makes the entry a task (`open`). A status cannot be taken away again.

- `read` → `{ note, more, version, entries: [{ id, title, status?, assignee?, waitsFor?, pinned?, tags?, replies, by, version }], chats: [{ address, title, you?, role?, state }], trash }`
- `read` with `id` → `{ note, more, entry: { id, title, text, words, restoredBy?, status, assignee, assignedBy, after, waitsFor, refs, refsBy, place?, tags, pinned, pinnedBy, by, version, replies: [{ n, by, words, text, state?, refs, place?, version, at, changedAt?, earlier?, earlierReplies?: [{ n, text }] }] } }`
- `create`, `change`, `take`, `reply`, `restore` → `{ ok, id, version, reply?: { n, version }, status, assignee, waitsFor?, freed?, wakes: [{ to, reason, when: "now"|"turn_end"|"when_free" }], hint? }`
- `reply` there: the reply that was written, its `version` is the one to change or delete it with
- `delete` → `{ ok, id, trash: true }`, `follow` → `{ ok, follows: [{ id } | { tag }], hint }`
- A refusal → `{ error, code }`; with `STALE` also `note`, `more` and `entry` as it stands now, like the first answer of `read`, with `TAKEN` also `assignee`

`offset` goes on where an answer ended, and `more` names the next one. For the list it counts entries; for one entry the characters of its
text and, after them, its replies, the newest first; an answer that goes on carries only what is new. `"cbase"` stands for `system`, a title
alone for a chat that is no longer in the tree.

`note` is `BOARD_NOTE`; it and `more` stand in front. `place` is `{ branch, dir }` when the author of the references has a worktree of its own.
Entries in the order of `inOrder`; one answer has at most `BOARD_CAP.read` characters and stays valid JSON.

## The routes for web and iOS: `/api/chats/:id/board…`

`:id` is any chat of the tree. One example of every form, made by `wire.js`, lies in `server/backend/test/fixtures/board-wire/`.

- **Who** `{ kind: "human"|"chat"|"system", chatId|null, title, archived, gone }` — `gone`: no longer in the tree, `title` is then its last one or empty.
- **Head** `{ id, title, excerpt, words, restoredBy: Who|null, author: Who, status|null, assignee: Who|null, after, waitsFor, refs, refsBy: Who|null, tags, pinned, pinnedBy: Who|null, replies (number), forYou, version, createdAt, changedAt, changedBy: Who }`
- **Entry** = Head and `{ text, assignedBy: Who|null, answerGoesTo: Who[], unreachable: Who[], followers: Who[], asks: [{ who: Who, version }] }`, with `replies` as the LIST
  `[{ n, author: Who, words, text, state|null, refs, mentions: Who[], earlier: { title, text }|null, earlierReplies: [{ n, text }], version, at, changedAt|null, deleted }]`; a deleted one keeps its place without text.
  `followers`: the chats outside the archive that follow the entry or one of its tags; one can stand in `answerGoesTo` too. A reply of the
  person wakes `answerGoesTo`, `followers` and whom it mentions, and nobody else. `asks`: the open questions to the person, the oldest first,
  `version` = when it was asked; a client that sends a reply with an older `version` leaves it open, and does not wake `who` as one who asked.

| Route | Answer |
|---|---|
| `GET …/board` | `{ rootId, rootTitle, version, writable, entries: Head[], members: [{ id, title, role, state, archived }], tags, trash (number), limits }`; without a board `version` 0 and no entries |
| `GET …/board/:e` | `{ entry: Entry }`, also of one in the trash |
| `GET …/board/:e/versions` | `{ versions: [{ version, at, by: Who, words, title|null, text, replyN? }], events: [{ at, by: Who, kind, detail }] }`, the newest first; `from` and `to` of `assign` and `freed` as Who |
| `GET …/board/trash` | `{ entries: Head[] }`, each with `deletedAt` and `deletedBy: Who` |
| `GET …/board/export` | `{ name, markdown }` |
| `POST …/board` `{ title, text?, status?, assignee?, after?, refs?, tags?, pinned?, mentions? }` | 201 `{ entry, version, woken: Who[] }` |
| `PATCH …/board/:e` `{ version, …, ownWords?, mentions? }` or `{ version, answered: true }` | 200 the same; 409 `STALE` with `entry` as it stands now |
| `POST …/board/:e/replies` `{ text, version?, refs?, mentions? }` | 201 `{ entry, version, woken }`; `version`: that of the entry when it was read. `entry.asks` = the questions this reply leaves open |
| `PATCH`, `DELETE …/board/:e/replies/:n` with `version` | 200 `{ entry, version }` |
| `POST …/board/:e/replies/:n/restore` `{ toVersion? }` | 200 |
| `DELETE …/board/:e?version=` | 200 `{ ok, version }`, into the trash |
| `POST …/board/:e/restore` | 200 `{ entry, version }` |
| `POST …/board/:e/versions/:v/restore` `{ version }` | 200, the wording of then as a new version |
| `DELETE …/board/:e?final=1`, `DELETE …/board/trash` | 200; outside the trash 409 `NOT_IN_TRASH` |

`assignee` and `mentions` come in as addresses. `entries` arrive in the order to show: pinned ones as they were written, then what something
happened to last. `limits` is `BOARD_CAP`. The event of the global stream: `{ type: "board", rootId, version, chatIds }`.

A refusal is `{ error, code }` with the status and the codes of `wording.js`; `TAKEN` also carries `assignee`, a missing right is a 403, a
chat in the archive the 409 every writing route gives (`archived: true`).

## Who has it

The main agent of every coding chat, and the person. No subagent, no workflow agent, no outer loop: neither offered (`../../mcp/visibility.js`)
nor answered (403). A tree whose root is not a coding chat of its own, such as the chat of a workflow in the background with all below it, has
no board (`canHaveBoard` in `../chats/genus.js`): the run is not offered the tool (`CBASE_NO_BOARD`), the routes answer `NO_BOARD`. The field
`board` on a chat object says whether its tree has an entry outside the trash. A project container reaches only `/agent-board`.

## What a turn is told

EVERY beginning of a turn asks `turnDigest` (`../runs/tree.js`), at every provider, and gets a block in front of the turn's INPUT, never a word in
the system prompt: `<cbase-board>`, behind `<cbase-tree>`. What stands in it, and what it leaves out because a wake or a report says it, is
at the head of `digest.js`. Its form:

```
[cbase — … fixed: what the board is, what a rule may and may not do, the calls of cbase_board as they are to be made; short once the session has it]
<cbase-board>
What earlier blocks … call your tasks and your questions belongs to the chat that started you …      once, to a child begun with `fork: true`
Pinned, for every chat of the tree:
<cbase-board-pinned id="b1" words="the person" pinned-by="'Lead' (chat:<id>)">      also last-changed-by, brought-back-by
<title>
<text>
</cbase-board-pinned>
No longer pinned, so no longer a rule: [b2] "<title>"
No longer on the board at all, nothing is to be done there: [b6]                    its tasks and questions the person threw away for good
Your open questions to the person:
- [b3] "<title>". If the person has answered it here in the chat, take it back: cbase_board {…}
Your unfinished tasks:
- [b4] "<title>": version 7, open, waits for b1 — new text, by the person
Changed by others since your last turn:
- [b5] "<title>": now done, 1 new reply, by "<chat>" (chat:<id>)
- more: 5 changed entries (2 of them yours), 3 of your questions and tasks without news. All of it: cbase_board {…}
</cbase-board>
```

A line names who did WHAT: the news of one entry are told apart by actor, and what a chat did never stands under the person's name. An open question
of one's own is said again only when the person has written in the chat since. A text or a title of a chat reads nowhere as a line of cbase or a tag
of the system (`breakSystemForms` in `../communication/foreign-text.js`), also in the first message of a child started for the entry; the person's
own stays as it is.

When there is not room for all lines, what something happened to goes before what only stands open: a long list of old tasks hides no new one.
To a chat that knows nothing the last line is `- 3 more entries on the board`.

`board_seen` remembers what a chat was told, and whether its session has the long explanation (`head`), begins with its parent's (`inherited`), and
which message was the newest then (`row`). It is written when the turn is over and only if the model had its input: ONE signal for all
providers, `inputAccepted` in `../runs/tree.js`. So a turn that was stopped before its first answer, was refused or stands at a limit does not
count, and one that died with the server is repeated with its block. One whose request failed for a reason of its own (overload, network) counts: the
session is kept and has the input. A chat that knows nothing (its first turn, also of a child
begun with `fork: true`, a fresh session, after `/clear` or a compaction) is told every rule, its own tasks and how many entries there are.

A rule that does not fit into what the provider takes (Codex: 1,048,576 characters for the whole input, instructions included) is named, with the call that
reads it, and comes in full with the next turn.

**What the provider refuses.** A refused input does not count as read, so its block comes again; if the words of an entry are the reason (a safety
filter, invalid content), that alone would stop the chat for good. The rule, for every provider and every kind of turn: **an entry whose words stood in
two refused inputs in a row is only named to this chat, until its wording changes or the chat gets another provider or model.** Title and text are one
wording. Once is not enough, for the reason may stand in the message; two in a
row may still have another reason, therefore the block says how to read the entry. A refusal says nothing about an entry where the session or the look-back holds
a refused input already: then that is sent again and may be the reason, so it does not count here. Nor does a failure
with words nobody knows, for it may pass (`refusalStated`). A turn that was stopped, died or stands at a limit between the two
changes nothing; an input that was taken begins the count anew. In the block:

```
Where it says (words left out), your provider twice in a row refused an input with these words in it, …
- [b1] (words left out) a rule of the person, pinned. To read it: cbase_board {…}
- [b4] (words left out): version 7, open
```

A rule named like that is named once and does not count as read: with other words it comes in full. `board_refused` remembers it per chat; another
chat of the tree finds out for itself. The person sees in the chat why a turn failed, and then a row that names the entries left out.
- Claude and Codex keep a refused input in their session and send it again with every later request (measured with Claude Code 2.1.354, and with Codex
  0.177.3 and 0.180.0-alpha.5.1, the versions on either side of the pinned one), and OpenRouter gets it with the look-back. So the second message in a row begins
  once more at once (`../runs/turn-session.js`, "REFUSED FOR GOOD"): first without the refused message and with every rule in full, for a rule that only stood
  beside a bad message must reach the agent; only if that is refused too, with the words that may be the reason named (`held`): those that stood in the refused input
  before, or else all of the block. They are held once the model has answered that. So a wording costs such a chat one failed message, and one nobody has answered in at Claude and Codex two.
- One refusal Claude Code clears away itself: after a safety stop (stop reason "refusal") it replaces the message by a reminder in every later request.
  Then the session stays, and only the rule above applies.
- OpenRouter: the look-back would send a refused block again with every request, so `refusedInput` (`../runs/turn-session.js`) takes it out of the
  stored input at once. A 403 of its safety filter counts as a refusal (`../providers/input-refused.js`).
- **Limits, stated.** A message that wakes a chat quotes an entry once, also one that is left out here. The titles of chats in this
  block (whose words an entry holds, who changed it) stand there whatever is held.
- **The block of the tree** in front of this one (`../chats/tree.js`, `words`) follows the same rule, in the same memory, for the report, the title and the
  role of another chat: `- chat:<id> — done (words left out). To read it: cbase_agents_list {…}`. A report never changes, so it stays left out; the chat's
  next one is told in full. A report named like that is named once, like any other news. One that came as a message is no part of the block: if the provider refuses
  that message, the new session is told of the report by the block, first in full, then by its name. Guard `chat-tree-refused.test.js`.

A fork made by a person, and a chat that was moved out of the tree, are told once that the board they knew is no longer theirs.
A chat knows a board from the moment it was told of it or worked on it (`boardUsed`): with the tool, with a report that moves an entry, or by starting a child
for one.

**A compaction in the MIDDLE of a turn** takes the rules out of the context.
- OpenRouter: the loop engine puts the context together itself. It asks for the board once more (`boardAgain`, through `../runs/tree.js` and
  `sessionStart` in `../runs/do-run.js`) and sets it behind its summary, as for a chat that knows nothing, without the rules that stand there word
  for word anyway. The turn goes on with them. Nothing counts as told by it, so the next turn says it all again.
- Claude and Codex, **a limit, stated:** they compact inside their own process, and the rules come back only with the next turn. Role and report
  rule are no way in: at Claude they stand in the system prompt, which outlives a compaction and must hold nothing that changes, and at Codex they
  come back with the next process, as the rules do. A message to a running Claude goes in at the next tool boundary; if the compaction fell into
  the last step there is none, and it would begin a turn nobody asked for. `codex exec` takes one input per process, and that it compacted is seen only when it is over.

## The waking message

`<cbase-message kind="board">`: the form of its lines and of the parts it is built from stands at the head of `board-message.js`. Who gets
one is in `board_wakes`; the reasons, the strongest first, are `REASONS`. What was SAID to the chat, a mention or a word of the person, has a
line each; an answer names the question it was given to; the frame in front explains only the kinds of lines that are there; that a task is there and that an entry changed is said once per entry. A report among the parts keeps the form it has without the board.

The whole message has at most `MESSAGE_BYTES_MAX` bytes: the newest words of the person get their room first, then reports, then the rest by
its reason; what does not fit keeps its line and says where to read it. Its frame has ONE wording for both ways in, at the start of a turn and
into a turn that runs, where the provider marks it as not typed by the person: it says itself that the person's lines count like typed ones.
What the person does on the board counts as a word of the person for the hint of `../chats/tree-notice.js`, its message is not counted there.
