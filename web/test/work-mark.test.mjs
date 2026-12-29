// The signs of work: the lamp of the lists and the waving mark of the chat, on the web (components/WorkMark.tsx) and in the iOS app (Kit/WorkMark.swift).
//
// Counter-tests: another number in one of the two => (1) red; the mark in a list again => (2) red; a turning hexagon => (3) red.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (p) => fs.readFileSync(path.join(repo, p), "utf8");
const web = read("web/src/components/WorkMark.tsx"), ios = read("mobile/CbaseMobile/Kit/WorkMark.swift"), css = read("web/src/app/globals.css");
const one = (text, re) => { const m = text.match(re); assert.ok(m, `${re}`); return m.slice(1).map(Number); };

test("(1) the same shapes on both sides, and one flows into the other", () => {
  const numbers = (text) => [...text.matchAll(/-?[\d.]+/g)].map((m) => Number(m[0]));
  const shapes = {};
  for (const name of ["arc", "crest", "trough"]) {
    const d = css.match(new RegExp(`--cb-work-${name}: path\\("([^"]+)"\\)`))?.[1];
    assert.ok(d, name);
    shapes[name] = numbers(d);
    assert.equal(d.replace(/[\d. -]/g, ""), `M${"C".repeat(16)}`, `${name}: other curves, and it jumps`);
    assert.deepEqual(numbers(ios.match(new RegExp(`static let ${name}: \\[Double\\] = \\[([^\\]]+)\\]`))?.[1] ?? ""), shapes[name], name);
  }
  assert.deepEqual(numbers(web.match(/className="cb-work-arc" d="([^"]+)"/)[1]), shapes.arc, "the drawing begins with the arc");
  assert.deepEqual(one(web, /strokeWidth="(\d+)"/), one(ios, /stroke: CGFloat = (\d+)/));
  assert.deepEqual(one(web, /x="(\d+)" y="(\d+)" width="(\d+)" height="(\d+)"/), one(ios, /blockRect = CGRect\(x: (\d+), y: (\d+), width: (\d+), height: (\d+)\)/));
});

test("(2) a lamp in the lists, the mark in the chat", () => {
  const signs = (p) => [...new Set([...read(p).matchAll(/<(WorkLamp|WorkMark)\b/g)].map((m) => m[1]))];
  for (const p of ["chat/ChatListRows", "chat/ChatRail", "chat/ChatTabBar", "pills/ActiveRunsPill"]) assert.deepEqual(signs(`web/src/components/${p}.tsx`), ["WorkLamp"], p);
  assert.deepEqual(signs("web/src/components/chat/RunDisplay.tsx"), ["WorkMark"]);
  const swift = (p) => [...new Set([...read(`mobile/CbaseMobile/${p}.swift`).matchAll(/\b(WorkLamp|WorkMark)\(/g)].map((m) => m[1]))];
  assert.deepEqual(["Chat/WorkspaceViews", "Chat/ChatRunStatus", "Chat/ChatTimelineRow", "Kit/SharedUI", "Shell/RootView"].map(swift), [["WorkLamp"], ["WorkMark"], ["WorkMark"], ["WorkMark"], ["WorkMark"]]);
});

test("(3) no hexagon says that something works", () => {
  for (const p of ["chat/ChatListRows", "chat/ChatRail", "chat/ChatTabBar", "chat/RunDisplay", "chat/ChatIcons", "pills/ActiveRunsPill"]) {
    assert.doesNotMatch(read(`web/src/components/${p}.tsx`), /M12 2(\.5)?l8|spin_2\.6s/, p);
  }
  for (const p of ["Chat/WorkspaceViews", "Chat/ChatRunStatus", "Chat/ChatTimelineRow", "Kit/SharedUI", "Shell/RootView"]) {
    assert.doesNotMatch(read(`mobile/CbaseMobile/${p}.swift`), /HexagonMark|RowsHexagon|"hexagon"/, p);
  }
});
