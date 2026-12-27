// The code views of a chat that works on a connected machine: git, files, terminal and tabs go through the chat to its folder there
// (`/api/chats/<id>/code`, `instance` names the folder), and never to the folder of the server. The REAL ChatPane against invented machines.
//
//   (a) the git section reads the folder there, says the name of the machine, and offers no instances
//   (b) a file opens from there, under the machine's name; its language servers are asked there, by the name of the folder, and nothing claims what only
//       they could know. Without them the state line offers to set them up, shows it running, can cancel it and says why it failed; a machine that is
//       away is no error of a language server. A folder nobody has called trusted is asked about in one line above the file, once; a no is only
//       told by the state line, where both can be changed; without a Python there the line says so
//   (c) a tab that outlives the stay stays one of that folder; back on the server the git section reads the server again
//   (d) no code map and no browser are offered, and an open browser section says why
//   (e) another project that was entered shows its own git
//
// Every case runs once as it is and once with its sabotage (second entry), which a check has to notice.
//
// Run:  node --test web/test/machines-chat-code.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { cases } from "./fixtures/chat-bench.mjs";
import { at, inCopy } from "./fixtures/machines-chat-bench.mjs";

const BAR = "components/chat/ChatRightSidebar.tsx", TABS = "lib/chat-tabs.ts", ROW = "components/chat/ChatTabBar.tsx", LINE = "components/code/LspStatusLine.tsx", HOOK = "components/chat/chatTabs.ts";
const repo = (name) => ({ name, path: name, branch: "main", ahead: 0, behind: 0, changes: [{ x: " ", y: "M", path: `${name}.ts`, code: "M", label: "Modified", kind: "modified" }] });
const THERE = "/api/chats/A/code/", FILE = "export const a = 1;\n";
/** What the two folders answer; the one there only as long as it is asked for under its own name. */
const folders = (b) => {
  b.w.Element.prototype.getClientRects = () => [{ width: 9, height: 9 }]; // jsdom has no layout, and only a visible bar opens a tab
  b.on("GET", /^\/api\/projects\/(\w+)\/git(\?|$)/, (m) => ({ repos: [repo(`server-${m[1]}`)] }));
  b.on("GET", /^\/api\/chats\/A\/code\/git\?instance=machine-c1$/, () => ({ repos: [repo("bench")], instance: "machine-c1" }));
  b.on("GET", /^\/api\/chats\/A\/code\/files\/tree/, () => [{ name: "a.ts", path: "a.ts", type: "file" }]);
  b.on("GET", /^\/api\/chats\/A\/code\/files\/read\?.*instance=machine-c1/, () => ({ path: "a.ts", content: FILE, sha: "0", size: FILE.length }));
};
const world = { ...inCopy(), more: folders };
/** The chat, back on the server. */
const row = { id: "A", workspaceId: "w1", projectId: "p1", folderId: null, title: "Chat A", provider: "claude", permissionMode: "default", instance: null, createdAt: 1, updatedAt: 1 };
const asked = (s, re) => s.b.calls.filter((c) => re.test(c.path)).map((c) => c.path);
const section = (h, name) => h.b.click([...h.b.doc.querySelectorAll("nav button")].find((x) => (x.getAttribute("aria-label") ?? "").startsWith(name)));
const open = (h, path) => h.b.w.dispatchEvent(new h.b.w.CustomEvent("cbase-chat-tab", { detail: { chatId: "A", kind: "file", path, target: null, fixed: true } }));
const openThere = async (s, h) => {
  await s.go("A");
  await h.see("[data-chat-tabs]");
  open(h, "a.ts");
  await h.see('[data-chat-tab-title="file"]');
  await h.b.settle();
};

