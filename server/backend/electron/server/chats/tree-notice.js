// The hint against chats that only keep waking each other. Per tree (./tree.js) every AUTOMATIC delivery is counted that wakes a chat
// or goes into its turn: a child's report (./child-reports.js) and a `chat:` message between two members
// (communication/target-chat.js). At every N-th — the setting `treeWakeNotice`, default 30, 0 = off — the person gets a notice and the
// delivered message carries one sentence for its reader. NOTHING is held back, here or anywhere: this only says something.
//
// Two counters (store/chat-family.js chat_trees), because progress and chatter can look alike: `wakes` begins anew when a person
// writes anywhere in the tree and when a child that owed a result reports `done`; a back and forth of nothing but `done` would empty
// it every time, so `wakes_total` — which only the person resets — speaks at every multiple of 5×N.

import * as store from "../store.js";
import { T } from "../i18n.js";
import { recordNotice } from "../services.js";
import { treeMembers, treeRoot } from "./tree.js";

const SETTING = "tree_wake_notice";
export const WAKE_NOTICE_DEFAULT = 30;
export const WAKE_NOTICE_MAX = 500;
const TOTAL_FACTOR = 5;

/** The setting: after how many automatic deliveries a notice comes; 0 = never. */
export function treeWakeNotice() {
  const raw = store.getSetting(SETTING);
  const n = raw === null || raw === undefined || raw === "" ? NaN : Number(raw);
  return Number.isInteger(n) && n >= 0 && n <= WAKE_NOTICE_MAX ? n : WAKE_NOTICE_DEFAULT;
}
/** → false if the value is no whole number from 0 to 500. */
export function setTreeWakeNotice(value) {
  if (!Number.isInteger(value) || value < 0 || value > WAKE_NOTICE_MAX) return false;
  store.setSetting(SETTING, String(value));
  return true;
}

export const sameTree = (a, b) => treeRoot(a) === treeRoot(b);

/**
 * BEFORE a delivery into the tree of `chatId`: `{ sentence, count() }` — `sentence` is "" or goes behind the message; `count` only
 * after the delivery succeeded (a refused one woke nobody).
 */
export function nextWake(chatId) {
  const rootId = treeRoot(chatId);
  const n = treeWakeNotice();
  const { wakes, wakesTotal } = store.treeWakes(rootId);
  const inARow = n > 0 && (wakes + 1) % n === 0;
  const total = n > 0 && (wakesTotal + 1) % (TOTAL_FACTOR * n) === 0;
  const due = inARow || total;
  const number = inARow ? wakes + 1 : wakesTotal + 1;
  return {
    sentence: due ? T`[cbase — ${number} automatic messages have gone back and forth between the chats of this tree without a word from the person. Come to an end: write to another chat only if it needs that to go on, and do not answer just to confirm.]` : "",
    count() {
      store.countTreeWake(rootId, { noticed: due });
      if (due) notify(rootId, number);
    },
  };
}

function notify(rootId, number) {
  const root = store.getChat(rootId);
  if (!root) return;
  try {
    // Kind `info` (no kind of its own: the clients know it) — its preset is off, but this notice has its own switch, the setting.
    recordNotice({
      kind: "info", alwaysPush: true, collapseId: `tree-${rootId}`,
      title: T`Chats are writing to each other: ${(root.title || "Chat").trim()}`,
      body: T`${number} automatic messages between ${treeMembers(rootId).length} chats without a word from you. Nothing was stopped.`,
      chatTitle: root.title || "", chatId: rootId, projectId: root.projectId || null, workspaceId: root.workspaceId || null,
    });
  } catch (e) { console.error(`[tree] ${rootId}: notice not recorded:`, e?.message || e); }
}

/** A child that owed a result is done. */
export const wakesProgress = (chatId) => store.resetTreeWakes(treeRoot(chatId));
/** The person wrote in one of the tree's chats. */
export const wakesHuman = (chatId) => store.resetTreeWakes(treeRoot(chatId), { human: true });
