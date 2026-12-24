// What the CONTENT of a file decides in the web client, on the REAL components in jsdom (fixtures/component-bench.mjs): the window of the
// outputs, the chat's View tab, the window of an artifact.
//   (1) a file named like a text that holds bytes says so ("binary data"), instead of "no preview for this file type" or an error;
//   (2) UTF-16 is known by its byte order mark and shown decoded;
//   (3) `.key`: a private key is text, a Keynote document goes to the server's preview — in the window; the View tab shows the text, too;
//   (4) a text the server calls read only (another encoding than UTF-8) is shown without an editor, any other of one's own with one.
// The server's side: server/backend/test/artifacts.test.js; the public page's: server/gateway/public-links.test.js.
// Counter-tests: the sabotages at the end, each on the bundled source.
//
// Run:  node --test web/test/file-content-views.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { bench } from "./fixtures/component-bench.mjs";

const ENTRY = `export { OutputsWindow } from "@/components/chat/OutputsFolder";
export { openOutputFile } from "@/components/chat/outputsStore";
export { ViewTab } from "@/components/viewer/ViewTab";
export { ArtifactModal } from "@/components/ArtifactBrowser";
export { PromptProvider } from "@/components/Prompts";`;
const WINDOW = "components/chat/OutputsFolder.tsx", TAB = "components/viewer/ViewTab.tsx", MODAL = "components/ArtifactBrowser.tsx", LOADER = "components/viewer/viewer-file.ts";

const PEM = "-----BEGIN placeholder-----\nabc\n";
const FILES = {
  "a.log": Buffer.from("one\0two"), "le.txt": Buffer.from("\ufeffwords \u00e4", "utf16le"), "be.txt": Buffer.from("\ufeffwords \u00e4", "utf16le").swap16(),
  "id.key": Buffer.from(PEM), "deck.key": Buffer.from("PK\x03\x04\0\0"),
};
const BINARY = /holds binary data/, NONE = /No preview is available/;

