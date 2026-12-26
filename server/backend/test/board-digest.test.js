// The board of a tree in front of the turns of its chats, at every provider: a real server and real runs, at Claude, at Codex and at
// OpenRouter (chat-tree-harness.mjs). What the block says, sentence by sentence: board-digest-text.test.js.
//
//   (1) a child knows the rules from its first turn on, in its input and never in its instructions; once — through the queue of the same run and
//       in the next one —, and a changed rule once more
//   (2) after a compaction by the provider they come again: in the turn handed over within the same run, and in the next run; after /clear and
//       /compact as well; at OpenRouter, where cbase itself puts the context together, already in the turn that is compacted, behind the summary
//   (3) what the model never had counts as not told: a stop before its first answer, a rejected input, a usage limit, a lost session.
//       OpenRouter has it all the same, for the look-back replays every input that went out: there it is not said twice. A refusal takes the block out of
//       it again (what follows a second one: board-refused.test.js). A limit takes an
//       input nobody answered out of the look-back again, also behind an answered turn of the same run: then it is told again there too
//   (10) what stands in the session counts as told, although nobody answered: a request that failed for a reason of its own (overload), also in a
//       later turn of the same run. A lost session: session-lost.test.js (1)
//   (4) a turn that died with the server is repeated with the rules in front
//   (5) the calls the block prints are taken as they stand, in each of the four permission modes, without a card
//   (6) Codex takes one input of at most CODEX_INPUT_MAX characters: a rule that does not fit is named and comes with the next turn, also through the queue
//   (7) a tree of all three: everybody hears of everybody else's changes, once, and nobody of its own
//   (8) a person's fork, and a child moved out of the tree, learn that the board is not theirs, even if it was born in that child's last turn;
//       a child begun with `fork: true` is told what every child is told first, also where it takes its parent's session along
//   (9) … so does one that knows of the board only by a report on an entry, or by the child it started for one
//
// Counter-tests (sabotage ⇒ red):
//   server.js: the digest of the tree alone registered                                       => all
//   do-run.js: treeForgotten not called / digest.js turnDigestForgotten without the board    => (2)
//   engine.js compact: `sessionStart` not asked / do-run.js: not given / server.js: `again` not registered => (2) openrouter
//   do-run.js doRun: `resumed` not handed over                                               => (2) after /clear
//   do-run.js: inputAccepted at every assistant event, "<synthetic>" too                     => (3) claude
//   do-run.js: inputAccepted at the CLIs already with the start                              => (3) claude, codex
//   do-run.js: inputAccepted not called after a failed request                               => (10) claude, codex
//   do-run.js: inputAccepted not called at `cbase_input`                                     => (1), (3) openrouter
//   do-run.js: inputTakenBack not called where a limit takes the input out                   => (3) openrouter
//   runs/tree.js digestOfTurn: `accepted` not taken back                                     => (3) codex
//   digest.js: the call to take a question back with an old version, or another field      => (5)
//   do-run.js / queue.js: `room` not handed over                                             => (6), each in its place
//   fork.js: nothing remembered for the fork                                                 => (8)
//   fork.js: nothing remembered for a child begun with `fork: true`                          => (8) claude, openrouter
//   routes.js: boardUsed not called                                                          => (8)
//   child-reports.js reportOnBoard / child-chats.js startChildChat: boardUsed not called      => (9)
process.env.CBASE_SWEEP_MS = String(24 * 3_600_000);
process.env.NPX_BIN = "false"; // no browser server: the loop engine would wait for it in every run

import assert from "node:assert/strict";
import test from "node:test";

import * as store from "../electron/server/store.js";
import { INHERITED, LEFT_TREE } from "../electron/server/board/digest.js";
import { CODEX_INPUT_MAX } from "../electron/server/providers/connectors/codex.js";
import { pendingPermissions } from "../electron/server/runs/approvals.js";
import { running } from "../electron/server/runs/state.js";
import { MODEL, PROVIDERS, plan, withProviders } from "./chat-tree-harness.mjs";

