// The fields of a workflow step and of its trigger while somebody types, key by key, into the REAL dialog (fixtures/component-bench.mjs).
//   (1) the fixed list of a loop: line breaks and spaces stay in the field, the step gets clean items at every key; another list from
//       outside (undo) replaces the text
//   (2) a number field (components/NumberField.tsx): 120 becomes 120 and never something else on the way; what is out of the range is
//       brought into it when the field is left, by blur, by Enter or because the sheet closes; an emptied one keeps its value
//   (3) no number field of the app brings its text into the range on every key (by source)
//   (4) another GitLab account: on another host the project and the group have to be chosen again, on the same one they stay; a newly
//       connected one and the only one count as chosen too
// Counter-tests: each sabotage (in memory) is caught by its check.
//
// Run:  node --test web/test/workflow-fields.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { cases } from "./fixtures/chat-bench.mjs";
import { bench } from "./fixtures/component-bench.mjs";

const NODE = "components/workflow/WorkflowNodeDialog.tsx", TRIGGER = "components/workflow/WorkflowTriggerSettings.tsx", FIELD = "components/NumberField.tsx";
const ENTRY = `import { useState } from "react";
export { PromptProvider } from "@/components/Prompts";
import { WorkflowNodeDialog } from "@/components/workflow/WorkflowNodeDialog";
/** Holds the step like the editor does: every patch at once. */
export function Harness({ first, trigger, hold }: { first: any; trigger: any; hold: any }) {
  const [node, setNode] = useState(first), [open, setOpen] = useState(true);
  const t = { ...trigger, ...node.trigger };
  Object.assign(hold, { node, trigger: t, setNode, close: () => setOpen(false) });
  if (!open) return null;
  return <WorkflowNodeDialog node={node} graph={{ nodes: [node], edges: [] }} trigger={t} typeLabel="Step" cycle={new Set()} caps={new Map()} limits={{ maxVisits: 5, maxVisitsLimit: 50, maxIterations: 200, doneRounds: 3 } as any}
    wf={{} as any} workspaceId="w1" projectId={null} onChange={(p: any) => { hold.patches.push(p); setNode((n: any) => ({ ...n, ...p })); }} onRemove={() => {}} onClose={() => {}} triggerStatus={null} onTestTrigger={async () => ({}) as any} />;
}`;
const BASE = { source: "gitlab", accountId: "", scope: "project", projectId: "", projectPath: "", groupId: "", groupPath: "", events: [], labels: "", branch: "", skipMine: true, intervalSec: 60 };
const account = (id, host) => ({ id, label: id, host, userName: "", userId: 1, hasToken: true, status: "", checkedAt: 1 });

