// The iOS app's file viewer against the web viewer it carries (spec "Datei-Viewer" step 3). Two sides of one seam, written in two
// languages — this test binds them:
//   (1) the file kinds: the extension lists of mobile/CbaseMobile/Kit/FileViewer.swift (what the app hands to the web viewer, what has a
//       Preview | Source switch) equal the text kinds of web/src/lib/viewer/kind.ts;
//   (2) the page's contract: web/src/viewer-app/main.tsx answers `show`/`setFont`/`setTheme`/`scrollTo` and posts ready, outline, link,
//       external — the Swift side calls and handles exactly these; images and linked files go over `cbase-file://f/?path=`, the scheme
//       the app registers and reads the `path` of;
//   (3) the link checks of Shell/ViewLinks.swift are those of lib/viewer/source.ts: ids [A-Za-z0-9_-]{1,128}, a path relative, without
//       "..", the same three source types; and the app checks the server of a link before it opens anything.
// Counter-tests: each sabotage (one spot changed) is caught.
//
// Run:  node --test web/test/viewer-ios.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (...p) => fs.readFileSync(path.join(repo, ...p), "utf8");

const KIND = read("web", "src", "lib", "viewer", "kind.ts");
const SWIFT = read("mobile", "CbaseMobile", "Kit", "FileViewer.swift");
const LINKS = read("mobile", "CbaseMobile", "Shell", "ViewLinks.swift");
const PAGE = read("web", "src", "viewer-app", "main.tsx");

