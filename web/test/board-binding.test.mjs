// The board exists twice: the server's rules (server/backend/electron/server/board/) and the web client's reading of them (lib/api/board.ts,
// lib/board.ts). Both are EXECUTED here and held against each other, so that a status, a limit, a kind of the history or a field one side
// gets stays no secret to the other:
//   words      the statuses, the kinds of an actor, the kinds of the history that are no wording, the limits, the addresses, a tag's key
//   forms      every answer of the fixtures goes through the client and loses no field and no value
//   changes    whatever the form can send is read by the server without a refusal, and what the form calls too much the server refuses too
//   circles    what the form offers to wait for the server accepts, what it does not offer the server refuses
//
// Counter-tests: every case runs once more with the sabotage that stands beside it, in the client in memory.
// Not here: the reasons and the lines of the waking message: board-message.test.mjs.
//
// Run:  node --test web/test/board-binding.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { bundle } from "./fixtures/component-bench.mjs";
import * as RULES from "../../server/backend/electron/server/board/rules.js";
import { whoOf } from "../../server/backend/electron/server/board/wire.js";

const wire = (name) => JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "../../server/backend/test/fixtures/board-wire", `${name}.json`), "utf8"));
const BOARD = wire("board"), ENTRIES = wire("entries"), VERSIONS = wire("versions"), TRASH = wire("trash");
const API = "lib/api/board.ts", LIB = "lib/board.ts";
async function load(replace) {
  const { outfile, dir } = await bundle(`export * from "@/lib/api/board"; export * from "@/lib/board";`, { replace });
  globalThis.window ??= globalThis;
  const M = createRequire(import.meta.url)(outfile);
  fs.rmSync(dir, { recursive: true, force: true });
  return M;
}
/** The fields of `raw` as the client has them; `limits` of its own choosing. */
const same = (client, raw, what) => assert.deepEqual(Object.fromEntries(Object.keys(raw).map((k) => [k, client[k]])), raw, what);
const server = (e) => ({ ...e, id: RULES.entryId(e.id), after: e.after.map(RULES.entryId), deletedAt: null });

