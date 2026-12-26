// The rules of the board, PURE: no database, no clock, no imports. The view, taking, waking and the digest all ask HERE, so that they never
// say different things about the same entry. The forms are in ./README.md.
//
// An `entry` is a row as store/board.js gives it. `members`: Map chat id → `{ id, title, archived }`, every chat of the tree. A person or a
// chat is an ACTOR: a chat id, HUMAN or SYSTEM.

export const HUMAN = "human";
export const SYSTEM = "system";
const NOBODY = "nobody";
export const STATUSES = Object.freeze(["open", "in_progress", "blocked", "done"]);
/** Why a chat is woken, the strongest first. */
export const REASONS = Object.freeze(["answer", "assigned", "mentioned", "free", "followed"]);
/** What a row of the log can be. */
export const LOG_KINDS = Object.freeze(["create", "text", "status", "assign", "reply", "reply_text", "links", "pin", "unpin", "delete", "restore", "report", "freed"]);

/** The limits, in characters or pieces. A refusal names the one it hit; nothing is ever cut in silence. */
export const BOARD_CAP = Object.freeze({
  title: 200, text: 8000, reply: 4000, // characters
  entries: 500, withTrash: 1000, replies: 200, // per board, per board with its trash, per entry
  pinned: 10, pinnedText: 8000, // entries, and the characters of their titles and texts together
  after: 20, refs: 10, ref: 500, mentions: 10, tags: 10, tag: 40, // pieces per entry or reply; `ref`, `tag`: characters of one
  follows: 50, // per chat
  parts: 20, // of one waking message
  read: 20000, // characters of one answer to an agent
});

// ── Names ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
export const entryKey = (id) => `b${id}`;
/** "b3" → 3; anything else → null. */
export const entryId = (key) => { const m = /^b([1-9]\d{0,14})$/.exec(typeof key === "string" ? key.trim() : ""); return m ? Number(m[1]) : null; };
/** "human", "chat:<id>" → the actor; "" → null, nobody; for a chat, `me`, also "me" and "nobody"; anything else → undefined. */
export function actorOf(address, me = null) {
  if (address === "" || (me && address === NOBODY)) return null;
  if (address === HUMAN) return HUMAN;
  if (address === "me" && me) return me;
  return typeof address === "string" && address.startsWith("chat:") && address.length > 5 ? address.slice(5) : undefined;
}
/** Two spellings of one tag have the same key. */
export const tagKey = (tag) => String(tag).normalize("NFC").trim().toLowerCase();

// ── What comes in ───────────────────────────────────────────────────────────────────────────────────────────────────────
const length = (s) => [...s].length;
/** One line of what may be several. Split, not replaced: an expression that also eats the blanks around a break takes quadratic time over a long run of them. */
const oneLine = (s) => s.split(/[\r\n\u0085\u2028\u2029]+/).map((l) => l.trim()).filter(Boolean).join(" ");
/** Text without what is none: control characters (tab and line break stay) and halves of a character. */
const plain = (s) => s.toWellFormed().replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, "");
/**
 * The fields of a new entry, a change or a reply (`reply: true`: its shorter text), checked and in the form of the store:
 * `{ fields }` or `{ problem: { code, field, max? } }`. A field that is missing stays missing. Whether a field belongs to the action, and
 * whether the entries and chats it names exist, is for the caller.
 */
