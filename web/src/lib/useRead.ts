"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { changesSince } from "@/lib/newest";

/** A list or a value read from the server. `null` is "not read", never "nothing there": as long as it stands, a page shows no empty
 *  sentence and no count, but `<Unread of={…}/>` (CbKit) – nothing while the answer is on its way, the reason with "Try again" after a
 *  failure. What was read once stays when a later read fails. */
export type Read<T> = {
  value: T | null;
  /** The answer to the question before this one, until this one is answered or failed (only with `within`): rows that may stay while a search is on its way. */
  old: T | null;
  /** Why the last read failed; "" while it is on its way or after it went well. */
  reason: string;
  /** The read that failed was asked for by hand (`again`): `<Unread>` then says the reason also while an older value stands. */
  byHand: boolean;
  /** Reads again and never throws: the failure is told here. Resolves to what stands afterwards. */
  load: () => Promise<T | null>;
  /** The same by hand - a button, or after a change of one's own: the reason goes away while the new answer is on its way, and a failure
   *  is told in any case. */
  again: () => Promise<T | null>;
  /** Puts a value in its place that came another way. As a function (an event, a switch flipped on the spot) it changes what was read, and
   *  the answer on its way as well: that one may not know it yet, and it may bring more than this change. A whole value (the answer to a
   *  change) is newer than every answer asked for before it: those no longer count. */
  change: (next: T | ((old: T) => T)) => void;
};

/** `place` names what is read: with another place the old value is gone at once and the new one is read; `null` reads nothing.
 *  Of several answers under way an older one never replaces a newer one; a failure is no answer. `within`: the part of the place a search or a filter does not
 *  change – see `old`. */
export function useRead<T>(place: string | null, read: () => Promise<T>, within?: string): Read<T> {
  type Held = { place: string | null; within?: string; value: T | null; reason: string; byHand: boolean };
  const [held, setHeld] = useState<Held>({ place, within, value: null, reason: "", byHand: false });
  const now = useRef({ place, within, read, asked: 0, told: 0, answered: 0, value: null as T | null, changes: changesSince<T>() });
  if (now.current.place !== place) {
    now.current.value = held.place === place ? held.value : null;
    now.current.changes = changesSince<T>();
  }
  now.current.place = place;
  now.current.within = within;
  now.current.read = read;
  const ask = useCallback(async (byHand: boolean) => {
    const at = now.current.place, turn = ++now.current.asked;
    if (at === null) return null;
    const changed = now.current.changes.asked();
    const settle = (answer: T | null, reason: string) => {
      const n = now.current, value = changed(answer);
      // `told`: the last question that ended, `answered`: the last one that brought something. An answer yields only to a newer answer.
      if (n.place !== at || turn < (reason ? n.told : n.answered)) return;
      n.told = Math.max(n.told, turn);
      if (!reason) n.answered = turn;
      n.value = value ?? n.value;
      const shown = n.value;
      setHeld((h) => ({ place: at, within: n.within, value: shown, reason, byHand: !!reason && (byHand || (h.place === at && h.byHand && !!h.reason)) }));
    };
    try { settle(await now.current.read(), ""); } catch (e) { settle(null, String((e as Error)?.message || e)); }
    return now.current.value;
  }, []);
  const load = useCallback(() => ask(false), [ask]);
  const again = useCallback(() => { setHeld((h) => ({ ...h, reason: "" })); return ask(true); }, [ask]);
  const change = useCallback((next: T | ((old: T) => T)) => {
    const n = now.current, make = typeof next === "function" ? next as (old: T) => T : null;
    if (make) n.changes.made(make); else n.told = n.answered = ++n.asked;
    if (make && n.value === null) return;
    const value = n.value = make ? make(n.value as T) : next as T;
    setHeld((h) => (make ? { ...h, value } : { place: n.place, within: n.within, value, reason: "", byHand: false }));
  }, []);
  useEffect(() => { void load(); }, [place, load]);
  const mine = held.place === place;
  return { value: mine ? held.value : null, old: !mine && within !== undefined && held.within === within ? held.value : null, reason: mine ? held.reason : "", byHand: mine && held.byHand, load, again, change };
}
