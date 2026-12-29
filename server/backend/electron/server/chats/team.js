// A person puts a chat that exists under another one, and takes it out again ("Add to a team…" in the menu of a chat, web and iOS). From then on it is a child chat like
// one an agent started (./child-chats.js): the tree, the board, the reports and the archive rule are the same.
//
//   GET /api/chats/:id/parent   → 200 { parentId, wake, role, ownBoard, refusal, chats: [{ id, title, projectId, updatedAt }] }
//                                  `chats`: those it can be put under, the newest first; `refusal`: why it can be put nowhere, "" = it can;
//                                  `ownBoard`: it stands alone and has a board with something on it, which rests while it is in a team
//   PUT /api/chats/:id/parent   { parentId: "<id>" | null, role?, wake? } → 200 { chat }; null = it stands alone again. `role` missing: it keeps the one it has;
//                                  `wake` missing: "each" for a new parent. The parent it has already: only role and wake are changed
// FOR THE PERSON, as the board's routes are (../board/routes.js): no tool leads here, and the fence of a project container and the marks of a run are refused. An agent with a shell outside
// a project container can reach the route without a mark all the same: like there, that is not held.
//
// THE CHAT KEEPS history, model, permissions, project and its place, the folder with its context files too, and brings its own child chats, which keep theirs. The lists show it
// below its parent wherever that one stands (web/src/lib/chat-tree.ts chatPlaces).
// WHO CANNOT, on either side: the chat of a scheduled job, the child chat of a workflow, one in the archive, one of another workspace, and a parent that stands below the chat
// (store.chatUnder asks that in the write).
// FROM WHEN. The tree counts at once: whatever a chat reports from now on, in the middle of a turn too, goes to the new parent. What it had reported before goes to the old one
// (./child-reports.js leavesFamily), and it owes nobody anything: a debt begins with the first message or task of the new parent. The agents, the chat's own and that of the old and
// the new parent, hear it in front of their next turn (../runs/hints.js): nobody is woken. What stands in the instructions, how it reports and its role, counts from its next turn on.
// THE BOARD is that of the topmost chat. One the chat had of its own rests meanwhile and is there again when it stands alone: put together, its rules would count for
// everybody. What the chats that go work on among themselves goes with them, there and back (../board/change.js tasksGoAlong); any other task they have on the board they leave
// becomes free (../board/wakes.js freeLeavers). As long as something of theirs waits there for the person the chat cannot go, neither in nor out: nobody could answer.
import { NEXT, readBody, send } from "../runtime/http.js";
import { T } from "../i18n.js";
import * as store from "../store.js";
import { broadcast } from "../runtime/sse.js";
import { depositHint } from "../runs/hints.js";
import { quotable } from "../board/board-message.js";
import { tasksGoAlong } from "../board/change.js";
import { HUMAN } from "../board/rules.js";
import { leavesFamily, settleSoon } from "./child-reports.js";
import { roleSavable } from "./child-chats.js";
import { archivable, canHaveBoard, isAgentChild, isChildChat, treeRoot } from "./genus.js";
import { memberCame, membersLeft, withFamily } from "./tree.js";

const FIELDS = ["parentId", "role", "wake"];
const MARKS = ["ofProfile", "workflowAgent", "outerLoop"];
const no = (status, code, error) => Object.assign(new Error(error), { status, code });

