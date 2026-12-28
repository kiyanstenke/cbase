// The language of the desktop app's menu (client/main.js, menu.js, preload.cjs, i18n-de.js).
//   (1) Electron's roles have English labels in every language, so menu.js names them itself: in English it is, entry by entry, what Electron
//       has for these roles, and in German no entry of them keeps an English word. Asked of the real Electron (menu-app/), so a new version of it
//       that brings an entry more, or labels of its own, is noticed. macOS only: elsewhere there is no menu of this kind.
//   (2) the main process: the language of the page counts, else the stored one, else that of macOS; anything but the two is refused, as is a
//       page of another origin; the machine's entries follow.
//   (3) the preload says what stands in <html lang> when the page is read and at every change of it, and only to the own server.
//
// SABOTAGES seen red: an entry out of menu.js, or without its label; `buildMenu()` out of the handler; `writeSettings` out of it; `onlyOf` out of it; the check of
// the two languages; `firstLanguage` after `buildMenu`; `say` out of an entry of the View menu; the machine's menu without the language; the observer, and
// the first `tell()`, out of the preload.
//
// Run:  node --test client/test/menu.test.mjs
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DE } from "../i18n-de.js";
import { DE as MACHINE } from "../machine/i18n-de.js";
import { buildWorld, foreignOrigin, loadMainProcess, loadPreload, pageWith, untilWindow } from "./shell-harness.mjs";

const here = path.dirname(fileURLToPath(import.meta.url)), GATEWAY = "http://gateway.test:7719";
const skip = os.type() === "Darwin" ? false : "the app is one for macOS"; // not process.platform: shell-harness.mjs has set that to "darwin" by now
let running = null;
after(() => { running?.kill("SIGKILL"); });

test("(1) the menus of the roles are Electron's own, and German where they are asked to be", { skip }, async () => {
  const pkg = path.join(here, "..", "node_modules", "electron"), binary = path.join(pkg, "dist", fs.readFileSync(path.join(pkg, "path.txt"), "utf8").trim());
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-menu-")), out = path.join(data, "seen.json");
  const env = { ...process.env, CBASE_BENCH_OUT: out, CBASE_BENCH_DATA: path.join(data, "profile") };
  for (const k of ["ELECTRON_RUN_AS_NODE", "NODE_OPTIONS", "NODE_TEST_CONTEXT"]) delete env[k];
  let seen;
  try {
    running = spawn(binary, [path.join(here, "menu-app"), "-ApplePersistenceIgnoreState", "YES", "-AppleLanguages", "(de)"], { env, stdio: "ignore" });
    await new Promise((resolve, reject) => { running.once("exit", resolve); running.once("error", reject); });
    seen = JSON.parse(fs.readFileSync(out, "utf8"));
  } finally { running = null; fs.rmSync(data, { recursive: true, force: true, maxRetries: 5 }); }
  const lines = (items, deep = "") => items.flatMap((i) => [`${deep}${i.type} ${i.role} ${i.keys} ${i.label}`, ...lines(i.items ?? [], `${deep}  `)]);
  assert.deepEqual(seen.languages, ["de"]);
  assert.deepEqual(lines(seen.english), lines(seen.own), "Electron names its roles in English under a German macOS too; if this changes, menu.js can go");
  const labels = (items) => items.flatMap((i) => [i.label, ...labels(i.items ?? [])]).filter(Boolean);
  const german = new Set(Object.values(DE).map((t) => t.replace("{name}", "cbase")));
  assert.equal(labels(seen.german).length, labels(seen.own).length);
  assert.deepEqual(labels(seen.german).slice(1).filter((l) => !german.has(l)), [], "the first one is the name of the app");
});

async function start(settings = {}, languages = ["en-US"]) {
  const world = buildWorld({ fakes: { "./browser.js": { installBrowser: () => ({ unregister() {}, destroyAll() {}, forgetMeasurements() {} }) } } });
  world.languages = languages;
  const file = path.join(world.paths.appData, "cbase Client", "client-settings.json");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ serverUrl: GATEWAY, forwards: [], ...settings }));
  await loadMainProcess(path.join(here, "..", "main.js"), world);
  const win = await untilWindow(world);
  const labels = (items) => items.flatMap((i) => [...(i.label ? [i.label] : []), ...labels(i.submenu ?? [])]);
  return { world, win, tops: () => world.menu.map((m) => m.label ?? m.role).join(), labels: () => labels(world.menu), stored: () => JSON.parse(fs.readFileSync(file, "utf8")).language ?? null };
}
const ENGLISH = "appMenu,Server,This Machine,Edit,View,Window", GERMAN = "appMenu,Server,Diese Maschine,Bearbeiten,Darstellung,Fenster";

test("(2) the page's language counts, then the stored one, then that of macOS", async () => {
  const worlds = [];
  const at = async (...a) => { const s = await start(...a); worlds.push(s.world); return s; };
  try {
    assert.deepEqual([(await at()).tops(), (await at({}, ["de-DE", "en-US"])).tops(), (await at({}, ["en-GB", "de-DE"])).tops()], [ENGLISH, GERMAN, ENGLISH]);
    assert.deepEqual([(await at({ language: "en" }, ["de-DE"])).tops(), (await at({ language: "de" })).tops(), (await at({ language: "fr" }, ["de-DE"])).tops()], [ENGLISH, GERMAN, GERMAN]);
    const s = await at({ theme: "dark" });
    s.world.send("cbase:language", s.win, "de");
    assert.deepEqual([s.tops(), s.stored()], [GERMAN, "de"]);
    const both = new Set(["Server", "Normal"]), english = s.labels().filter((l) => l in DE && !both.has(l) && DE[l] !== l);
    assert.deepEqual(english, [], "an entry stayed English");
    assert.ok([MACHINE["Connection…"], MACHINE["Stop Agents on This Machine"], DE["Text size"], DE["Extra large"], DE["Switch server…"]].every((l) => l && s.labels().includes(l)), s.labels().join());
    for (const wrong of ["fr", "", null, { toString: () => "en" }]) s.world.send("cbase:language", s.win, wrong);
    s.world.send("cbase:language", foreignOrigin(s.win), "en");
    assert.deepEqual([s.tops(), s.stored()], [GERMAN, "de"], "a foreign page, or a word that is no language");
    s.world.send("cbase:language", s.win, "en");
    assert.deepEqual([s.tops(), s.stored()], [ENGLISH, "en"]);
  } finally { for (const w of worlds) w.cleanUp(); }
});

test("(3) the preload says the language of the page once it is read, and each change", () => {
  const preload = path.join(here, "..", "preload.cjs"), said = (r) => r.sent.filter(([, k]) => k === "cbase:language").map(([, , l]) => l);
  const page = pageWith("en"), own = loadPreload(preload, { location: { protocol: "http:", origin: GATEWAY }, serverUrl: GATEWAY, page });
  assert.deepEqual(said(own), [], "before the page is read its language does not stand yet");
  page.document.documentElement.lang = "de";
  page.ready(); page.speak("en");
  assert.deepEqual(said(own), ["de", "en"]);
  for (const location of [{ protocol: "file:", origin: "null" }, { protocol: "https:", origin: "https://foreign.example" }]) {
    const other = pageWith("de"), r = loadPreload(preload, { location, serverUrl: GATEWAY, page: other });
    other.ready(); other.speak("en");
    assert.deepEqual(said(r), []);
  }
});
