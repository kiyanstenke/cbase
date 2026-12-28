// The address of a clone on the iPhone: the same check as in the web, bound through the SAME fixture set
// (`server/backend/test/fixtures/clone-check/`).
//
// `mobile/CbaseMobile/Code/ProjectCloneCheck.swift` is the Swift twin of `web/src/lib/project-clone.ts`. If it deviated, the error
// would show up on the iPhone only after "Create", or the credentials would lie under a different key (IDN host as Unicode).
// Same build as `layout-ios-binding.test.mjs`: the Swift file (plain Foundation) is read as a WHOLE, extended by a driver and REALLY
// executed with `xcrun swift`. Without the toolchain the test fails LOUDLY; on Linux the file does not run at all (`onlyMacOS` in
// tools/check/latch.json).
//
// Counter-test: the built-in sabotage swaps two expectations. Run against the Swift code: `URLComponents.host` instead of the raw
// text => "xn--bcher-kva.example" red (Foundation returns the Unicode host); without the port limit => ":99999" red; without resolving
// "." / ".." => ".../repo/." red.
//
// Run:  node --test web/test/clone-ios-binding.test.mjs
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { bundle } from "./fixtures/component-bench.mjs";
import { SHIMS, caught, cut, read, runSwift } from "./lib/swift-run.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "..", "..");
const SOURCE_SWIFT = path.join(repo, "mobile", "CbaseMobile", "Code", "ProjectCloneCheck.swift");
const FIX = path.join(repo, "server", "backend", "test", "fixtures", "clone-check", "cases.json");

let tmp = null;
after(() => { try { if (tmp) fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* cleanup says nothing about the product */ } });

const { cases } = JSON.parse(fs.readFileSync(FIX, "utf8"));

const DRIVER = String.raw`

// ── Driver (clone-ios-binding.test.mjs) ──
struct FallOne: Decodable { let url: String; let branch: String }
struct Output: Encodable { var host: String? = nil; var name: String? = nil; var code: String? = nil }
let raw = try! Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1]))
let one = try! JSONDecoder().decode([FallOne].self, from: raw)
let codes: [ProjectClone.CheckError: String] = [.empty: "EMPTY", .onlyHttps: "ONLY_HTTPS", .withUser: "WITH_USER", .withQuery: "WITH_QUERY",
    .withFragment: "WITH_FRAGMENT", .character: "CHARACTER", .hostUnclear: "HOST_UNCLEAR", .branch: "BRANCH", .invalid: "INVALID"]
let enc = JSONEncoder()
for f in one {
    var o = Output()
    switch ProjectClone.check(f.url, f.branch) {
    case .success(let a): o.host = a.host; o.name = a.name
    case .failure(let e): o.code = codes[e]
    }
    print(String(data: try! enc.encode(o), encoding: .utf8)!)
}
`;

let measured = null;
function iosPage() {
  if (measured) return measured;
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-clone-ios-"));
  const json = path.join(tmp, "cases.json");
  fs.writeFileSync(json, JSON.stringify(cases.map(({ url, branch }) => ({ url, branch }))));
  const file = path.join(tmp, "clone.swift");
  fs.writeFileSync(file, fs.readFileSync(SOURCE_SWIFT, "utf8") + DRIVER);
  let output;
  try {
    output = execFileSync("xcrun", ["swift", file, json], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 16 * 1024 * 1024 });
  } catch (e) {
    assert.fail(`the Swift source could not be executed (xcrun swift): ${e.stderr || e.message}`);
  }
  measured = output.split("\n").filter(Boolean).map((z) => JSON.parse(z));
  return measured;
}

function deviations(list, holds) {
  const out = [];
  list.forEach((f, i) => {
    try { assert.deepStrictEqual(holds[i], f.client); } catch { out.push(`${JSON.stringify(f.url)} (${JSON.stringify(f.branch)}): expected ${JSON.stringify(f.client)}, iOS ${JSON.stringify(holds[i])}`); }
  });
  return out;
}

test("ProjectClone.check gives the client's expectation for every case", () => {
  const holds = iosPage();
  assert.equal(holds.length, cases.length, "the driver did not compute every case");
  const out = deviations(cases, holds);
  assert.deepEqual(out, [], `iOS differs from fixture:\n${out.join("\n")}`);
});

test("counter-test: two swapped expectations are noticed", () => {
  const holds = iosPage();
  const i = cases.findIndex((f) => f.client.host);
  const j = cases.findIndex((f) => f.client.code === "HOST_UNCLEAR");
  const sabotaged = cases.map((f, k) => (k === i ? { ...f, client: cases[j].client } : k === j ? { ...f, client: cases[i].client } : f));
  assert.equal(deviations(sabotaged, holds).length, 2);
});

