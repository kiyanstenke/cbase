// A limit that does not end by itself — used-up credit, a spend cap, a reset too far out — and several accounts: a chat waits for somebody to
// choose another one, an agent does not. Real server, three fakes, accounts (accounts-harness.mjs).
//   (1) one account: the turn ends with a line, nothing waits — as ever
//   (2) with another account that could be chosen the chat waits, says so, and holds no swap of the server; the choice continues it
//   (3) it is looked at once a day, twelve times at most
//   (4) an agent ends with its error, also with another account; a verdict of the chat waits like its turn
//   (5) an account without a sign-in is none that could be chosen
//   (6) a chat that waits is told what it can offer as soon as that changes: an account connected, renamed, signed out, removed meanwhile
//   (7) the key of the first OpenRouter account is stored or taken away: every screen is told; with one account none
//
// Counter-tests, each seen red:
//   auto-continue.js maybeAutoContinue: without the look at otherAccounts                    => (1)
//   auto-continue.js: `forChoice` never                                                    => (2)
//   auto-continue.js: CHOICE_PROBE_MS replaced by nextProbing                               => (3)
//   agents.js agentLimitChoice: used-up credit parks                                        => (4)
//   accounts.js otherAccounts: every account of the provider                                => (5)
//   account-status.js accountsChanged: `emitWaitsAnew` struck                               => (6)
//   account/routes.js: `firstKeyChanged` struck at PUT / at DELETE; without `severalOf`      => (7), one each
process.env.CBASE_SWEEP_MS = String(24 * 3_600_000);

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import { loginFile } from "../electron/server/providers/account-folders.js";
import { MAX_CONTINUES } from "../electron/server/limits.js";
import { fireAutoContinue } from "../electron/server/runs/auto-continue.js";
import * as store from "../electron/server/store.js";
import { CODEX_LIMIT, HOUR, agent, parkedAgent, withAccounts } from "./accounts-harness.mjs";
import { MODEL } from "./chat-tree-harness.mjs";
import { GLOBAL, streamBarrier } from "./quiet.mjs";

const SPENT = { codex: "Your workspace is out of credits. Add credits to continue.", claude: "You're out of usage credits · add funds to continue" };
const say = (word) => [["say", word]];
const answered = (chatId, word) => store.listMessages(chatId).some((m) => m.role === "assistant" && m.text.includes(word));

for (const p of ["codex", "claude"]) {
  test(`(1) ${p}, one account: used-up credit ends the turn`, () => withAccounts(async ({ chatAt, write, waitForQuiet, limited, limitRows, starts }) => {
    limited.set(p, SPENT[p]);
    const chat = await chatAt(p);
    await write(chat.id, say("x"));
    await waitForQuiet();
    assert.equal(store.getPendingResume(chat.id), null);
    assert.equal(limitRows(chat.id).length, 1);
    assert.equal(starts.filter((s) => !s.once).length, 1);
  }));

  test(`(2) ${p}, several accounts: the chat waits for a choice and goes on with it`, () => withAccounts(async ({ call, chatAt, write, waitForTruthy, further, choose, limited, limitRows, starts }) => {
    const work = further(p);
    limited.set(p, SPENT[p]);
    const chat = await chatAt(p);
    const before = Date.now();
    await write(chat.id, say("DONE"));
    const row = await waitForTruthy(() => store.getPendingResume(chat.id), "waits");
    assert.deepEqual([row.kind, row.reason, row.resetsAt || 0, row.dueAt >= before + 24 * HOUR], ["run", "probe", 0, true]);
    const wait = await waitForTruthy(async () => (await call("GET", `/api/chats/${chat.id}/auto-continue`)).body.wait, "the wait is shown");
    assert.deepEqual(wait.others, [{ id: work, label: "Work" }]);
    const line = limitRows(chat.id);
    assert.equal(line.length, 1);
    assert.match(line[0].text, /Choose another account|anderes Konto/);
    await waitForTruthy(async () => { const a = (await call("GET", "/api/runs/active")).body; return a.busy === false && a.runs === 0; }, "nothing holds the server");
    assert.equal((await choose(p, work)).body.continued, 1);
    await waitForTruthy(() => answered(chat.id, "DONE"), "goes on");
    assert.deepEqual(starts.filter((s) => !s.once).map((s) => s.account), [p, work]);
  }));
}

test("(3) one look a day, twelve at most", () => withAccounts(async ({ chatAt, write, waitForTruthy, waitForQuiet, further, limited, starts }) => {
  further("codex");
  limited.set("codex", SPENT.codex);
  const chat = await chatAt("codex");
  await write(chat.id, say("x"));
  await waitForTruthy(() => store.getPendingResume(chat.id), "waits");
  await waitForQuiet();
  let looks = 0;
  for (; store.getPendingResume(chat.id) && looks <= MAX_CONTINUES; looks++) {
    const from = Date.now();
    await fireAutoContinue(chat.id); // its day is over
    await waitForTruthy(() => starts.filter((s) => !s.once).length === looks + 2, `look ${looks + 1}`);
    await waitForQuiet();
    const row = store.getPendingResume(chat.id);
    if (row) assert.ok(row.dueAt >= from + 24 * HOUR, "the next one tomorrow");
  }
  assert.equal(looks, MAX_CONTINUES);
}));

