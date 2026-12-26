// One piece of work, spread over several chats: whose no, whose place among the open sign-ins and whose call to the phone it is
// (vault/origin.js), and what a second call is told when the first one was answered meanwhile. Bench: login-agents.mjs.
//   (1) a no holds for the chat that sent the work, for the one it was sent to and for another one it is sent to afterwards
//   (2) seven chats at once: five ask, and one no ends them all
//   (3) what changes nothing: a side note into a running turn, a message of the chat's own subagent, the report of its child
//   (4) a person who begins a turn makes it the chat's own work again; what was asked before stays with the old one
//   (5) handed on twice, there and back; a chat that is gone
//   (6) answered with "Done" or with a value while the page is measured for a second call: that answer, and no second card
//
// Sabotages, each seen red: the origin not noted, a decline looked up in the family only ⇒ (1); the cap by chat, a no that ends the family's
// requests only ⇒ (2); a pick-up in the middle of a turn read as its begin ⇒ (3); every turn without a sender outside makes a new origin ⇒ (3b);
// a person's turn keeps the old one, the origin of a request read from its chat ⇒ (4); the sender noted instead of its origin ⇒ (5); the second
// call without a look at how the first one ended ⇒ (6).
import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";
import * as store from "../electron/server/store.js";
import { buildMessage } from "../electron/server/runs/message-marker.js";
import { originAtTurn, workOrigin } from "../electron/server/vault/origin.js";
import { json } from "./agent-harness.mjs";
import { AGENT, DO, LOGIN, bench } from "./login-agents.mjs";

const newChat = (b) => json(`${b.base}/api/chats`, { method: "POST", body: JSON.stringify({ workspaceId: b.ws.id, permissionMode: "bypassPermissions", provider: "claude", model: b.chat.model }) });
const SEND = (tag, to, ...ops) => ({ w: "cbase_agent_send", tag, args: { to, message: ops.length ? DO(...ops) : "by the way, the readme has moved" } });
const status = async (b, tag) => JSON.parse(await b.result(tag)).status;
const openIn = (b, chat) => b.waitForTruthy(() => store.openLogins(chat.id)[0], "open");

test("(1) a no holds for the sender, the one it was sent to and the next one", () => bench(async (b) => {
  const [one, two] = [await newChat(b), await newChat(b)];
  await b.say(`go ${DO(SEND("s1", `chat:${one.id}`, LOGIN("in-one")), { gate: "g" }, SEND("s2", `chat:${two.id}`, LOGIN("in-two")), LOGIN("in-main"))}`);
  assert.equal(await status(b, "in-one"), "waiting");
  await b.hold.reached("g");
  await b.gate.decline((await openIn(b, one)).id);
  b.hold.open("g");
  assert.deepEqual([await status(b, "in-two"), await status(b, "in-main")], ["declined", "declined"]);
  await b.turnsOver();
}));

test("(2) seven chats at once: five ask, and one no ends them all", () => bench(async (b) => {
  const chats = [];
  for (let i = 0; i < 7; i++) chats.push(await newChat(b));
  await b.say(`go ${DO(...chats.map((c, i) => SEND(`s${i}`, `chat:${c.id}`, LOGIN(`m${i}`))))}`);
  const said = [];
  for (let i = 0; i < 7; i++) said.push(await status(b, `m${i}`));
  assert.deepEqual(said.sort(), ["too_many", "too_many", ...Array(5).fill("waiting")]);
  await b.turnsOver();
  await b.gate.decline(store.openLogins()[0].id);
  assert.equal(store.openLogins().length, 0);
  await b.turnsOver();
}));

test("(3) a side note, the chat's own subagent and its child change nothing", () => bench(async (b) => {
  // A chat a person began gets a note from the one that is told no: it may still ask for its own work.
  const noted = await newChat(b);
  await b.say(`fetch the invoice ${DO({ gate: "noted" }, LOGIN("own"))}`, noted.id);
  await b.hold.reached("noted");
  await b.say(`go ${DO(LOGIN("first"), { gate: "main" }, SEND("note", `chat:${noted.id}`))}`);
  const row = await b.open();
  await b.hold.reached("main");
  await b.gate.decline(row.id);
  b.hold.open("main");
  await b.result("note");
  b.hold.open("noted");
  assert.equal(await status(b, "own"), "waiting");
  await b.turnsOver();
}));

