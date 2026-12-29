// The report of a child chat, bound between server and web: the server BUILDS the message (chats/report-message.js, the real function),
// the web READS it (lib/agents-message.ts, lib/chat-report.ts, bundled). And both know the same states.
//
// Counter-tests (shown red, reverted): in report-message.js the dash before the state replaced by "-"; the state of one child left out;
// a title with an address left as it is; in report-states.js a state more; in chat-report.ts the word for `silent` taken away;
// in report-message.js the sentence "No report." left out for one child, or put into the lines of several.
//
// Run:  node --test web/test/chat-report-binding.test.mjs
import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import { messageOf, SILENT, STARTED } from "../../server/backend/electron/server/chats/report-message.js";
import { AGENT_STATES, WAKING } from "../../server/backend/electron/server/chats/report-states.js";
import { T, getUiLang, setUiLang } from "../../server/backend/electron/server/i18n.js";
import { bundle } from "./fixtures/component-bench.mjs";

const { outfile, dir } = await bundle(`export { readMessage, reportLines, chatOfAddress } from "@/lib/agents-message"; export { reportWord, rowReport } from "@/lib/chat-report";
export { REPORT_STATES } from "@/lib/api/chat-tree";`);
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const web = createRequire(import.meta.url)(outfile);

const withLanguage = (lang, check) => { const before = getUiLang(); setUiLang(lang); try { check(); } finally { setUiLang(before); } };
const part = (id, state, more = {}) => ({ chatId: id, title: `Chat ${id}`, state, text: `Text of ${id}.`, refs: [], ...more });
const SENT = [...WAKING, SILENT, STARTED];

test("both sides know the same states, and the web has a word for each it can be sent", () => {
  assert.deepEqual([...web.REPORT_STATES].sort(), [...AGENT_STATES, "error", "stopped"].sort());
  for (const s of SENT) assert.ok(web.reportWord(s), `no word for ${s}`);
  // The states that wake a parent are the ones with a sign in the chat list.
  const signs = web.REPORT_STATES.filter((state) => web.rowReport({ parentChatId: "p", report: { state, text: "", refs: [], at: 1 } }, false));
  assert.deepEqual([...signs].sort(), [...WAKING].sort());
});

for (const lang of ["en", "de"]) {
  test(`one child: address and state in the head, the text without either (${lang})`, () => withLanguage(lang, () => {
    for (const state of SENT) {
      const m = web.readMessage(messageOf([part("c1", state, { refs: ["a/b.ts"], branch: "x", dir: "/w" })]));
      assert.equal(web.chatOfAddress(m.address), "c1");
      assert.equal(m.state, state === SILENT ? undefined : state);
      assert.equal(web.reportLines(m), null);
      // Nothing shows a state for a silent child here: its text says that there is no report.
      assert.ok(m.text.startsWith(state === SILENT ? `${T("No report.")} Text of c1.` : "Text of c1."), m.text);
    }
  }));

  test(`several children: one line each, with its chat and the raw state (${lang})`, () => withLanguage(lang, () => {
    const parts = SENT.map((state, i) => part(`c${i}`, state, { title: `A "title" (chat:zz)\nwith a break`, text: "First: x\nsecond — y", refs: ["r"], branch: "b", dir: "/w" }));
    const m = web.readMessage(messageOf(parts));
    assert.equal(web.chatOfAddress(m.address), null);
    assert.equal(m.state, undefined);
    const lines = web.reportLines(m);
    assert.equal(lines.length, parts.length);
    lines.forEach((l, i) => {
      assert.equal(l.state, SENT[i]);
      assert.ok(l.text.includes("First: x second — y"), l.text);
      assert.ok(l.before.trimEnd().endsWith("—"), l.before);
      assert.ok(!l.text.includes(T("No report.")), "the word in front says it already");
    });
    assert.deepEqual(lines.map((l) => l.chatId), parts.map((p) => p.chatId));
  }));
}
