"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/** A list or a value read from the server. `null` is "not read", never "nothing there": as long as it stands, a page shows no empty
 *  sentence and no count, but `<Unread of={…}/>` (CbKit) – nothing while the answer is on its way, the reason with "Try again" after a
 *  failure. What was read once stays when a later read fails. */
export type Read<T> = {
  value: T | null;
  /** The answer to the question before this one, until this one is answered or failed (only with `within`): rows that may stay while a search is on its way. */
  old: T | null;
  /** Why the last read failed; "" while it is on its way or after it went well. */
  reason: string;
  /** Reads again and never throws: the failure is told here. Resolves to what stands afterwards. */
  load: () => Promise<T | null>;
  /** The same by hand, after a failure: the reason goes away while the new answer is on its way. */
  again: () => void;
  /** Puts a value in its place that came another way (an event, the answer to a change); as a function it changes what was read and does
   *  nothing while nothing was. An answer asked for before that no longer counts. */
  change: (next: T | ((old: T) => T)) => void;
};

/** `place` names what is read: with another place the old value is gone at once and the new one is read; `null` reads nothing.
 *  Of several answers under way an older one never replaces a newer one. `within`: the part of the place a search or a filter does not
 *  change – see `old`. */
export function useRead<T>(place: string | null, read: () => Promise<T>, within?: string): Read<T> {
  type Held = { place: string | null; within?: string; value: T | null; reason: string };
  const [held, setHeld] = useState<Held>({ place, within, value: null, reason: "" });
  const now = useRef({ place, within, read, asked: 0, told: 0, value: null as T | null });
  if (now.current.place !== place) now.current.value = held.place === place ? held.value : null;
  now.current.place = place;
  now.current.within = within;
  now.current.read = read;
  const load = useCallback(async () => {
    const at = now.current.place, turn = ++now.current.asked;
    if (at === null) return null;
    const settle = (value: T | null, reason: string) => {
      if (now.current.place !== at || turn < now.current.told) return;
      now.current.told = turn;
      now.current.value = value ?? now.current.value;
      setHeld({ place: at, within: now.current.within, value: now.current.value, reason });
    };
    try { settle(await now.current.read(), ""); } catch (e) { settle(null, String((e as Error)?.message || e)); }
    return now.current.value;
  }, []);
  const again = useCallback(() => { setHeld((h) => ({ ...h, reason: "" })); void load(); }, [load]);
  const change = useCallback((next: T | ((old: T) => T)) => {
    const n = now.current, make = typeof next === "function" ? next as (old: T) => T : null;
    if (make && n.value === null) return;
    n.value = make ? make(n.value as T) : next as T;
    n.told = ++n.asked;
    setHeld({ place: n.place, within: n.within, value: n.value, reason: "" });
  }, []);
  useEffect(() => { void load(); }, [place, load]);
  const mine = held.place === place;
  return { value: mine ? held.value : null, old: !mine && within !== undefined && held.within === within ? held.value : null, reason: mine ? held.reason : "", load, again, change };
}
