// A list that was never read, MOUNTED (fixtures/component-bench.mjs): while the answer is on its way no page claims anything ("No entries
// yet", a count of 0), after a failure it says the reason with "Try again", and a list read once outlives a later failure.
//   (1) `useRead` (lib/useRead.ts): another place drops the old value at once, `within` keeps it aside until the new answer; an older
//       answer never replaces a newer one, but an older failure or a newer one takes nothing from it; a change on the spot is made to the
//       answer on its way as well, a whole value outdates it; a try by hand tells its failure in any case
//   (2) the panes: credentials of a project, the bell, the chat list (also of the next workspace), the rail and the page of the
//       workspaces, the apps page, the servers of a project (one deleted, then another switched), the runs refreshed by hand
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
  APPS = "app/apps/page.tsx", SLASH = "components/SlashPalette.tsx", LISTS = "components/chat/chatLists.ts", FOLDER = "components/ChatFolderView.tsx";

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
    // A change on the spot shows at once, and the answer on its way counts - with the change made to it.
    void read().load();
    await asked(4);
    read().change((l) => [...l, "mine"]);
    await b.until(() => read().value.length === 2, "the change");
    assert.deepEqual(read().value, ["new", "mine"]);
    answers[3].give(["newer"]);
    await b.until(() => read().value[0] === "newer", "the answer that was on its way");
    assert.deepEqual(read().value, ["newer", "mine"], "nobody asks again: it may not get lost, and neither may the change");
    // A whole value is the answer to a change: what was asked for before it is older.
    void read().load();
    await asked(5);
    read().change(["whole"]);
    answers[4].give(["older"]);
    await b.settle();
    assert.deepEqual(read().value, ["whole"]);
    // A later failure keeps what was read, and says nothing beside it - unless the try was one by hand.
    void read().load();
    await asked(6);
    answers[5].give(new Error("down"));
    await b.until(() => read().reason === "down", "the later failure");
    assert.deepEqual([read().value, read().byHand], [["whole"], false], "read once stays");
    void read().again();
    await asked(7);
    answers[6].give(new Error("still down"));
    await b.until(() => read().reason === "still down", "the failure by hand");
    assert.deepEqual([read().value, read().byHand], [["whole"], true]);
    // Another question of the same part: the old answer stands aside until the new one; another part: gone at once.
    show("b", "w");
    await asked(8);
    assert.deepEqual([read().value, read().old, read().reason, read().byHand], [null, ["whole"], "", false]);
    // The newer question fails, then the older one is answered after all: a good answer.
    void read().load();
    await asked(9);
    answers[8].give(new Error("down"));
    await b.until(() => read().reason === "down", "the newer failure");
    answers[7].give(["b"]);
    await b.until(() => read().value, "the answer for b");
    assert.deepEqual([read().old, read().reason], [null, ""]);
    show("c", "other");
    await asked(10);
    assert.deepEqual([read().value, read().old], [null, null], "nothing of another place is shown");
    show("b", "w");
    await asked(11);
    answers[9].give(["c"]);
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
// Two workspaces in one mounted pane (the page's `key` is the project alone).
const nextWorkspace = (replace) => {
  const lists = { w1: () => [row("A")], w2: () => down };
  return page(replace, `${PROMPT}export { ChatPane } from "@/components/chat/ChatPane";`, inPrompts("ChatPane", { workspace: WS }),
    [[/^\/api\/chats\?workspaceId=(w\d)/, (m) => lists[m[1]]()], [/^\/api\/chat-folders/, () => []], [/^\/api\/chats\/A$/, () => row("A")]], async (b, s) => {
      const show = (id) => b.render(inPrompts("ChatPane", { workspace: { ...WS, id } })(b));
      await b.until(() => /Chat A/.test(s.text()), "the chats of the first one");
      show("w2");
      await b.until(() => s.unread("chats"), "the second one could not be read");
      assert.doesNotMatch(s.text(), /Chat A|No chats yet/, "neither the rows of the first one nor an empty list");
      lists.w2 = () => [{ ...row("B"), workspaceId: "w2" }];
      s.again("chats");
      await b.until(() => /Chat B/.test(s.text()) && !s.unread("chats"), "the list after another try");
      // Back to the first one, whose list is slow, and on again before it came - or failed.
      b.w.localStorage.setItem("cbase-chat:w1:ws", "A");
      for (const late of [[row("A")], down]) {
        const slow = held();
        lists.w1 = () => slow.promise;
        show("w1");
        await b.until(() => !/Chat B/.test(s.text()), "nothing of the second one");
        show("w2");
        await b.until(() => /Chat B/.test(s.text()), "the second one again");
        const asked = b.calls.length;
        slow.give(late);
        await b.settle();
        assert.match(s.text(), /Chat B/);
        assert.doesNotMatch(s.text(), /Chat A/);
        assert.deepEqual(b.calls.slice(asked).filter((c) => /\/chats\/A/.test(c.path)).map((c) => c.path), [], "a chat of the first one was opened in the second");
      }
    });
};
const servers = (replace) => {
  const server = (id) => ({ id, name: `server-${id}`, transport: "http", url: "https://example.com", enabled: true, scope: "project", args: [], env: {} });
  let list = () => ({ projectServers: [server("a"), server("b")], workspaceServers: [] });
  return page(replace, `${PROMPT}export { McpServersPane } from "@/components/McpServersPane";`, inPrompts("McpServersPane", { workspaceId: "w1", projectId: "p" }),
    [[/^\/api\/projects\/p\/mcp-servers$/, () => list()], [/^\/api\/mcp-catalog$/, () => []]], async (b, s) => {
      b.on("DELETE", /^\/api\/mcp-servers\/a$/, () => ({ ok: true }));
      b.on("PATCH", /^\/api\/mcp-servers\/b$/, () => ({ ok: true }));
      await b.until(() => /server-a/.test(s.text()) && /server-b/.test(s.text()), "both servers");
      const rowOf = (name) => b.doc.querySelector(`[data-mcp-server="${name}"]`);
      const after = held();
      list = () => after.promise;
      const reads = () => b.calls.filter((c) => c.method === "GET" && c.path.endsWith("/mcp-servers")).length, before = reads();
      b.click(rowOf("server-a").querySelector('[aria-label="More"]'));
      b.click(await b.until(() => [...b.doc.querySelectorAll('[role="menuitem"]')].find((x) => x.textContent === "Remove"), "the menu"));
      b.click(await b.until(() => !b.doc.querySelector('[role="menuitem"]') && b.button("Remove"), "the question"));
      await b.until(() => reads() > before, "the list is asked again");
      b.click(rowOf("server-b").querySelector('[role="switch"]'));
      await b.until(() => b.calls.some((c) => c.method === "PATCH"), "the switch");
      after.give({ projectServers: [server("b")], workspaceServers: [] });
      await b.until(() => !/server-a/.test(s.text()), "the deleted server goes");
      assert.equal(rowOf("server-b").querySelector('[role="switch"]').getAttribute("aria-checked"), "false", "and the switch stays as it was put");
    });
};
const runs = (replace) => {
  let list = () => ({ runs: [] });
  return page(replace, `${PROMPT}export { WorkflowRunsPane } from "@/components/workflow/WorkflowRunsPane";`, inPrompts("WorkflowRunsPane", { workspaceId: "w1", projectId: null }),
    [[/^\/api\/workflow-runs/, () => list()]], async (b, s) => {
      await b.until(() => /No workflow has run yet/.test(s.text()), "read, and empty");
      list = () => down;
      b.w.dispatchEvent(new b.w.Event("focus"));
      b.click([...b.doc.querySelectorAll("button")].find((x) => x.textContent === "Refresh"));
      await b.until(() => s.unread("workflow-runs"), "the reason");
      assert.match(s.unread("workflow-runs").textContent, /container is starting/);
      assert.match(s.text(), /No workflow has run yet/, "what was read stays");
    });
};
const folder = (replace) => {
  let list = () => [];
  return page(replace, `${PROMPT}export { ChatFolderView } from "@/components/ChatFolderView";`,
    inPrompts("ChatFolderView", { folder: { id: "f1", workspaceId: "w1", name: "Folder" }, chats: [], locale: "en", onOpenChat() {}, onClose() {} }),
    [[/^\/api\/chat-folders\/f1\/context$/, () => list()], [/^\/api\/chat-folders\/f1\/artifacts$/, () => []]], async (b, s) => {
      b.on("POST", /\/context\/upload/, () => ({ path: "a.md" }));
      const field = await b.until(() => b.doc.querySelector('input[type="file"]'), "the file field");
      await b.until(() => /0 context files/.test(s.text()), "read, and empty");
      list = () => down;
      Object.defineProperty(field, "files", { value: [new b.w.File(["x"], "a.md")], configurable: true });
      field.dispatchEvent(new b.w.Event("change", { bubbles: true }));
      await b.until(() => b.calls.some((c) => c.method === "POST"), "the upload");
      await b.until(() => s.unread("folder"), "the list after it could not be read");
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

// Typed in the search of one workspace, then the other one opened at once: its field is empty, so is its search.
const search = (replace) => page(replace, `${PROMPT}export { default as Page } from "@/app/workspaces/page";`, inPrompts("Page"),
  [[/^\/api\/workspaces$/, () => [WS, { ...WS, id: "w2", path: "/w2" }]], [/^\/api\/workspaces\/(w\d)\/overview$/, (m) => ({ ...WS, id: m[1], exists: true, hasClaudeMd: false, agents: [], categories: [], contextCount: 0, varsCount: 0 })],
    [/^\/api\/workspaces\/w\d\/context\?/, () => []]], async (b) => {
    const rail = (at) => b.until(() => b.doc.querySelector(`nav button[title="${at}"]`), at);
    b.w.localStorage.setItem("cbase-tab:w1", "context");
    b.w.localStorage.setItem("cbase-tab:w2", "context");
    b.click(await rail("/w"));
    const field = await b.until(() => b.doc.querySelector('input[type="search"], input[placeholder*="earch"]'), "the search");
    // The clock of the page: what was set for later is let go by the test.
    const later = [], real = globalThis.setTimeout, clear = globalThis.clearTimeout;
    globalThis.setTimeout = (f, ms, ...a) => { if (ms !== 250) return real(f, ms, ...a); later.push(f); return { mine: later.length - 1 }; };
    globalThis.clearTimeout = (x) => { if (x && typeof x === "object" && "mine" in x) later[x.mine] = null; else clear(x); };
    try {
      b.type(field, "word");
      assert.equal(later.length, 1);
      b.click(await rail("/w2"));
      await b.until(() => b.calls.some((c) => c.path.startsWith("/api/workspaces/w2/context")), "the entries of the other one");
      later[0]?.();
      await b.settle();
    } finally { globalThis.setTimeout = real; globalThis.clearTimeout = clear; }
    assert.deepEqual(b.calls.filter((c) => /w2\/context\?.*search/.test(c.path)).map((c) => c.path), []);
  });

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
  "(1) an older answer replaces no newer one": [probe, { [READ]: [["turn < (reason ? n.told : n.answered)", "false"]] }],
  "(1) a later failure keeps what was read": [probe, { [READ]: [["n.value = value ?? n.value;", "n.value = value;"]] }],
  "(1) a change on the spot does not outdate the answer on its way": [probe, { [READ]: [["if (make) n.changes.made(make); else n.told", "n.told"]] }],
  "(1) the change is made to the answer on its way": [probe, { [READ]: [["value = changed(answer);", "value = answer;"]] }],
  "(1) a whole value outdates the request before it": [probe, { [READ]: [["else n.told = n.answered = ++n.asked;", ""]] }],
  "(1) an older good answer counts after a newer failure": [probe, { [READ]: [["(reason ? n.told : n.answered)", "n.told"]] }],
  "(1) a try by hand is marked": [probe, { [READ]: [["return ask(true);", "return ask(false);"]] }],
  "(1) nothing of another place is shown": [probe, { [READ]: [["const mine = held.place === place;", "const mine = true;"]] }],
  "(1) the answer of a place that was left does not count": [probe, { [READ]: [["n.place !== at || ", ""], ["({ place: at, within", "({ place: n.place, within"]] }],
  "(2) credentials: a failed read is no empty list": [vars, { [VARS]: [["const vars = ownRead.value,", "const vars = ownRead.value ?? [],"]] }],
  "(2) credentials: the reason can be answered with another try": [vars, { [KIT]: [["failed.forEach((r) => r.again())", "undefined"]] }],
  "(2) the bell": [bell, { [BELL]: [["value?.length === 0 ?", "events.length === 0 ?"]] }],
  "(2) the chat list says why it is not there": [chats, { [LIST]: [["{listsRead.chats.value && listsRead.folders.value && chats", "{chats"]] }],
  "(2) the chat list keeps what was read": [chats, { [LISTS]: [["{ ...l.read[list], reason: String(", "{ value: null, reason: String("]] }],
  "(2) the chat list of the next workspace": [nextWorkspace, { [LISTS]: [["const lists = held.wsId === wsId ? held : nothing;", "const lists = held;"], ["change(l.wsId === ws ? l : unread(ws))", "change(l)"]] }],
  "(2) the late list of a workspace that was left": [nextWorkspace, { [LISTS]: [["if (here.current === ws) setHeld(", "setHeld("]] }],
  "(2) the late list of a workspace that was left opens no chat": [nextWorkspace, { [PANE]: [["if (left) return;", ""]] }],
  "(2) one server deleted, another one switched": [servers, { [READ]: [["if (make) n.changes.made(make); else n.told", "n.told"]] }],
  "(2) the runs refreshed by hand": [runs, { [KIT]: [["r.reason && (r.value === null || r.byHand)", "r.reason && r.value === null"]] }],
  "(2) an upload whose list could not be read again": [folder, { [FOLDER]: [["Promise.all([contextRead.again(), artifactsRead.again()])", "Promise.all([contextRead.load(), artifactsRead.load()])"]] }],
  "(2) a word typed just before the workspace changes": [search, { [PAGE]: [["clearTimeout(searchTimer.current); // a word", "// a word"]] }],
  "(2) the rail and the page of the workspaces": [workspaces, { [RAIL]: [["{loaded && list.length === 0", "{list.length === 0"]] }],
  "(2) the page without the list": [workspaces, { [PAGE]: [["{!o && loaded && !activeWs && (", "{!o && !activeWs && ("]] }],
  "(2) the apps page": [apps, { [APPS]: [['projects && <Empty>{t("No projects yet.")}</Empty>', '<Empty>{t("No projects yet.")}</Empty>']] }],
  "(2) the count of the apps page": [apps, { [APPS]: [["{projects && (rows.length === 1", "{(rows.length === 1"]] }],
  "(3) the slash picker over an unread list": [slash, { [SLASH]: [["entries.length === 0 && [reads].flat().every((r) => r.value !== null) && (", "entries.length === 0 && ("]] }],
});
