// Codex limits asked LIVE (providers/connectors/codex-limits.js) and the rollout fallback that no longer sticks.
//
// The case behind it (measured 20./21.12.2026 on a team account): the last rollout of an evening said
// `limit_id: "premium"`, `rate_limit_reached_type: "workspace_member_credits_depleted"`, no windows. The display read
// that as "credit used up" and stood at 100 % until the next turn the next day, although the five-hour window had
// reset at 22:40 and work went on. The live answer of the CLI (`account/rateLimits/read`) on the same account said
// `ordinaryUsageAllowed: true`, 10 % / 29 % — and `spendControlReached: true`, which must not count as a lock.
//
// Counter-tests (each turns this file red):
//   - liveSnapshot maps `spendControlReached` without looking at `ordinaryUsageAllowed` → "working account" red.
//   - liveSnapshot takes `rateLimits` before `rateLimitsByLimitId.codex` → "bucket" red.
//   - codexUsage without the bucket filter → "premium rollout" red; without limitWithoutWindowOver → "expired" red.
//   - the route reads codexUsage() only → "route" red; limitWindowsFor without the live branch → "limit gate" red.
//   - the cache without TTL / without the error pause → "cache" red.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { accountRoutes } from "../electron/server/account/routes.js";
import { codexUsage } from "../electron/server/providers/connectors/codex.js";
import { LIVE_TTL_MS, codexLiveLimits, liveSnapshot, readCodexRateLimits, setCodexLimitsReader, usageFromLive } from "../electron/server/providers/connectors/codex-limits.js";
import * as limits from "../electron/server/limits.js";
import { limitWindowsFor } from "../electron/server/runs/limit-gate.js";

const H = 3600;
const inSec = (s) => Math.floor(Date.now() / 1000) + s;

// The live answer of 21.12.2026, 12:37 UTC (account id dropped), with the resets moved into the future.
const realAnswer = () => {
  const bucket = {
    limitId: "codex", limitName: null, normalModelSlug: null,
    primary: { usedPercent: 10, windowDurationMins: 300, resetsAt: inSec(H) },
    secondary: { usedPercent: 29, windowDurationMins: 10080, resetsAt: inSec(5 * 24 * H) },
    credits: { hasCredits: false, unlimited: false, balance: null },
    individualLimit: { unit: "credit", limit: "0", used: "0.0", remainingPercent: 0, resetsAt: inSec(9 * 24 * H) },
    spendControlReached: true, planType: "team", rateLimitReachedType: null,
  };
  return {
    ordinaryUsageAllowed: true,
    rateLimits: bucket,
    rateLimitsByLimitId: { codex: bucket },
    rateLimitResetCredits: { availableCount: 1, credits: [{ id: "x", resetType: "codexRateLimits", status: "available" }] },
    rateLimitUpsell: null,
  };
};
const windowsOf = (answer) => limits.codexWindows(liveSnapshot(answer));

test("live: the working account of 21.12. is no limit, although spendControlReached is true", () => {
  const snap = liveSnapshot(realAnswer());
  assert.equal(snap.ordinary_usage_allowed, true);
  assert.equal(snap.spend_control_reached, null, "spendControlReached alone is no lock");
  assert.equal(snap.rate_limit_reached_type, null);
  assert.equal(snap.reset_credits, 1);
  const wins = windowsOf(realAnswer());
  assert.deepEqual(wins.map((w) => [w.id, w.percent]), [["primary", 10], ["secondary", 29]]);
  assert.equal(limits.blockingPayload(wins), null);
  assert.equal(limits.ringPayload(wins).percent, 10);
  const u = usageFromLive(snap);
  assert.equal(u.source, "live");
  assert.equal(u.reachedType, "");
  assert.equal(u.primary.usedPercent, 10);
});

test("live: ordinaryUsageAllowed false decides the limit — the full window, else the named kind", () => {
  const full = realAnswer();
  full.ordinaryUsageAllowed = false;
  full.rateLimitsByLimitId.codex = { ...full.rateLimits, primary: { ...full.rateLimits.primary, usedPercent: 100 } };
  const wins = windowsOf(full);
  const blocking = limits.blockingPayload(wins);
  assert.equal(blocking.group, limits.GROUPS.SESSION);
  assert.equal(blocking.reached, true);
  assert.ok(blocking.resetsAt, "the wait knows when the window resets");

  // Not allowed without a full window: the spend control (real lock now) or else the credit.
  const spend = realAnswer();
  spend.ordinaryUsageAllowed = false;
  assert.equal(liveSnapshot(spend).rate_limit_reached_type, "spend_control_reached");
  assert.ok(windowsOf(spend).some((w) => w.id === "spend" && w.reached));
  const credit = realAnswer();
  credit.ordinaryUsageAllowed = false;
  credit.rateLimitsByLimitId.codex = { ...credit.rateLimits, spendControlReached: false };
  assert.equal(liveSnapshot(credit).rate_limit_reached_type, "credits");
});

