// A list that was never read, MOUNTED (fixtures/component-bench.mjs): while the answer is on its way no page claims anything ("No entries
// yet", a count of 0), after a failure it says the reason with "Try again", and a list read once outlives a later failure.
//   (1) `useRead` (lib/useRead.ts): another place drops the old value at once, `within` keeps it aside until the new answer; an older
//       answer never replaces a newer one; a change on the spot outdates a request already under way
//   (2) the panes: credentials of a project, the bell, the chat list, the rail and the page of the workspaces, the apps page
//   (3) the slash picker over an unread skill list
// The guard over all reads of the client: unread-lists.test.mjs. Counter-tests: each sabotage (in memory) is caught by its check.
//
// Run:  node --test web/test/unread-panes.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { cases, down } from "./fixtures/chat-bench.mjs";
import { bench, held } from "./fixtures/component-bench.mjs";

const READ = "lib/useRead.ts", KIT = "components/CbKit.tsx", VARS = "components/VarsPane.tsx", BELL = "components/NotificationBell.tsx",
  PANE = "components/chat/ChatPane.tsx", LIST = "components/chat/ChatListPane.tsx", PAGE = "app/workspaces/page.tsx", RAIL = "components/WorkspaceRail.tsx",
  APPS = "app/apps/page.tsx", SLASH = "components/SlashPalette.tsx";

const PROBE = `
import { useRead } from "@/lib/useRead";
export const now = { read: null as unknown };
export function Probe({ place, read, within }: { place: string | null; read: () => Promise<string[]>; within?: string }) { now.read = useRead(place, read, within); return null; }`;
const probe = async (replace) => {
  const b = await bench({ entry: PROBE, replace });
  try {
    const answers = [];
    const ask = () => { const h = held(); answers.push(h); return h.promise.then((x) => { if (x instanceof Error) throw x; return x; }); };
    const show = (place, within) => b.render(b.h(b.M.Probe, { place, read: ask, within }));
    const read = () => b.M.now.read;
    const asked = (n) => b.until(() => answers.length === n, `request ${n}`);
    show("a", "w");
    await asked(1);
    assert.deepEqual([read().value, read().reason], [null, ""], "on the way: neither a value nor a reason");
    answers[0].give(new Error("down"));
    await b.until(() => read().reason === "down", "the reason");
    assert.equal(read().value, null);
    read().change((l) => [...l, "x"]);
    await b.settle();
    assert.equal(read().value, null, "nothing was read that could be changed");
    read().again();
    await asked(2);
    await b.until(() => read().reason === "", "the reason goes with the new try");
    // Two under way: the newer one is told first, the older one no longer counts.
    void read().load();
    await asked(3);
    answers[2].give(["new"]);
    await b.until(() => read().value, "the newer answer");
    answers[1].give(["old"]);
    await b.settle();
    assert.deepEqual(read().value, ["new"], "an older answer replaces no newer one");
    // A change on the spot outdates what was asked for before it.
    void read().load();
    await asked(4);
    read().change((l) => [...l, "mine"]);
    answers[3].give(["new"]);
    await b.settle();
    assert.deepEqual(read().value, ["new", "mine"]);
    // A later failure keeps what was read.
    void read().load();
    await asked(5);
    answers[4].give(new Error("down"));
    await b.until(() => read().reason === "down", "the later failure");
    assert.deepEqual(read().value, ["new", "mine"], "read once stays");
    // Another question of the same part: the old answer stands aside until the new one; another part: gone at once.
    show("b", "w");
    await asked(6);
    assert.deepEqual([read().value, read().old, read().reason], [null, ["new", "mine"], ""]);
    answers[5].give(["b"]);
    await b.until(() => read().value, "the answer for b");
    assert.equal(read().old, null);
    show("c", "other");
    await asked(7);
    assert.deepEqual([read().value, read().old], [null, null], "nothing of another place is shown");
    show("b", "w");
    await asked(8);
    answers[6].give(["c"]);
    await b.settle();
    assert.equal(read().value?.[0] ?? "b", "b", "the answer of a place that was left does not count");
  } finally { await b.close(); }
};

