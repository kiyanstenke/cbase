// The workspace is switched at its name in the header (components/WorkspaceSwitch.tsx), the page MOUNTED (fixtures/component-bench.mjs):
//   · the name opens a menu with every workspace, the open one checked; a choice opens it and closes the menu
//   · workspace menu and project menu are never open together; a press outside and Escape close either
//   · the projects belong to the workspace that is named: while another one is on its way none can be entered
//   · choosing the open workspace leads out of an entered project
//   · without a workspace the button and the page create one; opened by keyboard, focus lands on the open workspace
// Counter-tests: each sabotage (in memory) is caught by its check.
//
// Run:  node --test web/test/workspace-switch.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { cases } from "./fixtures/chat-bench.mjs";
import { bench, chooseWorkspace, held } from "./fixtures/component-bench.mjs";

const PAGE = "app/workspaces/page.tsx", SWITCH = "components/WorkspaceSwitch.tsx";
const ENTRY = `export { PromptProvider } from "@/components/Prompts";
export { default as Page } from "@/app/workspaces/page";`;
const A = { id: "w1", name: "Alpha", path: "/a", projects: [] }, B = { id: "w2", name: "Beta", path: "/b", projects: [] };
const overview = (w, projects) => ({ ...w, projects, exists: true, hasClaudeMd: false, agents: [], categories: [], contextCount: 0, varsCount: 0 });