export function readFields(body, { me = null, reply = false } = {}) {
  const fields = {};
  const wrong = (field) => ({ problem: { code: "FIELD", field } });
  const over = (field, max) => ({ problem: { code: "LIMIT", field, max } });
  const list = (field, max, one) => {
    if (!Array.isArray(body[field])) return wrong(field);
    if (body[field].length > max) return over(field, max);
    const out = body[field].map(one);
    if (out.some((x) => x === undefined || x === null || x === "")) return wrong(field);
    fields[field === "mention" ? "mentions" : field] = [...new Set(out)];
    return null;
  };
  const text = (field, max, tidy) => {
    if (typeof body[field] !== "string") return wrong(field);
    fields[field] = tidy(plain(body[field]));
    return length(fields[field]) > max ? over(field, max) : null;
  };
  const checks = {
    title: () => text("title", BOARD_CAP.title, oneLine) || (fields.title ? null : wrong("title")),
    text: () => text("text", reply ? BOARD_CAP.reply : BOARD_CAP.text, (s) => s.trim()) || (reply && !fields.text ? wrong("text") : null),
    status: () => { fields.status = body.status; return STATUSES.includes(body.status) ? null : wrong("status"); },
    assignee: () => { fields.assignee = actorOf(body.assignee, me); return fields.assignee === undefined ? wrong("assignee") : null; },
    pinned: () => { fields.pinned = body.pinned; return typeof body.pinned === "boolean" ? null : wrong("pinned"); },
    after: () => list("after", BOARD_CAP.after, entryId),
    refs: () => {
      const no = list("refs", BOARD_CAP.refs, (r) => (typeof r === "string" ? oneLine(plain(r)) : null));
      // `board:` is how the server writes which entry a report belongs to.
      return no || (fields.refs.some((r) => /^board:/i.test(r)) ? wrong("refs") : fields.refs.some((r) => length(r) > BOARD_CAP.ref) ? over("ref", BOARD_CAP.ref) : null);
    },
    tags: () => {
      const no = list("tags", BOARD_CAP.tags, (t) => (typeof t === "string" ? oneLine(plain(t)) : null));
      if (no) return no;
      fields.tags = [...new Map(fields.tags.map((t) => [tagKey(t), t]).reverse()).values()].reverse(); // the first spelling stays
      return fields.tags.some((t) => length(t) > BOARD_CAP.tag) ? over("tag", BOARD_CAP.tag) : null;
    },
    mention: () => list("mention", BOARD_CAP.mentions, (a) => actorOf(a)),
    mentions: () => list("mentions", BOARD_CAP.mentions, (a) => actorOf(a)),
  };
  for (const [field, check] of Object.entries(checks)) {
    const no = body[field] === undefined ? null : check();
    if (no) return no;
  }
  return { fields };
}
/** Do the entries of a board, as they would stand after a change, still fit? `null` or the problem. */
export function boardTooFull(entries) {
  const live = entries.filter((e) => !e.deletedAt);
  const pinned = live.filter((e) => e.pinned);
  const over = (field) => ({ code: "LIMIT", field, max: BOARD_CAP[field] });
  if (live.length > BOARD_CAP.entries) return over("entries");
  if (entries.length > BOARD_CAP.withTrash) return over("withTrash");
  if (pinned.length > BOARD_CAP.pinned) return over("pinned");
  return pinned.reduce((sum, e) => sum + length(e.title) + length(e.text), 0) > BOARD_CAP.pinnedText ? over("pinnedText") : null;
}
/**
 * May the entry `id` (null = a new one) wait for the ids `after`? `entries`: the whole board with its trash. Only tasks can be waited
 * for, and nothing waits for itself, on whatever way — one through the trash counts, for it can come back. `null` or the problem.
 */
export function afterProblem(id, after, entries) {
  const byId = new Map(entries.map((e) => [e.id, e]));
  for (const a of after) {
    if (!byId.has(a) || byId.get(a).deletedAt) return { code: "UNKNOWN_ENTRY", id: a };
    if (!byId.get(a).status) return { code: "NO_TASK", id: a };
  }
  const been = new Set();
  for (const open = [...after]; open.length;) {
    const next = open.pop();
    if (next === id) return { code: "CYCLE", id };
    if (!been.has(next)) open.push(...(byId.get(next)?.after || []));
    been.add(next);
  }
  return null;
}

// ── How an entry stands ─────────────────────────────────────────────────────────────────────────────────────────────────
const isTask = (entry) => Boolean(entry.status) && !entry.deletedAt;
/** The one version the outside knows. A question to the person raises it too, though it makes no change stale: who sends it has seen the question. */
export const versionOf = (entry) => Math.max(entry.textVersion, entry.metaVersion, entry.askVersion || 0);
const WORDING = ["title", "text", "ownWords"];
/**
 * Was the entry read at `version` before somebody else changed what is to be changed now? Wording and all the rest do not disturb each
 * other. `fields` null = everything (deleting).
 */
