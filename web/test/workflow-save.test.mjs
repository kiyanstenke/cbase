// Saving in the web's workflow editor. The REAL WorkflowEditor runs in jsdom (fixtures/component-bench.mjs) against a small server with
// the route's contract (`base` = `updatedAt`, 409 `CHANGED` with the stored workflow; server/backend/test/save-base.test.js).
//   (1) saved elsewhere since: arming does not go over it; the row names the changed steps; "Reload" takes the stored one, "Keep mine"
//       saves the own one with the switch that was meant
//   (2) what is changed while a save is on its way stays and stays unsaved
//   (3) before the workflow is read there is nothing to save; leaving with unsaved changes asks
//   (5) left another way (the menu), what is unsaved is there on the way back, still unsaved, and a save elsewhere meanwhile is noticed;
//       after "Discard changes" it is gone
//   (6) Escape closes a dialog from its field, and nothing else while a field has the focus
//   (4) without a name nothing is sent, neither by "Save" nor by arming, and the reason is said; with one again it is saved
// Counter-tests: each sabotage (in memory) is caught by its check.
//
// Run:  node --test web/test/workflow-save.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { bench, held } from "./fixtures/component-bench.mjs";

const EDITOR = "components/workflow/WorkflowEditor.tsx";
const ENTRY = `export { PromptProvider } from "@/components/Prompts";
export { WorkflowEditor } from "@/components/workflow/WorkflowEditor";`;
const node = (id, more) => ({ id, type: "instruction", title: `Step ${id}`, text: `do ${id}`, x: 0, y: 0, ...more });

