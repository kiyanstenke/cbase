// What a server run cleans up when its server closes: ONE "close" listener with a list, however many parts register. A listener per
// part had reached eleven, and Node warned of a leak at every start (MaxListenersExceededWarning). A leaf.

/** → `atClose(...fns)`: registers cleaners, called once at the server's `close`, in the order they came. One that throws is logged
 *  and keeps none of the others from running. */
export function cleanersAtClose(server) {
  const cleaners = [];
  server.once("close", () => {
    for (const fn of cleaners.splice(0)) { try { fn(); } catch (e) { console.error(`[server] at close (${fn.name || "cleaner"}):`, e?.message || e); } }
  });
  return (...fns) => { cleaners.push(...fns); };
}
