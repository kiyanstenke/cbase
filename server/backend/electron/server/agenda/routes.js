// Routes: the agenda per coding chat. Every function takes ctx = { req, res, url, p, m } (sub-slices of the chat family
// also id/sub/chat) and returns NEXT if it is not responsible; any other return means "answered".
// Functions: agendaChatRoutes (sub-slice of chats/routes.js chatRoutes — the archive and read-only locks sit there too,
// BEFORE the body: a PUT to an archived chat never arrives here).
//
//   GET /api/chats/:id/agenda                 this chat's agenda (empty = the same shape with an empty list, never 404), with
//                                             `keeper` when the agenda keeper does not get through here (keeper-trouble.js)
//   GET /api/chats/:id/agenda?chatId=<target> the agenda of ANOTHER chat — only if :id may read it
//                                             (communication/visibility.js readableReason, the same rule as cbase_agents_list)
//   GET /api/chats/:id/agenda?list=1          the overview: every chat readable for :id with a non-empty agenda (capped;
//                                             counters and "next" over leaves only — a parent item has no status of its own)
//   GET …/agenda?project=<id or name>         (with or without chatId) only the subtrees whose top-level item carries this
//                                             project — the name case-insensitive, resolved in the workspace of the chat read;
//                                             the response says under `filter` that it is filtered and how many items the
//                                             whole agenda has
//   GET …/agenda?open=1                       only the unfinished points (operations.js openOnly) — the agent's default view;
//                                             the response names under `hidden` how many finished leaves it left out
//   GET …/agenda?short=1                      the agent's view: the notes of old items cut, plus `untouched` — the items untouched
//                                             longest (store/agenda-age.js); not with `point`, there every note is whole
//   GET …/agenda?point=<id>                   only the subtree of this point, every status — active or from the archive
//                                             (`point: { id, archived }`)
//   GET /api/chats/:id/agenda/archive         the archive: one entry per archived subtree, newest first (`before`, `limit`
//                                             ≤ 100, default 30) — with `q` additionally the search hits over the active tree
//                                             AND the archive (operations.js searchAgenda); `chatId` reads another chat
//   PUT /api/chats/:id/agenda                 one atomic change (agenda/operations.js) — ONLY the main agent of this coding
//                                             chat (communication/sender.js senderOf === "coding")
//   POST /api/chats/:id/agenda/upkeep         the agenda keeper brings it up to date (agenda/upkeep.js, tool
//                                             cbase_agenda_maintain): only from its running run on this chat (403), only in
//                                             a quiet chat (409 CHAT_WORKING), only on the state it read (409 STALE), only
//                                             fresh/status forward (400), never against a revert by the main agent (409 REVERTED)
//
// Every change goes as the event `harness/agenda` to the chat's stream (web: chat/chatAgenda.ts, iOS: ChatViewModel+Agenda) —
// the rail follows without polling. The agenda is a tree: route, event and tool give the items in preorder with computed
// status and the project at READ TIME (change.js agendaView: agendaResponse with the workspace's projects — a deleted project
// is null — and what happened after each mark of the agenda keeper); writing gets the workspace's projects for `project` on
// fresh/change.

import { NEXT, readBody, send } from "../runtime/http.js";
import * as store from "../store.js";
import { AgendaError, nextStep, agendaCounter, onlyProject, findProject, openOnly, subtreeOf, searchAgenda } from "./operations.js";
import { changeAgenda, agendaView } from "./change.js";
import { maintainAgenda } from "./upkeep.js";
import { keeperTrouble } from "./keeper-trouble.js";
import { senderOf } from "../communication/sender.js";
import { readableReason } from "../communication/visibility.js";
import { NOTE } from "../communication/foreign-text.js";

// The overview is capped — and says so (`additional`, `hint`): a list that cuts silently cannot be told from a complete one.
export const AGENDA_OVERVIEW_CAP = 30;

const ARCHIVE_TEXT = "The chat is archived — read only. Restore it first.";
// "no manager chat" still applies: old manager chats remain readable in the database.
const NO_AGENDA = "This chat keeps no agenda — only coding chats have one (no manager chat, special chat or app agent).";

// Who does NOT write, and what they do instead — the sentence goes to the model as the tool result.
function writeRefusal(role) {
  if (role === "subagent") {
    return "Only this chat's main agent writes the agenda — you are a subagent. Read it with cbase_agenda; put what should change into your report.";
  }
  if (role === "workflow") {
    return "Only this chat's main agent writes the agenda — you are an agent of a dynamic workflow. Read it with cbase_agenda; what should change belongs in your result.";
  }
  return "Only this chat's main agent writes the agenda.";
}

const marker = (v) => (typeof v === "string" ? v : "");

// A chat's row in responses about OTHER chats: id, title, project, archived.
function chatHeader(c, projects) {
  return { id: c.id, title: c.title || "", projectName: projects.get(c.projectId) || "", archived: Boolean(c.archivedAt) };
}

function projectsOf(workspaceId) {
  return new Map((store.getWorkspace(workspaceId)?.projects || []).map((p) => [p.id, p.name]));
}