test("live: the windows come from the bucket of ordinary work, not from another one", () => {
  const a = realAnswer();
  a.rateLimits = { ...a.rateLimits, limitId: "premium", primary: null, secondary: null, rateLimitReachedType: "workspace_member_credits_depleted" };
  a.rateLimitsByLimitId.premium = a.rateLimits;
  const wins = windowsOf(a);
  assert.deepEqual(wins.map((w) => [w.id, w.percent]), [["primary", 10], ["secondary", 29]]);
  assert.equal(liveSnapshot(a).limit_id, "codex");
  assert.equal(liveSnapshot({ ordinaryUsageAllowed: true }), null, "an answer without limits is none");
});

// A fake `codex app-server`: answers initialize, then the read only after `initialized` — the order of the protocol.
function fakeServer(dir, body) {
  const bin = path.join(dir, "codex-fake.mjs");
  fs.writeFileSync(bin, `#!${process.execPath}\n${body}\n`);
  fs.chmodSync(bin, 0o755);
  return bin;
}
const PROTOCOL = (result) => `
import readline from "node:readline";
if (process.argv[2] !== "app-server") process.exit(9);
let ready = false;
const out = (m) => process.stdout.write(JSON.stringify(m) + "\\n");
out({ method: "configWarning", params: { summary: "noise before the answer" } });
readline.createInterface({ input: process.stdin }).on("line", (l) => {
  const m = JSON.parse(l);
  if (m.method === "initialize") out({ id: m.id, result: { userAgent: "fake" } });
  else if (m.method === "initialized") ready = true;
  else if (m.method === "account/rateLimits/read") out(ready ? { id: m.id, result: ${JSON.stringify(result)} } : { id: m.id, error: { message: "not initialized" } });
});`;

