// The cookies of an import in this app's own browser, in the real Electron (client/import/native.js; import-app/main.mjs, one run for the whole file): what `cookies.set` and `clearData` of Electron really do
// with them stands nowhere else. And its tabs, with the real browser.js: what a website still answers when its cookies have just gone.
//
// Without Electron's own binary there is nothing to start: on a system other than macOS the file is skipped, the app is one for the Mac.
//
// SABOTAGES seen red: `domain` always given (a cookie of one host alone goes to all of them); no `domain` at all (the one for the whole website stays at its host); `sameSite` out; `clear` out of put (two
// sign-ins mixed); the partitioned one handed over like the others; `take` that clears nothing.
// Of the answers that come late: `onHeadersReceived` that lets every cookie through; `add(id)` out (the website could never set one again). Of the tabs: `anew` out of take, `frame.reload()` out of it, every
// frame loaded anew; `tidy` not handed to newView; no TIDY_MS (they wait for ever); the look at where the tab is by then out (the remembered page comes over the person's). Of `take`: its look at what is left out.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { nativeCookies } from "../import/native.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const skip = process.platform === "darwin" ? false : "the app is one for macOS";
let running = null;
after(() => { running?.kill("SIGKILL"); });
async function run() {
  const pkg = path.join(here, "..", "node_modules", "electron"), binary = path.join(pkg, "dist", fs.readFileSync(path.join(pkg, "path.txt"), "utf8").trim());
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-import-app-")), out = path.join(data, "seen.json");
  const env = { ...process.env, CBASE_BENCH_OUT: out, CBASE_BENCH_DATA: path.join(data, "profile") };
  for (const k of ["ELECTRON_RUN_AS_NODE", "NODE_OPTIONS", "NODE_TEST_CONTEXT"]) delete env[k];
  try {
    // The last two: after a crash macOS would otherwise ask on the screen whether to restore the windows, and wait.
    running = spawn(binary, [path.join(here, "import-app"), "-ApplePersistenceIgnoreState", "YES"], { env, stdio: "ignore" });
    await new Promise((resolve, reject) => { running.once("exit", resolve); running.once("error", reject); });
    return JSON.parse(fs.readFileSync(out, "utf8"));
  } finally { running = null; fs.rmSync(data, { recursive: true, force: true, maxRetries: 5 }); }
}
const seen = skip ? null : await run();

test("the website is replaced in the profile of its place, each cookie as it was in the other browser; what Electron cannot hold is counted", { skip }, () => {
  assert.equal(seen.error, undefined);
  assert.deepEqual(seen.before, ["alike", "former", "former-host", "other"]);
  const of = (name, domain, hostOnly, more = {}) => ({ name, value: `placeholder-${name}`, domain, hostOnly, path: "/", secure: true, httpOnly: true, sameSite: "lax", days: 30, ...more });
  assert.deepEqual(seen.after.filter((c) => !["alike", "other"].includes(c.name)), [of("__Host-x", "shop.example", true, { sameSite: "strict" }), of("deep", "a.deep.shop.example", true, { path: "/cart", sameSite: "no_restriction", days: 7 }),
    of("host", "www.shop.example", true, { httpOnly: false, sameSite: "unspecified" }), of("sid", ".shop.example", false)]);
  assert.deepEqual([seen.after.length, seen.out], [6, 2], "another website lost something, or the partitioned and the refused one were not told");
  assert.deepEqual(seen.elsewhere, seen.before, "the profile of another place got something");
});

test("a server of this machine without https keeps its cookies", { skip }, () => {
  assert.deepEqual([seen.localOut, seen.local?.domain, seen.local?.secure], [0, "localhost", false]);
});

test("one website out of the profiles: that one, and neither one that ends alike nor the neighbour under a shared name", { skip }, () => {
  assert.deepEqual(seen.neighbours, ["alike", "dev", "former", "former-host", "one", "other", "two"]);
  assert.deepEqual(seen.taken, [["alike", "other"], ["alike", "dev", "one", "other", "two"]]);
});

test("an answer that comes late brings nothing back: neither the former session over an import nor a website that was taken out", { skip }, () => {
  assert.equal(seen.error, undefined);
  assert.deepEqual(seen.imported, ["sid=two"], "the sign-in of before went over the imported one");
  assert.deepEqual(seen.under, { "/slow-outlives": "two", "/slow-page": "two", "/slow-worker": "two" }, "nothing was under way with the sign-in: the next lines prove nothing");
  assert.deepEqual([seen.takenOut, seen.empty], [true, []]);
  assert.deepEqual(seen.since.cookies, ["visitor=1"], "the sign-in is back, or the website can set no cookie any more");
});

test("a website that writes its cookies anew is cleared again, and told as not gone when that does not end", async () => {
  let cleared = 0, comes = 0;
  const ses = { webRequest: { onSendHeaders() {}, onHeadersReceived() {}, onCompleted() {}, onErrorOccurred() {} }, async clearData() { cleared++; }, cookies: { get: async () => (comes-- > 0 ? [{ name: "sid" }] : []), async flushStore() {} } };
  const jar = nativeCookies({ session: { fromPartition: () => ses }, webContents: { getAllWebContents: () => [] } });
  const took = async (n) => { cleared = 0; comes = n; return [await jar.take(["proj:p1"], "example.com"), cleared]; };
  assert.deepEqual([await took(0), await took(1), await took(99)], [[true, 1], [true, 2], [false, 3]]);
});

test("what shows a website that was taken out loads anew, and nothing else does", { skip }, () => {
  assert.deepEqual([seen.since.page, seen.since.frame, seen.since.embed], [["one", null], 2, 1]);
});

test("the remembered tabs of a place wait for the comparison, give way to the person, and load in the end without one", { skip }, () => {
  assert.deepEqual(seen.waits, [true, [], [null]], "the tab went out with the sign-in that was to be taken away");
  assert.equal(seen.left, 0, "the remembered page came over the one the person went to");
  assert.equal(seen.silent, 0);
});
