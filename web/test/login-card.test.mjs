// The sign-in card in the chat (components/LoginCard.tsx, vault/LoginSheet.tsx, lib/login-card.ts, lib/vault/login-flow.ts).
//   (1) ALL cases and stories of the wire fixture (server/backend/test/fixtures/login-wire): from the rows, from the events, from both
//       mixed, from a window whose older page comes later, and over the event `row` the same cards stand in the same places
//   (2) every case shows its website, its sentence and exactly the buttons of its `actions`, in German too; nothing is claimed for a state
//       nobody knows yet
//   (3) an account of the vault: none chosen beforehand, the passkey asked for, the container reads exactly what the form asks for, the
//       vault is closed afterwards
//   (4) typed: offered for saving only once the website has taken it, saved where it was allowed; refused by the website: gone
//   (5) the one-time code: from the vault, and typed after a typed password, whose offer waits until the code went through
//   (6) an approval that ran out is opened anew without a word; if the page is another one by then, the person confirms again
//   (7) an unconfirmed delivery is followed at the gateway: arrived, surely not, or nobody knows; never sent twice by itself
//   (8) answered elsewhere, declined, done (also when it is over already), the jump to the browser of ITS agent
//   (21) the answer to an offer belongs to the login that was named: another one there by then is not touched
//  (22) no form to fill in, or somebody else at it: opening and declining say so, in the words of the card; nobody is said not to have answered
//  (23) a login without a user name: the container reads what there is, never an empty name; "refused" at an account is about what is asked for
//   (9) in the Mac app its window is asked for by name and request; no form in the page
//  (10) the whole chat: an open card before the loaded window stands above the field, exactly once; the chat's tab says that it waits
//  (11) the bell: a sign-in is a request until it is answered
//  (12) only what stands on the screen is sent: another request, website or user name in its place sends nothing and is said; while the new
//       page is measured, the old opening is dead. What was typed stays through all of it, through Escape and an ended session. Only the
//       success of this very sign-in offers to save, for the website of the form alone; "declined" waits for the container. What was typed for
//       one website goes to another one only after a yes to the sentence that names both
//  (13) a graph workflow and a subagent that wait for a sign-in say so; there is no second place to type one
//  (14) one question for the passkey is one confirmation: after a failed one the next asks again, and the vault is closed in between
//  (15) the chat is deleted on another device while somebody types: the sheet, the words and the cursor stay, and it says that it is over
//  (16) a list that is read later than the page: no form under the hands; an account that turns up is shown as long as nothing was typed
//  (17) the page is not closed without a word while a typed login waits to be saved; looking at the page can be given up; a stored login
//       used after a typed one ends the typed one
//  (18) somebody else signed in at this address meanwhile: the typed login is not offered to them
//  (19) the same user name for the same website, allowed somewhere else only: replaced or kept next to it, as the person says; never by itself
//  (20) a typed login that waits is gone after its time by the clock, also when the timer stood still while the machine slept
//  (24) the list names a passkey of this address that this browser does not have: after the question for it failed, the way to one of its own is there,
//       in the sheet and under the card
//  (25) the notice at the top right has the sign of the bell and leads to the chat with the card
//  (26) a step of a workflow that waits for a sign-in asks for no answer in the field of the chat; bar, tab and lists say what is waited for
// In (3) to (8) every request of the page is kept: no value stands in readable form in any, none at all goes to `/api/*` but the empty
// "Done"; and no attribute and no storage of the page holds one.
// The works stand in fixtures/login-card-works.mjs. Sabotages (in memory, each red): fixtures/login-card-sabotages.mjs, run by three files beside this one.
//
// Run:  node --test web/test/login-card.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { AROUND, cases } from "./fixtures/chat-bench.mjs";
import { everyPart } from "./fixtures/login-card-sabotages.mjs";
import {
  M, R1, R2, SITE, WIRE, answers, bell, cannot, cards, codes, declines, deletedMeanwhile, details, embedded, everyWay, firstVault, foreign, inTheApp, late, lateList, later, lists, missing, named, nameless, noQuestion, nowhere, older, oneEach, otherSuccess, outside, played, refused, refusedWhat, rowsOf, secondStep, sentences, shownOnly, slept, stored, swapped, toast, twoPlaces, typed, unclear, waiting, words,
} from "./fixtures/login-card-works.mjs";

