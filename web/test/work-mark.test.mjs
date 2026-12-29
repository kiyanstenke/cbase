// The signs of work: the lamp of the lists and the turning mark of the chat, on the web (components/WorkMark.tsx, lib/work-figure.ts) and in the iOS app (Kit/WorkMark.swift,
// Kit/WorkFigure.swift).
//
// Counter-tests: another number in one of the two drawings => (1) red, in one of the two figures => (1c) red; the mark in a list again => (2) red; a turning hexagon => (3) red.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { compileSwift } from "./lib/swift-run.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (p) => fs.readFileSync(path.join(repo, p), "utf8");
const web = read("web/src/components/WorkMark.tsx"), ios = read("mobile/CbaseMobile/Kit/WorkMark.swift"), css = read("web/src/app/globals.css");
const one = (text, re) => { const m = text.match(re); assert.ok(m, `${re}`); return m.slice(1).map(Number); };

const { FINE, SMALL, workScene, CUT, BAND, SPARK, FACE } = await figure();
async function figure() {
  const ts = createRequire(path.join(repo, "web/package.json"))("typescript");
  const code = ts.transpileModule(read("web/src/lib/work-figure.ts"), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  return import(`data:text/javascript;base64,${Buffer.from(code).toString("base64")}`);
}

test("(1) the drawing at rest is the same on both sides, and the moving figure begins as it", () => {
  const numbers = (text) => [...text.matchAll(/-?[\d.]+/g)].map((m) => Number(m[0]));
  const arc = numbers(web.match(/<path d="([^"]+)"/)[1]);
  assert.deepEqual(numbers(ios.match(/static let arc: \[Double\] = \[([^\]]+)\]/)[1]), arc);
  assert.deepEqual(one(web, /strokeWidth="(\d+)"/), one(ios, /stroke: CGFloat = (\d+)/));
  assert.deepEqual(one(web, /x="(\d+)" y="(\d+)" width="(\d+)" height="(\d+)"/), one(ios, /blockRect = CGRect\(x: (\d+), y: (\d+), width: (\d+), height: (\d+)\)/));
  assert.deepEqual(one(web, /FINE_FROM = (\d+)/), one(ios, /fineFrom: CGFloat = (\d+)/));
  for (const fine of [true, false]) {
    const rows = workScene(0, 512, fine), near = (a, b, what) => assert.ok(Math.abs(a - b) < 6, `${what}: ${a} instead of ${b}`);
    const first = rows.indexOf(BAND), face = rows.length - 11;
    assert.equal(rows.includes(CUT) && rows[0] === CUT, false);
    near(rows[first + 1], arc[0], "the band begins"); near(rows[first + 2], arc[1], "the band begins"); near(rows[first + 5], 93, "as wide");
    assert.equal(rows[face], FACE);
    const [x, y, , , x2, y2] = rows.slice(face + 1);
    near(Math.min(x, x2), 395, "the block"); near(Math.min(y, y2), 268, "the block"); near(Math.abs(x2 - x), 83, "the block");
  }
});

test("(1a) every picture is drawable, and one follows the other without a jump", () => {
  for (const [fine, way] of [[true, FINE], [false, SMALL]]) {
    const round = way.shapes.length * 2.2;
    let before = null, most = 0;
    for (let t = 0; t < round * 1.2; t += 1 / 60) {
      const rows = workScene(t, 100, fine);
      assert.ok(rows.every(Number.isFinite), `${t}`);
      let bands = 0, x = 0, y = 0;
      for (let i = 0; i < rows.length;) {
        if (rows[i] === BAND) { bands++; x += rows[i + 1] / way.points; y += rows[i + 2] / way.points; assert.ok(rows.slice(i + 1, i + 5).every((n) => n > -50 && n < 150), `beyond the canvas at ${t}`); }
        i += rows[i] === CUT ? 3 + 2 * rows[i + 2] : { [BAND]: 9, [SPARK]: 5, [FACE]: 11 }[rows[i]];
      }
      assert.equal(bands, way.points);
      if (before) most = Math.max(most, Math.hypot(x - before[0], y - before[1]));
      before = [x, y];
    }
    assert.ok(most < 4, `the middle of the band jumps ${most.toFixed(1)} of 100`);
  }
});

