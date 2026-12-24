// The ONE way to send a change from a click: a failure is said where the change is offered. An `await api(…)` in a click handler that
// nobody catches is a click without an answer, and so is an empty catch. `test/silent-writes.test.mjs` finds both.

/** The handler for a click: what `work` throws goes to `say`. → whether it went through. A state shown before the answer goes back in `say`. */
export const told = <A extends unknown[]>(work: (...args: A) => Promise<unknown>, say: (text: string) => void) => async (...args: A): Promise<boolean> => {
  try { await work(...args); return true; } catch (e) { say(String((e as Error).message || e)); return false; }
};
