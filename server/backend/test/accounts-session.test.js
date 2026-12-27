// A session led under another account (runs/account-session.js): where the provider refuses it, the turn begins once more at once, without the session,
// with the conversation as text. Real server; the fakes refuse as the real CLIs were measured (chat-tree-harness.mjs `reject`).
//   (1) the first refusal after another account was chosen is enough, in the chat: same turn, history as text, one line, one message of the person,
//       and from then on the new session is this account's
//   (2) the same in a subagent that is written to again
//   (3) under the same account today's rule holds: the first refusal keeps the session; and once it has answered under the new account, likewise
//   (4) a wording nobody knows proves nothing, an overload neither; the two sentences the CLIs have for exactly this do
//
// Counter-tests, each seen red:
//   account-session.js refusedElsewhere: always false                                       => (1), (2), (4)
//   account-session.js: the account not compared (every first refusal)                      => (3)
//   turn-session.js answered: the account not noted                                         => (3), second half
//   account-session.js: `stated` not asked / SAID left out                                  => (4)
//   agent-runtime.js: sessionOfAnother left out                                             => (2)
//   turn-session.js missing: the error of the CLI left as an answer                         => (1) claude
process.env.CBASE_SWEEP_MS = String(24 * 3_600_000);

import assert from "node:assert/strict";
import test from "node:test";

import { elsewhereText } from "../electron/server/runs/account-session.js";
import * as store from "../electron/server/store.js";
import { db } from "../electron/server/store/db.js";
import { agent, withAccounts } from "./accounts-harness.mjs";
import { MODEL, plan } from "./chat-tree-harness.mjs";

const REFUSED = { claude: "API Error: 400 messages.1.content.0: Invalid `signature` in `thinking` block", codex: "unexpected status 400 Bad Request: invalid_request_error: encrypted content could not be verified" };
const say = (word) => [["say", word]];
const count = (text, part) => text.split(part).length - 1;
const texts = (id, role) => store.listMessages(id).filter((m) => m.role === role).map((m) => m.text);
const elsewhere = (id, account) => texts(id, "hint").filter((t) => t === elsewhereText(account)).length;

const scene = (fn) => withAccounts(async (ctx) => {
  const send = async (id, words, steps) => {
    const n = ctx.turns().length;
    await ctx.call("POST", `/api/chats/${id}/message`, { text: `${words} ${plan(steps)}` });
    await ctx.waitForQuiet();
    return ctx.turns().slice(n).filter((t) => !t.sub);
  };
  const opened = async (p) => {
    const chat = await ctx.chatAt(p);
    await send(chat.id, "OPENING", say("FIRST-ANSWER"));
    return { id: chat.id, session: store.getChat(chat.id).claudeSessionId };
  };
  await fn({ ...ctx, send, opened });
});

for (const p of ["claude", "codex"]) {
  test(`(1) ${p}: a session refused under the account chosen now goes on in the same turn, as text`, () => scene(async ({ further, choose, send, opened, atRequest, starts }) => {
    const work = further(p);
    const { id, session } = await opened(p);
    await choose(p, work);
    starts.length = 0;
    atRequest({ 1: [["reject", REFUSED[p]]] });
    const made = await send(id, "SECOND", say("SECOND-ANSWER"));
    assert.deepEqual(made.map((t) => t.resume), [session, null]);
    assert.deepEqual(starts.filter((s) => !s.once).map((s) => s.account), [work, work]);
    assert.deepEqual(["OPENING", "FIRST-ANSWER", "SECOND "].map((w) => count(made[1].text, w)), [1, 1, 1], made[1].text);
    assert.deepEqual(texts(id, "assistant"), ["FIRST-ANSWER", "SECOND-ANSWER"], "the error of the CLI is no answer");
    assert.equal(texts(id, "user").length, 2);
    assert.equal(elsewhere(id, work), 1);
    const fresh = store.getChat(id).claudeSessionId;
    assert.notEqual(fresh, session);
    assert.equal(store.sessionAccount(fresh), work);
    assert.deepEqual((await send(id, "THIRD", say("x"))).map((t) => t.resume), [fresh]);
  }));

  test(`(2) ${p}: a subagent written to again under another account`, () => scene(async ({ further, choose, send, agentRefused, turns, starts, chatAt, waitForQuiet }) => {
    const work = further(p);
    const lead = await chatAt(p === "claude" ? "codex" : "claude");
    await send(lead.id, "GO", [agent(MODEL[p], "First look."), ["say", "started"]]);
    await waitForQuiet();
    assert.equal(turns().filter((t) => t.sub && t.p === p).length, 1);
    await choose(p, work);
    starts.length = 0;
    agentRefused(p, "Look again.", REFUSED[p]);
    await send(lead.id, "AGAIN", [["tool", "cbase_agent_send", { agentId: db.prepare("SELECT agent_id AS id FROM subagents WHERE chat_id = ?").get(lead.id).id, message: "Look again." }], ["say", "sent"]]);
    await waitForQuiet();
    const again = turns().filter((t) => t.p === p && t.text.includes("Look again."));
    assert.deepEqual(again.map((t) => Boolean(t.resume)), [true, false], JSON.stringify(again.map((t) => t.text.slice(0, 80))));
    assert.ok(again[1].text.includes("First look.") && again[1].text.includes("Look again."), "its task and the message");
    assert.deepEqual(starts.filter((s) => s.provider === p && !s.once).map((s) => s.account), [work, work]);
  }));

  test(`(3) ${p}: a session of the same account is kept at its first refusal`, () => scene(async ({ further, choose, send, opened, atRequest }) => {
    const work = further(p);
    const { id, session } = await opened(p);
    atRequest({ 1: [["reject", REFUSED[p]]] });
    assert.deepEqual((await send(id, "SECOND", say("x"))).map((t) => t.resume), [session]);
    await choose(p, work);
    assert.equal((await send(id, "THIRD", say("ANSWERED"))).length, 1, "the other account takes it");
    atRequest({ 1: [["reject", REFUSED[p]]] });
    assert.deepEqual((await send(id, "FOURTH", say("x"))).map((t) => t.resume), [session], "its own by now");
    assert.deepEqual([store.getChat(id).claudeSessionId, elsewhere(id, work)], [session, 0]);
  }));
}

test("(4) what counts as the refusal of a foreign session", () => scene(async ({ further, choose, send, opened, atRequest }) => {
  const work = { claude: further("claude"), codex: further("codex") };
  for (const [p, words, goesOn] of [
    ["codex", "something went wrong in a way nobody has seen", false],
    ["codex", "exceeded retry limit, server overloaded, status 529", false],
    ["codex", "This thread was created with a different ChatGPT account or workspace", true],
    ["claude", "This session is from another organization", true],
  ]) {
    await choose(p, p);
    const { id, session } = await opened(p);
    await choose(p, work[p]);
    atRequest({ 1: [["reject", words]] });
    const made = await send(id, "SECOND", say("x"));
    assert.deepEqual([made.map((t) => t.resume), elsewhere(id, work[p])], [goesOn ? [session, null] : [session], goesOn ? 1 : 0], words);
  }
}));
