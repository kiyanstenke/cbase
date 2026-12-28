// A chat that works on a connected machine, goes there or comes back: the REAL ChatPane against invented machines
// (fixtures/machines-chat-bench.mjs). Choosing the machine: machines-chat.test.mjs.
//
//   (a) a machine that is away: the line says what goes on there, by where the model works; the way back takes the last state, and says that a
//       turn ends with it, also in a folder of the person; one that goes away while this is asked changes the question. What the server says of the turn comes over the stream of the chat, as it sends it
//   (e) a chat that lost its permission there says so, with the way back
//   (f) back into another instance than the one it came from: the server hears it with the wish
//   (h) nobody is signed in there for the provider of the chat: the line says so, with the way
//   (g) what is asked or arrives from there names the machine, or stands here at once
//   (b) what came back is shown and only brought in by a click
//   (c) while the copy is being made the line says how far, or that it waits for the machine, and it can be given up; one that failed says why
//   (i) a chat that is to begin there says so; it begins here only when somebody says that, by the button or in the menu, never by dismissing a line.
//       One whose machine is gone names it and offers no second try there
//   (k) after the way back it is said on which branch the chat goes on, and its agent can be told to bring the work in
//   (l) a turn that waits for its machine is never shown as one that waits for a limit
//   (d) in the desktop app one click leads through connecting and allowing to the move, of the chat it was clicked for and no other; a click that
//       changed nothing says why
//
// Every case runs once as it is and once with its sabotage (second entry), which a check has to notice.
//
// Run:  node --test web/test/machines-chat-there.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { PANE, cases, wait } from "./fixtures/chat-bench.mjs";
import { MENU, MOVE, NOTICE, PLACE, STORE, allowed, appThatConnects, at, inCopy, withCopy } from "./fixtures/machines-chat-bench.mjs";
import { copyOf, ownMachine } from "./fixtures/machines-world.mjs";
import { sse, streams } from "../../server/backend/electron/server/runtime/sse.js";

const branch = { repo: "", branch: "machine/workbench/a/main", commits: 3, open: false, state: "new" };

