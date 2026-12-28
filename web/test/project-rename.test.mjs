// Another name for a project, on the mounted page of the workspaces with its projects:
//   (1) "Rename" in the menu of its row opens a small form with the name in it. It says that the folder keeps its name; an empty name, the same one and one
//       that is too long cannot be saved, the last with a word why; what goes out is trimmed. Afterwards the row and the switcher say the new name
//   (2) refused by the server: the form stays, with the reason and what was typed
//   (3) renamed elsewhere (`project_renamed`): the breadcrumb of the entered project follows without a reload, and so does what this browser remembers
//   (4) renamed while nobody listened: the lists read after a new connection bring it
//   (6) an open agenda shows the new name on its points: at the event, and after a break of the stream although the agenda itself has no new revision; so
//       does an open sheet that moves a chat: machines-chat.test.mjs ("called now"). In the app both read the list of now: ios-machines-wired.test.mjs
//   (5) the permissions of a machine name the project too: machines-settings.test.mjs ("renamed")
// The server: server/backend/test/project-rename.test.js. Counter-tests: each sabotage is caught by its check.
//
// Run:  node --test web/test/project-rename.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { cases } from "./fixtures/chat-bench.mjs";
import { bench, chooseWorkspace } from "./fixtures/component-bench.mjs";

const PAGE = "app/workspaces/page.tsx", FORM = "components/projects/ProjectRename.tsx", LIB = "lib/project-renamed.ts";
const ENTRY = `export { PromptProvider } from "@/components/Prompts"; export { default as Page } from "@/app/workspaces/page";`;
const world = () => [{ id: "w1", name: "Alpha", path: "/srv/alpha", projects: [{ id: "p1", name: "shop", path: "/srv/alpha/shop", createdAt: 1 }, { id: "p2", name: "notes", path: "/srv/alpha/notes", createdAt: 2 }] }];

