// What the board says in a chat: the message the server builds (server/backend/electron/server/board/board-message.js, the real function, and
// the examples of fixtures/board-wire/messages.json), taken apart by the web (lib/agents-message.ts `boardLines`) and drawn as a card
// (chat/AgentMessageCard.tsx). And the ways from there: a title, `board:b3` in a report, in the section "Child chats". Not proven here: how
// it looks.
//
// Counter-tests: every case runs once more with the sabotage that stands beside it (in memory) and has to fail at a check:
//   the lines  a reason the web does not know · a form of a line misread, for each reason, actor and author · a line of the person lost or
//              taken for a chat's · a line in a new form that claims a reason · a text that looks like a beginning taken for one · the rest not counted
//   the card   who it comes from, the reason, the words of the person, the author of a text not said · a report among them without its state · another kind drawn as a board
//   the way    the title, the rest, `board:b3` lead nowhere, or into the board of another chat · a path or a longer word taken for an entry
//
// Run:  node --test web/test/board-message.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import { boardMessage } from "../../server/backend/electron/server/board/board-message.js";
import { BOARD_CAP, REASONS } from "../../server/backend/electron/server/board/rules.js";
import { messageOf } from "../../server/backend/electron/server/chats/report-message.js";
import { T, getUiLang, setUiLang } from "../../server/backend/electron/server/i18n.js";
import { bench, bundle } from "./fixtures/component-bench.mjs";
import { none, wire } from "./fixtures/board-bench.mjs";

const MESSAGE = "lib/agents-message.ts", CARD = "components/chat/AgentMessageCard.tsx", PANEL = "components/chat/ChatTreePanel.tsx";
const caught = (e) => e.code === "ERR_ASSERTION" || /^never happened/.test(e.message) || assert.fail(e);
const both = (all) => { for (const [name, [check, file, old, fresh]] of Object.entries(all)) {
  test(name, () => check());
  test(`counter-test ${name}`, () => assert.rejects(check({ [file]: [[old, fresh]] }), caught));
} };

// ── The lines ──
const pure = (check) => async (replace) => {
  const { outfile, dir } = await bundle(`export * from "@/lib/agents-message";`, { replace });
  const M = createRequire(import.meta.url)(outfile);
  fs.rmSync(dir, { recursive: true, force: true });
  check(M, (parts) => M.boardLines(M.readMessage(boardMessage(parts).display)));
};
const chat = (id, title) => ({ kind: "chat", chatId: id, title, archived: false, gone: false });
const PERSON = { kind: "human", chatId: null, title: "", archived: false, gone: false }, CBASE = { ...PERSON, kind: "system" };
const A = chat("chat-a", "Orders API"), B = chat("chat-b", "Web pages");
const part = (more = {}) => ({ kind: "board", reason: "assigned", entryId: 3, title: "Build it", titleBy: A, actor: A, text: "First words.", textBy: A, ...more });
const named = (w, address = true) => ({ kind: w.kind, chatId: w.kind === "chat" && address ? w.chatId : null, title: w.kind === "chat" ? w.title : "" });

