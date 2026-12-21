// A view tab's path and the chat's files in the middle column:
//   (1) the path bar's sheet lists ONE folder of a flat list: each subfolder once, its files, nothing from a sibling folder that only
//       starts with the same letters (lib/viewer/folder-entries.ts, run here);
//   (2) a view tab's path in the title row is navigable: root, folders and file are buttons of the editor's sheet (`CrumbsSheet`, which
//       now takes a folder reader); a file from it opens as a view tab, an output through `showOutputFile`;
//   (3) the tree (FilesBeside) stands beside a view tab and in the tab "Artifacts", left of the place that keeps its slot; an artifact
//       opens the way the right bar's tree opens it (ChatPane hands over `selectArtifact`), an output as a view tab;
//   (4) the second "Outputs" tree opens down to the shown output and leaves the chat text's jumps to the right bar;
//   (5) folding and width are kept, the width stays within its bounds; the open folders stay per chat across a tab switch (the tree
//       mounts anew with every tab) and never pass into another chat.
// Counter-tests: each sabotage (one spot changed) is caught.
//
// Run:  node --test web/test/files-beside.test.mjs
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const web = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = path.join(web, "src");
const read = (...p) => fs.readFileSync(path.join(src, ...p), "utf8");
const withoutComments = (q) => q.replace(/\{\/\*[\s\S]*?\*\/\}/g, "").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

