// What a chat may read of other chats — the ONE visibility predicate for list, reading, sending and summary; search and
// notes use the same (communication/read.js chatsView with `search`). Two versions of the same rule (one in the list, one
// on reading) would be the familiar error: the list shows what reading then refuses, or the other way round.
//
// A chat is readable for a reader if
//   · both lie in the same workspace, and
//   · it is a coding chat (kind normal, without a special role) and NOT a child chat of a graph workflow (that appears only
//     under its run, chats/genus.js isChildChat).
// Everything else — manager chats, app-agent chats — is not readable.
// From a project network the fence applies in addition (routes.js/read.js through ctx.fence) — it is no matter of this predicate.

import * as store from "../store.js";
import { T } from "../i18n.js";
import { isChildChat } from "../chats/genus.js";

/** → `null` (readable) or the reason why not. `target` is a chat row (or null). */
export function readableReason(reader, target) {
  if (!reader || !target) return T("Chat not found");
  if (target.workspaceId !== reader.workspaceId) return T("This chat belongs to another workspace.");
  if (target.kind === "normal" && !target.specialRole) {
    return isChildChat(target)
      ? T("A graph workflow's child chat is only readable through its run.")
      : null;
  }
  return T("Not a readable chat (no coding chat).");
}

/** The predicate as a boolean. */
export const readable = (reader, target) => readableReason(reader, target) === null;