test("live read: speaks the protocol of the app-server and ends the process; an early end is an error", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-codex-live-"));
  try {
    const result = await readCodexRateLimits({ bin: fakeServer(dir, PROTOCOL({ ordinaryUsageAllowed: true, rateLimits: { limitId: "codex" } })), env: process.env, timeoutMs: 20_000 });
    assert.deepEqual(result, { ordinaryUsageAllowed: true, rateLimits: { limitId: "codex" } });
    await assert.rejects(readCodexRateLimits({ bin: fakeServer(dir, "process.exit(3)"), env: process.env, timeoutMs: 20_000 }), /ended \(3\)/);
    await assert.rejects(readCodexRateLimits({ bin: path.join(dir, "missing"), env: process.env, timeoutMs: 20_000 }));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("cache: one read per TTL, a failure pauses the reads, force asks anew", async () => {
  let reads = 0;
  setCodexLimitsReader(async () => { reads++; return realAnswer(); });
  try {
    const [a, b] = await Promise.all([codexLiveLimits(), codexLiveLimits()]);
    assert.equal(reads, 1, "two reads at the same time share one process");
    assert.equal(a, b);
    assert.equal((await codexLiveLimits()).usage.primary.usedPercent, 10);
    assert.equal(reads, 1, `within ${LIVE_TTL_MS} ms from the cache`);
    await codexLiveLimits({ force: true });
    assert.equal(reads, 2);

    setCodexLimitsReader(async () => { reads++; throw new Error("not logged in"); });
    assert.equal(await codexLiveLimits(), null);
    assert.equal(await codexLiveLimits(), null);
    assert.equal(reads, 3, "after a failure no new process until the pause is over");
  } finally { setCodexLimitsReader(null); }
});

// ── Rollout fallback ────────────────────────────────────────────────────────────────────────────────────────────────
const row = (rl) => JSON.stringify({ type: "event_msg", payload: { type: "token_count", info: {}, rate_limits: rl } });
const codexRow = (used, resetsAt) => row({ limit_id: "codex", primary: { used_percent: used, window_minutes: 300, resets_at: resetsAt }, secondary: { used_percent: 24, window_minutes: 10080, resets_at: inSec(5 * 24 * H) }, credits: { has_credits: false, unlimited: false, balance: null }, plan_type: "team", rate_limit_reached_type: null });
function withRollout(lines, fn, { mtime = Date.now() } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-codex-fallback-"));
  const saved = { HOME: process.env.HOME, CODEX_HOME: process.env.CODEX_HOME };
  process.env.HOME = path.join(root, "home");
  delete process.env.CODEX_HOME;
  const finished = () => {
    for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    fs.rmSync(root, { recursive: true, force: true });
  };
  let r;
  try {
    const dir = path.join(root, "sessions", "2026", "12", "20");
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, "rollout-2026-12-20T21-31-40-01a2955e-1251-77a0-b6b7-d7d0032c45d6.jsonl");
    fs.writeFileSync(file, `${lines.join("\n")}\n`);
    fs.utimesSync(file, mtime / 1000, mtime / 1000);
    r = fn(root);
  } catch (e) { finished(); throw e; }
  // An async body cleans up only when it is done.
  if (r && typeof r.then === "function") return r.finally(finished);
  finished();
  return r;
}

test("premium rollout: the depleted premium bucket of 20.12. holds no display at 100 %", () => {
  const premium = row({ limit_id: "premium", primary: null, secondary: null, credits: { has_credits: false, unlimited: false, balance: null }, plan_type: "team", rate_limit_reached_type: "workspace_member_credits_depleted" });
  withRollout([codexRow(99, inSec(H)), premium], (root) => {
    const u = codexUsage(root);
    assert.equal(u.reachedType, "", "the premium bucket is not the limit of ordinary work");
    assert.equal(u.primary.usedPercent, 99);
    assert.equal(limits.ringPayload(limits.codexWindows(u)).percent, 99);
  });
});

test("expired: a limit without a window stands until the reset before it, then says nothing anymore", () => {
  const credits = row({ limit_id: "codex", primary: null, secondary: null, credits: { has_credits: false, unlimited: false, balance: null }, plan_type: "team", rate_limit_reached_type: "credits" });
  // The window before it has reset (the evening of 20.12.): no more 100 %.
  withRollout([codexRow(99, inSec(-H)), credits], (root) => {
    const u = codexUsage(root);
    assert.notEqual(u.reachedType, "credits");
    assert.equal(limits.blockingPayload(limits.codexWindows(u)), null);
  });
  // Still before the reset: the limit stands.
  withRollout([codexRow(99, inSec(H)), credits], (root) => {
    assert.equal(codexUsage(root).reachedType, "credits");
  });
  // No window before it: it stands five hours after the file was written.
  withRollout([credits], (root) => assert.equal(codexUsage(root).reachedType, "credits"), { mtime: Date.now() - 3_600_000 });
  withRollout([credits], (root) => assert.notEqual(codexUsage(root).reachedType, "credits"), { mtime: Date.now() - 6 * 3_600_000 });
});

// ── Callers ─────────────────────────────────────────────────────────────────────────────────────────────────────────
test("route: /api/usage/codex answers from the live read, the rollouts only without it", async () => {
  const credits = row({ limit_id: "codex", primary: null, secondary: null, credits: { has_credits: false, unlimited: false, balance: null }, plan_type: "team", rate_limit_reached_type: "credits" });
  const ask = async () => {
    const res = { code: 0, body: null, writeHead(c) { this.code = c; }, end(s) { this.body = JSON.parse(s); } };
    await accountRoutes({ req: {}, res, url: {}, p: "/api/usage/codex", m: "GET" });
    assert.equal(res.code, 200);
    return res.body;
  };
  await withRollout([credits], async (root) => {
    process.env.CODEX_HOME = root;
    setCodexLimitsReader(async () => realAnswer());
    try {
      const live = await ask();
      assert.equal(live.source, "live");
      assert.equal(live.ordinaryUsageAllowed, true);
      assert.equal(live.ring.percent, 10);
      assert.equal(live.blocking, null);
      setCodexLimitsReader(async () => { throw new Error("no CLI"); });
      const fallback = await ask();
      assert.equal(fallback.source, undefined);
      assert.equal(fallback.ring.percent, 100, "without the live read: the rollout as before");
    } finally { setCodexLimitsReader(null); }
  });
});

test("limit gate: a failed turn without an exhausted window of its own waits for the window the provider names", async () => {
  const premium = row({ limit_id: "premium", primary: null, secondary: null, credits: { has_credits: false, unlimited: false, balance: null }, plan_type: "team", rate_limit_reached_type: "workspace_member_credits_depleted" });
  const atLimit = realAnswer();
  atLimit.ordinaryUsageAllowed = false;
  atLimit.rateLimitsByLimitId.codex = { ...atLimit.rateLimits, primary: { ...atLimit.rateLimits.primary, usedPercent: 100 } };
  await withRollout([premium], async (root) => {
    process.env.CODEX_HOME = root;
    setCodexLimitsReader(async () => atLimit);
    try {
      const wins = await limitWindowsFor("codex", { claudeSessionId: "01a2955e-1251-77a0-b6b7-d7d0032c45d6", model: "gpt-6-sol" });
      const blocked = wins.filter(limits.isExhausted);
      assert.equal(blocked.length, 1, JSON.stringify(wins));
      assert.equal(blocked[0].id, "primary");
      assert.ok(blocked[0].resetsAt > Date.now());
    } finally { setCodexLimitsReader(null); }
  });
});
