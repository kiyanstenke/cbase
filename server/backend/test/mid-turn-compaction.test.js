// The loop engine compacts when the window runs full — in the MIDDLE of a turn, where no further input follows. The summary alone would leave
// the agent without what it was asked: it keeps the message of the turn word for word, the date, and what stood at the start of the session.
//
//   (1) a chat: after the compaction the request carries the summary, the date, the agenda, the ultracode guide and the turn's message, each
//       once, and says to go on; the turn ends with its own answer; the summary was asked for with the job of every cbase compaction
//   (2) the engine alone, as for a subagent: messages sent into the turn stay as well, an attached image too, a second compaction in the
//       same turn keeps the same; the request to summarise stays within the window; a message that alone would fill it is shortened and says so
//
// Counter-tests (sabotage in providers/engine.js ⇒ red):
//   `asked` not kept                                         => (1) (2)
//   what is sent into the turn not added to `asked`          => (2)
//   images dropped                                           => (2)
//   no date                                                  => (1)
//   `sessionStart` not asked (engine.js or do-run.js), or without looking at what the message carries => (1)
//   the job of compaction-baseline.js replaced by one line   => (1)
//   fitMessages without shortening                           => (2)
//   the message not shortened                                => (2)
process.env.CBASE_SWEEP_MS = String(24 * 3_600_000);

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import * as store from "../electron/server/store.js";
import { runChatViaEngine } from "../electron/server/providers/engine.js";
import { JOB, MID_TURN } from "../electron/server/runs/compaction-baseline.js";
import { readJsonl } from "./jsonl.mjs";
import { plan, withProviders } from "./chat-tree-harness.mjs";

const count = (text, part) => text.split(part).length - 1;

test("(1) a chat goes on with its message, the date, the agenda and the guide", async () => {
  await withProviders(async ({ chatAt, call, write, turns, root, waitForQuiet }) => {
    const c = await chatAt("openrouter");
    await write(c.id, [["tool", "cbase_agenda_write", { steps: [{ op: "fresh", text: "ITEM-ON-THE-AGENDA" }] }], ["say", "ONE"]]);
    await waitForQuiet();
    await call("PATCH", `/api/chats/${c.id}`, { ultracode: true });
    await write(c.id, [["say", "TWO"]]); // carries the guide
    await waitForQuiet();
    await call("POST", `/api/chats/${c.id}/message`, { text: `WORD-FOR-WORD ${plan([["compact"], ["say", "FINISHED"]])}` });
    await waitForQuiet();
    const before = turns().at(-1);
    assert.ok(before.text.includes("WORD-FOR-WORD") && !before.text.includes("cbase-ultracode-guide"), "the turn itself did not carry the guide");
    const [mid, ...more] = readJsonl(path.join(root, "mid-turn.jsonl"));
    assert.equal(more.length, 0);
    assert.deepEqual(["WORD-FOR-WORD", "SUMMARY", "<cbase-agenda", "<cbase-ultracode-guide>", MID_TURN].map((w) => count(mid.text, w)), [1, 1, 1, 1, 1], mid.text.slice(0, 1500));
    assert.equal((mid.text.match(/\[Today is \d{4}-\d\d-\d\d\.\]/g) || []).length, 1, "the date");
    assert.ok(mid.text.includes("ITEM-ON-THE-AGENDA"));
    assert.ok(mid.text.indexOf("SUMMARY") < mid.text.indexOf("WORD-FOR-WORD"));
    assert.equal(store.listMessages(c.id).filter((m) => m.role === "assistant").at(-1).text, "FINISHED");
    const [asked] = readJsonl(path.join(root, "compactions.jsonl"));
    assert.ok(asked.text.includes(JOB) && asked.text.includes("WORD-FOR-WORD"));

    // The first turn after a /compact carries agenda and guide in its own message: not a second time.
    assert.equal((await call("POST", `/api/chats/${c.id}/compact`, {})).status, 200);
    await waitForQuiet();
    await write(c.id, [["compact"], ["say", "x"]]);
    await waitForQuiet();
    const again = readJsonl(path.join(root, "mid-turn.jsonl")).at(-1);
    assert.deepEqual(["<cbase-agenda", "<cbase-ultracode-guide>", MID_TURN].map((w) => count(again.text, w)), [1, 1, 1]);
  });
});

