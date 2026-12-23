// The chat and the folder view with artifacts, for artifact-editor.test.mjs and artifact-unread.test.mjs: the REAL ChatPane and
// ChatFolderView in the component bench, against a small server that knows checksums (409), missing files (404) and an outage (`broken`).
import { bench } from "./component-bench.mjs";

const ENTRY = `export { PromptProvider } from "@/components/Prompts";
export { ChatPane } from "@/components/chat/ChatPane";
export { ChatFolderView } from "@/components/ChatFolderView";
export { chatDeleted } from "@/components/chat/chatTabs";`;
export const MODAL = "components/ArtifactBrowser.tsx", PANE = "components/chat/ChatPane.tsx", FOLDER = "components/ChatFolderView.tsx";

const chat = (id, more = {}) => ({ id, workspaceId: "w1", projectId: null, folderId: null, title: `Chat ${id}`, model: "claude-opus-5-6", permissionMode: "default",
  effort: "medium", provider: "claude", contextTokens: 0, goal: "", contextSummary: "", claudeSessionId: null, pinned: false, createdAt: 1, updatedAt: 1, ...more });
export const DRAFTS = "lib/artifact-draft.ts", TABS = "components/chat/chatTabs.ts", UNSAVED = "components/UnsavedArtifacts.tsx";
const down = { status: 502, json: { error: "container is starting" } };
const nf = { status: 404, json: { error: "not found" } };

