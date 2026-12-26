// The chat's artifacts in the middle (ops spec 2026-12-20 A1): a file chosen in the right bar's tree opens in the tab "Artifacts" next to
// Explorer/Browser/Terminal/Code map — drawn by ChatPane into the stage's place (ArtifactModal `slot`), not as a window over the page.
//   (1) ARTIFACTS is a view of the bar's menu and takes the stage's place like terminal and browser (chatTabs `viewFront`);
//   (2) choosing an artifact opens that tab — not a reload from the event stream (it would pull the user away from what they look at);
//   (3) the open artifact is drawn into the place, only while the tab is in front (the draft stays when another tab comes forward);
//       it lives in a box of its own that only moves in and out of the place, so another tab in front does not throw editor and
//       diagrams away (coming back looked like a reload);
//   (4) drawn into a place, the window has no veil, no frame, and Escape does not close it; as a window it stays what it was.
// Counter-tests: each sabotage (one spot changed) is caught.
//
// Run:  node --test web/test/artifacts-tab.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const web = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (...p) => fs.readFileSync(path.join(web, "src", ...p), "utf8");
const FILES = {
  model: read("lib", "chat-tabs.ts"),
  tabs: read("components", "chat", "chatTabs.ts"),
  bar: read("components", "chat", "ChatTabBar.tsx"),
  pane: read("components", "chat", "ChatPane.tsx"),
  modal: read("components", "ArtifactBrowser.tsx"),
  side: read("components", "chat", "ChatRightSidebar.tsx"),
  draft: read("components", "chat", "chatDraft.ts"),
  share: read("components", "viewer", "SharePanel.tsx"),
  outputs: read("components", "chat", "outputsStore.ts"),
  outputsTree: read("components", "chat", "OutputsFolder.tsx"),
  codeArea: read("components", "chat", "ChatCodeArea.tsx"),
};

function check(f) {
  // (1)
  assert.match(f.model, /export const VIEWS = \[[^\]]*\bARTIFACTS\b[^\]]*\] as const;/, "ARTIFACTS is a view");
  assert.match(f.tabs, /state\.active === TERMINAL \|\| state\.active === BROWSER \|\| state\.active === ARTIFACTS \? state\.active : null/, "it takes the stage's place");
  assert.match(f.bar, /\[ARTIFACTS\]: ArtifactsIcon/, "the bar draws it with its icon");
  assert.match(f.side, /tabView\.slot && \(tabView\.kind === "terminal" \|\| tabView\.kind === "browser"\) && createPortal\(/, "the right bar does not draw terminal or browser into the artifacts' place");
  // (2)
  assert.match(f.pane, /async function selectArtifact\(artifact: ChatArtifact, reload = false[^)]*\) \{\n(?:\s*\/\/.*\n)*\s*if \(!reload && [^\n]*\n\s*if \(!reload\) chatTabs\.openView\(ARTIFACTS\);/, "choosing opens the tab, a reload does not");
  // (3)
  assert.match(f.pane, /<ArtifactModal\n\s*slot=\{tabView\.kind === ARTIFACTS \? tabView\.slot : null\}/, "the artifact is drawn into the place while the tab is in front");
  // (4)
  const inlineAt = f.modal.indexOf("if (inline) return host ? createPortal(sheetContent, host) : null;");
  const veilAt = f.modal.indexOf("cb-overlay cb-overlay-in fixed inset-0");
  assert.ok(inlineAt > 0 && veilAt > inlineAt, "drawn into a place, it returns before the veil");
  assert.match(f.modal, /const \[host\] = useState\(\(\) => \(inline && typeof document !== "undefined" \? document\.createElement\("div"\) : null\)\);/, "the tab's file has a box of its own");
  assert.match(f.modal, /if \(slot && host\.parentNode !== slot\) slot\.appendChild\(host\);\n\s*else if \(!slot\) host\.remove\(\);/, "the box moves into the place and out of it");
  assert.doesNotMatch(f.modal, /createPortal\(sheetContent, slot\)|\{sheetContent\}<\/div>, slot\)/, "no file drawn straight into the place (it went with the place)");
  assert.match(f.modal, /if \(inlineRef\.current\) \{ if \(asksRef\.current\) \{ leaveRef\.current = null; setCloseQuestions\(false\); \} return; \}/, "Escape does not close the tab's file");
  // (5) review 2026-12-20: without the veil the tree and the chat list stay clickable — a draft goes only with a yes
  assert.match(f.modal, /if \(!inline \|\| !dirty\) return;\n\s*const mine = \{ key: fileKey, path: artifact\.path, forget: forgetDraft \};\n\s*unsavedArtifact\.current = mine;/, "the tab reports its unsaved text");
  assert.match(f.pane, /if \(!reload && !\(await leaveArtifact\(question, t, artifact\)\)\) return;/, "another file asks first");
  assert.match(f.pane, /if \(id !== activeIdRef\.current && !\(await leaveArtifact\(question, t\)\)\) return;/, "another chat asks first");
  assert.match(f.pane, /mayLeave: \(\) => leaveArtifact\(question, t\)/, "a new chat asks first");
  assert.match(f.draft, /if \(d\.current\.mayLeave && !\(await d\.current\.mayLeave\(\)\)\) return;/, "and the new chat waits for the answer");
  // (6) a hidden tab takes no keys (⌘S would save a draft nobody sees)
  assert.match(f.modal, /if \(e\.defaultPrevented\) return;\n\s*if \(inlineRef\.current \? !slotRef\.current : !isTopRoom\(room\)\) return;/, "keys of a hidden tab, or of a window under another sheet");
  // (7) the share panel reads per file, starts empty
  assert.match(f.share, /\}, \[open, publicHalf, sourceKey\]\);/, "the share panel reads per file, not per render");
  assert.match(f.share, /setLink\(undefined\);/, "a panel of another file starts empty");
  // (8) an output file — a path clicked in the chat text or a file in the outputs tree — opens in the middle as the View tab; only
  //     what the tab cannot draw (PDF, office documents) keeps the window
  assert.match(f.outputs, /if \(kind === "pdf" \|\| kind === "office" \|\| kind === "none"\) \{ openOutputFile\(chatId, path\); return; \}\n\s*openViewTab\(chatId, \{ type: "output", chatId, path \}\);/, "an output file opens as a tab");
  assert.match(f.outputs, /if \(target\.kind === "file"\) showOutputFile\(chatId, target\.path\);/, "a path in the chat text opens it in the middle");
  assert.doesNotMatch(f.outputs, /open = \{ chatId, path: target\.path \}/, "a path in the chat text opens no window");
  // (9) a View tab lies over the mounted code panes (z-10); the pane beneath is invisible, else its side bar's sash (z-30) shows
  //     through and lights up under the pointer although no side bar is to be seen
  assert.match(f.codeArea, /className="absolute inset-0 z-10 flex min-h-0 min-w-0 bg-panel" data-chat-view-tab/, "the View tab lies over the panes");
  assert.match(f.codeArea, /className=\{front \? `flex min-h-0 min-w-0 flex-1\$\{activeTab\?\.kind === "view" \? " invisible" : ""\}` : "hidden"\}/, "the pane under a View tab is invisible");
  assert.match(f.outputsTree, /onClick=\{\(\) => showOutputFile\(chatId, k\.entry\.path\)\}/, "the outputs tree opens it in the middle");
}

