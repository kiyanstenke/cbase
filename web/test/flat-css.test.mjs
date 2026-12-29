// The whole app is flat (DESIGN.md, AGENTS.md "The form system"): no glass in the web CSS. Two promises, each of which would come
// back silently, because the flat rules under `.cb-flat` used to override the glass layer and so hid it:
//  (1) globals.css sets `backdrop-filter` only to `none` — no blur, no saturate — and defines none of the removed glass variables
//      (`--kit-glass*`, `--kit-veil`, `--kit-shadow`, `--cb-sheet*`, `--cb-pop`, `--cb-pop-edge`, `--cb-overlay`).
//  (2) No component under web/src carries a blur of its own: no `backdrop-blur*` utility, no inline `backdropFilter`, and no use
//      of a removed glass variable.
//  (3) Writing on a filled `bg-fg` has a role of its own (`--color-on-fg`), set only at the root of both designs. It used to take the ground
//      (`text-bg`), which cards and sheets lift to a translucent white in the dark: "Allow" and "Approve" were blank buttons.
//  (4) A state fills no surface (DESIGN.md, `danger`/`warn`): messages are `Hint`/`QuietLine`, marks are `StateMark`/`AgentMarker`. A tint of amber or
//      red stands only in changed lines of code and on the hover of a destructive button; the bars of the workflow tree are drawn, not written on.
// Counter-tests built in: the old boxes must break (4), the old veil rule and the old WorkflowEditor shadow must break (1) and (2).
//
// Run:  node --test --test-reporter=tap web/test/flat-css.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const web = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const globals = path.join(web, "src", "app", "globals.css");

const GLASS_VARS = /--(kit-glass[a-z-]*|kit-veil|kit-shadow|cb-sheet[a-z-]*|cb-pop(?:-edge)?|cb-overlay)(?![a-z-])/g;

/** Glass in a stylesheet: every `backdrop-filter` that is not `none`, every definition or use of a removed glass variable. */
function cssGlass(css) {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const hits = [];
  for (const m of text.matchAll(/(?:-webkit-)?backdrop-filter\s*:\s*([^;}]+)/g)) if (m[1].trim() !== "none") hits.push(`backdrop-filter: ${m[1].trim()}`);
  for (const m of text.matchAll(GLASS_VARS)) hits.push(`--${m[1]}`);
  return hits;
}

/** Glass in a component: a blur utility, an inline backdrop filter, a removed glass variable. */
function componentGlass(text) {
  const hits = [];
  for (const m of text.matchAll(/\bbackdrop-blur[a-z0-9-]*|\bbackdropFilter\b/g)) hits.push(m[0]);
  for (const m of text.matchAll(GLASS_VARS)) hits.push(`--${m[1]}`);
  return hits;
}

test("(1) globals.css has no backdrop blur and no glass variables", () => {
  const css = fs.readFileSync(globals, "utf8");
  assert.ok(/\.cb-kit-veil-top/.test(css) && /\.cb-overlay\s*\{/.test(css), "anchor: veil and overlay rules not found in globals.css");
  assert.deepEqual(cssGlass(css), []);
});

test("(2) no component under web/src carries a blur or a glass variable", () => {
  const hits = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full);
      else if (/\.(tsx?|jsx?)$/.test(e.name)) for (const h of componentGlass(fs.readFileSync(full, "utf8"))) hits.push(`${path.relative(web, full)}: ${h}`);
    }
  };
  walk(path.join(web, "src"));
  const scanned = path.join(web, "src", "components", "workflow", "WorkflowEditor.tsx");
  assert.ok(fs.existsSync(scanned), "anchor: WorkflowEditor.tsx missing — the scan would walk an empty tree");
  assert.deepEqual(hits, []);
});

