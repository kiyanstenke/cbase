// Sheets in which somebody writes (components/useDiscard.ts), the REAL dialogs mounted (fixtures/component-bench.mjs).
//   (1) scheduled task, skill, subagent, section of the instructions, context entry, credential: Escape, a press beside the sheet and
//       "Cancel" ask before they throw away what was typed; "Cancel" at the question goes back to it, the yes closes; an untouched sheet
//       closes at once
//   (2) what comes from the server is no change: the settings of a task's chat, a newer version of a section that was loaded
//   (4) what the server says to a saved context entry (saved without an anchor) is shown
//   (3) two clicks on "Save" are one save (context entry, subagent, credential); after an error it can be pressed again
// Counter-tests: each sabotage (in memory) is caught by its check.
//
// Run:  node --test web/test/sheet-discard.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { cases } from "./fixtures/chat-bench.mjs";
import { bench, held } from "./fixtures/component-bench.mjs";

const HOOK = "components/useDiscard.ts", C = "components/";
const WS = { id: "w1", name: "WS", path: "/w", createdAt: 1, projects: [] };
const JOB = { id: "j1", workspaceId: "w1", chatId: "c1", instructions: "Look at the inbox", cadence: "daily", plan: { clockTime: "08:00" }, timeZone: "UTC", status: "active",
  nextAt: 1, retryAt: 0, lastRunAt: 0, lastStatus: "", lastError: "", createdAt: 1, updatedAt: 1, name: "Inbox", projectId: null, cadenceText: "", state: null, lastRun: null };
const SECTION = { id: "s1", title: "Tone", text: "Be brief.", scope: "all", enabled: true, version: 1, position: 1, projectId: null };

