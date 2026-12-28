// The dumpster of the workspace page and of the project's context, both MOUNTED (fixtures/component-bench.mjs).
//   (1) the destination chosen in one workspace is not the one of the next: text goes nowhere the form does not show
//   (2) a chosen project that is deleted meanwhile gives way to "Detect automatically"
//   (3) what is typed (or added as a file) while the last drop is still being sorted stays in the form
//   (4) project: Cmd+Enter during the wait does not file the same text a second time
//   (5) iOS clears its fields only where they still hold what was sent (by source, Code/ContextPanes.swift)
// The server's half of (1) is held by server/backend/test/coding-jobs.test.js. Counter-tests: each sabotage (in memory) is caught by its check.
//
// Run:  node --test web/test/dumpster.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { cases } from "./fixtures/chat-bench.mjs";
import { bench, chooseWorkspace, held } from "./fixtures/component-bench.mjs";

const PAGE = "app/workspaces/page.tsx", PANE = "components/ProjectContextPane.tsx";
const ENTRY = `export { PromptProvider } from "@/components/Prompts";
export { default as Page } from "@/app/workspaces/page";
export { ProjectContextPane } from "@/components/ProjectContextPane";`;
const setup = (check, mount) => async (replace) => {
  const b = await bench({ entry: ENTRY, replace, url: "http://localhost/workspaces/" });
  try {
    b.on("GET", /^\/api\//, () => ({ status: 404, json: { error: "not found" } }));
    await check(await mount(b), b);
  } finally { await b.close(); }
};
const press = (b, label) => async () => b.click(await b.until(() => b.button(label) ?? [...b.doc.querySelectorAll('button, [role="tab"], [role="radio"]')].find((x) => x.textContent.trim() === label), label));

// ── The workspace page ──
const page = async (b) => {
  const s = { projects: { w1: [{ id: "p-w1", name: "Shop", path: "/p" }], w2: [{ id: "p-w2", name: "Till", path: "/q" }] } };
  const w = (id) => ({ id, name: id === "w1" ? "Alpha" : "Beta", path: `/${id}`, projects: [] });
  b.on("GET", /^\/api\/workspaces$/, () => [w("w1"), w("w2")]);
  b.on("GET", /^\/api\/workspaces\/(w\d)\/overview$/, (m) => ({ ...w(m[1]), projects: s.projects[m[1]], exists: true, hasClaudeMd: false, agents: [], categories: [], contextCount: 0, varsCount: 0 }));
  b.on("GET", /^\/api\/(chats\?|chat-folders)|\/context\?/, () => []);
  for (const id of ["w1", "w2"]) b.w.localStorage.setItem(`cbase-tab:${id}`, "context");
  b.render(b.h(b.M.PromptProvider, null, b.h(b.M.Page)));
  s.target = () => [...b.doc.querySelectorAll("form select")].find((x) => x.querySelector('option[value="workspace"]'));
  s.form = () => s.target().closest("form"); // the chat in the tab beside it has one too
  s.text = () => s.form().querySelector("textarea");
  s.open = async (id) => {
    await chooseWorkspace(b, id);
    await b.until(() => s.target()?.querySelector(`option[value="p-${id}"]`) || b.button("Dumpster") || [...b.doc.querySelectorAll('[role="tab"], [role="radio"]')].some((x) => x.textContent.trim() === "Dumpster"), `the context of ${id}`);
    if (!s.target()) await press(b, "Dumpster")();
    await b.until(() => s.target()?.querySelector(`option[value="p-${id}"]`), `the projects of ${id}`);
  };
  s.choose = async (value) => {
    const el = s.target();
    Object.getOwnPropertyDescriptor(b.w.HTMLSelectElement.prototype, "value").set.call(el, value);
    el.dispatchEvent(new b.w.Event("change", { bubbles: true }));
    await b.settle();
    assert.equal(s.target().value, value);
  };
  s.submit = () => s.form().dispatchEvent(new b.w.Event("submit", { bubbles: true, cancelable: true }));
  s.posts = () => b.calls.filter((c) => c.method === "POST" && /\/context$/.test(c.path));
  return s;
};
const created = { target: "workspace", status: "created", item: { category: "notes", title: "Note" } };
const nextWorkspace = setup(async (s, b) => {
  b.on("POST", /^\/api\/workspaces\/w\d\/context$/, () => created);
  await s.open("w1");
  await s.choose("p-w1");
  await s.open("w2");
  assert.equal(s.target().value, "auto", "the form shows the default");
  b.type(s.text(), "a note about the till");
  await b.settle();
  s.submit();
  await b.until(() => s.posts().length, "the drop");
  assert.deepEqual([s.posts()[0].path, s.posts()[0].body.projectId], ["/api/workspaces/w2/context", undefined], "nothing but what the form shows is sent");
}, page);
const deleted = setup(async (s, b) => {
  b.on("POST", /^\/api\/workspaces\/w\d\/context$/, () => created);
  await s.open("w1");
  await s.choose("p-w1");
  s.projects.w1 = [{ id: "p-new", name: "New", path: "/n" }];
  b.type(s.text(), "first");
  await b.settle();
  s.submit(); // the overview is read again after the drop
  await b.until(() => s.target().querySelector('option[value="p-new"]'), "the project is gone");
  b.type(s.text(), "second");
  await b.settle();
  s.submit();
  await b.until(() => s.posts().length === 2, "the second drop");
  assert.deepEqual(s.posts().map((c) => c.body.projectId), ["p-w1", undefined]);
}, page);
const typedMeanwhile = setup(async (s, b) => {
  const answer = held();
  b.on("POST", /^\/api\/workspaces\/w\d\/context$/, () => answer.promise);
  await s.open("w1");
  b.type(s.text(), "first note");
  await b.settle();
  s.submit();
  await b.until(() => s.posts().length, "the drop");
  b.type(s.text(), "second note");
  await b.settle();
  answer.give(created);
  await b.until(() => /Workspace context: "notes"/.test(b.doc.body.textContent), "the answer");
  await b.settle();
  assert.equal(s.text().value, "second note");
  b.on("POST", /^\/api\/workspaces\/w\d\/context$/, () => created);
  s.submit();
  await b.until(() => s.text().value === "", "what was sent and not changed is cleared");
}, page);
const filesMeanwhile = setup(async (s, b) => {
  const answer = held();
  b.on("POST", /^\/api\/workspaces\/w\d\/context\/ingest$/, () => answer.promise);
  b.on("POST", /^\/api\/chats\/c1\/attachments/, () => ({ name: "a.txt", file: "a.txt" }));
  b.on("POST", /^\/api\/chats\/c1\/message$/, () => ({ ok: true }));
  await s.open("w1");
  const add = async (name) => {
    const input = s.form().querySelector('input[type="file"]');
    Object.defineProperty(input, "files", { configurable: true, value: [new File(["x"], name)] });
    input.dispatchEvent(new b.w.Event("change", { bubbles: true }));
    await b.until(() => s.form().textContent.includes(name), name);
  };
  await add("first.txt");
  s.submit();
  await b.until(() => b.calls.some((c) => /ingest$/.test(c.path)), "the import");
  await add("second.txt");
  b.type(s.text(), "about the second");
  await b.settle();
  answer.give({ chatId: "c1", job: "sort" });
  await b.until(() => /is reading & filing/.test(b.doc.body.textContent) || b.calls.some((c) => /message$/.test(c.path)), "the job is sent");
  await b.settle();
  b.w.localStorage.setItem("cbase-tab:w1", "context"); // the chat of the import has come to the front
  await s.open("w2");
  await s.open("w1");
  assert.deepEqual([s.text().value, /first\.txt/.test(s.form().textContent), /second\.txt/.test(s.form().textContent)], ["about the second", false, true]);
}, page);

// ── The project's context ──
const pane = async (b) => {
  const answers = [];
  b.on("GET", /^\/api\/projects\/p1\//, () => []);
  b.on("GET", /^\/api\/projects\/p1\/context\/counts/, () => ({}));
  b.on("POST", /^\/api\/projects\/p1\/context\/dump$/, () => { const a = held(); answers.push(a); return a.promise; });
  b.render(b.h(b.M.PromptProvider, null, b.h(b.M.ProjectContextPane, { projectId: "p1", projectName: "Shop" })));
  await press(b, "Dumpster")();
  return { answers, text: await b.until(() => b.doc.querySelector('textarea[aria-label="New information"]'), "the field") };
};
const projectPane = setup(async (s, b) => {
  b.type(s.text, "first note");
  await b.settle();
  b.key(s.text, "Enter", { metaKey: true });
  b.key(s.text, "Enter", { metaKey: true });
  await b.until(() => s.answers.length, "the drop");
  await b.settle();
  b.key(s.text, "Enter", { ctrlKey: true });
  await b.settle();
  assert.equal(s.answers.length, 1, "filed once");
  b.type(s.text, "second note");
  await b.settle();
  s.answers[0].give({ status: "created", item: { id: 1, title: "Note", category: "overview" } });
  await b.until(() => /New memory entry created/.test(b.doc.body.textContent), "the answer");
  await b.settle();
  assert.equal(s.text.value, "second note");
  b.key(s.text, "Enter", { metaKey: true });
  await b.until(() => s.answers.length === 2, "the next one can go");
  s.answers[1].give({ status: "updated", item: { id: 1, title: "Note", category: "overview" } });
  await b.until(() => s.text.value === "", "cleared");
}, pane);

cases(test, assert, {
  "(1) the destination does not follow into another workspace": [nextWorkspace, { [PAGE]: [['setDumpTarget("auto");', ""], ["const dumpTarget = ", "const dumpTarget = dumpChoice; void "]] }],
  "(2) a deleted project is no destination": [deleted, { [PAGE]: [["const dumpTarget = ", "const dumpTarget = dumpChoice; void "]] }],
  "(3) text typed while the last drop is sorted stays": [typedMeanwhile, { [PAGE]: [["// Only what was sent is cleared: the next note may already stand there.\n      setDumpText((now) => (now.trim() === text ? \"\" : now));", "setDumpText(\"\");"]] }],
  "(3) files and text added while others are uploaded stay": [filesMeanwhile, { [PAGE]: [["now.filter((f) => !files.includes(f))", "[]"]] }],
  "(4) project: filed once, and what is typed meanwhile stays": [projectPane, { [PANE]: [["if (!text || dumping.current) return;", "if (!text) return;"]] }],
});

test("(5) iOS clears only what was sent", () => {
  const swift = fs.readFileSync(new URL("../../mobile/CbaseMobile/Code/ContextPanes.swift", import.meta.url), "utf8");
  const clears = swift.split("\n").filter((l) => /\bdrops\[\w+\]\.text = ""/.test(l));
  assert.ok(clears.length >= 2, "both dumpsters clear their field; adjust this anchor");
  for (const l of clears) assert.match(l, /if drops\[(\w+)\]\.text\.trimmingCharacters\(in: \.whitespacesAndNewlines\) == text \{ drops\[\1\]\.text = "" \}/);
});
