// Agent communication: teardown of the old tools at the seams that no name guard sees.
//
//   (1) Retrieval -> booking: the view "chat" with summarize calls ONE sealed oneshot, and its consumption stands as a usage_events
//       row with source 'retrieval' and agent_id 'channel_status' at the reader's chat (fake CLI with `usage`). `input` counts only
//       fresh tokens (11), `cached` = read + write (3), as in the other subscription rows.
//   (3) The channel reads are gone with the channels (ops spec 2026-11-28): the routes answer 404, the view "channel" 400 and
//       the error no longer lists it among the views.
//
// Counter-tests: retrieval.js without `atConsumption` => (1) red (no row); read.js with "channel" back in VIEWS => (3) red (the
// 400 names it / a 200); a route matching /api/chats/:id/channels again => (3) red at the 404 expectation.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import * as store from "../electron/server/store.js";
import { db } from "../electron/server/store/db.js";
import { json, makeChat, makeWorkspace, withServer } from "./server-harness.mjs";

const read = (base, chatId, q = {}) => json(`${base}/api/chats/${chatId}/communication?${new URLSearchParams(q)}`);

test("(1) retrieval -> booking: the summary on retrieval books its consumption with source 'retrieval' and agent_id 'channel_status'", async () => {
  await withServer(async ({ base, wsPath, root }) => {
    const ws = await makeWorkspace(base, "Retrieval", wsPath);
    const reader = await makeChat(base, ws.id);
    const target = await makeChat(base, ws.id);
    store.addMessage(target.id, "user", "Build the till.");
    store.addMessage(target.id, "assistant", "Till is up.");
    // A fake CLI of its own for exactly this oneshot: it reports `usage` in the result object like the real one. withServer resets
    // CLAUDE_BIN at the end; here it is switched only for the duration of the call.
    const bin = path.join(root, "fake-claude-retrieval");
    fs.writeFileSync(bin, `#!${process.execPath}\nlet s = ""; process.stdin.on("data", (d) => { s += d; }); process.stdin.on("end", () => { process.stdout.write(JSON.stringify({ result: "The till is up.", usage: { input_tokens: 11, output_tokens: 7, cache_read_input_tokens: 3 }, modelUsage: { "retrieval-model": {} } })); process.exit(0); });\n`);
    fs.chmodSync(bin, 0o755);
    const prior = process.env.CLAUDE_BIN;
    process.env.CLAUDE_BIN = bin;
    let r;
    try { r = await read(base, reader.id, { view: "chat", chatId: target.id, summarize: true }); }
    finally { process.env.CLAUDE_BIN = prior; }
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.summary, "The till is up.");
    const rows = db.prepare("SELECT provider, billing, input, output, cached, chat_id AS chatId, source, agent_id AS agentId FROM usage_events WHERE source = 'retrieval'").all();
    assert.equal(rows.length, 1, JSON.stringify(rows));
    assert.deepEqual({ ...rows[0] }, { provider: "claude", billing: "subscription", input: 11, output: 7, cached: 3, chatId: reader.id, source: "retrieval", agentId: "channel_status" });
  });
});

test("(3) the channel reads are gone: GET /channels/:id, the channel list, POST /channel-status 404; the view \"channel\" 400", async () => {
  await withServer(async ({ base, wsPath }) => {
    const ws = await makeWorkspace(base, "Channel", wsPath);
    const a = await makeChat(base, ws.id);
    const b = await makeChat(base, ws.id);
    assert.equal((await json(`${base}/api/chats/${a.id}/channels/k1`)).status, 404, "the channel read route is removed");
    assert.equal((await json(`${base}/api/chats/${a.id}/channels`)).status, 404, "the channel list of a chat is removed");
    assert.equal((await json(`${base}/api/workspaces/${ws.id}/channels`)).status, 404, "the channel list of a workspace is removed");
    assert.equal((await json(`${base}/api/chats/${a.id}/channel-status`, { method: "POST", body: JSON.stringify({ chatIds: [b.id] }) })).status, 404, "the status route is removed");
    const view = await read(base, a.id, { view: "channel", channelId: "k1" });
    assert.equal(view.status, 400, JSON.stringify(view.body));
    assert.doesNotMatch(view.body.error, /\bchannel\b/, "the list of views no longer names it");
  });
});
