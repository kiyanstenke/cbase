// A window nobody works in stands still and turns grey (lib/at-rest.ts, globals.css "At rest").
//
// Counter-tests: a class of the rule taken out => (1) red; a new `el.animate(…, { iterations: Infinity })` past `endless` => (2) red; `if (resting) a.pause()` taken out of
// `endless` => (3) red; the shell not asked and `hasFocus` used in the app => (4) red; `focused === false` as `!focused` => (4) red.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const webDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = path.join(webDir, "src");
const css = fs.readFileSync(path.join(src, "app/globals.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const files = fs.readdirSync(src, { recursive: true }).filter((f) => /\.tsx?$/.test(f)).map((f) => [f, fs.readFileSync(path.join(src, f), "utf8")]);

test("(1) the rule knows every class whose animation has no end", () => {
  const rule = css.slice(css.indexOf(":root[data-at-rest] :is("), css.indexOf("animation-play-state: paused !important"));
  const endless = [...css.matchAll(/([^{}]+)\{[^{}]*animation:[^;}]*\binfinite\b[^{}]*\}/g)].flatMap((m) => m[1].split(",")).map((s) => s.trim().split(/[\s>]+/).at(-1).match(/\.[\w-]+/)[0]);
  assert.ok(endless.length >= 13, `the instrument: ${endless.length}`);
  for (const name of new Set(endless)) assert.ok(new RegExp(`\\${name}(?![\\w-])`).test(rule), `${name} goes on moving`);
  // Those of Tailwind are paused as one; so each that is written out must be one without end, or what fades in once would stay invisible.
  assert.ok(rule.includes('[class*="animate-"]'));
  for (const [f, text] of files) for (const m of text.matchAll(/animate-\[([^\]]+)\]/g)) assert.match(m[1], /infinite/, `${f}: ${m[0]}`);
});

test("(2) no endless animation is started past `endless`", () => {
  for (const [f, text] of files) if (f !== path.join("lib", "at-rest.ts")) assert.doesNotMatch(text, /iterations:\s*(Infinity|Number\.POSITIVE_INFINITY)/, f);
});

// The module itself, with a document and animations that only note what is asked of them.
async function load({ shell, focus = true } = {}) {
  const ts = createRequire(path.join(webDir, "package.json"))("typescript");
  const plain = (f) => ts.transpileModule(fs.readFileSync(path.join(src, f), "utf8"), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  const url = (code) => `data:text/javascript;base64,${Buffer.from(`${code}\n// ${Math.random()}`).toString("base64")}`;
  const mod = await import(url(plain("lib/at-rest.ts").replace("@/lib/shell-bridge", url(plain("lib/shell-bridge.ts")))));
  const heard = {}, marks = new Set(), state = { focus };
  const target = { addEventListener: (k, f) => { heard[k] = f; } };
  const document = { ...target, hasFocus: () => state.focus, documentElement: { toggleAttribute: (k, on) => { if (on) marks.add(k); else marks.delete(k); } } };
  globalThis.document = document;
  mod.followFocus({ ...target, document, ...(shell ? { cbaseShell: shell } : {}) });
  const el = () => { const a = { did: [], pause: () => a.did.push("pause"), play: () => a.did.push("play"), finished: new Promise(() => {}) }; return { a, animate: (_f, o) => { a.options = o; return a; } }; };
  return { mod, marks, el, go: (focused) => { state.focus = focused; heard[focused ? "focus" : "blur"](); } };
}

test("(3) in a browser the focus of the document counts", async () => {
  const { mod, marks, el, go } = await load();
  assert.equal(marks.size, 0);
  const before = el(), during = el();
  mod.endless(before, [], { duration: 5 });
  assert.deepEqual([before.a.options.iterations, before.a.did], [Infinity, []]);
  go(false);
  assert.deepEqual([...marks], ["data-at-rest"]);
  mod.endless(during, [], {});
  assert.deepEqual([before.a.did, during.a.did], [["pause"], ["pause"]]);
  go(true);
  assert.deepEqual([marks.size, before.a.did, during.a.did], [0, ["pause", "play"], ["pause", "play"]]);
  assert.deepEqual([...(await load({ focus: false })).marks], ["data-at-rest"], "loaded behind another window");
});

test("(4) in the app its window counts, and an app that does not say it never rests", async () => {
  let tell = null;
  const app = await load({ focus: false, shell: { onWindowFocus: (cb) => { tell = cb; return () => {}; } } });
  assert.equal(app.marks.size, 0, "its own browser has the focus");
  tell(null);
  assert.equal(app.marks.size, 0, "it does not know");
  tell(false);
  assert.deepEqual([...app.marks], ["data-at-rest"]);
  tell(true);
  assert.equal(app.marks.size, 0);
  assert.equal((await load({ focus: false, shell: {} })).marks.size, 0);
});

test("(5) what is drawn picture by picture stands still with the window, in the colours of rest, and goes on where it was", async () => {
  let next = null, id = 0, ended = 0;
  globalThis.requestAnimationFrame = (f) => { next = f; return ++id; };
  globalThis.cancelAnimationFrame = () => { if (next) ended++; next = null; };
  const { mod, go } = await load(), seen = [];
  const picture = (ms) => { const f = next; next = null; f(ms); };
  const end = mod.everyPicture((s) => seen.push(Math.round(s * 1000)));
  assert.deepEqual(seen, [0], "the first at once");
  const start = performance.now();
  picture(start + 40); picture(start + 50); picture(start + 80);
  assert.equal(seen.length, 3, "one within 30 ms of the last is left out");
  go(false);
  assert.deepEqual([next, seen.length, seen.at(-1)], [null, 4, seen.at(-2)], "once more, with the time it stopped at");
  go(true);
  assert.ok(next, "and on");
  picture(performance.now() + 5000);
  assert.ok(seen.at(-1) - seen.at(-2) <= 100, "a gap is no time");
  end();
  assert.equal(next, null);
  go(false);
  assert.equal(seen.length, 5, "ended");
});
