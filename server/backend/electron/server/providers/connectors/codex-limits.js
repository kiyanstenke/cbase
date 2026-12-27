// Codex rate limits read LIVE from the provider — the source of the usage display and the second opinion of the
// limit gate.
//
// Before, cbase read the limits only from the snapshots the CLI writes into its session rollouts. Those exist only
// while a turn runs, so the display showed the state of the LAST turn, however old. Measured on 21.12.2026: the last
// rollout of an evening said `limit_id: "premium"`, `rate_limit_reached_type: "workspace_member_credits_depleted"`,
// no windows. Read as "credit used up", that state has no reset time — the ring stood at 100 % from 21:35 until the
// next turn the next day, although the five-hour window had reset at 22:40 and work went on normally.
//
// The CLI answers the question itself: `codex app-server` speaks JSON-RPC on stdio, and `account/rateLimits/read`
// asks the provider for the account's limits (no model call, no tokens; measured at 0.177.3: about 1.5 s). The answer
// carries `ordinaryUsageAllowed` — whether work is possible right now — and the limits PER BUCKET
// (`rateLimitsByLimitId`). Two traps in it, both measured on the same account:
//   - `spendControlReached: true` while `ordinaryUsageAllowed: true` (the spend control of the credit pot, which this
//     account does not use). Taken as a lock, it would again show 100 % on a working account.
//   - several buckets (`codex`, `premium`): an exhausted `premium` bucket does not stop ordinary work.
// So `ordinaryUsageAllowed` decides whether anything is at its limit; the windows come from the `codex` bucket.
//
// The answer is cached for LIVE_TTL_MS (the clients poll about every 45 s, each read starts a process); a failed read
// (no CLI, not logged in, a CLI without the method) waits LIVE_ERROR_MS before the next try, and the callers fall back
// to the rollouts (codex.js codexUsage). Answer and pause belong to the account that was signed in when they arose
// (codex-account.js): after a sign-out or with another account neither counts.
import { spawn } from "node:child_process";
import { cleanCodexEnv, codexBin, codexWindowOf, reachedKind } from "./codex.js";
import { codexAccountNow } from "./codex-account.js";
import { closeStdin, writeStdin } from "../kind-stdin.js";

export const LIVE_TTL_MS = 60_000;
export const LIVE_ERROR_MS = 5 * 60_000;
export const LIVE_TIMEOUT_MS = 15_000;
// The bucket of ordinary work. Other buckets (`premium`, …) are kept apart.
export const ORDINARY_BUCKET = "codex";
const ANSWER_MAX = 4 * 1024 * 1024;

const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);

/**
 * Ask a fresh `codex app-server` for the account's limits → the raw `result` of `account/rateLimits/read`.
 * Rejects when the process cannot start, ends early, answers with an error or not within `timeoutMs`.
 */
export function readCodexRateLimits({ bin = codexBin(), env = cleanCodexEnv(), timeoutMs = LIVE_TIMEOUT_MS } = {}) {
  return new Promise((resolve, reject) => {
    let child;
    try { child = spawn(bin, ["app-server"], { env, stdio: ["pipe", "pipe", "ignore"] }); } catch (e) { reject(e); return; }
    let buf = "";
    let done = false;
    const finish = (err, value) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      closeStdin(child);
      try { child.kill("SIGTERM"); } catch { /* already gone */ }
      if (err) reject(err); else resolve(value);
    };
    const timer = setTimeout(() => finish(new Error(`codex app-server: no answer within ${timeoutMs} ms`)), timeoutMs);
    // A dead process is reported by its exit, not by the stream (kind-stdin.js).
    const send = (msg) => { writeStdin(child, `${JSON.stringify({ jsonrpc: "2.0", ...msg })}\n`); };
    child.on("error", (e) => finish(e));
    child.on("exit", (code, signal) => finish(new Error(`codex app-server ended (${code ?? signal}) before it answered`)));
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      buf += chunk;
      if (buf.length > ANSWER_MAX) { finish(new Error("codex app-server: answer too large")); return; }
      let i;
      while (!done && (i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        let m;
        try { m = JSON.parse(line); } catch { continue; }
        if (m?.id === 1) {
          if (m.error) { finish(new Error(`codex app-server initialize: ${m.error.message || "error"}`)); return; }
          send({ method: "initialized" });
          send({ id: 2, method: "account/rateLimits/read" });
        } else if (m?.id === 2) {
          if (m.error) finish(new Error(`account/rateLimits/read: ${m.error.message || "error"}`));
          else finish(null, m.result);
        }
      }
    });
    send({ id: 1, method: "initialize", params: { clientInfo: { name: "cbase", version: "1" } } });
  });
}

/**
 * The live answer in the form of a rollout snapshot (snake_case, as limits.codexWindows and codexUsage read it), or
 * null when it carries no limits. The windows come from the ordinary bucket; whether anything is at its limit says
 * `ordinaryUsageAllowed` alone.
 */
