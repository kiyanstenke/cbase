// The ONE table of file kinds, server/backend/electron/server/runtime/file-kinds.js, against everything that cannot import it: the web
// viewer (web/src/lib/viewer/kind.ts), the gateway (server/gateway/public-links.js) and the iOS app. A kind known on one side only is a
// file one client shows and the next calls "no preview" — or draws as garbage. (The app's text kinds are bound to kind.ts by
// web/test/viewer-ios.test.mjs.)
//   (1) web: the same extensions, kinds and types as the server;
//   (2) gateway: DRAWN_FROM_ADDRESS is exactly the server's kinds that are not text, but for `.key`, where only the content says which;
//   (3) iOS: the office list of Chat/ChatOutputs.swift;
//   (4) an output is shown by that table: an office document in the window, everything the tab can draw in the tab;
//   (5) a public page: every image the page's own renderer asks for is one the gateway serves (`shownImages`), over the same samples —
//       and nothing the page does not draw.
// Counter-tests: an extension struck or moved on one side turns (1)–(4) red (run below as sabotages of the sources); a rule of
// server/gateway/markdown-images.js left out => (5) and (5b) red.
//
// Run:  node --test web/test/file-kinds.test.mjs
import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";
import { JSDOM } from "jsdom";
import createDOMPurify from "dompurify";

const web = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repo = path.resolve(web, "..");
const read = (...p) => fs.readFileSync(path.join(repo, ...p), "utf8");
const server = await import(pathToFileURL(path.join(repo, "server", "backend", "electron", "server", "runtime", "file-kinds.js")).href);
const gateway = await import(pathToFileURL(path.join(repo, "server", "gateway", "public-links.js")).href);

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-file-kinds-"));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
fs.symlinkSync(path.join(web, "node_modules"), path.join(tmp, "node_modules"), "dir");
let n = 0;
async function compile(contents) {
  const outfile = path.join(tmp, `m${n++}.mjs`);
  await build({ stdin: { contents, resolveDir: path.join(web, "src", "lib", "viewer"), loader: "ts" }, bundle: true, format: "esm", platform: "node", packages: "external", alias: { "@": path.join(web, "src") }, outfile, logLevel: "silent" });
  return import(pathToFileURL(outfile).href);
}
const KIND = read("web", "src", "lib", "viewer", "kind.ts");
const SWIFT = read("mobile", "CbaseMobile", "Chat", "ChatOutputs.swift");
const kinds = await compile(KIND);