test("(3) writing on a filled button never takes the ground, and its own role is overridden nowhere", () => {
  const css = fs.readFileSync(globals, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const set = [...css.matchAll(/([^{}]+)\{[^{}]*--color-on-fg\s*:\s*([^;]+);/g)].map((m) => [m[1].trim().split("\n").pop().trim(), m[2].trim()]);
  assert.deepEqual(set, [["@theme", "#eeece6"], [':root[data-theme="dark"]', "#121212"]]);
  const hits = [];
  let uses = 0;
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full);
      else if (/\.tsx?$/.test(e.name)) {
        const text = fs.readFileSync(full, "utf8");
        uses += text.split("text-on-fg").length - 1;
        for (const m of text.matchAll(/(?<![\w-])(?:text|fill|stroke)-bg(?![\w-])|color: ?["`']var\(--color-bg\)/g)) hits.push(`${path.relative(web, full)}: ${m[0]}`);
      }
    }
  };
  walk(path.join(web, "src"));
  assert.deepEqual(hits, []);
  assert.ok(uses >= 2, "anchor: nobody uses the role");
});

/** Tinted amber and red surfaces, without the hover of a destructive button. */
const webTints = (text) => [...text.matchAll(/(?<![\w:-])bg-(?:warn|danger)(?:\/\d+)(?![\w/])/g)].map((m) => m[0]);
const iosTints = (text) => [...text.matchAll(/(?:Color\.|[( ]\.)(?:orange|yellow|red)\.opacity\(0?\.[0-3]\d*\)/g)].map((m) => m[0].trim());

test("(4) a state fills no surface, on the web and in the iOS app", () => {
  const found = {};
  const walk = (dir, ending, tints, root) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full, ending, tints, root);
      else if (ending.test(e.name)) { const hits = tints(fs.readFileSync(full, "utf8")); if (hits.length) found[path.relative(root, full)] = hits; }
    }
  };
  walk(path.join(web, "src"), /\.tsx?$/, webTints, path.join(web, "src"));
  const app = path.join(web, "..", "mobile", "CbaseMobile");
  walk(app, /\.swift$/, iosTints, app);
  assert.deepEqual(found, {
    "components/AssistantBlocks.tsx": ["bg-danger/15"], // a removed line
    "components/GitSidebar.tsx": ["bg-danger/10"], // a removed line
    "components/chat/DynWorkflowTree.tsx": ["bg-danger/85", "bg-warn/80"], // bars of the time line
    "Code/GitPane.swift": ["Color.red.opacity(0.09)"], // a removed line
  });
  // Counter-test: the boxes as they were.
  assert.deepEqual(webTints('tone === "warn" ? "bg-warn/15 text-warn" : "hover:bg-danger/10"'), ["bg-warn/15"]);
  assert.deepEqual(iosTints(".background(Color.orange.opacity(0.1), in: RoundedRectangle(cornerRadius: 11))"), ["Color.orange.opacity(0.1)"]);
});

test("counter-test: the old veil, the old sheet and the old node shadow break the checks", () => {
  const oldVeil = ".cb-kit-veil-top,\n.cb-kit-veil-bottom {\n  background: var(--kit-veil);\n  -webkit-backdrop-filter: blur(16px) saturate(1.3);\n  backdrop-filter: blur(16px) saturate(1.3);\n}\n";
  assert.deepEqual(cssGlass(oldVeil), ["backdrop-filter: blur(16px) saturate(1.3)", "backdrop-filter: blur(16px) saturate(1.3)", "--kit-veil"]);
  assert.deepEqual(cssGlass(":root { --cb-sheet: rgb(36 36 36 / 0.94); }\n.x { backdrop-filter: none; }\n/* --kit-glass in a comment */"), ["--cb-sheet"]);
  assert.deepEqual(componentGlass('boxShadow: `0 0 0 1px ${c}, var(--kit-shadow), inset 0 1px 0 var(--kit-glass-hi)`'), ["--kit-shadow", "--kit-glass-hi"]);
  assert.deepEqual(componentGlass('className="backdrop-blur-md" style={{ backdropFilter: "blur(4px)" }}'), ["backdrop-blur-md", "backdropFilter"]);
  // Flat names that only look alike stay green.
  assert.deepEqual(cssGlass(":root { --cb-flat-pop: #2d2d2d; --kit-row-hover: #fff; --cb-pop-in: x; }"), []);
});
