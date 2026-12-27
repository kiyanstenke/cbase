// What this Mac remembers of the sign-ins it has imported, in its notes about the account (../vault/memory.js, `imports`): which websites, for which place, out of which profile, and in which
// profiles of this app's browser their cookies lie. No cookie. Two things go by it:
//
//   "Refresh"  the page of the server may name a website. It counts only where this Mac has imported exactly that one for exactly that place: whoever took the server over could otherwise ask for
//              the cookies of a bank (`known`).
//   "Remove"   what was taken out on the server, on whatever device, goes out of this app's browser as well (`settle`). The list of the server decides; without a readable one nothing goes.
//
// A run of an import is one row: `{ id, place: { kind, id }, browser, profile, label, scopes, sites }`. A website stands in the latest run for its place. Where that one reached fewer profiles, the rest of the
// former run stands before it with the others: what lies there goes with the website, and not a run earlier.
const alike = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const samePlace = (a, b) => a.kind === b.kind && a.id === b.id;
export const scopeOf = ({ kind, id }) => `${kind === "project" ? "proj" : "ws"}:${id}`;

/** `memory`, `host`: of the vault window. `request`: as there. `jar`: native.js. */
export function importsKept({ memory, host, request, jar }) {
  const of = (userId) => memory.account(host, userId)?.imports ?? [];
  const without = (runs, gone) => runs.map((r) => (gone(r) ? { ...r, sites: r.sites.filter((s) => !gone(r).includes(s)) } : r)).filter((r) => r.sites.length);
  /** The profiles that still have what this run put in: a later one went over it where both reach. */
  const holds = (runs, run, site) => run.scopes.filter((s) => !runs.slice(runs.indexOf(run) + 1).some((l) => l.sites.includes(site) && l.scopes.includes(s)));

  async function look() {
    const who = async () => { const r = await request("GET", "/gw/info"); return r.status === 200 && r.json?.authenticated === true ? r.json.user?.username ?? null : null; };
    const name = await who(), userId = typeof name === "string" ? memory.owner(host, name) : null, before = userId === null ? [] : of(userId);
    const places = before.map((r) => r.place).filter((p, i, all) => all.findIndex((q) => samePlace(p, q)) === i), over = [];
    for (const place of places) {
      const r = await request("GET", `/api/logins/imports?scope=${place.kind}&id=${encodeURIComponent(place.id)}`), list = r.json?.imports;
      if (r.status === 200 && Array.isArray(list) && list.every((i) => typeof i?.site === "string")) over.push({ place, left: list.map((i) => i.site) });
      else if (r.status === 404 && r.json?.code === "SCOPE") over.push({ place, left: [] }); // the place itself is gone
    }
    if (!over.length || (await who()) !== name) return; // somebody else signed in meanwhile: their server knows none of these places
    // Only what stood there before the question: an import that ended since is not in that list yet.
    for (const run of before) for (const site of run.sites) {
      const now = of(userId), still = now.find((r) => r.id === run.id && alike(r.scopes, run.scopes) && r.sites.includes(site)), there = over.find((o) => samePlace(o.place, run.place));
      if (!still || !there || there.left.includes(site)) continue;
      if (!(await jar.take(holds(now, still, site), site))) continue; // something wrote it anew: as long as it lies there it stays noted, and the next look takes it out
      memory.note(host, userId, { imports: without(of(userId), (r) => (r.id === run.id && samePlace(r.place, run.place) ? [site] : null)) });
    }
  }
  let going = null, again = false;
  return {
    /** Where this website came from, `{ browser, profile, label }`, or null: not from this Mac, not for this place. */
    known(userId, place, site) {
      const r = of(userId).findLast((x) => samePlace(x.place, place) && x.sites.includes(site));
      return r ? { browser: r.browser, profile: r.profile, label: r.label } : null;
    },
    /** The server has taken one website of `run` (`{ id, place, browser, profile, label }`): noted first, then its cookies go into this app's browser. → how many of them stayed out. */
    async took(userId, run, scopes, site, cookies) {
      const before = of(userId), runs = [];
      const add = (r) => { const p = runs.at(-1); if (p?.id === r.id && alike(p.scopes, r.scopes)) runs[runs.length - 1] = { ...p, sites: [...p.sites, ...r.sites] }; else if (r.sites.length) runs.push(r); };
      for (const r of before) {
        if (!samePlace(r.place, run.place) || !r.sites.includes(site)) { add(r); continue; }
        const left = holds(before, r, site).filter((s) => !scopes.includes(s));
        add({ ...r, sites: r.sites.filter((s) => s !== site) });
        if (left.length) add({ ...r, scopes: left, sites: [site] });
      }
      add({ ...run, scopes, sites: [site] });
      memory.note(host, userId, { imports: runs });
      return jar.put(scopes, site, cookies);
    },
    /** Whether something of an import may lie in this profile of the browser, whoever is signed in. */
    concerns: (scope) => memory.accounts(host).some((a) => a.imports?.some((r) => r.scopes.includes(scope))),
    /** Asks the server what is still there. One look at a time; what is asked for meanwhile is one more. Never fails: the next one makes up for it. */
    settle() {
      if (going) { again = true; return going; }
      going = (async () => {
        do { again = false; try { await look(); } catch (e) { console.warn(`cbase: what was imported could not be compared (${e?.code ?? e?.name ?? "error"})`); } } while (again);
        going = null;
      })();
      return going;
    },
  };
}
