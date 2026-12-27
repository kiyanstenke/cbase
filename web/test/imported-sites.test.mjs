// "Imported websites" below the logins of a workspace or a project (web/src/components/vault/ImportedSites.tsx, lib/api/logins.ts), MOUNTED with the page around it against the REAL gateway; the container's
// routes answer by the contract (server/backend/electron/server/logins/routes.js, whose fields server/backend/test/logins-import.test.js holds).
//
// The promises and what breaks them (each sabotage runs in memory in imported-sites-sabotages.test.mjs):
//  (1) website, browser and profile, Mac and day of every row; the list needs no vault. Sabotage: the section only beside a vault.
//  (2) unread is not empty: a refusal says so and can be tried again; a server without the route shows no section at all. Sabotages: a failed reading, or an answer without a list, as an empty one; the 404 without a code as a failure.
//  (3) "Remove" asks first, with the advice to sign out there as well; the place and the website go to the server, the list is read anew, and the app is told that something went, not what.
//      Sabotages: no question; the advice out; `importsChanged` out.
//  (4) in the Mac app "Import…" opens its window with this place, "Refresh" with this website; an app without that page, or a browser, shows neither. Sabotages: `hasShellVault` for `shellVaultHas`; `site` out.
//  (5) an answer for the former place never lands under the next one. Sabotage: its `key` out.
import assert from "node:assert/strict";
import test from "node:test";
import { inApp, listed, LIST, noList, noVault, older, olderApp, page, removes, sites, slow, unread } from "./fixtures/imported-sites-works.mjs";

test("(1) what was imported here, from where and when", () => listed());
test("(1) without a vault the list stands there all the same", () => noVault());
test("(2) a list that cannot be read is not empty", () => unread());
test("(2) an answer without a list is not empty either", () => noList());
test("(2) a server without the route shows no section", () => older());
test("(3) taking one out: the question, the advice, and the word to the app", () => removes());
test("(3) a refusal stays in the question", () => page(async ({ b, v }) => {
  await b.until(() => sites(b).length === 2, "the rows");
  b.on("DELETE", LIST, () => ({ status: 503, json: { code: "STOCK", error: "The sign-ins cannot be opened" } }));
  await v.press("Remove", b.doc.querySelector('[data-imported-site="example.com"]'));
  await v.submit();
  await v.see("The kept sign-ins cannot be opened right now.");
  assert.equal(sites(b).length, 2);
}));
test("(4) in the Mac app: its window for this place and for this website", () => inApp());
test("(4) an app without that page: nothing to import with", () => olderApp());
test("(5) the list of a place never stands under another one", () => slow());