export function liveSnapshot(result) {
  if (!result || typeof result !== "object") return null;
  const rl = result.rateLimitsByLimitId?.[ORDINARY_BUCKET] || result.rateLimits;
  if (!rl || typeof rl !== "object") return null;
  const win = (w) => (w && typeof w === "object")
    ? { used_percent: num(w.usedPercent), window_minutes: num(w.windowDurationMins), resets_at: num(w.resetsAt) }
    : null;
  const primary = win(rl.primary);
  const secondary = win(rl.secondary);
  const allowed = result.ordinaryUsageAllowed !== false;
  let reached = null;
  if (!allowed) {
    const full = (w) => typeof w?.used_percent === "number" && w.used_percent >= 100;
    const named = typeof rl.rateLimitReachedType === "string" ? rl.rateLimitReachedType : "";
    reached = (named === "primary" || named === "secondary") ? named
      : full(primary) ? "primary" : full(secondary) ? "secondary"
        : rl.spendControlReached === true ? "spend_control_reached" : "credits";
  }
  const c = rl.credits && typeof rl.credits === "object" ? rl.credits : null;
  const resets = Array.isArray(result.rateLimitResetCredits?.credits) ? result.rateLimitResetCredits.credits : [];
  return {
    limit_id: typeof rl.limitId === "string" ? rl.limitId : ORDINARY_BUCKET,
    primary,
    secondary,
    credits: c ? { has_credits: c.hasCredits === true, unlimited: c.unlimited === true, balance: num(Number(c.balance)) } : null,
    plan_type: typeof rl.planType === "string" ? rl.planType : "",
    rate_limit_reached_type: reached,
    // Only when it IS the lock: `spendControlReached` stands on accounts that work normally, and beside a full window
    // it would add a lock without a reset (the wait after the limit could then not wait for the window).
    spend_control_reached: reached === "spend_control_reached" ? true : null,
    ordinary_usage_allowed: allowed,
    reset_credits: resets.filter((r) => r && r.status === "available").length,
  };
}

/** The live snapshot in the reduced form of codexUsage(), plus where it came from. */
export function usageFromLive(snapshot) {
  const reached = reachedKind(snapshot);
  const usage = {
    connected: true,
    primary: codexWindowOf(snapshot.primary),
    secondary: codexWindowOf(snapshot.secondary),
    planType: snapshot.plan_type || "",
    reachedType: reached,
    source: "live",
    ordinaryUsageAllowed: snapshot.ordinary_usage_allowed !== false,
    resetCredits: snapshot.reset_credits || 0,
  };
  // At the limit without a percentage (as in the rollouts): the reached window counts as full.
  if ((reached === "primary" || reached === "secondary") && typeof usage[reached]?.usedPercent !== "number") {
    usage[reached] = { usedPercent: 100, windowMinutes: usage[reached]?.windowMinutes ?? null, resetsAt: usage[reached]?.resetsAt ?? null };
  }
  return usage;
}

// ── Cache ───────────────────────────────────────────────────────────────────────────────────────────────────────────
// One per account id (../accounts.js): answer, pause and open question of one say nothing about another.
const fresh = () => ({ cache: null, failed: { until: 0, account: "" }, pending: null }); // cache: { at, snapshot, usage, account }, pending: { account, answer }
const states = new Map();
const stateOf = (id) => { if (!states.has(id)) states.set(id, fresh()); return states.get(id); };
let warned = false;
const realReader = (account) => readCodexRateLimits({ env: cleanCodexEnv(account) });
let reader = realReader;

/**
 * The live state `{ at, snapshot, usage }` or null (not readable — the caller falls back to the rollouts). From the
 * cache while it is younger than LIVE_TTL_MS; `force` asks anew (the limit gate after a failed turn). Reads at the
 * same time share one process. `account`: whose limits — asked in ITS home. A further account that is signed out is not asked.
 */
export async function codexLiveLimits({ account: whose = "codex", force = false } = {}) {
  const now = Date.now(), s = stateOf(whose);
  const account = codexAccountNow(now, whose).mark;
  if (whose !== "codex" && !account) return null;
  if (!force && s.cache?.account === account && now - s.cache.at < LIVE_TTL_MS) return s.cache;
  if (!force && s.failed.account === account && s.failed.until > now) return null;
  if (s.pending?.account === account) return s.pending.answer;
  const own = { account, answer: null };
  own.answer = (async () => {
    try {
      const snapshot = liveSnapshot(await reader(whose));
      if (!snapshot) throw new Error("account/rateLimits/read: answer without limits");
      const state = { at: Date.now(), snapshot, usage: usageFromLive(snapshot), account };
      // The account changed while the question ran: the answer is nobody's anymore.
      if (codexAccountNow(Date.now(), whose).mark !== account) return null;
      s.cache = state;
      s.failed = { until: 0, account };
      return state;
    } catch (e) {
      s.failed = { until: Date.now() + LIVE_ERROR_MS, account };
      if (!warned) { warned = true; console.warn(`[codex] limits not readable live, using the rollouts: ${e?.message || e}`); }
      return null;
    } finally { if (s.pending === own) s.pending = null; }
  })();
  s.pending = own;
  return own.answer;
}

/** The last live state of who is signed in to this account now, without waiting (any age, or null) — for the synchronous readers. */
export function codexLiveCached(account = "codex") {
  const { cache } = stateOf(account);
  return cache && cache.account === codexAccountNow(Date.now(), account).mark ? cache : null;
}
/** Signed out or removed: nothing read before counts. */
export const forgetCodexLimits = (account = "codex") => { states.delete(account); };

/** Test seam: replace the reader (it is given the account; null = the real one) and forget the caches. */
export function setCodexLimitsReader(fn) {
  reader = fn || realReader;
  states.clear();
  warned = false;
}