const run = (check, { tab = "projects", entered = null } = {}) => async (replace) => {
  const b = await bench({ entry: ENTRY, replace, url: "http://localhost/workspaces/" });
  b.w.localStorage.setItem("cbase-tab:w1", tab);
  if (entered) b.w.localStorage.setItem("cbase-entered-project:w1", JSON.stringify(entered));
  const s = { list: world(), refuse: null };
  b.on("GET", /^\/api\//, () => ({ status: 404, json: { error: "not found" } }));
  b.on("GET", /^\/api\/workspaces$/, () => s.list);
  b.on("GET", /^\/api\/projects$/, () => s.list[0].projects);
  b.on("GET", /^\/api\/workspaces\/w1\/overview$/, () => ({ ...s.list[0], exists: true, hasClaudeMd: false, agents: [], categories: [], contextCount: 0, varsCount: 0 }));
  b.on("GET", /^\/api\/(chats\?|chat-folders)|\/context\?/, () => []);
  // The answer does not touch the list: what the page shows comes from the change, not from reading everything again.
  b.on("PATCH", /^\/api\/projects\/p1$/, (m, body) => s.refuse ?? { ...s.list[0].projects[0], name: body.name });
  s.q = (sel) => b.doc.querySelector(sel);
  s.row = () => s.q('[data-project-row="p1"]')?.textContent ?? "";
  s.switcher = () => b.doc.querySelector('button[title$="Switch project"]')?.textContent ?? "";
  s.sent = () => b.calls.filter((c) => c.method === "PATCH").map((c) => [c.path, c.body]);
  s.emit = (evt) => b.stream("/api/events").emit(evt);
  s.open = async () => {
    await b.until(() => s.row().includes("shop"), "the row");
    b.click([...s.q('[data-project-row="p1"]').querySelectorAll("button")].find((x) => x.getAttribute("aria-label") === "More"));
    b.click(await b.until(() => s.q("[data-project-rename]"), "Rename in the menu"));
    return b.until(() => s.q("[data-project-rename-name]"), "the form");
  };
  s.save = () => s.q("[data-project-rename-save]");
  b.doc.body.append(Object.assign(b.doc.createElement("div"), { id: "cbase-rail" }));
  try {
    b.render(b.h(b.M.PromptProvider, null, b.h(b.M.Page)));
    await chooseWorkspace(b, "w1");
    await check(s, b);
  } finally { await b.close(); }
};

const renamed = run(async (s, b) => {
  const field = await s.open(), note = () => s.q("[data-project-rename-note]")?.textContent;
  assert.deepEqual([field.value, note(), s.save().disabled], ["shop", "The folder of the project keeps its name.", true]);
  for (const [text, says] of [["   ", "The folder of the project keeps its name."], [" shop ", "The folder of the project keeps its name."], ["x".repeat(121), "At most 120 characters."]]) {
    b.type(field, text);
    await b.settle();
    assert.deepEqual([s.save()?.disabled, note()], [true, says], JSON.stringify(text.slice(0, 9)));
    field.form.dispatchEvent(new b.w.Event("submit", { bubbles: true, cancelable: true })); // Return in the field
  }
  await b.settle();
  assert.deepEqual(s.sent(), []);
  b.type(field, `  ${"😀".repeat(120)}`);
  await b.until(() => !s.save().disabled, "120 characters, however many units each takes");
  b.type(field, "  source code ");
  await b.settle();
  field.form.requestSubmit();
  await b.until(() => s.row().includes("source code"), "the row");
  assert.deepEqual(s.sent(), [["/api/projects/p1", { name: "source code" }]]);
  await b.until(() => !s.q("[data-project-rename-name]"), "the form closes");
});
const refused = run(async (s, b) => {
  s.refuse = { status: 400, json: { code: "NAME_LONG", error: "the server says no" } };
  const field = await s.open();
  b.type(field, "source code");
  await b.until(() => !s.save().disabled, "a name to save");
  field.form.requestSubmit();
  await b.until(() => /the server says no/.test(s.q("[data-project-rename-form]")?.textContent ?? ""), "the reason");
  assert.deepEqual([s.q("[data-project-rename-name]").value, s.row().includes("shop"), s.save().disabled], ["source code", true, false]);
});
const remembered = (b) => JSON.parse(b.w.localStorage.getItem("cbase-entered-project:w1"));
const elsewhere = run(async (s, b) => {
  await b.until(() => s.switcher() === "shop", "the entered project");
  await b.settle();
  const asked = b.calls.length;
  s.emit({ type: "project_renamed", workspaceId: "w1", projectId: "p1", name: "source code" });
  await b.until(() => s.switcher() === "source code", "the new name in the breadcrumb");
  await b.settle();
  assert.deepEqual(remembered(b), { id: "p1", name: "source code" });
  assert.equal(b.calls.slice(asked).some((c) => /^\/api\/workspaces/.test(c.path)), false, "nothing had to be read again");
}, { tab: "vars", entered: { id: "p1", name: "shop" } });
const missed = run(async (s, b) => {
  await b.until(() => s.switcher() === "shop", "the entered project");
  s.list[0].projects[0] = { ...s.list[0].projects[0], name: "source code" };
  s.emit({ type: "init" });
  await b.until(() => s.switcher() === "source code", "the new name after a new connection");
}, { tab: "vars", entered: { id: "p1", name: "shop" } });
const stale = run(async (s, b) => {
  await b.until(() => s.switcher() === "shop", "the name of the list, not the one from before");
}, { tab: "vars", entered: { id: "p1", name: "a former name" } });
const agenda = async (replace) => {
  const b = await bench({ entry: 'export { AgendaPanel } from "@/components/chat/AgendaPanel"; export { agendaEvent } from "@/components/chat/chatAgenda";', replace });
  const step = (id, project) => ({ id, parent: null, depth: 0, text: `Point ${id}`, note: "", status: "open", subitems: 0, done: 0, total: 0, project, createdAt: 1, changedAt: 1, doneAt: null });
  let name = "shop";
  try {
    b.on("GET", /^\/api\//, () => ({ status: 404, json: { error: "not found" } }));
    b.on("GET", /^\/api\/chats\/A\/agenda$/, () => ({ keepsAgenda: true, keeper: null, agenda: { chatId: "A", version: 3, title: "Plan", description: "", archived: 0, changedAt: 1, steps: [step("a", { id: "p1", name }), step("b", { id: "p2", name: "notes" }), step("c", null)] } }));
    b.render(b.h(b.M.AgendaPanel, { t: (s) => s, chatId: "A" }));
    const labels = () => [...b.doc.querySelectorAll("[data-agenda-project]")].map((x) => x.textContent).join();
    await b.until(() => labels() === "shop,notes", "the agenda");
    b.stream("/api/events").emit({ type: "project_renamed", workspaceId: "w1", projectId: "p1", name: "source code" });
    await b.settle();
    assert.equal(labels(), "source code,notes");
    name = "third"; // while nobody listened
    b.M.agendaEvent({ type: "harness", subtype: "connected" });
    await b.until(() => labels() === "third,notes", "the name of now");
  } finally { await b.close(); }
};

cases(test, assert, {
  "(6) an open agenda": [agenda, [{ "components/chat/chatAgenda.ts": [["if (renamed) setState(", "if (false) setState("]] }, { "components/chat/chatAgenda.ts": [["withProjectNames(effectiveAgenda(z.agenda, s.agenda, chatId), names)", "effectiveAgenda(z.agenda, s.agenda, chatId)"]] }]],
  "(1) renamed in the menu of its row": [renamed, [
    { [FORM]: [["name: next }) });", "name }) });"]] }, { [FORM]: [["!!next && !long && next !== project.name && !busy", "!busy"]] }, { [FORM]: [["[...next].length > PROJECT_NAME_MAX", "next.length > PROJECT_NAME_MAX"]] },
    { [FORM]: [["    if (!ready) return;\n", ""]] }, { [FORM]: [["      onRenamed({ projectId: project.id, name: next });\n", ""]] }, { [PAGE]: [["    changeOverview((o) => ({ ...o, projects: renamedIn(o.projects, r) }));\n", ""]] },
  ]],
  "(2) refused by the server": [refused, { [FORM]: [["      setError(String((err as Error).message || err));\n", ""]] }],
  "(3) renamed elsewhere": [elsewhere, [{ [PAGE]: [["if (r) onProjectRenamed(r);", ""]] }, { [PAGE]: [["    setEnteredProject(follow);\n", ""]] }, { [LIB]: [['evt.type === "project_renamed"', 'evt.type === "x"']] }]],
  "(4) renamed while nobody listened": [missed, { [PAGE]: [["void load(); void loadOverview(); }", "void load(); }"]] }],
  "(4) a name this browser remembers from before": [stale, { [PAGE]: [["    setEnteredProject(follow);\n", ""]] }],
});
