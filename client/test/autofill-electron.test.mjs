// The chip and the filling in the real Electron: browser.js, autofill/ and its view as the app starts them, driven by input of the browser itself (autofill-app/main.mjs, one run for the
// whole file). What only a real page can show stands here; the decisions stand in autofill.test.mjs.
//
// Without Electron's own binary there is nothing to start: on a system other than macOS the file is skipped, the app is one for the Mac.
//
// SABOTAGES seen red: `* zoom` left out in rules.js chipBounds (the last test); WORLD = 0 (the page sees what stands beside it); `seen.empty` or `staysHere` out of autofill.js (no chip); the form not measured
// again before a value (`still` in in-page.js: the button that leads elsewhere by now); `end` without the way back (the page stays where the field was brought to the middle); the listeners of
// this world out, `kept.secret` out, "still" always a no (the offers); `f.off = false` out of "still", `kept.went` out of it (a form that is only switched off or out of sight while the website checks);
// `watch(offer)` out of offers.js (the spinner); `typed` of a refused value always false (the repeated password); the first password field of the form for `fields.fresh` (a new password).
import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const skip = process.platform === "darwin" ? false : "the app is one for macOS";
let running = null;
after(() => { running?.kill("SIGKILL"); });

async function run() {
  // `path.txt` is what the package itself says about its binary.
  const pkg = path.join(here, "..", "node_modules", "electron"), binary = path.join(pkg, "dist", fs.readFileSync(path.join(pkg, "path.txt"), "utf8").trim());
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-autofill-")), out = path.join(data, "seen.json");
  const env = { ...process.env, CBASE_BENCH_OUT: out, CBASE_BENCH_DATA: path.join(data, "profile") };
  for (const k of ["ELECTRON_RUN_AS_NODE", "NODE_OPTIONS", "NODE_TEST_CONTEXT"]) delete env[k];
  try {
    // The last two: after a crash macOS would otherwise ask on the screen whether to restore the windows, and wait.
    running = spawn(binary, [path.join(here, "autofill-app"), "-ApplePersistenceIgnoreState", "YES"], { env, stdio: "ignore" });
    await new Promise((resolve, reject) => { running.once("exit", resolve); running.once("error", reject); });
    return JSON.parse(fs.readFileSync(out, "utf8"));
  } finally { running = null; fs.rmSync(data, { recursive: true, force: true, maxRetries: 5 }); }
}
const seen = skip ? null : await run();

test("the bench went through to its end", { skip }, () => { assert.equal(seen.error, undefined); assert.equal(seen.left, true, "a view of the browser outlives its window"); });

test("a click into a field brings the chip below it, with the name and, once per place, the sentence about the agents", { skip }, () => {
  assert.deepEqual(seen.plain.text, ["Fill in as ada", "Signing in here does not sign in your agents. They use their own browser."]);
  assert.deepEqual([seen.plain.bounds.x, seen.plain.bounds.y], [50 + seen.field.x, 60 + seen.field.y + seen.field.h + 4]);
  assert.deepEqual(seen.note, ["Fill in as ada"]);
  assert.deepEqual([seen.shadow, seen.several, seen.named], ["Choose a login", "Choose a login", "Fill in as bob"], "a form in an open shadow root, several logins, and the one whose name stands there");
});

test("the values stand in the page to the letter, the page's scripts hear of them, and nothing is sent", { skip }, () => {
  assert.deepEqual(seen.job, { page: "fill", kind: "login", origin: seen.job.origin, projectId: "p1", workspaceId: "w1", name: "ada" });
  assert.deepEqual([seen.gone, seen.put, seen.values], [true, { code: null }, ["ada", "placeholder-\u00e4 \u2028\"'</script>"]]);
  assert.deepEqual(seen.events, [["input", "u"], ["input", "p"]]);
  assert.deepEqual(seen.posted.filter((p) => p !== "/go"), ["/fails", "/second"], "sent by itself: only what was typed by hand below goes out");
  assert.deepEqual(seen.world, ["undefined", "undefined"], "the page sees what the app put beside it");
  assert.deepEqual([seen.step.slice(1), seen.boxes.slice(1)], [["username", { code: null }, ["ada"]], ["code", { code: null }, ["0", "1", "2", "3", "4", "5"]]]);
});