const start = async (replace, { list = [A, B], of = (id) => overview(id === "w1" ? A : B, [{ id: `p-${id}`, name: `Project of ${id}`, path: "/p" }]) } = {}) => {
  const b = await bench({ entry: ENTRY, replace, url: "http://localhost/workspaces/" });
  b.on("GET", /^\/api\//, () => ({ status: 404, json: { error: "not found" } }));
  b.on("GET", /^\/api\/workspaces$/, () => list);
  b.on("GET", /^\/api\/workspaces\/(w\d)\/overview$/, (m) => of(m[1]));
  b.on("GET", /^\/api\/(chats\?|chat-folders)|\/context\?/, () => []);
  b.render(b.h(b.M.PromptProvider, null, b.h(b.M.Page)));
  const header = b.doc.getElementById("cbase-topnav-center");
  return {
    b, header,
    name: () => header.querySelector("[data-workspace-switch]"),
    menu: () => header.querySelector("[data-workspace-menu]"),
    projects: () => [...header.querySelectorAll('[role="menu"]:not([data-workspace-menu])')][0] ?? null,
    projectButton: () => [...header.querySelectorAll('button[aria-haspopup="menu"]')].find((x) => !x.hasAttribute("data-workspace-switch")),
  };
};
const run = (check, how) => async (replace) => { const s = await start(replace, how); try { await check(s, s.b); } finally { await s.b.close(); } };
const settled = (s) => s.b.until(() => s.name() && s.projectButton() && !s.projectButton().disabled, "the overview");

const switching = run(async (s, b) => {
  await b.until(() => s.name(), "the switch");
  assert.match(s.name().textContent, /Choose workspace/, "none is open yet");
  await chooseWorkspace(b, "w1");
  await settled(s);
  assert.equal(s.menu(), null, "the choice closes the menu");
  assert.match(s.name().textContent, /Alpha/);
  b.click(s.name());
  await b.until(() => s.menu(), "the menu");
  assert.deepEqual([...s.menu().querySelectorAll("[data-workspace]")].map((x) => [x.dataset.workspace, x.getAttribute("aria-checked")]), [["w1", "true"], ["w2", "false"]]);
  b.click(s.menu().querySelector('[data-workspace="w2"]'));
  await b.until(() => /Beta/.test(s.name().textContent) && b.calls.some((c) => c.path === "/api/workspaces/w2/overview"), "the other one is open");
});
const oneMenu = run(async (s, b) => {
  await chooseWorkspace(b, "w1");
  await settled(s);
  b.click(s.projectButton());
  await b.until(() => s.projects(), "the project menu");
  b.click(s.name());
  await b.until(() => s.menu(), "the workspace menu");
  assert.equal(s.projects(), null, "only one menu at a time");
  b.doc.body.dispatchEvent(new b.w.MouseEvent("mousedown", { bubbles: true }));
  await b.until(() => !s.menu(), "a press outside closes it");
  b.click(s.name());
  await b.until(() => s.menu(), "open again");
  b.w.dispatchEvent(new b.w.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  await b.until(() => !s.menu(), "Escape closes it");
});
// The overview of the second workspace is held back: its projects are not known yet.
const onItsWay = async (replace) => {
  const second = held();
  await run(async (s, b) => {
    await chooseWorkspace(b, "w1");
    await settled(s);
    await chooseWorkspace(b, "w2");
    await b.until(() => /Beta/.test(s.name().textContent), "the name of the other one");
    assert.ok(s.projectButton().disabled, "the projects of the workspace before could be entered");
    second.give(overview(B, [{ id: "p-w2", name: "Project of w2", path: "/p" }]));
    await settled(s);
    b.click(s.projectButton());
    await b.until(() => s.projects(), "the project menu");
    assert.match(s.projects().textContent, /Project of w2/);
  }, { of: (id) => (id === "w1" ? overview(A, [{ id: "p-w1", name: "Project of w1", path: "/p" }]) : second.promise) })(replace);
};
const outOfTheProject = run(async (s, b) => {
  await chooseWorkspace(b, "w1");
  await settled(s);
  b.click(s.projectButton());
  await b.until(() => s.projects(), "the project menu");
  b.click([...s.projects().querySelectorAll("button")].find((x) => /Project of w1/.test(x.textContent)));
  await b.until(() => /Project of w1/.test(s.projectButton()?.textContent ?? ""), "the project is entered");
  await chooseWorkspace(b, "w1");
  await b.until(() => /Entire workspace/.test(s.projectButton()?.textContent ?? ""), "back in the whole workspace");
});
const none = run(async (s, b) => {
  await b.until(() => /No workspace yet/.test(b.doc.body.textContent), "the page");
  assert.match(s.name().textContent, /New workspace/);
  b.click(s.name());
  await b.until(() => /Choose workspace folder|\/path\/to\/workspace/.test(b.doc.body.innerHTML), "the dialog");
  assert.equal(s.menu(), null);
}, { list: [] });
const byKey = run(async (s, b) => {
  await chooseWorkspace(b, "w2");
  await settled(s);
  s.name().dispatchEvent(new b.w.MouseEvent("click", { bubbles: true, detail: 0 }));
  await b.until(() => s.menu(), "the menu");
  await b.until(() => b.doc.activeElement?.dataset?.workspace === "w2", "focus on the open workspace");
});

cases(test, assert, {
  "a choice opens the workspace and closes the menu": [switching, { [SWITCH]: [["onClick={() => { onOpen(false); onPick(w.id); }}", "onClick={() => onPick(w.id)}"], ["selected={w.id === active?.id}", "selected={false}"]] }],
  "only one menu, closed by a press outside and by Escape": [oneMenu, { [PAGE]: [['if (e.key === "Escape") setHeaderMenu(null);', ""], ['?.closest?.("[data-kit-pop]")) setHeaderMenu(null);', '?.closest?.("[data-kit-pop]")) void 0;']] }],
  "no project of the workspace before": [onItsWay, { [PAGE]: [["disabled={!overviewRead.value}", "disabled={false}"]] }],
  "the open workspace chosen again leads out of the project": [outOfTheProject, { [PAGE]: [["    setEnteredProject(null);\n    void refreshDetail();", "    void refreshDetail();"]] }],
  "without a workspace the button creates one": [none, { [SWITCH]: [["else onNew(); }}", "else onOpen(true); }}"]] }],
  "opened by keyboard": [byKey, { [SWITCH]: [["perKey.current = e.detail === 0;", ""]] }],
});