test("(1b2) a round ends as it began: the film of the iOS app and the round of an empty chat have no jump", () => {
  for (const [fine, way] of [[true, FINE], [false, SMALL]]) {
    const first = workScene(0, 100, fine), after = workScene(way.shapes.length * 2.2, 100, fine);
    assert.equal(after.length, first.length);
    assert.ok(first.every((n, i) => Math.abs(n - after[i]) < 1e-6));
  }
  assert.match(read("mobile/CbaseMobile/Kit/WorkFigure.swift"), /static let round = Double\(small\.shapes\.count\) \* \(hold \+ move\), fineRound = Double\(fine\.shapes\.count\) \* \(hold \+ move\)/);
});

test("(1c) the iOS app reckons the same pictures", { skip: os.type() !== "Darwin" && "needs xcrun" }, () => {
  const times = [0, 0.3, 1.1, 2.3, 3.7, 4.9, 6.2, 8.1, 9.7, 11.3, 13.9, 15.2, 100.7];
  const program = compileSwift({ "WorkFigure.swift": read("mobile/CbaseMobile/Kit/WorkFigure.swift") }, `
let times: [Double] = [${times.join(", ")}]
for fine in [true, false] { for t in times { print(WorkFigure.scene(t, box: 64, fine: fine).map { String($0) }.joined(separator: " ")) } }
`);
  const lines = execFileSync(program, { encoding: "utf8", maxBuffer: 1 << 26 }).trim().split("\n").map((l) => l.split(" ").map(Number));
  assert.equal(lines.length, times.length * 2);
  lines.forEach((got, k) => {
    const fine = k < times.length, t = times[k % times.length], own = workScene(t, 64, fine);
    assert.equal(got.length, own.length, `${t} ${fine}`);
    const far = own.findIndex((n, i) => Math.abs(n - got[i]) > 1e-6);
    assert.equal(far, -1, `${t} ${fine}: number ${far} is ${got[far]} instead of ${own[far]}`);
  });
});

test("(1b) the lamp blinks once a second on both sides, softly", () => {
  const lamp = css.match(/@keyframes cb-lamp \{([^@]+?)\}\s*\n/)?.[1] ?? "", glints = [...ios.matchAll(/Glint\(light: ([\d.]+), takes: ([\d.]+), after: ([\d.]+)\)/g)].map((m) => m.slice(1).map(Number));
  assert.match(css, /animation: cb-lamp 1s /);
  assert.equal([...lamp.matchAll(/opacity: 1;/g)].length, 1, "one light in a round");
  assert.equal(glints.length, 2);
  assert.equal(glints.flatMap(([, takes, after]) => [takes, after]).reduce((a, b) => a + b, 0), 1);
  assert.deepEqual(glints.map(([light]) => light).sort(), [Number(lamp.match(/opacity: (0\.\d+)/)[1]), 1]);
});

test("(2) a lamp in the lists, the mark in the chat", () => {
  const signs = (p) => [...new Set([...read(p).matchAll(/<(WorkLamp|WorkMark)\b/g)].map((m) => m[1]))];
  for (const p of ["chat/ChatListRows", "chat/ChatRail", "chat/ChatTabBar", "pills/ActiveRunsPill"]) assert.deepEqual(signs(`web/src/components/${p}.tsx`), ["WorkLamp"], p);
  assert.deepEqual(signs("web/src/components/chat/RunDisplay.tsx"), ["WorkMark"]);
  const swift = (p) => [...new Set([...read(`mobile/CbaseMobile/${p}.swift`).matchAll(/\b(WorkLamp|WorkMark)\(/g)].map((m) => m[1]))];
  assert.deepEqual(["Chat/WorkspaceViews", "Chat/ChatRunStatus", "Chat/ChatTimelineRow", "Chat/ChatView", "Kit/SharedUI", "Shell/RootView"].map(swift), [["WorkLamp"], ["WorkMark"], ["WorkMark"], ["WorkMark"], ["WorkMark"], ["WorkMark"]]);
});

test("(3) no hexagon says that something works", () => {
  for (const p of ["chat/ChatListRows", "chat/ChatRail", "chat/ChatTabBar", "chat/RunDisplay", "chat/ChatIcons", "pills/ActiveRunsPill"]) {
    assert.doesNotMatch(read(`web/src/components/${p}.tsx`), /M12 2(\.5)?l8|spin_2\.6s/, p);
  }
  for (const p of ["Chat/WorkspaceViews", "Chat/ChatRunStatus", "Chat/ChatTimelineRow", "Kit/SharedUI", "Shell/RootView"]) {
    assert.doesNotMatch(read(`mobile/CbaseMobile/${p}.swift`), /HexagonMark|RowsHexagon|"hexagon"/, p);
  }
});