/** The board's lines in an input, or null. */
const boardOf = (text) => /<cbase-board>\n([\s\S]*)\n<\/cbase-board>/.exec(text)?.[1] ?? null;
const count = (text, part) => text.split(part).length - 1;
/** `ctx` with short words: `write(id, steps)` waits for quiet and gives back the turns it made; `person` writes on the board. */
const scene = (fn, opts) => withProviders(async (ctx) => {
  const ok = async (method, url, body) => { const r = await ctx.call(method, url, body); assert.ok(r.status < 300, `${method} ${url}: ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
  await fn({ ...ctx, ok, queue: ctx.write,
    write: async (id, steps) => { const n = ctx.turns().length; await ctx.write(id, steps); await ctx.waitForQuiet(); return ctx.turns().slice(n); },
    person: (id, fields, entry = "", method = entry ? "PATCH" : "POST") => ok(method, `/api/chats/${id}/board${entry}`, fields).then((r) => r.entry),
  });
}, opts);
const RULE = { title: "Language", text: "RULE-ONE", pinned: true };

for (const p of PROVIDERS) {
  const model = MODEL[p];

  test(`(1) ${p}: the rules stand in front of a child's first turn, once, and a changed one once more`, () => scene(async ({ chatAt, kid, queue, write, person, gate, turns, waitForQuiet }) => {
    const lead = await chatAt(p);
    const rule = await person(lead.id, RULE);
    await person(lead.id, { title: "Something else" });
    const a = await kid(lead.id, "Anna", [["tool", "cbase_board", { action: "create", title: "Own rule", text: "OWN-RULE", pinned: true }], ["gate", "a"], ["say", "1"]], { model });
    await gate.reached("a");
    await queue(a.id, [["say", "2"]]);
    gate.open("a");
    await waitForQuiet();
    await write(a.id, [["say", "3"]]);
    const mine = turns().filter((t) => t.text.includes("PLAN="));
    assert.deepEqual(mine.map((t) => t.p), [p, p, p]);
    const first = boardOf(mine[0].text);
    assert.ok(first?.includes('words="the person" pinned-by="the person">\nLanguage\nRULE-ONE\n'), String(first));
    assert.ok(first.endsWith("- 1 more entry on the board"), first);
    assert.deepEqual(mine.slice(1).map((t) => boardOf(t.text)), [null, null], "known by now, and its own rule it wrote itself");
    for (const t of mine) assert.ok(!t.system.includes("RULE-ONE") && !t.system.includes("cbase-board"), "nothing of it in the instructions");
    if (p !== "claude") assert.equal(count(mine[2].sees, "RULE-ONE"), 1, "and it still stands before the model");
    await person(lead.id, { version: rule.version, text: "RULE-TWO" }, "/b1");
    const [next] = await write(a.id, [["say", "4"]]);
    assert.ok(boardOf(next.text)?.includes("RULE-TWO") && !next.text.includes("OWN-RULE"), next.text);
    assert.equal(boardOf((await write(a.id, [["say", "5"]]))[0].text), null);
  }));

  test(`(2) ${p}: after a compaction the rules and its tasks come again, in the same run too`, () => scene(async ({ chatAt, kid, queue, write, person, ok, gate, turns, midTurn, waitForQuiet }) => {
    const lead = await chatAt(p);
    await person(lead.id, RULE);
    const a = await kid(lead.id, "Anna", [["say", "1"]], { model, wake: "never" });
    await waitForQuiet();
    await person(lead.id, { title: "Do it", assignee: `chat:${a.id}` });
    assert.match(boardOf((await write(a.id, [["say", "2"]]))[0].text) ?? "Do it", /Do it/);
    const again = (t, what) => { const b = boardOf(t.text) || ""; assert.ok(b.includes("RULE-ONE") && b.includes('- [b2] "Do it"'), `${what}: ${t.text.slice(0, 3000)}`); };
    await queue(a.id, [["gate", "g"], ["tool", "cbase_board", { action: "create", title: "Own rule", text: "OWN-RULE", pinned: true }], ["compact"], ["say", "x"]]);
    await gate.reached("g");
    await queue(a.id, [["say", "3"]]);
    gate.open("g");
    await waitForQuiet();
    assert.ok(turns().at(-1).text.includes(plan([["say", "3"]])));
    again(turns().at(-1), "handed over in the same run");
    if (p === "openrouter") {
      const [rest, ...more] = midTurn();
      assert.deepEqual([more.length, rest.text.includes("SUMMARY"), count(rest.sees, "RULE-ONE"), count(rest.sees, "OWN-RULE")], [0, true, 1, 1], rest.sees.slice(-3000));
      again(rest, "for the rest of the turn that was compacted");
    }
    assert.ok(turns().at(-1).text.includes("OWN-RULE"), "what it had pinned itself is gone as well");
    assert.equal(boardOf((await write(a.id, [["say", "4"]]))[0].text), null, "once");
    await write(a.id, [["compact"], ["say", "x"]]);
    again((await write(a.id, [["say", "5"]]))[0], "in the next run");
    assert.equal(boardOf((await write(a.id, [["say", "6"]]))[0].text), null);
    await ok("POST", `/api/chats/${a.id}/clear`, {});
    again((await write(a.id, [["say", "7"]]))[0], "after /clear");
    await ok("POST", `/api/chats/${a.id}/compact`, {});
    await waitForQuiet();
    again((await write(a.id, [["say", "8"]]))[0], "after /compact");
    assert.equal(boardOf((await write(a.id, [["say", "9"]]))[0].text), null);
  }));

  test(`(3) ${p}: what the model never had is told again`, () => scene(async ({ chatAt, kid, queue, write, person, ok, gate, turns, waitForTruthy, waitForQuiet }) => {
    const lead = await chatAt(p);
    const rule = await person(lead.id, RULE);
    /** The next turn: told again at a CLI; at OpenRouter it stands in the look-back, once — unless a limit took the input out of it, or a refusal the block (`gone`). */
    const next = (t, word, what, gone = false) => {
      if (p === "openrouter" && gone) assert.deepEqual([boardOf(t.text)?.includes(word), count(t.sees, `\n${word}\n`)], [true, 1], `${what}: ${t.text.slice(0, 2500)}`);
      else if (p === "openrouter") assert.deepEqual([boardOf(t.text), count(t.sees, `\n${word}\n`)], [null, 1], what);
      else assert.ok(boardOf(t.text)?.includes(word), `${what}: ${t.text.slice(0, 2500)}`);
    };
    const a = await kid(lead.id, "Anna", [["gate", "a"], ["say", "1"]], { model, wake: "never" });
    await gate.reached("a");
    assert.ok(boardOf(turns()[0].text)?.includes("RULE-ONE"));
    await ok("POST", `/api/chats/${a.id}/stop`, {});
    await waitForTruthy(() => !running.has(a.id), "stopped");
    next((await write(a.id, [["say", "2"]]))[0], "RULE-ONE", "stopped before the first answer");
    assert.equal(boardOf((await write(a.id, [["say", "3"]]))[0].text), null);

    let { version } = rule;
    const reword = async (text) => { ({ version } = await person(lead.id, { version, text }, "/b1")); };
    await reword("RULE-TWO");
    assert.ok(boardOf((await write(a.id, [["reject", "BROKEN-INPUT"]]))[0].text)?.includes("RULE-TWO"));
    next((await write(a.id, [["say", "4"]]))[0], "RULE-TWO", "rejected", true);
    assert.equal(boardOf((await write(a.id, [["say", "5"]]))[0].text), null);

    const limited = [["reject", `Usage limit reached · resets at ${new Date(Date.now() + 3_600_000).toISOString()}`]];
    const parked = async (word, what) => {
      assert.equal(store.getPendingResume(a.id)?.kind, "run", `${what}: at the limit`);
      const n = turns().length;
      await ok("POST", `/api/chats/${a.id}/auto-continue/now`, {});
      await waitForTruthy(() => turns().length > n, "the parked turn goes on");
      next(turns()[n], word, what, true);
      await waitForQuiet();
      await ok("DELETE", `/api/chats/${a.id}/auto-continue`);
      await waitForQuiet();
      next((await write(a.id, [["say", "6"]]))[0], word, `${what}, and given up`, true);
      assert.equal(boardOf((await write(a.id, [["say", "7"]]))[0].text), null);
    };
    await reword("RULE-THREE");
    await write(a.id, limited);
    await parked("RULE-THREE", "parked");
    // The same behind a turn of the same run that did have its answer.
    await queue(a.id, [["gate", "b"], ["say", "x"]]);
    await gate.reached("b");
    await reword("RULE-FOUR");
    await queue(a.id, limited);
    gate.open("b");
    await waitForQuiet();
    assert.ok(boardOf(turns().at(-1).text)?.includes("RULE-FOUR"));
    await parked("RULE-FOUR", "parked behind another turn");
    if (p !== "codex") return;
    // The thread is lost: the attempt to resume it had nothing new to tell, its repetition begins from nothing.
    store.updateChat(a.id, { claudeSessionId: "thread-that-is-gone" });
    assert.ok(boardOf((await write(a.id, [["say", "8"]]))[0].text)?.includes("RULE-FOUR"));
    assert.equal(boardOf((await write(a.id, [["say", "9"]]))[0].text), null);
  }));

  test(`(10) ${p}: a request that failed for a reason of its own has told the rules`, () => scene(async ({ chatAt, kid, queue, write, person, gate, turns, waitForQuiet }) => {
    const lead = await chatAt(p);
    let { version } = await person(lead.id, RULE);
    const reword = async (text) => { ({ version } = await person(lead.id, { version, text }, "/b1")); };
    const a = await kid(lead.id, "Anna", [["say", "1"]], { model, wake: "never" });
    await waitForQuiet();
    const overload = [["reject", "API Error: 529 Overloaded"]];
    const once = async (word) => {
      assert.ok(boardOf(turns().at(-1).text)?.includes(word), turns().at(-1).text);
      const [t] = await write(a.id, [["say", "2"]]);
      assert.equal(boardOf(t.text), null, word);
      if (p !== "claude") assert.equal(count(t.sees, `\n${word}\n`), 1, "it stands before the model");
    };
    await reword("RULE-TWO");
    await write(a.id, overload);
    await once("RULE-TWO");
    await queue(a.id, [["gate", "b"], ["say", "x"]]);
    await gate.reached("b");
    await reword("RULE-THREE");
    await queue(a.id, overload);
    gate.open("b");
    await waitForQuiet();
    await once("RULE-THREE");
  }));

  test(`(4) ${p}: a turn that died with the server is repeated with the rules in front`, () => scene(async ({ chatAt, kid, write, person, gate, crash, turns, waitForQuiet, waitForTruthy }) => {
    const lead = await chatAt(p);
    await person(lead.id, RULE);
    const a = await kid(lead.id, "Anna", [["gate", "a"], ["say", "1"]], { model, wake: "never" });
    await gate.reached("a");
    await crash();
    gate.open("a");
    await waitForTruthy(() => turns().length >= 2, "the turn is repeated");
    await waitForQuiet();
    assert.deepEqual(turns().map((t) => boardOf(t.text)?.includes("RULE-ONE")), [true, true]);
    assert.equal(boardOf((await write(a.id, [["say", "2"]]))[0].text), null);
  }, { childProcess: true }));

  test(`(5) ${p}: the calls in the block work as they stand, in every permission mode`, () => scene(async ({ chatAt, kid, write, person, ok, calls, turns, waitForQuiet }) => {
    for (const permissionMode of ["plan", "default", "acceptEdits", "bypassPermissions"]) {
      const lead = await chatAt(p, { title: `Lead ${permissionMode}`, permissionMode });
      const a = await kid(lead.id, "Anna", [["tool", "cbase_board", { action: "create", title: "Which one?", mention: ["human"] }], ["say", "1"]], { model, wake: "never" });
      await waitForQuiet();
      const task = await person(lead.id, { title: "Do it", assignee: `chat:${a.id}`, pinned: true });
      const [asked] = (await ok("GET", `/api/chats/${lead.id}/board`)).entries.filter((e) => e.title === "Which one?");
      assert.equal(asked.forYou, true);
      await waitForQuiet();
      const blockOf = ({ text }) => text.slice(text.search(/\[cbase — the board of this chat's tree(?=:| again)/), text.indexOf("</cbase-board>"));
      const callsIn = (text) => [...text.matchAll(/cbase_board (\{.*?\})/g)].map((m) => JSON.parse(m[1]));
      const woken = blockOf(turns().at(-1)), block = blockOf((await write(a.id, [["say", "2"]]))[0]); // the long head once, then the short one
      assert.ok(!woken.includes("Your open questions"), "nobody has written to her since she asked");
      const version = Number(new RegExp(`\\[${task.id}\\] "Do it": version (\\d+), open`).exec(block)?.[1]);
      const [shown, printed] = [[...callsIn(woken.split("<cbase-board>")[0]), ...callsIn(block.split("<cbase-board>")[0])], callsIn(block.split("<cbase-board>")[1])];
      const made = [...shown.map((c) => ({ ...c, ...(c.id ? { id: task.id } : {}), ...(c.version ? { version } : {}) })), ...printed]; // the head shows them with an example
      assert.deepEqual(made.map((c) => c.action), ["read", "read", "reply", "change", "read", "change"], `${woken}\n${block}`);
      const before = calls().length;
      await write(a.id, [...made.map((c) => ["tool", "cbase_board", c]), ["say", "3"]]);
      assert.equal(pendingPermissions.size, 0, `${permissionMode}: no card`);
      assert.deepEqual(calls().slice(before).map((c) => [JSON.parse(c.text).error, c.error]), made.map(() => [undefined, false]), `${permissionMode}: ${JSON.stringify(calls().slice(before))}`);
      const { entries } = await ok("GET", `/api/chats/${lead.id}/board`);
      assert.deepEqual(entries.map((e) => [e.title, e.status, e.replies, e.forYou]), [["Do it", "done", 1, false], ["Which one?", null, 0, false]], permissionMode);
    }
  }));

  test(`(6) ${p}: a long input and a long rule`, () => scene(async ({ chatAt, kid, call, queue, write, person, gate, turns, waitForQuiet }) => {
    const lead = await chatAt(p);
    const a = await kid(lead.id, "Anna", [["say", "1"]], { model, wake: "never" });
    await waitForQuiet();
    // Its first turn carried the instructions, which count as well; the loop engine's look-back would drop an input that long.
    const size = p === "codex" ? CODEX_INPUT_MAX - turns()[0].bytes - 4000 : 5000;
    const { version } = await person(lead.id, { title: "Long rule", text: `BEGIN${"y".repeat(7000)}END`, pinned: true });
    const long = (steps) => call("POST", `/api/chats/${a.id}/message`, { text: `${plan(steps)}${"x".repeat(size)}` });
    /** Named, then in full: only Codex has such a limit, to the others it comes at once. */
    const twice = ([one, two], word, what) => {
      const named = '"Long rule" is pinned, but does not fit into this turn. Read it before you go on: cbase_board {"action":"read","id":"b1"}';
      assert.deepEqual([one, two].map((t) => [t.text.includes(word), t.text.includes(named)]), p === "codex" ? [[false, true], [true, false]] : [[true, false], [false, false]], what);
      if (p === "codex") assert.ok(one.bytes <= CODEX_INPUT_MAX, String(one.bytes));
    };
    const n = turns().length;
    assert.equal((await long([["say", "2"]])).status, 202);
    await waitForQuiet();
    await write(a.id, [["say", "3"]]);
    twice(turns().slice(n), "END", "a new run");
    await queue(a.id, [["gate", "g"], ["say", "4"]]);
    await gate.reached("g");
    await person(lead.id, { version, text: `BEGIN${"z".repeat(7000)}FIN` }, "/b1");
    assert.equal((await long([["say", "5"]])).body.queued, true);
    gate.open("g");
    await waitForQuiet();
    await write(a.id, [["say", "6"]]);
    twice(turns().slice(-2), "FIN", "through the queue");
  }));

  test(`(8) ${p}: a fork by the person and a child that was moved out have no part in the board; a child begun from its parent's session has`, () => scene(async ({ chatAt, kid, write, person, ok, ws, gate, turns, waitForQuiet }) => {
    const lead = await chatAt(p);
    const a = await kid(lead.id, "Anna", [["gate", "born"], ["tool", "cbase_board", { action: "read" }], ["say", "1"]], { model, wake: "never" });
    await gate.reached("born");
    await person(lead.id, RULE); // born in its turn: only its tool told it of the board
    await person(lead.id, { title: "Something else" });
    gate.open("born");
    await waitForQuiet();
    await write(lead.id, [["say", "1"]]);
    await kid(lead.id, "Twin", [["say", "1"]], { fork: true, wake: "never" });
    await waitForQuiet();
    const twin = turns().at(-1);
    assert.equal(twin.fork ?? null, p === "claude" ? true : null, "at Claude with the session of its parent");
    assert.match(boardOf(twin.text) ?? "", /^[^\n]+\nPinned, for every chat of the tree:\n[^]*\nRULE-ONE\n<\/cbase-board-pinned>\n- 1 more entry on the board$/);
    assert.equal(boardOf(twin.text).split("\n")[0], INHERITED);
    const fork = await ok("POST", `/api/chats/${a.id}/fork`, {});
    const folder = await ok("POST", "/api/chat-folders", { workspaceId: ws.id, name: "Elsewhere" });
    await ok("PATCH", `/api/chats/${a.id}`, { folderId: folder.id });
    for (const id of [fork.id, a.id]) {
      assert.equal(boardOf((await write(id, [["say", "2"]]))[0].text), LEFT_TREE);
      assert.equal(boardOf((await write(id, [["say", "3"]]))[0].text), null);
    }
    assert.ok(!(await write(lead.id, [["say", "4"]]))[0].text.includes(LEFT_TREE));
  }));
}

for (const [how, step] of [
  ["a report on an entry", ["tool", "cbase_child_chat", { action: "report", state: "blocked", text: "NO-KEY", entry: "b1" }]],
  ["the start of a child for an entry", ["tool", "cbase_child_chat", { action: "start", title: "Below", entry: "b2", wake: "never", task: plan([["say", "x"]]) }]],
]) {
  test(`(9) known by nothing but ${how}: moved out, it hears that the board is not its own`, () => scene(async ({ chatAt, kid, write, person, ok, ws, gate, calls, turns, waitForQuiet }) => {
    const lead = await chatAt("claude");
    const a = await kid(lead.id, "Anna", [["gate", "born"], step, ["gate", "moved"], ["say", "1"]], { wake: "never" });
    await gate.reached("born");
    await person(lead.id, { title: "Yours", assignee: `chat:${a.id}`, status: "in_progress" });
    await person(lead.id, { title: "Anybody's", status: "open" });
    gate.open("born");
    await gate.reached("moved");
    assert.deepEqual(calls().map((c) => c.error), [false], JSON.stringify(calls()));
    const folder = await ok("POST", "/api/chat-folders", { workspaceId: ws.id, name: "Elsewhere" });
    await ok("PATCH", `/api/chats/${a.id}`, { folderId: folder.id });
    gate.open("moved");
    await waitForQuiet();
    assert.equal(turns().filter((t) => boardOf(t.text)?.includes("Yours")).length, 0, "no turn of hers was told of it");
    assert.equal(boardOf((await write(a.id, [["say", "2"]]))[0].text), LEFT_TREE);
  }));
}

for (const [top, ...below] of [["claude", "codex", "openrouter"], ["codex", "openrouter", "claude"], ["openrouter", "claude", "codex"]]) {
  test(`(7) ${top} leads ${below.join(" and ")}: each hears of the others, once`, () => scene(async ({ chatAt, kid, write, waitForQuiet, turns, calls }) => {
    const lead = await chatAt(top);
    await write(lead.id, [["tool", "cbase_board", { action: "create", title: "Rule", text: "LEAD-RULE", pinned: true }], ["say", "x"]]);
    const kids = [];
    for (const p of below) kids.push(await kid(lead.id, p, [["say", "x"]], { model: MODEL[p], wake: "never" }));
    await waitForQuiet();
    assert.deepEqual(turns().map((t) => [t.p, t.text.includes("\nLEAD-RULE\n")]).sort(), [[top, false], ...below.map((p) => [p, true])].sort(), "who wrote it is not told");
    const read = async (id) => boardOf((await write(id, [["say", "x"]]))[0].text);
    for (const [i, one] of kids.entries()) {
      const title = `From ${below[i]}`;
      await write(one.id, [["tool", "cbase_board", { action: "create", title }], ["say", "x"]]);
      const line = `- [b${i + 2}] "${title}": new, by "${below[i]}" (chat:${one.id})`;
      for (const id of [lead.id, kids[1 - i].id]) {
        const block = await read(id);
        assert.ok(block?.includes(line) && !block.includes("LEAD-RULE"), String(block));
      }
      for (const id of [lead.id, ...kids.map((k) => k.id)]) assert.equal(await read(id), null, "once, and nobody of its own");
    }
    assert.deepEqual(calls().filter((c) => c.error), []);
  }));
}