test("(2) the engine alone: messages sent into the turn, an image, a second compaction, sizes", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-mid-turn-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const image = path.join(root, "a.png");
  fs.writeFileSync(image, Buffer.from("89504e470d0a1a0a", "hex"));
  const holder = setInterval(() => {}, 1 << 30);
  t.after(() => clearInterval(holder));
  /** One turn whose rounds report `sizes` as input tokens (window 100,000), a tool call each, then the answer. */
  const run = async (input, sizes, more = {}) => {
    const requests = [], summaries = [];
    let n = 0, handle;
    const conn = {
      id: "fake", label: "fake", models: [{ id: "m1", label: "M1", context: 100_000 }], caps: { ownsAgentLoop: false, nativeToolCalling: true, streaming: false, vision: true },
      cleanEnv: () => ({}), resolveModel: () => "m1", runOnce: async () => "",
      complete: async ({ messages, tools }) => {
        const usage = (i) => ({ input: i, output: 1, cached: 0 });
        if (!tools.length) { summaries.push(messages); return { text: `<summary>SUM-${summaries.length}</summary>`, thinking: "", toolCalls: [], usage: usage(1), stop: "end" }; }
        requests.push(JSON.parse(JSON.stringify(messages)));
        if (n === 0) handle.controlCbase("SENT-INTO-THE-TURN");
        if (n >= sizes.length) return { text: "done", thinking: "", toolCalls: [], usage: usage(1), stop: "end" };
        const id = `c${n}`;
        return { text: "", thinking: "", toolCalls: [{ id, name: "Bash", input: { command: "echo hi" } }], usage: usage(sizes[n++]), stop: "tool_calls" };
      },
    };
    await runChatViaEngine(conn, {
      spec: { cwd: root, input, systemPrompt: "", addDirs: [], permissionMode: "bypassPermissions", mcpServers: {}, model: "", effort: "", engine: {}, transcript: [], ...more },
      onSpawn: (h) => { handle = h; }, onEvent: (e) => { if (e.type === "result") handle.cbaseEndInput(); },
    });
    return { requests, summaries };
  };
  const textOf = (m) => (typeof m.content === "string" ? m.content : m.content.filter((b) => b.type === "text").map((b) => b.text).join("\n"));

  const { requests, summaries } = await run("THE-TASK", [90_000, 1, 90_000], { attachments: [{ path: image, mime: "image/png" }] });
  assert.equal(summaries.length, 2);
  const after = requests.filter((r) => textOf(r[1]).includes(MID_TURN));
  assert.ok(after.length >= 2);
  for (const r of after) {
    assert.deepEqual(["THE-TASK", "SENT-INTO-THE-TURN"].map((w) => count(textOf(r[1]), w)), [1, 1], textOf(r[1]));
    assert.equal(r[1].content.filter((b) => b.type === "image").length, 1, "the image");
  }
  assert.match(textOf(requests.at(-1)[1]), /SUM-2/);

  // A history of large results: the request to summarise has to fit as well.
  const transcript = Array.from({ length: 12 }, (_, i) => [
    { role: "assistant", content: [{ type: "tool_use", id: `t${i}`, name: "Read", input: { file_path: `/f${i}` } }] },
    { role: "user", content: [{ type: "tool_result", tool_use_id: `t${i}`, content: `begin${i} ${"x".repeat(24_000)} end${i}`, is_error: false }] },
  ]).flat();
  const large = await run("THE-TASK", [90_000], { transcript });
  const sent = textOf(large.summaries[0][0]);
  assert.ok(sent.length < 100_000 * 3.5 * 0.7, String(sent.length));
  assert.ok(sent.includes("begin0 ") && sent.includes(" end11") && /shortened for lack of space/.test(sent));

  const long = await run(`BEGIN ${"y".repeat(300_000)} END`, [90_000]);
  const kept = textOf(long.requests.at(-1)[1]);
  assert.ok(kept.length < 100_000 && /BEGIN y/.test(kept) && /shortened for lack of space/.test(kept) && kept.includes("SENT-INTO-THE-TURN"), String(kept.length));
});