test("the artifacts open in the middle, in the tab Artifacts", () => check(FILES));

test("counter-tests: each sabotage is caught", () => {
  const sabotages = {
    "no view": ["model", "TERMINAL, CODEMAP, ARTIFACTS, BOARD]", "TERMINAL, CODEMAP, BOARD]"],
    "no place": ["tabs", " || state.active === ARTIFACTS ? state.active", " ? state.active"],
    "a reload pulls the tab forward": ["pane", "if (!reload) chatTabs.openView(ARTIFACTS);", "chatTabs.openView(ARTIFACTS);"],
    "always a window": ["pane", "slot={tabView.kind === ARTIFACTS ? tabView.slot : null}", ""],
    "the file goes with the place": ["modal", "if (inline) return host ? createPortal(sheetContent, host) : null;", "if (inline) { if (!slot) return null;\n    return createPortal(sheetContent, slot); }"],
    "the box never moves in": ["modal", "if (slot && host.parentNode !== slot) slot.appendChild(host);", ""],
    "Escape closes": ["modal", "if (inlineRef.current) { if (asksRef.current) { leaveRef.current = null; setCloseQuestions(false); } return; }", ""],
    "another file drops the draft": ["pane", "if (!reload && !(await leaveArtifact(question, t, artifact))) return;", ""],
    "another chat drops the draft": ["pane", "if (id !== activeIdRef.current && !(await leaveArtifact(question, t))) return;", ""],
    "a new chat drops the draft": ["draft", "if (d.current.mayLeave && !(await d.current.mayLeave())) return;", ""],
    "a hidden tab saves": ["modal", "if (inlineRef.current ? !slotRef.current : !isTopRoom(room)) return;", ""],
    "asks per render": ["share", "}, [open, publicHalf, sourceKey]);", "}, [open, publicHalf, source]);"],
    "a chat link opens the window": ["outputs", "if (target.kind === \"file\") showOutputFile(chatId, target.path);", "if (target.kind === \"file\") openOutputFile(chatId, target.path);"],
    "every output in the window": ["outputs", "  openViewTab(chatId, { type: \"output\", chatId, path });\n", "  openOutputFile(chatId, path);\n"],
    "the code pane shows through a View tab": ["codeArea", '${activeTab?.kind === "view" ? " invisible" : ""}', ""],
    "the tree opens the window": ["outputsTree", "onClick={() => showOutputFile(chatId, k.entry.path)}", "onClick={() => openOutputFile(chatId, k.entry.path)}"],
    "the bar draws the terminal into it": ["side", '{tabView.slot && (tabView.kind === "terminal" || tabView.kind === "browser") && createPortal(', "{tabView.slot && createPortal("],
  };
  const green = [];
  for (const [name, [k, a, b]] of Object.entries(sabotages)) {
    assert.equal(FILES[k].split(a).length, 2, `anchor once: ${name}`);
    try { check({ ...FILES, [k]: FILES[k].replace(a, b) }); green.push(name); } catch { /* caught */ }
  }
  assert.deepEqual(green, [], "these sabotages stayed green");
});
