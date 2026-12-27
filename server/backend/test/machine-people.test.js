// What the person learns about a chat on a connected machine, and who may write to its agent.
//
// SABOTAGE (each seen red):
//   communication/target-chat.js without `deniedThere` → "an agent from elsewhere …"; the same in target-outer-loop.js
//   machines/place.js senderRefusal without the tree, or without the permission → "an agent from elsewhere …"
//   runs/permissions.js without `machine`, services.js recordNotice without the name → "a card and a notice name the machine"
//   machines/routes.js without `machine_run` → "the chat hears …"
//   runs/routes.js counts every agent in `busy` → "a machine that is away holds no swap …"
import assert from "node:assert/strict";
import test from "node:test";
import { sendToChat } from "../electron/server/communication/target-chat.js";
import { sendAsOuterLoop } from "../electron/server/communication/target-outer-loop.js";
import { machineOnline } from "../electron/server/machines/channel.js";
import { agentsOf } from "../electron/server/runs/agents.js";
import { openRequests, requestPermission } from "../electron/server/runs/permissions.js";
import { getMonitorEvents, recordNotice } from "../electron/server/services.js";
import * as store from "../electron/server/store.js";
import { MACHINE, withChatThere } from "./machine-bench.mjs";

test("an agent from elsewhere writes to a chat on a machine only if it is of the same tree or allowed there", () => withChatThere("claude", async (b) => {
  const chat = async (more = {}) => { const { id } = await b.call("POST", "/api/chats", { workspaceId: b.ws.id, provider: "claude", model: "claude-haiku-4-5-20251001", ...more }); return id; };
  const stranger = await chat();
  const say = async (from) => { const r = await sendToChat({ from: store.getChat(from), role: "coding", chatId: b.chat.id, text: "Do it" }); return [r.status, r.body.code ?? null]; };
  const only = (kind, ref) => b.known({ grants: [{ grant: "one", kind, ref, name: "one", confirmed: true }] });
  await only("project", "5a0b");
  assert.deepEqual(await say(stranger), [403, "MACHINE_SENDER"]);
  assert.deepEqual(store.listMessages(b.chat.id).filter((m) => m.role === "user"), []);
  await only("workspace", b.ws.id);
  b.open(1); b.open(2); b.open(3);
  assert.deepEqual(await say(stranger), [200, null]);
  await b.over();
  await only("project", "5a0b");
  store.updateChat(stranger, { parentChatId: b.chat.id });
  assert.equal((await say(stranger))[1], null, "a chat of its own tree");
}, { inProcess: true }));

test("a card and a notice name the machine", () => withChatThere("claude", async (b) => {
  await b.send("Build it");
  await b.reached(1);
  const decided = requestPermission(b.chat.id, { toolName: "Bash", input: { command: "ls" } });
  const [card] = openRequests(b.chat.id);
  assert.equal(card.machine, "Fake machine");
  assert.equal(JSON.parse(store.listMessages(b.chat.id).find((m) => m.role === "approval").text).machine, "Fake machine");
  recordNotice({ kind: "question", title: "Question", body: "Which one?", chatId: b.chat.id });
  recordNotice({ kind: "question", title: "Question", body: "Which one?", chatId: "elsewhere" });
  assert.deepEqual(getMonitorEvents().filter((e) => e.title === "Question").map((e) => e.body).sort(), ["Which one?", "Which one? (auf Fake machine)"]);
  await b.call("POST", `/api/chats/${b.chat.id}/permission-decision`, { requestId: card.requestId, behavior: "allow" });
  assert.equal((await decided).behavior, "allow");
  b.open(1);
  await b.over();
}, { inProcess: true }));

test("a machine that is away holds no swap of the server, and the chat hears that it is away and back", () => withChatThere("claude", async (b) => {
  const active = () => b.call("GET", "/api/runs/active");
  const events = [];
  const stream = await fetch(`${b.base}/api/chats/${b.chat.id}/stream`, { headers: { Accept: "text/event-stream" } });
  const reader = stream.body.getReader();
  const reading = (async () => {
    let rest = "";
    for (;;) {
      const { value, done } = await reader.read().catch(() => ({ done: true }));
      if (done) return;
      rest += Buffer.from(value).toString("utf8");
      const lines = rest.split("\n");
      rest = lines.pop();
      for (const l of lines) if (l.startsWith("data: ") && l.includes("machine_run")) events.push(JSON.parse(l.slice(6)));
    }
  })();
  try {
    await b.send("Build it");
    await b.reached(1);
    await agentsOf(b.chat.id).start({ prompt: "Look", description: "Look" }, { parentToolUseId: "call-1" });
    await b.reached(2);
    assert.equal((await active()).busy, true);
    b.wire.cut();
    await b.waitForTruthy(() => events.some((e) => e.reachable === false), "the chat hears that it is away");
    const { busy, runs, agents, machineTurns } = await active();
    assert.deepEqual([busy, runs, agents.length, machineTurns.map((t) => t.machine)], [false, 1, 1, ["Fake machine"]]);
    b.wire.mend();
    await b.waitForTruthy(() => events.at(-1).reachable === true, "and back");
    assert.ok(machineOnline(MACHINE));
    assert.equal((await active()).busy, true);
    for (const n of [1, 2, 3, 4]) b.open(n);
    await b.over();
  } finally { await reader.cancel(); await reading; }
}, { inProcess: true }));
