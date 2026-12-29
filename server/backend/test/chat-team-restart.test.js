// A chat a person put under another one, and the server dies (chats/team.js): the hints of the agents and the reports survive it, each once.
//   (1) moved in the middle of a turn: its report goes to the new parent
//   (2) at every provider: moved, and the server dies before anybody has read of it
// Counter-tests (sabotage ⇒ red): chatUnder without the column => (1); `tell` left out => (2)
process.env.CBASE_SWEEP_MS = String(24 * 3_600_000);

import assert from "node:assert/strict";
import test from "node:test";

import { PROVIDERS, withProviders } from "./chat-tree-harness.mjs";

const put = (ctx, chat, parentId, body = {}) => ctx.call("PUT", `/api/chats/${chat.id}/parent`, { parentId, ...body });

test("(1) moved in the middle of a turn, then a crash: its report goes to the new parent, everybody hears it once", () => withProviders(async (ctx) => {
  const { chatAt, kid, write, reports, turns, gate, crash, waitForQuiet } = ctx;
  const old = await chatAt("claude", { title: "Old" }), next = await chatAt("codex", { title: "Next" });
  await write(next.id, [["say", "x"]]); await waitForQuiet();
  const chat = await kid(old.id, "Mover", [["gate", "m"], ["report", "done", "LATE"], ["say", "x"]], { wake: "each" });
  await gate.reached("m");
  await write(next.id, [["gate", "n"], ["say", "x"]]); await gate.reached("n");
  assert.equal((await put(ctx, chat, next.id, { role: "ROLE-R" })).status, 200);
  await crash();
  gate.open("m"); gate.open("n");
  await ctx.waitForTruthy(async () => (await reports(next.id)).some((r) => r.text.includes("LATE")), "the report");
  await waitForQuiet();
  await write(old.id, [["say", "x"]]); await write(next.id, [["say", "x"]]); await waitForQuiet(); await write(next.id, [["say", "x"]]); await waitForQuiet();
  assert.equal((await reports(next.id)).filter((r) => r.text.includes("LATE")).length, 1);
  assert.equal((await reports(old.id)).filter((r) => r.text.includes("LATE")).length, 0);
  const inputs = (p) => turns().filter((t) => t.p === p).map((t) => t.text);
  assert.equal(inputs("codex").filter((t) => t.includes(`put the chat "Mover"`)).length, 1);
  assert.equal(inputs("claude").filter((t) => t.includes(`took the chat "Mover"`)).length, 1);
}, { childProcess: true }));

for (const p of PROVIDERS) test(`(2) ${p}: moved, and the server dies before anybody read of it`, () => withProviders(async (ctx) => {
  const { chatAt, write, turns, crash, waitForQuiet } = ctx;
  const lead = await chatAt("claude", { title: "Lead" }), chat = await chatAt(p, { title: "Reader" });
  await write(lead.id, [["say", "x"]]); await write(chat.id, [["say", "x"]]); await waitForQuiet();
  assert.equal((await put(ctx, chat, lead.id, { role: "ROLE-R" })).status, 200);
  await crash(); await waitForQuiet();
  for (let i = 0; i < 2; i++) { await write(chat.id, [["say", "x"]]); await waitForQuiet(); await write(lead.id, [["say", "x"]]); await waitForQuiet(); }
  assert.equal(turns().filter((t) => t.text.split("\n---\n")[0].includes("The person put this chat under")).length, 1);
  assert.equal(turns().filter((t) => t.text.includes(`The person put the chat "Reader"`)).length, 1);
}, { childProcess: true }));