// ── The row of a clone whose host refused the access ──
// It says what is wrong with it, the same on the web (lib/project-setup.ts) and here (Code/ProjectUpload.swift, compiled and run), and the button changes the
// access instead of adding one. A server from before says only the code; then the sentence of before stands. What the server makes of the words of a
// host: server/backend/test/git-refusal.test.js.
const WHY = "This token has no right to ada/shop.", SAID = "Words of the host.", clone = (more) => ({ seq: 1, kind: "clone", target: "shop", state: "error", host: "github.com", url: "https://github.com/ada/shop.git", ...more });
const SOURCES = [
  clone({ code: "ACCESS_REJECTED", error: WHY, reason: "right", why: WHY, said: SAID }), clone({ code: "ACCESS_REJECTED", error: "the server's old sentence" }), clone({ code: "NO_ACCESS", error: "none" }),
  clone({ code: "SUBMODULE_ACCESS", error: "Submodule “lib”", reason: "token", why: "github.com does not accept this token.", fetched: true }), clone({ code: "SUBMODULE_ACCESS", error: "Submodule “lib”", fetched: true }),
  clone({ code: "CLONE", error: "fatal: no", why: "of another time" }), clone({ code: "INTERRUPTED" }), clone({ state: "aborted", code: "ACCESS_REJECTED", why: WHY, said: SAID }), clone({ code: "CLONE", error: "fatal: no", said: SAID }),
];
const EXPECTED = [
  [`shop: ${WHY}`, "change", SAID], ["shop: the access for github.com was rejected", "change", ""], ["shop: no access for github.com", "add", ""],
  ["shop: Submodule “lib”: github.com does not accept this token.", "change", ""], ["shop: Submodule “lib” needs access for github.com", "add", ""],
  ["shop: cloning failed: fatal: no", "", ""], ["shop: setup failed: INTERRUPTED", "", ""], ["shop: cancelled", "", ""], ["shop: cloning failed: fatal: no", "", SAID],
];
const setups = SOURCES.map((s) => ({ state: "setUp", step: "sources", sources: [s] }));


async function webRows(replace) {
  const { outfile, dir } = await bundle('export { setupDisplay } from "@/lib/project-setup";', { replace });
  try {
    const { setupDisplay } = createRequire(import.meta.url)(outfile);
    return setups.map((e) => {
      const [row] = setupDisplay(e, null, 0).rows, way = row.actions.find((a) => a.kind === "access");
      return [row.text.replace(/\{(\w+)\}/g, (_, k) => row.values[k]), way ? (way.change ? "change" : "add") : "", row.said ?? ""];
    });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
const UPLOAD = read("Code", "ProjectUpload.swift"), ROWS = UPLOAD.slice(UPLOAD.indexOf("enum SetupAction: Hashable {"));
const rowsOf = (rows) => runSwift({
  "Shims.swift": `${SHIMS.replace(/func L\(.*\n/, "")}func L(_ s: String, _ p: [String: CustomStringConvertible] = [:]) -> String { p.reduce(s) { $0.replacingOccurrences(of: "{\\($1.key)}", with: $1.value.description) } }\n`,
  "Models.swift": `import Foundation\n${cut(read("Models", "Models.swift"), "struct ProjectSetup: Codable", "struct Workspace: Codable")}`,
  "Rows.swift": `import Foundation\nimport SwiftUI\n${rows}`,
}, `import Foundation
let setups = try! JSONDecoder().decode([ProjectSetup].self, from: Data(base64Encoded: "${Buffer.from(JSON.stringify(setups)).toString("base64")}")!)
let out = setups.map { e -> [String] in
  let row = SetupDisplay.compute(e, nil).rows[0]
  var way = ""
  for a in row.actions { if case .access(_, let change) = a { way = change ? "change" : "add" } }
  return [row.text, way, row.said ?? ""]
}
print(String(data: try! JSONEncoder().encode(out), encoding: .utf8)!)
`);

test("a refused access: the row says why, on the web and on the iPhone alike", async () => {
  assert.deepEqual(await webRows(), EXPECTED);
  assert.deepEqual(rowsOf(ROWS), EXPECTED);
});
test("… and each piece of it is needed", async () => {
  const LIB = "lib/project-setup.ts";
  for (const edit of [["access && q.why ?", "q.why ?"], [' || why ? { change', " ? { change"], ['q.code === "SUBMODULE_ACCESS" && q.error ? `${q.error}: ${q.why}` : q.why', "q.why"], ['q.state === "error" && q.said ?', "q.said ?"]]) assert.notDeepEqual(await webRows({ [LIB]: [edit] }), EXPECTED, `stayed green: ${edit[1]}`);
  caught(ROWS, EXPECTED, rowsOf, [["if let why = refused(q) {", "if let why = refused(q), q.code == nil {"], [" || refused(q) != nil", ""], ['["ACCESS_REJECTED", "SUBMODULE_ACCESS"].contains(q.code ?? ""), ', ""], ['said: q.state == "error" ? q.said : nil', "said: q.said"]]);
  // Drawn below the row, quietly, in both.
  assert.match(fs.readFileSync(path.join(here, "..", "src", "components", "projects", "ProjectsPane.tsx"), "utf8"), /\{z\.said && <HostSaid text=\{z\.said\}/);
  assert.match(read("Code", "ProjectView.swift"), /if let said = z\.said, !said\.isEmpty \{ HostSaid\(text: said\)/);
});