export function isStale(entry, version, fields = null) {
  const wording = !fields || fields.some((f) => WORDING.includes(f));
  const rest = !fields || fields.some((f) => !WORDING.includes(f));
  return (wording && entry.textVersion > version) || (rest && entry.metaVersion > version);
}
/**
 * `{ assignee, takeable, waitsFor }`. Who left the tree is no assignee any more; one in the archive keeps the task by name, but anybody
 * may take it. `waitsFor`: the ids of the prerequisites still open — one in the trash or gone for good holds nothing up. `byId`: Map entry
 * id → entry, the whole board.
 */
export function effective(entry, members, byId) {
  const assignee = entry.assignee === HUMAN || members.has(entry.assignee) ? entry.assignee : null;
  const works = assignee === HUMAN || (assignee !== null && !members.get(assignee).archived);
  return {
    assignee, takeable: isTask(entry) && entry.status !== "done" && !works,
    waitsFor: entry.after.filter((id) => byId.has(id) && isTask(byId.get(id)) && byId.get(id).status !== "done"),
  };
}
/** Pinned ones first, in the order they were written; then what something happened to last. `lastAt`: entry id → time of its newest reply. */
export function inOrder(entries, lastAt = new Map()) {
  const at = (e) => Math.max(e.changedAt, lastAt.get(e.id) || 0);
  return [...entries].sort((a, b) => Number(b.pinned) - Number(a.pinned) || (a.pinned ? a.id - b.id : at(b) - at(a) || b.id - a.id));
}

// ── Whose words ─────────────────────────────────────────────────────────────────────────────────────────────────────────
/**
 * Whose words title and text (or a reply) are after `actor` changed any of it: the `wordsBy` to write. A chat makes them its own. What the
 * person edits stays whose it was — only `ownWords`, said out loud, makes somebody else's text theirs.
 */
export const wordsByAfter = (row, actor, ownWords = false) => (actor !== HUMAN || ownWords === true ? actor : row.wordsBy);
/**
 * The patch that brings an entry or a reply back. What the PERSON had thrown away comes back from a chat without the person's authority: not
 * their words, not pinned, not assigned by them. The replies of an entry go the same way (./change.js restoreEntry).
 */
export const restored = (entry, actor) => ({
  deletedAt: null, deletedBy: null, ...("restoredBy" in entry ? { restoredBy: actor } : {}),
  ...(actor !== HUMAN && entry.deletedBy === HUMAN ? { wordsBy: actor, ...("pinned" in entry ? { pinned: false, pinnedBy: null } : {}), ...(entry.assignedBy === HUMAN ? { assignedBy: actor } : {}) } : {}),
});

// ── Who hears of it ─────────────────────────────────────────────────────────────────────────────────────────────────────
/**
 * The first one who can be reached: of `wanted`, then who assigned the entry, then its author, then the root. Passes over who is in the
 * archive or gone, and `actor`, who did it. `null`: nobody.
 */
export function reach(entry, wanted, { members, rootId, actor = null }) {
  return [...wanted, entry.assignedBy, entry.author, rootId]
    .find((a) => a && a !== actor && (a === HUMAN || (members.has(a) && !members.get(a).archived))) ?? null;
}
/**
 * Who an answer of the person at this entry goes to, before anybody is mentioned: the chats that asked, and who gave the person the task.
 * `unreachable`: those of them in the archive; the next one who can be reached hears it `instead` (null: nobody). `askers`: chat ids.
 */
export function answerTargets(entry, askers, { members, rootId }) {
  const wanted = [...new Set([...askers, ...(entry.assignee === HUMAN && entry.assignedBy ? [entry.assignedBy] : [])])].filter((a) => a !== HUMAN && members.has(a));
  const unreachable = wanted.filter((a) => members.get(a).archived);
  const to = new Set(wanted.filter((a) => !members.get(a).archived));
  const instead = unreachable.length ? reach(entry, [], { members, rootId, actor: HUMAN }) : null;
  if (instead) to.add(instead);
  return { to: [...to], unreachable, instead };
}
/** Does the entry wait for the person? A question is open, or an unfinished task of theirs that waits for nothing. */
export const isForPerson = (entry, askers, waitsFor) => !entry.deletedAt && (askers.length > 0 || (entry.assignee === HUMAN && isTask(entry) && entry.status !== "done" && !waitsFor.length));