/** Per sheet: what draws it, how it opens, the field somebody writes into, and the request of its save. */
const SHEETS = {
  task: { file: "scheduled/JobDialog.tsx", name: "JobDialog", props: (s) => ({ workspace: WS, projectId: null, job: JOB, onClose: s.closed, onSaved() {}, onDeleted() {} }), field: "[data-scheduled-instructions]",
    open: (b) => b.until(() => b.doc.querySelector("[data-scheduled-save]")?.disabled === false, "the chat's settings") },
  skill: { file: "SkillDialog.tsx", name: "SkillDialog", props: (s) => ({ draft: { editing: null, name: "", description: "", body: "" }, onSave: s.save, onClose: s.closed }), field: '[role="dialog"] input' },
  subagent: { file: "AgentDialog.tsx", name: "AgentDialog", props: (s) => ({ draft: { editing: null, scope: "ws", name: "", description: "", tools: "", model: "", body: "", skills: [], mcp: {} }, skills: { value: [], reason: "", old: null, load() {}, again() {} }, workspaceId: "w1", projectId: null, onSave: s.save, onClose: s.closed }), field: '[role="dialog"] input' },
  section: { file: "AgentInstructions.tsx", name: "AgentInstructions", props: () => ({ workspaceId: "w1", projectId: null }), field: '[role="dialog"] textarea',
    open: async (b) => b.click(await b.until(() => b.doc.querySelector('[data-instruction="s1"]'), "the section")) },
  entry: { file: "ProjectContextPane.tsx", name: "ProjectContextPane", props: () => ({ projectId: "p1", projectName: "Shop" }), field: '[role="dialog"] input',
    open: async (b) => b.click(await b.until(() => b.button("+ Entry"), "the way to a new entry")) },
  credential: { file: "VarsPane.tsx", name: "VarsPane", props: () => ({ basePath: "/api/workspaces/w1", scope: "workspace" }), field: '[role="dialog"] input',
    open: async (b) => b.click(await b.until(() => b.button("New"), "the way to a new one")) },
};
const start = async (kind, replace) => {
  const { name, file, props, open } = SHEETS[kind];
  const b = await bench({ replace, entry: `export { PromptProvider } from "@/components/Prompts";\nexport { ${name} } from "@/components/${file.replace(".tsx", "")}";` });
  const s = { b, closes: 0, saves: [], answer: null, closed: () => { s.closes++; }, section: SECTION };
  s.save = async (d) => { s.saves.push(d); if (s.answer) await s.answer.promise; };
  s.said = [];
  b.w.alert = globalThis.alert = (text) => { s.said.push(text); };
  b.on("GET", /^\/api\//, () => []);
  b.on("GET", /^\/api\/providers$/, () => ({ active: "claude", providers: [] }));
  b.on("GET", /^\/api\/chats\/c1$/, () => ({ id: "c1", workspaceId: "w1", projectId: "p9", title: "Inbox", permissionMode: "default", provider: "claude", model: "x", effort: "" }));
  b.on("GET", /\/instructions(\?|$)/, () => ({ sections: [s.section], workspace: [s.section], project: [], cap: { title: 80, text: 20000, count: 50 } }));
  for (const method of ["POST", "PUT", "PATCH"]) b.on(method, /^\/api\//, (_m, body) => s.save(body).then(() => s.reply ?? { ok: true }));
  b.render(b.h(b.M.PromptProvider, null, b.h(b.M[name], props(s))));
  await open?.(b);
  s.sheet = () => b.doc.querySelector('[role="dialog"]');
  s.field = () => b.doc.querySelector(SHEETS[kind].field);
  s.question = () => b.doc.querySelector('[role="alertdialog"]');
  await b.until(s.field, "the sheet");
  await b.settle();
  s.gone = () => s.closes > 0 || !s.sheet();
  s.press = async (text) => { b.click([...s.question().querySelectorAll("button")].find((x) => x.textContent.trim() === text)); await b.until(() => !s.question(), "answered"); };
  s.ways = {
    escape: () => b.key(s.sheet(), "Escape"),
    beside: () => { s.sheet().dispatchEvent(new b.w.MouseEvent("mousedown", { bubbles: true })); b.click(s.sheet()); },
    cancel: () => b.click([...s.sheet().querySelectorAll("button")].find((x) => x.textContent.trim() === "Cancel")),
  };
  return s;
};
const run = (kind, check) => async (replace) => { const s = await start(kind, replace); try { await check(s, s.b); } finally { await s.b.close(); } };

const asks = (kind) => run(kind, async (s, b) => {
  b.type(s.field(), "typed for a while");
  await b.settle();
  for (const [way, go] of Object.entries(s.ways)) {
    go();
    await b.until(() => s.question() || s.gone(), `${way}: an answer`);
    assert.ok(s.question() && !s.gone(), `${way} threw it away without a word`);
    assert.match(s.question().textContent, /Discard unsaved changes\?/);
    await s.press("Cancel");
    assert.deepEqual([s.gone(), s.field().value], [false, "typed for a while"], way);
  }
  s.ways.escape();
  await b.until(s.question, "the question");
  await s.press("Dismiss");
  await b.until(s.gone, "closed");
});
const untouched = (kind) => run(kind, async (s, b) => {
  s.ways.escape();
  await b.until(() => s.question() || s.gone(), "an answer");
  assert.ok(!s.question(), "nothing was changed");
});
const newer = run("section", async (s, b) => {
  b.type(s.field(), "My own words.");
  await b.settle();
  s.reply = { status: 409, json: { error: "changed", code: "CONFLICT", conflict: { ...SECTION, text: "Be kind.", version: 2 }, current: { ...SECTION, text: "Be kind.", version: 2 }, section: { ...SECTION, text: "Be kind.", version: 2 } } };
  b.click(b.button("Save"));
  b.click(await b.until(() => b.button("Load new version"), "the conflict"));
  await b.until(() => s.field().value === "Be kind.", "the newer one");
  s.ways.escape();
  await b.until(() => s.question() || s.gone(), "an answer");
  assert.ok(!s.question(), "what was loaded is no change");
});
const once = (kind) => run(kind, async (s, b) => {
  for (const f of s.sheet().querySelectorAll(kind === "credential" ? "input, textarea" : "input")) if (f.type !== "checkbox") b.type(f, "NAME");
  await b.settle();
  s.answer = held();
  const save = () => [...s.sheet().querySelectorAll("button")].find((x) => /^(Save|Saving…)$/.test(x.textContent.trim()));
  b.click(save()); b.click(save());
  await b.settle();
  b.click(save());
  await b.settle();
  assert.deepEqual([s.saves.length, save().disabled], [1, true]);
  s.answer.promise.catch(() => {});
  s.answer.give(Promise.reject(new Error("the server is away")));
  await b.until(() => save() && !save().disabled, "it can be tried again");
  s.answer = null;
  b.click(save());
  await b.until(() => s.saves.length === 2, "the next try");
});

const hinted = run("entry", async (s, b) => {
  for (const f of s.sheet().querySelectorAll("input")) if (f.type !== "checkbox") b.type(f, "NAME");
  await b.settle();
  s.reply = { id: "e1", hint: "Saved, but without an anchor." };
  b.click([...s.sheet().querySelectorAll("button")].find((x) => x.textContent.trim() === "Save"));
  await b.until(s.gone, "saved");
  await b.until(() => s.said.length, "the word of the server");
  assert.equal(s.said.join(), "Saved, but without an anchor.");
});

const all = {};
for (const kind of Object.keys(SHEETS)) {
  all[`(1) ${kind}: what was typed is not thrown away without a word`] = [asks(kind), { [HOOK]: [["if (!dirty) return onClose();", "return onClose();"]] }];
  all[`(1) ${kind}: untouched it closes at once`] = [untouched(kind), { [HOOK]: [["const dirty = now !== first.current;", "const dirty = true;"]] }];
}
cases(test, assert, {
  ...all,
  "(2) a newer version that was loaded is no change": [newer, { [`${C}AgentInstructions.tsx`]: [["{ restart(); set(", "{ set("]] }],
  "(3) context entry: two clicks, one entry": [once("entry"), { [`${C}ProjectContextPane.tsx`]: [["if (saves.current) return;", ""], ["disabled={busy ||", "disabled={"]] }],
  "(4) context entry: saved, but without an anchor": [hinted, { [`${C}ProjectContextPane.tsx`]: [["if (saved?.hint) alert(saved.hint);", ""]] }],
  "(3) subagent: two clicks, one save": [once("subagent"), { [`${C}AgentDialog.tsx`]: [["if (saves.current) return;", ""], ["disabled={busy}", "disabled={false}"]] }],
  "(3) credential: two clicks, one save": [once("credential"), { [`${C}VarsPane.tsx`]: [["if (!draft || saves.current) return;", "if (!draft) return;"], ["disabled={busy ||", "disabled={"]] }],
});