test("(1) every case and every story: rows, events and any mixture show the same cards in the same places", () => everyWay(M));
test("(1) a change leaves the running reply alone, a new card closes it; what is no card shows nothing", () => {
  const waiting = WIRE.cases[0].card, text = (t) => ({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: t } } }), login = (card) => ({ ...WIRE.event, card });
  const b = played(M, [], [text("one"), login(waiting), text("two"), login({ ...waiting, state: "declined", open: false, requestId: null, actions: [], updatedAt: waiting.updatedAt + 1 }), text(" three")]);
  assert.deepEqual(b.map((x) => x.login?.state ?? x.blocks[0].text), ["one", "declined", "two three"]);
  assert.deepEqual(M.buildBubbles([...rowsOf("x"), { id: 2, chatId: "chat-1", role: "login", text: "{broken", ts: 2 }]), []);
  assert.equal(M.readLoginCard({ id: "c" }), null);
});
test("(1) the chat waits for a person as long as the card has something to press", () => {
  for (const c of WIRE.cases) assert.equal(M.waitingForHuman(M.buildBubbles(rowsOf(c.card))), c.card.actions.length > 0, c.name);
  assert.deepEqual([M.choiceForAgent("c1", null), M.choiceForAgent("c1", "a7")], ["own", "profile:chat-c1-agent-a7"]);
});
test("(2) every case: website, sentence, whose words, and exactly the buttons of its actions", () => sentences());
test("(3) an account of the vault: pressed, confirmed with the passkey, read by the container alone", () => stored());
test("(4) typed: offered only after the website took it, saved for the project, the vault closed again", () => typed());
test("(4) typed: refused by the website or not to be saved, it is gone; a known user name gets the new password", () => refused());
test("(4) typed, and the website wants a second step: asked about", () => secondStep());
test("(12) what belongs to a result is a number or a host, or nothing", () => details(M));
test("(4) typed without a vault: set-up comes first, then it is saved", () => firstVault());
test("(5) the one-time code: typed or from the vault; a typed password waits for it", () => codes());
test("(6) an approval that ran out is opened anew; another page is confirmed again", () => late());
test("(7) an unconfirmed delivery is followed at the gateway and never sent twice", () => unclear());
test("(8) answered elsewhere, declined, done and the jump to the browser of its agent", () => answers());
test("(8) another website than the card says, no encryption, an opening that fails: each is said", () => older());
test("(12) another request, Escape, an ended session: nothing is sent unseen and nothing typed is lost", () => shownOnly());
test("(12) another user name behind the row that was pressed: nothing is sent", () => swapped());
test("(12) what the gateway opens is held against the rule for fields", () => {
  const ok = { grant: { id: "g", nonce: "n" }, request: { requestId: R1, purpose: "login", origin: SITE, topOrigin: SITE, workspaceId: null, projectId: null, fields: ["username", "password"], publicKey: "k" }, candidates: [] };
  const opened = (more) => M.normOpened({ ...ok, request: { ...ok.request, ...more } }, R1);
  assert.deepEqual(opened({}).request.fields, ["username", "password"]);
  for (const more of [{ fields: ["password", "password"] }, { fields: ["password", "code"] }, { fields: ["code"] }, { fields: [] }, { fields: ["password", "pin"] }, { purpose: "code" }, { purpose: "code", fields: ["code", "code"] }, { purpose: "other" },
    { requestId: R2 }, { origin: "shop.example.com" }, { origin: `${SITE}/` }, { topOrigin: "javascript:1" }, { publicKey: 7 },
    { fields: ["new-password"] }, { purpose: "human", fields: ["username", "new-password"] }, { limits: { min: 8, max: 64 } }, ...[{ min: 9, max: 8 }, { min: 0, max: 8 }, { min: 8, max: 5000 }, "8"].map((limits) => ({ purpose: "human", fields: ["new-password"], limits }))]) assert.throws(() => opened(more), /Not an answer/, JSON.stringify(more));
  const fresh = (limits) => opened({ purpose: "human", fields: ["new-password"], limits }).request.limits;
  assert.deepEqual([fresh({ min: 8, max: 64 }), fresh(null), fresh(undefined), opened({}).request.limits], [{ min: 8, max: 64 }, null, null, null]);
});
test("(12) a card is drawn only with real websites, and an agent's words cannot turn the text around", () => {
  const c = WIRE.cases[0].card;
  for (const origin of ["shop.example.com", "https://shop.example.com/login", "https://shop.example.com@evil.example", 7]) assert.equal(M.readLoginCard({ ...c, origin }), null, String(origin));
  assert.equal(M.readLoginCard({ ...c, site: "bank.example.com" }).site, "shop.example.com", "the website is the origin's");
  words(M);
});
test("(12) only the success of this very sign-in counts for what was typed", () => otherSuccess());
test("(12) a login typed into an embedded form is saved for the website of the form alone", () => embedded());
test("(12) \"declined\" stands there only when it is", () => declines());
test("(14) every confirmation has its own question for the passkey", () => oneEach());
test("(16) a list that comes later than the page", () => later());
test("(17) a typed login that waits: not lost by a reload, over with the next sign-in", () => waiting());
test("(18) a typed login is not offered to the next account", () => foreign());
test("(19) the same name allowed somewhere else is asked about, not replaced", () => twoPlaces());
test("(19) the same user name, allowed nowhere since its workspace was deleted: the question names the place it gets", () => nowhere());
test("(21) an answer belongs to the login that was named, and an offer to what was typed last", () => named());
test("(20) a typed login is gone after its time, by the clock", () => slept());
test("(15) a chat deleted while somebody types a login into its sheet", () => deletedMeanwhile());
test("(13) a workflow step and a subagent that wait for a sign-in say so", () => lists());
test("(22) no form there, or somebody else at it: the reason, not \"did not answer\"", () => cannot());
test("(23) a login without a user name: what is empty is left out", () => nameless());
test("(23) a refused code says nothing against the password", () => refusedWhat());
test("(24) a passkey this browser does not have is no dead end", () => missing());
test("(25) the notice at the top right: the sign of the bell, and its chat", () => toast());
test("(26) a step that waits for a sign-in asks nothing in the field", () => noQuestion());
test("(9) in the Mac app its own window confirms", () => inTheApp());
cases(test, assert, {
  "(10) an open sign-in before the loaded window stands above the field, once": [outside, { "components/chat/ChatStage.tsx": [["openLogins.filter((c) => !bubbles.some((b) => b.login?.id === c.id))", "openLogins"]] }],
  "(10) a list that is older than an event is asked for again": [lateList, { [AROUND]: [["loginEvents.current++; ", ""]] }],
});
test("(11) the bell: a sign-in asks until it is answered, and leads to its chat", () => bell());

everyPart(test);
