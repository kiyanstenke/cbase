// The consumption of ONE agent of the core (providers/agent-runtime.js), counted on its record `rec`:
//   rec.tally          the running counter of its event stream (usage-tally.js) — the only value that grows live
//   rec.counterStatus  the state of the counter at the last fold
//   rec.usage          the sum over ALL turns
//   rec.open           what came since the last booking (a resumption would otherwise book the whole sum again)
//   rec.billing        "metered": exact sums of a completion provider, known only when the process is gone; else "subscription"
// The core decides WHEN something is folded and booked (turn end, settle, after the end); a leaf without state.
import { subscriptionPlus, tokenSum, tokenParts, tokenIncrease, consumptionPlus } from "./connectors/consumption.js";

// Ended mid-turn on a metered provider: the exact sum of that turn is still to come.
const sumMissing = (rec) => rec.settled && rec.inTurn === true && rec.billing === "metered";

// Consumption NOW. drive() fills `rec.usage` only AFTER `await runChat`; the tally observes every event
// (makeForward) and is the only value that grows live. After the end rec.usage applies (completion providers: the
// connector's exact sums) — while the exact sum of the last turn is missing, plus what the stream showed of it.
export const usageNow = (rec) => (sumMissing(rec) ? consumptionPlus(rec.usage, tokenIncrease(rec.counterStatus, rec.tally.totals())) : rec.settled ? rec.usage : rec.tally.totals());

// Is this number COMPLETE? Measured, not guessed from the provider name: the tally books an input side only if the
// event carries a message.id (usage-tally.js addInput) or a whole turn arrives as `consumption` (Codex). The loop
// engine reports its consumption as message_start WITHOUT an id — there the input stays uncounted and the sum is a
// LOWER BOUND. A completion provider delivers exact sums at the end (billing "metered").
export const tokenKind = (rec) => {
  const u = usageNow(rec);
  return !sumMissing(rec) && ((u.input || 0) + (u.cached || 0) > 0 || (rec.settled && rec.billing === "metered")) ? "full" : "only_output";
};

// The parts NOW (consumption.js tokenParts): the number shown is their sum without cache reads (tokenSum); the tree
// of a dynamic workflow breaks all four down on hover. Only in publicRec — the report the model reads carries the
// sum alone. Sent along only if something is counted.
export const partsNow = (rec) => tokenParts(usageNow(rec), rec.settled ? rec.billing : "");
export const withParts = (t) => (tokenSum(t) + t.cacheRead > 0 ? { tokenParts: t } : {});

// Subscription: the counter counts over the core's life — only its increase since the last fold is added. Folded at the turn
// end (turnFold) and in settle when it ends MID-turn.
export function counterFold(rec) {
  const t = rec.tally.totals();
  const fresh = tokenIncrease(rec.counterStatus, t);
  rec.counterStatus = t;
  rec.usage = subscriptionPlus(rec.usage, fresh);
  rec.open = subscriptionPlus(rec.open, fresh);
  rec.billing = "subscription";
}

// The consumption of a turn whose process is gone: exact sums of a completion provider (`attempts`), else the event stream
// (tally). Costs (USD) are all or nothing (`consumptionPlus`); a turn without a complete report makes only ITS booking unknown.
export function turnFold(rec, attempts) {
  if (attempts && (attempts.input || attempts.output || attempts.costMissing)) {
    rec.usage = consumptionPlus(rec.usage, attempts);
    rec.open = consumptionPlus(rec.open, attempts);
    rec.billing = "metered";
    rec.counterStatus = rec.tally.totals(); // contained in the exact sum
  } else if (rec.billing !== "metered") counterFold(rec);
}

// What is to be BOOKED now — and nothing more from here: the next booking begins at zero.
export function takeOpen(rec) {
  const increase = { input: 0, output: 0, cached: 0, ...(rec.open || {}) };
  rec.open = null;
  return increase;
}

// The open amount of a stored image (a parked agent picked up again), in the shape of its billing — the subscription one keeps
// cache read and write apart. null: nothing open.
export const openFromImage = (open, billing) => (!open || typeof open !== "object" ? null : billing === "metered" ? consumptionPlus(null, open) : subscriptionPlus(null, open));
