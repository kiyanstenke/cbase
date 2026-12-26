// What a person typed is never lost, and what the server says is no reason to trust it: the page of the logins (fixtures/vault-ui.mjs)
// against the real gateway.
//   (1) the vault closes by its clock while a login is being changed: the form stays with everything and is saved after opening again; an
//       untouched one goes with the vault. Escape asks before it throws something away
//   (2) the session ends: signing in again over the form, then the same save goes on; "Not now" leaves the form
//   (3) the vault is deleted elsewhere: the page changes, the form stays and says why
//   (4) lost answers: to an edit and to a deletion the state is read first, and what is done counts as done
//   (5) a refusal that says "outdated" brings the new state, for deleting and for the standing permission as well
//   (6) the server claims a standing permission: no readable password goes out for that; the form says so, and only the person's own switch
//       sends one. A permission that was switched on here goes along with a change
//   (7) answers of a wrong form are an error with a sentence and are not drawn: websites, texts, kinds, numbers
//   (8) the list stands there although the names of the workspaces never come; a suggested password has no "Copy"
//   (9) changed here and on another device: put together per field, and only a field both have changed is asked about, by its name
//   (10) one's own change whose answer was lost, found again later, is no change of somebody else
//   (11) after closing, the form holds nothing of the vault any more: no stored password, note or code — only what the person typed
//   (12) the one-time code of a standing permission is this browser's knowledge as well, not the server's word
//   (13) a passkey confirmed after the page was left opens nothing; two minutes are over by the clock, also after sleep
//   (14) somebody else signed in in another tab: nothing of the one is left on the screen, nothing is stored with the other
//   (15) a step that only reads can be left, and its late answer counts for nothing; one that writes gives up in the end
//   (16) a vault that is gone is not the server that is forgotten; an ended session offers signing in where the list failed; only the gateway
//        can say that it ended; the search; no clipboard, no "Copy"; an export asks again
//   (17) deleting the account says in words why it failed
//   (18) typed and put back is no change, a website field that stayed empty neither: the other device's value stands
//   (19) a save that failed, then the clock: opened again the form is read again and can be saved
//   (20) another key for the vault, made elsewhere under the open form: a passkey of this address is offered, the values are read from the list, and
//        what the other device changed meanwhile is put together or asked about
//   (20b) the passkey of this address is in another browser: after the question for it failed, the form leads to one of its own
//   (21) a standing permission that another device switched on and that ends with the save is told, also when only the code falls out of it or the
//        answer to the change that ended it was lost
//   (22) a permission switched off on another device stays off, whatever is saved here, and no readable password leaves; changed on both, it is asked about
//   (23) places taken away on another device stay away
//   (24) a standing permission is for websites over https: the switch is shut where none is, names the ones that keep asking where some are, and no
//        readable password leaves for one that could never be used; beside it stands who can get at the password
//   (25) a refused code is not called a refused password: in the list, at the login, in the log
// The works stand in fixtures/vault-kept-works.mjs. Sabotages (in memory, each red): fixtures/vault-kept-sabotages.mjs, run by four files beside this one.
//
// Run:  node --test web/test/vault-kept.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { vaultPage as world } from "./fixtures/vault-ui.mjs";
import { everyPart } from "./fixtures/vault-kept-sabotages.mjs";
import {
  clock, session, gone, lost, outdated, claims, forms, slow, together, again, closed, covered, late, other, leaves, understood, account, putBack, reopened, newKey, lacking, ended, codeOut, lostEnd, revoked, bothSwitched, fewer, staleList, overHttp, refusedCode, M,
} from "./fixtures/vault-kept-works.mjs";

test("(1) the clock of the vault takes no typed word", () => clock());
test("(2) an ended session: signed in over the form, saved, nothing typed twice", () => session());
test("(3) a vault deleted elsewhere leaves the form with what was typed", () => gone());
test("(4) a lost answer: what is done counts as done", () => lost());
test("(5) an outdated picture is replaced, whatever step found it out", () => outdated());
test("(6) a standing permission the server claims sends nothing; one's own goes along", () => claims());
test("(7) an answer of a wrong form is an error with a sentence", () => forms(M));
test("(8) the container sleeps: the list, and a change, do without the names of the workspaces", async () => {
  const w = await world();
  try { w.b.on("GET", /^\/api\/workspaces$/, () => new Promise(() => {})); w.b.render(null); await w.b.settle(); w.b.render(w.b.h(w.b.M.GatewayGate, null, w.b.h(w.b.M.VaultSettings))); await w.b.until(() => w.b.doc.querySelector("[data-vault-entry]"), "the list without the container"); } finally { await w.end(); }
  await slow();
});
test("(8) a suggested password has no \"Copy\"", async () => {
  const w = await world();
  try {
    await w.v.press("Change password…");
    await w.v.press("[data-vault-suggest]");
    await w.v.see("Write it down");
    assert.ok(![...w.sheet().querySelectorAll("button")].some((x) => /copy/i.test(x.textContent)));
  } finally { await w.end(); }
});
test("(9) changes of two devices are put together; asked is only about what both changed", () => together());
test("(10) one's own change is recognised when the line is back", () => again());
test("(11) a closed vault leaves nothing of itself in the form", () => closed());
test("(12) the secret of the code goes out only for a switch pressed here", () => covered());
test("(13) late is late: a passkey after leaving, a hand after sleep", () => late());
test("(14) another account in another tab: nothing shown, nothing stored", () => other());
test("(15) reading can be left, writing comes to an end", () => leaves());
test("(16) gone, ended, searched, copied, exported", () => understood());
test("(17) deleting the account fails in words", () => account());
test("(18) typed and put back is no change", () => putBack());
test("(19) a failed save and then the clock: nothing is stuck", () => reopened());
test("(20) another key under the open form", () => newKey());
test("(20b) a passkey this browser does not have", () => lacking());
test("(21) a permission that ended with the save is told", () => ended());
test("(21) only the code fell out of it", () => codeOut());
test("(21) it ended with a change whose answer was lost", () => lostEnd());
test("(22) switched off on another device, it stays off", () => revoked());
test("(22) changed here and there: asked", () => bothSwitched());
test("(23) places taken away on another device stay away", () => fewer());
test("(23) also when the list here has them already", () => staleList());
test("(24) a standing permission over http is shut, and nothing readable goes out for one", () => overHttp());
test("(25) what the website refused is named", () => refusedCode());

everyPart(test);