const run = (check) => async (replace) => {
  const b = await bench({ entry: ENTRY, replace, url: "http://localhost/workspaces/" });
  const text = () => b.doc.body.textContent;
  b.on("GET", /^\/api\//, () => ({ status: 404, json: { error: "not found" } }));
  b.on("GET", /^\/api\/chats\/c1\/outputs$/, () => ({ roots: ["/o"], entries: Object.keys(FILES).map((path) => ({ path, size: FILES[path].length, changed: 1 })), total: 5, clipped: false, max: 9 }));
  b.on("GET", /^\/api\/chats\/c1\/outputs\/file\?path=([^&]+)&inline=1$/, (m) => new Response(FILES[decodeURIComponent(m[1])]));
  const place = b.doc.getElementById("root");
  const wrap = (el) => b.h(b.M.PromptProvider, null, el);
  const preview = () => /outputs\/preview\?path=/.test(b.doc.body.innerHTML) || b.calls.some((c) => /outputs\/preview/.test(c.path));
  try { await check({ b, text, place, wrap, preview }); } finally { await b.close(); }
};

const outputsWindow = run(async ({ b, text, wrap, preview }) => {
  b.render(wrap(b.h(b.M.OutputsWindow, { chatId: "c1", workspaceId: "w1", onJump() {} })));
  const open = async (path) => { b.M.openOutputFile("c1", path); await b.until(() => text().includes(path), path); };
  await open("a.log");
  await b.until(() => BINARY.test(text()), "a.log says that it holds binary data");
  assert.doesNotMatch(text(), NONE);
  assert.ok(!b.doc.querySelector("[data-artifact-unread]"), "no failed reading");
  for (const name of ["le.txt", "be.txt"]) { await open(name); await b.until(() => /words \u00e4/.test(text()), `${name} is decoded`); }
  await open("id.key");
  await b.until(() => /BEGIN placeholder/.test(text()), "the private key is text");
  assert.equal(preview(), false, "and not sent to the converter");
  await open("deck.key");
  await b.until(preview, "the Keynote document goes to the preview");
});

const viewTab = run(async ({ b, text, wrap }) => {
  const show = (path) => b.render(wrap(b.h(b.M.ViewTab, { key: path, source: { type: "output", chatId: "c1", path }, tabKey: path, nudge: 0, workspaceId: "w1", chatId: "c1" })));
  show("a.log");
  await b.until(() => BINARY.test(text()), "a.log says that it holds binary data");
  assert.doesNotMatch(text(), /Error|No preview is available/);
  assert.match(b.doc.querySelector("a[download]").getAttribute("href"), /path=a\.log/, "and offers the download");
  show("le.txt");
  await b.until(() => /words \u00e4/.test(text()), "decoded");
  show("id.key");
  await b.until(() => /BEGIN placeholder/.test(text()), "the private key is text");
});

const artifactWindow = run(async ({ b, text, wrap }) => {
  const show = (path, more) => {
    const file = { path, name: path, mime: "text/plain; charset=utf-8", size: 9, createdAt: 1, modifiedAt: 1, sha256: `sha-${path}` };
    b.render(wrap(b.h(b.M.ArtifactModal, { key: path, artifact: file, content: { ...file, offset: 0, nextOffset: null, truncated: false, encoding: "utf8", content: `text of ${path}`, ...more }, reading: "idle",
      onReread() {}, downloadUrl: "/d", inlineUrl: "/i", onClose() {}, onSave: async () => "x" })));
  };
  const field = () => b.doc.querySelector("textarea[aria-label]");
  show("own.py");
  await b.until(field, "one's own text has its editor");
  show("id.key");
  await b.until(() => field()?.value === "text of id.key", "a private key, too");
  show("old.py", { readOnly: true });
  await b.until(() => /text of old\.py/.test(text()), "a text in another encoding is shown");
  await b.settle();
  assert.ok(!field(), "without an editor");
  show("bytes.py", { encoding: "base64", content: "AAA=" });
  await b.until(() => BINARY.test(text()), "bytes say that they are");
});

test("(1)-(3) the window of the outputs", () => outputsWindow());
test("(1)-(3) the View tab", () => viewTab());
test("(1)(3)(4) the window of an artifact", () => artifactWindow());

test("counter-tests: each sabotage is caught", async () => {
  const cases = [
    ["bytes are a failed reading", outputsWindow, { [WINDOW]: [['isBinary(e) ? "binary" : failedReading(e)', "failedReading(e)"]] }],
    ["bytes are nothing to say", outputsWindow, { [WINDOW]: [['isBinary(e) ? "binary" : failedReading(e)', 'isBinary(e) ? "idle" : failedReading(e)']] }],
    ["every .key is a document", outputsWindow, { [WINDOW]: [[" || contentDecides(file.path);", ";"]] }],
    ["a document is only read", outputsWindow, { [WINDOW]: [['|| reading === "binary") ? outputPreviewUrl', ') ? outputPreviewUrl']] }],
    ["the byte order mark is not looked at", outputsWindow, { [LOADER]: [["const utf16 = bytes[0] === 0xff && bytes[1] === 0xfe ? \"utf-16le\" : bytes[0] === 0xfe && bytes[1] === 0xff ? \"utf-16be\" : \"\";", 'const utf16 = "";']] }],
    ["bytes are an error of the tab", viewTab, { [TAB]: [["setBinary(isBinary(e)); setError(isBinary(e) ? \"\" : String(", "setError(String("]] }],
    ["the tab has no word for bytes", viewTab, { [TAB]: [["if (media || binary) {", "if (media) {"]] }],
    ["the tab goes by the name of a .key", viewTab, { [TAB]: [['contentDecides(source.path) ? "text/plain" : ""', '""']] }],
    ["an editor the server refuses", artifactWindow, { [MODAL]: [[" && !content.readOnly ?", " ?"]] }],
  ];
  for (const [name, check, replace] of cases) await assert.rejects(check(replace), (e) => !/anchor not exactly once|Build failed/.test(String(e?.message)), name);
});