const run = (check, { node = {}, trigger = {}, accounts = [] } = {}) => async (replace) => {
  const b = await bench({ entry: ENTRY, replace });
  try {
    const s = { patches: [], accounts: [...accounts] };
    b.on("GET", /^\/api\//, () => []);
    b.on("GET", /^\/api\/gitlab\/accounts$/, () => ({ accounts: s.accounts }));
    b.render(b.h(b.M.PromptProvider, null, b.h(b.M.Harness, { first: { id: "n1", type: "loop", title: "Step", text: "", x: 0, y: 0, ...node }, trigger: { ...BASE, ...trigger }, hold: s })));
    /** As a person: each key goes behind what stands in the field; the first one replaces it (selected before). */
    s.keys = async (find, text, replaces = true) => {
      for (const [i, c] of [...text].entries()) { const el = find(); b.type(el, (i || !replaces ? el.value : "") + c); await b.settle(); }
    };
    s.leave = async (el) => { el.dispatchEvent(new b.w.FocusEvent("focusout", { bubbles: true })); await b.settle(); };
    await check(s, b);
  } finally { await b.close(); }
};

const list = run(async (s, b) => {
  const field = () => b.doc.querySelectorAll("textarea")[1];
  await b.until(field, "the list");
  await s.keys(field, "fix the login\nwrite  tests \n\n");
  assert.equal(field().value, "fix the login\nwrite  tests \n\n");
  assert.deepEqual(s.node.items, ["fix the login", "write  tests"]);
  s.setNode((n) => ({ ...n, items: ["from before"] }));
  await b.until(() => field().value === "from before", "undo shows the list it brought back");
});
const triggerNode = { node: { type: "trigger" }, trigger: { scope: "all" } };
const number = run(async (s, b) => {
  const field = () => b.doc.querySelector('input[type="number"]');
  await b.until(field, "the interval");
  await s.keys(field, "120");
  assert.deepEqual([field().value, s.trigger.intervalSec], ["120", 120]);
  await s.keys(field, "300");
  assert.ok(s.patches.every((p) => p.trigger.intervalSec >= 30), "a value out of the range on the way");
  assert.deepEqual([field().value, s.trigger.intervalSec], ["300", 300]);
  await s.keys(field, "9");
  assert.deepEqual([field().value, s.trigger.intervalSec], ["9", 300], "not there yet");
  await s.leave(field());
  assert.deepEqual([field().value, s.trigger.intervalSec], ["30", 30], "left: brought into the range");
  b.type(field(), "");
  await b.settle();
  assert.equal(field().value, "");
  await s.leave(field());
  assert.deepEqual([field().value, s.trigger.intervalSec], ["30", 30], "emptied: the value stays");
  await s.keys(field, "5000");
  b.key(field(), "Enter");
  await b.settle();
  assert.deepEqual([field().value, s.trigger.intervalSec], ["3600", 3600]);
}, triggerNode);
const closing = run(async (s, b) => {
  const field = () => b.doc.querySelector('input[type="number"]');
  await b.until(field, "the interval");
  await s.keys(field, "7200");
  assert.equal(s.trigger.intervalSec, 720);
  s.close();
  await b.until(() => s.node.trigger.intervalSec === 3600, "what stood there counts when the sheet closes");
}, triggerNode);
const items = run(async (s, b) => {
  const field = () => b.doc.querySelector('input[type="number"]');
  await b.until(field, "the most items");
  b.type(field(), "");
  await b.settle();
  await s.keys(field, "35", false); // emptied first: nothing may have come back in front
  assert.deepEqual([field().value, s.node.maxIterations], ["35", 35]);
});

const chosen = { accountId: "a", projectId: "42", projectPath: "shop/till", groupId: "7", groupPath: "shop" };
const target = (s) => [s.trigger.accountId, s.trigger.projectId, s.trigger.projectPath, s.trigger.groupId, s.trigger.groupPath];
const GONE = ["", "", "", ""], KEPT = ["42", "shop/till", "7", "shop"];
const three = [account("a", "https://one.example.com"), account("b", "https://two.example.com"), account("c", "https://one.example.com")];
const pick = async (s, b, id) => {
  const el = await b.until(() => b.doc.querySelector("select"), "the accounts");
  Object.getOwnPropertyDescriptor(b.w.HTMLSelectElement.prototype, "value").set.call(el, id);
  el.dispatchEvent(new b.w.Event("change", { bubbles: true }));
  await b.until(() => s.trigger.accountId === id, "chosen");
};
const otherAccount = run(async (s, b) => {
  await pick(s, b, "c");
  assert.deepEqual(target(s), ["c", ...KEPT], "the same host");
  await pick(s, b, "b");
  assert.deepEqual(target(s), ["b", ...GONE], "another host");
  assert.match(b.doc.body.textContent, /No project chosen yet/);
}, { node: { type: "trigger" }, trigger: chosen, accounts: three });
const connected = run(async (s, b) => {
  await b.until(() => b.doc.querySelector("select"), "the accounts");
  b.click(b.button("Connect another"));
  b.type(await b.until(() => b.doc.querySelector('input[type="password"]'), "the token"), "placeholder");
  b.on("POST", /^\/api\/gitlab\/accounts$/, () => { const a = account("n", "https://two.example.com"); s.accounts.push(a); return a; });
  await b.until(() => !b.button("Connect").disabled, "ready");
  b.click(b.button("Connect"));
  await b.until(() => s.trigger.accountId === "n", "chosen");
  assert.deepEqual(target(s), ["n", ...GONE]);
}, { node: { type: "trigger" }, trigger: chosen, accounts: [three[0]] });
const only = run(async (s, b) => {
  await b.until(() => s.trigger?.accountId === "b", "the only one");
  assert.deepEqual(target(s), ["b", ...GONE], "nobody knows where the project of the account before was");
}, { node: { type: "trigger" }, trigger: { ...chosen, accountId: "" }, accounts: [three[1]] });

cases(test, assert, {
  "(1) the fixed list keeps what is typed": [list, { [NODE]: [["=== given ? text : given;", "=== given ? given : given;"]] }],
  "(1) another list from outside": [list, { [NODE]: [["=== given ? text : given;", "=== given ? text : text;"]] }],
  "(2) the interval is typed as it is": [number, { [FIELD]: [["        type(e.target.value);\n", ""]] }],
  "(2) the closing sheet counts": [closing, { [FIELD]: [["useEffect(() => () => last.current(), []);", ""]] }],
  "(2) the most items": [items, { [NODE]: [["onChange={(maxIterations) => onChange({ maxIterations })}", "onChange={() => {}}"]] }],
  "(4) an account on another host": [otherAccount, { [TRIGGER]: [["const stays = !fresh || account?.host === fresh.host;", "const stays = true;"]] }],
  "(4) an account on the same host": [otherAccount, { [TRIGGER]: [["const stays = !fresh || account?.host === fresh.host;", "const stays = false;"]] }],
  "(4) a newly connected account": [connected, { [TRIGGER]: [["chooseAccount(acc);", "onChange({ accountId: acc.id });"]] }],
  "(4) the only account": [only, { [TRIGGER]: [["if (only) chooseAccount(accounts?.[0]);", "if (only) onChange({ accountId: only });"]] }],
});

const src = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "src");
/** The number inputs whose `onChange` computes a range. */
const clamped = (text) => [...text.matchAll(/<input\b[^<]*?type="number"[\s\S]*?\/>/g)].map((m) => m[0]).filter((x) => /onChange=[\s\S]*(Math\.(min|max)|clamp)\(/.test(x));
test("(3) no number field brings its text into the range on every key", (t) => {
  let fields = 0;
  for (const f of fs.readdirSync(src, { recursive: true }).filter((x) => x.endsWith(".tsx"))) {
    const text = fs.readFileSync(path.join(src, f), "utf8");
    fields += (text.match(/type="number"/g) ?? []).length;
    assert.deepEqual(clamped(text), [], `${f}: use components/NumberField.tsx`);
  }
  assert.ok(fields > 3, "the search finds no number fields");
  t.diagnostic(`${fields} number fields`);
  assert.equal(clamped('<input\n type="number" min={9}\n value={v} onChange={(e) => set(Math.max(9, Number(e.target.value)))} />').length, 1, "the search does not see the old form");
});
