// The sheet of the sign-in card (electron/server/vault/wire.js) and its fixture for web and iOS.
//
// Sabotages seen red: (1) a field added to cardOf; a card edited in cases.json. (2) `signing_in` taken out of the cases.
// (3) `requestId` kept on a card that is over; actions left on `signing_in`. (4) a status missing in STATUSES. (5) a story whose
// cards keep the FIRST content of an id.
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

import { ACTIONS, CARD_FIELDS, CARD_STATES, CLIENT_ROUTES, FIELDS, LOGIN_ROLE, LOGIN_SUBTYPE, OUTCOMES_OPEN, PAGE_STATUSES, PURPOSES, STATUSES, isOver, stateOf } from "../electron/server/vault/wire.js";
import { OPENING_MS, OUTCOME_KEEP_MS, VALUE_MAX } from "../electron/server/vault/requests.js";
import * as gateway from "../../gateway/vault-contract.js";
import { content } from "./fixtures/login-wire/write.mjs";

const fixture = JSON.parse(fs.readFileSync(new URL("./fixtures/login-wire/cases.json", import.meta.url), "utf8"));
const made = JSON.parse(JSON.stringify(content())); // what the sheet makes NOW: the rules below hold for it, whatever the file says
const cards = [...made.cases.map((c) => c.card), ...made.stories.flatMap((s) => s.events.map((e) => e.card))];

test("(1) the fixture is what the sheet makes, and every card has exactly the fields of the sheet", () => {
  assert.deepEqual(fixture, made, "run node server/backend/test/fixtures/login-wire/write.mjs");
  for (const card of cards) assert.deepEqual(Object.keys(card), [...CARD_FIELDS]);
});

test("(2) every state and every status has a case", () => {
  assert.deepEqual([...new Set(fixture.cases.map((c) => c.card.state))].sort(), [...CARD_STATES].sort());
  assert.deepEqual([...new Set(fixture.cases.map((c) => c.card.status).filter(Boolean))].sort(), [...STATUSES].sort());
  // Only pairs the backend can write: each one comes out of `stateOf` for some row.
  const rows = [...["signed_in", "declined", "taken_over", "withdrawn"].map((ended) => ({ state: "ended", ended })), { state: "filling" }, { state: "waiting" }]
    .flatMap((r) => PURPOSES.flatMap((purpose) => [null, ...STATUSES].map((status) => ({ ...r, purpose, status: r.ended === "signed_in" ? "signed_in" : status }))))
    .filter((r) => r.ended || r.status !== "signed_in"); // that one ends a request
  const possible = new Set(rows.map((r) => `${stateOf(r)} ${r.purpose} ${r.status}`));
  assert.deepEqual([...fixture.cases.map((c) => c.card), ...fixture.stories.flatMap((s) => s.cards)].map((c) => `${c.state} ${c.purpose} ${c.status}`).filter((p) => !possible.has(p)), []);
  assert.deepEqual([possible.has("result login other_site"), possible.has("waiting login other_site")], [false, true]);
});

test("(3) a card that is over names no request and offers nothing; an open one does, except while the form is filled in", () => {
  for (const card of cards) {
    assert.equal(card.open, !isOver(card.state, card.status), card.state);
    assert.equal(card.requestId === null, !card.open, `${card.state}/${card.status}`);
    assert.equal(card.endedAt === null, card.open);
    // "Done" and "Start anew" exclude each other: in a locked browser nobody can have signed in by hand.
    const last = card.actions.includes("anew") ? "anew" : "done";
    assert.deepEqual(card.actions, card.open && card.state !== "signing_in" ? ["confirm", "decline", last] : []);
    if (last === "anew") assert.equal(card.state, "needs_code");
    assert.ok(PURPOSES.includes(card.purpose) && card.fields.every((f) => FIELDS.includes(f)));
  }
  assert.deepEqual([...new Set(cards.flatMap((c) => c.actions))].sort(), [...ACTIONS].sort(), "every action has a case");
  assert.ok(isOver("result", "signed_in") && !isOver("result", "rejected"));
});

test("(4) the lists and the ways to the vault are the gateway's", () => {
  assert.deepEqual([...STATUSES], [...gateway.OUTCOMES]);
  assert.deepEqual([...PAGE_STATUSES], [...gateway.NO_FORM_STATUSES]);
  assert.deepEqual([...OUTCOMES_OPEN], [...gateway.OUTCOMES_OPEN]);
  assert.deepEqual([...PURPOSES], [...gateway.PURPOSES]);
  // The numbers the backend has of its own: a key outlives the approval it is for, an outcome is there as long as it is asked for, and what a vault takes goes into the form.
  assert.ok(OPENING_MS > gateway.LIMITS.grantMs, `${OPENING_MS}`);
  assert.ok(OUTCOME_KEEP_MS >= gateway.LIMITS.outcomeHours * 3600_000, `${OUTCOME_KEEP_MS}`);
  assert.equal(VALUE_MAX, gateway.LIMITS.password);
  assert.deepEqual([...FIELDS], [...gateway.FILL_FIELDS]);
  const known = gateway.ROUTES.map((r) => `${r.method} ${r.path}`.replace(/:\w+/g, ":x"));
  for (const way of [CLIENT_ROUTES.open, CLIENT_ROUTES.decline]) assert.ok(known.includes(way.replace(/:\w+/g, ":x")), way);
});

test("(5) history and stream carry the same cards; the last one of an id is the one to show, at the place of the first", () => {
  for (const s of fixture.stories) {
    assert.deepEqual(s.rows.map((r) => JSON.parse(r.text)), s.events.map((e) => e.card), s.name);
    assert.ok(s.rows.every((r) => r.role === LOGIN_ROLE) && s.events.every((e) => e.type === "harness" && e.subtype === LOGIN_SUBTYPE));
    const shown = new Map();
    for (const e of s.events) shown.set(e.card.id, e.card);
    assert.deepEqual(s.cards, [...shown.values()], s.name);
  }
});
