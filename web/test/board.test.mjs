// The board on the web, without a page: what stands where (lib/board.ts), what is remembered of a text not sent (lib/board-draft.ts), what
// is asked of the server and read out of its answer (lib/api/board.ts). The REAL modules, bundled in memory; the board is the one of
// server/backend/test/fixtures/board-wire/. How it is drawn: board-view.test.mjs; that both sides mean the same: board-binding.test.mjs.
//
// Counter-tests: every case runs once more with the sabotage that stands beside it (in memory) and has to fail at a check:
//   the list    a deleted entry counted twice · a pinned entry waits among the others · the done ones not folded away · a tag only in one spelling · "nobody" finds what is
//               no task · an entry written twice · an old answer over a newer board · the marks of the Markdown in the excerpt
//   the texts   an entry of another board as a link · "b2" inside a word · an address in a sentence
//   the answer  two chats of one name with one label · the first chosen of two meant · a mention whose name was deleted is sent · "Shop" woken by "@Shop relaunch" · a chat in the archive offered · who hears it
//               without who was mentioned · who gave the person the task not named because they ask something new
//   the form    "my words" sent without the words · fields sent that nobody touched · the assignee without a task · characters counted as UTF-16 · a circle offered
//   history     every wording called the one of today · a kind this client does not know shown raw
//   the drafts  nothing survives a reload · the drafts of another tree forgotten too · a broken one breaks the form · not cleaned up
//   the routes  a conflict thrown as an error · "no board" as a failure · a failure as "no board" · an unknown word taken for the person's ·
//               one broken row takes the board along · an answer without its list read as "empty"
//
// Run:  node --test web/test/board.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { bundle } from "./fixtures/component-bench.mjs";

const wire = (name) => JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "../../server/backend/test/fixtures/board-wire", `${name}.json`), "utf8"));
const BOARD = wire("board"), ENTRIES = wire("entries"), VERSIONS = wire("versions"), ANSWERS = wire("answers");
/** The version of that board. */
const NOW = BOARD.board.version;
const LIB = "lib/board.ts", DRAFT = "lib/board-draft.ts", API = "lib/api/board.ts", TABS = "lib/chat-tabs.ts";
const ENTRY = `export * from "@/lib/board"; export * from "@/lib/board-draft"; export * from "@/lib/api/board"; export { cleanupCandidates, BOARD_DRAFT_PREFIX } from "@/lib/chat-tabs";`;