/** A mounted page and the answers of its lists: `answer(path)` decides what comes. */
const page = async (replace, entry, element, routes, check) => {
  const b = await bench({ entry, replace, url: "http://localhost/workspaces/" });
  try {
    b.on("GET", /^\/api\//, () => ({ status: 404, json: { error: "not found" } }));
    for (const [re, answer] of routes) b.on("GET", re, answer);
    b.render(element(b));
    await check(b, {
      text: () => b.doc.body.textContent,
      unread: (name) => b.doc.querySelector(`[data-unread="${name}"]`),
      again: (name) => b.click(b.doc.querySelector(`[data-unread="${name}"] button`)),
    });
  } finally { await b.close(); }
};
const PROMPT = 'export { PromptProvider } from "@/components/Prompts";\n';
const inPrompts = (name, props) => (b) => b.h(b.M.PromptProvider, null, b.h(b.M[name], props));

const vars = (replace) => {
  const first = held();
  let own = () => first.promise, ws = () => [];
  return page(replace, `${PROMPT}export { VarsPane } from "@/components/VarsPane";`, inPrompts("VarsPane", { basePath: "/api/projects/p", scope: "project" }),
    [[/^\/api\/projects\/p\/vars$/, () => own()], [/^\/api\/projects\/p\/workspace-vars$/, () => ws()]], async (b, s) => {
      const EMPTY = /No entries yet|0 own/;
      await b.until(() => b.calls.some((c) => c.path.endsWith("/vars")), "the request");
      await b.settle();
      assert.doesNotMatch(s.text(), EMPTY, "on the way nothing is claimed");
      first.give(down);
      await b.until(() => s.unread("vars"), "the reason");
      assert.match(s.unread("vars").textContent, /container is starting/);
      assert.doesNotMatch(s.text(), EMPTY, "a failed read is no empty list");
      own = () => [{ id: 1, key: "TOKEN_placeholder", kind: "variable", value: "x", description: "", mcpAccess: true }];
      s.again("vars");
      await b.until(() => /TOKEN_placeholder/.test(s.text()) && !s.unread("vars"), "the list after another try");
      assert.match(s.text(), /1 own/);
    });
};

const bell = (replace) => {
  let events = () => down;
  return page(replace, 'export { NotificationBell } from "@/components/NotificationBell";', (b) => b.h(b.M.NotificationBell), [[/^\/api\/services\/events/, () => events()]], async (b, s) => {
    b.click(await b.until(() => b.doc.querySelector('button[title="Notifications"]'), "the bell"));
    await b.until(() => s.unread("notifications"), "the reason");
    assert.doesNotMatch(s.text(), /No notifications\./);
    events = () => ({ events: [] });
    s.again("notifications");
    await b.until(() => /No notifications\./.test(s.text()), "read, and really empty");
    assert.ok(!s.unread("notifications"));
  });
};

const WS = { id: "w1", name: "WS", path: "/w", createdAt: 1, projects: [] };
const row = (id) => ({ id, workspaceId: "w1", projectId: null, folderId: null, title: `Chat ${id}`, model: "claude-opus-5-6", permissionMode: "default", effort: "medium", provider: "claude", contextTokens: 0, goal: "",
  contextSummary: "", claudeSessionId: null, pinned: false, createdAt: 1, updatedAt: 1 });
const chats = (replace) => {
  let list = () => down, skills = () => down;
  return page(replace, `${PROMPT}export { ChatPane } from "@/components/chat/ChatPane";`, inPrompts("ChatPane", { workspace: WS }),
    [[/^\/api\/chats\?/, () => list()], [/^\/api\/chat-folders/, () => []], [/^\/api\/workspaces\/w1\/effective-skills/, () => skills()], [/^\/api\/workspaces\/w1\/effective-workflows/, () => []]], async (b, s) => {
      await b.until(() => s.unread("chats"), "the reason");
      assert.doesNotMatch(s.text(), /No chats yet/);
      list = () => [row("A")];
      s.again("chats");
      await b.until(() => /Chat A/.test(s.text()) && !s.unread("chats"), "the list after another try");
      list = () => down;
      b.w.dispatchEvent(new b.w.Event("focus"));
      await b.settle();
      assert.match(s.text(), /Chat A/, "read once stays");
      assert.ok(!s.unread("chats"), "and a refresh that failed stays silent");
    });
};
const slash = (replace) => {
  let skills = () => down;
  return page(replace, `${PROMPT}export { ChatPane } from "@/components/chat/ChatPane";`, inPrompts("ChatPane", { workspace: WS }),
    [[/^\/api\/chats\?/, () => []], [/^\/api\/chat-folders/, () => []], [/^\/api\/workspaces\/w1\/effective-skills/, () => skills()], [/^\/api\/workspaces\/w1\/effective-workflows/, () => []]], async (b, s) => {
      const field = await b.until(() => b.doc.querySelector("form textarea"), "the field");
      b.type(field, "/rele");
      await b.until(() => s.unread("chat-slash"), "the reason in the picker");
      assert.doesNotMatch(s.text(), /No command and no skill matches/, "nobody knows whether one matches");
      skills = () => [{ name: "release", description: "Cuts a release" }];
      s.again("chat-slash");
      await b.until(() => /\/release/.test(s.text()) && !s.unread("chat-slash"), "the skill after another try");
    });
};

const workspaces = (replace) => {
  let list = () => down, overview = () => down;
  return page(replace, `${PROMPT}export { default as Page } from "@/app/workspaces/page";`, inPrompts("Page"),
    [[/^\/api\/workspaces$/, () => list()], [/^\/api\/workspaces\/w1\/overview$/, () => overview()]], async (b, s) => {
      await b.until(() => s.unread("workspaces"), "the reason");
      assert.doesNotMatch(s.text(), /No workspace yet/);
      list = () => [WS];
      s.again("workspaces");
      b.click(await b.until(() => b.doc.querySelector('nav button[title="/w"]'), "the list after another try") && await b.until(() => /No workspace open/.test(s.text()) && b.doc.querySelector('nav button[title="/w"]'), "there is one, only none is open"));
      assert.ok(!s.unread("workspaces"));
      await b.until(() => s.unread("overview"), "the workspace itself could not be read");
      assert.doesNotMatch(s.text(), /No workspace yet|No workspace open/);
    });
};

const apps = (replace) => {
  let projects = () => down;
  return page(replace, `${PROMPT}export { default as Page } from "@/app/apps/page";`, inPrompts("Page"),
    [[/^\/api\/projects$/, () => projects()], [/^\/api\/project-services$/, () => []], [/^\/api\/workspaces$/, () => []], [/^\/api\/ports\/conflicts$/, () => ({})]], async (b, s) => {
      await b.until(() => s.unread("apps"), "the reason");
      assert.doesNotMatch(s.text(), /No projects yet|0 projects/);
      projects = () => [];
      s.again("apps");
      await b.until(() => /No projects yet/.test(s.text()) && /0 projects/.test(s.text()), "read, and really empty");
      assert.ok(!s.unread("apps"));
    });
};

cases(test, assert, {
  "(1) an older answer replaces no newer one": [probe, { [READ]: [["turn < now.current.told", "false"]] }],
  "(1) a later failure keeps what was read": [probe, { [READ]: [["now.current.value = value ?? now.current.value;", "now.current.value = value;"]] }],
  "(1) a change on the spot outdates the request before it": [probe, { [READ]: [["n.told = ++n.asked;", ""]] }],
  "(1) nothing of another place is shown": [probe, { [READ]: [["const mine = held.place === place;", "const mine = true;"]] }],
  "(1) the answer of a place that was left does not count": [probe, { [READ]: [["now.current.place !== at || ", ""], ["place: at, within", "place: now.current.place, within"]] }],
  "(2) credentials: a failed read is no empty list": [vars, { [VARS]: [["const vars = ownRead.value,", "const vars = ownRead.value ?? [],"]] }],
  "(2) credentials: the reason can be answered with another try": [vars, { [KIT]: [["failed.forEach((r) => r.again())", "undefined"]] }],
  "(2) the bell": [bell, { [BELL]: [["value?.length === 0 ?", "events.length === 0 ?"]] }],
  "(2) the chat list says why it is not there": [chats, { [LIST]: [["{listsRead.chats.value && listsRead.folders.value && chats", "{chats"]] }],
  "(2) the chat list keeps what was read": [chats, { [PANE]: [["{ ...r[list], reason: String(", "{ value: null, reason: String("]] }],
  "(2) the rail and the page of the workspaces": [workspaces, { [RAIL]: [["{loaded && list.length === 0", "{list.length === 0"]] }],
  "(2) the page without the list": [workspaces, { [PAGE]: [["{!o && loaded && !activeWs && (", "{!o && !activeWs && ("]] }],
  "(2) the apps page": [apps, { [APPS]: [['projects && <Empty>{t("No projects yet.")}</Empty>', '<Empty>{t("No projects yet.")}</Empty>']] }],
  "(2) the count of the apps page": [apps, { [APPS]: [["{projects && (rows.length === 1", "{(rows.length === 1"]] }],
  "(3) the slash picker over an unread list": [slash, { [SLASH]: [["entries.length === 0 && [reads].flat().every((r) => r.value !== null) && (", "entries.length === 0 && ("]] }],
});