const out = fs.mkdtempSync(path.join(web, "node_modules", ".files-beside-test-"));
after(() => fs.rmSync(out, { recursive: true, force: true }));
const ts = (await import(pathToFileURL(path.join(web, "node_modules", "typescript", "lib", "typescript.js")).href)).default;
let n = 0;
function compile(file) {
  const js = ts.transpileModule(file, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  const at = path.join(out, `folder-entries-${n++}.mjs`);
  fs.writeFileSync(at, js);
  return import(pathToFileURL(at).href);
}

const FILES = {
  leaf: read("lib", "viewer", "folder-entries.ts"),
  crumbs: read("components", "code", "Breadcrumbs.tsx"),
  view: read("components", "viewer", "ViewCrumbs.tsx"),
  bar: read("components", "chat", "ChatTabBar.tsx"),
  beside: read("components", "viewer", "FilesBeside.tsx"),
  codeArea: read("components", "chat", "ChatCodeArea.tsx"),
  stage: read("components", "chat", "ChatStage.tsx"),
  pane: read("components", "chat", "ChatPane.tsx"),
  modal: read("components", "ArtifactBrowser.tsx"),
  outputs: read("components", "chat", "OutputsFolder.tsx"),
};

const PATHS = ["tunnel/a/bericht.md", "tunnel/a/zusammenfassung.md", "tunnel/b/x.md", "tunnel-alt/y.md", "readme.md", "tunnel/top.md"];
async function behaviour(leaf) {
  const { folderEntries } = await compile(leaf);
  const names = (folder) => folderEntries(PATHS, folder).map((e) => `${e.type}:${e.path}`);
  assert.deepEqual(names(""), ["dir:tunnel", "dir:tunnel-alt", "file:readme.md"], "the root lists each folder once and its files");
  assert.deepEqual(names("tunnel"), ["dir:tunnel/a", "dir:tunnel/b", "file:tunnel/top.md"], "a folder lists its subfolders and files, not its sibling 'tunnel-alt'");
  assert.deepEqual(names("tunnel/a"), ["file:tunnel/a/bericht.md", "file:tunnel/a/zusammenfassung.md"], "the deepest folder lists its files with full paths");
  assert.equal(folderEntries(PATHS, "tunnel")[0].name, "a", "an entry is named by its last segment");
}

function check(f) {
  // (2)
  const c = withoutComments(f.crumbs);
  assert.ok(c.includes("export function CrumbsSheet({ t, read, folder,") && c.includes("read(o).then("), "the sheet reads through the reader it is given");
  assert.ok(c.includes("const read = useCallback((folder: string) => readFolder(target, folder).then((r) => r.entries), [target]);") && c.includes("<CrumbsSheet t={t} read={read}"), "the editor's path bar no longer reads the project");
  const v = withoutComments(f.view);
  assert.ok(v.includes("const read = useCallback((folder: string) => Promise.resolve(folderEntries(paths ?? [], folder)), [paths]);"), "the view tab's sheet does not list the root's files");
  assert.ok(v.includes("<CrumbsSheet t={t} read={read} folder={menu.folder}"), "the view tab's path opens no sheet");
  assert.ok(v.includes('if (source.type === "output") { showOutputFile(chatId, p); return; }'), "an output does not open the way the right bar opens it");
  assert.ok(v.includes("const next = siblingSource(source, p);") && v.includes("if (next) openViewTab(chatId, next);"), "an artifact from the sheet does not open as a view tab");
  assert.ok(v.includes("data-path-segment={key}"), "a second click on a segment would reopen the sheet instead of closing it");
  assert.ok(v.includes('{segment(<span>{root}</span>, "/", "", parts[0] ?? "", false,'), "the root is no button listing the top level");
  assert.ok(withoutComments(f.bar).includes('{tab.kind === "view" ? <ViewCrumbs source={tab.source} chatId={tabs.chatId} nudge={tabs.nudge.seq} /> : parts.map('), "the title row shows a view tab's path as text");
  // (3)
  const a = withoutComments(f.codeArea);
  assert.ok(a.includes('{tabs.chatId && activeTab.source.type !== "context" && <FilesBeside chatId={tabs.chatId} nudge={tabs.nudge.seq} source={activeTab.source} />}'), "no tree beside a view tab");
  const s = withoutComments(f.stage);
  assert.ok(s.includes("{chatTabs.tabView.kind === ARTIFACTS && chatTabs.chatId && <FilesBeside key={chatTabs.chatId} chatId={chatTabs.chatId} nudge={chatTabs.nudge.seq} source={null} />}"), "no tree in the tab Artifacts, or one that carries a chat's open folders into the next");
  assert.ok(s.includes('<div ref={chatTabs.setViewSlot} className="flex min-h-0 min-w-0 flex-1 flex-col" data-chat-view={chatTabs.tabView.kind} />'), "the place is not the column beside the tree");
  const b = withoutComments(f.beside);
  assert.ok(b.includes("if (artifactOpener.current) void artifactOpener.current(a);"), "an artifact from the tree does not open as in the right bar");
  assert.ok(withoutComments(f.pane).includes("selectArtifactRef.current = artifactOpener.current = selectArtifact;"), "ChatPane does not hand over its way to open an artifact");
  assert.ok(b.includes("selectedKey={shownKey}") && b.includes("if (!source && inFront) return artifacts.find((a) => artifactKey(a) === inFront) ?? null;"), "the shown artifact is not marked");
  const m = withoutComments(f.modal);
  assert.ok(m.includes("useEffect(() => { if (!inline || !slot) return; putInFront(shownKey); return () => putInFront(null); }, [inline, slot, shownKey]);"), "the tab Artifacts does not say which artifact it shows");
  // (4)
  assert.ok(b.includes('<OutputsFolder chatId={chatId} reveal={source?.type === "output" ? source.path : null} jumps={false} />'), "the middle Outputs tree does not follow the shown output or takes the jumps");
  const o = withoutComments(f.outputs);
  assert.ok(o.includes("if (!jumps || !jump || jump.chatId !== chatId || jump.seq <= applied) return;"), "the middle tree would take the right bar's jump");
  assert.ok(o.includes("const selected = reveal ? reveal === k.entry.path :"), "the shown output is not marked");
  assert.ok(o.includes("setDirs((d) => new Set([...d, ...outputsWay(reveal,"), "the tree does not open down to the shown output");
  // (5)
  assert.ok(b.includes("const [dirs, setDirs] = useState<Set<string>>(() => new Set(kept.get(chatId)?.dirs ?? []));") && b.includes("kept.set(chatId, { open: artifactsOpen, dirs });"), "the artifacts' open folders are lost on a tab switch");
  assert.ok(o.includes("const [dirs, setDirs] = useState<Set<string>>(() => new Set(jumps ? [] : kept.get(chatId)?.dirs ?? []));") && o.includes("useEffect(() => { if (!jumps) kept.set(chatId, { open, dirs }); }, [jumps, chatId, open, dirs]);"), "the middle Outputs tree folds up on a tab switch");
  assert.ok(o.includes("if (shownChat.current === chatId) return;"), "the mount resets what the middle tree takes up");
  assert.ok(b.includes("const clamp = (w: number) => Math.max(MIN, Math.min(MAX, Math.round(w)));") && b.includes("setLive(clamp(d.w + e.clientX - d.x))"), "the width is not bounded");
  assert.ok(b.includes("localStorage.setItem(KEY, JSON.stringify(next))"), "folding and width are forgotten");
}

test("(1) the sheet's folder entries", async () => { await behaviour(FILES.leaf); });
test("(2)–(5) path bar and tree are wired", () => { check(FILES); });

const SABOTAGES = {
  "sibling folder leaks in": ["leaf", "const front = folder ? `${folder}/` : \"\";", "const front = folder;"],
  "folder listed per file": ["leaf", "if (!name || dirs.has(name)) continue;", "if (!name) continue;"],
  "sheet reads the project again": ["crumbs", "read(o).then(", "Promise.resolve([] as FileEntry[]).then("],
  "view path is text": ["bar", '{tab.kind === "view" ? <ViewCrumbs source={tab.source} chatId={tabs.chatId} nudge={tabs.nudge.seq} /> : parts.map(', "{parts.map("],
  "output opens in the window": ["view", 'if (source.type === "output") { showOutputFile(chatId, p); return; }', ""],
  "root is no button": ["view", '{segment(<span>{root}</span>, "/", "", parts[0] ?? "", false,', '{(<span>{root}</span>, "/", "", parts[0] ?? "", false,'],
  "no tree beside a view tab": ["codeArea", "<FilesBeside chatId={tabs.chatId}", "<Gone chatId={tabs.chatId}"],
  "no tree in Artifacts": ["stage", "chatTabs.tabView.kind === ARTIFACTS && chatTabs.chatId && <FilesBeside", "false && <FilesBeside"],
  "artifact opens read-only": ["beside", "if (artifactOpener.current) void artifactOpener.current(a);", "if (false) void 0;"],
  "ChatPane keeps its opener": ["pane", "selectArtifactRef.current = artifactOpener.current = selectArtifact;", "selectArtifactRef.current = selectArtifact;"],
  "Artifacts tab hides its file": ["modal", "putInFront(shownKey); return", "return"],
  "middle tree steals jumps": ["outputs", "if (!jumps || !jump ||", "if (!jump ||"],
  "middle tree ignores the shown output": ["beside", 'reveal={source?.type === "output" ? source.path : null}', "reveal={null}"],
  "artifact folders forgotten": ["beside", "new Set(kept.get(chatId)?.dirs ?? [])", "new Set()"],
  "outputs folders forgotten": ["outputs", "useEffect(() => { if (!jumps) kept.set(chatId, { open, dirs }); }, [jumps, chatId, open, dirs]);", ""],
  "mount resets the outputs tree": ["outputs", "if (shownChat.current === chatId) return;", ""],
  "tree carried across chats": ["stage", "<FilesBeside key={chatTabs.chatId} chatId", "<FilesBeside chatId"],
  "width unbounded": ["beside", "setLive(clamp(d.w + e.clientX - d.x))", "setLive(d.w + e.clientX - d.x)"],
};
test("counter-tests: each sabotage is caught", async () => {
  for (const [name, [file, old, fresh]] of Object.entries(SABOTAGES)) {
    assert.ok(FILES[file].includes(old), `${name}: anchor missing in ${file}`);
    const f = { ...FILES, [file]: FILES[file].replace(old, fresh) };
    if (file === "leaf") await assert.rejects(() => behaviour(f.leaf), `${name} not caught`);
    else assert.throws(() => check(f), `${name} not caught`);
  }
});
