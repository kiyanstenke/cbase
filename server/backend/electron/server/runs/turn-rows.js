// What a running turn writes into the history when the database does not take it at once: a full disk, a lock held longer than the store waits.
//
//   keepRow(chatId, role, text, written)   a row of the turn. Refused, it is held (store/chats.js holdRow) and written as soon as the database takes it, in
//                                          its place: nothing of the chat is written before it, and the turn's own row cannot go. → its id, 0 = later
//   untilWritten(what, write)              `write` until it goes through. → null: it did at once, or a promise: true, false when the server ends before
//
// A turn is over when its end is written down. Until then its chat counts as running: messages wait, and nobody who is told of the end (the parent chat, a
// workflow, a job) reads a history without the answer. A server that ends before that finds the row and gives the turn once more.
import * as store from "../store.js";
import { serverEnds } from "./server-end.js";
import { againMs, tryAgain } from "./state.js";

export function keepRow(chatId, role, text, written = () => {}) {
  const row = [role, text, Date.now()];
  let id = 0;
  try { id = store.addMessage(chatId, ...row); } catch (e) {
    console.error(`[run] ${chatId}: a row (${role}) could not be written down, it is tried again:`, e?.message || e);
    store.holdRow(chatId, row, written);
    again(chatId);
    return 0;
  }
  written(id);
  return id;
}
const again = (chatId) => tryAgain(`rows:${chatId}`, () => {
  try { store.writeHeldRows(chatId); } catch (e) { console.error(`[run] ${chatId}: its rows:`, e?.message || e); again(chatId); }
});

export function untilWritten(what, write) {
  const once = () => { try { write(); return true; } catch (e) { console.error(`[run] ${what}, it is tried again:`, e?.message || e); return false; } };
  if (once()) return null;
  return (async () => {
    do {
      if (serverEnds()) return false;
      await new Promise((r) => { setTimeout(r, againMs()).unref?.(); });
    } while (!once());
    return true;
  })();
}