cases(test, assert, {
  "machines at a chat: a machine that is away, with a turn that goes on there": [at(async (s, w, h) => {
    await s.go("A", { running: true });
    await h.see('[data-machine-notice="running"]');
    assert.match(h.notice(), /Workbench is not reachable since .*\. The agent goes on working there; the history follows\./);
    // The real sending of the server: to the readers of this chat, not to everybody.
    streams.set("A", new Set([{ write: (text) => { s.stream("A").emit(JSON.parse(text.slice("data: ".length))); return true; } }]));
    sse("A", { type: "machine_run", chatId: "A", reachable: false, waits: true, since: Date.now() });
    streams.delete("A");
    await h.see('[data-machine-notice="waiting"]');
    w.own = [allowed()];
    h.event({ type: "machine", id: "m1", connected: true });
    await h.gone("[data-machine-notice]");
  }, { ...inCopy(), own: [allowed({ connected: false })] }), { [STORE]: [["if (evt.connected === true && held.runs.size)", "if (false)"]] }],

  "machines at a chat: with a model on the server the next step waits": [at(async (s, w, h) => {
    await s.go("A", { running: true });
    assert.match((await h.see('[data-machine-notice="waiting"]')).textContent, /the next step waits, because this model works on the server/);
  }, { ...inCopy(), chats: { A: { projectId: "p1", instance: "machine-c1", provider: "openrouter", model: "x/y" } }, own: [allowed({ connected: false })] }), { [NOTICE]: [["onServer: worksOnServer(provider)", "onServer: false"]] }],

  "machines at a chat: back to the server without its machine, with the last state": [at(async (s, w, h) => {
    await s.go("A");
    assert.match((await h.see('[data-machine-notice="away"]')).textContent, /Workbench is not connected\. Wake it, or continue on the server\./);
    await h.press("[data-machine-to-server]");
    assert.match((await h.see("[data-machine-back]")).textContent, /The server has the state of .*The agent on Workbench may still be working until it reconnects\./);
    await h.press("[data-machine-move]");
    await h.gone("[data-machine-back]");
    assert.equal(JSON.stringify(w.places), JSON.stringify([{ chat: "A", place: "server", when: "afterTurn", lastState: true }]));
    await h.gone("[data-machine-notice]");
    assert.match(h.label(), /Server/);
  }, { ...inCopy(), own: [allowed({ connected: false })] }), { [MOVE]: [['copy?.kind === "copy" && !there ? { lastState: true }', "false ? { lastState: true }"]] }],

  "machines at a chat: what came back is shown, and brought in by a click only": [at(async (s, w, h) => {
    w.came = [branch, { ...branch, branch: "same", commits: 0 }];
    w.missed = [{ kind: "refused", repo: "", path: "topic", reason: "too large" }];
    w.brought = [{ repo: "", state: "conflict", paths: ["a.js"], text: "Both sides changed these files.", links: [{ path: "lib", commit: "0123456789abcdef" }] }];
    await s.go("A");
    await h.menu();
    await h.press('[data-chat-instance-choice="main"]');
    assert.match((await h.see("[data-machine-back]")).textContent, /Its work is fetched from Workbench first\. The chat then goes on in a folder of its own.*the project folder stays as it is/);
    await h.press("[data-machine-move]");
    const list = (await h.see('[data-machine-came="open"]')).textContent;
    assert.match(list, /machine\/workbench\/a\/main.*3 commits/);
    assert.ok(!/same/.test(list), "a branch without anything new is no news");
    assert.match(h.q("[data-machine-stayed]").textContent, /Did not come back.*Could not be taken over.*topic: too large/);
    assert.equal(h.sent("POST", /bring$/).length, 0);
    await h.press('[data-machine-bring="open"]');
    assert.match((await h.see('[data-machine-came="done"]')).textContent, /Both sides changed these files\..*a\.js.*lib \(01234567\)/);
    assert.equal(JSON.stringify(h.sent("POST", /bring$/).map((x) => x.body)), JSON.stringify([{ as: "open" }]));
  }, inCopy()), { [PLACE]: [["? on : open.on}", "? on : on!}"]] }],

  "machines at a chat: the machine goes away while the way back is asked about, and the question follows": [at(async (s, w, h) => {
    await s.go("A");
    await h.menu();
    await h.press('[data-chat-instance-choice="main"]');
    assert.match((await h.see("[data-machine-back]")).textContent, /Its work is fetched from Workbench first/);
    w.own = [allowed({ connected: false })];
    h.event({ type: "machine", id: "m1", connected: false });
    await h.b.until(() => /The server has the state of/.test(h.q("[data-machine-back]").textContent), "it names the last state");
    await h.press("[data-machine-move]");
    await h.gone("[data-machine-back]");
    assert.equal(w.places[0].lastState, true);
  }, inCopy()), { [PLACE]: [["on?.copyId === open.on.copyId ? on : open.on", "open.on"]] }],

  "machines at a chat: a copy that is being made says how far it is and can be given up": [at(async (s, w, h) => {
    w.moved = "building";
    await s.go("A");
    await h.menu();
    await h.press('[data-chat-machine="m1"]');
    await h.press("[data-machine-move]");
    assert.match((await h.see('[data-machine-notice="moving"]')).textContent, /Moves to Workbench/);
    assert.match(h.label(), /Server/);
    h.event({ type: "machine_copy", id: "c-A", machineId: "m1", chatId: "A", state: "building", step: "send", done: 30, total: 100 });
    await h.b.until(() => /30 %/.test(h.notice()), "the percent");
    h.event({ type: "machine_copy", id: "c-A", machineId: "m1", chatId: "A", state: "building", waits: true });
    await h.b.until(() => /Moves to Workbench · waits until it is connected again/.test(h.notice()), "it says that it waits");
    w.copies = w.copies.map((c) => ({ ...c, state: "error", error: "The disk there is full." }));
    h.event({ type: "machine_copy", id: "c-A", machineId: "m1", chatId: "A", state: "error", error: "The disk there is full." });
    assert.match((await h.see('[data-machine-notice="failed"]')).textContent, /Moving to Workbench did not work\. The disk there is full\./);
    await h.press("[data-machine-give-up]");
    await h.gone("[data-machine-notice]");
  }), { [STORE]: [['if (evt.type === "machine_copy" &&', 'if (evt.type === "never" &&']] }],

  "machines at a chat: a copy the chat is to begin in is not dismissed; the chat begins here when somebody says so": [at(async (s, w, h) => {
    await s.go("A");
    const failed = await h.see('[data-machine-notice="failed"]');
    assert.match(failed.textContent, /This chat cannot begin on Workbench\. No space\..*Work on the server.*Try again/);
    await h.menu();
    assert.equal((await h.see('[data-chat-instance-choice="main"]')).getAttribute("aria-checked"), "false", "the server is not its place yet");
    w.copies = [];
    await h.press("[data-machine-give-up]");
    await h.gone("[data-machine-notice]");
    assert.equal(JSON.stringify([w.places, h.sent("DELETE", /copies/).length]), JSON.stringify([[{ chat: "A", place: "server" }], 0]));
  }, { copies: [copyOf("c1", "m1", { chatId: "A", state: "error", error: "No space.", begins: true, fetchedAt: null })] }), { [PLACE]: [['waiting.state === "error" && !waiting.begins', 'waiting.state === "error"']] }],

  "machines at a chat: the menu takes a chat that is to begin elsewhere to the server": [at(async (s, w, h) => {
    await s.go("A");
    assert.match((await h.see('[data-machine-notice="moving"]')).textContent, /Begins on Workbench/);
    await h.menu();
    await h.press('[data-chat-instance-choice="main"]');
    await h.b.until(() => w.places.length === 1, "the server hears it");
    assert.equal(JSON.stringify(w.places), JSON.stringify([{ chat: "A", place: "server" }]));
  }, { copies: [copyOf("c1", "m1", { chatId: "A", state: "building", begins: true, fetchedAt: null })] }), { [MENU]: [["else if (elsewhere)", "else if (false)"]] }],

  "machines at a chat: a machine that was removed is still named, and nothing is tried there again": [at(async (s, w, h) => {
    await s.go("A");
    assert.match((await h.see('[data-machine-notice="failed"]')).textContent, /cannot begin on Old Mac\. .*Work on the server/);
    assert.equal(h.q("[data-machine-again]"), null);
  }, { copies: [copyOf("c1", "", { chatId: "A", state: "error", error: "Old Mac was removed from cbase.", begins: true, machineName: "Old Mac", fetchedAt: null })] }), { [NOTICE]: [["{!moving.gone && ", "{"]] }],

  "machines at a chat: after the way back the branch it goes on on is named, and its agent can bring the work in": [at(async (s, w, h) => {
    await s.go("A");
    await h.menu();
    await h.press("[data-machine-bring-open]");
    await h.b.until(() => /goes on in a folder of its own, on the branch cbase\/machine-a-2\. The project folder is as it was\./.test(s.text()), "where its work is");
    await h.press('[data-machine-bring="agent"]');
    await h.gone("[data-machine-came]");
    await h.b.until(() => w.said, "the agent is told");
    assert.match(w.said, /Bring your work into the project folder: .*cbase\/machine-a-2/);
  }, { copies: [copyOf("c1", "m1", { chatId: "A", branches: [branch], home: "cbase/machine-a-2" })], more: (b, w) => b.on("POST", /^\/api\/chats\/A\/message$/, (m, body) => { w.said = body.text; return { ok: true }; }) }), { [PLACE]: [["<BringIn copy={open.copy} tellAgent={tellAgent}", "<BringIn copy={open.copy} tellAgent={() => {}}"]] }],

  "machines at a chat: a turn that waits for the copy it begins in is not shown at a limit": [at(async (s, w, h) => {
    await s.go("A", { limitWait: wait({ reason: "machine", evidence: "copy", limitText: "Session limit" }) });
    const said = (await h.see("[data-limit-machine]")).textContent;
    assert.equal(said, "Begins as soon as the copy on Workbench stands.");
    assert.ok(!/Session limit/.test(s.text()));
  }, { copies: [copyOf("c1", "m1", { chatId: "A", state: "building", begins: true, fetchedAt: null })] }), { "components/chat/ChatStage.tsx": [["machinePlace.on?.machine ?? machinePlace.moving, machinePlace.away", "machinePlace.on?.machine ?? null, machinePlace.away"]] }],

  "machines at a chat: in the desktop app one click leads through connecting and allowing to the move": [at(async (s, w, h) => {
    await s.go("A");
    assert.match((await h.see("[data-machine-here]")).textContent, /Continue on this machine/);
    await h.press("[data-machine-here]");
    await h.press("[data-machine-allow-yes]");
    await h.press('[data-machine-move="afterTurn"]');
    await h.gone("[data-machine-move]");
    assert.equal(w.did.join(), "connect,allow");
    assert.equal(w.places.map((p) => `${p.chat} ${p.place}`).join(), "A m1");
    await h.gone("[data-machine-here]");
  }, { own: [], shell: (w) => { w.did = []; let id = null; return {
    status: async () => ({ id, server: "http://localhost" }), connect: async () => { w.did.push("connect"); id = "m1"; w.own = [ownMachine()]; },
    allow: async () => { w.did.push("allow"); w.own = w.own.map((m) => ({ ...m, grants: m.grants.map((g) => ({ ...g, confirmed: true })) })); },
  }; } }), { [PLACE]: [["if (open.then) goOn(open.machineId);", ""]] }],

  "machines at a chat: a copy whose machine is away waits for it, whatever was said last": [at(async (s, w, h) => {
    await s.go("A");
    await h.b.until(() => /Moves to Workbench · waits until it is connected again/.test(h.notice()), "it waits");
  }, { own: [allowed({ connected: false })], copies: [copyOf("c1", "m1", { chatId: "A", state: "building", fetchedAt: null, step: { step: "send", done: 1, total: 2 } })] }), { [PLACE]: [["goal?.connected !== false", "goal?.name !== \"\""]] }],

  "machines at a chat: a turn in a folder there ends with the way back, and that is said": [at(async (s, w, h) => {
    await s.go("A", { running: true });
    await h.press("[data-machine-to-server]");
    assert.match((await h.see("[data-machine-turn-ends]")).textContent, /The running turn ends here\. The agent on Workbench may go on changing files in this folder until it reconnects\./);
    await h.press("[data-machine-move]");
    await h.gone("[data-machine-back]");
    assert.equal(JSON.stringify(w.places), JSON.stringify([{ chat: "A", place: "server", when: "now" }]));
  }, { ...inCopy({ kind: "folder", fetchedAt: null }), own: [allowed({ connected: false })] }), { [MOVE]: [["{turn && !there && (", "{false && ("]] }],

  "machines at a chat: a turn only the machine still has ends with the way back too": [at(async (s, w, h) => {
    await s.go("A");
    s.stream("A").emit({ type: "machine_run", chatId: "A", reachable: false, waits: false, since: 1 });
    await h.press("[data-machine-to-server]");
    await h.see("[data-machine-turn-ends]");
  }, { ...inCopy({ kind: "folder", fetchedAt: null }), own: [allowed({ connected: false })] }), { [PLACE]: [["turn={turn || runs.get(open.chatId)?.reachable === false}", "turn={turn}"]] }],

  "machines at a chat: the permission is gone, and the chat says so": [at(async (s, w, h) => {
    await s.go("A");
    assert.match((await h.see('[data-machine-notice="forbidden"]')).textContent, /This project is no longer allowed on Workbench\. Nothing new of this chat starts there\./);
    await h.press("[data-machine-to-server]");
    await h.see("[data-machine-back]");
  }, { ...inCopy(), own: [ownMachine()] }), { [NOTICE]: [["own: on.own,", "own: null,"]] }],

  "machines at a chat: the instance chosen for the way back goes along with the wish": [at(async (s, w, h) => {
    await s.go("A", { running: true });
    await h.menu();
    await h.press('[data-chat-instance-choice="copy-dev"]');
    assert.match((await h.see("[data-machine-into]")).textContent, /It then works in: Copy dev/);
    await h.press('[data-machine-move="now"]');
    await h.gone("[data-machine-back]");
    assert.equal(JSON.stringify(w.places), JSON.stringify([{ chat: "A", place: "server", when: "now", instance: "copy-dev" }]));
    await h.b.until(() => /Copy dev/.test(h.label()), "the button says it");
  }, { ...inCopy(), projects: withCopy(), more: (b) => b.on("GET", /^\/api\/projects$/, () => withCopy()) }), { [MOVE]: [["...(to !== null ? { instance: to } : {})", ""]] }],

  "machines at a chat: nobody is signed in there for this chat, and the way to it stands there": [at(async (s, w, h) => {
    await s.go("A");
    assert.match((await h.see('[data-machine-notice="missing"]')).textContent, /Nobody is signed in to Codex there, so no turn could begin\..*Sign in to Codex on Workbench/);
    w.checks = { m1: null };
    h.event({ type: "machine", id: "m1", connected: true });
    await h.gone("[data-machine-notice]"); // not measured: nothing is claimed
  }, { ...inCopy(), chats: { A: { projectId: "p1", instance: "machine-c1", provider: "codex", model: "gpt-5.6-sol" } } }), { [NOTICE]: [["cliMissing(on.machine.checks, provider)", "null"]] }],

  "machines at a chat: an approval says on which machine, live and in the history": [at(async (s, w, h) => {
    await s.go("A", { running: true });
    s.stream("A").emit({ type: "harness", subtype: "permission_request", requestId: "r1", toolName: "Bash", input: { command: "make" }, machine: "Workbench", at: 5 });
    assert.equal((await h.see("[data-approval-machine]")).textContent, "on Workbench");
    s.stream("A").emit({ type: "harness", subtype: "approval_ruling", requestId: "r1", behavior: "allow", origin: "user", at: 6 });
    s.stream("A").emit({ type: "harness", subtype: "permission_resolved", requestId: "r1" });
    assert.equal((await h.see('[data-approval="r1"] [data-approval-machine]')).textContent, "on Workbench");
    s.stream("A").emit({ type: "harness", subtype: "permission_request", requestId: "r2", toolName: "Bash", input: { command: "ls" }, at: 7 });
    await h.b.until(() => /Approval required/.test(s.text()), "the next one");
    assert.equal(h.b.doc.querySelectorAll("[data-approval-machine]").length, 1, "one on this server names none");
  }, inCopy()), { "components/chat/chatBubbles.ts": [['ruling: null, open: true, coding: true, ...(typeof evt.machine === "string" ? { machine: evt.machine } : {}),', "ruling: null, open: true, coding: true,"]] }],

  "machines at a chat: files that came from the machine stand in the outputs without a reload": [at(async (s, w, h) => {
    await s.go("A");
    const asked = () => h.b.calls.filter((c) => /\/chats\/A\/artifacts$/.test(c.path)).length;
    await h.b.until(asked, "read once");
    const before = asked();
    s.harness("A", "outputs", { count: 2 });
    await h.b.until(() => asked() > before, "read again");
  }, inCopy()), { [PANE]: [[' || evt.subtype === "outputs"', ""]] }],

  ...Object.fromEntries([["ready", () => allowed()], ["not allowed", () => ownMachine()]].map(([word, machine]) => {
    let connected;
    return [`machines at a chat: the click in the app is for the chat it was made in (${word})`, [(replace) => {
      const wait = new Promise((r) => { connected = r; });
      return at(async (s, w, h) => {
        await s.go("A");
        await h.press("[data-machine-here]");
        await s.go("B");
        connected();
        await h.b.until(() => /“Chat A” was not moved to Workbench: another chat was opened meanwhile\./.test(s.text()), "it is said");
        await h.b.settle();
        assert.equal(Boolean(h.q("[data-machine-move]") || h.q("[data-machine-allow-yes]")), false, "no sheet over the other chat");
      }, { own: [], chats: { A: { projectId: "p1" }, B: { projectId: "p2" } }, shell: appThatConnects((w) => { w.own = [machine()]; }, { wait }) })(replace);
    }, { [PLACE]: [["if (ofNow.current !== of) pushInfo", "if (false) pushInfo"]] }]];
  })),

  "machines at a chat: connected, but the server has not heard of it yet: the click says so": [at(async (s, w, h) => {
    await s.go("A");
    await h.press("[data-machine-here]");
    await h.b.until(() => /Workbench is not connected yet\. Try again in a moment\./.test(s.text()), "it is said");
    assert.equal(Boolean(h.q("[data-machine-move]")), false);
  }, { own: [], shell: appThatConnects((w) => { const m = allowed(); w.refuse = (method, p) => (p === "/gw/machines" ? { status: 200, json: { machines: [m], packages: [] } } : null); }) }), { [PLACE]: [["else if (!row) pushInfo(", "else if (!row) void ("]] }],
});