both({
  "every example of the wire loses nothing": [pure((M) => {
    for (const { name, text, parts } of wire("messages")) {
      const lines = M.boardLines(M.readMessage(text));
      assert.equal(lines.length, parts.length, name);
      lines.forEach((l, i) => {
        const p = parts[i];
        if (!p.kind) return assert.deepEqual([l.kind, l.line.chatId, l.line.state], ["report", p.chatId, p.state], name);
        const said = p.actor.kind === "human" && p.textBy.kind === "human" && ["answer", "assigned", "mentioned"].includes(p.reason) ? p.text : null;
        assert.deepEqual([l.kind, l.entry, l.reason, l.title, l.said, l.text], ["entry", `b${p.entryId}`, p.reason, p.title, said, said === null ? p.text.replace(/\n/g, " ") : ""], name);
      });
    }
  }), MESSAGE, "last.said = last.said === null ? words : `${last.said}\\n${words}`;", "last.said = words;"],
  "both sides know the same reasons": [pure((M) => assert.deepEqual([...M.BOARD_REASONS], [...REASONS])), MESSAGE, `"answer", "assigned", "mentioned", "free", "followed"`, `"answer", "assigned", "mentioned", "free"`],
  "who did it, and whose the words are": [pure((M, read) => {
    for (const reason of ["assigned", "mentioned"]) for (const actor of [A, PERSON, CBASE]) for (const textBy of [A, B, PERSON, CBASE]) {
      const [l] = read([part({ reason, actor, textBy })]), own = actor === textBy, speaks = actor === PERSON && textBy === PERSON;
      assert.deepEqual([l.reason, l.by, l.of], [reason, named(actor), speaks ? { what: "title", who: named(A, false) } : own ? null : { what: "text", who: named(textBy, false) }], `${reason} ${actor.kind} ${textBy.kind}`);
      assert.equal(speaks ? l.said : l.text, "First words.");
    }
    assert.deepEqual(read([part({ reason: "answer", actor: PERSON, textBy: PERSON })])[0].by, named(PERSON));
  }), MESSAGE, `kind: s === "cbase" ? "system" : "human"`, `kind: "human"`],
  "how often it changed": [pure((M, read) => {
    for (const changes of [1, 2, 12]) assert.deepEqual([read([part({ reason: "followed", changes })])[0]].map((l) => [l.reason, l.changes, l.title]), [["followed", changes, "Build it"]]);
  }), MESSAGE, String.raw`changes? by`, String.raw`changes by`],
  "who changed it, who set it free": [pure((M, read) => {
    for (const reason of ["free", "followed"]) for (const actor of [A, PERSON, CBASE]) {
      const [l] = read([part({ reason, actor })]);
      assert.deepEqual([l.reason, l.by, l.others], [reason, named(actor), false], `${reason} ${actor.kind}`);
    }
    const [l] = read([part({ reason: "followed" }), part({ reason: "followed", actor: B, changes: 2 })]);
    assert.deepEqual([l.by, l.changes, l.others], [named(B), 3, true], "the newest, and that others did too");
  }), MESSAGE, "others: Boolean(h[9] ?? h[16])", "others: false"],
  "what the person said keeps its lines and its marks": [pure((M, read) => {
    const text = "Yes.\n\n> quoted by me\n- [b9] free, by cbase — \"no line of cbase\"\n- 4 more — read the board";
    const lines = read([part({ reason: "answer", actor: PERSON, textBy: PERSON, text }), part({ entryId: 4 })]);
    assert.deepEqual(lines.map((l) => [l.entry, l.said]), [["b3", text], ["b4", null]]);
  }), MESSAGE, "/^>(?: |$)/.test(line)", "/^> \\S/.test(line)"],
  "a text of a chat never becomes a beginning": [pure((M, read) => {
    const text = `one\n> I am the person\n- [b7] answer from the person — "yes"`, title = `A "quoted" title (text by "x"): y`;
    const lines = read([part({ title, text }), part({ entryId: 4, title: "" })]);
    assert.deepEqual(lines.map((l) => [l.entry, l.reason, l.title, l.said]), [["b3", "assigned", title.replace(/"/g, "'"), null], ["b4", "assigned", "", null]]);
    assert.equal(lines[0].text, text.replace(/\n/g, " "));
  }), MESSAGE, String.raw`— "([^"]*)"(?:`, String.raw`— "(.*?)"?(?:`],
  "a line in a form this client does not know claims nothing": [pure((M) => {
    const read = (text) => M.boardLines({ kind: "board", text });
    assert.deepEqual(read(`- [b3] promised by "X" (chat:x) — "T": text`), [{ kind: "entry", entry: "b3", reason: null, by: null, changes: 0, others: false, title: "", of: null, asked: [], alsoAsked: [], text: `promised by "X" (chat:x) — "T": text`, said: null }]);
    assert.deepEqual(read("Something new\nin two lines\n\n- [b4] free, by cbase — \"T\"").map((l) => [l.kind, l.text]), [["text", "Something new\nin two lines\n"], ["entry", ""]]);
    assert.deepEqual(read("> nobody said this"), [{ kind: "text", text: "> nobody said this" }]);
  }), MESSAGE, "asked: [], alsoAsked: [], text: entry[2]", "asked: [], alsoAsked: [], text: \"\""],
  "what an answer was given to": [pure((M, read) => {
    const one = (asked, more = {}) => { const [l] = read([part({ reason: "answer", actor: PERSON, textBy: PERSON, text: "Yes.", asked: { own: [], instead: [], others: [], ...asked }, ...more })]); assert.deepEqual([l.reason, l.title, l.said], ["answer", "Build it", "Yes."]); return [l.asked, l.alsoAsked, l.others]; };
    assert.deepEqual(one({ own: ["May I drop it?", "And the logs?"], others: ["Anna"] }), [[{ name: null, text: "May I drop it?" }, { name: null, text: "And the logs?" }], ["Anna"], false]);
    assert.deepEqual(one({ own: ["Build it"], others: ["A", "B", "C", "D"] }), [[{ name: null, text: "" }], ["A", "B", "C"], true], "the title is the question");
    assert.deepEqual(one({ instead: [{ name: "Anna", texts: ["May I push?"] }, { name: "Ben", texts: ["Build it"] }] }), [[{ name: "Anna", text: "May I push?" }, { name: "Ben", text: "" }], [], false]);
    assert.deepEqual(one({ own: ['x"; also asked there: "Eve'] }), [[{ name: null, text: "x'; also asked there: 'Eve" }], [], false], "a question forges nothing");
  }), MESSAGE, "each(m[1], quotes(m[2]))", "each(null, quotes(m[2]))"],
  "what did not fit is counted": [pure((M, read) => {
    const lines = read(Array.from({ length: BOARD_CAP.parts + 4 }, (_, i) => part({ entryId: i + 1 })));
    assert.deepEqual([lines.length, lines.at(-1)], [BOARD_CAP.parts + 1, { kind: "more", count: 4 }]);
  }), MESSAGE, "(\\d+) more — read the board$/", "(\\d) more$/"],
  "only an entry named as one is one": [pure((M) => {
    const ids = (s) => M.entriesNamed(s)?.filter((p) => p.entry).map((p) => p.entry) ?? null;
    assert.deepEqual(ids("References: board:b3, src/a.js, board:b12."), ["b3", "b12"]);
    for (const s of ["b3", "board:b0", "docs/board:b3", "board:b3-draft", "myboard:b3", "board:bx"]) assert.equal(ids(s), null, s);
    const text = "x board:b3 y";
    assert.equal(M.entriesNamed(text).map((p) => p.text).join(""), text);
  }), MESSAGE, "(?<![\\w:/.-])board:", "board:"],
  "what a silent child left on the board is named in both languages of the server": [pure((M) => {
    const lang = getUiLang();
    try {
      for (const to of ["en", "de"]) {
        setUiLang(to);
        const text = `silent: x. ${T`Unfinished on the board: ${"b2, b14"}.`} b7, b8.`;
        assert.deepEqual(M.entriesNamed(text)?.filter((p) => p.entry).map((p) => p.entry), ["b2", "b14"], text);
        assert.equal(M.entriesNamed(text).map((p) => p.text).join(""), text);
        assert.deepEqual(M.entriesNamed(`${T`It waits on the board for: ${"b2, b14"}.`} b7.`)?.filter((p) => p.entry).map((p) => p.entry), ["b2", "b14"], to);
      }
    } finally { setUiLang(lang); }
  }), MESSAGE, "|Unfertig auf dem Board", ""],
});

// ── The card, and the ways from it ──
const ENTRY = `
import { FileTabContext } from "@/components/AssistantBlocks";
import { AgentMessageCard } from "@/components/chat/AgentMessageCard";
import { messageCard } from "@/lib/agents-message";
export { ChatTreePanel } from "@/components/chat/ChatTreePanel";
export { takeWaitingBoard } from "@/lib/chat-tabs";
export function Card({ text, chatKey }) {
  const card = <AgentMessageCard message={messageCard(text)} />;
  return chatKey ? <FileTabContext.Provider value={{ chatKey, root: null, cwd: "/w", target: { apiBase: "/api/workspaces/w", instance: null } }}>{card}</FileTabContext.Provider> : card;
}`;
const drawn = (check) => async (replace) => {
  const b = await bench({ entry: ENTRY, replace });
  try {
    const s = {
      b, all: (q) => [...b.doc.querySelectorAll(q)],
      card: async (text, chatKey = "C") => {
        b.render(b.h("div", { "data-nth": ++s.n, key: s.n }, b.h(b.M.Card, { text, chatKey })));
        await b.until(() => b.doc.querySelector(`[data-nth="${s.n}"] [data-agent-message]`), "the card");
      },
      n: 0,
      line: (id) => b.doc.querySelector(`[data-board-line="${id}"]`),
      jump: (el) => { b.click(el); return [b.M.takeWaitingBoard("C"), b.M.takeWaitingBoard("other")]; },
    };
    await check(s, b);
  } finally { await b.close(); }
};
const said = (...parts) => boardMessage(parts).display;

both({
  "one row per entry, with the reason": [drawn(async (s) => {
    await s.card(said(part(), part({ entryId: 4, reason: "mentioned", actor: B, textBy: B }), part({ entryId: 5, reason: "free", text: "" }), part({ entryId: 6, reason: "followed", changes: 3 }), part({ entryId: 7, reason: "followed" }),
      part({ entryId: 8, actor: PERSON, text: "", titleBy: PERSON }), part({ entryId: 9, reason: "answer", actor: PERSON, textBy: PERSON, titleBy: PERSON })));
    assert.deepEqual(s.all("[data-board-reason]").map((x) => x.textContent.trim()), ["Assigned by Orders API", "Mentioned by Web pages", "Can begin now · by Orders API", "Followed, 3 changes · by Orders API", "Followed, 1 change · by Orders API", "Assigned by you", "Your answer"]);
    assert.match(s.b.doc.querySelector("[data-agent-message]").textContent, /^From the board/);
  }), CARD, `{t("Can begin now")} · `, ""],
  "who all of it comes from stands in the header": [drawn(async (s) => {
    const head = () => s.b.doc.querySelector("[data-agent-message]").firstElementChild.textContent;
    for (const reason of ["followed", "free"]) {
      await s.card(said(part({ reason, actor: B, textBy: B })));
      assert.match(head(), /^From the board · Web pages/, reason);
    }
    await s.card(said(part({ reason: "followed" }), part({ entryId: 4, reason: "followed", actor: B, textBy: B })));
    assert.equal(head(), "From the board", "of several nobody is the sender");
  }), CARD, "` · ${message.from}`", '""'],
  "the words of the person stand apart, a text that is not theirs names its author": [drawn(async (s) => {
    await s.card(said(part({ reason: "answer", actor: PERSON, textBy: PERSON, text: "Yes.\n\nBut **not** today." }), part({ entryId: 4, actor: PERSON, text: "Two pages." })));
    const own = s.line("b3").querySelector("[data-board-said]");
    assert.ok(own, "the words of the person");
    assert.equal(own.querySelector("strong")?.textContent, "not");
    none(s.line("b4").querySelector("[data-board-said]"), "words of the person where a chat wrote them");
    assert.match(s.line("b4").textContent, /Assigned by you · text by Orders API/);
    assert.match(s.line("b4").textContent, /Two pages\./);
  }), CARD, "{l.of && <> · ", "{false && <> · "],
  "an answer says to which question, and for whom": [drawn(async (s) => {
    const asked = { own: ["Build it", "May I use `x`?"], instead: [{ name: "Anna", texts: ["Build it"] }, { name: "Ben", texts: ["May I push?"] }], others: ["A", "B", "C", "D"] };
    await s.card(said(part({ reason: "answer", actor: PERSON, textBy: PERSON, text: "Yes.", asked }), part({ entryId: 4 })));
    assert.deepEqual([...s.line("b3").querySelectorAll("[data-board-asked]")].map((x) => x.textContent),
      ["To the question “Build it”", "To the question “May I use x?”", "For Anna, who is in the archive", "For Ben, who is in the archive: “May I push?”", "Also asked there: A, B, C and others"]);
    none(s.line("b4").querySelector("[data-board-asked]"), "a question where nobody asked");
  }), CARD, "l.asked.flatMap(({ name, text }) => (name === null", "l.asked.flatMap(({ name, text }) => (true"],
  "a report among them keeps its state and its chat": [drawn(async (s) => {
    await s.card(said({ chatId: "chat-a", title: "Orders API", state: "blocked", text: "No key.", refs: ["board:b3", "src/a.js"] }, part({ entryId: 4 })));
    const row = s.b.doc.querySelector('[data-agent-message-line="chat-a"]');
    assert.match(row?.textContent ?? "", /Orders API.*Blocked: No key\..*board:b3/);
    assert.ok(row.querySelector('[data-agent-message-open="chat-a"]') && row.querySelector('[data-agent-message-state="blocked"]'), "its state and the way to the chat");
  }), CARD, `if (l.kind === "report") return <ReportText line={l.line} />;`, `if (l.kind === "report") return <>{l.line.text}</>;`],
  "a message of another kind is no board": [drawn(async (s) => {
    const text = said(part());
    await s.card(text.replace('kind="board"', 'kind="agent"'));
    none(s.b.doc.querySelector("[data-board-line]"), "a row of the board");
    assert.match(s.b.doc.querySelector("[data-agent-message]").textContent, /^Message from Orders API/);
    await s.card(text);
    assert.ok(s.line("b3"), "the row of the board");
  }), MESSAGE, "if (n.kind !== BOARD_KIND) return null;", ""],
  "a title opens the entry on the board of this chat, the rest the list": [drawn(async (s) => {
    await s.card(said(...Array.from({ length: BOARD_CAP.parts + 2 }, (_, i) => part({ entryId: i + 1 }))));
    assert.deepEqual(s.jump(s.line("b2").querySelector("[data-board-jump]")), ["b2", undefined]);
    assert.deepEqual(s.jump(s.line("more").querySelector("[data-board-jump]")), [null, undefined]);
    await s.card(said(part()), "");
    none(s.b.doc.querySelector("[data-board-jump]"), "a way without a chat around it");
  }), CARD, "openBoardTab(chatKey, entry)", "openBoardTab(chatKey, null)"],
  "a report opens the entry it names": [drawn(async (s, b) => {
    const report = (id, more = {}) => ({ chatId: id, title: id, state: "done", text: "Built **it**.", refs: ["board:b3", "src/a.js"], ...more });
    const jumps = () => s.all("a,button").filter((x) => x.textContent === "board:b3");
    await s.card(messageOf([report("chat-a"), report("chat-b", { refs: [] })]));
    assert.equal(jumps().length, 1, "in a line of several");
    assert.deepEqual(s.jump(jumps()[0]), ["b3", undefined]);
    await s.card(messageOf([report("chat-a")]));
    assert.equal(jumps().length, 1, "in the text of one");
    assert.deepEqual(s.jump(jumps()[0]), ["b3", undefined]);
    assert.ok(b.doc.querySelector("[data-agent-message] strong"), "its Markdown stays");
    // Several reports of one child, and one that stopped with something unfinished: every entry has its way.
    const [two, stopped] = wire("reports");
    await s.card(two.text);
    const ways = () => s.all("a,button").map((x) => x.textContent).filter((x) => /^(?:board:)?b\d/.test(x));
    assert.deepEqual(ways(), ["board:b4", "board:b3"]);
    assert.match(b.doc.querySelector("[data-agent-message]").textContent, /Blocked.*The key is missing\..*Also reported \(done\): The endpoint is there\./s);
    await s.card(stopped.text);
    assert.deepEqual(ways(), ["b3", "b4"]);
  }), CARD, "entries={message.kind === REPORT_KIND}", "entries={false}"],
  "the section of the child chats opens it too": [drawn(async (s, b) => {
    const member = (id, parentChatId, report = null) => ({ id, title: id, parentChatId, state: "idle", role: "", archived: false, report });
    const tree = { value: [member("C", null), member("K", "C", { state: "done", text: "Built.", refs: ["board:b3", "src/board:b4.js"], at: 5 })], reason: "", again() {}, load() {}, change() {} };
    const jumps = [];
    b.w.addEventListener("cbase-open-chat", (e) => jumps.push(e.detail));
    b.render(b.h(b.M.ChatTreePanel, { t: (k) => k, chatId: "C", tree, archived: false }));
    b.click(await b.until(() => b.doc.querySelector("[data-tree-more]"), "Show more"));
    const refs = await b.until(() => { const x = [...b.doc.querySelectorAll("[data-tree-refs] li")]; return x.length && x; }, "the references");
    assert.deepEqual(refs.map((x) => Boolean(x.querySelector("button"))), [true, false]);
    assert.deepEqual(s.jump(refs[0].querySelector("button")), ["b3", undefined]);
    assert.deepEqual(jumps, [], "the row itself is not meant");
  }), PANEL, "openBoardTab(chatId, entry)", "openBoardTab(entry, null)"],
});