const CASES = {
  "the statuses": [(M) => assert.deepEqual([[...M.BOARD_STATUSES], Object.keys(M.BOARD_STATUS_WORD)], [[...RULES.STATUSES], [...RULES.STATUSES]]), API, `["open", "in_progress", "blocked", "done"] as const`, `["open", "in_progress", "done"] as const`],
  "the limits": [(M) => {
    for (const [k, v] of Object.entries(M.BOARD_LIMITS)) assert.equal(v, RULES.BOARD_CAP[k], k);
    assert.deepEqual(M.normBoard({ entries: [], members: [], limits: { ...RULES.BOARD_CAP, title: 77 } }).limits.title, 77, "the server's own number wins");
  }, API, "reply: 4000", "reply: 8000"],
  "the kinds of the history": [(M) => {
    // A row with a text is a wording, not an event (wire.js `versionsOf`); a report is a reply.
    const wordings = ["create", "text", "reply", "reply_text", "report"];
    assert.deepEqual([...M.BOARD_EVENT_KINDS].sort(), RULES.LOG_KINDS.filter((k) => !wordings.includes(k)).sort());
  }, API, `"links", "delete"`, `"delete"`],
  "who somebody is, and their address": [(M) => {
    const members = new Map([["a", { id: "a", title: "A", archived: true }]]);
    for (const [actor, address] of [[RULES.HUMAN, "human"], ["a", "chat:a"], ["x", "chat:x"]]) {
      const who = whoOf(actor, members);
      assert.deepEqual(M.normBoardWho(who), who);
      assert.equal(M.addressOf(M.normBoardWho(who)), address);
      assert.equal(RULES.actorOf(address), actor);
    }
    assert.deepEqual(M.normBoardWho(whoOf(RULES.SYSTEM, members)), whoOf(RULES.SYSTEM, members));
  }, API, `["human", "chat", "system"]`, `["human", "chat"]`],
  "two spellings of a tag": [(M) => { for (const x of [" API ", "cafe\u0301", "caf\u00e9", "Web"]) assert.equal(M.tagKey(x), RULES.tagKey(x)); }, LIB, `tag.normalize("NFC")`, "tag"],

  "a board, its entries, the trash lose nothing": [(M) => {
    for (const raw of [BOARD.board, BOARD.archived, BOARD.none]) {
      const b = M.normBoard(raw);
      same({ ...b, limits: raw.limits }, raw, raw.rootId);
    }
    for (const [id, { entry }] of Object.entries(ENTRIES)) assert.deepEqual(M.normBoardEntry(entry), entry, id);
    assert.deepEqual(M.normTrash(TRASH), TRASH.entries);
    assert.deepEqual(M.boardEventOf(BOARD.event), (({ rootId, version, chatIds }) => ({ rootId, version, chatIds }))(BOARD.event));
  }, API, "restoredBy: normBoardWho(r.restoredBy)", "restoredBy: null"],
  "the history loses nothing": [(M) => {
    for (const [id, raw] of Object.entries(VERSIONS)) {
      const h = M.normBoardHistory(raw);
      assert.deepEqual(h.versions, raw.versions.map((v) => ({ replyN: null, ...v })), id);
      assert.deepEqual(h.events, raw.events, id);
    }
  }, API, "replyN: num(r.replyN) || null", "replyN: null"],

  "what the form can send the server reads": [(M) => {
    const full = { title: " Title ", text: "Text for @Orders API", status: "blocked", assignee: "chat:chat-api", after: ["b3"], refs: ["docs/a.md", "b2"], tags: ["api", "web"], pinned: true, ownWords: true, mentions: [{ address: "chat:chat-api", label: "Orders API" }] };
    for (const [id, { entry }] of Object.entries(ENTRIES)) {
      const base = M.formOf(M.normBoardEntry(entry)), change = M.changeOf(base, full), read = RULES.readFields(change);
      assert.equal(read.problem, undefined, id);
      const asked = Object.keys(change).filter((k) => k !== "ownWords").sort();
      assert.deepEqual(Object.keys(read.fields).sort(), asked, "every field is one the server knows");
      assert.deepEqual(RULES.readFields(M.changeOf(M.formOf(M.normBoardEntry({ ...entry, assignee: ENTRIES.b3.entry.assignee })), { ...full, assignee: "" })).fields.assignee, null);
    }
    const { fields } = RULES.readFields(M.changeOf(M.EMPTY_FORM, full));
    assert.deepEqual([fields.title, fields.assignee, fields.after, fields.mentions], ["Title", "chat-api", [3], ["chat-api"]]);
  }, LIB, "out.mentions = mentions.map((m) => m.address)", "out.mentions = mentions.map((m) => m.label)"],
  "what is too much for one side is too much for the other": [(M) => {
    const limits = M.normBoard(BOARD.board).limits;
    const many = (n, f) => Array.from({ length: n }, (_, i) => f(i));
    const at = {
      title: (n) => ({ title: "\u{1F41D}".repeat(n) }), text: (n) => ({ text: "a".repeat(n) }), after: (n) => ({ after: many(n, (i) => `b${i + 1}`) }),
      refs: (n) => ({ refs: many(n, (i) => `f${i}`) }), ref: (n) => ({ refs: ["a".repeat(n)] }), tags: (n) => ({ tags: many(n, (i) => `t${i}`) }), tag: (n) => ({ tags: ["a".repeat(n)] }),
    };
    for (const [k, make] of Object.entries(at)) for (const n of [limits[k], limits[k] + 1]) {
      const form = { ...M.EMPTY_FORM, ...make(n) };
      assert.equal(M.tooMuch(form, limits).length > 0, RULES.readFields(M.changeOf(M.EMPTY_FORM, form)).problem !== undefined, `${k} ${n}`);
      assert.equal(M.tooMuch(form, limits).length > 0, n > limits[k], `${k} ${n}`);
    }
  }, LIB, "form.tags.some((t) => length(t) > limits.tag)", "false"],
  "what an entry can wait for": [(M) => {
    const entries = M.normBoard(BOARD.board).entries, all = entries.map(server);
    for (const e of [...entries, null]) {
      const offered = new Set(M.possiblePrerequisites(e?.id ?? null, entries).map((x) => x.id));
      for (const x of entries) assert.equal(offered.has(x.id), RULES.afterProblem(e && RULES.entryId(e.id), [RULES.entryId(x.id)], all) === null, `${e?.id} waits for ${x.id}`);
    }
  }, LIB, "e.status !== null && !waits.has(e.id)", "!waits.has(e.id)"],
};
for (const [name, [check, file, old, fresh]] of Object.entries(CASES)) {
  test(name, async () => check(await load()));
  test(`counter-test ${name}`, async () => { const M = await load({ [file]: [[old, fresh]] }); assert.throws(() => check(M), (e) => e.code === "ERR_ASSERTION" || assert.fail(e)); });
}