/** Why a chat belongs to no team, on whichever side: `[code, sentence]`, or null. */
function outside(chat) {
  if (chat.archivedAt) return ["ARCHIVED", T("A chat in the archive belongs to no team. Restore it first.")];
  if (chat.jobId || chat.scheduleId) return ["SCHEDULED", T("The chat of a scheduled job belongs to no team.")];
  if (isChildChat(chat)) return ["WORKFLOW", T("The chat of a workflow belongs to the chat that started it.")];
  return archivable(chat) ? null : ["KIND", T("Only a coding chat can belong to a team.")];
}
/** Something on the board of its own waits for the person: an open question, or a task of theirs. */
const waitsForPerson = (rootId) => store.boardAsks(rootId).length > 0 || store.boardEntries(rootId).some((e) => e.assignee === HUMAN && e.status && e.status !== "done" && !e.deletedAt);
function refusalFor(chat) {
  const why = outside(chat);
  if (why) return why;
  if (!isAgentChild(chat)) return waitsForPerson(chat.id) ? ["BOARD_WAITS", T("Something on the board of this chat still waits for you. Answer it first: the board rests while the chat is in a team.")] : null;
  const going = new Set(withBelow(chat.id));
  return store.boardAsks(treeRoot(chat.id)).some((a) => going.has(a.chatId)) ? ["BOARD_WAITS", T("On the board this chat, or a chat below it, still waits for your answer. Answer it first: the question would be gone with the chat.")] : null;
}
const withBelow = (id) => [id, ...store.chatDescendantIds(id, { archive: "including" })];
const parentOf = (chat) => (isAgentChild(chat) ? store.getChat(chat.parentChatId) : null);
const hasOwnBoard = (chat) => !isAgentChild(chat) && store.chatsWithBoard().has(chat.id);

export function teamView(chat) {
  const refusal = refusalFor(chat), family = store.familyOf(chat.id);
  const below = new Set(withBelow(chat.id));
  const chats = refusal ? [] : store.listChats(chat.workspaceId, { onlyWithMessage: true })
    .filter((c) => !below.has(c.id) && c.id !== chat.parentChatId && !outside(c) && canHaveBoard(c.id))
    .sort((a, b) => b.updatedAt - a.updatedAt).map(({ id, title, projectId, updatedAt }) => ({ id, title, projectId: projectId || null, updatedAt }));
  return { parentId: parentOf(chat)?.id || null, wake: family.wakeMode, role: family.role, ownBoard: hasOwnBoard(chat), refusal: refusal?.[1] || "", chats };
}

const named = (chat) => `"${quotable(chat.title) || "Chat"}" (chat:${chat.id})`;
const SOURCE = { source: "team" };
/** What the three agents read. They are told in English, whatever the language of the interface. */
function tell(chat, { from, to, rests }) {
  const role = store.familyOf(chat.id).role, below = store.chatDescendantIds(chat.id).length;
  const past = from ? ` It no longer belongs to the chat ${named(from)}, which gets no reports of it any more.` : "";
  if (to) {
    depositHint(chat.id, `The person put this chat under the chat ${named(to)}, which is its parent chat from now on.${past} What you know, your place, your permissions and your project stay as they were. `
      + `That asks nothing of you yet: go on with what the person gave you. What the parent chat asks of you comes as a message, and you report to it with cbase_child_chat, action 'report'. The board of its tree is yours too (cbase_board).`
      + `${role ? " Your role stands in your instructions." : ""}${rests ? " The board this chat had of its own rests meanwhile: what stands there does not count here. The tasks you and your child chats were working on came along to the board of this tree, under the same keys." : ""}`, SOURCE);
    depositHint(to.id, `The person put the chat ${named(chat)} under this one: it is a child chat of this chat from now on, with a history of its own${below ? ` and ${below} child chat${below > 1 ? "s" : ""} below it` : ""}.${role ? ` Its role: ${quotable(role).slice(0, 300)}` : ""} `
      + `It has no task from you yet. Write to it with cbase_agent_send; what it reports comes here by itself.`, SOURCE);
  } else {
    depositHint(chat.id, `The person took this chat out of its team: it no longer belongs to the chat ${named(from)}. It stands alone, so nobody gets your reports; answer the person here.${role ? " The role in your instructions stays until the person changes it." : ""}`, SOURCE);
  }
  if (from) depositHint(from.id, `The person took the chat ${named(chat)} away from this one${to ? ` and put it under ${named(to)}` : ""}. It is no child chat of this chat any more: no report of it comes here, so do not wait for one.`, SOURCE);
}

