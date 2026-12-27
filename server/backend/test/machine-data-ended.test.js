// The data of a project's databases on their way to a connected machine when somebody has other plans meanwhile: the chat goes back, its project is deleted, a person
// cancels, Docker is switched off, another service is stopped. What is half there goes, and a lost or forgotten folder keeps nothing.
//
// SABOTAGE (each seen red; the names are those of the tests; "hangs" waits for what never comes)
//   machines/data.js       `endData` empty, or the signal not handed to `pour` → "a chat that goes back …" (hangs); a cancel not looked for while it runs → "a
//                          person can cancel …"; `settleData` without a word when it fails → "a Docker that is off …" (hangs)
//   machines/services.js   `beingFilled` not asked → "a database that is being filled …"; `altered` empty → "a Docker that is off …" (hangs); `dropped` without
//                          `endData` → "with its project …" (hangs)
//   store/machines.js      only copies whose services run are named → "with its project …" (hangs)
import assert from "node:assert/strict";
import test from "node:test";
import { operate } from "../electron/server/machines/channel.js";
import { chatLeft } from "../electron/server/machines/copies.js";
import * as store from "../electron/server/store.js";
import { waitForTruthy } from "./agent-harness.mjs";
import { ALL, MACHINE, PROJECT, ROWS, database, shop, withServices } from "./machine-services-bench.mjs";

const nothing = (b) => b.there.state().containers.length === 0 && Object.keys(b.there.state().volumes).length === 0;
/** A copy of the database that stands still in the middle. */
async function halfway(b, web, body = { mode: "simple" }) {
  await b.start(web, body);
  await b.asks();
  b.here.set({ dumpWaits: "dump" });
  assert.equal((await b.data({ services: ALL })).status, 202);
  await b.here.reached("dump");
  await waitForTruthy(() => database(b)?.half, "a part has arrived");
}

test("a chat that goes back in the middle ends the copying, and nothing of it stays", () => withServices(async (b) => {
  await halfway(b, shop(b));
  store.updateChat(b.chat.id, { instance: "" });
  chatLeft(b.copy.id);
  await waitForTruthy(() => nothing(b) && b.rows().length === 0, "container, volume, question and rows are gone");
}));

test("a database that is being filled belongs to no other service that runs meanwhile", () => withServices(async (b) => {
  const other = b.service({ name: "other", startCommand: "echo ready; sleep 1000" });
  await b.start(other);
  await waitForTruthy(async () => (await b.log(other)).includes("ready"), "it runs");
  await halfway(b, shop(b));
  const before = b.there.calls().filter((c) => c.args?.[0] === "ps").length;
  await waitForTruthy(() => b.there.calls().filter((c) => c.args?.[0] === "ps").length > before + 2, "it has looked at the containers");
  await b.stop(other);
  assert.deepEqual(b.there.state().containers.map((c) => [c.service, c.running]), [["db", true]]);
  b.here.open("dump");
  await b.answered();
  assert.deepEqual(database(b).shop.rows, ROWS);
}));

test("with its project what is being copied goes too", () => withServices(async (b) => {
  await halfway(b, shop(b));
  store.deleteProject(b.ws.id, PROJECT);
  await waitForTruthy(() => nothing(b), "nothing of it is left");
}));

test("a person can cancel while it is being copied; then nothing was started and nothing stays", () => withServices(async (b) => {
  const web = shop(b);
  await halfway(b, web, { mode: "simple", chatId: b.chat.id });
  assert.equal((await b.data({ cancel: true })).status, 202);
  await b.answered();
  assert.ok(nothing(b));
  await waitForTruthy(async () => (await b.messages()).some((m) => /cancelled the copying of the data for the service "web"/.test(m.text || "")), "it is told");
  assert.deepEqual([(await b.state(web)).running, b.rows()], [false, []]);
}));

test("a Docker that is off at the next contact is said on the card, and half a database goes as soon as it runs again", () => withServices(async (b) => {
  const web = shop(b);
  await halfway(b, web);
  b.wire.cut();
  await b.restart();
  b.there.set({ off: true });
  b.here.set({ dumpWaits: null });
  b.here.open("dump");
  b.wire.mend();
  const q = await b.asks();
  assert.match(q.error, /Is the docker daemon running/);
  assert.ok(!nothing(b));
  await b.data({ cancel: true }); // also without the question
  await operate(MACHINE, "checks", {});
  b.there.set({ off: false });
  await operate(MACHINE, "checks", {});
  await waitForTruthy(() => nothing(b) && b.rows().length === 0, "it is cleared away");
  await b.start(web);
  assert.deepEqual((await b.asks()).services.map((s) => s.there), [false, false]);
}));