// The response of an agenda read — `{ agenda, filter?, hidden?, point? }` or `{ error }`. In this order: `point` (the subtree of
// one point, active or archived — then the other two do not apply), the read filter `project` (id or name), `open` (only the
// unfinished points). The counter is that of the agenda read (after `project`, before `open` — the hidden ones still count).
function read(agenda, workspaceId, { project: projectValue = null, open = false, short = false, point = "" } = {}) {
  const projects = projectsOf(workspaceId);
  const counter = agendaCounter(agenda);
  const id = String(point ?? "").trim();
  if (id) {
    const active = subtreeOf(agenda.steps, id);
    if (active) return { agenda: { ...agendaView({ ...agenda, steps: active }, projects), counter }, point: { id, archived: false } };
    const entry = store.agendaArchiveEntryOf(agenda.chatId, id);
    const part = entry && subtreeOf(entry.points, id);
    if (!part) return { error: `unknown id “${id}” — neither in the agenda nor in its archive.` };
    return { agenda: { ...agendaView({ ...agenda, steps: part }, projects), counter }, point: { id, archived: true, archivedAt: entry.archivedAt, by: entry.by } };
  }
  let part = agenda;
  let filter = null;
  const value = String(projectValue ?? "").trim();
  if (value) {
    const r = findProject(value, projects);
    if (r.error) return { error: `project: ${r.error}.` };
    part = onlyProject(agenda, r.project.id);
    filter = { project: r.project, points: part.steps.length, from: (agenda.steps || []).length };
  }
  // `open` filters the RESPONSE: the computed status and done/total of a kept parent stay those of its whole subtree.
  const view = agendaView(part, projects);
  const r = open ? openOnly(view) : { agenda: view };
  return { ...(short ? shortView(r.agenda) : { agenda: r.agenda }), ...(filter ? { filter } : {}), ...(open ? { hidden: r.hidden } : {}) };
}

// A long agenda with every note in full does not fit into one tool result: the CLIs then hand the model a file name instead (measured at
// about 25,000 tokens), the loop engine cuts at 60,000 characters.
const NOTES = Object.freeze({ whole: 20_000, cut: 160 });
function shortView(agenda, now = Date.now()) {
  const { notes, cut } = store.shortNotes(agenda.steps, now, NOTES);
  const old = store.oldPoints(agenda.steps, now);
  return {
    agenda: { ...agenda, steps: agenda.steps.map((s) => (s.note ? { ...s, note: notes.get(s.id) } : s)) },
    ...(cut ? { notesCut: cut } : {}),
    ...(old.length ? { untouched: { count: old.length, oldest: old.slice(0, store.OLD_LISTED).map((s) => ({ id: s.id, days: store.untouchedDays(s, now), text: s.text })) } } : {}),
  };
}

const flag = (v) => ["1", "true", "yes"].includes(String(v ?? "").toLowerCase());
const readOptions = (url) => ({ project: url.searchParams.get("project"), open: flag(url.searchParams.get("open")), short: flag(url.searchParams.get("short")), point: url.searchParams.get("point") });

export const AGENDA_ARCHIVE_PAGE = Object.freeze({ standard: 30, max: 100 });

// The archive of a chat: one row per entry (without its points — those come with ?point=), newest first, paged by entry id;
// with `q` the search hits over active tree and archive.
function archiveRead(agenda, url) {
  const before = Number(url.searchParams.get("before")) || null;
  const asked = Number(url.searchParams.get("limit")) || AGENDA_ARCHIVE_PAGE.standard;
  const limit = Math.max(1, Math.min(AGENDA_ARCHIVE_PAGE.max, Math.floor(asked)));
  const page = store.agendaArchive(agenda.chatId, { before, limit: limit + 1 });
  const entries = page.slice(0, limit).map(({ points: _p, chatId: _c, parentId: _pa, afterId: _a, ...e }) => e);
  const out = { entries, more: page.length > limit, total: store.agendaArchiveCount(agenda.chatId) };
  const q = String(url.searchParams.get("q") ?? "").trim();
  if (q) {
    const r = searchAgenda(agenda.steps, store.agendaArchive(agenda.chatId), q);
    out.hits = r.hits;
    out.hitsMore = r.more;
  }
  return out;
}

// The overview: every readable chat of the workspace with a non-empty agenda, active before archived, within that the most
// recently changed first — capped at AGENDA_OVERVIEW_CAP.
function overview(reader) {
  const projects = projectsOf(reader.workspaceId);
  const rows = [];
  for (const a of store.agendasInWorkspace(reader.workspaceId)) {
    if (a.chatId === reader.id || store.agendaIsEmpty(a)) continue;
    const c = store.getChat(a.chatId);
    if (!c || readableReason(reader, c) !== null) continue;
    rows.push({ chat: chatHeader(c, projects), title: a.title, counter: agendaCounter(a), next: nextStep(a), changedAt: a.changedAt });
  }
  rows.sort((x, y) => Number(x.chat.archived) - Number(y.chat.archived));
  const additional = Math.max(0, rows.length - AGENDA_OVERVIEW_CAP);
  return {
    agendas: rows.slice(0, AGENDA_OVERVIEW_CAP),
    additional,
    cap: AGENDA_OVERVIEW_CAP,
    ...(additional ? { hint: `Cap: the overview shows at most ${AGENDA_OVERVIEW_CAP} agendas — ${additional} more are not listed (the most recently changed are at the top).` } : {}),
    note: NOTE,
  };
}

