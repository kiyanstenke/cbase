// Whose work is this? A person is asked for the sake of ONE piece of work, however many chats it is spread over: a no, the number of open
// requests and the call to the phone count for all of it (requests.js). Two things tie chats together:
//   family   the tree of a chat, and the graph workflows started from it, both ways
//   origin   the chat a person started the work in. A turn that begins with the message of another chat works for that chat, and with it for
//            the origin of that one. Kept with the chat from the beginning of the turn on (store/login-requests.js `login_origins`), and with
//            every request.
// What does NOT change the origin: a message that comes into a running turn (a side note), what the chat's own agents, its children or its
// parent write, a report, a wakeup, a restart. A turn a person or a schedule began is the chat's own work again.
import * as store from "../store.js";
import { treeMembers } from "../chats/tree.js";
import { HUMAN_CAUSES } from "../runs/human-input.js";
import { readMessage } from "../runs/message-marker.js";

export function chatFamily(chatId) {
  const all = new Set([String(chatId)]);
  for (const id of all) { // grows while it is read
    const from = store.graphStartOfChild(id)?.chatId;
    for (const next of [...treeMembers(id).map((m) => m.chat.id), ...store.graphStartsOf(id, { limit: 500 }).map((s) => s.childChatId), from]) if (next) all.add(next);
  }
  return [...all];
}

/** The chat the work of this one began in: noted, or that of the chat above it, or itself. */
export function workOrigin(chatId) {
  const been = new Set(); // a broken row must not hang the server
  for (let id = String(chatId); ;) {
    been.add(id);
    const noted = store.loginOrigin(id);
    if (noted) return noted;
    const above = store.getChat(id)?.parentChatId || store.graphStartOfChild(id)?.chatId;
    if (!above || been.has(above) || !store.getChat(above)) return id;
    id = above;
  }
}

/** Observer of the turns (runs/human-input.js setTurnStepObserver). */
export function originAtTurn({ chatId, event, inputs = [] }) {
  if (event !== "begins") return;
  if (inputs.some((e) => HUMAN_CAUSES.has(e.cause))) { store.noteLoginOrigin(chatId, null); return; }
  const from = inputs.filter((e) => e.cause === "message").map((e) => /^chat:(.+)$/.exec(readMessage(e.text)?.address || "")?.[1]).find(Boolean);
  if (!from || chatFamily(chatId).includes(from)) return;
  const origin = workOrigin(from);
  if (origin !== workOrigin(chatId)) store.noteLoginOrigin(chatId, origin);
}

/** The chats a person may have written in to take a no back: whoever works for this origin, and both families. */
export const chatsOfTheWork = (chatId, origin) => [...new Set([...chatFamily(chatId), ...chatFamily(origin), ...store.chatsOfLoginOrigin(origin)])];