/** The extensions kind.ts lists, read from its `put(…)` lines (an anchor that finds nothing throws). */
function webExtensions(source) {
  const list = [...source.matchAll(/put\("\w+", ((?:"[^"]*"\s*\+?\s*)+)\);/g)].flatMap((m) => [...m[1].matchAll(/"([^"]*)"/g)].flatMap((x) => x[1].trim().split(/\s+/)));
  assert.ok(list.length > 50, "kind.ts lists its extensions with put(…)");
  return list.sort();
}
const named = (e) => (e === "make" ? "makefile" : e === "dockerfile" ? "Dockerfile" : `dir.x/a.${e}`);
const bare = (type) => type.split(";")[0];

function sameTable(source, m) {
  assert.deepEqual(webExtensions(source), [...server.FILE_EXTENSIONS].sort(), "the same extensions");
  for (const e of server.FILE_EXTENSIONS) {
    assert.equal(m.viewKind(named(e)), server.fileKind(named(e)), `the kind of .${e}`);
    assert.equal(m.fileType(named(e)), bare(server.fileType(named(e))), `the type of .${e}`);
  }
}
function sameAddressKinds(set) {
  const text = new Set(["markdown", "table", "tree", "html", "code"]);
  assert.deepEqual([...set].sort(), server.FILE_EXTENSIONS.filter((e) => !text.has(server.fileKind(named(e))) && !kinds.contentDecides(named(e))).sort(), "the kinds the gateway never reads as text");
}
function sameOffice(swift) {
  const list = /let officeExtensions = \[([^\]]+)\]/.exec(swift)?.[1];
  assert.ok(list, "the iOS list (declaration)");
  assert.deepEqual([...list.matchAll(/"([a-z]+)"/g)].map((m) => m[1]).sort(), server.FILE_EXTENSIONS.filter((e) => server.fileKind(named(e)) === "office").sort(), "iOS knows the same office documents");
}

test("(1) web and server have the same table of kinds and types", (t) => {
  sameTable(KIND, kinds);
  t.diagnostic(`${server.FILE_EXTENSIONS.length} extensions`);
  assert.equal(kinds.fileType("screens/a.PNG"), "image/png");
  assert.equal(kinds.fileType("without"), "application/octet-stream", "a name that says nothing");
  assert.equal(server.fileType("notes.txt"), "text/plain; charset=utf-8");
  assert.equal(server.fileType("folder.png/without"), "application/octet-stream", "a folder named like a type is none");
  for (const e of server.FILE_EXTENSIONS) if (["audio", "video", "image"].includes(server.fileKind(named(e)))) assert.ok(server.fileType(named(e)).startsWith(`${server.fileKind(named(e))}/`), `.${e} plays under its type`);
});
test("(2) the gateway reads no text of the kinds drawn from the address, and of no others", () => sameAddressKinds(gateway.DRAWN_FROM_ADDRESS));
test("(3) the app knows the same office documents", () => sameOffice(SWIFT));

test("(1)-(3) counter-tests: a side that drifts is caught", async () => {
  const red = async (f) => { try { await f(); return false; } catch (e) { if (e?.code !== "ERR_ASSERTION") throw e; return true; } };
  const drift = async (from, to) => { assert.equal(KIND.split(from).length, 2, `${from} (anchor)`); const s = KIND.replace(from, to); return red(async () => sameTable(s, await compile(s))); };
  assert.ok(await drift("pptx ppt pps ppsx key", "pptx ppt"), "office documents the web lacks");
  assert.ok(await drift('put("audio", "mp3 ', 'put("video", "mp3 '), "another kind");
  assert.ok(await drift('mov: "video/quicktime"', 'mov: "video/mp4"'), "another type");
  assert.ok(await red(() => sameAddressKinds(new Set([...gateway.DRAWN_FROM_ADDRESS, "tf"]))), "a text the gateway would not read");
  assert.ok(await red(() => sameOffice(SWIFT.replace('"ppsx", ', ""))), "a document the app lacks");
});

test("(4) an output opens where its kind is drawn", async () => {
  const store = read("web", "src", "components", "chat", "outputsStore.ts");
  const body = /export function showOutputFile\([^)]*\) \{\n([\s\S]*?)\n\}/.exec(store)?.[1];
  assert.ok(body, "showOutputFile (declaration)");
  const show = new Function("viewKind", "openOutputFile", "openViewTab", "chatId", "path", body);
  const where = (p) => { let at = ""; show(kinds.viewKind, () => { at = "window"; }, () => { at = "tab"; }, "c1", p); return at; };
  for (const p of ["a.pptx", "a.ppsx", "a.pps", "a.key", "a.pdf", "a.zip", "a.epub"]) assert.equal(where(p), "window", p);
  for (const p of ["a.md", "a.py", "a.jsonl", "a.mp4", "a.svg", "LICENSE"]) assert.equal(where(p), "tab", p);
});

// Counter-tests: viewer-file.ts without `all.includes(0)` => red (the bytes drawn as text); editsAsMarkdown by the type alone => red
// (Python in the Markdown editor); viewKind without `contentDecides` => red (a private key is not read).
test("(4b) the content decides in the viewer too, and code served as plain text is not read as Markdown", async () => {
  const outfile = path.join(tmp, "viewer-file.mjs");
  await build({ entryPoints: [path.join(web, "src", "components", "viewer", "viewer-file.ts")], bundle: true, format: "esm", platform: "node", alias: { "@": path.join(web, "src") }, outfile, logLevel: "silent" });
  const { loadText, isBinary } = await import(pathToFileURL(outfile).href);
  const real = globalThis.fetch;
  const load = (body, limit = 100) => { globalThis.fetch = async () => new Response(body); return loadText({ type: "output", chatId: "c1", path: "a.unheard" }, limit); };
  try {
    assert.deepEqual(await load("words"), { text: "words", truncated: false });
    assert.deepEqual(await load("words", 3), { text: "wor", truncated: true });
    await assert.rejects(load(Buffer.from([0x50, 0x4b, 0, 1])), (e) => isBinary(e));
  } finally { globalThis.fetch = real; }

  const window = read("web", "src", "components", "ArtifactBrowser.tsx");
  const part = (re) => { const m = re.exec(window); assert.ok(m, `${re} (declaration)`); return m[0].replace(/^export /, ""); };
  const m = await compile(`import { extensionOf, textKind, viewKind } from "./kind";\n${part(/export const artifactIsText = [^;]*;/)}\n${part(/const editsAsMarkdown = [^;]*;/)}\nexport { artifactIsText, editsAsMarkdown };`);
  const type = (p, bytes = Buffer.from("text")) => server.contentType(p, bytes);
  for (const p of ["a.py", "a.toml", "a.tsv", "a.sh", "a.log", "a.diff", "a.jsonl", "LICENSE", "a.unheard", "a.svg"]) assert.equal(m.artifactIsText(type(p), p), true, `${p} is read`);
  for (const p of ["a.png", "a.mp4", "a.zip", "a.docx"]) assert.equal(m.artifactIsText(type(p), p), false, p);
  assert.equal(m.artifactIsText(type("a.unheard", Buffer.from([0, 1])), "a.unheard"), false, "unknown bytes");
  assert.equal(m.artifactIsText(type("id.key"), "id.key"), true, "a private key");
  assert.equal(m.artifactIsText(type("deck.key", Buffer.from("PK\x03\x04\0")), "deck.key"), false, "a Keynote document");
  assert.equal(kinds.viewKind("deck.key"), "office", "by the name alone");
  for (const p of ["a.md", "a.txt", "README"]) assert.equal(m.editsAsMarkdown(type(p), p), true, p);
  for (const p of ["a.py", "a.toml", "a.log", "a.sh", "a.json", "a.unheard"]) assert.equal(m.editsAsMarkdown(type(p), p), false, p);
});

// ── (5) ──
const IMAGES = [
  "![a](plain.png)", "![a](image%20(1).png)", "![a](image%20%281%29.png)", "![a](a_(b).png)", "![a](<my image.png>)", '![a](<my image (2).png> "title")',
  "![a](x\\_y.png)", "![a](x\\(1.png)", "![a](a&amp;b.png)", "![a](a&#40;1&#41;.png)", "![a](100%.png)", "![a]( sub/b.png 'title' )", "![a](./b.png)", "![a](../up.png)",
  "![a](/root.png)", "![a](b.png?x=1#y)", "![a](\u00fcber.png)", "![a](%C3%BCber.png)", "![a](a%23b.png)", "![a][r]\n\n[r]: ref.png", "![a][r]\n\n[r]: <ref (1).png> 't'", "![r]\n\n> [r]: quoted.png",
  "<img src=bare.png alt=x>", '<img src="a&amp;b.png">', "<img src='single (1).png'>", '<p align="center"><img width=10 src="sub/logo.svg"></p>', "[![a](badge(1).png)](other.md)",
  "- item ![a](in(list).png)", "- one\n- [r]: listed.png\n\n![a][r]", "![a][r\\]s]\n\n[r\\]s]: x.png", "![a][two\nlines]\n\n[two\nlines]: x.png", "![a](&ntilde;&yuml;.png)", "![one [two] three](x.png)", "a `![b](code.png)` ![a](x.png)", "```\n![b](fence.png)\n```\n![a](x.png)", "<!-- ![b](gone.png) -->\n\n![a](x.png)", "[l](link.png) ![a](x.png)", "![b](broken.png ![a](x.png)", "[r]: unused.png\n\n![a](x.png)",
  "<details>\n\n![a](x.png)\n\n</details>", "| a |\n|---|\n| ![a](cell(1).png) |",
];
const { renderMarkdown, sanitizeHtml, imagePath } = await compile('export { renderMarkdown } from "@/lib/viewer/markdown"; export { sanitizeHtml } from "@/lib/viewer/sanitize"; export { imagePath } from "@/lib/md-preview";');
const purify = createDOMPurify(new JSDOM("<!DOCTYPE html><body></body>").window);
/** The files the page asks for when it draws `text` (ReaderPane: rendered, cleaned, every image resolved against the file). */
function drawn(text, file) {
  const out = [];
  sanitizeHtml(purify, renderMarkdown(text).html, { image: (src) => { const p = imagePath(file, src); if (p) out.push(p); return "x"; }, link: () => null });
  return out;
}
const named5 = (text, file = "docs/report.md") => gateway.shownImages({ path: file }, text);
test("(5) every image the public page draws is one the gateway serves", () => {
  const source = { type: "artifact", chatId: "c1", path: "docs/report.md" };
  for (const text of IMAGES) {
    const asked = drawn(text, source.path);
    assert.equal(asked.length, 1, `the sample draws one image: ${text}`);
    const images = named5(text);
    assert.ok(gateway.fileAllowed(source, images, asked[0]), `${text} -> ${asked[0]}`);
    assert.deepEqual([...images], asked, `${text}: this image and no other`);
  }
});

// Random documents out of the pieces a document has, whole and broken. What the header of server/gateway/markdown-images.js names as
// different is left out here (an HTML block, tables); beyond that a handful of broken ones may differ, by no more than the bounds below.
// Counter-tests: `tag`, `inline` or the fence of markdown-images.js left out => far more than the bounds.
test("(5b) random documents: the gateway names what the page's renderer draws", (t) => {
  let seed = 1, name = 0;
  const random = () => { seed = (seed + 0x6d2b79f5) | 0; let x = Math.imul(seed ^ (seed >>> 15), 1 | seed); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
  const pieces = ["![a](@)", "![a](<@>)", '![a](@ "t")', "![a](@ 't' )", "![a [b] c](@)", "![a][r]", "![r]", "![r][]", "![s][r]", "[r]: @", '[s]: <@> "t"', "[R]:\n@", "<img src=@>", '<img alt="a>b" src="@">', "<IMG SRC='@' />",
    "[l](@)", "[![a](@)](o.md)", "![a](@", "src=@", "<!-- ![a](@) -->", "\n", "\n", "\n\n", "\n\n", "\n- ", "\n1. ", "\n> ", " ", "words ", "`", "``", "\n```\n", "\n~~~\n", "[", "]", "(", ")", "!", "\\", "<", '"', "\n# ", "\n---\n", "*", "-->", "^", "[x] "];
  const seen = { drawn: 0, refused: 0, extra: 0 };
  for (let k = 0; k < 6000; k++) {
    name = 0;
    const text = Array.from({ length: 2 + Math.floor(random() * 9) }, () => pieces[Math.floor(random() * pieces.length)].replaceAll("@", () => `i${name++}.png`)).join("");
    if (/^[ \t>-]*(?:\d\. )?<(?:img [^\n]*>\s*(?:\n|$)|!--)/im.test(text)) continue; // an HTML block
    const page = new Set(drawn(text, "r.md").filter(gateway.isImagePath)), given = named5(text, "r.md");
    seen.drawn += page.size;
    seen.refused += [...page].filter((p) => !given.has(p)).length;
    seen.extra += [...given].filter((p) => !page.has(p)).length;
  }
  t.diagnostic(JSON.stringify(seen));
  assert.ok(seen.drawn > 4000, "the documents draw images");
  assert.ok(seen.refused <= 5 && seen.extra <= 5, JSON.stringify(seen));
});