/** Puts `chat` under `parentId`, or lets it stand alone (null). Throws `{ status, code }`; nothing has changed then. → the chat */
export function setParent(chat, { parentId, role, wake }) {
  const from = parentOf(chat);
  const settings = () => { if (role !== undefined) store.setChatRole(chat.id, role); if (wake !== undefined) store.setWakeMode(chat.id, wake); };
  const changed = (...ids) => { for (const id of new Set(ids)) broadcast({ type: "chat_meta", chatId: id }); };
  if (parentId === null && isChildChat(chat) && !from) throw no(409, ...outside(chat));
  if ((from?.id || null) === parentId) { settings(); changed(chat.id); return store.getChat(chat.id); }

  const to = parentId === null ? null : store.getChat(parentId);
  const why = refusalFor(chat);
  if (why) throw no(409, ...why);
  if (parentId !== null) {
    if (!to || to.workspaceId !== chat.workspaceId) throw no(404, "UNKNOWN_CHAT", T("This workspace has no such chat."));
    const its = outside(to) || (canHaveBoard(to.id) ? null : ["WORKFLOW", T("The chat of a workflow belongs to the chat that started it.")]);
    if (its) throw no(409, ...its);
    if (to.id === chat.id || withBelow(chat.id).includes(to.id)) throw no(409, "CYCLE", T("That chat belongs to this one already."));
  }
  const rests = hasOwnBoard(chat), before = treeRoot(chat.id);
  leavesFamily(chat);
  store.inOneTransaction(() => {
    if (to ? !store.chatUnder(chat.id, to.id) : !store.updateChat(chat.id, { parentChatId: null })) throw no(409, "CYCLE", T("That chat belongs to this one already."));
    settings();
    if (to && wake === undefined) store.setWakeMode(chat.id, "each");
    tasksGoAlong(withBelow(chat.id), before, treeRoot(chat.id));
    membersLeft(chat.id);
    if (from && treeRoot(from.id) !== treeRoot(chat.id)) membersLeft(from.id);
    if (to) { memberCame(chat.id, to.id); memberCame(to.id, chat.id); }
    tell(chat, { from, to, rests });
  });
  changed(chat.id, ...(from ? [from.id] : []), ...(to ? [to.id] : []), before, treeRoot(chat.id));
  settleSoon();
  return store.getChat(chat.id);
}

function asked(b) {
  if (!b || typeof b !== "object" || Array.isArray(b)) throw no(400, "BODY", T("The body is not a JSON object"));
  const unknown = Object.keys(b).filter((k) => !FIELDS.includes(k));
  if (unknown.length) throw no(400, "BODY", T`unknown fields: ${unknown.join(", ")}`);
  if (!("parentId" in b) || (b.parentId !== null && (typeof b.parentId !== "string" || !b.parentId))) throw no(400, "BODY", T("parentId is the id of a chat, or null."));
  if (b.wake !== undefined && !store.WAKE_MODES.includes(b.wake)) throw no(400, "BODY", T`wake must be one of ${store.WAKE_MODES.join(", ")}`);
  const r = b.role === undefined ? {} : roleSavable(b.role);
  if (r.error) throw no(400, "BODY", r.error);
  return { parentId: b.parentId, wake: b.wake, role: r.role };
}

export async function teamChatRoutes({ req, res, url, m, id, sub, fence }) {
  if (sub === "/parent" && (m === "GET" || m === "PUT")) {
    const b = m === "PUT" ? await readBody(req) : {};
    if (fence || MARKS.some((k) => url.searchParams.has(k) || (b && typeof b === "object" && Object.hasOwn(b, k)))) {
      return send(res, 403, { error: "Only the person puts a chat under another one. An agent can propose it to the person, or start a chat of its own with cbase_child_chat." });
    }
    const chat = store.getChat(id);
    if (!chat) return send(res, 404, { error: "chat not found" });
    if (m === "GET") return send(res, 200, teamView(chat));
    try { return send(res, 200, { chat: withFamily(setParent(chat, asked(b))) }); } catch (e) {
      if (!Number.isInteger(e?.status)) throw e;
      return send(res, e.status, { error: e.message, code: e.code });
    }
  }
  return NEXT;
}