function storage() {
  const m = new Map();
  return { get length() { return m.size; }, key: (i) => [...m.keys()][i] ?? null, getItem: (k) => m.get(k) ?? null, setItem: (k, v) => { m.set(k, String(v)); }, removeItem: (k) => { m.delete(k); }, keys: () => [...m.keys()] };
}
const t = (key, p = {}) => key.replace(/##.*$/, "").replace(/\{(\w+)\}/g, (_, k) => String(p[k]));
/** The modules with a fresh storage and a server that answers `answer(method, path, body)` → `[status, json]`. */
async function load(replace) {
  const { outfile, dir } = await bundle(ENTRY, { replace });
  const store = storage(), sent = [];
  for (const [k, v] of Object.entries({ localStorage: store, window: globalThis })) Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
  const M = createRequire(import.meta.url)(outfile);
  const server = { answer: () => [404, { error: "no route" }] };
  globalThis.fetch = async (url, o = {}) => {
    const call = { method: o.method ?? "GET", path: String(url).replace(/^https?:\/\/[^/]+/, ""), body: o.body ? JSON.parse(o.body) : undefined };
    sent.push(call);
    const [status, json] = server.answer(call.method, call.path, call.body);
    return new Response(JSON.stringify(json), { status, headers: { "content-type": "application/json" } });
  };
  fs.rmSync(dir, { recursive: true, force: true });
  return { M, store, sent, server, board: M.normBoard(BOARD.board), entry: (id) => M.normBoardEntry(ENTRIES[id].entry) };
}
const ids = (list) => list.map((e) => e.id);

/** `[check, file, old, fresh]` */
const CASES = {
  "the list has its groups: pinned, for the person, the rest, the done ones folded away": [({ M, board }) => {
    const g = M.boardGroups(board.entries, M.NO_FILTER);
    assert.deepEqual([ids(g.pinned), ids(g.forYou), ids(g.rest), ids(g.done)], [["b1", "b2"], ["b6"], ["b11", "b9", "b8", "b5", "b4", "b3"], ["b7"]]);
  }, LIB, `out[e.pinned ? "pinned" : e.forYou`, `out[e.forYou`],
  "who asks for the done ones gets them unfolded": [({ M, board }) => {
    const g = M.boardGroups(board.entries, { ...M.NO_FILTER, status: "done" });
    assert.deepEqual([ids(g.rest), ids(g.done)], [["b7"], []]);
  }, LIB, ` && filter.status !== "done"`, ""],
  "a tag is found in every spelling, and all filters count together": [({ M, board }) => {
    const of = (f) => M.boardGroups(board.entries, { ...M.NO_FILTER, ...f });
    const all = (g) => [...ids(g.pinned), ...ids(g.forYou), ...ids(g.rest), ...ids(g.done)];
    assert.deepEqual(all(of({ tag: "Api" })), ["b2", "b3"]);
    assert.deepEqual(all(of({ tag: "API", status: "in_progress" })), ["b3"]);
    assert.deepEqual(M.statusCounts(board.entries, M.NO_FILTER), { all: 11 - 1, open: 4, in_progress: 1, blocked: 0, done: 1 });
    assert.equal(M.statusCounts(board.entries, { ...M.NO_FILTER, tag: "api" }).all, 2, "the numbers keep the other filters");
  }, LIB, "tag.normalize(\"NFC\").trim().toLowerCase()", "tag.normalize(\"NFC\").trim()"],
  "by assignee: a chat, the person, nobody": [({ M, board }) => {
    const of = (assignee) => { const g = M.boardGroups(board.entries, { ...M.NO_FILTER, assignee }); return [...ids(g.pinned), ...ids(g.forYou), ...ids(g.rest), ...ids(g.done)]; };
    assert.deepEqual([of("chat:chat-api"), of("human"), of("chat:chat-old")], [["b3"], ["b6"], ["b8"]]);
    assert.deepEqual(of(M.NOBODY), ["b9", "b7"], "tasks without one, not a note");
    assert.deepEqual(M.assigneesOf(board.entries).map(M.addressOf), ["human", "chat:chat-old", "chat:chat-api", "chat:chat-web"], "who has a task, once, the person first");
  }, LIB, "e.status !== null && !e.assignee", "!e.assignee"],
  "a written entry stands at its place at once, a new one behind the pinned ones": [({ M, board }) => {
    const changed = M.withWritten(board, { entry: { ...ENTRIES.b3.entry, title: "Now" }, version: NOW + 1 });
    assert.deepEqual(ids(changed.entries), ids(board.entries));
    assert.equal(changed.entries.find((e) => e.id === "b3").title, "Now");
    assert.equal(changed.entries.find((e) => e.id === "b3").replies, 2, "a list of replies becomes their number");
    const more = M.withWritten(board, { entry: { ...ENTRIES.b4.entry, id: "b12" }, version: NOW + 1 });
    assert.deepEqual(ids(more.entries).slice(0, 4), ["b1", "b2", "b12", "b11"]);
  }, LIB, "known ? board.entries.map((e) => (e.id === head.id ? head : e)) : ", ""],
  "an answer overtaken by a newer board changes nothing": [({ M, board }) => {
    assert.equal(M.withWritten(board, { entry: { ...ENTRIES.b3.entry, title: "Old" }, version: NOW }), board);
  }, LIB, "if (board.version >= version) return board;", ""],
  "a deleted entry is gone at once and counted in the trash, once": [({ M, board }) => {
    const without = M.withoutEntry(board, "b3");
    assert.deepEqual([ids(without.entries).includes("b3"), without.entries.length, without.trash], [false, board.entries.length - 1, board.trash + 1]);
    assert.equal(M.withoutEntry(without, "b3"), without, "a board read after it knows it already");
  }, LIB, "board.entries.some((e) => e.id === id) ? {", "true ? {"],
  "the excerpt loses the marks of its Markdown": [({ M, board }) => {
    assert.equal(M.plainWords(board.entries[0].excerpt), "Every change comes with a test. - Write decisions down here, not in a chat. - Ask me before anything is deleted.");
    assert.equal(M.plainWords("## `GET /orders` see [the page](https://example.com/a) 2 * 3"), "GET /orders see the page 2 * 3");
  }, LIB, `.replace(/\\*\\*|__|\`+|~~/g, "")`, ""],

  "a text names entries of this board and chats": [({ M }) => {
    const parts = M.namedIn("As in b2 and b99, ask chat:chat-api.", (id) => id === "b2");
    assert.deepEqual(parts.map((p) => [p.text, p.target?.kind]), [["As in ", undefined], ["b2", "entry"], [" and b99, ask ", undefined], ["chat:chat-api", "chat"], [".", undefined]]);
    assert.equal(M.namedIn("nothing here", () => true), null);
  }, LIB, `if (target.kind === "entry" && !onBoard(target.id)) continue;`, ""],
  "a word that only looks like an entry is none": [({ M }) => {
    for (const s of ["ab2", "b2b", "/b2", "b2.ts", "#b2", "b0", "x-b2"]) assert.equal(M.namedIn(s, () => true), null, s);
    assert.equal(M.namedIn("(b2)", () => true)[1].text, "b2");
  }, LIB, `(?<![\\p{L}\\p{N}_:/.#@-])(?:b[1-9]`, "(?:b[1-9]"],
  "a reference leads to an entry, a chat, a page or a file": [({ M }) => {
    assert.deepEqual(["b3", "chat:x-1", "https://example.com/a", "docs/a.md:12"].map((r) => M.targetOf(r).kind), ["entry", "chat", "url", "file"]);
  }, LIB, `/^https?:\\/\\//i.test(ref) ? { kind: "url", href: ref } : `, ""],

  "an @ offers the chats of the tree outside the archive, the best match first": [({ M, board }) => {
    assert.deepEqual(M.mentionable(board.members, "", t).map((m) => m.address), ["chat:chat-root", "chat:chat-api", "chat:chat-web"]);
    assert.deepEqual(M.mentionable(board.members, "o", t).map((m) => m.label), ["Orders API", "Shop relaunch"]);
    assert.deepEqual([M.mentionAt("See @or", 7), M.mentionAt("a@b", 3), M.mentionAt("@x y", 4)], [{ query: "or", start: 4 }, null, null]);
  }, LIB, "chatChoices(members, t).filter((m) => !m.archived)", "chatChoices(members, t)"],
  "a mention counts as long as its name stands in the text": [({ M }) => {
    const api = { address: "chat:a", label: "Orders API" }, web = { address: "chat:w", label: "Web pages" };
    assert.deepEqual(M.mentionsLeft("@Orders API please", [api, web, api]), [api]);
    assert.deepEqual(M.mentionsLeft("@Orders APIs", [api]), []);
  }, LIB, "return chosen.filter((m) => there.has(m) && ", "return chosen.filter((m) => "],
  "of two names that begin alike the longer one is meant": [({ M }) => {
    const shop = { address: "chat:s", label: "Shop" }, relaunch = { address: "chat:r", label: "Shop relaunch" };
    assert.deepEqual(M.mentionsLeft("@Shop relaunch, look", [shop, relaunch]), [relaunch]);
    assert.deepEqual(M.mentionsLeft("@Shop and @Shop relaunch", [shop, relaunch]), [shop, relaunch]);
  }, LIB, "b.label.length - a.label.length", "a.label.length - b.label.length"],
  "chats of the same name can be told apart, to choose and in a text": [({ M }) => {
    const m = (id, title, more = {}) => ({ id, title, role: "", state: "idle", archived: false, ...more });
    const all = [m("a", ""), m("b", "", { role: "Writes the guide" }), m("c", "Shop"), m("d", "Untitled (2)"), m("e", "", { state: "running" })];
    const shown = M.mentionable(all, "", t);
    assert.deepEqual(shown.map((x) => [x.address, x.label, x.which]), [["chat:a", "Untitled", "Idle"], ["chat:b", "Untitled (3)", "Writes the guide"], ["chat:c", "Shop", ""], ["chat:d", "Untitled (2)", ""], ["chat:e", "Untitled (4)", "Running"]]);
    const by = (address) => shown.find((x) => x.address === address);
    assert.deepEqual(M.mentionsLeft("@Untitled (3) please", [by("chat:a"), by("chat:b")]).map((x) => x.address), ["chat:b"], "the first was chosen and its name deleted");
  }, LIB, "seen.has(name) && taken.has(label)", "false"],
  "of two mentions with one label the last chosen is meant": [({ M }) => {
    const a = { address: "chat:a", label: "Shop" }, b = { address: "chat:b", label: "Shop" };
    assert.deepEqual(M.mentionsLeft("@Shop please", [a, b]), [b]);
    assert.deepEqual(M.mentionsLeft("@Shop and @Shop", [a, b]), [a, b]);
  }, LIB, "[...chosen].reverse().sort(", "[...chosen].sort("],
  "who hears an answer: who asked, and who is mentioned now": [({ M, board, entry }) => {
    const way = (id, ...labels) => {
      const w = M.answerWay(entry(id), M.mentionable(board.members, "", t).filter((m) => labels.includes(m.label)), board.members, NOW);
      return [w.to.map(M.addressOf), w.unreachable.map(M.addressOf), w.assignee && M.addressOf(w.assignee)];
    };
    assert.deepEqual(way("b6"), [["chat:chat-web"], ["chat:chat-old"], null]);
    assert.deepEqual(way("b6", "Web pages", "Orders API"), [["chat:chat-web", "chat:chat-api"], ["chat:chat-old"], null], "each once");
    assert.deepEqual(way("b3"), [[], [], "chat:chat-api"], "who has the task would not hear it");
    assert.deepEqual(way("b3", "Orders API"), [["chat:chat-api"], [], null]);
    assert.deepEqual(way("b8"), [[], [], null], "one in the archive cannot be woken");
    const gone = M.answerWay(entry("b3"), [{ address: "chat:chat-old", label: "First draft" }, { address: "chat:left", label: "Left" }, { address: "human", label: "you" }], board.members, NOW);
    assert.deepEqual([gone.to, gone.blocked.map((w) => [w.chatId, w.title, w.archived, w.gone])], [[], [["chat-old", "First draft", true, false], ["left", "Left", false, true]]], "with one of these all of it is refused");
    assert.deepEqual([way("b1"), way("b5", "Web pages")], [[["chat:chat-api"], [], null], [["chat:chat-web"], [], null]], "who follows it, each once");
  }, LIB, "if (member && !member.archived) to.set", "if (member) to.set"],
  "who asked after an answer was begun is not answered by it, unless they gave the task or follow": [({ M, board, entry }) => {
    const root = ENTRIES.b3.entry.author, api = ENTRIES.b3.entry.assignee, web = ENTRIES.b6.entry.assignedBy;
    const way = (e, readAt) => { const w = M.answerWay(e, [], board.members, readAt); return [w.to.map(M.addressOf), w.later.map(M.addressOf)]; };
    const asked = { ...entry("b3"), answerGoesTo: [api, root], asks: [{ who: api, version: 7 }, { who: root, version: 9 }] };
    assert.deepEqual([way(asked, 6), way(asked, 7), way(asked, 9)], [[[], ["chat:chat-api", "chat:chat-root"]], [["chat:chat-api"], ["chat:chat-root"]], [["chat:chat-api", "chat:chat-root"], []]]);
    assert.deepEqual(way({ ...asked, followers: [api] }, 6)[0], ["chat:chat-api"]);
    assert.deepEqual(way({ ...entry("b6"), asks: [{ who: web, version: 30 }] }, 17), [["chat:chat-web"], ["chat:chat-web"]], "the person has its task");
  }, LIB, ".filter((a) => a !== gave)", ""],

  "only what was changed is sent": [({ M, entry }) => {
    const base = M.formOf(entry("b3")), send = (part) => M.changeOf(base, { ...base, ...part });
    assert.deepEqual(send({}), {});
    assert.ok(M.isUnchanged(base, { ...base, title: `${base.title} ` }));
    assert.deepEqual(send({ text: "New" }), { text: "New" });
    assert.deepEqual(send({ assignee: "", refs: [], pinned: true }), { assignee: "", refs: [], pinned: true });
    assert.deepEqual(send({ text: "@Web pages look", mentions: [{ address: "chat:chat-web", label: "Web pages" }] }), { text: "@Web pages look", mentions: ["chat:chat-web"] });
    assert.deepEqual(M.changeOf(M.EMPTY_FORM, { ...M.EMPTY_FORM, title: "A" }), { title: "A" }, "a new entry says nothing about an assignee: with one it would be a task");
  }, LIB, "if (form.assignee !== base.assignee) ", ""],
  "what is to count as my words goes along as the form shows it": [({ M, entry }) => {
    const base = M.formOf(entry("b2"));
    assert.deepEqual(M.changeOf(base, { ...base, ownWords: true }), { title: base.title, text: base.text, ownWords: true });
    assert.deepEqual(M.changeOf(base, { ...base, title: "Mine", ownWords: true }), { title: "Mine", text: base.text, ownWords: true });
  }, LIB, "if (form.ownWords || text !== base.text.trim())", "if (text !== base.text.trim())"],
  "whoever is given something has a task": [({ M }) => {
    assert.equal(M.assigned(M.EMPTY_FORM, "human").status, "open");
    assert.equal(M.assigned({ ...M.EMPTY_FORM, status: "blocked" }, "human").status, "blocked");
    assert.equal(M.assigned(M.EMPTY_FORM, "").status, null);
  }, LIB, `status: assignee && !form.status ? "open" : form.status`, "status: form.status"],
  "too long and too many, by field, a character being one": [({ M, board }) => {
    const over = (part) => M.tooMuch({ ...M.EMPTY_FORM, ...part }, board.limits);
    assert.deepEqual(over({ title: "\u{1F41D}".repeat(200) }), []);
    assert.deepEqual(over({ title: "a".repeat(201), text: "a".repeat(8001), refs: ["a".repeat(501)], tags: Array.from({ length: 11 }, (_, i) => `t${i}`) }), ["title", "text", "refs", "tags"]);
  }, LIB, "[...s].length", "s.length"],
  "a list takes a thing once, a tag once in every spelling": [({ M }) => {
    assert.deepEqual(M.added(["API"], "api\n web \n\nWeb", M.tagKey), ["API", "web"]);
    assert.deepEqual(M.added([], "a.md\na.md\nb"), ["a.md", "b"]);
  }, LIB, "key(o) === key(x)", "o === x"],
  "an entry can wait for tasks that do not wait for it": [({ M, board }) => {
    assert.deepEqual(ids(M.possiblePrerequisites(null, board.entries)), ["b9", "b8", "b7", "b6", "b4", "b3"]);
    assert.deepEqual(ids(M.possiblePrerequisites("b3", board.entries)), ["b9", "b8", "b7", "b6"], "b4 waits for b3");
    const chain = board.entries.map((e) => (e.id === "b8" ? { ...e, after: ["b4"] } : e));
    assert.deepEqual(ids(M.possiblePrerequisites("b3", chain)), ["b9", "b7", "b6"], "also over a third");
  }, LIB, "if (e.after.some((a) => waits.has(a))) waits.add(e.id);", ";"],

  "the history: the newest first, and which wording applies now": [({ M }) => {
    const rows = M.historyRows(M.normBoardHistory(VERSIONS.b5));
    assert.deepEqual(rows.map((r) => (r.kind === "event" ? r.event.kind : [r.version.version, r.version.replyN, r.now])), ["delete", [14, 3, true], [13, 1, true], [12, null, true], [11, 2, true], [10, 1, false], [9, null, false]]);
  }, LIB, "const now = !newest.has(version.replyN);", "const now = true;"],
  "what happened, in words": [({ M }) => {
    const name = (raw) => { const w = M.normBoardWho(raw); return w ? M.whoName(w, t) : ""; };
    const say = (kind, detail) => M.eventText({ kind, detail, at: 1, by: null }, name, t);
    const [status] = M.normBoardHistory(VERSIONS.b3).events, [freed] = M.normBoardHistory(VERSIONS.b9).events;
    assert.equal(M.eventText(status, name, t), "Open → In progress");
    assert.equal(M.eventText(freed, name, t), "free again, it had been with A chat that left the tree");
    assert.deepEqual([say("assign", { to: ENTRIES.b3.entry.assignee }), say("assign", { to: null }), say("links", { fields: ["after", "tags"] }), say("delete", { reply: 3 }), say("delete", {})],
      ["assigned to Orders API", "nobody has the task any more", "changed: Waits for, Tags", "reply deleted", "moved to the trash"]);
    assert.equal(M.eventText(M.normBoardHistory({ versions: [], events: [{ at: 1, by: null, kind: "teleport", detail: {} }] }).events[0], name, t), "changed");
  }, LIB, `default: return t("changed");`, `default: return kind;`],

  "a text not sent survives a reload, per tree and place": [({ M, store, entry }) => {
    const base = M.formOf(entry("b3")), draft = { form: { ...base, text: "Mine" }, base, version: 5 };
    M.writeBoardDraft("chat-root", "b3", draft);
    M.writeBoardDraft("chat-root", "b3/reply", { text: "Yes", mentions: [{ address: "chat:a", label: "A" }], version: 11 });
    assert.deepEqual(M.readEntryDraft("chat-root", "b3"), draft);
    assert.deepEqual(M.readReplyDraft("chat-root", "b3/reply"), { text: "Yes", mentions: [{ address: "chat:a", label: "A" }], version: 11 });
    assert.equal(M.readEntryDraft("chat-other", "b3"), null);
    M.writeBoardDraft("chat-root", "b3", null);
    assert.deepEqual(store.keys(), [`${M.BOARD_DRAFT_PREFIX}chat-root|b3/reply`]);
  }, DRAFT, "localStorage.setItem(keyOf(rootId, place), JSON.stringify(draft))", "void 0"],
  "a broken draft is none": [({ M, store }) => {
    for (const raw of ["{", "[]", "7", JSON.stringify({ form: { title: 1 }, base: {}, version: 1 }), JSON.stringify({ form: { title: "a", text: "b" } })]) {
      store.setItem(`${M.BOARD_DRAFT_PREFIX}r|new`, raw);
      assert.equal(M.readEntryDraft("r", "new"), null, raw);
      assert.equal(M.readReplyDraft("r", "new"), null, raw);
    }
    store.setItem(`${M.BOARD_DRAFT_PREFIX}r|new`, JSON.stringify({ form: { title: "a", text: "b", status: "constructor", tags: [1, "x"] }, base: { title: "", text: "" }, version: 0 }));
    const d = M.readEntryDraft("r", "new");
    assert.deepEqual([d.form.status, d.form.tags, d.form.after], [null, ["x"], []]);
  }, DRAFT, `if (typeof f.title !== "string" || typeof f.text !== "string") return null;`, ""],
  "with its chat the drafts of a tree go, no others": [({ M, store }) => {
    for (const root of ["r", "r2"]) M.writeBoardDraft(root, "new", { text: "a", mentions: [] });
    M.writeBoardDraft("r", "b3/reply", { text: "a", mentions: [] });
    M.forgetBoardDrafts("r");
    assert.deepEqual(store.keys(), [`${M.BOARD_DRAFT_PREFIX}r2|new`]);
  }, DRAFT, "k?.startsWith(own)", "k?.startsWith(BOARD_DRAFT_PREFIX)"],
  "the cleanup knows the drafts by their chat": [({ M }) => {
    const key = `${M.BOARD_DRAFT_PREFIX}gone|b3/reply`;
    assert.deepEqual([...M.cleanupCandidates([key, `${M.BOARD_DRAFT_PREFIX}here|new`], new Set(["here"]), true)], [["gone", [key]]]);
  }, TABS, "else if (k.startsWith(BOARD_DRAFT_PREFIX)) chat = k.slice(BOARD_DRAFT_PREFIX.length).split(\"|\")[0];", ""],

  "a change on a stale state comes back with the entry of now": [async ({ M, sent, server }) => {
    const stale = ANSWERS.refusals.find((r) => r.body.code === "STALE");
    server.answer = () => [stale.status, stale.body];
    const r = await M.changeBoardEntry("chat-api", "b3", { text: "x" }, 4);
    assert.deepEqual([r.ok, r.conflict.id, r.conflict.version], [false, "b3", 5]);
    assert.match(r.said, /by Orders API/, "who it was says the server");
    assert.deepEqual(sent, [{ method: "PATCH", path: "/api/chats/chat-api/board/b3", body: { text: "x", version: 4 } }]);
    const other = ANSWERS.refusals.find((x) => x.body.code === "CYCLE");
    server.answer = () => [other.status, other.body];
    await assert.rejects(M.changeBoardEntry("chat-api", "b3", { after: ["b4"] }, 5), /b3 would wait for itself/, "every other refusal is the server's sentence");
  }, API, `if (boardCode(e) !== "STALE") throw e;`, "throw e;"],
  "a chat without a board is told from a board that cannot be read": [async ({ M, server }) => {
    const none = ANSWERS.refusals.find((r) => r.body.code === "NO_BOARD");
    server.answer = () => [none.status, none.body];
    assert.equal(await M.loadBoard("w"), null);
    server.answer = () => [404, { error: "not found" }];
    assert.equal(await M.loadBoard("w"), null, "an older server");
    server.answer = () => [500, { error: "The disk is full." }];
    await assert.rejects(M.loadBoard("w"), /The disk is full/);
    server.answer = () => [200, { version: 3 }];
    await assert.rejects(M.loadBoard("w"), /unexpected response/, "an answer without its list is no empty board");
  }, API, `if (status(e) === 404 || boardCode(e) === "NO_BOARD") return null; throw e;`, "return null;"],
  "an answer without its list is no empty board": [({ M }) => { assert.throws(() => M.normBoard({ version: 3, members: [] }), /unexpected response/); assert.throws(() => M.normTrash({}), /unexpected response/); },
    API, `if (!Array.isArray(v)) throw new Error("/board: unexpected response");`, "if (!Array.isArray(v)) return [];"],
  "only the word \"human\" is the person's": [({ M }) => {
    for (const words of ["person", "HUMAN", undefined, true]) assert.equal(M.normBoardHead({ ...BOARD.board.entries[0], words }).words, "agent", String(words));
    assert.equal(M.normBoardHead(BOARD.board.entries[0]).words, "human");
  }, API, `v === "human" ? "human" : "agent"`, `v === "agent" ? "agent" : "human"`],
  "one broken row does not take the others along": [({ M }) => {
    const b = M.normBoard({ ...BOARD.board, entries: [null, { id: "x" }, BOARD.board.entries[0]], members: [7, BOARD.board.members[0]] });
    assert.deepEqual([b.entries.map((e) => e?.id), b.members.map((m) => m?.id)], [["b1"], ["chat-root"]]);
  }, API, "v.map(one).filter((x): x is T => x !== null)", "(v.map(one) as T[])"],
  "every route is asked as the contract says": [async ({ M, sent, server }) => {
    server.answer = () => [200, ANSWERS.written];
    await M.createBoardEntry("c 1", { title: "A" });
    await M.deleteBoardEntry("c", "b3", 5);
    await M.restoreBoardEntry("c", "b3");
    await M.restoreBoardWording("c", "b3", 4, 5);
    await M.addBoardReply("c", "b3", "Yes", ["chat:a"], 5);
    await M.changeBoardReply("c", "b3", 2, "No", 7);
    await M.deleteBoardReply("c", "b3", 2, 7);
    await M.restoreBoardReply("c", "b3", 2, null);
    await M.restoreBoardReply("c", "b3", 2, 6);
    await M.eraseBoardEntry("c", "b3");
    await M.emptyBoardTrash("c");
    assert.deepEqual(sent.map((c) => [c.method, c.path, c.body]), [
      ["POST", "/api/chats/c%201/board", { title: "A" }], ["DELETE", "/api/chats/c/board/b3?version=5", undefined], ["POST", "/api/chats/c/board/b3/restore", {}],
      ["POST", "/api/chats/c/board/b3/versions/4/restore", { version: 5 }], ["POST", "/api/chats/c/board/b3/replies", { text: "Yes", mentions: ["chat:a"], version: 5 }],
      ["PATCH", "/api/chats/c/board/b3/replies/2", { text: "No", version: 7 }], ["DELETE", "/api/chats/c/board/b3/replies/2?version=7", undefined],
      ["POST", "/api/chats/c/board/b3/replies/2/restore", {}], ["POST", "/api/chats/c/board/b3/replies/2/restore", { toVersion: 6 }],
      ["DELETE", "/api/chats/c/board/b3?final=1", undefined], ["DELETE", "/api/chats/c/board/trash", undefined],
    ]);
  }, API, "?final=1", "?final=0"],
};
test("a chat that left the tree is not called deleted in German, nor are chats called persons", () => {
  const table = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "../src/lib/i18n-de.ts"), "utf8");
  const german = (key) => new RegExp(`^  "${key}": "([^"]+)",$`, "m").exec(table)?.[1] ?? assert.fail(`no German for ${key}`);
  for (const key of ["A chat that left the tree", "a chat that left the tree##by", "a chat that left the tree##to"]) assert.match(german(key), /nicht mehr zum Baum/, key);
  assert.doesNotMatch(german("Everyone"), /Person/);
});
for (const [name, [check, file, old, fresh]] of Object.entries(CASES)) {
  test(name, async () => check(await load()));
  test(`counter-test ${name}`, async () => {
    const env = await load({ [file]: [[old, fresh]] });
    await assert.rejects(async () => check(env), (e) => e.code === "ERR_ASSERTION" || e.code === "STALE" || assert.fail(e));
  });
}
