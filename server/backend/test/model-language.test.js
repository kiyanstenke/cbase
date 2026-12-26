// What only a model reads is English, whatever language the UI speaks (electron/server/i18n.js). The UI speaks German here.
//   (1) a report of a silent child chat: the parent's agent reads the frame and the server's own words in English, the person the same
//       message in their language; a child's task likewise
//   (2) the silent hints: a text built with T() reaches depositHint as a function — read from the source, at every place
//   (3) a rejected workflow card: the notice in the history in German, in the request in English
//   (4) the system prompt of a scheduled chat names the message by the words it begins with
//   (5) a message of the board with a report in it, and what the tools answer to a report on an entry of the board
//   (6) two oneshots whose words the person reads — the note of the goal check, the question which project a paste belongs to — are asked
//       for in the language of the interface
//
// Sabotage ⇒ red:
//   chats/wake.js: `prompt` from the message of the person                              => (1) (5)
//   chats/child-reports.js: `english` missing in silentPart                             => (1)
//   chats/child-reports.js: a refusal of the board without inEnglish                    => (5)
//   workflows/graph-message.js: messageFrame through a German text                       => (1)
//   runs/hints.js: the function called without inEnglish; a caller with a finished T text => (2)
//   dynworkflows/run.js: one text for prompt and display                                 => (3)
//   runs/system-prompt.js: "Scheduled run" fixed                                         => (4)
//   runs/post-run.js judgeGoal / claude.js routeDumpToProject: "German" fixed            => (5)
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { MODEL, PROVIDERS, plan, withProviders } from "./chat-tree-harness.mjs";
import { T, getUiLang, setUiLang } from "../electron/server/i18n.js";
import { routeDumpToProject } from "../electron/server/claude.js";
import { depositHint } from "../electron/server/runs/hints.js";
import { scheduledPrompt } from "../electron/server/runs/system-prompt.js";
import * as store from "../electron/server/store.js";

const SERVER = path.join(import.meta.dirname, "../electron/server");

test("(1) (2) what an agent is told, while the person reads German", async () => {
  await withProviders(async ({ chatAt, write, turns, waitForQuiet, call }) => {
    assert.equal(getUiLang(), "de");
    const lead = await chatAt("codex");
    await write(lead.id, [["tool", "cbase_child_chat", { action: "start", task: `CHILD-TASK ${plan([["say", "CHILD-ANSWER"]])}`, title: "Kid", model: MODEL.codex, wake: "each" }], ["say", "x"]]);
    await waitForQuiet();
    const task = turns().find((t) => t.text.includes("CHILD-TASK") && t.text.includes("message for you"));
    assert.ok(task, "the child's frame is English");
    const report = turns().find((t) => t.text.includes("CHILD-ANSWER") && t.text.includes("<cbase-message"));
    assert.ok(report, turns().map((t) => t.text.slice(0, 300)).join("\n---\n"));
    for (const words of ["This one is a report", "It has stopped working.", "Its last answer", "No report."]) assert.ok(report.text.includes(words), words);
    assert.ok(!report.text.includes(T("It has stopped working.")));
    const rows = (await call("GET", `/api/chats/${lead.id}/log`)).body;
    assert.ok(rows.some((r) => r.role === "user" && r.text.includes(T("It has stopped working.")) && r.text.includes("CHILD-ANSWER")), "the person's row");

    assert.notEqual(T("Its last answer"), "Its last answer");
    depositHint(lead.id, () => T("Its last answer"));
    assert.equal(store.openHints(lead.id).at(-1).text, "Its last answer");
  });
});

test("(2) no finished T text goes into a silent hint", () => {
  const files = fs.readdirSync(SERVER, { recursive: true }).filter((f) => f.endsWith(".js"));
  let calls = 0;
  const wrong = [];
  for (const f of files) {
    const source = fs.readFileSync(path.join(SERVER, f), "utf8");
    calls += source.split("depositHint(").length - 1;
    const names = f.startsWith("stacks/") ? "(?:depositHint|hint)" : "depositHint";
    for (const m of source.matchAll(new RegExp(`(?<![\\w.])${names}\\((?:\\{[^}]*\\}|[^,(){}]|\\([^()]*\\))+,\\s*(?:[\\w.]+(?: === "\\w+")?\\s*\\?\\s*)?T[(\`]`, "g"))) wrong.push(`${f}: ${m[0].slice(0, 80)}`);
  }
  assert.ok(calls > 30, `${calls} calls read`);
  assert.deepEqual(wrong, []);
});

