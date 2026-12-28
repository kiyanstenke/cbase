// What a chat in a copy does when its machine is away: the REAL ChatPane against invented machines (fixtures/machines-chat-bench.mjs). The default of a project:
// machines-data.test.mjs. What the server does with the choice: server/backend/test/machine-away-*.test.js.
//
//   (a) the menu of the place shows the choice of a chat in a copy, and of no other, and a click changes it
//   (b) while it works on the server for that reason a line says since when, and whether the machine is there again; "Stay here" ends that
//   (c) what the server says by itself (`machine_away`) is read
//   (d) a turn that waits for the machine says when the chat goes on on the server instead, if it will
//
// Every case runs once as it is and once with its sabotage (second entry), which a check has to notice.
//
// Run:  node --test web/test/machines-away.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { cases, wait } from "./fixtures/chat-bench.mjs";
import { NOTICE, at, inCopy } from "./fixtures/machines-chat-bench.mjs";

const AWAY = "components/machines/ChatAway.tsx", LIB = "lib/machines.ts", STAGE = "components/chat/ChatStage.tsx";
const away = (more = {}) => ({ copyId: "c1", machine: { id: "m1", name: "Workbench", connected: true }, whenAway: "wait", awayMinutes: 5, backMinutes: 2, onServerSince: null, goingBack: false, ...more });
const onServer = (more = {}) => away({ whenAway: "server", onServerSince: Date.now(), machine: { id: "m1", name: "Workbench", connected: false }, ...more });
const with_ = (state, rest = {}) => ({ ...rest, more: (b, w) => { w.away = state; } });
const chosen = (h, word) => h.q(`[data-machine-when-away="${word}"]`)?.getAttribute("aria-checked");

cases(test, assert, {
  "machines, away: the choice stands in the menu of the place, and a click changes it": [at(async (s, w, h) => {
    await s.go("A");
    await h.menu();
    await h.see('[data-machine-when-away="wait"]');
    assert.deepEqual([chosen(h, "wait"), chosen(h, "server")], ["true", "false"]);
    assert.match(s.text(), /When Workbench is away/);
    await h.press('[data-machine-when-away="server"]');
    await h.b.until(() => w.away.whenAway === "server", "the server heard it");
    await h.menu();
    await h.b.until(() => chosen(h, "server") === "true", "it is chosen");
    assert.match(s.text(), /After 5 minutes, if there is something to do\. It goes back by itself\./);
  }, with_(away(), inCopy())), { [AWAY]: [["setChatAway(chatId, word)", "setChatAway(chatId, now.whenAway)"]] }],

  "machines, away: a chat in no copy has no such choice": [at(async (s, w, h) => {
    await s.go("A");
    await h.b.until(() => h.sent("GET", /machine\/away$/).length, "it was asked");
    await h.b.settle();
    await h.menu();
    await h.see('[data-chat-machine="m1"]');
    assert.equal(Boolean(h.q("[data-machine-when-away]") || h.q("[data-machine-notice]")), false);
  }), { [AWAY]: [["if (!away) return null;", "if (!away) return <span data-machine-when-away=\"\" />;"]] }],

  "machines, away: the line says since when, and that the machine is back; staying here ends it": [at(async (s, w, h) => {
    await s.go("A");
    await h.see('[data-machine-notice="on-server"]');
    assert.match(h.notice(), /On the server since \d+:\d+.*, Workbench is away/);
    w.away = { ...w.away, machine: { ...w.away.machine, connected: true } };
    h.event({ type: "machine_away", chats: ["A"] });
    await h.b.until(() => /Workbench is connected again/.test(h.notice()), "it is there again");
    w.away = { ...w.away, goingBack: true };
    h.event({ type: "machine_away", chats: ["A"] });
    await h.b.until(() => /Going back to Workbench/.test(h.notice()), "it goes back");
    await h.press("[data-machine-stay-here]");
    await h.gone("[data-machine-notice]");
    assert.equal(w.away.whenAway, "wait");
  }, with_(onServer())), { [LIB]: [["!a.machine.connected ? t(", "a.machine.connected ? t("]] }],

  "machines, away: only while the chat is on the server": [at(async (s, w, h) => {
    await s.go("A");
    await h.menu();
    await h.see('[data-machine-when-away="server"]');
    assert.doesNotMatch(h.notice(), /On the server since/);
  }, with_(onServer(), inCopy())), { [NOTICE]: [["if (!on && place.away?.now.onServerSince)", "if (place.away?.now.onServerSince)"]] }],

  "machines, away: a turn that waits says when the chat goes on on the server": [at(async (s, w, h) => {
    await s.go("A", { limitWait: wait({ reason: "machine", evidence: "MACHINE_OFFLINE" }) });
    await h.b.until(() => /^Waits for Workbench\. If it is still away at \d+:\d+.*, the chat goes on on the server\.$/.test(h.q("[data-limit-machine]")?.textContent ?? ""), "when it goes on");
    w.away = { ...w.away, goesAt: null };
    h.event({ type: "machine_away", chats: ["A"] });
    await h.b.until(() => h.q("[data-limit-machine]")?.textContent === "Waits until Workbench is connected again.", "it does not any more");
  }, with_(away({ whenAway: "server", goesAt: Date.now() + 60_000 }), inCopy())), { [STAGE]: [["machinePlace.away?.now.goesAt ? momentText(", "null ? momentText("]] }],
});
