// No test about sign-ins leaves a file in the Downloads folder of whoever runs it (no-downloads.mjs; for the browsers of agents: browser-gate-chromium.test.js).
//   (1) a page that turns into a download, by its headers or by a click on a link: Chromium gives it up, and the page stays
//   (2) every file under test/ about logins, imports, sign-ins and the vault that starts a real browser says so, each time it starts one
// Sabotages, each seen red: `behavior: "allow"` with a folder of its own ⇒ (1); noDownloads out of one of the files ⇒ (2).
//
// Run:  node --test --test-reporter=tap server/backend/test/no-downloads.test.js
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { startBench, waitFor } from "./signin-bench.mjs";
import { WWW } from "./signin-site.mjs";

const bench = await startBench();
test.after(() => bench.close());

test("(1) a download ends before there is a file", { skip: bench.site.there ? false : "Chromium missing" }, async () => {
  const { site } = bench, s = await bench.browser(), ended = [];
  s.cdp.onEvent((e) => { if (e.method === "Browser.downloadProgress" && e.params.state !== "inProgress") ended.push(e.params.state); });
  site.swap.set("www.example.com/file", (q, r) => { r.writeHead(200, { "content-type": "application/octet-stream", "content-disposition": "attachment; filename=placeholder.txt" }).end("placeholder"); });
  await bench.tabAt(s, `${WWW}/file`, { wait: false });
  await waitFor(() => ended.length === 1, "the first has ended");
  const page = await bench.tabAt(s, `${WWW}/form`);
  await s.cdp.send("Runtime.evaluate", { expression: `Object.assign(document.createElement("a"), { href: "data:application/octet-stream,placeholder", download: "placeholder.txt" }).click()` }, page.sessionId);
  await waitFor(() => ended.length === 2, "the second has ended");
  assert.deepEqual(ended, ["canceled", "canceled"]);
});

test("(2) every browser of a test about sign-ins says no to downloads", () => {
  const here = fileURLToPath(new URL(".", import.meta.url)), STARTS = /\b(?:ensureUserBrowser|openAgentBrowser|launchBrowser)\(|\/browser\/ensure`/g, silent = [];
  // Opens no page but an empty one, or shares a browser that has said it.
  const EXCEPT = { "chat-browser.test.js": "no page is opened", "vault-fill-connection.test.js": "goes to one page of the bench, a form" };
  let seen = 0;
  for (const name of fs.readdirSync(here).filter((n) => /^(?:chat-browser|human|logins?|signin|vault)[-.].*js$/.test(n))) {
    const text = fs.readFileSync(`${here}${name}`, "utf8").split("\n").filter((l) => !/^\s*\/\//.test(l)).join("\n"), starts = text.match(STARTS)?.length ?? 0;
    if (!starts) continue;
    seen++;
    if (!(name in EXCEPT) && (text.match(/\bnoDownloads\(/g)?.length ?? 0) < starts) silent.push(name);
  }
  assert.ok(seen > 6, `only ${seen} files start one`);
  assert.deepEqual(silent, []);
});