async function start(replace) {
  const b = await bench({ entry: ENTRY, replace: replace ? { [EDITOR]: replace } : {} });
  let at = 100;
  const s = { b, puts: [], closed: 0, wait: null, stored: {
    id: "w", name: "Release", description: "", projectId: null, nodeCount: 2, steps: 2, active: false, triggers: [], lock: { scope: "project", template: "" }, run: {}, holding: [], updatedAt: at, problems: [],
    graph: { nodes: [node("a"), node("t", { type: "trigger", title: "Trigger", x: 400, trigger: { source: "gitlab", events: [] } })], edges: [] },
  } };
  s.elsewhere = (patch) => { s.stored = { ...s.stored, ...patch, updatedAt: ++at }; };
  b.on("GET", /^\/api\/providers$/, () => ({ active: "claude", providers: [] }));
  b.on("GET", /^\/api\/w\/w$/, () => (s.load ? s.load.promise : s.stored));
  b.on("PUT", /^\/api\/w\/w$/, async (_m, body) => {
    s.puts.push(body);
    if (s.wait) await s.wait.promise;
    if (body.base !== undefined && body.base !== s.stored.updatedAt) return { status: 409, json: { error: "saved elsewhere", code: "CHANGED", current: s.stored } };
    const { base: _base, ...fields } = body;
    s.elsewhere(fields);
    return s.stored;
  });
  s.mount = () => b.render(b.h(b.M.PromptProvider, null, b.h(b.M.WorkflowEditor, { base: "/api/w", id: "w", workspaceId: "w1", projectId: null, onClose: () => { s.closed++; } })));
  s.text = () => b.doc.body.textContent;
  s.add = () => { const n = [...b.doc.querySelectorAll("button")].find((x) => /^Condition/.test(x.textContent.trim())); b.click(n); };
  s.row = () => b.doc.querySelector("[data-workflow-conflict]");
  s.arm = () => b.click(b.doc.querySelector('button[role="switch"][aria-label="Arm the trigger"]'));
  s.unsaved = () => /unsaved/.test(s.text());
  // The node dialog opens on a new step; Escape closes it.
  s.escape = () => b.w.dispatchEvent(new b.w.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  return s;
}
const run = (check) => async (replace) => { const s = await start(replace); try { await check(s, s.b); } finally { await s.b.close(); } };

const elsewhere = run(async (s, b) => {
  s.mount();
  await b.until(() => /Step a/.test(s.text()), "the workflow");
  s.elsewhere({ name: "Release two", graph: { nodes: [node("a", { text: "from the phone" }), ...s.stored.graph.nodes.slice(1), node("n", { title: "New" })], edges: [] } });
  s.arm();
  await b.until(() => s.row() || s.stored.active, "the answer");
  assert.deepEqual([s.stored.name, s.stored.active, s.stored.graph.nodes.length], ["Release two", false, 3], "nothing goes over it");
  assert.match(s.row().textContent, /Release two.*Changed steps: Step a, New/);
  b.click(b.button("Keep mine"));
  await b.until(() => s.stored.active, "the own one, with the switch");
  assert.deepEqual([s.stored.name, s.stored.graph.nodes.length], ["Release", 2]);
  await b.until(() => !s.row() && b.doc.querySelector('button[role="switch"][aria-checked="true"]:not(:disabled)'), "saved, the row is gone");
  s.elsewhere({ graph: { nodes: [node("z", { title: "Only this" })], edges: [] } });
  s.arm();
  await b.until(s.row, "the choice");
  b.click(b.button("Reload"));
  await b.until(() => /Only this/.test(s.text()) && !/Step a/.test(s.text()), "the stored one");
  assert.ok(!s.row() && !s.unsaved());
});

const onTheWay = run(async (s, b) => {
  s.mount();
  await b.until(() => /Step a/.test(s.text()), "the workflow");
  s.add();
  await b.until(s.unsaved, "the first step");
  s.wait = held();
  b.click(b.button("Save"));
  await b.until(() => s.puts.length === 1, "the save is on its way");
  s.add();
  await b.settle();
  s.wait.give();
  s.wait = null;
  await b.until(() => b.button("Save") && !b.button("Saving…"), "the answer");
  await b.settle();
  assert.equal(s.stored.graph.nodes.length, 3, "sent: one new step");
  assert.ok(s.unsaved(), "the second one is unsaved");
  b.click(b.button("Save"));
  await b.until(() => s.stored.graph.nodes.length === 4, "both are saved then");
  await b.until(() => !s.unsaved(), "saved");
});

const first = run(async (s, b) => {
  s.load = held();
  s.mount();
  await b.until(() => b.button("Save"), "the editor");
  s.add();
  await b.settle();
  s.escape();
  b.click(b.button("Save"));
  await b.settle();
  assert.deepEqual(s.puts, [], "nothing is sent before it was read");
  s.load.give(s.stored);
  await b.until(() => /Step a/.test(s.text()), "the workflow");
  s.add();
  await b.until(s.unsaved, "unsaved");
  s.escape();
  b.click(b.button("Overview"));
  await b.until(() => s.closed || /Discard the unsaved changes to Release\?/.test(s.text()), "the question");
  assert.equal(s.closed, 0);
  b.click(b.button("Discard changes"));
  await b.until(() => s.closed === 1, "left");
});

const blankName = run(async (s, b) => {
  const openSettings = async (name) => {
    b.click(b.doc.querySelector('[title^="Workflow settings"]'));
    const field = await b.until(() => b.doc.querySelector('input[placeholder="Workflow name"]'), "the name's field");
    b.type(field, name);
    await b.until(() => field.value === name, "the name is typed");
  };
  s.mount();
  await b.until(() => /Step a/.test(s.text()), "the workflow");
  await openSettings("   ");
  await b.until(s.unsaved, "unsaved");
  s.escape();
  b.click(b.button("Save"));
  s.arm();
  await b.until(() => /The workflow needs a name\./.test(s.text()), "the reason");
  await b.settle();
  assert.deepEqual(s.puts, []);
  assert.ok(s.unsaved(), "it does not count as saved");
  await openSettings("Release two");
  s.escape();
  b.click(b.button("Save"));
  await b.until(() => s.stored.name === "Release two" && !s.unsaved(), "saved with a name");
  assert.ok(!/The workflow needs a name/.test(s.text()));
});

const away = run(async (s, b) => {
  const [work, menu] = [s.mount, () => b.render(b.h("div", null, "elsewhere"))];
  work();
  await b.until(() => /Step a/.test(s.text()), "the workflow");
  s.add();
  await b.until(s.unsaved, "unsaved");
  menu();
  await b.until(() => /elsewhere/.test(s.text()) && !/Step a/.test(s.text()), "left");
  s.elsewhere({ name: "Release two" });
  work();
  await b.until(s.unsaved, "back, and still unsaved");
  b.click(b.button("Save"));
  await b.until(() => s.row() || s.stored.graph.nodes.length === 3, "the answer");
  assert.ok(s.row(), "saved elsewhere meanwhile: asked, not overwritten");
  b.click(b.button("Keep mine"));
  await b.until(() => s.stored.graph.nodes.length === 3 && !s.unsaved(), "saved");
  s.add();
  await b.until(s.unsaved, "unsaved again");
  s.escape();
  b.click(b.button("Overview"));
  await b.until(() => b.button("Discard changes"), "the question");
  b.click(b.button("Discard changes"));
  await b.until(() => s.closed === 1, "left");
  menu();
  await b.settle();
  work();
  await b.until(() => /Step a/.test(s.text()), "the workflow");
  await b.settle();
  assert.ok(!s.unsaved(), "discarded is gone");
});

const escapeKey = run(async (s, b) => {
  const field = () => [...b.doc.querySelectorAll('[aria-modal="true"] input')].find((x) => /^Condition/.test(x.value) || x.value === "Is it green?");
  s.mount();
  await b.until(() => /Step a/.test(s.text()), "the workflow");
  s.add();
  await b.until(field, "the dialog of the new step");
  b.type(field(), "Is it green?");
  await b.until(() => field()?.value === "Is it green?", "typed");
  field().dispatchEvent(new b.w.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  await b.settle();
  assert.ok(!b.doc.querySelector('[aria-modal="true"]'), "closed");
  assert.ok(s.unsaved() && /Is it green\?/.test(s.text()), "what was typed stays");
});

test("(1) a workflow saved elsewhere is not overwritten", () => elsewhere());
test("(2) a change made while saving stays", () => onTheWay());
test("(3) nothing is saved before it was read, leaving asks", () => first());
test("(4) a workflow without a name is not saved", () => blankName());
test("(5) unsaved work waits for the way back", () => away());
test("(6) Escape closes a dialog from its field", () => escapeKey());

test("counter-tests: each sabotage is caught", async () => {
  const green = [];
  for (const [name, check, replace] of [
    ["no base", elsewhere, [[" base: from.at,", ""]]],
    ["the switch is forgotten", elsewhere, [["void save(conflict.active);", "void save();"]]],
    ["the answer replaces everything", onTheWay, [["setGraph(afterSaving(sent.graph, now.graph, saved.graph));", "setGraph(saved.graph);"]]],
    ["everything counts as saved", onTheWay, [["setDirty((Object.keys(sent) as (keyof typeof sent)[]).some((k) => now[k] !== sent[k]));", "setDirty(false);"]]],
    ["saving without having read", first, [["if (!startedFrom.current) return;\n", ""], ["if (!from) return null;", "if (!from) { void api(`${base}/${id}`, { method: \"PUT\", body: JSON.stringify(nowRef.current) }); return null; }"], ["disabled={saving || !dirty || !flow}", "disabled={saving || !dirty}"]]],
    ["a blank name is sent", blankName, [["if (!sent.name.trim()) {", "if (false) {"]]],
    ["nothing is kept on the way out", away, [["if (unsaved.current && startedFrom.current) keepUnsaved(", "if (false) keepUnsaved("]]],
    ["the kept state counts as based on the stored one", away, [["      startedFrom.current = kept.from;\n", ""]]],
    ["what is discarded is kept", away, [["    unsaved.current = null;\n    setDirty(false);\n", ""]]],
    ["a field swallows Escape", escapeKey, [["(!typing || editing || metaOpen)", "!typing"]]],
    ["leaving without a question", first, [["onClick={() => { void leave(); }}", "onClick={onClose}"]]],
  ]) {
    try { await check(replace); green.push(name); } catch (e) { if (/anchor not exactly once|Build failed/.test(String(e))) throw e; }
  }
  assert.deepEqual(green, [], "these sabotages stayed green");
});