cases(test, assert, {
  "machines at a chat: git shows the folder there": [at(async (s, w, h) => {
    await s.go("A");
    section(h, "Git");
    await h.b.settle();
    assert.equal(h.q("[data-bar-machine]")?.textContent, "Workbench");
    assert.match(s.text(), /bench\.ts/);
    assert.ok(!/server-p1/.test(s.text()), "the server's folder is not shown");
    assert.equal(Boolean(h.q("[data-bar-instance-choice]")), false);
  }, world), { [BAR]: [["there && activeId ? machineBase(activeId) :", ""]] }],

  "machines at a chat: a file opens from there": [at(async (s, w, h) => {
    await openThere(s, h);
    assert.match(h.q("[data-chat-tab-title]").textContent, /Workbench.*a\.ts/);
    assert.deepEqual(asked(s, /\/files\/read/).filter((x) => !(x.startsWith(THERE) && x.includes("instance=machine-c1"))), []);
    assert.equal(asked(s, /\/files\/read/).length > 0, true);
  }, world), { [TABS]: [["if (e.chatId && MACHINE_FOLDER.test(there))", "if (false)"]] }],

  "machines at a chat: the language servers there are asked for a file there": [at(async (s, w, h) => {
    await openThere(s, h);
    await h.b.until(() => asked(s, /\/lsp\/status/).length, "the state is asked");
    assert.deepEqual(asked(s, /\/lsp\//).filter((x) => !(x.startsWith(`${THERE}lsp/`) && x.endsWith("?instance=machine-c1"))), []);
  }, world), { [TABS]: [["if (e.chatId && MACHINE_FOLDER.test(there))", "if (false)"]] }],

  "machines at a chat: the language servers are set up from the state line, and only by a click": [at(async (s, w, h) => {
    const machine = { id: "m1", name: "Workbench", offered: true, download: 30_400_000, setup: null };
    const missing = () => ({ languages: [{ language: "ts", state: "missing", features: [], machine }] });
    s.b.on("POST", /^\/api\/chats\/A\/code\/lsp\/status/, missing);
    s.b.on("POST", /^\/api\/machines\/m1\/setup$/, () => { machine.setup = { what: "lsp", state: "running", error: "" }; return {}; });
    s.b.on("DELETE", /^\/api\/machines\/m1\/setup$/, () => { machine.setup = null; return {}; });
    const calls = (method) => s.b.calls.filter((c) => c.method === method && /\/machines\/m1\/setup/.test(c.path));
    const news = () => h.event({ type: "lsp/status", projectId: null, instance: null, language: null, state: null });
    await openThere(s, h);
    assert.match((await h.see('[data-lsp-status="missing"]')).textContent, /TypeScript · not set up$/);
    await h.press("[data-lsp-status-line]");
    const button = await h.see("[data-lsp-setup]");
    assert.match(button.textContent, /Set up on Workbench \(29 MB\)/);
    assert.deepEqual(calls("POST"), [], "not by itself");
    h.b.click(button);
    await h.b.until(() => /being set up/.test(h.q("[data-lsp-status]")?.textContent ?? ""), "it runs");
    assert.deepEqual(calls("POST").map((c) => c.body), [{ what: "lsp" }]);
    if (!h.q("[data-lsp-setup-cancel]")) await h.press("[data-lsp-status-line]");
    h.b.click(await h.see("[data-lsp-setup-cancel]"));
    await h.b.until(() => calls("DELETE").length === 1 && /not set up$/.test(h.q("[data-lsp-status]")?.textContent ?? ""), "it is cancelled");
    machine.setup = { what: "lsp", state: "failed", error: "The disk is full." };
    news();
    await h.b.until(() => /it failed/.test(h.q("[data-lsp-status]")?.textContent ?? ""), "it failed");
    if (!h.q("[data-lsp-setup-failed]")) await h.press("[data-lsp-status-line]");
    assert.match((await h.see("[data-lsp-setup-failed]")).textContent, /disk is full/);
  }, world), { [LINE]: [["{setup.error}</div>}", "</div>}"]] }],

  "machines at a chat: a folder is trusted by a click above the file, and it can be taken back": [at(async (s, w, h) => {
    const folder = "/Users/ada/work", said = [];
    let answer = null;
    s.b.on("POST", /^\/api\/chats\/A\/code\/lsp\//, () => (answer === "yes" ? { languages: [{ language: "ts", state: "off", features: [], trusted: folder }] }
      : { status: 409, json: { error: "None runs on Workbench until you trust it.", code: "MACHINE_UNTRUSTED", trust: { answer, name: "Workbench", folder } } }));
    s.b.on("POST", /^\/api\/chats\/A\/machine\/trust$/, () => { const { body } = s.b.calls.at(-1); said.push(body); answer = body.answer; return { trust: answer }; });
    await openThere(s, h);
    assert.match((await h.see("[data-folder-trust]")).textContent, /Do you trust this folder on Workbench\?/);
    assert.match(h.q("[data-lsp-status]").textContent, /TypeScript · not trusted$/);
    assert.deepEqual(said, [], "not by itself");
    await h.press("[data-folder-trust-no]");
    await h.b.until(() => !h.q("[data-folder-trust]"), "the question is answered");
    assert.match(h.q("[data-lsp-status]").textContent, /not trusted$/);
    await h.press("[data-lsp-status-line]");
    await h.press("[data-lsp-trust]");
    await h.b.until(() => /off$/.test(h.q("[data-lsp-status]")?.textContent ?? ""), "it is trusted");
    if (!h.q("[data-lsp-distrust]")) await h.press("[data-lsp-status-line]");
    await h.press("[data-lsp-distrust]");
    await h.see("[data-folder-trust]");
    await h.press("[data-folder-trust-yes]");
    await h.b.until(() => !h.q("[data-folder-trust]"), "trusted again");
    assert.deepEqual(said, ["no", "yes", null, "yes"].map((x) => ({ folder, answer: x })));
  }, world), { "components/code/FolderTrust.tsx": [["if (!trust || trust.answer) return null;", "if (!trust) return null;"]] }],

  "machines at a chat: without a Python there the state line says so": [at(async (s, w, h) => {
    s.b.on("GET", /^\/api\/chats\/A\/code\/files\/read\?.*path=x\.py/, () => ({ path: "x.py", content: "x = 1\n", sha: "0", size: 6 }));
    s.b.on("POST", /^\/api\/chats\/A\/code\/lsp\/status/, () => ({ languages: [{ language: "python", state: "ready", features: [], interpreter: null }] }));
    await s.go("A");
    await h.see("[data-chat-tabs]");
    open(h, "x.py");
    await h.b.until(() => h.q("[data-lsp-interpreter]"), "the state");
    assert.equal(h.q("[data-lsp-interpreter]").textContent, "no Python found");
  }, world), { [LINE]: [["st?.interpreter === null ?", "false ?"]] }],

  "machines at a chat: a machine that is away is no error of its language servers": [at(async (s, w, h) => {
    s.b.on("POST", /^\/api\/chats\/A\/code\/lsp\//, () => ({ status: 409, json: { error: "Workbench is not connected.", code: "MACHINE_OFFLINE" } }));
    await openThere(s, h);
    await h.b.until(() => /not available/.test(h.q("[data-lsp-status]")?.textContent ?? ""), "the state line says it");
    await h.press("[data-lsp-status-line]");
    assert.match((await h.see("[data-lsp-refused]")).textContent, /Workbench is not connected/);
  }, world), { "lib/lsp-status.ts": [["lspErrorCode(err).startsWith(\"MACHINE_\") ? lspErrorCode(err) : null", "null"]] }],

  "machines at a chat: nobody claims that a file there has no problems": [at(async (s, w, h) => {
    await openThere(s, h);
    h.b.click(await h.see("[data-status-problems]"));
    await h.see('[data-panel-tab="problems"][aria-selected="true"]');
    let behind = false;
    setTimeout(() => { behind = true; }, 0); // the panel puts its first question behind a timer of 0: one that is set later comes after it
    await h.b.until(() => behind, "the question of the panel");
    await h.b.settle();
    assert.ok(!/No problems have been detected/.test(s.text()));
  }, world), { "components/code/layout-problems.ts": [["unasked && !all.length ? null : all", "all"]] }],

  "machines at a chat: a tab of there stays one of there": [at(async (s, w, h) => {
    await openThere(s, h);
    section(h, "Git");
    s.b.on("GET", /^\/api\/chats\?/, () => [row]);
    s.b.on("GET", /^\/api\/chats\/A$/, () => row);
    h.event({ type: "chat_meta", chatId: "A", instance: null });
    await h.b.settle();
    assert.equal(Boolean(h.q("[data-bar-machine]")), false);
    assert.match(s.text(), /server-p1\.ts/);
    assert.match(h.q("[data-chat-tab-title]").textContent, /Workbench/);
    assert.match(h.q("[data-chat-tab-list]").textContent, /Workbench/);
  }, world), { [HOOK]: [["if (onMachine(z)) return rootName(z);", ""]] }],

  "machines at a chat: neither browser nor code map are offered": [at(async (s, w, h) => {
    await s.go("A");
    h.b.click(await h.see('[data-chat-tabs] button[aria-haspopup]'));
    await h.see('[data-chat-view-open="terminal"]');
    assert.equal(Boolean(h.q('[data-chat-view-open="browser"]')), false);
    assert.equal(Boolean(h.q('[data-chat-view-open="codemap"]')), false);
  }, world), { [ROW]: [["!(onMachine(tabs.chatTarget) &&", "!(false &&"]] }],

  "machines at a chat: the browser section says why it is empty": [at(async (s, w, h) => {
    await s.go("A");
    section(h, "Browser");
    await h.b.settle();
    assert.match(s.text(), /This chat works on Workbench\. The browser there cannot be shown here yet\./);
    assert.deepEqual(asked(s, /\/browser/), []);
  }, world), { [BAR]: [["(active: boolean) => there ? (", "(active: boolean) => false ? ("]] }],
});
