// The server is killed on the way back when the copy has the state of here already (machines/away.js), and right before it binds the chats there: what they have to hear is written down before
// the first one is bound (`back`). The steps before that: machine-away-killed.test.js.
//
// SABOTAGE of machines/away.js (seen red): awayAgain without arriveThere → "… before it binds the chats …"
import assert from "node:assert/strict";
import test from "node:test";
import { waitForTruthy } from "./agent-harness.mjs";
import { NEVER, hints, killedWhen, withServer } from "./machine-away-server-bench.mjs";
import { git } from "./machine-code-bench.mjs";

test("the server is killed on the way back when the copy stands at the state of here: the next one brings it to its end, once, and nothing is taken for the work of somebody else",
  () => killedWhen("the copy stands at the state of here", (b, oid) => git(b.there, "rev-parse", "HEAD") === oid));

test("the server is killed right before it binds the chats: the next one binds them, and they hear what was written down, once", () => withServer(async (b) => {
  b.wire.cut();
  await b.crash({ env: NEVER });
  await waitForTruthy(() => b.at() === null && !Object.keys(b.row().about.away.owed).length, "it is on the server");
  await b.server.reached(1);
  b.server.open(1);
  await b.over();
  const { about } = b.row();
  b.change("UPDATE machine_copies SET about = ? WHERE id = ?", JSON.stringify({ ...about, away: { ...about.away, state: "back", kept: [{ repo: "", branch: "cbase/unfetched-x", open: true, seen: false }],
    back: { chats: [b.chatId], sent: true, stayed: [], names: [{ file: ".env" }], unseen: false, here: "" } } }), b.id);
  await b.crash({ env: NEVER });
  await waitForTruthy(() => b.at() === b.instance && !b.row().about.away, "it is bound");
  assert.deepEqual([hints(b, /daneben: cbase\/unfetched-x/), hints(b, /nicht mitgekommen: \.env/)], [1, 1]);
  b.wire.mend();
  await b.say("Go on");
  await b.reached(2);
  assert.ok(b.orders()[1].text.includes("cbase/unfetched-x") && b.orders()[1].text.includes(".env"), b.orders()[1].text);
  b.open(2);
  await b.over();
}));
