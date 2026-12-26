// How a text reaches the Codex CLI (connectors/codex.js codexInputOf). As the last argument of `codex exec` two texts do not arrive: one
// above 128 KiB fails the start on Linux (E2BIG), one that begins with a dash is an unknown option to the CLI. Both go over stdin. The
// fake of chat-tree-harness.mjs behaves like the real CLI measured at 0.179.0: a dash refused, `-` = stdin, 1,048,576 characters at most.
//
//   (1) what goes as an argument, what over stdin: the border, bytes instead of characters, a dash, nothing
//   (2) a chat: a list and a long paste arrive verbatim, in the first turn and in the thread that is resumed
//   (3) a long conversation is compacted, and the chat goes on with the summary
//   (4) a conversation longer than one input: its oldest rounds drop out, and it is compacted all the same
//   (5) a oneshot whose text begins with a dash
//
// Counter-tests (sabotage => red):
//   codexInputOf: without the length                                 => (1), (2) and (3) "no argument above the border"
//   codexInputOf: length in characters                               => (1)
//   codexInputOf: without the dash                                   => (1), (2), (5)
//   runChatCodex: closeStdin instead of handOver                     => (2)
//   runOnceCodex: closeStdin instead of handOver                     => (3), (5)
//   too-long.js without the line of the Codex CLI                    => (4)
//
// Run:  node --test --test-reporter=tap server/backend/test/codex-input.test.js
process.env.CBASE_SWEEP_MS = String(24 * 3_600_000);

import assert from "node:assert/strict";
import test from "node:test";

import * as store from "../electron/server/store.js";
import { codexInputOf, runOnceCodex } from "../electron/server/providers/connectors/codex.js";
import { plan, withProviders } from "./chat-tree-harness.mjs";

const BORDER = 128 * 1024 - 1; // what Linux takes for one argument, its closing zero byte not counted

test("(1) an argument, or stdin", () => {
  const over = (t) => codexInputOf(t).stdin !== null;
  assert.deepEqual([over("a".repeat(BORDER)), over("a".repeat(BORDER + 1)), over("\u20ac".repeat(50_000))], [false, true, true]);
  assert.deepEqual(["- one\n- two", "---", "-"].map(codexInputOf), ["- one\n- two", "---", "-"].map((stdin) => ({ argument: "-", stdin })));
  assert.deepEqual(["", undefined, " - one"].map(codexInputOf), ["", "", " - one"].map((argument) => ({ argument, stdin: null })));
});

test("(2) a list and a long paste arrive as they were written", async () => {
  await withProviders(async ({ call, chatAt, turns, waitForQuiet }) => {
    const chat = await chatAt("codex");
    const paste = `${"\u20ac line of a log \n".repeat(12_000)}`;
    const said = [`${paste}${plan([["say", "ONE"]])}`, `- first\n- second ${plan([["say", "TWO"]])}`, `${paste}${plan([["say", "THREE"]])}`];
    for (const text of said) { await call("POST", `/api/chats/${chat.id}/message`, { text }); await waitForQuiet(); }
    const seen = turns();
    assert.equal(seen.length, 3);
    for (const [i, t] of seen.entries()) {
      assert.ok(t.text.includes(said[i]), `turn ${i + 1} is verbatim`);
      assert.ok(t.argument <= BORDER, `turn ${i + 1}: no argument above the border (${t.argument})`);
    }
    assert.deepEqual(seen.map((t) => Boolean(t.resume)), [false, true, true]);
    assert.ok(seen[1].text.startsWith("- "), "the instrument: this one begins with the dash");
  });
});

for (const [n, what, rows] of [[3, "a long conversation", 60], [4, "a conversation longer than one input", 200]]) {
  test(`(${n}) ${what} is compacted, and the chat goes on`, async () => {
    await withProviders(async ({ call, chatAt, turns, waitForQuiet, write }) => {
      const chat = await chatAt("codex");
      await write(chat.id, [["say", "BEGIN"]]);
      await waitForQuiet();
      for (let i = 0; i < rows; i++) store.addMessage(chat.id, i % 2 ? "assistant" : "user", `row ${i} ${"word ".repeat(1_600)}`);
      const before = turns().length;
      const r = await call("POST", `/api/chats/${chat.id}/compact`, {});
      assert.equal(r.status, 200, JSON.stringify(r.body));
      const asked = turns().slice(before);
      assert.equal(asked.length, 1, "one request reached the model");
      assert.ok(asked[0].bytes > BORDER, `the instrument: longer than an argument (${asked[0].bytes})`);
      assert.ok(asked[0].argument <= BORDER, "no argument above the border");
      assert.deepEqual([asked[0].text.includes("row 0 "), asked[0].text.includes(`row ${rows - 3} `)], [n === 3, true]); // the last round stays verbatim
      await write(chat.id, [["say", "ON"]]);
      await waitForQuiet();
      const next = turns().at(-1);
      assert.equal(next.resume, null, "a new thread");
      assert.match(next.text, /SUMMARY-OF-CODEX/);
    });
  });
}

test("(5) a oneshot whose text begins with a dash", async () => {
  await withProviders(async ({ turns, root }) => {
    const text = "- a list\n- of two";
    assert.equal(await runOnceCodex(text, { cwd: root, timeoutMs: 60_000 }), "SUMMARY-OF-CODEX");
    assert.equal(turns().at(-1).text, text);
  });
});
