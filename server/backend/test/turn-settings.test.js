// A process has fixed settings: the model, the permission mode, the effort level, goal and role of its chat when it began
// (runs/turn-settings.js). If the person changes one, the next message begins a new process — it does not go into the open one, where it
// would run with full access although the chat shows plan mode. Real server, faked providers (chat-tree-harness.mjs).
//
//   (1) at every provider: changed while a turn runs and a message waits — the message runs with the new settings
//   (2) the counter-test at every provider: nothing changed, or changed and changed back — the message is handed into the open run
//   (3) Claude, in the wait phase of a background command: the change alone ends nothing; the next message gets a new process, and the
//       person (row) and the model (hint) learn what ended with the old one
//   (4) goal and role count too, a paused goal is none; ultracode does not (it is read at every turn)
//   (5) a run kind that holds its subagent: the message waits, it goes neither into the old process nor is it lost
//
// Counter-tests (sabotage ⇒ red):
//   turn-settings.js turnSettingsDifferent always false                                     => (1), (3), (4), (5)
//   queue.js injectNextRunInput without turnSettingsDifferent                               => (3), (5)
//   turn-settings.js turnSettingsDifferent always true                                      => (2)
//   do-run.js waitPhaseYield without the look at the queue                                  => (3): the change alone ends the process
//   wait-phase-yield.js: `moved` ignored                                                    => (3): the notice speaks of an instance
import assert from "node:assert/strict";
import test from "node:test";

import * as store from "../electron/server/store.js";
import { T } from "../electron/server/i18n.js";
import { registerRunKind, runKindDefault } from "../electron/server/runs/hooks.js";
import { PROVIDERS, plan, withProviders } from "./chat-tree-harness.mjs";

const NEW = {
  claude: { permissionMode: "plan", model: "claude-sonnet-5", effort: "low" },
  codex: { permissionMode: "plan", model: "gpt-5.6-terra", effort: "low" },
  openrouter: { permissionMode: "plan", effort: "low" },
};
const say = (word) => plan([["say", word]]);
const patch = (ctx, id, fields) => ctx.call("PATCH", `/api/chats/${id}`, fields).then((r) => assert.equal(r.status, 200, JSON.stringify(r.body)));
const turnWith = (ctx, word) => ctx.turns().find((t) => !t.sub && t.text.includes(say(word)));

for (const p of PROVIDERS) {
  test(`(1) (2) ${p}: a message that waited runs with the settings the chat has now`, async () => {
    await withProviders(async (ctx) => {
      const { chatAt, call, gate, waitForQuiet, write } = ctx;
      const chat = await chatAt(p, { effort: "medium" });
      const before = { permissionMode: "bypassPermissions", effort: "medium", model: store.getChat(chat.id).model };
      const queued = async (word, change) => {
        await write(chat.id, [["gate", word], ["say", "x"]]);
        await gate.reached(word);
        await change();
        const r = await call("POST", `/api/chats/${chat.id}/message`, { text: say(word) });
        assert.equal(r.body.queued, true, JSON.stringify(r.body));
        gate.open(word);
        await waitForQuiet();
      };
      const runs = () => store.listMessages(chat.id).filter((r) => r.role === "meta" && JSON.parse(r.text).secs).length;

      await queued("SAME", async () => { await patch(ctx, chat.id, NEW[p]); await patch(ctx, chat.id, before); });
      assert.equal(runs(), 1, "changed and changed back: one run carried both turns");
      const first = turnWith(ctx, "SAME");

      await queued("CHANGED", () => patch(ctx, chat.id, NEW[p]));
      assert.equal(runs(), 3, "a run of its own");
      const t = turnWith(ctx, "CHANGED");
      assert.equal(t.mode, p === "codex" ? "sandboxed" : "plan");
      assert.notEqual(first.mode, t.mode);
      assert.notEqual(t.effort, first.effort, `effort ${first.effort} → ${t.effort}`);
      if (NEW[p].model) assert.equal(t.model, NEW[p].model);
      if (p !== "openrouter") assert.ok(t.resume, "in the same session");
    });
  });
}

