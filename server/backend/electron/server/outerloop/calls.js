// The CALLS of an outer loop run: a compact log of its tool calls and the brake of the agenda keeper.
//
// Why: a keeper run on a large agenda ended after 60 tool rounds of the loop engine (its step cap) with 2.3 million input
// tokens — the agenda read once, then about 59 small calls in a row — and nothing said which call it repeated: the run's
// history is not kept. Its watermark does not move on an `error`, so the next quiet trigger reads the same stretch and can
// fail the same way.
//
//   createCallWatch({ cap, failStreak, sameFail })   → { observe(evt), log() }
//     observe   takes every event of the run's core (the provider contract, providers/contract.js: `assistant` with a
//               `tool_use` block, `user` with a `tool_result` block — the same shape for the loop engine, Claude and Codex)
//               and returns the stop, or null: `{ kind: "cap", count }` at the first call over `cap`, `{ kind: "streak",
//               count, last }` at the `failStreak`-th failed result in a row (a successful one resets the streak), `{ kind:
//               "same", count, last }` when the SAME failure (tool and shortened error) stands in the run `sameFail` times —
//               counted over the run, a success in between does not make it a different failure. ONCE — the wording is the
//               caller's (outerloop/run.js, translated there).
//     log       the calls in order: `{ tool, ok }` plus `error` (the first CALL_ERROR_MAX characters of the result) on a
//               failed one; at most CALL_LOG_MAX entries — the rest is counted in a last entry `{ more: n }`.
//
// The brakes (outerloop/run.js): the agenda keeper gets `cap` and `failStreak` — its job is a read and at most a few writes. The
// timeline agent gets `sameFail` only: it writes many entries, and different rejections (this row is no evidence, that one is a
// duplicate) are its normal work, but a small model sent one rejected call 57 times until the step cap — about a million input
// tokens, and nothing entered. Every other agent gets the log without a brake.

export const KEEPER_CALL_CAP = 20;
export const KEEPER_FAIL_STREAK = 4;
export const TIMELINE_SAME_FAIL = 5;
export const CALL_LOG_MAX = 60;
export const CALL_ERROR_MAX = 140;

const blocksOf = (evt, type) => {
  const content = evt?.message?.content;
  return Array.isArray(content) ? content.filter((b) => b && b.type === type) : [];
};

const textOf = (content) => {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((b) => (typeof b === "string" ? b : b?.type === "text" ? b.text || "" : "")).join(" ");
  return "";
};

const short = (s) => {
  const z = [...String(s || "").replace(/\s+/g, " ").trim()];
  return z.length > CALL_ERROR_MAX ? `${z.slice(0, CALL_ERROR_MAX - 1).join("")}…` : z.join("");
};

/** @param {{ cap?: number, failStreak?: number, sameFail?: number }} [o] 0 = no brake on that count. */
export function createCallWatch({ cap = 0, failStreak = 0, sameFail = 0 } = {}) {
  const names = new Map(); // tool_use id → name
  const entries = [];
  let more = 0;
  let calls = 0;
  let streak = 0;
  const failures = new Map(); // tool + shortened error → how often
  let same = null; // the failure that reached `sameFail`
  let stopped = false;
  const push = (e) => { if (entries.length < CALL_LOG_MAX) entries.push(e); else more += 1; };

  function observe(evt) {
    if (evt?.type === "assistant") {
      for (const b of blocksOf(evt, "tool_use")) {
        if (!b.id || names.has(b.id)) continue; // the engine announces a call once; a repeated id is the same call
        names.set(b.id, String(b.name || "?"));
        calls += 1;
      }
    } else if (evt?.type === "user") {
      for (const b of blocksOf(evt, "tool_result")) {
        const tool = names.get(b.tool_use_id);
        if (!tool) continue; // a result without a call of THIS run (the core's own addenda) is not a call
        names.delete(b.tool_use_id);
        if (b.is_error) {
          streak += 1;
          const failed = { tool, ok: false, error: short(textOf(b.content)) };
          push(failed);
          const key = `${tool}\n${failed.error}`;
          failures.set(key, (failures.get(key) || 0) + 1);
          if (sameFail > 0 && failures.get(key) >= sameFail) same ??= failed;
        } else {
          streak = 0;
          push({ tool, ok: true });
        }
      }
    }
    if (stopped) return null;
    if (cap > 0 && calls > cap) {
      stopped = true;
      return { kind: "cap", count: cap };
    }
    if (same) {
      stopped = true;
      return { kind: "same", count: sameFail, last: same };
    }
    if (failStreak > 0 && streak >= failStreak) {
      stopped = true;
      return { kind: "streak", count: failStreak, last: entries.length ? entries[entries.length - 1] : null };
    }
    return null;
  }

  const log = () => (more ? [...entries, { more }] : entries.slice());
  return { observe, log };
}
