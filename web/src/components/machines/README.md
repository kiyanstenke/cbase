# `components/machines/` — the connected machines

What a person sees of a machine of their own: connecting it, what may work on it, the emergency stop, and a chat that works there. The page is
`settings/MachinesSettings.tsx`; the arithmetic is `lib/machines.ts`, the lists are read once per page in `lib/machines-store.ts`, the routes stand in
`lib/api/machines.ts`.

| File | What |
|---|---|
| `MachineConnect.tsx` | connecting: by a click in the desktop app (its main process does it), or with the code the machine shows; `useThisMachine` |
| `MachineDetail.tsx` | one machine: name, places, permissions as a tree, what is there, folders, phones, log |
| `AllowMachine.tsx` | the question before a permission, and who confirms it; `putGrant` changes the list of permissions, also when somebody else just did |
| `MachineEnds.tsx` | taking a permission away, stopping everything, removing the machine: its turns end first, then the work is fetched, also of folders without a chat |
| `NewMachine.tsx` | the point at the gear and at the entry of the settings while a machine is connected that this account has not seen in the list |
| `chatPlace.tsx` | `useChatPlace`: where the open chat works, where it could go and the ways there and back, as one object that `ChatPane` hands on; it keeps the sheets, so one stays open while its menu is gone |
| `MoveChat.tsx` | the sheets of a move: to a machine (a copy or a folder there, files outside of Git, the permission mode, what a model on the server means there, open work), back to the server, bringing in what came back |
| `FolderChoice.tsx` | choosing a folder on a machine, or typing its path |
| `MachineNotice.tsx` | the line at a chat: the machine is away, stopped, no longer allowed or gone, nobody is signed in there, or the copy is on its way or could not be made |
| `MachineData.tsx` | the question before the services of a project first start there: with the data of the server or empty, per database; always a person answers it, and what is there is only replaced by name |
| `MachineServices.tsx` | the services of the project in that folder: what runs and where, start, stop, output; an address is a link only on that machine itself |
| `ProjectMachine.tsx` | the machine agents take for a project, in its "Instances" tab, only where there are several |
| `parts.tsx` | icon, state as dot and word, a row to choose, a command to copy, what stayed behind (`Stayed`, the sentences in `NOTES` of `lib/machines.ts`) |

- **A yes in the web is a wish.** It holds only when the machine has noted it (`confirmed`); until then every place says who confirms it, and no
  button here could. The same for starting again after a stop. Guards: `web/test/machines.test.mjs`, `web/test/machines-settings.test.mjs`.
- **Choosing never moves a chat.** The entry of the menu (`chat/ChatInstanceChoice.tsx`) opens a sheet that says what goes along, what ends and what
  stays; its yes does it, and a refusal of the server is said in its words. Guards: `web/test/machines-chat.test.mjs`,
  `web/test/machines-chat-program.test.mjs`, `web/test/machines-chat-there.test.mjs`.
- **A sheet belongs to one chat**, or to the draft it was opened in (`of` in `chatPlace.tsx`), and hands itself on to the chat made of that draft. Whatever
  waits (the windows of the desktop app) looks again afterwards whether that one is still open, and says so if not. Guards: `machines-chat.test.mjs`, `machines-chat-there.test.mjs`.
- **Who works there is asked for the question** (`copiesNow` in `lib/machines-store.ts`): before a permission goes or a machine is removed. A list that could
  not be read is said and needs an explicit "anyway"; it never counts as "nobody". Guard: `web/test/machines-settings.test.mjs`.
- **What the server says of a turn there** (`machine_run`) comes over the stream of the chat, not over the global one: `ChatPane.onEvent` hands it on.
- **The gateway refuses in English**; `refusalText` (`lib/machines.ts`) says it by its code. The person's own server speaks their language itself.
- **The code views of such a chat go through the chat**: `/api/chats/<id>/code` with `instance=machine-<copy>` as the target of a tab (`lib/chat-tabs.ts`
  `chatTarget`, `onMachine`). The server refuses a view whose folder the chat has left, so an old tab never shows or writes another folder. Language
  service, code map and browser do not exist there: nothing asks for them, nothing offers them. Guard: `web/test/machines-chat-code.test.mjs`.
- **Data only goes there**, and only what a person let go. The card says what is not copied before anything starts. Guard: `web/test/machines-data.test.mjs`.
- **What restricts goes at once**, also for a machine that is away, and says what that means for it.
- A machine has a name, a system as text and capabilities. No text names a make of computer, and nothing here branches on one.
- The bridge of the desktop app (`cbaseShell.machine`, `lib/shell-bridge.ts`) takes no arguments: a page can neither name a pairing nor a permission.
