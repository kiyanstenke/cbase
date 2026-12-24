// `since` of cbase_agents_list — ONE reading for both views that take it, in the time zone of the workspace, which the answer names.
// Seam: real server, real cbase MCP server started by the turn, only the model is faked. The zone of the test process never is the
// workspace's: no machine stands on Kiritimati (UTC+14).
//
// COUNTER-TESTS (each turns the test red):
//   - mcp-config.js without the default from the workspace: an ordinary chat reads and shows in the zone of the process;
//   - agents.js sends `since` raw for the view chat: "today" is refused, a wall time read in the zone of the server;
//   - chat-status.js reads a text without a zone (Date.parse) => the last line red;
//   - lib.js wallTimeEpoch measures the offset once => the day of the clock change is an hour off;
//   - timeZone.js without the user's zone (or read from another setting), or the workspace's own behind it => red;
//   - lib.js without the seconds in the pattern (Date.parse of the rest) => "with seconds" red.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import { fakeClaude, json, withAgentsServer, waitForTruthy } from "./agent-harness.mjs";
import { rememberTimeZone, timeZoneDefault, timeZoneKey } from "../electron/server/workspaces/timeZone.js";
import { chatStatusSince } from "../electron/server/communication/chat-status.js";
import * as store from "../electron/server/store.js";

// The main agent makes the calls of <LOCATION>/calls and writes the answers to <LOCATION>/answers.
const claude = fakeClaude({
  main: `
  const out = [];
  for (const a of JSON.parse(fs.readFileSync(path.join(LOCATION, "calls"), "utf8"))) {
    try { const r = await mcpCall("cbase_agents_list", a); const t = textOf(r); out.push(r.result && r.result.isError ? { error: t } : JSON.parse(t)); }
    catch (e) { out.push({ error: String(e && e.message || e) }); }
  }
  fs.writeFileSync(path.join(LOCATION, "answers.teil"), JSON.stringify(out)); fs.renameSync(path.join(LOCATION, "answers.teil"), path.join(LOCATION, "answers"));
  finished(); say({ type: "result", result: "ok", session_id: "main-session" });`,
  oneshot: `say({ type: "result", result: "Summary", session_id: "one" }); return;`,
});

test("since: every view reads it in the zone of the workspace and names the zone", async () => {
  await withAgentsServer(async ({ base, ws, chat, root, waitForIdle }) => {
    const other = await json(`${base}/api/chats`, { method: "POST", body: JSON.stringify({ workspaceId: ws.id, provider: "claude", model: "claude-haiku-4-5-20251001" }) });
    const ask = async (calls) => {
      fs.rmSync(path.join(root, "answers"), { force: true });
      fs.writeFileSync(path.join(root, "calls"), JSON.stringify(calls));
      await json(`${base}/api/chats/${chat.id}/message`, { method: "POST", body: JSON.stringify({ text: "Look around" }) });
      await waitForTruthy(() => fs.existsSync(path.join(root, "answers")), "answers");
      await waitForIdle();
      return JSON.parse(fs.readFileSync(path.join(root, "answers"), "utf8"));
    };
    const list = (since) => ({ view: "chats", since });
    const sum = (since) => ({ view: "chat", chatId: other.id, summarize: true, since });

    const ZONE = "Pacific/Kiritimati";
    rememberTimeZone(ws.id, ZONE);
    // 08:30 on 24 December there, 18:30 of the day before in UTC.
    store.addMessage(other.id, "user", "hello", Date.parse("2026-12-24T08:30:00+14:00"));
    const day = () => new Date().toLocaleDateString("sv-SE", { timeZone: ZONE });
    const days = [day()];
    const [wall, seconds, late, today, sWall, sLate, sToday, iso, epoch, bad] = await ask([
      list("2026-12-24T08:00"), list("2026-12-24 08:00:00"), list("2026-12-24T09:00"), list("today"),
      sum("2026-12-24T08:00"), sum("2026-12-24 09:00"), sum("today"),
      sum("2026-12-23T18:00:00Z"), sum(String(Date.parse("2026-12-23T18:00:00Z"))), sum("last week"),
    ]);
    days.push(day());
    for (const a of [wall, seconds]) assert.deepEqual([a.timeZone, a.since], [ZONE, "2026-12-24 08:00"], JSON.stringify(a));
    assert.equal(late.since, "2026-12-24 09:00");
    assert.ok(days.some((d) => today.since === `${d} 00:00`), `${today.since} is the start of the day there`);
    for (const a of [sWall, iso, epoch]) assert.deepEqual([a.timeZone, a.rows, a.summary], [ZONE, 1, "Summary"], JSON.stringify(a));
    assert.match(sWall.since, /24\/12\/2026 08:00$|24\.12\.2026 08:00$/, "the same time as the list");
    assert.equal(sLate.rows, 0, JSON.stringify(sLate));
    assert.equal(sToday.error, undefined, JSON.stringify(sToday));
    assert.match(bad.error || "", /not understood/);

    // A workspace that never chose one: the user's zone, as the clients report it at their start.
    store.setSetting(timeZoneKey(ws.id), "");
    assert.equal(timeZoneDefault(ws.id), "UTC");
    await json(`${base}/api/ui-lang`, { method: "PUT", body: JSON.stringify({ lang: "de", zone: "Asia/Kathmandu" }) });
    const [fresh] = await ask([list("2026-12-24T08:00")]);
    assert.deepEqual([fresh.timeZone, fresh.since], ["Asia/Kathmandu", "2026-12-24 08:00"]);

    // A day on which the clocks change: 05:00 after the change, hours after it.
    rememberTimeZone(ws.id, "America/New_York");
    const [change] = await ask([list("2026-11-01T05:00")]);
    assert.deepEqual([change.timeZone, change.since], ["America/New_York", "2026-11-01 05:00"]);

    // The route itself takes only a point in time, never a wall time in the zone of its process.
    assert.throws(() => chatStatusSince(store.getChat(chat.id), store.getChat(other.id), "2026-12-24 08:00"), /Zeitpunkt/);
  }, { claude });
});
