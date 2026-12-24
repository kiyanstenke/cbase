// The TRACK of a gapless agent (only the timeline agent, `gapless`) — how much history a run reads at once.
//
// Why: a run that reads the full track (history up to CHAT_STATUS_RAW_MAX, tool index up to TOOL_INDEX_MAX) may not
// get through it within the step cap of the loop engine and end `error`. The watermark only advances with a FINISHED run
// — so the next one would read the same track and fail the same way: over a million input tokens per attempt, no
// progress, forever.
//
// THE RULE — computed from the row of the last run of this pair that says something about its track (store
// outerLoopLastTrackRun: `finished`, or `error` through the run's own work), without own state (survives restarts):
//   · none               ⇒ stage 0 (full track)
//   · `error`            ⇒ its stage + 1 — half the track
//   · `finished`         ⇒ its stage − 1 (not below 0) — the track grows back step by step instead of failing again at
//                          the same size right away
// Stage s reads 2^-s of both caps (history and index). At least ONE row always remains (lifecycle.js, timeline.js).
// If even the smallest track fails (stage STAGE_MAX), the next stage is STAGE_MAX + 1: then this smallest track is
// SKIPPED — a row `finished` with the reason in the error field (like "no note") and the watermark behind the track,
// visible in the run log and in the log. The gap is thereby reported, not silent; without it the agent would be stuck on
// this chat forever.
//
// Skipping only helps where the stretch is the problem. If the model refuses the next smallest one as too long as well, the
// text around it already is: then nothing more is skipped, the run that failed says so, and no run starts until the agent is
// changed (another model, a shorter job) — the watermark stands, nothing is lost. A change also gives the smallest stretch
// another try before the first skip.
//
// WHICH `error` COUNTS: one the run brought about itself after it had worked — the step cap, the brake (calls.js), a crash of its
// CLI. Two kinds say nothing about the track and do not count, so that an outage never halves or skips one: a failure without
// work (no `output`, no logged call: gate, spawn, provider unreachable), and an end from OUTSIDE in the middle of the work — the
// stall watchdog or a request the provider did not answer (network, HTTP error, overload, limit). That is not read from the
// error text but from the row's `outside_cause`, which comes from the reason of the end (agent-runtime.js `outsideCause`,
// contract.js `providerError`). The next run then has the same stage. A track the model refuses as too long is the opposite of both:
// it always counts, even if the very first request failed on it (`outside_cause` "context", from the connector's `tooLong`).
import * as store from "../store.js";

export const STAGE_MAX = 4;

const tooLong = (run) => run?.state === "error" && run.outsideCause === "context";

/** Why the smallest stretch is skipped now: "context" when the model refused it as too long, else "". */
export const skipCause = (agent, chat) => (tooLong(store.outerLoopLastTrackRun(agent.id, chat.id)) ? "context" : "");
/** Was the last thing this pair got done to skip a stretch the model refused as too long? */
export const skippedAsTooLong = (agentId, chatId) => store.outerLoopLastFinishedRun(agentId, chatId)?.outsideCause === "context";

/** The stage of the next run of this pair. 0 for every non-gapless agent. Can be STAGE_MAX + 1 (= skip). */
export function nextStage(agent, chat) {
  if (!agent?.gapless) return 0;
  const last = store.outerLoopLastTrackRun(agent.id, chat.id);
  if (!last) return 0;
  const s = Math.max(0, Math.min(STAGE_MAX, Number(last.stage) || 0));
  if (s === STAGE_MAX && tooLong(last) && store.outerLoopAgent(agent.id)?.updatedAt > last.startedAt) return STAGE_MAX;
  return last.state === "finished" ? Math.max(0, s - 1) : s + 1;
}

/** A cap on stage `stage`: `full` · 2^-stage, an integer, at least 1. */
export const capOnStage = (full, stage) => Math.max(1, Math.floor(Number(full) / 2 ** Math.max(0, Math.min(STAGE_MAX, Number(stage) || 0))));
