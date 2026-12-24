// What makes a view read its list again, view by view: an event of the server, the beat of a poll, a new state handed in, a click. A list
// that is no longer asked again looks right on the first glance and is old from then on. Each row mounts the REAL view (fixtures/
// component-bench.mjs), waits until it stands still, lets the event happen and expects a further request on each route named (or the call
// that follows). Counter-test per row: the refresh taken out (in memory) is caught.
//   The refresh of the line of the streamed browser: browser-line.test.mjs. Which answer counts when several are under way:
//   unread-panes.test.mjs (1).
//
// Run:  node --test web/test/refreshes.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { cases } from "./fixtures/chat-bench.mjs";
import { bench } from "./fixtures/component-bench.mjs";

const PROMPT = 'export { PromptProvider } from "@/components/Prompts";\n';
const EVENTS = "/api/events";
/** `routes`: what is answered; `again`: the routes that have to be asked once more after `happens(b, show)`; `done`: instead of that,
 *  a condition of its own. `show(props)` hands the view other props. */
const row = ({ from, name, props, routes = [], before = () => {}, happens, again = [], done }) => async (replace) => {
  const b = await bench({ entry: `${PROMPT}export { ${name} as View } from "${from}";`, replace, url: "http://localhost/workspaces/" });
  const beats = [], real = globalThis.setInterval;
  globalThis.setInterval = (f, ms, ...a) => { beats.push({ f, ms }); return real(f, ms, ...a); };
  const seen = [];
  try {
    b.on("GET", /^\/api\//, () => ({ status: 404, json: { error: "not found" } }));
    for (const [re, answer] of routes) b.on("GET", re, answer);
    const all = props(seen);
    const show = (more = {}) => b.render(b.h(b.M.PromptProvider, null, b.h(b.M.View, { ...all, ...more })));
    show();
    const asked = (re) => b.calls.filter((c) => c.method === "GET" && re.test(c.path)).length;
    await before(b);
    for (const re of again) await b.until(() => asked(re) > 0, `the first request of ${re}`);
    await b.settle();
    const first = again.map(asked);
    await happens(b, show, beats);
    for (const [i, re] of again.entries()) await b.until(() => asked(re) > first[i], `${re} asked again`);
    if (done) await b.until(() => done(seen), "what follows");
  } finally { globalThis.setInterval = real; await b.close(); }
};

const FOLDER = "components/ChatFolderView.tsx", GIT = "components/GitSidebar.tsx", HISTORY = "components/SkillHistory.tsx", SHEET = "components/outerloop/OuterLoopChatSheet.tsx",
  SERVICES = "components/ProjectServicesPane.tsx", TRIGGER = "components/workflow/WorkflowTriggerSettings.tsx", PAGE = "app/workspaces/page.tsx", COMPOSER = "components/chat/ChatComposer.tsx";
const WS = { id: "w1", name: "WS", path: "/w", createdAt: 1, projects: [] };
const skills = (b) => b.stream(EVENTS).emit({ type: "skills", workspaceId: "w1", skillId: "s1" });

const folder = row({
  from: "@/components/ChatFolderView", name: "ChatFolderView",
  props: () => ({ folder: { id: "f1", workspaceId: "w1", name: "Folder" }, chats: [], locale: "en", reloadToken: 0, onOpenChat() {}, onClose() {} }),
  routes: [[/\/context$/, () => []], [/\/artifacts$/, () => []]],
  happens: (_b, show) => show({ reloadToken: 1 }), again: [/\/chat-folders\/f1\/context$/, /\/chat-folders\/f1\/artifacts$/],
});
const repo = (hash) => ({ relPath: "", root: "/w", name: "repo", branch: "main", ahead: 0, behind: 0, changes: [], counts: { total: 0 }, lastCommit: { hash, subject: "x", when: "", author: "x" } });
let commit = "a1";
const stashes = row({
  from: "@/components/GitSidebar", name: "GitSidebar", props: () => { commit = "a1"; return { apiBase: "/api/workspaces/w1" }; },
  routes: [[/\/w1\/git$/, () => ({ repos: [repo(commit)] })], [/\/git\/stashes/, () => ({ stashes: [] })]],
  before: (b) => b.until(() => b.doc.querySelector('[title="Refresh"]'), "the bar"),
  happens: (b) => { commit = "b2"; b.click(b.doc.querySelector('[title="Refresh"]')); }, again: [/\/git\/stashes/],
});
const history = row({
  from: "@/components/SkillHistory", name: "SkillHistorySection", props: () => ({ workspaceId: "w1", skillId: "s1", onBack() {} }),
  routes: [[/skill-history/, () => ({ entries: [] })]], happens: skills, again: [/\/skill-history/],
});
const deleted = row({
  from: "@/components/SkillHistory", name: "DeletedSkills", props: () => ({ workspaceId: "w1", projectId: null, onRestored() {} }),
  routes: [[/skill-deleted/, () => ({ entries: [] })]], happens: skills, again: [/\/skill-deleted/],
});
const sheet = row({
  from: "@/components/outerloop/OuterLoopChatSheet", name: "OuterLoopChatSheet", props: () => ({ chatId: "c1", workspaceId: "w1", onClose() {} }),
  happens: (b) => b.stream(EVENTS).emit({ type: "outer_loop", chatId: "c1" }), again: [/\/chats\/c1\/outer-?loop$/, /\/chats\/c1\/outer-?loop\/notes/],
});
const services = row({
  from: "@/components/ProjectServicesPane", name: "ProjectServicesPane", props: () => ({ projectId: "p", workspaceId: "w1" }),
  routes: [[/\/projects\/p\/services$/, () => ({ scan: null, services: [] })]],
  happens: (_b, _show, beats) => { const mine = beats.filter((x) => x.ms === 5000); assert.ok(mine.length, "never happened: a beat every 5 s"); mine.at(-1).f(); },
  again: [/\/projects\/p\/services$/],
});
const account = row({
  from: "@/components/workflow/WorkflowTriggerSettings", name: "WorkflowTriggerSettings",
  props: (seen) => ({ trigger: { source: "gitlab", accountId: "", scope: "all", projectId: "", projectPath: "", groupId: "", groupPath: "", events: [], labels: "", branch: "", skipMine: false, intervalSec: 60 },
    onChange: (x) => seen.push(x), onTest: async () => ({}) }),
  routes: [[/\/gitlab\/accounts$/, () => ({ accounts: [{ id: "g1", host: "https://example.com", username: "x", name: "x" }] })]],
  happens: () => {}, done: (seen) => seen.some((x) => x.accountId === "g1"),
});
const railButton = (b) => b.until(() => b.doc.querySelector('nav button[title="/w"]'), "the workspace in the rail");
const page = row({
  from: "@/app/workspaces/page", name: "default", props: () => ({}),
  routes: [[/^\/api\/workspaces$/, () => [WS]], [/\/w1\/overview$/, () => ({ ...WS, exists: true, hasClaudeMd: false, agents: [], categories: [], contextCount: 0, varsCount: 0 })],
    [/\/w1\/context\?/, () => []], [/^\/api\/chats\?/, () => []], [/^\/api\/chat-folders/, () => []]],
  before: async (b) => { b.click(await railButton(b)); },
  happens: async (b) => b.click(await railButton(b)), again: [/\/w1\/overview$/, /\/w1\/context\?/],
});
// The slash picker asks for the workflows at every opening: one created meanwhile has to be in it.
const type = (b, text) => b.type(b.doc.querySelector("form textarea"), text);
const picker = row({
  from: "@/components/chat/ChatPane", name: "ChatPane", props: () => ({ workspace: WS }),
  routes: [[/^\/api\/chats\?/, () => []], [/^\/api\/chat-folders/, () => []], [/effective-(skills|workflows)/, () => []]],
  before: async (b) => { await b.until(() => b.doc.querySelector("form textarea"), "the field"); type(b, "/re"); await b.until(() => b.calls.some((c) => /effective-workflows/.test(c.path)), "the picker"); type(b, ""); },
  happens: (b) => type(b, "/re"), again: [/effective-workflows/],
});

cases(test, assert, {
  "the folder view: a new context state": [folder, { [FOLDER]: [["    void load();\n  }, [reloadToken]);", "  }, [reloadToken]);"]] }],
  "the stashes: after a commit": [stashes, { [GIT]: [["read.current = changed; void loadStashes();", "read.current = changed;"]] }],
  "the history of a skill: the skills event": [history, { [HISTORY]: [["if (!e.skillId || e.skillId === skillId) load();", "void e;"]] }],
  "the deleted skills: the skills event": [deleted, { [HISTORY]: [["useSkillsEvent(workspaceId, () => { void load(); });", "useSkillsEvent(workspaceId, () => {});"]] }],
  "the outer loop of a chat: its agents after a run": [sheet, { [SHEET]: [["{ void load(); void loadNotes(); }", "{ void loadNotes(); }"]] }],
  "the outer loop of a chat: its notes after a run": [sheet, { [SHEET]: [["{ void load(); void loadNotes(); }", "{ void load(); }"]] }],
  "the services of a project: the beat of the poll": [services, { [SERVICES]: [["setInterval(() => { void load(); }, interval)", "setInterval(() => {}, interval)"]] }],
  "the trigger of a workflow: the only account is chosen": [account, { [TRIGGER]: [["if (only) onChange({ accountId: only });", ""]] }],
  "the workspace page: the open workspace is opened again": [page, { [PAGE]: [["if (id === activeId) void refreshDetail();", ""]] }],
  "the slash picker: every opening": [picker, { [COMPOSER]: [["useRead(slashQ === null ? null : graphUrl,", "useRead(graphUrl,"]] }],
});