test("(4) an agent ends, a verdict waits", () => withAccounts(async ({ appAgent, call, chatAt, write, waitForTruthy, waitForQuiet, further, choose, limited, starts }) => {
  const work = further("codex");
  limited.set("codex", SPENT.codex);
  const lead = await chatAt("claude");
  await write(lead.id, [agent(MODEL.codex), ["say", "started"]]);
  await waitForQuiet();
  assert.equal(parkedAgent(lead.id), undefined);
  assert.equal(starts.filter((s) => s.provider === "codex").length, 1);

  await appAgent("goal", MODEL.codex);
  const judged = await chatAt("claude");
  await call("PATCH", `/api/chats/${judged.id}`, { goal: "All done" });
  await write(judged.id, say("WORKED"));
  const row = await waitForTruthy(() => store.getPendingResume(judged.id), "the verdict waits");
  assert.deepEqual([row.kind, row.reason, row.provider], ["judge", "probe", "codex"]);
  assert.equal((await choose("codex", work)).body.continued, 1);
  await waitForTruthy(() => store.listMessages(judged.id).some((m) => m.role === "goal"), "the verdict");
}));

test("(5) a key that is gone is no choice", () => withAccounts(async ({ chatAt, write, waitForQuiet, limited }) => {
  store.addProviderAccount({ id: "codex-0000000b", name: "Signed out" }); // no folder, no login
  limited.set("codex", SPENT.codex);
  const chat = await chatAt("codex");
  await write(chat.id, say("x"));
  await waitForQuiet();
  assert.equal(store.getPendingResume(chat.id), null);
}));

/** The events of a stream, as they come. `said(target)`: everything the server has written into it by now is here. */
async function listen(url, waitForTruthy) {
  const events = [], reader = (await fetch(url, { headers: { Connection: "close" } })).body.getReader(), text = new TextDecoder();
  const over = (async () => {
    for (let rest = "", part; !(part = await reader.read()).done;) {
      const rows = (rest + text.decode(part.value, { stream: true })).split("\n\n");
      rest = rows.pop();
      for (const r of rows) if (r.startsWith("data: ")) events.push(JSON.parse(r.slice(6)));
    }
  })().catch(() => {});
  await waitForTruthy(() => events.length, "the stream");
  return { events, said: (target) => streamBarrier(events, target), end: async () => { await reader.cancel().catch(() => {}); await over; } };
}

test("(6) what a waiting chat offers follows the accounts", () => withAccounts(async ({ call, base, root, chatAt, write, waitForTruthy, limited }) => {
  limited.set("codex", CODEX_LIMIT);
  // The fake knows no sign-in: whether one is there says the file, as with the real CLI.
  const cli = path.join(root, "codex-login");
  fs.writeFileSync(cli, `#!/bin/sh
case "$*" in
  "login status") [ -f "$CODEX_HOME/auth.json" ] && echo "Logged in using ChatGPT" || { echo "Not logged in"; exit 1; } ;;
  logout) rm -f "$CODEX_HOME/auth.json" ;;
  *) exec "${process.env.CODEX_BIN}" "$@" ;;
esac
`, { mode: 0o755 });
  process.env.CODEX_BIN = cli;
  const chat = await chatAt("codex");
  await write(chat.id, say("x"));
  await waitForTruthy(async () => (await call("GET", `/api/chats/${chat.id}/auto-continue`)).body.wait, "waits");
  const stream = await listen(`${base}/api/chats/${chat.id}/stream`, waitForTruthy);
  try {
    const offered = async () => {
      await stream.said(chat.id);
      const last = stream.events.findLast((e) => e.subtype === "limit_wait" || e.subtype === "connected");
      return ((last.wait ?? last.limitWait).others ?? []).map((o) => o.label);
    };
    assert.deepEqual(await offered(), []);
    const { id } = (await call("POST", "/api/accounts", { provider: "codex", name: "Work" })).body.account;
    fs.writeFileSync(loginFile(id), JSON.stringify({ tokens: { access_token: "placeholder" } }));
    await call("GET", "/api/accounts"); // the sign-in window looks whether it is connected
    assert.deepEqual(await offered(), ["Work"]);
    await call("PATCH", `/api/accounts/${id}`, { name: "Night" });
    assert.deepEqual(await offered(), ["Night"]);
    await call("POST", "/api/account/codex/logout", { account: id });
    assert.deepEqual(await offered(), []);
    fs.writeFileSync(loginFile(id), JSON.stringify({ tokens: { access_token: "placeholder" } }));
    await call("GET", "/api/accounts");
    assert.deepEqual(await offered(), ["Night"]);
    assert.equal((await call("DELETE", `/api/accounts/${id}`)).status, 200);
    assert.deepEqual(await offered(), []);
  } finally { await stream.end(); }
}));

test("(7) the first key of OpenRouter: every screen is told, unless it is the only one", () => withAccounts(async ({ call, base, waitForTruthy }) => {
  const stream = await listen(`${base}/api/events`, waitForTruthy);
  try {
    const told = async () => { await stream.said(GLOBAL); return stream.events.splice(0).filter((e) => e.type === "accounts_changed").length; };
    const put = (more) => call("PUT", "/api/openrouter", { onlyWithoutSaving: false, noDataUsage: false, ...more });
    await call("DELETE", "/api/openrouter");
    await put({ apiKey: "or-key-1" });
    assert.equal(await told(), 0);
    await call("POST", "/api/accounts", { provider: "openrouter", name: "Two", apiKey: "or-key-2" });
    assert.equal(await told(), 1);
    await call("DELETE", "/api/openrouter");
    assert.deepEqual([await told(), store.providerAccount("openrouter").seen.connected], [1, false]);
    await put({});
    assert.equal(await told(), 0, "a switch is no account");
    await put({ apiKey: "or-key-1" });
    assert.deepEqual([await told(), store.providerAccount("openrouter").seen.connected], [1, true]);
  } finally { await stream.end(); }
}));