/** A server with the artifacts of chat A (and a neighbour chat N): `files[key] = text`, key = "A:path". */
async function start(replace) {
  const b = await bench({ entry: ENTRY, replace, url: "http://localhost/workspaces/" });
  const files = new Map(), puts = [], hold = new Map(), broken = new Set();
  let version = 0;
  const put = (key, text) => { files.set(key, { text, sha: `sha-${++version}` }); };
  const meta = (key) => { const [chatId, path] = key.split(":"); const f = files.get(key); return { path, name: path, mime: "application/json", size: f.text.length, createdAt: 1, modifiedAt: 1, sha256: f.sha, chatId, chatTitle: `Chat ${chatId}`, own: chatId === "A" }; };
  const list = () => [...files.keys()].map(meta);
  b.on("GET", /^\/api\//, () => nf);
  b.on("GET", /^\/api\/providers/, () => [{ id: "claude", label: "Claude", connected: true, models: [{ id: "claude-opus-5-6", label: "Opus 5.6", efforts: ["medium"] }], caps: { effort: true } }]);
  b.on("GET", /^\/api\/chat-folders/, () => []);
  b.on("GET", /^\/api\/chats\?/, () => [chat("A")]);
  b.on("GET", /^\/api\/chats\/A$/, () => chat("A"));
  b.on("GET", /^\/api\/chats\/A\/(workflows|skills)$/, () => []);
  b.on("GET", /^\/api\/chats\/A\/workflow$/, () => ({ run: null }));
  b.on("GET", /^\/api\/chats\/A\/auto-continue$/, () => ({ wait: null }));
  const row = { id: 1, chatId: "A", role: "user", text: "hello", ts: 1 };
  b.on("GET", /^\/api\/chats\/A\/log\?/, () => ({ total: 1, lastId: 1, older: false, rows: [row] }));
  b.on("GET", /^\/api\/chats\/A\/log\/delta/, () => ({ total: 1, lastId: 1, rows: [] }));
  b.on("GET", /^\/api\/chats\/A\/artifacts$/, () => list());
  b.on("GET", /^\/api\/chat-folders\/f1\/artifacts$/, () => (broken.has("list") ? down : list().filter((f) => f.chatId !== "f1")));
  b.on("GET", /^\/api\/chat-folders\/f1\/context$/, () => []);
  b.on("GET", /^\/api\/chat-folders\/f1\/context\/file\?/, () => nf);
  b.on("PUT", /^\/api\/chat-folders\/f1\/context\/file$/, (_m, body) => { puts.push(body); return { ...body, name: body.path, mime: "application/json", size: 1, createdAt: 1, modifiedAt: 1, sha256: "sha-c" }; });
  const at = (path) => new URLSearchParams(path.split("?")[1]);
  b.on("GET", /^\/api\/chats\/(\w+)\/artifacts\/file\?(.*)$/, async (m) => {
    const q = at(`?${m[2]}`), key = `${q.get("chatId") ?? m[1]}:${q.get("path")}`;
    if (broken.has(key)) return down;
    if (!files.has(key)) return nf;
    const answer = { ...meta(key), offset: 0, nextOffset: null, truncated: false, encoding: "utf8", content: files.get(key).text };
    if (hold.has(key)) await hold.get(key).promise;
    return answer;
  });
  b.on("PUT", /^\/api\/chats\/(\w+)\/artifacts\/file$/, (m, body) => {
    const key = `${m[1]}:${body.path}`, now = files.get(key);
    puts.push(body);
    if (now ? body.expectedSha256 !== now.sha : body.expectedSha256) return { status: 409, json: { error: "changed in the meantime" } };
    put(key, body.content);
    return meta(key);
  });
  const text = () => b.doc.body.textContent;
  const field = (path) => b.doc.querySelector(`textarea[aria-label="${path}"]`);
  const treeRow = (path) => [...b.doc.querySelectorAll('[role="tree"] button')].find((x) => x.title.startsWith(`${path} ·`));
  const s = {
    b, files, put, puts, hold, broken, text, field,
    unread: () => b.doc.querySelector("[data-artifact-unread]"),
    kept: () => Object.keys(b.w.localStorage).filter((k) => k.startsWith("cbase-artifact-draft:")),
    folder: () => b.render(b.h(b.M.PromptProvider, null, b.h(b.M.ChatFolderView, { folder: { id: "f1", name: "Folder" }, chats: [chat("A")], locale: "en", onOpenChat() {}, onClose() {} }))),
    mount: async () => {
      b.w.localStorage.setItem("cbase-chat-right-sidebar-tab", "artifacts");
      b.w.localStorage.setItem("cbase-chat-right-sidebar-open", "1");
      b.render(b.h(b.M.PromptProvider, null, b.h(b.M.ChatPane, { workspace: { id: "w1", name: "WS", path: "/w", createdAt: 1, projects: [] } })));
      await b.until(() => /Chat A/.test(text()), "the chat list");
      b.w.dispatchEvent(new b.w.CustomEvent("cbase-open-chat", { detail: "A" }));
      await b.until(() => b.stream("/api/chats/A/stream"), "the chat's stream");
      b.stream("/api/chats/A/stream").emit({ type: "harness", subtype: "connected", total: 1, lastId: 1, running: false, compacting: false, waiting: false, monitors: [], agents: [], tasks: [], wakeupAt: 0, contextTokens: 0, streamText: "", queued: [] });
      if (files.size) await b.until(() => b.doc.querySelector('[role="tree"] button'), "the artifacts' tree");
    },
    unmount: async () => { b.w.dispatchEvent(new b.w.Event("pagehide")); b.render(null); await b.until(() => !b.doc.querySelector("#root").childNodes.length, "the page is gone"); },
    treeRow,
    open: async (path) => { b.click(await b.until(() => treeRow(path), `the row ${path}`)); return b.until(() => field(path)?.value && field(path), `the editor of ${path}`); },
    edit: async (path, value) => { b.type(field(path), value); await b.until(() => /unsaved/.test(text()), "unsaved"); },
    changed: () => b.stream("/api/chats/A/stream").emit({ type: "harness", subtype: "artifact_changed", op: "write", artifact: {} }),
    save: () => b.key(b.doc, "s", { metaKey: true }),
  };
  return s;
}
export const run = (check) => async (replace) => { const s = await start(replace); try { await check(s, s.b); } finally { await s.b.close(); } };