test("(3) Claude: the wait phase of a background command yields to a message with other settings", async () => {
  await withProviders(async (ctx) => {
    const { call, chatAt, gate, turns, waitForTruthy, write } = ctx;
    const chat = await chatAt("claude");
    const answered = (word) => waitForTruthy(() => store.listMessages(chat.id).some((m) => m.role === "assistant" && m.text === word), `the answer ${word}`);
    await write(chat.id, [["background", "server"], ["gate", "g"], ["say", "started"]]);
    await gate.reached("g");
    const old = turns()[0].pid;
    // Changed in the middle of the turn, nothing waits: the background command goes on. Changed back, the process takes the next message.
    const back = store.getChat(chat.id).permissionMode;
    await patch(ctx, chat.id, { permissionMode: "plan" });
    gate.open("g");
    await answered("started");
    await patch(ctx, chat.id, { permissionMode: back });
    await write(chat.id, [["say", "UNCHANGED"]]);
    await answered("UNCHANGED");
    assert.equal(turnWith(ctx, "UNCHANGED").pid, old, "into the open process");

    await patch(ctx, chat.id, { permissionMode: "plan" });
    assert.ok(!store.listMessages(chat.id).some((m) => m.role === "hint"), "the change alone ends nothing");
    assert.ok(store.listActiveRuns().some((a) => a.chatId === chat.id));
    const r = (await call("POST", `/api/chats/${chat.id}/message`, { text: say("PLANNED") })).body;
    assert.equal(r.injected, false, JSON.stringify(r));
    const t = await waitForTruthy(() => turnWith(ctx, "PLANNED"), "the new turn");
    assert.deepEqual([t.mode, t.pid === old], ["plan", false]);
    assert.match(t.text, /source="settings-switch"[\s\S]*settings of this chat[\s\S]*background command/);
    const row = store.listMessages(chat.id).find((m) => m.role === "hint").text;
    assert.ok(row.startsWith(T`The settings of this chat (model, permissions, effort, goal or role) were changed after the previous turn had begun — its process ended instead of waiting, so that they apply from here on. With it went: ${"|"}. Set up again here what is still needed.`.split("|")[0]), row);
    await ctx.waitForQuiet();
  });
});

test("(4) goal and role count, a paused goal and ultracode do not", async () => {
  await withProviders(async (ctx) => {
    const { chatAt, gate, waitForQuiet, write } = ctx;
    const chat = await chatAt("claude");
    let n = 0;
    const samePid = async (change) => {
      const word = `W${n += 1}`;
      await write(chat.id, [["gate", word], ["say", "x"]]);
      await gate.reached(word);
      const pid = ctx.turns().at(-1).pid;
      await change();
      await write(chat.id, [["say", word]]);
      gate.open(word);
      await waitForQuiet();
      const t = turnWith(ctx, word);
      return { same: t.pid === pid, system: t.system };
    };
    assert.equal((await samePid(() => patch(ctx, chat.id, { ultracode: true }))).same, true);
    const role = await samePid(() => patch(ctx, chat.id, { role: "ROLE-MARK" }));
    assert.deepEqual([role.same, role.system.includes("ROLE-MARK")], [false, true]);
    assert.equal((await samePid(() => patch(ctx, chat.id, { goal: "GOAL-MARK", goalPaused: true }))).same, true);
    const goal = await samePid(() => patch(ctx, chat.id, { goalPaused: false }));
    assert.deepEqual([goal.same, goal.system.includes("GOAL-MARK")], [false, true]);
  });
});

test("(5) a turn that holds its subagent: the message waits for it and then gets its own process", async () => {
  await withProviders(async (ctx) => {
    const { call, chatAt, gate, waitForQuiet, waitForTruthy, write } = ctx;
    const chat = await chatAt("claude");
    registerRunKind(`test-hold-${chat.id}`, (c) => ({ ...runKindDefault(c), hold: true }), { detects: (c) => c.id === chat.id });
    await write(chat.id, [["tool", "cbase_agent", { description: "look", prompt: "{GATE:sub}", run_in_background: true }], ["say", "started"]]);
    await gate.reached("sub");
    await waitForTruthy(() => store.listMessages(chat.id).some((m) => m.role === "assistant" && m.text === "started"), "the answer");
    const old = ctx.turns()[0].pid;
    await patch(ctx, chat.id, { permissionMode: "plan" });
    const r = (await call("POST", `/api/chats/${chat.id}/message`, { text: say("LATER") })).body;
    assert.deepEqual([r.queued, r.injected], [true, false], JSON.stringify(r));
    gate.open("sub");
    await waitForQuiet();
    const report = ctx.turns().find((t) => !t.sub && t.text.includes("FINDING"));
    assert.equal(report.pid, old, "the report belongs to the turn that waited for it");
    assert.deepEqual([turnWith(ctx, "LATER").mode, turnWith(ctx, "LATER").pid === old], ["plan", false]);
  });
});