test("(3b) a turn begun by the chat's own subagent still works for the sender", () => bench(async (b) => {
  const other = await newChat(b);
  await b.say(`go ${DO(LOGIN("first"), { gate: "main" }, SEND("sent", `chat:${other.id}`, AGENT("h", [{ gate: "sub" }, SEND("up", "main", LOGIN("again"))])))}`);
  const row = await b.open();
  await b.hold.reached("main");
  await b.gate.decline(row.id);
  b.hold.open("main");
  await b.hold.reached("sub");
  await b.turnsOver();
  assert.equal(workOrigin(other.id), b.chat.id);
  b.hold.open("sub");
  assert.equal(await status(b, "again"), "declined");
  await b.turnsOver();

  // Its child reports, and is not told anything new by that either; the child itself works for the same origin.
  const kid = store.createChat({ ...store.getChat(other.id), id: crypto.randomUUID(), parentChatId: other.id });
  const from = (chat) => ({ cause: "message", text: buildMessage({ from: "a chat", address: `chat:${chat.id}`, text: "done" }) });
  assert.equal(workOrigin(kid.id), b.chat.id);
  originAtTurn({ chatId: other.id, event: "begins", inputs: [from(kid)] });
  originAtTurn({ chatId: kid.id, event: "begins", inputs: [from(other)] });
  assert.deepEqual([workOrigin(other.id), store.loginOrigin(kid.id)], [b.chat.id, null]);
}));

test("(4) a person makes a new origin, what was asked before keeps the old one", () => bench(async (b) => {
  const other = await newChat(b);
  await b.say(`go ${DO(SEND("sent", `chat:${other.id}`, LOGIN("passed")))}`);
  const row = await openIn(b, other);
  await b.turnsOver();
  assert.deepEqual([row.workOrigin, workOrigin(other.id)], [b.chat.id, b.chat.id]);
  await b.say("what is this about?", other.id);
  await b.turnsOver();
  assert.deepEqual([workOrigin(other.id), store.loginRequest(row.id).workOrigin], [other.id, b.chat.id]);
  await b.say(`and you ${DO(LOGIN("main"))}`);
  assert.equal(await status(b, "main"), "waiting");
  const main = store.openLogins(b.chat.id)[0];
  await b.gate.decline(row.id);
  assert.equal(store.loginRequest(main.id).ended, "declined", "asked for the same work");
  await b.turnsOver();
}));

test("(5) handed on twice, there and back; a chat that is gone", () => bench(async (b) => {
  const [one, two] = [await newChat(b), await newChat(b)];
  await b.say(`go ${DO(SEND("s1", `chat:${one.id}`, SEND("s2", `chat:${two.id}`, SEND("s3", `chat:${one.id}`, LOGIN("back")), LOGIN("two"))))}`);
  assert.deepEqual([await status(b, "two"), await status(b, "back")], ["waiting", "waiting"]);
  await b.turnsOver();
  assert.deepEqual([one, two, b.chat].map((c) => workOrigin(c.id)), Array(3).fill(b.chat.id));
  await b.gate.decline((await openIn(b, two)).id);
  assert.equal(store.openLogins().length, 0);
  await b.turnsOver();
  await fetch(`${b.base}/api/chats/${one.id}`, { method: "DELETE", headers: { connection: "close" } });
  assert.deepEqual([store.getChat(one.id) ?? null, store.loginOrigin(one.id), workOrigin(two.id)], [null, null, b.chat.id]);
}));

for (const who of ["main", "sub"]) for (const how of ["done", "value"]) test(`(6) answered while the page is measured again: ${who}, ${how}`, () => bench(async (b) => {
  if (who === "sub") await b.say(DO(AGENT("a", [LOGIN("one"), { gate: "g" }, LOGIN("two")])));
  else await b.say(DO(LOGIN("one"), { gate: "g" }, LOGIN("two")));
  const row = await b.open();
  await b.hold.reached("g");
  const seen = b.half.seen;
  let go, hit;
  const reached = new Promise((r) => { hit = r; });
  b.half.seen = (t) => { b.half.seen = seen; hit(); return new Promise((r) => { go = () => r(seen(t)); }); };
  b.hold.open("g");
  await reached;
  if (how === "done") await fetch(`${b.base}/api/chats/${b.chat.id}/logins/${row.signIn}/done`, { method: "POST", headers: { connection: "close" } });
  else await b.gate.approve(row.id);
  const ended = await b.ended(row.id);
  go();
  assert.deepEqual([ended, await status(b, "two")], how === "done" ? ["taken_over", "taken_over"] : ["signed_in", "signed_in"]);
  await b.waitForIdle();
  assert.equal(store.openLogins(b.chat.id).length, 0, "nobody is asked again");
  assert.ok((await b.agents()).every((a) => a.status !== "parked"));
}));