test("another document, another address, another field, something on top or another way out: nothing is typed", { skip }, () => {
  for (const k of ["reloaded", "pushed", "covered", "redirected", "rerouted"]) assert.deepEqual(seen[k], [{ code: "MOVED", typed: false }, ["", ""]], k);
  assert.deepEqual(seen.swapped, [{ code: "MOVED", typed: true }, ["ada", ""]], "the password went into a field that took the place of the first");
  assert.deepEqual(seen.tooLong, [{ code: "NO_FORM", status: "too_long", detail: "6", typed: false }, ["", ""]]);
});

test("no chip: a form that leads away or into the address, a search, one that is barely visible, one in a frame, a cursor nobody set, a field with something in it", { skip }, () => {
  assert.deepEqual(seen.none, { "/abroad": null, "/get": null, "/search": null, "/faint": null, "/framed": null, focusedByThePage: [0, null], otherSite: null });
  assert.deepEqual([seen.filledChip, seen.typed], [null, null]);
});

test("the chip follows the zoom of the page, stands above a field at the lower edge, and goes with a scroll and with an overlay of the app", { skip }, () => {
  assert.deepEqual([seen.zoomed.x, seen.zoomed.y], [110, 250]);
  assert.ok(seen.lowest.y + seen.lowest.height <= 660 && seen.lowest.y < 600, JSON.stringify(seen.lowest));
  assert.deepEqual([seen.scrolled, seen.behindOverlay], [true, null]);
  assert.deepEqual(seen.scroll, [{ code: null }, ["ada", "placeholder"], 7], "the page stands somewhere else after the filling");
});

test("a new password goes into its field and the one that asks for it again, never into the one for the password there is", { skip }, () => {
  assert.deepEqual(seen.signup, ["Suggest a password", "new", { min: null, max: null }, { code: null }, ["", "placeholder-new", "placeholder-new"]]);
  assert.deepEqual(seen.change, [null, "Suggest a password", { code: null }, ["", "placeholder-new", "placeholder-new"]]);
});

test("a second field that wants to be typed into by hand: the first one has the password, and that is told", { skip }, () => {
  assert.deepEqual(seen.byHand, [{ code: "REFUSED_THERE", typed: true }, ["", "placeholder-new", ""]]);
});

test("no offer while the website still checks the password, and none that stays after it was refused", { skip }, () => {
  assert.deepEqual([seen.offers["/disables"], seen.offers["/hides"]], [null, null], "the form is switched off or out of sight, and the password still stands in it");
  assert.deepEqual([Boolean(seen.offers["/spinner"]), seen.withdrawn], [true, true], "“Wrong password” stands there beside the offer to save it");
});

test("a login typed by hand is offered for saving once its form is gone: by button and by Enter, over a page and in the same one, emptied or shown in clear; not while the form comes back", { skip }, () => {
  const { origin } = seen.job, site = new URL(origin).host;
  for (const path of ["/login", "/script", "/clears", "/clear-text"]) assert.deepEqual(seen.offers[path]?.text, [`Save this login for ${site}?`, "eve", "Save", "Not now", "Never for this website"], path);
  assert.equal(seen.offers["/fails"], null);
  assert.deepEqual(seen.offers["/two"]?.text[1], "tom", "the name of the step before");
  assert.deepEqual(seen.saved.map((o) => [o.page, o.kind, o.origin, o.projectId, o.workspaceId, o.offer]), ["/login", "/script", "/clears", "/clear-text"].map((path) => ["keep", "login", origin, "p1", "w1", { username: "eve", password: `placeholder${path}` }]));
  assert.deepEqual(seen.never, [origin]);
  const { bounds: b } = seen.offers["/login"];
  assert.deepEqual([b.x + b.width, b.y], [50 + 800 - 12, 60 + 12], "it stands at the upper right of the page");
  assert.deepEqual(seen.world2, []);
});