export async function agendaChatRoutes(ctx) {
  const { req, res, url, p, m, id, sub, chat } = ctx;
  if (sub === "/agenda" && m === "GET") {
    if (url.searchParams.get("list")) return send(res, 200, overview(chat));
    const targetId = String(url.searchParams.get("chatId") || "").trim();
    const project = url.searchParams.get("project");
    if (targetId && targetId !== id) {
      const target = store.getChat(targetId);
      if (!target) return send(res, 404, { error: "Chat not found" });
      const reason = readableReason(chat, target);
      if (reason) return send(res, 403, { error: reason });
      const { agenda, ...g } = read(store.readAgenda(target.id), target.workspaceId, readOptions(url));
      if (g.error) return send(res, 400, { error: g.error });
      return send(res, 200, { chat: chatHeader(target, projectsOf(target.workspaceId)), agenda, ...g, keepsAgenda: store.chatKeepsAgenda(target), note: NOTE });
    }
    const { agenda, ...g } = read(store.readAgenda(id), chat.workspaceId, readOptions(url));
    if (g.error) return send(res, 400, { error: g.error });
    const keeper = keeperTrouble(chat);
    return send(res, 200, { agenda, ...g, keepsAgenda: store.chatKeepsAgenda(chat), ...(keeper ? { keeper } : {}) });
  }
  if (sub === "/agenda/archive" && m === "GET") {
    const targetId = String(url.searchParams.get("chatId") || "").trim();
    if (targetId && targetId !== id) {
      const target = store.getChat(targetId);
      if (!target) return send(res, 404, { error: "Chat not found" });
      const reason = readableReason(chat, target);
      if (reason) return send(res, 403, { error: reason });
      return send(res, 200, { chat: chatHeader(target, projectsOf(target.workspaceId)), ...archiveRead(store.readAgenda(target.id), url), note: NOTE });
    }
    return send(res, 200, archiveRead(store.readAgenda(id), url));
  }
  if (sub === "/agenda" && m === "PUT") {
    if (!store.chatKeepsAgenda(chat)) return send(res, 409, { error: NO_AGENDA });
    const b = await readBody(req);
    if (!b || typeof b !== "object" || Array.isArray(b)) return send(res, 400, { error: "The body must be an object — nothing written." });
    // Who writes (the MCP server sets the markers AFTER the model's arguments, mcp/tools/agenda.js): only the main agent.
    const role = senderOf(chat, { ofProfile: marker(b.ofProfile), workflowAgent: marker(b.workflowAgent), outerLoop: marker(b.outerLoop) });
    if (role !== "coding") return send(res, 403, { error: writeRefusal(role), role });
    const { ofProfile: _p, workflowAgent: _w, outerLoop: _o, ...input } = b;
    try {
      // The second archive lock (after the body) sits in the transaction itself: agendaChange reads the chat row fresh and
      // throws "archived" (store/agenda.js). Writing and event go through the ONE path (agenda/change.js, the review gate's too).
      const r = changeAgenda(id, chat.workspaceId, input);
      // Without effect (same state, say `steps: []` or a status that already held): no new version, no event — otherwise the
      // rail would show "updated just now" although nothing changed. The model is told.
      if (r.unchanged) return send(res, 200, { ok: true, unchanged: true, agenda: r.agenda, touched: [], next: nextStep(r.agenda) });
      // An erase takes the whole subtree along — the response names which items went; likewise archive and restore. `touched`
      // = the points whose stored form changed (the tool answers with only these).
      return send(res, 200, { ok: true, agenda: r.agenda, touched: r.touched, next: nextStep(r.agenda),
        ...(r.deleted.length ? { deleted: r.deleted } : {}), ...(r.archived.length ? { archived: r.archived } : {}),
        ...(r.restored.length ? { restored: r.restored } : {}) });
    } catch (e) {
      if (e instanceof AgendaError) return send(res, 400, { error: e.message });
      if (e?.code === "archived") return send(res, 409, { error: ARCHIVE_TEXT, archived: true });
      if (e?.code === "no_agenda") return send(res, 409, { error: NO_AGENDA });
      if (e?.code === "chat_missing") return send(res, 404, { error: "chat not found" });
      throw e;
    }
  }
  if (sub === "/agenda/upkeep" && m === "POST") {
    // The agenda keeper (agenda/upkeep.js): the body is read BEFORE all checks — after that the path runs synchronously until
    // after the transaction (quiet check and write with no await in between).
    const b = await readBody(req);
    const r = maintainAgenda(chat, b);
    return send(res, r.status, r.body);
  }
  return NEXT;
}