test("(3) the notice of a rejected workflow card", async () => {
  await withProviders(async ({ chatAt, write, turns, waitForQuiet, call }) => {
    const c = await chatAt("codex");
    const script = 'export const meta = { name: "wf", description: "d", phases: [] };\nreturn 1;';
    await write(c.id, [["tool", "cbase_dynamic_workflow", { script }], ["say", "x"]]);
    await waitForQuiet();
    const rows = async () => (await call("GET", `/api/chats/${c.id}/log`)).body;
    const card = (await rows()).map((r) => /"requestId":"([^"]+)"/.exec(r.text)?.[1]).find(Boolean);
    assert.ok(card, JSON.stringify((await rows()).map((r) => [r.role, r.text.slice(0, 200)])));
    assert.equal((await call("POST", `/api/chats/${c.id}/dyn-workflows/approval`, { requestId: card, decision: "reject" })).status, 200);
    await waitForQuiet();
    const said = T`The user rejected the approval card of the dynamic workflow "${"wf"}". Nothing ran. Do not start it again; do the task without a workflow or ask the user how they want to proceed.`;
    assert.ok(!said.startsWith("The user"));
    assert.ok(turns().at(-1).text.includes("The user rejected the approval card"), turns().at(-1).text);
    assert.ok((await rows()).some((r) => r.role === "user" && r.text.includes(said.slice(0, 20))));
  });
});

test("(4) a scheduled chat's prompt names the message as it arrives", () => {
  const text = scheduledPrompt({ timeZone: "UTC", instructions: "do it" });
  assert.ok(text.includes(`A message "${T("Scheduled run")} …"`), text);
  assert.ok(T`Scheduled run "${"x"}" — ${"now"}${""}`.startsWith(T("Scheduled run")));
});

for (const p of PROVIDERS) test(`(5) ${p}: the board, while the person reads German`, async () => {
  await withProviders(async ({ chatAt, kid, turns, calls, waitForQuiet, call }) => {
    const lead = await chatAt(p);
    await kid(lead.id, "Kid", [
      ["tool", "cbase_board", { action: "create", title: "Look here", mention: [`chat:${lead.id}`] }],
      ["tool", "cbase_child_chat", { action: "report", state: "done", text: "READY", entry: "b77" }],
      ["report", "done", "READY", ["a.md"]], ["say", "x"],
    ], { model: MODEL[p] });
    await waitForQuiet();
    assert.ok(calls().some((c) => c.text.includes("b77 is not on the board of this chat.")), JSON.stringify(calls()));
    const woken = turns().find((t) => t.text.includes('kind="board"'));
    assert.ok(woken?.text.includes("[b1] mentioned by") && woken.text.includes("References: a.md"), woken?.text);
    const row = (await call("GET", `/api/chats/${lead.id}/log`)).body.find((r) => r.role === "user" && r.text.includes('kind="board"'));
    assert.notEqual(T("References"), "References");
    assert.ok(row.text.includes(`${T("References")}: a.md`), row.text);
  });
});

test("(6) a note the person reads comes in the language of the interface", async () => {
  await withProviders(async ({ chatAt, root, write, waitForQuiet }) => {
    const asked = (what) => fs.readFileSync(path.join(root, "oneshots.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l)).findLast((p) => p.includes(what));
    try {
      for (const [lang, word, other] of [["en", "English", "German"], ["de", "German", "English"]]) {
        setUiLang(lang);
        const c = await chatAt("claude", { title: lang });
        store.updateChat(c.id, { goal: `GOAL-${lang}` });
        await write(c.id, [["say", "x"]]);
        await waitForQuiet();
        const judge = asked(`GOAL-${lang}`);
        assert.ok(judge.includes(`at most 12 words, in ${word}"`) && !judge.includes(`in ${other}`), judge.slice(0, 500));
        await routeDumpToProject({ text: `PASTE-${lang}`, projects: [{ id: "a", name: "A" }, { id: "b", name: "B" }] });
        const route = asked(`PASTE-${lang}`);
        assert.ok(route.includes(`a short ${word} follow-up question (question)`), route.slice(-500));
      }
    } finally { setUiLang("de"); }
  });
});
