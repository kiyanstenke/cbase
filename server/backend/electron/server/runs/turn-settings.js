// The settings of the chat's row a turn was started with: provider and which account of it (the choice of the workspace), model, permission mode, effort level, goal, role, and how it reports as a child chat. They are fixed in
// the process — its flags, its instructions —, and the process outlives the turn (background work, a queue handed over at the `result`).
// If the person changes one meanwhile, the next message must not go into that process: it would run with the old model, or with
// full access in a chat that shows plan mode. Like another instance (./instance.js turnInstanceDifferent): the wait phase yields, the
// queue starts a new process (./do-run.js waitPhaseYield, ./queue.js). What arrives in the MIDDLE of a turn belongs to that turn and
// still goes in.
//
//   settingsOf(chatId)              the settings as the row carries them NOW. The row, never what the run made of it: a run kind,
//                                   a default model or a clamped level would differ for good.
//   pinSettings(chatId, settings)   the process starts with these; releaseSettings(chatId): it is over
//   settingsOfTurn(chatId)          the pinned ones, "" without
//   withSettings(chat, settings)    the row of a chat as it was with these. For a process on a connected machine a new server found again: it
//                                   runs with the settings of its start, whatever the person changed since (./do-run.js `adopt`)
//   turnSettingsDifferent(chatId)   does the row carry others by now? Without a pinned turn or a row: no
//
// Not ultracode: its reminder and the cap of the subagents are read anew at every turn, also at a handover.
import { providerForChat } from "../providers/index.js";
import * as store from "../store.js";
import { accountAt } from "./place-account.js";

const pinned = new Map(); // chatId → settingsOf at the start of its process

export function settingsOf(chatId) {
  const c = store.getChat(chatId);
  if (!c) return "";
  const goal = c.goalPaused ? "" : String(c.goal || "").trim();
  return JSON.stringify([c.provider || "", c.model || "", c.permissionMode || "", c.effort || "", goal, store.familyOf(chatId).role, accountAt({ chatId, workspaceId: c.workspaceId, provider: providerForChat(c) }), ...(c.parentChatId ? [store.familyOf(chatId).wakeMode] : [])]);
}
export const pinSettings = (chatId, settings) => { pinned.set(chatId, settings); };
export const releaseSettings = (chatId) => { pinned.delete(chatId); };
export const settingsOfTurn = (chatId) => pinned.get(chatId) || "";
export function withSettings(chat, settings) {
  const [provider, model, permissionMode, effort] = JSON.parse(settings);
  return { ...chat, provider, model, permissionMode, effort };
}
export function turnSettingsDifferent(chatId) {
  const at = pinned.get(chatId);
  if (!at) return false;
  const now = settingsOf(chatId);
  return Boolean(now) && now !== at;
}
