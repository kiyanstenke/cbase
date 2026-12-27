// The logins at the streamed browser (web/src/lib/vault/{field,offer,suggest}.ts, components/vault/{BrowserLogins,FieldChip,FreshSheet,SaveOffer,SetAside}.tsx, the set-aside passwords of vault.ts),
// in the whole pane and against the real gateway.
//    (1) the chip stands at its field, whatever size the picture is drawn at, and inside of the pane; nothing for an event that is not in the agreed form
//    (2) one login names itself, several are chosen from, and the nearest place decides (server/gateway/vault-grants.js)
//    (3) silent without something that opens the vault, and in an app that has no window for it
//    (4) Tab leads to the chip and on to the next field, Esc closes it, and without one both belong to the page; whoever types a login by hand goes on to the next field with it, past the chip
//    (5) the login that was named on the chip is filled in with one question for the passkey; what came of it is said; several: the person chooses
//    (6) closing the sheet gives the browser back, "Cancel" over the picture as well; an agent's sign-in is neither cancelled nor given up, and is answered
//        only by a button in the sheet, under the agent's words and what its yes means
//    (7) a one-time code: the sheet comes by itself, and again from the button over the picture; closing it ends nothing
//    (8) a new password is set aside in the vault BEFORE it goes out; one that was refused leaves nothing behind; none for a field that takes less than 12 characters
//    (9) an offer to save: the password is fetched with the vault open, once, and a failed writing keeps it for the next try. A new login is allowed where it was typed; the former password of
//        a replaced one is set aside, the suggested one confirmed; the same password writes nothing; with several logins nobody guesses whose it is.
//        One that is allowed nowhere, for its workspace was deleted, gets a place with it, and the sheet says which
//   (10) "Never for this website" is kept by the gateway and silences the offer; "Not now" does not
//   (11) in the Mac app its window gets the ids and nothing else
//   (12) the suggested ones and the former one can be shown, copied, used and discarded, and a new key of the vault takes them along; whether a lost answer
//        meant yes is read from the list
// In every course no readable password goes out and none stands in the page. The password rule is the same in the three clients.
// Sabotages (in memory, each red): fixtures/browser-field-sabotages.mjs, run by two files beside this one.
//
// Run:  node --test web/test/browser-field.test.mjs
import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import * as desk from "../../client/vault/suggest.js";
import { list } from "./fixtures/browser-field-sabotages.mjs";
import * as W from "./fixtures/browser-field-works.mjs";
import { REPO, vaultLib } from "./fixtures/vault-lib.mjs";

const { M, drop } = await vaultLib();
after(drop);
for (const [name, work] of [["(1) the place of the chip", W.placed], ["(2) which login", W.named], ["(3) silent", W.without], ["(4) the keyboard", W.keyboard], ["(4) typed by hand", W.byHand], ["(5) at once", W.atOnce], ["(5) chosen", W.chosen],
  ["(6) given up", W.givenUp], ["(6) an agent waits for it", W.agents], ["an agent comes: what was taken out is said", W.taken], ["a note that was closed is there again the next time", W.saidAgain], ["(7) the code", W.oneTime], ["(8) a new password", W.fresh], ["(8) refused", W.freshRefused],
  ["(9) saved", W.saved], ["(9) replaced", W.replaced], ["(9) whose", W.asks], ["(9) the same", W.same], ["(9) allowed nowhere", W.nowhere], ["(9) a second try", W.lost], ["(10) never", W.never], ["(11) the app", W.inApp], ["(12) set aside", W.setAside], ["(12) an answer that was lost", W.unclear]]) test(name, () => work());

list.everyPart(test);
test("the chip and the pointer agree about the place", () => {
  const display = { w: 1440, h: 900, scale: 2 }, picture = { w: 720, h: 450 }, rect = { x: 300, y: 120, w: 200, h: 40 };
  const at = M.chipAt(rect, display, picture, { w: 900, h: 700 }, { w: 100, h: 30 });
  assert.deepEqual(at, { left: 150, top: 84 });
  assert.equal(M.chipAt({ ...rect, x: 1500 }, display, picture, { w: 900, h: 700 }, { w: 100, h: 30 }), null, "beyond the picture, although the pane goes on there");
});
test("a sign-in by hand has a sentence for every status, and none speaks of an agent or of “Done”", () => {
  const { STATUSES } = JSON.parse(JSON.stringify({ STATUSES: Object.keys(Object.fromEntries(fs.readFileSync(path.join(REPO, "server/gateway/vault-contract.js"), "utf8").match(/"(?:signed_in|rejected|captcha|second_step|page_changed|other_site|no_form|timeout|foreign_frame|ambiguous|unsupported|too_long|name_missing|certificate_warning|filled|unknown)"/g).map((s) => [JSON.parse(s), 1]))) }));
  assert.ok(STATUSES.length >= 15);
  const vague = M.humanResultText("never_heard", "login", (k) => k);
  for (const s of STATUSES) for (const purpose of ["login", "code", "new"]) {
    const said = M.humanResultText(s, purpose, (k) => k);
    if (s === "signed_in") assert.equal(said, null); else assert.ok(said && !/agent|Done/i.test(said) && (s === "unknown" || said !== vague), s);
  }
});
test("the rule of a suggested password is one in web, Mac app and iOS", () => {
  for (const [min, max] of [[1, 128], [1, 12], [30, 64], [1, 11], [129, 200], [8, 16]]) {
    const l = { min, max }, a = M.suggestPassword(l), b = desk.suggestPassword(l);
    assert.deepEqual([M.suggests(l), a?.length], [desk.suggests(l), b?.length], `${min} to ${max}`);
    for (const s of a ? [a, b] : []) assert.ok(/[a-z]/.test(s) && /[A-Z]/.test(s) && /\d/.test(s) && /-/.test(s) && !/[lIO01]/.test(s), s);
  }
  const web = fs.readFileSync(path.join(REPO, "web/src/lib/vault/suggest.ts"), "utf8"), swift = fs.readFileSync(path.join(REPO, "mobile/CbaseMobile/Models/PasswordSuggestion.swift"), "utf8"), mac = fs.readFileSync(path.join(REPO, "client/vault/suggest.js"), "utf8");
  const numbers = (s) => /LENGTH = \d+, LEAST = \d+, LONGEST = \d+/i.exec(s)?.[0].toUpperCase();
  const kinds = (s) => /kinds = (\[[^\]]+\])/i.exec(s)?.[1];
  for (const of of [numbers, kinds]) { assert.ok(of(web)); assert.equal(of(web), of(mac)); assert.equal(of(web), of(swift)); }
  for (const s of [web, mac, swift]) assert.ok(/% 7 === 6|% 7 == 6/.test(s)); // where the hyphens stand
});