function webKinds(kind) {
  const out = {};
  for (const m of kind.matchAll(/put\("(\w+)", ((?:"[^"]*"\s*\+?\s*)+)\);/g)) {
    const list = [...m[2].matchAll(/"([^"]*)"/g)].map((x) => x[1]).join(" ").split(/\s+/).filter(Boolean);
    out[m[1]] = new Set([...(out[m[1]] ?? []), ...list]);
  }
  return out;
}
function swiftSet(swift, name) {
  const m = swift.match(new RegExp(`static let ${name}: Set<String> = \\[([\\s\\S]*?)\\]`));
  assert.ok(m, `FileViewer.${name} (declaration)`);
  return new Set([...m[1].matchAll(/"([^"]*)"/g)].map((x) => x[1]));
}
const sorted = (s) => [...s].sort();

function checkKinds(kind, swift) {
  const w = webKinds(kind);
  for (const k of ["markdown", "table", "tree", "html", "code"]) {
    assert.ok(w[k]?.size, `kind.ts lists ${k} (declaration)`);
    assert.deepEqual(sorted(swiftSet(swift, k)), sorted(w[k]), `the app's ${k} extensions are the web viewer's`);
  }
  assert.match(swift, /static func hasPreview[\s\S]*?markdown\.contains\(e\) \|\| table\.contains\(e\) \|\| tree\.contains\(e\) \|\| html\.contains\(e\)\n/, "Preview | Source for the kinds with a rendered view (lib/viewer/kind.ts hasPreview)");
}

function checkContract(page, swift) {
  for (const fn of ["show", "setFont", "setTheme", "scrollTo"]) {
    assert.match(page, new RegExp(`^  ${fn}: \\(`, "m"), `the page answers ${fn} (a member of window.cbaseViewer)`);
    assert.match(swift, new RegExp(`window\\.cbaseViewer\\.${fn}\\(`), `the app calls ${fn}`);
  }
  for (const type of ["ready", "outline", "link", "external"]) {
    assert.match(page, new RegExp(`post\\(\\{ type: "${type}"`), `the page posts ${type}`);
    assert.match(swift, new RegExp(`case "${type}"`), `the app handles ${type}`);
  }
  assert.match(page, /`cbase-file:\/\/f\/\?path=\$\{encodeURIComponent\(path\)\}`/, "the page's address for a file next to it");
  assert.match(swift, /forURLScheme: "cbase-file"/, "the app answers that scheme");
  assert.match(swift, /queryItems\?\.first\(where: \{ \$0\.name == "path" \}\)/, "and reads its path");
  assert.match(swift, /!path\.hasPrefix\("\/"\), !path\.split\(separator: "\/"\)\.contains\("\.\."\)/, "a path outside the place is refused");
  assert.match(swift, /name: "cbase"\)/, "the message handler's name");
  assert.match(page, /messageHandlers\?\.cbase\?\.postMessage/, "the page posts to it");
}

function checkLinks(links, source) {
  assert.match(source, /\/\^\[A-Za-z0-9_-\]\{1,128\}\$\//, "source.ts: the id rule (declaration)");
  assert.match(links, /s\.count <= 128 && s\.allSatisfy \{ \$0\.isASCII && \(\$0\.isLetter \|\| \$0\.isNumber \|\| \$0 == "_" \|\| \$0 == "-"\) \}/, "the same id rule");
  assert.match(links, /!s\.hasPrefix\("\/"\)/, "an absolute path is refused");
  assert.match(links, /\.contains\("\.\."\)/, "a parent segment is refused");
  for (const type of ["output", "artifact", "context"]) {
    assert.match(source, new RegExp(`"${type}"`), `source.ts knows ${type} (declaration)`);
    assert.match(links, new RegExp(`case "${type}":`), `the app reads ${type}`);
  }
  assert.match(links, /url\.host\?\.lowercased\(\) == server\.host\?\.lowercased\(\)/, "only links of the signed-in server");
}

const SOURCE = read("web", "src", "lib", "viewer", "source.ts");

test("(1) the app's file kinds are the web viewer's", () => checkKinds(KIND, SWIFT));
test("(2) page and app speak the same contract", () => checkContract(PAGE, SWIFT));
test("(3) the app reads links as the web writes them", () => checkLinks(LINKS, SOURCE));

test("counter-tests: each sabotage is caught", () => {
  const ok = (f) => { try { f(); return true; } catch { return false; } };
  const cases = {
    "a web kind the app lacks": () => checkKinds(KIND.replace('put("table", "csv tsv tab");', 'put("table", "csv tsv tab psv");'), SWIFT),
    "an app extension the web lacks": () => checkKinds(KIND, SWIFT.replace('static let html: Set<String> = ["html", "htm", "xhtml"]', 'static let html: Set<String> = ["html", "htm", "xhtml", "shtml"]')),
    "the page without setFont": () => checkContract(PAGE.replace("setFont: (n: number) => setFont(n),", ""), SWIFT),
    "the app ignores link": () => checkContract(PAGE, SWIFT.replace('case "link":', 'case "lnk":')),
    "another scheme": () => checkContract(PAGE, SWIFT.replace('forURLScheme: "cbase-file"', 'forURLScheme: "cbase-files"')),
    "parent paths served": () => checkContract(PAGE, SWIFT.replace(', !path.split(separator: "/").contains("..")', "")),
    "any server's link": () => checkLinks(LINKS.replace("url.host?.lowercased() == server.host?.lowercased(),", ""), SOURCE),
    "no context links": () => checkLinks(LINKS.replace('case "context":', 'case "ctx":'), SOURCE),
  };
  const green = Object.entries(cases).filter(([, f]) => ok(f)).map(([n]) => n);
  assert.deepEqual(green, [], "these sabotages stayed green");
});

// The review's findings on the app side (source anchors; the Swift runs only in the simulator). Each names what breaks without it.
const APP = [
  ["Code/CodePane.swift", /func siblingData\(_ path: String\) async throws -> Data \{\n\s+try await client\.data\(\n\s+"\\\(apiBase\)\/files\/download",\n\s+query: \[URLQueryItem\(name: "path", value: path\)/, "the code tab takes the page's path as it is (already resolved against the open file)"],
  ["Code/CodePane.swift", /\.onChange\(of: model\.openPath\) \{ _, _ in codeMode = \.source \}/, "every file of the code tab opens in the editor first"],
  ["Code/CodePane.swift", /ownBar: true\)/, "the code tab has no navigation bar: the viewer brings its own row"],
  ["Kit/FileViewer.swift", /defer \{ self\.stopped\.remove\(id\) \}/, "a stopped request is forgotten (a reused address would hang a later image)"],
  ["Kit/FileViewer.swift", /model\.outline = \[\]\n/, "the table of contents is cleared for each shown document"],
  ["Models/AppState.swift", /guard let client else \{ pendingViewLink = url; return false \}/, "a link before sign-in waits"],
  ["Models/AppState.swift", /if let pendingViewLink \{\n\s+self\.pendingViewLink = nil\n\s+Task \{ await openViewLink\(pendingViewLink\) \}/, "and is opened once the session is there"],
];
test("the app keeps the review's fixes", () => {
  const missing = APP.filter(([rel, re]) => !re.test(read("mobile", "CbaseMobile", ...rel.split("/")))).map(([rel, , why]) => `${rel}: ${why}`);
  assert.deepEqual(missing, []);
  const twice = APP.filter(([rel, re]) => re.test(read("mobile", "CbaseMobile", ...rel.split("/")).replace(re, ""))).map(([rel, re]) => `${rel}: ${re}`);
  assert.deepEqual(twice, [], "an anchor that still matches after its removal proves nothing");
});
